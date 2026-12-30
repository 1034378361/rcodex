import { NeedsEntry } from "@/components/global-needs-input"
import * as React from "react"
import { useReducedMotion } from "motion/react"
import { OfficeNavMotionPills } from "@/office/components/office-nav-motion-pills"
import {
  ChevronDownIcon,
  ChevronRightIcon,
  PanelLeftIcon,
  PlusIcon,
  SearchIcon,
} from "lucide-react"
import {
  AnimatedSettingsIcon,
  AnimatedSlidersIcon,
  AttentionListItem,
} from "@/components/ui/motion"
import { AccountUserAvatar } from "@/components/account-user-avatar"
import { PreferencesPopover } from "@/components/preferences-popover"
import { RcLogoAvatar } from "@/components/rc-logo-avatar"
import { cn } from "@/lib/utils"
import {
  GroupStackedAvatars,
  OFFICE_SIDEBAR_SHELF_ITEMS,
  OfficeLedgerStatusIndicator,
  OfficeSidebarCollapsedRail,
} from "@/office/components/office-sidebar-collapsed"
import { OfficeEmployeeAvatar } from "@/office/office-employee-avatar"
import { inferExpertBadge } from "@/office/office-group-helpers"
import type {
  OfficeTaskEmployeeLedgerItem,
  OfficeTaskGroupLedgerItem,
} from "@/office/office-p1-api"
import type { OfficeView } from "@/shells/shell-router"

export { OfficeLedgerStatusIndicator }

const DEFAULT_VISIBLE_GROUPS = 4
const DEFAULT_VISIBLE_EMPLOYEES = 6
const SEARCH_THRESHOLD = 8

const OFFICE_POPOVER_SURFACE_CLASS =
  "rounded-2xl border border-[var(--office-hairline-strong)] bg-[var(--office-card)] text-[var(--office-fg)] shadow-[var(--office-shadow-lift)]"



export interface OfficeSidebarLedgerProps {
  activeView: OfficeView
  activeBotId: string
  activeGroupId?: string
  collapsed: boolean
  isMobileDrawer?: boolean
  groups: OfficeTaskGroupLedgerItem[]
  employees: OfficeTaskEmployeeLedgerItem[]
  accountDisplayName: string
  soundEnabled: boolean
  onToggleSound: () => void
  onToggleCollapse: () => void
  onNewTask: () => void
  onSelectGroup: (groupId: string) => void
  onSelectEmployee: (botId: string) => void
  onQuickTaskForEmployee: (botId: string) => void
  onCreateGroup: () => void
  onHireEmployee: () => void
  onNavigateShelf: (
    view: Exclude<OfficeView, "home" | "workspace" | "groups">,
    section?: "account" | "appearance"
  ) => void
}



/**
 * PRD-34 单左侧栏三段式直切台账（无宽度过渡动画，零双层左栏嵌套）。
 * - 248px 展开态：顶区新建/筛选 + 主区 1「员工群 (N)」+ 主区 2「数字员工 (N)」+ 底部 4 项紧凑货架；
 * - 60px 收折态：保留群叠层图标/员工头像 + 右下 6px 实时状态点，1 步直切。
 */
export function OfficeSidebarLedger({
  activeView,
  activeBotId,
  activeGroupId,
  collapsed,
  isMobileDrawer = false,
  groups,
  employees,
  accountDisplayName,
  soundEnabled,
  onToggleSound,
  onToggleCollapse,
  onNewTask,
  onSelectGroup,
  onSelectEmployee,
  onQuickTaskForEmployee,
  onCreateGroup,
  onHireEmployee,
  onNavigateShelf,
}: OfficeSidebarLedgerProps) {
  const [onlyActive, setOnlyActive] = React.useState(false)
  const [searchQuery, setSearchQuery] = React.useState("")
  const [groupsSectionOpen, setGroupsSectionOpen] = React.useState(true)
  const [employeesSectionOpen, setEmployeesSectionOpen] = React.useState(true)
  const [showAllGroups, setShowAllGroups] = React.useState(false)
  const [showAllEmployees, setShowAllEmployees] = React.useState(false)
  const [hoveredShelfId, setHoveredShelfId] = React.useState<string | null>(null)
  const shouldReduceMotion = useReducedMotion()

  const totalCount = groups.length + employees.length
  const showSearch = totalCount > SEARCH_THRESHOLD
  const normalizedQ = searchQuery.trim().toLowerCase()

  const filteredGroups = React.useMemo(() => {
    return groups.filter((g) => {
      if (onlyActive && g.status === "idle") return false
      if (normalizedQ && !g.title.toLowerCase().includes(normalizedQ)) return false
      return true
    })
  }, [groups, onlyActive, normalizedQ])

  const filteredEmployees = React.useMemo(() => {
    return employees.filter((e) => {
      if (onlyActive && e.status === "idle") return false
      if (
        normalizedQ &&
        !e.name.toLowerCase().includes(normalizedQ) &&
        !e.description.toLowerCase().includes(normalizedQ)
      ) {
        return false
      }
      return true
    })
  }, [employees, onlyActive, normalizedQ])

  const visibleGroups =
    showAllGroups || normalizedQ ? filteredGroups : filteredGroups.slice(0, DEFAULT_VISIBLE_GROUPS)
  const visibleEmployees =
    showAllEmployees || normalizedQ
      ? filteredEmployees
      : filteredEmployees.slice(0, DEFAULT_VISIBLE_EMPLOYEES)

  const effectiveCollapsed = !isMobileDrawer && collapsed

  if (effectiveCollapsed) {
    return (
      <OfficeSidebarCollapsedRail
        activeView={activeView}
        activeBotId={activeBotId}
        activeGroupId={activeGroupId}
        groups={groups}
        employees={employees}
        onToggleCollapse={onToggleCollapse}
        onNewTask={onNewTask}
        onSelectGroup={onSelectGroup}
        onSelectEmployee={onSelectEmployee}
        onNavigateShelf={onNavigateShelf}
      />
    )
  }

  return (
    <nav
      aria-label="办公导航"
      className={cn(
        "flex h-full min-h-0 flex-col bg-[var(--office-sidebar)]",
        isMobileDrawer
          ? "w-full px-3 pt-1 pb-2"
          : "hidden w-[248px] shrink-0 border-r border-[var(--office-hairline)] px-3 pt-3.5 pb-3 sm:flex"
      )}
    >
      {/* 顶区：品牌 + 收折 + 新建任务 + 仅看进行中 */}
      {!isMobileDrawer && (
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <RcLogoAvatar size="md" title="rCodex 办公" />
            <span className="truncate text-[15px] font-semibold tracking-[-0.02em] text-[var(--office-fg)]">
              rCodex
            </span>
            <span className="shrink-0 rounded bg-[var(--office-muted)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--office-fg-muted)]">
              办公
            </span>
          </div>
          <button
            type="button"
            aria-label="收折导航栏"
            title="收折导航栏"
            onClick={onToggleCollapse}
            className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg text-[var(--office-fg-secondary)] hover:bg-[var(--office-secondary)] hover:text-[var(--office-fg)]"
          >
            <PanelLeftIcon className="size-3.5" />
          </button>
        </div>
      )}

      <div className="flex shrink-0 flex-col gap-1.5 pb-2.5">
        <NeedsEntry flush />
        <button
          type="button"
          onClick={onNewTask}
          className={cn(
            "flex h-9 w-full items-center justify-between rounded-[var(--rc-radius-shell-item)] bg-[var(--office-card)] px-3 text-[13px] font-medium text-[var(--office-fg)] shadow-[var(--office-shadow-card)] transition-colors hover:bg-[var(--office-card-warm)] max-sm:min-h-[44px]",
            activeView === "home" && "ring-1 ring-[var(--office-vermilion-border)]"
          )}
        >
          <span className="inline-flex items-center gap-2">
            <PlusIcon className="size-4 text-[var(--office-vermilion)]" />
            <span>新建任务</span>
          </span>
          <span className="hidden text-[11px] text-[var(--office-fg-muted)] sm:inline">⌘N</span>
        </button>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            aria-pressed={onlyActive}
            onClick={() => setOnlyActive((v) => !v)}
            className={cn(
              "inline-flex h-7 items-center gap-1.5 rounded-lg px-2 text-[11.5px] font-medium transition-colors max-sm:min-h-[40px]",
              onlyActive
                ? "bg-[var(--office-vermilion-soft)] text-[var(--office-vermilion-text)]"
                : "text-[var(--office-fg-muted)] hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)]"
            )}
          >
            <span
              className={cn(
                "size-1.5 rounded-full",
                onlyActive ? "bg-[var(--office-vermilion)]" : "bg-[var(--office-fg-muted)]/50"
              )}
            />
            <span>仅看进行中</span>
          </button>
        </div>

        {showSearch && (
          <label className="relative flex items-center">
            <SearchIcon className="pointer-events-none absolute left-2.5 size-3.5 text-[var(--office-fg-muted)]" />
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="搜索群或员工"
              className="h-8 w-full rounded-lg bg-[var(--office-muted)]/90 pr-2.5 pl-8 text-xs text-[var(--office-fg)] outline-none placeholder:text-[var(--office-fg-muted)] focus-visible:ring-1 focus-visible:ring-[var(--office-vermilion-border)] max-sm:min-h-[44px]"
            />
          </label>
        )}
      </div>

      {/* 中区：员工群 + 数字员工 双一等公民常驻直切主区 */}
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pt-1.5 pr-1 pb-4">
        {/* 主区 1：员工群 */}
        <section aria-label="员工群列表" className="flex flex-col gap-1">
          <div className="flex items-center justify-between px-1.5 py-0.5">
            <button
              type="button"
              onClick={() => setGroupsSectionOpen((v) => !v)}
              className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-[var(--office-fg-secondary)] hover:text-[var(--office-fg)]"
            >
              {groupsSectionOpen ? (
                <ChevronDownIcon className="size-3" />
              ) : (
                <ChevronRightIcon className="size-3" />
              )}
              <span>员工群</span>
              <span className="font-normal text-[var(--office-fg-muted)] tabular-nums">
                ({filteredGroups.length})
              </span>
            </button>
            <button
              type="button"
              onClick={onCreateGroup}
              className="inline-flex h-6 items-center gap-0.5 rounded-md px-1.5 text-[11.5px] font-medium text-[var(--office-vermilion-text)] transition-colors hover:bg-[var(--office-vermilion-tint)] max-sm:min-h-[36px]"
            >
              <PlusIcon className="size-3" />
              <span>新建</span>
            </button>
          </div>

          {groupsSectionOpen && (
            <div className="flex flex-col gap-0.5">
              {visibleGroups.length === 0 ? (
                <button
                  type="button"
                  onClick={onCreateGroup}
                  className="rounded-[var(--rc-radius-shell-item)] px-2.5 py-2 text-left text-[12px] text-[var(--office-fg-muted)] hover:bg-[var(--office-muted)] max-sm:min-h-[44px]"
                >
                  {onlyActive ? "暂无进行中的员工群" : "拉几位专家建个协作群"}
                </button>
              ) : (
                visibleGroups.map((g) => {
                  const active = activeView === "groups" && activeGroupId === g.groupId
                  const groupBtn = (
                    <button
                      key={g.groupId}
                      type="button"
                      onClick={() => onSelectGroup(g.groupId)}
                      className={cn(
                        "relative flex min-h-[38px] w-full items-center gap-2 rounded-[var(--rc-radius-shell-item)] px-2 py-1.5 text-left transition-colors max-sm:min-h-[44px]",
                        active
                          ? "bg-[var(--office-card)] font-semibold text-[var(--office-fg)] shadow-[var(--office-shadow-card)]"
                          : "text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)]/85 hover:text-[var(--office-fg)]"
                      )}
                    >
                      <GroupStackedAvatars members={g.members} />
                      <span className="min-w-0 flex-1 truncate text-[13px]">{g.title}</span>
                      <OfficeLedgerStatusIndicator
                        status={g.status}
                        unreadCount={g.unreadDeliverableCount}
                        updatedAt={g.updatedAt}
                      />
                    </button>
                  )
                  return visibleGroups.length <= 60 ? (
                    <AttentionListItem key={g.groupId} active={false} className="bg-transparent p-0 shadow-none hover:bg-transparent dark:hover:bg-transparent">{groupBtn}</AttentionListItem>
                  ) : groupBtn
                })
              )}
              {!normalizedQ && filteredGroups.length > DEFAULT_VISIBLE_GROUPS && (
                <button
                  type="button"
                  onClick={() => setShowAllGroups((v) => !v)}
                  className="rounded-lg px-2.5 py-1 text-left text-[11.5px] font-medium text-[var(--office-fg-muted)] hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] max-sm:min-h-[40px]"
                >
                  {showAllGroups ? "收起" : `展开全部 ${filteredGroups.length} 个群`}
                </button>
              )}
            </div>
          )}
        </section>

        {/* 主区 2：数字员工 */}
        <section aria-label="数字员工列表" className="flex flex-col gap-1">
          <div className="flex items-center justify-between px-1.5 py-0.5">
            <button
              type="button"
              onClick={() => setEmployeesSectionOpen((v) => !v)}
              className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-[var(--office-fg-secondary)] hover:text-[var(--office-fg)]"
            >
              {employeesSectionOpen ? (
                <ChevronDownIcon className="size-3" />
              ) : (
                <ChevronRightIcon className="size-3" />
              )}
              <span>数字员工</span>
              <span className="font-normal text-[var(--office-fg-muted)] tabular-nums">
                ({filteredEmployees.length})
              </span>
            </button>
            <button
              type="button"
              onClick={onHireEmployee}
              className="inline-flex h-6 items-center gap-0.5 rounded-md px-1.5 text-[11.5px] font-medium text-[var(--office-fg-secondary)] transition-colors hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] max-sm:min-h-[36px]"
            >
              <PlusIcon className="size-3" />
              <span>聘用</span>
            </button>
          </div>

          {employeesSectionOpen && (
            <div className="flex flex-col gap-0.5">
              {visibleEmployees.length === 0 ? (
                <div className="rounded-[var(--rc-radius-shell-item)] px-2.5 py-2 text-[12px] text-[var(--office-fg-muted)]">
                  {onlyActive ? "暂无进行中的任务" : "开始发指令将自动启用办公总助"}
                </div>
              ) : (
                visibleEmployees.map((emp) => {
                  const active = activeView === "workspace" && activeBotId === emp.botId
                  const empRow = (
                    <div
                      key={emp.botId}
                      className={cn(
                        "group relative flex min-h-[38px] w-full items-center gap-2 rounded-[var(--rc-radius-shell-item)] px-2 py-1 transition-colors max-sm:min-h-[44px]",
                        active
                          ? "bg-[var(--office-card)] font-semibold text-[var(--office-fg)] shadow-[var(--office-shadow-card)]"
                          : "text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)]/85 hover:text-[var(--office-fg)]"
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => onSelectEmployee(emp.botId)}
                        className="flex min-w-0 flex-1 items-center gap-2 text-left"
                      >
                        <OfficeEmployeeAvatar
                          avatar={emp.avatar}
                          seed={emp.botId}
                          badge={inferExpertBadge(`${emp.name} ${emp.description}`)}
                          small
                          className="size-6 rounded-md"
                        />
                        <span className="min-w-0 flex-1 truncate text-[13px]">{emp.name}</span>
                        <OfficeLedgerStatusIndicator
                          status={emp.status}
                          unreadCount={emp.unreadDeliverableCount}
                          idleText="空闲"
                        />
                      </button>
                      <button
                        type="button"
                        title={`给「${emp.name}」派活`}
                        aria-label={`给${emp.name}派活`}
                        onClick={(e) => {
                          e.stopPropagation()
                          onQuickTaskForEmployee(emp.botId)
                        }}
                        className="hidden size-5 shrink-0 items-center justify-center rounded-md text-[var(--office-fg-muted)] hover:bg-[var(--office-secondary)] hover:text-[var(--office-fg)] group-hover:inline-flex"
                      >
                        <PlusIcon className="size-3" />
                      </button>
                    </div>
                  )
                  return visibleEmployees.length <= 60 ? (
                    <AttentionListItem key={emp.botId} active={false} className="bg-transparent p-0 shadow-none hover:bg-transparent dark:hover:bg-transparent">{empRow}</AttentionListItem>
                  ) : empRow
                })
              )}
              {!normalizedQ && filteredEmployees.length > DEFAULT_VISIBLE_EMPLOYEES && (
                <button
                  type="button"
                  onClick={() => setShowAllEmployees((v) => !v)}
                  className="rounded-lg px-2.5 py-1 text-left text-[11.5px] font-medium text-[var(--office-fg-muted)] hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] max-sm:min-h-[40px]"
                >
                  {showAllEmployees ? "收起" : `展开全部 ${filteredEmployees.length} 位员工`}
                </button>
              )}
            </div>
          )}
        </section>
      </div>

      {/* 底区：紧凑 4 项低频货架 + 账户与外观偏好 */}
      <div className="mt-2 shrink-0 border-t border-[var(--office-hairline)] pt-2">
        <div className="flex flex-col gap-0.5" onMouseLeave={() => setHoveredShelfId(null)}>
          {[
            ...OFFICE_SIDEBAR_SHELF_ITEMS,
            { id: "settings" as const, label: "设置", icon: AnimatedSettingsIcon },
          ].map((item) => {
            const Icon = item.icon
            const active = activeView === item.id
            const hovered = hoveredShelfId === item.id && !active
            return (
              <button
                key={item.id}
                type="button"
                onMouseEnter={() => setHoveredShelfId(item.id)}
                onClick={() => onNavigateShelf(item.id)}
                className={cn(
                  "relative isolate flex h-8 w-full items-center gap-2 overflow-visible rounded-[10px] px-2 text-left text-[12.5px] transition-colors max-sm:min-h-[44px]",
                  active
                    ? "font-semibold text-[var(--office-fg)]"
                    : "font-medium text-[var(--office-fg-secondary)] hover:text-[var(--office-fg)]"
                )}
              >
                <OfficeNavMotionPills active={active} hovered={hovered} reducedMotion={shouldReduceMotion} />
                <Icon className="size-3.5 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            )
          })}
        </div>

        <div className="mt-1.5 flex items-center gap-1 pt-1">
          <button
            type="button"
            title={accountDisplayName}
            aria-label={`个人资料：${accountDisplayName}`}
            onClick={() => onNavigateShelf("settings", "account")}
            className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-lg px-2 text-left transition-colors hover:bg-[var(--office-muted)] max-sm:min-h-[44px]"
          >
            <AccountUserAvatar size="sm" />
            <span className="truncate text-[12.5px] font-medium text-[var(--office-fg)]">
              {accountDisplayName}
            </span>
          </button>
          <PreferencesPopover
            soundEnabled={soundEnabled}
            onToggleSound={onToggleSound}
            onOpenAppearance={() => onNavigateShelf("settings", "appearance")}
            side="right"
            align="end"
            sideOffset={10}
            contentClassName={OFFICE_POPOVER_SURFACE_CLASS}
            trigger={
              <button
                type="button"
                aria-label="外观偏好"
                title="外观偏好"
                className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-[var(--office-fg-secondary)] transition-colors hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] max-sm:size-11"
              >
                <AnimatedSlidersIcon className="size-3.5" />
              </button>
            }
          />
        </div>
      </div>
    </nav>
  )
}
