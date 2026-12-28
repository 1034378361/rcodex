import { NeedsEntry } from "@/components/global-needs-input"
import { CoinsIcon, MenuIcon } from "lucide-react"
import { QuotaPopover } from "@/components/quota-popover"
import { StatusPopover } from "@/components/status-popover"
import { cn } from "@/lib/utils"
import type { OfficeView } from "@/shells/shell-router"

const OFFICE_POPOVER_SURFACE_CLASS =
  "rounded-2xl border border-[var(--office-hairline-strong)] bg-[var(--office-card)] text-[var(--office-fg)] shadow-[var(--office-shadow-lift)]"

const VIEW_TITLES: Record<OfficeView, string> = {
  home: "新任务",
  workspace: "对话",
  groups: "员工群",
  team: "员工管理",
  assets: "文件与目录",
  briefings: "定时任务",
  settings: "设置",
}

/**
 * 办公壳单层 48px 轻顶栏（仅用于 home / assets / team / briefings / settings；
 * 对话与员工群自带专属单层 48px 顶栏，严禁双顶栏套娃）。
 */
export function OfficeShellHeader({
  activeView,
  dateLabel,
  pendingApprovalsCount,
  gatewayVersion,
  onOpenMobileNav,
  onOpenApprovals,
}: {
  activeView: OfficeView
  dateLabel: string
  pendingApprovalsCount: number
  gatewayVersion?: string
  onOpenMobileNav: () => void
  onOpenApprovals: () => void
}) {
  return (
    <header
      className={cn(
        "relative z-10 flex h-[48px] shrink-0 items-center justify-between gap-3 px-3 sm:px-6",
        activeView !== "home" && "border-b border-[var(--office-hairline)]"
      )}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <button
          type="button"
          aria-label="打开办公菜单"
          onClick={onOpenMobileNav}
          className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-[var(--office-fg-secondary)] hover:bg-[var(--office-secondary)] sm:hidden"
        >
          <MenuIcon className="size-5" />
        </button>
        {activeView !== "home" && (
          <h1 className="truncate text-[14px] font-semibold tracking-[-0.015em]">
            {VIEW_TITLES[activeView]}
          </h1>
        )}
        {activeView === "home" && (
          <span className="hidden items-center gap-2 text-xs text-[var(--office-fg-muted)] sm:inline-flex">
            <span
              aria-hidden="true"
              className="rc-office-pulse size-1.5 shrink-0 rounded-full bg-[var(--office-vermilion)]"
            />
            <span>{dateLabel}</span>
          </span>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-1">
        <NeedsEntry compact />
        {pendingApprovalsCount > 0 && (
          <button
            type="button"
            onClick={onOpenApprovals}
            className="inline-flex h-7 items-center gap-1.5 rounded-full bg-[var(--warning-soft)] px-2.5 text-xs font-medium text-[var(--warning-foreground)] tabular-nums max-sm:min-h-[44px]"
          >
            <span>待确认 {pendingApprovalsCount}</span>
          </button>
        )}
        <QuotaPopover
          side="bottom"
          align="end"
          sideOffset={8}
          contentClassName={OFFICE_POPOVER_SURFACE_CLASS}
          trigger={
            <button
              type="button"
              aria-label="模型额度"
              className="inline-flex h-8 items-center gap-1.5 rounded-[10px] px-2.5 text-xs font-medium text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] max-sm:size-11 max-sm:justify-center max-sm:px-0"
            >
              <CoinsIcon className="size-3.5 shrink-0 max-sm:size-4" />
              <span className="hidden sm:inline">额度</span>
            </button>
          }
        />
        <StatusPopover
          gatewayVersion={gatewayVersion}
          side="bottom"
          align="end"
          sideOffset={8}
          contentClassName={OFFICE_POPOVER_SURFACE_CLASS}
          trigger={
            <button
              type="button"
              aria-label="系统状态：已连接"
              className="inline-flex h-8 items-center gap-1.5 rounded-[10px] px-2.5 text-xs font-medium text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] max-sm:size-11 max-sm:justify-center max-sm:px-0"
            >
              <span className="size-1.5 rounded-full bg-[var(--success)] max-sm:size-2" />
              <span className="hidden sm:inline">已连接</span>
            </button>
          }
        />
      </div>
    </header>
  )
}
