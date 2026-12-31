import * as React from "react"
import {
  CheckIcon,
  ChevronDownIcon,
  PanelLeftOpenIcon,
  PlusIcon,
  SearchIcon,
  StoreIcon,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import {
  extractBotGroupShortLabel,
  getBotGroupBadgeToneIndex,
  partitionBotGroupsForSwitcher,
  type BotGroupAskUserSummary,
  type BotGroupSwitcherEntry,
} from "@/lib/botgroup-list-rail"
import type { BotGroup, BotGroupMessage } from "@/lib/gateway-api"
import { getConsoleDateLocale, useI18n } from "@/lib/i18n"
import { cn } from "@/lib/utils"

const BADGE_TONE_CLASSES = [
  "bg-primary/14 text-primary",
  "bg-info-soft text-info-foreground",
  "bg-success-soft text-success-foreground",
  "bg-warning-soft text-warning-foreground",
  "bg-foreground/[0.08] text-foreground dark:bg-white/[0.12]",
  "bg-secondary text-foreground",
] as const

function formatClock(iso?: string): string {
  if (!iso) return ""
  const dt = new Date(iso)
  if (Number.isNaN(dt.getTime())) return ""
  const now = new Date()
  if (
    dt.getFullYear() === now.getFullYear() &&
    dt.getMonth() === now.getMonth() &&
    dt.getDate() === now.getDate()
  ) {
    return dt.toLocaleTimeString(getConsoleDateLocale(), { hour: "2-digit", minute: "2-digit" })
  }
  return `${String(dt.getMonth() + 1).padStart(2, "0")}/${String(dt.getDate()).padStart(2, "0")}`
}

/**
 * 协作群二级列表 0px 沉浸收起态时挂载于聊天顶栏最左侧：
 * - 展开侧栏图标按钮（透传非当前群待拍板/执勤中状态圆点）；
 * - 群名下拉快切触发器（去前缀两字低饱和色群标 + 完整群名 + ⌄ + 他群待拍板徽标）；
 * - 顶部带搜索与键盘导航的三段优先级分组 L4 快切 Popover。
 */
export function BotGroupHeaderSwitcher({
  groups,
  activeGroup,
  activeFeedLoaded,
  activeLatestMsg,
  activeLatestPreview,
  activeAskUserSummary,
  activeRunningCount,
  activeWaitingCount,
  activeWaitingInputCount,
  activeQueuedCount,
  activeLiveSummary,
  onSelectGroup,
  onExpandSidebar,
  onOpenCreateGroup,
  onOpenTemplateLibrary,
}: {
  groups: readonly BotGroup[]
  activeGroup: BotGroup
  activeFeedLoaded: boolean
  activeLatestMsg?: BotGroupMessage
  activeLatestPreview?: string
  activeAskUserSummary: BotGroupAskUserSummary
  activeRunningCount?: number
  activeWaitingCount?: number
  activeWaitingInputCount?: number
  activeQueuedCount?: number
  activeLiveSummary?: string
  onSelectGroup: (groupId: string) => void
  onExpandSidebar: () => void
  onOpenCreateGroup: () => void
  onOpenTemplateLibrary?: () => void
}) {
  const { t } = useI18n()
  const [open, setOpen] = React.useState(false)
  const [query, setQuery] = React.useState("")
  const [activeIdx, setActiveIdx] = React.useState(0)
  const searchRef = React.useRef<HTMLInputElement | null>(null)

  React.useEffect(() => {
    if (!open) return
    setQuery("")
    const id = window.requestAnimationFrame(() => searchRef.current?.focus())
    return () => window.cancelAnimationFrame(id)
  }, [open])

  const partition = React.useMemo(
    () =>
      partitionBotGroupsForSwitcher({
        groups,
        query,
        selectedGroupId: activeGroup.id,
        activePendingAskCount: activeAskUserSummary.count,
        activeAskQuestion: activeAskUserSummary.latestQuestion,
        activeHasLive: activeFeedLoaded && Boolean(activeLatestMsg),
        activeRunningCount,
        activeWaitingCount,
        activeWaitingInputCount,
        activeQueuedCount,
        activeLiveSummary,
        activeLatestPreview,
        activeLatestSenderName: activeLatestMsg?.senderName,
        activeLatestAt: activeLatestMsg?.createdAt,
      }),
    [
      groups,
      query,
      activeGroup.id,
      activeAskUserSummary.count,
      activeAskUserSummary.latestQuestion,
      activeFeedLoaded,
      activeLatestMsg,
      activeRunningCount,
      activeWaitingCount,
      activeWaitingInputCount,
      activeQueuedCount,
      activeLiveSummary,
      activeLatestPreview,
    ]
  )

  React.useEffect(() => {
    setActiveIdx(0)
  }, [query, open])

  const activeShort = extractBotGroupShortLabel(activeGroup.name)
  const activeTone = BADGE_TONE_CLASSES[getBotGroupBadgeToneIndex(activeGroup.id)]!

  const handleChoose = (groupId: string) => {
    onSelectGroup(groupId)
    setOpen(false)
    setQuery("")
  }

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const list = partition.ordered
    if (e.key === "ArrowDown") {
      e.preventDefault()
      setActiveIdx((i) => (list.length === 0 ? 0 : (i + 1) % list.length))
    } else if (e.key === "ArrowUp") {
      e.preventDefault()
      setActiveIdx((i) => (list.length === 0 ? 0 : (i - 1 + list.length) % list.length))
    } else if (e.key === "Enter" && list[activeIdx]) {
      e.preventDefault()
      handleChoose(list[activeIdx]!.group.id)
    } else if (e.key === "Escape") {
      e.preventDefault()
      setOpen(false)
    }
  }

  const renderSection = (
    title: string,
    entries: readonly BotGroupSwitcherEntry<BotGroup>[],
    offset: number
  ) => {
    if (entries.length === 0) return null
    return (
      <div className="flex flex-col gap-0.5">
        <div className="px-2 pt-1.5 pb-0.5 text-[11px] font-semibold text-muted-foreground">
          {t(title)}
        </div>
        {entries.map((entry, localIdx) => {
          const globalIdx = offset + localIdx
          const isSelected = entry.group.id === activeGroup.id
          const isFocused = globalIdx === activeIdx
          const toneClass = BADGE_TONE_CLASSES[entry.toneIndex]!
          const clock = formatClock(entry.lastAt)
          return (
            <button
              key={entry.group.id}
              type="button"
              role="option"
              aria-selected={isSelected}
              onMouseEnter={() => setActiveIdx(globalIdx)}
              onClick={() => handleChoose(entry.group.id)}
              className={cn(
                "flex w-full cursor-pointer items-center gap-2.5 rounded-[9px] px-2 py-2 text-left transition-colors duration-[var(--rc-motion-micro)] motion-reduce:transition-none",
                isFocused
                  ? "bg-[color-mix(in_srgb,var(--primary)_12%,var(--surface-l4))] shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--primary)_28%,transparent)] dark:bg-[color-mix(in_srgb,var(--primary)_18%,var(--surface-l4))] dark:shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--primary)_38%,transparent)]"
                  : isSelected
                    ? "bg-foreground/[0.05] dark:bg-white/[0.09]"
                    : "hover:bg-foreground/[0.05] dark:hover:bg-white/[0.07]"
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "flex size-7 shrink-0 items-center justify-center rounded-[7px] text-[11px] font-semibold",
                  toneClass
                )}
              >
                {entry.shortLabel}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span
                    data-i18n-ignore="true"
                    className="truncate text-[13px] font-medium text-foreground"
                  >
                    {entry.group.name}
                  </span>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {entry.kind === "attention" ? (
                      <Badge variant="warning" className="h-4 px-1.5 text-[10px] tabular-nums">
                        {entry.attentionCount}
                      </Badge>
                    ) : entry.kind === "running" ? (
                      <span
                        aria-hidden="true"
                        className="size-2 rounded-full bg-[var(--brand-dot)] animate-pulse motion-reduce:animate-none"
                      />
                    ) : clock ? (
                      <span className="text-[10.5px] text-muted-foreground tabular-nums">
                        {clock}
                      </span>
                    ) : null}
                  </div>
                </div>
                <div
                  className={cn(
                    "truncate text-[11.5px]",
                    entry.kind === "attention"
                      ? "font-medium text-warning-foreground"
                      : entry.kind === "running"
                        ? "text-[var(--brand-dot)]"
                        : "text-muted-foreground"
                  )}
                >
                  {entry.subtitle}
                </div>
              </div>
              {isSelected && <CheckIcon className="size-3.5 shrink-0 text-primary" />}
            </button>
          )
        })}
      </div>
    )
  }

  return (
    <div className="hidden min-w-0 shrink items-center gap-1.5 md:inline-flex">
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label={t("展开协作群列表")}
              aria-expanded={false}
              onClick={onExpandSidebar}
              className="relative shrink-0 text-muted-foreground hover:text-foreground"
            >
              <PanelLeftOpenIcon className="size-4" />
              {partition.otherAttentionCount > 0 ? (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1.5 right-1.5 size-[7px] rounded-full bg-warning ring-2 ring-[var(--surface-l1-rail)]"
                />
              ) : partition.otherHasRunning ? (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1.5 right-1.5 size-[7px] animate-pulse rounded-full bg-[var(--brand-dot)] ring-2 ring-[var(--surface-l1-rail)] motion-reduce:animate-none"
                />
              ) : null}
            </Button>
          }
        />
        <TooltipContent side="bottom" sideOffset={6}>
          {t("展开协作群列表")}
        </TooltipContent>
      </Tooltip>

      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          render={
            <button
              type="button"
              aria-label={t("快速切换协作群")}
              data-testid="botgroup-header-switcher-trigger"
              className="inline-flex h-8 max-w-[280px] min-w-0 cursor-pointer items-center gap-2 rounded-[var(--radius-lg)] px-2 transition-colors duration-[var(--rc-motion-micro)] hover:bg-foreground/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none dark:hover:bg-white/[0.07]"
            />
          }
        >
          <span
            aria-hidden="true"
            className={cn(
              "flex size-[22px] shrink-0 items-center justify-center rounded-[6px] text-[10.5px] font-semibold",
              activeTone
            )}
          >
            {activeShort}
          </span>
          <span
            data-i18n-ignore="true"
            className="min-w-0 truncate text-[15px] leading-tight font-semibold tracking-[-0.01em] text-foreground"
          >
            {activeGroup.name}
          </span>
          <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
        </PopoverTrigger>
        <PopoverContent
          align="start"
          sideOffset={8}
          aria-label={t("协作群快切列表")}
          className="flex max-h-[448px] w-[min(340px,calc(100vw-2rem))] flex-col gap-2 overflow-hidden rounded-[var(--radius-xl)] bg-[var(--surface-l4)] p-2 shadow-[var(--rc-elev-l4)] origin-(--transform-origin)"
        >
          <div className="relative shrink-0">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={handleSearchKeyDown}
              placeholder={t("搜索群名、简称或最新消息…")}
              aria-label={t("搜索协作群")}
              data-i18n-ignore="true"
              className="h-8 rounded-[9px] bg-[var(--surface-well)] pl-8 text-xs"
            />
          </div>

          <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto" role="listbox">
            {partition.ordered.length === 0 ? (
              <div className="py-6 text-center text-xs text-muted-foreground">
                {t("未找到匹配的协作群")}
              </div>
            ) : (
              <>
                {renderSection("待我处理（待拍板）", partition.attention, 0)}
                {renderSection("执勤中", partition.running, partition.attention.length)}
                {renderSection(
                  "全部协作群",
                  partition.others,
                  partition.attention.length + partition.running.length
                )}
              </>
            )}
          </div>

          <div className="flex shrink-0 items-center justify-between gap-1 border-t border-border/70 pt-2">
            <div className="flex items-center gap-1">
              {onOpenTemplateLibrary && (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => {
                    setOpen(false)
                    onOpenTemplateLibrary()
                  }}
                >
                  <StoreIcon data-icon="inline-start" className="size-3.5" />
                  {t("人才市场")}
                </Button>
              )}
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={() => {
                  setOpen(false)
                  onOpenCreateGroup()
                }}
              >
                <PlusIcon data-icon="inline-start" className="size-3.5" />
                {t("新建协作群")}
              </Button>
            </div>
            <Button
              type="button"
              size="xs"
              variant="secondary"
              onClick={() => {
                setOpen(false)
                onExpandSidebar()
              }}
            >
              <PanelLeftOpenIcon data-icon="inline-start" className="size-3.5" />
              {t("固定展开侧栏")}
            </Button>
          </div>
        </PopoverContent>
      </Popover>

      {partition.otherAttentionCount > 0 && (
        <Badge
          variant="warning"
          className="h-5 shrink-0 px-1.5 text-[10.5px] font-semibold tabular-nums"
        >
          {t(`${partition.otherAttentionCount} 待拍板`)}
        </Badge>
      )}
    </div>
  )
}
