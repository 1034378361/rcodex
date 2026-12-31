import { cn } from "@/lib/utils"

/**
 * 「方案 A · 静谧编辑室」定制 SVG 图形资产库。
 * 全量走 --office-* CSS 变量，亮暗双主题自适应，零外链、零动态动画耗电。
 */

export type OfficeDocThumbType = "ppt" | "sheet" | "doc" | "image"
export type OfficeExpertBadgeType = "finance" | "slides" | "legal" | "visual" | "briefing"

export function AtelierAstrolabeWatermark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 460 460"
      fill="none"
      aria-hidden="true"
      className={cn("pointer-events-none select-none", className)}
    >
      <circle cx="240" cy="210" r="196" stroke="var(--office-ring-faint)" strokeWidth="1" />
      <circle cx="240" cy="210" r="148" stroke="var(--office-ring-line)" strokeWidth="1" />
      <circle
        cx="240"
        cy="210"
        r="102"
        stroke="var(--office-ring-line)"
        strokeWidth="1"
        strokeDasharray="3 6"
      />
      <ellipse
        cx="240"
        cy="210"
        rx="186"
        ry="64"
        transform="rotate(-24 240 210)"
        stroke="var(--office-ring-faint)"
        strokeWidth="1"
      />
      <line x1="240" y1="12" x2="240" y2="412" stroke="var(--office-ring-faint)" strokeWidth="1" />
      <line x1="36" y1="210" x2="444" y2="210" stroke="var(--office-ring-faint)" strokeWidth="1" />
      <circle cx="388" cy="144" r="3.5" fill="var(--office-vermilion)" opacity="0.72" />
      <circle cx="152" cy="306" r="2.5" fill="var(--office-ring-line)" />
    </svg>
  )
}

export function OfficeWorldArt({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 220 220" fill="none" aria-hidden="true" className={className}>
      <circle cx="132" cy="96" r="76" stroke="currentColor" strokeOpacity="0.09" strokeWidth="1" />
      <rect
        x="78"
        y="42"
        width="94"
        height="122"
        rx="10"
        transform="rotate(6 125 103)"
        fill="currentColor"
        fillOpacity="0.05"
        stroke="currentColor"
        strokeOpacity="0.14"
      />
      <rect
        x="64"
        y="48"
        width="96"
        height="124"
        rx="10"
        fill="var(--office-svg-paper-solid)"
        fillOpacity="0.92"
        stroke="var(--office-svg-paper-stroke)"
        strokeWidth="1.2"
      />
      <rect x="80" y="70" width="44" height="5" rx="2.5" fill="var(--office-svg-paper-ink)" fillOpacity="0.82" />
      <rect x="80" y="84" width="64" height="3" rx="1.5" fill="var(--office-svg-paper-ink)" fillOpacity="0.22" />
      <rect x="80" y="94" width="54" height="3" rx="1.5" fill="var(--office-svg-paper-ink)" fillOpacity="0.22" />
      <rect x="80" y="114" width="12" height="32" rx="3" fill="var(--office-svg-paper-bar)" />
      <rect x="98" y="124" width="12" height="22" rx="3" fill="var(--office-svg-paper-bar)" />
      <rect x="116" y="106" width="12" height="40" rx="3" fill="var(--office-vermilion)" />
      <circle cx="144" cy="70" r="9" fill="var(--office-vermilion)" />
    </svg>
  )
}

export function DevWorldArt({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 220 220" fill="none" aria-hidden="true" className={className}>
      <circle cx="128" cy="100" r="80" stroke="#F4F2EC" strokeOpacity="0.16" strokeWidth="1" />
      <circle
        cx="128"
        cy="100"
        r="56"
        stroke="#F4F2EC"
        strokeOpacity="0.12"
        strokeWidth="1"
        strokeDasharray="3 5"
      />
      <ellipse
        cx="128"
        cy="100"
        rx="76"
        ry="26"
        transform="rotate(-24 128 100)"
        stroke="#F4F2EC"
        strokeOpacity="0.22"
        strokeWidth="1"
      />
      <line x1="128" y1="16" x2="128" y2="184" stroke="#F4F2EC" strokeOpacity="0.10" />
      <line x1="44" y1="100" x2="212" y2="100" stroke="#F4F2EC" strokeOpacity="0.10" />
      <path
        d="M 106 124 V 96 A 14 14 0 0 1 120 82 H 136"
        stroke="#F4F2EC"
        strokeWidth="8"
        strokeLinecap="round"
      />
      <circle cx="132" cy="112" r="7.5" fill="var(--brand-dot)" />
      <circle cx="192" cy="68" r="3" fill="var(--brand-dot)" />
    </svg>
  )
}

export function DocThumbSvg({
  type,
  small = false,
  className,
}: {
  type: OfficeDocThumbType
  small?: boolean
  className?: string
}) {
  const sizeCls = small ? "h-[35px] w-[48px]" : "h-[48px] w-[66px]"
  const baseCls = cn("shrink-0 drop-shadow-[0_1px_2px_rgba(22,20,16,0.08)]", sizeCls, className)

  if (type === "ppt") {
    return (
      <svg className={baseCls} viewBox="0 0 66 48" fill="none" aria-hidden="true">
        <rect
          x="2"
          y="4"
          width="62"
          height="40"
          rx="5"
          fill="var(--office-svg-paper)"
          stroke="var(--office-svg-paper-stroke)"
          strokeWidth="1.2"
        />
        <rect x="8" y="10" width="22" height="3.2" rx="1.6" fill="var(--office-svg-paper-ink)" />
        <rect x="8" y="16" width="14" height="2" rx="1" fill="var(--office-svg-paper-muted)" />
        <rect x="36" y="27" width="4.5" height="10" rx="1.2" fill="var(--office-svg-paper-bar)" />
        <rect x="42.5" y="23" width="4.5" height="14" rx="1.2" fill="var(--office-svg-paper-bar)" />
        <rect x="49" y="14" width="4.5" height="23" rx="1.2" fill="var(--office-vermilion)" />
        <rect x="55.5" y="20" width="4.5" height="17" rx="1.2" fill="var(--office-svg-paper-bar-hi)" />
        <circle cx="11" cy="35" r="2.2" fill="var(--office-vermilion)" />
      </svg>
    )
  }

  if (type === "sheet") {
    return (
      <svg className={baseCls} viewBox="0 0 66 48" fill="none" aria-hidden="true">
        <rect
          x="2"
          y="4"
          width="62"
          height="40"
          rx="5"
          fill="var(--office-svg-paper)"
          stroke="var(--office-svg-sheet-stroke)"
          strokeWidth="1.2"
        />
        <rect x="3" y="5" width="60" height="9" rx="4" fill="var(--office-svg-sheet-head)" />
        <line x1="22" y1="14" x2="22" y2="43" stroke="var(--office-svg-sheet-grid)" strokeWidth="1" />
        <line x1="44" y1="14" x2="44" y2="43" stroke="var(--office-svg-sheet-grid)" strokeWidth="1" />
        <line x1="3" y1="24" x2="63" y2="24" stroke="var(--office-svg-sheet-grid)" strokeWidth="1" />
        <line x1="3" y1="34" x2="63" y2="34" stroke="var(--office-svg-sheet-grid)" strokeWidth="1" />
        <rect
          x="44.5"
          y="24.5"
          width="18"
          height="9"
          fill="var(--office-svg-sheet-hi)"
          stroke="var(--office-vermilion)"
          strokeWidth="1"
        />
        <rect x="7" y="18" width="10" height="2" rx="1" fill="var(--office-svg-paper-muted)" />
        <rect x="7" y="28" width="11" height="2" rx="1" fill="var(--office-svg-paper-muted)" />
        <circle cx="57" cy="9.5" r="2.3" fill="var(--success)" />
      </svg>
    )
  }

  if (type === "doc") {
    return (
      <svg className={baseCls} viewBox="0 0 66 48" fill="none" aria-hidden="true">
        <path
          d="M12 4H46L54 12V44H12V4Z"
          fill="var(--office-svg-paper)"
          stroke="var(--office-svg-doc-stroke)"
          strokeWidth="1.2"
          strokeLinejoin="round"
        />
        <path
          d="M46 4V12H54"
          fill="var(--office-svg-doc-fold)"
          stroke="var(--office-svg-doc-stroke)"
          strokeWidth="1.1"
          strokeLinejoin="round"
        />
        <rect x="18" y="14" width="20" height="2.8" rx="1.4" fill="var(--office-svg-paper-ink)" />
        <rect x="18" y="21" width="28" height="2" rx="1" fill="var(--office-svg-paper-muted)" />
        <rect x="18" y="27" width="12" height="3.2" rx="1" fill="var(--office-svg-rev-del)" />
        <line x1="18" y1="28.6" x2="30" y2="28.6" stroke="var(--destructive-foreground)" strokeWidth="1" />
        <rect x="32" y="27" width="15" height="3.2" rx="1" fill="var(--office-svg-rev-add)" />
        <rect x="18" y="34" width="22" height="2" rx="1" fill="var(--office-svg-paper-muted)" />
      </svg>
    )
  }

  return (
    <svg className={baseCls} viewBox="0 0 66 48" fill="none" aria-hidden="true">
      <rect x="2" y="4" width="62" height="40" rx="5" fill="#1D1C1A" />
      <circle cx="44" cy="19" r="10" fill="var(--office-vermilion)" opacity="0.88" />
      <circle cx="41" cy="16" r="4" fill="#FF9E7F" opacity="0.55" />
      <path d="M2 36L20 22L34 32L44 25L64 38V44H2V36Z" fill="#2E2B27" />
      <line
        x1="33"
        y1="4"
        x2="33"
        y2="44"
        stroke="#FFFFFF"
        strokeOpacity="0.55"
        strokeWidth="1"
        strokeDasharray="2 2"
      />
      <circle cx="33" cy="24" r="3.5" fill="#FFFFFF" />
    </svg>
  )
}

export function ExpertBadgeSvg({
  badge,
  small = false,
  className,
}: {
  badge: OfficeExpertBadgeType
  small?: boolean
  className?: string
}) {
  const sizeCls = small ? "size-[30px] rounded-[10px]" : "size-[46px] rounded-[10px]"
  const baseCls = cn("block shrink-0", sizeCls, className)

  if (badge === "finance") {
    return (
      <svg className={baseCls} viewBox="0 0 52 52" fill="none" aria-hidden="true">
        <rect width="52" height="52" rx="14" fill="var(--office-badge-finance-bg)" />
        <path
          d="M14 36V26M23 36V19M32 36V23"
          stroke="var(--office-badge-finance-ink)"
          strokeWidth="3.2"
          strokeLinecap="round"
        />
        <circle cx="38" cy="17" r="4.5" fill="var(--office-vermilion)" />
      </svg>
    )
  }

  if (badge === "slides") {
    return (
      <svg className={baseCls} viewBox="0 0 52 52" fill="none" aria-hidden="true">
        <rect width="52" height="52" rx="14" fill="var(--office-badge-slides-bg)" />
        <rect
          x="13"
          y="16"
          width="26"
          height="18"
          rx="4"
          stroke="var(--office-badge-slides-ink)"
          strokeWidth="2.6"
        />
        <path
          d="M18 39H34"
          stroke="var(--office-badge-slides-ink)"
          strokeWidth="2.6"
          strokeLinecap="round"
        />
        <circle cx="31" cy="25" r="4" fill="var(--office-vermilion)" />
      </svg>
    )
  }

  if (badge === "legal") {
    return (
      <svg className={baseCls} viewBox="0 0 52 52" fill="none" aria-hidden="true">
        <rect width="52" height="52" rx="14" fill="var(--office-badge-legal-bg)" />
        <path
          d="M15 20H37M26 14V37M18 37H34"
          stroke="var(--office-badge-legal-ink)"
          strokeWidth="2.6"
          strokeLinecap="round"
        />
        <circle cx="17" cy="28" r="3.2" stroke="var(--office-badge-legal-ink)" strokeWidth="2.2" />
        <circle cx="35" cy="28" r="3.2" fill="var(--office-vermilion)" />
      </svg>
    )
  }

  if (badge === "visual") {
    return (
      <svg className={baseCls} viewBox="0 0 52 52" fill="none" aria-hidden="true">
        <rect width="52" height="52" rx="14" fill="var(--office-badge-visual-bg)" />
        <circle cx="24" cy="26" r="11" stroke="var(--office-badge-visual-ink)" strokeWidth="2.6" />
        <path
          d="M24 15A11 11 0 0 1 35 26"
          stroke="var(--office-vermilion)"
          strokeWidth="3"
          strokeLinecap="round"
        />
        <circle cx="36" cy="17" r="3.5" fill="var(--office-vermilion)" />
      </svg>
    )
  }

  return (
    <svg className={baseCls} viewBox="0 0 52 52" fill="none" aria-hidden="true">
      <rect width="52" height="52" rx="14" fill="var(--office-badge-briefing-bg)" />
      <circle
        cx="26"
        cy="26"
        r="12"
        stroke="var(--office-badge-briefing-ink)"
        strokeWidth="2.5"
        strokeDasharray="18 5"
      />
      <path
        d="M26 19V26L31 29"
        stroke="var(--office-badge-briefing-ink)"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="36" cy="16" r="3.5" fill="var(--office-vermilion)" />
    </svg>
  )
}
