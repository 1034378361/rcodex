import { requestJson } from "@/lib/gateway-api"
import type { PreferredShell } from "@/shells/shell-router"
import type { BuiltinPluginsPreferenceMap } from "@/shells/builtin-plugin-registry"
import {
  formatChineseFrequency,
  mapSchedulePresetToLabel,
  parseScheduleNlLocally,
  sanitizeOfficeText,
  type OfficeParsedSchedule,
  type OfficeSchedulePreset,
} from "@/office/office-helpers"

export {
  formatChineseFrequency,
  mapSchedulePresetToLabel,
  parseScheduleNlLocally,
  sanitizeOfficeText,
}
export type { OfficeParsedSchedule, OfficeSchedulePreset }

/**
 * 办公视角接口契约（严格对齐 services/gateway/src/office/office-types.ts 与 office-routes.ts）。
 * 仅保留 preferredShell，严禁二级视角字段、磁盘绝对路径、Git 分支与原始 Cron 字符串。
 */

export type OfficePackType = "full" | "assets_only" | "credentials_only"
export type OfficeBudgetState = "normal" | "warn_80" | "exceeded_100"

export interface OfficeBootstrapInfo {
  preferredShell: PreferredShell
  hasLegacyDevHistory: boolean
  hasConfiguredModel: boolean
  connection: {
    mode: "local" | "relay_e2ee"
    estimatedRttMs: number
    dataSaverRecommended: boolean
  }
  hostCapabilities: {
    libreOfficeAvailable: boolean
    popplerAvailable: boolean
    voiceConfigured: boolean
    imageEditConfigured: boolean
  }
  pendingL3Count: number
  morningBriefReady: boolean
  builtinPlugins?: BuiltinPluginsPreferenceMap
}

export interface OfficePackDiffSummary {
  hotwordsAdded: string[]
  hotwordsKept: string[]
  templatesAdded: string[]
  templatesUpdated: string[]
  botsAffected: string[]
  masterTemplates: string[]
}

export interface OfficePackInspectResult {
  ok: boolean
  previewToken: string
  packVersion: 1
  packType: OfficePackType
  encrypted: boolean
  diff: OfficePackDiffSummary
  credentialImpact: {
    included: boolean
    willOverwriteExisting: boolean
    maskedTargets: string[]
  }
  warnings: string[]
  expiresAt: string
  userMessage?: string
}

export interface OfficePackApplyResult {
  ok: boolean
  packType?: OfficePackType
  credentialsApplied?: boolean
  credentialsPreserved?: boolean
  diff?: OfficePackDiffSummary
  userMessage?: string
}

export interface OfficePackExportResult {
  ok: boolean
  packType?: "assets_only" | "full"
  encrypted?: boolean
  fileName?: string
  sha256?: string
  sizeBytes?: number
  packData?: string
  userMessage?: string
}

export interface OfficeVoiceReadinessView {
  asrReady: boolean
  ttsReady: boolean
  asrReason?: string
  ttsReason?: string
  canAutoSetup: boolean
  recommendedProviderId?: string
  recommendedProviderLabel?: string
  recommendedProtocol?: "volcengine" | "bailian" | "openai" | "openai-compatible"
}

export interface OfficeVoicePresetOption {
  id: string
  label: string
  desc: string
  protocol: "volcengine" | "bailian" | "openai" | "openai-compatible"
}

export interface OfficeVoiceConfig {
  configured: boolean
  asrConfigured?: boolean
  ttsConfigured?: boolean
  asrProviderConfigId?: string
  asrProviderLabel?: string
  asrModel: string
  ttsProviderConfigId?: string
  ttsProviderLabel?: string
  ttsModel: string
  voiceId: string
  speed: number
  autoPolish: boolean
  directSendVoice?: boolean
  defaultMuteVoice?: boolean
  asrLanguage: "zh-CN" | "en-US" | "auto"
  hotwords: string[]
  voiceStatus?: OfficeVoiceReadinessView
  voicePresets?: OfficeVoicePresetOption[]
  updatedAt?: string
}

export interface OfficeVoiceTestSubResult {
  ok: boolean
  latencyMs?: number
  userMessage?: string
  message?: string
  errorCode?: string
}

export interface OfficeVoiceTestResult {
  ok: boolean
  latencyMs?: number
  userMessage?: string
  message?: string
  errorCode?: string
  asr?: OfficeVoiceTestSubResult
  tts?: OfficeVoiceTestSubResult
}

export interface OfficeMonthlyUsage {
  month: string
  llmCostCny: number
  voiceCostCny: number
  imageCostCny: number
  totalCostCny: number
  softBudgetCny?: number
  budgetState: OfficeBudgetState
  usdToCnyRate?: number
}

export type OfficeScheduleExecutionMode = "heartbeat" | "taskbot" | "botgroup"

export interface OfficeTagCount {
  tag: string
  count: number
}

export interface OfficeScheduleNotificationChannelRef {
  id: string
  kind: "wechat" | "feishu" | "wecom"
  name: string
  available: boolean
}

export interface OfficeSchedulePublicItem {
  id: string
  name: string
  description: string
  prompt?: string
  status: "active" | "paused" | "expired" | "disabled"
  executionMode?: OfficeScheduleExecutionMode
  targetBotId?: string
  targetGroupId?: string
  targetName?: string
  targetAvailable?: boolean
  frequencyPreset?: OfficeSchedulePreset
  time?: string
  weekday?: number
  dayOfMonth?: number
  humanLabel: string
  nextRunAt?: string
  lastRunAt?: string
  lastRunStatus?: string
  lastRunId?: string
  notificationChannelIds?: string[]
  notificationChannels?: OfficeScheduleNotificationChannelRef[]
  hasUnavailableNotificationChannel?: boolean
  lastDeliveryStatus?: "delivered" | "failed" | "pending"
  lastDeliveryErrorText?: string
}

export interface OfficeScheduleRunPublicItem {
  runId: string
  scheduleId: string
  status: "queued" | "running" | "succeeded" | "failed" | "cancelled"
  plannedAt: string
  startedAt?: string
  finishedAt?: string
  durationMs?: number
  hasOutput: boolean
  outputSource: "pending" | "output" | "summary" | "empty"
  outputPreview: string
  outputText: string
  outputTruncated: boolean
  errorMessage?: string
}

export interface OfficeScheduleRunsPage {
  scheduleId: string
  items: OfficeScheduleRunPublicItem[]
  total: number
  limit: number
  offset: number
  hasMore: boolean
}

export interface OfficeScheduleRunOutputDetail {
  runId: string
  scheduleId: string
  scheduleName: string
  targetName: string
  executionMode: OfficeScheduleExecutionMode
  targetBotId?: string
  targetGroupId?: string
  finishedAt?: string
  outputText: string
  outputTruncated: boolean
  hasOutput: boolean
}

export interface OfficeLatestBriefingItem {
  runId: string
  scheduleId: string
  scheduleName: string
  targetName: string
  executionMode: OfficeScheduleExecutionMode
  targetBotId?: string
  targetGroupId?: string
  finishedAt: string
  outputPreview: string
  outputText: string
  outputTruncated: boolean
}

export interface OfficeExpertPublicItem {
  id: string
  name: string
  description: string
  enabled: boolean
  modelLabel?: string
  skillNames: string[]
}

export interface OfficeBotGroupMemberView {
  botId: string
  name: string
  isLead?: boolean
  canWriteFiles?: boolean
  capabilities?: string[]
  handle: string
  focus: string
  available: boolean
}

export interface OfficeBotGroupPublicItem {
  id: string
  name: string
  description: string
  enabled: boolean
  memberCount: number
  members: OfficeBotGroupMemberView[]
  messageCount: number
  latestSeq: number
  lastMessagePreview?: string
  lastMessageSenderName?: string
  lastMessageAt?: string
  pendingAsk: boolean
  pendingAskCount: number
  updatedAt: string
}

export interface OfficeMarketRoleItem {
  id: string
  name: string
  description: string
  category: string
  source: "official" | "community"
  tags: string[]
}

export async function fetchOfficeBootstrap(
  signal?: AbortSignal
): Promise<OfficeBootstrapInfo | null> {
  try {
    const resp = await requestJson<{ ok?: boolean } & Partial<OfficeBootstrapInfo>>(
      "/office/bootstrap",
      { method: "GET", signal }
    )
    return {
      preferredShell:
        resp.preferredShell === "office" || resp.preferredShell === "dev"
          ? resp.preferredShell
          : "unset",
      hasLegacyDevHistory: Boolean(resp.hasLegacyDevHistory),
      hasConfiguredModel: Boolean(resp.hasConfiguredModel),
      connection: {
        mode: resp.connection?.mode === "relay_e2ee" ? "relay_e2ee" : "local",
        estimatedRttMs:
          typeof resp.connection?.estimatedRttMs === "number"
            ? resp.connection.estimatedRttMs
            : 0,
        dataSaverRecommended: Boolean(resp.connection?.dataSaverRecommended),
      },
      hostCapabilities: {
        libreOfficeAvailable: Boolean(resp.hostCapabilities?.libreOfficeAvailable),
        popplerAvailable: Boolean(resp.hostCapabilities?.popplerAvailable),
        voiceConfigured: Boolean(resp.hostCapabilities?.voiceConfigured),
        imageEditConfigured: Boolean(resp.hostCapabilities?.imageEditConfigured),
      },
      pendingL3Count: typeof resp.pendingL3Count === "number" ? resp.pendingL3Count : 0,
      morningBriefReady: Boolean(resp.morningBriefReady),
      ...(resp.builtinPlugins ? { builtinPlugins: resp.builtinPlugins } : {}),
    }
  } catch {
    return null
  }
}

export async function updateOfficePreferences(patch: {
  preferredShell?: PreferredShell
  softBudgetCny?: number
  builtinPlugins?: BuiltinPluginsPreferenceMap | null
}): Promise<{
  ok: boolean
  preferredShell?: PreferredShell
  softBudgetCny?: number
  builtinPlugins?: BuiltinPluginsPreferenceMap
}> {
  return requestJson("/office/preferences", {
    method: "PUT",
    body: JSON.stringify(patch),
  })
}

export async function inspectOfficePack(params: {
  packData: string
  passphrase?: string
}): Promise<OfficePackInspectResult> {
  return requestJson<OfficePackInspectResult>("/office/pack/inspect", {
    method: "POST",
    body: JSON.stringify(params),
  })
}

export async function applyOfficePack(params: {
  previewToken: string
  overwriteCredentials: boolean
}): Promise<OfficePackApplyResult> {
  return requestJson<OfficePackApplyResult>("/office/pack/apply", {
    method: "POST",
    body: JSON.stringify(params),
  })
}

export async function exportOfficePack(params: {
  mode: "assets_only" | "full"
  passphrase?: string
}): Promise<OfficePackExportResult> {
  return requestJson<OfficePackExportResult>("/office/pack/export", {
    method: "POST",
    body: JSON.stringify(params),
  })
}

export async function fetchOfficeVoicePresets(): Promise<{
  voicePresets: OfficeVoicePresetOption[]
  voiceServiceTemplates: import("@/lib/platform-api").VoiceServiceTemplate[]
}> {
  try {
    const resp = await requestJson<{
      ok?: boolean
      voicePresets?: OfficeVoicePresetOption[]
      voiceServiceTemplates?: import("@/lib/platform-api").VoiceServiceTemplate[]
    }>("/office/voice/presets")
    return {
      voicePresets: Array.isArray(resp.voicePresets) ? resp.voicePresets : [],
      voiceServiceTemplates: Array.isArray(resp.voiceServiceTemplates)
        ? resp.voiceServiceTemplates
        : [],
    }
  } catch {
    return { voicePresets: [], voiceServiceTemplates: [] }
  }
}

export async function fetchOfficeVoiceConfig(): Promise<OfficeVoiceConfig | null> {
  try {
    const resp = await requestJson<{ ok?: boolean; config?: OfficeVoiceConfig }>(
      "/office/voice/config",
      { method: "GET" }
    )
    return resp.config ?? null
  } catch {
    return null
  }
}

export async function saveOfficeVoiceConfig(
  patch: Partial<{
    asrProviderConfigId: string
    asrModel: string
    ttsProviderConfigId: string
    ttsModel: string
    voiceId: string
    speed: number
    autoPolish: boolean
    directSendVoice: boolean
    defaultMuteVoice: boolean
    asrLanguage: "zh-CN" | "en-US" | "auto"
    hotwords: string[]
  }>
): Promise<OfficeVoiceConfig | null> {
  const resp = await requestJson<{ ok?: boolean; config?: OfficeVoiceConfig }>(
    "/office/voice/config",
    {
      method: "PUT",
      body: JSON.stringify(patch),
    }
  )
  return resp.config ?? null
}

export async function autoSetupOfficeVoice(
  providerConfigId?: string
): Promise<{
  config: OfficeVoiceConfig
  appliedProviderLabel?: string
  userMessage?: string
} | null> {
  const resp = await requestJson<{
    ok?: boolean
    config?: OfficeVoiceConfig
    appliedProviderLabel?: string
    userMessage?: string
  }>("/office/voice/auto-setup", {
    method: "POST",
    body: JSON.stringify(providerConfigId ? { providerConfigId } : {}),
  })
  if (!resp.config) return null
  return {
    config: resp.config,
    appliedProviderLabel: resp.appliedProviderLabel,
    userMessage: resp.userMessage,
  }
}

export async function testOfficeVoiceConnection(
  draft?: Partial<{
    scope: "all" | "asr" | "tts"
    asrProviderConfigId: string
    asrModel: string
    ttsProviderConfigId: string
    ttsModel: string
    voiceId: string
  }>
): Promise<OfficeVoiceTestResult> {
  return requestJson<OfficeVoiceTestResult>("/office/voice/test", {
    method: "POST",
    body: JSON.stringify(draft ?? {}),
  })
}

export async function addOfficeHotword(word: string): Promise<string[]> {
  const resp = await requestJson<{ ok?: boolean; hotwords?: string[] }>(
    "/office/voice/hotwords",
    {
      method: "POST",
      body: JSON.stringify({ word }),
    }
  )
  return Array.isArray(resp.hotwords) ? resp.hotwords : []
}

export async function removeOfficeHotword(word: string): Promise<string[]> {
  const resp = await requestJson<{ ok?: boolean; hotwords?: string[] }>(
    `/office/voice/hotwords/${encodeURIComponent(word)}`,
    { method: "DELETE" }
  )
  return Array.isArray(resp.hotwords) ? resp.hotwords : []
}

export async function fetchOfficeMonthlyUsage(month?: string): Promise<OfficeMonthlyUsage | null> {
  try {
    const qs = month ? `?month=${encodeURIComponent(month)}` : ""
    const resp = await requestJson<{ ok?: boolean } & Partial<OfficeMonthlyUsage>>(
      `/office/usage/monthly${qs}`,
      { method: "GET" }
    )
    if (typeof resp.totalCostCny !== "number") return null
    return {
      month: typeof resp.month === "string" ? resp.month : new Date().toISOString().slice(0, 7),
      llmCostCny: typeof resp.llmCostCny === "number" ? resp.llmCostCny : 0,
      voiceCostCny: typeof resp.voiceCostCny === "number" ? resp.voiceCostCny : 0,
      imageCostCny: typeof resp.imageCostCny === "number" ? resp.imageCostCny : 0,
      totalCostCny: resp.totalCostCny,
      softBudgetCny: typeof resp.softBudgetCny === "number" ? resp.softBudgetCny : undefined,
      budgetState:
        resp.budgetState === "warn_80" || resp.budgetState === "exceeded_100"
          ? resp.budgetState
          : "normal",
      usdToCnyRate: typeof resp.usdToCnyRate === "number" ? resp.usdToCnyRate : undefined,
    }
  } catch {
    return null
  }
}

export async function parseOfficeScheduleNl(text: string): Promise<OfficeParsedSchedule> {
  const fallback = parseScheduleNlLocally(text)
  try {
    const res = await requestJson<{
      ok?: boolean
      frequencyPreset?: OfficeSchedulePreset
      time?: string
      weekday?: number
      dayOfMonth?: number
      humanLabel?: string
    }>("/office/schedules/parse-nl", {
      method: "POST",
      body: JSON.stringify({ text }),
    })
    const preset: OfficeSchedulePreset =
      res.frequencyPreset === "weekdays" ||
      res.frequencyPreset === "weekly" ||
      res.frequencyPreset === "monthly" ||
      res.frequencyPreset === "daily"
        ? res.frequencyPreset
        : fallback.frequencyPreset
    const time =
      typeof res.time === "string" && /^\d{1,2}:\d{2}$/.test(res.time)
        ? res.time
        : fallback.time
    const humanLabel =
      typeof res.humanLabel === "string" && res.humanLabel.trim()
        ? sanitizeOfficeText(res.humanLabel)
        : mapSchedulePresetToLabel(preset, time)
    return {
      name: fallback.name,
      frequencyPreset: preset,
      time,
      weekday: typeof res.weekday === "number" ? res.weekday : fallback.weekday,
      dayOfMonth: typeof res.dayOfMonth === "number" ? res.dayOfMonth : fallback.dayOfMonth,
      humanLabel,
      deliver: fallback.deliver,
    }
  } catch {
    return fallback
  }
}

export async function fetchOfficeSchedules(): Promise<OfficeSchedulePublicItem[] | null> {
  try {
    const resp = await requestJson<{ ok?: boolean; items?: OfficeSchedulePublicItem[] }>(
      "/office/schedules?limit=50",
      { method: "GET" }
    )
    return Array.isArray(resp.items) ? resp.items : []
  } catch {
    return null
  }
}

export async function createOfficeSchedule(payload: {
  name: string
  prompt: string
  description?: string
  executionMode?: OfficeScheduleExecutionMode
  targetBotId?: string | null
  targetGroupId?: string | null
  frequencyPreset: OfficeSchedulePreset
  time: string
  weekday?: number
  dayOfMonth?: number
  notificationChannelIds?: string[]
}): Promise<OfficeSchedulePublicItem | null> {
  const resp = await requestJson<{ ok?: boolean; item?: OfficeSchedulePublicItem }>(
    "/office/schedules",
    {
      method: "POST",
      body: JSON.stringify(payload),
    }
  )
  return resp.item ?? null
}

export async function toggleOfficeSchedule(
  id: string,
  enabled: boolean
): Promise<OfficeSchedulePublicItem | null> {
  const resp = await requestJson<{ ok?: boolean; item?: OfficeSchedulePublicItem }>(
    `/office/schedules/${encodeURIComponent(id)}/toggle`,
    {
      method: "PATCH",
      body: JSON.stringify({ enabled }),
    }
  )
  return resp.item ?? null
}

export async function updateOfficeSchedule(
  id: string,
  patch: Partial<{
    name: string
    prompt: string
    description: string
    executionMode: OfficeScheduleExecutionMode
    targetBotId: string | null
    targetGroupId: string | null
    frequencyPreset: OfficeSchedulePreset
    time: string
    weekday?: number
    dayOfMonth?: number
    notificationChannelIds?: string[]
  }>
): Promise<OfficeSchedulePublicItem | null> {
  const resp = await requestJson<{ ok?: boolean; item?: OfficeSchedulePublicItem }>(
    `/office/schedules/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body: JSON.stringify(patch),
    }
  )
  return resp.item ?? null
}

export async function deleteOfficeSchedule(id: string): Promise<boolean> {
  const resp = await requestJson<{ ok?: boolean }>(
    `/office/schedules/${encodeURIComponent(id)}`,
    { method: "DELETE" }
  )
  return Boolean(resp.ok)
}

export async function runOfficeScheduleNow(
  id: string
): Promise<{
  ok: boolean
  userMessage?: string
  runId?: string
  status?: string
  item?: OfficeSchedulePublicItem
}> {
  return requestJson(`/office/schedules/${encodeURIComponent(id)}/run`, {
    method: "POST",
    body: "{}",
  })
}

export async function fetchOfficeLatestBriefing(): Promise<OfficeLatestBriefingItem | null> {
  try {
    const resp = await requestJson<{ ok?: boolean; briefing?: OfficeLatestBriefingItem | null }>(
      "/office/schedules/latest-briefing",
      { method: "GET" }
    )
    return resp.briefing ?? null
  } catch {
    return null
  }
}

export async function fetchOfficeScheduleRuns(
  scheduleId: string,
  limit = 20,
  offset = 0
): Promise<OfficeScheduleRunsPage | null> {
  try {
    const safeLimit = Math.min(50, Math.max(1, limit))
    const resp = await requestJson<{ ok?: boolean } & Partial<OfficeScheduleRunsPage>>(
      `/office/schedules/${encodeURIComponent(scheduleId)}/runs?limit=${safeLimit}&offset=${Math.max(0, offset)}`,
      { method: "GET" }
    )
    if (!Array.isArray(resp.items)) return null
    return {
      scheduleId: resp.scheduleId ?? scheduleId,
      items: resp.items,
      total: typeof resp.total === "number" ? resp.total : resp.items.length,
      limit: typeof resp.limit === "number" ? resp.limit : safeLimit,
      offset: typeof resp.offset === "number" ? resp.offset : offset,
      hasMore: Boolean(resp.hasMore),
    }
  } catch {
    return null
  }
}

export async function fetchOfficeScheduleRunOutput(
  scheduleId: string,
  runId: string
): Promise<OfficeScheduleRunOutputDetail | null> {
  try {
    const resp = await requestJson<{ ok?: boolean } & Partial<OfficeScheduleRunOutputDetail>>(
      `/office/schedules/${encodeURIComponent(scheduleId)}/runs/${encodeURIComponent(runId)}/output`,
      { method: "GET" }
    )
    if (typeof resp.outputText !== "string") return null
    return {
      runId: resp.runId ?? runId,
      scheduleId: resp.scheduleId ?? scheduleId,
      scheduleName: resp.scheduleName ?? "",
      targetName: resp.targetName ?? "默认助手",
      executionMode: resp.executionMode ?? "heartbeat",
      targetBotId: resp.targetBotId,
      targetGroupId: resp.targetGroupId,
      finishedAt: resp.finishedAt,
      outputText: resp.outputText,
      outputTruncated: Boolean(resp.outputTruncated),
      hasOutput: Boolean(resp.hasOutput),
    }
  } catch {
    return null
  }
}

export async function fetchOfficeExperts(): Promise<OfficeExpertPublicItem[] | null> {
  try {
    const resp = await requestJson<{ ok?: boolean; experts?: OfficeExpertPublicItem[] }>(
      "/office/team/experts",
      { method: "GET" }
    )
    return Array.isArray(resp.experts) ? resp.experts : []
  } catch {
    return null
  }
}

export async function fetchOfficeBotGroups(): Promise<OfficeBotGroupPublicItem[] | null> {
  try {
    const resp = await requestJson<{ ok?: boolean; groups?: OfficeBotGroupPublicItem[] }>(
      "/office/botgroups",
      { method: "GET" }
    )
    return Array.isArray(resp.groups) ? resp.groups : []
  } catch {
    return null
  }
}

export async function createOfficeBotGroup(payload: {
  name: string
  description?: string
  members: Array<{
    botId: string
    isLead?: boolean
    handle?: string
    focus?: string
    role?: string
  }>
}): Promise<OfficeBotGroupPublicItem | null> {
  const resp = await requestJson<{ ok?: boolean; group?: OfficeBotGroupPublicItem }>(
    "/office/botgroups",
    {
      method: "POST",
      body: JSON.stringify(payload),
    }
  )
  return resp.group ?? null
}

export async function fetchOfficeMarketRoles(): Promise<OfficeMarketRoleItem[] | null> {
  try {
    const resp = await requestJson<{
      ok?: boolean
      roles?: Array<{
        id: string
        name: string
        description?: string
        category?: string
        source?: string
        tags?: string[]
      }>
    }>("/templates/roles?domain=office", { method: "GET" })
    const raw = Array.isArray(resp.roles) ? resp.roles : []
    return raw.map((r) => ({
      id: r.id,
      name: r.name,
      description: sanitizeOfficeText(r.description ?? ""),
      category: r.category || "通用办公",
      source: r.source === "community" ? "community" : "official",
      tags: Array.isArray(r.tags) ? r.tags.slice(0, 3) : [],
    }))
  } catch {
    return null
  }
}
