import * as React from "react"
import { m, useReducedMotion } from "motion/react"
import { cn } from "@/lib/utils"

const ATTENTION_SAME_GROUP_SPRING = {
  type: "spring" as const,
  stiffness: 380,
  damping: 36,
  mass: 0.85,
}

const ATTENTION_CROSS_GROUP_SPRING = {
  type: "spring" as const,
  stiffness: 320,
  damping: 32,
  mass: 0.9,
}

export interface AttentionListGroupProps extends React.ComponentProps<"div"> {
  label?: React.ReactNode
  count?: number
}

/**
 * 注意力五态分组容器（SSOT：6px 呼吸间距、零项间 border-bottom 分隔线）。
 */
export function AttentionListGroup({
  label,
  count,
  className,
  children,
  ...props
}: AttentionListGroupProps) {
  return (
    <div
      data-slot="attention-list-group"
      className={cn("flex min-w-0 flex-col gap-1.5", className)}
      {...props}
    >
      {label != null && (
        <div className="flex items-center justify-between gap-2 px-1.5 pt-1 text-[11.5px] font-medium text-muted-foreground">
          <span className="truncate">{label}</span>
          {typeof count === "number" && (
            <span className="shrink-0 tabular-nums">{count}</span>
          )}
        </div>
      )}
      <div className="flex min-w-0 flex-col gap-1.5">{children}</div>
    </div>
  )
}

export interface AttentionListItemProps {
  layoutId?: string
  /** 跨组滑移使用更柔缓的 520ms 阻尼参数，同组重排使用 340ms 参数 */
  crossGroup?: boolean
  active?: boolean
  className?: string
  children: React.ReactNode
  onClick?: React.MouseEventHandler<HTMLDivElement>
}

/**
 * 注意力列表单项：基于 `motion` `layout="position"` 实现连续 FLIP 重排，
 * `R14` 圆角 + `L2` 光学海拔浮卡，减弱动效下自动降级为静止切换。
 */
export function AttentionListItem({
  layoutId,
  crossGroup = false,
  active = false,
  className,
  children,
  onClick,
}: AttentionListItemProps) {
  const shouldReduceMotion = useReducedMotion()

  return (
    <m.div
      layout={shouldReduceMotion ? false : "position"}
      layoutId={shouldReduceMotion ? undefined : layoutId}
      transition={
        shouldReduceMotion
          ? { duration: 0 }
          : crossGroup
            ? ATTENTION_CROSS_GROUP_SPRING
            : ATTENTION_SAME_GROUP_SPRING
      }
      data-slot="attention-list-item"
      data-active={active ? "true" : undefined}
      onClick={onClick}
      className={cn(
        "relative min-w-0 rounded-[var(--radius-xl)] px-[11px] py-[10px] transition-[background-color,box-shadow,color] duration-[var(--rc-motion-fast)] ease-[var(--rc-ease-out)] motion-reduce:transition-none",
        active
          ? "bg-[var(--surface-l2)] text-foreground shadow-[var(--rc-elev-l2)]"
          : "text-foreground/86 hover:bg-foreground/[0.045] hover:text-foreground dark:hover:bg-white/[0.055]",
        className
      )}
    >
      {children}
    </m.div>
  )
}
