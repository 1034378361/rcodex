import * as React from "react"
import {
  ArrowRightIcon,
  ChevronRightIcon,
  ShieldCheckIcon,
} from "lucide-react"
import { SettingsModeMiniPreview } from "@/components/settings/settings-mini-previews"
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

const MODE_CARDS: ReadonlyArray<{
  id: SettingsShellVariant
  title: string
  scenario: string
  confirmChange: string
}> = [
  {
    id: "office",
    title: "办公模式",
    scenario: "汇报、文档与日常协作",
    confirmChange: "将进入文档与协作工作台，隐藏代码终端与运维入口。",
  },
  {
    id: "dev",
    title: "研发模式",
    scenario: "代码、终端与系统治理",
    confirmChange: "将进入完整开发控制台，展开代码会话与系统治理。",
  },
]

/**
 * 统一「常规」首屏：
 * 1. 界面模式场景化双大卡（微缩图 + 精简适用场景）
 * 2. 通用无框列表卡（界面语言 / 研发态底部额度栏说明 / 当前版本与健康态微标）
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

  const currentMeta = MODE_CARDS.find((c) => c.id === variant) ?? MODE_CARDS[0]
  const targetMeta = MODE_CARDS.find((c) => c.id === confirmTarget) ?? MODE_CARDS[1]
  const formattedVersion = currentVersion ? `v${currentVersion.replace(/^v/, "")}` : undefined

  return (
    <div className="flex flex-col gap-6">
      {/* 1. 界面模式场景化双大卡 */}
      <div data-settings-anchor="shell-mode" className="flex flex-col gap-2.5 rounded-2xl">
        <h3
          className={cn(
            "px-1 text-xs font-medium",
            isOffice ? "text-[var(--office-fg-muted)]" : "text-muted-foreground"
          )}
        >
          界面模式
        </h3>

        <div
          role="radiogroup"
          aria-label="界面模式"
          className="grid grid-cols-1 gap-3.5 sm:grid-cols-2"
        >
          {MODE_CARDS.map((card) => {
            const selected = variant === card.id
            return (
              <button
                key={card.id}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => handleCardClick(card.id)}
                className={cn(
                  "group flex flex-col gap-3 rounded-2xl p-4 text-left transition-[box-shadow,background-color,border-color] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  isOffice
                    ? selected
                      ? "bg-[var(--office-card)] ring-[1.5px] ring-[var(--office-primary)]/70"
                      : "bg-[var(--office-card)]"
                    : selected
                      ? "bg-card ring-[1.5px] ring-primary/70"
                      : "bg-card"
                )}
              >
                {/* 顶行状态锚点 */}
                <div className="flex h-6 items-center justify-between gap-2">
                  <span
                    className={cn(
                      "text-[14.5px] font-semibold tracking-tight",
                      isOffice ? "text-[var(--office-fg)]" : "text-foreground"
                    )}
                  >
                    {card.title}
                  </span>
                  {selected ? (
                    <span
                      className={cn(
                        "inline-flex items-center gap-1.5 text-xs font-semibold",
                        isOffice
                          ? "text-[var(--office-vermilion-text)]"
                          : "text-primary"
                      )}
                    >
                      <span
                        aria-hidden="true"
                        className={cn(
                          "size-1.5 rounded-full",
                          isOffice ? "bg-[var(--office-primary)]" : "bg-primary"
                        )}
                      />
                      <span>当前使用</span>
                    </span>
                  ) : (
                    <span
                      className={cn(
                        "inline-flex items-center gap-0.5 text-xs font-medium opacity-70 transition-opacity group-hover:opacity-100",
                        isOffice
                          ? "text-[var(--office-fg-secondary)]"
                          : "text-muted-foreground"
                      )}
                    >
                      <span>切换</span>
                      <ArrowRightIcon className="size-3" />
                    </span>
                  )}
                </div>

                {/* 微缩界面示意图 */}
                <SettingsModeMiniPreview mode={card.id} />

                {/* 精简适用场景 */}
                <p
                  className={cn(
                    "text-xs leading-snug",
                    isOffice ? "text-[var(--office-fg-secondary)]" : "text-muted-foreground"
                  )}
                >
                  {card.scenario}
                </p>
              </button>
            )
          })}
        </div>

        {/* 底部单行数据安全定心丸 */}
        <div
          className={cn(
            "flex items-center gap-1.5 px-1 text-xs",
            isOffice ? "text-[var(--office-fg-muted)]" : "text-muted-foreground"
          )}
        >
          <ShieldCheckIcon className="size-3.5 shrink-0" aria-hidden="true" />
          <span>切换保留账号、智能体与本地文件</span>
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
              ? "bg-[var(--office-card)] divide-[var(--office-hairline)]"
              : "divide-border/50 bg-card"
          )}
        >
          {/* 界面语言 */}
          <div
            data-settings-anchor="language"
            className="flex min-h-[54px] flex-wrap items-center justify-between gap-3 px-4 py-3"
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
                    onClick={() => {
                      if (active) return
                      setLocale(opt.id)
                      toast.add({
                        title: opt.id === "zh" ? "已切换为简体中文" : "Switched to English",
                        type: "info",
                      })
                    }}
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
              className="flex min-h-[60px] items-center justify-between gap-4 px-4 py-3"
            >
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="text-[13px] font-medium">底部额度栏</span>
                <span className="text-xs text-muted-foreground">
                  在主界面底部常驻显示各模型服务剩余额度与刷新倒计时
                </span>
              </div>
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
              "flex min-h-[54px] w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors max-sm:min-h-[56px]",
              isOffice ? "hover:bg-[var(--office-muted)]/60" : "hover:bg-accent/50"
            )}
          >
            <span className="text-[13px] font-medium">当前版本</span>
            <span className="flex items-center gap-2.5">
              {formattedVersion && (
                <span
                  className={cn(
                    "font-mono text-xs tabular-nums",
                    isOffice ? "text-[var(--office-fg-muted)]" : "text-muted-foreground"
                  )}
                >
                  {formattedVersion}
                </span>
              )}
              {hasGatewayUpdate ? (
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--warning-foreground)]">
                  <span
                    aria-hidden="true"
                    className="size-1.5 rounded-full bg-[var(--warning-foreground)]"
                  />
                  <span>发现新版本</span>
                </span>
              ) : formattedVersion ? (
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--success-foreground)]">
                  <span
                    aria-hidden="true"
                    className="size-1.5 rounded-full bg-[var(--success)]"
                  />
                  <span>已是最新</span>
                </span>
              ) : (
                <span
                  className={cn(
                    "text-xs",
                    isOffice ? "text-[var(--office-fg-muted)]" : "text-muted-foreground"
                  )}
                >
                  查看更新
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

      {/* 纯色实底模式切换确认弹窗（无毛玻璃） */}
      <Dialog open={confirmTarget !== null} onOpenChange={(o) => !o && setConfirmTarget(null)}>
        <DialogContent
          disableBlur
          showCloseButton={false}
          className={cn(
            "w-[min(420px,calc(100vw-2rem))] rounded-[18px] p-5 shadow-xl ring-1",
            isOffice
              ? "border-0 bg-[var(--office-card)] text-[var(--office-fg)] ring-[var(--office-hairline-strong)]"
              : "border-0 bg-card text-foreground ring-border/70"
          )}
        >
          <DialogHeader className="gap-0">
            {/* 方向指示条 */}
            <div
              className={cn(
                "mb-3 inline-flex w-fit items-center gap-2 rounded-full px-3 py-1 text-xs font-medium",
                isOffice
                  ? "bg-[var(--office-muted)] text-[var(--office-fg-secondary)]"
                  : "bg-muted text-muted-foreground"
              )}
            >
              <span>{currentMeta.title}</span>
              <ArrowRightIcon className="size-3 shrink-0" aria-hidden="true" />
              <span
                className={cn(
                  "font-semibold",
                  isOffice ? "text-[var(--office-fg)]" : "text-foreground"
                )}
              >
                {targetMeta.title}
              </span>
            </div>

            <DialogTitle className="text-[15px] font-semibold">
              切换至{targetMeta.title}？
            </DialogTitle>
            <DialogDescription
              className={cn(
                "mt-2 text-[13px] leading-relaxed",
                isOffice ? "text-[var(--office-fg-secondary)]" : "text-muted-foreground"
              )}
            >
              {targetMeta.confirmChange} 账号、数字员工与本地文件将完整保留，随时可切回。
            </DialogDescription>
            {hasUnsavedDraft && (
              <p className="mt-3 rounded-lg bg-[var(--warning-soft)] px-3 py-2 text-xs font-medium text-[var(--warning-foreground)]">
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
