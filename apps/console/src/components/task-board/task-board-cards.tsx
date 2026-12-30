import * as React from "react"
import { CallbackActions } from "@/components/botgroup-callback-dialog"
import {
  ArchiveXIcon,
  ArrowUpRightIcon,
  CheckIcon,
  GitMergeIcon,
} from "lucide-react"

import { BotAvatar } from "@/components/bot-avatar"
import { useI18n } from "@/lib/i18n"
import "./task-board.css"
import { Spinner } from "@/components/ui/spinner"
import { type BotGroupBoardTask } from "@/lib/gateway-api"
import {
  boardProgress,
  formatTaskBoardStepDuration,
  formatTaskBoardRelativeTime,
  getAttentionReasonLabel,
  getTaskLastExecutedAt,
} from "@/lib/task-board-model"
import { cn } from "@/lib/utils"

/** shadcn base-nova 极简任务短卡（全局看板与单群轻抽屉共用，严格 ≤3 处信息，零副标题/日志）。 */
export function TaskBoardMiniCard({
  task,
  hideGroupBadge = false,
  lowPowerFlow = false,
  selected = false,
  busy = false,
  canManualSettle = false,
  onSelect,
  onQuickMarkDone,
  onQuickSettle,
  onJumpToMessage,
}: {
  task: BotGroupBoardTask
  hideGroupBadge?: boolean
  lowPowerFlow?: boolean
  selected?: boolean
  busy?: boolean
  canManualSettle?: boolean
  onSelect: (anchorEl: HTMLElement, task: BotGroupBoardTask) => void
  onQuickMarkDone?: (task: BotGroupBoardTask) => void
  onQuickSettle?: (task: BotGroupBoardTask) => void
  onJumpToMessage?: (groupId: string, seq: number) => void
}) {
  const isAttention = task.effectiveStatus === "attention"
  const isRunning = task.effectiveStatus === "running"

  const isErr = task.attentionReason === "error_interrupted"
  const relTime = formatTaskBoardRelativeTime(getTaskLastExecutedAt(task))

  const { t } = useI18n()
  const { done, total, duration, running, percent } = boardProgress(task)
  const owner = running || task.owner
  const track = isRunning
    ? "running"
    : isAttention && task.attentionReason !== "unclaimed"
      ? isErr
        ? "error"
        : "waiting"
      : undefined
  const detail = running?.summary || task.summary
  const fill = React.useRef<HTMLSpanElement>(null)
  React.useEffect(() => {
    const el = fill.current
    if (!el || !isRunning || lowPowerFlow || typeof el.animate !== "function")
      return
    const media = window.matchMedia("(prefers-reduced-motion: reduce)")
    let motion: Animation | undefined
    function sync() {
      motion?.cancel()
      if (!media.matches)
        motion = el?.animate(
          percent === undefined
            ? { transform: ["translateX(0)", "translateX(194%)"] }
            : { opacity: [0.58, 1] },
          {
            duration: 1200,
            iterations: Infinity,
            direction: "alternate",
            easing: "ease-in-out",
          }
        )
    }
    sync()
    media.addEventListener("change", sync)
    return () => {
      motion?.cancel()
      media.removeEventListener("change", sync)
    }
  }, [isRunning, lowPowerFlow, percent])
  return (
    <div
      className={cn(
        "tb-card group/card relative",
        selected && "ring-[1.5px] ring-foreground/22 shadow-sm dark:ring-foreground/28",
        busy && "pointer-events-none opacity-65"
      )}
    >
      <button
        type="button"
        disabled={busy}
        onClick={(e) => onSelect(e.currentTarget, task)}
        className="flex w-full min-w-0 flex-col gap-2 text-left"
      >
        <span className="flex min-h-6 w-full min-w-0 items-center gap-1.5">
          <span className="shrink-0 font-mono text-[11px] font-medium text-muted-foreground/85 tabular-nums">
            #{task.rootSeq}
          </span>
          {owner && (
            <span className="inline-flex min-w-0 flex-1 items-center gap-1.5">
              <BotAvatar
                title={owner.name}
                avatar={
                  owner.avatar ??
                  (owner.botId && owner.botId === task.owner?.botId
                    ? task.owner.avatar
                    : undefined)
                }
                seed={owner.botId || owner.name}
                size="sm"
                preferStatic
                className="shrink-0 rounded-[6px]"
              />
              <span
                data-i18n-ignore="true"
                title={owner.name}
                className="truncate font-sans text-[12px] font-medium text-foreground/85"
              >
                {owner.name}
              </span>
            </span>
          )}
          <span className="ml-auto inline-flex shrink-0 items-center gap-1 font-mono text-[11px] text-muted-foreground tabular-nums">
            {task.mergeGroupId && (
              <GitMergeIcon
                aria-label={t("已合并")}
                className="size-3 shrink-0"
              />
            )}
            {formatTaskBoardStepDuration(duration) || relTime}
          </span>
        </span>
        <strong
          data-i18n-ignore="true"
          className="line-clamp-2 text-[13px] leading-snug font-semibold"
        >
          {task.title}
        </strong>
        {(detail ||
          (isAttention && task.attentionReason !== "unclaimed") ||
          isRunning) && (
          <span className="w-full truncate" data-tone={track}>
            {isAttention && task.attentionReason !== "unclaimed"
              ? t(getAttentionReasonLabel(task.attentionReason))
              : detail || t("进行中")}
          </span>
        )}
        {track && (
          <span className="tb-track" data-tone={track}>
            <span
              ref={fill}
              style={{
                width: isRunning
                  ? percent === undefined
                    ? "34%"
                    : percent + "%"
                  : "100%",
              }}
              data-indefinite={percent === undefined && isRunning}
            />
          </span>
        )}
        <span className="flex w-full items-center gap-1.5">
          {total > 0 && (
            <span className="shrink-0 font-mono">
              {done}/{total} {t("步")}
            </span>
          )}
          {!hideGroupBadge && (
            <span data-i18n-ignore="true" className="tb-group truncate">
              {task.groupName}
            </span>
          )}
        </span>
      </button>
      {task.dispatchedFrom && (
        <div className="pr-14">
          <CallbackActions task={task} />
        </div>
      )}
      <BoardActions
        {...{
          task,
          busy,
          canManualSettle,
          onQuickMarkDone,
          onQuickSettle,
          onJumpToMessage,
        }}
      />
    </div>
  )
}

export function BoardActions({
  task,
  busy,
  canManualSettle,
  onQuickMarkDone,
  onQuickSettle,
  onJumpToMessage,
}: Omit<React.ComponentProps<typeof TaskBoardMiniCard>, "onSelect">) {
  const isDone = task.effectiveStatus === "done"
  return (
    <div className="tb-actions flex items-center gap-1 rounded-md pl-1 opacity-0 transition-opacity duration-150 group-hover/card:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100">
      {busy ? (
        <Spinner className="size-3.5 text-muted-foreground" />
      ) : (
        <>
          {canManualSettle && onQuickSettle && (
            <button
              type="button"
              aria-label="核对并结案"
              title="核对并结案（同步台账）"
              onClick={(e) => {
                e.stopPropagation()
                onQuickSettle(task)
              }}
              className="inline-flex size-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <ArchiveXIcon className="size-3.5" />
            </button>
          )}
          {!isDone && !canManualSettle && onQuickMarkDone && (
            <button
              type="button"
              aria-label="仅标记看板完成"
              title="仅标记看板完成（不影响后台台账与未决审批）"
              onClick={(e) => {
                e.stopPropagation()
                onQuickMarkDone(task)
              }}
              className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-success-soft hover:text-success-foreground"
            >
              <CheckIcon className="size-3.5" />
            </button>
          )}
          {onJumpToMessage && (
            <button
              type="button"
              aria-label="跳至原消息"
              title="跳至原消息"
              onClick={(e) => {
                e.stopPropagation()
                onJumpToMessage(task.groupId, task.rootSeq)
              }}
              className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <ArrowUpRightIcon className="size-3.5" />
            </button>
          )}
        </>
      )}
    </div>
  )
}
