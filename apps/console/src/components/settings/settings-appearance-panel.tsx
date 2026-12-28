import * as React from "react"
import { CheckIcon, PaletteIcon } from "lucide-react"
import { UiStylePackSection } from "@/components/plugins/ui-style-pack-section"
import { SettingsThemeMiniPreview } from "@/components/settings/settings-mini-previews"
import { toast } from "@/components/ui/toast"
import { THEME_ACCENT_OPTIONS, useTheme, type ThemeMode } from "@/lib/theme"
import {
  deriveCustomAccentTokens,
  normalizeCustomAccentHex,
} from "@/lib/theme-color-utils"
import {
  restoreDefaultStylePack,
  useUiStylePacks,
} from "@/lib/ui-style-pack-runtime"
import { cn } from "@/lib/utils"
import type { SettingsShellVariant } from "@/components/settings/settings-registry"

const MODE_OPTIONS: ReadonlyArray<{
  id: ThemeMode
  label: string
}> = [
  { id: "light", label: "浅色" },
  { id: "dark", label: "暗色" },
  { id: "system", label: "跟随系统" },
]

/**
 * 统一「外观」面板（双态 100% 复用）：
 * - 启用非默认风格包时置顶高对比实底逃生条
 * - 浅/暗/跟随三联微缩窗口选择卡
 * - 主题强调色（5 圆点 + 自定义 Hex + 当前色名回显）与实时配色预览条
 * - 迁回后的 3 套官方风格包 + 自定义风格包导入/导出/恢复默认
 */
export function SettingsAppearancePanel({
  variant,
}: {
  variant: SettingsShellVariant
}) {
  const isOffice = variant === "office"
  const {
    mode,
    resolved,
    accent,
    customAccent,
    setMode,
    setAccent,
    setCustomAccent,
  } = useTheme()
  const { activePack, isDefault } = useUiStylePacks()
  const [hexDraft, setHexDraft] = React.useState(customAccent)
  const [hoveredAccentLabel, setHoveredAccentLabel] = React.useState<string | null>(null)
  const colorInputRef = React.useRef<HTMLInputElement | null>(null)

  React.useEffect(() => {
    setHexDraft(customAccent)
  }, [customAccent])

  const customPreview = React.useMemo(
    () => deriveCustomAccentTokens(customAccent, resolved),
    [customAccent, resolved]
  )

  const activeAccentMeta = React.useMemo(() => {
    if (accent === "custom") {
      return { label: `自定义 ${customAccent.toUpperCase()}` }
    }
    const found = THEME_ACCENT_OPTIONS.find((opt) => opt.id === accent)
    return { label: found?.label ?? "极简石墨" }
  }, [accent, customAccent])

  const commitHexDraft = () => {
    const normalized = normalizeCustomAccentHex(hexDraft)
    if (normalized) {
      setCustomAccent(normalized)
      setHexDraft(normalized)
    } else {
      setHexDraft(customAccent)
    }
  }

  return (
    <div className="flex flex-col gap-6">
      {/* 防锁死高对比实底逃生条（不受异常自定义风格变量干扰） */}
      {!isDefault && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[#18181B] px-3.5 py-2.5 text-xs text-[#FFFFFF]">
          <span className="truncate font-medium">当前风格：{activePack.name}</span>
          <button
            type="button"
            onClick={() => {
              void restoreDefaultStylePack()
              toast.add({ title: "已恢复默认风格", type: "info" })
            }}
            className="inline-flex h-7 shrink-0 items-center justify-center rounded-md bg-[#FFFFFF] px-3 text-xs font-semibold text-[#141414] transition-colors hover:bg-[#E4E4E7] max-sm:min-h-[44px]"
          >
            恢复默认
          </button>
        </div>
      )}

      {/* 外观模式三联微缩卡 + 主题强调色 + 实时预览条 */}
      <div>
        <h3
          className={cn(
            "mb-2 px-1 text-xs font-medium",
            isOffice ? "text-[var(--office-fg-muted)]" : "text-muted-foreground"
          )}
        >
          基础外观
        </h3>
        <div
          className={cn(
            "divide-y overflow-hidden rounded-2xl",
            isOffice
              ? "office-card-surface divide-[var(--office-hairline)]"
              : "divide-border/50 bg-card"
          )}
        >
          {/* 外观模式三联微缩窗口卡 */}
          <div data-settings-anchor="theme-mode" className="flex flex-col gap-3 p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] font-medium">外观模式</span>
              {mode === "system" && (
                <span
                  className={cn(
                    "text-xs tabular-nums",
                    isOffice ? "text-[var(--office-fg-muted)]" : "text-muted-foreground"
                  )}
                >
                  当前：{resolved === "dark" ? "暗色" : "浅色"}
                </span>
              )}
            </div>

            <div
              role="radiogroup"
              aria-label="外观模式"
              className="grid grid-cols-3 gap-2.5"
            >
              {MODE_OPTIONS.map((opt) => {
                const active = mode === opt.id
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setMode(opt.id)}
                    className={cn(
                      "flex min-h-[88px] flex-col gap-2 rounded-xl p-2 text-left transition-[box-shadow,background-color] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      isOffice
                        ? active
                          ? "bg-[var(--office-muted)] ring-[1.5px] ring-[var(--office-primary)]/75"
                          : "bg-[var(--office-muted)]/50 hover:bg-[var(--office-muted)]"
                        : active
                          ? "bg-muted ring-[1.5px] ring-primary/75"
                          : "bg-muted/50 hover:bg-muted"
                    )}
                  >
                    <SettingsThemeMiniPreview
                      mode={opt.id}
                      accentColor="var(--primary)"
                      variant={variant}
                    />
                    <span className="flex w-full items-center justify-center gap-1.5 pb-0.5 text-xs font-medium">
                      <span
                        className={cn(
                          active
                            ? isOffice
                              ? "font-semibold text-[var(--office-fg)]"
                              : "font-semibold text-foreground"
                            : isOffice
                              ? "text-[var(--office-fg-secondary)]"
                              : "text-muted-foreground"
                        )}
                      >
                        {opt.label}
                      </span>
                      {active && (
                        <span
                          aria-hidden="true"
                          className={cn(
                            "flex size-3.5 shrink-0 items-center justify-center rounded-full",
                            isOffice
                              ? "bg-[var(--office-primary)] text-[var(--office-primary-fg)]"
                              : "bg-primary text-primary-foreground"
                          )}
                        >
                          <CheckIcon className="size-2.5 stroke-[3]" />
                        </span>
                      )}
                    </span>
                  </button>
                )
              })}
            </div>
          </div>

          {/* 主题强调色 + 实时配色预览条 */}
          <div data-settings-anchor="theme-accent" className="flex flex-col gap-3.5 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[13px] font-medium">主题强调色</span>
              <span
                className={cn(
                  "text-xs font-medium tabular-nums",
                  isOffice ? "text-[var(--office-fg-secondary)]" : "text-muted-foreground"
                )}
              >
                {hoveredAccentLabel ?? activeAccentMeta.label}
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div
                role="radiogroup"
                aria-label="主题强调色"
                className="flex flex-wrap items-center gap-1"
              >
                {THEME_ACCENT_OPTIONS.map((opt) => {
                  const active = accent === opt.id
                  const swatch =
                    resolved === "dark" && opt.darkSwatch ? opt.darkSwatch : opt.swatch
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      aria-label={opt.label}
                      title={opt.label}
                      onMouseEnter={() => setHoveredAccentLabel(opt.label)}
                      onMouseLeave={() => setHoveredAccentLabel(null)}
                      onClick={() => setAccent(opt.id)}
                      className="inline-flex size-9 items-center justify-center rounded-full max-sm:size-11"
                    >
                      <span
                        className={cn(
                          "flex size-7 items-center justify-center rounded-full transition-shadow",
                          resolved === "dark" && opt.darkSwatch
                            ? "text-background"
                            : "text-white",
                          active &&
                            (isOffice
                              ? "ring-2 ring-[var(--office-fg)] ring-offset-2 ring-offset-[var(--office-card)]"
                              : "ring-2 ring-primary ring-offset-2 ring-offset-card")
                        )}
                        style={{ backgroundColor: swatch }}
                      >
                        {active && <CheckIcon className="size-3.5 stroke-[2.5]" />}
                      </span>
                    </button>
                  )
                })}

                <button
                  type="button"
                  role="radio"
                  aria-checked={accent === "custom"}
                  aria-label="自定义强调色"
                  title="自定义强调色"
                  onMouseEnter={() => setHoveredAccentLabel(`自定义 ${customAccent.toUpperCase()}`)}
                  onMouseLeave={() => setHoveredAccentLabel(null)}
                  onClick={() => {
                    if (accent === "custom") {
                      colorInputRef.current?.click()
                    } else {
                      setAccent("custom")
                    }
                  }}
                  className="inline-flex size-9 items-center justify-center rounded-full max-sm:size-11"
                >
                  <span
                    className={cn(
                      "flex size-7 items-center justify-center rounded-full transition-shadow",
                      accent === "custom" &&
                        (isOffice
                          ? "ring-2 ring-[var(--office-fg)] ring-offset-2 ring-offset-[var(--office-card)]"
                          : "ring-2 ring-primary ring-offset-2 ring-offset-card")
                    )}
                    style={
                      accent === "custom"
                        ? {
                            backgroundColor: customPreview.primary,
                            color: customPreview.primaryForeground,
                          }
                        : {
                            background:
                              "conic-gradient(from 90deg, #D94E2A, #F59E0B, #10B981, #3B82F6, #8B5CF6, #D94E2A)",
                            color: "#FFFFFF",
                          }
                    }
                  >
                    {accent === "custom" ? (
                      <CheckIcon className="size-3.5 stroke-[2.5]" />
                    ) : (
                      <PaletteIcon className="size-3.5" />
                    )}
                  </span>
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                <label
                  className="relative inline-flex size-8 shrink-0 cursor-pointer overflow-hidden rounded-md shadow-2xs max-sm:size-11"
                  style={{ backgroundColor: customAccent }}
                  title="打开取色器"
                >
                  <input
                    ref={colorInputRef}
                    type="color"
                    value={customAccent}
                    aria-label="选择自定义主题色"
                    onChange={(e) => {
                      setAccent("custom")
                      setCustomAccent(e.target.value)
                    }}
                    className="absolute inset-0 size-full cursor-pointer opacity-0"
                  />
                </label>
                <input
                  type="text"
                  value={hexDraft}
                  onChange={(e) => {
                    const next = e.target.value
                    setHexDraft(next)
                    const normalized = normalizeCustomAccentHex(next)
                    if (normalized && next.trim().replace(/^#/, "").length === 6) {
                      setAccent("custom")
                      setCustomAccent(normalized)
                    }
                  }}
                  onBlur={commitHexDraft}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault()
                      commitHexDraft()
                    }
                  }}
                  maxLength={7}
                  spellCheck={false}
                  aria-label="输入十六进制强调色"
                  placeholder="#D94E2A"
                  className={cn(
                    "h-8 w-[104px] rounded-lg px-2.5 font-mono text-xs uppercase outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:min-h-[44px]",
                    isOffice
                      ? "bg-[var(--office-muted)] text-[var(--office-fg)]"
                      : "bg-muted text-foreground"
                  )}
                />
              </div>
            </div>

            {/* 实时配色预览条（4 个高频真实落点毫秒级联动） */}
            <div
              data-accent-live-preview="true"
              className={cn(
                "flex min-h-[56px] flex-wrap items-center justify-between gap-3 rounded-xl px-3.5 py-2.5",
                isOffice ? "bg-[var(--office-muted)]" : "bg-muted"
              )}
            >
              <span
                className={cn(
                  "text-[11.5px] font-medium",
                  isOffice ? "text-[var(--office-fg-muted)]" : "text-muted-foreground"
                )}
              >
                实时预览
              </span>
              <div className="flex flex-wrap items-center gap-3">
                {/* 1. 主行动按钮（直接复用当前生效语义变量，保证全预设与自定义色亮暗双主题 WCAG AA） */}
                <span className="inline-flex h-7 items-center rounded-full bg-[var(--primary)] px-3 text-xs font-semibold text-[var(--primary-foreground)] shadow-2xs">
                  开始任务
                </span>
                {/* 2. 选中导航浮卡 */}
                <span
                  className={cn(
                    "inline-flex h-7 items-center rounded-lg px-2.5 text-xs font-semibold shadow-[0_1px_2px_rgb(20_20_19/6%)] dark:shadow-none",
                    isOffice
                      ? "bg-[var(--office-card)] text-[var(--office-fg)]"
                      : "bg-card text-foreground dark:bg-secondary/95"
                  )}
                >
                  选中导航
                </span>
                {/* 3. 处理中呼吸微点 */}
                <span
                  className={cn(
                    "inline-flex items-center gap-1.5 text-xs",
                    isOffice ? "text-[var(--office-fg-secondary)]" : "text-muted-foreground"
                  )}
                >
                  <span
                    aria-hidden="true"
                    className="size-2 animate-pulse rounded-full bg-[var(--primary)] motion-reduce:animate-none"
                  />
                  <span>处理中</span>
                </span>
                {/* 4. 柔和语义标记 */}
                <span
                  className={cn(
                    "inline-flex h-6 items-center rounded-full px-2.5 text-[11px] font-medium",
                    isOffice
                      ? "bg-[var(--office-card)] text-[var(--office-fg)]"
                      : "bg-card text-foreground"
                  )}
                >
                  <span
                    aria-hidden="true"
                    className="mr-1.5 size-1.5 rounded-full bg-[var(--primary)]"
                  />
                  <span>已启用</span>
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 迁回后的 3 套官方风格包 + 自定义风格包管理 */}
      <div data-settings-anchor="style-packs" className="rounded-2xl">
        <UiStylePackSection variant={variant} />
      </div>
    </div>
  )
}
