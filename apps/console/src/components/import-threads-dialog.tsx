import * as React from "react"
import {
  AlertTriangleIcon,
  CheckIcon,
  FolderKeyIcon,
  FolderSearchIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  SearchIcon,
  XIcon,
} from "lucide-react"
import { ImportThreadsConfirmModals } from "@/components/import-threads-modals"
import { ImportThreadGroupSection } from "@/components/import-threads-row"
import { ModelBrandIcon } from "@/components/model-brand-icon"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { toast } from "@/components/ui/toast"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useSessionImportQueue } from "@/hooks/use-session-import-queue"
import { isAbortError } from "@/lib/gateway-api"
import {
  collectUnauthorizedWorkspaces,
  filterImportableThreadGroups,
  getProviderDisplayName,
  normalizeImportableThreadsSnapshot,
  type NormalizedImportableThreadGroup,
  type NormalizedImportableThreadItem,
} from "@/lib/importable-threads"
import {
  sessionsApi,
  type ImportableThreadSourceSummary,
  type SessionSummaryItem,
} from "@/lib/sessions-api"
import { cn } from "@/lib/utils"

/**
 * Console「本地 CLI 历史会话导入工作台」：
 * - 桌面 860px 三段固定骨架 + 375px 窄屏近全屏自适应，暖纸浅色 / 暖炭深色双主题；
 * - 完整对接 GET /importable-threads (sources + groups) 与 POST /sessions/import { async: true } + 轮询 import-jobs/:jobId；
 * - 严格 3 路并发池、未授权目录显式授权护栏（默认不勾选）、不强关弹窗、刷新保留进行中/完成态。
 */
export function ImportThreadsDialog({
  open,
  onOpenChange,
  onImported,
  onOpenSession,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** 导入成功回调（用于静默刷新侧边栏列表；如未传 onOpenSession 则兼作打开回调）。 */
  onImported: (session: SessionSummaryItem) => void
  /** 点击「打开」直达已有或刚导入会话并关闭工作台。 */
  onOpenSession?: (sessionId: string, session?: SessionSummaryItem) => void
}) {
  const [loading, setLoading] = React.useState(false)
  const [loadError, setLoadError] = React.useState("")
  const [groups, setGroups] = React.useState<NormalizedImportableThreadGroup[]>([])
  const [sources, setSources] = React.useState<ImportableThreadSourceSummary[]>([])
  const [totalCount, setTotalCount] = React.useState(0)

  const [providerFilter, setProviderFilter] = React.useState("all")
  const [query, setQuery] = React.useState("")
  const [hideImported, setHideImported] = React.useState(false)
  const [selectedOnly, setSelectedOnly] = React.useState(false)

  const [collapsedGroups, setCollapsedGroups] = React.useState<Record<string, boolean>>({})
  const [expandedGroups, setExpandedGroups] = React.useState<Record<string, boolean>>({})
  const [selectedKeys, setSelectedKeys] = React.useState<Set<string>>(() => new Set())
  const [authorizeWorkspaceBatch, setAuthorizeWorkspaceBatch] = React.useState(false)

  const [singleAuthPrompt, setSingleAuthPrompt] =
    React.useState<NormalizedImportableThreadItem | null>(null)
  const [closeConfirmOpen, setCloseConfirmOpen] = React.useState(false)

  const lastClickedKeyRef = React.useRef<string | null>(null)
  const listAbortRef = React.useRef<AbortController | null>(null)
  const mountedRef = React.useRef(true)

  const clearSelectedKeys = React.useCallback((keys: string[]) => {
    setSelectedKeys((prev) => {
      let changed = false
      const next = new Set(prev)
      for (const key of keys) {
        if (next.delete(key)) changed = true
      }
      return changed ? next : prev
    })
  }, [])

  const {
    runtimeByKey,
    runtimeStats,
    importedKeys,
    enqueueImports,
    stopAllImportWork,
  } = useSessionImportQueue({
    onImported,
    onClearSelectedKeys: clearSelectedKeys,
  })

  React.useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      listAbortRef.current?.abort()
    }
  }, [])

  const loadThreads = React.useCallback(async () => {
    listAbortRef.current?.abort()
    const ctrl = new AbortController()
    listAbortRef.current = ctrl
    setLoading(true)
    setLoadError("")
    try {
      const resp = await sessionsApi.listImportableThreads(ctrl.signal)
      if (ctrl.signal.aborted || !mountedRef.current) return
      const snap = normalizeImportableThreadsSnapshot(resp)
      setGroups(snap.groups)
      setSources(snap.sources)
      setTotalCount(snap.totalCount)
    } catch (err) {
      if (isAbortError(err) || !mountedRef.current) return
      const message = err instanceof Error ? err.message : "读取历史会话失败，请重试"
      setLoadError(message)
      toast.add({
        title: "读取可导入历史会话失败",
        description: message,
        type: "error",
      })
    } finally {
      if (!ctrl.signal.aborted && mountedRef.current) {
        setLoading(false)
      }
    }
  }, [])

  React.useEffect(() => {
    if (open) {
      void loadThreads()
    } else {
      listAbortRef.current?.abort()
      setSingleAuthPrompt(null)
      setCloseConfirmOpen(false)
    }
  }, [open, loadThreads])

  const allItemsByKey = React.useMemo(() => {
    const map = new Map<string, NormalizedImportableThreadItem>()
    for (const group of groups) {
      for (const item of group.items) {
        map.set(item.key, item)
      }
    }
    return map
  }, [groups])

  const filteredGroups = React.useMemo(
    () =>
      filterImportableThreadGroups(groups, {
        providerFilter,
        query,
        hideImported,
        selectedOnly,
        selectedKeys,
        importedKeys,
      }),
    [groups, providerFilter, query, hideImported, selectedOnly, selectedKeys, importedKeys]
  )

  const visibleSelectableFlatKeys = React.useMemo(() => {
    const keys: string[] = []
    for (const group of filteredGroups) {
      if (collapsedGroups[group.key] && !query.trim()) continue
      for (const item of group.items) {
        const rt = runtimeByKey[item.key]
        const imported = item.alreadyImported || rt?.status === "completed"
        const inFlight =
          rt?.status === "queued" || rt?.status === "reading" || rt?.status === "persisting"
        if (!imported && !inFlight) keys.push(item.key)
      }
    }
    return keys
  }, [filteredGroups, collapsedGroups, query, runtimeByKey])

  const visibleKeySet = React.useMemo(() => {
    const set = new Set<string>()
    for (const group of filteredGroups) {
      for (const item of group.items) set.add(item.key)
    }
    return set
  }, [filteredGroups])

  const selectedItems = React.useMemo(() => {
    const out: NormalizedImportableThreadItem[] = []
    for (const key of selectedKeys) {
      const item = allItemsByKey.get(key)
      if (!item) continue
      const rt = runtimeByKey[key]
      if (item.alreadyImported || rt?.status === "completed") continue
      out.push(item)
    }
    return out
  }, [selectedKeys, allItemsByKey, runtimeByKey])

  const hiddenSelectedCount = React.useMemo(() => {
    let count = 0
    for (const item of selectedItems) {
      if (!visibleKeySet.has(item.key)) count += 1
    }
    return count
  }, [selectedItems, visibleKeySet])

  const unauthorizedSelectedDirs = React.useMemo(
    () => collectUnauthorizedWorkspaces(selectedItems),
    [selectedItems]
  )

  const errorSources = React.useMemo(
    () => sources.filter((src) => src.status === "error"),
    [sources]
  )

  const handleToggleSelect = React.useCallback(
    (item: NormalizedImportableThreadItem, shiftKey: boolean) => {
      setSelectedKeys((prev) => {
        const next = new Set(prev)
        if (shiftKey && lastClickedKeyRef.current) {
          const fromIdx = visibleSelectableFlatKeys.indexOf(lastClickedKeyRef.current)
          const toIdx = visibleSelectableFlatKeys.indexOf(item.key)
          if (fromIdx !== -1 && toIdx !== -1) {
            const [start, end] = fromIdx <= toIdx ? [fromIdx, toIdx] : [toIdx, fromIdx]
            const shouldCheck = !prev.has(item.key)
            for (let i = start; i <= end; i += 1) {
              const k = visibleSelectableFlatKeys[i]!
              if (shouldCheck) next.add(k)
              else next.delete(k)
            }
            lastClickedKeyRef.current = item.key
            return next
          }
        }
        if (next.has(item.key)) next.delete(item.key)
        else next.add(item.key)
        lastClickedKeyRef.current = item.key
        return next
      })
    },
    [visibleSelectableFlatKeys]
  )

  const handleToggleGroupSelect = React.useCallback(
    (selectableItems: NormalizedImportableThreadItem[], shouldSelectAll: boolean) => {
      setSelectedKeys((prev) => {
        const next = new Set(prev)
        for (const item of selectableItems) {
          if (shouldSelectAll) next.add(item.key)
          else next.delete(item.key)
        }
        return next
      })
    },
    []
  )

  const handleImportSingle = React.useCallback(
    (item: NormalizedImportableThreadItem) => {
      if (item.workspacePath && !item.workspaceAuthorized) {
        setSingleAuthPrompt(item)
        return
      }
      enqueueImports([item], false)
    },
    [enqueueImports]
  )

  const handleRetrySingle = React.useCallback(
    (item: NormalizedImportableThreadItem) => {
      const prevAuth = Boolean(runtimeByKey[item.key]?.authorizeWorkspace)
      enqueueImports([item], prevAuth)
    },
    [enqueueImports, runtimeByKey]
  )

  const handleRetryAllFailed = React.useCallback(() => {
    for (const key of runtimeStats.failedKeys) {
      const item = allItemsByKey.get(key)
      if (!item) continue
      const prevAuth = Boolean(runtimeByKey[key]?.authorizeWorkspace)
      enqueueImports([item], prevAuth)
    }
  }, [runtimeStats.failedKeys, allItemsByKey, runtimeByKey, enqueueImports])

  const handleBatchImport = React.useCallback(() => {
    if (selectedItems.length === 0) return
    enqueueImports(selectedItems, authorizeWorkspaceBatch)
    setAuthorizeWorkspaceBatch(false)
    setSelectedOnly(false)
  }, [selectedItems, authorizeWorkspaceBatch, enqueueImports])

  const handleOpenTargetSession = React.useCallback(
    (sessionId: string, session?: SessionSummaryItem) => {
      onOpenChange(false)
      if (onOpenSession) {
        onOpenSession(sessionId, session)
      } else if (session) {
        onImported(session)
      }
    },
    [onOpenChange, onOpenSession, onImported]
  )

  const requestClose = React.useCallback(() => {
    if (runtimeStats.inFlight > 0) {
      setCloseConfirmOpen(true)
      return
    }
    onOpenChange(false)
  }, [runtimeStats.inFlight, onOpenChange])

  const handleDialogOpenChange = React.useCallback(
    (nextOpen: boolean) => {
      if (nextOpen) {
        onOpenChange(true)
        return
      }
      requestClose()
    },
    [onOpenChange, requestClose]
  )

  const confirmBackgroundClose = React.useCallback(() => {
    stopAllImportWork()
    setCloseConfirmOpen(false)
    onOpenChange(false)
  }, [stopAllImportWork, onOpenChange])

  const isSearching = Boolean(query.trim())
  const hasActiveFilters =
    providerFilter !== "all" || isSearching || hideImported || selectedOnly

  const clearFilters = () => {
    setProviderFilter("all")
    setQuery("")
    setHideImported(false)
    setSelectedOnly(false)
  }

  return (
    <>
      <Dialog open={open} onOpenChange={handleDialogOpenChange}>
        <DialogContent
          showCloseButton={false}
          className="flex h-[92dvh] w-[calc(100vw-16px)] max-w-none flex-col gap-0 overflow-hidden rounded-[var(--radius-2xl)] border-0 p-0 sm:h-[min(82dvh,720px)] sm:w-[min(860px,calc(100vw-24px))] sm:max-w-[860px]"
        >
          {/* 吸顶区（Sticky Header）：零废话副标题 */}
          <div className="shrink-0 border-b border-border/70 bg-card">
            <div className="flex h-[52px] items-center justify-between gap-3 px-4">
              <div className="flex min-w-0 items-baseline gap-2.5">
                <DialogTitle className="truncate text-[15px] font-semibold text-foreground">
                  导入本地 CLI 历史会话
                </DialogTitle>
                {!loading && totalCount > 0 && (
                  <span className="shrink-0 font-mono text-[11.5px] text-muted-foreground tabular-nums">
                    共 {totalCount} 条
                  </span>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        disabled={loading}
                        aria-label="刷新"
                        onClick={() => void loadThreads()}
                      />
                    }
                  >
                    <RefreshCwIcon className={cn("size-4", loading && "animate-spin")} />
                  </TooltipTrigger>
                  <TooltipContent side="bottom">刷新</TooltipContent>
                </Tooltip>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  aria-label="关闭"
                  onClick={requestClose}
                >
                  <XIcon className="size-4" />
                </Button>
              </div>
            </div>

            {sources.length > 0 && (
              <div className="flex items-center gap-1.5 overflow-x-auto px-4 pb-2.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                <button
                  type="button"
                  onClick={() => setProviderFilter("all")}
                  className={cn(
                    "inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition-colors",
                    providerFilter === "all"
                      ? "bg-primary text-primary-foreground"
                      : "bg-muted/80 text-foreground hover:bg-accent"
                  )}
                >
                  <span>全部</span>
                  <span
                    className={cn(
                      "font-mono text-[11px] tabular-nums",
                      providerFilter === "all"
                        ? "text-primary-foreground/80"
                        : "text-muted-foreground"
                    )}
                  >
                    {totalCount}
                  </span>
                </button>

                {sources.map((src) => {
                  const active = providerFilter === src.provider
                  const isDisabled = src.status === "disabled" || !src.enabled
                  const isError = src.status === "error"
                  const label = getProviderDisplayName(src.provider)

                  const pill = (
                    <button
                      key={src.provider}
                      type="button"
                      disabled={isDisabled}
                      onClick={() => {
                        if (!isDisabled) setProviderFilter(src.provider)
                      }}
                      className={cn(
                        "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition-colors",
                        isDisabled
                          ? "cursor-not-allowed bg-muted/60 text-muted-foreground opacity-45"
                          : active
                            ? "cursor-pointer bg-primary text-primary-foreground"
                            : "cursor-pointer bg-muted/80 text-foreground hover:bg-accent"
                      )}
                    >
                      <ModelBrandIcon provider={src.provider} providerLabel={label} size={14} />
                      <span>{label}</span>
                      <span
                        className={cn(
                          "font-mono text-[11px] tabular-nums",
                          active ? "text-primary-foreground/80" : "text-muted-foreground"
                        )}
                      >
                        {src.itemCount}
                      </span>
                      {isError && <span aria-label="异常" className="size-1.5 rounded-full bg-warning" />}
                    </button>
                  )

                  return isDisabled ? (
                    <Tooltip key={src.provider}>
                      <TooltipTrigger render={pill} />
                      <TooltipContent side="bottom">未启用</TooltipContent>
                    </Tooltip>
                  ) : (
                    pill
                  )
                })}
              </div>
            )}

            {errorSources.map((src) => {
              const name = getProviderDisplayName(src.provider)
              return (
                <div
                  key={`err:${src.provider}`}
                  className="mx-4 mb-2.5 flex min-h-[34px] items-center justify-between gap-2 rounded-lg bg-warning-soft px-3 py-1.5 text-xs text-warning-foreground"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <AlertTriangleIcon className="size-3.5 shrink-0" />
                    <span className="truncate">
                      {src.message || `${name} 扫描超时，其余来源可正常使用`}
                    </span>
                  </div>
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={loading}
                    onClick={() => void loadThreads()}
                    className="h-6 shrink-0 px-2 text-xs text-warning-foreground hover:bg-warning/15"
                  >
                    重试
                  </Button>
                </div>
              )
            })}

            <div className="flex flex-wrap items-center gap-2.5 px-4 pb-3">
              <div className="relative min-w-[200px] flex-1">
                <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="搜索标题、摘要、目录或 ID…"
                  aria-label="搜索标题、摘要、目录或 ID…"
                  className="h-8 w-full rounded-[var(--radius-lg)] border-0 bg-[var(--input-bg)] pr-8 pl-8 text-xs text-foreground shadow-[var(--rc-elev-input)] placeholder:text-muted-foreground focus-visible:shadow-[var(--rc-elev-input-focus)] focus-visible:outline-none"
                />
                {query && (
                  <button
                    type="button"
                    aria-label="清空搜索"
                    onClick={() => setQuery("")}
                    className="absolute top-1/2 right-2 grid size-5 -translate-y-1/2 cursor-pointer place-items-center rounded text-muted-foreground hover:text-foreground"
                  >
                    <XIcon className="size-3.5" />
                  </button>
                )}
              </div>

              <label className="inline-flex cursor-pointer items-center gap-2 text-[12.5px] text-muted-foreground select-none">
                <Switch
                  size="sm"
                  checked={hideImported}
                  onCheckedChange={(checked) => setHideImported(Boolean(checked))}
                />
                <span>隐藏已导入</span>
              </label>
            </div>
          </div>

          {/* 主列表区（独立滚动，L0 bg-background 衬托 L1 bg-card 分组浮面） */}
          <div className="min-h-0 flex-1 overflow-y-auto bg-background p-3 sm:p-4">
            {loading && groups.length === 0 ? (
              <div className="flex h-full min-h-[240px] flex-col items-center justify-center gap-2.5 text-xs text-muted-foreground">
                <Spinner className="size-4" />
                <span>正在扫描本地历史会话…</span>
              </div>
            ) : loadError && groups.length === 0 ? (
              <div className="flex h-full min-h-[240px] flex-col items-center justify-center gap-3 text-center">
                <span className="grid size-10 place-items-center rounded-full bg-destructive-soft text-destructive-foreground">
                  <AlertTriangleIcon className="size-5" />
                </span>
                <p className="max-w-sm text-xs text-foreground">{loadError}</p>
                <Button type="button" size="sm" variant="secondary" onClick={() => void loadThreads()}>
                  <RotateCcwIcon data-icon="inline-start" className="size-3.5" />
                  重新扫描
                </Button>
              </div>
            ) : groups.length === 0 ? (
              <div className="flex h-full min-h-[240px] flex-col items-center justify-center gap-3 text-center">
                <span className="grid size-10 place-items-center rounded-full bg-muted text-muted-foreground">
                  <FolderSearchIcon className="size-5" />
                </span>
                <p className="text-xs text-muted-foreground">未发现本地 CLI 历史会话</p>
                <Button type="button" size="sm" variant="secondary" onClick={() => void loadThreads()}>
                  <RefreshCwIcon data-icon="inline-start" className="size-3.5" />
                  重新扫描
                </Button>
              </div>
            ) : filteredGroups.length === 0 ? (
              <div className="flex h-full min-h-[240px] flex-col items-center justify-center gap-3 text-center">
                <p className="text-xs text-muted-foreground">当前筛选条件下无匹配会话</p>
                {hasActiveFilters && (
                  <Button type="button" size="sm" variant="secondary" onClick={clearFilters}>
                    清空筛选
                  </Button>
                )}
              </div>
            ) : (
              <div className="flex flex-col gap-2.5">
                {filteredGroups.map((group) => (
                  <ImportThreadGroupSection
                    key={group.key}
                    group={group}
                    collapsed={Boolean(collapsedGroups[group.key]) && !isSearching}
                    expanded={Boolean(expandedGroups[group.key])}
                    isSearching={isSearching}
                    selectedKeys={selectedKeys}
                    runtimeByKey={runtimeByKey}
                    onToggleCollapse={(key) =>
                      setCollapsedGroups((prev) => ({ ...prev, [key]: !prev[key] }))
                    }
                    onExpandGroup={(key) =>
                      setExpandedGroups((prev) => ({ ...prev, [key]: true }))
                    }
                    onToggleGroupSelect={handleToggleGroupSelect}
                    onToggleSelect={handleToggleSelect}
                    onImportSingle={handleImportSingle}
                    onRetrySingle={handleRetrySingle}
                    onOpenSession={handleOpenTargetSession}
                  />
                ))}
              </div>
            )}
          </div>

          {/* 吸底区（Sticky Footer） */}
          <div className="shrink-0 bg-card">
            {unauthorizedSelectedDirs.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-warning-border/60 bg-warning-soft px-4 py-2.5">
                <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-[12.5px] font-medium text-warning-foreground select-none">
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={authorizeWorkspaceBatch}
                    onClick={() => setAuthorizeWorkspaceBatch((prev) => !prev)}
                    className={cn(
                      "grid size-4 shrink-0 cursor-pointer place-items-center rounded-[4px] border transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      authorizeWorkspaceBatch
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-warning-foreground/50 bg-card"
                    )}
                  >
                    {authorizeWorkspaceBatch && <CheckIcon className="size-3 stroke-[2.5]" />}
                  </button>
                  <span className="min-w-0">
                    同时授权涉及的 {unauthorizedSelectedDirs.length} 个项目目录，导入后可直接继续对话
                  </span>
                </label>

                <Popover>
                  <PopoverTrigger
                    render={
                      <Button
                        type="button"
                        size="xs"
                        variant="ghost"
                        className="h-6 shrink-0 gap-1 px-2 text-xs text-warning-foreground hover:bg-warning/15"
                      />
                    }
                  >
                    <FolderKeyIcon className="size-3.5" />
                    <span>查看目录</span>
                  </PopoverTrigger>
                  <PopoverContent align="end" side="top" className="w-80 max-w-[calc(100vw-32px)] p-3">
                    <div className="flex flex-col gap-1.5">
                      {unauthorizedSelectedDirs.map((dir) => (
                        <div
                          key={dir}
                          className="rounded-md bg-muted px-2 py-1 font-mono text-[11px] break-all text-foreground"
                        >
                          {dir}
                        </div>
                      ))}
                    </div>
                  </PopoverContent>
                </Popover>
              </div>
            )}

            <div className="flex flex-col gap-2.5 border-t border-border/70 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                {selectedItems.length > 0 && (
                  <>
                    <span className="font-medium text-foreground tabular-nums">
                      {hiddenSelectedCount > 0
                        ? `已选 ${selectedItems.length} 项（含 ${hiddenSelectedCount} 项在当前筛选外）`
                        : `已选 ${selectedItems.length} 项`}
                    </span>
                    {hiddenSelectedCount > 0 && (
                      <button
                        type="button"
                        onClick={() => setSelectedOnly((prev) => !prev)}
                        className="cursor-pointer rounded-md px-1.5 py-0.5 text-xs font-medium text-foreground hover:bg-accent"
                      >
                        {selectedOnly ? "查看全部" : "仅看已选"}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedKeys(new Set())
                        setSelectedOnly(false)
                      }}
                      className="cursor-pointer rounded-md px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
                    >
                      清空
                    </button>
                  </>
                )}

                {runtimeStats.inFlight > 0 && (
                  <span className="font-mono text-xs text-muted-foreground tabular-nums">
                    导入中 {runtimeStats.active}/{runtimeStats.inFlight} · 排队 {runtimeStats.queued}
                  </span>
                )}

                {runtimeStats.failedKeys.length > 0 && (
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    onClick={handleRetryAllFailed}
                    className="h-7 gap-1 px-2 text-xs text-destructive-foreground hover:bg-destructive-soft"
                  >
                    <RotateCcwIcon className="size-3" />
                    <span>重试失败项 ({runtimeStats.failedKeys.length})</span>
                  </Button>
                )}
              </div>

              <div className="flex shrink-0 items-center justify-end gap-2">
                <Button type="button" size="sm" variant="ghost" onClick={requestClose}>
                  关闭
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={selectedItems.length === 0}
                  onClick={handleBatchImport}
                  className="min-h-9 sm:min-h-8"
                >
                  {selectedItems.length > 0 ? `批量导入 (${selectedItems.length})` : "批量导入"}
                </Button>
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <ImportThreadsConfirmModals
        singleAuthPrompt={singleAuthPrompt}
        onCloseSingleAuth={() => setSingleAuthPrompt(null)}
        onConfirmSingleImport={(target, authorizeWorkspace) =>
          enqueueImports([target], authorizeWorkspace)
        }
        closeConfirmOpen={closeConfirmOpen}
        onCloseConfirmOpenChange={setCloseConfirmOpen}
        inFlightCount={runtimeStats.inFlight}
        queuedCount={runtimeStats.queued}
        onConfirmBackgroundClose={confirmBackgroundClose}
      />
    </>
  )
}
