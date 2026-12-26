import * as React from "react"
import { cn } from "@/lib/utils"

export type OfficeEmptyGlyph = "files" | "schedule" | "tasks" | "employee"

function EmptyGlyphSvg({ glyph }: { glyph: OfficeEmptyGlyph }) {
  if (glyph === "employee") {
    return (
      <svg
        width="44"
        height="44"
        viewBox="0 0 44 44"
        fill="none"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect
          x="7"
          y="8"
          width="30"
          height="28"
          rx="8"
          fill="var(--office-svg-paper)"
          stroke="var(--office-svg-paper-stroke)"
          strokeWidth="1.25"
        />
        <circle
          cx="18"
          cy="19"
          r="4"
          stroke="var(--office-svg-paper-bar-hi)"
          strokeWidth="1.4"
        />
        <path
          d="M12.5 29c1.2-3 3.2-4.5 5.5-4.5s4.3 1.5 5.5 4.5"
          stroke="var(--office-svg-paper-bar-hi)"
          strokeWidth="1.4"
          strokeLinecap="round"
        />
        <line
          x1="27"
          y1="17"
          x2="32"
          y2="17"
          stroke="var(--office-svg-paper-bar)"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
        <line
          x1="27"
          y1="23"
          x2="32"
          y2="23"
          stroke="var(--office-svg-paper-bar)"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
        <circle cx="31" cy="29" r="2.5" fill="var(--office-vermilion)" />
      </svg>
    )
  }

  if (glyph === "schedule") {
    return (
      <svg
        width="44"
        height="44"
        viewBox="0 0 44 44"
        fill="none"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect
          x="6"
          y="8"
          width="32"
          height="28"
          rx="8"
          fill="var(--office-svg-paper)"
          stroke="var(--office-svg-paper-stroke)"
          strokeWidth="1.25"
        />
        <line
          x1="14"
          y1="6"
          x2="14"
          y2="11"
          stroke="var(--office-svg-paper-bar-hi)"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
        <line
          x1="30"
          y1="6"
          x2="30"
          y2="11"
          stroke="var(--office-svg-paper-bar-hi)"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
        <line
          x1="13"
          y1="19"
          x2="31"
          y2="19"
          stroke="var(--office-svg-paper-bar)"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
        <line
          x1="13"
          y1="26"
          x2="24"
          y2="26"
          stroke="var(--office-svg-paper-bar)"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
        <circle cx="30" cy="26" r="2.75" fill="var(--office-vermilion)" />
      </svg>
    )
  }

  if (glyph === "tasks") {
    return (
      <svg
        width="44"
        height="44"
        viewBox="0 0 44 44"
        fill="none"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect
          x="8"
          y="7"
          width="28"
          height="30"
          rx="8"
          fill="var(--office-svg-paper)"
          stroke="var(--office-svg-paper-stroke)"
          strokeWidth="1.25"
        />
        <line
          x1="15"
          y1="16"
          x2="29"
          y2="16"
          stroke="var(--office-svg-paper-bar-hi)"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
        <line
          x1="15"
          y1="23"
          x2="26"
          y2="23"
          stroke="var(--office-svg-paper-bar)"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
        <circle cx="15" cy="30" r="2.25" fill="var(--office-vermilion)" />
        <line
          x1="20"
          y1="30"
          x2="29"
          y2="30"
          stroke="var(--office-svg-paper-bar)"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      </svg>
    )
  }

  return (
    <svg
      width="44"
      height="44"
      viewBox="0 0 44 44"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect
        x="11"
        y="6"
        width="24"
        height="30"
        rx="6"
        fill="var(--office-card-warm)"
        stroke="var(--office-svg-paper-stroke)"
        strokeWidth="1.15"
        opacity="0.72"
      />
      <rect
        x="8"
        y="10"
        width="25"
        height="28"
        rx="6"
        fill="var(--office-svg-paper)"
        stroke="var(--office-svg-paper-stroke)"
        strokeWidth="1.25"
      />
      <line
        x1="14"
        y1="19"
        x2="27"
        y2="19"
        stroke="var(--office-svg-paper-bar-hi)"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <line
        x1="14"
        y1="25"
        x2="23"
        y2="25"
        stroke="var(--office-svg-paper-bar)"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <circle cx="27" cy="31" r="2.5" fill="var(--office-vermilion)" />
    </svg>
  )
}

/**
 * 统一微线条精致空态（双主题暖纸变量 + 单枚朱砂微点，零外链）。
 */
export function OfficeEmptyState({
  glyph = "files",
  title,
  description,
  action,
  compact = false,
  className,
}: {
  glyph?: OfficeEmptyGlyph
  title: string
  description?: string
  action?: React.ReactNode
  compact?: boolean
  className?: string
}) {
  return (
    <div
      className={cn(
        "office-card-surface flex flex-col items-center justify-center rounded-2xl text-center",
        compact ? "gap-2 px-5 py-7" : "gap-2.5 px-6 py-12",
        className
      )}
    >
      <EmptyGlyphSvg glyph={glyph} />
      <div className="text-[14px] font-medium text-[var(--office-fg)]">{title}</div>
      {description && (
        <p className="max-w-[300px] text-[12px] leading-relaxed text-[var(--office-fg-muted)]">
          {description}
        </p>
      )}
      {action && <div className="pt-1">{action}</div>}
    </div>
  )
}
