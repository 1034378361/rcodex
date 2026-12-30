import { cn } from "@/lib/utils"

export type TrailEmptySceneryRoute = "sessions" | "groups" | "taskbots" | "fallback"

/**
 * 空态舞台精工线性矢量徽标（纯 CSS Token 驱动、零像素位图、零硬编码 hex）：
 * - 标准档 `48×48`（R14），紧凑档 `compact` `40×40`（R10）；
 * - L2 光学瓷面底座 + `--brand-dot` 点睛微点，自动适配亮/暗双主题与自定义主色。
 */
export function TrailEmptyScenery({
  route = "fallback",
  compact = false,
  className,
}: {
  route?: TrailEmptySceneryRoute
  compact?: boolean
  className?: string
}) {
  return (
    <div
      data-slot="trail-empty-scenery"
      data-scenery-route={route}
      aria-hidden="true"
      className={cn(
        "pointer-events-none inline-flex shrink-0 items-center justify-center border-0 bg-[var(--surface-l2)] shadow-[var(--rc-elev-l2)] select-none",
        compact
          ? "size-10 rounded-[var(--radius-lg)]"
          : "size-12 rounded-[var(--radius-xl)]",
        className
      )}
    >
      <svg
        viewBox="0 0 48 48"
        fill="none"
        aria-hidden="true"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={compact ? "size-8" : "size-10"}
      >
        {route === "sessions" ? (
          <>
            <rect
              x="9"
              y="10"
              width="30"
              height="28"
              rx="7"
              fill="var(--surface-l0)"
              stroke="var(--border)"
              strokeWidth="1.2"
            />
            <path
              d="M15.5 19.5L19.5 22.5L15.5 25.5"
              stroke="var(--foreground)"
              strokeOpacity="0.78"
              strokeWidth="1.5"
            />
            <line
              x1="22.5"
              y1="25.5"
              x2="29"
              y2="25.5"
              stroke="var(--foreground)"
              strokeOpacity="0.78"
              strokeWidth="1.5"
            />
            <line
              x1="15.5"
              y1="15.5"
              x2="23"
              y2="15.5"
              stroke="var(--muted-foreground)"
              strokeOpacity="0.58"
              strokeWidth="1.4"
            />
            <line
              x1="15.5"
              y1="31"
              x2="26.5"
              y2="31"
              stroke="var(--muted-foreground)"
              strokeOpacity="0.58"
              strokeWidth="1.4"
            />
            <circle cx="32" cy="31" r="2.6" fill="var(--brand-dot)" />
          </>
        ) : route === "groups" ? (
          <>
            <rect
              x="9"
              y="10"
              width="30"
              height="28"
              rx="7"
              fill="var(--surface-l0)"
              stroke="var(--border)"
              strokeWidth="1.2"
            />
            <path
              d="M20.2 22.8C23.5 22.2 25.2 19.6 28.1 18.6"
              stroke="var(--muted-foreground)"
              strokeOpacity="0.58"
              strokeWidth="1.4"
            />
            <path
              d="M20.2 25.6C23.5 26.2 25.2 28.8 28.1 29.8"
              stroke="var(--muted-foreground)"
              strokeOpacity="0.58"
              strokeWidth="1.4"
            />
            <circle
              cx="17.5"
              cy="24.2"
              r="4.2"
              stroke="var(--foreground)"
              strokeOpacity="0.78"
              strokeWidth="1.5"
            />
            <circle
              cx="31.2"
              cy="17.8"
              r="3.2"
              stroke="var(--foreground)"
              strokeOpacity="0.78"
              strokeWidth="1.5"
            />
            <circle
              cx="31.2"
              cy="30.6"
              r="3.2"
              stroke="var(--foreground)"
              strokeOpacity="0.78"
              strokeWidth="1.5"
            />
            <circle cx="21" cy="20.4" r="2.4" fill="var(--brand-dot)" />
          </>
        ) : route === "taskbots" ? (
          <>
            <rect
              x="8"
              y="10"
              width="32"
              height="28"
              rx="7"
              fill="var(--surface-l0)"
              stroke="var(--border)"
              strokeWidth="1.2"
            />
            <circle
              cx="18.2"
              cy="21"
              r="3.6"
              stroke="var(--foreground)"
              strokeOpacity="0.78"
              strokeWidth="1.5"
            />
            <path
              d="M12.6 30.8C13.6 27.6 15.8 26.2 18.2 26.2C20.6 26.2 22.8 27.6 23.8 30.8"
              stroke="var(--foreground)"
              strokeOpacity="0.78"
              strokeWidth="1.5"
            />
            <line
              x1="27"
              y1="20"
              x2="34.5"
              y2="20"
              stroke="var(--muted-foreground)"
              strokeOpacity="0.58"
              strokeWidth="1.4"
            />
            <line
              x1="27"
              y1="24.8"
              x2="32.5"
              y2="24.8"
              stroke="var(--muted-foreground)"
              strokeOpacity="0.58"
              strokeWidth="1.4"
            />
            <circle cx="32.8" cy="30.6" r="2.6" fill="var(--brand-dot)" />
          </>
        ) : (
          <>
            <rect
              x="12"
              y="8"
              width="26"
              height="26"
              rx="6"
              fill="var(--surface-l0)"
              stroke="var(--border)"
              strokeWidth="1.2"
              strokeOpacity="0.75"
            />
            <rect
              x="9"
              y="12"
              width="28"
              height="26"
              rx="7"
              fill="var(--surface-l0)"
              stroke="var(--border)"
              strokeWidth="1.2"
            />
            <line
              x1="15"
              y1="20.5"
              x2="29"
              y2="20.5"
              stroke="var(--foreground)"
              strokeOpacity="0.78"
              strokeWidth="1.5"
            />
            <line
              x1="15"
              y1="26"
              x2="24"
              y2="26"
              stroke="var(--muted-foreground)"
              strokeOpacity="0.58"
              strokeWidth="1.4"
            />
            <circle cx="30.5" cy="31" r="2.6" fill="var(--brand-dot)" />
          </>
        )}
      </svg>
    </div>
  )
}

/**
 * 大舞台右上角极轻几何水印（绝对定位零纵向占位，浅色 6% / 暗色 8% 透明度）。
 */
export function TrailEmptyWatermark({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 360 360"
      fill="none"
      className={cn(
        "pointer-events-none absolute -top-20 -right-20 size-[280px] text-foreground opacity-[0.06] select-none sm:-top-24 sm:-right-20 sm:size-[360px] dark:opacity-[0.08]",
        className
      )}
    >
      <circle cx="210" cy="150" r="142" stroke="currentColor" strokeWidth="1" />
      <circle
        cx="210"
        cy="150"
        r="102"
        stroke="currentColor"
        strokeWidth="1"
        strokeDasharray="4 6"
      />
      <circle cx="210" cy="150" r="56" stroke="currentColor" strokeWidth="1" />
      <line x1="210" y1="8" x2="210" y2="292" stroke="currentColor" strokeWidth="1" />
      <line x1="68" y1="150" x2="352" y2="150" stroke="currentColor" strokeWidth="1" />
      <path d="M126 234L294 66" stroke="currentColor" strokeWidth="1" />
      <circle cx="210" cy="150" r="4" fill="currentColor" />
    </svg>
  )
}
