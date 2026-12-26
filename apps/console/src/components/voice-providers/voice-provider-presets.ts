import type {
  ProviderConfigItem,
  VoiceServiceExtraConfig,
  VoiceServiceProtocol,
  VoiceServiceTemplate,
} from "../../lib/platform-api.ts"
import type { OfficeVoicePresetOption } from "../../office/office-api.ts"

export interface VoicePresetCardMeta {
  id: "volcengine" | "bailian" | "openai-compatible"
  title: string
  summary: string
  badge: string
  brandProvider: string
  voiceProtocol: VoiceServiceProtocol
  defaultBaseUrl: string
  defaultDisplayName: string
  modelHint: string
  consoleUrl: string
  defaults: VoiceServiceExtraConfig
  searchKeywords: string[]
}

/** Wave 1 三大国内语音服务快速接入预设卡（零硬编码色值，文案严格对齐 UI 规范）。 */
export const WAVE1_VOICE_SERVICE_PRESETS: ReadonlyArray<VoicePresetCardMeta> = [
  {
    id: "volcengine",
    title: "火山引擎 · 豆包语音",
    summary: "豆包语音识别与拟真播报",
    badge: "官方语音",
    brandProvider: "volcengine",
    voiceProtocol: "volcengine",
    defaultBaseUrl: "https://openspeech.bytedance.com",
    defaultDisplayName: "火山引擎 · 豆包语音",
    modelHint: "seed-tts-2.0 · bigasr",
    consoleUrl: "https://console.volcengine.com/speech/app",
    defaults: {
      ttsResourceId: "seed-tts-2.0",
      asrResourceId: "volc.bigasr.auc_turbo",
      defaultAsrModel: "bigmodel",
      defaultTtsModel: "doubao-seed-tts-2.0",
      defaultVoiceId: "zh_female_tianmeitaozi_uranus_bigtts",
    },
    searchKeywords: ["火山", "豆包", "volcengine", "doubao", "语音", "tts", "asr", "openspeech"],
  },
  {
    id: "bailian",
    title: "阿里云百炼 · 语音",
    summary: "通义千问语音识别与播报",
    badge: "官方语音",
    brandProvider: "qwen",
    voiceProtocol: "bailian",
    defaultBaseUrl: "https://dashscope.aliyuncs.com",
    defaultDisplayName: "阿里云百炼 · 语音",
    modelHint: "qwen3-asr-flash · qwen3-tts-flash",
    consoleUrl: "https://bailian.console.aliyun.com/",
    defaults: {
      defaultAsrModel: "qwen3-asr-flash",
      defaultTtsModel: "qwen3-tts-flash",
      defaultVoiceId: "Cherry",
    },
    searchKeywords: ["阿里", "百炼", "通义", "千问", "dashscope", "bailian", "qwen", "语音", "tts", "asr"],
  },
  {
    id: "openai-compatible",
    title: "硅基流动 / 兼容语音",
    summary: "硅基流动或自定义兼容语音接口",
    badge: "兼容语音",
    brandProvider: "siliconflow",
    voiceProtocol: "openai-compatible",
    defaultBaseUrl: "https://api.siliconflow.cn/v1",
    defaultDisplayName: "硅基流动语音",
    modelHint: "SenseVoice · CosyVoice2",
    consoleUrl: "https://cloud.siliconflow.cn/account/ak",
    defaults: {
      defaultAsrModel: "FunAudioLLM/SenseVoiceSmall",
      defaultTtsModel: "FunAudioLLM/CosyVoice2-0.5B",
      defaultVoiceId: "FunAudioLLM/CosyVoice2-0.5B:alex",
    },
    searchKeywords: [
      "硅基",
      "硅基流动",
      "siliconflow",
      "openai",
      "兼容",
      "中转",
      "whisper",
      "语音",
      "tts",
      "asr",
    ],
  },
]

export const SILICONFLOW_VOICE_QUICK_FILL = {
  displayName: "硅基流动语音",
  baseUrl: "https://api.siliconflow.cn/v1",
  defaultAsrModel: "FunAudioLLM/SenseVoiceSmall",
  defaultTtsModel: "FunAudioLLM/CosyVoice2-0.5B",
  defaultVoiceId: "FunAudioLLM/CosyVoice2-0.5B:alex",
} as const

export const BAILIAN_VOICE_REGIONS = [
  { id: "cn", label: "国内站", baseUrl: "https://dashscope.aliyuncs.com" },
  { id: "intl", label: "国际站", baseUrl: "https://dashscope-intl.aliyuncs.com" },
] as const

/** 按厂商协议分组的原生中文音色池（与后端 OFFICE_VOICE_PRESETS 对齐并做离线兜底）。 */
export const FALLBACK_VOICE_TIMBRES_BY_PROTOCOL: Record<
  VoiceServiceProtocol,
  ReadonlyArray<OfficeVoicePresetOption>
> = {
  volcengine: [
    {
      id: "zh_female_tianmeitaozi_uranus_bigtts",
      label: "甜美桃子",
      desc: "自然亲切女声",
      protocol: "volcengine",
    },
    {
      id: "zh_male_m191_uranus_bigtts",
      label: "云舟",
      desc: "沉稳播报男声",
      protocol: "volcengine",
    },
    {
      id: "zh_female_xiaohe_uranus_bigtts",
      label: "小何",
      desc: "清晰干练女声",
      protocol: "volcengine",
    },
  ],
  bailian: [
    { id: "Cherry", label: "知性女声", desc: "清晰自然", protocol: "bailian" },
    { id: "Ethan", label: "沉稳男声", desc: "专业干练", protocol: "bailian" },
    { id: "Serena", label: "温和女声", desc: "亲和从容", protocol: "bailian" },
  ],
  "openai-compatible": [
    { id: "alloy", label: "标准中性", desc: "平衡自然", protocol: "openai-compatible" },
    { id: "nova", label: "明亮女声", desc: "清晰流畅", protocol: "openai-compatible" },
    { id: "onyx", label: "沉稳男声", desc: "浑厚稳重", protocol: "openai-compatible" },
  ],
}

/** 判定某 Provider 是否属于独立「语音服务」分类。 */
export function isVoiceServiceProvider(
  provider?: Pick<ProviderConfigItem, "type" | "serviceCategory"> | null
): boolean {
  if (!provider) return false
  return provider.serviceCategory === "voice" || provider.type === "voice-service"
}

/** 清洗智能粘贴的 API Key / Access Key（去除首尾空白、换行、外层引号与误带的 Bearer 前缀）。 */
export function sanitizePastedSecret(raw: string): string {
  return raw
    .trim()
    .replace(/^["'`]+|["'`]+$/g, "")
    .trim()
    .replace(/^bearer\s+/i, "")
    .trim()
}

/** 按协议与后端预设模板合并默认参数，保证前后端零双份漂移。 */
export function resolveVoicePresetWithServerTemplate(
  preset: VoicePresetCardMeta,
  templates?: ReadonlyArray<VoiceServiceTemplate>
): VoicePresetCardMeta {
  if (!templates || templates.length === 0) return preset
  const matched =
    templates.find((t) => t.id === preset.id) ??
    templates.find(
      (t) =>
        t.voiceProtocol === preset.voiceProtocol &&
        (preset.id !== "openai-compatible" || t.id === "siliconflow")
    )
  if (!matched) return preset
  return {
    ...preset,
    defaultBaseUrl: matched.defaultBaseUrl || preset.defaultBaseUrl,
    defaults: {
      ...preset.defaults,
      ...matched.defaults,
    },
  }
}

/** 过滤当前 TTS 服务商对应的原生音色池，避免跨厂商音色串台。 */
export function resolveVoicePresetsForProtocol(
  protocol: VoiceServiceProtocol,
  serverPresets?: ReadonlyArray<OfficeVoicePresetOption>
): OfficeVoicePresetOption[] {
  const matchProtocol = (p: OfficeVoicePresetOption["protocol"]) => {
    if (protocol === "openai-compatible") {
      return p === "openai" || p === "openai-compatible"
    }
    return p === protocol
  }
  const fromServer = (serverPresets ?? []).filter((item) => matchProtocol(item.protocol))
  if (fromServer.length > 0) return [...fromServer]
  return [...FALLBACK_VOICE_TIMBRES_BY_PROTOCOL[protocol]]
}

/** 过滤国内语音预设卡（支持关键词搜索）。 */
export function filterVoiceServicePresets(
  presets: ReadonlyArray<VoicePresetCardMeta>,
  query: string
): VoicePresetCardMeta[] {
  const q = query.trim().toLowerCase()
  if (!q) return [...presets]
  return presets.filter(
    (p) =>
      p.title.toLowerCase().includes(q) ||
      p.summary.toLowerCase().includes(q) ||
      p.modelHint.toLowerCase().includes(q) ||
      p.searchKeywords.some((k) => k.toLowerCase().includes(q))
  )
}

export interface VoiceDraftState {
  displayName: string
  apiKey: string
  baseUrl: string
  appId: string
  ttsResourceId: string
  asrResourceId: string
  defaultAsrModel: string
  defaultTtsModel: string
  defaultVoiceId: string
}

/** 生成语音服务配置表单初始草稿（兼容新建预设与编辑已有服务）。 */
export function buildInitialVoiceDraft(
  preset: VoicePresetCardMeta,
  existing?: ProviderConfigItem | null
): VoiceDraftState {
  if (existing) {
    const vc = existing.voiceConfig ?? {}
    return {
      displayName: existing.displayName || preset.defaultDisplayName,
      apiKey: "",
      baseUrl: existing.baseUrl || preset.defaultBaseUrl,
      appId: vc.appId || "",
      ttsResourceId: vc.ttsResourceId || preset.defaults.ttsResourceId || "",
      asrResourceId: vc.asrResourceId || preset.defaults.asrResourceId || "",
      defaultAsrModel: vc.defaultAsrModel || preset.defaults.defaultAsrModel || "",
      defaultTtsModel: vc.defaultTtsModel || preset.defaults.defaultTtsModel || "",
      defaultVoiceId: vc.defaultVoiceId || preset.defaults.defaultVoiceId || "",
    }
  }
  return {
    displayName: preset.defaultDisplayName,
    apiKey: "",
    baseUrl: preset.defaultBaseUrl,
    appId: "",
    ttsResourceId: preset.defaults.ttsResourceId || "",
    asrResourceId: preset.defaults.asrResourceId || "",
    defaultAsrModel: preset.defaults.defaultAsrModel || "",
    defaultTtsModel: preset.defaults.defaultTtsModel || "",
    defaultVoiceId: preset.defaults.defaultVoiceId || "",
  }
}

/**
 * 组装语音服务保存/探针请求体：
 * 严格仅输出后端 PROVIDER_INPUT_FIELDS 白名单字段，不携带 URL 路径参数 id，避免编辑态 400。
 */
export function buildVoiceProviderPayload(params: {
  draft: VoiceDraftState
  preset: VoicePresetCardMeta
  existingProvider?: ProviderConfigItem | null
}): Record<string, unknown> {
  const { draft, preset, existingProvider } = params
  const voiceConfig: VoiceServiceExtraConfig = {
    ...(draft.appId.trim() ? { appId: draft.appId.trim() } : {}),
    ...(draft.ttsResourceId.trim() ? { ttsResourceId: draft.ttsResourceId.trim() } : {}),
    ...(draft.asrResourceId.trim() ? { asrResourceId: draft.asrResourceId.trim() } : {}),
    ...(draft.defaultAsrModel.trim() ? { defaultAsrModel: draft.defaultAsrModel.trim() } : {}),
    ...(draft.defaultTtsModel.trim() ? { defaultTtsModel: draft.defaultTtsModel.trim() } : {}),
    ...(draft.defaultVoiceId.trim() ? { defaultVoiceId: draft.defaultVoiceId.trim() } : {}),
  }
  const cleanKey = sanitizePastedSecret(draft.apiKey)
  return {
    type: "voice-service",
    voiceProtocol: preset.voiceProtocol,
    displayName: draft.displayName.trim() || preset.defaultDisplayName,
    baseUrl: draft.baseUrl.trim() || preset.defaultBaseUrl,
    ...(cleanKey ? { apiKey: cleanKey } : {}),
    voiceConfig,
    enabled: existingProvider ? existingProvider.enabled : true,
  }
}
