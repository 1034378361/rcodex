import * as React from "react"
import {
  AlertCircleIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  HistoryIcon,
  InfoIcon,
  XIcon,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@/components/ui/dialog"
import { ItemSeparator } from "@/components/ui/item"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Spinner } from "@/components/ui/spinner"
import { MetaText } from "@/components/ui/tag-meta"
import { toast } from "@/components/ui/toast"
import {
  formatShortInterruptTime,
  MAX_SETTLE_INTERRUPTED_BATCH,
  type SettleBatchOutcome,
  type SettleInterruptedCandidate,
} from "@/lib/settle-interrupted-model"
import { cn } from "@/lib/utils"

/**
 * 需求 A2 条件露出清理横幅（`待关注` 列顶）：
 * 仅在可清理历史重启中断任务数 >= 1 时渲染，无硬边框 bg-warning-soft。
 */
export function SettleInterruptedBanner({
  count,
  onOpen,
  className,
}: {
  count: number
  onOpen: () => void
  className?: string
}) {
  if (count <= 0) return null
  return (
    <div
      className={cn(
        "flex items-center justify-between gap-2 rounded-xl bg-warning-soft px-3 py-2 text-warning-foreground",
        className
      )}
    >
      <div className="flex min-w-0 items-center gap-2">
        <HistoryIcon className="size-3.5 shrink-0" />
        <span className="text-xs leading-snug font-medium">
          <span className="tabular-nums">{count}</span> 条历史重启中断任务可清理
        </span>
      </div>
      <Button
        type="button"
        size="xs"
        variant="secondary"
        onClick={onOpen}
        className="shrink-0 border-0 bg-card/85 text-foreground shadow-none hover:bg-card"
      >
        一键清理
      </Button>
    </div>
  )
}

/** 需求 A2 批量预览确认 Dialog（上限 50、自动标注保护项、409 冲突柔和同步态）。 */
export function SettleInterruptedDialog({
  open,
  entries,
  protectedCount,
  showGroupName = false,
  onOpenChange,
  onConfirm,
}: {
  open: boolean
  entries: readonly SettleInterruptedCandidate[]
  protectedCount: number
  showGroupName?: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: (items: readonly SettleInterruptedCandidate[]) => Promise<SettleBatchOutcome>
}) {
  const [selectedIds, setSelectedIds] = React.useState<Set<string>>(() => new Set())
  const [submitting, setSubmitting] = React.useState(false)
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null)
  const [conflictNotice, setConflictNotice] = React.useState<string | null>(null)
  const [conflictedIds, setConflictedIds] = React.useState<Set<string>>(() => new Set())
  const [protectedExpanded, setProtectedExpanded] = React.useState(false)

  React.useEffect(() => {
    if (!open) return
    const initial = new Set(
      entries.slice(0, MAX_SETTLE_INTERRUPTED_BATCH).map((e) => e.taskId)
    )
    setSelectedIds(initial)
    setSubmitting(false)
    setErrorMsg(null)
    setConflictNotice(null)
    setConflictedIds(new Set())
    setProtectedExpanded(false)
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  // 列表刷新后同步剔除已不存在的勾选 ID
  React.useEffect(() => {
    if (!open) return
    const valid = new Set(entries.map((e) => e.taskId))
    setSelectedIds((prev) => {
      let changed = false
      const next = new Set<string>()
      for (const id of prev) {
        if (valid.has(id) && !conflictedIds.has(id)) next.add(id)
        else changed = true
      }
      return changed ? next : prev
    })
  }, [entries, conflictedIds, open])

  const selectableEntries = React.useMemo(
    () => entries.filter((e) => !conflictedIds.has(e.taskId)),
    [entries, conflictedIds]
  )
  const maxSelectableCount = Math.min(selectableEntries.length, MAX_SETTLE_INTERRUPTED_BATCH)
  const allSelected =
    maxSelectableCount > 0 && selectedIds.size >= maxSelectableCount
  const overflowCount = Math.max(0, entries.length - MAX_SETTLE_INTERRUPTED_BATCH)

  const toggleAll = (checked: boolean) => {
    if (submitting) return
    if (!checked) {
      setSelectedIds(new Set())
      return
    }
    setSelectedIds(
      new Set(selectableEntries.slice(0, MAX_SETTLE_INTERRUPTED_BATCH).map((e) => e.taskId))
    )
  }

  const toggleItem = (taskId: string, checked: boolean) => {
    if (submitting || conflictedIds.has(taskId)) return
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (checked) {
        if (next.size >= MAX_SETTLE_INTERRUPTED_BATCH) return prev
        next.add(taskId)
      } else {
        next.delete(taskId)
      }
      return next
    })
  }

  const handleSubmit = async () => {
    const picked = entries.filter((e) => selectedIds.has(e.taskId) && !conflictedIds.has(e.taskId))
    if (picked.length === 0 || submitting) return
    setSubmitting(true)
    setErrorMsg(null)
    try {
      const outcome = await onConfirm(picked)
      if (outcome.errorMessage) {
        setErrorMsg(outcome.errorMessage)
        return
      }
      if (outcome.conflictedIds.length > 0) {
        setConflictedIds((prev) => {
          const next = new Set(prev)
          outcome.conflictedIds.forEach((id) => next.add(id))
          return next
        })
        setConflictNotice(
          outcome.noticeMessage ||
            `${outcome.conflictedIds.length} 条任务状态已变化，已自动刷新最新状态`
        )
        return
      }
      toast.add({
        title: `已清理 ${outcome.settledIds.length} 条历史中断任务`,
        type: "success",
      })
      onOpenChange(false)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (submitting && !next) return
        onOpenChange(next)
      }}
    >
      <DialogContent
        showCloseButton={false}
        className="flex max-h-[82vh] w-[min(520px,92vw)] max-w-none flex-col gap-0 overflow-hidden rounded-2xl border-0 bg-popover p-0 shadow-xl ring-1 ring-border/60"
      >
        <div className="flex items-center justify-between gap-3 px-5 pt-5 pb-3">
          <DialogTitle className="text-[15px] font-semibold text-foreground">
            清理历史重启中断任务
          </DialogTitle>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            disabled={submitting}
            aria-label="关闭"
            onClick={() => onOpenChange(false)}
          >
            <XIcon className="size-4" />
          </Button>
        </div>

        {errorMsg && (
          <div
            role="alert"
            className="mx-5 mb-2 flex items-center gap-2 rounded-xl bg-destructive-soft px-3 py-2 text-xs text-destructive-foreground"
          >
            <AlertCircleIcon className="size-3.5 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {conflictNotice && (
          <div
            role="status"
            className="mx-5 mb-2 flex items-center gap-2 rounded-xl bg-info-soft px-3 py-2 text-xs text-info-foreground"
          >
            <InfoIcon className="size-3.5 shrink-0" />
            <span>{conflictNotice}</span>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 px-5 pb-2 text-xs text-muted-foreground">
          <label className="inline-flex cursor-pointer items-center gap-2 select-none">
            <Checkbox
              checked={allSelected}
              disabled={submitting || maxSelectableCount === 0}
              onCheckedChange={(checked) => toggleAll(Boolean(checked))}
            />
            <span className="tabular-nums">
              已选 {selectedIds.size} / {entries.length} 条
            </span>
            {overflowCount > 0 && (
              <MetaText>单批最多清理 50 条</MetaText>
            )}
          </label>

          {protectedCount > 0 && (
            <button
              type="button"
              onClick={() => setProtectedExpanded((prev) => !prev)}
              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground"
            >
              {protectedExpanded ? (
                <ChevronDownIcon className="size-3" />
              ) : (
                <ChevronRightIcon className="size-3" />
              )}
              <span className="tabular-nums">已自动保护 {protectedCount} 条在途/待拍板项</span>
            </button>
          )}
        </div>

        {protectedExpanded && protectedCount > 0 && (
          <div className="mx-5 mb-2 rounded-lg bg-muted/50 px-3 py-1.5 text-[11.5px] text-muted-foreground">
            含未决拍板或进行中回复的任务不会纳入清理
          </div>
        )}

        <ScrollArea className="max-h-[42vh] px-3 pb-3">
          {entries.length === 0 ? (
            <div className="py-10 text-center text-xs text-muted-foreground">
              暂无可清理的历史中断任务
            </div>
          ) : (
            <div className="rounded-xl bg-muted/45 px-2 py-1">
              {entries.map((entry, idx) => {
                const isConflicted = conflictedIds.has(entry.taskId)
                const checked = selectedIds.has(entry.taskId) && !isConflicted
                const limitReached =
                  !checked && selectedIds.size >= MAX_SETTLE_INTERRUPTED_BATCH
                const timeLabel = formatShortInterruptTime(entry.updatedAt)
                const metaParts = [
                  showGroupName ? entry.groupName : "",
                  timeLabel ? `中断于 ${timeLabel}` : "",
                ].filter(Boolean)

                return (
                  <React.Fragment key={entry.taskId}>
                    {idx > 0 && <ItemSeparator className="my-0.5 mx-2" />}
                    <label
                      className={cn(
                        "flex min-h-[48px] cursor-pointer items-start gap-2.5 rounded-lg px-2.5 py-2 transition-colors",
                        isConflicted
                          ? "cursor-default bg-info-soft/70"
                          : "hover:bg-muted/80"
                      )}
                    >
                      <Checkbox
                        className="mt-0.5"
                        checked={checked}
                        disabled={submitting || isConflicted || limitReached}
                        onCheckedChange={(val) => toggleItem(entry.taskId, Boolean(val))}
                      />
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center justify-between gap-2">
                          <span
                            data-i18n-ignore="true"
                            className="truncate text-[13px] font-medium text-foreground"
                          >
                            {entry.title}
                          </span>
                          {isConflicted && (
                            <span className="shrink-0 rounded-md bg-info-soft px-1.5 py-0.5 text-[11px] font-medium text-info-foreground">
                              状态已更新
                            </span>
                          )}
                        </div>
                        {metaParts.length > 0 && (
                          <MetaText className="block truncate">
                            {metaParts.join(" · ")}
                          </MetaText>
                        )}
                      </div>
                    </label>
                  </React.Fragment>
                )
              })}
            </div>
          )}
        </ScrollArea>

        <div className="flex flex-wrap items-center justify-between gap-3 bg-muted/35 px-5 py-3.5">
          <span className="text-[11.5px] text-muted-foreground">
            仅归档任务记录，不删除聊天消息
          </span>
          <div className="flex shrink-0 items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={submitting}
              onClick={() => onOpenChange(false)}
            >
              取消
            </Button>
            <Button
              type="button"
              size="sm"
              variant="default"
              disabled={submitting || selectedIds.size === 0}
              onClick={() => void handleSubmit()}
            >
              {submitting ? (
                <>
                  <Spinner data-icon="inline-start" className="size-3.5" />
                  清理中…
                </>
              ) : (
                `清理已选（${selectedIds.size}）`
              )}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
