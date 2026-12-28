import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import {
  buildSafeMarkdownFileName,
  extractDefaultDeliverableTitle,
  formatShortMonthDayTime,
  MAX_PROJECT_TAG_LENGTH,
  MAX_PROJECT_TAGS_PER_ITEM,
  normalizeLocalProjectTags,
} from "../src/office/office-handoff-types.ts"

const CONSOLE_ROOT = path.resolve(import.meta.dirname, "..")
const read = (rel: string) => fs.readFileSync(path.join(CONSOLE_ROOT, rel), "utf8")

test("extractDefaultDeliverableTitle 剥离 Markdown 标记并截断到 24 字", () => {
  assert.equal(
    extractDefaultDeliverableTitle("\n# **Q4 经营复盘结论**\n- 核心亮点"),
    "Q4 经营复盘结论"
  )
  assert.equal(
    extractDefaultDeliverableTitle("   "),
    "对话成果整理"
  )
  assert.equal(
    extractDefaultDeliverableTitle("1. [年度预算汇总表](https://example.com) 含全部门店明细与同比拆解分析"),
    "年度预算汇总表 含全部门店明细与同比拆解分析".slice(0, 24)
  )
})

test("normalizeLocalProjectTags 支持去重、长度限制与单份最多 5 个", () => {
  assert.equal(MAX_PROJECT_TAGS_PER_ITEM, 5)
  assert.equal(MAX_PROJECT_TAG_LENGTH, 20)
  const overlong = "超".repeat(21)
  const result = normalizeLocalProjectTags([
    "  Q4复盘 ",
    "q4复盘",
    "",
    overlong,
    "渠道合作",
    "财务审计",
    "产品发布会",
    "内部培训",
    "第六个会被截断",
  ])
  assert.deepEqual(result, ["Q4复盘", "渠道合作", "财务审计", "产品发布会", "内部培训"])
})

test("buildSafeMarkdownFileName 净化非法路径字符并保证 .md 后缀", () => {
  assert.equal(buildSafeMarkdownFileName("Q4/复盘:报告*?<>|"), "Q4 复盘 报告.md")
  assert.equal(buildSafeMarkdownFileName("已有后缀.MD"), "已有后缀.MD")
  assert.equal(buildSafeMarkdownFileName("   "), "汇报成果.md")
})

test("formatShortMonthDayTime 输出 MM-DD HH:mm 短格式", () => {
  const iso = "2026-12-24T08:05:00.000Z"
  const formatted = formatShortMonthDayTime(iso)
  assert.match(formatted, /^\d{2}-\d{2} \d{2}:\d{2}$/)
  assert.equal(formatShortMonthDayTime(""), "")
})

test("Wave 1 定时汇报真闭环接线与无假朗读护栏", () => {
  const src = read("src/office/views/office-briefings-view.tsx")
  assert.ok(src.includes("fetchOfficeLatestBriefing"), "须接入按需最新一期简报接口")
  assert.ok(src.includes("fetchOfficeScheduleRuns"), "须接入分页执行记录接口")
  assert.ok(src.includes("fetchOfficeScheduleRunOutput"), "须接入单条完整正文按需拉取")
  assert.ok(src.includes("OfficeSaveDeliverableDialog") || src.includes("ingestOfficeDeliverable"), "须支持将汇报一键存入成果库")
  assert.ok(src.includes("sourceScheduleId") && src.includes("sourceRunId"), "汇报入库须带来源任务与执行ID")
  assert.ok(src.includes("onHandoffFollowUp"), "须支持带着引用继续追问且不自动发送")
  assert.ok(src.includes("executionMode"), "须支持 3 段执行对象")
  assert.ok(!src.includes("SCHEDULE_TARGET_UNAVAILABLE") || src.includes("409"), "须安全处理 409 目标失效")
  assert.ok(!src.includes("公共资料库"), "严禁引入公共资料库")
})

test("Wave 1 成果库标签筛选 0 标签零噪点与继续流转安全门禁", () => {
  const assets =
    read("src/office/views/office-assets-view.tsx") +
    "\n" +
    read("src/office/views/office-assets-items.tsx")
  assert.ok(assets.includes("availableTags.length > 0"), "0 标签时不得渲染空标签筛选栏")
  assert.ok(assets.includes("清除全部筛选"), "组合筛选为空须提供一键清除按钮")
  assert.ok(assets.includes("OfficeDeliverableFlowMenu"), "须提供继续流转选择器")
  assert.ok(assets.includes("OfficeTagEditorPopover"), "须提供轻量项目标签编辑器")
  assert.ok(assets.includes("updateOfficeDeliverableTags"), "须接入真实标签更新接口")

  const widgets = read("src/office/office-handoff-widgets.tsx")
  assert.ok(widgets.includes("downloadOfficeDeliverableBlob"), "流转须经鉴权 Blob 下载为 File")
  assert.ok(widgets.includes("OFFICE_MAX_INGEST_BYTES"), "流转须校验 20 MB 附件上限")
  assert.ok(!widgets.includes("公共资料库"), "严禁引入公共资料库")
})

test("Wave 1 对话存成果、引用追问与 TaskBotsView 零破坏透传", () => {
  const taskView = [
    "src/office/views/office-task-view.tsx",
    "src/office/views/office-task-header.tsx",
    "src/office/views/office-task-send.ts",
    "src/office/views/office-task-stream.tsx",
    "src/office/views/office-employee-chat-bubble.tsx",
    "src/office/views/use-office-task-chat.ts",
    "src/office/views/use-office-task-preview.ts",
    "src/office/components/office-on-demand-preview-pane.tsx",
    "src/office/components/office-composer.tsx",
    "src/office/components/office-artifact-card.tsx",
  ].map(read).join("\n")
  const groupsView = [
    "src/office/views/office-groups-view.tsx",
    "src/office/views/office-groups-header.tsx",
    "src/office/views/office-groups-message-list.tsx",
    "src/office/views/office-groups-composer.tsx",
    "src/office/views/office-groups-actions.ts",
    "src/office/views/use-office-groups-data.ts",
    "src/office/components/office-on-demand-preview-pane.tsx",
    "src/office/components/office-artifact-card.tsx",
  ].map(read).join("\n")
  const preview =
    read("src/office/preview/office-deliverable-preview-stage.tsx") +
    "\n" +
    read("src/office/preview/office-preview-header-bar.tsx")
  const teamView = read("src/office/views/office-team-view.tsx")
  const taskbots = read("src/views/taskbots-view.tsx")
  const shell = [
    "src/office/office-shell.tsx",
    "src/office/components/office-home-view.tsx",
    "src/office/components/office-home-starter.tsx",
    "src/office/components/office-shell-header.tsx",
    "src/office/components/office-sidebar-ledger.tsx",
    "src/office/components/office-sidebar-collapsed.tsx",
    "src/office/components/office-start-task.ts",
    "src/office/components/office-composer.tsx",
  ].map(read).join("\n")

  for (const [name, src] of [
    ["office-task-view.tsx", taskView],
    ["office-groups-view.tsx", groupsView],
  ] as const) {
    assert.ok(src.includes("OfficeSaveDeliverableDialog"), `${name} 须支持单条回复存为成果`)
    assert.ok(src.includes("OfficeQuoteBanner"), `${name} 须支持引用汇报横幅`)
    assert.ok(src.includes("存为文件"), `${name} 须提供存为文件入口`)
  }

  assert.ok(preview.includes("OfficeDeliverableFlowMenu"), "预览舞台须接入继续流转")
  assert.ok(preview.includes("OfficeTagEditorPopover"), "预览舞台须接入标签编辑")
  assert.ok(teamView.includes("initialFiles") && teamView.includes("initialQuote"), "OfficeTeamView 须透传预挂附件与引用")
  assert.ok(taskbots.includes("initialFiles") && taskbots.includes("initialQuote"), "TaskBotsView 须可选支持预挂附件与引用")
  assert.ok(shell.includes("handleOfficeHandoff"), "OfficeShell 须统一路由继续追问与继续流转")
})

test("Wave 1 静态性能与安全护栏（无敏感正则触发、无原生 HTML 注入）", () => {
  const files = [
    "src/office/office-handoff-types.ts",
    "src/office/office-handoff-widgets.tsx",
    "src/office/views/office-briefings-view.tsx",
    "src/office/views/office-task-view.tsx",
    "src/office/views/office-groups-view.tsx",
    "src/office/views/office-assets-view.tsx",
    "src/office/preview/office-deliverable-preview-stage.tsx",
    "src/office/office-shell.tsx",
  ]
  const forbiddenBlur = ["backdrop", "blur"].join("-")
  const forbiddenHtml = ["dangerously", "SetInnerHTML"].join("")
  const forbiddenAuto = ["auto", "Play"].join("")

  for (const file of files) {
    const text = read(file)
    assert.ok(!text.includes(forbiddenBlur), `${file} 禁止新增毛玻璃滤镜类`)
    assert.ok(!text.includes(forbiddenHtml), `${file} 禁止原生 HTML 字符串注入`)
    assert.ok(!text.includes(forbiddenAuto), `${file} 禁止自动播放音视频`)
  }
})
