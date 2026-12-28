import assert from "node:assert/strict"
import test from "node:test"

import { partitionPinnedActionResponse } from "../src/lib/memory-hygiene-batch.ts"

test("partitionPinnedActionResponse 全成功：提取新 version 供撤销使用", () => {
  const res = partitionPinnedActionResponse({
    ok: true,
    action: "unpin",
    succeeded: [
      { id: "m1", version: 3 },
      { id: "m2", version: 7 },
    ],
    skipped: [],
  })
  assert.equal(res.outcome, "all_succeeded")
  assert.deepEqual(res.succeededIds, ["m1", "m2"])
  assert.equal(res.versionById.get("m1"), 3)
  assert.equal(res.versionById.get("m2"), 7)
  assert.equal(res.skipped.length, 0)
  assert.equal(res.firstSkippedMessage, "")
})

test("partitionPinnedActionResponse 部分跳过：成功与跳过严格分离并透传 currentVersion 与 message", () => {
  const res = partitionPinnedActionResponse({
    ok: true,
    action: "unpin",
    succeeded: [{ id: "m1", version: 4 }],
    skipped: [
      {
        id: "m2",
        code: "version_conflict",
        message: "条目版本已变更，已跳过",
        currentVersion: 9,
      },
      {
        id: "m3",
        code: "remote_unavailable",
        message: "远端同步失败",
      },
    ],
  })
  assert.equal(res.outcome, "partial_skipped")
  assert.deepEqual(res.succeededIds, ["m1"])
  assert.equal(res.versionById.get("m1"), 4)
  assert.equal(res.skipped.length, 2)
  assert.equal(res.currentVersionBySkippedId.get("m2"), 9)
  assert.equal(res.firstSkippedMessage, "条目版本已变更，已跳过")
})

test("partitionPinnedActionResponse 全跳过（apply_compact 护栏拦截）：严禁判为成功", () => {
  const res = partitionPinnedActionResponse({
    ok: true,
    action: "apply_compact",
    succeeded: [],
    skipped: [
      {
        id: "m1",
        code: "guard_rejected",
        message: "精简摘要遗漏关键约束，已拒绝覆盖",
      },
    ],
  })
  assert.equal(res.outcome, "all_skipped")
  assert.deepEqual(res.succeededIds, [])
  assert.equal(res.skipped.length, 1)
  assert.equal(res.firstSkippedMessage, "精简摘要遗漏关键约束，已拒绝覆盖")
})
