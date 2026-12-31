import { cn } from "@/lib/utils"
import type { ThemeMode } from "@/lib/theme"
import type { SettingsShellVariant } from "@/components/settings/settings-registry"

/**
 * 设置中心轻量微缩示意图（纯内联 SVG，零外链、零运行时开销）。
 * 用于「常规」界面模式双大卡与「外观」浅/暗/跟随三联窗口卡。
 */

export function SettingsModeMiniPreview({
  mode,
  accentColor,
}: {
  mode: SettingsShellVariant
  accentColor?: string
}) {
  const accent = accentColor || (mode === "office" ? "var(--office-vermilion)" : "var(--primary)")

  if (mode === "office") {
    return (
      <div
        aria-hidden="true"
        className="flex h-[108px] w-full items-stretch overflow-hidden rounded-[11px] bg-[#ECEAE4] p-2 dark:bg-[#141311] dark:ring-1 dark:ring-inset dark:ring-white/10"
      >
        <svg
          viewBox="0 0 280 92"
          className="h-full w-full transition-[filter] dark:brightness-[0.84] dark:contrast-[0.96]"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          {/* 窗口主体（暖纸工作台） */}
          <rect x="0" y="0" width="280" height="92" rx="7" fill="#FAF9F5" />
          {/* 左栏员工/群微轨 */}
          <rect x="0" y="0" width="54" height="92" rx="7" fill="#F1EFE9" />
          <rect x="46" y="0" width="8" height="92" fill="#F1EFE9" />
          <line x1="54" y1="0" x2="54" y2="92" stroke="#E2DFD7" strokeWidth="1" />
          <circle cx="14" cy="14" r="3.5" fill={accent} />
          <rect x="22" y="12" width="24" height="4" rx="2" fill="#3D3A34" fillOpacity="0.65" />
          <rect x="8" y="27" width="38" height="12" rx="4" fill="#FFFFFF" />
          <rect x="8" y="27" width="2.5" height="12" rx="1.2" fill={accent} />
          <rect x="14" y="31.5" width="24" height="3" rx="1.5" fill="#3D3A34" fillOpacity="0.55" />
          <rect x="14" y="47" width="28" height="3" rx="1.5" fill="#8C877C" fillOpacity="0.45" />
          <rect x="14" y="57" width="22" height="3" rx="1.5" fill="#8C877C" fillOpacity="0.4" />
          <rect x="14" y="67" width="26" height="3" rx="1.5" fill="#8C877C" fillOpacity="0.35" />

          {/* 中央对话与 PPT 成品卡片 */}
          <rect x="65" y="10" width="84" height="12" rx="5" fill="#EFEDE7" />
          <rect x="72" y="14.5" width="56" height="3" rx="1.5" fill="#5E5A52" fillOpacity="0.65" />

          {/* 成品卡片（含迷你柱状图） */}
          <rect x="65" y="29" width="122" height="40" rx="6" fill="#FFFFFF" stroke="#E5E2DA" strokeWidth="1" />
          <rect x="72" y="36" width="16" height="16" rx="4" fill={accent} fillOpacity="0.14" />
          <rect x="76" y="45" width="2.5" height="4" rx="0.8" fill={accent} />
          <rect x="80" y="41" width="2.5" height="8" rx="0.8" fill={accent} />
          <rect x="84" y="43" width="2.5" height="6" rx="0.8" fill={accent} />
          <rect x="94" y="38" width="58" height="4" rx="2" fill="#2A2824" fillOpacity="0.8" />
          <rect x="94" y="46" width="40" height="3" rx="1.5" fill="#8C877C" fillOpacity="0.6" />
          <rect x="72" y="58" width="32" height="6" rx="3" fill={accent} fillOpacity="0.14" />
          <rect x="108" y="58" width="26" height="6" rx="3" fill="#EFEDE7" />

          {/* 底部轻量输入框 */}
          <rect x="65" y="75" width="122" height="11" rx="5.5" fill="#FFFFFF" stroke="#E5E2DA" strokeWidth="1" />
          <rect x="72" y="79" width="46" height="3" rx="1.5" fill="#ABA69B" fillOpacity="0.6" />
          <circle cx="180" cy="80.5" r="3.5" fill={accent} />

          {/* 右侧按需预览窗 */}
          <line x1="196" y1="0" x2="196" y2="92" stroke="#E5E2DA" strokeWidth="1" />
          <rect x="197" y="0" width="83" height="92" rx="7" fill="#FFFFFF" />
          <rect x="197" y="0" width="8" height="92" fill="#FFFFFF" />
          <rect x="206" y="10" width="64" height="44" rx="5" fill="#F5F3EE" stroke="#E5E2DA" strokeWidth="0.8" />
          <rect x="213" y="17" width="34" height="3.5" rx="1.75" fill="#3D3A34" fillOpacity="0.7" />
          <rect x="213" y="25" width="48" height="2.5" rx="1.25" fill="#8C877C" fillOpacity="0.5" />
          {/* 迷你柱状图 */}
          <rect x="214" y="42" width="6" height="6" rx="1.5" fill="#D5D0C5" />
          <rect x="223" y="38" width="6" height="10" rx="1.5" fill={accent} fillOpacity="0.55" />
          <rect x="232" y="34" width="6" height="14" rx="1.5" fill={accent} />
          <rect x="241" y="40" width="6" height="8" rx="1.5" fill="#D5D0C5" />
          <rect x="250" y="32" width="6" height="16" rx="1.5" fill={accent} fillOpacity="0.8" />
          <rect x="206" y="62" width="44" height="3.5" rx="1.75" fill="#8C877C" fillOpacity="0.45" />
          <rect x="206" y="70" width="60" height="3" rx="1.5" fill="#B5B0A6" fillOpacity="0.45" />
          <rect x="206" y="78" width="38" height="3" rx="1.5" fill="#B5B0A6" fillOpacity="0.4" />
        </svg>
      </div>
    )
  }

  return (
    <div
      aria-hidden="true"
      className="flex h-[108px] w-full items-stretch overflow-hidden rounded-[11px] bg-[#E8EBF0] p-2 dark:bg-[#090B0E]"
    >
      <svg
        viewBox="0 0 280 92"
        className="h-full w-full"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        {/* 深炭工程骨架 */}
        <rect x="0" y="0" width="280" height="92" rx="7" fill="#14171D" />
        {/* 左侧目录树 */}
        <rect x="0" y="0" width="60" height="92" rx="7" fill="#0F1116" />
        <rect x="52" y="0" width="8" height="92" fill="#0F1116" />
        <line x1="60" y1="0" x2="60" y2="92" stroke="#262B35" strokeWidth="1" />
        <circle cx="11" cy="12" r="2.2" fill="#F87171" />
        <circle cx="18" cy="12" r="2.2" fill="#FBBF24" />
        <circle cx="25" cy="12" r="2.2" fill="#34D399" />
        <rect x="10" y="24" width="32" height="3" rx="1.5" fill="#9CA3AF" fillOpacity="0.65" />
        <rect x="15" y="33" width="36" height="3" rx="1.5" fill="#60A5FA" fillOpacity="0.85" />
        <rect x="15" y="42" width="28" height="3" rx="1.5" fill="#6B7280" fillOpacity="0.65" />
        <rect x="15" y="51" width="33" height="3" rx="1.5" fill="#6B7280" fillOpacity="0.55" />
        <rect x="10" y="61" width="24" height="3" rx="1.5" fill="#9CA3AF" fillOpacity="0.5" />
        <rect x="15" y="70" width="30" height="3" rx="1.5" fill="#6B7280" fillOpacity="0.45" />

        {/* 中央代码 Diff 面板 */}
        <rect x="70" y="10" width="200" height="50" rx="5" fill="#1A1E26" stroke="#2A303C" strokeWidth="0.8" />
        {/* 顶部文件标签 */}
        <rect x="78" y="16" width="52" height="3.5" rx="1.75" fill="#CBD5E1" fillOpacity="0.7" />
        {/* 删减行（红） */}
        <rect x="74" y="25" width="192" height="9" rx="2" fill="#7F1D1D" fillOpacity="0.38" />
        <rect x="80" y="28" width="4" height="2.8" rx="1" fill="#F87171" />
        <rect x="88" y="28" width="76" height="2.8" rx="1.4" fill="#FCA5A5" fillOpacity="0.75" />
        {/* 新增行（绿） */}
        <rect x="74" y="36" width="192" height="9" rx="2" fill="#064E3B" fillOpacity="0.45" />
        <rect x="80" y="39" width="4" height="2.8" rx="1" fill="#34D399" />
        <rect x="88" y="39" width="108" height="2.8" rx="1.4" fill="#6EE7B7" fillOpacity="0.85" />
        {/* 普通行 */}
        <rect x="88" y="50" width="64" height="2.8" rx="1.4" fill="#94A3B8" fillOpacity="0.45" />

        {/* 底部终端与额度状态条 */}
        <rect x="70" y="66" width="200" height="19" rx="5" fill="#0D1015" stroke="#262B35" strokeWidth="0.8" />
        <circle cx="80" cy="75.5" r="2.5" fill="#34D399" />
        <rect x="87" y="74" width="64" height="3" rx="1.5" fill="#94A3B8" fillOpacity="0.75" />
        <rect x="196" y="72.5" width="66" height="6" rx="3" fill="#1F2530" />
        <rect x="196" y="72.5" width="42" height="6" rx="3" fill={accent} />
      </svg>
    </div>
  )
}

export function SettingsThemeMiniPreview({
  mode,
  accentColor,
  variant,
}: {
  mode: ThemeMode
  accentColor: string
  variant: SettingsShellVariant
}) {
  const lightBg = variant === "office" ? "#F7F6F2" : "#F5F7FA"
  const lightSide = variant === "office" ? "#EFECE6" : "#EAECEF"
  const lightCard = "#FFFFFF"
  const lightLine = variant === "office" ? "#DCD8CE" : "#DDE2E8"
  const lightInk = variant === "office" ? "#3F3C36" : "#374151"

  const darkBg = variant === "office" ? "#111215" : "#0F1218"
  const darkSide = variant === "office" ? "#17191E" : "#141820"
  const darkCard = variant === "office" ? "#1F2229" : "#1C212B"
  const darkLine = variant === "office" ? "#2D313B" : "#2A313F"
  const darkInk = "#CBD5E1"

  const renderWindow = (
    bg: string,
    side: string,
    card: string,
    line: string,
    ink: string,
    prefix: string
  ) => (
    <g key={prefix}>
      <rect x="0" y="0" width="96" height="56" rx="6" fill={bg} />
      <rect x="0" y="0" width="24" height="56" rx="6" fill={side} />
      <rect x="18" y="0" width="6" height="56" fill={side} />
      <line x1="24" y1="0" x2="24" y2="56" stroke={line} strokeWidth="1" />
      <circle cx="8" cy="11" r="2.2" fill={accentColor} />
      <rect x="13" y="9.5" width="7" height="3" rx="1.5" fill={ink} fillOpacity="0.45" />
      <rect x="5" y="20" width="14" height="3" rx="1.5" fill={accentColor} fillOpacity="0.7" />
      <rect x="5" y="28" width="12" height="2.6" rx="1.3" fill={ink} fillOpacity="0.3" />
      <rect x="5" y="35" width="10" height="2.6" rx="1.3" fill={ink} fillOpacity="0.25" />

      <rect x="31" y="10" width="58" height="20" rx="4" fill={card} stroke={line} strokeWidth="0.8" />
      <rect x="36" y="16" width="28" height="3" rx="1.5" fill={ink} fillOpacity="0.55" />
      <rect x="36" y="22" width="18" height="2.6" rx="1.3" fill={ink} fillOpacity="0.3" />
      <rect x="69" y="16" width="14" height="7" rx="3.5" fill={accentColor} />

      <rect x="31" y="35" width="58" height="12" rx="4" fill={card} stroke={line} strokeWidth="0.8" />
      <circle cx="38" cy="41" r="2" fill={accentColor} />
      <rect x="44" y="39.5" width="32" height="3" rx="1.5" fill={ink} fillOpacity="0.4" />
    </g>
  )

  return (
    <div
      aria-hidden="true"
      className={cn(
        "h-[56px] w-full overflow-hidden rounded-[9px] ring-1",
        variant === "office"
          ? "ring-[var(--office-hairline)]"
          : "ring-border/60"
      )}
    >
      <svg
        viewBox="0 0 96 56"
        className="h-full w-full"
        preserveAspectRatio="xMidYMid slice"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        {mode === "light" &&
          renderWindow(lightBg, lightSide, lightCard, lightLine, lightInk, "l")}
        {mode === "dark" &&
          renderWindow(darkBg, darkSide, darkCard, darkLine, darkInk, "d")}
        {mode === "system" && (
          <>
            <defs>
              <clipPath id={`sys-dark-${variant}`}>
                <polygon points="56,0 96,0 96,56 40,56" />
              </clipPath>
            </defs>
            {renderWindow(lightBg, lightSide, lightCard, lightLine, lightInk, "sl")}
            <g clipPath={`url(#sys-dark-${variant})`}>
              {renderWindow(darkBg, darkSide, darkCard, darkLine, darkInk, "sd")}
            </g>
            <line
              x1="56"
              y1="0"
              x2="40"
              y2="56"
              stroke="#FFFFFF"
              strokeOpacity="0.4"
              strokeWidth="1"
            />
          </>
        )}
      </svg>
    </div>
  )
}
