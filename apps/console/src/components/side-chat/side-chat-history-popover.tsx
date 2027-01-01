import * as React from "react"
import { HistoryIcon, Trash2Icon } from "lucide-react"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { Skeleton } from "@/components/ui/skeleton"
import {
  formatSideChatRelativeTime,
  groupSideChatThreadsByProject,
  isSideChatSummaryGenerating,
} from "@/lib/side-chat-store"
import type { SideChatThreadSummary } from "@/lib/side-chat-types"
import { useI18n } from "@/lib/i18n"
import { cn } from "@/lib/utils"

export interface SideChatHistoryPopoverProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  scopeType: "taskbot" | "botgroup"
  currentBoundProjectId?: string | null
  threads: SideChatThreadSummary[]
  activeSideChatId: string | null
  loading: boolean
  hasBackgroundGenerating: boolean
  hasCurrentHistory: boolean
  disabled?: boolean
  onSelectThread: (sideChatId: string) => void
  onRequestDelete: (target: { sideChatId: string; title?: string }) => void
}

function HistoryRow({
  item,
  active,
  isOldProject,
  onSelect,
  onDelete,
}: {
  item: SideChatThreadSummary
  active: boolean
  isOldProject: boolean
  onSelect: () => void
  onDelete: () => void
}) {
  const { t } = useI18n()
  const generating = isSideChatSummaryGenerating(item)
  const relTime = formatSideChatRelativeTime(item.updatedAt || item.createdAt)
  const metaText = `${item.turnCount} ${t("轮")}${relTime ? ` · ${t(relTime)}` : ""}`
  const projectLabel = isOldProject
    ? (item.boundProjectName || item.boundProjectId || t("未绑定项目"))
    : ""

  return (
    <div
      className={cn(
        "group/hist relative flex items-center gap-1.5 rounded-[var(--radius-lg)] px-2.5 py-2 transition-[background-color,box-shadow] duration-[var(--rc-motion-micro)]",
        active
          ? "bg-[color-mix(in_srgb,var(--primary)_12%,var(--surface-l4))] shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--primary)_28%,transparent)] dark:bg-[color-mix(in_srgb,var(--primary)_18%,var(--surface-l4))] dark:shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--primary)_38%,transparent)]"
          : "hover:bg-foreground/[0.05] dark:hover:bg-white/[0.06]"
      )}
    >
      <button
        type="button"
        onClick={onSelect}
        className="min-w-0 flex-1 cursor-pointer text-left focus-visible:outline-none"
      >
        <div className="flex min-w-0 items-center gap-1.5">
          {generating && (
            <span
              aria-hidden="true"
              className="size-1.5 shrink-0 animate-pulse rounded-full bg-[var(--brand-dot)] motion-reduce:animate-none"
            />
          )}
          <span
            className={cn(
              "truncate text-[13px] font-medium",
              isOldProject ? "text-foreground/85" : "text-foreground"
            )}
          >
            {item.title || t("未命名旁聊")}
          </span>
        </div>
        <div className="mt-0.5 flex items-center gap-1.5 truncate text-[11.5px] text-muted-foreground tabular-nums">
          {projectLabel && (
            <span className="max-w-[110px] shrink-0 truncate rounded bg-foreground/[0.06] px-1.5 py-px text-[11px] text-muted-foreground dark:bg-white/[0.07]">
              {projectLabel}
            </span>
          )}
          <span className="truncate">{metaText}</span>
        </div>
      </button>
      <button
        type="button"
        aria-label={t("删除该段旁聊")}
        title={t("删除该段旁聊")}
        onClick={(e) => {
          e.stopPropagation()
          onDelete()
        }}
        className="inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-md)] text-muted-foreground opacity-0 transition-[opacity,background-color,color] duration-[var(--rc-motion-micro)] hover:bg-destructive-soft hover:text-destructive-foreground focus-visible:opacity-100 group-hover/hist:opacity-100 pointer-coarse:opacity-100"
      >
        <Trash2Icon className="size-3.5" />
      </button>
    </div>
  )
}

/**
 * 旁聊 v2.0 历史会话 L4 Popover（316px，Zero-Hairline，零 border-l 侧杠）。
 * TaskBot 切项目后自动分段「当前项目 / 其他项目历史（仅回看）」。
 */
export function SideChatHistoryPopover({
  open,
  onOpenChange,
  scopeType,
  currentBoundProjectId,
  threads,
  activeSideChatId,
  loading,
  hasBackgroundGenerating,
  hasCurrentHistory,
  disabled = false,
  onSelectThread,
  onRequestDelete,
}: SideChatHistoryPopoverProps) {
  const { t } = useI18n()

  const grouped = React.useMemo(
    () => groupSideChatThreadsByProject(threads, scopeType, currentBoundProjectId),
    [currentBoundProjectId, scopeType, threads]
  )
  const hasOtherProjects = grouped.otherProjects.length > 0
  const showSegmentedHeaders = scopeType === "taskbot" && hasOtherProjects

  const handleSelect = React.useCallback(
    (sideChatId: string) => {
      onOpenChange(false)
      onSelectThread(sideChatId)
    },
    [onOpenChange, onSelectThread]
  )

  const handleDelete = React.useCallback(
    (item: { sideChatId: string; title?: string }) => {
      onOpenChange(false)
      onRequestDelete(item)
    },
    [onOpenChange, onRequestDelete]
  )

  const currentSummary = activeSideChatId
    ? threads.find((item) => item.sideChatId === activeSideChatId)
    : undefined

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger
        render={
          <button
            type="button"
            disabled={disabled}
            title={t("历史旁聊")}
            aria-label={t("历史旁聊")}
            className={cn(
              "relative inline-flex size-8 cursor-pointer items-center justify-center rounded-[var(--radius-lg)] transition-[background-color,color] duration-[var(--rc-motion-micro)] disabled:cursor-not-allowed disabled:opacity-35 pointer-coarse:size-9",
              open
                ? "bg-[color-mix(in_srgb,var(--primary)_11%,transparent)] text-foreground"
                : "text-muted-foreground hover:bg-foreground/[0.05] hover:text-foreground"
            )}
          >
            <HistoryIcon className={cn("size-4", open && "text-[var(--brand-dot)]")} />
            {hasBackgroundGenerating && (
              <span
                aria-hidden="true"
                className="absolute top-1.5 right-1.5 size-[6px] animate-pulse rounded-full bg-[var(--brand-dot)] ring-[1.5px] ring-[var(--surface-l4)] motion-reduce:animate-none xl:ring-[var(--surface-l1-rail)]"
              />
            )}
          </button>
        }
      />
      <PopoverContent
        align="end"
        sideOffset={6}
        className="w-[min(316px,calc(100vw-32px))] rounded-[var(--radius-2xl)] border-0 bg-[var(--surface-l4)] p-1.5 shadow-[var(--rc-elev-l4)]"
      >
        <div className="flex max-h-[360px] flex-col gap-0.5 overflow-y-auto overscroll-contain">
          {loading && threads.length === 0 ? (
            <div className="flex flex-col gap-1 p-1">
              <Skeleton className="h-11 w-full rounded-[var(--radius-lg)]" />
              <Skeleton className="h-11 w-full rounded-[var(--radius-lg)]" />
              <Skeleton className="h-11 w-full rounded-[var(--radius-lg)]" />
            </div>
          ) : threads.length === 0 ? (
            <div className="px-3 py-6 text-center text-[12px] text-muted-foreground">
              {t("暂无历史旁聊，发出首条提问将自动保存")}
            </div>
          ) : (
            <>
              {showSegmentedHeaders && grouped.currentProject.length > 0 && (
                <div className="px-2.5 pt-1.5 pb-1 text-[11px] font-medium text-muted-foreground/85">
                  {t("当前项目")}
                </div>
              )}
              {grouped.currentProject.map((item) => (
                <HistoryRow
                  key={item.sideChatId}
                  item={item}
                  active={item.sideChatId === activeSideChatId}
                  isOldProject={false}
                  onSelect={() => handleSelect(item.sideChatId)}
                  onDelete={() =>
                    handleDelete({ sideChatId: item.sideChatId, title: item.title })
                  }
                />
              ))}
              {hasOtherProjects && (
                <>
                  <div
                    className={cn(
                      "px-2.5 pt-1.5 pb-1 text-[11px] font-medium text-muted-foreground/85",
                      grouped.currentProject.length > 0 && "mt-2"
                    )}
                  >
                    {t("其他项目历史（仅回看）")}
                  </div>
                  {grouped.otherProjects.map((item) => (
                    <HistoryRow
                      key={item.sideChatId}
                      item={item}
                      active={item.sideChatId === activeSideChatId}
                      isOldProject
                      onSelect={() => handleSelect(item.sideChatId)}
                      onDelete={() =>
                        handleDelete({ sideChatId: item.sideChatId, title: item.title })
                      }
                    />
                  ))}
                </>
              )}
            </>
          )}
        </div>
        {hasCurrentHistory && activeSideChatId && (
          <button
            type="button"
            onClick={() =>
              handleDelete({
                sideChatId: activeSideChatId,
                title: currentSummary?.title,
              })
            }
            className="mt-1 flex h-8 w-full cursor-pointer items-center gap-1.5 rounded-[var(--radius-lg)] px-2.5 text-[12px] text-muted-foreground transition-colors hover:bg-destructive-soft hover:text-destructive-foreground"
          >
            <Trash2Icon className="size-3.5" />
            <span>{t("删除当前旁聊")}</span>
          </button>
        )}
      </PopoverContent>
    </Popover>
  )
}
