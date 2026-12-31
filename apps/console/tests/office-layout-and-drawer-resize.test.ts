import assert from "node:assert/strict"
import { describe, it, beforeEach } from "node:test"
import {
  BOTGROUP_RIGHT_DRAWER_PREF_KEY,
  readBotGroupRightDrawerPref,
  resolveBotGroupRestoredRightDrawer,
  shouldKeepBotGroupRightDrawerOnSwitch,
  writeBotGroupRightDrawerPref,
} from "../src/lib/botgroup-right-drawer-pref.ts"
import { readFileSync } from "node:fs"
import {
  OFFICE_PREVIEW_PREF_KEY,
  readOfficePreviewPreference,
  resolveOfficeLeftRailVisible,
  shouldAutoExpandOfficePreview,
  writeOfficePreviewPreference,
} from "../src/office/lib/office-layout-state.ts"
import {
  clampRightSideDrawerWidth,
  readStoredDrawerWidth,
} from "../src/lib/drawer-resize-state.ts"

function installMockStorage() {
  const store = new Map<string, string>()
  ;(globalThis as unknown as { window?: unknown }).window = {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v)
      },
      removeItem: (k: string) => {
        store.delete(k)
      },
    },
  }
  return store
}

describe("PATROL-81 办公模式布局偏好与三栏互斥折叠", () => {
  beforeEach(() => {
    installMockStorage()
  })

  it("localStorage 脏值容错：非法值返回 null，合法值正常读写", () => {
    const store = installMockStorage()
    assert.equal(readOfficePreviewPreference(), null)

    store.set(OFFICE_PREVIEW_PREF_KEY, "invalid-dirty-value")
    assert.equal(readOfficePreviewPreference(), null)

    writeOfficePreviewPreference("collapsed")
    assert.equal(readOfficePreviewPreference(), "collapsed")

    writeOfficePreviewPreference("expanded")
    assert.equal(readOfficePreviewPreference(), "expanded")
  })

  it("办公模式预览 Hook 初始化与切换会真实读取本地展开偏好", () => {
    const groupsSrc = readFileSync(new URL("../src/office/views/use-office-groups-data.ts", import.meta.url), "utf8")
    const taskSrc = readFileSync(new URL("../src/office/views/use-office-task-preview.ts", import.meta.url), "utf8")
    assert.match(groupsSrc, /readOfficePreviewPreference\(\) === "expanded"/)
    assert.match(taskSrc, /readOfficePreviewPreference\(\) === "expanded"/)
  })

  it("新产出自动展开门禁：手动收起后绝不强行复弹，未收起时自动展开", () => {
    assert.equal(
      shouldAutoExpandOfficePreview({ freshDeliverableCount: 1, manuallyCollapsed: false }),
      true
    )
    assert.equal(
      shouldAutoExpandOfficePreview({ freshDeliverableCount: 2, manuallyCollapsed: true }),
      false
    )
    assert.equal(
      shouldAutoExpandOfficePreview({ freshDeliverableCount: 0, manuallyCollapsed: false }),
      false
    )
  })

  it("宽屏左侧切对话栏：主内容区 < 480px 时与右侧预览自动互斥折叠", () => {
    assert.equal(
      resolveOfficeLeftRailVisible({
        viewportWidth: 1280,
        containerWidth: 1240,
        leftRailPreferred: true,
        previewVisible: false,
        chatSplitRatioPercent: 42,
      }),
      true
    )
    assert.equal(
      resolveOfficeLeftRailVisible({
        viewportWidth: 1280,
        containerWidth: 1240,
        leftRailPreferred: true,
        previewVisible: true,
        chatSplitRatioPercent: 42,
      }),
      false
    )
    assert.equal(
      resolveOfficeLeftRailVisible({
        viewportWidth: 1680,
        containerWidth: 1440,
        leftRailPreferred: true,
        previewVisible: true,
        chatSplitRatioPercent: 45,
      }),
      true
    )
    assert.equal(
      resolveOfficeLeftRailVisible({
        viewportWidth: 1180,
        containerWidth: 1140,
        leftRailPreferred: true,
        previewVisible: false,
        chatSplitRatioPercent: 42,
      }),
      false
    )
  })
})

describe("协作群右侧栏展开偏好持久化", () => {
  it("容错脏值、拒绝新建表单态，且仅宽屏 (>=1280px) 自动恢复", () => {
    const store = installMockStorage()
    assert.equal(readBotGroupRightDrawerPref(), null)

    store.set(BOTGROUP_RIGHT_DRAWER_PREF_KEY, "create")
    assert.equal(readBotGroupRightDrawerPref(), null)

    store.set(BOTGROUP_RIGHT_DRAWER_PREF_KEY, "invalid")
    assert.equal(readBotGroupRightDrawerPref(), null)

    for (const kind of ["todo", "taskBoard", "files", "git", "sessions", "schedules", "edit"] as const) {
      writeBotGroupRightDrawerPref(kind)
      assert.equal(readBotGroupRightDrawerPref(), kind)
    }

    assert.equal(
      resolveBotGroupRestoredRightDrawer({
        pref: "todo",
        viewportWidth: 1024,
        hasWorkspacePath: true,
        hasGitApi: true,
      }),
      null
    )
    assert.equal(
      resolveBotGroupRestoredRightDrawer({
        pref: "todo",
        viewportWidth: 1280,
        hasWorkspacePath: false,
        hasGitApi: false,
      }),
      "todo"
    )
    assert.equal(
      resolveBotGroupRestoredRightDrawer({
        pref: "git",
        viewportWidth: 1440,
        hasWorkspacePath: false,
        hasGitApi: true,
      }),
      null
    )
    assert.equal(
      resolveBotGroupRestoredRightDrawer({
        pref: "git",
        viewportWidth: 1440,
        hasWorkspacePath: true,
        hasGitApi: true,
      }),
      "git"
    )

    writeBotGroupRightDrawerPref(null)
    assert.equal(readBotGroupRightDrawerPref(), null)
  })

  it("桌面宽屏切群保留右侧栏偏好，窄屏切群自动收起避免遮屏", () => {
    assert.equal(shouldKeepBotGroupRightDrawerOnSwitch(1279), false)
    assert.equal(shouldKeepBotGroupRightDrawerOnSwitch(1280), true)
    assert.equal(shouldKeepBotGroupRightDrawerOnSwitch(1440), true)

    const botGroupsSrc = readFileSync(
      new URL("../src/views/botgroups-view.tsx", import.meta.url),
      "utf8"
    )
    // 切群 effect 中所有常驻右侧栏关闭动作必须受宽度守卫控制，禁止无条件收起。
    const keepMatches = botGroupsSrc.match(/shouldKeepBotGroupRightDrawerOnSwitch\(window\.innerWidth\)/g) ?? []
    assert.equal(keepMatches.length >= 3, true)
    assert.match(botGroupsSrc, /setCuratedInitialTarget\(\{ fileName \}\)\s*closeAllRightDrawers\("files"\)\s*setFilesSheetOpen\(true\)\s*writeBotGroupRightDrawerPref\("files"\)/)

    const officeGroupsSrc = readFileSync(
      new URL("../src/office/views/use-office-groups-data.ts", import.meta.url),
      "utf8"
    )
    assert.match(officeGroupsSrc, /setPreviewExpanded\(keepExpanded\)/)
    assert.doesNotMatch(officeGroupsSrc, /onGroupSwitch\?\.\(\)[\s\S]{0,80}setPreviewExpanded\(false\)/)
    assert.doesNotMatch(officeGroupsSrc, /const seq = \+\+groupReqSeqRef\.current\s*setPreviewExpanded\(false\)/)
  })
})

describe("PATROL-67 右侧抽屉宽度钳制与主区保护", () => {
  it("动态钳制保证主工作区 >= 420px，且容错脏值", () => {
    const store = installMockStorage()
    store.set("rcodex.drawerWidth.test", "NaN")
    assert.equal(
      readStoredDrawerWidth("rcodex.drawerWidth.test", {
        defaultWidth: 400,
        minWidth: 340,
        maxWidth: 640,
        viewportWidth: 1280,
      }),
      400
    )

    assert.equal(
      clampRightSideDrawerWidth(640, {
        defaultWidth: 400,
        minWidth: 340,
        maxWidth: 640,
        viewportWidth: 960,
        minMainWidth: 420,
      }),
      540
    )
  })
})
