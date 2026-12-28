import * as React from "react"

import { toast } from "@/components/ui/toast"
import {
  GatewayApiError,
  gatewayApi,
  isAbortError,
  type BotGroupActiveTaskSummary,
  type BotGroupBoardTask,
} from "@/lib/gateway-api"
import {
  boardTaskKey,
  extractSettleConflictsFromError,
  formatSettleConflictNotice,
  groupSettleBatchByGroup,
  resolveSettleInterruptedSummary,
  type SettleBatchOutcome,
  type SettleInterruptedCandidate,
} from "@/lib/settle-interrupted-model"

const MAX_ACTIVE_GROUPS_FETCH = 8

/**
 * 需求 A2：拉取当前看板可见群的 `active-tasks`（带 revision / canManualSettle），
 * 并提供单条与批量清理动作（自动处理 409 冲突柔和同步、看板刷新与角标同步）。
 */
export function useSettleInterrupted({
  active,
  groupIds,
  boardTasks,
  groupNames,
  onAfterSettle,
}: {
  active: boolean
  groupIds: readonly string[]
  boardTasks: readonly BotGroupBoardTask[]
  groupNames?: ReadonlyMap<string, string>
  onAfterSettle: () => Promise<void> | void
}) {
  const [activeByGroup, setActiveByGroup] = React.useState<
    Map<string, BotGroupActiveTaskSummary[]>
  >(() => new Map())
  const [settlingTaskIds, setSettlingTaskIds] = React.useState<Set<string>>(() => new Set())
  const abortRef = React.useRef<AbortController | null>(null)
  const mountedRef = React.useRef(true)

  React.useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      abortRef.current?.abort()
    }
  }, [])

  const stableGroupKey = React.useMemo(
    () => Array.from(new Set(groupIds.filter(Boolean))).slice(0, MAX_ACTIVE_GROUPS_FETCH).join(","),
    [groupIds]
  )

  const refreshActiveTasks = React.useCallback(async () => {
    if (!active || !stableGroupKey) {
      setActiveByGroup((prev) => (prev.size === 0 ? prev : new Map()))
      return
    }
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    const ids = stableGroupKey.split(",").filter(Boolean)
    try {
      const results = await Promise.all(
        ids.map(async (gid) => {
          try {
            const resp = await gatewayApi.getBotGroupActiveTasks(gid, controller.signal)
            return [gid, Array.isArray(resp.tasks) ? resp.tasks : []] as const
          } catch (err) {
            if (isAbortError(err)) throw err
            return null
          }
        })
      )
      if (controller.signal.aborted || !mountedRef.current) return
      setActiveByGroup((prev) => {
        const next = new Map(prev)
        // 只保留当前可见群，失败的群保留上一帧避免误清可清理条。
        const visibleSet = new Set(ids)
        for (const k of next.keys()) {
          if (!visibleSet.has(k)) next.delete(k)
        }
        for (const pair of results) {
          if (pair) next.set(pair[0], pair[1])
        }
        return next
      })
    } catch (err) {
      if (isAbortError(err)) return
    }
  }, [active, stableGroupKey])

  React.useEffect(() => {
    void refreshActiveTasks()
  }, [refreshActiveTasks, boardTasks.length])

  const summary = React.useMemo(
    () => resolveSettleInterruptedSummary(activeByGroup, boardTasks, groupNames),
    [activeByGroup, boardTasks, groupNames]
  )

  const getCandidateForTask = React.useCallback(
    (task: BotGroupBoardTask): SettleInterruptedCandidate | undefined =>
      summary.byBoardKey.get(boardTaskKey(task.groupId, task.rootSeq)),
    [summary.byBoardKey]
  )

  const settleBatch = React.useCallback(
    async (items: readonly SettleInterruptedCandidate[]): Promise<SettleBatchOutcome> => {
      if (items.length === 0) {
        return { settledIds: [], conflictedIds: [], failedGroups: [], errorMessage: null, noticeMessage: null }
      }
      const grouped = groupSettleBatchByGroup(items)
      const busyIds = items.map((item) => item.taskId)
      setSettlingTaskIds((prev) => {
        const next = new Set(prev)
        busyIds.forEach((id) => next.add(id))
        return next
      })

      const settledIds: string[] = []
      const conflictedIds: string[] = []
      const failedGroups: string[] = []

      try {
        await Promise.all(
          Array.from(grouped.entries()).map(async ([gid, groupItems]) => {
            const expectedRevisions: Record<string, number> = {}
            for (const entry of groupItems) {
              expectedRevisions[entry.taskId] = entry.revision
            }
            try {
              const resp = await gatewayApi.settleInterruptedTasks(gid, {
                mode: "selected",
                taskIds: groupItems.map((entry) => entry.taskId),
                expectedRevisions,
              })
              for (const s of resp.settled) settledIds.push(s.taskId)
              for (const sk of resp.skipped) conflictedIds.push(sk.taskId)
            } catch (err) {
              if (err instanceof GatewayApiError && err.status === 409) {
                const conflicts = extractSettleConflictsFromError(err)
                if (conflicts.length > 0) {
                  for (const c of conflicts) conflictedIds.push(c.taskId)
                } else {
                  for (const entry of groupItems) conflictedIds.push(entry.taskId)
                }
              } else {
                failedGroups.push(gid)
              }
            }
          })
        )

        if (settledIds.length > 0 || conflictedIds.length > 0) {
          await Promise.all([refreshActiveTasks(), Promise.resolve(onAfterSettle())])
        }

        const noticeMessage =
          conflictedIds.length > 0
            ? formatSettleConflictNotice(settledIds.length, conflictedIds.length)
            : null
        const errorMessage =
          failedGroups.length > 0 && settledIds.length === 0 && conflictedIds.length === 0
            ? "清理未能完成，请重试"
            : null

        return { settledIds, conflictedIds, failedGroups, errorMessage, noticeMessage }
      } finally {
        if (mountedRef.current) {
          setSettlingTaskIds((prev) => {
            const next = new Set(prev)
            busyIds.forEach((id) => next.delete(id))
            return next
          })
        }
      }
    },
    [onAfterSettle, refreshActiveTasks]
  )

  const settleSingle = React.useCallback(
    async (task: BotGroupBoardTask): Promise<boolean> => {
      const candidate = getCandidateForTask(task)
      if (!candidate) return false
      const outcome = await settleBatch([candidate])
      if (outcome.errorMessage) {
        toast.add({ title: outcome.errorMessage, type: "error" })
        return false
      }
      if (outcome.noticeMessage) {
        toast.add({ title: outcome.noticeMessage, type: "info" })
        return false
      }
      toast.add({ title: "已清理历史中断任务", type: "success" })
      return true
    },
    [getCandidateForTask, settleBatch]
  )

  return {
    eligibleEntries: summary.eligible,
    protectedCount: summary.protectedCount,
    settlingTaskIds,
    getCandidateForTask,
    refreshActiveTasks,
    settleSingle,
    settleBatch,
  }
}
