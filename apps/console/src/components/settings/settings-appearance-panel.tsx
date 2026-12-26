import * as React from "react"
import { CheckIcon, MonitorIcon, MoonIcon, PaletteIcon, SunIcon } from "lucide-react"
import { UiStylePackSection } from "@/components/plugins/ui-style-pack-section"
import { THEME_ACCENT_OPTIONS, useTheme, type ThemeMode } from "@/lib/theme"
import {
  deriveCustomAccentTokens,
  normalizeCustomAccentHex,
} from "@/lib/theme-color-utils"
import {
  restoreDefaultStylePack,
  useUiStylePacks,
} from "@/lib/ui-style-pack-runtime"
import { toast } from "@/components/ui/toast"
import { cn } from "@/lib/utils"
import type { SettingsShellVariant } from "@/components/settings/settings-registry"

const MODE_OPTIONS: ReadonlyArray<{
  id: ThemeMode
  label: string
  icon: React.ComponentType<{ className?: string }>
}> = [
  { id: "light", label: "浅色", icon: SunIcon },
  { id: "dark", label: "暗色", icon: MoonIcon },
  { id: "system", label: "跟随系统", icon: MonitorIcon },
]

/**
 * 统一「外观」面板（双态 100% 复用）：
 * - 启用非默认风格包时置顶高对比实底逃生条
 * - 外观模式（浅/暗/跟随）+ 主题强调色（5 圆点 + 自定义 Hex）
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
  const colorInputRef = React.useRef<HTMLInputElement | null>(null)

  React.useEffect(() => {
    setHexDraft(customAccent)
  }, [customAccent])

  const customPreview = React.useMemo(
    () => deriveCustomAccentTokens(customAccent, resolved),
    [customAccent, resolved]
  )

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

      {/* 外观模式 + 主题强调色（合入单张无框分组卡） */}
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
          {/* 外观模式 */}
          <div
            data-settings-anchor="theme-mode"
            className="flex min-h-[52px] flex-wrap items-center justify-between gap-3 px-4 py-3"
          >
            <span className="text-[13px] font-medium">外观模式</span>
            <div
              role="radiogroup"
              aria-label="外观模式"
              className={cn(
                "inline-flex rounded-[9px] p-0.5",
                isOffice ? "bg-[var(--office-muted)]" : "bg-muted"
              )}
            >
              {MODE_OPTIONS.map((opt) => {
                const Icon = opt.icon
                const active = mode === opt.id
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setMode(opt.id)}
                    className={cn(
                      "inline-flex h-7 items-center justify-center gap-1.5 rounded-[7px] px-2.5 text-xs font-medium transition-colors max-sm:min-h-[44px]",
                      active
                        ? isOffice
                          ? "bg-[var(--office-seg-active)] text-[var(--office-fg)] shadow-2xs"
                          : "bg-card text-foreground shadow-2xs"
                        : isOffice
                          ? "text-[var(--office-fg-secondary)] hover:text-[var(--office-fg)]"
                          : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    <Icon className="size-3.5 shrink-0" />
                    <span>{opt.label}</span>
                  </button>
                )
              })}
            </div>
          </div>

          {/* 主题强调色 */}
          <div
            data-settings-anchor="theme-accent"
            className="flex min-h-[52px] flex-wrap items-center justify-between gap-3 px-4 py-3"
          >
            <span className="text-[13px] font-medium">主题强调色</span>
            <div className="flex flex-wrap items-center gap-2">
              <div
                role="radiogroup"
                aria-label="主题强调色"
                className="flex flex-wrap items-center gap-1.5"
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
                      onClick={() => setAccent(opt.id)}
                      className="inline-flex size-8 items-center justify-center rounded-full max-sm:size-11"
                    >
                      <span
                        className={cn(
                          "flex size-6 items-center justify-center rounded-full transition-shadow",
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
                        {active && <CheckIcon className="size-3 stroke-[2.5]" />}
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
                  onClick={() => {
                    if (accent === "custom") {
                      colorInputRef.current?.click()
                    } else {
                      setAccent("custom")
                    }
                  }}
                  className="inline-flex size-8 items-center justify-center rounded-full max-sm:size-11"
                >
                  <span
                    className={cn(
                      "flex size-6 items-center justify-center rounded-full transition-shadow",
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
                      <CheckIcon className="size-3 stroke-[2.5]" />
                    ) : (
                      <PaletteIcon className="size-3" />
                    )}
                  </span>
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                <label
                  className="relative inline-flex size-7 shrink-0 cursor-pointer overflow-hidden rounded-md shadow-2xs"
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
