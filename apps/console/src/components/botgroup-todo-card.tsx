import { memo, useState, type ReactNode } from "react"
import {
  BugIcon,
  ChevronRightIcon,
  FileTextIcon,
  MessageSquareTextIcon,
  PaperclipIcon,
  PencilIcon,
} from "lucide-react"
import { useI18n } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import type { Todo } from "@/lib/botgroup-todo"
import { TodoAttachments, type TodoPreview } from "./botgroup-todo-attachments"
import { Button } from "./ui/button"
import { ConfirmAlertDialog } from "./ui/alert-dialog"
import { Checkbox } from "./ui/checkbox"
import { StatusDot } from "./ui/tag-meta"
import { Tooltip, TooltipTrigger, TooltipContent } from "./ui/tooltip"
import { AiShimmerStatus, AnimatedTrashIcon } from "./ui/motion"

function Hint({ label, children }: { label?: string; children: ReactNode }) {
  if (!label) return children
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="inline-flex" tabIndex={0} />}>
        {children}
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

export type TodoAction =
  "note" | "ready" | "done" | "edit" | "delete" | "dispatch" | "jump"

// 录入区连续输入时，未变化的卡片不重复构建。
export const TodoCard = memo(function TodoCard({
  item: x,
  group,
  preview,
  busy,
  noLead,
  label,
  isNext,
  draftLocked,
  editing,
  onAction,
}: {
  item: Todo
  group: string
  preview: (value: TodoPreview) => void
  busy: boolean
  noLead?: string
  label: string
  isNext: boolean
  draftLocked: boolean
  editing: boolean
  onAction: (item: Todo, action: TodoAction) => void
}) {
  const { t } = useI18n()
  const [expanded, show] = useState(false)
  const [confirmFinish, setConfirmFinish] = useState(false)
  const done = x.status === "done",
    running = x.status === "in_progress",
    paused = x.status === "interrupted",
    queued = x.status === "ready"

  const editHint = draftLocked ? t("请先提交或清空顶部输入") : undefined
  const move = (status: "note" | "ready" | "done") => onAction(x, status)
  const attachmentCount = x.attachments?.length ?? 0

  // 已完成条目渲染为紧凑归档行（默认单行约 44px，去多行粗删除线），点击正文可展开详情。
  if (done) {
    const hasDetails = Boolean(x.description || x.lastRunSummary || attachmentCount > 0)
    return (
      <article
        className={cn(
          "min-w-0 rounded-[var(--radius-lg)] px-2.5 py-2 transition-[background-color,box-shadow] duration-[var(--rc-motion-micro)] ease-[var(--rc-ease-out)] motion-reduce:transition-none",
          expanded
            ? "bg-[var(--surface-l2)] shadow-[var(--rc-elev-l2)]"
            : "bg-transparent hover:bg-[var(--surface-l2)]/80"
        )}
      >
        <div className="flex min-h-7 items-center gap-2">
          <Checkbox
            className="shrink-0"
            checked
            disabled={busy}
            aria-label={t("取消完成")}
            onCheckedChange={() => move("note")}
          />
          {hasDetails ? (
            <button
              type="button"
              aria-expanded={expanded}
              onClick={() => show(!expanded)}
              className="flex min-w-0 flex-1 items-center gap-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-[var(--radius-sm)]"
            >
              <ChevronRightIcon
                aria-hidden="true"
                className={cn(
                  "size-3 shrink-0 text-muted-foreground/75 transition-transform duration-[var(--rc-motion-micro)] motion-reduce:transition-none",
                  expanded && "rotate-90"
                )}
              />
              <span
                className="min-w-0 flex-1 line-clamp-1 text-[13px] text-muted-foreground"
                data-i18n-ignore="true"
              >
                {x.title}
              </span>
              {attachmentCount > 0 && (
                <span className="inline-flex shrink-0 items-center gap-0.5 font-mono text-[11px] text-muted-foreground/70 tabular-nums">
                  <PaperclipIcon className="size-3" aria-hidden="true" />
                  {attachmentCount}
                </span>
              )}
            </button>
          ) : (
            <span
              className="min-w-0 flex-1 line-clamp-1 text-[13px] text-muted-foreground"
              data-i18n-ignore="true"
            >
              {x.title}
            </span>
          )}
          <div className="flex shrink-0 items-center gap-0.5">
            {!!x.linkedMessageSeq && (
              <Hint label={t("查看群聊")}>
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={t("查看群聊")}
                  className="text-muted-foreground hover:text-foreground"
                  onClick={() => onAction(x, "jump")}
                >
                  <MessageSquareTextIcon className="size-3.5" />
                </Button>
              </Hint>
            )}
            <Hint label={t("删除")}>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={t("删除")}
                className="text-muted-foreground hover:bg-destructive-soft hover:text-destructive-foreground"
                disabled={busy || editing}
                onClick={() => onAction(x, "delete")}
              >
                <AnimatedTrashIcon className="size-3.5" />
              </Button>
            </Hint>
          </div>
        </div>
        {expanded && hasDetails && (
          <div className="mt-2 flex flex-col gap-1.5 pl-6 text-xs text-muted-foreground">
            {x.description && (
              <p
                className="leading-relaxed whitespace-pre-wrap wrap-anywhere"
                data-i18n-ignore="true"
              >
                {x.description}
              </p>
            )}
            {x.lastRunSummary && (
              <p
                className="rounded-[var(--radius-md)] bg-[var(--surface-well)]/70 px-2 py-1 text-[11.5px] leading-relaxed wrap-anywhere"
                data-i18n-ignore="true"
              >
                {x.lastRunSummary}
              </p>
            )}
            <TodoAttachments group={group} items={x.attachments} preview={preview} />
          </div>
        )}
      </article>
    )
  }

  const dispatch = (variant: "secondary" | "ghost") => (
    <Hint label={noLead}>
      <Button
        size="xs"
        disabled={busy || !!noLead}
        variant={variant}
        onClick={() => onAction(x, "dispatch")}
      >
        {t(paused ? "重试交办" : "交给 Lead")}
      </Button>
    </Hint>
  )

  return (
    <article
      className={cn(
        "relative grid min-w-0 grid-cols-1 gap-2 rounded-[var(--radius-xl)] p-3 text-card-foreground transition-[background-color,box-shadow] duration-[var(--rc-motion-micro)] ease-[var(--rc-ease-out)] motion-reduce:transition-none",
        editing
          ? "bg-[color-mix(in_srgb,var(--brand-dot)_6%,var(--surface-l2))] shadow-[var(--rc-elev-input-focus)]"
          : running || isNext
            ? "bg-[color-mix(in_srgb,var(--brand-dot)_3.5%,var(--surface-l2))] shadow-[var(--rc-elev-l3)]"
            : paused
              ? "bg-[color-mix(in_srgb,var(--warning-foreground)_4%,var(--surface-l2))] shadow-[var(--rc-elev-l3)]"
              : "bg-[var(--surface-l2)] shadow-[var(--rc-elev-l2)]"
      )}
    >
      {/* 顶行极简元数据：唯一合并状态 + 优先级 + 类型（消除双圆点冗余） */}
      <div className="flex flex-wrap items-center gap-2 text-[11.5px]">
        {x.queuedForDispatch ? (
          <StatusDot tone="muted">{t("排队中")}</StatusDot>
        ) : running ? (
          <AiShimmerStatus
            running
            stageKey="todo-running"
            label={t("推进中")}
            className="text-[11.5px] font-medium"
          />
        ) : paused ? (
          <StatusDot tone="warning">{label}</StatusDot>
        ) : isNext ? (
          <Hint label={t("待推进队列首位，群空闲后自动交办")}>
            <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
              <span
                aria-hidden="true"
                className="size-1.5 shrink-0 rounded-full bg-[var(--brand-dot)]"
              />
              {t("下个自动推进")}
            </span>
          </Hint>
        ) : queued ? (
          <span className="inline-flex items-center gap-1.5 text-muted-foreground">
            <span
              aria-hidden="true"
              className="size-1.5 shrink-0 rounded-full bg-[var(--brand-dot)]/80"
            />
            {label}
          </span>
        ) : (
          <span className="text-muted-foreground/85">{label}</span>
        )}
        <span
          className={cn(
            "font-mono text-[11px] tabular-nums",
            x.priority === "P0"
              ? "rounded-[var(--radius-sm)] bg-destructive-soft px-1.5 py-px font-medium text-destructive-foreground"
              : x.priority === "P1"
                ? "text-muted-foreground"
                : "text-muted-foreground/70"
          )}
        >
          {x.priority}
        </span>
        <span
          className={cn(
            "inline-flex items-center gap-1 text-[11px]",
            x.category === "bug"
              ? "font-medium text-destructive-foreground"
              : "text-muted-foreground/85"
          )}
        >
          {x.category === "bug" ? (
            <BugIcon className="size-3 shrink-0" aria-hidden="true" />
          ) : (
            <FileTextIcon className="size-3 shrink-0" aria-hidden="true" />
          )}
          {x.category === "bug" ? "Bug" : t("需求")}
        </span>
        {editing && (
          <span className="ml-auto text-[11px] font-medium text-[var(--brand-dot)]">
            {t("编辑中")}
          </span>
        )}
      </div>

      {/* 核心正文层 */}
      <div className="flex items-start gap-2">
        <Hint label={running ? t("推进中，请查看群聊") : undefined}>
          <Checkbox
            className="mt-0.5 shrink-0"
            checked={false}
            disabled={busy || running}
            aria-label={t("标记完成")}
            onCheckedChange={() => move("done")}
          />
        </Hint>
        <div
          className="min-w-0 flex-1 wrap-anywhere"
          data-i18n-ignore="true"
        >
          <p className="text-[13.5px] leading-snug font-medium text-foreground">
            {x.title}
          </p>
          {x.description && (
            <button
              type="button"
              className={cn(
                "mt-1 w-full text-left text-xs leading-relaxed whitespace-pre-wrap text-muted-foreground",
                !expanded && "line-clamp-2"
              )}
              aria-expanded={expanded}
              onClick={() => show(!expanded)}
            >
              {x.description}
            </button>
          )}
          {x.lastRunSummary && (
            <p className="mt-1.5 rounded-[var(--radius-md)] bg-[var(--surface-well)]/70 px-2 py-1 text-[11.5px] leading-relaxed text-muted-foreground">
              {x.lastRunSummary}
            </p>
          )}
        </div>
      </div>

      {/* 附件条与标题左轴严格对齐（16px Checkbox + 8px gap = pl-6） */}
      <TodoAttachments
        group={group}
        items={x.attachments}
        preview={preview}
        className="pl-6"
      />

      {/* 尾栏操作严格收敛：左 1 主 + 1 次，右编辑/删除微图标 */}
      <div className="flex flex-wrap items-center gap-1 pt-0.5">
        {paused && (
          <>
            {dispatch("secondary")}
            {x.linkedMessageSeq ? (
              <Button
                size="xs"
                variant="ghost"
                onClick={() => onAction(x, "jump")}
              >
                {t("查看群聊")} ›
              </Button>
            ) : (
              <Button
                disabled={busy}
                size="xs"
                variant="ghost"
                onClick={() => move("ready")}
              >
                {t("重置待推进")}
              </Button>
            )}
          </>
        )}
        {queued && (
          <>
            {dispatch("secondary")}
            <Button
              disabled={busy}
              size="xs"
              variant="ghost"
              onClick={() => move("note")}
            >
              {t("移回仅记录")}
            </Button>
          </>
        )}
        {!queued && !paused && !running && (
          <>
            <Button
              disabled={busy}
              size="xs"
              variant="secondary"
              onClick={() => move("ready")}
            >
              {t("设为待推进")}
            </Button>
            {dispatch("ghost")}
          </>
        )}
        {running && (
          <>
            {!!x.linkedMessageSeq && (
              <Button
                size="xs"
                variant="secondary"
                onClick={() => onAction(x, "jump")}
              >
                {t("查看群聊")} ›
              </Button>
            )}
            <Button
              size="xs"
              variant="ghost"
              disabled={busy}
              onClick={() =>
                x.lastRunSummary ? move("done") : setConfirmFinish(true)
              }
            >
              {t("标记完成")}
            </Button>
          </>
        )}
        <ConfirmAlertDialog
          open={confirmFinish}
          onOpenChange={setConfirmFinish}
          title={t("手动标记为已完成？")}
          description={t("当前条目仍处于推进中。若实际执行已结束或卡住，可手动归档为已完成。")}
          confirmLabel={t("标记完成")}
          onConfirm={() => {
            setConfirmFinish(false)
            move("done")
          }}
        />
        {!running && (
          <div className="ml-auto flex items-center gap-0.5">
            {paused && !!x.linkedMessageSeq && (
              <Hint label={t("重置待推进")}>
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => move("ready")}
                  className="text-muted-foreground hover:text-foreground"
                >
                  {t("重置待推进")}
                </Button>
              </Hint>
            )}
            <Hint label={editHint ?? t("编辑")}>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={t("编辑")}
                disabled={busy || !!editHint}
                className="text-muted-foreground hover:text-foreground"
                onClick={() => onAction(x, "edit")}
              >
                <PencilIcon className="size-3.5" />
              </Button>
            </Hint>
            <Hint label={t("删除")}>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={t("删除")}
                className="text-muted-foreground hover:bg-destructive-soft hover:text-destructive-foreground"
                disabled={busy || editing}
                onClick={() => onAction(x, "delete")}
              >
                <AnimatedTrashIcon className="size-3.5" />
              </Button>
            </Hint>
          </div>
        )}
      </div>
    </article>
  )
})
