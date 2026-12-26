import * as React from "react"
import { ArrowRightIcon, FolderOpenIcon } from "lucide-react"
import { toast } from "@/components/ui/toast"
import { cn } from "@/lib/utils"
import { exportOfficePack } from "@/office/office-api"
import { PackWizardDialog } from "@/office/pack-wizard-dialog"
import type { SettingsShellVariant } from "@/components/settings/settings-registry"

/**
 * 团队配置包导入 / 导出共享卡片（办公态「配置与备份」与研发态「存储与数据」复用）。
 */
export function SettingsPackBackupCard({
  variant,
  onOpenLocalFolders,
}: {
  variant: SettingsShellVariant
  onOpenLocalFolders?: () => void
}) {
  const isOffice = variant === "office"
  const [packOpen, setPackOpen] = React.useState(false)
  const [exportPass, setExportPass] = React.useState("")
  const [exportType, setExportType] = React.useState<"assets_only" | "full">("assets_only")
  const [exporting, setExporting] = React.useState(false)

  const handleExport = async () => {
    if (exportType === "full" && exportPass.trim().length < 6) {
      toast.add({ title: "导出含凭据的配置包需设置至少 6 位口令", type: "warning" })
      return
    }
    setExporting(true)
    try {
      const res = await exportOfficePack({
        mode: exportType,
        ...(exportType === "full" ? { passphrase: exportPass.trim() } : {}),
      })
      if (res.ok && res.packData) {
        const blob = new Blob([res.packData], { type: "application/json;charset=utf-8" })
        const url = URL.createObjectURL(blob)
        const a = document.createElement("a")
        a.href = url
        a.download = res.fileName || "team-office.rcodex-pack"
        a.click()
        window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      }
      toast.add({
        title: res.ok
          ? "配置包已生成并开始下载"
          : res.userMessage || "暂无法生成配置包，请稍后重试",
        type: res.ok ? "success" : "warning",
      })
    } catch {
      toast.add({ title: "配置包导出服务暂未就绪，请稍后重试", type: "info" })
    } finally {
      setExporting(false)
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <section
        data-settings-anchor="office-backup"
        className={cn(
          "flex flex-col gap-3 rounded-2xl p-5",
          isOffice ? "office-card-surface" : "bg-card"
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">团队配置包</h3>
          <button
            type="button"
            onClick={() => setPackOpen(true)}
            className={cn(
              "inline-flex h-8 items-center justify-center rounded-[10px] px-3 text-xs font-medium transition-colors max-sm:min-h-[44px]",
              isOffice
                ? "bg-[var(--office-secondary)] text-[var(--office-fg)] hover:bg-[var(--office-hover)]"
                : "bg-secondary text-secondary-foreground hover:bg-accent"
            )}
          >
            导入配置包
          </button>
        </div>

        <div
          className={cn(
            "flex rounded-[10px] p-[3px]",
            isOffice ? "bg-[var(--office-secondary)]" : "bg-muted"
          )}
        >
          <button
            type="button"
            onClick={() => setExportType("assets_only")}
            className={cn(
              "flex-1 rounded-md px-3 py-1.5 text-xs font-medium transition-colors max-sm:min-h-[44px]",
              exportType === "assets_only"
                ? isOffice
                  ? "bg-[var(--office-seg-active)] text-[var(--office-fg)] shadow-2xs"
                  : "bg-card text-foreground shadow-2xs"
                : isOffice
                  ? "text-[var(--office-fg-muted)]"
                  : "text-muted-foreground"
            )}
          >
            仅导出业务资产
          </button>
          <button
            type="button"
            onClick={() => setExportType("full")}
            className={cn(
              "flex-1 rounded-md px-3 py-1.5 text-xs font-medium transition-colors max-sm:min-h-[44px]",
              exportType === "full"
                ? isOffice
                  ? "bg-[var(--office-seg-active)] text-[var(--office-fg)] shadow-2xs"
                  : "bg-card text-foreground shadow-2xs"
                : isOffice
                  ? "text-[var(--office-fg-muted)]"
                  : "text-muted-foreground"
            )}
          >
            完整配置包（加密）
          </button>
        </div>

        {exportType === "full" && (
          <input
            type="password"
            value={exportPass}
            onChange={(e) => setExportPass(e.target.value)}
            placeholder="设置至少 6 位加密口令"
            className={cn(
              "h-9 rounded-[10px] px-3 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:min-h-[44px]",
              isOffice
                ? "bg-[var(--office-muted)] text-[var(--office-fg)]"
                : "bg-muted text-foreground"
            )}
          />
        )}

        <button
          type="button"
          disabled={exporting}
          onClick={() => void handleExport()}
          className={cn(
            "inline-flex h-8 self-start items-center justify-center rounded-full px-4 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-45 max-sm:min-h-[44px]",
            isOffice
              ? "bg-[var(--office-primary)] text-[var(--office-primary-fg)]"
              : "bg-primary text-primary-foreground"
          )}
        >
          {exporting ? "正在导出…" : "导出配置包"}
        </button>
      </section>

      {onOpenLocalFolders && (
        <section
          className={cn(
            "flex items-center justify-between gap-3 rounded-2xl p-5",
            isOffice ? "office-card-surface" : "bg-card"
          )}
        >
          <span className="flex items-center gap-2.5 text-sm font-semibold">
            <FolderOpenIcon className="size-4 shrink-0 text-muted-foreground" />
            <span>本地工作文件夹</span>
          </span>
          <button
            type="button"
            onClick={onOpenLocalFolders}
            className={cn(
              "inline-flex h-8 items-center gap-1 rounded-[10px] px-3 text-xs font-medium transition-colors max-sm:min-h-[44px]",
              isOffice
                ? "bg-[var(--office-secondary)] text-[var(--office-fg)] hover:bg-[var(--office-hover)]"
                : "bg-secondary text-secondary-foreground hover:bg-accent"
            )}
          >
            <span>管理文件夹</span>
            <ArrowRightIcon className="size-3.5" />
          </button>
        </section>
      )}

      <PackWizardDialog open={packOpen} onOpenChange={setPackOpen} />
    </div>
  )
}
