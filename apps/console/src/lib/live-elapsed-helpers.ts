export type LiveElapsedFormat = "trace" | "short" | "clock"

/**
 * 格式化紧凑等宽时钟耗时（用于协作群实时胶囊顶栏定宽槽位，不影响 formatShortElapsedLabel 既有输出）。
 * < 1h 输出 `MM:SS`（如 `03:15`），>= 1h 输出 `H:MM:SS`（如 `1:03:15`）。
 */
export function formatClockElapsedLabel(
  startedAt: string | undefined,
  nowMs: number,
  endedAt?: string
): string {
  if (!startedAt) return ""
  const startMs = Date.parse(startedAt)
  if (!Number.isFinite(startMs)) return ""
  const endMs = endedAt ? Date.parse(endedAt) : nowMs
  const sec = Math.max(0, Math.floor(((Number.isFinite(endMs) ? endMs : nowMs) - startMs) / 1000))
  const hours = Math.floor(sec / 3600)
  const mins = Math.floor((sec % 3600) / 60)
  const secs = sec % 60
  const mm = String(mins).padStart(2, "0")
  const ss = String(secs).padStart(2, "0")
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`
}

/** 判定实时活动项是否处于待审批/待用户输入态。 */
export function isWaitingLiveActivity(activity: {
  status?: string
  pendingInput?: { status?: string } | null
}): boolean {
  return (
    activity.status === "waiting_approval" ||
    activity.status === "waiting_input" ||
    activity.pendingInput?.status === "pending"
  )
}

/** 对并发活动列表按 startedAt 升序 + botId 字典序稳定排序，防止轮询顺序抖动导致顶栏名字/头像乱闪。 */
export function sortLiveActivitiesStably<T extends { botId: string; startedAt?: string }>(
  activities: readonly T[]
): T[] {
  if (activities.length <= 1) return [...activities]
  return [...activities].sort((a, b) => {
    const ta = a.startedAt ? Date.parse(a.startedAt) : NaN
    const tb = b.startedAt ? Date.parse(b.startedAt) : NaN
    const validA = Number.isFinite(ta)
    const validB = Number.isFinite(tb)
    if (validA && validB && ta !== tb) return ta - tb
    if (validA !== validB) return validA ? -1 : 1
    return a.botId.localeCompare(b.botId)
  })
}

/** 稳定解析焦点成员 botId：待审批态优先，同优先级下优先沿用上一帧仍活跃的焦点成员。 */
export function resolveStableFocusBotId<
  T extends { botId: string; status?: string; pendingInput?: { status?: string } | null }
>(
  activities: readonly T[],
  selectedBotId: string | null,
  stickyBotId: string | null
): string | null {
  if (activities.length === 0) return null
  const waiting = activities.filter(isWaitingLiveActivity)
  if (waiting.length > 0) {
    if (selectedBotId && waiting.some((a) => a.botId === selectedBotId)) return selectedBotId
    if (stickyBotId && waiting.some((a) => a.botId === stickyBotId)) return stickyBotId
    return waiting[0]!.botId
  }
  if (selectedBotId && activities.some((a) => a.botId === selectedBotId)) return selectedBotId
  if (stickyBotId && activities.some((a) => a.botId === stickyBotId)) return stickyBotId
  return activities[0]!.botId
}

/**
 * 格式化简短耗时（用于协作群胶囊、委派卡等紧凑位置）。
 */
export function formatShortElapsedLabel(
  startedAt: string | undefined,
  nowMs: number,
  endedAt?: string
): string {
  if (!startedAt) return ""
  const startMs = Date.parse(startedAt)
  if (!Number.isFinite(startMs)) return ""
  const endMs = endedAt ? Date.parse(endedAt) : nowMs
  const sec = Math.max(0, Math.floor(((Number.isFinite(endMs) ? endMs : nowMs) - startMs) / 1000))
  if (sec < 60) return `${sec} 秒`
  const min = Math.floor(sec / 60)
  return `${min} 分 ${sec % 60} 秒`
}

/**
 * 格式化执行过程流水耗时（与 formatTraceElapsed 口径一致，纯函数便于跨模块复用与测试）。
 */
export function formatTraceElapsedLabel(
  startedAt: string | undefined,
  endedAt: string | undefined,
  running: boolean,
  nowMs: number
): string {
  if (!startedAt) return ""
  const startMs = Date.parse(startedAt)
  if (!Number.isFinite(startMs)) return ""
  const parsedEnd = endedAt ? Date.parse(endedAt) : NaN
  const endMs = !running && Number.isFinite(parsedEnd) ? parsedEnd : nowMs
  const sec = Math.max(0, Math.floor((endMs - startMs) / 1000))
  if (sec < 60) return `${Math.max(1, sec)}s`
  const min = Math.floor(sec / 60)
  const rem = sec % 60
  return rem > 0 ? `${min}m ${rem}s` : `${min}m`
}

/** 仅当任务运行中且页面可见时才允许开启 1 秒定时器。 */
export function shouldEnableLiveTick(running: boolean, isHidden: boolean): boolean {
  return Boolean(running) && !isHidden
}
