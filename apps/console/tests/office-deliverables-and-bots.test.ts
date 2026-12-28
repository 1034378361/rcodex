import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import {
  buildSaveFormatFileName,
  detectRecommendedOutputFormat,
  extractWorkplaceDeliverableBadges,
  getFormatDisplayLabel,
  getGeneratingLabel,
  hasMarkdownTable,
  matchesWorkplaceFocusFilter,
  OFFICE_SAVE_FORMAT_OPTIONS,
  WORKPLACE_FOCUS_FILTERS,
} from "../src/office/office-deliverable-format-helpers.ts"

const CONSOLE_ROOT = path.resolve(import.meta.dirname, "..")
const read = (rel: string) => fs.readFileSync(path.join(CONSOLE_ROOT, rel), "utf8")

test("智能格式推荐按表格/分节大纲/报告/短笔记准确识别", () => {
  const tableMd = "### 门店核查\n| 门店 | 金额 |\n| --- | --- |\n| 华东 | 1200 |"
  assert.equal(hasMarkdownTable(tableMd), true)
  assert.equal(detectRecommendedOutputFormat(tableMd), "xlsx")

  const pptMd = "## 封面背景\n- 市场规模\n## 核心策略\n- 渠道布局\n## 实施排期\n- 阶段目标"
  assert.equal(hasMarkdownTable(pptMd), false)
  assert.equal(detectRecommendedOutputFormat(pptMd), "pptx")

  const shortNote = "今天下午三点在二号会议室同步季度进度。"
  assert.equal(detectRecommendedOutputFormat(shortNote), "md")

  const longDoc = `${"这是一段完整的年度经营复盘与项目总结报告内容，包含核心目标回顾与改进方向说明。".repeat(4)}`
  assert.equal(detectRecommendedOutputFormat(longDoc), "docx")
})

test("四格式文件名净化、忙碌态文案与职场筛选/交付徽标", () => {
  assert.equal(OFFICE_SAVE_FORMAT_OPTIONS.length, 4)
  assert.equal(buildSaveFormatFileName("Q4/复盘报告.md", "docx"), "Q4 复盘报告.docx")
  assert.equal(buildSaveFormatFileName("预算对比*", "xlsx"), "预算对比.xlsx")
  assert.equal(buildSaveFormatFileName("   ", "pptx"), "成果文档.pptx")

  assert.equal(getFormatDisplayLabel("xlsx"), "Excel 表格")
  assert.equal(getGeneratingLabel("docx"), "正在生成 Word 文档…")
  assert.equal(getGeneratingLabel("pptx"), "正在生成 PPT 演示稿…")

  assert.ok(WORKPLACE_FOCUS_FILTERS.length >= 6)
  assert.equal(
    matchesWorkplaceFocusFilter(
      { name: "行政与会议秘书", description: "整理会议纪要与通知公告" },
      "admin"
    ),
    true
  )
  assert.equal(
    matchesWorkplaceFocusFilter(
      { name: "财务报销与预算助手", description: "核对费用与预算对比表" },
      "data"
    ),
    true
  )
  assert.equal(
    matchesWorkplaceFocusFilter(
      { name: "法务合规初审官", description: "合同条款风险排查" },
      "hr-legal"
    ),
    true
  )

  const badges = extractWorkplaceDeliverableBadges({
    name: "活动运营策划",
    description: "输出活动方案、推广排期表与复盘报告",
  })
  assert.ok(badges.includes("PPT 方案") && badges.includes("Excel 表格"))
  assert.ok(badges.length <= 3)
})

test("Office 四格式直出、新成品平静感知与职场精选市场接线守卫", () => {
  const api = read("src/office/office-sprint2-api.ts")
  const widgets = read("src/office/office-handoff-widgets.tsx")
  const briefings = read("src/office/views/office-briefings-view.tsx")
  const preview = read("src/office/preview/office-deliverable-preview-stage.tsx")
  const taskView = [
    "src/office/views/office-task-view.tsx",
    "src/office/views/office-task-header.tsx",
    "src/office/views/office-task-send.ts",
    "src/office/views/office-task-stream.tsx",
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
  const teamView = read("src/office/views/office-team-view.tsx")
  const templatesView = read("src/views/templates-view.tsx")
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

  assert.ok(api.includes("outputFormat") && api.includes("formatNote"))
  assert.ok(widgets.includes("当前内容未检测到表格，将按条目整理为单表"))
  assert.ok(widgets.includes("改存 Word") && widgets.includes("生成并保存"))
  assert.ok(widgets.includes("OfficeDeliverableChip"))
  assert.ok(briefings.includes("OfficeSaveDeliverableDialog"))
  assert.ok(preview.includes("新生成") && preview.includes("查看最新"))
  assert.ok(taskView.includes("OfficePreviewToggleButton") && taskView.includes("OfficeEmployeeChatBubble"))
  assert.ok((groupsView.includes("OfficeDeliverableChip") || groupsView.includes("OfficeArtifactCardList")) && groupsView.includes("newBannerCount"))
  assert.ok(teamView.includes('defaultScope="office"'))
  assert.ok(templatesView.includes("职场精选") && templatesView.includes("全部市场"))
  assert.ok(shell.includes("OfficeStarterShowcase") && shell.includes("OfficePromptLibraryModal"))

  const files = [
    "src/office/office-deliverable-format-helpers.ts",
    "src/office/office-handoff-widgets.tsx",
    "src/office/preview/office-deliverable-preview-stage.tsx",
    "src/office/views/office-task-view.tsx",
    "src/office/views/office-groups-view.tsx",
    "src/office/views/office-briefings-view.tsx",
    "src/office/views/office-team-view.tsx",
    "src/office/office-shell.tsx",
  ]
  const forbiddenBlur = ["backdrop", "blur"].join("-")
  const forbiddenHtml = ["dangerously", "SetInnerHTML"].join("")
  const forbiddenAuto = ["auto", "Play"].join("")

  for (const file of files) {
    const src = read(file)
    assert.ok(!src.includes(forbiddenBlur), `${file} 严禁新增毛玻璃滤镜`)
    assert.ok(!src.includes(forbiddenHtml), `${file} 严禁原生 HTML 字符串注入`)
    assert.ok(!src.includes(forbiddenAuto), `${file} 严禁自动播放`)
  }
})
