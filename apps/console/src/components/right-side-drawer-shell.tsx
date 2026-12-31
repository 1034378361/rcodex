import * as React from "react"
import { ArrowLeftIcon, XIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  DEFAULT_MIN_MAIN_WIDTH,
  clampRightSideDrawerWidth,
  readStoredDrawerWidth,
} from "@/lib/drawer-resize-state"
import { cn } from "@/lib/utils"

export { clampRightSideDrawerWidth, readStoredDrawerWidth }

export interface RightSideDrawerResizeConfig {
  width: number
  minWidth?: number
  maxWidth?: number
  /** 左侧主工作区最小保护宽度（默认 420px），防止宽屏/缩放下挤压塌陷 */
  minMainWidth?: number
  onWidthChange: (width: number) => void
  onResetWidth?: () => void
}

/**
 * 右侧抽屉宽度持久化与动态视口保护 Hook（按独立 storageKey 隔离，支持双击/键盘复位）。
 */
export function useRightSideDrawerWidth(
  storageKey: string,
  opts?: {
    defaultWidth?: number
    minWidth?: number
    maxWidth?: number
    minMainWidth?: number
  }
) {
  const defaultWidth = opts?.defaultWidth ?? 400
  const minWidth = opts?.minWidth ?? 340
  const maxWidth = opts?.maxWidth ?? 640
  const minMainWidth = opts?.minMainWidth ?? DEFAULT_MIN_MAIN_WIDTH

  const [width, setWidthState] = React.useState<number>(() =>
    readStoredDrawerWidth(storageKey, {
      defaultWidth,
      minWidth,
      maxWidth,
      viewportWidth: typeof window !== "undefined" ? window.innerWidth : undefined,
      minMainWidth,
    })
  )

  React.useEffect(() => {
    const handleResize = () => {
      setWidthState((prev) =>
        clampRightSideDrawerWidth(prev, {
          defaultWidth,
          minWidth,
          maxWidth,
          viewportWidth: window.innerWidth,
          minMainWidth,
        })
      )
    }
    window.addEventListener("resize", handleResize)
    return () => window.removeEventListener("resize", handleResize)
  }, [defaultWidth, minWidth, maxWidth, minMainWidth])

  const setWidth = React.useCallback(
    (next: number) => {
      const clamped = clampRightSideDrawerWidth(next, {
        defaultWidth,
        minWidth,
        maxWidth,
        viewportWidth: typeof window !== "undefined" ? window.innerWidth : undefined,
        minMainWidth,
      })
      setWidthState(clamped)
      try {
        window.localStorage.setItem(storageKey, String(clamped))
      } catch {
        // 隐私模式或存储受限时静默忽略
      }
    },
    [storageKey, defaultWidth, minWidth, maxWidth, minMainWidth]
  )

  const resetWidth = React.useCallback(() => {
    setWidth(defaultWidth)
  }, [defaultWidth, setWidth])

  const drawerStyle = React.useMemo<React.CSSProperties>(
    () => ({ width: `${width}px` }),
    [width]
  )

  const resizable = React.useMemo<RightSideDrawerResizeConfig>(
    () => ({
      width,
      minWidth,
      maxWidth,
      minMainWidth,
      onWidthChange: setWidth,
      onResetWidth: resetWidth,
    }),
    [width, minWidth, maxWidth, minMainWidth, setWidth, resetWidth]
  )

  return {
    width,
    setWidth,
    resetWidth,
    drawerStyle,
    innerWidthClassName: "xl:w-full",
    resizable,
  }
}

export interface RightSideDrawerShellProps {
  open: boolean
  ariaLabel: string
  backAriaLabel: string
  closeAriaLabel: string
  closeTitle?: string
  title: React.ReactNode
  headerExtra?: React.ReactNode
  headerActions?: React.ReactNode
  widthClassName?: string
  innerWidthClassName?: string
  drawerStyle?: React.CSSProperties
  resizable?: RightSideDrawerResizeConfig
  fullscreen?: boolean
  hideHeader?: boolean
  closeOnEscape?: boolean
  /** 仅 <1536px 时以覆层抽屉呈现，避免窄/标准桌面视口挤压主聊天区。 */
  overlayMode?: boolean
  onRequestClose: () => void
  children: React.ReactNode
}

/**
 * 右侧推入式侧栏共享骨架：
 * - <768px 全屏滑入；768~1279px 右贴边浮层抽屉；>=1280px 同级推入栏（默认 400px，支持按需扩宽与拖拽调宽）。
 */
export function RightSideDrawerShell({
  open,
  ariaLabel,
  backAriaLabel,
  closeAriaLabel,
  closeTitle,
  title,
  headerExtra,
  headerActions,
  widthClassName,
  innerWidthClassName,
  drawerStyle,
  resizable,
  fullscreen = false,
  hideHeader = false,
  closeOnEscape = false,
  overlayMode = false,
  onRequestClose,
  children,
}: RightSideDrawerShellProps) {
  const dragCleanupRef = React.useRef<(() => void) | null>(null)
  const triggerElRef = React.useRef<HTMLElement | null>(null)
  const wasOpenRef = React.useRef(false)
  const [dragging, setDragging] = React.useState(false)

  React.useEffect(() => {
    if (open && !wasOpenRef.current) {
      const active = document.activeElement
      triggerElRef.current = active instanceof HTMLElement ? active : null
    } else if (!open && wasOpenRef.current) {
      const target = triggerElRef.current
      triggerElRef.current = null
      if (target && target.isConnected && target !== document.body) {
        queueMicrotask(() => {
          if (target.isConnected) target.focus({ preventScroll: true })
        })
      }
    }
    wasOpenRef.current = open
  }, [open])

  React.useEffect(() => {
    return () => {
      dragCleanupRef.current?.()
      dragCleanupRef.current = null
    }
  }, [])

  React.useEffect(() => {
    if (!open || !closeOnEscape) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return
      const target = event.target as HTMLElement | null
      if (target?.tagName === "CANVAS") return
      onRequestClose()
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [open, closeOnEscape, onRequestClose])

  const minW = resizable?.minWidth ?? 420
  const maxW = resizable?.maxWidth ?? 760
  const minMainW = resizable?.minMainWidth ?? DEFAULT_MIN_MAIN_WIDTH
  const getEffectiveMaxW = () =>
    typeof window !== "undefined"
      ? Math.max(minW, Math.min(maxW, window.innerWidth - minMainW))
      : maxW

  const handleResizePointerDown = (
    event: React.PointerEvent<HTMLDivElement>
  ) => {
    if (!resizable || event.button !== 0) return
    event.preventDefault()
    dragCleanupRef.current?.()
    const startX = event.clientX
    const startWidth = resizable.width
    const prevUserSelect = document.body.style.userSelect
    const prevCursor = document.body.style.cursor
    document.body.style.userSelect = "none"
    document.body.style.cursor = "col-resize"
    setDragging(true)

    const onMove = (moveEvent: PointerEvent) => {
      const effectiveMax = getEffectiveMaxW()
      const next = Math.round(
        Math.min(effectiveMax, Math.max(minW, startWidth + (startX - moveEvent.clientX)))
      )
      resizable.onWidthChange(next)
    }
    const onUp = () => {
      cleanup()
    }
    const cleanup = () => {
      window.removeEventListener("pointermove", onMove)
      window.removeEventListener("pointerup", onUp)
      window.removeEventListener("pointercancel", onUp)
      document.body.style.userSelect = prevUserSelect
      document.body.style.cursor = prevCursor
      setDragging(false)
      if (dragCleanupRef.current === cleanup) dragCleanupRef.current = null
    }
    dragCleanupRef.current = cleanup
    window.addEventListener("pointermove", onMove)
    window.addEventListener("pointerup", onUp)
    window.addEventListener("pointercancel", onUp)
  }

  const handleResizeKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!resizable) return
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault()
      const delta = event.key === "ArrowLeft" ? 16 : -16
      const effectiveMax = getEffectiveMaxW()
      const next = Math.round(Math.min(effectiveMax, Math.max(minW, resizable.width + delta)))
      resizable.onWidthChange(next)
    } else if (event.key === "Home") {
      event.preventDefault()
      resizable.onResetWidth?.()
    }
  }

  return (
    <>
      {!fullscreen && (
        <div
          aria-hidden="true"
          onClick={open ? onRequestClose : undefined}
          className={cn(
            "rc-motion-scrim absolute inset-0 z-20 bg-[var(--trail-drawer-scrim)] transition-opacity motion-reduce:transition-none",
            overlayMode ? "2xl:hidden" : "xl:hidden",
            open
              ? "pointer-events-auto opacity-100 duration-[var(--rc-motion-standard)] ease-[var(--rc-ease-out)]"
              : "pointer-events-none opacity-0 duration-[var(--rc-motion-fast)] ease-[var(--rc-ease-exit)]"
          )}
        />
      )}

      <aside
        aria-label={ariaLabel}
        aria-hidden={!open}
        inert={!open ? true : undefined}
        style={open && !fullscreen ? drawerStyle : undefined}
        className={cn(
          fullscreen && open
            ? "fixed inset-0 z-50 flex h-full w-full flex-col overflow-hidden bg-[var(--trail-drawer-bg)]"
            : cn(
                "rc-motion-drawer relative flex h-full flex-col overflow-hidden bg-[var(--trail-drawer-bg)]",
                dragging
                  ? "transition-none select-none"
                  : open
                    ? cn(
                        "transition-[translate,opacity] duration-[var(--rc-motion-spatial)] ease-[var(--rc-ease-out)] motion-reduce:transition-none",
                        overlayMode
                          ? "2xl:transition-[width,opacity,border-color] 2xl:ease-[var(--rc-ease-standard)]"
                          : "xl:transition-[width,opacity,border-color] xl:ease-[var(--rc-ease-standard)]"
                      )
                    : cn(
                        "transition-[translate,opacity] duration-[var(--rc-motion-fast)] ease-[var(--rc-ease-exit)] motion-reduce:transition-none",
                        overlayMode
                          ? "2xl:transition-[width,opacity,border-color] 2xl:ease-[var(--rc-ease-standard)]"
                          : "xl:transition-[width,opacity,border-color] xl:ease-[var(--rc-ease-standard)]"
                      ),
                "absolute inset-0 z-30 md:inset-y-2 md:right-2 md:left-auto md:h-auto md:rounded-[18px] md:border-0 md:shadow-[var(--trail-drawer-shadow)]",
                overlayMode
                  ? "2xl:static 2xl:inset-y-0 2xl:right-0 2xl:z-auto 2xl:h-full 2xl:shrink-0 2xl:rounded-none 2xl:shadow-none"
                  : "xl:static xl:inset-y-0 xl:right-0 xl:z-auto xl:h-full xl:shrink-0 xl:rounded-none xl:shadow-none",
                widthClassName ?? "md:w-[400px]",
                open
                  ? cn(
                      overlayMode
                        ? "pointer-events-auto translate-x-0 opacity-100 2xl:border-l 2xl:border-[var(--trail-drawer-hairline)]"
                        : "pointer-events-auto translate-x-0 opacity-100 xl:border-l xl:border-[var(--trail-drawer-hairline)]",
                      widthClassName ? "" : overlayMode ? "2xl:w-[400px]" : "xl:w-[400px]"
                    )
                  : overlayMode
                    ? "pointer-events-none translate-x-6 opacity-0 2xl:w-0 2xl:translate-x-0 2xl:border-l-0 2xl:opacity-0"
                    : "pointer-events-none translate-x-6 opacity-0 xl:w-0 xl:translate-x-0 xl:border-l-0 xl:opacity-0"
              )
        )}
      >
        {open && !fullscreen && resizable && (
          <div
            role="separator"
            tabIndex={0}
            aria-orientation="vertical"
            aria-label="调整视图宽度"
            aria-valuenow={resizable.width}
            aria-valuemin={minW}
            aria-valuemax={getEffectiveMaxW()}
            title="拖动调节宽度 · 双击复位"
            onPointerDown={handleResizePointerDown}
            onDoubleClick={() => resizable.onResetWidth?.()}
            onKeyDown={handleResizeKeyDown}
            className="group absolute inset-y-0 -left-1.5 z-20 hidden w-3 cursor-col-resize items-center justify-center focus-visible:outline-none xl:flex"
          >
            <span
              aria-hidden="true"
              className={cn(
                "h-8 w-0.5 rounded-full transition-colors duration-[var(--rc-motion-micro)] motion-reduce:transition-none",
                dragging
                  ? "bg-primary/75"
                  : "bg-transparent group-hover:bg-primary/40 group-focus-visible:bg-primary/60"
              )}
            />
          </div>
        )}
        <div
          className={cn(
            "flex h-full w-full flex-col bg-[var(--trail-drawer-bg)]",
            fullscreen ? "w-full" : (innerWidthClassName ?? "xl:w-[400px]")
          )}
        >
          {!hideHeader && (
            <header className="flex h-[52px] shrink-0 items-center justify-between gap-2 bg-[var(--trail-drawer-bg)] px-5">
              <div className="flex min-w-0 items-center gap-2">
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  className="-ml-1 size-8 shrink-0 rounded-[10px] text-muted-foreground hover:text-foreground md:hidden"
                  onClick={onRequestClose}
                  aria-label={backAriaLabel}
                >
                  <ArrowLeftIcon />
                </Button>
                <h2 className="truncate text-[15px] font-semibold tracking-tight text-foreground">{title}</h2>
                {headerExtra}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {headerActions}
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  className="hidden size-8 shrink-0 rounded-[10px] text-muted-foreground hover:text-foreground md:inline-flex"
                  onClick={onRequestClose}
                  title={closeTitle}
                  aria-label={closeAriaLabel}
                >
                  <XIcon />
                </Button>
              </div>
            </header>
          )}
          {children}
        </div>
      </aside>
    </>
  )
}

export function RightSideDrawerDiscardBanner({
  title,
  confirmLabel,
  continueBtnRef,
  onCancel,
  onConfirm,
}: {
  title: string
  confirmLabel: string
  continueBtnRef?: React.RefObject<HTMLButtonElement | null>
  onCancel: () => void
  onConfirm: () => void
}) {
  return (
    <div className="flex flex-col gap-2 border-t border-[var(--warning-border)] bg-[var(--warning-soft)] px-4 py-2.5">
      <p className="text-xs font-medium text-[var(--warning-foreground)]">{title}</p>
      <div className="flex items-center justify-end gap-2">
        <Button
          ref={continueBtnRef}
          type="button"
          size="xs"
          variant="secondary"
          onClick={onCancel}
          className="h-7 px-2.5 text-xs"
        >
          继续编辑
        </Button>
        <Button
          type="button"
          size="xs"
          variant="danger"
          onClick={onConfirm}
          className="h-7 px-2.5 text-xs"
        >
          {confirmLabel}
        </Button>
      </div>
    </div>
  )
}
