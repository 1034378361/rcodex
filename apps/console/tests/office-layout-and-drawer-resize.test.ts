import assert from "node:assert/strict"
import { describe, it, beforeEach } from "node:test"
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
