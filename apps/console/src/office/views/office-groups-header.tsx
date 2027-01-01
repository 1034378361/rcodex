import { MenuIcon, Settings2Icon } from "lucide-react"
import { OfficeLocalFolderChip } from "@/office/components/office-local-folder-chip"
import { OfficePreviewToggleButton } from "@/office/components/office-preview-toggle-button"
import type { OfficeLocalFolderItem } from "@/office/local-folders/office-local-folders-api"
import type { OfficeBotGroupPublicItem } from "@/office/office-api"
import { OfficeEmployeeAvatar } from "@/office/office-employee-avatar"
import { inferExpertBadge } from "@/office/office-group-helpers"
import type { OfficeLocalFolderBindingStatus } from "@/office/office-p1-api"
import type { TaskBot } from "@/lib/gateway-api"

export interface OfficeGroupsHeaderProps {
  activeGroup: OfficeBotGroupPublicItem | null
  botById: ReadonlyMap<string, TaskBot>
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
  onOpenSettings: () => void
  onOpenMobileNav?: () => void
}

/**
 * 员工群协作单层 48px 轻顶栏（PRD-34 Phase 1）：
 * - 彻底移除顶栏下拉切群器（切群统一走单左侧栏）；
 * - 展示群名、成员叠层头像、只读目录胶囊、群设置与按需预览「文件 (N)」钮。
 */
export function OfficeGroupsHeader({
  activeGroup,
  botById,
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
  onOpenSettings,
  onOpenMobileNav,
}: OfficeGroupsHeaderProps) {
  const members = activeGroup?.members ?? []
  const shown = members.slice(0, 3)

  return (
    <header className="rc-header-fade flex h-[48px] shrink-0 items-center justify-between gap-2 bg-[var(--office-bg)] px-3 [--rc-fade-surface:var(--office-bg)] sm:px-5">
      <div className="flex min-w-0 items-center gap-2.5">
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

        <h1 className="truncate text-[14px] font-semibold tracking-[-0.015em] text-[var(--office-fg)]">
          {activeGroup?.name || "员工群"}
        </h1>

        {shown.length > 0 && (
          <span className="hidden shrink-0 items-center sm:inline-flex">
            {shown.map((m, idx) => {
              const bot = botById.get(m.botId)
              return (
                <span
                  key={m.botId}
                  style={{ marginLeft: idx === 0 ? 0 : -6, zIndex: shown.length - idx }}
                  title={m.name}
                  className="inline-flex size-5 overflow-hidden rounded-md ring-1 ring-[var(--office-bg)]"
                >
                  <OfficeEmployeeAvatar
                    avatar={bot?.avatar}
                    seed={m.botId}
                    badge={inferExpertBadge(m.name)}
                    small
                    className="size-5 rounded-md"
                  />
                </span>
              )
            })}
            <span className="ml-1.5 text-[11.5px] text-[var(--office-fg-muted)] tabular-nums">
              {members.length} 位
            </span>
          </span>
        )}

        {activeGroup && (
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
        )}
      </div>

      <div className="flex shrink-0 items-center gap-1">
        {activeGroup && (
          <button
            type="button"
            onClick={onOpenSettings}
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-[10px] px-2.5 text-xs font-medium text-[var(--office-fg-secondary)] transition-colors hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] max-sm:min-h-[44px]"
          >
            <Settings2Icon className="size-3.5 shrink-0" />
            <span className="hidden sm:inline">群设置</span>
          </button>
        )}
        {previewEnabled && (
          <OfficePreviewToggleButton
            count={deliverableCount}
            unreadCount={unreadCount}
            expanded={previewExpanded}
            onClick={onTogglePreview}
          />
        )}
      </div>
    </header>
  )
}
