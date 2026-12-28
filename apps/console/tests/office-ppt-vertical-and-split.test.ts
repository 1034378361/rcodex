import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import {
  clampOfficeSplitRatio,
  OFFICE_SPLIT_DEFAULT_RATIO,
  OFFICE_SPLIT_MAX_RATIO,
  OFFICE_SPLIT_MIN_RATIO,
} from "../src/office/preview/office-split-helpers.ts"

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url))
const CONSOLE_ROOT = path.resolve(TEST_DIR, "..")
const read = (rel: string) => fs.readFileSync(path.join(CONSOLE_ROOT, rel), "utf8")

test("clampOfficeSplitRatio 严格守卫 32%~68% 与双侧像素最小宽度 340px/360px", () => {
  assert.equal(OFFICE_SPLIT_DEFAULT_RATIO, 42)
  assert.equal(OFFICE_SPLIT_MIN_RATIO, 32)
  assert.equal(OFFICE_SPLIT_MAX_RATIO, 68)

  // 宽屏 1200px：受百分比限制
  assert.equal(clampOfficeSplitRatio(10, 1200), 32)
  assert.equal(clampOfficeSplitRatio(85, 1200), 68)
  assert.equal(clampOfficeSplitRatio(55, 1200), 55)
  assert.equal(clampOfficeSplitRatio(Number.NaN, 1200), 42)

  // 偏窄桌面 800px（可用 788px）：左侧 >= 340px -> >= 43.15%，右侧 >= 360px -> <= 54.31%
  const low = clampOfficeSplitRatio(20, 800)
  const high = clampOfficeSplitRatio(80, 800)
  assert.ok(low >= 43 && low <= 44, `预期左侧最小宽钳制 ~43.15%，实得 ${low}`)
  assert.ok(high >= 54 && high <= 55, `预期右侧最小宽钳制 ~54.31%，实得 ${high}`)
})

test("PPT 竖向连看与可调左右分割条全量接线及零毛玻璃/防内存泄漏守卫", () => {
  const stage = read("src/office/preview/office-deliverable-preview-stage.tsx")
  const headerBar = read("src/office/preview/office-preview-header-bar.tsx")
  const filePicker = read("src/office/preview/office-preview-file-picker.tsx")
  const controlBar = read("src/office/preview/office-preview-control-bar.tsx")
  const excelBar = read("src/office/preview/office-preview-excel-bar.tsx")
  const body = read("src/office/preview/office-preview-body.tsx")
  const pager = read("src/office/preview/office-preview-pager.tsx")
  const vertical = read("src/office/preview/office-vertical-pages.tsx")
  const resizer = read("src/office/preview/office-split-resizer.tsx")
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
  const previewBundle = [stage, headerBar, filePicker, controlBar, excelBar, body, pager].join("\n")

  // 默认连看 + 固定 L2 控制条（置于滚动容器外）+ 跳页目录 + 容器查询响应式
  assert.ok(stage.includes('"continuous"'))
  assert.ok(stage.includes("@container/office-stage"))
  assert.ok(previewBundle.includes("连看") && previewBundle.includes("单页") && previewBundle.includes("大纲"))
  assert.ok(controlBar.includes("shrink-0") && stage.includes("OfficePreviewControlBar"))
  assert.ok(stage.includes("OfficeVerticalPageStream"))
  assert.ok(vertical.includes("IntersectionObserver"))
  assert.ok(vertical.includes("MAX_CONCURRENT_PAGE_LOADS = 3"))
  assert.ok(vertical.includes("URL.revokeObjectURL"))
  assert.ok(vertical.includes("aspect-[16/9]") && vertical.includes("aspect-[210/297]"))
  assert.ok(vertical.includes("rc-office-skel"))
  assert.ok(vertical.includes("引用此页") && vertical.includes("备注") && vertical.includes("重试"))

  // 对话 & 协作群同构复用分割条
  assert.ok(resizer.includes('role="separator"'))
  assert.ok(resizer.includes("setPointerCapture"))
  assert.ok(read("src/office/preview/office-split-helpers.ts").includes("rcodex.office.splitRatio"))
  assert.ok(resizer.includes("已恢复默认分栏比例"))
  assert.ok(resizer.includes("hidden") && resizer.includes("lg:flex"))
  assert.ok(taskView.includes("useOfficeSplitRatio") && taskView.includes("<OfficeSplitResizer"))
  assert.ok(groupsView.includes("useOfficeSplitRatio") && groupsView.includes("<OfficeSplitResizer"))

  for (const [name, src] of [
    ["office-deliverable-preview-stage.tsx", stage],
    ["office-preview-header-bar.tsx", headerBar],
    ["office-preview-file-picker.tsx", filePicker],
    ["office-preview-control-bar.tsx", controlBar],
    ["office-preview-excel-bar.tsx", excelBar],
    ["office-preview-body.tsx", body],
    ["office-preview-pager.tsx", pager],
    ["office-vertical-pages.tsx", vertical],
    ["office-split-resizer.tsx", resizer],
  ] as const) {
    assert.ok(!src.includes(["backdrop", "blur"].join("-")), `${name} 禁毛玻璃`)
    assert.ok(!src.includes(["dangerously", "SetInnerHTML"].join("")), `${name} 禁 HTML 注入`)
    assert.ok(!src.includes(["auto", "Play"].join("")), `${name} 禁自动播放`)
  }
})
