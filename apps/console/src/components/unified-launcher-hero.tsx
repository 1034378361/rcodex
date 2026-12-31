import * as React from "react"
import { useI18n } from "@/lib/i18n"

/**
 * 发起需求首页背景氛围层：
 * - 中上无框极轻暖光（全走 --brand-dot 语义 Token，零硬编码 hex、零壁纸位图）；
 * - 底部 3 条极细山径等高线与低地平线柔光。
 */
export function UnifiedLauncherBackdrop() {
  return (
    <>
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-[31%] left-1/2 z-[1] h-[300px] w-[min(560px,86vw)] -translate-x-1/2 -translate-y-1/2 blur-[28px]"
        style={{
          background:
            "radial-gradient(ellipse at center, color-mix(in srgb, var(--brand-dot) 13%, transparent) 0%, transparent 68%)",
        }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 z-[2] h-[40vh] min-h-[240px] overflow-hidden"
      >
        <div
          className="absolute -bottom-[90px] left-1/2 h-[280px] w-[min(940px,118vw)] -translate-x-1/2 blur-[26px]"
          style={{
            background:
              "radial-gradient(ellipse 56% 54% at 50% 62%, color-mix(in srgb, var(--brand-dot) 10%, transparent) 0%, transparent 72%)",
          }}
        />
        <svg
          viewBox="0 0 1440 360"
          preserveAspectRatio="none"
          fill="none"
          className="absolute inset-0 size-full"
        >
          <path
            d="M-40 258 C 210 194, 430 282, 720 226 C 1010 170, 1210 248, 1480 196"
            stroke="color-mix(in srgb, var(--foreground) 6.5%, transparent)"
            strokeWidth="1.2"
            vectorEffect="non-scaling-stroke"
          />
          <path
            d="M-40 302 C 260 238, 490 318, 760 262 C 1030 206, 1250 278, 1480 236"
            stroke="color-mix(in srgb, var(--foreground) 6.5%, transparent)"
            strokeWidth="1.1"
            strokeDasharray="5 7"
            vectorEffect="non-scaling-stroke"
          />
          <path
            d="M-40 336 C 300 284, 560 338, 820 296 C 1080 254, 1290 310, 1480 280"
            stroke="var(--brand-dot)"
            strokeOpacity="0.18"
            strokeWidth="1.1"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
      </div>
    </>
  )
}

/**
 * 原生极简裸浮 r-Branch 品牌问候区（54×54 官方雕塑徽标 + 单行克制问候）。
 * 彻底移除方块底座、英文小标与旋转靶环。
 */
export function UnifiedLauncherHero({
  greetingName,
}: {
  greetingName?: string
}) {
  const { t, isEnglish } = useI18n()
  const uid = React.useId().replace(/:/g, "")
  const strokeGradId = `rc-launcher-r-${uid}`
  const dotGradId = `rc-launcher-dot-${uid}`
  const cleanName = greetingName?.trim() || ""

  const greetingText = cleanName
    ? isEnglish
      ? `Welcome back, ${cleanName}. What shall we build?`
      : `${cleanName}，欢迎回来。你想推进什么？`
    : t("你想推进什么？")

  return (
    <div className="flex flex-col items-center gap-[18px] text-center">
      <svg
        viewBox="0 0 64 64"
        fill="none"
        aria-hidden="true"
        className="size-[54px]"
        style={{
          filter:
            "drop-shadow(0 10px 26px color-mix(in srgb, var(--brand-dot) 18%, transparent))",
        }}
      >
        <defs>
          <linearGradient
            id={strokeGradId}
            x1="20"
            y1="14"
            x2="36"
            y2="52"
            gradientUnits="userSpaceOnUse"
          >
            <stop
              offset="0%"
              stopColor="color-mix(in srgb, var(--foreground) 92%, transparent)"
            />
            <stop
              offset="100%"
              stopColor="color-mix(in srgb, var(--foreground) 34%, transparent)"
            />
          </linearGradient>
          <radialGradient id={dotGradId} cx="34%" cy="30%" r="72%">
            <stop
              offset="0%"
              stopColor="color-mix(in srgb, var(--brand-dot) 68%, var(--foreground) 32%)"
            />
            <stop offset="52%" stopColor="var(--brand-dot)" />
            <stop
              offset="100%"
              stopColor="color-mix(in srgb, var(--brand-dot) 72%, var(--background) 28%)"
            />
          </radialGradient>
        </defs>
        <path
          d="M 20 49 V 28 A 12 12 0 0 1 32 16 H 44"
          stroke={`url(#${strokeGradId})`}
          strokeWidth="8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="40" cy="40" r="7.2" fill={`url(#${dotGradId})`} />
      </svg>
      <h1
        data-i18n-ignore={cleanName ? "true" : undefined}
        className="m-0 text-[clamp(21px,2.3vw,26px)] leading-[1.32] font-semibold tracking-[-0.02em] text-foreground"
      >
        {greetingText}
      </h1>
    </div>
  )
}
