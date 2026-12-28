import type {
  BotGroupActiveTaskSummary,
  BotGroupBoardTask,
  SettleInterruptedTaskSkipItem,
} from "@/lib/gateway-api"

export const MAX_SETTLE_INTERRUPTED_BATCH = 50

export interface SettleInterruptedCandidate {
  taskId: string
  groupId: string
  groupName: string
  rootSeq: number
  title: string
  revision: number
  updatedAt: string
}

export interface SettleInterruptedSummary {
  eligible: SettleInterruptedCandidate[]
  protectedCount: number
  byBoardKey: Map<string, SettleInterruptedCandidate>
}

export interface SettleBatchOutcome {
  settledIds: string[]
  conflictedIds: string[]
  failedGroups: string[]
  errorMessage: string | null
  noticeMessage: string | null
}

/** 构造用于把 `active-tasks` 与看板卡片精确关联的索引键。 */
export function boardTaskKey(groupId: string, rootSeq: number): string {
  return `${groupId}:${rootSeq}`
}

/** 纯函数：将各群 `active-tasks` 摘要与看板任务卡对齐，拆出可清理清单与受保护项数量。 */
export function resolveSettleInterruptedSummary(
  activeByGroup: ReadonlyMap<string, readonly BotGroupActiveTaskSummary[]>,
  boardTasks: readonly BotGroupBoardTask[],
  groupNames?: ReadonlyMap<string, string>
): SettleInterruptedSummary {
  const boardByKey = new Map<string, BotGroupBoardTask>()
  for (const task of boardTasks) {
    boardByKey.set(boardTaskKey(task.groupId, task.rootSeq), task)
  }

  const eligible: SettleInterruptedCandidate[] = []
  const byBoardKey = new Map<string, SettleInterruptedCandidate>()
  let protectedCount = 0

  for (const [groupId, items] of activeByGroup.entries()) {
    for (const item of items) {
      if (item.status !== "interrupted_by_restart") continue
      if (item.canManualSettle !== true) {
        protectedCount += 1
        continue
      }
      const key = boardTaskKey(groupId, item.rootSeq)
      const matchedBoard = boardByKey.get(key)
      const candidate: SettleInterruptedCandidate = {
        taskId: item.taskId,
        groupId,
        groupName: matchedBoard?.groupName || groupNames?.get(groupId) || groupId,
        rootSeq: item.rootSeq,
        title: matchedBoard?.title || `任务 #${item.rootSeq}`,
        revision: item.revision,
        updatedAt: matchedBoard?.updatedAt || "",
      }
      eligible.push(candidate)
      byBoardKey.set(key, candidate)
    }
  }

  eligible.sort((a, b) => {
    const tA = Date.parse(a.updatedAt) || 0
    const tB = Date.parse(b.updatedAt) || 0
    if (tB !== tA) return tB - tA
    return b.rootSeq - a.rootSeq
  })

  return { eligible, protectedCount, byBoardKey }
}

/** 纯函数：格式化 409/部分跳过柔和同步提示文案，零内部术语。 */
export function formatSettleConflictNotice(
  settledCount: number,
  conflictCount: number
): string {
  if (settledCount > 0 && conflictCount > 0) {
    return `已清理 ${settledCount} 条；${conflictCount} 条状态已变化，已自动刷新最新状态`
  }
  if (conflictCount > 0) {
    return `${conflictCount} 条任务状态已变化，已自动刷新最新状态`
  }
  return `已清理 ${settledCount} 条历史中断任务`
}

/** 从 GatewayApiError 的 `details.conflicts` 中安全提取冲突任务 ID 列表。 */
export function extractSettleConflictsFromError(
  err: unknown
): SettleInterruptedTaskSkipItem[] {
  const details = (err as { details?: { conflicts?: unknown } } | null)?.details
  if (!Array.isArray(details?.conflicts)) return []
  return details.conflicts.filter(
    (item): item is SettleInterruptedTaskSkipItem =>
      Boolean(item) && typeof item === "object" && typeof (item as { taskId?: unknown }).taskId === "string"
  )
}

/** 将待清理条目按群分组并严格裁剪至单批上限 50 条。 */
export function groupSettleBatchByGroup(
  items: readonly SettleInterruptedCandidate[],
  limit = MAX_SETTLE_INTERRUPTED_BATCH
): Map<string, SettleInterruptedCandidate[]> {
  const grouped = new Map<string, SettleInterruptedCandidate[]>()
  for (const item of items.slice(0, limit)) {
    const list = grouped.get(item.groupId)
    if (list) list.push(item)
    else grouped.set(item.groupId, [item])
  }
  return grouped
}

export function formatShortInterruptTime(iso?: string): string {
  if (!iso) return ""
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return ""
  const dt = new Date(ms)
  const mm = String(dt.getMonth() + 1).padStart(2, "0")
  const dd = String(dt.getDate()).padStart(2, "0")
  const hh = String(dt.getHours()).padStart(2, "0")
  const mi = String(dt.getMinutes()).padStart(2, "0")
  return `${mm}-${dd} ${hh}:${mi}`
}
