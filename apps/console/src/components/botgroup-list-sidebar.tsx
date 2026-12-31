import { matchesGroup, pendingCount } from "@/lib/group-directory"
import { TrailDirectory } from "@/components/trail-directory"
import { TrailEmptyScenery } from "@/components/trail-empty-scenery"
import { ListLoadError } from "@/components/list-load-error"
import * as React from "react"
import {
  CalendarClockIcon,
  SearchIcon,
  PanelLeftCloseIcon,
  ClockIcon,
  PlusIcon,
  ShieldAlertIcon,
  StoreIcon,
  XIcon,
} from "lucide-react"
import { BotGroupAvatarStack } from "@/components/botgroup-avatar-stack"
import { AttentionListItem } from "@/components/ui/motion"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { ScrollArea } from "@/components/ui/scroll-area"
import { useSidebar } from "@/components/ui/sidebar"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import {
  extractBotGroupMessagePreview,
  readBotGroupListCollapsed,
  resolveBotGroupRailBadge,
  resolveEffectiveBotGroupRailCollapsed,
  summarizeBotGroupLiveWorkers,
  writeBotGroupListCollapsed,
  type BotGroupAskUserSummary,
} from "@/lib/botgroup-list-rail"
import type { BotGroup, BotGroupLiveActivity, BotGroupMessage } from "@/lib/gateway-api"
import { getConsoleDateLocale } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import {
  SIDEBAR_ITEM_ACTIVE_CLASS,
  SIDEBAR_ITEM_BASE_CLASS,
  SIDEBAR_ITEM_INACTIVE_CLASS,
  SIDEBAR_LIST_VIEWPORT_CLASS,
} from "@/lib/sidebar-item-style"

function formatGroupListClock(iso?: string): string {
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
  const month = String(dt.getMonth() + 1).padStart(2, "0")
  const day = String(dt.getDate()).padStart(2, "0")
  if (dt.getFullYear() === now.getFullYear()) {
    return `${month}/${day}`
  }
  return `${String(dt.getFullYear()).slice(-2)}/${month}/${day}`
}

export interface BotGroupListSidebarProps {
  groups: BotGroup[]
  loadingGroups: boolean
  groupError: string
  retryGroups: () => void
  selectedGroupId: string | null
  activeFeedLoaded?: boolean
  mobileShowDetail: boolean
  hasActiveGroup: boolean
  liveActivities: BotGroupLiveActivity[]
  activeLatestMsg?: BotGroupMessage
  activeAskUserSummary: BotGroupAskUserSummary
  onSelectGroup: (groupId: string) => void
  onOpenCreateGroup: () => void
  onOpenTemplateLibrary?: () => void
  collapsed?: boolean
  onToggleCollapsed?: () => void
}

export function BotGroupListSidebar({
  groups,
  loadingGroups,
  groupError,
  retryGroups,
  selectedGroupId,
  activeFeedLoaded = true,
  mobileShowDetail,
  hasActiveGroup,
  liveActivities,
  activeLatestMsg,
  activeAskUserSummary,
  onSelectGroup,
  onOpenCreateGroup,
  onOpenTemplateLibrary,
  collapsed,
  onToggleCollapsed,
}: BotGroupListSidebarProps) {
  const { isMobile } = useSidebar()
  const [internalCollapsed, setInternalCollapsed] = React.useState<boolean>(() =>
    readBotGroupListCollapsed()
  )
  const groupsCollapsed = collapsed ?? internalCollapsed

  const toggleGroupsCollapsed = React.useCallback(() => {
    if (onToggleCollapsed) {
      onToggleCollapsed()
      return
    }
    setInternalCollapsed((prev) => {
      const next = !prev
      writeBotGroupListCollapsed(next)
      return next
    })
  }, [onToggleCollapsed])

  const [query, setQuery] = React.useState("")
  const [searchOpen, setSearchOpen] = React.useState(false)
  const searchInputRef = React.useRef<HTMLInputElement | null>(null)
  const searchButtonRef = React.useRef<HTMLButtonElement | null>(null)
  const isEmpty = !loadingGroups && groups.length === 0
  const liveId = activeFeedLoaded && activeLatestMsg ? selectedGroupId : null
  const counts = React.useMemo(() => new Map(groups.map(group => [
    group.id, pendingCount(group, group.id === liveId ? activeAskUserSummary.count : undefined),
  ])), [groups, liveId, activeAskUserSummary.count])
  const railCollapsed = !groupError && resolveEffectiveBotGroupRailCollapsed({
    isMobile,
    collapsedPreference: groupsCollapsed,
    loadingGroups,
    groupCount: groups.length,
  })
  const searchVisible = !railCollapsed && groups.length > 0 && (searchOpen || query.trim().length > 0)

  React.useEffect(() => {
    if (railCollapsed) setSearchOpen(false)
  }, [railCollapsed])

  React.useEffect(() => {
    if (searchOpen && !railCollapsed) {
      searchInputRef.current?.focus()
    }
  }, [railCollapsed, searchOpen])

  const handleToggleSearch = React.useCallback(() => {
    if (searchVisible) {
      setQuery("")
      setSearchOpen(false)
    } else {
      setSearchOpen(true)
    }
  }, [searchVisible])

  const filter = railCollapsed ? "" : query.trim().toLowerCase()
  const visibleGroups = React.useMemo(() => {
    if (railCollapsed || !filter) return groups
    return groups.filter(group => {
      const live = group.id === liveId && activeLatestMsg
      return matchesGroup(group, filter, live ? extractBotGroupMessagePreview(live) : undefined) ||
        (live && activeAskUserSummary.latestQuestion?.toLowerCase().includes(filter))
    })
  }, [activeAskUserSummary.latestQuestion, activeLatestMsg, filter, groups, liveId, railCollapsed])

  if (railCollapsed) {
    return null
  }

  return (
    <TooltipProvider delay={150}>
      {/* 二级群列表栏：桌面端展开 288px（折叠态 0px 沉浸收起，切群由顶栏快切浮窗承接），移动端保持全宽切换 */}
      <TrailDirectory selection={selectedGroupId}
        data-rail-collapsed="false"
        className={cn(
          "flex w-full shrink-0 flex-col border-r border-[var(--trail-drawer-hairline)] md:w-[288px]",
          "trail-directory trail-groups",
          mobileShowDetail && hasActiveGroup ? "hidden md:flex" : "flex"
        )}
      >
        <div className="trail-sky flex shrink-0 items-center justify-between px-3">
            <div className="flex items-center gap-1.5">
              <h1 className="text-[15px] font-semibold leading-tight tracking-[-0.01em] text-foreground">协作群</h1>
            </div>
            <div className="flex items-center gap-0.5">
              {groups.length > 0 && (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        ref={searchButtonRef}
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        onClick={handleToggleSearch}
                        aria-label="搜索协作群"
                        aria-expanded={searchVisible}
                        className={cn(
                          "max-sm:size-11",
                          searchVisible
                            ? "bg-foreground/[0.06] text-foreground dark:bg-white/[0.07]"
                            : "text-muted-foreground hover:text-foreground"
                        )}
                      >
                        <SearchIcon className="size-4" />
                      </Button>
                    }
                  />
                  <TooltipContent side="bottom" sideOffset={6}>
                    搜索协作群
                  </TooltipContent>
                </Tooltip>
              )}
              {onOpenTemplateLibrary && (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        onClick={onOpenTemplateLibrary}
                        aria-label="人才市场"
                        className="text-muted-foreground hover:text-foreground"
                      >
                        <StoreIcon className="size-4" />
                      </Button>
                    }
                  />
                  <TooltipContent side="bottom" sideOffset={6}>
                    人才市场
                  </TooltipContent>
                </Tooltip>
              )}
              {!isMobile && !isEmpty && (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        onClick={toggleGroupsCollapsed}
                        aria-label="收起协作群列表"
                        aria-expanded={true}
                        className="text-muted-foreground hover:text-foreground"
                      >
                        <PanelLeftCloseIcon className="size-4" />
                      </Button>
                    }
                  />
                  <TooltipContent side="right" sideOffset={8}>
                    收起协作群列表
                  </TooltipContent>
                </Tooltip>
              )}
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      onClick={onOpenCreateGroup}
                      aria-label="新建协作群"
                      className="text-muted-foreground hover:text-foreground"
                    >
                      <PlusIcon className="size-4" />
                    </Button>
                  }
                />
                <TooltipContent side="bottom" sideOffset={6}>
                  新建协作群
                </TooltipContent>
              </Tooltip>
            </div>
          </div>
        {!railCollapsed && groups.length > 0 && searchVisible && (
          <div
            className="flex shrink-0 flex-col gap-2 px-3 pb-2.5"
            onBlur={(event) => {
              const next = event.relatedTarget as Node | null
              if (
                !event.currentTarget.contains(next) &&
                next !== searchButtonRef.current &&
                query.trim() === ""
              ) {
                setSearchOpen(false)
              }
            }}
          >
            <InputGroup className="h-8 w-full min-w-0 rounded-[var(--radius-lg)] border-0 bg-[var(--input-bg)] shadow-[var(--rc-elev-input)] max-md:h-11 has-[[data-slot=input-group-control]:focus-visible]:shadow-[var(--rc-elev-input-focus)]">
              <InputGroupAddon align="inline-start">
                <SearchIcon className="size-3.5 text-muted-foreground" />
              </InputGroupAddon>
              <InputGroupInput
                ref={searchInputRef}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key !== "Escape") return
                  event.preventDefault()
                  setQuery("")
                  setSearchOpen(false)
                  searchButtonRef.current?.focus()
                }}
                aria-label="搜索协作群"
                placeholder="搜索协作群"
                className="min-w-0 text-xs"
              />
              {query && (
                <InputGroupAddon align="inline-end">
                  <button
                    type="button"
                    onClick={() => {
                      setQuery("")
                      searchInputRef.current?.focus()
                    }}
                    aria-label="清空搜索"
                    className="grid size-6 place-items-center rounded text-muted-foreground hover:text-foreground max-md:size-11"
                  >
                    <XIcon className="size-3" />
                  </button>
                </InputGroupAddon>
              )}
            </InputGroup>
          </div>
        )}

        <ScrollArea
          viewportClassName={cn("[overflow-anchor:none]", SIDEBAR_LIST_VIEWPORT_CLASS)}
          className="min-h-0 flex-1"
        >
          <ListLoadError message={groupError} cached={groups.length > 0} loading={loadingGroups} retry={retryGroups} />
          {groupError && !groups.length ? null : loadingGroups && groups.length === 0 ? (
            railCollapsed ? (
              <div className="flex flex-col items-center gap-2 py-1">
                <Skeleton className="size-10 rounded-xl" />
                <Skeleton className="size-10 rounded-xl" />
                <Skeleton className="size-10 rounded-xl" />
                <Skeleton className="size-10 rounded-xl" />
              </div>
            ) : (
              <div className="flex flex-col gap-2 p-2">
                <Skeleton className="h-14 w-full rounded-lg" />
                <Skeleton className="h-14 w-full rounded-lg" />
                <Skeleton className="h-14 w-full rounded-lg" />
              </div>
            )
          ) : groups.length === 0 ? (
            <Empty className="border-0 py-10">
              <EmptyHeader>
                <TrailEmptyScenery route="groups" compact className="mb-3 md:hidden" />
                <EmptyTitle className="text-[15px] font-medium text-foreground">还没有协作群</EmptyTitle>
              </EmptyHeader>
              <div className="flex flex-wrap items-center justify-center gap-2">
                {onOpenTemplateLibrary && (
                  <Button size="sm" onClick={onOpenTemplateLibrary}>
                    <StoreIcon data-icon="inline-start" />
                    人才市场
                  </Button>
                )}
                <Button
                  size="sm"
                  variant={onOpenTemplateLibrary ? "secondary" : "default"}
                  onClick={onOpenCreateGroup}
                >
                  <PlusIcon data-icon="inline-start" />
                  空白新建
                </Button>
              </div>
            </Empty>
          ) : (
            <div className="trail-rows flex flex-col gap-1.5">
              {!visibleGroups.length && (
                <div className="flex flex-col items-center gap-2 py-8 text-sm">
                  <span role="status" className="text-muted-foreground">
                    未找到匹配的协作群
                  </span>
                  <Button size="sm" variant="secondary" onClick={() => setQuery("")}>
                    重置筛选
                  </Button>
                </div>
              )}
              {visibleGroups.map((group) => {
                const active = group.id === selectedGroupId
                const useLiveFeed = active && activeFeedLoaded
                const schedRunning = (group.scheduleSummary?.runningCount ?? 0) > 0
                const schedActive = group.scheduleSummary?.activeCount ?? 0
                const liveStats = useLiveFeed
                  ? summarizeBotGroupLiveWorkers(liveActivities, group.members)
                  : group.stats
                const liveCount = liveStats?.activeWorkerCount ?? 0
                const runningCount = liveStats?.runningWorkerCount
                const queuedCount = liveStats?.queuedWorkerCount
                const waitingApprovalCount = liveStats?.pendingApprovalCount ?? 0
                const waitingInputCount = liveStats?.pendingInputCount ?? 0
                const statsAskQuestion = (
                  group.stats?.pendingAskQuestion ??
                  group.stats?.pendingAsks?.at(-1)?.question ??
                  ""
                ).trim()
                const useLiveAsk = useLiveFeed && Boolean(activeLatestMsg)
                const askUserCount = counts.get(group.id) ?? 0
                const askUserQuestion = useLiveAsk
                  ? activeAskUserSummary.latestQuestion
                  : statsAskQuestion
                const railBadge = resolveBotGroupRailBadge({
                  askUserCount,
                  waitingApprovalCount,
                  waitingInputCount,
                  liveCount,
                  runningCount,
                  queuedCount,
                  schedRunning,
                })
                const hasAttention = railBadge.kind === "attention"
                const isRunning = railBadge.kind === "running"
                const isQueued = railBadge.kind === "queued"
                const hasRunningWorkers = (runningCount ?? liveCount) > 0
                const runningLabel = hasRunningWorkers ? "协作中" : "运行中"
                // 三栏统一选中态（纯纸面浮卡）；隔离环随 L2 选中卡片底色同步切换
                const itemSurfaceRing = active ? "ring-card" : "ring-sidebar"

                const liveText = liveStats?.activeWorkerSummary
                const currentLatestMsg = useLiveFeed ? activeLatestMsg : undefined
                const lastSender =
                  currentLatestMsg?.senderName || group.stats?.lastMessageSenderName || ""
                const lastPreview =
                  (currentLatestMsg
                    ? extractBotGroupMessagePreview(currentLatestMsg)
                    : group.stats?.lastMessagePreview) || ""
                const lastAt = currentLatestMsg?.createdAt || group.stats?.lastMessageAt
                const timeText = formatGroupListClock(lastAt)
                const fallbackMemberText = `${group.members?.length || 0} 位成员待命`
                const askUserSummaryText =
                  askUserCount > 0
                    ? askUserQuestion
                      ? `待拍板：${askUserQuestion}`
                      : "待你拍板，点击查看"
                    : ""
                const approvalFallbackText =
                  waitingApprovalCount > 0
                    ? liveText || `待你审批（${waitingApprovalCount} 项）`
                    : ""
                const inputFallbackText =
                  waitingInputCount > 0
                    ? liveText || `待你回答（${waitingInputCount} 项）`
                    : ""
                const scheduleText = queuedCount && queuedCount > 0
                  ? `定时任务运行中（另有 ${queuedCount} 项排队）`
                  : "定时任务运行中"
                const subtitleText =
                  askUserCount > 0
                    ? askUserSummaryText
                    : waitingApprovalCount > 0
                      ? approvalFallbackText
                      : waitingInputCount > 0
                        ? inputFallbackText
                      : isRunning
                        ? hasRunningWorkers
                          ? liveText || runningLabel
                          : scheduleText
                        : isQueued
                          ? liveText || railBadge.label
                          : lastPreview
                            ? `${lastSender ? `${lastSender}：` : ""}${lastPreview}`
                            : group.description?.trim() || fallbackMemberText

                const groupButton = (
                  <button
                    key={group.id}
                    type="button"
                    onClick={() => onSelectGroup(group.id)}
                    aria-current={active ? "true" : undefined}
                    className={cn(
                      "flex w-full items-center gap-2.5 px-2.5 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                      SIDEBAR_ITEM_BASE_CLASS,
                      active ? SIDEBAR_ITEM_ACTIVE_CLASS : SIDEBAR_ITEM_INACTIVE_CLASS
                    )}
                  >
                    <div className="relative shrink-0">
                      <BotGroupAvatarStack
                        members={group.members || []}
                        busy={isRunning}
                        queued={isQueued}
                        dotRingClassName={itemSurfaceRing}
                        className={active ? "border-transparent bg-muted/70 dark:bg-background/35" : "border-transparent bg-muted/60"}
                      />
                      {hasAttention && (
                        <span
                          aria-hidden="true"
                          className={cn(
                            "pointer-events-none absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full bg-warning ring-2",
                            itemSurfaceRing
                          )}
                        />
                      )}
                    </div>
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={cn(
                            "truncate text-sm",
                            active
                              ? "font-semibold text-foreground"
                              : "font-medium text-foreground/80"
                          )}
                        >
                          {group.name}
                        </span>
                        <div className="flex shrink-0 items-center gap-1.5">
                          {askUserCount > 0 ? (
                            <Badge
                              variant="warning"
                              data-testid={`sidebar-botgroup-pending-ask-${group.id}`}
                              className="sr-only"
                            >
                              <ShieldAlertIcon aria-hidden="true" />
                              待拍板{askUserCount > 1 ? ` (${askUserCount})` : ""}
                            </Badge>
                          ) : waitingApprovalCount > 0 ? (
                            <Badge
                              variant="warning"
                              className="h-5 px-1.5 text-xs font-semibold [&>svg]:size-3!"
                            >
                              <ShieldAlertIcon aria-hidden="true" />
                              待审批
                            </Badge>
                          ) : waitingInputCount > 0 ? (
                            <Badge
                              variant="warning"
                              data-testid={`sidebar-botgroup-pending-input-${group.id}`}
                              className="h-5 px-1.5 text-xs font-semibold [&>svg]:size-3!"
                            >
                              <ShieldAlertIcon aria-hidden="true" />
                              待回答
                            </Badge>
                          ) : isRunning ? (
                            <Badge
                              variant="default"
                              data-testid={`sidebar-botgroup-running-${group.id}`}
                              className="h-5 border-[var(--brand-dot)]/30 bg-[var(--brand-dot)]/12 px-1.5 text-xs font-semibold text-[var(--brand-dot)]"
                            >
                              {runningLabel}
                            </Badge>
                          ) : isQueued ? (
                            <Badge variant="default" className="h-5 px-1.5 text-xs font-semibold [&>svg]:size-3!">
                              <ClockIcon aria-hidden="true" />
                              {railBadge.label}
                            </Badge>
                          ) : null}
                          {schedActive > 0 && !schedRunning && (
                            <CalendarClockIcon
                              className="size-3 text-muted-foreground"
                              aria-label={`${schedActive} 项定时调度中`}
                            />
                          )}
                          {timeText && (
                            <time className="text-xs text-muted-foreground tabular-nums">
                              {timeText}
                            </time>
                          )}
                        </div>
                      </div>
                      <div
                        className={cn(
                          "truncate text-xs",
                          hasAttention
                            ? "font-semibold text-warning-foreground"
                            : isRunning
                              ? "font-medium text-[var(--brand-dot)]"
                              : "text-muted-foreground"
                        )}
                      >
                        {subtitleText}
                      </div>
                    </div>
                  </button>
                )
                return visibleGroups.length <= 60 ? (
                  <AttentionListItem
                    key={group.id}
                    active={false}
                    className="bg-transparent p-0 shadow-none hover:bg-transparent dark:hover:bg-transparent"
                  >
                    {groupButton}
                  </AttentionListItem>
                ) : (
                  groupButton
                )
              })}
            </div>
          )}
        </ScrollArea>
      </TrailDirectory>
    </TooltipProvider>
  )
}
