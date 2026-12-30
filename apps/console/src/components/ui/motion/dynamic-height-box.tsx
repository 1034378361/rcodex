import * as React from "react"
import { m, useReducedMotion } from "motion/react"
import { cn } from "@/lib/utils"

const HEIGHT_SPRING = {
  type: "spring" as const,
  stiffness: 380,
  damping: 36,
  mass: 0.85,
}

export interface DynamicHeightBoxProps {
  className?: string
  contentClassName?: string
  children: React.ReactNode
}

/**
 * 动态高度平滑变形容器（基于 `ResizeObserver` + `motion` 临界阻尼弹簧）：
 * - 内部输入控件聚焦期自动冻结高度动画，避免打字增行时抖动；
 * - `prefers-reduced-motion: reduce` 下直切高度。
 */
export function DynamicHeightBox({
  className,
  contentClassName,
  children,
}: DynamicHeightBoxProps) {
  const shouldReduceMotion = useReducedMotion()
  const innerRef = React.useRef<HTMLDivElement | null>(null)
  const [height, setHeight] = React.useState<number | "auto">("auto")
  const [inputFocused, setInputFocused] = React.useState(false)
  const [isAnimating, setIsAnimating] = React.useState(false)

  React.useLayoutEffect(() => {
    const node = innerRef.current
    if (!node || typeof ResizeObserver === "undefined") return
    let rafId: number | null = null
    const sync = () => {
      const next = Math.round(node.getBoundingClientRect().height)
      if (next > 0) setHeight((prev) => (prev === next ? prev : next))
    }
    const scheduleSync = () => {
      if (rafId !== null) return
      rafId = requestAnimationFrame(() => {
        rafId = null
        sync()
      })
    }
    sync()
    const observer = new ResizeObserver(scheduleSync)
    observer.observe(node)
    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId)
      observer.disconnect()
    }
  }, [])

  const handleFocusCapture = (event: React.FocusEvent<HTMLDivElement>) => {
    const target = event.target
    if (
      target instanceof HTMLElement &&
      (target.isContentEditable ||
        target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA")
    ) {
      setInputFocused(true)
    }
  }

  const handleBlurCapture = (event: React.FocusEvent<HTMLDivElement>) => {
    const next = event.relatedTarget
    if (!(next instanceof Node) || !event.currentTarget.contains(next)) {
      setInputFocused(false)
    }
  }

  const instant = shouldReduceMotion || inputFocused

  React.useEffect(() => {
    if (instant) setIsAnimating(false)
  }, [instant])

  return (
    <m.div
      data-slot="dynamic-height-box"
      animate={{ height }}
      initial={false}
      transition={instant ? { duration: 0 } : HEIGHT_SPRING}
      onAnimationStart={() => {
        if (!instant) setIsAnimating(true)
      }}
      onAnimationComplete={() => setIsAnimating(false)}
      onFocusCapture={handleFocusCapture}
      onBlurCapture={handleBlurCapture}
      className={cn(isAnimating && !instant ? "overflow-hidden" : "overflow-visible", className)}
    >
      <div ref={innerRef} className={cn("min-w-0", contentClassName)}>
        {children}
      </div>
    </m.div>
  )
}
