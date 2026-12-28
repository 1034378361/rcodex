import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import {
  BUILTIN_WORKSPACE_PLUGINS,
  getBuiltinWorkspacePlugin,
  isWorkspacePluginEnabled,
  OFFICE_UI_PLUGIN_ID,
  resolveWorkspacePluginToggleTarget,
} from "../src/shells/workspace-plugin-registry.ts"

const readConsole = (rel: string) =>
  readFileSync(new URL(`../src/${rel}`, import.meta.url), "utf8")

test("WorkspacePluginRegistry 正确注册办公模式 UI 内建界面插件与启停路由映射", () => {
  assert.equal(BUILTIN_WORKSPACE_PLUGINS.length, 1)
  const officePlugin = getBuiltinWorkspacePlugin(OFFICE_UI_PLUGIN_ID)
  assert.ok(officePlugin)
  assert.equal(officePlugin.name, "办公模式 UI")
  assert.equal(officePlugin.badge, "内置")

  assert.equal(isWorkspacePluginEnabled(OFFICE_UI_PLUGIN_ID, "office"), true)
  assert.equal(isWorkspacePluginEnabled(OFFICE_UI_PLUGIN_ID, "dev"), false)
  assert.equal(isWorkspacePluginEnabled(OFFICE_UI_PLUGIN_ID, "unset"), false)

  const enableTarget = resolveWorkspacePluginToggleTarget(OFFICE_UI_PLUGIN_ID, true)
  assert.equal(enableTarget.enabled, true)
  assert.equal(enableTarget.preferredShell, "office")
  assert.equal(enableTarget.targetHash, "#/office")

  const disableFromPlugins = resolveWorkspacePluginToggleTarget(OFFICE_UI_PLUGIN_ID, false, {
    devReturnPath: "plugins",
  })
  assert.equal(disableFromPlugins.enabled, false)
  assert.equal(disableFromPlugins.preferredShell, "dev")
  assert.equal(disableFromPlugins.targetHash, "#/dev/plugins")

  const disableFromSettings = resolveWorkspacePluginToggleTarget(OFFICE_UI_PLUGIN_ID, false, {
    devReturnPath: "sessions",
  })
  assert.equal(disableFromSettings.targetHash, "#/dev/sessions")
})

test("办公壳完整复用 4 大共享底座且零毛玻璃、双 UI 与风格包单一真源归位设置中心", () => {
  const officeShell = ["office/office-shell.tsx", "office/components/office-shell-header.tsx", "office/components/office-sidebar-ledger.tsx", "office/components/office-sidebar-collapsed.tsx"].map(readConsole).join("\n")
  const officeSettingsView = readConsole("office/views/office-settings-view.tsx")
  const settingsPanels = readConsole("office/views/office-settings-panels.tsx")
  const devPluginsPanel = readConsole("components/system-plugins-panel.tsx")
  const generalPanel = readConsole("components/settings/settings-general-panel.tsx")
  const appearancePanel = readConsole("components/settings/settings-appearance-panel.tsx")
  const builtinCard = readConsole("components/plugins/builtin-workspace-plugin-card.tsx")

  // 4 大共享底座全部复用
  assert.ok(officeShell.includes("<QuotaPopover"))
  assert.ok(officeShell.includes("<StatusPopover"))
  assert.ok(officeShell.includes("<PreferencesPopover"))
  assert.ok(officeShell.includes("<AccountUserAvatar"))
  assert.ok(officeSettingsView.includes("<AccountProfileCard"))
  assert.ok(appearancePanel.includes("THEME_ACCENT_OPTIONS"))
  assert.ok(appearancePanel.includes("UiStylePackSection"))
  assert.ok(generalPanel.includes("applyWorkspacePluginToggle"))
  assert.ok(generalPanel.includes("disableBlur"))

  // 插件页彻底移除双 UI 与风格包重复入口（单一真源）
  assert.ok(!devPluginsPanel.includes("BuiltinWorkspacePluginSection"))
  assert.ok(!settingsPanels.includes("BuiltinWorkspacePluginSection"))
  assert.ok(!settingsPanels.includes("<PreferencesPopover"))
  assert.ok(builtinCard.includes("disableBlur"))

  // 零毛玻璃守卫
  assert.ok(!officeShell.includes("backdrop-blur"))
  assert.ok(!officeSettingsView.includes("backdrop-blur"))
  assert.ok(!settingsPanels.includes("backdrop-blur"))
  assert.ok(!generalPanel.includes("backdrop-blur"))
  assert.ok(!appearancePanel.includes("backdrop-blur"))
  assert.ok(!builtinCard.includes("backdrop-blur"))
})
