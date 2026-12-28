import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { describe, it } from "node:test"
import {
  resolveOfficeSidebarCollapsed,
  shouldAutoExpandOfficePreview,
} from "../src/office/lib/office-layout-state.ts"
import {
  formatDeliverableSize,
  OFFICE_ARTIFACT_PREVIEW_MAX_BYTES,
} from "../src/office/office-artifact-helpers.ts"

const SRC_ROOT = path.resolve(import.meta.dirname, "../src/office")

function readOffice(rel: string): string {
  return fs.readFileSync(path.join(SRC_ROOT, rel), "utf8")
}

function lineCount(rel: string): number {
  return readOffice(rel).split("\n").length - (readOffice(rel).endsWith("\n") ? 1 : 0)
}

describe("PRD-34 Phase 1 单左侧栏、三断点联动与按需预览", () => {
  it("1024~1279px 笔记本视口展开预览时自动收折左栏，收起自动复原", () => {
    assert.equal(
      resolveOfficeSidebarCollapsed({ viewportWidth: 1024, userCollapsed: false, previewVisible: false }),
      false
    )
    assert.equal(
      resolveOfficeSidebarCollapsed({ viewportWidth: 1024, userCollapsed: false, previewVisible: true }),
      true
    )
    assert.equal(
      resolveOfficeSidebarCollapsed({ viewportWidth: 1279, userCollapsed: false, previewVisible: true }),
      true
    )
    assert.equal(
      resolveOfficeSidebarCollapsed({ viewportWidth: 1280, userCollapsed: false, previewVisible: true }),
      false
    )
    assert.equal(
      resolveOfficeSidebarCollapsed({ viewportWidth: 1440, userCollapsed: true, previewVisible: false }),
      true
    )
  })

  it("手动收起预览后，新成品到达绝不强行抢屏", () => {
    assert.equal(shouldAutoExpandOfficePreview({ freshDeliverableCount: 3, manuallyCollapsed: true }), false)
    assert.equal(shouldAutoExpandOfficePreview({ freshDeliverableCount: 1, manuallyCollapsed: false }), true)
  })

  it("成品卡片大小格式化与 20 MB 预览上限常量", () => {
    assert.equal(OFFICE_ARTIFACT_PREVIEW_MAX_BYTES, 20 * 1024 * 1024)
    assert.equal(formatDeliverableSize(0), "")
    assert.equal(formatDeliverableSize(512), "512 B")
    assert.equal(formatDeliverableSize(2048), "2 KB")
    assert.equal(formatDeliverableSize(1.8 * 1024 * 1024), "1.8 MB")
    assert.equal(formatDeliverableSize(25 * 1024 * 1024), "25 MB")
  })

  it("三大主视图严格 <= 800 行，所有新增模块严格 <= 500 行", () => {
    for (const rel of [
      "office-shell.tsx",
      "views/office-task-view.tsx",
      "views/office-groups-view.tsx",
    ]) {
      assert.ok(lineCount(rel) <= 800, `${rel} 行数 ${lineCount(rel)} 超过 800`)
    }
    for (const rel of [
      "office-p1-api.ts",
      "components/office-artifact-card.tsx",
      "components/office-composer.tsx",
      "components/office-home-starter.tsx",
      "components/office-home-view.tsx",
      "components/office-local-folder-chip.tsx",
      "components/office-on-demand-preview-pane.tsx",
      "components/office-preview-toggle-button.tsx",
      "components/office-save-to-folder-dialog.tsx",
      "components/office-shell-header.tsx",
      "components/office-sidebar-collapsed.tsx",
      "components/office-sidebar-ledger.tsx",
      "components/office-start-task.ts",
      "components/use-office-tasks-ledger.ts",
      "views/office-task-header.tsx",
      "views/office-task-send.ts",
      "views/office-task-stream.tsx",
      "views/use-office-task-chat.ts",
      "views/use-office-task-preview.ts",
      "views/office-groups-actions.ts",
      "views/office-groups-composer.tsx",
      "views/office-groups-header.tsx",
      "views/office-groups-message-list.tsx",
      "views/use-office-groups-data.ts",
    ]) {
      assert.ok(lineCount(rel) <= 500, `${rel} 行数 ${lineCount(rel)} 超过 500`)
    }
  })

  it("静态架构与性能红线：零双层左栏、零下拉切人、零 O(n²) 产物归属、零毛玻璃、鉴权缩略图", () => {
    const taskView = readOffice("views/office-task-view.tsx")
    const groupsView = readOffice("views/office-groups-view.tsx")
    const groupMsgs = readOffice("views/office-groups-message-list.tsx")
    const artifactCard = readOffice("components/office-artifact-card.tsx")
    const teamView = readOffice("views/office-team-view.tsx")
    const shell = readOffice("office-shell.tsx")

    assert.ok(!taskView.includes("OfficeEmployeeSwitcher"), "1v1 不得保留顶栏下拉切员工")
    assert.ok(!taskView.includes("resolveOfficeLeftRailVisible"), "1v1 不得再叠第二层左栏")
    assert.ok(!groupsView.includes("switcherOpen"), "员工群不得保留顶栏下拉切群器")
    assert.ok(!groupMsgs.includes("messages.reduce("), "员工群不得在 map 内执行 O(n²) reduce")
    assert.ok(groupMsgs.includes("msg.meta?.deliverables"), "员工群必须按消息挂载权威成品卡")
    assert.ok(artifactCard.includes("requestBlob") && artifactCard.includes("revokeObjectURL"), "缩略图必须走鉴权 Blob + ObjectURL 回收")
    assert.ok(teamView.includes("lazyWithRecovery") && teamView.includes('"--background": "var(--office-bg)"'), "员工页须保留懒加载并桥接暖纸/暖炭色温")
    assert.ok(!shell.includes("TaskBotsView"), "OfficeShell 严禁静态引入 TaskBotsView")

    const forbiddenBlur = ["backdrop", "blur"].join("-")
    const forbiddenHtml = ["dangerously", "SetInnerHTML"].join("")
    const forbiddenWidthAnim = ["transition", "width"].join(": ")
    for (const rel of [
      "office-shell.tsx",
      "components/office-sidebar-ledger.tsx",
      "components/office-sidebar-collapsed.tsx",
      "components/office-artifact-card.tsx",
      "components/office-composer.tsx",
      "components/office-home-starter.tsx",
      "views/office-task-view.tsx",
      "views/office-groups-view.tsx",
      "views/office-groups-message-list.tsx",
    ]) {
      const src = readOffice(rel)
      assert.ok(!src.includes(forbiddenBlur), `${rel} 禁用毛玻璃`)
      assert.ok(!src.includes(forbiddenHtml), `${rel} 禁用原生 HTML 注入`)
      assert.ok(!src.includes(forbiddenWidthAnim), `${rel} 禁用宽度过渡动画`)
    }
  })

  it("P0/P1 复验守卫：目录回显与存回目录、Click-to-Open 防抢屏、1v1 局部精修与净文案", () => {
    const shell = readOffice("office-shell.tsx")
    const taskView = readOffice("views/office-task-view.tsx")
    const taskPreview = readOffice("views/use-office-task-preview.ts")
    const taskStream = readOffice("views/office-task-stream.tsx")
    const groupsView = readOffice("views/office-groups-view.tsx")
    const groupsData = readOffice("views/use-office-groups-data.ts")
    const groupMsgs = readOffice("views/office-groups-message-list.tsx")
    const groupDialogs = readOffice("views/office-group-dialogs.tsx")
    const homeView = readOffice("components/office-home-view.tsx")
    const homeStarter = readOffice("components/office-home-starter.tsx")
    const artifactCard = readOffice("components/office-artifact-card.tsx")
    const folderChip = readOffice("components/office-local-folder-chip.tsx")
    const saveDialog = readOffice("components/office-save-to-folder-dialog.tsx")

    // P0-1：目录状态回显 + 存回目录轻确认闭环
    assert.ok(shell.includes("ledgerEmployees={ledger.employees}") && shell.includes("ledgerGroups={ledger.groups}"))
    assert.ok(taskView.includes("OfficeSaveToFolderDialog") && taskStream.includes("onSaveArtifactToFolder"))
    assert.ok(groupsView.includes("OfficeSaveToFolderDialog") && groupMsgs.includes("onSaveToFolder"))
    assert.ok(saveDialog.includes("archiveDeliverablesToLocalFolder") && saveDialog.includes("不会覆盖原有文件"))

    // P0-2：严格 Click-to-Open，后台刷新新成品绝不自动 setPreviewExpanded(true)
    assert.ok(!taskPreview.includes("setPreviewExpanded(true)\n            setNewCollectedCount(0)"))
    assert.ok(!taskPreview.includes("shouldAutoExpandOfficePreview"))
    assert.ok(!groupsData.includes("shouldAutoExpandOfficePreview"))

    // P0-3：1v1 预览补回局部框选精修与锚点回填
    assert.ok(taskView.includes('scope: "taskbot"') && taskView.includes("precisionContext=") && taskView.includes("onLockAnchor="))

    // P1-1 ~ P1-4：去重模板条、回车发送、图片卡存回、禁用重复下载钮、净文案、死文件清理
    assert.ok(!homeView.includes("OfficeHomePromptRow") && homeView.includes("enterToSend={true}"))
    assert.ok(homeStarter.includes("transition-[transform,border-color]") && !homeStarter.includes("transition-all"))
    assert.ok(!fs.existsSync(path.join(SRC_ROOT, "views/office-employee-switcher.tsx")))
    assert.ok(artifactCard.includes("canSaveToFolder") && artifactCard.includes("canPreview && ("))
    assert.ok(groupDialogs.includes("新建员工群") && groupDialogs.includes("员工管理"))
    assert.ok(folderChip.includes("重新关联目录"))
    assert.ok(!taskStream.includes("新文件 +"))
  })
})
