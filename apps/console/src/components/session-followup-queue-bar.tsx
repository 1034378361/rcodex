import * as React from "react"
import { ChevronDownIcon, ChevronUpIcon, XIcon } from "lucide-react"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import type {
  QueuedInputSummary,
  SessionFollowUpQueueState,
} from "@/lib/session-followup-queue"
import { cn } from "@/lib/utils"

interface SessionFollowUpQueueBarProps {
  queue: SessionFollowUpQueueState | null | undefined
  busy?: boolean
  onCancelItem: (queueId: string) => void | Promise<void>
  onInterruptAndSend: (item: QueuedInputSummary) => void | Promise<void>
  onClearAll: () => void | Promise<void>
}

/**
 * Console 会话输入区上方无框软底「排队追问」条（PATROL-78）。
 * - 零四面重描边，严禁裸 text-warning；
 * - 支持单条/多条折叠、`paused_on_error` 暂停态、取消排队与二次确认「立即打断」。
 */
export function SessionFollowUpQueueBar({
  queue,
  busy = false,
  onCancelItem,
  onInterruptAndSend,
  onClearAll,
}: SessionFollowUpQueueBarProps) {
  const [expanded, setExpanded] = React.useState(false)
  const [confirmTarget, setConfirmTarget] = React.useState<QueuedInputSummary | null>(null)

  const items = queue?.items ?? []
  if (items.length === 0) return null

  const first = items[0]!
  const hasMultiple = items.length > 1
  const paused = queue?.reason === "paused_on_error"
  const statusText = paused
    ? "上一轮未完成，待发消息已暂停"
    : hasMultiple
      ? `待发送 · ${items.length} 条`
      : "运行中 · 本轮结束后自动发送"

  return (
    <>
      <div
        role="status"
        aria-live="polite"
        className="trail-feedback mb-2 flex flex-col gap-1.5 rounded-xl bg-muted/60 px-3 py-2"
      >
        <div className="flex items-center gap-2">
          <span
            aria-hidden="true"
            className={cn(
              "size-1.5 shrink-0 rounded-full",
              paused ? "bg-[var(--warning)]" : "bg-primary/70"
            )}
          />
          <button
            type="button"
            disabled={!hasMultiple}
            onClick={() => hasMultiple && setExpanded((prev) => !prev)}
            className={cn(
              "flex min-w-0 flex-1 items-center gap-2 text-left",
              hasMultiple ? "cursor-pointer" : "cursor-default"
            )}
          >
            <span
              className={cn(
                "shrink-0 text-[11.5px] font-medium tabular-nums",
                paused ? "text-[var(--warning-foreground)]" : "text-muted-foreground"
              )}
            >
              {statusText}
            </span>
            {(!hasMultiple || !expanded) && (
              <span className="min-w-0 flex-1 truncate text-[13px] text-foreground">
                {first.promptPreview || "附件消息"}
              </span>
            )}
            {hasMultiple &&
              (expanded ? (
                <ChevronUpIcon className="size-3.5 shrink-0 text-muted-foreground" />
              ) : (
                <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
              ))}
          </button>

          <div className="flex shrink-0 items-center gap-1">
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={busy}
              onClick={() => {
                if (paused) {
                  void onInterruptAndSend(first)
                } else {
                  setConfirmTarget(first)
                }
              }}
              className="h-7 px-2 text-xs text-muted-foreground hover:bg-muted hover:text-[var(--warning-foreground)]"
            >
              {paused ? "立即发送" : "立即打断"}
            </Button>

            {paused && hasMultiple ? (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                disabled={busy}
                onClick={() => void onClearAll()}
                className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
              >
                清空
              </Button>
            ) : (
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                disabled={busy}
                aria-label="取消排队"
                title="取消排队"
                onClick={() => void onCancelItem(first.queueId)}
                className="text-muted-foreground hover:text-foreground"
              >
                <XIcon className="size-3.5" />
              </Button>
            )}
          </div>
        </div>

        {hasMultiple && expanded && (
          <div className="flex flex-col gap-1 border-t border-border/70 pt-1.5">
            {items.map((item, idx) => (
              <div key={item.queueId} className="flex items-center gap-2 text-xs">
                <span className="w-5 shrink-0 text-[11.5px] text-muted-foreground tabular-nums">
                  {idx + 1}.
                </span>
                <span className="min-w-0 flex-1 truncate text-foreground">
                  {item.promptPreview || "附件消息"}
                </span>
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  disabled={busy}
                  aria-label="取消排队"
                  title="取消排队"
                  onClick={() => void onCancelItem(item.queueId)}
                  className="text-muted-foreground hover:text-foreground"
                >
                  <XIcon className="size-3.5" />
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>

      <AlertDialog
        open={Boolean(confirmTarget)}
        onOpenChange={(open) => {
          if (!open) setConfirmTarget(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>中断当前任务？</AlertDialogTitle>
            <AlertDialogDescription>
              当前任务进度将被终止，并立即发送此条追问。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>继续等待</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                const target = confirmTarget
                setConfirmTarget(null)
                if (target) void onInterruptAndSend(target)
              }}
            >
              中断并发送
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
