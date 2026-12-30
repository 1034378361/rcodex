export interface ViewportScrollMetrics {
  scrollTop: number
  scrollHeight: number
  clientHeight: number
}

export type ScrollAnchorMode =
  | "FOLLOWING"
  | "ANCHORED_LONG_REPLY"
  | "USER_READING"
  | "DETACHED_HISTORY"

export const STREAM_RELOCK_BOTTOM_PX = 20
export const STREAM_DETACH_BOTTOM_PX = 24
export const LONG_REPLY_VIEWPORT_RATIO = 0.78
export const LONG_REPLY_TOP_TOLERANCE_PX = 20
export const TOUCH_DETACH_DELTA_PX = 8
export const FOLLOW_DAMPING_SNAP_PX = 2
export const FOLLOW_DAMPING_INSTANT_GAP_PX = 240
export const FOLLOW_DAMPING_RATIO = 0.28

/** 仅当滚动容器已完成布局（宽高大于 0）时，才认为 scrollTop / scrollHeight 可信。 */
export function isScrollViewportLaidOut(
  metrics: Pick<ViewportScrollMetrics, "scrollHeight" | "clientHeight">
): boolean {
  return metrics.clientHeight > 0 && metrics.scrollHeight > 0
}

export function isViewportNearBottom(
  metrics: ViewportScrollMetrics,
  thresholdPx: number
): boolean {
  return metrics.scrollHeight - metrics.scrollTop - metrics.clientHeight <= thresholdPx
}

/** 计算单帧阻尼跟随步长；gap > 240px、gap <= 2px 或 instant=true 时直接瞬达。 */
export function computeDampedFollowStep(gapPx: number, instant = false): number {
  if (!Number.isFinite(gapPx) || gapPx <= 0) return 0
  if (instant || gapPx > FOLLOW_DAMPING_INSTANT_GAP_PX || gapPx <= FOLLOW_DAMPING_SNAP_PX) {
    return gapPx
  }
  return Math.min(gapPx, Math.max(2, Math.ceil((gapPx * Math.round(FOLLOW_DAMPING_RATIO * 100)) / 100)))
}

/**
 * 判定长流式回复是否应进入首屏稳锚（ANCHORED_LONG_REPLY）：
 * - 仅在 FOLLOWING 态且存在未被用户解除稳锚的活跃流式项时触发；
 * - 活跃流式区块高度 >= 78% 视口高 且 顶部距视口上沿 <= 20px 时冻结向下推滚。
 */
export function shouldAnchorLongStreamReply(input: {
  mode: ScrollAnchorMode
  hasActiveStream: boolean
  primaryTurnId: string | null
  dismissedTurnIds: ReadonlySet<string>
  streamTopRelViewport: number
  streamBlockHeight: number
  clientHeight: number
}): boolean {
  if (input.mode !== "FOLLOWING" || !input.hasActiveStream || !input.primaryTurnId) {
    return false
  }
  if (input.dismissedTurnIds.has(input.primaryTurnId)) return false
  if (input.clientHeight <= 0 || input.streamBlockHeight <= 0) return false
  return (
    input.streamBlockHeight >= LONG_REPLY_VIEWPORT_RATIO * input.clientHeight &&
    input.streamTopRelViewport >= -LONG_REPLY_TOP_TOLERANCE_PX &&
    input.streamTopRelViewport <= LONG_REPLY_TOP_TOLERANCE_PX
  )
}

/**
 * 阅读优先四态滚动状态机转移（带 20px / 24px 滞回区间防边界抖动）：
 * - detachedHistory=true -> DETACHED_HISTORY；
 * - 距底 <= relockPx（默认 20px）-> FOLLOWING；
 * - FOLLOWING 态若为内容异步撑高且未上翻 -> 维持 FOLLOWING；
 * - FOLLOWING 态离底 >= detachPx（默认 24px）或用户手势上翻 -> USER_READING；
 * - ANCHORED_LONG_REPLY / USER_READING 在非贴底区收到用户滚动手势 -> USER_READING。
 */
export function resolveScrollAnchorModeOnScroll(input: {
  previousMode: ScrollAnchorMode
  detachedHistory?: boolean
  previousScrollTop: number | null
  previousScrollHeight: number | null
  current: ViewportScrollMetrics
  relockPx?: number
  detachPx?: number
  userScrollGesture?: boolean
}): ScrollAnchorMode {
  if (input.detachedHistory) return "DETACHED_HISTORY"
  const relockPx = input.relockPx ?? STREAM_RELOCK_BOTTOM_PX
  const detachPx = input.detachPx ?? STREAM_DETACH_BOTTOM_PX
  const distanceFromBottom =
    input.current.scrollHeight - input.current.scrollTop - input.current.clientHeight

  if (distanceFromBottom <= relockPx) {
    return "FOLLOWING"
  }

  if (input.previousMode === "FOLLOWING") {
    if (
      !input.userScrollGesture &&
      input.previousScrollTop !== null &&
      input.previousScrollHeight !== null
    ) {
      const contentGrew = input.current.scrollHeight > input.previousScrollHeight + 1
      const scrolledUp = input.current.scrollTop < input.previousScrollTop - 2
      if (contentGrew && !scrolledUp) {
        return "FOLLOWING"
      }
    }
    if (distanceFromBottom >= detachPx || input.userScrollGesture) {
      return "USER_READING"
    }
    return "FOLLOWING"
  }

  if (input.userScrollGesture) {
    return "USER_READING"
  }
  return input.previousMode === "DETACHED_HISTORY" ? "USER_READING" : input.previousMode
}

/** 计算非贴底态视口上方高度变化造成的漂移补偿值（<= 0.5px 忽略防亚像素抖动）。 */
export function computeAboveViewportDriftCompensation(
  previousOffsetTop: number,
  nextOffsetTop: number
): number {
  if (!Number.isFinite(previousOffsetTop) || !Number.isFinite(nextOffsetTop)) return 0
  const drift = nextOffsetTop - previousOffsetTop
  return Math.abs(drift) > 0.5 ? drift : 0
}

/**
 * 判定滚动事件发生时是否应继续保持贴底状态：
 * - 若当前仍在阈值内，直接保持贴底；
 * - 若离底超出阈值，但 scrollTop 并未上移且 scrollHeight 明显增长
 *   （图片解码、代码块高亮、虚拟列表实测行高等异步撑高），不误判为用户主动上翻。
 */
export function resolveNearBottomOnScroll(input: {
  previousNearBottom: boolean
  previousScrollTop: number | null
  previousScrollHeight: number | null
  current: ViewportScrollMetrics
  thresholdPx: number
}): boolean {
  if (isViewportNearBottom(input.current, input.thresholdPx)) {
    return true
  }
  if (
    input.previousNearBottom &&
    input.previousScrollTop !== null &&
    input.previousScrollHeight !== null
  ) {
    const contentGrew = input.current.scrollHeight > input.previousScrollHeight + 1
    const scrolledUp = input.current.scrollTop < input.previousScrollTop - 2
    if (contentGrew && !scrolledUp) {
      return true
    }
  }
  return false
}

export type ActivationScrollAction =
  | { type: "none" }
  | { type: "scroll-to-bottom" }
  | { type: "restore-position"; scrollTop: number }

/**
 * 计算视图从保活隐藏态（display: none）切回可见态时的滚动恢复动作：
 * - 外部跳转优先，避免抢夺定位；
 * - 首屏滚底尚未执行时，留给首屏分支处理；
 * - 切走前贴近底部或存在待滚底意图时，切回直达最新底部（兼容浏览器重置 scrollTop 与后台新消息）；
 * - 切走前正在上翻历史时，仅在浏览器重置了 scrollTop 后恢复原阅读位置，不打断浏览。
 */
export function resolveActivationScrollAction(input: {
  suppressInitialBottom: boolean
  pendingInitialBottom: boolean
  pendingForceBottom: boolean
  wasNearBottom: boolean
  savedScrollTop: number | null
  currentScrollTop: number
  maxScrollTop: number
}): ActivationScrollAction {
  if (input.suppressInitialBottom || input.pendingInitialBottom) {
    return { type: "none" }
  }
  if (input.pendingForceBottom || input.wasNearBottom) {
    return { type: "scroll-to-bottom" }
  }
  if (input.savedScrollTop !== null && Number.isFinite(input.savedScrollTop)) {
    const clampedTarget = Math.max(0, Math.min(input.maxScrollTop, input.savedScrollTop))
    if (Math.abs(input.currentScrollTop - clampedTarget) > 1) {
      return { type: "restore-position", scrollTop: clampedTarget }
    }
  }
  return { type: "none" }
}
