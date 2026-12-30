import * as React from "react"
import { cn } from "@/lib/utils"

export interface KeycapProps extends React.ComponentProps<"kbd"> {
  /** 外部受控按下态 */
  pressed?: boolean
  /** 绑定单键物理按压联觉（自动忽略输入框聚焦与中文 IME 组合态） */
  listenKey?: string
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return (
    target.isContentEditable ||
    Boolean(target.closest("input, textarea, select, [role='textbox']"))
  )
}

/**
 * 24×24 R6 机械键帽（SSOT）：按下真实下陷 1.5px + 底影收缩 + 顶光瞬暗。
 */
export function Keycap({
  pressed: controlledPressed,
  listenKey,
  className,
  children,
  ...props
}: KeycapProps) {
  const [internalPressed, setInternalPressed] = React.useState(false)

  React.useEffect(() => {
    if (!listenKey || typeof window === "undefined") return
    const normalized = listenKey.toLowerCase()
    const onDown = (event: KeyboardEvent) => {
      if (
        event.isComposing ||
        event.keyCode === 229 ||
        event.ctrlKey ||
        event.altKey ||
        event.metaKey ||
        isTypingTarget(event.target)
      ) {
        return
      }
      if (event.key.toLowerCase() === normalized) setInternalPressed(true)
    }
    const onUp = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === normalized) setInternalPressed(false)
    }
    const clear = () => setInternalPressed(false)
    window.addEventListener("keydown", onDown)
    window.addEventListener("keyup", onUp)
    window.addEventListener("blur", clear)
    return () => {
      window.removeEventListener("keydown", onDown)
      window.removeEventListener("keyup", onUp)
      window.removeEventListener("blur", clear)
    }
  }, [listenKey])

  const isPressed = controlledPressed ?? internalPressed

  return (
    <kbd
      data-slot="keycap"
      data-pressed={isPressed ? "true" : undefined}
      className={cn(
        "inline-flex size-6 shrink-0 items-center justify-center rounded-[var(--radius-sm)] bg-[var(--surface-l3)] font-mono text-[11.5px] font-medium text-foreground/85 tabular-nums select-none transition-[transform,box-shadow,background-color] duration-[90ms] ease-[var(--rc-ease-out)] motion-reduce:transition-none",
        isPressed
          ? "translate-y-[1.5px] bg-[var(--surface-well)] shadow-[0_0_0_1px_color-mix(in_srgb,var(--foreground)_14%,transparent),inset_0_1px_2px_color-mix(in_srgb,var(--foreground)_10%,transparent)] motion-reduce:translate-y-0"
          : "shadow-[0_1.5px_0_color-mix(in_srgb,var(--foreground)_12%,transparent),0_0_0_1px_color-mix(in_srgb,var(--foreground)_10%,transparent),inset_0_1px_0_color-mix(in_srgb,#ffffff_85%,transparent)] dark:shadow-[0_1.5px_0_rgba(0,0,0,0.45),0_0_0_1px_rgba(255,255,255,0.10),inset_0_1px_0_rgba(255,255,255,0.10)]",
        className
      )}
      {...props}
    >
      {children}
    </kbd>
  )
}
