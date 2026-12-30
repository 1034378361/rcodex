import * as React from "react"
import { CheckIcon, CopyIcon } from "lucide-react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { HoldConfirmButton } from "@/components/ui/motion/hold-confirm-button"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { copyTextToClipboard } from "@/lib/clipboard-files"
import {
  formatSandboxBytes,
  formatSandboxSpeed,
  sanitizeSandboxErrorMessage,
  type ImagePullSnapshot,
} from "@/lib/computer-use-sandbox-api"
import { cn } from "@/lib/utils"

export function SandboxCopyableCommandRow({
  command,
  isOffice,
}: {
  command: string
  isOffice: boolean
}) {
  const [copied, setCopied] = React.useState(false)
  const handleCopy = async () => {
    try {
      await copyTextToClipboard(command)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      toast.add({ title: "复制失败，请手动选中命令复制", type: "warning" })
    }
  }
  return (
    <div
      className={cn(
        "flex items-center gap-2 rounded-[10px] p-1.5 pl-3",
        isOffice
          ? "bg-[var(--office-card)] shadow-[0_0_0_1px_var(--office-hairline)]"
          : "border border-border/85 bg-background"
      )}
    >
      <code
        className={cn(
          "min-w-0 flex-1 overflow-x-auto whitespace-nowrap font-mono text-[12px]",
          isOffice ? "text-[var(--office-fg)]" : "text-foreground"
        )}
      >
        {command}
      </code>
      <button
        type="button"
        onClick={() => void handleCopy()}
        className={cn(
          "inline-flex h-7 shrink-0 items-center gap-1 rounded-[10px] px-2.5 text-xs font-medium transition-colors max-sm:min-h-[44px]",
          isOffice
            ? "bg-[var(--office-muted)] text-[var(--office-fg)] hover:bg-[var(--office-hover)]"
            : "bg-muted text-foreground hover:bg-accent"
        )}
      >
        {copied ? (
          <>
            <CheckIcon className="size-3.5 text-[var(--success-foreground)]" />
            <span className="text-[var(--success-foreground)]">已复制</span>
          </>
        ) : (
          <>
            <CopyIcon className="size-3.5" />
            <span>复制命令</span>
          </>
        )}
      </button>
    </div>
  )
}

/** R2 按需下载、校验与导入进度区（scaleX 合成层驱动，tabular-nums 防抖动）。 */
export function SandboxPullProgressPanel({
  isOffice,
  dockerOk,
  pull,
  activePull,
  startingPull,
  cancellingPull,
  probing,
  onStartPull,
  onCancelPull,
  onReprobe,
}: {
  isOffice: boolean
  dockerOk: boolean
  pull: ImagePullSnapshot | null
  activePull: boolean
  startingPull: boolean
  cancellingPull: boolean
  probing: boolean
  onStartPull: () => void
  onCancelPull: () => void
  onReprobe: () => void
}) {
  const pullPercent = Math.max(0, Math.min(100, Math.round(pull?.percent ?? 0)))
  const fgPrimary = isOffice ? "text-[var(--office-fg)]" : "text-foreground"
  const fgSecondary = isOffice ? "text-[var(--office-fg-secondary)]" : "text-foreground/80"
  const primaryBtn = isOffice
    ? "bg-[var(--office-primary)] text-[var(--office-primary-fg)]"
    : "bg-primary text-primary-foreground"

  if (pull?.phase === "failed") {
    return (
      <div
        role="alert"
        className="flex flex-col gap-2.5 rounded-[10px] bg-[var(--destructive-soft)] p-3.5 text-xs text-[var(--destructive-foreground)]"
      >
        <span>
          {sanitizeSandboxErrorMessage(
            { code: pull.errorCode, message: pull.errorMessage },
            "下载中断，请检查网络连接后重试"
          )}
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!dockerOk || startingPull}
            onClick={onStartPull}
            className={cn(
              "inline-flex h-8 items-center justify-center rounded-full px-3.5 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-45 max-sm:min-h-[44px]",
              primaryBtn
            )}
          >
            重新下载
          </button>
          <button
            type="button"
            disabled={probing}
            onClick={onReprobe}
            className={cn(
              "inline-flex h-8 items-center justify-center rounded-[10px] px-3 text-xs font-medium transition-colors max-sm:min-h-[44px]",
              isOffice
                ? "bg-[var(--office-card)] text-[var(--office-fg)] hover:bg-[var(--office-hover)]"
                : "bg-background text-foreground hover:bg-accent"
            )}
          >
            重新检测
          </button>
        </div>
      </div>
    )
  }

  if (activePull) {
    return (
      <div
        role="status"
        aria-live="polite"
        className={cn(
          "flex flex-col gap-2.5 rounded-[10px] p-3.5",
          isOffice ? "bg-[var(--office-muted)]/70" : "bg-muted/70"
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs">
          <span className={cn("inline-flex items-center gap-1.5 font-medium", fgPrimary)}>
            {(pull?.phase === "verifying" || pull?.phase === "loading") && (
              <Spinner className="size-3.5" />
            )}
            <span>
              {pull?.phase === "fetching_manifest"
                ? "正在获取镜像包清单…"
                : pull?.phase === "verifying"
                  ? "正在校验文件完整性…"
                  : pull?.phase === "loading"
                    ? "正在导入至本机环境（约需 15–30 秒）…"
                    : "正在下载镜像包…"}
            </span>
          </span>
          {pull?.phase === "downloading" && (
            <span className={cn("font-mono tabular-nums", fgSecondary)}>
              {formatSandboxBytes(pull.downloadedBytes)}
              {pull.totalBytes > 0 ? ` / ${formatSandboxBytes(pull.totalBytes)}` : ""}
              {` · ${pullPercent}%`}
              {pull.speedBytesPerSec > 0 ? (
                <span className="hidden sm:inline">
                  {` · ${formatSandboxSpeed(pull.speedBytesPerSec)}`}
                </span>
              ) : null}
            </span>
          )}
        </div>

        <div
          className={cn(
            "h-1 w-full overflow-hidden rounded-full",
            isOffice ? "bg-[var(--office-secondary)]" : "bg-secondary"
          )}
        >
          <div
            className={cn(
              "h-full w-full origin-left rounded-full transition-transform duration-200 ease-out motion-reduce:transition-none",
              isOffice ? "bg-[var(--office-primary)]" : "bg-primary"
            )}
            style={{
              transform: `scaleX(${
                pull?.phase === "verifying" || pull?.phase === "loading"
                  ? 1
                  : Math.max(0.03, pullPercent / 100)
              })`,
            }}
          />
        </div>

        {pull?.phase !== "loading" && (
          <div className="flex justify-end">
            <button
              type="button"
              disabled={pull?.phase === "verifying" || cancellingPull}
              onClick={onCancelPull}
              className={cn(
                "inline-flex h-8 items-center justify-center rounded-[10px] px-3 text-xs font-medium transition-colors disabled:opacity-45 max-sm:min-h-[44px]",
                isOffice
                  ? "bg-[var(--office-card)] text-[var(--office-fg-secondary)] hover:bg-[var(--office-hover)] hover:text-[var(--office-fg)]"
                  : "bg-background text-muted-foreground hover:bg-accent hover:text-foreground"
              )}
            >
              取消下载
            </button>
          </div>
        )}
      </div>
    )
  }

  return (
    <div
      className={cn(
        "flex flex-col gap-2.5 rounded-[10px] p-3.5 sm:flex-row sm:items-center sm:justify-between",
        isOffice ? "bg-[var(--office-muted)]/70" : "bg-muted/70"
      )}
    >
      <span
        className={cn(
          "text-xs leading-relaxed",
          dockerOk ? fgSecondary : "text-[var(--warning-foreground)]"
        )}
      >
        {dockerOk
          ? "导入后约占 1.6 GB 空间，完成后自动清理临时包"
          : "请先启动容器服务后再初始化镜像"}
      </span>
      <button
        type="button"
        disabled={!dockerOk || startingPull}
        onClick={onStartPull}
        className={cn(
          "inline-flex h-9 shrink-0 items-center justify-center rounded-full px-4 text-xs font-semibold tabular-nums transition-opacity hover:opacity-90 disabled:opacity-45 max-sm:min-h-[44px] max-sm:w-full",
          primaryBtn
        )}
      >
        {startingPull ? "正在启动…" : "下载并初始化镜像（约 455 MB）"}
      </button>
    </div>
  )
}

/** 沙盒浏览器全量纯实底零毛玻璃确认弹窗（清理镜像、关闭、热切换模式、应用高级配置、清空共享登录态）。 */
export function SandboxConfirmDialogs({
  isOffice,
  cleanDialogOpen,
  onCleanDialogOpenChange,
  deletingImage,
  onConfirmCleanImage,
  busyCloseCount,
  onBusyCloseChange,
  toggling,
  onConfirmForceDisable,
  busyModeSwitch,
  onBusyModeSwitchChange,
  switchingMode,
  onConfirmForceModeSwitch,
  busyAdvancedCount,
  onBusyAdvancedChange,
  savingAdvanced,
  onConfirmForceAdvanced,
  clearProfileOpen,
  onClearProfileOpenChange,
  clearingProfile,
  onConfirmClearProfile,
}: {
  isOffice: boolean
  cleanDialogOpen: boolean
  onCleanDialogOpenChange: (open: boolean) => void
  deletingImage: boolean
  onConfirmCleanImage: () => void
  busyCloseCount: number | null
  onBusyCloseChange: (count: number | null) => void
  toggling: boolean
  onConfirmForceDisable: () => void
  busyModeSwitch: { count: number } | null
  onBusyModeSwitchChange: (next: null) => void
  switchingMode: boolean
  onConfirmForceModeSwitch: () => void
  busyAdvancedCount: number | null
  onBusyAdvancedChange: (count: number | null) => void
  savingAdvanced: boolean
  onConfirmForceAdvanced: () => void
  clearProfileOpen: boolean
  onClearProfileOpenChange: (open: boolean) => void
  clearingProfile: boolean
  onConfirmClearProfile: () => void
}) {
  const fgPrimary = isOffice ? "text-[var(--office-fg)]" : "text-foreground"
  const fgSecondary = isOffice ? "text-[var(--office-fg-secondary)]" : "text-foreground/80"
  const mutedSurface = isOffice ? "bg-[var(--office-muted)]" : "bg-muted/60"
  const primaryBtn = isOffice
    ? "bg-[var(--office-primary)] text-[var(--office-primary-fg)]"
    : "bg-primary text-primary-foreground"
  const dialogSurface = isOffice
    ? "border border-[var(--office-hairline-strong)] bg-[var(--office-card)] text-[var(--office-fg)]"
    : "border border-border bg-card text-foreground"
  const dialogClass = cn(
    "w-[min(420px,calc(100vw-24px))] rounded-[var(--radius-2xl)] p-5 shadow-[var(--office-shadow-lift)]",
    dialogSurface
  )
  const cancelBtnClass = cn(
    "inline-flex h-9 items-center justify-center rounded-[10px] px-4 text-xs font-medium transition-colors max-sm:min-h-[44px]",
    mutedSurface,
    fgPrimary
  )
  const primaryConfirmClass = cn(
    "inline-flex h-9 items-center justify-center rounded-full px-4 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-45 max-sm:min-h-[44px]",
    primaryBtn
  )
  const dangerConfirmClass =
    "inline-flex h-9 items-center justify-center rounded-full bg-[var(--danger-solid)] px-4 text-xs font-semibold text-[var(--danger-solid-fg)] transition-opacity hover:opacity-90 disabled:opacity-45 max-sm:min-h-[44px]"

  return (
    <>
      <Dialog open={cleanDialogOpen} onOpenChange={onCleanDialogOpenChange}>
        <DialogContent disableBlur showCloseButton={false} className={dialogClass}>
          <DialogHeader className="gap-0">
            <DialogTitle className="text-[15px] font-semibold">清理本地沙箱镜像？</DialogTitle>
            <DialogDescription className={cn("mt-2 text-[13px] leading-relaxed", fgSecondary)}>
              将释放约 1.6 GB 磁盘空间，不会影响对话记录与个人文件；再次使用时重新下载即可。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="mt-5 flex-row items-center justify-end gap-2">
            <button
              type="button"
              autoFocus
              onClick={() => onCleanDialogOpenChange(false)}
              className={cancelBtnClass}
            >
              取消
            </button>
            <button
              type="button"
              disabled={deletingImage}
              onClick={onConfirmCleanImage}
              className={dangerConfirmClass}
            >
              {deletingImage ? "正在清理…" : "确认清理"}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={busyCloseCount !== null} onOpenChange={(o) => !o && onBusyCloseChange(null)}>
        <DialogContent disableBlur showCloseButton={false} className={dialogClass}>
          <DialogHeader className="gap-0">
            <DialogTitle className="text-[15px] font-semibold">关闭浏览器沙箱？</DialogTitle>
            <DialogDescription className={cn("mt-2 text-[13px] leading-relaxed", fgSecondary)}>
              当前有 {busyCloseCount ?? 1} 个浏览器任务正在运行，关闭将停止这些任务并禁用后续浏览器启动，本地镜像会保留。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="mt-5 flex-row items-center justify-end gap-2">
            <button
              type="button"
              autoFocus
              onClick={() => onBusyCloseChange(null)}
              className={cancelBtnClass}
            >
              取消
            </button>
            <button
              type="button"
              disabled={toggling}
              onClick={onConfirmForceDisable}
              className={primaryConfirmClass}
            >
              {toggling ? "正在关闭…" : "确认关闭"}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={busyModeSwitch !== null}
        onOpenChange={(o) => !o && onBusyModeSwitchChange(null)}
      >
        <DialogContent disableBlur showCloseButton={false} className={dialogClass}>
          <DialogHeader className="gap-0">
            <DialogTitle className="text-[15px] font-semibold">切换浏览器运行模式？</DialogTitle>
            <DialogDescription className={cn("mt-2 text-[13px] leading-relaxed", fgSecondary)}>
              当前有 {busyModeSwitch?.count ?? 1} 个浏览器任务正在运行，切换模式会立即停止这些任务并重启浏览器环境。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="mt-5 flex-row items-center justify-end gap-2">
            <button
              type="button"
              autoFocus
              onClick={() => onBusyModeSwitchChange(null)}
              className={cancelBtnClass}
            >
              取消
            </button>
            <button
              type="button"
              disabled={switchingMode}
              onClick={onConfirmForceModeSwitch}
              className={primaryConfirmClass}
            >
              {switchingMode ? "正在切换…" : "停止任务并切换"}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={busyAdvancedCount !== null}
        onOpenChange={(o) => !o && onBusyAdvancedChange(null)}
      >
        <DialogContent disableBlur showCloseButton={false} className={dialogClass}>
          <DialogHeader className="gap-0">
            <DialogTitle className="text-[15px] font-semibold">应用新配置并重启浏览器？</DialogTitle>
            <DialogDescription className={cn("mt-2 text-[13px] leading-relaxed", fgSecondary)}>
              当前有 {busyAdvancedCount ?? 1} 个浏览器任务正在运行，应用新配置会立即停止这些任务并重启浏览器环境。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="mt-5 flex-row items-center justify-end gap-2">
            <button
              type="button"
              autoFocus
              onClick={() => onBusyAdvancedChange(null)}
              className={cancelBtnClass}
            >
              取消
            </button>
            <button
              type="button"
              disabled={savingAdvanced}
              onClick={onConfirmForceAdvanced}
              className={primaryConfirmClass}
            >
              {savingAdvanced ? "正在应用…" : "停止任务并应用"}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={clearProfileOpen} onOpenChange={onClearProfileOpenChange}>
        <DialogContent disableBlur showCloseButton={false} className={dialogClass}>
          <DialogHeader className="gap-0">
            <DialogTitle className="text-[15px] font-semibold">清空共享登录状态？</DialogTitle>
            <DialogDescription className={cn("mt-2 text-[13px] leading-relaxed", fgSecondary)}>
              将清除所有已保存的网站登录状态与 Cookie，下次访问需要重新登录；不会影响对话记录与已下载文件。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="mt-5 flex-row items-center justify-end gap-2">
            <button
              type="button"
              autoFocus
              onClick={() => onClearProfileOpenChange(false)}
              className={cancelBtnClass}
            >
              取消
            </button>
            <HoldConfirmButton
              size="md"
              pending={clearingProfile}
              holdLabel="继续长按清空…"
              onConfirm={onConfirmClearProfile}
            >
              {clearingProfile ? "正在清空…" : "确认清空"}
            </HoldConfirmButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
