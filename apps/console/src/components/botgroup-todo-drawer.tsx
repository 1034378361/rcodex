import { useMemo, useEffect, useRef, useState, useCallback } from "react"
import {
  BugIcon,
  FileTextIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  MinusIcon,
  SearchXIcon,
  PlusIcon,
  ListTodoIcon,
  SettingsIcon,
} from "lucide-react"
import { gatewayApi as api, GatewayApiError } from "@/lib/gateway-api"
import {
  type Change,
  type Snapshot,
  type Todo,
  type Draft,
  type Config,
  orderTodos,
  splitTodoText,
} from "@/lib/botgroup-todo"
import { useI18n } from "@/lib/i18n"
import { Button } from "./ui/button"
import { TrailSegmented } from "./ui/trail-segmented"

import {
  existingFiles,
  todoFilePatch,
  type TodoFile,
} from "@/lib/botgroup-todo-files"
import { useTodoFiles } from "./use-botgroup-todo-files"
import {
  FileHint,
  TodoAttachments,
  TodoDropOverlay,
  TodoFilePicker,
  TodoLightbox,
  type TodoPreview,
} from "./botgroup-todo-attachments"
import { Spinner } from "./ui/spinner"
import { XIcon } from "lucide-react"
import { Textarea } from "./ui/textarea"
import { Switch } from "./ui/switch"
import {
  RightSideDrawerShell,
  RightSideDrawerDiscardBanner,
  useRightSideDrawerWidth,
} from "./right-side-drawer-shell"
import {
  Collapsible,
  CollapsibleTrigger,
  CollapsibleContent,
} from "./ui/collapsible"
import {
  Select,
  SelectValue,
  SelectContent,
  SelectTrigger,
  SelectItem,
  SelectGroup,
} from "./ui/select"
import { TodoCard, type TodoAction } from "./botgroup-todo-card"
import { Alert, AlertAction } from "./ui/alert"
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  EmptyDescription,
  EmptyContent,
} from "./ui/empty"
import { StatusDot, MetaText } from "./ui/tag-meta"
import { ConfirmAlertDialog } from "./ui/alert-dialog"
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip"
import { Skeleton } from "./ui/skeleton"
import { ScrollMaskArea } from "./ui/motion/scroll-mask-area"
import { cn } from "@/lib/utils"
import type { ReactNode } from "react"

function Segments({
  name,
  value,
  options,
  disabled,
  onPick,
}: {
  name: string
  value: string
  options: Record<string, ReactNode>
  disabled?: boolean
  onPick: (v: string) => void
}) {
  return (
    <TrailSegmented<string>
      aria-label={name}
      size="xs"
      disabled={disabled}
      value={value}
      onValueChange={onPick}
      options={Object.entries(options).map(([key, label]) => ({
        value: key,
        label,
      }))}
    />
  )
}

export function TodoBadge({ change }: { change?: Change }) {
  const { isEnglish: e } = useI18n()
  return (
    <>
      <ListTodoIcon />
      {!!change?.counts.ready && (
        <span className="font-mono text-xs tabular-nums">
          {change.counts.ready}
        </span>
      )}
      {!!change?.counts.interrupted && (
        <span
          aria-label={e ? "Interrupted" : "已中断"}
          className="size-1.5 rounded-full bg-warning"
        />
      )}
    </>
  )
}

export type TodoEditor = {
  text: string
  category: Draft["category"]
  priority: Draft["priority"]
  ready: boolean
  files: TodoFile[]
  original?: Todo
}
const empty: TodoEditor = {
  text: "",
  files: [],
  category: "idea",
  priority: "P1",
  ready: false,
}
function editorFor(x: Todo): TodoEditor {
  return {
    text: x.description ? x.title + "\n" + x.description : x.title,
    category: x.category,
    priority: x.priority,
    original: x,
    files: existingFiles(x.attachments),
    ready: false,
  }
}
type Prompt = { kind: "queue" | "delete"; item: Todo } | { kind: "clear" }
type Props = {
  drafts?: Map<string, TodoEditor>
  group: string
  open: boolean
  signal: number
  change?: Change
  publish: (v: Change) => void
  close: () => void
  jump: (seq: number) => void
  settings: () => void
}
export function BotGroupTodoDrawer({
  group,
  drafts,
  signal,
  open,
  change,
  publish,
  close,
  jump,
  settings,
}: Props) {
  const { isEnglish: e, t } = useI18n()
  const [data, set] = useState<Snapshot>()
  const [error, fail] = useState("")

  const [draft, setDraft] = useState(() => drafts?.get(group) ?? empty)
  const { original, text, priority, ready, files } = draft
  const latest = useRef(draft)
  const [preview, setPreview] = useState<TodoPreview | null>(null)
  const changedFiles =
    files.length !== (original?.attachments?.length ?? 0) ||
    files.some((entry, i) => entry.key !== original?.attachments?.[i]?.id)
  const baseline = original ? editorFor(original) : empty
  const dirty =
    changedFiles ||
    (original
      ? text !== baseline.text ||
        priority !== baseline.priority ||
        draft.category !== baseline.category
      : !!text.trim())
  const [discard, setDiscard] = useState<"close" | "cancel" | null>(null)
  const [prompt, ask] = useState<Prompt | null>(null)
  const [popup, setPopup] = useState(false)
  const [panel, setPanel] = useState(false)
  const [filter, filterBy] = useState("all")
  const [category, choose] = useState("all")
  const [doneExpanded, setDoneExpanded] = useState<boolean | null>(null)
  useEffect(() => {
    setDoneExpanded(null)
  }, [group])

  const input = useRef<HTMLTextAreaElement>(null)
  const keep = useRef<HTMLButtonElement>(null)
  const generation = useRef(0)
  const locks = useRef(new Set<string>())
  const [pending, lock] = useState(new Set<string>())
  const editorKey = original?.id ?? "create"
  const saving = pending.has(editorKey)
  const edit = useCallback(
    (v: TodoEditor) => {
      latest.current = v
      if (v === empty) drafts?.delete(group)
      else drafts?.set(group, v)
      setDraft(v)
    },
    [drafts, group]
  )
  // 并发回包只替换对应附件，始终以最新正文和已完成的其他上传为准。
  const updateFiles = useCallback(
    (fn: (v: TodoFile[]) => TodoFile[]) => {
      const current = latest.current
      edit({ ...current, files: fn(current.files) })
    },
    [edit]
  )
  const currentStatus =
    original && data?.items.find((x) => x.id === original.id)?.status
  const readonly = currentStatus === "in_progress" || currentStatus === "done"
  const editor = useTodoFiles(group, files, updateFiles, saving || readonly)
  const first = files.find((v) => "attachment" in v)
  const firstName =
    first && "attachment" in first ? first.attachment.originalName : ""
  const suffix = (n: number) =>
    !n
      ? ""
      : e
        ? " (" + n + (n === 1 ? " attachment)" : " attachments)")
        : "（" + n + t("个附件") + "）"
  useEffect(() => {
    if (open) input.current?.focus()
  }, [open])
  useEffect(() => {
    if (discard) keep.current?.focus()
  }, [discard])
  const refresh = useCallback(async () => {
    const id = ++generation.current
    try {
      const v = await api.listTodos(group)
      if (id !== generation.current || v.groupId !== group) return
      set((old) => (old && old.revision > v.revision ? old : v))
      fail((old) => (old === "load" ? "" : old))
      publish({
        groupId: v.groupId,
        revision: v.revision,
        counts: v.counts,
        autoSchedule: v.autoSchedule,
      })
    } catch {
      if (id === generation.current) fail("load")
    }
  }, [group, publish])
  const cancelRead = useCallback(() => {
    generation.current++
  }, [])
  useEffect(() => {
    void refresh()
    return cancelRead
  }, [refresh, cancelRead, signal])
  useEffect(() => {
    if (open) void refresh()
  }, [refresh, open])
  const revision = change?.revision
  const loadedRevision = data?.revision
  useEffect(() => {
    if (
      open &&
      revision !== undefined &&
      !pending.size &&
      loadedRevision !== undefined &&
      revision > loadedRevision
    )
      void refresh()
  }, [open, revision, loadedRevision, refresh, pending])

  const write = useCallback(
    async (key: string, fn: () => Promise<unknown>, saved?: () => void) => {
      if (locks.current.has(key)) return
      locks.current.add(key)
      lock(new Set(locks.current))
      fail("")
      try {
        await fn()
        saved?.()
      } catch (err) {
        if (
          err instanceof GatewayApiError &&
          err.status === 409 &&
          err.code === "botgroup_busy_confirm_required"
        ) {
          const item = data?.items.find((x) => x.id === key)
          if (item) ask({ kind: "queue", item })
          else fail("save")
        } else
          fail(err instanceof GatewayApiError ? err.code || "save" : "save")
      } finally {
        if (key !== "create") await refresh()
        locks.current.delete(key)
        lock(new Set(locks.current))
        if (key === "create") void refresh()
      }
    },
    [data, refresh]
  )
  const payload = { ...splitTodoText(text), category: draft.category, priority }
  const tooLong = payload.description.length > 1000
  const blocked =
    !data ||
    (!payload.title && !firstName) ||
    tooLong ||
    saving ||
    readonly ||
    !!editor.blocked
  const submit = () => {
    if (blocked || latest.current !== draft) return
    const refs = todoFilePatch(files, original?.attachments)
    const body = { ...payload, ...refs }
    // 仅新建时服务端会生成标题，编辑清空正文时显式使用首个附件名。
    if (original && !body.title)
      body.title = Array.from(firstName.trim()).slice(0, 120).join("")
    void write(
      editorKey,
      () =>
        original
          ? api.patchTodo(group, original.id, body)
          : api.createTodo(group, {
              ...body,
              status: ready ? "ready" : "note",
            }),
      () => {
        if (!drafts || drafts.get(group) === draft) edit(empty)
        editor.warn("")
        setDiscard(null)
        input.current?.focus()
      }
    )
  }
  function leave(action: "close" | "cancel") {
    if (saving) return
    if (dirty) {
      setDiscard(action)
      return
    }
    edit(empty)
    editor.warn("")
    if (action === "close") close()
    else input.current?.focus()
  }
  const configure = (v: Partial<Config>) =>
    void write("config", () => api.configureTodos(group, v))
  const labels = {
    note: e ? "Note" : "仅记录",
    ready: e ? "Ready" : "待推进",
    in_progress: e ? "In progress" : "推进中",
    interrupted: e ? "Interrupted" : "已中断",
    done: e ? "Done" : "已完成",
  }
  const schedule = change?.autoSchedule ?? data?.autoSchedule
  const status = {
    disabled: e ? "Off" : "已关闭",
    no_lead: e ? "No Lead" : "未指定 Lead",
    empty_ready: e ? "No ready items" : "暂无待推进",
    quota_reached: e ? "Daily limit reached" : "今日已达上限",
    paused_pending_ask: e ? "Awaiting approval" : "等待拍板",
    waiting_busy: e ? "Group busy" : "等待群空闲",
    counting_down: e
      ? `In ${schedule?.remainingMinutes} min`
      : "还需空闲" + " " + schedule?.remainingMinutes + " min",
    running: e ? "Running" : "推进中",
  }
  const config = data?.autoConfig
  const sorted = useMemo(() => orderTodos(data?.items ?? []), [data])
  const next = sorted.find((x) => x.status === "ready")
  const types = { all: t("全部分类"), idea: t("需求"), bug: "Bug" }
  const filtered = sorted.filter(
    (x) => category === "all" || x.category === category
  )
  const visible = filtered.filter(
    (x) => filter === "all" || x.status === filter
  )
  const activeItems =
    filter === "all" ? visible.filter((x) => x.status !== "done") : visible
  const doneItems =
    filter === "all" ? visible.filter((x) => x.status === "done") : []
  const showDoneSection = doneExpanded ?? activeItems.length === 0
  const doneCount = data?.counts.done ?? 0
  const noLead = !data?.hasValidLead ? t("请先在群设置指定 Lead") : undefined
  const lockedConfig = pending.has("config")
  const clear = (
    <Button
      size="xs"
      variant="ghost"
      disabled={pending.has("clear")}
      onClick={() => ask({ kind: "clear" })}
    >
      {t("清理已完成")} ({doneCount})
    </Button>
  )
  const fullPool = error === "botgroup_todo_limit_reached"
  const warn =
    schedule &&
    ["quota_reached", "paused_pending_ask", "no_lead"].includes(schedule.state)
  const quota =
    config && data ? `${data.dailyQuota.usedCount}/${config.dailyLimit}` : ""
  const panelButton = (
    <CollapsibleTrigger
      disabled={!config}
      render={
        <Button size="xs" variant="ghost" className="group tabular-nums" />
      }
    >
      {config?.enabled ? (
        <>
          <span
            className={cn(
              "size-1.5 rounded-full",
              warn ? "bg-warning-foreground" : "bg-[var(--brand-dot)]"
            )}
          />
          {t("自动")} {quota}
        </>
      ) : (
        <>
          <SettingsIcon />
          {t("自动推进 · 关")}
        </>
      )}
      <ChevronDownIcon className="transition-transform group-data-panel-open:rotate-180 motion-reduce:transition-none" />
    </CollapsibleTrigger>
  )
  const handleCard = useCallback(
    (x: Todo, action: TodoAction) => {
      switch (action) {
        case "edit":
          edit(editorFor(x))
          setPanel(false)
          input.current?.focus()
          break
        case "delete":
          ask({ kind: "delete", item: x })
          break
        case "jump":
          if (x.linkedMessageSeq) {
            close()
            jump(x.linkedMessageSeq)
          }
          break
        case "dispatch":
          void write(x.id, () => api.dispatchTodo(group, x.id))
          break
        default:
          void write(x.id, () => api.patchTodo(group, x.id, { status: action }))
      }
    },
    [close, jump, edit, group, write]
  )
  const intent = ready ? t("存入后加入自动推进队列") : t("仅记录，不自动推进")
  const add = original ? t("保存") : t("添加待办")
  const messages: Record<string, string> = {
    botgroup_todo_too_many_attachments: "单条待办最多 20 个附件，已忽略超出文件",
    botgroup_attachment_not_found: "部分附件已失效，请移除后重新上传",
    botgroup_invalid_attachment_id: "部分附件已失效，请移除后重新上传",
    botgroup_todo_in_progress: "该待办已开始推进，无法修改",
    botgroup_todo_already_in_progress: "该待办已开始推进，无法修改",
    botgroup_todo_already_done: "已完成条目不可编辑，取消完成后可修改",
    botgroup_todo_invalid: "请输入内容或至少添加一个附件",
    botgroup_todo_no_lead: "请先在群设置指定 Lead",
    botgroup_todo_not_found: "待办已不存在",
    botgroup_todo_store_unavailable: "待办暂不可用，请稍后重试",
  }
  const problem = readonly
    ? currentStatus === "done"
      ? "botgroup_todo_already_done"
      : "botgroup_todo_in_progress"
    : error
  const controls = (
    <div className="grid min-w-0 shrink-0 grid-cols-1 gap-2 px-3.5 pt-2.5 pb-2">
      {problem && (
        <Alert
          variant={
            readonly || problem === "botgroup_todo_too_many_attachments"
              ? "warning"
              : "destructive"
          }
          className="flex flex-wrap items-center justify-between gap-1 border-0 has-data-[slot=alert-action]:pr-2"
        >
          {t(
            messages[problem] ??
              (fullPool
                ? "本群待办已达 1000 条上限"
                : error === "load"
                  ? "加载失败"
                  : "操作失败，请核对后重试")
          )}
          <AlertAction className="static">
            {fullPool && doneCount ? (
              clear
            ) : (
              <Button
                size="xs"
                variant="ghost"
                onClick={() => {
                  fail("")
                  void refresh()
                }}
              >
                {t("刷新")}
              </Button>
            )}
          </AlertAction>
        </Alert>
      )}
      {original && (
        <div className="flex items-center justify-between gap-2 rounded-[var(--radius-lg)] bg-info-soft px-2.5 py-1.5 text-xs text-info-foreground">
          <span className="truncate">
            {t("正在编辑")}「{original.title}」
          </span>
          <Button
            disabled={saving}
            size="xs"
            variant="ghost"
            onClick={() => leave("cancel")}
          >
            {t("取消编辑")}
          </Button>
        </div>
      )}
      {editor.warning && (
        <Alert
          variant="warning"
          className="flex items-center justify-between gap-1 border-0 text-xs wrap-anywhere"
        >
          {editor.warning}
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={t("关闭")}
            onClick={() => editor.warn("")}
          >
            <XIcon />
          </Button>
        </Alert>
      )}
      {/* 一体化快记录入卡：去双层套框，容器查询控制 >=440px 单行 / 默认 420px 及窄屏结构化双行 */}
      <div
        {...editor.dropZone}
        onPaste={editor.paste}
        className="@container/todo-composer relative overflow-hidden rounded-[var(--radius-xl)] border-0 bg-[var(--input-bg)] shadow-[var(--rc-elev-input)] transition-[background-color,box-shadow] duration-[var(--rc-motion-micro)] ease-[var(--rc-ease-out)] motion-reduce:transition-none hover:not-focus-within:shadow-[var(--rc-elev-input-hover)] focus-within:shadow-[var(--rc-elev-input-focus)]"
      >
        <TodoDropOverlay editor={editor} />
        <Textarea
          ref={input}
          readOnly={editor.disabled}
          rows={2}
          aria-label={t("待办内容")}
          aria-invalid={tooLong}
          placeholder={
            !text.trim() && firstName
              ? t("按 Enter 直接保存，默认标题为") + " " + firstName
              : t("记录需求或 Bug（Shift+Enter 换行）")
          }
          value={text}
          className="max-h-[120px] min-h-12 resize-none overflow-y-auto border-0 bg-transparent px-3 pt-2.5 pb-1.5 text-[13.5px] leading-5 shadow-none hover:not-disabled:not-focus-visible:shadow-none focus-visible:shadow-none"
          onChange={(ev) => edit({ ...latest.current, text: ev.target.value })}
          onKeyDown={(ev) => {
            if (ev.nativeEvent.isComposing || ev.keyCode === 229) {
              ev.stopPropagation()
              return
            }
            if (ev.key === "Escape" && original) {
              ev.stopPropagation()
              leave("cancel")
            }
            if (ev.key === "Enter" && !ev.shiftKey) {
              ev.preventDefault()
              if (!ev.repeat) submit()
            }
          }}
        />
        <TodoAttachments
          group={group}
          editor={editor}
          preview={setPreview}
          className="px-3 pb-1.5 pt-0"
        />
        {tooLong && (
          <p
            role="alert"
            className="px-3 pb-1.5 text-xs text-destructive-foreground"
          >
            {t("说明超过 1000 字，请缩短后保存")}
          </p>
        )}
        <div className="flex flex-col gap-1.5 border-t border-foreground/[0.06] px-2.5 py-1.5 dark:border-white/[0.06] @[440px]/todo-composer:flex-row @[440px]/todo-composer:flex-wrap @[440px]/todo-composer:items-center @[440px]/todo-composer:justify-between">
          <div className="flex items-center gap-1.5">
            <Segments
              name={t("分类")}
              disabled={editor.disabled}
              options={{
                idea: (
                  <>
                    <FileTextIcon className="size-3 shrink-0" />
                    {types.idea}
                  </>
                ),
                bug: (
                  <>
                    <BugIcon className="size-3 shrink-0" />
                    Bug
                  </>
                ),
              }}
              value={draft.category}
              onPick={(v) =>
                edit({ ...latest.current, category: v as Draft["category"] })
              }
            />
            <Segments
              name={t("优先级")}
              disabled={editor.disabled}
              options={{ P0: "P0", P1: "P1", P2: "P2" }}
              value={priority}
              onPick={(v) =>
                edit({ ...latest.current, priority: v as Draft["priority"] })
              }
            />
          </div>
          <div className="flex items-center justify-between gap-1 @[440px]/todo-composer:justify-end">
            <div className="flex items-center gap-1">
              <TodoFilePicker editor={editor} />
              {!original && (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        variant="ghost"
                        disabled={saving}
                        size="xs"
                        aria-pressed={ready}
                        aria-label={t("加入待推进队列")}
                        className={cn(
                          "h-6 gap-1 rounded-[var(--radius-lg)] px-2 text-[11.5px] font-medium transition-colors",
                          ready
                            ? "bg-[color-mix(in_srgb,var(--brand-dot)_12%,transparent)] text-foreground hover:bg-[color-mix(in_srgb,var(--brand-dot)_18%,transparent)]"
                            : "text-muted-foreground hover:text-foreground"
                        )}
                        onClick={() =>
                          edit({ ...latest.current, ready: !ready })
                        }
                      />
                    }
                  >
                    <span
                      className={cn(
                        "size-1.5 shrink-0 rounded-full",
                        ready
                          ? "bg-[var(--brand-dot)]"
                          : "ring-1 ring-muted-foreground/80"
                      )}
                    />
                    {t("待推进")}
                  </TooltipTrigger>
                  <TooltipContent>{intent}</TooltipContent>
                </Tooltip>
              )}
            </div>
            <FileHint label={editor.blocked}>
              <Button
                aria-label={add}
                size={original ? "xs" : "icon-xs"}
                disabled={blocked}
                onClick={submit}
              >
                {editor.uploading ? <Spinner /> : original ? add : <PlusIcon />}
              </Button>
            </FileHint>
          </div>
        </div>
      </div>
      {/* 单行高信噪比筛选条：左横滑状态 Tab，右固定分类筛选 */}
      <div className="flex min-w-0 items-center gap-1.5">
        <div className="min-w-0 flex-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <div
            role="radiogroup"
            aria-label={t("状态")}
            className="flex w-max items-center gap-0.5 py-0.5"
          >
            {[
              "all",
              ...(data?.counts.interrupted || filter === "interrupted"
                ? ["interrupted"]
                : []),
              "ready",
              "note",
              "in_progress",
              "done",
            ].map((key) => {
              const active = filter === key
              const count =
                key === "all"
                  ? filtered.length
                  : filtered.filter((x) => x.status === key).length
              return (
                <button
                  type="button"
                  role="radio"
                  key={key}
                  aria-checked={active}
                  onClick={() => filterBy(key)}
                  className={cn(
                    "inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-[var(--radius-lg)] px-2 text-xs font-medium whitespace-nowrap tabular-nums transition-[background-color,color,box-shadow,transform] duration-[var(--rc-motion-micro)] active:scale-[0.975] motion-reduce:transition-none motion-reduce:active:scale-100 max-md:min-h-9",
                    active
                      ? "bg-[var(--surface-l3)] bg-[image:var(--surface-l3-bg)] font-semibold text-foreground shadow-[var(--rc-elev-l3)]"
                      : "text-muted-foreground hover:bg-foreground/[0.045] hover:text-foreground dark:hover:bg-white/[0.055]"
                  )}
                >
                  {key === "all" ? t("全部") : labels[key as Todo["status"]]}
                  <span
                    className={cn(
                      "font-mono text-[11px] tabular-nums",
                      count === 0 ? "opacity-45" : "text-muted-foreground"
                    )}
                  >
                    {count}
                  </span>
                </button>
              )
            })}
          </div>
        </div>
        <Select
          items={types}
          value={category}
          onValueChange={(v) => choose(v ?? "all")}
          onOpenChange={setPopup}
        >
          <SelectTrigger
            size="sm"
            aria-label={t("分类")}
            className={cn(
              "h-7 shrink-0 rounded-[var(--radius-lg)] px-2 text-xs",
              category !== "all" &&
                "bg-[color-mix(in_srgb,var(--brand-dot)_10%,var(--input-bg))] text-foreground"
            )}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {Object.entries(types).map(([key, label]) => (
                <SelectItem key={key} value={key}>
                  {label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>
    </div>
  )
  const drawerResize = useRightSideDrawerWidth("rcodex.drawerWidth.botgroupTodo", {
    defaultWidth: 420,
    minWidth: 340,
    maxWidth: 640,
  })
  return (
    <Collapsible className="contents" open={panel} onOpenChange={setPanel}>
      <RightSideDrawerShell
        open={open}
        ariaLabel={t("待办池")}
        title={t("待办池")}
        backAriaLabel={t("返回")}
        closeAriaLabel={t("关闭")}
        widthClassName="md:w-[420px]"
        drawerStyle={drawerResize.drawerStyle}
        innerWidthClassName={drawerResize.innerWidthClassName}
        resizable={drawerResize.resizable}
        headerExtra={<MetaText>{sorted.length}</MetaText>}
        headerActions={panelButton}
        closeOnEscape={!prompt && !popup && !discard && !preview}
        onRequestClose={() => leave("close")}
      >
        {open && (
          <>
            <CollapsibleContent className="max-h-[42vh] shrink-0 overflow-y-auto px-3.5 pt-2.5">
              {config && schedule && (
                <div className="grid gap-2 rounded-[var(--radius-xl)] bg-[var(--surface-well)] p-3 text-xs shadow-[var(--rc-elev-well)]">
                  <div className="flex items-center justify-between gap-2">
                    {t("Lead 空闲自动推进")}
                    <Switch
                      aria-label={t("Lead 空闲自动推进")}
                      checked={config.enabled}
                      disabled={lockedConfig || (!!noLead && !config.enabled)}
                      onCheckedChange={(enabled) => configure({ enabled })}
                    />
                  </div>
                  {noLead && (
                    <Alert variant="warning" className="border-0">
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() => {
                          close()
                          settings()
                        }}
                      >
                        {t("去群设置指定 Lead")} ›
                      </Button>
                    </Alert>
                  )}
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    {t("空闲分钟")}
                    <Segments
                      name={t("空闲分钟")}
                      disabled={lockedConfig}
                      value={String(config.idleThresholdMinutes)}
                      options={{ 5: "5", 10: "10", 30: "30" }}
                      onPick={(v) =>
                        configure({
                          idleThresholdMinutes: Number(
                            v
                          ) as Config["idleThresholdMinutes"],
                        })
                      }
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    {t("每日上限")}
                    <div className="flex items-center gap-2 font-mono tabular-nums">
                      <Button
                        size="icon-xs"
                        variant="secondary"
                        aria-label={t("减少上限")}
                        disabled={lockedConfig || config.dailyLimit <= 1}
                        onClick={() =>
                          configure({ dailyLimit: config.dailyLimit - 1 })
                        }
                      >
                        <MinusIcon />
                      </Button>
                      {config.dailyLimit}
                      <Button
                        size="icon-xs"
                        variant="secondary"
                        aria-label={t("增加上限")}
                        disabled={lockedConfig || config.dailyLimit >= 10}
                        onClick={() =>
                          configure({ dailyLimit: config.dailyLimit + 1 })
                        }
                      >
                        <PlusIcon />
                      </Button>
                    </div>
                    <MetaText>
                      {t("今日已用")} {quota}
                    </MetaText>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    {t("推进方式")}
                    <Segments
                      name={t("推进方式")}
                      value={config.mode}
                      disabled={lockedConfig}
                      options={{
                        plan_only: t("先出方案"),
                        standard_flow: t("按标准流"),
                      }}
                      onPick={(v) => configure({ mode: v as Config["mode"] })}
                    />
                  </div>
                  <div className="rounded-[var(--radius-lg)] bg-foreground/[0.04] px-2 py-1.5 dark:bg-white/[0.045]">
                    <StatusDot
                      tone={
                        warn
                          ? "warning"
                          : config.enabled
                            ? "success"
                            : "muted"
                      }
                    >
                      {status[schedule.state]}
                    </StatusDot>
                  </div>
                </div>
              )}
            </CollapsibleContent>
            {controls}
            <ScrollMaskArea className="min-h-0 flex-1 bg-[var(--surface-l0)]/70 dark:bg-[var(--surface-l0)]/55">
              <div className="grid grid-cols-1 gap-2 px-3.5 py-2.5 pb-5">
                {doneCount > 0 && filter === "done" && (
                  <div className="justify-self-end">{clear}</div>
                )}
                {!data &&
                  !error &&
                  [1, 2, 3].map((i) => (
                    <Skeleton key={i} className="h-24 rounded-[var(--radius-xl)]" />
                  ))}
                {activeItems.map((x) => (
                  <TodoCard
                    group={group}
                    preview={setPreview}
                    key={x.id}
                    item={x}
                    label={labels[x.status]}
                    isNext={next === x && !!config?.enabled}
                    busy={pending.has(x.id)}
                    noLead={noLead}
                    editing={original?.id === x.id}
                    draftLocked={!!original || !!text.trim() || !!files.length}
                    onAction={handleCard}
                  />
                ))}
                {filter === "all" && doneItems.length > 0 && (
                  <div className="mt-1 flex flex-col gap-1">
                    <div className="flex items-center justify-between gap-2 px-1 py-1">
                      <button
                        type="button"
                        aria-expanded={showDoneSection}
                        onClick={() => setDoneExpanded(!showDoneSection)}
                        className="inline-flex min-w-0 cursor-pointer items-center gap-1 rounded-[var(--radius-sm)] text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                      >
                        <ChevronRightIcon
                          aria-hidden="true"
                          className={cn(
                            "size-3.5 shrink-0 transition-transform duration-[var(--rc-motion-micro)] motion-reduce:transition-none",
                            showDoneSection && "rotate-90"
                          )}
                        />
                        <span>{t("已完成")}</span>
                        <span className="font-mono text-[11px] tabular-nums opacity-80">
                          ({doneItems.length})
                        </span>
                      </button>
                      <Button
                        size="xs"
                        variant="ghost"
                        disabled={pending.has("clear")}
                        className="h-6 px-1.5 text-[11.5px] text-muted-foreground hover:text-destructive-foreground"
                        onClick={() => ask({ kind: "clear" })}
                      >
                        {category !== "all" ? `${t("清理全部")} (${doneCount})` : t("清理")}
                      </Button>
                    </div>
                    {showDoneSection && (
                      <div className="flex flex-col gap-1">
                        {doneItems.map((x) => (
                          <TodoCard
                            group={group}
                            preview={setPreview}
                            key={x.id}
                            item={x}
                            label={labels[x.status]}
                            isNext={false}
                            busy={pending.has(x.id)}
                            noLead={noLead}
                            editing={original?.id === x.id}
                            draftLocked={
                              !!original || !!text.trim() || !!files.length
                            }
                            onAction={handleCard}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                )}
                {data && !visible.length && (
                  <Empty className="border-0 px-2">
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        {sorted.length ? <SearchXIcon /> : <ListTodoIcon />}
                      </EmptyMedia>
                      <EmptyTitle>
                        {t(sorted.length ? "当前筛选下暂无条目" : "暂无待办")}
                      </EmptyTitle>
                      {!sorted.length && (
                        <EmptyDescription>
                          {t("随手记下需求或过程 Bug，不打断当前协作")}
                        </EmptyDescription>
                      )}
                    </EmptyHeader>
                    <EmptyContent>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          filterBy("all")
                          choose("all")
                          input.current?.focus()
                        }}
                      >
                        {t(sorted.length ? "查看全部" : "记下第一条")}
                      </Button>
                    </EmptyContent>
                  </Empty>
                )}
              </div>
            </ScrollMaskArea>
            {preview && (
              <TodoLightbox
                group={group}
                value={preview}
                close={() => setPreview(null)}
              />
            )}
            {discard && (
              <RightSideDrawerDiscardBanner
                title={t("有未保存的待办草稿") + suffix(files.length)}
                confirmLabel={t(
                  discard === "close" ? "放弃并关闭" : "放弃编辑"
                )}
                continueBtnRef={keep}
                onCancel={() => {
                  setDiscard(null)
                  input.current?.focus()
                }}
                onConfirm={() => {
                  edit(empty)
                  editor.warn("")
                  setDiscard(null)
                  if (discard === "close") close()
                  else input.current?.focus()
                }}
              />
            )}
            {prompt && (
              <ConfirmAlertDialog
                open
                onOpenChange={(v) => {
                  if (!v) ask(null)
                }}
                destructive={prompt.kind !== "queue"}
                cancelLabel={t("取消")}
                title={t(
                  prompt.kind === "queue"
                    ? "群忙，确认排队交办给 Lead？"
                    : prompt.kind === "delete"
                      ? "删除此待办？"
                      : "清理全部已完成？"
                )}
                description={
                  prompt.kind === "queue"
                    ? t("当前任务完成后再由 Lead 接手。") +
                      suffix(prompt.item.attachments?.length ?? 0)
                    : prompt.kind === "delete"
                      ? prompt.item.title
                      : t("清理后无法恢复")
                }
                confirmLabel={t(
                  prompt.kind === "queue"
                    ? "确认排队交办"
                    : prompt.kind === "delete"
                      ? "删除"
                      : "确认清理"
                )}
                pending={pending.has(
                  prompt.kind === "clear" ? "clear" : prompt.item.id
                )}
                onConfirm={() => {
                  ask(null)
                  if (prompt.kind === "clear")
                    void write("clear", () => api.clearDone(group))
                  else {
                    const id = prompt.item.id
                    void write(id, () =>
                      prompt.kind === "queue"
                        ? api.dispatchTodo(group, id, true)
                        : api.deleteTodo(group, id)
                    )
                  }
                }}
              />
            )}
          </>
        )}
      </RightSideDrawerShell>
    </Collapsible>
  )
}
