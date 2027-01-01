import assert from "node:assert/strict"
import test from "node:test"
import {
  getActiveInputStatusMeta,
  mergeActiveInputList,
  mergeActiveInputView,
  type BotGroupActiveInputLocalEntry,
} from "../src/lib/botgroup-active-inputs.ts"

test("version 单调合并保留本地正文摘要，并严禁把 recorded 渲染为已生效", () => {
  const initial: BotGroupActiveInputLocalEntry[] = [
    {
      groupId: "g-1",
      botId: "bot-agy",
      botName: "赖皓",
      text: "补充边界校验",
      textPreview: "补充边界校验",
      inputId: "in-1",
      clientInputId: "ci-1",
      taskId: "task-1",
      intentId: "intent-1",
      expectedTurnId: "rt-1",
      mode: "append_current",
      status: "sending",
      version: 2,
      createdAt: "2027-01-01T00:00:00.000Z",
      updatedAt: "2027-01-01T00:00:02.000Z",
    },
  ]

  // 低版本事件不得倒退状态
  const stale = mergeActiveInputView(initial, {
    groupId: "g-1",
    inputId: "in-1",
    clientInputId: "ci-1",
    taskId: "task-1",
    intentId: "intent-1",
    expectedTurnId: "rt-1",
    mode: "append_current",
    status: "recorded",
    version: 1,
    createdAt: "2027-01-01T00:00:00.000Z",
    updatedAt: "2027-01-01T00:00:01.000Z",
  })
  assert.equal(stale[0].status, "sending")
  assert.equal(stale[0].version, 2)

  // 高版本事件推进状态且不丢失本地 text/botName
  const updated = mergeActiveInputList(stale, "g-1", [
    {
      inputId: "in-1",
      clientInputId: "ci-1",
      taskId: "task-1",
      intentId: "intent-1",
      expectedTurnId: "rt-1",
      mode: "append_current",
      status: "accepted",
      version: 3,
      createdAt: "2027-01-01T00:00:00.000Z",
      updatedAt: "2027-01-01T00:00:03.000Z",
    },
  ])
  assert.equal(updated[0].status, "accepted")
  assert.equal(updated[0].botName, "赖皓")
  assert.equal(updated[0].text, "补充边界校验")

  assert.doesNotMatch(getActiveInputStatusMeta("recorded").label, /已生效|已追加/)
  assert.equal(getActiveInputStatusMeta("accepted").label, "已追加至当前任务")
  assert.equal(getActiveInputStatusMeta("rejected_not_applied").label, "未能注入")
  assert.equal(getActiveInputStatusMeta("uncertain").label, "注入结果待确认")
  assert.equal(getActiveInputStatusMeta("revoked").label, "已随停止撤销")
})

test("SSE v2 先到、GET 对账 v1 后到时保留高版本状态并回填缺失定位字段", () => {
  const afterSse = mergeActiveInputView([], {
    groupId: "g-1",
    inputId: "in-race",
    clientInputId: "ci-race",
    taskId: "task-1",
    intentId: "",
    expectedTurnId: "",
    mode: "append_current",
    status: "sending",
    version: 2,
    createdAt: "2027-01-01T00:00:01.000Z",
    updatedAt: "2027-01-01T00:00:02.000Z",
  })

  const afterGet = mergeActiveInputView(afterSse, {
    groupId: "g-1",
    inputId: "in-race",
    clientInputId: "ci-race",
    taskId: "task-1",
    intentId: "intent-1",
    expectedTurnId: "rt-1",
    mode: "append_current",
    status: "recorded",
    version: 1,
    botId: "bot-agy",
    botName: "赖皓",
    text: "请先跑单测再收口",
    createdAt: "2027-01-01T00:00:01.000Z",
    updatedAt: "2027-01-01T00:00:01.000Z",
  })
  assert.equal(afterGet[0].status, "sending")
  assert.equal(afterGet[0].version, 2)
  assert.equal(afterGet[0].expectedTurnId, "rt-1")
  assert.equal(afterGet[0].intentId, "intent-1")
  assert.equal(afterGet[0].botName, "赖皓")
  assert.equal(afterGet[0].textPreview, "请先跑单测再收口")
})
