import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import {
  buildDeliverableFileName,
  checkDeliverableMentionGuard,
  OFFICE_MENTION_MAX_BYTES,
  removeMentionToken,
} from "../src/office/office-mention-helpers.ts"
import {
  collapseOfficeProcessSteps,
  deriveOfficeProcessCardStatus,
  formatOfficeElapsed,
  mapPlanStepToOfficeItem,
  mapTraceStepToOfficeLabel,
  OFFICE_PROCESS_DEFAULT_VISIBLE,
  OFFICE_PROCESS_EXPANDED_CAP,
  sanitizeOfficeProcessText,
} from "../src/office/office-process-mapper.ts"

const CONSOLE_ROOT = path.resolve(import.meta.dirname, "..")
const read = (rel: string) => fs.readFileSync(path.join(CONSOLE_ROOT, rel), "utf8")

test("office-process-mapper 白名单映射绝不透传原始命令行、路径或工具 ID", () => {
  const cases = [
    { id: "1", kind: "reasoning", title: "internal reasoning chain", detail: "bash -c ls /data/secret" },
    { id: "2", kind: "file", title: "/data/remote_vibecoding_app/secret.ts" },
    { id: "3", kind: "approval", title: "mcp__deploy_prod" },
    { id: "4", kind: "error", title: "exit code 1 stderr traceback" },
    { id: "5", kind: "tool", title: "exa web search" },
    { id: "6", kind: "command", title: "python3 export_excel.py --out C:\\Users\\foo\\a.xlsx" },
    { id: "7", kind: "tool", title: "generate ppt slide deck" },
    { id: "8", kind: "command", title: "rm -rf /home/user/tmp && curl https://example.com" },
  ]
  const labels = cases.map((c) => mapTraceStepToOfficeLabel(c))
  assert.deepEqual(labels, [
    "梳理思路与结构",
    "整理文档与素材内容",
    "等待您确认一项操作",
    "处理遇到中断，正在调整",
    "检索参考资料",
    "核算表格数据",
    "编排演示文稿",
    "检索参考资料",
  ])

  const fallback = mapTraceStepToOfficeLabel({
    id: "9",
    kind: "command",
    title: "node scripts/weird_internal_op.mjs /data/foo",
  })
  assert.equal(fallback, "调用办公技能处理中")
  for (const text of [...labels, fallback]) {
    assert.ok(!/(bash|python|node|\/data|C:\\|mcp__|stderr|exit code)/i.test(text))
  }
})

test("sanitizeOfficeProcessText 强脱敏路径、技术词、JSON 并截断到 48 字", () => {
  const dirty =
    '执行 bash /data/a/b/c.md 与 mcp__foo_bar {"cmd":"rm"} exit code 1 整理核心经营结论'
  const clean = sanitizeOfficeProcessText(dirty)
  assert.ok(!/(bash|\/data|mcp__|exit code|\{)/i.test(clean))
  assert.ok(clean.includes("整理核心经营结论"))

  const onlyTech = sanitizeOfficeProcessText("node /home/user/app/run.js {\"a\":1}")
  assert.equal(onlyTech, "")

  const long = sanitizeOfficeProcessText("汇总".repeat(40))
  assert.equal(long.length, 48)

  const plan = mapPlanStepToOfficeItem({ step: "python3 /data/x/y/z.py", status: "in_progress" }, 0)
  assert.equal(plan.status, "running")
  assert.equal(plan.text, "推进第 1 项步骤")
})

test("collapseOfficeProcessSteps 支持相邻同义合并、默认 5 步与展开封顶 12 步", () => {
  assert.equal(OFFICE_PROCESS_DEFAULT_VISIBLE, 5)
  assert.equal(OFFICE_PROCESS_EXPANDED_CAP, 12)

  // 连续 3 个相同思考步应合并为 1 条
  const mergedTest = collapseOfficeProcessSteps([
    { id: "1", kind: "reasoning", status: "done" },
    { id: "2", kind: "reasoning", status: "done" },
    { id: "3", kind: "reasoning", status: "done" },
    { id: "4", kind: "file", status: "running" },
  ])
  assert.equal(mergedTest.totalRawCount, 4)
  assert.equal(mergedTest.totalMergedCount, 2)
  assert.equal(mergedTest.visibleSteps[0]!.displayLabel, "梳理思路与结构（3 次）")

  // 构造 16 个交替步骤，验证默认 5 步、展开封顶 12 步
  const alternating = Array.from({ length: 16 }, (_, idx) => ({
    id: `s-${idx}`,
    kind: idx % 2 === 0 ? "reasoning" : "file",
    status: idx === 15 ? "running" : "done",
  }))
  const defaultView = collapseOfficeProcessSteps(alternating, { expandedAll: false })
  assert.equal(defaultView.visibleSteps.length, 5)
  assert.equal(defaultView.hiddenBeforeExpandCount, 11)
  assert.equal(defaultView.omittedBeyondCapCount, 4)

  const expandedView = collapseOfficeProcessSteps(alternating, { expandedAll: true })
  assert.equal(expandedView.visibleSteps.length, 12)
  assert.equal(expandedView.hiddenBeforeExpandCount, 0)
  assert.equal(expandedView.omittedBeyondCapCount, 4)
  assert.equal(expandedView.visibleSteps[11]!.id, "s-15")
})

test("formatOfficeElapsed 与 deriveOfficeProcessCardStatus 严格区分中断与失败", () => {
  const start = "2026-12-24T08:00:00.000Z"
  const end = "2026-12-24T08:01:23.000Z"
  const res = formatOfficeElapsed(start, end, false)
  assert.equal(res.clock, "01:23")
  assert.equal(res.label, "1 分 23 秒")

  assert.equal(
    deriveOfficeProcessCardStatus({ isLiveTurn: true, sessionStatus: "waiting-approval", hasPendingApproval: true }),
    "approval"
  )
  assert.equal(
    deriveOfficeProcessCardStatus({ isLiveTurn: true, sessionStatus: "running" }),
    "running"
  )
  assert.equal(
    deriveOfficeProcessCardStatus({ isLiveTurn: false, sessionStatus: "interrupted" }),
    "interrupted"
  )
  assert.equal(
    deriveOfficeProcessCardStatus({ isLiveTurn: false, traceFailed: true }),
    "failed"
  )
  assert.equal(
    deriveOfficeProcessCardStatus({ isLiveTurn: false, sessionStatus: "completed" }),
    "done"
  )
})

test("成果库 @ 引用守卫：去重、20 MB 拦截与邮箱忽略", () => {
  const set = new Set(["art-1"])
  assert.equal(checkDeliverableMentionGuard({ artifactId: "art-1", sizeBytes: 100 }, set), "already_attached")
  assert.equal(
    checkDeliverableMentionGuard({ artifactId: "art-2", sizeBytes: OFFICE_MENTION_MAX_BYTES + 1 }, set),
    "oversized"
  )
  assert.equal(
    checkDeliverableMentionGuard({ artifactId: "art-2", sizeBytes: 1024 }, set),
    "ok"
  )

  const removed = removeMentionToken("请参考 @Q4复盘 后更新摘要", 9)
  assert.equal(removed.nextText, "请参考 后更新摘要")
  assert.equal(removed.nextCursor, 3)

  const email = removeMentionToken("发送给 name@company.com", 16)
  assert.equal(email.nextText, "发送给 name@company.com")

  assert.equal(buildDeliverableFileName("季度汇报", "pptx"), "季度汇报.pptx")
  assert.equal(buildDeliverableFileName("季度汇报.PPTX", "pptx"), "季度汇报.PPTX")
})

test("透明执行与成果快引全量接线与安全性能守卫", () => {
  const sessionsApi = read("src/lib/sessions-api.ts")
  const gatewayApi = read("src/lib/gateway-api.ts")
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
  const employeeBubble = read("src/office/views/office-employee-chat-bubble.tsx")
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
  const attachments = read("src/office/office-attachments.tsx")
  const mentionHook = read("src/office/use-office-deliverable-mention.ts")
  const processCard = read("src/office/office-process-card.tsx")

  assert.ok(sessionsApi.includes("officePlanMode"), "sessionsApi 须透传 officePlanMode")
  assert.ok(gatewayApi.includes("officePlanMode"), "gatewayApi 须透传 officePlanMode")
  assert.ok(taskView.includes("OfficeProcessCard"), "OfficeTaskView 须使用 OfficeProcessCard")
  assert.ok(employeeBubble.includes("OfficePlanConfirmBar"), "OfficeEmployeeChatBubble 须使用 OfficePlanConfirmBar")
  assert.ok(taskView.includes("OfficeDeliverableMentionPanel"), "OfficeTaskView 须支持 @ 引用成果")
  assert.ok(shell.includes("OfficeModeSegmentPill"), "OfficeShell 首页须接入先出计划分段切换")
  assert.ok(shell.includes("OfficeDeliverableMentionPanel"), "OfficeShell 首页须支持 @ 引用成果")
  assert.ok(groupsView.includes("OfficeUnifiedMentionPanel"), "OfficeGroupsView 须接入双分组融合 @ 面板")
  assert.ok(attachments.includes("max-sm:min-h-[44px] max-sm:min-w-[44px]"), "附件移除/取消钮移动端热区须 >= 44px")
  assert.ok(mentionHook.includes("220") && mentionHook.includes("AbortController"), "联想 Hook 须含 220ms 防抖与请求取消")
  assert.ok(processCard.includes("visibilitychange"), "过程卡计时器须仅在页面可见时刷新")

  const files = [
    "src/office/office-process-mapper.ts",
    "src/office/office-process-card.tsx",
    "src/office/office-plan-widgets.tsx",
    "src/office/office-mention-helpers.ts",
    "src/office/use-office-deliverable-mention.ts",
    "src/office/office-deliverable-mention-panel.tsx",
    "src/office/office-attachments.tsx",
    "src/office/office-shell.tsx",
    "src/office/views/office-task-view.tsx",
    "src/office/views/office-groups-view.tsx",
  ]
  const forbiddenBlur = ["backdrop", "blur"].join("-")
  const forbiddenHtml = ["dangerously", "SetInnerHTML"].join("")
  const forbiddenAuto = ["auto", "Play"].join("")
  const forbiddenBrand = "Work" + "Buddy"

  for (const file of files) {
    const src = read(file)
    assert.ok(!src.includes(forbiddenBlur), `${file} 严禁新增毛玻璃滤镜`)
    assert.ok(!src.includes(forbiddenHtml), `${file} 严禁原生 HTML 字符串注入`)
    assert.ok(!src.includes(forbiddenAuto), `${file} 严禁自动播放`)
    assert.ok(!src.includes(forbiddenBrand), `${file} 严禁出现竞品词`)
  }
})
