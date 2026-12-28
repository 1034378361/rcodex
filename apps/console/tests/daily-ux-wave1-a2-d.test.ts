import assert from "node:assert/strict"
import test from "node:test"

import { isModuleFailure } from "../src/lib/console-recovery.ts"
import { failedList, initialList, loadedList } from "../src/lib/list-snapshot.ts"
import {
  extractSettleConflictsFromError,
  formatSettleConflictNotice,
  groupSettleBatchByGroup,
  MAX_SETTLE_INTERRUPTED_BATCH,
  resolveSettleInterruptedSummary,
} from "../src/lib/settle-interrupted-model.ts"
import type {
  BotGroupActiveTaskSummary,
  BotGroupBoardTask,
} from "../src/lib/gateway-api.ts"

function makeBoardTask(
  id: string,
  groupId: string,
  rootSeq: number,
  title: string
): BotGroupBoardTask {
  return {
    id,
    groupId,
    groupName: `群-${groupId}`,
    rootSeq,
    latestSeq: rootSeq,
    mergedMessageSeqs: [],
    title,
    fullTitle: title,
    autoStatus: "attention",
    attentionReason: "error_interrupted",
    effectiveStatus: "attention",
    steps: [],
    edges: [],
    createdAt: "2026-12-27T01:00:00Z",
    updatedAt: "2026-12-27T02:00:00Z",
  }
}

test("resolveSettleInterruptedSummary 严格分离可清理项与受保护项", () => {
  const active = new Map<string, BotGroupActiveTaskSummary[]>([
    [
      "g1",
      [
        {
          taskId: "t-safe",
          rootSeq: 101,
          origin: "human",
          status: "interrupted_by_restart",
          completedBranches: 0,
          unfinishedBranches: 1,
          waitingSynthesis: false,
          revision: 3,
          canManualSettle: true,
        },
        {
          taskId: "t-hold",
          rootSeq: 102,
          origin: "human",
          status: "interrupted_by_restart",
          completedBranches: 0,
          unfinishedBranches: 1,
          waitingSynthesis: false,
          revision: 4,
          canManualSettle: false,
        },
        {
          taskId: "t-running",
          rootSeq: 103,
          origin: "human",
          status: "running",
          completedBranches: 0,
          unfinishedBranches: 1,
          waitingSynthesis: false,
          revision: 2,
          canManualSettle: false,
        },
      ],
    ],
  ])
  const board = [makeBoardTask("b1", "g1", 101, "历史重启任务")]
  const summary = resolveSettleInterruptedSummary(active, board)
  assert.equal(summary.eligible.length, 1)
  assert.equal(summary.eligible[0]?.taskId, "t-safe")
  assert.equal(summary.eligible[0]?.title, "历史重启任务")
  assert.equal(summary.eligible[0]?.revision, 3)
  assert.equal(summary.protectedCount, 1)
  assert.ok(summary.byBoardKey.has("g1:101"))
  assert.ok(!summary.byBoardKey.has("g1:102"))
})

test("groupSettleBatchByGroup 遵守单批 50 条硬上限并按群聚合", () => {
  const candidates = Array.from({ length: 65 }, (_, idx) => ({
    taskId: `t-${idx}`,
    groupId: idx % 2 === 0 ? "g-even" : "g-odd",
    groupName: "测试群",
    rootSeq: idx + 1,
    title: `任务 ${idx}`,
    revision: 1,
    updatedAt: "2026-12-27T02:00:00Z",
  }))
  const grouped = groupSettleBatchByGroup(candidates)
  let total = 0
  for (const list of grouped.values()) total += list.length
  assert.equal(total, MAX_SETTLE_INTERRUPTED_BATCH)
  assert.equal(grouped.get("g-even")?.length, 25)
  assert.equal(grouped.get("g-odd")?.length, 25)
})

test("formatSettleConflictNotice 与冲突提取不包含内部术语", () => {
  const partial = formatSettleConflictNotice(6, 2)
  assert.equal(partial, "已清理 6 条；2 条状态已变化，已自动刷新最新状态")
  assert.doesNotMatch(partial, /409|revision|interrupted_by_restart/i)

  const allConflict = formatSettleConflictNotice(0, 3)
  assert.equal(allConflict, "3 条任务状态已变化，已自动刷新最新状态")

  const extracted = extractSettleConflictsFromError({
    status: 409,
    details: {
      conflicts: [
        { taskId: "t1", code: "revision_mismatch", currentRevision: 5 },
        { bad: true },
      ],
    },
  })
  assert.equal(extracted.length, 1)
  assert.equal(extracted[0]?.taskId, "t1")
})

test("list-snapshot 四态互斥：同 scope 保留缓存，切 scope 隔离失败", () => {
  const loaded = loadedList("scope-a", ["item-1", "item-2"])
  const stale = failedList(loaded, "scope-a", new Error("request timeout"))
  assert.deepEqual(stale.lastGoodData, ["item-1", "item-2"])
  assert.match(stale.loadError, /连接超时.*上次同步内容/)

  const switched = failedList(loaded, "scope-b", new Error("500"))
  assert.deepEqual(switched.lastGoodData, [])
  assert.match(switched.loadError, /加载失败.*未能获取列表/)

  const fresh = initialList<string>("scope-c")
  assert.equal(fresh.hasLoadedOnce, false)
  assert.equal(fresh.loadError, "")
})

test("isModuleFailure 精准识别发布瞬间 Chunk 失配", () => {
  const chunkErr = new Error("Failed to fetch dynamically imported module: /assets/view-12345678.js")
  assert.equal(isModuleFailure(chunkErr), true)

  const namedErr = new Error("chunk missing")
  namedErr.name = "ChunkLoadError"
  assert.equal(isModuleFailure(namedErr), true)

  assert.equal(isModuleFailure(new Error("network offline")), false)
})
