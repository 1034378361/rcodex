import * as React from "react"
import { m, useReducedMotion } from "motion/react"
import { cn } from "@/lib/utils"

export interface TrailSegmentedOption<T extends string> {
  value: T
  label: React.ReactNode
  icon?: React.ReactNode
  disabled?: boolean
  ariaLabel?: string
  i18nIgnore?: boolean
}

export interface TrailSegmentedProps<T extends string> {
  value: T
  onValueChange: (value: T) => void
  options: ReadonlyArray<TrailSegmentedOption<T>>
  "aria-label": string
  layoutId?: string
  size?: "sm" | "xs"
  fullWidth?: boolean
  disabled?: boolean
  className?: string
  itemClassName?: string
  trackClassName?: string
  thumbClassName?: string
}

const SEGMENTED_SPRING = {
  type: "spring" as const,
  stiffness: 460,
  damping: 36,
  mass: 0.8,
}

/**
 * 全站 2–5 项互斥切换唯一标准原语（SSOT）：
 * - 外轨 S-Well 凹槽（p-[3px] R12），内项 28px R9（紧凑 xs 档 22px R6）；
 * - 选中滑块为 L3 实体浮块，通过 `motion` `layoutId` 临界阻尼弹簧连续跟手滑移；
 * - 支持键盘左右/上下方向键、Home/End 焦点漫游与 WAI-ARIA radiogroup 语义；
 * - `prefers-reduced-motion: reduce` 下自动降级为瞬时切换。
 */
export function TrailSegmented<T extends string>({
  value,
  onValueChange,
  options,
  "aria-label": ariaLabel,
  layoutId,
  size = "sm",
  fullWidth = false,
  disabled = false,
  className,
  itemClassName,
  trackClassName,
  thumbClassName,
}: TrailSegmentedProps<T>) {
  const autoId = React.useId()
  const resolvedLayoutId = layoutId ?? `trail-segmented-${autoId}`
  const shouldReduceMotion = useReducedMotion()
  const itemRefs = React.useRef<Array<HTMLButtonElement | null>>([])
  const trackRef = React.useRef<HTMLDivElement | null>(null)
  const [thumbRadiusPx, setThumbRadiusPx] = React.useState<number>(size === "sm" ? 11 : 8)
  const activeIndex = options.findIndex((opt) => opt.value === value)

  // Motion correctBorderRadius 仅识别数值或纯 px 字符串（传 calc(...) 会跳过 FLIP 圆角逆缩放），
  // 因此在客户端同步从外轨真实计算 borderRadius 与 padding，输出精确 px 数值并随视口/风格包联动。
  React.useLayoutEffect(() => {
    const track = trackRef.current
    if (!track || typeof window === "undefined" || typeof window.getComputedStyle !== "function") {
      return
    }
    const fallbackInset = size === "sm" ? 3 : 2
    const measure = () => {
      const style = window.getComputedStyle(track)
      const outerRadius = Number.parseFloat(style.borderTopLeftRadius)
      if (!Number.isFinite(outerRadius)) return
      const padInset = Number.parseFloat(style.paddingTop)
      const inset = Number.isFinite(padInset) ? padInset : fallbackInset
      const next = Math.max(0, Math.round((outerRadius - inset) * 100) / 100)
      setThumbRadiusPx((prev) => (prev === next ? prev : next))
    }
    measure()
    window.addEventListener("resize", measure)
    const mo =
      typeof MutationObserver === "function"
        ? new MutationObserver(measure)
        : null
    mo?.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-ui-style-pack", "style", "class"],
    })
    return () => {
      window.removeEventListener("resize", measure)
      mo?.disconnect()
    }
  }, [size, trackClassName])

  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
    const count = options.length
    if (count === 0) return
    let step: number
    if (event.key === "ArrowRight" || event.key === "ArrowDown") step = 1
    else if (event.key === "ArrowLeft" || event.key === "ArrowUp") step = -1
    else if (event.key === "Home") {
      event.preventDefault()
      const first = options.findIndex((opt) => !opt.disabled && !disabled)
      if (first >= 0) {
        itemRefs.current[first]?.focus()
        if (options[first]!.value !== value) onValueChange(options[first]!.value)
      }
      return
    } else if (event.key === "End") {
      event.preventDefault()
      for (let i = count - 1; i >= 0; i -= 1) {
        if (!options[i]?.disabled && !disabled) {
          itemRefs.current[i]?.focus()
          if (options[i]!.value !== value) onValueChange(options[i]!.value)
          return
        }
      }
      return
    } else {
      return
    }

    event.preventDefault()
    for (let offset = 1; offset <= count; offset += 1) {
      const nextIdx = (idx + step * offset + count) % count
      const opt = options[nextIdx]
      if (opt && !opt.disabled && !disabled) {
        itemRefs.current[nextIdx]?.focus()
        if (opt.value !== value) onValueChange(opt.value)
        break
      }
    }
  }

  return (
    <div
      ref={trackRef}
      role="radiogroup"
      aria-label={ariaLabel}
      data-slot="trail-segmented"
      data-size={size}
      className={cn(
        "relative inline-flex items-center gap-[2px] bg-[var(--surface-well)] shadow-[var(--rc-elev-well)] select-none",
        size === "sm"
          ? "rounded-[var(--radius-xl)] p-[3px]"
          : "rounded-[var(--radius-lg)] p-[2px]",
        fullWidth && "flex w-full",
        trackClassName,
        className
      )}
    >
      {options.map((opt, idx) => {
        const active = opt.value === value
        const itemDisabled = disabled || Boolean(opt.disabled)
        return (
          <button
            key={opt.value}
            ref={(el) => {
              itemRefs.current[idx] = el
            }}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={opt.ariaLabel}
            tabIndex={active || (activeIndex === -1 && idx === 0) ? 0 : -1}
            disabled={itemDisabled}
            data-i18n-ignore={opt.i18nIgnore ? "true" : undefined}
            onClick={() => {
              if (!itemDisabled && !active) onValueChange(opt.value)
            }}
            onKeyDown={(e) => handleKeyDown(e, idx)}
            className={cn(
              "relative z-10 inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap font-medium outline-none transition-colors duration-[var(--rc-motion-micro)] motion-reduce:transition-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
              size === "sm"
                ? "h-7 rounded-[calc(var(--radius-xl)-3px)] px-2.5 text-[12.5px]"
                : "h-[22px] rounded-[calc(var(--radius-lg)-2px)] px-2 text-xs [&_svg]:size-3 [&_svg]:shrink-0",
              fullWidth && "min-w-0 flex-1",
              active
                ? "font-semibold text-foreground"
                : "text-muted-foreground hover:text-foreground",
              itemClassName
            )}
          >
            {active && (
              <m.span
                layoutId={resolvedLayoutId}
                aria-hidden="true"
                style={{ borderRadius: thumbRadiusPx }}
                transition={shouldReduceMotion ? { duration: 0 } : SEGMENTED_SPRING}
                className={cn(
                  "pointer-events-none absolute inset-0 -z-10 bg-[image:var(--surface-l3-bg)] bg-[var(--surface-l3)] shadow-[var(--rc-elev-l3)]",
                  size === "sm"
                    ? "rounded-[calc(var(--radius-xl)-3px)]"
                    : "rounded-[calc(var(--radius-lg)-2px)]",
                  thumbClassName
                )}
              />
            )}
            {opt.icon}
            {opt.label}
          </button>
        )
      })}
    </div>
  )
}
