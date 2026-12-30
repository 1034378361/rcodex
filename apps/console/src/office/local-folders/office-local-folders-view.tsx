import * as React from "react"
import {
  ArrowUpIcon,
  ChevronRightIcon,
  FolderPlusIcon,
} from "lucide-react"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { triggerOfficeBlobDownload } from "@/office/office-attachments"
import { OfficeEmptyState } from "@/office/office-empty-state"
import {
  buildLocalFileRefKey,
  type OfficeDeliverableHandoffPayload,
  type OfficeLocalFileRef,
} from "@/office/office-handoff-types"
import { OfficeBatchActionBar } from "@/office/local-folders/office-batch-action-bar"
import {
  downloadOfficeLocalFileBlob,
  extractLocalFolderErrorMessage,
  fetchOfficeLocalEntries,
  fetchOfficeLocalFolders,
  mapLocalCategoryToPreviewType,
  mapLocalEntryToFileRef,
  removeOfficeLocalFolder,
  renameOfficeLocalFolder,
  searchOfficeLocalFolder,
  type OfficeLocalBreadcrumb,
  type OfficeLocalEntryCategory,
  type OfficeLocalEntryItem,
  type OfficeLocalFolderItem,
  type OfficeLocalSearchResultItem,
} from "@/office/local-folders/office-local-folders-api"
import { OfficeLocalFileSendDialog } from "@/office/local-folders/office-local-file-send-menu"
import { OfficeLocalFolderDialog } from "@/office/local-folders/office-local-folder-dialog"
import {
  LocalEntryRow,
  LocalFolderConfirmDialogs,
  LocalFolderNavigationChrome,
  LocalFolderUnavailableCard,
} from "@/office/local-folders/office-local-folders-parts"
import {
  OfficeLocalSearchBar,
  type LocalSearchScope,
} from "@/office/local-folders/office-local-search-bar"
import {
  OfficeDeliverablePreviewStage,
  type OfficePreviewTabItem,
} from "@/office/preview/office-deliverable-preview-stage"
import {
  buildLocalPreviewTabKey,
  createLocalFilePreviewAdapter,
} from "@/office/preview/office-preview-source"
import { cn } from "@/lib/utils"

const MAX_LOCAL_SELECT = 10

const CATEGORY_OPTIONS: Array<{ id: OfficeLocalEntryCategory; label: string }> = [
  { id: "all", label: "全部" },
  { id: "ppt", label: "演示稿" },
  { id: "sheet", label: "表格" },
  { id: "doc", label: "文档" },
  { id: "pdf", label: "PDF" },
  { id: "image", label: "图片" },
  { id: "text", label: "文本" },
]

export interface LocalFoldersInitialTarget {
  folderId: string
  path: string
  seq: number
}

/**
 * 本地文件夹直连浏览视图（桌面双栏 + 375px 下拉胶囊）：
 * - 支持多选批量直转（上限 10、切目录自动清空防暗带）；
 * - 支持当前目录 / 受控跨子目录快搜（AbortController + 相对位置 + 定位高亮）；
 * - 完整复用 OfficeDeliverablePreviewStage（previewSource="local_file"）。
 */
export default function OfficeLocalFoldersView({
  onHandoff,
  initialTarget,
}: {
  onHandoff?: (payload: OfficeDeliverableHandoffPayload) => void
  initialTarget?: LocalFoldersInitialTarget | null
}) {
  const [folders, setFolders] = React.useState<OfficeLocalFolderItem[]>([])
  const [maxFolders, setMaxFolders] = React.useState(24)
  const [loadingFolders, setLoadingFolders] = React.useState(true)
  const [activeFolderId, setActiveFolderId] = React.useState("")
  const [currentPath, setCurrentPath] = React.useState("")
  const [breadcrumbs, setBreadcrumbs] = React.useState<OfficeLocalBreadcrumb[]>([])
  const [entries, setEntries] = React.useState<OfficeLocalEntryItem[]>([])
  const [searchItems, setSearchItems] = React.useState<OfficeLocalSearchResultItem[]>([])
  const [total, setTotal] = React.useState(0)
  const [page, setPage] = React.useState(1)
  const [hasMore, setHasMore] = React.useState(false)
  const [truncatedHint, setTruncatedHint] = React.useState("")
  const [loadingEntries, setLoadingEntries] = React.useState(false)
  const [entriesError, setEntriesError] = React.useState("")

  const [category, setCategory] = React.useState<OfficeLocalEntryCategory>("all")
  const [query, setQuery] = React.useState("")
  const [debouncedQuery, setDebouncedQuery] = React.useState("")
  const [searchScope, setSearchScope] = React.useState<LocalSearchScope>("current")
  const [sortBy, setSortBy] = React.useState<"mtime" | "name" | "size">("mtime")
  const [order, setOrder] = React.useState<"desc" | "asc">("desc")

  const [selectMode, setSelectMode] = React.useState(false)
  const [selectedMap, setSelectedMap] = React.useState<Map<string, OfficeLocalFileRef>>(() => new Map())
  const [highlightedPath, setHighlightedPath] = React.useState("")

  const [addOpen, setAddOpen] = React.useState(false)
  const [mobilePickerOpen, setMobilePickerOpen] = React.useState(false)
  const [removeTarget, setRemoveTarget] = React.useState<OfficeLocalFolderItem | null>(null)
  const [removing, setRemoving] = React.useState(false)
  const [renameTarget, setRenameTarget] = React.useState<OfficeLocalFolderItem | null>(null)
  const [renameDraft, setRenameDraft] = React.useState("")
  const [renaming, setRenaming] = React.useState(false)

  const [previewFileRef, setPreviewFileRef] = React.useState<OfficeLocalFileRef | null>(null)
  const [sendTargetRefs, setSendTargetRefs] = React.useState<OfficeLocalFileRef[] | null>(null)

  const entriesAbortRef = React.useRef<AbortController | null>(null)
  const requestGenRef = React.useRef(0)
  const highlightTimerRef = React.useRef<number | null>(null)

  React.useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query), 250)
    return () => window.clearTimeout(timer)
  }, [query])

  const clearSelectionWithNotice = React.useCallback((reason?: string) => {
    setSelectedMap((prev) => {
      if (prev.size > 0 && reason) {
        toast.add({ title: `${reason}，已清空刚才的 ${prev.size} 项选择`, type: "info" })
      }
      return prev.size === 0 ? prev : new Map()
    })
    setSelectMode(false)
  }, [])

  const loadFolders = React.useCallback(async (preferId?: string) => {
    setLoadingFolders(true)
    try {
      const res = await fetchOfficeLocalFolders()
      setFolders(res.folders)
      setMaxFolders(res.maxFolders)
      setActiveFolderId((prev) => {
        if (preferId && res.folders.some((f) => f.folderId === preferId)) return preferId
        if (prev && res.folders.some((f) => f.folderId === prev)) return prev
        return res.folders[0]?.folderId ?? ""
      })
    } catch (err) {
      toast.add({
        title: extractLocalFolderErrorMessage(err, "读取本地文件夹列表失败"),
        type: "warning",
      })
    } finally {
      setLoadingFolders(false)
    }
  }, [])

  React.useEffect(() => {
    void loadFolders(initialTarget?.folderId)
    return () => {
      entriesAbortRef.current?.abort()
      if (highlightTimerRef.current !== null) window.clearTimeout(highlightTimerRef.current)
    }
  }, [loadFolders, initialTarget?.folderId])

  // 响应成果库归档成功后的 Toast「去查看」跳转
  React.useEffect(() => {
    if (!initialTarget?.folderId) return
    setActiveFolderId(initialTarget.folderId)
    setCurrentPath(initialTarget.path || "")
    setSearchScope("current")
    setQuery("")
    setDebouncedQuery("")
  }, [initialTarget?.folderId, initialTarget?.path, initialTarget?.seq])

  const isSubtreeSearch = searchScope === "subtree" && debouncedQuery.trim().length > 0

  const loadListing = React.useCallback(
    async (opts?: { pageNum?: number; append?: boolean }) => {
      if (!activeFolderId) {
        setEntries([])
        setSearchItems([])
        setBreadcrumbs([])
        setTotal(0)
        setHasMore(false)
        setTruncatedHint("")
        return
      }
      entriesAbortRef.current?.abort()
      const ac = new AbortController()
      entriesAbortRef.current = ac
      const gen = requestGenRef.current + 1
      requestGenRef.current = gen
      const pageNum = opts?.pageNum ?? 1

      setLoadingEntries(true)
      setEntriesError("")
      try {
        if (isSubtreeSearch) {
          const res = await searchOfficeLocalFolder(
            activeFolderId,
            {
              path: currentPath,
              q: debouncedQuery,
              category,
              page: pageNum,
              pageSize: 50,
            },
            ac.signal
          )
          if (ac.signal.aborted || gen !== requestGenRef.current) return
          setSearchItems((prev) => (opts?.append ? [...prev, ...res.items] : res.items))
          setTotal(res.total)
          setPage(res.page)
          setHasMore(res.hasMore)
          setTruncatedHint(res.truncated ? res.truncatedHint || "" : "")
          if (res.folder) {
            setFolders((prev) =>
              prev.map((f) => (f.folderId === res.folder.folderId ? res.folder : f))
            )
          }
          return
        }

        const res = await fetchOfficeLocalEntries(
          activeFolderId,
          {
            path: currentPath,
            category,
            q: debouncedQuery || undefined,
            sort: sortBy,
            order,
            page: pageNum,
            pageSize: 100,
          },
          ac.signal
        )
        if (ac.signal.aborted || gen !== requestGenRef.current) return
        setSearchItems([])
        setBreadcrumbs(res.breadcrumbs)
        setEntries((prev) => (opts?.append ? [...prev, ...res.entries] : res.entries))
        setTotal(res.total)
        setPage(res.page)
        setHasMore(res.hasMore)
        setTruncatedHint(res.truncated ? res.truncatedHint || "" : "")
        if (res.folder) {
          setFolders((prev) =>
            prev.map((f) => (f.folderId === res.folder.folderId ? res.folder : f))
          )
        }
      } catch (err) {
        if (ac.signal.aborted || gen !== requestGenRef.current) return
        setEntriesError(
          extractLocalFolderErrorMessage(err, "读取目录内容失败，请检查文件夹是否可访问。")
        )
        if (!opts?.append) {
          setEntries([])
          setSearchItems([])
        }
      } finally {
        if (gen === requestGenRef.current) setLoadingEntries(false)
      }
    },
    [activeFolderId, category, currentPath, debouncedQuery, isSubtreeSearch, order, sortBy]
  )

  React.useEffect(() => {
    void loadListing({ pageNum: 1, append: false })
  }, [loadListing])

  // Escape 键退出多选（无预览/弹窗打开时）
  React.useEffect(() => {
    if (!selectMode || previewFileRef || sendTargetRefs || addOpen || removeTarget || renameTarget) {
      return
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault()
        clearSelectionWithNotice()
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [addOpen, clearSelectionWithNotice, previewFileRef, removeTarget, renameTarget, selectMode, sendTargetRefs])

  const activeFolder = folders.find((f) => f.folderId === activeFolderId) ?? null
  const visibleRows: Array<OfficeLocalEntryItem | OfficeLocalSearchResultItem> = isSubtreeSearch
    ? searchItems
    : entries
  const visibleSelectableRefs = React.useMemo(
    () =>
      visibleRows
        .filter((it) => it.kind === "file")
        .map((it) => mapLocalEntryToFileRef(activeFolderId, it)),
    [activeFolderId, visibleRows]
  )

  const toggleSelectRef = React.useCallback((ref: OfficeLocalFileRef) => {
    const key = buildLocalFileRefKey(ref)
    setSelectMode(true)
    setSelectedMap((prev) => {
      const next = new Map(prev)
      if (next.has(key)) {
        next.delete(key)
        if (next.size === 0) setSelectMode(false)
        return next
      }
      if (next.size >= MAX_LOCAL_SELECT) {
        toast.add({ title: `一次最多选择 ${MAX_LOCAL_SELECT} 份文件`, type: "info" })
        return prev
      }
      next.set(key, ref)
      return next
    })
  }, [])

  const allPageSelected =
    visibleSelectableRefs.length > 0 &&
    visibleSelectableRefs.slice(0, MAX_LOCAL_SELECT).every((r) => selectedMap.has(buildLocalFileRefKey(r)))

  const handleToggleSelectAllPage = () => {
    if (allPageSelected) {
      setSelectedMap(new Map())
      setSelectMode(false)
      return
    }
    const next = new Map<string, OfficeLocalFileRef>()
    for (const ref of visibleSelectableRefs) {
      if (next.size >= MAX_LOCAL_SELECT) break
      next.set(buildLocalFileRefKey(ref), ref)
    }
    if (visibleSelectableRefs.length > MAX_LOCAL_SELECT) {
      toast.add({
        title: `单次最多选择 ${MAX_LOCAL_SELECT} 份，已为你选中前 ${MAX_LOCAL_SELECT} 份`,
        type: "info",
      })
    }
    setSelectedMap(next)
    setSelectMode(next.size > 0)
  }

  const navigatePath = (nextPath: string) => {
    if (nextPath !== currentPath) clearSelectionWithNotice("已切换目录")
    setCurrentPath(nextPath)
  }

  const selectFolder = (folderId: string) => {
    if (folderId === activeFolderId) {
      setMobilePickerOpen(false)
      return
    }
    clearSelectionWithNotice("已切换文件夹")
    setActiveFolderId(folderId)
    setCurrentPath("")
    setCategory("all")
    setQuery("")
    setDebouncedQuery("")
    setSearchScope("current")
    setMobilePickerOpen(false)
  }

  const handleScopeChange = (next: LocalSearchScope) => {
    if (next === searchScope) return
    clearSelectionWithNotice("已切换搜索范围")
    setSearchScope(next)
  }

  const handleLocateInDir = (item: OfficeLocalSearchResultItem) => {
    clearSelectionWithNotice()
    setSearchScope("current")
    setQuery("")
    setDebouncedQuery("")
    setCurrentPath(item.parentRelativePath || "")
    setHighlightedPath(item.relativePath)
    if (highlightTimerRef.current !== null) window.clearTimeout(highlightTimerRef.current)
    highlightTimerRef.current = window.setTimeout(() => setHighlightedPath(""), 1600)
  }

  const handleDownloadEntry = async (entry: OfficeLocalEntryItem) => {
    if (!activeFolderId) return
    try {
      const blob = await downloadOfficeLocalFileBlob(activeFolderId, entry.relativePath)
      triggerOfficeBlobDownload(blob, entry.name)
    } catch (err) {
      toast.add({
        title: extractLocalFolderErrorMessage(err, "下载原件失败，请稍后重试"),
        type: "warning",
      })
    }
  }

  const handleConfirmRemove = async () => {
    if (!removeTarget || removing) return
    setRemoving(true)
    try {
      await removeOfficeLocalFolder(removeTarget.folderId)
      toast.add({ title: `已解除「${removeTarget.alias}」关联`, type: "success" })
      const removedId = removeTarget.folderId
      setRemoveTarget(null)
      setFolders((prev) => {
        const next = prev.filter((f) => f.folderId !== removedId)
        if (activeFolderId === removedId) {
          setActiveFolderId(next[0]?.folderId ?? "")
          setCurrentPath("")
          clearSelectionWithNotice()
        }
        return next
      })
    } catch (err) {
      toast.add({
        title: extractLocalFolderErrorMessage(err, "解除关联失败，请稍后重试"),
        type: "warning",
      })
    } finally {
      setRemoving(false)
    }
  }

  const handleConfirmRename = async () => {
    if (!renameTarget || renaming || !renameDraft.trim()) return
    setRenaming(true)
    try {
      const updated = await renameOfficeLocalFolder(renameTarget.folderId, renameDraft.trim())
      setFolders((prev) => prev.map((f) => (f.folderId === updated.folderId ? updated : f)))
      setRenameTarget(null)
      toast.add({ title: "已更新显示名称", type: "success" })
    } catch (err) {
      toast.add({
        title: extractLocalFolderErrorMessage(err, "更新名称失败，请稍后重试"),
        type: "warning",
      })
    } finally {
      setRenaming(false)
    }
  }

  const localAdapter = React.useMemo(() => createLocalFilePreviewAdapter(), [])
  const previewTabItem: OfficePreviewTabItem | null = React.useMemo(() => {
    if (!previewFileRef) return null
    return {
      id: buildLocalPreviewTabKey(previewFileRef.folderId, previewFileRef.relativePath),
      type: mapLocalCategoryToPreviewType(previewFileRef.category),
      label: previewFileRef.name,
      title: previewFileRef.name,
      version: "",
      anchorHint: previewFileRef.relativePath,
      ext: previewFileRef.ext,
      sizeBytes: previewFileRef.sizeBytes,
    }
  }, [previewFileRef])

  if (loadingFolders) {
    return (
      <div className="office-card-surface flex items-center justify-center gap-2 rounded-2xl py-16 text-xs text-[var(--office-fg-muted)]">
        <Spinner className="size-4" />
        <span>正在读取本地文件夹…</span>
      </div>
    )
  }

  if (folders.length === 0) {
    return (
      <>
        <OfficeEmptyState
          glyph="files"
          title="还没有添加本地文件夹"
          description="关联常用的电脑或挂载盘目录后，可直接在线预览文档、表格、演示稿与图片，并一键发给数字员工处理。"
          action={
            <button
              type="button"
              onClick={() => setAddOpen(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--office-primary)] px-4 text-xs font-semibold text-[var(--office-primary-fg)] hover:opacity-90 max-sm:min-h-[44px]"
            >
              <FolderPlusIcon className="size-3.5" />
              <span>添加本地文件夹</span>
            </button>
          }
        />
        <OfficeLocalFolderDialog
          open={addOpen}
          onOpenChange={setAddOpen}
          maxFolders={maxFolders}
          currentCount={0}
          onBound={(folder) => {
            setFolders([folder])
            setActiveFolderId(folder.folderId)
            setCurrentPath("")
          }}
        />
      </>
    )
  }

  const subBreadcrumbs = breadcrumbs.filter((bc) => Boolean(bc.path))
  const currentLocationLabel =
    subBreadcrumbs.length > 0
      ? `${activeFolder?.alias || "根目录"} / ${subBreadcrumbs.map((b) => b.name).join(" / ")}`
      : activeFolder?.alias || "根目录"

  return (
    <div className={cn("flex flex-col gap-3 sm:flex-row sm:items-start", selectedMap.size > 0 && "pb-24")}>
      <LocalFolderNavigationChrome
        folders={folders}
        activeFolder={activeFolder}
        activeFolderId={activeFolderId}
        maxFolders={maxFolders}
        mobilePickerOpen={mobilePickerOpen}
        onMobilePickerOpenChange={setMobilePickerOpen}
        onOpenAdd={() => setAddOpen(true)}
        onSelectFolder={selectFolder}
        onRenameFolder={(folder) => {
          setRenameTarget(folder)
          setRenameDraft(folder.alias)
        }}
        onRemoveFolder={setRemoveTarget}
      />

      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <OfficeLocalSearchBar
          query={query}
          scope={searchScope}
          sortBy={sortBy}
          order={order}
          selectMode={selectMode}
          onQueryChange={setQuery}
          onScopeChange={handleScopeChange}
          onSortChange={(s, o) => {
            setSortBy(s)
            setOrder(o)
          }}
          onRefresh={() => void loadListing({ pageNum: 1, append: false })}
          onToggleSelectMode={() => {
            if (selectMode) clearSelectionWithNotice()
            else setSelectMode(true)
          }}
        />

        {isSubtreeSearch ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--office-muted)] px-3 py-1.5 text-xs text-[var(--office-fg-secondary)]">
            <span className="min-w-0 truncate tabular-nums">
              在「{currentLocationLabel}」含子目录中找到 {total} 份文件
            </span>
            <button
              type="button"
              onClick={() => {
                clearSelectionWithNotice()
                setSearchScope("current")
              }}
              className="shrink-0 rounded-lg px-2 py-1 font-medium text-[var(--office-fg)] hover:bg-[var(--office-hover)] max-sm:min-h-[44px]"
            >
              退出搜索
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center flex-wrap gap-1 text-xs text-[var(--office-fg-secondary)]">
              {currentPath && (
                <button
                  type="button"
                  aria-label="返回上一级"
                  onClick={() => {
                    const idx = currentPath.lastIndexOf("/")
                    navigatePath(idx > 0 ? currentPath.slice(0, idx) : "")
                  }}
                  className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg bg-[var(--office-secondary)] hover:bg-[var(--office-hover)] max-sm:size-11"
                >
                  <ArrowUpIcon className="size-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => navigatePath("")}
                className={cn(
                  "max-w-full shrink-0 truncate rounded-md px-1.5 py-1 hover:bg-[var(--office-muted)] max-sm:min-h-[44px]",
                  !currentPath && "font-semibold text-[var(--office-fg)]"
                )}
              >
                {activeFolder?.alias || "根目录"}
              </button>
              {subBreadcrumbs.map((bc, idx) => (
                <React.Fragment key={bc.path}>
                  <ChevronRightIcon className="size-3 shrink-0 opacity-50" />
                  <button
                    type="button"
                    onClick={() => navigatePath(bc.path)}
                    className={cn(
                      "max-w-[160px] shrink-0 truncate rounded-md px-1.5 py-1 hover:bg-[var(--office-muted)] max-sm:min-h-[44px]",
                      idx === subBreadcrumbs.length - 1 && "font-semibold text-[var(--office-fg)]"
                    )}
                  >
                    {bc.name}
                  </button>
                </React.Fragment>
              ))}
            </div>
            <span className="shrink-0 text-[11px] text-[var(--office-fg-muted)] tabular-nums">
              共 {total} 项
            </span>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-1.5 pb-0.5">
          {CATEGORY_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setCategory(opt.id)}
              className={cn(
                "shrink-0 rounded-full px-3 py-1 text-xs font-medium whitespace-nowrap transition-colors max-sm:min-h-[44px]",
                category === opt.id
                  ? "bg-[var(--office-vermilion-soft)] text-[var(--office-vermilion)]"
                  : "bg-[var(--office-secondary)] text-[var(--office-fg-secondary)] hover:bg-[var(--office-hover)]"
              )}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {truncatedHint && (
          <div className="rounded-xl bg-[var(--info-soft)] px-3 py-2 text-xs text-[var(--info-foreground)]">
            {truncatedHint}
          </div>
        )}

        {activeFolder?.status === "unavailable" || entriesError ? (
          <LocalFolderUnavailableCard
            message={
              entriesError ||
              activeFolder?.statusMessage ||
              "请确认磁盘或目录仍处于连接状态，或解除关联后重新添加。"
            }
            onRetry={() => void loadListing({ pageNum: 1, append: false })}
            onRemove={activeFolder ? () => setRemoveTarget(activeFolder) : undefined}
          />
        ) : loadingEntries && visibleRows.length === 0 ? (
          <div className="office-card-surface flex items-center justify-center gap-2 rounded-2xl py-14 text-xs text-[var(--office-fg-muted)]">
            <Spinner className="size-4" />
            <span>{isSubtreeSearch ? "正在搜索子目录…" : "正在读取目录内容…"}</span>
          </div>
        ) : visibleRows.length === 0 ? (
          <div className="office-card-surface flex flex-col items-center gap-3 rounded-2xl px-6 py-12 text-center text-xs text-[var(--office-fg-muted)]">
            <span>
              {debouncedQuery || category !== "all" ? "当前筛选条件下没有匹配文件" : "当前文件夹为空"}
            </span>
            {!isSubtreeSearch && debouncedQuery.trim() && (
              <button
                type="button"
                onClick={() => handleScopeChange("subtree")}
                className="inline-flex h-8 items-center rounded-full bg-[var(--office-secondary)] px-4 text-xs font-medium text-[var(--office-fg)] hover:bg-[var(--office-hover)] max-sm:min-h-[44px]"
              >
                在子目录中查找「{debouncedQuery.trim()}」
              </button>
            )}
          </div>
        ) : (
          <div className="office-card-surface divide-y divide-[var(--office-hairline)] overflow-hidden rounded-2xl">
            {visibleRows.map((entry) => {
              const searchItem = isSubtreeSearch ? (entry as OfficeLocalSearchResultItem) : null
              const refKey = buildLocalFileRefKey({ folderId: activeFolderId, relativePath: entry.relativePath })
              return (
                <LocalEntryRow
                  key={entry.relativePath}
                  folderId={activeFolderId}
                  entry={entry}
                  canSend={Boolean(onHandoff)}
                  selectMode={selectMode}
                  selected={selectedMap.has(refKey)}
                  selectionDisabled={selectedMap.size >= MAX_LOCAL_SELECT}
                  parentPathLabel={searchItem?.parentPathLabel || undefined}
                  highlighted={highlightedPath === entry.relativePath}
                  onToggleSelect={onHandoff ? toggleSelectRef : undefined}
                  onLocateInDir={searchItem ? () => handleLocateInDir(searchItem) : undefined}
                  onOpenDir={navigatePath}
                  onPreview={setPreviewFileRef}
                  onSend={(ref) => setSendTargetRefs([ref])}
                  onDownload={(it) => void handleDownloadEntry(it)}
                />
              )
            })}

            {hasMore && (
              <div className="flex justify-center py-3">
                <button
                  type="button"
                  disabled={loadingEntries}
                  onClick={() => void loadListing({ pageNum: page + 1, append: true })}
                  className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--office-secondary)] px-4 text-xs font-medium text-[var(--office-fg)] hover:bg-[var(--office-hover)] disabled:opacity-50 max-sm:min-h-[44px]"
                >
                  {loadingEntries && <Spinner className="size-3.5" />}
                  <span>加载更多</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      <OfficeBatchActionBar
        mode="local_send"
        selectedCount={selectedMap.size}
        maxCount={MAX_LOCAL_SELECT}
        allPageSelected={allPageSelected}
        onToggleSelectAll={handleToggleSelectAllPage}
        onClear={() => setSelectedMap(new Map())}
        onCancel={() => clearSelectionWithNotice()}
        onSendLocal={() => setSendTargetRefs(Array.from(selectedMap.values()))}
      />

      <Sheet open={Boolean(previewTabItem)} onOpenChange={(o) => !o && setPreviewFileRef(null)}>
        <SheetContent
          disableBlur
          side="right"
          showCloseButton={false}
          className="flex w-full flex-col bg-[var(--office-bg)] p-4 text-[var(--office-fg)] sm:max-w-[760px]"
        >
          <SheetHeader className="sr-only">
            <SheetTitle>{previewTabItem?.title || "文件预览"}</SheetTitle>
            <SheetDescription>只读预览并下载原件或发给员工处理</SheetDescription>
          </SheetHeader>
          {previewTabItem && previewFileRef && (
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
              <OfficeDeliverablePreviewStage
                items={[previewTabItem]}
                activeId={previewTabItem.id}
                onSelectId={() => {}}
                onClose={() => setPreviewFileRef(null)}
                previewSource="local_file"
                previewAdapter={localAdapter}
                onSendToEmployee={onHandoff ? () => setSendTargetRefs([previewFileRef]) : undefined}
                className="min-h-0 flex-1"
              />
            </div>
          )}
        </SheetContent>
      </Sheet>

      <OfficeLocalFolderDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        maxFolders={maxFolders}
        currentCount={folders.length}
        onBound={(folder) => {
          setFolders((prev) =>
            prev.some((f) => f.folderId === folder.folderId) ? prev : [...prev, folder]
          )
          setActiveFolderId(folder.folderId)
          setCurrentPath("")
        }}
      />

      <OfficeLocalFileSendDialog
        fileRefs={sendTargetRefs}
        onClose={() => setSendTargetRefs(null)}
        onHandoff={(payload) => {
          setPreviewFileRef(null)
          clearSelectionWithNotice()
          onHandoff?.(payload)
        }}
      />

      <LocalFolderConfirmDialogs
        removeTarget={removeTarget}
        removing={removing}
        onCloseRemove={() => setRemoveTarget(null)}
        onConfirmRemove={() => void handleConfirmRemove()}
        renameTarget={renameTarget}
        renameDraft={renameDraft}
        renaming={renaming}
        onRenameDraftChange={setRenameDraft}
        onCloseRename={() => setRenameTarget(null)}
        onConfirmRename={() => void handleConfirmRename()}
      />
    </div>
  )
}
