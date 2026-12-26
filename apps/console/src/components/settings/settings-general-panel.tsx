import * as React from "react"
import {
  BriefcaseIcon,
  CheckIcon,
  ChevronRightIcon,
  TerminalSquareIcon,
} from "lucide-react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Switch } from "@/components/ui/switch"
import { toast } from "@/components/ui/toast"
import { useI18n } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import { updateOfficePreferences } from "@/office/office-api"
import {
  applyWorkspacePluginToggle,
  OFFICE_UI_PLUGIN_ID,
} from "@/shells/workspace-plugin-registry"
import type { SettingsShellVariant } from "@/components/settings/settings-registry"

export interface SettingsGeneralPanelProps {
  variant: SettingsShellVariant
  /** 仅研发态：底部额度栏状态与切换回调 */
  showQuotaBar?: boolean
  onToggleQuotaBar?: () => void
  /** 当前版本摘要 */
  currentVersion?: string
  hasGatewayUpdate?: boolean
  onOpenAbout: () => void
  /** 办公态切回研发模式时复用外层回调；研发态切入办公模式时使用 applyWorkspacePluginToggle */
  onSwitchToDev?: () => void
  /** 存在未保存草稿时，模式切换确认框附加 1 行提醒 */
  hasUnsavedDraft?: boolean
}

/**
 * 统一「常规」首屏：
 * 1. 界面模式并列双大卡（办公模式 / 研发模式 + 零毛玻璃实底确认弹窗）
 * 2. 通用无框列表卡（界面语言 / 研发态底部额度栏 / 当前版本快链）
 */
export function SettingsGeneralPanel({
  variant,
  showQuotaBar = false,
  onToggleQuotaBar,
  currentVersion,
  hasGatewayUpdate = false,
  onOpenAbout,
  onSwitchToDev,
  hasUnsavedDraft = false,
}: SettingsGeneralPanelProps) {
  const isOffice = variant === "office"
  const { isEnglish, setLocale } = useI18n()
  const [confirmTarget, setConfirmTarget] = React.useState<SettingsShellVariant | null>(null)

  const handleCardClick = (target: SettingsShellVariant) => {
    if (target === variant) return
    setConfirmTarget(target)
  }

  const handleConfirmSwitch = () => {
    const target = confirmTarget
    setConfirmTarget(null)
    if (!target || target === variant) return

    if (target === "office") {
      applyWorkspacePluginToggle(OFFICE_UI_PLUGIN_ID, true, {
        persistRemote: (preferredShell) => updateOfficePreferences({ preferredShell }),
        onRemoteError: () => {
          toast.add({ title: "已切换，偏好同步稍后重试", type: "info" })
        },
      })
      toast.add({ title: "已切换至办公模式", type: "success" })
      return
    }

    if (onSwitchToDev) {
      onSwitchToDev()
      return
    }
    applyWorkspacePluginToggle(OFFICE_UI_PLUGIN_ID, false, {
      devReturnPath: "sessions",
      persistRemote: (preferredShell) => updateOfficePreferences({ preferredShell }),
      onRemoteError: () => {
        toast.add({ title: "已切换，偏好同步稍后重试", type: "info" })
      },
    })
    toast.add({ title: "已切换至研发模式", type: "success" })
  }

  const modeCards: ReadonlyArray<{
    id: SettingsShellVariant
    title: string
    desc: string
    icon: React.ComponentType<{ className?: string }>
  }> = [
    {
      id: "office",
      title: "办公模式",
      desc: "文档、简报与语音协作",
      icon: BriefcaseIcon,
    },
    {
      id: "dev",
      title: "研发模式",
      desc: "完整开发与系统治理",
      icon: TerminalSquareIcon,
    },
  ]

  const targetTitle = confirmTarget === "office" ? "办公模式" : "研发模式"

  return (
    <div className="flex flex-col gap-6">
      {/* 1. 界面模式并列双大卡 */}
      <div data-settings-anchor="shell-mode" className="rounded-2xl">
        <h3
          className={cn(
            "mb-2 px-1 text-xs font-medium",
            isOffice ? "text-[var(--office-fg-muted)]" : "text-muted-foreground"
          )}
        >
          界面模式
        </h3>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {modeCards.map((card) => {
            const Icon = card.icon
            const selected = variant === card.id
            return (
              <button
                key={card.id}
                type="button"
                aria-pressed={selected}
                onClick={() => handleCardClick(card.id)}
                className={cn(
                  "flex flex-col gap-3 rounded-2xl p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  isOffice
                    ? selected
                      ? "office-card-surface ring-[1.5px] ring-[var(--office-primary)]/50"
                      : "office-card-surface opacity-85 hover:opacity-100"
                    : selected
                      ? "bg-card ring-[1.5px] ring-primary/50 shadow-xs"
                      : "bg-card/80 hover:bg-card"
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={cn(
                      "flex size-8 items-center justify-center rounded-[9px]",
                      selected
                        ? isOffice
                          ? "bg-[var(--office-vermilion-soft)] text-[var(--office-vermilion-text)]"
                          : "bg-primary/10 text-foreground"
                        : isOffice
                          ? "bg-[var(--office-muted)] text-[var(--office-fg-muted)]"
                          : "bg-muted text-muted-foreground"
                    )}
                  >
                    <Icon className="size-4" />
                  </span>
                  {selected && (
                    <span
                      aria-hidden="true"
                      className={cn(
                        "flex size-5 items-center justify-center rounded-full",
                        isOffice
                          ? "bg-[var(--office-primary)] text-[var(--office-primary-fg)]"
                          : "bg-primary text-primary-foreground"
                      )}
                    >
                      <CheckIcon className="size-3 stroke-[2.5]" />
                    </span>
                  )}
                </div>
                <div className="flex flex-col gap-0.5">
                  <span
                    className={cn(
                      "text-sm font-semibold",
                      isOffice ? "text-[var(--office-fg)]" : "text-foreground"
                    )}
                  >
                    {card.title}
                  </span>
                  <span
                    className={cn(
                      "text-xs",
                      isOffice ? "text-[var(--office-fg-muted)]" : "text-muted-foreground"
                    )}
                  >
                    {card.desc}
                  </span>
                </div>
              </button>
            )
          })}
        </div>
      </div>

      {/* 2. 通用无框列表卡 */}
      <div>
        <h3
          className={cn(
            "mb-2 px-1 text-xs font-medium",
            isOffice ? "text-[var(--office-fg-muted)]" : "text-muted-foreground"
          )}
        >
          通用
        </h3>
        <div
          className={cn(
            "divide-y overflow-hidden rounded-2xl",
            isOffice
              ? "office-card-surface divide-[var(--office-hairline)]"
              : "divide-border/50 bg-card"
          )}
        >
          {/* 界面语言 */}
          <div
            data-settings-anchor="language"
            className="flex min-h-[52px] flex-wrap items-center justify-between gap-3 px-4 py-3"
          >
            <span className="text-[13px] font-medium">界面语言</span>
            <div
              role="radiogroup"
              aria-label="界面语言"
              className={cn(
                "inline-flex rounded-[9px] p-0.5",
                isOffice ? "bg-[var(--office-muted)]" : "bg-muted"
              )}
            >
              {(
                [
                  { id: "zh", label: "中文" },
                  { id: "en", label: "EN" },
                ] as const
              ).map((opt) => {
                const active = (opt.id === "en") === isEnglish
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    data-i18n-ignore={opt.id === "zh" ? "true" : undefined}
                    onClick={() => setLocale(opt.id)}
                    className={cn(
                      "inline-flex h-7 min-w-[54px] items-center justify-center rounded-[7px] px-2.5 text-xs font-medium transition-colors max-sm:min-h-[44px]",
                      active
                        ? isOffice
                          ? "bg-[var(--office-seg-active)] text-[var(--office-fg)] shadow-2xs"
                          : "bg-card text-foreground shadow-2xs"
                        : isOffice
                          ? "text-[var(--office-fg-secondary)] hover:text-[var(--office-fg)]"
                          : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {opt.label}
                  </button>
                )
              })}
            </div>
          </div>

          {/* 底部额度栏（仅研发态） */}
          {!isOffice && onToggleQuotaBar && (
            <div
              data-settings-anchor="quota-bar"
              className="flex min-h-[52px] items-center justify-between gap-3 px-4 py-3"
            >
              <span className="text-[13px] font-medium">底部额度栏</span>
              <Switch
                checked={showQuotaBar}
                onCheckedChange={() => onToggleQuotaBar()}
                aria-label="底部额度栏"
              />
            </div>
          )}

          {/* 当前版本摘要行（点击跳转关于） */}
          <button
            type="button"
            onClick={onOpenAbout}
            className={cn(
              "flex min-h-[52px] w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors",
              isOffice ? "hover:bg-[var(--office-muted)]/60" : "hover:bg-accent/50"
            )}
          >
            <span className="text-[13px] font-medium">当前版本</span>
            <span className="flex items-center gap-2">
              <span
                className={cn(
                  "font-mono text-xs tabular-nums",
                  isOffice ? "text-[var(--office-fg-muted)]" : "text-muted-foreground"
                )}
              >
                {currentVersion ? `v${currentVersion.replace(/^v/, "")}` : "查看详情"}
              </span>
              {hasGatewayUpdate && (
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--warning-foreground)]">
                  <span
                    aria-hidden="true"
                    className="size-1.5 rounded-full bg-[var(--warning-foreground)]"
                  />
                  <span>有更新</span>
                </span>
              )}
              <ChevronRightIcon
                className={cn(
                  "size-4 shrink-0",
                  isOffice ? "text-[var(--office-fg-muted)]" : "text-muted-foreground"
                )}
              />
            </span>
          </button>
        </div>
      </div>

      {/* 零毛玻璃实底模式切换确认弹窗 */}
      <Dialog open={confirmTarget !== null} onOpenChange={(o) => !o && setConfirmTarget(null)}>
        <DialogContent
          disableBlur
          showCloseButton={false}
          className={cn(
            "w-[min(400px,calc(100vw-2rem))] rounded-2xl p-5 shadow-xl ring-1",
            isOffice
              ? "border-0 bg-[var(--office-card)] text-[var(--office-fg)] ring-[var(--office-hairline-strong)]"
              : "border-0 bg-card text-foreground ring-border/70"
          )}
        >
          <DialogHeader className="gap-0">
            <DialogTitle className="text-[15px] font-semibold">
              切换至{targetTitle}？
            </DialogTitle>
            <DialogDescription
              className={cn(
                "mt-2 text-[13px] leading-relaxed",
                isOffice ? "text-[var(--office-fg-secondary)]" : "text-muted-foreground"
              )}
            >
              账号、智能体与本地文件将完整保留，可随时在设置中切回。
            </DialogDescription>
            {hasUnsavedDraft && (
              <p className="mt-2 text-xs font-medium text-[var(--warning-foreground)]">
                当前页面存在未保存更改，切换将放弃这些修改。
              </p>
            )}
          </DialogHeader>
          <DialogFooter className="mt-5 flex-row items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setConfirmTarget(null)}
              className={cn(
                "inline-flex h-9 items-center justify-center rounded-[10px] px-4 text-xs font-medium transition-colors max-sm:min-h-[44px]",
                isOffice
                  ? "bg-[var(--office-muted)] text-[var(--office-fg)] hover:bg-[var(--office-hover)]"
                  : "bg-secondary text-secondary-foreground hover:bg-accent"
              )}
            >
              取消
            </button>
            <button
              type="button"
              onClick={handleConfirmSwitch}
              className={cn(
                "inline-flex h-9 items-center justify-center rounded-full px-4 text-xs font-semibold transition-opacity hover:opacity-90 max-sm:min-h-[44px]",
                isOffice
                  ? "bg-[var(--office-primary)] text-[var(--office-primary-fg)]"
                  : "bg-primary text-primary-foreground"
              )}
            >
              确认切换
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
