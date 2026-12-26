import type {
  ProviderConfigItem,
  VoiceServiceProtocol,
} from "../../lib/platform-api.ts"
import type { SessionModelCatalogProvider } from "../../lib/session-model-selection.ts"

export type VoiceModelKind = "asr" | "tts"

export type VoiceProviderHealth =
  | "ready"
  | "missing_credentials"
  | "disabled"
  | "missing"

export interface VoiceProviderEntry {
  key: string
  provider: string
  providerType: string
  label: string
  enabled: boolean
  hasCredentials: boolean
  isDashScope: boolean
  isVoiceService: boolean
  voiceProtocol?: VoiceServiceProtocol
  health: VoiceProviderHealth
  models: string[]
}

export interface SelectedVoiceProviderState {
  key: string
  label: string
  provider: string
  health: VoiceProviderHealth
  entry: VoiceProviderEntry | null
}

export interface VoiceModelPartitions {
  savedCustomModel: string | null
  /** 服务商全部真实模型（默认全部可见，命中当前语音关键词的模型优先排在前面） */
  providerModels: string[]
  /** 去重后的常用语音模型推荐 */
  recommendedModels: string[]
  customQueryCandidate: string | null
  hasNoProviderModels: boolean
}

const DASHSCOPE_RE = /dashscope|bailian|qwen|aliyun/i
const ASR_MODEL_RE = /whisper|transcribe|paraformer|fun-asr|sensevoice|asr|stt|speech-to-text/i
const TTS_MODEL_RE = /tts|cosyvoice|sambert|speech|audio|voice/i

const ASR_RECOMMENDED_VOLCENGINE = ["bigmodel", "volc.bigasr.auc_turbo"]
const TTS_RECOMMENDED_VOLCENGINE = ["doubao-seed-tts-2.0", "seed-tts-2.0"]
const ASR_RECOMMENDED_DASHSCOPE = [
  "qwen3-asr-flash",
  "paraformer-realtime-v2",
  "fun-asr-realtime",
  "whisper-1",
]
const ASR_RECOMMENDED_OPENAI = [
  "whisper-1",
  "gpt-4o-transcribe",
  "FunAudioLLM/SenseVoiceSmall",
  "qwen3-asr-flash",
]
const TTS_RECOMMENDED_DASHSCOPE = ["qwen3-tts-flash", "cosyvoice-v2", "gpt-4o-mini-tts", "tts-1"]
const TTS_RECOMMENDED_OPENAI = [
  "gpt-4o-mini-tts",
  "tts-1",
  "FunAudioLLM/CosyVoice2-0.5B",
  "qwen3-tts-flash",
]

/** 判断服务商是否属于百炼 / DashScope 协议体系（仅用于推荐模型排序）。 */
export function isDashScopeVoiceProvider(meta: {
  providerType?: string
  provider?: string
  label?: string
  baseUrl?: string
}): boolean {
  const raw = `${meta.providerType || ""} ${meta.provider || ""} ${meta.label || ""} ${meta.baseUrl || ""}`
  return DASHSCOPE_RE.test(raw)
}

/** 将服务商轻量状态映射为极简中文状态词（仅作提醒，不锁死点击）。 */
export function getVoiceProviderHealthReason(health: VoiceProviderHealth): string {
  switch (health) {
    case "missing_credentials":
      return "未配密钥"
    case "disabled":
      return "已停用"
    case "missing":
      return "已移除"
    case "ready":
    default:
      return ""
  }
}

/**
 * 合并 useModelCatalogState() 与 useProviderListState() 数据源：
 * - 不由平台代判是否支持语音，所有服务商全部开放可选；
 * - 已启用且凭证齐全的服务商排在前面，未配密钥 / 已停用服务商排在后部并标极轻状态词。
 */
export function buildVoiceProviderEntries(
  catalog: SessionModelCatalogProvider[],
  providers: ProviderConfigItem[]
): VoiceProviderEntry[] {
  const catalogByKey = new Map<string, SessionModelCatalogProvider>()
  for (const item of catalog) {
    const key = (item.providerConfigId || item.provider || "").trim()
    if (!key) continue
    if (!catalogByKey.has(key)) {
      catalogByKey.set(key, item)
    }
  }

  const merged: VoiceProviderEntry[] = []
  const seen = new Set<string>()

  const dedupeModels = (
    catItem?: SessionModelCatalogProvider,
    provItem?: ProviderConfigItem
  ): string[] => {
    const out: string[] = []
    const added = new Set<string>()
    const push = (id?: string) => {
      const clean = (id || "").trim()
      if (!clean || added.has(clean)) return
      added.add(clean)
      out.push(clean)
    }
    if (Array.isArray(catItem?.models)) {
      for (const m of catItem.models) push(m.id)
    }
    if (Array.isArray(provItem?.models)) {
      for (const m of provItem.models) push(m)
    }
    return out
  }

  const computeHealth = (
    enabled: boolean,
    hasCredentials: boolean
  ): VoiceProviderHealth => {
    if (!enabled) return "disabled"
    if (!hasCredentials) return "missing_credentials"
    return "ready"
  }

  // 1. 以 provider list 为主数据源
  for (const prov of providers) {
    const key = (prov.id || "").trim()
    if (!key || seen.has(key)) continue
    seen.add(key)

    const cat = catalogByKey.get(key)
    const providerType = (prov.type || cat?.providerType || cat?.provider || "").trim()
    const provider = (
      prov.sessionProvider ||
      prov.providerName ||
      cat?.provider ||
      providerType ||
      key
    ).trim()
    const label = (prov.displayName || cat?.label || provider || key).trim()
    const enabled = prov.enabled !== false
    const hasCredentials =
      prov.requiresApiKey === false ? true : Boolean(prov.hasApiKey || prov.hasAuthToken)
    const isVoiceService =
      prov.serviceCategory === "voice" || prov.type === "voice-service"
    const voiceProtocol = prov.voiceProtocol
    const isDashScope =
      voiceProtocol === "bailian" ||
      isDashScopeVoiceProvider({
        providerType,
        provider,
        label,
        baseUrl: prov.baseUrl,
      })

    const extraModels: string[] = []
    if (prov.voiceConfig?.defaultAsrModel) extraModels.push(prov.voiceConfig.defaultAsrModel)
    if (prov.voiceConfig?.defaultTtsModel) extraModels.push(prov.voiceConfig.defaultTtsModel)
    const baseModels = dedupeModels(cat, prov)
    for (const m of extraModels) {
      if (m && !baseModels.includes(m)) baseModels.unshift(m)
    }

    merged.push({
      key,
      provider,
      providerType,
      label,
      enabled,
      hasCredentials,
      isDashScope,
      isVoiceService,
      voiceProtocol,
      health: computeHealth(enabled, hasCredentials),
      models: baseModels,
    })
  }

  // 2. 补充仅存在于 catalog 中的服务商
  for (const cat of catalog) {
    const key = (cat.providerConfigId || cat.provider || "").trim()
    if (!key || seen.has(key)) continue
    seen.add(key)

    const providerType = (cat.providerType || cat.provider || "").trim()
    const provider = (cat.provider || providerType || key).trim()
    const label = (cat.label || provider || key).trim()
    const enabled = cat.enabled !== false
    const isDashScope = isDashScopeVoiceProvider({ providerType, provider, label })

    merged.push({
      key,
      provider,
      providerType,
      label,
      enabled,
      hasCredentials: true,
      isDashScope,
      isVoiceService: false,
      health: computeHealth(enabled, true),
      models: dedupeModels(cat, undefined),
    })
  }

  // 稳定排序：专属「语音服务」置顶，组内按 ready → 未配密钥 → 已停用排序（全部开放可选）
  const orderOf = (h: VoiceProviderHealth) =>
    h === "ready" ? 0 : h === "missing_credentials" ? 1 : 2
  return merged
    .map((entry, idx) => ({ entry, idx }))
    .sort(
      (a, b) =>
        Number(b.entry.isVoiceService) - Number(a.entry.isVoiceService) ||
        orderOf(a.entry.health) - orderOf(b.entry.health) ||
        a.idx - b.idx
    )
    .map((item) => item.entry)
}

/** 推断服务商条目对应的语音协议（用于主面板原生音色池联动）。 */
export function resolveVoiceProtocolForEntry(
  entry?: VoiceProviderEntry | null
): VoiceServiceProtocol {
  if (entry?.voiceProtocol) return entry.voiceProtocol
  if (entry?.isDashScope) return "bailian"
  return "openai-compatible"
}

/** 解析当前草稿选中的服务商状态；若历史配置已被删除则返回 health="missing" 保留原名。 */
export function resolveSelectedVoiceProvider(
  providerConfigId: string,
  entries: VoiceProviderEntry[],
  fallbackLabel?: string
): SelectedVoiceProviderState | null {
  const cleanId = providerConfigId.trim()
  if (!cleanId) return null

  const found = entries.find((item) => item.key === cleanId)
  if (found) {
    return {
      key: found.key,
      label: found.label,
      provider: found.provider,
      health: found.health,
      entry: found,
    }
  }

  return {
    key: cleanId,
    label: (fallbackLabel || "").trim() || cleanId,
    provider: "",
    health: "missing",
    entry: null,
  }
}

/** 判断模型 ID 是否匹配指定语音类型（ASR / TTS）关键词（仅用于优先排序，不隐藏其余模型）。 */
export function isVoiceModelForKind(modelId: string, kind: VoiceModelKind): boolean {
  return kind === "asr" ? ASR_MODEL_RE.test(modelId) : TTS_MODEL_RE.test(modelId)
}

/** 按服务商协议返回推荐语音模型顺序。 */
export function getRecommendedVoiceModels(
  kind: VoiceModelKind,
  isDashScope: boolean,
  voiceProtocol?: VoiceServiceProtocol
): string[] {
  if (voiceProtocol === "volcengine") {
    return kind === "asr" ? ASR_RECOMMENDED_VOLCENGINE : TTS_RECOMMENDED_VOLCENGINE
  }
  if (kind === "asr") {
    return isDashScope ? ASR_RECOMMENDED_DASHSCOPE : ASR_RECOMMENDED_OPENAI
  }
  return isDashScope ? TTS_RECOMMENDED_DASHSCOPE : TTS_RECOMMENDED_OPENAI
}

/**
 * 构建右栏模型分组（不折叠隐藏任何真实模型）：
 * 1. 服务商模型（全部真实模型默认直接可见可选；命中语音关键词的模型优先排在前面）
 * 2. 常用推荐（剔除与服务商真实模型重名项）
 * 3. 历史自定义回显 + 自由输入自定义模型 ID 确认项
 */
export function partitionVoiceModels(params: {
  kind: VoiceModelKind
  provider: VoiceProviderEntry | null
  query: string
  selectedModel: string
  isSelectedProvider: boolean
}): VoiceModelPartitions {
  const { kind, provider, query, selectedModel, isSelectedProvider } = params
  const trimmedQuery = query.trim()
  const lowerQuery = trimmedQuery.toLowerCase()
  const matchesQuery = (id: string) => !lowerQuery || id.toLowerCase().includes(lowerQuery)

  if (!provider) {
    return {
      savedCustomModel: null,
      providerModels: [],
      recommendedModels: [],
      customQueryCandidate: null,
      hasNoProviderModels: false,
    }
  }

  const voiceFirst: string[] = []
  const otherReal: string[] = []
  const allProviderModelSet = new Set<string>()

  for (const id of provider.models) {
    allProviderModelSet.add(id.toLowerCase())
    if (isVoiceModelForKind(id, kind)) {
      voiceFirst.push(id)
    } else {
      otherReal.push(id)
    }
  }

  const orderedProviderModels = [...voiceFirst, ...otherReal]

  const recommendedPool = getRecommendedVoiceModels(
    kind,
    provider.isDashScope,
    provider.voiceProtocol
  )
  const recommendedAll = recommendedPool.filter(
    (id) => !allProviderModelSet.has(id.toLowerCase())
  )
  const recommendedSet = new Set(recommendedAll.map((id) => id.toLowerCase()))

  const cleanSelected = selectedModel.trim()
  const isSavedCustom =
    isSelectedProvider &&
    Boolean(cleanSelected) &&
    !allProviderModelSet.has(cleanSelected.toLowerCase()) &&
    !recommendedSet.has(cleanSelected.toLowerCase())

  const savedCustomModel = isSavedCustom && matchesQuery(cleanSelected) ? cleanSelected : null
  const providerModels = orderedProviderModels.filter(matchesQuery)
  const recommendedModels = recommendedAll.filter(matchesQuery)

  const visibleLowerSet = new Set<string>()
  if (savedCustomModel) visibleLowerSet.add(savedCustomModel.toLowerCase())
  for (const id of providerModels) visibleLowerSet.add(id.toLowerCase())
  for (const id of recommendedModels) visibleLowerSet.add(id.toLowerCase())

  const customQueryCandidate =
    trimmedQuery.length >= 1 &&
    trimmedQuery.length <= 80 &&
    !visibleLowerSet.has(lowerQuery)
      ? trimmedQuery
      : null

  return {
    savedCustomModel,
    providerModels,
    recommendedModels,
    customQueryCandidate,
    hasNoProviderModels: provider.models.length === 0,
  }
}

/**
 * 快捷动作「同语音识别服务」的 TTS 模型推导：
 * - 若已有 TTS 模型且未与目标协议明显冲突，则保留原模型；
 * - 否则优先取目标服务商首个真实 TTS 模型，次选协议默认推荐（百炼 cosyvoice-v2 / 其余 tts-1）。
 */
export function resolveSyncedTtsModel(
  targetProvider: VoiceProviderEntry,
  currentTtsModel: string
): string {
  const cleanCurrent = currentTtsModel.trim()
  if (cleanCurrent) {
    const looksOpenAiTts = /^tts-1|^gpt-4o-mini-tts/i.test(cleanCurrent)
    const looksBailianTts = /^cosyvoice|^sambert/i.test(cleanCurrent)
    const protocolMismatch =
      (targetProvider.isDashScope && looksOpenAiTts) ||
      (!targetProvider.isDashScope && looksBailianTts)
    if (!protocolMismatch) {
      return cleanCurrent
    }
  }

  const firstRealTts = targetProvider.models.find((id) => isVoiceModelForKind(id, "tts"))
  if (firstRealTts) return firstRealTts
  if (targetProvider.voiceProtocol === "volcengine") return "doubao-seed-tts-2.0"
  return targetProvider.isDashScope ? "qwen3-tts-flash" : "tts-1"
}
