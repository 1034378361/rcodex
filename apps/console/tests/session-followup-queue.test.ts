import assert from "node:assert/strict"
import { describe, it } from "node:test"
import {
  appendOptimisticQueuedInput,
  applyFollowUpQueueSnapshot,
  consumeFollowUpQueueIfNew,
  extractLatestFollowUpQueueForSession,
  extractLatestFollowUpQueueWithCursor,
  parseSessionFollowUpQueueEvent,
  resolveSessionSteerDeliveryMode,
  type SessionFollowUpQueueState,
} from "../src/lib/session-followup-queue.ts"

describe("PATROL-78 Console 排队追问状态与 sessionId 隔离", () => {
  it("queue_default 引擎默认走 followUp，显式打断走 interrupt_and_send", () => {
    assert.equal(resolveSessionSteerDeliveryMode("queue_default", false), "followUp")
    assert.equal(resolveSessionSteerDeliveryMode("queue_default", true), "interrupt_and_send")
    assert.equal(resolveSessionSteerDeliveryMode("steer", false), undefined)
    assert.equal(resolveSessionSteerDeliveryMode("steer", true), "interrupt_and_send")
  })

  it("严格按 sessionId 隔离队列快照，清空后自动移除条目", () => {
    let map: Record<string, SessionFollowUpQueueState> = {}
    const evA = parseSessionFollowUpQueueEvent({
      type: "session-followup-queue",
      sessionId: "sess-a",
      payload: {
        sessionId: "sess-a",
        reason: "enqueued",
        items: [
          { queueId: "q1", promptPreview: "补充单测", attachmentCount: 0, createdAt: "2026-12-26T00:00:00Z" },
        ],
      },
    })
    assert.ok(evA)
    map = applyFollowUpQueueSnapshot(map, evA!)
    assert.equal(map["sess-a"]?.items.length, 1)
    assert.equal(map["sess-b"], undefined)

    // 另一会话暂停报错不影响 sess-a
    const evB = parseSessionFollowUpQueueEvent({
      type: "session-followup-queue",
      sessionId: "sess-b",
      payload: {
        sessionId: "sess-b",
        reason: "paused_on_error",
        items: [
          { queueId: "q2", promptPreview: "继续重构", attachmentCount: 1, createdAt: "2026-12-26T00:01:00Z" },
        ],
      },
    })
    assert.ok(evB)
    map = applyFollowUpQueueSnapshot(map, evB!)
    assert.equal(map["sess-a"]?.items[0]?.queueId, "q1")
    assert.equal(map["sess-b"]?.reason, "paused_on_error")

    // 幂等乐观入队不重复追加
    map = appendOptimisticQueuedInput(map, "sess-a", {
      queueId: "q1",
      promptPreview: "补充单测",
      attachmentCount: 0,
      createdAt: "2026-12-26T00:00:00Z",
    })
    assert.equal(map["sess-a"]?.items.length, 1)

    // 清空后移除键
    map = applyFollowUpQueueSnapshot(map, { sessionId: "sess-a", items: [], reason: "cancelled" })
    assert.equal(map["sess-a"], undefined)
    assert.equal(map["sess-b"]?.items.length, 1)
  })

  it("extractLatestFollowUpQueueForSession 仅提取目标会话最新队列快照", () => {
    const latest = extractLatestFollowUpQueueForSession(
      [
        {
          type: "session-followup-queue",
          payload: {
            sessionId: "sess-1",
            reason: "enqueued",
            items: [{ queueId: "q1", promptPreview: "第一条", attachmentCount: 0, createdAt: "" }],
          },
        },
        {
          type: "session-followup-queue",
          payload: {
            sessionId: "sess-2",
            reason: "enqueued",
            items: [{ queueId: "q9", promptPreview: "干扰会话", attachmentCount: 0, createdAt: "" }],
          },
        },
        {
          type: "session-followup-queue",
          payload: {
            sessionId: "sess-1",
            reason: "paused_on_error",
            items: [
              { queueId: "q1", promptPreview: "第一条", attachmentCount: 0, createdAt: "" },
              { queueId: "q2", promptPreview: "第二条", attachmentCount: 0, createdAt: "" },
            ],
          },
        },
      ],
      "sess-1"
    )
    assert.equal(latest?.items.length, 2)
    assert.equal(latest?.reason, "paused_on_error")
  })

  it("回归 P1：取消或乐观入队后，无关 eventPages 重放旧 session-followup-queue 绝不回滚队列态", () => {
    const cursorMap = new Map<string, string>()
    let queueMap: Record<string, SessionFollowUpQueueState> = {}
    const oldEvents = [
      {
        id: "ev-q-1",
        type: "session-followup-queue",
        sessionId: "sess-1",
        payload: {
          sessionId: "sess-1",
          reason: "enqueued",
          items: [{ queueId: "q1", promptPreview: "老追问", attachmentCount: 0, createdAt: "" }],
        },
      },
    ]

    // 首次消费旧事件
    const first = consumeFollowUpQueueIfNew(
      cursorMap,
      extractLatestFollowUpQueueWithCursor(oldEvents, "sess-1")
    )
    assert.ok(first)
    queueMap = applyFollowUpQueueSnapshot(queueMap, first!)
    assert.equal(queueMap["sess-1"]?.items.length, 1)

    // 用户取消排队（本地已清空）
    queueMap = applyFollowUpQueueSnapshot(queueMap, {
      sessionId: "sess-1",
      items: [],
      reason: "cancelled",
    })
    assert.equal(queueMap["sess-1"], undefined)

    // 流式输出新增无关事件，触发 eventPages 重跑 -> 旧事件指纹已被消费，不得回滚复活 q1
    const afterStreamDelta = [
      ...oldEvents,
      { id: "ev-out-2", type: "session-output", sessionId: "sess-1", payload: { text: "hello" } },
    ]
    const replayed = consumeFollowUpQueueIfNew(
      cursorMap,
      extractLatestFollowUpQueueWithCursor(afterStreamDelta, "sess-1")
    )
    assert.equal(replayed, null)
    assert.equal(queueMap["sess-1"], undefined)

    // 真正的新队列事件到来时可正常消费
    const withNewQueueEvent = [
      ...afterStreamDelta,
      {
        id: "ev-q-3",
        type: "session-followup-queue",
        sessionId: "sess-1",
        payload: {
          sessionId: "sess-1",
          reason: "enqueued",
          items: [{ queueId: "q2", promptPreview: "新追问", attachmentCount: 0, createdAt: "" }],
        },
      },
    ]
    const fresh = consumeFollowUpQueueIfNew(
      cursorMap,
      extractLatestFollowUpQueueWithCursor(withNewQueueEvent, "sess-1")
    )
    assert.ok(fresh)
    queueMap = applyFollowUpQueueSnapshot(queueMap, fresh!)
    assert.equal(queueMap["sess-1"]?.items[0]?.queueId, "q2")
  })
})
