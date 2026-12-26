import * as React from "react"
import {
  BotIcon,
  CornerUpRightIcon,
  MessageSquareIcon,
  PlusIcon,
  SearchIcon,
  UsersIcon,
  XIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { Spinner } from "@/components/ui/spinner"
import { useI18n } from "@/lib/i18n"
import type { BotGroup, TaskBot } from "@/lib/gateway-api"
import {
  useRecentChatTarget,
  type ChatQuoteTargetKind,
} from "@/lib/pending-chat-quote"
import { sessionsApi, type SessionSummaryItem } from "@/lib/sessions-api"
import { cn } from "@/lib/utils"

export interface QuoteTargetSelection {
  kind: ChatQuoteTargetKind | "new-session"
  id?: string
  title?: string
}

interface TargetRow {
  kind: ChatQuoteTargetKind
  id: string
  title: string
  updatedAtMs: number
}

function parseTimestampMs(raw?: string | number | null): number {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : 0
  if (typeof raw !== "string" || !raw) return 0
  const parsed = Date.parse(raw)
  return Number.isNaN(parsed) ? 0 : parsed
}

function formatRelativeAge(ts: number, now: number, isEnglish: boolean): string {
  if (!ts || ts <= 0) return ""
  const diffMin = Math.floor(Math.max(0, now - ts) / 60_000)
  if (diffMin < 1) return isEnglish ? "now" : "刚刚"
  if (diffMin < 60) return isEnglish ? `${diffMin}m` : `${diffMin}分钟`
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24) return isEnglish ? `${diffHr}h` : `${diffHr}小时`
  const diffDay = Math.floor(diffHr / 24)
  return isEnglish ? `${diffDay}d` : `${diffDay}天`
}

function TargetKindIcon({ kind, className }: { kind: ChatQuoteTargetKind; className?: string }) {
  if (kind === "taskbot") return <BotIcon className={className} />
  if (kind === "botgroup") return <UsersIcon className={className} />
  return <MessageSquareIcon className={className} />
}

const FILTER_TABS: Array<{ id: "all" | ChatQuoteTargetKind; label: string }> = [
  { id: "all", label: "全部" },
  { id: "session", label: "会话" },
  { id: "taskbot", label: "智能体" },
  { id: "botgroup", label: "协作群" },
]

function QuotePickerBody({
  open,
  bots,
  groups,
  onSelect,
  onClose,
}: {
  open: boolean
  bots: TaskBot[]
  groups: BotGroup[]
  onSelect: (target: QuoteTargetSelection) => void
  onClose: () => void
}) {
  const { t, isEnglish } = useI18n()
  const recent = useRecentChatTarget()
  const [query, setQuery] = React.useState("")
  const [filter, setFilter] = React.useState<"all" | ChatQuoteTargetKind>("all")
  const [sessions, setSessions] = React.useState<SessionSummaryItem[]>([])
  const [loadingSessions, setLoadingSessions] = React.useState(false)
  const [activeIndex, setActiveIndex] = React.useState(0)
  const searchInputRef = React.useRef<HTMLInputElement | null>(null)
  const [renderNow] = React.useState(() => Date.now())

  React.useEffect(() => {
    if (!open) return
    setQuery("")
    setFilter("all")
    setActiveIndex(0)
    const controller = new AbortController()
    setLoadingSessions(true)
    void sessionsApi
      .list({ limit: 40, signal: controller.signal })
      .then((resp) => {
        if (!controller.signal.aborted) {
          setSessions(Array.isArray(resp.items) ? resp.items : [])
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setSessions([])
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingSessions(false)
      })
    window.setTimeout(() => searchInputRef.current?.focus(), 40)
    return () => controller.abort()
  }, [open])

  const allTargets = React.useMemo<TargetRow[]>(() => {
    const out: TargetRow[] = []
    for (const s of sessions) {
      if (!s.id) continue
      out.push({
        kind: "session",
        id: s.id,
        title: s.title?.trim() || s.id.slice(0, 8),
        updatedAtMs: parseTimestampMs(s.updatedAt ?? s.createdAt),
      })
    }
    for (const b of bots) {
      if (!b.id) continue
      out.push({
        kind: "taskbot",
        id: b.id,
        title: b.name?.trim() || b.id,
        updatedAtMs: parseTimestampMs(b.updatedAt ?? b.createdAt),
      })
    }
    for (const g of groups) {
      if (!g.id) continue
      out.push({
        kind: "botgroup",
        id: g.id,
        title: g.name?.trim() || g.id,
        updatedAtMs: parseTimestampMs(g.stats?.lastMessageAt ?? g.updatedAt ?? g.createdAt),
      })
    }
    return out.sort((a, b) => b.updatedAtMs - a.updatedAtMs)
  }, [sessions, bots, groups])

  const filtered = React.useMemo(() => {
    const needle = query.trim().toLowerCase()
    return allTargets
      .filter((row) => filter === "all" || row.kind === filter)
      .filter((row) => !needle || row.title.toLowerCase().includes(needle))
      .slice(0, 50)
  }, [allTargets, filter, query])

  React.useEffect(() => {
    setActiveIndex(0)
  }, [filter, query])

  const effectiveRecent = React.useMemo(() => {
    if (recent) return recent
    const first = allTargets[0]
    if (!first) return null
    return { kind: first.kind, id: first.id, title: first.title, updatedAt: first.updatedAtMs }
  }, [recent, allTargets])

  function handleKeyDown(event: React.KeyboardEvent) {
    if (event.key === "Escape") {
      event.preventDefault()
      onClose()
      return
    }
    if (event.key === "ArrowDown") {
      event.preventDefault()
      if (filtered.length > 0) {
        setActiveIndex((prev) => (prev + 1) % filtered.length)
      }
      return
    }
    if (event.key === "ArrowUp") {
      event.preventDefault()
      if (filtered.length > 0) {
        setActiveIndex((prev) => (prev - 1 + filtered.length) % filtered.length)
      }
      return
    }
    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault()
      const picked = filtered[activeIndex]
      if (picked) {
        onSelect({ kind: picked.kind, id: picked.id, title: picked.title })
        onClose()
      } else if (effectiveRecent && !query.trim()) {
        onSelect({ kind: effectiveRecent.kind, id: effectiveRecent.id, title: effectiveRecent.title })
        onClose()
      }
    }
  }

  return (
    <div className="flex flex-col" onKeyDown={handleKeyDown}>
      {/* 1. 置顶最近活跃对话直达条 */}
      {effectiveRecent && (
        <div className="p-2 pb-1.5">
          <button
            type="button"
            onClick={() => {
              onSelect({
                kind: effectiveRecent.kind,
                id: effectiveRecent.id,
                title: effectiveRecent.title,
              })
              onClose()
            }}
            className="flex w-full items-center gap-2.5 rounded-lg bg-accent/70 px-2.5 py-2 text-left transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <TargetKindIcon
              kind={effectiveRecent.kind}
              className="size-4 shrink-0 text-foreground/80"
            />
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="text-[11px] font-medium text-muted-foreground">
                {t("发送到最近对话")}
              </span>
              <span className="truncate text-xs font-medium text-foreground">
                {effectiveRecent.title}
              </span>
            </div>
            <kbd className="shrink-0 rounded bg-background/80 px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
              ↵
            </kbd>
          </button>
        </div>
      )}

      {/* 2. 搜索 + 类型筛选 + 列表 */}
      <div className="flex flex-col gap-2 px-2 py-1.5">
        <div className="relative flex items-center">
          <SearchIcon className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground" />
          <input
            ref={searchInputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("搜索会话、智能体或协作群…")}
            className="h-8 w-full rounded-lg bg-muted pr-7 pl-8 text-xs text-foreground placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          />
          {query && (
            <button
              type="button"
              aria-label={t("清空搜索")}
              onClick={() => setQuery("")}
              className="absolute right-1.5 flex size-5 items-center justify-center rounded text-muted-foreground hover:text-foreground"
            >
              <XIcon className="size-3" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label={t("目标类型筛选")}>
          {FILTER_TABS.map((tab) => {
            const active = filter === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setFilter(tab.id)}
                className={cn(
                  "rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                  active
                    ? "bg-primary text-primary-foreground"
                    : "bg-muted text-muted-foreground hover:text-foreground"
                )}
              >
                {t(tab.label)}
              </button>
            )
          })}
        </div>
      </div>

      <div className="max-h-[208px] overflow-y-auto px-1.5 py-1" role="listbox">
        {loadingSessions && filtered.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-6 text-xs text-muted-foreground">
            <Spinner className="size-3.5" />
            <span>{t("加载中…")}</span>
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-6 text-center text-xs text-muted-foreground">
            {t("未找到匹配对话")}
          </div>
        ) : (
          filtered.map((row, idx) => {
            const isHighlighted = idx === activeIndex
            const age = formatRelativeAge(row.updatedAtMs, renderNow, isEnglish)
            return (
              <button
                key={`${row.kind}:${row.id}`}
                type="button"
                role="option"
                aria-selected={isHighlighted}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => {
                  onSelect({ kind: row.kind, id: row.id, title: row.title })
                  onClose()
                }}
                className={cn(
                  "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors outline-none",
                  isHighlighted ? "bg-accent text-foreground" : "text-foreground/90 hover:bg-accent/60"
                )}
              >
                <TargetKindIcon
                  kind={row.kind}
                  className="size-3.5 shrink-0 text-muted-foreground"
                />
                <span className="min-w-0 flex-1 truncate">{row.title}</span>
                {age && (
                  <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">
                    {age}
                  </span>
                )}
              </button>
            )
          })
        )}
      </div>

      {/* 3. 吸底新建会话兜底 */}
      <div className="border-t border-border/55 p-1.5">
        <button
          type="button"
          onClick={() => {
            onSelect({ kind: "new-session" })
            onClose()
          }}
          className="flex w-full items-center justify-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-medium text-foreground transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <PlusIcon className="size-3.5" />
          <span>{t("新建会话并引用")}</span>
        </button>
      </div>
    </div>
  )
}

/**
 * 「引用路径到对话」轻浮层：
 * - 桌面端锚定 320px Popover，窄屏自动切换为居中 Dialog 防溢出。
 */
export function QuoteToChatPopover({
  bots,
  groups,
  onSelect,
  compactTrigger = false,
  disabled = false,
}: {
  bots: TaskBot[]
  groups: BotGroup[]
  onSelect: (target: QuoteTargetSelection) => void
  compactTrigger?: boolean
  disabled?: boolean
}) {
  const { t } = useI18n()
  const [open, setOpen] = React.useState(false)
  const [isMobile, setIsMobile] = React.useState(() =>
    typeof window !== "undefined" ? window.innerWidth < 768 : false
  )

  React.useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return
    const mq = window.matchMedia("(max-width: 767px)")
    const sync = () => setIsMobile(mq.matches)
    sync()
    mq.addEventListener("change", sync)
    return () => mq.removeEventListener("change", sync)
  }, [])

  const triggerContent = compactTrigger ? (
    <Button
      type="button"
      size="icon-sm"
      variant="default"
      disabled={disabled}
      aria-label={t("引用到对话")}
      onClick={isMobile ? () => setOpen(true) : undefined}
    >
      <CornerUpRightIcon className="size-4" />
    </Button>
  ) : (
    <Button
      type="button"
      size="xs"
      variant="default"
      disabled={disabled}
      onClick={isMobile ? () => setOpen(true) : undefined}
      className="h-[30px] gap-1.5 rounded-lg px-2.5 text-xs font-medium"
    >
      <CornerUpRightIcon data-icon="inline-start" className="size-3.5" />
      <span>{t("引用到对话")}</span>
    </Button>
  )

  if (isMobile) {
    return (
      <>
        {triggerContent}
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent className="max-w-[min(360px,calc(100vw-24px))] gap-0 overflow-hidden p-0">
            <DialogHeader className="border-b border-border/55 px-4 py-3 pr-10">
              <DialogTitle className="text-sm">{t("引用到对话")}</DialogTitle>
            </DialogHeader>
            <QuotePickerBody
              open={open}
              bots={bots}
              groups={groups}
              onSelect={onSelect}
              onClose={() => setOpen(false)}
            />
          </DialogContent>
        </Dialog>
      </>
    )
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={triggerContent} />
      <PopoverContent
        align="end"
        sideOffset={8}
        className="w-[320px] rounded-xl border border-border/70 bg-popover p-0 shadow-lg"
      >
        <QuotePickerBody
          open={open}
          bots={bots}
          groups={groups}
          onSelect={onSelect}
          onClose={() => setOpen(false)}
        />
      </PopoverContent>
    </Popover>
  )
}
