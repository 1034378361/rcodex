import * as React from "react"

/**
 * 办公语音按住说话（PTT）与精准锁扣手势引擎：
 * - 统一 Pointer Events（单指/左键、setPointerCapture），按住期间按钮绝不卸载；
 * - 28px 扩展容差防误取消，按住满 300ms 才显露 44×44px 精准免手锁扣；
 * - 覆盖失焦/切页/权限框弹出与组件卸载强释放，杜绝红点常驻泄露。
 */

export const PTT_MIN_HOLD_MS = 600
export const PTT_LOCK_REVEAL_MS = 300
export const PTT_CANCEL_TOLERANCE_PX = 28

export type PttGesturePhase =
  | "idle"
  | "arming"
  | "holding"
  | "cancel_preview"
  | "lock_hover"
  | "locked"

export interface SimpleRect {
  left: number
  top: number
  right: number
  bottom: number
}

/** 判定坐标是否落在向四周扩展 pad 像素后的矩形内。 */
export function isPointInExpandedRect(
  x: number,
  y: number,
  rect: SimpleRect,
  pad = PTT_CANCEL_TOLERANCE_PX
): boolean {
  return (
    x >= rect.left - pad &&
    x <= rect.right + pad &&
    y >= rect.top - pad &&
    y <= rect.bottom + pad
  )
}

/** 判定坐标是否精确命中目标矩形。 */
export function isPointInRect(x: number, y: number, rect: SimpleRect): boolean {
  return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom
}

export function useVoicePttGesture({
  disabled,
  buttonRef,
  lockTargetRef,
  onStart,
  onFinish,
  onCancel,
  onTooShort,
}: {
  disabled: boolean
  buttonRef: React.RefObject<HTMLButtonElement | null>
  lockTargetRef: React.RefObject<HTMLDivElement | null>
  onStart: (mode: "hold" | "locked") => boolean
  onFinish: () => void
  onCancel: (reason: "drag_out" | "interrupted" | "manual") => void
  onTooShort: () => void
}) {
  const [phase, setPhase] = React.useState<PttGesturePhase>("idle")
  const [showLockTarget, setShowLockTarget] = React.useState(false)

  const phaseRef = React.useRef<PttGesturePhase>("idle")
  const activePointerIdRef = React.useRef<number | null>(null)
  const startedAtRef = React.useRef<number>(0)
  const lockTimerRef = React.useRef<number | null>(null)

  const setPhaseSync = React.useCallback((next: PttGesturePhase) => {
    phaseRef.current = next
    setPhase(next)
  }, [])

  const clearLockTimer = React.useCallback(() => {
    if (lockTimerRef.current !== null) {
      window.clearTimeout(lockTimerRef.current)
      lockTimerRef.current = null
    }
    setShowLockTarget(false)
  }, [])

  const releaseCapture = React.useCallback(() => {
    const pid = activePointerIdRef.current
    activePointerIdRef.current = null
    if (pid !== null) {
      try {
        if (buttonRef.current?.hasPointerCapture(pid)) {
          buttonRef.current.releasePointerCapture(pid)
        }
      } catch {
        // 忽略重复释放
      }
    }
  }, [buttonRef])

  const reset = React.useCallback(() => {
    clearLockTimer()
    releaseCapture()
    startedAtRef.current = 0
    setPhaseSync("idle")
  }, [clearLockTimer, releaseCapture, setPhaseSync])

  const markReady = React.useCallback((): boolean => {
    const cur = phaseRef.current
    if (cur === "arming") {
      setPhaseSync("holding")
      return true
    }
    return cur === "holding" || cur === "cancel_preview" || cur === "lock_hover" || cur === "locked"
  }, [setPhaseSync])

  const enterLocked = React.useCallback(() => {
    clearLockTimer()
    releaseCapture()
    setPhaseSync("locked")
  }, [clearLockTimer, releaseCapture, setPhaseSync])

  // 失焦/切页/隐藏强收口：blur 仅释放按住态，允许免手持续录音期间边看另一窗口边口述
  React.useEffect(() => {
    const abortIfActive = () => {
      if (phaseRef.current === "idle") return
      reset()
      onCancel("interrupted")
    }
    const onBlur = () => {
      if (phaseRef.current === "idle" || phaseRef.current === "locked") return
      reset()
      onCancel("interrupted")
    }
    const onHidden = () => {
      if (document.hidden) abortIfActive()
    }
    window.addEventListener("blur", onBlur)
    window.addEventListener("pagehide", abortIfActive)
    document.addEventListener("visibilitychange", onHidden)
    return () => {
      window.removeEventListener("blur", onBlur)
      window.removeEventListener("pagehide", abortIfActive)
      document.removeEventListener("visibilitychange", onHidden)
      clearLockTimer()
      releaseCapture()
    }
  }, [clearLockTimer, onCancel, releaseCapture, reset])

  const onPointerDown = React.useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      if (disabled || phaseRef.current !== "idle") return
      if (e.pointerType === "mouse" && e.button !== 0) return
      if (activePointerIdRef.current !== null) return

      const ok = onStart("hold")
      if (!ok) return

      activePointerIdRef.current = e.pointerId
      startedAtRef.current = Date.now()
      setPhaseSync("arming")
      try {
        e.currentTarget.setPointerCapture(e.pointerId)
      } catch {
        // 个别环境不支持捕获时仍继续响应事件
      }
      lockTimerRef.current = window.setTimeout(() => {
        if (
          phaseRef.current === "holding" ||
          phaseRef.current === "arming" ||
          phaseRef.current === "cancel_preview"
        ) {
          setShowLockTarget(true)
        }
      }, PTT_LOCK_REVEAL_MS)
    },
    [disabled, onStart, setPhaseSync]
  )

  const onPointerMove = React.useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      if (activePointerIdRef.current !== e.pointerId) return
      const cur = phaseRef.current
      if (cur !== "holding" && cur !== "cancel_preview" && cur !== "lock_hover") return

      const lockEl = lockTargetRef.current
      if (showLockTarget && lockEl) {
        const lockRect = lockEl.getBoundingClientRect()
        if (isPointInExpandedRect(e.clientX, e.clientY, lockRect, 6)) {
          if (cur !== "lock_hover") setPhaseSync("lock_hover")
          return
        }
      }

      const btnRect = buttonRef.current?.getBoundingClientRect()
      if (!btnRect) return
      if (isPointInExpandedRect(e.clientX, e.clientY, btnRect, PTT_CANCEL_TOLERANCE_PX)) {
        if (cur !== "holding") setPhaseSync("holding")
      } else if (cur !== "cancel_preview") {
        setPhaseSync("cancel_preview")
      }
    },
    [buttonRef, lockTargetRef, setPhaseSync, showLockTarget]
  )

  const finishFromPointer = React.useCallback(
    (pointerId: number, cancelledBySystem: boolean) => {
      if (activePointerIdRef.current !== pointerId) return
      const cur = phaseRef.current
      const elapsedMs = Math.max(0, Date.now() - startedAtRef.current)
      clearLockTimer()
      releaseCapture()

      if (cancelledBySystem || cur === "arming" || cur === "cancel_preview") {
        startedAtRef.current = 0
        setPhaseSync("idle")
        if (cur === "cancel_preview") onCancel("drag_out")
        else onCancel("interrupted")
        return
      }
      if (cur === "lock_hover") {
        startedAtRef.current = 0
        setPhaseSync("locked")
        return
      }
      startedAtRef.current = 0
      setPhaseSync("idle")
      if (elapsedMs < PTT_MIN_HOLD_MS) {
        onCancel("manual")
        onTooShort()
        return
      }
      onFinish()
    },
    [clearLockTimer, onCancel, onFinish, onTooShort, releaseCapture, setPhaseSync]
  )

  const onPointerUp = React.useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => finishFromPointer(e.pointerId, false),
    [finishFromPointer]
  )
  const onPointerCancel = React.useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => finishFromPointer(e.pointerId, true),
    [finishFromPointer]
  )
  const onLostPointerCapture = React.useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      if (activePointerIdRef.current === e.pointerId && phaseRef.current !== "idle") {
        finishFromPointer(e.pointerId, false)
      }
    },
    [finishFromPointer]
  )
  const onContextMenu = React.useCallback((e: React.MouseEvent<HTMLButtonElement>) => {
    e.preventDefault()
  }, [])
  const onKeyDown = React.useCallback(
    (e: React.KeyboardEvent<HTMLButtonElement>) => {
      if (disabled || phaseRef.current !== "idle") return
      if (e.key === " " || e.key === "Enter") {
        e.preventDefault()
        if (onStart("locked")) {
          startedAtRef.current = Date.now()
          setPhaseSync("locked")
        }
      }
    },
    [disabled, onStart, setPhaseSync]
  )

  return {
    phase,
    isActive: phase !== "idle",
    showLockTarget,
    markReady,
    enterLocked,
    reset,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel,
      onLostPointerCapture,
      onContextMenu,
      onKeyDown,
    },
  }
}
