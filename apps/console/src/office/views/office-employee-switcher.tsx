import * as React from "react"
import { ArrowRightIcon, CheckIcon, ChevronDownIcon, SearchIcon } from "lucide-react"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import type { TaskBot } from "@/lib/gateway-api"
import { isBotPinned } from "@/lib/taskbot-pin"
import { OfficeEmployeeAvatar } from "@/office/office-employee-avatar"
import { inferExpertBadge } from "@/office/office-group-helpers"
import { cn } from "@/lib/utils"

function isBotRunning(bot: TaskBot): boolean {
  return Number(bot.stats?.runningChatCount ?? 0) > 0 || Number(bot.stats?.activeTasks ?? 0) > 0
}

export interface OfficeEmployeeSwitcherProps {
  bots: readonly TaskBot[]
  activeBot: TaskBot | null
  activeBotRunning: boolean
  onSelectBot: (botId: string) => void
  onOpenMarket: () => void
}

/**
 * 「对话」顶栏数字员工切换器（与「协作群」顶栏 100% 视觉对称）。
 * - 桌面端展开 w-[280px] 实底浮层，375px 窄屏自动切贴底 Sheet（零毛玻璃）；
 * - 员工 >= 6 位时显现快搜框，置顶员工排前，运行中行尾轻显朱砂微点。
 */
export function OfficeEmployeeSwitcher({
  bots,
  activeBot,
  activeBotRunning,
  onSelectBot,
  onOpenMarket,
}: OfficeEmployeeSwitcherProps) {
  const [open, setOpen] = React.useState(false)
  const [query, setQuery] = React.useState("")
  const [isMobile, setIsMobile] = React.useState(false)
  const rootRef = React.useRef<HTMLDivElement | null>(null)
  const triggerRef = React.useRef<HTMLButtonElement | null>(null)

  React.useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return
    const mq = window.matchMedia("(max-width: 1023px)")
    const sync = () => setIsMobile(mq.matches)
    sync()
    mq.addEventListener?.("change", sync)
    return () => mq.removeEventListener?.("change", sync)
  }, [])

  React.useEffect(() => {
    if (!open || isMobile) return
    const onDocDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false)
        triggerRef.current?.focus()
      }
    }
    document.addEventListener("mousedown", onDocDown)
    document.addEventListener("keydown", onKeyDown)
    return () => {
      document.removeEventListener("mousedown", onDocDown)
      document.removeEventListener("keydown", onKeyDown)
    }
  }, [open, isMobile])

  const sortedFilteredBots = React.useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = [...bots].sort((a, b) => {
      const pa = isBotPinned(a) ? 0 : 1
      const pb = isBotPinned(b) ? 0 : 1
      if (pa !== pb) return pa - pb
      return a.name.localeCompare(b.name, "zh-CN")
    })
    if (!q) return list
    return list.filter(
      (b) =>
        b.name.toLowerCase().includes(q) ||
        (b.description ?? "").toLowerCase().includes(q)
    )
  }, [bots, query])

  const choose = (botId: string) => {
    onSelectBot(botId)
    setOpen(false)
    setQuery("")
    triggerRef.current?.focus()
  }

  const renderList = () => (
    <div className="flex flex-col gap-1">
      {bots.length >= 6 && (
        <div className="relative mb-1">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-[var(--office-fg-muted)]" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索数字员工…"
            className="h-8 w-full rounded-[10px] bg-[var(--office-muted)] pr-2.5 pl-8 text-xs text-[var(--office-fg)] outline-none placeholder:text-[var(--office-fg-muted)]"
          />
        </div>
      )}

      <div
        role="listbox"
        aria-label="切换数字员工"
        className="flex max-h-[300px] flex-col gap-0.5 overflow-y-auto max-sm:max-h-[55vh]"
      >
        {sortedFilteredBots.length === 0 ? (
          <div className="px-3 py-5 text-center text-xs text-[var(--office-fg-muted)]">
            没有匹配的数字员工
          </div>
        ) : (
          sortedFilteredBots.map((bot) => {
            const selected = bot.id === activeBot?.id
            const running = bot.id === activeBot?.id ? activeBotRunning : isBotRunning(bot)
            return (
              <button
                key={bot.id}
                type="button"
                role="option"
                aria-selected={selected}
                onClick={() => choose(bot.id)}
                className={cn(
                  "flex w-full items-center justify-between gap-2 rounded-[10px] px-2.5 py-2 text-left text-[13px] transition-colors max-sm:min-h-[48px]",
                  selected
                    ? "bg-[var(--office-muted)] font-semibold text-[var(--office-fg)]"
                    : "text-[var(--office-fg)] hover:bg-[var(--office-muted)]"
                )}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <OfficeEmployeeAvatar
                    avatar={bot.avatar}
                    seed={bot.id}
                    badge={inferExpertBadge(`${bot.name} ${bot.description ?? ""}`)}
                    small
                  />
                  <span className="min-w-0 truncate">{bot.name}</span>
                </span>
                <span className="flex shrink-0 items-center gap-1.5">
                  {running && (
                    <span
                      aria-label="处理中"
                      className="size-1.5 rounded-full bg-[var(--office-vermilion)] rc-office-pulse"
                    />
                  )}
                  {selected && (
                    <CheckIcon className="size-3.5 text-[var(--office-vermilion)]" />
                  )}
                </span>
              </button>
            )
          })
        )}
      </div>

      <div className="mt-1 border-t border-[var(--office-hairline)] pt-1">
        <button
          type="button"
          onClick={() => {
            setOpen(false)
            setQuery("")
            onOpenMarket()
          }}
          className="flex w-full items-center justify-between rounded-[10px] px-2.5 py-2 text-xs font-medium text-[var(--office-vermilion)] transition-colors hover:bg-[var(--office-muted)] max-sm:min-h-[44px]"
        >
          <span>去人才市场聘新员工</span>
          <ArrowRightIcon className="size-3.5" />
        </button>
      </div>
    </div>
  )

  return (
    <div ref={rootRef} className="relative flex min-w-0 items-center gap-2">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex h-8 max-w-[280px] items-center gap-2 rounded-[10px] px-2 text-[14px] font-semibold text-[var(--office-fg)] transition-colors hover:bg-[var(--office-muted)] max-sm:min-h-[44px]"
      >
        {activeBot ? (
          <OfficeEmployeeAvatar
            avatar={activeBot.avatar}
            seed={activeBot.id}
            badge={inferExpertBadge(`${activeBot.name} ${activeBot.description ?? ""}`)}
            small
          />
        ) : null}
        <span className="truncate">{activeBot?.name || "选择数字员工"}</span>
        <ChevronDownIcon className="size-4 shrink-0 text-[var(--office-fg-muted)]" />
      </button>

      {activeBot && (
        <span className="hidden min-w-0 items-center gap-2 sm:inline-flex">
          {activeBotRunning ? (
            <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium text-[var(--office-vermilion)]">
              <span
                aria-hidden="true"
                className="size-1.5 rounded-full bg-[var(--office-vermilion)] rc-office-pulse"
              />
              <span>处理中</span>
            </span>
          ) : (
            activeBot.description && (
              <span className="max-w-[180px] truncate text-xs text-[var(--office-fg-muted)]">
                {activeBot.description}
              </span>
            )
          )}
        </span>
      )}

      {open && !isMobile && (
        <div className="office-card-surface absolute top-[calc(100%+6px)] left-0 z-50 w-[280px] rounded-2xl p-1.5 shadow-[var(--office-shadow-lift)]">
          {renderList()}
        </div>
      )}

      <Sheet open={open && isMobile} onOpenChange={setOpen}>
        <SheetContent
          side="bottom"
          className="rounded-t-[20px] bg-[var(--office-card)] px-4 pt-4 pb-6 text-[var(--office-fg)]"
        >
          <SheetHeader className="pb-2 text-left">
            <SheetTitle className="text-sm font-semibold">切换数字员工</SheetTitle>
            <SheetDescription className="sr-only">
              选择要继续 1 对 1 对话的数字员工
            </SheetDescription>
          </SheetHeader>
          {renderList()}
        </SheetContent>
      </Sheet>
    </div>
  )
}
