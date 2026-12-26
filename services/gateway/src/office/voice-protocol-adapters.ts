import path from "node:path";
import type { StoredProviderConfig, VoiceServiceExtraConfig, VoiceServiceProtocol } from "../provider-config.js";
import {
  OFFICE_DEFAULT_ASR_MODEL,
  OFFICE_DEFAULT_OPENAI_ASR_MODEL,
  OFFICE_DEFAULT_OPENAI_TTS_MODEL,
  OFFICE_DEFAULT_OPENAI_VOICE_ID,
  OFFICE_DEFAULT_TTS_MODEL,
  OFFICE_DEFAULT_VOICE_ID,
  OfficeActionError,
  resolveVoiceProtocol,
  type OfficeVoicePresetOption,
  type OfficeVoiceReadinessView,
} from "./office-types.js";
import {
  createVolcengineVoiceAdapter,
  VOLCENGINE_DEFAULT_VOICE_ID,
} from "./voice-adapters/volcengine-voice-adapter.js";
import {
  defaultVoiceProtocolRegistry,
  type VoiceProtocolAdapter,
} from "./voice-protocol-types.js";

/** 精选中文音色清单（按协议分组，支持火山豆包 / 百炼 / OpenAI 兼容）。 */
export const OFFICE_VOICE_PRESETS: readonly OfficeVoicePresetOption[] = [
  { id: "zh_female_tianmeitaozi_uranus_bigtts", label: "甜美桃子 · 女声", desc: "豆包自然甜美女声，适合日常播报", protocol: "volcengine" },
  { id: "zh_male_m191_uranus_bigtts", label: "云舟 · 男声", desc: "豆包沉稳专业男声，适合正式汇报", protocol: "volcengine" },
  { id: "zh_female_xiaohe_uranus_bigtts", label: "小何 · 女声", desc: "豆包清晰自然女声，适合长文朗读", protocol: "volcengine" },
  { id: "Cherry", label: "温暖自然女声", desc: "适合日常简报与办公助手播报", protocol: "bailian" },
  { id: "Ethan", label: "沉稳专业男声", desc: "适合正式汇报与数据总结", protocol: "bailian" },
  { id: "Serena", label: "清晰知性女声", desc: "吐字利落，适合长文朗读", protocol: "bailian" },
  { id: "alloy", label: "中性清晰", desc: "通用清晰音色，适合多语种播报", protocol: "openai" },
  { id: "nova", label: "明亮女声", desc: "轻快自然，适合晨报与提醒", protocol: "openai" },
  { id: "onyx", label: "沉稳男声", desc: "低沉稳重，适合正式纪要", protocol: "openai" },
];

const TEXT_ONLY_HOST_PATTERNS = [
  "anthropic.com",
  "api.deepseek.com",
  "api.moonshot.cn",
  "api.moonshot.ai",
  "api.minimax.chat",
  "open.bigmodel.cn",
  "api.cohere.ai",
  "api.mistral.ai",
];

const LEGACY_WS_ONLY_ASR_MODELS = new Set(["paraformer-realtime-v2", "paraformer-realtime-v1", "paraformer-v2"]);
const LEGACY_WS_ONLY_TTS_MODELS = new Set(["cosyvoice-v2", "cosyvoice-v1"]);
const LEGACY_BAILIAN_VOICES = new Set(["longxiaochun", "longwan", "longcheng", "longhua"]);

const ALLOWED_AUDIO_FORMATS = new Map<string, { ext: string; mime: string }>([
  ["wav", { ext: "wav", mime: "audio/wav" }],
  ["mp3", { ext: "mp3", mime: "audio/mpeg" }],
  ["mpeg", { ext: "mp3", mime: "audio/mpeg" }],
  ["m4a", { ext: "m4a", mime: "audio/mp4" }],
  ["mp4", { ext: "m4a", mime: "audio/mp4" }],
  ["ogg", { ext: "ogg", mime: "audio/ogg" }],
  ["webm", { ext: "webm", mime: "audio/webm" }],
  ["flac", { ext: "flac", mime: "audio/flac" }],
]);

/** 判断已配置模型源是否支持语音能力（专属 voice-service 优先放行，过滤已知纯文本厂商）。 */
export function isVoiceCapableProvider(provider: StoredProviderConfig | undefined): boolean {
  if (!provider || provider.enabled === false) return false;
  if (typeof provider.apiKey !== "string" || !provider.apiKey.trim()) return false;
  if (provider.type === "voice-service") {
    return Boolean(provider.baseUrl?.trim());
  }
  if (
    provider.type === "claude-code"
    || provider.type === "deepseek-harness"
    || ("protocol" in provider && (provider as { protocol?: string }).protocol === "anthropic")
  ) {
    return false;
  }
  const host = (() => {
    if (!provider.baseUrl) return "";
    try {
      return new URL(provider.baseUrl).hostname.toLowerCase();
    } catch {
      return provider.baseUrl.toLowerCase();
    }
  })();
  if (host && TEXT_ONLY_HOST_PATTERNS.some((p) => host === p || host.endsWith(`.${p}`))) {
    return false;
  }
  return true;
}

/** 统一解析 Provider 对应的语音协议族（专属 voice-service 读 voiceProtocol，老对话源按 baseUrl 推断）。 */
export function resolveProviderVoiceProtocol(provider: StoredProviderConfig): VoiceServiceProtocol {
  if (provider.type === "voice-service") {
    return provider.voiceProtocol;
  }
  return resolveVoiceProtocol(provider.baseUrl) === "bailian" ? "bailian" : "openai-compatible";
}

/** 从所有已启用模型源中推荐最优语音服务商（专属 voice-service 优先，其次百炼，最后 OpenAI 兼容）。 */
export function recommendVoiceProvider(
  providers: readonly StoredProviderConfig[],
): { provider: StoredProviderConfig; protocol: VoiceServiceProtocol } | undefined {
  const usable = providers.filter(isVoiceCapableProvider);
  if (usable.length === 0) return undefined;
  const dedicatedVoice = usable.find((p) => p.type === "voice-service");
  if (dedicatedVoice && dedicatedVoice.type === "voice-service") {
    return { provider: dedicatedVoice, protocol: dedicatedVoice.voiceProtocol };
  }
  const bailian = usable.find((p) => resolveVoiceProtocol(p.baseUrl) === "bailian");
  if (bailian) return { provider: bailian, protocol: "bailian" };
  return { provider: usable[0]!, protocol: "openai-compatible" };
}

/** 按协议返回默认真实可用模型与音色（优先采用 voiceConfig 中的用户默认值）。 */
export function getRecommendedVoiceDefaults(
  protocol: VoiceServiceProtocol | "openai",
  voiceConfig?: VoiceServiceExtraConfig,
): {
  asrModel: string;
  ttsModel: string;
  voiceId: string;
} {
  if (protocol === "volcengine") {
    return {
      asrModel: voiceConfig?.defaultAsrModel?.trim() || "bigmodel",
      ttsModel: voiceConfig?.defaultTtsModel?.trim() || "doubao-seed-tts-2.0",
      voiceId: voiceConfig?.defaultVoiceId?.trim() || VOLCENGINE_DEFAULT_VOICE_ID,
    };
  }
  if (protocol === "bailian") {
    return {
      asrModel: voiceConfig?.defaultAsrModel?.trim() || OFFICE_DEFAULT_ASR_MODEL,
      ttsModel: voiceConfig?.defaultTtsModel?.trim() || OFFICE_DEFAULT_TTS_MODEL,
      voiceId: voiceConfig?.defaultVoiceId?.trim() || OFFICE_DEFAULT_VOICE_ID,
    };
  }
  return {
    asrModel: voiceConfig?.defaultAsrModel?.trim() || OFFICE_DEFAULT_OPENAI_ASR_MODEL,
    ttsModel: voiceConfig?.defaultTtsModel?.trim() || OFFICE_DEFAULT_OPENAI_TTS_MODEL,
    voiceId: voiceConfig?.defaultVoiceId?.trim() || OFFICE_DEFAULT_OPENAI_VOICE_ID,
  };
}

/** 构造分项语音就绪态视图，杜绝说完话才报错或混淆 ASR/TTS 状态。 */
export function buildVoiceReadinessView(input: {
  asrReady: boolean;
  ttsReady: boolean;
  asrHasBinding: boolean;
  ttsHasBinding: boolean;
  providers: readonly StoredProviderConfig[];
}): OfficeVoiceReadinessView {
  const rec = recommendVoiceProvider(input.providers);
  const asrReason = input.asrReady
    ? undefined
    : input.asrHasBinding
      ? "当前绑定的语音识别模型服务已停用或缺少密钥。"
      : rec
        ? `尚未开启语音输入，可基于「${rec.provider.displayName}」一键开启。`
        : "尚未配置支持语音的模型服务，请先在「模型与服务」中添加。";
  const ttsReason = input.ttsReady
    ? undefined
    : input.ttsHasBinding
      ? "当前绑定的语音播报模型服务已停用或缺少密钥。"
      : rec
        ? `尚未开启语音播报，可基于「${rec.provider.displayName}」一键开启。`
        : "尚未配置支持语音的模型服务，请先在「模型与服务」中添加。";

  return {
    asrReady: input.asrReady,
    ttsReady: input.ttsReady,
    ...(asrReason ? { asrReason } : {}),
    ...(ttsReason ? { ttsReason } : {}),
    canAutoSetup: Boolean(rec),
    ...(rec
      ? {
          recommendedProviderId: rec.provider.id,
          recommendedProviderLabel: rec.provider.displayName,
          recommendedProtocol: rec.protocol,
        }
      : {}),
  };
}

/** 规范化百炼 ASR/TTS 模型与音色：将已废弃的 WebSocket 专用旧默认值无缝升级为真实 HTTP 模型。 */
export function normalizeBailianAsrModel(model: string): string {
  const m = model.trim();
  if (!m || LEGACY_WS_ONLY_ASR_MODELS.has(m.toLowerCase())) return OFFICE_DEFAULT_ASR_MODEL;
  return m;
}

export function normalizeBailianTtsModel(model: string): string {
  const m = model.trim();
  if (!m || LEGACY_WS_ONLY_TTS_MODELS.has(m.toLowerCase())) return OFFICE_DEFAULT_TTS_MODEL;
  return m;
}

export function normalizeBailianVoiceId(voiceId: string): string {
  const v = voiceId.trim();
  if (!v || LEGACY_BAILIAN_VOICES.has(v.toLowerCase())) return OFFICE_DEFAULT_VOICE_ID;
  return v;
}

/** 从绑定 Provider 的 baseUrl 推导百炼 origin 与 compatible-mode 基址，兼容国际站与自建反代。 */
export function resolveBailianOrigin(endpoint?: string): string {
  const trimmed = (endpoint ?? "").trim();
  if (!trimmed) return "https://dashscope.aliyuncs.com";
  try {
    return new URL(trimmed).origin;
  } catch {
    return "https://dashscope.aliyuncs.com";
  }
}

export function resolveBailianCompatibleBase(endpoint?: string): string {
  const trimmed = (endpoint ?? "").trim().replace(/\/+$/, "");
  if (!trimmed) return "https://dashscope.aliyuncs.com/compatible-mode/v1";
  if (/\/compatible-mode\/v1$/i.test(trimmed)) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.pathname && parsed.pathname !== "/") {
      return trimmed;
    }
    return `${parsed.origin}/compatible-mode/v1`;
  } catch {
    return "https://dashscope.aliyuncs.com/compatible-mode/v1";
  }
}

export function resolveOpenAiApiBase(endpoint?: string): string {
  const trimmed = (endpoint ?? "").trim().replace(/\/+$/, "");
  if (!trimmed) return "https://api.openai.com/v1";
  return trimmed;
}

/** 按文件头魔数识别真实音频格式。 */
export function sniffAudioFormatFromBytes(buf: Buffer): { ext: string; mime: string } | undefined {
  if (buf.byteLength < 12) return undefined;
  // WAV: RIFF....WAVE
  if (
    buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46
    && buf[8] === 0x57 && buf[9] === 0x41 && buf[10] === 0x56 && buf[11] === 0x45
  ) {
    return { ext: "wav", mime: "audio/wav" };
  }
  // MP3: ID3 tag or MPEG frame sync
  if (
    (buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33)
    || (buf[0] === 0xff && (buf[1]! & 0xe0) === 0xe0)
  ) {
    return { ext: "mp3", mime: "audio/mpeg" };
  }
  // FLAC: fLaC
  if (buf[0] === 0x66 && buf[1] === 0x4c && buf[2] === 0x61 && buf[3] === 0x43) {
    return { ext: "flac", mime: "audio/flac" };
  }
  // OGG: OggS
  if (buf[0] === 0x4f && buf[1] === 0x67 && buf[2] === 0x67 && buf[3] === 0x53) {
    return { ext: "ogg", mime: "audio/ogg" };
  }
  // WebM / Matroska: 0x1A 0x45 0xDF 0xA3
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
    return { ext: "webm", mime: "audio/webm" };
  }
  // MP4 / M4A: ....ftyp
  if (buf[4] === 0x66 && buf[5] === 0x74 && buf[6] === 0x79 && buf[7] === 0x70) {
    return { ext: "m4a", mime: "audio/mp4" };
  }
  return undefined;
}

/** 标准化输入音频的 MIME、格式与文件名（剥离 ;codecs=... 参数，校验支持格式）。 */
export function normalizeVoiceAudioInput(
  audioBuffer: Buffer,
  rawMimeType?: string,
  rawFileName?: string,
): { mimeType: string; format: string; fileName: string } {
  const sniffed = sniffAudioFormatFromBytes(audioBuffer);
  if (sniffed) {
    const baseName = path.basename((rawFileName?.trim() || `recording.${sniffed.ext}`).replace(/\\/g, "/"));
    const stem = baseName.replace(/\.[^.]+$/, "") || "recording";
    return { mimeType: sniffed.mime, format: sniffed.ext, fileName: `${stem}.${sniffed.ext}` };
  }

  const cleanMime = (rawMimeType ?? "").split(";")[0]!.trim().toLowerCase();
  const extFromName = path.extname(rawFileName ?? "").replace(/^\./, "").toLowerCase();
  const mimeSub = cleanMime.startsWith("audio/") ? cleanMime.slice(6).replace(/^x-/, "") : "";

  const matched = ALLOWED_AUDIO_FORMATS.get(extFromName)
    ?? ALLOWED_AUDIO_FORMATS.get(mimeSub)
    ?? (cleanMime === "video/webm" ? ALLOWED_AUDIO_FORMATS.get("webm") : undefined);

  if (!matched) {
    throw new OfficeActionError({
      statusCode: 400,
      errorCode: "VOICE_UNSUPPORTED_AUDIO_FORMAT",
      userMessage: "仅支持 WAV、MP3、M4A、OGG、WebM 或 FLAC 格式的音频文件。",
      retryable: false,
    });
  }

  const baseName = path.basename((rawFileName?.trim() || `recording.${matched.ext}`).replace(/\\/g, "/"));
  const stem = baseName.replace(/\.[^.]+$/, "") || "recording";
  return { mimeType: matched.mime, format: matched.ext, fileName: `${stem}.${matched.ext}` };
}

/** 严检 TTS 响应字节是否为真实音频，杜绝把 JSON/HTML 错误响应写入音频缓存。 */
export function assertValidAudioBytes(buf: Buffer, contentType?: string | null): string {
  const ct = (contentType ?? "").split(";")[0]!.trim().toLowerCase();
  if (ct.includes("json") || ct.includes("text/") || ct.includes("html")) {
    throw new OfficeActionError({
      statusCode: 502,
      errorCode: "VOICE_INVALID_AUDIO_PAYLOAD",
      userMessage: "语音播报服务返回了异常文本响应，请检查所选模型源与播报模型是否匹配。",
      retryable: true,
    });
  }
  if (buf.byteLength < 64) {
    throw new OfficeActionError({
      statusCode: 502,
      errorCode: "VOICE_INVALID_AUDIO_PAYLOAD",
      userMessage: "语音播报返回内容不完整，请稍后重试。",
      retryable: true,
    });
  }
  // 检测 JSON / HTML 文本误当音频返回
  const headText = buf.subarray(0, 32).toString("utf8").trimStart();
  if (headText.startsWith("{") || headText.startsWith("[") || headText.startsWith("<")) {
    throw new OfficeActionError({
      statusCode: 502,
      errorCode: "VOICE_INVALID_AUDIO_PAYLOAD",
      userMessage: "语音播报服务返回了非音频数据，请确认已选用支持语音合成的模型。",
      retryable: true,
    });
  }
  const sniffed = sniffAudioFormatFromBytes(buf);
  if (sniffed) return sniffed.mime;
  if (ct.startsWith("audio/")) return ct;
  throw new OfficeActionError({
    statusCode: 502,
    errorCode: "VOICE_INVALID_AUDIO_PAYLOAD",
    userMessage: "无法识别语音服务返回的音频格式，请检查模型源配置。",
    retryable: true,
  });
}

/** 生成 0.3 秒合法 16kHz / 16-bit / 单声道静音 WAV 探针，用于真实校验 ASR 接口可用性。 */
export function buildSilentProbeWavBuffer(durationMs = 300): Buffer {
  const sampleRate = 16_000;
  const numChannels = 1;
  const bitsPerSample = 16;
  const numSamples = Math.max(160, Math.round((sampleRate * durationMs) / 1000));
  const dataSize = numSamples * numChannels * (bitsPerSample / 8);
  const buf = Buffer.alloc(44 + dataSize);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write("WAVE", 8, "ascii");
  buf.write("fmt ", 12, "ascii");
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(numChannels, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * numChannels * (bitsPerSample / 8), 28);
  buf.writeUInt16LE(numChannels * (bitsPerSample / 8), 32);
  buf.writeUInt16LE(bitsPerSample, 34);
  buf.write("data", 36, "ascii");
  buf.writeUInt32LE(dataSize, 40);
  return buf;
}

/** 通过百炼 HTTP 兼容接口（qwen3-asr-flash）执行同步短语音识别并透传专属热词。 */
export async function executeBailianHttpAsr(input: {
  audioBuffer: Buffer;
  mimeType: string;
  format: string;
  asrModel: string;
  language: string;
  hotwords: readonly string[];
  apiKey: string;
  endpoint?: string;
  fetchFn: typeof fetch;
  assertSafeEndpoint: (url: string) => string;
  signal: AbortSignal;
}): Promise<{ transcript: string; language?: string }> {
  const url = `${input.assertSafeEndpoint(resolveBailianCompatibleBase(input.endpoint))}/chat/completions`;
  const effectiveModel = normalizeBailianAsrModel(input.asrModel);
  const b64 = input.audioBuffer.toString("base64");
  const hotwordList = input.hotwords.slice(0, 30).filter(Boolean);
  const messages: Array<Record<string, unknown>> = [];
  if (hotwordList.length > 0) {
    messages.push({
      role: "system",
      content: [{ type: "text", text: `请准确转写语音内容，优先匹配以下专有名词：${hotwordList.join("、")}` }],
    });
  }
  messages.push({
    role: "user",
    content: [
      {
        type: "input_audio",
        input_audio: {
          data: `data:${input.mimeType};base64,${b64}`,
          format: input.format,
        },
      },
    ],
  });

  const body: Record<string, unknown> = {
    model: effectiveModel,
    messages,
    stream: false,
    extra_body: {
      asr_options: {
        enable_itn: true,
        ...(input.language && input.language !== "auto" ? { language: input.language.split("-")[0]! } : {}),
      },
    },
  };

  const resp = await input.fetchFn(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${input.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    redirect: "error",
    signal: input.signal,
  });
  if (!resp.ok) {
    const err = new Error(`bailian_asr_http_${resp.status}`) as Error & { status: number };
    err.status = resp.status;
    throw err;
  }
  const payload = (await resp.json()) as {
    choices?: Array<{ message?: { content?: unknown } }>;
    error?: { message?: string };
  };
  if (payload.error?.message) {
    throw new Error(`bailian_asr_error:${payload.error.message}`);
  }
  const rawContent = payload.choices?.[0]?.message?.content;
  let text = "";
  if (typeof rawContent === "string") {
    text = rawContent;
  } else if (Array.isArray(rawContent)) {
    text = rawContent
      .map((part) => (part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string"
        ? (part as { text: string }).text
        : ""))
      .join("");
  }
  return { transcript: text.trim() };
}

/** 通过 OpenAI 兼容接口（/audio/transcriptions）执行短语音识别并透传热词 prompt。 */
export async function executeOpenAiHttpAsr(input: {
  audioBuffer: Buffer;
  mimeType: string;
  fileName: string;
  asrModel: string;
  language: string;
  hotwords: readonly string[];
  apiKey: string;
  endpoint?: string;
  fetchFn: typeof fetch;
  assertSafeEndpoint: (url: string) => string;
  signal: AbortSignal;
}): Promise<{ transcript: string; language?: string; durationSec?: number }> {
  const url = `${input.assertSafeEndpoint(resolveOpenAiApiBase(input.endpoint))}/audio/transcriptions`;
  const form = new FormData();
  form.append("model", input.asrModel || OFFICE_DEFAULT_OPENAI_ASR_MODEL);
  if (input.language && input.language !== "auto") {
    form.append("language", input.language.split("-")[0]!);
  }
  const hotwordPrompt = input.hotwords.slice(0, 30).filter(Boolean).join("、");
  if (hotwordPrompt) {
    form.append("prompt", hotwordPrompt);
  }
  form.append("file", new Blob([new Uint8Array(input.audioBuffer)], { type: input.mimeType }), input.fileName);

  const resp = await input.fetchFn(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${input.apiKey}` },
    body: form,
    redirect: "error",
    signal: input.signal,
  });
  if (!resp.ok) {
    const err = new Error(`asr_http_${resp.status}`) as Error & { status: number };
    err.status = resp.status;
    throw err;
  }
  const payload = (await resp.json()) as {
    text?: unknown;
    transcript?: unknown;
    language?: unknown;
    duration?: unknown;
  };
  const text = typeof payload.text === "string"
    ? payload.text
    : typeof payload.transcript === "string"
      ? payload.transcript
      : "";
  return {
    transcript: text.trim(),
    ...(typeof payload.language === "string" ? { language: payload.language } : {}),
    ...(typeof payload.duration === "number" && Number.isFinite(payload.duration) ? { durationSec: payload.duration } : {}),
  };
}

/** 通过百炼 HTTP 同步接口（qwen3-tts-flash）合成音频，严格解析 JSON 中的 base64/url 并校验真实音频字节头。 */
export async function executeBailianHttpTts(input: {
  spokenText: string;
  ttsModel: string;
  voiceId: string;
  apiKey: string;
  endpoint?: string;
  fetchFn: typeof fetch;
  assertSafeEndpoint: (url: string) => string;
  signal: AbortSignal;
}): Promise<{ data: Buffer; contentType: string }> {
  const origin = resolveBailianOrigin(input.endpoint);
  const url = `${input.assertSafeEndpoint(origin)}/api/v1/services/aigc/multimodal-generation/generation`;
  const body = {
    model: normalizeBailianTtsModel(input.ttsModel),
    input: {
      text: input.spokenText,
      voice: normalizeBailianVoiceId(input.voiceId),
    },
  };

  const resp = await input.fetchFn(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${input.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    redirect: "error",
    signal: input.signal,
  });
  if (!resp.ok) {
    const err = new Error(`bailian_tts_http_${resp.status}`) as Error & { status: number };
    err.status = resp.status;
    throw err;
  }

  const respCt = (resp.headers?.get?.("content-type") ?? "").toLowerCase();
  if (respCt.startsWith("audio/")) {
    const directBuf = Buffer.from(await resp.arrayBuffer());
    const validMime = assertValidAudioBytes(directBuf, respCt);
    return { data: directBuf, contentType: validMime };
  }

  const payload = (await resp.json()) as {
    code?: string;
    message?: string;
    output?: { audio?: { data?: string; url?: string } };
  };
  const audioData = payload.output?.audio?.data;
  if (typeof audioData === "string" && audioData.trim()) {
    const decoded = Buffer.from(audioData.trim(), "base64");
    const validMime = assertValidAudioBytes(decoded);
    return { data: decoded, contentType: validMime };
  }
  const audioUrl = payload.output?.audio?.url;
  if (typeof audioUrl === "string" && audioUrl.trim()) {
    const safeAudioUrl = input.assertSafeEndpoint(audioUrl.trim());
    const dlResp = await input.fetchFn(safeAudioUrl, {
      method: "GET",
      redirect: "error",
      signal: input.signal,
    });
    if (!dlResp.ok) {
      const err = new Error(`bailian_tts_download_http_${dlResp.status}`) as Error & { status: number };
      err.status = dlResp.status;
      throw err;
    }
    const audioBuf = Buffer.from(await dlResp.arrayBuffer());
    const validMime = assertValidAudioBytes(audioBuf, dlResp.headers?.get?.("content-type"));
    return { data: audioBuf, contentType: validMime };
  }

  throw new OfficeActionError({
    statusCode: 502,
    errorCode: "VOICE_INVALID_AUDIO_PAYLOAD",
    userMessage: "语音播报服务未返回有效音频数据，请确认所选播报模型支持语音合成。",
    retryable: true,
  });
}

/** 通过 OpenAI 兼容接口（/audio/speech）合成音频并校验真实音频字节头。 */
export async function executeOpenAiHttpTts(input: {
  spokenText: string;
  ttsModel: string;
  voiceId: string;
  speed: number;
  apiKey: string;
  endpoint?: string;
  fetchFn: typeof fetch;
  assertSafeEndpoint: (url: string) => string;
  signal: AbortSignal;
}): Promise<{ data: Buffer; contentType: string }> {
  const url = `${input.assertSafeEndpoint(resolveOpenAiApiBase(input.endpoint))}/audio/speech`;
  const resp = await input.fetchFn(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${input.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: input.ttsModel || OFFICE_DEFAULT_OPENAI_TTS_MODEL,
      voice: input.voiceId || OFFICE_DEFAULT_OPENAI_VOICE_ID,
      input: input.spokenText,
      speed: input.speed,
      response_format: "mp3",
    }),
    redirect: "error",
    signal: input.signal,
  });
  if (!resp.ok) {
    const err = new Error(`tts_http_${resp.status}`) as Error & { status: number };
    err.status = resp.status;
    throw err;
  }
  const audioBuf = Buffer.from(await resp.arrayBuffer());
  const validMime = assertValidAudioBytes(audioBuf, resp.headers?.get?.("content-type"));
  return { data: audioBuf, contentType: validMime };
}

/**
 * 真实轻量口语洗稿器（受调用方 3.5s AbortSignal 超时护栏保护）：
 * 利用已启用模型源的 chat/completions 去除口头禅、补全标点并按专属词表纠偏。
 */
export async function polishTranscriptViaProvider(input: {
  rawTranscript: string;
  hotwords: readonly string[];
  provider: StoredProviderConfig;
  signal: AbortSignal;
  assertSafeEndpoint: (url: string) => string;
  fetchImpl?: typeof fetch;
}): Promise<string> {
  const apiKey = (input.provider.apiKey ?? "").trim();
  if (!apiKey) return "";
  const protocol = resolveVoiceProtocol(input.provider.baseUrl);
  const base = protocol === "bailian"
    ? resolveBailianCompatibleBase(input.provider.baseUrl)
    : resolveOpenAiApiBase(input.provider.baseUrl);
  const url = `${input.assertSafeEndpoint(base)}/chat/completions`;
  const model = (input.provider.defaultModel || input.provider.models?.[0] || "qwen-turbo").trim();
  const hotwordHint = input.hotwords.length > 0
    ? `请优先纠正并保留以下专属词表：${input.hotwords.slice(0, 30).join("、")}。`
    : "";

  const fetchFn = input.fetchImpl ?? globalThis.fetch;
  const resp = await fetchFn(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      temperature: 0.1,
      max_tokens: 512,
      messages: [
        {
          role: "system",
          content: `你是办公语音文字整理助手。请去除口语赘词（如“嗯、啊、那个、就是说”）、修正明显同音错字并补全恰当标点，严格保持原意，不要扩写或回答问题，只输出整理后的纯文本。${hotwordHint}`,
        },
        { role: "user", content: input.rawTranscript.slice(0, 2000) },
      ],
    }),
    redirect: "error",
    signal: input.signal,
  });
  if (!resp.ok) return "";
  const payload = (await resp.json()) as { choices?: Array<{ message?: { content?: unknown } }> };
  const content = payload.choices?.[0]?.message?.content;
  return typeof content === "string" ? content.trim() : "";
}

/** 阿里云百炼 HTTP 语音协议适配器。 */
export const bailianVoiceAdapter: VoiceProtocolAdapter = {
  protocol: "bailian",
  synthesizeTts({ target, spokenText, fetchFn, assertSafeEndpoint, signal }) {
    return executeBailianHttpTts({
      spokenText,
      ttsModel: target.ttsModel,
      voiceId: target.voiceId,
      apiKey: target.apiKey,
      endpoint: target.endpoint,
      fetchFn,
      assertSafeEndpoint,
      signal,
    });
  },
  transcribeShort({ target, audioBuffer, mimeType, format, fetchFn, assertSafeEndpoint, signal }) {
    return executeBailianHttpAsr({
      audioBuffer,
      mimeType,
      format,
      asrModel: target.asrModel,
      language: target.asrLanguage,
      hotwords: target.hotwords,
      apiKey: target.apiKey,
      endpoint: target.endpoint,
      fetchFn,
      assertSafeEndpoint,
      signal,
    });
  },
};

/** OpenAI 兼容（含硅基流动）HTTP 语音协议适配器，透传任意自定义音色 ID。 */
export const openAiVoiceAdapter: VoiceProtocolAdapter = {
  protocol: "openai-compatible",
  synthesizeTts({ target, spokenText, fetchFn, assertSafeEndpoint, signal }) {
    return executeOpenAiHttpTts({
      spokenText,
      ttsModel: target.ttsModel,
      voiceId: target.voiceId,
      speed: target.speed,
      apiKey: target.apiKey,
      endpoint: target.endpoint,
      fetchFn,
      assertSafeEndpoint,
      signal,
    });
  },
  transcribeShort({ target, audioBuffer, mimeType, fileName, fetchFn, assertSafeEndpoint, signal }) {
    return executeOpenAiHttpAsr({
      audioBuffer,
      mimeType,
      fileName,
      asrModel: target.asrModel,
      language: target.asrLanguage,
      hotwords: target.hotwords,
      apiKey: target.apiKey,
      endpoint: target.endpoint,
      fetchFn,
      assertSafeEndpoint,
      signal,
    });
  },
};

/** 火山引擎 · 豆包语音 HTTP V3 协议适配器。 */
export const volcengineVoiceAdapter: VoiceProtocolAdapter = createVolcengineVoiceAdapter(assertValidAudioBytes);

// 注册 Wave 1 三大国内语音协议适配器至全局注册表
defaultVoiceProtocolRegistry.register(volcengineVoiceAdapter);
defaultVoiceProtocolRegistry.register(bailianVoiceAdapter);
defaultVoiceProtocolRegistry.register(openAiVoiceAdapter);

export { defaultVoiceProtocolRegistry, VOICE_SERVICE_TEMPLATES } from "./voice-protocol-types.js";
