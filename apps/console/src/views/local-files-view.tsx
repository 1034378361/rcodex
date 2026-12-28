import * as React from "react"
import {
  AlertCircleIcon,
  ArrowLeftIcon,
  ChevronsDownUpIcon,
  ClockIcon,
  FileCodeIcon,
  FileIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  FilmIcon,
  FolderIcon,
  FolderPlusIcon,
  ImageIcon,
  LockIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  SparklesIcon,
  XIcon,
} from "lucide-react"
import { LazyFileTree } from "@/components/lazy-file-tree"
import {
  AddLocalFolderDialog,
  RemoveLocalFolderDialog,
} from "@/components/local-files/local-file-dialogs"
import {
  LocalFilePreview,
  type SelectedLocalFile,
} from "@/components/local-files/local-file-preview"
import type { QuoteTargetSelection } from "@/components/local-files/quote-to-chat-popover"
import { Button } from "@/components/ui/button"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useLazyFileTree } from "@/hooks/use-lazy-file-tree"
import { useRequestEpoch } from "@/hooks/use-request-epoch"
import type { PendingLocalFilesTarget } from "@/lib/file-access-errors"
import { isAbortError, type BotGroup, type TaskBot } from "@/lib/gateway-api"
import { useI18n } from "@/lib/i18n"
import {
  classifyLocalFile,
  formatLocalFileErrorMessage,
  formatLocalFileSize,
  groupFilesystemRoots,
  isLikelySensitiveFileName,
  isSensitiveLocalFileError,
  pickFallbackRootAfterRemove,
  resolveRootDisplayLabel,
  type FilesystemRootItem,
  type FilesystemRootsSnapshotLike,
} from "@/lib/local-files"
import { sessionsApi, type WorkspaceDirectoryEntry } from "@/lib/sessions-api"
import { cn } from "@/lib/utils"
import {
  SIDEBAR_ITEM_ACTIVE_CLASS,
  SIDEBAR_ITEM_BASE_CLASS,
  SIDEBAR_ITEM_INACTIVE_CLASS,
  SIDEBAR_RAIL_SURFACE_CLASS,
} from "@/lib/sidebar-item-style"

type LocalTreeEntry = WorkspaceDirectoryEntry & { path: string }
type SearchHit = { name: string; path: string; size?: number; modifiedAt?: string }

function renderTreeFileIcon(name: string) {
  if (isLikelySensitiveFileName(name)) {
    return <LockIcon className="size-3.5 shrink-0 text-muted-foreground/70" />
  }
  const kind = classifyLocalFile(name)
  if (kind === "markdown") return <FileTextIcon className="size-3.5 shrink-0 text-info-foreground/85" />
  if (kind === "image" || kind === "svg") return <ImageIcon className="size-3.5 shrink-0 text-success-foreground/85" />
  if (kind === "video") return <FilmIcon className="size-3.5 shrink-0 text-success-foreground/85" />
  if (kind === "csv" || kind === "tsv") return <FileSpreadsheetIcon className="size-3.5 shrink-0 text-success-foreground" />
  if (kind === "code" || kind === "html") return <FileCodeIcon className="size-3.5 shrink-0 text-foreground/75" />
  if (kind === "binary") return <FileIcon className="size-3.5 shrink-0 text-muted-foreground" />
  return <FileTextIcon className="size-3.5 shrink-0 text-muted-foreground" />
}

function RootItemIcon({ kind, className }: { kind: FilesystemRootItem["kind"]; className?: string }) {
  if (kind === "builtin_tmp") return <ClockIcon className={className} />
  if (kind === "builtin_agy" || kind === "builtin_codex" || kind === "builtin_claude") {
    return <SparklesIcon className={className} />
  }
  return <FolderIcon className={className} />
}

/**
 * Console「本地文件（#files）」独立一级只读浏览视图：
 * - 桌面端双栏（左 292px 目录与文件树 + 右全格式只读预览），窄屏单栏下钻并完整保留左栏展开与滚动状态；
 * - 严禁提供编辑、重命名、新建或删除本机原文件入口，移除目录仅移除快捷入口并温和安抚。
 */
export function LocalFilesView({
  bots,
  groups,
  onQuoteToChat,
  initialTarget,
  onClearInitialTarget,
  onReturnToOrigin,
}: {
  bots: TaskBot[]
  groups: BotGroup[]
  onQuoteToChat: (target: QuoteTargetSelection, absolutePath: string) => void
  initialTarget?: PendingLocalFilesTarget | null
  onClearInitialTarget?: () => void
  onReturnToOrigin?: (returnHash: string) => void
}) {
  const { t } = useI18n()
  const [rootsSnapshot, setRootsSnapshot] = React.useState<FilesystemRootsSnapshotLike | null>(null)
  const [loadingRoots, setLoadingRoots] = React.useState(true)
  const [activeRootPath, setActiveRootPath] = React.useState("")
  const [selectedFile, setSelectedFile] = React.useState<SelectedLocalFile | null>(null)
  const [mobileShowPreview, setMobileShowPreview] = React.useState(false)
  const [dirHighlight, setDirHighlight] = React.useState("")
  const [returnBanner, setReturnBanner] = React.useState<{ hash: string; label: string } | null>(null)
  const dirHighlightTimerRef = React.useRef<number | null>(null)
  const pendingExpandRef = React.useRef<{ rootPath: string; relativePath: string } | null>(null)
  const handledTargetNonceRef = React.useRef<number>(0)

  const triggerDirHighlight = React.useCallback((dirPath: string) => {
    if (dirHighlightTimerRef.current !== null) {
      window.clearTimeout(dirHighlightTimerRef.current)
      dirHighlightTimerRef.current = null
    }
    if (!dirPath) {
      setDirHighlight("")
      return
    }
    setDirHighlight(dirPath)
    dirHighlightTimerRef.current = window.setTimeout(() => {
      setDirHighlight("")
      dirHighlightTimerRef.current = null
    }, 1500)
  }, [])

  React.useEffect(() => () => {
    if (dirHighlightTimerRef.current !== null) {
      window.clearTimeout(dirHighlightTimerRef.current)
    }
  }, [])

  const [addDialogOpen, setAddDialogOpen] = React.useState(false)
  const [pendingRemoveRoot, setPendingRemoveRoot] = React.useState<FilesystemRootItem | null>(null)
  const [removingRoot, setRemovingRoot] = React.useState(false)

  const [sortMode, setSortMode] = React.useState<"mtime" | "name">("mtime")
  const [searchInput, setSearchInput] = React.useState("")
  const [debouncedQuery, setDebouncedQuery] = React.useState("")
  const [searchResults, setSearchResults] = React.useState<SearchHit[]>([])
  const [searching, setSearching] = React.useState(false)
  const [searchError, setSearchError] = React.useState("")
  const [rootListError, setRootListError] = React.useState<{
    sensitive: boolean
    message: string
  } | null>(null)

  const searchEpoch = useRequestEpoch()
  const leftScrollRef = React.useRef<HTMLDivElement | null>(null)
  const savedScrollTopRef = React.useRef(0)

  const groupedRoots = React.useMemo(() => groupFilesystemRoots(rootsSnapshot), [rootsSnapshot])
  const activeRootItem = React.useMemo(
    () => groupedRoots.allItems.find((item) => item.path === activeRootPath) ?? null,
    [groupedRoots.allItems, activeRootPath]
  )

  const loadRoots = React.useCallback(async (preferredPath?: string) => {
    setLoadingRoots(true)
    try {
      const snap = await sessionsApi.listFilesystemRoots()
      setRootsSnapshot(snap)
      const grouped = groupFilesystemRoots(snap)
      setActiveRootPath((prev) => {
        if (preferredPath && grouped.allItems.some((item) => item.path === preferredPath)) {
          return preferredPath
        }
        if (prev && grouped.allItems.some((item) => item.path === prev)) {
          return prev
        }
        // 默认不自动选中或展开任何目录（避免 /tmp 等万级目录在进入页面时直接拉取卡死），由用户点击加载。
        return ""
      })
    } catch (err) {
      toast.add({
        title: t("无法读取本地目录列表"),
        description: formatLocalFileErrorMessage(err, t("请稍后重试")),
        type: "error",
      })
    } finally {
      setLoadingRoots(false)
    }
  }, [t])

  React.useEffect(() => {
    void loadRoots()
  }, [loadRoots])

  const tree = useLazyFileTree<LocalTreeEntry>({
    scopeKey: activeRootPath ? `${activeRootPath}\0${sortMode}` : "__empty__",
    loadDir: async (targetRelPath, signal, options) => {
      try {
        const resp = await sessionsApi.listWorkspaceDir(activeRootPath, targetRelPath, signal, {
          sort: sortMode,
          offset: options?.offset ?? 0,
          limit: 200,
          refresh: options?.refresh,
        })
        if (!targetRelPath) setRootListError(null)
        return {
          entries: resp.entries.map((entry) => ({
            ...entry,
            path: entry.relativePath,
          })),
          truncated: resp.truncated,
          totalCount: resp.totalCount,
          hasMore: resp.hasMore,
          nextOffset: resp.nextOffset,
        }
      } catch (err) {
        if (!targetRelPath && !isAbortError(err)) {
          setRootListError({
            sensitive: isSensitiveLocalFileError(err),
            message: isSensitiveLocalFileError(err)
              ? formatLocalFileErrorMessage(err)
              : t("无法访问该目录"),
          })
        }
        throw err
      }
    },
  })

  // 仅当用户手动选中根目录或切换排序后触发根目录加载，并清理过期搜索与错误状态；
  // 若来自外部目录链接定位，则严格仅沿 relativePath 路径链逐级展开并高亮。
  const openRoot = tree.openRoot
  const openDirectoryPath = tree.openDirectoryPath
  React.useEffect(() => {
    setRootListError(null)
    setSearchInput("")
    setDebouncedQuery("")
    setSearchResults([])
    setSearchError("")
    if (!activeRootPath) return
    const pending = pendingExpandRef.current
    if (pending && pending.rootPath === activeRootPath) {
      pendingExpandRef.current = null
      void openDirectoryPath(pending.relativePath).then((res) => {
        const target = res.reached ? pending.relativePath : res.fallbackParent
        if (target) triggerDirHighlight(target)
        if (!res.reached && pending.relativePath) {
          toast.add({
            title: t("找不到目标文件夹，已定位至上级目录"),
            type: "info",
          })
        }
      })
      return
    }
    void openRoot()
  }, [activeRootPath, sortMode, openRoot, openDirectoryPath, triggerDirHighlight, t])

  // 响应从对话消息目录链接跳转进入 #files 的一次性定位请求
  React.useEffect(() => {
    if (!initialTarget || initialTarget.nonce === handledTargetNonceRef.current) return
    handledTargetNonceRef.current = initialTarget.nonce
    setSelectedFile(null)
    setMobileShowPreview(false)
    if (initialTarget.returnHash) {
      setReturnBanner({
        hash: initialTarget.returnHash,
        label: initialTarget.returnLabel || "返回原对话",
      })
    }
    pendingExpandRef.current = {
      rootPath: initialTarget.rootPath,
      relativePath: initialTarget.relativePath,
    }
    const alreadyExists = groupedRoots.allItems.some((item) => item.path === initialTarget.rootPath)
    if (alreadyExists) {
      if (activeRootPath === initialTarget.rootPath) {
        pendingExpandRef.current = null
        void openDirectoryPath(initialTarget.relativePath).then((res) => {
          const target = res.reached ? initialTarget.relativePath : res.fallbackParent
          if (target) triggerDirHighlight(target)
          if (!res.reached && initialTarget.relativePath) {
            toast.add({
              title: t("找不到目标文件夹，已定位至上级目录"),
              type: "info",
            })
          }
        })
      } else {
        setActiveRootPath(initialTarget.rootPath)
      }
    } else {
      void loadRoots(initialTarget.rootPath)
    }
    onClearInitialTarget?.()
  }, [
    initialTarget,
    groupedRoots.allItems,
    activeRootPath,
    loadRoots,
    openDirectoryPath,
    triggerDirHighlight,
    onClearInitialTarget,
    t,
  ])

  // 目录内搜索 300ms 防抖
  React.useEffect(() => {
    const trimmed = searchInput.trim()
    if (!trimmed) {
      setDebouncedQuery("")
      setSearchResults([])
      setSearchError("")
      setSearching(false)
      searchEpoch.cancel()
      return
    }
    const timer = window.setTimeout(() => {
      setDebouncedQuery(trimmed)
    }, 300)
    return () => window.clearTimeout(timer)
  }, [searchInput, searchEpoch])

  React.useEffect(() => {
    if (!debouncedQuery || !activeRootPath) return
    const req = searchEpoch.begin()
    setSearching(true)
    setSearchError("")
    void sessionsApi
      .searchWorkspaceFiles(activeRootPath, debouncedQuery, req.signal)
      .then((resp) => {
        if (!req.isCurrent()) return
        setSearchResults(Array.isArray(resp.results) ? resp.results : [])
      })
      .catch((err) => {
        if (!req.isCurrent() || isAbortError(err)) return
        setSearchResults([])
        setSearchError(formatLocalFileErrorMessage(err, t("搜索失败，请重试")))
      })
      .finally(() => {
        if (req.isCurrent()) setSearching(false)
      })
    return () => searchEpoch.cancel()
  }, [activeRootPath, debouncedQuery, searchEpoch, t])

  const handleSelectRoot = React.useCallback((nextPath: string) => {
    if (nextPath === activeRootPath) return
    setReturnBanner(null)
    setActiveRootPath(nextPath)
    setSelectedFile(null)
    setMobileShowPreview(false)
  }, [activeRootPath])

  const handleSelectFile = React.useCallback(
    (entry: { path: string; name: string; size?: number | null }) => {
      if (leftScrollRef.current) {
        savedScrollTopRef.current = leftScrollRef.current.scrollTop
      }
      setSelectedFile({
        rootPath: activeRootPath,
        relativePath: entry.path,
        name: entry.name,
        size: entry.size ?? null,
      })
      setMobileShowPreview(true)
    },
    [activeRootPath]
  )

  const handleBackMobile = React.useCallback(() => {
    setMobileShowPreview(false)
    window.requestAnimationFrame(() => {
      if (leftScrollRef.current) {
        leftScrollRef.current.scrollTop = savedScrollTopRef.current
      }
    })
  }, [])

  const handleRefresh = React.useCallback(() => {
    if (activeRootPath) {
      setRootListError(null)
      void tree.refresh()
    } else {
      void loadRoots()
    }
  }, [activeRootPath, loadRoots, tree])

  const handleFolderAdded = React.useCallback(
    (nextPath: string, snapshot: FilesystemRootsSnapshotLike) => {
      if (snapshot.items || snapshot.roots) {
        setRootsSnapshot((prev) => ({ ...prev, ...snapshot }))
      }
      setActiveRootPath(nextPath)
      setSelectedFile(null)
      setMobileShowPreview(false)
    },
    []
  )

  const handleConfirmRemove = React.useCallback(async () => {
    if (!pendingRemoveRoot || removingRoot) return
    const targetPath = pendingRemoveRoot.path
    setRemovingRoot(true)
    try {
      const result = await sessionsApi.removeFilesystemRoot(targetPath)
      setRootsSnapshot(result)
      setPendingRemoveRoot(null)
      if (activeRootPath === targetPath) {
        const nextRoot = pickFallbackRootAfterRemove(result, targetPath)
        setActiveRootPath(nextRoot)
        setSelectedFile(null)
        setMobileShowPreview(false)
      }
    } catch (err) {
      toast.add({
        title: t("移除目录失败"),
        description: formatLocalFileErrorMessage(err, t("请稍后重试")),
        type: "error",
      })
    } finally {
      setRemovingRoot(false)
    }
  }, [activeRootPath, pendingRemoveRoot, removingRoot, t])

  const isSearching = Boolean(debouncedQuery)
  const selectedRelPath =
    selectedFile && selectedFile.rootPath === activeRootPath ? selectedFile.relativePath : ""

  const renderRootRow = (item: FilesystemRootItem) => {
    const active = item.path === activeRootPath
    const label = resolveRootDisplayLabel(item)
    return (
      <div
        key={item.path}
        className={cn(
          "group flex h-[34px] items-center gap-1.5 px-2 text-[13px]",
          SIDEBAR_ITEM_BASE_CLASS,
          active ? [SIDEBAR_ITEM_ACTIVE_CLASS, "font-medium"] : SIDEBAR_ITEM_INACTIVE_CLASS
        )}
      >
        <button
          type="button"
          title={item.path}
          aria-pressed={active}
          onClick={() => handleSelectRoot(item.path)}
          className="flex min-w-0 flex-1 items-center gap-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
        >
          <RootItemIcon kind={item.kind} className="size-[15px] shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate">{label}</span>
          {(item.kind === "builtin_tmp"
            || item.kind === "builtin_agy"
            || item.kind === "builtin_codex"
            || item.kind === "builtin_claude") && (
            <span className="shrink-0 font-mono text-[11px] text-muted-foreground/75">
              {item.kind === "builtin_tmp"
                ? "/tmp"
                : item.kind === "builtin_agy"
                  ? "brain"
                  : item.path.split(/[\\/]/).filter(Boolean).at(-1) ?? ""}
            </span>
          )}
        </button>
        {item.removable && (
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  aria-label={t("移除目录")}
                  onClick={(e) => {
                    e.stopPropagation()
                    setPendingRemoveRoot(item)
                  }}
                  className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground opacity-100 transition-colors hover:bg-destructive-soft hover:text-destructive-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100"
                />
              }
            >
              <XIcon className="size-3.5" />
            </TooltipTrigger>
            <TooltipContent side="right">{t("移除目录")}</TooltipContent>
          </Tooltip>
        )}
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 min-w-0 overflow-hidden bg-background">
      {/* 左栏：目录切换 + 搜索 + 懒加载文件树 */}
      <aside
        className={cn(
          SIDEBAR_RAIL_SURFACE_CLASS,
          "flex h-full min-h-0 w-full shrink-0 flex-col md:w-[292px] md:border-r md:border-border/60",
          mobileShowPreview && "hidden md:flex"
        )}
      >
        <div className="flex h-[52px] shrink-0 items-center justify-between gap-2 border-b border-border/55 px-3">
          <div className="flex min-w-0 items-center gap-1.5">
            <SidebarTrigger className="-ml-1 md:hidden" />
            <h1 className="truncate text-sm font-semibold text-foreground">{t("本地文件")}</h1>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <Button
              type="button"
              size="xs"
              variant="secondary"
              onClick={() => setAddDialogOpen(true)}
              className="h-7 gap-1 px-2 text-xs"
            >
              <PlusIcon data-icon="inline-start" className="size-3.5" />
              <span>{t("添加")}</span>
            </Button>
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    aria-label={t("刷新")}
                    onClick={handleRefresh}
                    className="size-7"
                  />
                }
              >
                <RefreshCwIcon className="size-3.5" />
              </TooltipTrigger>
              <TooltipContent side="bottom">{t("刷新")}</TooltipContent>
            </Tooltip>
          </div>
        </div>

        {/* 从对话目录链接跳转进入时显示的轻量返回原对话条 */}
        {returnBanner && (
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/45 bg-muted/45 px-2.5 py-1.5">
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={() => {
                const targetHash = returnBanner.hash
                setReturnBanner(null)
                if (onReturnToOrigin) onReturnToOrigin(targetHash)
                else if (targetHash) window.location.hash = targetHash
              }}
              className="h-6 gap-1 px-1.5 text-xs font-medium text-foreground"
            >
              <ArrowLeftIcon className="size-3.5" />
              <span>{t(returnBanner.label)}</span>
            </Button>
            <button
              type="button"
              aria-label={t("关闭")}
              onClick={() => setReturnBanner(null)}
              className="grid size-5 shrink-0 cursor-pointer place-items-center rounded text-muted-foreground hover:text-foreground"
            >
              <XIcon className="size-3" />
            </button>
          </div>
        )}

        {/* 目录切换区（限高独立滚动，保障下方文件树 ≥ 60% 视野） */}
        <div className="max-h-44 shrink-0 overflow-y-auto border-b border-border/45 px-2 py-2">
          {loadingRoots ? (
            <div className="flex flex-col gap-1.5 px-1 py-1">
              <Skeleton className="h-7 w-full rounded-lg" />
              <Skeleton className="h-7 w-4/5 rounded-lg" />
            </div>
          ) : (
            <div className="flex flex-col gap-2.5">
              <div className="flex flex-col gap-0.5">
                <div className="px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                  {t("我的目录")}
                </div>
                {groupedRoots.myFolders.length > 0 ? (
                  groupedRoots.myFolders.map(renderRootRow)
                ) : (
                  <button
                    type="button"
                    onClick={() => setAddDialogOpen(true)}
                    className="flex h-[34px] items-center gap-2 rounded-lg px-2 text-[13px] text-muted-foreground transition-colors hover:bg-accent/55 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    <FolderPlusIcon className="size-[15px] shrink-0" />
                    <span className="truncate">{t("+ 添加本机目录")}</span>
                  </button>
                )}
              </div>

              {groupedRoots.quickAccess.length > 0 && (
                <div className="flex flex-col gap-0.5">
                  <div className="px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                    {t("快捷目录")}
                  </div>
                  {groupedRoots.quickAccess.map(renderRootRow)}
                </div>
              )}
            </div>
          )}
        </div>

        {/* 搜索栏 + 全部折叠 */}
        <div className="flex shrink-0 items-center gap-1.5 px-2.5 pt-2.5 pb-1.5">
          <div className="relative flex min-w-0 flex-1 items-center">
            <SearchIcon className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground" />
            <input
              type="text"
              value={searchInput}
              disabled={!activeRootPath}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder={t("搜索当前目录文件…")}
              aria-label={t("搜索当前目录文件…")}
              className="h-8 w-full rounded-lg bg-card/80 pr-7 pl-8 text-xs text-foreground placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50 dark:bg-muted/80"
            />
            {searchInput && (
              <button
                type="button"
                aria-label={t("清空搜索")}
                onClick={() => setSearchInput("")}
                className="absolute right-1.5 flex size-5 items-center justify-center rounded text-muted-foreground hover:text-foreground"
              >
                <XIcon className="size-3" />
              </button>
            )}
          </div>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={!activeRootPath || isSearching}
            onClick={() => setSortMode((prev) => (prev === "mtime" ? "name" : "mtime"))}
            className="h-8 shrink-0 px-2 text-[11px] text-muted-foreground hover:text-foreground"
          >
            {sortMode === "mtime" ? t("最新") : t("名称")}
          </Button>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  disabled={!activeRootPath || isSearching}
                  aria-label={t("全部折叠")}
                  onClick={tree.collapseAll}
                  className="size-8 shrink-0"
                />
              }
            >
              <ChevronsDownUpIcon className="size-3.5" />
            </TooltipTrigger>
            <TooltipContent side="bottom">{t("全部折叠")}</TooltipContent>
          </Tooltip>
        </div>

        {/* 文件树 / 搜索结果区 */}
        <div ref={leftScrollRef} className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
          {!activeRootPath ? (
            <div className="flex flex-col items-center justify-center gap-2 px-4 py-12 text-center text-xs text-muted-foreground">
              <span>{t("点击上方目录以浏览文件")}</span>
            </div>
          ) : rootListError ? (
            <div className="flex flex-col items-center justify-center gap-2.5 px-4 py-12 text-center">
              <span
                className={cn(
                  "inline-flex size-9 items-center justify-center rounded-full",
                  rootListError.sensitive
                    ? "bg-destructive-soft text-destructive-foreground"
                    : "bg-muted text-muted-foreground"
                )}
              >
                <AlertCircleIcon className="size-4" />
              </span>
              <span className="text-xs font-medium text-foreground">{rootListError.message}</span>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button type="button" size="xs" variant="secondary" onClick={handleRefresh}>
                  {t("重试")}
                </Button>
                {activeRootItem?.removable && (
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    onClick={() => setPendingRemoveRoot(activeRootItem)}
                  >
                    {t("从列表移除")}
                  </Button>
                )}
              </div>
            </div>
          ) : isSearching ? (
            searching ? (
              <div className="flex items-center justify-center gap-2 py-10 text-xs text-muted-foreground">
                <Spinner className="size-3.5" />
                <span>{t("搜索中…")}</span>
              </div>
            ) : searchError ? (
              <div className="px-3 py-8 text-center text-xs text-destructive-foreground">
                {searchError}
              </div>
            ) : searchResults.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 py-12 text-center text-xs text-muted-foreground">
                <span>{t("未找到匹配文件")}</span>
                <Button type="button" size="xs" variant="secondary" onClick={() => setSearchInput("")}>
                  {t("清空搜索")}
                </Button>
              </div>
            ) : (
              <div className="flex flex-col gap-0.5 pt-1" role="list">
                {searchResults.map((hit) => {
                  const selected = selectedRelPath === hit.path
                  const sizeLabel = formatLocalFileSize(hit.size)
                  return (
                    <button
                      key={hit.path}
                      type="button"
                      role="listitem"
                      title={hit.path}
                      onClick={() => handleSelectFile(hit)}
                      className={cn(
                        "flex w-full items-center gap-2 px-2 py-1.5 text-left text-xs",
                        SIDEBAR_ITEM_BASE_CLASS,
                        selected ? [SIDEBAR_ITEM_ACTIVE_CLASS, "font-medium"] : SIDEBAR_ITEM_INACTIVE_CLASS
                      )}
                      aria-current={selected ? "true" : undefined}
                    >
                      {renderTreeFileIcon(hit.name)}
                      <div className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate text-foreground">{hit.name}</span>
                        <span className="truncate font-mono text-[11px] text-muted-foreground">
                          {hit.path}
                        </span>
                      </div>
                      {sizeLabel && (
                        <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">
                          {sizeLabel}
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>
            )
          ) : tree.rootLoading && tree.rows.length === 0 ? (
            <div className="flex flex-col gap-1.5 px-1 pt-2">
              <Skeleton className="h-7 w-full rounded-md" />
              <Skeleton className="h-7 w-5/6 rounded-md" />
              <Skeleton className="h-7 w-3/4 rounded-md" />
            </div>
          ) : tree.rows.length === 0 ? (
            <div className="py-12 text-center text-xs text-muted-foreground">
              {t("当前文件夹为空")}
            </div>
          ) : (
            <div className="flex flex-col gap-1">
              <LazyFileTree
                sidebar
                rows={tree.rows}
                selectedPath={selectedRelPath}
                highlight={dirHighlight || undefined}
                onToggleDir={(dirPath) => void tree.toggleDir(dirPath)}
                onSelectFile={handleSelectFile}
                onRetryDir={(dirPath) => void tree.retryDir(dirPath)}
                onLoadMoreDir={(dirPath) => void tree.loadMoreDir(dirPath)}
                renderFileIcon={(entry) => renderTreeFileIcon(entry.name)}
                renderFileAction={(entry) => {
                  const sizeLabel = formatLocalFileSize(entry.size)
                  return sizeLabel ? (
                    <span className="shrink-0 pr-2 font-mono text-[11px] text-muted-foreground/80 tabular-nums">
                      {sizeLabel}
                    </span>
                  ) : null
                }}
              />
              {tree.rootHasMore && (
                <div className="flex justify-center pt-1.5 pb-1">
                  <Button
                    type="button"
                    size="xs"
                    variant="secondary"
                    disabled={tree.rootLoadingMore}
                    onClick={() => void tree.loadMoreDir("")}
                    className="h-7 gap-1.5 px-3 text-[11px]"
                  >
                    {tree.rootLoadingMore && <Spinner className="size-3" />}
                    <span>
                      {tree.rootLoadingMore
                        ? t("加载中…")
                        : `${t("加载更多")} (${tree.rootEntries.length}/${tree.rootTotalCount})`}
                    </span>
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>
      </aside>

      {/* 右栏：全格式只读预览画布 */}
      <section
        className={cn(
          "min-h-0 min-w-0 flex-1 flex-col bg-card",
          mobileShowPreview ? "flex" : "hidden md:flex"
        )}
      >
        <LocalFilePreview
          file={selectedFile}
          bots={bots}
          groups={groups}
          onBackMobile={handleBackMobile}
          onQuoteToChat={onQuoteToChat}
        />
      </section>

      <AddLocalFolderDialog
        open={addDialogOpen}
        onOpenChange={setAddDialogOpen}
        existingPaths={groupedRoots.allItems.map((item) => item.path)}
        onAdded={handleFolderAdded}
      />

      <RemoveLocalFolderDialog
        target={pendingRemoveRoot}
        onOpenChange={(open) => {
          if (!open) setPendingRemoveRoot(null)
        }}
        pending={removingRoot}
        onConfirm={handleConfirmRemove}
      />
    </div>
  )
}
