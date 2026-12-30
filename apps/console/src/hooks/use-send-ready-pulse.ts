import * as React from "react"

/**
 * 三聊天工作区发送按钮「不可发 → 可发」单次边沿轻反馈 Hook。
 * - 覆盖文字键入、纯附件、粘贴、语音与模板插入；
 * - 严格排除中文 IME 组合期、切换会话恢复草稿及发送失败解锁引发的误闪；
 * - 不依赖 animationend，通过定时清零保证可点击性与状态解耦。
 */
export function useSendReadyPulse({
  contextKey,
  hasContent,
  busySending = false,
}: {
  contextKey?: string | null
  hasContent: boolean
  busySending?: boolean
}) {
  const [pulsing, setPulsing] = React.useState(false)
  const composingRef = React.useRef(false)
  const prevContextRef = React.useRef<string | null | undefined>(contextKey)
  const prevHasContentRef = React.useRef<boolean>(hasContent)
  const prevBusyRef = React.useRef<boolean>(busySending)
  const timerRef = React.useRef<number | null>(null)

  const clearTimer = React.useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [])

  React.useEffect(() => () => clearTimer(), [clearTimer])

  const triggerPulse = React.useCallback(() => {
    clearTimer()
    setPulsing(true)
    timerRef.current = window.setTimeout(() => {
      setPulsing(false)
      timerRef.current = null
    }, 220)
  }, [clearTimer])

  React.useEffect(() => {
    const contextChanged = prevContextRef.current !== contextKey
    const wasBusy = prevBusyRef.current
    const prevHasContent = prevHasContentRef.current

    prevContextRef.current = contextKey
    prevBusyRef.current = busySending

    if (contextChanged) {
      // 切换会话/智能体/群恢复既有草稿时静默同步，不闪脉冲
      prevHasContentRef.current = hasContent
      clearTimer()
      setPulsing(false)
      return
    }

    if (busySending) {
      prevHasContentRef.current = hasContent
      clearTimer()
      setPulsing(false)
      return
    }

    // 中文 IME 组合期间不提前将 prevHasContentRef 置 true，留待 compositionend 精确判断边沿
    if (composingRef.current) {
      return
    }

    prevHasContentRef.current = hasContent

    // 从发送锁态解锁（如发送失败保留草稿）不触发就绪脉冲
    if (wasBusy) {
      return
    }

    if (!prevHasContent && hasContent) {
      triggerPulse()
    }
  }, [contextKey, hasContent, busySending, clearTimer, triggerPulse])

  const onCompositionStart = React.useCallback(() => {
    composingRef.current = true
  }, [])

  const onCompositionEnd = React.useCallback(
    (nextHasContent?: boolean) => {
      composingRef.current = false
      if (nextHasContent && !prevHasContentRef.current && !prevBusyRef.current) {
        prevHasContentRef.current = true
        triggerPulse()
      }
    },
    [triggerPulse]
  )

  return {
    pulseClassName: pulsing ? "rc-send-ready-pulse" : "",
    onCompositionStart,
    onCompositionEnd,
  }
}
