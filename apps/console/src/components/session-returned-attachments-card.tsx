import * as React from "react"
import {
  ChevronDownIcon,
  ChevronRightIcon,
  DownloadIcon,
  EyeIcon,
  FileArchiveIcon,
  FileCode2Icon,
  FileIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  FolderOutputIcon,
  ImageIcon,
  PresentationIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  formatReturnedAttachmentSize,
  shouldCollapseReturnedAttachments,
  type ReturnedAttachmentKind,
  type SessionReturnedAttachment,
} from "@/lib/session-returned-attachments"
import { cn } from "@/lib/utils"

function renderKindIcon(kind: ReturnedAttachmentKind) {
  switch (kind) {
    case "image":
      return <ImageIcon className="size-4 shrink-0 text-primary" />
    case "spreadsheet":
      return <FileSpreadsheetIcon className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
    case "presentation":
      return <PresentationIcon className="size-4 shrink-0 text-amber-600 dark:text-amber-400" />
    case "code":
      return <FileCode2Icon className="size-4 shrink-0 text-sky-600 dark:text-sky-400" />
    case "archive":
      return <FileArchiveIcon className="size-4 shrink-0 text-muted-foreground" />
    case "document":
      return <FileTextIcon className="size-4 shrink-0 text-primary" />
    default:
      return <FileIcon className="size-4 shrink-0 text-muted-foreground" />
  }
}

/**
 * 普通会话与智能体回复底部结构化「返回附件」卡片（PATROL-80）：
 * - 无附件时返回 null 零占位；
 * - 单轮 <= 3 个直接展平，> 3 个（或含 truncatedCount）默认折叠为「本轮产出 N 个文件」聚合芯片。
 */
export function SessionReturnedAttachmentsCard({
  attachments,
  truncatedCount = 0,
  onPreview,
  onDownload,
  className,
}: {
  attachments?: readonly SessionReturnedAttachment[] | null
  truncatedCount?: number
  onPreview?: (attachment: SessionReturnedAttachment) => void
  onDownload?: (attachment: SessionReturnedAttachment) => void
  className?: string
}) {
  const list = Array.isArray(attachments) ? attachments : []
  const collapseByDefault = shouldCollapseReturnedAttachments(list, truncatedCount)
  const [expanded, setExpanded] = React.useState(!collapseByDefault)

  React.useEffect(() => {
    setExpanded(!collapseByDefault)
  }, [collapseByDefault])

  if (list.length === 0) return null

  const totalCount = list.length + (truncatedCount > 0 ? truncatedCount : 0)

  return (
    <div
      data-slot="returned-attachments"
      className={cn("flex flex-col gap-1.5 pt-0.5", className)}
    >
      {collapseByDefault && (
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          aria-expanded={expanded}
          className="inline-flex w-fit items-center gap-1.5 rounded-full bg-muted/70 px-3 py-1 text-xs font-medium text-foreground transition-colors hover:bg-muted"
        >
          <FolderOutputIcon className="size-3.5 text-primary" />
          <span>本轮产出 {totalCount} 个文件</span>
          {expanded ? (
            <ChevronDownIcon className="size-3.5 text-muted-foreground" />
          ) : (
            <ChevronRightIcon className="size-3.5 text-muted-foreground" />
          )}
        </button>
      )}

      {expanded && (
        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          {list.map((att) => (
            <div
              key={`${att.scope}:${att.relativePath}`}
              className="group/ret flex items-center gap-2.5 rounded-xl bg-muted/50 px-3 py-2 transition-colors hover:bg-muted/80"
            >
              {renderKindIcon(att.kind)}
              <div className="min-w-0 flex-1">
                <div
                  className="truncate text-xs font-medium text-foreground"
                  title={att.relativePath}
                >
                  {att.name}
                </div>
                <div className="truncate text-[11px] text-muted-foreground tabular-nums">
                  {formatReturnedAttachmentSize(att.sizeBytes)}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-0.5">
                {att.previewable && onPreview && (
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    className="h-6 px-2 text-[11px] text-muted-foreground hover:text-foreground"
                    onClick={() => onPreview(att)}
                  >
                    <EyeIcon className="size-3" />
                    预览
                  </Button>
                )}
                {onDownload && (
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    aria-label={`下载 ${att.name}`}
                    title={`下载 ${att.name}`}
                    className="text-muted-foreground hover:text-foreground"
                    onClick={() => onDownload(att)}
                  >
                    <DownloadIcon className="size-3.5" />
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
