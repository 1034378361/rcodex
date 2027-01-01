import * as React from "react"
import { ChevronRightIcon } from "lucide-react"
import { AccountUserAvatar } from "@/components/account-user-avatar"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { cn } from "@/lib/utils"
import type {
  SettingsNavItemDef,
  SettingsSectionId,
  SettingsShellVariant,
} from "@/components/settings/settings-registry"

export interface SettingsShellMobileNavProps {
  variant: SettingsShellVariant
  showMobileSidebarTrigger: boolean
  systemExpanded: boolean
  onToggleSystemExpanded: () => void
  prefItems: SettingsNavItemDef[]
  capItems: SettingsNavItemDef[]
  sysItems: SettingsNavItemDef[]
  sectionIcons: Record<SettingsSectionId, React.ComponentType<{ className?: string }>>
  sectionSummaries?: Partial<Record<SettingsSectionId, string>>
  hasGatewayUpdate: boolean
  displayName: string
  accountSubtitle: string
  onNavClick: (section: SettingsSectionId) => void
  searchSlot: React.ReactNode
}

/**
 * 移动端（<768px）设置中心 Master 目录页，行高 ≥48px，所有热区 ≥44×44px。
 */
export function SettingsShellMobileNav({
  variant,
  showMobileSidebarTrigger,
  systemExpanded,
  onToggleSystemExpanded,
  prefItems,
  capItems,
  sysItems,
  sectionIcons,
  sectionSummaries,
  hasGatewayUpdate,
  displayName,
  accountSubtitle,
  onNavClick,
  searchSlot,
}: SettingsShellMobileNavProps) {
  const isOffice = variant === "office"

  const renderMobileNavRow = (id: SettingsSectionId, label: string) => {
    const Icon = sectionIcons[id]
    const summary = sectionSummaries?.[id]
    return (
      <button
        key={id}
        type="button"
        onClick={() => onNavClick(id)}
        className={cn(
          "flex min-h-[48px] w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors",
          isOffice
            ? "text-[var(--office-fg)] hover:bg-[var(--office-muted)]"
            : "text-foreground hover:bg-accent/60"
        )}
      >
        <span className="flex min-w-0 items-center gap-3">
          <Icon
            className={cn(
              "size-4 shrink-0",
              isOffice ? "text-[var(--office-fg-secondary)]" : "text-muted-foreground"
            )}
          />
          <span className="truncate text-[14px] font-medium">{label}</span>
        </span>
        <span className="flex shrink-0 items-center gap-2">
          {id === "about" && hasGatewayUpdate && (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--warning-foreground)]">
              <span
                aria-hidden="true"
                className="size-1.5 rounded-full bg-[var(--warning-foreground)]"
              />
              <span>有更新</span>
            </span>
          )}
          {summary && (
            <span
              className={cn(
                "max-w-[110px] truncate text-xs",
                isOffice ? "text-[var(--office-fg-muted)]" : "text-muted-foreground"
              )}
            >
              {summary}
            </span>
          )}
          <ChevronRightIcon
            className={cn(
              "size-4 shrink-0",
              isOffice ? "text-[var(--office-fg-muted)]" : "text-muted-foreground"
            )}
          />
        </span>
      </button>
    )
  }

  const groupCardClass = cn(
    "flex flex-col gap-1 overflow-hidden rounded-2xl p-1.5",
    isOffice
      ? "bg-[var(--office-card)]"
      : "bg-card"
  )

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto md:hidden">
      <div
        className={cn(
          "rc-header-fade sticky top-0 z-20 flex flex-col gap-2.5 px-4 py-3",
          isOffice
            ? "border-[var(--office-hairline)] bg-[var(--office-bg)] [--rc-fade-surface:var(--office-bg)]"
            : "border-border/85 bg-background"
        )}
      >
        <div className="flex items-center gap-2">
          {showMobileSidebarTrigger && <SidebarTrigger className="size-11" />}
          <h1 className="text-base font-semibold">设置</h1>
        </div>
        {searchSlot}
      </div>

      <div className="flex flex-col gap-5 px-4 py-4 pb-8">
        <div className="flex flex-col gap-1.5">
          <span
            className={cn(
              "px-1 text-xs font-medium",
              isOffice ? "text-[var(--office-fg-muted)]" : "text-muted-foreground"
            )}
          >
            偏好设置
          </span>
          <div className={groupCardClass}>
            {prefItems.map((item) => renderMobileNavRow(item.id, item.label))}
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <span
            className={cn(
              "px-1 text-xs font-medium",
              isOffice ? "text-[var(--office-fg-muted)]" : "text-muted-foreground"
            )}
          >
            能力与策略
          </span>
          <div className={groupCardClass}>
            {capItems.map((item) => renderMobileNavRow(item.id, item.label))}
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          {isOffice ? (
            <button
              type="button"
              aria-expanded={systemExpanded}
              onClick={onToggleSystemExpanded}
              className="flex min-h-[44px] w-full items-center justify-between px-1 text-xs font-medium text-[var(--office-fg-muted)]"
            >
              <span>系统与连接</span>
              <ChevronRightIcon
                className={cn(
                  "size-4 transition-transform duration-150",
                  systemExpanded && "rotate-90"
                )}
              />
            </button>
          ) : (
            <span className="px-1 text-xs font-medium text-muted-foreground">
              连接与运维
            </span>
          )}

          {(!isOffice || systemExpanded) && (
            <div className={groupCardClass}>
              {sysItems.map((item) => renderMobileNavRow(item.id, item.label))}
            </div>
          )}
        </div>

        <div className={groupCardClass}>
          {renderMobileNavRow("about", "关于")}
          <button
            type="button"
            onClick={() => onNavClick("account")}
            className={cn(
              "flex min-h-[56px] w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors",
              isOffice ? "hover:bg-[var(--office-muted)]" : "hover:bg-accent/60"
            )}
          >
            <span className="flex min-w-0 items-center gap-3">
              <AccountUserAvatar size="sm" />
              <span className="flex min-w-0 flex-col leading-tight">
                <span className="truncate text-[14px] font-semibold">{displayName}</span>
                <span
                  data-i18n-ignore="true"
                  className={cn(
                    "truncate text-xs",
                    isOffice ? "text-[var(--office-fg-muted)]" : "text-muted-foreground"
                  )}
                >
                  {accountSubtitle}
                </span>
              </span>
            </span>
            <ChevronRightIcon
              className={cn(
                "size-4 shrink-0",
                isOffice ? "text-[var(--office-fg-muted)]" : "text-muted-foreground"
              )}
            />
          </button>
        </div>
      </div>
    </div>
  )
}
