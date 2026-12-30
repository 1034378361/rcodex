import * as React from "react"
import {
  CheckIcon,
  ChevronDownIcon,
  DownloadIcon,
  EyeIcon,
  FolderOutputIcon,
  StarIcon,
} from "lucide-react"
import type { OfficeTagCount } from "@/office/office-api"
import { DocThumbSvg, type OfficeDocThumbType } from "@/office/office-artwork"
import type { OfficeDeliverableHandoffPayload } from "@/office/office-handoff-types"
import {
  OfficeDeliverableFlowMenu,
  OfficeTagEditorPopover,
} from "@/office/office-handoff-widgets"
import type { OfficeDeliverableVersion } from "@/office/office-sprint2-api"
import { cn } from "@/lib/utils"

export interface OfficeAssetItem {
  id: string
  groupId: string
  versionNum?: number
  versionCount?: number
  title: string
  ext?: string
  sizeBytes?: number
  type: OfficeDocThumbType
  version: string
  ownerName?: string
  timeGroup: string
  sizeLabel: string
  meta: string
  starred: boolean
  projectTags: string[]
}

export function AssetImageCard({
  item,
  thumb,
  selectMode,
  selected,
  selectionDisabled,
  onToggleSelect,
  onOpenPreview,
}: {
  item: OfficeAssetItem
  thumb: React.ReactNode
  selectMode: boolean
  selected: boolean
  selectionDisabled: boolean
  onToggleSelect: (id: string) => void
  onOpenPreview: (item: OfficeAssetItem) => void
}) {
  return (
    <div
      className={cn(
        "office-card-surface group relative flex flex-col overflow-hidden rounded-2xl text-left transition-[box-shadow,background-color,transform] duration-[160ms] ease-[var(--rc-ease-out)] hover:-translate-y-0.5 hover:shadow-[var(--rc-elev-l2-hover)] motion-reduce:transition-none",
        selected && "ring-2 ring-[var(--office-primary)]"
      )}
    >
      <button
        type="button"
        role="checkbox"
        aria-checked={selected}
        aria-label={`选择 ${item.title}`}
        disabled={selectionDisabled && !selected}
        onClick={(e) => {
          e.stopPropagation()
          onToggleSelect(item.id)
        }}
        className={cn(
          "absolute top-2 left-2 z-10 inline-flex size-7 items-center justify-center rounded-lg bg-[var(--office-card)]/95 shadow-xs transition-opacity max-sm:size-11",
          selectMode
            ? "opacity-100"
            : "hidden opacity-0 sm:inline-flex sm:group-hover:opacity-100 sm:focus-visible:opacity-100",
          selectionDisabled && !selected && "opacity-40"
        )}
      >
        <span
          className={cn(
            "inline-flex size-[18px] items-center justify-center rounded-md border",
            selected
              ? "border-[var(--office-primary)] bg-[var(--office-primary)] text-[var(--office-primary-fg)]"
              : "border-[var(--office-hairline-strong)] bg-[var(--office-card)]"
          )}
        >
          {selected && <CheckIcon className="size-3 stroke-[2.5]" />}
        </span>
      </button>
      <button
        type="button"
        onClick={() => (selectMode ? onToggleSelect(item.id) : onOpenPreview(item))}
        className="flex flex-col text-left"
      >
        {thumb}
        <div className="p-3">
          <div className="truncate text-[13px] font-semibold">{item.title}</div>
          <div className="mt-1 truncate text-[12px] text-[var(--office-fg-muted)] tabular-nums">
            {item.ownerName ? `${item.ownerName} · ` : ""}
            {item.timeGroup}
            {item.sizeLabel ? ` · ${item.sizeLabel}` : ""}
          </div>
        </div>
      </button>
    </div>
  )
}

export function AssetListRow({
  item,
  expanded,
  versionRows,
  availableTags,
  selectMode,
  selected,
  selectionDisabled,
  onToggleSelect,
  onOpenPreview,
  onOpenVersionPreview,
  onUpdateTags,
  onToggleVersions,
  onSaveToLocal,
  onDownload,
  onDownloadVersion,
  onToggleStar,
  onHandoff,
  onOpenChannelSettings,
}: {
  item: OfficeAssetItem
  expanded: boolean
  versionRows: OfficeDeliverableVersion[]
  availableTags: OfficeTagCount[]
  selectMode: boolean
  selected: boolean
  selectionDisabled: boolean
  onToggleSelect: (id: string) => void
  onOpenPreview: (item: OfficeAssetItem) => void
  onOpenVersionPreview: (item: OfficeAssetItem, ver: OfficeDeliverableVersion, vLabel: string) => void
  onUpdateTags: (artifactId: string, nextTags: string[]) => Promise<void>
  onToggleVersions: (item: OfficeAssetItem) => void
  onSaveToLocal: (item: OfficeAssetItem) => void
  onDownload: (id: string, title: string, ext?: string) => void
  onDownloadVersion: (id: string, title: string, ext?: string) => void
  onToggleStar: (item: OfficeAssetItem) => void
  onHandoff?: (payload: OfficeDeliverableHandoffPayload) => void
  onOpenChannelSettings?: () => void
}) {
  return (
    <div className={cn(selected && "bg-[var(--office-vermilion-soft)]/50")}>
      <div className="group flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <button
            type="button"
            role="checkbox"
            aria-checked={selected}
            aria-label={`选择 ${item.title}`}
            disabled={selectionDisabled && !selected}
            onClick={() => onToggleSelect(item.id)}
            className={cn(
              "inline-flex size-6 shrink-0 items-center justify-center rounded-md transition-opacity max-sm:size-11",
              selectMode
                ? "opacity-100"
                : "hidden opacity-0 sm:inline-flex sm:group-hover:opacity-100 sm:focus-visible:opacity-100",
              selectionDisabled && !selected && "opacity-35"
            )}
          >
            <span
              className={cn(
                "inline-flex size-[18px] items-center justify-center rounded-md border transition-colors",
                selected
                  ? "border-[var(--office-primary)] bg-[var(--office-primary)] text-[var(--office-primary-fg)]"
                  : "border-[var(--office-hairline-strong)] bg-[var(--office-card)]"
              )}
            >
              {selected && <CheckIcon className="size-3 stroke-[2.5]" />}
            </span>
          </button>

          <button
            type="button"
            onClick={() => (selectMode ? onToggleSelect(item.id) : onOpenPreview(item))}
            className="inline-flex shrink-0 items-center justify-center max-sm:min-h-[44px] max-sm:min-w-[44px]"
          >
            <DocThumbSvg type={item.type} small />
          </button>
          <div className="min-w-0 flex-1">
            <button
              type="button"
              onClick={() => (selectMode ? onToggleSelect(item.id) : onOpenPreview(item))}
              className="block max-w-full truncate text-left text-[14px] font-medium text-[var(--office-fg)] hover:underline max-sm:flex max-sm:min-h-[44px] max-sm:items-center"
            >
              {item.title}
            </button>
            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[12px] text-[var(--office-fg-muted)] tabular-nums">
              {!selectMode && (
                <button
                  type="button"
                  onClick={() => onToggleVersions(item)}
                  className="inline-flex items-center gap-0.5 rounded-md font-mono text-[11px] text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)] sm:hidden"
                >
                  <span>{item.version}</span>
                  <ChevronDownIcon className="size-3" />
                </button>
              )}
              {!selectMode && <span className="sm:hidden">·</span>}
              {item.ownerName && (
                <>
                  <span className="font-medium text-[var(--office-fg-secondary)]">
                    {item.ownerName}
                  </span>
                  <span>·</span>
                </>
              )}
              <span>{item.timeGroup}</span>
              <span>·</span>
              <span>{item.sizeLabel || item.meta}</span>
              {item.projectTags.slice(0, 3).map((tag) => (
                <span
                  key={tag}
                  className="inline-flex items-center rounded-full bg-[var(--office-muted)] px-2 py-0.5 text-[11px] font-medium text-[var(--office-fg-secondary)]"
                >
                  <span className="mr-0.5 opacity-60">#</span>
                  {tag}
                </span>
              ))}
              {item.projectTags.length > 3 && (
                <span className="text-[11px] text-[var(--office-fg-muted)] tabular-nums">
                  +{item.projectTags.length - 3}
                </span>
              )}
              {!selectMode && (
                <span className="hidden sm:inline-flex">
                  <OfficeTagEditorPopover
                    tags={item.projectTags}
                    availableTags={availableTags}
                    onChangeTags={(next) => onUpdateTags(item.id, next)}
                  />
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-between gap-1.5 sm:justify-end">
          {!selectMode && (
            <button
              type="button"
              onClick={() => onToggleVersions(item)}
              className="hidden h-8 items-center gap-1 rounded-[10px] px-2 text-xs text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)] tabular-nums sm:inline-flex"
            >
              <span className="font-mono">{item.version}</span>
              <ChevronDownIcon className="size-3.5" />
            </button>
          )}
          <div
            className={cn(
              "flex w-full items-center justify-between gap-1.5 transition-opacity sm:w-auto sm:justify-end",
              selectMode
                ? "opacity-100"
                : "sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100"
            )}
          >
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => onOpenPreview(item)}
                className="inline-flex h-8 items-center gap-1 rounded-[10px] bg-[var(--office-secondary)] px-3 text-xs font-medium text-[var(--office-fg)] hover:bg-[var(--office-hover)] max-sm:min-h-[44px]"
              >
                <EyeIcon className="size-3.5" />
                <span>预览</span>
              </button>
              {!selectMode && onHandoff && (
                <OfficeDeliverableFlowMenu
                  artifactId={item.id}
                  title={item.title}
                  ext={item.ext}
                  sizeBytes={item.sizeBytes}
                  onHandoff={onHandoff}
                  onOpenChannelSettings={onOpenChannelSettings}
                />
              )}
            </div>
            {!selectMode && (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  aria-label={`保存到本地 ${item.title}`}
                  title="保存到本地文件夹"
                  onClick={() => onSaveToLocal(item)}
                  className="inline-flex size-8 items-center justify-center rounded-[10px] text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)] max-sm:size-11"
                >
                  <FolderOutputIcon className="size-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onDownload(item.id, item.title, item.ext)}
                  aria-label={`下载 ${item.title}`}
                  className="inline-flex size-8 items-center justify-center rounded-[10px] text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)] max-sm:size-11"
                >
                  <DownloadIcon className="size-3.5" />
                </button>
                <button
                  type="button"
                  aria-label={item.starred ? "取消星标" : "设为星标"}
                  onClick={() => onToggleStar(item)}
                  className={cn(
                    "inline-flex size-8 items-center justify-center rounded-[10px] hover:bg-[var(--office-muted)] max-sm:size-11",
                    item.starred
                      ? "text-[var(--warning-foreground)]"
                      : "text-[var(--office-fg-muted)]"
                  )}
                >
                  <StarIcon className={cn("size-4", item.starred && "fill-current")} />
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
      {expanded && !selectMode && (
        <div className="space-y-1.5 border-t border-[var(--office-hairline)] bg-[var(--office-muted)] px-4 py-2.5 pl-14 text-xs text-[var(--office-fg-secondary)]">
          {versionRows.length === 0 ? (
            <div className="text-[var(--office-fg-muted)]">当前仅保留最新版本</div>
          ) : (
            versionRows.map((ver) => {
              const vLabel = ver.versionLabel || `v${ver.versionNum}`
              return (
                <div
                  key={ver.artifactId}
                  className="flex flex-wrap items-center justify-between gap-2"
                >
                  <span className="min-w-0 truncate">
                    <strong className="font-mono">{vLabel}</strong> ·{" "}
                    {ver.snippetPreview || "历史版本"}
                  </span>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="text-[var(--office-fg-muted)] tabular-nums">
                      {ver.updatedAt?.slice(0, 16).replace("T", " ") ?? ""}
                    </span>
                    <button
                      type="button"
                      onClick={() => onOpenVersionPreview(item, ver, vLabel)}
                      className="rounded px-1.5 py-0.5 font-medium text-[var(--office-fg)] hover:bg-[var(--office-hover)] max-sm:min-h-[44px]"
                    >
                      预览
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onDownloadVersion(ver.artifactId, `${item.title}-${vLabel}`, item.ext)
                      }
                      className="rounded px-1.5 py-0.5 text-[var(--office-fg-secondary)] hover:bg-[var(--office-hover)] max-sm:min-h-[44px]"
                    >
                      下载
                    </button>
                  </div>
                </div>
              )
            })
          )}
        </div>
      )}
    </div>
  )
}
