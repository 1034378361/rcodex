import { MoreHorizontalIcon, MenuIcon, RotateCcwIcon, UserRoundCogIcon } from "lucide-react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import type { TaskBot } from "@/lib/gateway-api"
import { OfficeLocalFolderChip } from "@/office/components/office-local-folder-chip"
import { OfficePreviewToggleButton } from "@/office/components/office-preview-toggle-button"
import type { OfficeLocalFolderItem } from "@/office/local-folders/office-local-folders-api"
import { OfficeEmployeeAvatar } from "@/office/office-employee-avatar"
import { inferExpertBadge } from "@/office/office-group-helpers"
import type { OfficeLocalFolderBindingStatus } from "@/office/office-p1-api"

export interface OfficeTaskHeaderProps {
  activeBot: TaskBot | null
  running: boolean
  deliverableCount: number
  unreadCount: number
  previewEnabled: boolean
  previewExpanded: boolean
  localFolderId?: string
  localFolderAlias?: string
  localFolderStatus?: OfficeLocalFolderBindingStatus
  onTogglePreview: () => void
  onSelectLocalFolder: (folderId: string | null, folder?: OfficeLocalFolderItem) => void
  onRequestAddLocalFolder: () => void
  onOpenMobileNav?: () => void
  onOpenTeam?: (botId?: string) => void
  onRequestNewTopic: () => void
}

/**
 * 1v1 对话单层 48px 轻顶栏（PRD-34 Phase 1）：
 * - 彻底移除顶栏下拉切员工；
 * - 旧「新开话题（清空）」收进 ··· 更多菜单并保留二次确认。
 */
export function OfficeTaskHeader({
  activeBot,
  running,
  deliverableCount,
  unreadCount,
  previewEnabled,
  previewExpanded,
  localFolderId,
  localFolderAlias,
  localFolderStatus = "unbound",
  onTogglePreview,
  onSelectLocalFolder,
  onRequestAddLocalFolder,
  onOpenMobileNav,
  onOpenTeam,
  onRequestNewTopic,
}: OfficeTaskHeaderProps) {
  return (
    <header className="rc-header-fade flex h-[48px] shrink-0 items-center justify-between gap-2 bg-[var(--office-bg)] px-3 [--rc-fade-surface:var(--office-bg)] sm:px-5">
      <div className="flex min-w-0 items-center gap-2">
        {onOpenMobileNav && (
          <button
            type="button"
            aria-label="打开办公菜单"
            onClick={onOpenMobileNav}
            className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)] sm:hidden"
          >
            <MenuIcon className="size-5" />
          </button>
        )}

        {activeBot && (
          <OfficeEmployeeAvatar
            avatar={activeBot.avatar}
            seed={activeBot.id}
            badge={inferExpertBadge(`${activeBot.name} ${activeBot.description ?? ""}`)}
            small
            className="size-6 rounded-md"
          />
        )}
        <h1 className="truncate text-[14px] font-semibold tracking-[-0.015em] text-[var(--office-fg)]">
          {activeBot?.name || "对话"}
        </h1>
        {running && (
          <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-[var(--office-vermilion-text)]">
            <span className="rc-office-pulse size-1.5 rounded-full bg-[var(--office-vermilion)]" />
            <span>处理中</span>
          </span>
        )}
        <div className="hidden min-w-0 md:flex">
          <OfficeLocalFolderChip
            compact
            folderId={localFolderId}
            folderAlias={localFolderAlias}
            status={localFolderStatus}
            onSelectFolder={onSelectLocalFolder}
            onRequestAddFolder={onRequestAddLocalFolder}
          />
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1">
        {previewEnabled && (
          <OfficePreviewToggleButton
            count={deliverableCount}
            unreadCount={unreadCount}
            expanded={previewExpanded}
            onClick={onTogglePreview}
          />
        )}

        <Popover>
          <PopoverTrigger
            render={
              <button
                type="button"
                aria-label="更多操作"
                title="更多操作"
                className="inline-flex size-8 items-center justify-center rounded-[10px] text-[var(--office-fg-secondary)] transition-colors hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] max-sm:size-11"
              >
                <MoreHorizontalIcon className="size-4" />
              </button>
            }
          />
          <PopoverContent
            side="bottom"
            align="end"
            sideOffset={6}
            className="w-[180px] rounded-2xl border border-[var(--office-hairline-strong)] bg-[var(--office-card)] p-1.5 text-[var(--office-fg)] shadow-[var(--office-shadow-lift)]"
          >
            {activeBot && onOpenTeam && (
              <button
                type="button"
                onClick={() => onOpenTeam(activeBot.id)}
                className="flex w-full items-center gap-2 rounded-[10px] px-2.5 py-2 text-left text-xs hover:bg-[var(--office-muted)] max-sm:min-h-[44px]"
              >
                <UserRoundCogIcon className="size-3.5 text-[var(--office-fg-secondary)]" />
                <span>员工资料</span>
              </button>
            )}
            <button
              type="button"
              onClick={onRequestNewTopic}
              className="flex w-full items-center gap-2 rounded-[10px] px-2.5 py-2 text-left text-xs hover:bg-[var(--office-muted)] max-sm:min-h-[44px]"
            >
              <RotateCcwIcon className="size-3.5 text-[var(--office-fg-secondary)]" />
              <span>新开话题（清空）</span>
            </button>
          </PopoverContent>
        </Popover>
      </div>
    </header>
  )
}
