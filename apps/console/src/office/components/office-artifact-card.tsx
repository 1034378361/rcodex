import * as React from "react"
import {
  AlertCircleIcon,
  DownloadIcon,
  EyeIcon,
  FolderOutputIcon,
  SparklesIcon,
} from "lucide-react"
import { requestBlob } from "@/lib/gateway-api"
import { cn } from "@/lib/utils"
import {
  DocThumbSvg,
  type OfficeDocThumbType,
} from "@/office/office-artwork"
import {
  formatDeliverableSize,
  OFFICE_ARTIFACT_PREVIEW_MAX_BYTES,
  type MessageDeliverableRef,
} from "@/office/office-p1-api"

function mapCategoryMeta(category: MessageDeliverableRef["category"]): {
  thumbType: OfficeDocThumbType
  label: string
  badgeClass: string
  actionLabel: string
} {
  switch (category) {
    case "ppt":
      return {
        thumbType: "ppt",
        label: "PPT",
        badgeClass: "bg-[var(--office-badge-slides-bg)] text-[var(--office-badge-slides-ink)]",
        actionLabel: "预览与精修",
      }
    case "sheet":
      return {
        thumbType: "sheet",
        label: "表格",
        badgeClass: "bg-[var(--office-badge-finance-bg)] text-[var(--office-badge-finance-ink)]",
        actionLabel: "预览",
      }
    case "image":
      return {
        thumbType: "image",
        label: "图片",
        badgeClass: "bg-[var(--office-badge-visual-bg)] text-[var(--office-badge-visual-ink)]",
        actionLabel: "精修",
      }
    case "pdf":
      return {
        thumbType: "doc",
        label: "PDF",
        badgeClass: "bg-[var(--office-badge-legal-bg)] text-[var(--office-badge-legal-ink)]",
        actionLabel: "预览",
      }
    default:
      return {
        thumbType: "doc",
        label: "文档",
        badgeClass: "bg-[var(--office-badge-legal-bg)] text-[var(--office-badge-legal-ink)]",
        actionLabel: "预览",
      }
  }
}

/**
 * 鉴权缩略图钩子（严格走 requestBlob + ObjectURL 回收，绝不使用裸 <img src>）。
 */
function useAuthedArtifactThumb(artifactId: string, enabled: boolean): string | null {
  const [url, setUrl] = React.useState<string | null>(null)
  React.useEffect(() => {
    if (!enabled || !artifactId) {
      setUrl(null)
      return
    }
    let alive = true
    let objectUrl: string | null = null
    const ac = new AbortController()
    void requestBlob(
      `/office/deliverables/${encodeURIComponent(artifactId)}/thumb`,
      "image/*",
      ac.signal
    )
      .then((blob) => {
        if (!alive || !blob || blob.size === 0) return
        objectUrl = URL.createObjectURL(blob)
        setUrl(objectUrl)
      })
      .catch(() => {
        if (alive) setUrl(null)
      })
    return () => {
      alive = false
      ac.abort()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [artifactId, enabled])
  return url
}

export interface OfficeArtifactCardProps {
  item: MessageDeliverableRef
  active?: boolean
  isNew?: boolean
  previewEnabled?: boolean
  canSaveToFolder?: boolean
  onPreview: (item: MessageDeliverableRef) => void
  onDownload: (item: MessageDeliverableRef) => void
  onSaveToFolder?: (item: MessageDeliverableRef) => void
}

/**
 * 对话内权威结构化成品卡片（PRD-34 Phase 1）。
 * - 四形态呈现（PPT / 表格 / 文档&PDF / 大图直出）；
 * - 激活态朱砂橘配对边框与「预览中」提示；
 * - 超 20 MB 或预览插件关闭态自动降级为仅「直接下载」；
 * - 纯色实体卡无毛玻璃、零裸 <img src>、零研发术语。
 */
export function OfficeArtifactCard({
  item,
  active = false,
  isNew = false,
  previewEnabled = true,
  canSaveToFolder = false,
  onPreview,
  onDownload,
  onSaveToFolder,
}: OfficeArtifactCardProps) {
  const meta = mapCategoryMeta(item.category)
  const oversized = item.sizeBytes > OFFICE_ARTIFACT_PREVIEW_MAX_BYTES
  const canPreview = previewEnabled && !oversized
  const shouldLoadThumb =
    (item.category === "image" || item.category === "ppt") && Boolean(item.thumbReady)
  const thumbObjectUrl = useAuthedArtifactThumb(item.artifactId, shouldLoadThumb)
  const sizeLabel = formatDeliverableSize(item.sizeBytes)
  const extLabel = item.ext ? item.ext.toUpperCase() : meta.label

  const handleCardClick = () => {
    if (canPreview) {
      onPreview(item)
    } else {
      onDownload(item)
    }
  }

  if (item.category === "image") {
    return (
      <div
        className={cn(
          "group flex w-full max-w-[360px] flex-col overflow-hidden rounded-[14px] border bg-[var(--office-card)] shadow-[var(--office-shadow-card)] transition-colors",
          active
            ? "border-[1.5px] border-[var(--office-vermilion-border)]"
            : "border-[var(--office-hairline)] hover:border-[var(--office-hairline-strong)]"
        )}
      >
        <button
          type="button"
          onClick={handleCardClick}
          className="relative flex max-h-[220px] min-h-[120px] w-full items-center justify-center overflow-hidden bg-[var(--office-stage-well)] text-left"
        >
          {thumbObjectUrl ? (
            <img
              src={thumbObjectUrl}
              alt={item.displayTitle}
              className="h-full max-h-[220px] w-full object-cover"
            />
          ) : (
            <DocThumbSvg type="image" />
          )}
          {(active || isNew || item.isPrecisionRevised) && (
            <span className="absolute top-2 right-2 inline-flex items-center gap-1 rounded-full bg-[var(--office-card)] px-2 py-0.5 text-[11px] font-medium text-[var(--office-fg)] shadow-2xs">
              {active && (
                <>
                  <span className="size-1.5 rounded-full bg-[var(--office-vermilion)]" />
                  <span>预览中</span>
                </>
              )}
              {!active && isNew && (
                <>
                  <span className="size-1.5 rounded-full bg-[var(--success)]" />
                  <span>新</span>
                </>
              )}
              {!active && !isNew && item.isPrecisionRevised && (
                <>
                  <SparklesIcon className="size-3 text-[var(--office-vermilion)]" />
                  <span>已精修</span>
                </>
              )}
            </span>
          )}
        </button>

        <div className="flex items-center justify-between gap-2 px-3 py-2.5">
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13px] font-semibold text-[var(--office-fg)]">
              {item.displayTitle}
            </div>
            <div className="mt-0.5 flex items-center gap-1.5 text-[11.5px] text-[var(--office-fg-muted)] tabular-nums">
              <span className={cn("rounded px-1.5 py-0.5 text-[10.5px] font-medium", meta.badgeClass)}>
                {extLabel}
              </span>
              {sizeLabel && <span>{sizeLabel}</span>}
              {oversized && (
                <span className="inline-flex items-center gap-0.5 text-[var(--warning-foreground)]">
                  <AlertCircleIcon className="size-3" />
                  <span>仅支持下载</span>
                </span>
              )}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {canPreview ? (
              <button
                type="button"
                onClick={() => onPreview(item)}
                className="inline-flex h-7 items-center gap-1 rounded-lg bg-[var(--office-muted)] px-2.5 text-[11.5px] font-medium text-[var(--office-fg)] transition-colors hover:bg-[var(--office-hover)] max-sm:min-h-[44px]"
              >
                <EyeIcon className="size-3" />
                <span>{meta.actionLabel}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onDownload(item)}
                className="inline-flex h-7 items-center gap-1 rounded-lg bg-[var(--office-muted)] px-2.5 text-[11.5px] font-medium text-[var(--office-fg)] transition-colors hover:bg-[var(--office-hover)] max-sm:min-h-[44px]"
              >
                <DownloadIcon className="size-3" />
                <span>直接下载</span>
              </button>
            )}
            {canSaveToFolder && onSaveToFolder && (
              <button
                type="button"
                aria-label="存回目录"
                title="存回目录"
                onClick={() => onSaveToFolder(item)}
                className="inline-flex size-7 items-center justify-center rounded-lg text-[var(--office-fg-secondary)] transition-colors hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] max-sm:size-11"
              >
                <FolderOutputIcon className="size-3.5" />
              </button>
            )}
            {canPreview && (
              <button
                type="button"
                aria-label="下载文件"
                title="下载文件"
                onClick={() => onDownload(item)}
                className="inline-flex size-7 items-center justify-center rounded-lg text-[var(--office-fg-secondary)] transition-colors hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] max-sm:size-11"
              >
                <DownloadIcon className="size-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>
    )
  }

  return (
    <div
      className={cn(
        "group relative flex w-full min-w-0 items-center gap-3 rounded-[14px] border bg-[var(--office-card)] p-3 text-left shadow-[var(--office-shadow-card)] transition-colors",
        active
          ? "border-[1.5px] border-[var(--office-vermilion-border)]"
          : "border-[var(--office-hairline)] hover:border-[var(--office-hairline-strong)]"
      )}
    >
      <button
        type="button"
        onClick={handleCardClick}
        className="flex min-w-0 flex-1 items-center gap-3 text-left max-sm:min-h-[44px]"
      >
        <div
          className={cn(
            "relative flex shrink-0 items-center justify-center overflow-hidden rounded-[8px] bg-[var(--office-stage-well)]",
            item.category === "doc" || item.category === "pdf"
              ? "h-[52px] w-[44px]"
              : "h-[44px] w-[60px]"
          )}
        >
          {thumbObjectUrl ? (
            <img
              src={thumbObjectUrl}
              alt={item.displayTitle}
              className="h-full w-full object-cover"
            />
          ) : (
            <DocThumbSvg type={meta.thumbType} />
          )}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="min-w-0 flex-1 truncate text-[13.5px] font-semibold text-[var(--office-fg)]">
              {item.displayTitle}
            </span>
            {active && (
              <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-[var(--office-vermilion-text)]">
                <span className="size-1.5 rounded-full bg-[var(--office-vermilion)]" />
                <span>预览中</span>
              </span>
            )}
            {!active && isNew && (
              <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-[var(--success)]">
                <span className="size-1.5 rounded-full bg-[var(--success)]" />
                <span>新</span>
              </span>
            )}
            {!active && !isNew && item.isPrecisionRevised && (
              <span className="shrink-0 text-[11px] font-medium text-[var(--office-vermilion-text)]">
                已精修
              </span>
            )}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11.5px] text-[var(--office-fg-muted)] tabular-nums">
            <span className={cn("rounded px-1.5 py-0.5 text-[10.5px] font-medium", meta.badgeClass)}>
              {meta.label}
            </span>
            <span>{extLabel}</span>
            <span>·</span>
            <span>v{item.versionNum}</span>
            {sizeLabel && (
              <>
                <span>·</span>
                <span>{sizeLabel}</span>
              </>
            )}
            {oversized && (
              <span className="text-[var(--warning-foreground)]">· 超过 20 MB，请直接下载查看</span>
            )}
          </div>
        </div>
      </button>

      <div className="flex shrink-0 items-center gap-1">
        {canPreview ? (
          <button
            type="button"
            onClick={() => onPreview(item)}
            className="inline-flex h-7 items-center gap-1 rounded-lg bg-[var(--office-muted)] px-2.5 text-[11.5px] font-medium text-[var(--office-fg)] transition-colors hover:bg-[var(--office-hover)] max-sm:min-h-[44px]"
          >
            <span>{meta.actionLabel}</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => onDownload(item)}
            className="inline-flex h-7 items-center gap-1 rounded-lg bg-[var(--office-muted)] px-2.5 text-[11.5px] font-medium text-[var(--office-fg)] transition-colors hover:bg-[var(--office-hover)] max-sm:min-h-[44px]"
          >
            <DownloadIcon className="size-3" />
            <span>直接下载</span>
          </button>
        )}
        {canSaveToFolder && onSaveToFolder && (
          <button
            type="button"
            aria-label="存回目录"
            title="存回目录"
            onClick={() => onSaveToFolder(item)}
            className="inline-flex size-7 items-center justify-center rounded-lg text-[var(--office-fg-secondary)] transition-colors hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] max-sm:size-11"
          >
            <FolderOutputIcon className="size-3.5" />
          </button>
        )}
        {canPreview && (
          <button
            type="button"
            aria-label="下载文件"
            title="下载文件"
            onClick={() => onDownload(item)}
            className="inline-flex size-7 items-center justify-center rounded-lg text-[var(--office-fg-secondary)] transition-colors hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] max-sm:size-11"
          >
            <DownloadIcon className="size-3.5" />
          </button>
        )}
      </div>
    </div>
  )
}

export interface OfficeArtifactCardListProps {
  items: MessageDeliverableRef[]
  truncated?: boolean
  activeArtifactId?: string
  unreadIds?: ReadonlySet<string>
  previewEnabled?: boolean
  canSaveToFolder?: boolean
  onPreview: (item: MessageDeliverableRef) => void
  onDownload: (item: MessageDeliverableRef) => void
  onSaveToFolder?: (item: MessageDeliverableRef) => void
}

/**
 * 消息下成品卡片网格（默认最多展开 4 份，超量一键展开）。
 */
export function OfficeArtifactCardList({
  items,
  truncated = false,
  activeArtifactId,
  unreadIds,
  previewEnabled = true,
  canSaveToFolder = false,
  onPreview,
  onDownload,
  onSaveToFolder,
}: OfficeArtifactCardListProps) {
  const [expanded, setExpanded] = React.useState(false)
  if (items.length === 0) return null

  const visible = expanded ? items : items.slice(0, 4)
  const hiddenCount = items.length - visible.length

  return (
    <div className="mt-2.5 flex w-full flex-col gap-2">
      <div
        className={cn(
          "grid gap-2",
          items.length === 1 ? "max-w-[460px] grid-cols-1" : "max-w-[680px] grid-cols-1 sm:grid-cols-2"
        )}
      >
        {visible.map((item) => (
          <OfficeArtifactCard
            key={item.artifactId}
            item={item}
            active={activeArtifactId === item.artifactId}
            isNew={unreadIds?.has(item.artifactId)}
            previewEnabled={previewEnabled}
            canSaveToFolder={canSaveToFolder}
            onPreview={onPreview}
            onDownload={onDownload}
            onSaveToFolder={onSaveToFolder}
          />
        ))}
      </div>
      {(hiddenCount > 0 || (truncated && expanded)) && (
        <div className="flex items-center gap-2 text-[11.5px] text-[var(--office-fg-muted)]">
          {hiddenCount > 0 && (
            <button
              type="button"
              onClick={() => setExpanded(true)}
              className="font-medium text-[var(--office-vermilion-text)] hover:underline max-sm:min-h-[44px]"
            >
              查看全部 {items.length} 份成品
            </button>
          )}
          {truncated && expanded && <span>仅显示本轮前 10 份成品，其余请在「文件与目录」查看</span>}
        </div>
      )}
    </div>
  )
}
