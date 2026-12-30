import * as React from "react"
import { CornerUpLeftIcon, DownloadIcon, SearchIcon, XIcon } from "lucide-react"
import { useI18n } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import type { CuratedGroupFileItem as Item } from "@/lib/botgroup-curated-files-api"
import {
  SIDEBAR_ITEM_BASE_CLASS,
  SIDEBAR_ITEM_ACTIVE_CLASS,
  SIDEBAR_ITEM_INACTIVE_CLASS,
  SIDEBAR_LIST_SCROLL_CLASS,
} from "@/lib/sidebar-item-style"
import {
  CURATED_CATEGORY_OPTIONS,
  formatCuratedFileSource,
  formatCuratedFileSize,
  formatCuratedFileTime,
  groupCuratedFilesByTime,
} from "./botgroup-curated-files-helpers"
import { CuratedFileThumbnail } from "./curated-file-thumbnail"
import { CuratedThumbQueue } from "./curated-thumb-queue"
import { initialFilters, type FileFilters, type useCuratedFiles } from "./use-curated-files"

const sources = { all: "全部来源", deliverables: "交付物", attachments: "群附件" }
type Props = {
  files: ReturnType<typeof useCuratedFiles>
  groupId: string
  selected?: string
  search: React.RefObject<HTMLInputElement | null>
  onFilter: (filters: FileFilters) => void
  onSelect: (item: Item) => void
  onDownload: (item: Item) => void
  onQuote: (item: Item) => void
  onTree: () => void
}

export function BotGroupCuratedFileList({
  files,
  groupId,
  selected,
  search,
  onFilter,
  onSelect,
  onDownload,
  onQuote,
  onTree,
}: Props) {
  const { t, isEnglish } = useI18n()
  const { filters, page, status, more, reload } = files
  const { source, category, query } = filters
  const root = React.useRef<HTMLDivElement>(null)
  const end = React.useRef<HTMLDivElement>(null)
  const [queue] = React.useState(() => new CuratedThumbQueue())
  React.useEffect(() => () => queue.dispose(), [queue])
  const buckets = React.useMemo(() => groupCuratedFilesByTime(page?.items ?? []), [page?.items])
  React.useEffect(() => {
    const node = end.current
    if (!node || status !== "ready" || !page?.nextCursor || !window.IntersectionObserver) return
    let active = true
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (active && entry?.isIntersecting) more()
      },
      { root: root.current, rootMargin: "160px 0px" }
    )
    observer.observe(node)
    return () => {
      active = false
      observer.disconnect()
    }
  }, [page, status, more])
  React.useLayoutEffect(() => {
    if (status === "loading" && root.current) root.current.scrollTop = 0
  }, [status])
  const condition = [
    source !== "all" && t(sources[source]),
    category !== "all" && t(CURATED_CATEGORY_OPTIONS.find((opt) => opt.id === category)!.label),
    query.trim(),
  ]
    .filter(Boolean)
    .join(" · ")

  return (
    <>
      <div className="flex max-h-[58%] shrink-0 flex-col gap-2 overflow-x-hidden overflow-y-auto border-b border-border/70 px-3 pt-3 pb-2.5">
        <div className="flex min-h-[34px] items-center gap-2 rounded-[var(--rc-radius-shell-item)] bg-muted/75 px-2.5 focus-within:ring-2 focus-within:ring-ring max-sm:min-h-11">
          <SearchIcon className="size-4 shrink-0 text-muted-foreground" />
          <input
            ref={search}
            value={query}
            maxLength={120}
            onChange={(e) => onFilter({ ...filters, query: e.target.value })}
            placeholder={t("搜索文件名或成员…")}
            aria-label={t("搜索群文件")}
            className="h-full min-w-0 flex-1 bg-transparent text-xs outline-none"
          />
          {query && (
            <button
              aria-label={t("清空搜索")}
              className="grid size-7 place-items-center max-sm:size-11"
              onClick={() => onFilter({ ...filters, query: "" })}
            >
              <XIcon className="size-4" />
            </button>
          )}
        </div>
        {page?.sourceCounts && (
          <div className="grid shrink-0 grid-cols-3 gap-0.5 rounded-[var(--rc-radius-shell-item)] bg-muted/80 p-0.5">
            {(Object.keys(sources) as (keyof typeof sources)[]).map((key) => (
              <button
                key={key}
                aria-pressed={source === key}
                title={t(sources[key]) + " " + page.sourceCounts![key]}
                onClick={() => onFilter({ ...filters, source: key, category: "all" })}
                className="flex h-7 min-w-0 items-center justify-center gap-1 rounded-[calc(var(--rc-radius-shell-item)-2px)] px-1 text-xs whitespace-nowrap aria-pressed:bg-card aria-pressed:font-semibold aria-pressed:shadow-sm max-sm:min-h-11 dark:aria-pressed:bg-secondary/95"
              >
                <span className="truncate">{t(sources[key])}</span>
                {!isEnglish && page.sourceCounts![key] < 1000 && (
                  <span className="hidden shrink-0 text-[10px] text-muted-foreground tabular-nums sm:inline">
                    {page.sourceCounts![key]}
                  </span>
                )}
              </button>
            ))}
          </div>
        )}
        <div className="flex shrink-0 flex-wrap items-center gap-1.5 overflow-x-hidden">
          {CURATED_CATEGORY_OPTIONS.map(({ id, label }) => {
            const count = page?.counts[id] ?? 0
            if (!count && (id !== category || id === "all")) return null
            return (
              <button
                key={id}
                aria-pressed={id === category}
                className="inline-flex h-7 items-center gap-1 rounded-full bg-muted/80 px-2.5 text-[11.5px] font-medium whitespace-nowrap text-muted-foreground transition-colors hover:bg-accent hover:text-foreground aria-pressed:bg-primary aria-pressed:font-semibold aria-pressed:text-primary-foreground max-sm:min-h-11"
                onClick={() => onFilter({ ...filters, category: id === category ? "all" : id })}
              >
                {t(label)}
                <span className="font-mono text-[10.5px] tabular-nums opacity-75">{count}</span>
              </button>
            )
          })}
        </div>
      </div>
      <div
        ref={root}
        data-file-scroll=""
        className={cn(SIDEBAR_LIST_SCROLL_CLASS, "overflow-x-hidden overflow-y-auto overscroll-contain")}
      >
        {status === "loading" ? (
          Array.from({ length: 6 }, (_, index) => (
            <div key={index} className="mb-2 h-14 rounded-lg bg-muted motion-safe:animate-pulse" />
          ))
        ) : status === "error" ? (
          <button className="w-full p-4 text-sm" onClick={reload}>
            {t("加载失败，点击重试")}
          </button>
        ) : !buckets.length ? (
          <div className="grid justify-items-center gap-3 px-3 py-10 text-center text-sm">
            <span>{t(condition ? "没有匹配的文件" : "暂无群文件")}</span>
            {condition && (
              <span className="max-w-full truncate text-xs text-muted-foreground">{condition}</span>
            )}
            <button
              className="min-h-11 rounded-lg bg-secondary px-3"
              onClick={() => (condition ? onFilter(initialFilters) : onTree())}
            >
              {t(condition ? "清除全部筛选" : "目录树")}
            </button>
          </div>
        ) : (
          buckets.map((bucket) => (
            <section key={bucket.key} className="pt-3 first:pt-0.5">
              <h3 className="px-2.5 pb-1 text-[11px] font-medium text-muted-foreground">
                {isEnglish && bucket.key.includes("-") ? bucket.key : t(bucket.label)}
              </h3>
              {bucket.items.map((item) => (
                <div
                  key={item.id}
                  className={cn(
                    "group/row relative flex min-h-[58px] items-center gap-1 px-2.5",
                    SIDEBAR_ITEM_BASE_CLASS,
                    selected === item.id ? SIDEBAR_ITEM_ACTIVE_CLASS : SIDEBAR_ITEM_INACTIVE_CLASS
                  )}
                >
                  <button
                    data-file-row={item.id}
                    aria-current={selected === item.id}
                    title={item.fileName}
                    onClick={() => onSelect(item)}
                    className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg py-2 text-left focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <CuratedFileThumbnail groupId={groupId} item={item} queue={queue} />
                    <span className="flex min-w-0 flex-1 flex-col gap-1">
                      <span
                        data-i18n-ignore="true"
                        className="truncate text-[13px] leading-snug font-semibold text-foreground"
                      >
                        {item.fileName}
                      </span>
                      <span className="flex items-center gap-1.5 overflow-hidden text-[11px] whitespace-nowrap text-muted-foreground">
                        <span
                          className={cn(
                            "shrink-0 rounded px-1 py-px text-[10px] text-foreground",
                            item.source.includes("deliverable") ? "bg-[var(--brand-dot)]/12" : "bg-muted"
                          )}
                        >
                          {t(formatCuratedFileSource(item.source))}
                        </span>
                        {item.ownerName && (
                          <span data-i18n-ignore="true" className="truncate">
                            {item.ownerName}
                          </span>
                        )}
                        <span className="truncate tabular-nums">
                          {[formatCuratedFileTime(item.updatedAt), formatCuratedFileSize(item.sizeBytes)]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      </span>
                    </span>
                  </button>
                  <button
                    className="grid size-7 shrink-0 place-items-center rounded-[7px] hover:bg-muted max-sm:size-11"
                    aria-label={t("引用到群聊")}
                    title={t("引用到群聊")}
                    onClick={() => onQuote(item)}
                  >
                    <CornerUpLeftIcon className="size-4" />
                  </button>
                  <button
                    className="grid size-7 shrink-0 place-items-center rounded-[7px] hover:bg-muted max-sm:size-11"
                    aria-label={t("下载原件")}
                    title={t("下载原件")}
                    onClick={() => onDownload(item)}
                  >
                    <DownloadIcon className="size-4" />
                  </button>
                </div>
              ))}
            </section>
          ))
        )}
        {page && status !== "loading" && status !== "error" && (
          <div ref={end} className="py-3 text-center text-[11px] text-muted-foreground">
            {page.truncated && <p>{t("文件较多，仅显示部分结果")}</p>}
            {page.items.length > 0 && (
              <span className="tabular-nums">
                {t("已加载")} {page.items.length} / {page.total}
              </span>
            )}
            {page.nextCursor && (
              <button
                className="ml-2 min-h-8 underline max-sm:min-h-11"
                disabled={status === "more"}
                onClick={more}
              >
                {t(status === "retry" ? "重试" : status === "more" ? "加载中…" : "加载更多")}
              </button>
            )}
          </div>
        )}
      </div>
    </>
  )
}
