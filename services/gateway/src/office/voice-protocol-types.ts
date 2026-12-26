import type { VoiceServiceExtraConfig, VoiceServiceProtocol } from "../provider-config.js";

/** 解析后的统一语音调用目标（兼容独立 voice-service 与老对话 Provider）。 */
export interface VoiceResolvedTarget {
  providerId?: string;
  providerLabel: string;
  protocol: VoiceServiceProtocol;
  apiKey: string;
  endpoint?: string;
  voiceConfig?: VoiceServiceExtraConfig;
  voiceSecrets?: Record<string, string>;
  asrModel: string;
  ttsModel: string;
  voiceId: string;
  speed: number;
  asrLanguage: string;
  hotwords: string[];
}

export interface VoiceSynthesizeInput {
  target: VoiceResolvedTarget;
  spokenText: string;
  fetchFn: typeof fetch;
  assertSafeEndpoint: (url: string) => string;
  signal: AbortSignal;
}

export interface VoiceTranscribeShortInput {
  target: VoiceResolvedTarget;
  audioBuffer: Buffer;
  mimeType: string;
  format: string;
  fileName: string;
  isProbe?: boolean;
  fetchFn: typeof fetch;
  assertSafeEndpoint: (url: string) => string;
  signal: AbortSignal;
}

/** 统一语音协议适配器接口（为 Wave 2 讯飞/腾讯/MiniMax 预留插槽）。 */
export interface VoiceProtocolAdapter {
  readonly protocol: VoiceServiceProtocol;
  synthesizeTts(input: VoiceSynthesizeInput): Promise<{ data: Buffer; contentType: string }>;
  transcribeShort(
    input: VoiceTranscribeShortInput,
  ): Promise<{ transcript: string; language?: string; durationSec?: number }>;
}

export interface VoiceServiceTemplateField {
  key: "apiKey" | "baseUrl" | "appId" | "ttsResourceId" | "asrResourceId" | "defaultAsrModel" | "defaultTtsModel" | "defaultVoiceId";
  label: string;
  required: boolean;
  secret?: boolean;
  placeholder?: string;
  hint?: string;
}

export interface VoiceServiceTemplate {
  id: string;
  label: string;
  voiceProtocol: VoiceServiceProtocol;
  defaultBaseUrl: string;
  fields: readonly VoiceServiceTemplateField[];
  defaults: VoiceServiceExtraConfig;
  docHint: string;
}

/** 语音协议适配器注册表，集中调度各厂商 HTTP/流式语音实现。 */
export class VoiceProtocolRegistry {
  private readonly adapters = new Map<VoiceServiceProtocol, VoiceProtocolAdapter>();

  register(adapter: VoiceProtocolAdapter): void {
    this.adapters.set(adapter.protocol, adapter);
  }

  get(protocol: VoiceServiceProtocol): VoiceProtocolAdapter {
    const adapter = this.adapters.get(protocol);
    if (!adapter) {
      throw new Error(`unsupported_voice_protocol:${protocol}`);
    }
    return adapter;
  }

  has(protocol: VoiceServiceProtocol): boolean {
    return this.adapters.has(protocol);
  }

  listProtocols(): VoiceServiceProtocol[] {
    return [...this.adapters.keys()];
  }
}

export const defaultVoiceProtocolRegistry = new VoiceProtocolRegistry();

/** 面向前端 Providers「语音服务」页的一键预设模板清单（零双份硬编码）。 */
export const VOICE_SERVICE_TEMPLATES: readonly VoiceServiceTemplate[] = [
  {
    id: "volcengine",
    label: "火山引擎 · 豆包语音",
    voiceProtocol: "volcengine",
    defaultBaseUrl: "https://openspeech.bytedance.com",
    fields: [
      { key: "apiKey", label: "API Key / Access Key", required: true, secret: true, placeholder: "填写火山语音 API Key 或 Access Key" },
      { key: "appId", label: "AppID（可选）", required: false, placeholder: "经典凭据模式必填，新版单 Key 可留空" },
      { key: "ttsResourceId", label: "TTS Resource ID", required: false, placeholder: "seed-tts-2.0" },
      { key: "asrResourceId", label: "ASR Resource ID", required: false, placeholder: "volc.bigasr.auc_turbo" },
      { key: "defaultVoiceId", label: "默认音色 ID", required: false, placeholder: "zh_female_tianmeitaozi_uranus_bigtts" },
      { key: "baseUrl", label: "服务地址（可选）", required: false, placeholder: "https://openspeech.bytedance.com" },
    ],
    defaults: {
      ttsResourceId: "seed-tts-2.0",
      asrResourceId: "volc.bigasr.auc_turbo",
      defaultAsrModel: "bigmodel",
      defaultTtsModel: "doubao-seed-tts-2.0",
      defaultVoiceId: "zh_female_tianmeitaozi_uranus_bigtts",
    },
    docHint: "在火山引擎豆包语音控制台开通大模型语音合成（seed-tts-2.0）与极速版语音识别（volc.bigasr.auc_turbo）后获取凭据。",
  },
  {
    id: "bailian",
    label: "阿里云百炼 · DashScope 语音",
    voiceProtocol: "bailian",
    defaultBaseUrl: "https://dashscope.aliyuncs.com",
    fields: [
      { key: "apiKey", label: "API Key", required: true, secret: true, placeholder: "sk-..." },
      { key: "defaultAsrModel", label: "默认识别模型", required: false, placeholder: "qwen3-asr-flash" },
      { key: "defaultTtsModel", label: "默认播报模型", required: false, placeholder: "qwen3-tts-flash" },
      { key: "defaultVoiceId", label: "默认音色 ID", required: false, placeholder: "Cherry" },
      { key: "baseUrl", label: "服务地址（可选）", required: false, placeholder: "https://dashscope.aliyuncs.com" },
    ],
    defaults: {
      defaultAsrModel: "qwen3-asr-flash",
      defaultTtsModel: "qwen3-tts-flash",
      defaultVoiceId: "Cherry",
    },
    docHint: "使用阿里云百炼 DashScope API Key，HTTP 通道默认使用 qwen3-asr-flash 与 qwen3-tts-flash。",
  },
  {
    id: "siliconflow",
    label: "硅基流动 · 语音服务",
    voiceProtocol: "openai-compatible",
    defaultBaseUrl: "https://api.siliconflow.cn/v1",
    fields: [
      { key: "apiKey", label: "API Key", required: true, secret: true, placeholder: "sk-..." },
      { key: "defaultAsrModel", label: "默认识别模型", required: false, placeholder: "FunAudioLLM/SenseVoiceSmall" },
      { key: "defaultTtsModel", label: "默认播报模型", required: false, placeholder: "FunAudioLLM/CosyVoice2-0.5B" },
      { key: "defaultVoiceId", label: "默认音色 ID（支持自定义复刻音色）", required: false, placeholder: "FunAudioLLM/CosyVoice2-0.5B:alex" },
      { key: "baseUrl", label: "服务地址", required: false, placeholder: "https://api.siliconflow.cn/v1" },
    ],
    defaults: {
      defaultAsrModel: "FunAudioLLM/SenseVoiceSmall",
      defaultTtsModel: "FunAudioLLM/CosyVoice2-0.5B",
      defaultVoiceId: "FunAudioLLM/CosyVoice2-0.5B:alex",
    },
    docHint: "兼容 OpenAI 音频协议，支持直接填写官方音色或硅基流动自定义复刻音色 URI。",
  },
  {
    id: "openai-compatible",
    label: "OpenAI 兼容语音服务",
    voiceProtocol: "openai-compatible",
    defaultBaseUrl: "https://api.openai.com/v1",
    fields: [
      { key: "apiKey", label: "API Key", required: true, secret: true, placeholder: "sk-..." },
      { key: "baseUrl", label: "服务地址", required: true, placeholder: "https://api.openai.com/v1" },
      { key: "defaultAsrModel", label: "默认识别模型", required: false, placeholder: "whisper-1" },
      { key: "defaultTtsModel", label: "默认播报模型", required: false, placeholder: "tts-1" },
      { key: "defaultVoiceId", label: "默认音色 ID", required: false, placeholder: "alloy" },
    ],
    defaults: {
      defaultAsrModel: "whisper-1",
      defaultTtsModel: "tts-1",
      defaultVoiceId: "alloy",
    },
    docHint: "适用于任意支持 /audio/speech 与 /audio/transcriptions 的兼容服务或自建代理。",
  },
];
