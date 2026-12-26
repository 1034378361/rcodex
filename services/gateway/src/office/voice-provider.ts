import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type {
  ProviderConfigTestResult,
  StoredProviderConfig,
  VoiceServiceProtocol,
  VoiceServiceProviderConfig,
} from "../provider-config.js";
import type { OfficeBootstrapStore } from "./office-bootstrap.js";
import { OfficeActionError, resolveOfficeDataDir, resolveVoiceProtocol } from "./office-types.js";
import {
  buildSilentProbeWavBuffer,
  defaultVoiceProtocolRegistry,
  getRecommendedVoiceDefaults,
  normalizeVoiceAudioInput,
  resolveProviderVoiceProtocol,
  sniffAudioFormatFromBytes,
} from "./voice-protocol-adapters.js";
import type { VoiceResolvedTarget } from "./voice-protocol-types.js";

export const TTS_CACHE_MAX_BYTES = 100 * 1024 * 1024;
export const VOICE_MAX_AUDIO_BYTES = 200 * 1024 * 1024;
export const VOICE_MAX_SHORT_AUDIO_BYTES = 15 * 1024 * 1024;
export const VOICE_MAX_SEGMENT_CHARS = 300;
export const VOICE_MIN_SUMMARY_SEGMENTS = 3;
export const VOICE_MAX_SUMMARY_SEGMENTS = 5;

export interface VoiceSummarySegment {
  id: string;
  displayPoint: string;
  spokenText: string;
  audioHash: string;
  durationMs?: number;
  cached: boolean;
}

export interface TtsCacheMetaEntry {
  audioHash: string;
  fileName: string;
  sizeBytes: number;
  lastAccessMs: number;
  voiceId: string;
  speed: number;
}

export interface VoiceMeetingTranscriptResult {
  transcript: string;
  summary: string;
  speakers: Array<{ id: string; name: string; segments: Array<{ startSec: number; endSec: number; text: string }> }>;
  actionItems: string[];
  durationSeconds?: number;
}

export interface VoiceProviderAdapters {
  /** 可选自定义 TTS 合成器（供测试或自定义网关接入，返回 MP3 Buffer）。 */
  synthesizeTts?: (input: {
    spokenText: string;
    ttsModel: string;
    voiceId: string;
    speed: number;
    apiKey: string;
    endpoint?: string;
    signal?: AbortSignal;
  }) => Promise<Buffer>;
  /** 可选自定义长音频转写器。 */
  transcribeMeeting?: (input: {
    audioFilePath: string;
    asrModel: string;
    language: string;
    apiKey: string;
    endpoint?: string;
    hotwords: string[];
    onProgress?: (pct: number) => void;
    signal?: AbortSignal;
  }) => Promise<VoiceMeetingTranscriptResult>;
  /** 可选自定义短录音转写器（供测试或自定义网关接入）。 */
  transcribeShort?: (input: {
    audioBuffer: Buffer;
    mimeType: string;
    fileName: string;
    asrModel: string;
    protocol: VoiceServiceProtocol | "openai";
    language: string;
    apiKey: string;
    endpoint?: string;
    hotwords: string[];
    signal?: AbortSignal;
  }) => Promise<{ transcript: string; language?: string; durationSec?: number }>;
  fetchImpl?: typeof fetch;
}

/** 统一清洗朗读文本：彻底剥离 Markdown 标记、表格符号、代码块与 URL，确保语音自然可读。 */
export function sanitizeSpokenText(raw: string): string {
  return String(raw ?? "")
    .replace(/```[\s\S]*?```/g, "，此处包含一段内容，")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/https?:\/\/[^\s)）]+/g, "")
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^#{1,6}\s*/gm, "")
    .replace(/^\s*\|.*\|\s*$/gm, "")
    .replace(/\|/g, "，")
    .replace(/[*_~>-]{2,}/g, " ")
    .replace(/[*_~`]/g, "")
    .replace(/^\s*[-+*]\s+/gm, "")
    .replace(/\s+/g, " ")
    .replace(/，{2,}/g, "，")
    .trim()
    .slice(0, VOICE_MAX_SEGMENT_CHARS);
}

/** 生成与音色、语速和朗读文本强绑定的短音频哈希。 */
export function computeTtsAudioHash(spokenText: string, voiceId: string, speed: number): string {
  return createHash("sha256")
    .update(`${voiceId}|${speed.toFixed(2)}|${spokenText}`)
    .digest("hex")
    .slice(0, 24);
}

/**
 * 校验自定义云语音服务地址，防 SSRF 探测云元数据（169.254.0.0/16、fe80::/10）与 0.0.0.0 / [::]。
 * 注：保留 localhost / 127.0.0.1 / ::1 以兼容显式本机自托管代理场景。
 */
export function assertSafeVoiceEndpoint(rawEndpoint: string): string {
  const trimmed = rawEndpoint.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new OfficeActionError({
      statusCode: 400,
      errorCode: "INVALID_VOICE_ENDPOINT",
      userMessage: "云语音服务地址格式不正确，请填写合法的 http 或 https 地址。",
      retryable: false,
    });
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new OfficeActionError({
      statusCode: 400,
      errorCode: "INVALID_VOICE_ENDPOINT",
      userMessage: "云语音服务地址仅支持 http 或 https。",
      retryable: false,
    });
  }
  if (parsed.username || parsed.password) {
    throw new OfficeActionError({
      statusCode: 400,
      errorCode: "INVALID_VOICE_ENDPOINT",
      userMessage: "云语音服务地址不允许包含内嵌账号密码。",
      retryable: false,
    });
  }

  const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const isBlockedHost =
    !host
    || host === "0.0.0.0"
    || host === "::"
    || host === "0:0:0:0:0:0:0:0"
    || host === "::ffff:0.0.0.0"
    || host === "::ffff:0:0"
    || host.startsWith("169.254.")
    || host.startsWith("::ffff:169.254.")
    || host.startsWith("::ffff:a9fe:")
    || /^fe[89ab][0-9a-f]:/i.test(host)
    || host === "metadata.google.internal"
    || host === "metadata.goog"
    || host === "instance-data";
  if (isBlockedHost) {
    throw new OfficeActionError({
      statusCode: 400,
      errorCode: "INVALID_VOICE_ENDPOINT",
      userMessage: "出于安全保护，不支持将该内网或元数据地址设为云语音服务地址。",
      retryable: false,
    });
  }
  return trimmed;
}

/** 将第三方云语音异常归一化为标准办公错误码（零堆栈/密钥/路径泄露）。 */
export function mapVoiceProviderError(error: unknown): OfficeActionError {
  if (error instanceof OfficeActionError) return error;
  const msg = error instanceof Error ? error.message.toLowerCase() : String(error ?? "").toLowerCase();
  if (msg.includes("redirect")) {
    return new OfficeActionError({
      statusCode: 400,
      errorCode: "VOICE_ENDPOINT_REDIRECT_BLOCKED",
      userMessage: "云语音服务地址发生了不被允许的重定向，请直接填写最终服务地址。",
      retryable: false,
    });
  }
  const status = (error as { status?: number; statusCode?: number } | null)?.status
    ?? (error as { status?: number; statusCode?: number } | null)?.statusCode;

  if (status === 401 || status === 403 || msg.includes("invalid_api_key") || msg.includes("unauthorized") || msg.includes("voice_auth_invalid")) {
    return new OfficeActionError({
      statusCode: 401,
      errorCode: "VOICE_AUTH_INVALID",
      userMessage: "云语音密钥验证失败，请在偏好与设置中重新核对。",
      retryable: false,
      suggestedAction: "前往偏好与设置 → 模型与云语音检查密钥",
    });
  }
  if (status === 429 || msg.includes("quota") || msg.includes("rate limit") || msg.includes("voice_quota_exceeded")) {
    return new OfficeActionError({
      statusCode: 429,
      errorCode: "VOICE_QUOTA_EXCEEDED",
      userMessage: "云语音额度或调用频率已达上限，请稍后重试或检查账户余额。",
      retryable: true,
    });
  }
  if (status === 413 || msg.includes("too large") || msg.includes("voice_audio_too_large")) {
    return new OfficeActionError({
      statusCode: 413,
      errorCode: "VOICE_AUDIO_TOO_LARGE",
      userMessage: "音频文件超过 200 MB 上限，请分段后再上传。",
      retryable: false,
    });
  }
  if (msg.includes("abort") || msg.includes("timeout") || msg.includes("timed out") || msg.includes("voice_provider_timeout")) {
    return new OfficeActionError({
      statusCode: 504,
      errorCode: "VOICE_PROVIDER_TIMEOUT",
      userMessage: "云语音响应超时，请稍后重试（您的录音已安全暂存）。",
      retryable: true,
    });
  }
  return new OfficeActionError({
    statusCode: 502,
    errorCode: "VOICE_PROVIDER_ERROR",
    userMessage: "云语音服务暂时繁忙，请稍后重试。",
    retryable: true,
  });
}

/**
 * 阿里云百炼云语音适配层与 100MB 短音频 MP3 磁盘 LRU 缓存：
 * - TTS 严格走 HTTP GET 分段短音频 + 强缓存，绝不占用 Relay WS 配额；
 * - 密钥仅从物理隔离的 credentials.local.enc 读取，严禁打日志或返回明文。
 */
export class OfficeVoiceProvider {
  readonly ttsCacheDir: string;
  readonly maxCacheBytes: number;
  private cacheEntries = new Map<string, TtsCacheMetaEntry>();
  private cacheLoaded = false;
  private readonly adapters: VoiceProviderAdapters;
  private readonly getProvider?: (providerConfigId: string) => StoredProviderConfig | undefined;

  constructor(
    dataDir: string,
    private readonly bootstrapStore: OfficeBootstrapStore,
    options?: {
      maxCacheBytes?: number;
      adapters?: VoiceProviderAdapters;
      getProvider?: (providerConfigId: string) => StoredProviderConfig | undefined;
    },
  ) {
    this.ttsCacheDir = path.join(resolveOfficeDataDir(dataDir), "tts-cache");
    this.maxCacheBytes = options?.maxCacheBytes ?? TTS_CACHE_MAX_BYTES;
    this.adapters = options?.adapters ?? {};
    this.getProvider = options?.getProvider;
  }

  private async ensureCacheLoaded(): Promise<void> {
    if (this.cacheLoaded) return;
    await fs.mkdir(this.ttsCacheDir, { recursive: true });
    try {
      const raw = await fs.readFile(path.join(this.ttsCacheDir, "tts-meta.json"), "utf8");
      const list = JSON.parse(raw) as TtsCacheMetaEntry[];
      if (Array.isArray(list)) {
        for (const item of list) {
          if (item && typeof item.audioHash === "string" && typeof item.fileName === "string") {
            this.cacheEntries.set(item.audioHash, item);
          }
        }
      }
    } catch {
      this.cacheEntries.clear();
    }
    this.cacheLoaded = true;
  }

  private async persistCacheMeta(): Promise<void> {
    const tmp = path.join(this.ttsCacheDir, `tts-meta.${process.pid}.tmp`);
    await fs.writeFile(tmp, JSON.stringify([...this.cacheEntries.values()]), { mode: 0o600 });
    await fs.rename(tmp, path.join(this.ttsCacheDir, "tts-meta.json"));
  }

  private async evictLruIfNeeded(): Promise<void> {
    let total = 0;
    for (const entry of this.cacheEntries.values()) total += entry.sizeBytes;
    if (total <= this.maxCacheBytes) return;
    const sorted = [...this.cacheEntries.values()].sort((a, b) => a.lastAccessMs - b.lastAccessMs);
    for (const entry of sorted) {
      if (total <= this.maxCacheBytes) break;
      await fs.rm(path.join(this.ttsCacheDir, entry.fileName), { force: true }).catch(() => undefined);
      this.cacheEntries.delete(entry.audioHash);
      total -= entry.sizeBytes;
    }
  }

  async getCacheSizeBytes(): Promise<number> {
    await this.ensureCacheLoaded();
    let total = 0;
    for (const entry of this.cacheEntries.values()) total += entry.sizeBytes;
    return total;
  }

  async putTtsCache(audioHash: string, data: Buffer, voiceId: string, speed: number): Promise<void> {
    await this.ensureCacheLoaded();
    const safeHash = audioHash.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64);
    const fileName = `${safeHash}.mp3`;
    await fs.writeFile(path.join(this.ttsCacheDir, fileName), data, { mode: 0o600 });
    this.cacheEntries.set(safeHash, {
      audioHash: safeHash,
      fileName,
      sizeBytes: data.byteLength,
      lastAccessMs: Date.now(),
      voiceId,
      speed,
    });
    await this.evictLruIfNeeded();
    await this.persistCacheMeta();
  }

  async getCachedTtsSegment(audioHash: string): Promise<{ data: Buffer; contentType: string; etag: string } | undefined> {
    await this.ensureCacheLoaded();
    const safeHash = audioHash.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64);
    const entry = this.cacheEntries.get(safeHash);
    if (!entry) return undefined;
    try {
      const data = await fs.readFile(path.join(this.ttsCacheDir, entry.fileName));
      entry.lastAccessMs = Date.now();
      return {
        data,
        contentType: sniffAudioFormatFromBytes(data)?.mime ?? "audio/mpeg",
        etag: `"tts-${safeHash}"`,
      };
    } catch {
      this.cacheEntries.delete(safeHash);
      return undefined;
    }
  }

  private async resolveBoundVoiceTarget(
    kind: "asr" | "tts",
    override?: { providerConfigId?: string; apiKey?: string; endpoint?: string },
  ): Promise<VoiceResolvedTarget> {
    const [preset, creds] = await Promise.all([
      this.bootstrapStore.readPreset(),
      this.bootstrapStore.readCredentials(),
    ]);
    const vs = preset.voiceSettings;
    const targetId = override?.providerConfigId?.trim()
      || (kind === "asr" ? vs.asrProviderConfigId : vs.ttsProviderConfigId);

    if (targetId && this.getProvider) {
      const bound = this.getProvider(targetId);
      if (!bound) {
        throw new OfficeActionError({
          statusCode: 400,
          errorCode: "VOICE_NOT_CONFIGURED",
          userMessage: `所选${kind === "asr" ? "识别" : "播报"}模型源不存在或已被移除，请在「偏好与设置 → 云语音」重新选择。`,
          retryable: false,
          suggestedAction: "前往偏好与设置 → 云语音",
        });
      }
      if (bound.enabled === false) {
        throw new OfficeActionError({
          statusCode: 400,
          errorCode: "VOICE_NOT_CONFIGURED",
          userMessage: `模型源「${bound.displayName}」已停用，请先启用后再使用。`,
          retryable: false,
        });
      }
      const key = (bound.apiKey ?? "").trim();
      if (!key) {
        throw new OfficeActionError({
          statusCode: 400,
          errorCode: "VOICE_NOT_CONFIGURED",
          userMessage: `模型源「${bound.displayName}」未配置密钥，请先在「模型与服务」中补齐密钥。`,
          retryable: false,
        });
      }
      const endpoint = bound.baseUrl?.trim() || undefined;
      const protocol = resolveProviderVoiceProtocol(bound);
      const voiceConfig = bound.type === "voice-service" ? bound.voiceConfig : undefined;
      const voiceSecrets = bound.type === "voice-service" ? bound.voiceSecrets : undefined;
      const defaults = getRecommendedVoiceDefaults(protocol, voiceConfig);
      return {
        providerId: bound.id,
        providerLabel: bound.displayName,
        protocol,
        apiKey: key,
        endpoint,
        ...(voiceConfig ? { voiceConfig } : {}),
        ...(voiceSecrets ? { voiceSecrets } : {}),
        asrModel: vs.asrModel?.trim() || defaults.asrModel,
        ttsModel: vs.ttsModel?.trim() || defaults.ttsModel,
        voiceId: vs.voiceId?.trim() || defaults.voiceId,
        speed: vs.speed,
        asrLanguage: vs.asrLanguage,
        hotwords: preset.hotwords,
      };
    }

    // 未绑定 Provider 时的兜底校验（保留旧测试/历史本机加密凭据兼容）
    const fallbackKey =
      (override?.apiKey && !override.apiKey.startsWith("****") ? override.apiKey.trim() : "")
      || creds.voiceApiKey
      || creds.voiceVoucherCode;
    if (!fallbackKey) {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "VOICE_NOT_CONFIGURED",
        userMessage: "尚未绑定语音模型源，请前往「偏好与设置 → 云语音」选择已配置的模型源。",
        retryable: false,
        suggestedAction: "前往偏好与设置 → 云语音",
      });
    }
    const endpoint = override?.endpoint?.trim() || creds.voiceEndpoint;
    const protocol: VoiceServiceProtocol = resolveVoiceProtocol(endpoint) === "bailian"
      ? "bailian"
      : "openai-compatible";
    return {
      providerLabel: vs.provider === "custom" ? "自定义" : "阿里云百炼",
      protocol,
      apiKey: fallbackKey,
      endpoint,
      asrModel: vs.asrModel,
      ttsModel: vs.ttsModel,
      voiceId: vs.voiceId,
      speed: vs.speed,
      asrLanguage: vs.asrLanguage,
      hotwords: preset.hotwords,
    };
  }

  /**
   * 校验当前绑定或表单临时选择的 Provider 与 ASR/TTS 模型连通性（双项诚实探针，绝不单脚假绿或回显明文密钥）。
   */
  async testVoiceConnection(override?: {
    scope?: "all" | "asr" | "tts";
    asrProviderConfigId?: string;
    ttsProviderConfigId?: string;
    provider?: string;
    apiKey?: string;
    voucherCode?: string;
    endpoint?: string;
    asrModel?: string;
    ttsModel?: string;
    voiceId?: string;
  }): Promise<{
    ok: boolean;
    protocol: VoiceServiceProtocol | "openai";
    asrProviderConfigId?: string;
    asrProviderLabel?: string;
    asrModel: string;
    ttsProviderConfigId?: string;
    ttsProviderLabel?: string;
    ttsModel: string;
    voiceId: string;
    latencyMs: number;
    asr?: { ok: boolean; latencyMs: number; message: string };
    tts?: { ok: boolean; latencyMs: number; message: string };
    message: string;
  }> {
    const preset = await this.bootstrapStore.readPreset();
    const scope = override?.scope === "asr" || override?.scope === "tts" ? override.scope : "all";
    const asrModel = (override?.asrModel?.trim() || preset.voiceSettings.asrModel).slice(0, 80);
    const ttsModel = (override?.ttsModel?.trim() || preset.voiceSettings.ttsModel).slice(0, 80);
    const voiceId = (override?.voiceId?.trim() || preset.voiceSettings.voiceId).slice(0, 128);

    const legacyKey =
      (override?.apiKey && !override.apiKey.startsWith("****") ? override.apiKey.trim() : "")
      || (override?.voucherCode && !override.voucherCode.startsWith("****") ? override.voucherCode.trim() : "")
      || undefined;
    if (override?.endpoint) {
      assertSafeVoiceEndpoint(override.endpoint);
    }

    const wantAsr = scope === "all" || scope === "asr";
    const wantTts = scope === "all" || scope === "tts";

    // 若明确指定了某个 Provider ID 且无效/停用，立即抛出 400 VOICE_NOT_CONFIGURED
    const ttsTarget = wantTts
      ? await this.resolveBoundVoiceTarget("tts", {
          providerConfigId: override?.ttsProviderConfigId,
          apiKey: legacyKey,
          endpoint: override?.endpoint,
        })
      : undefined;
    const asrTarget = wantAsr
      ? (override?.asrProviderConfigId || preset.voiceSettings.asrProviderConfigId || !ttsTarget)
        ? await this.resolveBoundVoiceTarget("asr", {
            providerConfigId: override?.asrProviderConfigId,
            apiKey: legacyKey,
            endpoint: override?.endpoint,
          })
        : ttsTarget
      : undefined;

    const startedAt = Date.now();
    const fetchFn = this.adapters.fetchImpl ?? globalThis.fetch;

    let asrResult: { ok: boolean; latencyMs: number; message: string } | undefined;
    let ttsResult: { ok: boolean; latencyMs: number; message: string } | undefined;

    if (wantAsr && asrTarget) {
      const asrStart = Date.now();
      const probeWav = buildSilentProbeWavBuffer(300);
      try {
        if (this.adapters.transcribeShort) {
          await this.adapters.transcribeShort({
            audioBuffer: probeWav,
            mimeType: "audio/wav",
            fileName: "probe.wav",
            asrModel,
            protocol: asrTarget.protocol,
            language: asrTarget.asrLanguage,
            apiKey: asrTarget.apiKey,
            endpoint: asrTarget.endpoint,
            hotwords: asrTarget.hotwords,
          });
        } else {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 12_000);
          try {
            const adapter = defaultVoiceProtocolRegistry.get(asrTarget.protocol);
            await adapter.transcribeShort({
              target: { ...asrTarget, asrModel },
              audioBuffer: probeWav,
              mimeType: "audio/wav",
              format: "wav",
              fileName: "probe.wav",
              isProbe: true,
              fetchFn,
              assertSafeEndpoint: assertSafeVoiceEndpoint,
              signal: controller.signal,
            });
          } finally {
            clearTimeout(timer);
          }
        }
        asrResult = { ok: true, latencyMs: Math.max(0, Date.now() - asrStart), message: "语音识别连通正常" };
      } catch (error) {
        const mapped = mapVoiceProviderError(error);
        if (scope === "asr" || mapped.errorCode === "VOICE_ENDPOINT_REDIRECT_BLOCKED" || mapped.errorCode === "INVALID_VOICE_ENDPOINT") {
          throw mapped;
        }
        asrResult = { ok: false, latencyMs: Math.max(0, Date.now() - asrStart), message: mapped.userMessage };
      }
    }

    if (wantTts && ttsTarget) {
      const ttsStart = Date.now();
      try {
        if (this.adapters.synthesizeTts) {
          await this.adapters.synthesizeTts({
            spokenText: "测试",
            ttsModel,
            voiceId,
            speed: 1,
            apiKey: ttsTarget.apiKey,
            endpoint: ttsTarget.endpoint,
          });
        } else {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 15_000);
          try {
            const adapter = defaultVoiceProtocolRegistry.get(ttsTarget.protocol);
            await adapter.synthesizeTts({
              target: { ...ttsTarget, ttsModel, voiceId, speed: 1 },
              spokenText: "测试",
              fetchFn,
              assertSafeEndpoint: assertSafeVoiceEndpoint,
              signal: controller.signal,
            });
          } finally {
            clearTimeout(timer);
          }
        }
        ttsResult = { ok: true, latencyMs: Math.max(0, Date.now() - ttsStart), message: "语音播报连通正常" };
      } catch (error) {
        const mapped = mapVoiceProviderError(error);
        if (scope === "tts" || mapped.errorCode === "VOICE_ENDPOINT_REDIRECT_BLOCKED" || mapped.errorCode === "INVALID_VOICE_ENDPOINT") {
          throw mapped;
        }
        ttsResult = { ok: false, latencyMs: Math.max(0, Date.now() - ttsStart), message: mapped.userMessage };
      }
    }

    const overallOk = (!wantAsr || Boolean(asrResult?.ok)) && (!wantTts || Boolean(ttsResult?.ok));
    const primaryTarget = ttsTarget ?? asrTarget!;
    const summaryParts: string[] = [];
    if (asrResult) summaryParts.push(`语音输入：${asrResult.ok ? "正常" : asrResult.message}`);
    if (ttsResult) summaryParts.push(`语音播报：${ttsResult.ok ? "正常" : ttsResult.message}`);
    const protocolLabel = primaryTarget.protocol === "volcengine"
      ? "火山豆包"
      : primaryTarget.protocol === "bailian"
        ? "百炼协议"
        : "OpenAI 兼容";

    return {
      ok: overallOk,
      protocol: primaryTarget.protocol === "openai-compatible" ? "openai" : primaryTarget.protocol,
      ...(asrTarget?.providerId ? { asrProviderConfigId: asrTarget.providerId } : {}),
      ...(asrTarget ? { asrProviderLabel: asrTarget.providerLabel } : {}),
      asrModel,
      ...(ttsTarget?.providerId ? { ttsProviderConfigId: ttsTarget.providerId } : {}),
      ...(ttsTarget ? { ttsProviderLabel: ttsTarget.providerLabel } : {}),
      ttsModel,
      voiceId,
      latencyMs: Math.max(0, Date.now() - startedAt),
      ...(asrResult ? { asr: asrResult } : {}),
      ...(ttsResult ? { tts: ttsResult } : {}),
      message: overallOk
        ? `语音服务连接正常（${primaryTarget.providerLabel} · ${protocolLabel}）。`
        : `部分语音能力未连通（${summaryParts.join("；")}）。`,
    };
  }

  /** 音色试听：按所选音色与语速极速合成短试听句（≤ 60 字），返回真实音频字节。 */
  async previewTts(input?: {
    text?: string;
    voiceId?: string;
    speed?: number;
    ttsProviderConfigId?: string;
    ttsModel?: string;
  }): Promise<{ data: Buffer; contentType: string }> {
    const creds = await this.resolveBoundVoiceTarget("tts", {
      providerConfigId: input?.ttsProviderConfigId,
    });
    const voiceId = (input?.voiceId?.trim() || creds.voiceId).slice(0, 64);
    const ttsModel = (input?.ttsModel?.trim() || creds.ttsModel).slice(0, 80);
    const speed = typeof input?.speed === "number" && Number.isFinite(input.speed)
      ? Math.max(0.5, Math.min(2, input.speed))
      : creds.speed;
    const rawText = sanitizeSpokenText(input?.text?.trim() || "你好，我是你的办公语音助手，当前音色清晰自然。");
    const spokenText = (rawText || "你好，当前音色清晰自然。").slice(0, 60);

    try {
      if (this.adapters.synthesizeTts) {
        const data = await this.adapters.synthesizeTts({
          spokenText,
          ttsModel,
          voiceId,
          speed,
          apiKey: creds.apiKey,
          endpoint: creds.endpoint,
        });
        return { data, contentType: sniffAudioFormatFromBytes(data)?.mime ?? "audio/mpeg" };
      }
      const fetchFn = this.adapters.fetchImpl ?? globalThis.fetch;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15_000);
      try {
        const adapter = defaultVoiceProtocolRegistry.get(creds.protocol);
        return await adapter.synthesizeTts({
          target: { ...creds, ttsModel, voiceId, speed },
          spokenText,
          fetchFn,
          assertSafeEndpoint: assertSafeVoiceEndpoint,
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }
    } catch (error) {
      throw mapVoiceProviderError(error);
    }
  }

  /** 将长文本或汇报正文拆解为 3~5 条声画同步播报分段（并标记是否命中本地缓存）。 */
  async buildSummaryScript(
    rawText: string,
    options?: { voiceId?: string; speed?: number },
  ): Promise<{ segments: VoiceSummarySegment[]; voiceId: string; speed: number }> {
    await this.ensureCacheLoaded();
    const preset = await this.bootstrapStore.readPreset();
    const voiceId = (options?.voiceId?.trim() || preset.voiceSettings.voiceId).slice(0, 64);
    const speed = typeof options?.speed === "number" && Number.isFinite(options.speed)
      ? Math.max(0.5, Math.min(2, options.speed))
      : preset.voiceSettings.speed;

    const lines = String(rawText ?? "")
      .replace(/```[\s\S]*?```/g, "")
      .split(/\n+|[。！？；]+/)
      .map((l) => l.replace(/^\s*(?:[-*+]|\d+[.)、])\s*/, "").trim())
      .filter((l) => l.length >= 4);

    const picked = lines.slice(0, VOICE_MAX_SUMMARY_SEGMENTS);
    if (picked.length === 0) {
      const fallback = sanitizeSpokenText(rawText) || "当前内容暂无可播报摘要";
      picked.push(fallback);
    }

    const segments: VoiceSummarySegment[] = picked.map((rawLine, idx) => {
      const spokenText = sanitizeSpokenText(rawLine) || rawLine.slice(0, 120);
      const displayPoint = spokenText.slice(0, 80);
      const audioHash = computeTtsAudioHash(spokenText, voiceId, speed);
      const cached = this.cacheEntries.has(audioHash);
      return {
        id: `seg-${idx + 1}`,
        displayPoint,
        spokenText,
        audioHash,
        durationMs: Math.max(1500, Math.round(spokenText.length * 220 / speed)),
        cached,
      };
    });

    return { segments, voiceId, speed };
  }

  /** 获取或按需合成短音频 MP3（优先命中 100MB LRU 缓存，绝不走 WS）。 */
  async getOrSynthesizeTtsSegment(input: {
    audioHash: string;
    spokenText?: string;
    voiceId?: string;
    speed?: number;
  }): Promise<{ data: Buffer; contentType: string; etag: string; cached: boolean }> {
    const cached = await this.getCachedTtsSegment(input.audioHash);
    if (cached) {
      return { ...cached, cached: true };
    }
    if (!input.spokenText?.trim()) {
      throw new OfficeActionError({
        statusCode: 404,
        errorCode: "TTS_SEGMENT_NOT_FOUND",
        userMessage: "未找到对应的播报音频片段，请刷新摘要后重试。",
        retryable: false,
      });
    }

    const creds = await this.resolveBoundVoiceTarget("tts");
    const voiceId = (input.voiceId?.trim() || creds.voiceId).slice(0, 64);
    const speed = typeof input.speed === "number" && Number.isFinite(input.speed)
      ? Math.max(0.5, Math.min(2, input.speed))
      : creds.speed;
    const spokenText = sanitizeSpokenText(input.spokenText);

    try {
      let audioBuffer: Buffer;
      let contentType = "audio/mpeg";
      if (this.adapters.synthesizeTts) {
        audioBuffer = await this.adapters.synthesizeTts({
          spokenText,
          ttsModel: creds.ttsModel,
          voiceId,
          speed,
          apiKey: creds.apiKey,
          endpoint: creds.endpoint,
        });
        contentType = sniffAudioFormatFromBytes(audioBuffer)?.mime ?? "audio/mpeg";
      } else {
        const fetchFn = this.adapters.fetchImpl ?? globalThis.fetch;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 15_000);
        try {
          const adapter = defaultVoiceProtocolRegistry.get(creds.protocol);
          const res = await adapter.synthesizeTts({
            target: { ...creds, voiceId, speed },
            spokenText,
            fetchFn,
            assertSafeEndpoint: assertSafeVoiceEndpoint,
            signal: controller.signal,
          });
          audioBuffer = res.data;
          contentType = res.contentType;
        } finally {
          clearTimeout(timer);
        }
      }
      await this.putTtsCache(input.audioHash, audioBuffer, voiceId, speed);
      await this.bootstrapStore.recordOfficeMediaUsage({
        voiceCostCny: Math.max(0.001, Math.round((spokenText.length / 1000) * 0.2 * 10000) / 10000),
        voiceMinutes: Math.round((spokenText.length / 260) * 100) / 100,
      }).catch(() => undefined);
      return {
        data: audioBuffer,
        contentType,
        etag: `"tts-${input.audioHash}"`,
        cached: false,
      };
    } catch (error) {
      throw mapVoiceProviderError(error);
    }
  }

  /** 短录音实时转写（≤ 15 MB，统一通过绑定 ASR Provider 动态解析密钥与协议，零密钥/路径泄露）。 */
  async transcribeShortAudio(input: {
    audioBase64: string;
    mimeType?: string;
    fileName?: string;
    language?: string;
  }): Promise<{ transcript: string; language?: string; durationSec?: number }> {
    const cleanedBase64 = String(input.audioBase64 ?? "")
      .trim()
      .replace(/^data:[^;]+;base64,/, "");
    if (!cleanedBase64) {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "VOICE_AUDIO_EMPTY",
        userMessage: "未检测到录音内容，请重新录制。",
        retryable: true,
      });
    }
    const audioBuffer = Buffer.from(cleanedBase64, "base64");
    if (audioBuffer.byteLength <= 0) {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "VOICE_AUDIO_EMPTY",
        userMessage: "录音数据无效或为空，请重试。",
        retryable: true,
      });
    }
    if (audioBuffer.byteLength > VOICE_MAX_SHORT_AUDIO_BYTES) {
      throw new OfficeActionError({
        statusCode: 413,
        errorCode: "VOICE_AUDIO_TOO_LARGE",
        userMessage: "单条短录音超过 15 MB 上限，请改用会议长音频转写。",
        retryable: false,
      });
    }

    const creds = await this.resolveBoundVoiceTarget("asr");
    const normalized = normalizeVoiceAudioInput(audioBuffer, input.mimeType, input.fileName);
    const language = input.language?.trim() || creds.asrLanguage;

    try {
      let result: { transcript: string; language?: string; durationSec?: number };
      if (this.adapters.transcribeShort) {
        result = await this.adapters.transcribeShort({
          audioBuffer,
          mimeType: normalized.mimeType,
          fileName: normalized.fileName,
          asrModel: creds.asrModel,
          protocol: creds.protocol,
          language,
          apiKey: creds.apiKey,
          endpoint: creds.endpoint,
          hotwords: creds.hotwords,
        });
      } else {
        const fetchFn = this.adapters.fetchImpl ?? globalThis.fetch;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 20_000);
        try {
          const adapter = defaultVoiceProtocolRegistry.get(creds.protocol);
          result = await adapter.transcribeShort({
            target: { ...creds, asrLanguage: language },
            audioBuffer,
            mimeType: normalized.mimeType,
            format: normalized.format,
            fileName: normalized.fileName,
            fetchFn,
            assertSafeEndpoint: assertSafeVoiceEndpoint,
            signal: controller.signal,
          });
        } finally {
          clearTimeout(timer);
        }
      }

      const minutes = Math.max(0.1, (result.durationSec ?? 10) / 60);
      await this.bootstrapStore.recordOfficeMediaUsage({
        voiceCostCny: Math.max(0.001, Math.round(minutes * 0.05 * 10000) / 10000),
        voiceMinutes: Math.round(minutes * 100) / 100,
      }).catch(() => undefined);
      return result;
    } catch (error) {
      throw mapVoiceProviderError(error);
    }
  }

  async transcribeMeetingAudio(input: {
    audioFilePath: string;
    language?: string;
    onProgress?: (pct: number) => void;
    signal?: AbortSignal;
  }): Promise<VoiceMeetingTranscriptResult> {
    const creds = await this.resolveBoundVoiceTarget("asr");
    try {
      if (this.adapters.transcribeMeeting) {
        const txResult = await this.adapters.transcribeMeeting({
          audioFilePath: input.audioFilePath,
          asrModel: creds.asrModel,
          language: input.language ?? creds.asrLanguage,
          apiKey: creds.apiKey,
          endpoint: creds.endpoint,
          hotwords: creds.hotwords,
          onProgress: input.onProgress,
          signal: input.signal,
        });
        const minutes = Math.max(1, (txResult.durationSeconds ?? 60) / 60);
        await this.bootstrapStore.recordOfficeMediaUsage({
          voiceCostCny: Math.round(minutes * 0.05 * 10000) / 10000,
          voiceMinutes: Math.round(minutes * 100) / 100,
        }).catch(() => undefined);
        return txResult;
      }
      throw new OfficeActionError({
        statusCode: 503,
        errorCode: "VOICE_TRANSCRIBE_UNAVAILABLE",
        userMessage: "当前环境暂未接通会议长音频转写服务，请稍后重试。",
        retryable: true,
      });
    } catch (error) {
      throw mapVoiceProviderError(error);
    }
  }
}

/**
 * 面向 Providers 统一测试通道（POST /api/providers/:id/test 与草稿测试 POST /api/providers/test）的
 * 语音服务双项连通性探针：并行校验 ASR（300ms 静音 WAV）与 TTS（短测试句），总超时 ≤ 15s。
 */
export async function testVoiceServiceProviderConfig(
  provider: VoiceServiceProviderConfig,
  options?: { fetchImpl?: typeof fetch; timeoutMs?: number },
): Promise<ProviderConfigTestResult> {
  if (!provider.enabled) {
    return { ok: false, message: "语音服务已停用，请先启用后再测试。" };
  }
  const apiKey = (provider.apiKey ?? "").trim();
  if (!apiKey) {
    return { ok: false, message: "请先填写 API Key / Access Key。" };
  }
  let safeBaseUrl: string;
  try {
    safeBaseUrl = assertSafeVoiceEndpoint(provider.baseUrl);
  } catch (error) {
    return {
      ok: false,
      message: error instanceof OfficeActionError ? error.userMessage : "语音服务地址无效。",
    };
  }

  const defaults = getRecommendedVoiceDefaults(provider.voiceProtocol, provider.voiceConfig);
  const target: VoiceResolvedTarget = {
    providerId: provider.id,
    providerLabel: provider.displayName,
    protocol: provider.voiceProtocol,
    apiKey,
    endpoint: safeBaseUrl,
    voiceConfig: provider.voiceConfig,
    voiceSecrets: provider.voiceSecrets,
    asrModel: defaults.asrModel,
    ttsModel: defaults.ttsModel,
    voiceId: defaults.voiceId,
    speed: 1,
    asrLanguage: "zh-CN",
    hotwords: [],
  };

  const fetchFn = options?.fetchImpl ?? globalThis.fetch;
  const timeoutMs = Math.max(1_000, Math.min(15_000, options?.timeoutMs ?? 15_000));
  const adapter = defaultVoiceProtocolRegistry.get(provider.voiceProtocol);
  const probeWav = buildSilentProbeWavBuffer(300);

  const runProbe = async <T>(fn: (signal: AbortSignal) => Promise<T>): Promise<{ ok: boolean; latencyMs: number; message: string }> => {
    const started = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      await fn(controller.signal);
      return { ok: true, latencyMs: Math.max(0, Date.now() - started), message: "连通正常" };
    } catch (error) {
      const mapped = mapVoiceProviderError(error);
      return { ok: false, latencyMs: Math.max(0, Date.now() - started), message: mapped.userMessage };
    } finally {
      clearTimeout(timer);
    }
  };

  const [asr, tts] = await Promise.all([
    runProbe((signal) =>
      adapter.transcribeShort({
        target,
        audioBuffer: probeWav,
        mimeType: "audio/wav",
        format: "wav",
        fileName: "probe.wav",
        isProbe: true,
        fetchFn,
        assertSafeEndpoint: assertSafeVoiceEndpoint,
        signal,
      }),
    ),
    runProbe((signal) =>
      adapter.synthesizeTts({
        target,
        spokenText: "测试",
        fetchFn,
        assertSafeEndpoint: assertSafeVoiceEndpoint,
        signal,
      }),
    ),
  ]);

  const ok = asr.ok && tts.ok;
  const parts: string[] = [
    `语音识别：${asr.ok ? "正常" : asr.message}`,
    `语音播报：${tts.ok ? "正常" : tts.message}`,
  ];
  return {
    ok,
    message: ok
      ? `语音服务连通正常（${provider.displayName}）。`
      : `部分语音能力未连通（${parts.join("；")}）。`,
    details: { asr, tts },
  };
}
