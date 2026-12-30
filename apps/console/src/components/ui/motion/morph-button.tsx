import * as React from "react"
import { AnimatePresence, m, useReducedMotion } from "motion/react"
import { CheckIcon, CopyIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

const MORPH_SPRING = {
  type: "spring" as const,
  stiffness: 480,
  damping: 36,
  mass: 0.75,
}

export interface MorphButtonProps
  extends Omit<React.ComponentProps<typeof Button>, "children"> {
  stateKey: string
  children: React.ReactNode
}

/**
 * 原地状态机按钮：同一颗按钮在 `发送 → 停止`、`测试 → 检测中 → 已连接` 间原地柔焦切换，
 * 避免条件销毁重建造成坐标跳闪，减弱动效下直切。
 */
export function MorphButton({
  stateKey,
  className,
  children,
  ...props
}: MorphButtonProps) {
  const shouldReduceMotion = useReducedMotion()

  return (
    <Button
      className={cn("relative overflow-hidden", className)}
      {...props}
    >
      <AnimatePresence mode="wait" initial={false}>
        <m.span
          key={stateKey}
          initial={
            shouldReduceMotion
              ? { opacity: 1 }
              : { opacity: 0, scale: 0.85, filter: "blur(2px)" }
          }
          animate={{ opacity: 1, scale: 1, filter: "blur(0px)" }}
          exit={
            shouldReduceMotion
              ? { opacity: 0 }
              : { opacity: 0, scale: 0.85, filter: "blur(2px)" }
          }
          transition={shouldReduceMotion ? { duration: 0 } : MORPH_SPRING}
          className="inline-flex items-center justify-center gap-1.5"
        >
          {children}
        </m.span>
      </AnimatePresence>
    </Button>
  )
}

export interface CopyMorphButtonProps
  extends Omit<React.ComponentProps<typeof Button>, "children"> {
  copied: boolean
  onCopy: () => void
  copyLabel?: string
  copiedLabel?: string
  iconOnly?: boolean
}

/**
 * 专用 `Copy ⇄ Check` 柔焦形变按钮：`scale(0.85→1) + blur(2px→0)`。
 */
export function CopyMorphButton({
  copied,
  onCopy,
  copyLabel = "复制",
  copiedLabel = "已复制",
  iconOnly = true,
  size = iconOnly ? "icon-sm" : "sm",
  variant = "ghost",
  className,
  onClick,
  ...props
}: CopyMorphButtonProps) {
  return (
    <MorphButton
      type="button"
      stateKey={copied ? "copied" : "copy"}
      variant={variant}
      size={size}
      aria-label={copied ? copiedLabel : copyLabel}
      title={copied ? copiedLabel : copyLabel}
      onClick={(event) => {
        onClick?.(event)
        if (event.defaultPrevented) return
        onCopy()
      }}
      className={cn(copied && "text-success-foreground", className)}
      {...props}
    >
      {copied ? (
        <CheckIcon className="size-3.5" />
      ) : (
        <CopyIcon className="size-3.5" />
      )}
      {!iconOnly && <span>{copied ? copiedLabel : copyLabel}</span>}
    </MorphButton>
  )
}
