import * as React from "react"
import { LayoutGridIcon } from "lucide-react"
import { UiStylePackSection } from "@/components/plugins/ui-style-pack-section"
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
import { cn } from "@/lib/utils"
import { updateOfficePreferences } from "@/office/office-api"
import { buildOfficeHash, readPreferredShell } from "@/shells/shell-router"
import {
  applyWorkspacePluginToggle,
  BUILTIN_WORKSPACE_PLUGINS,
  isWorkspacePluginEnabled,
  OFFICE_UI_PLUGIN_ID,
  WORKSPACE_PLUGIN_CHANGE_EVENT,
} from "@/shells/workspace-plugin-registry"

/** 办公态停用界面插件或切回研发视角的统一实底防误触确认框（零毛玻璃）。 */
export function OfficeSwitchToDevConfirmDialog({
  open,
  onOpenChange,
  onConfirm,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: () => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        disableBlur
        showCloseButton={false}
        className="w-[min(420px,calc(100vw-24px))] rounded-[var(--radius-2xl)] border border-[var(--office-hairline-strong)] bg-[var(--office-card)] p-5 text-[var(--office-fg)] shadow-[var(--office-shadow-lift)]"
      >
        <DialogHeader className="gap-0">
          <DialogTitle className="text-[15px] font-semibold text-[var(--office-fg)]">
            切回研发模式？
          </DialogTitle>
          <DialogDescription className="mt-2 text-[13px] leading-relaxed text-[var(--office-fg-secondary)]">
            账号、数字员工与全部文件均完整保留，随时可在插件中心重新开启。
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="mt-5 flex-row items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            className="inline-flex h-9 items-center justify-center rounded-[10px] bg-[var(--office-muted)] px-4 text-xs font-medium text-[var(--office-fg)] transition-colors hover:bg-[var(--office-hover)] max-sm:min-h-[44px]"
          >
            取消
          </button>
          <button
            type="button"
            onClick={() => {
              onOpenChange(false)
              onConfirm()
            }}
            className="inline-flex h-9 items-center justify-center rounded-full bg-[var(--office-primary)] px-4 text-xs font-semibold text-[var(--office-primary-fg)] transition-opacity hover:opacity-90 max-sm:min-h-[44px]"
          >
            切回研发模式
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * 双侧一致的「内建界面插件」卡片区块：
 * - 研发态 SystemPluginsPanel 顶部（分组标题：内建界面插件）
 * - 办公态 OfficeSkillsPanel 顶部（分组标题：界面插件）
 */
export function BuiltinWorkspacePluginSection({
  variant,
}: {
  variant: "dev" | "office"
}) {
  const [enabled, setEnabled] = React.useState<boolean>(() =>
    isWorkspacePluginEnabled(OFFICE_UI_PLUGIN_ID, readPreferredShell())
  )
  const [confirmDisableOpen, setConfirmDisableOpen] = React.useState(false)

  React.useEffect(() => {
    const sync = () => {
      setEnabled(isWorkspacePluginEnabled(OFFICE_UI_PLUGIN_ID, readPreferredShell()))
    }
    window.addEventListener(WORKSPACE_PLUGIN_CHANGE_EVENT, sync)
    window.addEventListener("storage", sync)
    return () => {
      window.removeEventListener(WORKSPACE_PLUGIN_CHANGE_EVENT, sync)
      window.removeEventListener("storage", sync)
    }
  }, [])

  const plugin = BUILTIN_WORKSPACE_PLUGINS[0]
  if (!plugin) return null

  const executeToggle = (nextEnabled: boolean, devReturnPath = "plugins") => {
    setEnabled(nextEnabled)
    applyWorkspacePluginToggle(plugin.id, nextEnabled, {
      devReturnPath,
      persistRemote: (preferredShell) => updateOfficePreferences({ preferredShell }),
      onRemoteError: () => {
        toast.add({ title: "已切换，偏好同步稍后重试", type: "info" })
      },
    })
    if (nextEnabled) {
      toast.add({ title: "已开启办公模式", type: "success" })
    }
  }

  const handleSwitchChange = (checked: boolean) => {
    if (checked) {
      executeToggle(true)
      return
    }
    if (variant === "office") {
      setConfirmDisableOpen(true)
      return
    }
    executeToggle(false, "plugins")
    toast.add({ title: "已关闭办公模式默认入口", type: "info" })
  }

  const isOffice = variant === "office"

  return (
    <section aria-label="界面与风格" className="flex flex-col gap-4">
      <div>
        <h3
          className={cn(
            "mb-2 px-1 text-xs font-medium",
            isOffice ? "text-[var(--office-fg-muted)]" : "text-muted-foreground"
          )}
        >
          界面与风格
        </h3>

        <div
          className={cn(
            "flex flex-col gap-3 rounded-2xl p-4 sm:flex-row sm:items-center sm:justify-between sm:px-5 sm:py-4",
            isOffice ? "office-card-surface" : "bg-card"
          )}
        >
        <div className="flex min-w-0 items-start gap-3">
          <span
            aria-hidden="true"
            className={cn(
              "flex size-9 shrink-0 items-center justify-center rounded-[10px]",
              isOffice
                ? "bg-[var(--office-vermilion-soft)] text-[var(--office-vermilion-text)]"
                : "bg-muted text-primary"
            )}
          >
            <LayoutGridIcon className="size-4" />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={cn(
                  "text-sm font-semibold",
                  isOffice ? "text-[var(--office-fg)]" : "text-foreground"
                )}
              >
                {plugin.name}
              </span>
              <span
                className={cn(
                  "rounded-md px-1.5 py-0.5 text-[11px] font-medium",
                  isOffice
                    ? "bg-[var(--office-muted)] text-[var(--office-fg-muted)]"
                    : "bg-muted text-muted-foreground"
                )}
              >
                {plugin.badge}
              </span>
            </div>
            <p
              className={cn(
                "mt-0.5 text-xs leading-relaxed",
                isOffice ? "text-[var(--office-fg-muted)]" : "text-muted-foreground"
              )}
            >
              {plugin.summary}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2.5">
          {!isOffice && enabled && (
            <button
              type="button"
              onClick={() => {
                window.location.hash = buildOfficeHash("home")
              }}
              className="inline-flex h-8 items-center justify-center rounded-[10px] bg-secondary px-3 text-xs font-medium text-secondary-foreground transition-colors hover:bg-accent max-sm:min-h-[44px]"
            >
              进入办公模式
            </button>
          )}
          <span className="inline-flex items-center max-sm:min-h-[44px] max-sm:min-w-[44px] max-sm:justify-center">
            <Switch
              checked={enabled}
              onCheckedChange={(checked) => handleSwitchChange(Boolean(checked))}
              aria-label="启用办公模式 UI"
            />
          </span>
        </div>
        </div>
      </div>

      <UiStylePackSection variant={variant} />

      {isOffice && (
        <OfficeSwitchToDevConfirmDialog
          open={confirmDisableOpen}
          onOpenChange={setConfirmDisableOpen}
          onConfirm={() => executeToggle(false, "plugins")}
        />
      )}
    </section>
  )
}
