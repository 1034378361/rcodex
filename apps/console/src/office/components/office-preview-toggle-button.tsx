import { PanelRightIcon } from "lucide-react"
import { cn } from "@/lib/utils"

/**
 * 1v1 与协作群共享的单层 48px 轻顶栏「文件 (N)」按需预览开关（带平静未读 +N 微点）。
 */
export function OfficePreviewToggleButton({
  count,
  unreadCount = 0,
  expanded,
  onClick,
}: {
  count: number
  unreadCount?: number
  expanded: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={expanded}
      className={cn(
        "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[10px] px-2.5 text-xs font-medium transition-colors max-sm:min-h-[44px]",
        expanded
          ? "bg-[var(--office-muted)] text-[var(--office-fg)]"
          : "text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)]"
      )}
    >
      <PanelRightIcon className="size-3.5 shrink-0" />
      <span className="tabular-nums">文件 ({count})</span>
      {!expanded && unreadCount > 0 && (
        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--office-vermilion-soft)] px-1.5 py-0.5 text-[10.5px] font-semibold text-[var(--office-vermilion-text)] tabular-nums">
          <span className="size-1.5 rounded-full bg-[var(--office-vermilion)]" />
          <span>+{unreadCount}</span>
        </span>
      )}
    </button>
  )
}
