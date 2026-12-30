import * as React from "react"
import { AnimatePresence, m, useReducedMotion } from "motion/react"
import { cn } from "@/lib/utils"

export interface AiShimmerStatusProps {
  /** 仅真实运行态启用 1.9s 暖光扫过；完成后 0ms 切回静谧正文 */
  running: boolean
  label: React.ReactNode
  /** 变化时触发纵向柔切动画（如「正在检索… → 正在生成…」） */
  stageKey?: string
  className?: string
}

/**
 * AI 思考扫光 + 阶段文案纵向柔切指示条。
 * 窗口切至后台或开启减弱动效时自动静默静止，严禁常驻闪光。
 */
export function AiShimmerStatus({
  running,
  label,
  stageKey,
  className,
}: AiShimmerStatusProps) {
  const shouldReduceMotion = useReducedMotion()
  const key = stageKey ?? (typeof label === "string" ? label : "stage")

  return (
    <span
      data-slot="ai-shimmer-status"
      data-running={running ? "true" : undefined}
      className={cn(
        "relative inline-flex min-w-0 items-center overflow-hidden align-middle",
        className
      )}
    >
      <AnimatePresence mode="popLayout" initial={false}>
        <m.span
          key={key}
          initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
          transition={
            shouldReduceMotion
              ? { duration: 0 }
              : { duration: 0.22, ease: [0.22, 1, 0.36, 1] }
          }
          className={cn(
            "inline-block max-w-full min-w-0 truncate",
            // 扫光直接挂在文本承载节点上，避免外层 background-clip: text 与子合成层冲突导致文字隐身。
            running && "rc-ai-shimmer-text"
          )}
        >
          {label}
        </m.span>
      </AnimatePresence>
    </span>
  )
}
