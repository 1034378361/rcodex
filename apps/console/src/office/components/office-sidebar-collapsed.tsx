import { NeedsEntry } from "@/components/global-needs-input"
import * as React from "react"
import {
  ClockIcon,
  PanelLeftIcon,
  PlusIcon,
  UsersIcon,
} from "lucide-react"
import { AnimatedFolderOpenIcon, AnimatedSettingsIcon } from "@/components/ui/motion/animated-icons"
import { cn } from "@/lib/utils"
import { OfficeEmployeeAvatar } from "@/office/office-employee-avatar"
import { inferExpertBadge } from "@/office/office-group-helpers"
import type {
  OfficeTaskEmployeeLedgerItem,
  OfficeTaskGroupLedgerItem,
  OfficeTaskProgressStatus,
} from "@/office/office-p1-api"
import type { OfficeView } from "@/shells/shell-router"

export function GroupStackedAvatars({
  members,
  compact = false,
}: {
  members: OfficeTaskGroupLedgerItem["members"]
  compact?: boolean
}) {
  const shown = members.slice(0, compact ? 2 : 3)
  if (shown.length === 0) {
    return (
      <span
        className={cn(
          "inline-flex shrink-0 items-center justify-center rounded-lg bg-[var(--office-secondary)] text-[11px] font-semibold text-[var(--office-fg-secondary)]",
          compact ? "size-7" : "size-6"
        )}
      >
        群
      </span>
    )
  }
  return (
    <span className={cn("relative inline-flex shrink-0 items-center", compact ? "w-8" : "w-9")}>
      {shown.map((m, idx) => (
        <span
          key={m.botId}
          style={{ marginLeft: idx === 0 ? 0 : -8, zIndex: shown.length - idx }}
          className="inline-flex size-5 overflow-hidden rounded-md ring-1 ring-[var(--office-sidebar)]"
        >
          <OfficeEmployeeAvatar
            avatar={m.avatar}
            seed={m.botId}
            badge={inferExpertBadge(m.name)}
            small
            className="size-5 rounded-md"
          />
        </span>
      ))}
    </span>
  )
}

export const OFFICE_SIDEBAR_SHELF_ITEMS: Array<{
  id: Exclude<OfficeView, "home" | "workspace" | "groups" | "settings">
  label: string
  icon: React.ComponentType<{ className?: string }>
}> = [
  { id: "assets", label: "文件与目录", icon: AnimatedFolderOpenIcon },
  { id: "team", label: "员工管理", icon: UsersIcon },
  { id: "briefings", label: "定时任务", icon: ClockIcon },
]

function formatCompactTime(iso?: string): string {
  if (!iso) return ""
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ""
  const now = new Date()
  if (d.toDateString() === now.toDateString()) {
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`
  }
  const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000)
  if (d.toDateString() === yesterday.toDateString()) return "昨天"
  return `${d.getMonth() + 1}/${d.getDate()}`
}

export function getOfficeStatusDotClass(status: OfficeTaskProgressStatus): string {
  switch (status) {
    case "running":
      return "rc-office-pulse bg-[var(--office-vermilion)]"
    case "waiting":
      return "bg-[var(--warning)]"
    case "unread":
      return "bg-[var(--success)]"
    case "failed":
      return "bg-[var(--destructive-foreground)]"
    default:
      return ""
  }
}

/** 无描边 5 态进度微标（严守 Tag 去框四分法与 WCAG AA 对比度）。 */
export function OfficeLedgerStatusIndicator({
  status,
  unreadCount = 0,
  updatedAt,
  idleText,
}: {
  status: OfficeTaskProgressStatus
  unreadCount?: number
  updatedAt?: string
  idleText?: string
}) {
  if (status === "running") {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-[var(--office-vermilion-text)]">
        <span className="rc-office-pulse size-1.5 rounded-full bg-[var(--office-vermilion)]" />
        <span>处理中</span>
      </span>
    )
  }
  if (status === "waiting") {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-[var(--warning-foreground)]">
        <span className="size-1.5 rounded-full bg-[var(--warning)]" />
        <span>待确认</span>
      </span>
    )
  }
  if (status === "unread") {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-[var(--success)] tabular-nums">
        <span className="size-1.5 rounded-full bg-[var(--success)]" />
        <span>{Math.max(1, unreadCount)} 份</span>
      </span>
    )
  }
  if (status === "failed") {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-[var(--destructive-foreground)]">
        <span className="size-1.5 rounded-full bg-[var(--destructive-foreground)]" />
        <span>中断</span>
      </span>
    )
  }
  const fallback = idleText ?? formatCompactTime(updatedAt)
  if (!fallback) return null
  return (
    <span className="shrink-0 text-[11px] text-[var(--office-fg-muted)] tabular-nums">
      {fallback}
    </span>
  )
}

/**
 * 60px 收折图标轨（1440px 手动收折 / 1024px 展开预览联动自动收折，无宽度过渡动画）。
 */
export function OfficeSidebarCollapsedRail({
  activeView,
  activeBotId,
  activeGroupId,
  groups,
  employees,
  onToggleCollapse,
  onNewTask,
  onSelectGroup,
  onSelectEmployee,
  onNavigateShelf,
}: {
  activeView: OfficeView
  activeBotId: string
  activeGroupId?: string
  groups: OfficeTaskGroupLedgerItem[]
  employees: OfficeTaskEmployeeLedgerItem[]
  onToggleCollapse: () => void
  onNewTask: () => void
  onSelectGroup: (groupId: string) => void
  onSelectEmployee: (botId: string) => void
  onNavigateShelf: (
    view: Exclude<OfficeView, "home" | "workspace" | "groups">,
    section?: "account" | "appearance"
  ) => void
}) {
  return (
    <nav
      aria-label="办公导航"
      className="hidden h-full w-[60px] shrink-0 flex-col items-center border-r border-[var(--office-hairline)] bg-[var(--office-sidebar)] py-3 sm:flex"
    >
      <button
        type="button"
        aria-label="展开导航栏"
        title="展开导航栏"
        onClick={onToggleCollapse}
        className="mb-2 inline-flex size-9 items-center justify-center rounded-[10px] text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)]"
      >
        <PanelLeftIcon className="size-4" />
      </button>

      <button
        type="button"
        aria-label="新建任务"
        title="新建任务"
        onClick={onNewTask}
        className={cn(
          "mb-3 inline-flex size-9 items-center justify-center rounded-[10px] bg-[var(--office-card)] text-[var(--office-fg)] shadow-[var(--office-shadow-card)] hover:bg-[var(--office-card-warm)]",
          activeView === "home" && "ring-1 ring-[var(--office-vermilion-border)]"
        )}
      >
        <PlusIcon className="size-4" />
      </button>

      <NeedsEntry icon />
      <div className="flex min-h-0 w-full flex-1 flex-col items-center gap-1.5 overflow-y-auto px-1">
        {groups.slice(0, 6).map((g) => {
          const active = activeView === "groups" && activeGroupId === g.groupId
          const dotClass = getOfficeStatusDotClass(g.status)
          return (
            <button
              key={g.groupId}
              type="button"
              title={g.title}
              onClick={() => onSelectGroup(g.groupId)}
              className={cn(
                "relative flex size-9 items-center justify-center rounded-[10px] transition-colors",
                active
                  ? "bg-[var(--office-card)] shadow-[var(--office-shadow-card)]"
                  : "hover:bg-[var(--office-muted)]"
              )}
            >
              <span className="text-[11px] font-semibold text-[var(--office-fg-secondary)]">
                {g.title.slice(0, 1)}
              </span>
              {dotClass && (
                <span
                  aria-hidden="true"
                  className={cn(
                    "absolute right-1 bottom-1 size-1.5 rounded-full ring-1 ring-[var(--office-sidebar)]",
                    dotClass
                  )}
                />
              )}
            </button>
          )
        })}

        {groups.length > 0 && employees.length > 0 && (
          <div className="my-1 h-px w-7 bg-[var(--office-hairline-strong)]" aria-hidden="true" />
        )}

        {employees.slice(0, 8).map((emp) => {
          const active = activeView === "workspace" && activeBotId === emp.botId
          const dotClass = getOfficeStatusDotClass(emp.status)
          return (
            <button
              key={emp.botId}
              type="button"
              title={emp.name}
              onClick={() => onSelectEmployee(emp.botId)}
              className={cn(
                "relative flex size-9 items-center justify-center rounded-[10px] transition-colors",
                active
                  ? "bg-[var(--office-card)] shadow-[var(--office-shadow-card)]"
                  : "hover:bg-[var(--office-muted)]"
              )}
            >
              <OfficeEmployeeAvatar
                avatar={emp.avatar}
                seed={emp.botId}
                badge={inferExpertBadge(`${emp.name} ${emp.description}`)}
                small
                className="size-6 rounded-md"
              />
              {dotClass && (
                <span
                  aria-hidden="true"
                  className={cn(
                    "absolute right-0.5 bottom-0.5 size-1.5 rounded-full ring-1 ring-[var(--office-sidebar)]",
                    dotClass
                  )}
                />
              )}
            </button>
          )
        })}
      </div>

      <div className="mt-2 flex flex-col items-center gap-1 border-t border-[var(--office-hairline)] pt-2">
        {OFFICE_SIDEBAR_SHELF_ITEMS.map((item) => {
          const Icon = item.icon
          const active = activeView === item.id
          return (
            <button
              key={item.id}
              type="button"
              title={item.label}
              aria-label={item.label}
              onClick={() => onNavigateShelf(item.id)}
              className={cn(
                "inline-flex size-9 items-center justify-center rounded-[10px] transition-colors",
                active
                  ? "bg-[var(--office-card)] text-[var(--office-fg)] shadow-[var(--office-shadow-card)]"
                  : "text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)]"
              )}
            >
              <Icon className="size-4" />
            </button>
          )
        })}
        <button
          type="button"
          title="设置"
          aria-label="设置"
          onClick={() => onNavigateShelf("settings")}
          className={cn(
            "inline-flex size-9 items-center justify-center rounded-[10px] transition-colors",
            activeView === "settings"
              ? "bg-[var(--office-card)] text-[var(--office-fg)] shadow-[var(--office-shadow-card)]"
              : "text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)]"
          )}
        >
          <AnimatedSettingsIcon className="size-4" />
        </button>
      </div>
    </nav>
  )
}
