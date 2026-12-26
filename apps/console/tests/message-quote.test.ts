import test from "node:test"
import assert from "node:assert/strict"

import {
  clearQuoteDraftForTarget,
  getQuoteDraftForTarget,
  normalizeQuoteExcerpt,
  parseMessageQuoteRef,
  resolveQuoteJumpCandidateIds,
  setQuoteDraftForTarget,
  type MessageQuoteDraftMap,
  type MessageQuoteRef,
} from "../src/lib/message-quote.ts"
import { buildSessionTimeline } from "../src/lib/sessions-api.ts"

test("normalizeQuoteExcerpt 拍平换行、硬截断 240 字并兜底非纯文本占位", () => {
  assert.equal(normalizeQuoteExcerpt("第一行\n  第二行\t第三行"), "第一行 第二行 第三行")
  const longText = "甲".repeat(300)
  const truncated = normalizeQuoteExcerpt(longText)
  assert.equal(truncated.length, 240)
  assert.ok(truncated.endsWith("…"))

  assert.equal(normalizeQuoteExcerpt("   ", { hasImage: true }), "[图片]")
  assert.equal(normalizeQuoteExcerpt("", { hasFile: true }), "[文件]")
  assert.equal(normalizeQuoteExcerpt("", { hasImage: true, hasFile: true }), "[图片]")
  assert.equal(normalizeQuoteExcerpt("   "), "[消息]")
})

test("parseMessageQuoteRef 容错解析并归一化字段", () => {
  assert.equal(parseMessageQuoteRef(null), null)
  assert.equal(parseMessageQuoteRef({ messageId: "", excerpt: "abc" }), null)
  assert.equal(parseMessageQuoteRef({ messageId: "m1", excerpt: "   " })?.excerpt, "[消息]")

  const parsed = parseMessageQuoteRef({
    messageId: "  m-42 ",
    seq: 42,
    senderRole: "bot",
    senderName: "  架构师  ",
    excerpt: "方案\n已定稿",
  })
  assert.deepEqual(parsed, {
    messageId: "m-42",
    seq: 42,
    senderRole: "bot",
    senderName: "架构师",
    excerpt: "方案 已定稿",
  })
})

test("草稿引用按 (targetKind, targetId) 严格隔离，三场景互不串线", () => {
  const qSession: MessageQuoteRef = {
    messageId: "s-msg-1",
    senderRole: "assistant",
    senderName: "助手",
    excerpt: "会话消息摘录",
  }
  const qBot: MessageQuoteRef = {
    messageId: "b-msg-1",
    senderRole: "bot",
    senderName: "产品经理",
    excerpt: "智能体消息摘录",
  }
  const qGroup: MessageQuoteRef = {
    messageId: "g-msg-9",
    seq: 9,
    senderRole: "bot",
    senderName: "QA",
    excerpt: "协作群消息摘录",
  }

  let map: MessageQuoteDraftMap = {}
  // 即使 ID 同名，不同 targetKind 也必须完全隔离
  map = setQuoteDraftForTarget(map, "session", "same-id", qSession)
  map = setQuoteDraftForTarget(map, "taskbot", "same-id", qBot)
  map = setQuoteDraftForTarget(map, "botgroup", "same-id", qGroup)

  assert.equal(getQuoteDraftForTarget(map, "session", "same-id")?.messageId, "s-msg-1")
  assert.equal(getQuoteDraftForTarget(map, "taskbot", "same-id")?.messageId, "b-msg-1")
  assert.equal(getQuoteDraftForTarget(map, "botgroup", "same-id")?.seq, 9)

  // 清空 session 不影响 taskbot 与 botgroup
  map = clearQuoteDraftForTarget(map, "session", "same-id")
  assert.equal(getQuoteDraftForTarget(map, "session", "same-id"), null)
  assert.equal(getQuoteDraftForTarget(map, "taskbot", "same-id")?.messageId, "b-msg-1")
  assert.equal(getQuoteDraftForTarget(map, "botgroup", "same-id")?.seq, 9)
})

test("P0 回归：普通会话时间线为 user/assistant 提供不含 u-/a- 前缀与合成指纹的权威 quoteMessageId", () => {
  const { items } = buildSessionTimeline([
    {
      message: {
        type: "session-user-input",
        timestamp: "2026-12-26T14:00:00.000Z",
        payload: {
          prompt: "用户无显式 ID 的消息",
        },
      },
    },
    {
      message: {
        type: "session-user-input",
        timestamp: "2026-12-26T14:00:05.000Z",
        requestId: "req-user-2",
        payload: {
          clientUserMessageId: "client-msg-2",
          prompt: "带 clientUserMessageId 的用户消息",
        },
      },
    },
    {
      message: {
        type: "session-output",
        timestamp: "2026-12-26T14:00:10.000Z",
        payload: {
          eventType: "item/completed",
          jsonPayload: {
            turnId: "turn-9",
            item: {
              id: "agent-item-77",
              type: "agentMessage",
              text: "助手回复内容",
            },
          },
        },
      },
    },
  ])

  const userNoExplicit = items.find((i) => i.content === "用户无显式 ID 的消息")
  const userWithClient = items.find((i) => i.content === "带 clientUserMessageId 的用户消息")
  const assistantMsg = items.find((i) => i.content === "助手回复内容")

  assert.ok(userNoExplicit)
  assert.equal(userNoExplicit.quoteMessageId, "2026-12-26T14:00:00.000Z")
  assert.ok(!userNoExplicit.quoteMessageId!.startsWith("u-"))
  assert.ok(!userNoExplicit.quoteMessageId!.includes("|"))

  assert.ok(userWithClient)
  assert.equal(userWithClient.quoteMessageId, "client-msg-2")
  assert.ok(!userWithClient.quoteMessageId!.startsWith("u-"))

  assert.ok(assistantMsg)
  assert.equal(assistantMsg.quoteMessageId, "agent-item-77")
  assert.ok(!assistantMsg.quoteMessageId!.startsWith("a-"))

  // 跨端回跳同时覆盖用户与助手消息（原始 ID、u-/a- 前缀、timestamp 均能映射到目标 DOM ID）
  const userJumpCandidates = resolveQuoteJumpCandidateIds(
    "2026-12-26T14:00:00.000Z",
    items
  )
  assert.equal(userJumpCandidates[0], userNoExplicit.id)

  const assistantJumpCandidates = resolveQuoteJumpCandidateIds("agent-item-77")
  assert.ok(assistantJumpCandidates.includes("agent-item-77"))
  assert.ok(assistantJumpCandidates.includes("a-agent-item-77"))
  assert.ok(assistantJumpCandidates.includes("u-agent-item-77"))

  const assistantMapped = resolveQuoteJumpCandidateIds("agent-item-77", items)
  assert.equal(assistantMapped[0], assistantMsg.id)
})
