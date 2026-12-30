import * as React from "react"
import {
  ChevronDownIcon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  UsersIcon,
} from "lucide-react"
import { BotAvatar } from "@/components/bot-avatar"
import {
  Popover,
  PopoverTrigger,
  PopoverContent,
} from "@/components/ui/popover"
import { useI18n } from "@/lib/i18n"
import type {
  TaskBoardActiveMember,
  BotGroupBoardTask,
} from "@/lib/gateway-api"
import { boardDuty } from "@/lib/task-board-model"

const key = "rcodex.console.taskBoard.fold"
export function useBoardTools(
  root: React.RefObject<HTMLDivElement | null>,
  active: boolean,
  members: TaskBoardActiveMember[],
  tasks: BotGroupBoardTask[],
  moreRunning: boolean
) {
  const search = React.useRef<HTMLInputElement>(null)
  const [width, setWidth] = React.useState(0)
  const [fold, setFold] = React.useState(() => {
    try {
      return localStorage.getItem(key) === "1"
    } catch {
      return false
    }
  })
  const [query, setQuery] = React.useState("")
  const [selected, select] = React.useState<string | null>(null)
  const [filter, setFilter] = React.useState("")
  const [open, setOpen] = React.useState(false)
  const railToggle = React.useRef<HTMLButtonElement>(null)
  const restoreFocus = React.useRef(false)
  // 仅响应用户主动切换，容器宽度变化不改写偏好，也不抢焦点。
  function toggleRail() {
    restoreFocus.current = true
    setFold(!fold)
    try {
      localStorage.setItem(key, fold ? "0" : "1")
    } catch {
      // 禁用存储时仍保留本次会话中的状态。
    }
  }
  React.useLayoutEffect(() => {
    if (restoreFocus.current) railToggle.current?.focus({ preventScroll: true })
    restoreFocus.current = false
  }, [fold])
  const { t } = useI18n()
  const focus =
    members.length > 1 && members.some((m) => m.botId === selected)
      ? selected
      : null
  const wide = width >= 1180
  const expanded = wide && !fold
  React.useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      setWidth(entry.contentRect.width)
      if (entry.contentRect.width >= 1180) setOpen(false)
    })
    observer.observe(root.current!)
    return () => observer.disconnect()
  }, [root])
  React.useEffect(() => {
    if (!active) return
    function handle(e: KeyboardEvent) {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        e.altKey ||
        e.metaKey ||
        e.ctrlKey ||
        document.querySelector(
          '[role="dialog"],[data-slot="popover-content"],[role="listbox"],[role="menu"]'
        )
      )
        return
      if (
        e.key === "/" &&
        !(
          e.target instanceof HTMLElement &&
          (e.target.isContentEditable ||
            e.target.closest("input,textarea,select"))
        )
      ) {
        e.preventDefault()
        search.current?.focus()
      }
      if (e.key === "Escape") {
        if (query || document.activeElement === search.current) {
          setQuery("")
          search.current?.blur()
        } else select(null)
      }
    }
    window.addEventListener("keydown", handle)
    return () => window.removeEventListener("keydown", handle)
  }, [active, query])
  const { roster, busy, lit } = React.useMemo(
    () => boardDuty(members, tasks),
    [members, tasks]
  )
  const partial = moreRunning && busy < members.length
  const list = (
    <div className="tb-agents">
      <div className="tb-rail-head">
        <strong className="text-xs tracking-wide">AGENTS · {t("执勤")}</strong>
        {expanded && (
          <button
            ref={railToggle}
            type="button"
            className="tb-rail-collapse"
            title={t("收起执勤成员栏")}
            aria-label={t("收起执勤成员栏")}
            aria-expanded={true}
            onClick={toggleRail}
          >
            <PanelLeftCloseIcon size={15} aria-hidden />
          </button>
        )}
      </div>
      {members.length > 12 && (
        <input
          type="search"
          value={filter}
          placeholder={t("筛选成员")}
          aria-label={t("筛选成员")}
          onChange={(e) => setFilter(e.target.value)}
        />
      )}
      {roster
        .filter(
          (m) =>
            members.length <= 12 ||
            m.name.toLowerCase().includes(filter.trim().toLowerCase())
        )
        .sort(
          (a, b) =>
            Number(Boolean(b.assignment)) - Number(Boolean(a.assignment)) ||
            b.taskCount - a.taskCount
        )
        .map((m) => (
          <button
            type="button"
            className="tb-agent-item"
            key={m.botId}
            data-busy={Boolean(m.assignment)}
            aria-pressed={focus === m.botId}
            title={m.name}
            onClick={() => {
              select(focus === m.botId ? null : m.botId)
              setOpen(false)
            }}
          >
            <span className="tb-portrait">
              <BotAvatar
                avatar={m.avatar}
                seed={m.botId}
                size="md"
                className="size-9"
                preferStatic
              />
            </span>
            <span className="min-w-0 flex-1">
              <b
                className="block truncate font-medium text-foreground"
                data-i18n-ignore="true"
              >
                {m.name}
              </b>
              <span className="block truncate text-[11px]">
                {m.assignment?.text ??
                  (Number.isFinite(m.taskCount)
                    ? t(
                        partial
                          ? `参与 ${m.taskCount} 项`
                          : `参与 ${m.taskCount} 项 · 空闲`
                      )
                    : partial
                      ? null
                      : t("空闲"))}
              </span>
            </span>
          </button>
        ))}
    </div>
  )
  const meter = (
    <>
      <span className="tb-meter" aria-hidden>
        {Array.from({ length: 10 }, (_, i) => (
          <i key={i} data-lit={i < lit} />
        ))}
      </span>
      {busy}/{members.length}{" "}
      {t(partial ? "执勤中（已加载）" : expanded ? "执勤中" : "执勤")}
    </>
  )
  const trigger = (
    <>
      <UsersIcon
        className="tb-led-lead"
        size={13.5}
        strokeWidth={1.9}
        aria-hidden
      />
      {meter}
      {wide ? (
        <PanelLeftOpenIcon className="tb-led-trail" size={14} aria-hidden />
      ) : (
        <ChevronDownIcon className="tb-led-trail" size={14} aria-hidden />
      )}
    </>
  )
  return {
    query,
    focus,
    expanded,
    clear: () => {
      select(null)
      setQuery("")
    },
    rail:
      members.length > 1 && expanded ? (
        <aside className="tb-rail">{list}</aside>
      ) : null,
    controls: (
      <>
        {members.length > 1 && (
          <>
            {expanded ? (
              <span className="tb-led-static">{meter}</span>
            ) : wide ? (
              <button
                ref={railToggle}
                type="button"
                className="tb-led-btn"
                data-mode="recall"
                data-focused={Boolean(focus)}
                title={t("展开左侧执勤成员栏")}
                aria-label={t("展开左侧执勤成员栏")}
                aria-expanded={false}
                onClick={toggleRail}
              >
                {trigger}
              </button>
            ) : (
              <Popover open={open} onOpenChange={setOpen} modal={false}>
                <PopoverTrigger
                  type="button"
                  className="tb-led-btn"
                  data-mode="popover"
                  data-focused={Boolean(focus)}
                  title={t("查看执勤成员")}
                  aria-label={t("查看执勤成员")}
                  aria-haspopup="dialog"
                  aria-expanded={open}
                >
                  {trigger}
                </PopoverTrigger>
                <PopoverContent showBackdrop={false} className="w-[240px] p-0">
                  {list}
                </PopoverContent>
              </Popover>
            )}
          </>
        )}
        <input
          type="search"
          ref={search}
          className="tb-search"
          placeholder={t("搜索任务") + "  /"}
          aria-label={t("搜索任务")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {focus && (
          <button
            type="button"
            className="tb-focus-chip"
            title={t("清除成员聚焦")}
            aria-label={t("清除成员聚焦")}
            onClick={() => select(null)}
          >
            <span className="truncate" data-i18n-ignore="true">
              {members.find((m) => m.botId === focus)?.name}
            </span>
            <span aria-hidden>×</span>
          </button>
        )}
      </>
    ),
  }
}
