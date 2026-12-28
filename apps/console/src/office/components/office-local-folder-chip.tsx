import * as React from "react"
import {
  AlertTriangleIcon,
  CheckIcon,
  FolderIcon,
  FolderPlusIcon,
  UnlinkIcon,
} from "lucide-react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"
import {
  fetchOfficeLocalFolders,
  type OfficeLocalFolderItem,
} from "@/office/local-folders/office-local-folders-api"
import type { OfficeLocalFolderBindingStatus } from "@/office/office-p1-api"

export interface OfficeLocalFolderChipProps {
  folderId?: string
  folderAlias?: string
  status?: OfficeLocalFolderBindingStatus
  compact?: boolean
  labelClassName?: string
  onSelectFolder: (folderId: string | null, folder?: OfficeLocalFolderItem) => void
  onRequestAddFolder: () => void
}

/**
 * 关联本地目录轻量胶囊与选择器（零绝对路径、只读资料袋语义）。
 * - 未绑定：显示「关联本地目录」轻钮；
 * - 已绑定：显示紧凑目录别名胶囊；
 * - 失联（unavailable）：柔和警示态并提供「重新关联 / 解除关联」。
 */
export function OfficeLocalFolderChip({
  folderId,
  folderAlias,
  status = "unbound",
  compact = false,
  labelClassName,
  onSelectFolder,
  onRequestAddFolder,
}: OfficeLocalFolderChipProps) {
  const [open, setOpen] = React.useState(false)
  const [folders, setFolders] = React.useState<OfficeLocalFolderItem[]>([])
  const [loading, setLoading] = React.useState(false)

  React.useEffect(() => {
    if (!open) return
    let alive = true
    setLoading(true)
    void fetchOfficeLocalFolders()
      .then((res) => {
        if (alive) setFolders(res.folders)
      })
      .catch(() => {
        if (alive) setFolders([])
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [open])

  const bound = Boolean(folderId) && status !== "unbound"
  const unavailable = bound && status === "unavailable"
  const label = unavailable
    ? "目录暂不可用"
    : bound
      ? folderAlias || "已关联目录"
      : compact
        ? "目录"
        : "关联本地目录"

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <button
            type="button"
            aria-label={label}
            title={unavailable ? "已关联的本地目录暂时无法访问" : label}
            className={cn(
              "inline-flex h-8 max-w-[180px] shrink-0 items-center justify-center gap-1.5 rounded-[10px] px-2 text-xs font-medium transition-colors max-sm:min-h-[44px] max-sm:min-w-[44px]",
              unavailable
                ? "bg-[var(--warning-soft)] text-[var(--warning-foreground)]"
                : bound
                  ? "bg-[var(--office-muted)] text-[var(--office-fg)] hover:bg-[var(--office-hover)]"
                  : "text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)]"
            )}
          >
            {unavailable ? (
              <AlertTriangleIcon className="size-3.5 shrink-0" />
            ) : (
              <FolderIcon className="size-3.5 shrink-0" />
            )}
            <span className={cn("truncate", labelClassName)}>{label}</span>
          </button>
        }
      />
      <PopoverContent
        side="top"
        align="start"
        sideOffset={8}
        className="w-[260px] rounded-2xl border border-[var(--office-hairline-strong)] bg-[var(--office-card)] p-1.5 text-[var(--office-fg)] shadow-[var(--office-shadow-lift)]"
      >
        <div className="px-2.5 py-1.5 text-[11px] font-medium text-[var(--office-fg-muted)]">
          选择只读参考目录
        </div>
        {unavailable && (
          <div className="mx-1.5 mb-1.5 rounded-lg bg-[var(--warning-soft)] px-2.5 py-2 text-[11.5px] leading-relaxed text-[var(--warning-foreground)]">
            已关联的本地目录暂时无法访问，不影响查看历史记录与已有文件。
          </div>
        )}
        {loading ? (
          <div className="px-2.5 py-3 text-xs text-[var(--office-fg-muted)]">正在读取目录…</div>
        ) : folders.length === 0 ? (
          <div className="px-2.5 py-2 text-xs text-[var(--office-fg-muted)]">暂未添加本地目录</div>
        ) : (
          <div className="max-h-[200px] overflow-y-auto">
            {folders.map((f) => {
              const selected = f.folderId === folderId
              const ok = f.status === "available"
              return (
                <button
                  key={f.folderId}
                  type="button"
                  disabled={!ok}
                  onClick={() => {
                    onSelectFolder(f.folderId, f)
                    setOpen(false)
                  }}
                  className={cn(
                    "flex w-full items-center gap-2 rounded-[10px] px-2.5 py-2 text-left text-xs transition-colors max-sm:min-h-[44px]",
                    selected
                      ? "bg-[var(--office-muted)] font-semibold"
                      : ok
                        ? "hover:bg-[var(--office-muted)]"
                        : "cursor-not-allowed opacity-55"
                  )}
                >
                  <FolderIcon className="size-3.5 shrink-0 text-[var(--office-fg-secondary)]" />
                  <span className="min-w-0 flex-1 truncate">
                    {f.alias}
                    {!ok && <span className="ml-1 text-[11px] text-[var(--warning-foreground)]">不可用</span>}
                  </span>
                  {selected && <CheckIcon className="size-3.5 shrink-0 text-[var(--office-vermilion)]" />}
                </button>
              )
            })}
          </div>
        )}
        <div className="mt-1 border-t border-[var(--office-hairline)] pt-1">
          <button
            type="button"
            onClick={() => {
              setOpen(false)
              onRequestAddFolder()
            }}
            className="flex w-full items-center gap-2 rounded-[10px] px-2.5 py-2 text-left text-xs font-medium text-[var(--office-vermilion-text)] hover:bg-[var(--office-muted)] max-sm:min-h-[44px]"
          >
            <FolderPlusIcon className="size-3.5 shrink-0" />
            <span>{unavailable ? "重新关联目录" : "添加本地目录"}</span>
          </button>
          {bound && (
            <button
              type="button"
              onClick={() => {
                onSelectFolder(null)
                setOpen(false)
              }}
              className="flex w-full items-center gap-2 rounded-[10px] px-2.5 py-2 text-left text-xs text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)] max-sm:min-h-[44px]"
            >
              <UnlinkIcon className="size-3.5 shrink-0" />
              <span>解除关联</span>
            </button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}

/** 分段模式切换微囊（直接做 | 先出计划）。 */
export function OfficeModeSegmentPill({
  planMode,
  onChange,
}: {
  planMode: boolean
  onChange: (nextPlanMode: boolean) => void
}) {
  return (
    <div
      role="group"
      aria-label="执行方式"
      className="inline-flex h-8 shrink-0 items-center rounded-[10px] bg-[var(--office-muted)] p-0.5"
    >
      <button
        type="button"
        aria-pressed={!planMode}
        onClick={() => onChange(false)}
        className={cn(
          "inline-flex h-7 items-center rounded-[8px] px-2 text-[11px] font-medium whitespace-nowrap transition-colors @[500px]/office-composer:px-2.5 @[500px]/office-composer:text-[11.5px] max-sm:min-h-[36px]",
          !planMode
            ? "bg-[var(--office-seg-active)] text-[var(--office-fg)] shadow-2xs"
            : "text-[var(--office-fg-muted)] hover:text-[var(--office-fg)]"
        )}
      >
        直接做
      </button>
      <button
        type="button"
        aria-pressed={planMode}
        onClick={() => onChange(true)}
        className={cn(
          "inline-flex h-7 items-center rounded-[8px] px-2 text-[11px] font-medium whitespace-nowrap transition-colors @[500px]/office-composer:px-2.5 @[500px]/office-composer:text-[11.5px] max-sm:min-h-[36px]",
          planMode
            ? "bg-[var(--office-seg-active)] text-[var(--office-fg)] shadow-2xs"
            : "text-[var(--office-fg-muted)] hover:text-[var(--office-fg)]"
        )}
      >
        先出计划
      </button>
    </div>
  )
}
