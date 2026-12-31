import * as React from "react"
import {
  ChevronDownIcon,
  FolderIcon,
  FolderOpenIcon,
  MessageSquareIcon,
  XIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { WorkspaceDirectoryPicker } from "@/components/workspace-directory-picker"
import { useI18n } from "@/lib/i18n"
import { cn } from "@/lib/utils"

const MAX_RECENT_WORKSPACES = 6

export function extractWorkspaceLabel(workspace: string): string {
  const trimmed = workspace.trim().replace(/\/+$/, "")
  if (!trimmed) return ""
  return trimmed.split("/").pop() || trimmed
}

/**
 * 发起需求输入舱顶栏无框工作目录触发器 + 向上统一目录浮窗（side="top"）。
 * 整合目录树浏览（WorkspaceDirectoryPicker）、近期 6 条目录快选与空态双捷径。
 */
export function UnifiedLauncherWorkspacePopover({
  open,
  onOpenChange,
  workspace,
  recentWorkspaces,
  disabled,
  invalid,
  onWorkspaceChange,
  onSwitchAssistant,
  onSelectDone,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  workspace: string
  recentWorkspaces: readonly string[]
  disabled?: boolean
  invalid?: boolean
  onWorkspaceChange: (path: string) => void
  onSwitchAssistant?: () => void
  onSelectDone?: () => void
}) {
  const { t } = useI18n()
  const [authorizing, setAuthorizing] = React.useState(false)
  const quickWorkspaces = React.useMemo(
    () => recentWorkspaces.slice(0, MAX_RECENT_WORKSPACES),
    [recentWorkspaces]
  )
  const label = extractWorkspaceLabel(workspace)

  const handleSelectPath = (path: string) => {
    onWorkspaceChange(path)
    onOpenChange(false)
    onSelectDone?.()
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (!authorizing) onOpenChange(next)
      }}
    >
      <PopoverTrigger
        render={
          <button
            type="button"
            disabled={disabled || authorizing}
            aria-label={t("浏览目录")}
            aria-invalid={invalid || undefined}
            title={workspace || t("选择项目工作区目录")}
            className={cn(
              "inline-flex h-7 max-w-[240px] cursor-pointer items-center gap-1.5 rounded-lg px-2 text-xs font-medium transition-colors duration-[var(--rc-motion-micro)] ease-[var(--rc-ease-out)] hover:bg-foreground/[0.06] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 motion-reduce:transition-none dark:hover:bg-white/[0.07]",
              label ? "text-foreground" : "text-muted-foreground",
              invalid && "bg-destructive-soft text-destructive-foreground"
            )}
          />
        }
      >
        {label ? (
          <FolderOpenIcon className="size-3.5 shrink-0 opacity-80" />
        ) : (
          <FolderIcon className="size-3.5 shrink-0 opacity-75" />
        )}
        <span data-i18n-ignore={label ? "true" : undefined} className="min-w-0 truncate">
          {label || t("工作目录")}
        </span>
        <ChevronDownIcon className="size-3 shrink-0 opacity-60" />
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="start"
        sideOffset={10}
        aria-label={t("浏览目录")}
        className="flex w-[min(28rem,calc(100vw-2rem))] flex-col gap-2.5 rounded-[var(--radius-xl)] bg-[var(--surface-l4)] p-3 shadow-[var(--rc-elev-l4)] origin-(--transform-origin)"
      >
        {open && (
          <>
            <WorkspaceDirectoryPicker
              initialPath={workspace}
              onAuthorizingChange={setAuthorizing}
              onSelect={handleSelectPath}
            />

            {workspace.trim() && (
              <div className="flex items-center justify-between gap-2 rounded-lg bg-[var(--surface-well)] px-2.5 py-1.5 text-[11.5px]">
                <span
                  data-i18n-ignore="true"
                  title={workspace}
                  className="min-w-0 flex-1 truncate font-mono text-muted-foreground"
                >
                  {workspace}
                </span>
                <button
                  type="button"
                  aria-label={t("清空工作区路径")}
                  onClick={() => onWorkspaceChange("")}
                  className="inline-flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground"
                >
                  <XIcon className="size-3" />
                </button>
              </div>
            )}

            {quickWorkspaces.length > 0 ? (
              <div className="flex flex-col gap-1.5">
                <span className="px-0.5 text-[11px] font-semibold text-muted-foreground">
                  {t("近期目录")}
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {quickWorkspaces.map((ws) => {
                    const wsName = extractWorkspaceLabel(ws)
                    const active =
                      workspace.trim().replace(/\/+$/, "") === ws.replace(/\/+$/, "")
                    return (
                      <Button
                        key={ws}
                        type="button"
                        size="xs"
                        variant={active ? "secondary" : "ghost"}
                        title={ws}
                        onClick={() => handleSelectPath(ws)}
                        className={cn(!active && "text-muted-foreground")}
                      >
                        <FolderIcon data-icon="inline-start" className="size-3" />
                        <span data-i18n-ignore="true" className="max-w-44 truncate">
                          {wsName}
                        </span>
                      </Button>
                    )
                  })}
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-2 rounded-[10px] bg-[var(--surface-well)] p-2.5 text-xs text-muted-foreground">
                <span>{t("暂无近期目录，可直接浏览选中目录或改用日常助手。")}</span>
                {onSwitchAssistant && (
                  <div className="flex flex-wrap gap-1.5">
                    <Button
                      type="button"
                      size="xs"
                      variant="secondary"
                      onClick={() => {
                        onOpenChange(false)
                        onSwitchAssistant()
                      }}
                    >
                      <MessageSquareIcon data-icon="inline-start" className="size-3" />
                      {t("改用日常助手")}
                    </Button>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </PopoverContent>
    </Popover>
  )
}
