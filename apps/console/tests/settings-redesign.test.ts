import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import {
  buildDevSettingsHash,
  getSettingsNavItemsForShell,
  resolveDevSettingsHash,
  resolveOfficeSettingsSection,
  searchSettingsItems,
  SETTINGS_SEARCH_SUGGESTIONS,
} from "../src/components/settings/settings-registry.ts"

const readConsole = (rel: string) =>
  readFileSync(new URL(`../src/${rel}`, import.meta.url), "utf8")

test("研发态旧 #system/* 与新设置 Hash 100% 向后兼容映射", () => {
  assert.deepEqual(resolveDevSettingsHash("#system"), { section: "general" })
  assert.deepEqual(resolveDevSettingsHash("#system/general"), { section: "general" })
  assert.deepEqual(resolveDevSettingsHash("#system/appearance"), { section: "appearance" })
  assert.deepEqual(resolveDevSettingsHash("#system/voice"), { section: "voice" })
  assert.deepEqual(resolveDevSettingsHash("#system/account"), { section: "account" })
  assert.deepEqual(resolveDevSettingsHash("#system/overview"), {
    section: "status",
    statusSubTab: "overview",
  })
  assert.deepEqual(resolveDevSettingsHash("#system/resources"), {
    section: "status",
    statusSubTab: "resources",
  })
  assert.deepEqual(resolveDevSettingsHash("#system/storage"), { section: "storage" })
  assert.deepEqual(resolveDevSettingsHash("#system/runtime"), { section: "runtime" })
  assert.deepEqual(resolveDevSettingsHash("#system/security"), { section: "security" })
  assert.deepEqual(resolveDevSettingsHash("#system/components"), { section: "components" })
  assert.deepEqual(resolveDevSettingsHash("#system/connection"), { section: "connection" })
  assert.deepEqual(resolveDevSettingsHash("#system/proxy"), { section: "proxy" })
  assert.deepEqual(resolveDevSettingsHash("#system/nodes"), { section: "nodes" })
  assert.deepEqual(resolveDevSettingsHash("#system/about"), { section: "about" })

  assert.equal(buildDevSettingsHash("status", "resources"), "#system/resources")
  assert.equal(buildDevSettingsHash("status", "overview"), "#system/overview")
  assert.equal(buildDevSettingsHash("appearance"), "#system/appearance")
})

test("办公态旧 initialSection 100% 向后兼容映射", () => {
  assert.equal(resolveOfficeSettingsSection("model").section, "models")
  assert.equal(resolveOfficeSettingsSection("model").modelsSubTab, "providers")
  assert.equal(resolveOfficeSettingsSection("usage").section, "models")
  assert.equal(resolveOfficeSettingsSection("usage").modelsSubTab, "usage")
  assert.equal(resolveOfficeSettingsSection("channels").section, "voice")
  assert.equal(resolveOfficeSettingsSection("channels").anchorId, "channels")
  assert.equal(resolveOfficeSettingsSection("skills").section, "skills")
  assert.equal(resolveOfficeSettingsSection("memory").section, "memory")
  assert.equal(resolveOfficeSettingsSection("system").section, "general")
  assert.equal(resolveOfficeSettingsSection("appearance").section, "appearance")
  assert.equal(resolveOfficeSettingsSection("account").section, "account")
})

test("双态导航分组坐标一致且设置即时搜索支持同义词与研发态跨一级页直达", () => {
  const devPrefs = getSettingsNavItemsForShell("dev").filter((i) => i.group === "preferences")
  const officePrefs = getSettingsNavItemsForShell("office").filter(
    (i) => i.group === "preferences"
  )
  assert.deepEqual(
    devPrefs.map((i) => i.id),
    ["general", "appearance", "voice"]
  )
  assert.deepEqual(
    officePrefs.map((i) => i.id),
    ["general", "appearance", "voice"]
  )

  // 同义词搜索
  assert.equal(searchSettingsItems("暗色", "dev")[0]?.section, "appearance")
  assert.equal(searchSettingsItems("双UI", "office")[0]?.section, "general")
  assert.equal(searchSettingsItems("扫码", "office")[0]?.section, "connection")
  assert.equal(searchSettingsItems("扫码", "office")[0]?.expandSystemGroup, true)
  assert.equal(searchSettingsItems("热词", "dev")[0]?.section, "voice")
  assert.equal(searchSettingsItems("退出", "office")[0]?.section, "account")

  // 研发态搜模型服务支持跨一级页直达
  const devProviderHits = searchSettingsItems("模型服务", "dev")
  assert.ok(devProviderHits.some((h) => h.externalView === "providers"))

  // 办公态搜模型服务落在本页 models 分组
  const officeProviderHits = searchSettingsItems("模型服务", "office")
  assert.ok(officeProviderHits.some((h) => h.section === "models" && h.subTab === "providers"))

  // 4 枚建议词胶囊完整
  assert.equal(SETTINGS_SEARCH_SUGGESTIONS.length, 4)
})

test("设置中心大改工程与视觉红线静态守卫（零毛玻璃、单一真源、浮层减重、侧栏更名）", () => {
  const files = [
    "components/settings/settings-shell-layout.tsx",
    "components/settings/settings-general-panel.tsx",
    "components/settings/settings-appearance-panel.tsx",
    "components/settings/settings-voice-panel.tsx",
    "components/settings/settings-backup-card.tsx",
    "components/settings/settings-status-panel.tsx",
    "components/settings/settings-connection-panel.tsx",
    "components/settings/settings-runtime-panel.tsx",
    "views/system-view.tsx",
    "office/views/office-settings-view.tsx",
  ]
  for (const rel of files) {
    const src = readConsole(rel)
    assert.ok(!src.includes("backdrop-blur"), `${rel} 严禁 backdrop-blur`)
    assert.ok(!src.includes("backdrop-filter"), `${rel} 严禁 backdrop-filter`)
  }

  const appShell = readConsole("components/app-shell.tsx")
  const popover = readConsole("components/preferences-popover.tsx")
  const systemView = readConsole("views/system-view.tsx")
  const officeSettingsView = readConsole("office/views/office-settings-view.tsx")

  // 研发态侧栏入口已更名为「设置」
  assert.ok(appShell.includes('label: "设置"'))
  assert.ok(!appShell.includes('label: "系统管理"'))

  // PreferencesPopover 已减重并增加「更多外观与设置」入口
  assert.ok(!popover.includes("THEME_ACCENT_OPTIONS"))
  assert.ok(popover.includes("更多外观与设置"))

  // 研发态不再在挂载时全量并发阻塞拉取 7 个接口
  assert.ok(!systemView.includes("loadAll"))
  assert.ok(officeSettingsView.includes("LazyConnectionPanel"))
  assert.ok(officeSettingsView.includes("LazyNetworkProxyPanel"))

  // 研发态「常规」内直接展示「我的账号」卡片（保留 #system/account 深链兼容）
  const generalBlock = systemView.slice(
    systemView.indexOf('{section === "general" &&'),
    systemView.indexOf('{section === "appearance" &&')
  )
  assert.ok(generalBlock.includes("我的账号"))
  assert.ok(generalBlock.includes("AccountProfileCard"))
  assert.ok(generalBlock.includes('data-settings-anchor="account-profile"'))
})
