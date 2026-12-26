import * as React from "react"
import {
  CornerUpLeftIcon,
  DownloadIcon,
  FileIcon,
  FileTextIcon,
  FolderOpenIcon,
  GlobeIcon,
  ImageIcon,
  ImageOffIcon,
  PresentationIcon,
  SearchIcon,
  TableIcon,
  XIcon,
} from "lucide-react"
import { Empty, EmptyContent, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { gatewayApi } from "@/lib/gateway-api"
import { fetchOfficePreviewImageBlob } from "@/office/office-sprint2-api"
import { cn } from "@/lib/utils"
import type {
  CuratedGroupFileCategory,
  CuratedGroupFileCounts,
  CuratedGroupFileItem,
} from "@/lib/botgroup-curated-files-api"
import {
  buildCuratedFileMetaParts,
  CURATED_CATEGORY_OPTIONS,
  formatCuratedFileSize,
  formatCuratedFileTime,
  groupCuratedFilesByTime,
} from "@/components/plugins/botgroup-curated-files-helpers"

/** 统一无框软底文件类型图标（遵循 UI 规范 1.2 Token 映射）。 */
export function CuratedFileTypeIcon({
  category,
  size = "md",
}: {
  category: CuratedGroupFileItem["category"]
  size?: "sm" | "md"
}) {
  const iconCls = size === "sm" ? "size-3.5" : "size-[17px]"
  const boxCls = size === "sm" ? "size-6 rounded-[6px]" : "size-9 rounded-[10px]"

  switch (category) {
    case "image":
      return (
        <span
          className={cn(
            "grid shrink-0 place-items-center bg-[var(--office-badge-visual-bg,var(--warning-soft))] text-[var(--office-badge-visual-ink,var(--warning-foreground))]",
            boxCls
          )}
        >
          <ImageIcon className={iconCls} />
        </span>
      )
    case "ppt":
      return (
        <span
          className={cn(
            "grid shrink-0 place-items-center bg-[var(--office-badge-slides-bg,var(--destructive-soft))] text-[var(--office-badge-slides-ink,var(--destructive-foreground))]",
            boxCls
          )}
        >
          <PresentationIcon className={iconCls} />
        </span>
      )
    case "doc":
      return (
        <span
          className={cn(
            "grid shrink-0 place-items-center bg-[var(--office-badge-legal-bg,var(--info-soft))] text-[var(--office-badge-legal-ink,var(--info-foreground))]",
            boxCls
          )}
        >
          <FileTextIcon className={iconCls} />
        </span>
      )
    case "sheet":
      return (
        <span
          className={cn(
            "grid shrink-0 place-items-center bg-[var(--office-badge-finance-bg,var(--success-soft))] text-[var(--office-badge-finance-ink,var(--success-foreground))]",
            boxCls
          )}
        >
          <TableIcon className={iconCls} />
        </span>
      )
    case "web":
      return (
        <span
          className={cn(
            "grid shrink-0 place-items-center bg-[var(--office-badge-briefing-bg,var(--office-muted,var(--muted)))] text-[var(--office-badge-briefing-ink,var(--office-fg-secondary,var(--muted-foreground)))]",
            boxCls
          )}
        >
          <GlobeIcon className={iconCls} />
        </span>
      )
    default:
      return (
        <span
          className={cn(
            "grid shrink-0 place-items-center bg-[var(--office-muted,var(--muted))] text-[var(--office-fg-secondary,var(--muted-foreground))]",
            boxCls
          )}
        >
          <FileIcon className={iconCls} />
        </span>
      )
  }
}

/** 图片相册流式鉴权缩略图卡片（直走 GET 流式拉取，绝不触发 ensure-deliverable，卸载即释放 URL）。 */
function CuratedImageGridCard({
  groupId,
  item,
  onSelect,
}: {
  groupId: string
  item: CuratedGroupFileItem
  onSelect: (item: CuratedGroupFileItem) => void
}) {
  const [thumbUrl, setThumbUrl] = React.useState("")
  const [loading, setLoading] = React.useState(true)
  const [failed, setFailed] = React.useState(false)

  React.useEffect(() => {
    const controller = new AbortController()
    let objectUrl = ""
    setLoading(true)
    setFailed(false)

    const loadBlob = async (): Promise<Blob> => {
      if (item.scope && item.relativePath) {
        return gatewayApi.downloadBotGroupFile(groupId, item.scope, item.relativePath, {
          inline: true,
          signal: controller.signal,
        })
      }
      if (item.artifactId) {
        return fetchOfficePreviewImageBlob(item.artifactId, "thumb", controller.signal)
      }
      throw new Error("missing source")
    }

    void loadBlob()
      .then((blob) => {
        if (controller.signal.aborted) return
        objectUrl = URL.createObjectURL(blob)
        setThumbUrl(objectUrl)
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true)
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })

    return () => {
      controller.abort()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [groupId, item.artifactId, item.relativePath, item.scope])

  const meta = [formatCuratedFileSize(item.sizeBytes), formatCuratedFileTime(item.updatedAt)]
    .filter(Boolean)
    .join(" · ")

  return (
    <button
      type="button"
      onClick={() => onSelect(item)}
      className="group/img flex flex-col overflow-hidden rounded-xl bg-[var(--office-card,var(--card))] text-left shadow-[var(--office-shadow-card,var(--surface-shadow))] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
    >
      <div className="relative aspect-[4/3] w-full overflow-hidden bg-[var(--office-stage-well,var(--muted))]">
        {loading ? (
          <div className="rc-office-skel size-full bg-[var(--office-muted,var(--muted))]" />
        ) : failed || !thumbUrl ? (
          <div className="grid size-full place-items-center text-[var(--office-fg-muted,var(--muted-foreground))]">
            <ImageOffIcon className="size-5" />
          </div>
        ) : (
          <img
            src={thumbUrl}
            alt={item.fileName}
            loading="lazy"
            className="size-full object-cover transition-transform duration-200 group-hover/img:scale-[1.02] motion-reduce:transform-none"
          />
        )}

        {item.versionLabel && (
          <span className="pointer-events-none absolute top-1.5 left-1.5 rounded-md bg-[var(--office-card,var(--card))] px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-[var(--office-fg,var(--foreground))] shadow-xs">
            {item.versionLabel}
          </span>
        )}

        <span className="pointer-events-none absolute top-1.5 right-1.5 rounded-full bg-[var(--office-card,var(--card))] px-2.5 py-1 text-[11px] font-semibold text-[var(--office-fg,var(--foreground))] opacity-0 shadow-sm transition-opacity group-hover/img:opacity-100 group-focus-visible/img:opacity-100">
          预览与修改
        </span>
      </div>

      <div className="flex flex-col gap-0.5 px-2.5 py-2">
        <span className="truncate text-[12.5px] font-medium text-[var(--office-fg,var(--foreground))]">
          {item.fileName}
        </span>
        {meta && (
          <span className="truncate font-mono text-[11px] text-[var(--office-fg-muted,var(--muted-foreground))] tabular-nums">
            {meta}
          </span>
        )}
      </div>
    </button>
  )
}

export interface BotGroupCuratedFileListProps {
  groupId: string
  items: CuratedGroupFileItem[]
  counts: CuratedGroupFileCounts
  loading: boolean
  error: string | null
  category: CuratedGroupFileCategory
  query: string
  hasMore: boolean
  loadingMore: boolean
  hasWorkspace: boolean
  onCategoryChange: (next: CuratedGroupFileCategory) => void
  onQueryChange: (next: string) => void
  onClearFilters: () => void
  onRefresh: () => void
  onLoadMore: () => void
  onOpenTree: () => void
  onSelectFile: (item: CuratedGroupFileItem) => void
  onQuoteFile: (item: CuratedGroupFileItem) => void
  onDownloadFile: (item: CuratedGroupFileItem) => void
}

/**
 * 群文件「自动整理」列表与图片相册网格视图。
 * 遵循 Console V3 无边线色阶分层、零废话文案与 375px ≥44px 热区红线。
 */
export function BotGroupCuratedFileList({
  groupId,
  items,
  counts,
  loading,
  error,
  category,
  query,
  hasMore,
  loadingMore,
  hasWorkspace,
  onCategoryChange,
  onQueryChange,
  onClearFilters,
  onRefresh,
  onLoadMore,
  onOpenTree,
  onSelectFile,
  onQuoteFile,
  onDownloadFile,
}: BotGroupCuratedFileListProps) {
  const buckets = React.useMemo(() => groupCuratedFilesByTime(items), [items])
  const isImageGrid = category === "image"
  const hasFilter = category !== "all" || query.trim().length > 0

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* 顶部检索与分类筛选栏 */}
      <div className="flex shrink-0 flex-col gap-2.5 border-b border-[var(--office-hairline,var(--border))] bg-[var(--office-bg,var(--background))] px-4 py-3 max-sm:px-3">
        <div className="flex h-9 items-center gap-2 rounded-[10px] bg-[var(--office-card,var(--card))] px-3 shadow-[var(--surface-shadow)] focus-within:ring-2 focus-within:ring-[var(--ring)] dark:bg-[var(--office-muted,var(--muted))] max-sm:min-h-[44px]">
          <SearchIcon className="size-3.5 shrink-0 text-[var(--office-fg-muted,var(--muted-foreground))]" />
          <input
            type="text"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder="搜索群内文件名或产出成员…"
            aria-label="搜索群文件"
            className="min-w-0 flex-1 bg-transparent text-xs text-[var(--office-fg,var(--foreground))] outline-none placeholder:text-[var(--office-fg-secondary,var(--muted-foreground))] max-sm:text-[13px]"
          />
          {query && (
            <button
              type="button"
              aria-label="清空搜索"
              onClick={() => onQueryChange("")}
              className="inline-flex size-6 shrink-0 items-center justify-center rounded-full text-[var(--office-fg-secondary,var(--muted-foreground))] hover:bg-[var(--office-muted,var(--muted))]"
            >
              <XIcon className="size-3.5" />
            </button>
          )}
        </div>

        <div
          role="tablist"
          aria-label="群文件分类筛选"
          className="office-no-scrollbar office-scroll-fade-x flex items-center gap-1.5 overflow-x-auto"
        >
          {CURATED_CATEGORY_OPTIONS.map((opt) => {
            const count = counts[opt.id] ?? 0
            const active = category === opt.id
            const dimmed = !active && opt.id !== "all" && count === 0
            return (
              <button
                key={opt.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onCategoryChange(opt.id)}
                className={cn(
                  "inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-xs font-medium transition-colors max-sm:min-h-[44px] max-sm:px-3.5",
                  active
                    ? "bg-[var(--office-primary,var(--primary))] font-semibold text-[var(--office-primary-fg,var(--primary-foreground))]"
                    : "bg-[var(--office-muted,var(--muted))] text-[var(--office-fg-secondary,var(--muted-foreground))] hover:bg-[var(--office-hover,var(--accent))] hover:text-[var(--office-fg,var(--foreground))]",
                  dimmed && "opacity-50"
                )}
              >
                <span>{opt.label}</span>
                {count > 0 && (
                  <span className="font-mono text-[11px] tabular-nums opacity-80">{count}</span>
                )}
              </button>
            )
          })}
        </div>
      </div>

      {/* 列表 / 相册滚动区 */}
      <div className="office-thin-scroll min-h-0 flex-1 overflow-y-auto px-4 py-4 max-sm:px-3">
        {error && (
          <div
            role="alert"
            className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--warning-soft)] px-3.5 py-2.5 text-xs text-[var(--warning-foreground)]"
          >
            <span>{error}</span>
            <button
              type="button"
              onClick={onRefresh}
              className="font-semibold underline underline-offset-2 max-sm:min-h-[44px]"
            >
              重试
            </button>
          </div>
        )}

        {loading ? (
          <div className="flex flex-col gap-2.5">
            {Array.from({ length: 5 }).map((_, idx) => (
              <div
                key={idx}
                className="rc-office-skel flex h-[60px] items-center gap-3 rounded-2xl bg-[var(--office-card,var(--card))] px-4"
              >
                <div className="size-9 shrink-0 rounded-[10px] bg-[var(--office-muted,var(--muted))]" />
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <div className="h-3.5 w-48 max-w-[70%] rounded bg-[var(--office-muted,var(--muted))]" />
                  <div className="h-2.5 w-32 rounded bg-[var(--office-muted,var(--muted))]" />
                </div>
              </div>
            ))}
          </div>
        ) : items.length === 0 ? (
          hasFilter ? (
            <Empty className="border-0 py-14">
              <EmptyHeader>
                <EmptyMedia className="size-11 rounded-full bg-[var(--office-muted,var(--muted))]">
                  <SearchIcon className="size-5 text-[var(--office-fg-muted,var(--muted-foreground))]" />
                </EmptyMedia>
                <EmptyTitle className="text-sm">没有找到匹配的文件</EmptyTitle>
              </EmptyHeader>
              <EmptyContent>
                <button
                  type="button"
                  onClick={onClearFilters}
                  className="inline-flex h-8 items-center rounded-[10px] bg-[var(--office-secondary,var(--secondary))] px-3.5 text-xs font-medium text-[var(--office-fg,var(--foreground))] hover:bg-[var(--office-hover,var(--accent))] max-sm:min-h-[44px]"
                >
                  清除筛选
                </button>
              </EmptyContent>
            </Empty>
          ) : (
            <Empty className="border-0 py-14">
              <EmptyHeader>
                <EmptyMedia className="size-11 rounded-full bg-[var(--office-muted,var(--muted))]">
                  <FolderOpenIcon className="size-5 text-[var(--office-fg-muted,var(--muted-foreground))]" />
                </EmptyMedia>
                <EmptyTitle className="text-sm">当前群还没有整理到文件</EmptyTitle>
                <p className="mt-1 max-w-xs text-xs leading-relaxed text-[var(--office-fg-muted,var(--muted-foreground))]">
                  在群聊中上传图片、文档，或由成员交付方案后会自动出现在这里
                </p>
              </EmptyHeader>
              {hasWorkspace && (
                <EmptyContent>
                  <button
                    type="button"
                    onClick={onOpenTree}
                    className="inline-flex h-8 items-center rounded-[10px] bg-[var(--office-secondary,var(--secondary))] px-3.5 text-xs font-medium text-[var(--office-fg,var(--foreground))] hover:bg-[var(--office-hover,var(--accent))] max-sm:min-h-[44px]"
                  >
                    查看目录树
                  </button>
                </EmptyContent>
              )}
            </Empty>
          )
        ) : (
          <div className="flex flex-col gap-4 pb-6">
            {buckets.map((bucket) => (
              <div key={bucket.key} className="flex flex-col">
                <h3 className="mb-1.5 px-1 pt-1 text-[11.5px] font-medium text-[var(--office-fg-muted,var(--muted-foreground))]">
                  {bucket.label}
                </h3>

                {isImageGrid ? (
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                    {bucket.items.map((item) => (
                      <CuratedImageGridCard
                        key={item.id}
                        groupId={groupId}
                        item={item}
                        onSelect={onSelectFile}
                      />
                    ))}
                  </div>
                ) : (
                  <div className="overflow-hidden rounded-2xl bg-[var(--office-card,var(--card))] shadow-[var(--office-shadow-card,var(--surface-shadow))]">
                    {bucket.items.map((item) => {
                      const meta = buildCuratedFileMetaParts(item)
                      return (
                        <div
                          key={item.id}
                          onClick={() => onSelectFile(item)}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault()
                              onSelectFile(item)
                            }
                          }}
                          className="group/row relative flex min-h-[60px] cursor-pointer items-center gap-3 px-4 py-2.5 text-left transition-colors after:absolute after:right-4 after:bottom-0 after:left-[62px] after:h-px after:bg-[var(--office-hairline,var(--border))] last:after:hidden hover:bg-[var(--office-muted,var(--muted))]/65 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--ring)] max-sm:px-3"
                        >
                          <CuratedFileTypeIcon category={item.category} />

                          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                            <span className="truncate text-[13.5px] font-semibold leading-snug text-[var(--office-fg,var(--foreground))] max-sm:line-clamp-2 max-sm:whitespace-normal">
                              {item.fileName}
                            </span>
                            <span className="truncate font-mono text-[11.5px] leading-tight text-[var(--office-fg-secondary,var(--muted-foreground))] tabular-nums">
                              {meta.parts.join(" · ")}
                              {meta.sizeText && (
                                <>
                                  {meta.parts.length > 0 ? " · " : ""}
                                  <span
                                    className={
                                      meta.isTooLarge
                                        ? "text-[var(--warning-foreground)]"
                                        : undefined
                                    }
                                  >
                                    {meta.sizeText}
                                  </span>
                                </>
                              )}
                            </span>
                          </div>

                          {/* 桌面端悬停快捷动作 */}
                          <div
                            className="hidden shrink-0 items-center gap-1 opacity-0 transition-opacity group-focus-within/row:opacity-100 group-hover/row:opacity-100 sm:flex"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {item.canPrecisionEdit ? (
                              <button
                                type="button"
                                onClick={() => onSelectFile(item)}
                                className="inline-flex h-7 items-center rounded-full bg-[var(--office-secondary,var(--secondary))] px-2.5 text-[11.5px] font-medium text-[var(--office-fg,var(--foreground))] hover:bg-[var(--office-hover,var(--accent))]"
                              >
                                预览与修改
                              </button>
                            ) : (
                              <>
                                {item.previewable && (
                                  <button
                                    type="button"
                                    onClick={() => onSelectFile(item)}
                                    className="inline-flex h-7 items-center rounded-full bg-[var(--office-secondary,var(--secondary))] px-2.5 text-[11.5px] font-medium text-[var(--office-fg,var(--foreground))] hover:bg-[var(--office-hover,var(--accent))]"
                                  >
                                    预览
                                  </button>
                                )}
                                <button
                                  type="button"
                                  aria-label={`引用 ${item.fileName}`}
                                  title="引用到群聊"
                                  onClick={() => onQuoteFile(item)}
                                  className="inline-flex size-7 items-center justify-center rounded-[8px] text-[var(--office-fg-secondary,var(--muted-foreground))] hover:bg-[var(--office-muted,var(--muted))] hover:text-[var(--office-fg,var(--foreground))]"
                                >
                                  <CornerUpLeftIcon className="size-3.5" />
                                </button>
                                <button
                                  type="button"
                                  aria-label={`下载 ${item.fileName}`}
                                  title="下载原件"
                                  onClick={() => onDownloadFile(item)}
                                  className="inline-flex size-7 items-center justify-center rounded-[8px] text-[var(--office-fg-secondary,var(--muted-foreground))] hover:bg-[var(--office-muted,var(--muted))] hover:text-[var(--office-fg,var(--foreground))]"
                                >
                                  <DownloadIcon className="size-3.5" />
                                </button>
                              </>
                            )}
                          </div>

                          {/* 移动端独立 44×44 下载按钮 */}
                          <button
                            type="button"
                            aria-label={`下载 ${item.fileName}`}
                            onClick={(e) => {
                              e.stopPropagation()
                              onDownloadFile(item)
                            }}
                            className="inline-flex size-11 shrink-0 items-center justify-center rounded-xl text-[var(--office-fg-secondary,var(--muted-foreground))] hover:bg-[var(--office-muted,var(--muted))] sm:hidden"
                          >
                            <DownloadIcon className="size-4" />
                          </button>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            ))}

            {hasMore && (
              <div className="flex justify-center pt-1">
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={onLoadMore}
                  className="inline-flex h-8 items-center rounded-[10px] bg-[var(--office-secondary,var(--secondary))] px-4 text-xs font-medium text-[var(--office-fg,var(--foreground))] hover:bg-[var(--office-hover,var(--accent))] disabled:opacity-45 max-sm:min-h-[44px]"
                >
                  {loadingMore ? "加载中…" : "加载更多"}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
