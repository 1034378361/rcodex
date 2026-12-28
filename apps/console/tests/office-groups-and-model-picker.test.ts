import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import test from "node:test"
import { buildOfficeHash, parseShellRoute } from "../src/shells/shell-router.ts"
import {
  buildOfficeGroupMemberPayloads,
  extractActiveMentionQuery,
  filterMentionCandidates,
  inferExpertBadge,
  insertMentionToken,
  sanitizeOfficeGroupCopy,
} from "../src/office/office-group-helpers.ts"
import {
  buildOfficeModelGroups,
  getOfficeModelSnapshot,
  hasEnabledOfficeModels,
  resetOfficeModelStoreForTest,
  resolveOfficeModelDisplay,
  setOfficeDefaultModelSelection,
  setOfficeModelConfiguredOverride,
  setOfficeScopedModelSelection,
  subscribeOfficeModelStore,
  type OfficeModelCatalogProviderLike,
} from "../src/office/office-model-store.ts"

const SRC_ROOT = resolve(import.meta.dirname, "../src")
const readSrc = (rel: string) => readFileSync(resolve(SRC_ROOT, rel), "utf8")

test("视图 H 路由：#/office/groups 正常解析与构建", () => {
  assert.deepEqual(parseShellRoute("#/office/groups"), {
    shell: "office",
    officeView: "groups",
    devInnerHash: "#sessions",
  })
  assert.equal(buildOfficeHash("groups"), "#/office/groups")
})

test("真实模型目录 Store：按 Provider→Model 分组、providerId+modelId 联动与 0-Provider 引导态", () => {
  const sampleCatalog: OfficeModelCatalogProviderLike[] = [
    {
      provider: "openai-compatible",
      providerConfigId: "cfg-bailian",
      label: "阿里云百炼",
      enabled: true,
      defaultModel: "qwen3-max",
      models: [
        { id: "qwen3-max", label: "Qwen3 Max" },
        { id: "qwen3-plus", label: "Qwen3 Plus" },
      ],
    },
    {
      provider: "openai-compatible",
      providerConfigId: "cfg-deepseek",
      label: "DeepSeek 官方",
      enabled: true,
      defaultModel: "deepseek-chat",
      models: [{ id: "deepseek-chat", label: "DeepSeek Chat" }],
    },
    {
      provider: "codex",
      providerConfigId: "cfg-disabled",
      label: "已停用服务",
      enabled: false,
      defaultModel: "gpt-5",
      models: [{ id: "gpt-5", label: "GPT-5" }],
    },
  ]

  // 零硬编码假模型守卫
  const storeSrc = readSrc("office/office-model-store.ts")
  assert.doesNotMatch(storeSrc, /DEFAULT_OFFICE_MODELS/)
  assert.doesNotMatch(storeSrc, /qwen-max|deepseek-v3/)

  // 仅包含已启用且有真实模型的 Provider
  const groups = buildOfficeModelGroups(sampleCatalog)
  assert.equal(groups.length, 2)
  assert.equal(groups[0]?.providerConfigId, "cfg-bailian")
  assert.equal(groups[1]?.providerConfigId, "cfg-deepseek")
  assert.equal(hasEnabledOfficeModels(sampleCatalog), true)
  assert.equal(hasEnabledOfficeModels([]), false)

  resetOfficeModelStoreForTest()
  let notified = 0
  const unsub = subscribeOfficeModelStore(() => {
    notified += 1
  })
  try {
    // 选择第二家同名协议 Provider 的模型，验证 providerConfigId 精准区分
    setOfficeDefaultModelSelection({
      providerId: "openai-compatible",
      providerConfigId: "cfg-deepseek",
      modelId: "deepseek-chat",
    })
    assert.ok(notified >= 1)

    const homeDisp = resolveOfficeModelDisplay(getOfficeModelSnapshot(), sampleCatalog, "home")
    assert.equal(homeDisp.label, "DeepSeek Chat")
    assert.deepEqual(homeDisp.selection, {
      providerId: "openai-compatible",
      providerConfigId: "cfg-deepseek",
      modelId: "deepseek-chat",
    })
    assert.equal(
      resolveOfficeModelDisplay(getOfficeModelSnapshot(), sampleCatalog, "task").label,
      "DeepSeek Chat"
    )
    assert.equal(
      resolveOfficeModelDisplay(getOfficeModelSnapshot(), sampleCatalog, "group").label,
      "默认 · 按专家设定"
    )

    // 协作群临时覆写不污染首页默认
    setOfficeScopedModelSelection("group", {
      providerId: "openai-compatible",
      providerConfigId: "cfg-bailian",
      modelId: "qwen3-plus",
    })
    assert.equal(
      resolveOfficeModelDisplay(getOfficeModelSnapshot(), sampleCatalog, "group").label,
      "Qwen3 Plus"
    )
    assert.equal(
      resolveOfficeModelDisplay(getOfficeModelSnapshot(), sampleCatalog, "home").label,
      "DeepSeek Chat"
    )

    // 删除/停用已选中的 Provider 后自动平滑回退到其余可用默认模型
    const afterDelete = sampleCatalog.filter((p) => p.providerConfigId !== "cfg-deepseek")
    const fallbackHome = resolveOfficeModelDisplay(getOfficeModelSnapshot(), afterDelete, "home")
    assert.equal(fallbackHome.configured, true)
    assert.equal(fallbackHome.label, "Qwen3 Max")
    assert.equal(fallbackHome.selection?.providerConfigId, "cfg-bailian")

    // 0 个启用 Provider 引导态
    const emptyHome = resolveOfficeModelDisplay(getOfficeModelSnapshot(), [], "home", true)
    assert.equal(emptyHome.configured, false)
    assert.equal(emptyHome.label, "未配置模型服务")

    // 加载中态不误报未配置
    const loadingHome = resolveOfficeModelDisplay(getOfficeModelSnapshot(), [], "home", false)
    assert.equal(loadingHome.isLoading, true)
    assert.equal(loadingHome.label, "加载模型…")

    // 显式强制未配置覆写
    setOfficeModelConfiguredOverride(false)
    assert.equal(
      resolveOfficeModelDisplay(getOfficeModelSnapshot(), sampleCatalog, "task").label,
      "未配置模型服务"
    )
    assert.equal(
      resolveOfficeModelDisplay(getOfficeModelSnapshot(), sampleCatalog, "group").label,
      "未配置模型服务"
    )
  } finally {
    unsub()
    resetOfficeModelStoreForTest()
  }
})

test("协作群 @点名与专家徽章/文案脱敏纯函数", () => {
  assert.equal(inferExpertBadge("经营分析专家 · 华东毛利"), "finance")
  assert.equal(inferExpertBadge("合同与法务初审"), "legal")
  assert.equal(inferExpertBadge("商业视觉精修师"), "visual")
  assert.equal(inferExpertBadge("晨间简报秘书"), "briefing")
  assert.equal(inferExpertBadge("演示文稿专家"), "slides")

  const members = [
    { botId: "b1", name: "林晓", role: "经营分析专家" },
    { botId: "b2", name: "沈言", role: "方案与演示专家" },
  ]
  const all = filterMentionCandidates(members, "")
  assert.equal(all[0]?.handle, "全部专家")
  assert.equal(all.length, 3)

  const filtered = filterMentionCandidates(members, "林")
  assert.equal(filtered.length, 1)
  assert.equal(filtered[0]?.name, "林晓")

  const q = extractActiveMentionQuery("请让 @林", 6)
  assert.deepEqual(q, { start: 3, query: "林" })
  const inserted = insertMentionToken("请让 @林", 6, "林晓")
  assert.equal(inserted.nextText, "请让 @林晓 ")
  assert.equal(inserted.nextCursor, 7)

  assert.doesNotMatch(
    sanitizeOfficeGroupCopy("同步 git worktree 分支到 C:\\Users\\demo\\a.txt"),
    /git|worktree|C:\\/i
  )
})

test("buildOfficeGroupMemberPayloads：不传退役 role，严格保证唯一群负责人并写入 focus", () => {
  const bots = [
    { id: "b1", name: "财务助理", description: "负责毛利核查与报表" },
    { id: "b2", name: "演示专家", description: "制作 git worktree 方案演示稿" },
  ]
  const created = buildOfficeGroupMemberPayloads(["b1", "b2", "b1"], bots)
  assert.equal(created.length, 2)
  assert.equal(created.filter((m) => m.isLead).length, 1)
  assert.equal(created[0]?.isLead, true)
  assert.equal(created[1]?.isLead, false)
  assert.equal(created[0]?.focus, "负责毛利核查与报表")
  assert.doesNotMatch(created[1]?.focus ?? "", /git|worktree/i)
  assert.equal("role" in created[0]!, false)
  assert.equal("role" in created[1]!, false)

  // 更新群设置时优先保留原负责人
  const preserved = buildOfficeGroupMemberPayloads(["b1", "b2"], bots, "b2")
  assert.equal(preserved[0]?.isLead, false)
  assert.equal(preserved[1]?.isLead, true)

  // 原负责人被移除时顺延首位成员为新负责人
  const fallback = buildOfficeGroupMemberPayloads(["b1"], bots, "b2")
  assert.equal(fallback.length, 1)
  assert.equal(fallback[0]?.isLead, true)
})

test("视图 H 与 3 处轻量模型选择器静态安全与复用守卫", () => {
  const shellSrc = ["office/office-shell.tsx", "office/components/office-home-view.tsx", "office/components/office-home-starter.tsx", "office/components/office-sidebar-ledger.tsx", "office/components/office-sidebar-collapsed.tsx", "office/components/office-start-task.ts", "office/components/office-composer.tsx"].map(readSrc).join("\n")
  const taskSrc = ["office/views/office-task-view.tsx", "office/views/office-task-header.tsx", "office/views/office-task-send.ts", "office/views/office-task-stream.tsx", "office/views/use-office-task-chat.ts", "office/views/use-office-task-preview.ts", "office/components/office-on-demand-preview-pane.tsx", "office/components/office-composer.tsx"].map(readSrc).join("\n")
  const groupSrc = ["office/views/office-groups-view.tsx", "office/views/office-groups-header.tsx", "office/views/office-groups-message-list.tsx", "office/views/office-groups-composer.tsx", "office/views/office-groups-actions.ts", "office/views/use-office-groups-data.ts", "office/components/office-on-demand-preview-pane.tsx"].map(readSrc).join("\n")
  const groupDialogsSrc = readSrc("office/views/office-group-dialogs.tsx")
  const settingsPanelsSrc = readSrc("office/views/office-settings-panels.tsx")
  const defaultModelBarSrc = readSrc("office/office-default-model-bar.tsx")

  // 方案 A：三处输入框全面移除 OfficeModelPicker；默认模型收口至设置页单行控制条
  assert.doesNotMatch(shellSrc, /<OfficeModelPicker\b/)
  assert.doesNotMatch(taskSrc, /<OfficeModelPicker\b/)
  assert.doesNotMatch(groupSrc, /<OfficeModelPicker\b/)
  assert.doesNotMatch(groupSrc, /【指定模型：/)
  assert.doesNotMatch(taskSrc, /updateRuntimeConfig/)
  assert.match(taskSrc, /请先配置模型服务后开始对话/)
  assert.match(settingsPanelsSrc, /<OfficeDefaultModelBar\s*\/>/)
  assert.match(defaultModelBarSrc, /默认助手模型/)
  assert.doesNotMatch(defaultModelBarSrc, /backdrop-blur/)
  assert.doesNotMatch(defaultModelBarSrc, /dangerouslySetInnerHTML/)

  // 左侧一级导航包含「协作群」并挂载 OfficeGroupsView
  assert.match(shellSrc, /员工群/)
  assert.match(shellSrc, /<OfficeGroupsView\b/)

  // 办公协作群严禁绑定 Git worktree，显式传入 office_doc_only；JSX/运行时文案不含研发字段
  const stripComments = (src: string) =>
    src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "")
  assert.match(groupSrc, /workspaceMode:\s*"office_doc_only"/)
  assert.doesNotMatch(stripComments(groupDialogsSrc), /\b(?:worktree|branch|git|ssh)\b/i)

  // 零 backdrop-blur / 零 dangerouslySetInnerHTML
  for (const [name, src] of [
    ["office-task-view.tsx", taskSrc],
    ["office-groups-view.tsx", groupSrc],
    ["office-group-dialogs.tsx", groupDialogsSrc],
  ] as const) {
    assert.doesNotMatch(src, /backdrop-blur/, name)
    assert.doesNotMatch(src, /dangerouslySetInnerHTML/, name)
  }

  // 窄屏 44px 热区与移动端双标签
  assert.match(groupSrc, /OfficePreviewToggleButton/)
  assert.match(groupSrc, /OfficeOnDemandPreviewPane/)
  assert.match(defaultModelBarSrc, /ArrowDown/)
  assert.match(defaultModelBarSrc, /ArrowUp/)
  assert.match(defaultModelBarSrc, /Escape/)
  assert.match(defaultModelBarSrc, /side="bottom"/)

  // 零假数据兜底 & 3 处真实附件上传守卫
  const attachSrc = readSrc("office/office-attachments.tsx")
  const assetsSrc = readSrc("office/views/office-assets-view.tsx")
  const briefingsSrc = readSrc("office/views/office-briefings-view.tsx")
  const teamSrc = readSrc("office/views/office-team-view.tsx")
  assert.match(shellSrc, /useOfficeAttachments/)
  assert.match(taskSrc, /useOfficeAttachments/)
  assert.match(groupSrc, /useOfficeAttachments/)
  assert.match(attachSrc, /extractClipboardFiles/)
  assert.match(taskSrc, /gatewayApi\.uploadTaskBotAttachments/)
  assert.match(taskSrc, /gatewayApi\.sendTaskBotChat/)
  assert.match(taskSrc, /fetchOfficeDeliverables/)
  assert.match(groupSrc, /uploadBotGroupAttachments/)
  assert.match(groupSrc, /fetchOfficeDeliverables/)
  assert.match(shellSrc, /数字员工/)
  assert.match(shellSrc, /<OfficeHomeAssigneeStrip\b/)
  assert.match(shellSrc, /sendTaskBotChat/)
  assert.match(teamSrc, /lazyWithRecovery\([\s\S]*@\/views\/taskbots-view/)
  assert.match(teamSrc, /lazyWithRecovery\([\s\S]*@\/views\/templates-view/)
  assert.match(teamSrc, /<SidebarProvider\b/)
  const voiceSettingsSrc = readSrc("office/voice/office-voice-settings-panel.tsx")
  assert.match(settingsPanelsSrc, /skillCenterApi\s*\.listSkills/)
  assert.match(settingsPanelsSrc, /memoryV2Api\s*\.listEntries/)
  assert.match(readSrc("components/settings/settings-voice-panel.tsx"), /<OfficeVoiceSettingsPanel\b/)
  assert.match(voiceSettingsSrc, /saveOfficeVoiceConfig/)
  assert.match(voiceSettingsSrc, /testOfficeVoiceConnection/)
  assert.match(voiceSettingsSrc, /useModelCatalogState/)
  assert.match(voiceSettingsSrc, /<VoiceProviderModelPicker/)
  assert.match(readSrc("office/voice/voice-provider-model-picker.tsx"), /管理模型服务/)
  const recommendations = readSrc("office/voice/voice-provider-model-helpers.ts")
  assert.match(recommendations, /paraformer-realtime-v2/)
  assert.match(recommendations, /cosyvoice-v2/)
  assert.doesNotMatch(voiceSettingsSrc, /voiceApiKeyDraft|voiceVoucherDraft|voiceEndpointDraft/)
  assert.match(readSrc("office/office-api.ts"), /\/office\/voice\/test/)
  assert.match(readSrc("office/office-api.ts"), /asrProviderConfigId/)
  assert.match(readSrc("office/office-api.ts"), /ttsProviderConfigId/)
  assert.match(readSrc("office/office-api.ts"), /asrModel/)
  assert.match(readSrc("office/office-api.ts"), /ttsModel/)
  assert.doesNotMatch(readSrc("office/office-api.ts"), /voiceApiKey|voucherCode|endpoint: string/)
  for (const [name, src] of [
    ["office-shell.tsx", shellSrc],
    ["office-task-view.tsx", taskSrc],
    ["office-groups-view.tsx", groupSrc],
    ["office-assets-view.tsx", assetsSrc],
    ["office-briefings-view.tsx", briefingsSrc],
    ["office-team-view.tsx", teamSrc],
    ["office-settings-panels.tsx", settingsPanelsSrc],
  ] as const) {
    assert.doesNotMatch(
      src,
      /DEFAULT_OFFICE_MODELS|INITIAL_OFFICE_SKILLS|DEFAULT_BRIEFING_POINTS|TASK_TABS|EXCEL_ROWS|SHARED_GROUP_DOCS|FALLBACK_ASSETS|FALLBACK_SCHEDULES|BUILTIN_MARKET_ROLES|后续将接入/,
      name
    )
  }

  // 协作群 @点名 与共享预览舞台
  assert.match(taskSrc, /<OfficeDeliverablePreviewStage\b/)
  assert.match(groupSrc, /<OfficeDeliverablePreviewStage\b/)
  assert.match(groupSrc, /fetchOfficeBotGroups/)
  assert.match(groupSrc, /createOfficeBotGroup/)
  assert.match(groupSrc, /consoleRealtime\.subscribe/)

  const apiSrc = readSrc("office/office-api.ts")
  assert.match(apiSrc, /hasLegacyDevHistory/)
  assert.match(apiSrc, /hasConfiguredModel/)
  assert.match(apiSrc, /pendingL3Count/)
  assert.match(apiSrc, /previewToken/)
  assert.match(apiSrc, /overwriteCredentials/)
  assert.match(apiSrc, /llmCostCny/)
  assert.match(apiSrc, /softBudgetCny/)
  assert.match(apiSrc, /frequencyPreset/)
  assert.match(apiSrc, /\/templates\/roles\?domain=office/)
  assert.match(apiSrc, /\/office\/botgroups/)
  assert.doesNotMatch(readSrc("office/preview/office-deliverable-preview-stage.tsx"), /dangerouslySetInnerHTML/)
  assert.doesNotMatch(readSrc("office/views/office-team-view.tsx"), /dangerouslySetInnerHTML/)
  assert.doesNotMatch(readSrc("office/views/office-assets-view.tsx"), /dangerouslySetInnerHTML/)
})
