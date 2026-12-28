import assert from "node:assert/strict"
import test from "node:test"
import { gatewayApi } from "../src/lib/gateway-api.ts"
import { reviewBody } from "../src/lib/botgroup-review-click.ts"

test("直达按下标绑定原文，仅发送六个字段", () => {
  const review = { enabled: true, revision: 3, options: [{ optionIndex: 1, optionId: "b", to: "private" }] }
  const body = reviewBody({ review, index: 1, labels: ["A", "@B。"] }, "ask", 7)
  assert.match(body.clientRequestId, /^[a-f0-9]{32}$/)
  assert.deepEqual(body, { content: "@B。", optionId: "b", reviewRevision: 3,
    replyToAskId: "ask", replyToAskSeq: 7, clientRequestId: body.clientRequestId })
  assert.throws(() => reviewBody({ review, index: 0, labels: ["A"] }, "ask", 7))
})

test("普通发送参数与直达点击互斥，手写回复不直达", async t => {
  const bodies: Record<string, unknown>[] = []
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)))
    return Response.json({ ok: true })
  })
  const target = { replyToAskId: "ask", replyToAskSeq: 7 }
  const review = { enabled: true, revision: 3, options: [{ optionIndex: 0, optionId: "a" }] }
  await gatewayApi.sendBotGroupMessage("g", "ignored", [], ["B"], {
    ...target, interrupt: true, deliveryMode: "queue",
    selection: { review, index: 0, labels: ["@B。"] },
  })
  await gatewayApi.sendBotGroupMessage("g", "补充说明", [], [], target)
  assert.deepEqual(bodies, [
    { ...target, content: "@B。", optionId: "a", reviewRevision: 3,
      clientRequestId: bodies[0].clientRequestId },
    { ...target, content: "补充说明" },
  ])
})
