import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import {
  collapseOfficeProcessSteps,
  mapTaskBotStepsToOfficeProcess,
} from "../src/office/office-process-mapper.ts"

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url))
const CONSOLE_ROOT = path.resolve(TEST_DIR, "..")
const read = (rel: string) => fs.readFileSync(path.join(CONSOLE_ROOT, rel), "utf8")

function stripComments(source: string): string {
  return source
    .replace(/\{\s*\/\*[\s\S]*?\*\/\s*\}/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "")
}

test("mapTaskBotStepsToOfficeProcess 归一化状态并强脱敏 Shell/路径/工具名", () => {
  const mapped = mapTaskBotStepsToOfficeProcess(
    [
      {
        id: "1",
        kind: "command",
        title: "Shell python3 /data/secret/build_ppt.py --out Q4.pptx",
        status: "running",
      },
      {
        id: "2",
        kind: "tool",
        title: "mcp__search_web 查询行业报告",
        status: "completed",
      },
      {
        id: "3",
        kind: "file",
        title: "write /home/u/doc.docx",
        status: "failed",
      },
    ],
    { steps: [{ step: "执行 python3 /tmp/a.py 整理表格", status: "in_progress" }] },
    "running"
  )

  assert.equal(mapped.steps.length, 3)
  assert.equal(mapped.steps[0]?.status, "running")
  assert.equal(mapped.steps[1]?.status, "done")
  assert.equal(mapped.steps[2]?.status, "error")
  assert.equal(mapped.hasError, true)
  assert.equal(mapped.planSteps.length, 1)

  const collapsed = collapseOfficeProcessSteps(mapped.steps)
  const labels = collapsed.visibleSteps.map((s) => s.displayLabel).join(" | ")
  assert.ok(!/python3|Shell|\/data\/|\/home\/|mcp__/i.test(labels), labels)
})

test("办公版「对话」零研发味、员工化与研发侧零破坏静态守卫", () => {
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
  const bubble = read("src/office/views/office-employee-chat-bubble.tsx")
  const switcher = read("src/office/views/office-task-header.tsx")
  const coldStart = read("src/office/views/office-employee-cold-start.tsx")
  const teamView = read("src/office/views/office-team-view.tsx")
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
  const picker = read("src/office/office-bot-picker.tsx")
  const handoff = read("src/office/office-handoff-widgets.tsx")
  const taskbots = read("src/views/taskbots-view.tsx")
  const devShell = read("src/shells/dev-shell.tsx")

  // 员工主对话台核心接线
  assert.ok(taskView.includes("OfficeTaskHeader") && !read("src/office/views/office-task-view.tsx").includes("OfficeEmployeeSwitcher"))
  assert.ok(taskView.includes("OfficeChatColdStartStage"))
  assert.ok(taskView.includes("OfficeEmployeeChatBubble"))
  assert.ok(taskView.includes("fetchOfficeDeliverables({ botId"))
  assert.ok(taskView.includes("importTaskBotFileToOfficeDeliverable"))
  assert.ok(taskView.includes("clearTaskBotChat"))
  assert.ok(taskView.includes("AbortController"))
  assert.ok(taskView.includes("draftsByBotRef"))
  assert.ok(taskView.includes("<OfficeDeliverablePreviewStage"))

  // 零研发元素残留
  const taskCode = stripComments(taskView)
  const bubbleCode = stripComments(bubble)
  for (const [name, code] of [
    ["office-task-view.tsx", taskCode],
    ["office-employee-chat-bubble.tsx", bubbleCode],
  ] as const) {
    assert.ok(!code.includes("sessionsApi"), `${name} 禁止裸连旧会话 API`)
    assert.ok(!code.includes("<OfficeModelPicker"), `${name} 禁止渲染模型选择器`)
    assert.ok(!code.includes("updateRuntimeConfig"), `${name} 禁止覆盖模型配置`)
    assert.ok(!/tok\/s/i.test(code), `${name} 禁止露出 tok/s`)
    assert.ok(!code.includes(".reasoningEffort"), `${name} 禁止露出 reasoningEffort`)
    assert.ok(!code.includes(".usage"), `${name} 禁止露出 token usage`)
  }

  // 工作台与转发菜单彻底去掉裸聊「默认助手」
  assert.ok(!stripComments(picker).includes("默认助手"))
  assert.ok(!stripComments(handoff).includes("默认助手"))
  assert.ok(shell.includes("ensureDefaultOfficeAssistant"))
  assert.ok(!stripComments(shell).includes("sessionsApi"))

  // 数字员工档案专注态 & 保留已验收的文件预览能力 & 研发侧零影响
  assert.ok(teamView.includes("officeProfileOnly"))
  assert.ok(teamView.includes("onOpenExternalChat={onOpenEmployeeChat}"))
  assert.ok(teamView.includes("onOpenOfficeFilePreview={handleOpenOfficeFilePreview}"))
  assert.ok(teamView.includes("<OfficeDeliverablePreviewStage"))
  assert.ok(taskbots.includes("officeProfileOnly?:"))
  assert.ok(taskbots.includes("onOpenExternalChat?:"))
  assert.ok(!devShell.includes("officeProfileOnly"))
  assert.ok(!devShell.includes("onOpenExternalChat"))

  // 安全与性能护栏
  for (const [name, raw] of [
    ["office-task-view.tsx", taskView],
    ["office-employee-chat-bubble.tsx", bubble],
    ["office-task-header.tsx", switcher],
    ["office-employee-cold-start.tsx", coldStart],
  ] as const) {
    assert.ok(!raw.includes(["backdrop", "blur"].join("-")), `${name} 禁毛玻璃`)
    assert.ok(!raw.includes(["dangerously", "SetInnerHTML"].join("")), `${name} 禁 HTML 注入`)
    assert.ok(!raw.includes(["auto", "Play"].join("")), `${name} 禁自动播放`)
  }
})
