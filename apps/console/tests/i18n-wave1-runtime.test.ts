import assert from "node:assert/strict"
import test from "node:test"
import { translateConsoleText } from "../src/lib/i18n-en.ts"

const CJK_RE = /[\u4e00-\u9fff]/

test("Wave 1 运行时动态模板与单复数精确翻译（零中文残留）", () => {
  const cases: Array<[string, string]> = [
    // P1-1: sessions-view 加载更多（保持既有契约 Load more (a / b)，容忍空格与可选「条」）
    ["加载更多（已显示 20 / 50）", "Load more (20 / 50)"],
    ["加载更多（已显示 20/50）", "Load more (20 / 50)"],
    ["加载更多（已显示 20 / 50 条）", "Load more (20 / 50)"],
    // P1-2: session-subagents-panel 协作子 Agent（沿用既有权威译文）
    ["协作子 Agent（共 2）", "Subagents (2)"],
    ["协作子 Agent（运行中 1 / 共 2）", "Subagents (1 running / 2 total)"],
    // P1-3: target-schedules-panel 新建定时任务说明（沿用既有权威译文）
    [
      "到达计划时间后自动触发执行，结果会写入群消息流并按需推送通知。",
      "Triggers automatically at the scheduled time; results post to group feed with optional alerts.",
    ],
    [
      "到达计划时间后自动触发执行，结果会写入智能体对话并按需推送通知。",
      "Triggers automatically at the scheduled time; results post to agent chat with optional alerts.",
    ],
    // P1-4: automation-view 飞书渠道汇总行（沿用既有格式并修正单复数）
    [
      "机器人：Demo · AppID：cli_xxx · 2 位管理员",
      "Bot: Demo · AppID: cli_xxx · 2 admins",
    ],
    [
      "机器人：Helper · AppID：cli_yyy · 1 位管理员",
      "Bot: Helper · AppID: cli_yyy · 1 admin",
    ],
    // P2: 单复数与顺手补缺
    ["2 项待审批（1 个会话）", "2 pending approvals (1 session)"],
    ["1 项待审批（3 个会话）", "1 pending approval (3 sessions)"],
    ["模板", "Templates"],
  ]

  for (const [source, expected] of cases) {
    const actual = translateConsoleText(source, "en")
    assert.equal(actual, expected, `Failed for ${JSON.stringify(source)}`)
    assert.equal(CJK_RE.test(actual), false, `Output still contains CJK for ${JSON.stringify(source)}: ${actual}`)
  }
})
