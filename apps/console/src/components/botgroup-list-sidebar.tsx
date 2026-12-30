import { matchesGroup, pendingCount } from "@/lib/group-directory"
import { TrailDirectory } from "@/components/trail-directory"
import { TrailEmptyScenery } from "@/components/trail-empty-scenery"
import { ListLoadError } from "@/components/list-load-error"
import * as React from "react"
import {
  CalendarClockIcon,
  SearchIcon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  ClockIcon,
  PlusIcon,
  ShieldAlertIcon,
  StoreIcon,
  XIcon,
} from "lucide-react"
import { BotGroupAvatarStack } from "@/components/botgroup-avatar-stack"
import { TrailSegmented } from "@/components/ui/trail-segmented"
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
  onOpenPendingAsksInbox?: () => void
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
  onOpenPendingAsksInbox,
}: BotGroupListSidebarProps) {
  const { isMobile } = useSidebar()
  const [groupsCollapsed, setGroupsCollapsed] = React.useState<boolean>(() =>
    readBotGroupListCollapsed()
  )

  const toggleGroupsCollapsed = React.useCallback(() => {
    setGroupsCollapsed((prev) => {
      const next = !prev
      writeBotGroupListCollapsed(next)
      return next
    })
  }, [])

  const [query, setQuery] = React.useState("")
  const isEmpty = !loadingGroups && groups.length === 0
  const [pendingOnly, setPendingOnly] = React.useState(false)
  const liveId = activeFeedLoaded && activeLatestMsg ? selectedGroupId : null
  const counts = React.useMemo(() => new Map(groups.map(group => [
    group.id, pendingCount(group, group.id === liveId ? activeAskUserSummary.count : undefined),
  ])), [groups, liveId, activeAskUserSummary.count])
  const totalPendingAsks = React.useMemo(() => Array.from(counts.values()).reduce((a, b) => a + b, 0), [counts])
  const railCollapsed = !groupError && resolveEffectiveBotGroupRailCollapsed({
    isMobile,
    collapsedPreference: groupsCollapsed,
    loadingGroups,
    groupCount: groups.length,
  })

  const filter = railCollapsed ? "" : query.trim().toLowerCase()
  const visibleGroups = React.useMemo(() => {
    if (railCollapsed || (!filter && !pendingOnly)) return groups
    return groups.filter(group => {
      if (pendingOnly && !counts.get(group.id)) return false
      const live = group.id === liveId && activeLatestMsg
      return matchesGroup(group, filter, live ? extractBotGroupMessagePreview(live) : undefined) ||
        (live && activeAskUserSummary.latestQuestion?.toLowerCase().includes(filter))
    })
  }, [activeAskUserSummary.latestQuestion, activeLatestMsg, counts, filter, groups, liveId, pendingOnly, railCollapsed])

  return (
    <TooltipProvider delay={150}>
      {/* 二级群列表栏：桌面端支持展开(288px)↔窄轨(64px)切换，移动端保持全宽切换 */}
      <TrailDirectory selection={selectedGroupId}
        data-rail-collapsed={railCollapsed ? "true" : "false"}
        className={cn(
          "flex w-full shrink-0 flex-col border-r border-[var(--trail-drawer-hairline)]",
          "trail-directory trail-groups",
          railCollapsed ? "md:w-16" : "md:w-[288px]",
          mobileShowDetail && hasActiveGroup ? "hidden md:flex" : "flex"
        )}
      >
        {railCollapsed ? (
          <div className="flex shrink-0 flex-col items-center gap-1 border-b border-border/70 py-2">
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    onClick={toggleGroupsCollapsed}
                    aria-label="展开协作群列表"
                    aria-expanded={false}
                    className="size-10 rounded-xl text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <PanelLeftOpenIcon className="size-4" />
                  </Button>
                }
              />
              <TooltipContent side="right" sideOffset={8}>
                展开协作群列表
              </TooltipContent>
            </Tooltip>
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
                      className="size-10 rounded-xl text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <StoreIcon className="size-4" />
                    </Button>
                  }
                />
                <TooltipContent side="right" sideOffset={8}>
                  人才市场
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
                    className="size-10 rounded-xl text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <PlusIcon className="size-4" />
                  </Button>
                }
              />
              <TooltipContent side="right" sideOffset={8}>
                新建协作群
              </TooltipContent>
            </Tooltip>
          </div>
        ) : (
          <div className="trail-sky flex shrink-0 items-center justify-between px-3">
            <div className="flex items-center gap-1.5">
              <h1 className="text-[15px] font-semibold leading-tight tracking-[-0.01em] text-foreground">协作群</h1>
            </div>
            <div className="flex items-center gap-0.5">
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
        )}
        {!railCollapsed && groups.length > 0 && (
          <div className="flex shrink-0 flex-col gap-2 px-3 pb-2.5">
            <InputGroup className="h-8 w-full min-w-0 rounded-[var(--radius-lg)] border-0 bg-[var(--input-bg)] shadow-[var(--rc-elev-input)] max-md:h-11 has-[[data-slot=input-group-control]:focus-visible]:shadow-[var(--rc-elev-input-focus)]">
              <InputGroupAddon align="inline-start">
                <SearchIcon className="size-3.5 text-muted-foreground" />
              </InputGroupAddon>
              <InputGroupInput
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                aria-label="搜索协作群"
                placeholder="搜索协作群"
                className="min-w-0 text-xs"
              />
              {query && (
                <InputGroupAddon align="inline-end">
                  <button
                    type="button"
                    onClick={() => setQuery("")}
                    aria-label="清空搜索"
                    className="grid size-6 place-items-center rounded text-muted-foreground hover:text-foreground max-md:size-11"
                  >
                    <XIcon className="size-3" />
                  </button>
                </InputGroupAddon>
              )}
            </InputGroup>
            <div className="flex items-center gap-1.5">
              <TrailSegmented<"all" | "pending">
                aria-label="群筛选"
                layoutId="botgroup-sidebar-filter"
                size="xs"
                fullWidth
                value={pendingOnly ? "pending" : "all"}
                onValueChange={(next) => setPendingOnly(next === "pending")}
                options={[
                  { value: "all", label: "全部" },
                  {
                    value: "pending",
                    label: (
                      <span className="inline-flex items-center gap-1">
                        <span>待拍板</span>
                        {totalPendingAsks > 0 && (
                          <span className="tabular-nums text-warning-foreground">{totalPendingAsks}</span>
                        )}
                      </span>
                    ),
                  },
                ]}
              />
              {onOpenPendingAsksInbox && totalPendingAsks > 0 && (
                <button
                  type="button"
                  className="inline-flex size-7 shrink-0 items-center justify-center rounded-[var(--radius-lg)] text-warning-foreground transition-colors hover:bg-[var(--surface-well)]"
                  title="待拍板汇总"
                  aria-label="待拍板汇总"
                  onClick={onOpenPendingAsksInbox}
                >
                  <ShieldAlertIcon className="size-4" />
                </button>
              )}
            </div>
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
                    {pendingOnly && !filter ? "暂无待拍板协作群" : "未找到匹配的协作群"}
                  </span>
                  <Button size="sm" variant="secondary" onClick={() => { setQuery(""); setPendingOnly(false) }}>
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

                if (railCollapsed) {
                  return (
                    <div key={group.id} className="relative flex justify-center">
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <button
                              type="button"
                              onClick={() => onSelectGroup(group.id)}
                              aria-label={[group.name, subtitleText].filter(Boolean).join(" · ")}
                              aria-current={active ? "true" : undefined}
                              className={cn(
                                "flex size-12 items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                SIDEBAR_ITEM_BASE_CLASS,
                                active ? SIDEBAR_ITEM_ACTIVE_CLASS : SIDEBAR_ITEM_INACTIVE_CLASS
                              )}
                            >
                              <div className="relative shrink-0">
                                <BotGroupAvatarStack
                                  members={group.members || []}
                                  busy={isRunning}
                                  queued={isQueued}
                                  frameless
                                  dotRingClassName={itemSurfaceRing}
                                />
                                {hasAttention && (
                                  <span
                                    className={cn(
                                      "pointer-events-none absolute -top-1 -right-1 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-warning px-1 text-[10px] leading-none font-bold text-white ring-2 tabular-nums dark:text-background",
                                      itemSurfaceRing
                                    )}
                                    aria-hidden="true"
                                  >
                                    {railBadge.label}
                                  </span>
                                )}
                              </div>
                            </button>
                          }
                        />
                        <TooltipContent
                          side="right"
                          sideOffset={8}
                          className="max-w-[240px] flex-col items-start gap-0.5 px-3 py-2"
                        >
                          <div className="flex w-full items-center justify-between gap-2">
                            <span className="truncate font-semibold text-background">
                              {group.name}
                            </span>
                            {timeText && (
                              <span className="shrink-0 text-[11px] text-background/70 tabular-nums">
                                {timeText}
                              </span>
                            )}
                          </div>
                          <p
                            className={cn(
                              "line-clamp-2 w-full text-[11px] leading-snug",
                              hasAttention
                                ? "font-medium text-warning-foreground"
                                : isRunning
                                  ? "font-medium text-background/95"
                                  : "text-background/75"
                            )}
                          >
                            {subtitleText}
                          </p>
                        </TooltipContent>
                      </Tooltip>
                    </div>
                  )
                }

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
                              className="h-4 px-1.5 text-[10px] font-semibold [&>svg]:size-2.5!"
                            >
                              <ShieldAlertIcon aria-hidden="true" />
                              待审批
                            </Badge>
                          ) : waitingInputCount > 0 ? (
                            <Badge
                              variant="warning"
                              data-testid={`sidebar-botgroup-pending-input-${group.id}`}
                              className="h-4 px-1.5 text-[10px] font-semibold [&>svg]:size-2.5!"
                            >
                              <ShieldAlertIcon aria-hidden="true" />
                              待回答
                            </Badge>
                          ) : isRunning ? (
                            <Badge
                              variant="default"
                              data-testid={`sidebar-botgroup-running-${group.id}`}
                              className="h-4 border-primary/30 bg-primary/10 px-1.5 text-[10px] font-semibold text-primary dark-graphite:border-info-border dark-graphite:bg-info-soft dark-graphite:text-info-foreground"
                            >
                              {runningLabel}
                            </Badge>
                          ) : isQueued ? (
                            <Badge variant="default" className="h-4 px-1.5 text-[10px] font-semibold [&>svg]:size-2.5!">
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
                            <time className="text-[11.5px] text-muted-foreground tabular-nums">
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
                              ? "font-medium text-primary dark-graphite:text-info-foreground"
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
