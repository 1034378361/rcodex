import * as React from "react"
import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  ChevronUpIcon,
  EyeIcon,
  EyeOffIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  ShieldCheckIcon,
  Trash2Icon,
} from "lucide-react"

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Empty } from "@/components/ui/empty"
import { ItemSeparator } from "@/components/ui/item"
import { Spinner } from "@/components/ui/spinner"
import {
  InitialLoadErrorCard,
  StaleCacheBanner,
} from "@/components/ui/stale-cache-banner"
import { MetaText, StatusDot } from "@/components/ui/tag-meta"
import { toast } from "@/components/ui/toast"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useI18n } from "@/lib/i18n"
import { partitionPinnedActionResponse } from "@/lib/memory-hygiene-batch"
import {
  memoryV2Api,
  type MemoryConflict,
  type MemoryEntrySummary,
  type MemoryHygieneCheckupResponse,
  type MemoryHygienePinnedItem,
  type MemoryHygieneStaleItem,
} from "@/lib/memory-api"
import { cn } from "@/lib/utils"
import {
  MemoryPinnedBadge,
  MemoryScopeBadge,
  formatMemoryRelativeTime,
} from "./memory-domain-badge"
import { MemoryStaleConflictView } from "./memory-stale-conflict-view"

const MAX_BATCH = 50

type HygieneCategory = "stale" | "conflicts" | "pinned"

function formatSavedTokens(chars: number): string {
  const tokens = Math.max(1, Math.round(chars / 2))
  if (tokens >= 1000) return `${(tokens / 1000).toFixed(1)}k`
  return String(tokens)
}

function normalizePinnedReason(item: MemoryHygienePinnedItem, isEnglish: boolean): string {
  if (item.reason?.trim()) return item.reason.trim()
  switch (item.issueType) {
    case "stale_pinned":
      return isEnglish ? "Linked files changed since pinned" : "关联文件已变化，建议核验或降级"
    case "over_limit_cold":
      return isEnglish ? "Rarely used while pinned" : "长期未命中，占用常驻上下文"
    case "duplicate":
      return isEnglish ? "Overlaps with another pinned memory" : "与其他置顶记忆内容重复"
    case "overlong_abstract":
      return isEnglish ? "Summary is too long for pinned context" : "篇幅过长，建议精简摘要或取消置顶"
    case "missing_applicability":
      return isEnglish ? "Missing scope condition" : "建议补充触发范围以减少无关注入"
    default:
      return isEnglish ? "Suggested for cleanup" : "建议降级以释放常驻上下文"
  }
}

export function MemoryHygienePanel(props: {
  refreshTick: number
  projectId?: string
  onOpenEntry: (entry: MemoryEntrySummary) => void
  onOpenTrash?: () => void
  onMutated: () => void
  onTotalChange?: (total: number) => void
}) {
  return <MemoryHygienePanelInner key={props.projectId ?? ""} {...props} />
}

function MemoryHygienePanelInner({
  refreshTick,
  projectId,
  onOpenEntry,
  onOpenTrash,
  onMutated,
  onTotalChange,
}: {
  refreshTick: number
  projectId?: string
  onOpenEntry: (entry: MemoryEntrySummary) => void
  onOpenTrash?: () => void
  onMutated: () => void
  onTotalChange?: (total: number) => void
}) {
  const { isEnglish } = useI18n()
  const [data, setData] = React.useState<MemoryHygieneCheckupResponse | null>(null)
  const [lastSyncedAtMs, setLastSyncedAtMs] = React.useState<number | undefined>(undefined)
  const [loading, setLoading] = React.useState(true)
  const [loadError, setLoadError] = React.useState<unknown>(null)
  const [category, setCategory] = React.useState<HygieneCategory>("stale")
  const [showDetailedConflicts, setShowDetailedConflicts] = React.useState(false)

  // 仅当前体检会话本地忽略的置顶建议 ID（不污染持久化 Schema）
  const [ignoredPinnedIds, setIgnoredPinnedIds] = React.useState<Set<string>>(() => new Set())
  const [selectedIds, setSelectedIds] = React.useState<string[]>([])
  const [expandedPreviewIds, setExpandedPreviewIds] = React.useState<Set<string>>(() => new Set())
  const [busyAction, setBusyAction] = React.useState<string | null>(null)
  const [confirmPinnedTrashOpen, setConfirmPinnedTrashOpen] = React.useState(false)

  const abortRef = React.useRef<AbortController | null>(null)
  const requestSeqRef = React.useRef(0)

  const runCheckup = React.useCallback(async () => {
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    const seq = ++requestSeqRef.current
    setLoading(true)
    setLoadError(null)
    try {
      const res = await memoryV2Api.hygieneCheckup(
        { projectId, limitPerCategory: MAX_BATCH },
        controller.signal,
      )
      if (seq !== requestSeqRef.current) return
      setData(res)
      setLastSyncedAtMs(Date.now())
      setSelectedIds([])
      setLoadError(null)
    } catch (error) {
      if (controller.signal.aborted || seq !== requestSeqRef.current) return
      setLoadError(error)
    } finally {
      if (seq === requestSeqRef.current) setLoading(false)
    }
  }, [projectId])

  React.useEffect(() => {
    void runCheckup()
    return () => {
      abortRef.current?.abort()
    }
  }, [runCheckup, refreshTick])

  const staleItems = React.useMemo(() => data?.staleItems ?? [], [data])
  const conflictItems = React.useMemo(() => data?.conflictItems ?? [], [data])
  const pinnedItems = React.useMemo(
    () => (data?.pinnedItems ?? []).filter((item) => !ignoredPinnedIds.has(item.id)),
    [data, ignoredPinnedIds],
  )

  const staleCount = staleItems.length
  const conflictCount = conflictItems.length
  const pinnedCount = pinnedItems.length
  const totalCount = staleCount + conflictCount + pinnedCount

  React.useEffect(() => {
    if (data) onTotalChange?.(totalCount)
  }, [data, onTotalChange, totalCount])

  const estimatedSavedChars = React.useMemo(() => {
    if (pinnedItems.length === 0 && (data?.summary.estimatedSavedChars ?? 0) === 0) return 0
    return pinnedItems.reduce((sum, item) => sum + (item.estimatedSavedChars || 0), 0)
  }, [data?.summary.estimatedSavedChars, pinnedItems])

  // 若当前分类为空而其他分类仍有条目，初次加载时自动定位到首个非空分类
  const autoPickedRef = React.useRef(false)
  React.useEffect(() => {
    if (!data || autoPickedRef.current) return
    autoPickedRef.current = true
    if (staleCount > 0) setCategory("stale")
    else if (conflictCount > 0) setCategory("conflicts")
    else if (pinnedCount > 0) setCategory("pinned")
  }, [conflictCount, data, pinnedCount, staleCount])

  // 切换分类时清空勾选，避免跨分类误操作
  const handleCategoryChange = (next: HygieneCategory) => {
    if (next === category) return
    setCategory(next)
    setSelectedIds([])
    setShowDetailedConflicts(false)
  }

  const activeListIds = React.useMemo(() => {
    if (category === "stale") return staleItems.map((i) => i.id)
    if (category === "conflicts") return conflictItems.map((i) => i.id)
    return pinnedItems.map((i) => i.id)
  }, [category, conflictItems, pinnedItems, staleItems])

  const selectedSet = React.useMemo(() => new Set(selectedIds), [selectedIds])
  const atCap = selectedIds.length >= MAX_BATCH

  const selectedPinnedDeleteCount = React.useMemo(() => {
    if (category === "pinned") return selectedIds.length
    if (category === "stale") {
      return staleItems.filter((i) => selectedSet.has(i.id) && i.pinned).length
    }
    return conflictItems.filter((i) => selectedSet.has(i.id) && i.existingSnapshot.pinned).length
  }, [category, conflictItems, selectedIds.length, selectedSet, staleItems])

  const toggleItem = (id: string) => {
    setSelectedIds((prev) => {
      if (prev.includes(id)) return prev.filter((item) => item !== id)
      if (prev.length >= MAX_BATCH) return prev
      return [...prev, id]
    })
  }

  const selectUpToCap = () => {
    setSelectedIds(activeListIds.slice(0, MAX_BATCH))
  }

  const openEntryFromLite = (item: {
    id: string
    uri: string
    title: string
    version: number
    scope: MemoryHygieneStaleItem["scope"]
    pinned: boolean
    abstract?: string
  }) => {
    const now = new Date().toISOString()
    onOpenEntry({
      id: item.id,
      uri: item.uri,
      title: item.title,
      version: item.version,
      scope: item.scope,
      kind: "experience",
      tier: item.pinned ? "L3_CONSTITUTION" : "L2_EXPERIENCE",
      status: "active",
      pinned: item.pinned,
      abstract: item.abstract ?? "",
      relatedPaths: [],
      hitCount: 0,
      readCount: 0,
      createdAt: now,
      updatedAt: now,
    })
  }

  const showTrashUndoToast = (ids: string[]) => {
    toast.add({
      type: "success",
      timeout: 8000,
      title: isEnglish
        ? `Moved ${ids.length} to Trash`
        : `已移入回收站 ${ids.length} 条`,
      actionProps: {
        children: (
          <span className="inline-flex items-center gap-2">
            <span className="inline-flex items-center gap-1 font-medium">
              <RotateCcwIcon className="size-3" />
              {isEnglish ? "Undo" : "撤销"}
            </span>
            {onOpenTrash && (
              <span
                role="button"
                tabIndex={0}
                className="underline underline-offset-2 opacity-85 hover:opacity-100"
                onClick={(e) => {
                  e.stopPropagation()
                  onOpenTrash()
                }}
              >
                {isEnglish ? "Trash" : "回收站"}
              </span>
            )}
          </span>
        ),
        onClick: () => {
          void memoryV2Api.batchRestore(ids).then(() => {
            onMutated()
            void runCheckup()
          })
        },
      },
    })
  }

  const executeBatchForget = async (ids: string[], confirmPinned: boolean) => {
    if (ids.length === 0 || busyAction) return
    setBusyAction("forget")
    try {
      const targetEntryIds =
        category === "conflicts"
          ? conflictItems
              .filter((c) => ids.includes(c.id))
              .map((c) => c.existingEntryId)
          : ids
      const uniqueIds = Array.from(new Set(targetEntryIds)).slice(0, MAX_BATCH)
      const res =
        category === "stale"
          ? await memoryV2Api.batchStale({
              action: "forget",
              entryIds: uniqueIds,
              confirmPinned,
            })
          : await memoryV2Api.batchForget({
              entryIds: uniqueIds,
              confirmPinned,
            })
      const succeeded = res.succeededIds ?? []
      if (succeeded.length > 0) {
        setData((prev) => {
          if (!prev) return prev
          const okSet = new Set(succeeded)
          return {
            ...prev,
            staleItems: prev.staleItems.filter((i) => !okSet.has(i.id)),
            conflictItems: prev.conflictItems.filter((c) => !okSet.has(c.existingEntryId)),
            pinnedItems: prev.pinnedItems.filter((p) => !okSet.has(p.id)),
          }
        })
        showTrashUndoToast(succeeded)
        onMutated()
      }
      setSelectedIds([])
      setConfirmPinnedTrashOpen(false)
      if ((res.failed?.length ?? 0) > 0) {
        toast.add({
          type: "warning",
          title: isEnglish
            ? `${res.failed.length} items could not be moved`
            : `${res.failed.length} 条未能移入回收站，请刷新后重试`,
        })
      }
    } catch (error) {
      toast.add({
        type: "error",
        title: isEnglish ? "Failed to move to Trash" : "移入回收站失败，请重试",
        description: error instanceof Error ? error.message : String(error),
      })
    } finally {
      setBusyAction(null)
    }
  }

  const handleRequestTrash = (ids: string[]) => {
    const hasPinned =
      category === "pinned"
        ? true
        : category === "stale"
          ? staleItems.some((i) => ids.includes(i.id) && i.pinned)
          : conflictItems.some((c) => ids.includes(c.id) && c.existingSnapshot.pinned)
    if (hasPinned) {
      setSelectedIds(ids)
      setConfirmPinnedTrashOpen(true)
      return
    }
    void executeBatchForget(ids, false)
  }

  const handleBatchRefreshStale = async (ids: string[]) => {
    if (ids.length === 0 || busyAction) return
    setBusyAction("refresh-stale")
    try {
      const res = await memoryV2Api.batchStale({
        action: "refresh_baseline",
        entryIds: ids.slice(0, MAX_BATCH),
      })
      const okSet = new Set(res.succeededIds ?? [])
      setData((prev) =>
        prev
          ? { ...prev, staleItems: prev.staleItems.filter((i) => !okSet.has(i.id)) }
          : prev,
      )
      setSelectedIds([])
      onMutated()
      toast.add({
        type: "success",
        title: isEnglish
          ? `Confirmed ${okSet.size} still valid`
          : `已确认 ${okSet.size} 条记忆仍然有效`,
      })
    } catch (error) {
      toast.add({
        type: "error",
        title: isEnglish ? "Update failed" : "更新失败，请重试",
        description: error instanceof Error ? error.message : String(error),
      })
    } finally {
      setBusyAction(null)
    }
  }

  const handleBatchKeepBothConflicts = async (ids: string[]) => {
    if (ids.length === 0 || busyAction) return
    setBusyAction("merge-conflicts")
    try {
      const eligible = conflictItems
        .filter((c) => ids.includes(c.id) && !c.existingSnapshot.pinned)
        .map((c) => c.id)
      if (eligible.length === 0) {
        toast.add({
          type: "info",
          title: isEnglish
            ? "Pinned conflicts need individual review"
            : "置顶记忆冲突需单条比对确认",
        })
        return
      }
      const res = await memoryV2Api.batchResolveMemoryConflicts({
        action: "keep_both",
        projectId,
        conflictIds: eligible,
        confirmOverridePinned: false,
      })
      const failedSet = new Set((res.failed ?? []).map((f) => f.conflictId))
      const resolvedIds = new Set(eligible.filter((id) => !failedSet.has(id)))
      setData((prev) =>
        prev
          ? {
              ...prev,
              conflictItems: prev.conflictItems.filter((c) => !resolvedIds.has(c.id)),
            }
          : prev,
      )
      setSelectedIds([])
      onMutated()
      toast.add({
        type: res.skippedPinned > 0 || (res.failed?.length ?? 0) > 0 ? "warning" : "success",
        title: isEnglish
          ? `Kept both for ${res.succeeded} conflicts`
          : `已按建议归并 ${res.succeeded} 条${res.skippedPinned > 0 ? `，已跳过 ${res.skippedPinned} 条置顶项` : ""}`,
      })
    } catch (error) {
      toast.add({
        type: "error",
        title: isEnglish ? "Failed to resolve conflicts" : "归并失败，请重试",
        description: error instanceof Error ? error.message : String(error),
      })
    } finally {
      setBusyAction(null)
    }
  }

  const handleBatchUnpin = async (ids: string[]) => {
    const targets = pinnedItems.filter((item) => ids.includes(item.id)).slice(0, MAX_BATCH)
    if (targets.length === 0 || busyAction) return
    setBusyAction("unpin")
    try {
      const res = await memoryV2Api.batchPinnedAction({
        action: "unpin",
        items: targets.map((item) => ({
          id: item.id,
          expectedVersion: item.version,
        })),
      })
      const parsed = partitionPinnedActionResponse(res)
      const okSet = new Set(parsed.succeededIds)
      const fallbackVersions = new Map(targets.map((item) => [item.id, item.version]))
      if (parsed.succeededIds.length > 0 || parsed.currentVersionBySkippedId.size > 0) {
        setData((prev) =>
          prev
            ? {
                ...prev,
                pinnedItems: prev.pinnedItems
                  .filter((i) => !okSet.has(i.id))
                  .map((i) => {
                    const refreshed = parsed.currentVersionBySkippedId.get(i.id)
                    return refreshed !== undefined ? { ...i, version: refreshed } : i
                  }),
              }
            : prev,
        )
      }
      if (parsed.succeededIds.length > 0) {
        onMutated()
        toast.add({
          type: "success",
          timeout: 8000,
          title: isEnglish
            ? `Unpinned ${parsed.succeededIds.length} memories`
            : `已取消置顶 ${parsed.succeededIds.length} 条`,
          actionProps: {
            children: (
              <span className="inline-flex items-center gap-1 font-medium">
                <RotateCcwIcon className="size-3" />
                {isEnglish ? "Undo" : "撤销"}
              </span>
            ),
            onClick: () => {
              void Promise.allSettled(
                parsed.succeededIds.map((id) =>
                  memoryV2Api.pinEntry(
                    id,
                    true,
                    parsed.versionById.get(id) ?? (fallbackVersions.get(id) ?? 1) + 1,
                  ),
                ),
              ).then(() => {
                onMutated()
                void runCheckup()
              })
            },
          },
        })
      }
      setSelectedIds([])
      if (parsed.skipped.length > 0) {
        toast.add({
          type: parsed.outcome === "all_skipped" ? "warning" : "info",
          title:
            parsed.outcome === "all_skipped"
              ? isEnglish
                ? `Could not unpin (${parsed.skipped.length} skipped)`
                : `未能取消置顶（已跳过 ${parsed.skipped.length} 条）`
              : isEnglish
                ? `${parsed.skipped.length} items skipped`
                : `${parsed.skipped.length} 条已跳过`,
          description: parsed.firstSkippedMessage || undefined,
        })
      }
    } catch (error) {
      toast.add({
        type: "error",
        title: isEnglish ? "Failed to unpin" : "取消置顶失败，请重试",
        description: error instanceof Error ? error.message : String(error),
      })
    } finally {
      setBusyAction(null)
    }
  }

  const handleBatchCompact = async (item: MemoryHygienePinnedItem) => {
    if (!item.previewCompactAbstract || busyAction) return
    setBusyAction(`compact:${item.id}`)
    try {
      const res = await memoryV2Api.batchPinnedAction({
        action: "apply_compact",
        items: [
          {
            id: item.id,
            expectedVersion: item.version,
            compactAbstract: item.previewCompactAbstract,
          },
        ],
      })
      const parsed = partitionPinnedActionResponse(res)
      if (parsed.succeededIds.includes(item.id)) {
        setData((prev) =>
          prev
            ? {
                ...prev,
                pinnedItems: prev.pinnedItems.filter((i) => i.id !== item.id),
              }
            : prev,
        )
        onMutated()
        toast.add({
          type: "success",
          title: isEnglish ? "Applied compact summary" : "已应用精简摘要",
        })
      } else {
        const refreshedVersion = parsed.currentVersionBySkippedId.get(item.id)
        if (refreshedVersion !== undefined) {
          setData((prev) =>
            prev
              ? {
                  ...prev,
                  pinnedItems: prev.pinnedItems.map((i) =>
                    i.id === item.id ? { ...i, version: refreshedVersion } : i,
                  ),
                }
              : prev,
          )
        }
        toast.add({
          type: "warning",
          title: isEnglish ? "Could not apply compact summary" : "未应用精简摘要",
          description:
            parsed.firstSkippedMessage ||
            (isEnglish ? "Entry was skipped. Refresh and retry." : "条目已跳过，请刷新后重试"),
        })
      }
    } catch (error) {
      toast.add({
        type: "error",
        title: isEnglish ? "Failed to apply summary" : "应用精简失败，请重试",
        description: error instanceof Error ? error.message : String(error),
      })
    } finally {
      setBusyAction(null)
    }
  }

  const handleIgnoreIds = (ids: string[]) => {
    if (ids.length === 0) return
    if (category === "stale") {
      void handleBatchRefreshStale(ids)
      return
    }
    if (category === "conflicts") {
      void handleBatchKeepBothConflicts(ids)
      return
    }
    setIgnoredPinnedIds((prev) => {
      const next = new Set(prev)
      for (const id of ids) next.add(id)
      return next
    })
    setSelectedIds((prev) => prev.filter((id) => !ids.includes(id)))
    toast.add({
      type: "info",
      title: isEnglish ? `Ignored ${ids.length} suggestions` : `已忽略 ${ids.length} 条`,
    })
  }

  const handleCancelCheckup = () => {
    abortRef.current?.abort()
    requestSeqRef.current += 1
    setLoading(false)
  }

  // 首屏无缓存加载失败：严格与健康空态互斥
  if (!data && loadError && !loading) {
    return (
      <InitialLoadErrorCard
        error={loadError}
        retrying={loading}
        onRetry={() => void runCheckup()}
      />
    )
  }

  // 首屏无缓存加载中
  if (!data && loading) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-16 text-sm text-muted-foreground">
        <Spinner />
        <span>{isEnglish ? "Running memory checkup…" : "正在体检记忆库…"}</span>
      </div>
    )
  }

  return (
    <div className="space-y-4 pb-20">
      {/* 有缓存刷新失败：非阻塞 warning-soft 重试条 */}
      {data && Boolean(loadError) && (
        <StaleCacheBanner
          error={loadError}
          lastSyncedAtMs={lastSyncedAtMs}
          retrying={loading}
          onRetry={() => void runCheckup()}
        />
      )}

      {/* L1 无框体检概览条 */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-card px-4 py-3.5">
        <div className="flex min-w-0 flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {totalCount > 0 ? (
              <StatusDot tone="warning">
                <span className="font-medium text-foreground tabular-nums">
                  {isEnglish
                    ? `${totalCount} memories can be cleaned up`
                    : `发现 ${totalCount} 项可优化记忆`}
                </span>
              </StatusDot>
            ) : (
              <StatusDot tone="success">
                <span className="font-medium text-foreground">
                  {isEnglish ? "Memory is healthy" : "记忆库状态良好"}
                </span>
              </StatusDot>
            )}
            {data?.scannedAt && (
              <MetaText>
                {isEnglish ? "Last checkup" : "上次体检"} ·{" "}
                {formatMemoryRelativeTime(data.scannedAt)}
              </MetaText>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground tabular-nums">
            <span>
              {isEnglish ? "Outdated" : "过时"}{" "}
              <strong className="font-medium text-foreground">{staleCount}</strong>
            </span>
            <span>
              {isEnglish ? "Conflicts" : "冲突"}{" "}
              <strong className="font-medium text-foreground">{conflictCount}</strong>
            </span>
            <span>
              {isEnglish ? "Pinned" : "置顶超限"}{" "}
              <strong className="font-medium text-foreground">{pinnedCount}</strong>
            </span>
            {estimatedSavedChars > 0 && (
              <span className="rounded-md bg-success-soft px-2 py-0.5 text-[11.5px] font-medium text-success-foreground tabular-nums">
                {isEnglish
                  ? `~${formatSavedTokens(estimatedSavedChars)} tokens saved`
                  : `预计释放 ~${formatSavedTokens(estimatedSavedChars)} tokens`}
              </span>
            )}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {loading ? (
            <>
              <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                <Spinner className="size-3.5" />
                {isEnglish ? "Checking…" : "正在体检…"}
              </span>
              <Button size="sm" variant="ghost" onClick={handleCancelCheckup}>
                {isEnglish ? "Cancel" : "取消"}
              </Button>
            </>
          ) : (
            <Button size="sm" variant="secondary" onClick={() => void runCheckup()}>
              <RefreshCwIcon data-icon="inline-start" />
              {isEnglish ? "Run checkup" : "重新体检"}
            </Button>
          )}
        </div>
      </div>

      {/* 健康空态 */}
      {totalCount === 0 && !showDetailedConflicts ? (
        <Empty className="border-0 py-12">
          <div className="flex size-11 items-center justify-center rounded-full bg-success-soft text-success-foreground">
            <ShieldCheckIcon className="size-5" />
          </div>
          <p className="text-sm font-medium text-foreground">
            {isEnglish ? "Memory is healthy, nothing to clean" : "记忆库状态良好，无需清理"}
          </p>
          <Button size="sm" variant="secondary" onClick={() => void runCheckup()}>
            <RefreshCwIcon data-icon="inline-start" />
            {isEnglish ? "Run checkup" : "重新体检"}
          </Button>
        </Empty>
      ) : (
        <div className={cn("space-y-3 transition-opacity", loading && "pointer-events-none opacity-55")}>
          {/* L2 三类分段筛选 */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <ToggleGroup
              value={[category]}
              onValueChange={(values) => {
                const next = values[0] as HygieneCategory | undefined
                if (next) handleCategoryChange(next)
              }}
              spacing={1}
              className="inline-flex flex-wrap rounded-xl border-0 bg-muted/70 p-1"
            >
              <ToggleGroupItem
                value="stale"
                className="rounded-lg border-0 px-3 text-xs data-[pressed]:bg-card data-[pressed]:text-foreground data-[pressed]:shadow-xs"
              >
                {isEnglish ? "Outdated" : "过时记忆"}
                <span className="ml-1 text-[11.5px] opacity-75 tabular-nums">{staleCount}</span>
              </ToggleGroupItem>
              <ToggleGroupItem
                value="conflicts"
                className="rounded-lg border-0 px-3 text-xs data-[pressed]:bg-card data-[pressed]:text-foreground data-[pressed]:shadow-xs"
              >
                {isEnglish ? "Conflicts" : "冲突与重复"}
                <span className="ml-1 text-[11.5px] opacity-75 tabular-nums">{conflictCount}</span>
              </ToggleGroupItem>
              <ToggleGroupItem
                value="pinned"
                className="rounded-lg border-0 px-3 text-xs data-[pressed]:bg-card data-[pressed]:text-foreground data-[pressed]:shadow-xs"
              >
                {isEnglish ? "Pinned Limits" : "置顶超限"}
                <span className="ml-1 text-[11.5px] opacity-75 tabular-nums">{pinnedCount}</span>
              </ToggleGroupItem>
            </ToggleGroup>

            {category === "conflicts" && conflictCount > 0 && (
              <Button
                size="xs"
                variant="ghost"
                onClick={() => setShowDetailedConflicts((prev) => !prev)}
              >
                {showDetailedConflicts
                  ? isEnglish
                    ? "Compact list"
                    : "切回体检清单"
                  : isEnglish
                    ? "Full diff view"
                    : "展开全文对比"}
              </Button>
            )}
          </div>

          {/* 冲突全文对比复用既有成熟组件 */}
          {category === "conflicts" && showDetailedConflicts ? (
            <MemoryStaleConflictView
              refreshTick={refreshTick}
              projectId={projectId}
              onOpenEntry={onOpenEntry}
              onMutated={() => {
                onMutated()
                void runCheckup()
              }}
            />
          ) : (
            <div className="rounded-2xl bg-card px-2 py-1.5">
              {activeListIds.length === 0 ? (
                <Empty className="border-0 py-10">
                  <div className="flex size-10 items-center justify-center rounded-full bg-success-soft text-success-foreground">
                    <CheckCircle2Icon className="size-5" />
                  </div>
                  <p className="text-sm text-muted-foreground">
                    {isEnglish ? "No items in this category" : "当前分类已清理完毕"}
                  </p>
                </Empty>
              ) : (
                <>
                  {category === "stale" &&
                    staleItems.map((item, idx) => {
                      const checked = selectedSet.has(item.id)
                      const disabled = !checked && atCap
                      return (
                        <React.Fragment key={item.id}>
                          {idx > 0 && <ItemSeparator className="mx-3 my-0.5" />}
                          <HygieneRow
                            checked={checked}
                            disabled={disabled}
                            onToggle={() => toggleItem(item.id)}
                            title={item.title}
                            onOpenTitle={() => openEntryFromLite(item)}
                            scope={item.scope}
                            pinned={item.pinned}
                            reason={
                              item.staleReason ||
                              (item.changedFilesCount > 0
                                ? isEnglish
                                  ? `${item.changedFilesCount} linked files changed`
                                  : `关联的 ${item.changedFilesCount} 个文件已变更`
                                : isEnglish
                                  ? "Outdated based on recent activity"
                                  : "长时间未访问或基线已变更")
                            }
                            onView={() => openEntryFromLite(item)}
                            onIgnore={() => handleIgnoreIds([item.id])}
                            isEnglish={isEnglish}
                          />
                        </React.Fragment>
                      )
                    })}

                  {category === "conflicts" &&
                    conflictItems.map((conflict: MemoryConflict, idx) => {
                      const checked = selectedSet.has(conflict.id)
                      const disabled = !checked && atCap
                      return (
                        <React.Fragment key={conflict.id}>
                          {idx > 0 && <ItemSeparator className="mx-3 my-0.5" />}
                          <HygieneRow
                            checked={checked}
                            disabled={disabled}
                            onToggle={() => toggleItem(conflict.id)}
                            title={conflict.existingSnapshot.title}
                            onOpenTitle={() =>
                              openEntryFromLite({
                                id: conflict.existingSnapshot.id,
                                uri: conflict.existingSnapshot.uri,
                                title: conflict.existingSnapshot.title,
                                version: conflict.existingSnapshot.version,
                                scope: conflict.scope,
                                pinned: conflict.existingSnapshot.pinned,
                                abstract: conflict.existingSnapshot.content.slice(0, 140),
                              })
                            }
                            scope={conflict.scope}
                            pinned={conflict.existingSnapshot.pinned}
                            reason={
                              conflict.conflictReason ||
                              conflict.autoDecision?.reason ||
                              (isEnglish ? "Overlaps with incoming memory" : "与新记忆内容存在冲突或重复")
                            }
                            onView={() => setShowDetailedConflicts(true)}
                            onIgnore={() => handleIgnoreIds([conflict.id])}
                            isEnglish={isEnglish}
                          />
                        </React.Fragment>
                      )
                    })}

                  {category === "pinned" &&
                    pinnedItems.map((item, idx) => {
                      const checked = selectedSet.has(item.id)
                      const disabled = !checked && atCap
                      const previewOpen = expandedPreviewIds.has(item.id)
                      return (
                        <React.Fragment key={item.id}>
                          {idx > 0 && <ItemSeparator className="mx-3 my-0.5" />}
                          <HygieneRow
                            checked={checked}
                            disabled={disabled}
                            onToggle={() => toggleItem(item.id)}
                            title={item.title}
                            onOpenTitle={() =>
                              openEntryFromLite({ ...item, pinned: true })
                            }
                            scope={item.scope}
                            pinned
                            reason={normalizePinnedReason(item, isEnglish)}
                            metric={
                              item.estimatedSavedChars > 0
                                ? `-${formatSavedTokens(item.estimatedSavedChars)} tok`
                                : undefined
                            }
                            onView={() => openEntryFromLite({ ...item, pinned: true })}
                            onIgnore={() => handleIgnoreIds([item.id])}
                            isEnglish={isEnglish}
                            extra={
                              item.previewCompactAbstract ? (
                                <div className="pt-0.5">
                                  <button
                                    type="button"
                                    className="inline-flex items-center gap-1 text-[11.5px] text-muted-foreground hover:text-foreground"
                                    onClick={() =>
                                      setExpandedPreviewIds((prev) => {
                                        const next = new Set(prev)
                                        if (next.has(item.id)) next.delete(item.id)
                                        else next.add(item.id)
                                        return next
                                      })
                                    }
                                  >
                                    {previewOpen ? (
                                      <ChevronUpIcon className="size-3" />
                                    ) : (
                                      <ChevronDownIcon className="size-3" />
                                    )}
                                    {isEnglish ? "Compact preview" : "查看精简预览"}
                                  </button>
                                  {previewOpen && (
                                    <div className="mt-1.5 space-y-2 rounded-lg bg-muted/60 px-3 py-2 text-xs text-foreground">
                                      <p className="whitespace-pre-wrap leading-relaxed">
                                        {item.previewCompactAbstract}
                                      </p>
                                      <Button
                                        size="xs"
                                        variant="secondary"
                                        disabled={Boolean(busyAction)}
                                        onClick={() => void handleBatchCompact(item)}
                                      >
                                        {busyAction === `compact:${item.id}` && (
                                          <Spinner data-icon="inline-start" className="size-3" />
                                        )}
                                        {isEnglish ? "Apply compact summary" : "应用精简"}
                                      </Button>
                                    </div>
                                  )}
                                </div>
                              ) : null
                            }
                          />
                        </React.Fragment>
                      )
                    })}
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* 吸底批量操作栏（最多 3 个动作：1 主 + 2 次） */}
      {selectedIds.length > 0 && !showDetailedConflicts && (
        <div className="sticky bottom-4 z-20 mx-auto mt-3 flex max-w-full flex-wrap items-center justify-between gap-2.5 rounded-2xl bg-popover/96 px-4 py-2.5 shadow-lg ring-1 ring-border/70 backdrop-blur-sm">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-medium text-foreground tabular-nums">
              {isEnglish
                ? `Selected ${selectedIds.length} / ${MAX_BATCH}`
                : `已选 ${selectedIds.length} / ${MAX_BATCH}`}
            </span>
            {activeListIds.length > selectedIds.length && selectedIds.length < MAX_BATCH && (
              <button
                type="button"
                className="text-muted-foreground hover:text-foreground"
                onClick={selectUpToCap}
              >
                {activeListIds.length > MAX_BATCH
                  ? isEnglish
                    ? `Select first ${MAX_BATCH}`
                    : `全选前 ${MAX_BATCH}`
                  : isEnglish
                    ? "Select all"
                    : "全选本页"}
              </button>
            )}
            <button
              type="button"
              className="text-muted-foreground hover:text-foreground"
              onClick={() => setSelectedIds([])}
            >
              {isEnglish ? "Clear" : "清空"}
            </button>
            {activeListIds.length > MAX_BATCH && selectedIds.length === MAX_BATCH && (
              <MetaText>
                {isEnglish ? `Max ${MAX_BATCH} per batch` : `单批最多处理 ${MAX_BATCH} 条`}
              </MetaText>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {category === "stale" && (
              <>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={Boolean(busyAction)}
                  onClick={() => handleIgnoreIds(selectedIds)}
                >
                  {isEnglish ? "Ignore" : "忽略保留"}
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={Boolean(busyAction)}
                  onClick={() => void handleBatchRefreshStale(selectedIds)}
                >
                  {busyAction === "refresh-stale" && (
                    <Spinner data-icon="inline-start" className="size-3.5" />
                  )}
                  {isEnglish ? "Still valid" : "确认仍有效"}
                </Button>
                <Button
                  size="sm"
                  variant="default"
                  disabled={Boolean(busyAction)}
                  onClick={() => handleRequestTrash(selectedIds)}
                >
                  <Trash2Icon data-icon="inline-start" />
                  {isEnglish ? "Move to Trash" : "移入回收站"}
                </Button>
              </>
            )}

            {category === "conflicts" && (
              <>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={Boolean(busyAction)}
                  onClick={() => handleIgnoreIds(selectedIds)}
                >
                  {isEnglish ? "Ignore" : "忽略保留"}
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={Boolean(busyAction)}
                  onClick={() => handleRequestTrash(selectedIds)}
                >
                  {isEnglish ? "Move to Trash" : "移入回收站"}
                </Button>
                <Button
                  size="sm"
                  variant="default"
                  disabled={Boolean(busyAction)}
                  onClick={() => void handleBatchKeepBothConflicts(selectedIds)}
                >
                  {busyAction === "merge-conflicts" && (
                    <Spinner data-icon="inline-start" className="size-3.5" />
                  )}
                  {isEnglish ? "Merge suggested" : "按建议归并"}
                </Button>
              </>
            )}

            {category === "pinned" && (
              <>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={Boolean(busyAction)}
                  onClick={() => handleIgnoreIds(selectedIds)}
                >
                  {isEnglish ? "Ignore" : "忽略保留"}
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={Boolean(busyAction)}
                  onClick={() => handleRequestTrash(selectedIds)}
                >
                  {isEnglish ? "Move to Trash" : "移入回收站"}
                </Button>
                <Button
                  size="sm"
                  variant="default"
                  disabled={Boolean(busyAction)}
                  onClick={() => void handleBatchUnpin(selectedIds)}
                >
                  {busyAction === "unpin" && (
                    <Spinner data-icon="inline-start" className="size-3.5" />
                  )}
                  {isEnglish ? "Unpin" : "取消置顶降级"}
                </Button>
              </>
            )}
          </div>
        </div>
      )}

      {/* 置顶记忆移入回收站二次确认弹窗（严格遵循暗色对比度红线 --danger-solid / --danger-solid-fg） */}
      <AlertDialog
        open={confirmPinnedTrashOpen}
        onOpenChange={(open) => {
          if (!busyAction) setConfirmPinnedTrashOpen(open)
        }}
      >
        <AlertDialogContent className="rounded-2xl border-0 bg-popover ring-1 ring-border/60">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {isEnglish ? "Move to Trash?" : "确认移入回收站？"}
            </AlertDialogTitle>
          </AlertDialogHeader>
          <div className="flex items-start gap-2.5 rounded-xl bg-warning-soft px-3 py-2.5 text-xs leading-relaxed text-warning-foreground">
            <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" />
            <span>
              {isEnglish
                ? `${selectedPinnedDeleteCount} pinned memories selected. Moving them to Trash disables pinning; you can restore them anytime.`
                : `已选条目中包含 ${selectedPinnedDeleteCount} 条置顶记忆。移入回收站后将不再常驻生效，随时可在回收站恢复。`}
            </span>
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={Boolean(busyAction)} variant="ghost">
              {isEnglish ? "Cancel" : "取消"}
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={Boolean(busyAction)}
              className="border-0 bg-[var(--danger-solid)] text-[var(--danger-solid-fg)] hover:opacity-90"
              onClick={(e) => {
                e.preventDefault()
                void executeBatchForget(selectedIds, true)
              }}
            >
              {busyAction === "forget" && (
                <Spinner data-icon="inline-start" className="size-3.5" />
              )}
              {isEnglish ? "Move to Trash" : "确认移入回收站"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

function HygieneRow({
  checked,
  disabled,
  onToggle,
  title,
  onOpenTitle,
  scope,
  pinned,
  reason,
  metric,
  extra,
  onView,
  onIgnore,
  isEnglish,
}: {
  checked: boolean
  disabled: boolean
  onToggle: () => void
  title: string
  onOpenTitle: () => void
  scope: MemoryHygieneStaleItem["scope"]
  pinned: boolean
  reason: string
  metric?: string
  extra?: React.ReactNode
  onView: () => void
  onIgnore: () => void
  isEnglish: boolean
}) {
  const checkbox = (
    <Checkbox
      className="mt-0.5 shrink-0"
      checked={checked}
      disabled={disabled}
      aria-label={`${isEnglish ? "Select" : "选择"} ${title}`}
      onCheckedChange={onToggle}
    />
  )

  return (
    <div className="group flex items-start gap-3 rounded-xl px-3 py-3 transition-colors hover:bg-muted/45">
      {disabled ? (
        <Tooltip>
          <TooltipTrigger render={<span className="inline-flex">{checkbox}</span>} />
          <TooltipContent>
            {isEnglish ? `Max ${MAX_BATCH} items per batch` : `单批最多处理 ${MAX_BATCH} 条`}
          </TooltipContent>
        </Tooltip>
      ) : (
        checkbox
      )}

      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={onOpenTitle}
            className="max-w-full truncate text-left text-[13px] font-medium text-foreground hover:underline"
          >
            {title}
          </button>
          <MemoryScopeBadge scope={scope} />
          {pinned && <MemoryPinnedBadge pinned />}
        </div>
        <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">{reason}</p>
        {extra}
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        {metric && (
          <MetaText className="font-medium text-success-foreground">{metric}</MetaText>
        )}
        <div className="flex items-center gap-0.5 opacity-100 transition-opacity md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100">
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={isEnglish ? "View details" : "查看详情"}
            onClick={onView}
          >
            <EyeIcon className="size-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={isEnglish ? "Ignore suggestion" : "忽略保留"}
            onClick={onIgnore}
          >
            <EyeOffIcon className="size-3.5" />
          </Button>
        </div>
      </div>
    </div>
  )
}
