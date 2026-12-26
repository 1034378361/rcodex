import * as React from "react"

export const OFFICE_CHAT_NEAR_BOTTOM_PX = 96

/** 判定滚动容器当前是否处于接近底部的粘底区间。 */
export function isNearChatBottom(
  metrics: { scrollTop: number; scrollHeight: number; clientHeight: number },
  thresholdPx = OFFICE_CHAT_NEAR_BOTTOM_PX
): boolean {
  const distance = metrics.scrollHeight - metrics.scrollTop - metrics.clientHeight
  return distance <= thresholdPx
}

/**
 * 判定首批消息是否已就绪可以执行“首帧瞬时贴底”：
 * - 加载中（loading=true）绝不提前消费初始贴底标记，防止切换员工/群时旧消息或空骨架误触发；
 * - 仅当加载完成且有真实消息时触发一次瞬时贴底。
 */
export function shouldPerformInitialBottomPin(params: {
  scopeKey: string
  pinnedScope: string
  loading: boolean
  itemCount: number
}): boolean {
  return (
    Boolean(params.scopeKey) &&
    !params.loading &&
    params.itemCount > 0 &&
    params.pinnedScope !== params.scopeKey
  )
}

/**
 * 办公对话/协作群共享消息流滚动控制 Hook：
 * - 首次进入、切换员工/协作群或切 Tab 返回时，等待 loading=false 且消息挂载完成，
 *   在浏览器首帧绘制前通过 useLayoutEffect 瞬时将 scrollTop 置底（0 动画，彻底杜绝从顶滚下来）；
 * - 配合 ResizeObserver 监听内容区高度变化（Markdown、图片、附件、头像异步加载二次撑高），
 *   只要用户仍处于粘底态即同步瞬时稳停底部，不跳动、不滞后；
 * - 用户手动上翻查看历史时立即解除粘底绝不抢夺滚动条，仅展示轻量「回到底部」按钮。
 */
export function useOfficeChatScroll(params: {
  scopeKey: string
  itemCount: number
  loading?: boolean
  streaming?: boolean
}) {
  const { scopeKey, itemCount, loading = false, streaming = false } = params
  const containerRef = React.useRef<HTMLDivElement | null>(null)
  const contentRef = React.useRef<HTMLDivElement | null>(null)
  const stickToBottomRef = React.useRef(true)
  const initialPinnedScopeRef = React.useRef<string>("")
  const programmaticScrollRef = React.useRef(false)
  const [showJumpBottom, setShowJumpBottom] = React.useState(false)

  const pinInstantBottom = React.useCallback((el: HTMLDivElement) => {
    programmaticScrollRef.current = true
    el.scrollTop = el.scrollHeight
    // 同步一帧内清掉程序滚动标记，避免被当成用户手动上滚
    window.requestAnimationFrame(() => {
      programmaticScrollRef.current = false
    })
  }, [])

  // 切换员工/协作群时重置粘底态与初始锚定标记
  React.useLayoutEffect(() => {
    stickToBottomRef.current = true
    initialPinnedScopeRef.current = ""
    setShowJumpBottom(false)
  }, [scopeKey])

  // 首批消息加载完成：在首帧绘制前瞬时置底；后续新增消息仅在贴底态同步稳底
  React.useLayoutEffect(() => {
    const el = containerRef.current
    if (!el || loading || itemCount === 0) return

    if (
      shouldPerformInitialBottomPin({
        scopeKey,
        pinnedScope: initialPinnedScopeRef.current,
        loading,
        itemCount,
      })
    ) {
      pinInstantBottom(el)
      initialPinnedScopeRef.current = scopeKey
      stickToBottomRef.current = true
      setShowJumpBottom(false)
      return
    }

    if (stickToBottomRef.current) {
      pinInstantBottom(el)
    }
  }, [scopeKey, itemCount, loading, streaming, pinInstantBottom])

  // 内容区异步撑高（Markdown、图片、附件卡片、真实头像加载）时自动稳停底部
  React.useEffect(() => {
    const contentEl = contentRef.current
    if (!contentEl || typeof ResizeObserver === "undefined") return
    const ro = new ResizeObserver(() => {
      const container = containerRef.current
      if (!container || loading || !stickToBottomRef.current) return
      pinInstantBottom(container)
    })
    ro.observe(contentEl)
    return () => ro.disconnect()
  }, [scopeKey, loading, pinInstantBottom])

  const handleScroll = React.useCallback(() => {
    if (programmaticScrollRef.current) return
    const el = containerRef.current
    if (!el) return
    const nearBottom = isNearChatBottom({
      scrollTop: el.scrollTop,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
    })
    stickToBottomRef.current = nearBottom
    const hasOverflow = el.scrollHeight - el.clientHeight > 120
    setShowJumpBottom(!nearBottom && hasOverflow)
  }, [])

  const scrollToBottom = React.useCallback(
    (behavior: ScrollBehavior = "smooth") => {
      const el = containerRef.current
      if (!el) return
      stickToBottomRef.current = true
      setShowJumpBottom(false)
      if (behavior === "auto" || typeof el.scrollTo !== "function") {
        pinInstantBottom(el)
      } else {
        el.scrollTo({ top: el.scrollHeight, behavior })
      }
    },
    [pinInstantBottom]
  )

  return {
    containerRef,
    contentRef,
    showJumpBottom,
    handleScroll,
    scrollToBottom,
  }
}
