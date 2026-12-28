import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { isSameDeliverableSnapshot } from "../src/office/office-handoff-types.ts"

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url))
const CONSOLE_ROOT = path.resolve(TEST_DIR, "..")
const read = (rel: string) => fs.readFileSync(path.join(CONSOLE_ROOT, rel), "utf8")

test("isSameDeliverableSnapshot 准确判定列表等价性以阻断无意义预览重渲染", () => {
  const base = [
    {
      artifactId: "art_1",
      versionHash: "h1",
      versionLabel: "v1 · 行政与会议秘书",
      displayTitle: "周报.pptx",
      sourceBotName: "行政与会议秘书",
      isStarred: false,
      projectTags: ["重点"],
    },
  ]

  // 新数组、新对象引用，内容完全一致
  assert.equal(
    isSameDeliverableSnapshot(base, [
      {
        artifactId: "art_1",
        versionHash: "h1",
        versionLabel: "v1 · 行政与会议秘书",
        displayTitle: "周报.pptx",
        sourceBotName: "行政与会议秘书",
        isStarred: false,
        projectTags: ["重点"],
      },
    ]),
    true
  )

  // 任一关键字段变更即返回 false
  assert.equal(
    isSameDeliverableSnapshot(base, [{ ...base[0]!, versionHash: "h2" }]),
    false
  )
  assert.equal(
    isSameDeliverableSnapshot(base, [{ ...base[0]!, displayTitle: "周报v2.pptx" }]),
    false
  )
  assert.equal(
    isSameDeliverableSnapshot(base, [{ ...base[0]!, isStarred: true }]),
    false
  )
  assert.equal(
    isSameDeliverableSnapshot(base, [{ ...base[0]!, projectTags: ["重点", "已归档"] }]),
    false
  )
  assert.equal(isSameDeliverableSnapshot(base, []), false)
})

test("右侧预览页防高频闪动静态守卫：稳定依赖、节流轮询、静默刷新", () => {
  const stage = read("src/office/preview/office-deliverable-preview-stage.tsx")
  const vertical = read("src/office/preview/office-vertical-pages.tsx")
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

  // manifest / mediaUrl effect 依赖稳定主键与类型，而非每次新建的 active 对象引用
  assert.ok(stage.includes("[activeKey, activeType]"))
  assert.ok(!stage.includes("}, [active])"))
  assert.ok(stage.includes("manifestVersionHash"))
  assert.ok(stage.includes("handleVisiblePageChange"))

  // 竖向连看观察器不随父级回调引用变动频繁销毁重建
  assert.ok(vertical.includes("readyPagesKey"))
  assert.ok(vertical.includes("onVisiblePageChangeRef"))

  // 对话视图按 botId 过滤实时推送、节流刷列表并做快照去重
  assert.ok(taskView.includes("msg.payload.botId && msg.payload.botId !== targetId"))
  assert.ok(taskView.includes("scheduleRefresh") || taskView.includes("scheduleDeliverablesRefresh"))
  assert.ok(taskView.includes("isSameDeliverableSnapshot"))

  // 协作群实时推送必须走静默刷新，不闪现 loading 态
  assert.ok(groupsView.includes("loadGroupDeliverables(targetId, { silent: true })"))
  assert.ok(groupsView.includes("isSameDeliverableSnapshot"))
})
