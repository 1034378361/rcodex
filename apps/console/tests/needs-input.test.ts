import assert from "node:assert/strict"
import test from "node:test"
import {
  action,
  inline,
  isNeedsInputShortcut,
  type Need,
} from "../src/lib/needs-input.ts"
const a: Need = {
  kind: "approval",
  id: "a",
  domain: "session",
  actionMode: "inline_action",
  title: "",
  sourceTitle: "",
  createdAt: "",
  target: { sessionId: "s", approvalId: "a" },
}
test("接管与高危只跳转，始终允许须明确授权", () => {
  assert.equal(inline({ ...a, kind: "computer_use_takeover" }), false)
  assert.equal(inline({ ...a, riskLevel: "L3" }), false)
  assert.throws(() => action({ ...a, actionMode: "jump_only" }, -1, "approved"))
  assert.throws(() => action(a, -1, "always"))
  assert.deepEqual(
    action({ ...a, inlinePayload: { allowAlways: true } }, -1, "always").body,
    { decision: "always" }
  )
})
test("拍板只发送六个字段且按索引映射", () => {
  const review = {
    directEnabled: true,
    revision: 3,
    optionId: "go",
    nextTargetName: "B",
    nextTaskPreview: "review",
    options: [
      { optionIndex: 1, optionId: "go" },
      { optionIndex: 0, optionId: "stop" },
    ],
  }
  const n: Need = {
    ...a,
    kind: "botgroup_ask",
    target: { groupId: "g", seq: 5, messageId: "m" },
    inlinePayload: { options: ["no", "yes"], review },
  }
  assert.throws(() => action(n, -1, ""))
  const { body } = action(n, 1, "")
  assert.deepEqual(Object.keys(body).sort(), [
    "clientRequestId",
    "content",
    "optionId",
    "replyToAskId",
    "replyToAskSeq",
    "reviewRevision",
  ])
  assert.equal(body.optionId, "go")
  review.nextTaskPreview = ""
  assert.equal(inline(n), false)
})
test("智能体私聊使用指定线程和单题标识", () => {
  const n: Need = {
    ...a,
    kind: "input_request",
    domain: "taskbot",
    target: { sessionId: "s", requestId: "r", botId: "b", threadId: "t" },
    inlinePayload: { options: ["yes"], questionId: "q" },
  }
  assert.deepEqual(action(n, 0, "", "q"), {
    path: "/taskbots/b/chats/t/inputs/r/resolve",
    body: { answers: { q: ["yes"] } },
  })
})

test("待处理仅绑定 Alt+I，保留 ⌘K 和 Ctrl+K 命令搜索", () => {
  const key = {
    code: "KeyK",
    altKey: false,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    isComposing: false,
  }
  assert.equal(isNeedsInputShortcut({ ...key, metaKey: true }), false)
  assert.equal(isNeedsInputShortcut({ ...key, ctrlKey: true }), false)
  const shortcut = { ...key, code: "KeyI", altKey: true }
  assert.equal(isNeedsInputShortcut(shortcut), true)
  for (const modifier of ["ctrlKey", "metaKey", "shiftKey", "isComposing"]) {
    assert.equal(isNeedsInputShortcut({ ...shortcut, [modifier]: true }), false)
  }
})
