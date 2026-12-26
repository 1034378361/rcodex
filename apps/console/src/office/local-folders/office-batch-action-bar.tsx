import { DownloadIcon, FolderOutputIcon, SendIcon } from "lucide-react"
import { Spinner } from "@/components/ui/spinner"
import { formatOfficeFileSize } from "@/office/office-attachments"
import { cn } from "@/lib/utils"

export interface OfficeBatchActionBarProps {
  mode: "local_send" | "assets"
  selectedCount: number
  maxCount: number
  allPageSelected: boolean
  totalBytes?: number
  zipOverLimit?: boolean
  zipLimitLabel?: string
  zipBusy?: boolean
  zipProgress?: number
  onToggleSelectAll: () => void
  onClear: () => void
  onCancel: () => void
  onSendLocal?: () => void
  onZipDownload?: () => void
  onSaveToLocal?: () => void
  className?: string
}

/**
 * 底部悬浮实底批量操作条（零模糊滤镜，桌面 52px 居中胶囊 / 375px 吸底双行全热区 >=44px）：
 * - local_send：本地文件夹多选直转员工（上限 10）
 * - assets：成果库多选打包 ZIP + 归档存回本地（上限 20）
 */
export function OfficeBatchActionBar({
  mode,
  selectedCount,
  maxCount,
  allPageSelected,
  totalBytes = 0,
  zipOverLimit = false,
  zipLimitLabel = "100 MB",
  zipBusy = false,
  zipProgress = 0,
  onToggleSelectAll,
  onClear,
  onCancel,
  onSendLocal,
  onZipDownload,
  onSaveToLocal,
  className,
}: OfficeBatchActionBarProps) {
  if (selectedCount <= 0) return null

  const primaryLabel =
    mode === "local_send" ? `发给员工处理 (${selectedCount})` : "保存到本地文件夹"

  return (
    <div
      role="region"
      aria-label="批量操作栏"
      className={cn(
        "pointer-events-none fixed right-0 bottom-4 left-0 z-40 flex justify-center px-3 max-sm:bottom-0 max-sm:px-0",
        className
      )}
    >
      <div className="pointer-events-auto flex w-full max-w-[780px] flex-col gap-2 rounded-2xl border border-[var(--office-hairline-strong)] bg-[var(--office-card)] px-4 py-2.5 text-[var(--office-fg)] shadow-[var(--office-shadow-lift)] sm:h-[52px] sm:w-auto sm:flex-row sm:items-center sm:gap-3 sm:rounded-full sm:py-0 max-sm:rounded-b-none max-sm:pb-[calc(12px+env(safe-area-inset-bottom,0px))]">
        <div className="flex items-center justify-between gap-2 sm:justify-start">
          <div className="flex min-w-0 items-center gap-2 text-xs">
            <span className="shrink-0 font-mono font-semibold tabular-nums">
              已选 {selectedCount} / {maxCount}
            </span>
            {mode === "assets" && totalBytes > 0 && (
              <span className="shrink-0 font-mono text-[11px] text-[var(--office-fg-muted)] tabular-nums">
                · {formatOfficeFileSize(totalBytes)}
              </span>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              disabled={zipBusy}
              onClick={onToggleSelectAll}
              className="inline-flex h-7 items-center rounded-lg px-2 text-xs font-medium text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] disabled:opacity-50 max-sm:min-h-[44px] max-sm:px-2.5"
            >
              {allPageSelected ? "取消全选" : "全选本页"}
            </button>
            <button
              type="button"
              disabled={zipBusy}
              onClick={onClear}
              className="hidden h-7 items-center rounded-lg px-2 text-xs font-medium text-[var(--office-fg-muted)] hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] disabled:opacity-50 sm:inline-flex"
            >
              清空
            </button>
            <button
              type="button"
              disabled={zipBusy}
              onClick={onCancel}
              className="inline-flex h-7 items-center rounded-lg px-2 text-xs font-medium text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] disabled:opacity-50 sm:hidden max-sm:min-h-[44px] max-sm:px-2.5"
            >
              取消
            </button>
          </div>
        </div>

        {mode === "assets" && zipOverLimit && (
          <div className="text-[11px] text-[var(--warning-foreground)] sm:hidden">
            超出单次打包上限（{zipLimitLabel}），请减少几份文件
          </div>
        )}

        <div className="flex items-center gap-2 sm:pl-1">
          <button
            type="button"
            disabled={zipBusy}
            onClick={onCancel}
            className="hidden h-8 items-center rounded-full px-3 text-xs font-medium text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] disabled:opacity-50 sm:inline-flex"
          >
            取消
          </button>

          {mode === "assets" && onZipDownload && (
            <button
              type="button"
              disabled={zipOverLimit || zipBusy}
              title={
                zipOverLimit
                  ? `超出单次打包上限（${zipLimitLabel}），请减少几份文件`
                  : "打包下载 ZIP"
              }
              onClick={onZipDownload}
              className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-full bg-[var(--office-secondary)] px-3.5 text-xs font-medium whitespace-nowrap text-[var(--office-fg)] hover:bg-[var(--office-hover)] disabled:opacity-45 sm:flex-none max-sm:min-h-[44px]"
            >
              {zipBusy ? (
                <>
                  <Spinner className="size-3.5 shrink-0" />
                  <span className="tabular-nums">
                    {zipProgress > 0 ? `下载中 ${zipProgress}%` : "正在打包…"}
                  </span>
                </>
              ) : (
                <>
                  <DownloadIcon className="size-3.5 shrink-0" />
                  <span>打包下载 ZIP</span>
                </>
              )}
            </button>
          )}

          <button
            type="button"
            disabled={zipBusy}
            onClick={mode === "local_send" ? onSendLocal : onSaveToLocal}
            className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-full bg-[var(--office-primary)] px-4 text-xs font-semibold whitespace-nowrap text-[var(--office-primary-fg)] hover:opacity-90 disabled:opacity-50 sm:flex-none max-sm:min-h-[44px]"
          >
            {mode === "local_send" ? (
              <SendIcon className="size-3.5 shrink-0" />
            ) : (
              <FolderOutputIcon className="size-3.5 shrink-0" />
            )}
            <span>{primaryLabel}</span>
          </button>
        </div>
      </div>
    </div>
  )
}
