import { randomUUID } from "node:crypto";
import { OfficeActionError } from "../office-types.js";
import type {
  VoiceProtocolAdapter,
  VoiceResolvedTarget,
  VoiceSynthesizeInput,
  VoiceTranscribeShortInput,
} from "../voice-protocol-types.js";

export const VOLCENGINE_DEFAULT_BASE_URL = "https://openspeech.bytedance.com";
export const VOLCENGINE_DEFAULT_TTS_RESOURCE_ID = "seed-tts-2.0";
export const VOLCENGINE_DEFAULT_ASR_RESOURCE_ID = "volc.bigasr.auc_turbo";
export const VOLCENGINE_DEFAULT_VOICE_ID = "zh_female_tianmeitaozi_uranus_bigtts";
export const VOLCENGINE_TTS_MAX_BYTES = 10 * 1024 * 1024;

export type AudioBytesValidator = (buf: Buffer, contentType?: string | null) => string;

export function resolveVolcengineOrigin(endpoint?: string): string {
  const trimmed = (endpoint ?? "").trim();
  if (!trimmed) return VOLCENGINE_DEFAULT_BASE_URL;
  try {
    return new URL(trimmed).origin;
  } catch {
    return VOLCENGINE_DEFAULT_BASE_URL;
  }
}

/**
 * 火山豆包语音双模式鉴权头构建：
 * - 填了 appId + apiKey（经典火山控制台模式）：TTS 用 X-Api-App-Id + X-Api-Access-Key；ASR 用 X-Api-App-Key + X-Api-Access-Key；
 * - 未填 appId 仅填 apiKey（新版单 API Key 模式）：统一使用 X-Api-Key。
 */
export function buildVolcengineAuthHeaders(
  target: Pick<VoiceResolvedTarget, "apiKey" | "voiceConfig">,
  kind: "tts" | "asr",
): Record<string, string> {
  const appId = target.voiceConfig?.appId?.trim() ?? "";
  const resourceId = kind === "tts"
    ? (target.voiceConfig?.ttsResourceId?.trim() || VOLCENGINE_DEFAULT_TTS_RESOURCE_ID)
    : (target.voiceConfig?.asrResourceId?.trim() || VOLCENGINE_DEFAULT_ASR_RESOURCE_ID);

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-Api-Resource-Id": resourceId,
    "X-Api-Request-Id": randomUUID(),
  };

  if (appId) {
    if (kind === "tts") {
      headers["X-Api-App-Id"] = appId;
    } else {
      headers["X-Api-App-Key"] = appId;
    }
    headers["X-Api-Access-Key"] = target.apiKey;
  } else {
    headers["X-Api-Key"] = target.apiKey;
  }

  return headers;
}

/** 将火山语音业务码 / HTTP 状态码映射为清晰中文结构化错误，绝不泄露密钥或堆栈。 */
export function mapVolcengineStatusCode(code: number, httpStatus?: number): OfficeActionError {
  if (code === 45000000 || httpStatus === 401 || httpStatus === 403) {
    return new OfficeActionError({
      statusCode: httpStatus === 403 || code === 45000000 ? 403 : 401,
      errorCode: "VOICE_AUTH_INVALID",
      userMessage: "火山豆包语音鉴权失败或 Resource ID 无访问权限，请核对 API Key、AppID 与 Resource ID。",
      retryable: false,
      suggestedAction: "前往模型与服务 → 语音服务核对火山凭据与 Resource ID",
    });
  }
  if (code === 45000001 || httpStatus === 400) {
    return new OfficeActionError({
      statusCode: 400,
      errorCode: "VOICE_INVALID_PARAMS",
      userMessage: "火山豆包语音请求参数或音色 ID 无效，请检查音色与模型配置。",
      retryable: false,
    });
  }
  if (code === 45000030 || httpStatus === 429) {
    return new OfficeActionError({
      statusCode: 429,
      errorCode: "VOICE_QUOTA_EXCEEDED",
      userMessage: "火山豆包语音配额不足或触发限流，请检查账户余额或稍后重试。",
      retryable: true,
    });
  }
  return new OfficeActionError({
    statusCode: 502,
    errorCode: "VOICE_PROVIDER_ERROR",
    userMessage: "火山豆包语音服务返回异常，请稍后重试。",
    retryable: true,
  });
}

function parseHeaderStatusCode(headers: Headers | undefined): number | undefined {
  const raw = headers?.get?.("x-api-status-code");
  if (!raw) return undefined;
  const num = Number.parseInt(raw.trim(), 10);
  return Number.isFinite(num) ? num : undefined;
}

function mapSpeedToVolcengineSpeechRate(speed: number): number {
  const safeSpeed = Number.isFinite(speed) ? Math.max(0.5, Math.min(2, speed)) : 1;
  return Math.max(-50, Math.min(100, Math.round((safeSpeed - 1) * 100)));
}

function parseVolcengineTtsLine(line: string, chunks: Buffer[], state: { totalBytes: number }): void {
  const trimmed = line.trim();
  if (!trimmed) return;
  let parsed: { code?: unknown; data?: unknown; message?: unknown };
  try {
    parsed = JSON.parse(trimmed) as { code?: unknown; data?: unknown; message?: unknown };
  } catch {
    return;
  }

  if (typeof parsed.code === "number" && parsed.code !== 0 && parsed.code !== 20000000) {
    throw mapVolcengineStatusCode(parsed.code);
  }
  if (typeof parsed.data === "string" && parsed.data.length > 0) {
    const decoded = Buffer.from(parsed.data, "base64");
    if (decoded.byteLength > 0) {
      state.totalBytes += decoded.byteLength;
      if (state.totalBytes > VOLCENGINE_TTS_MAX_BYTES) {
        throw new OfficeActionError({
          statusCode: 502,
          errorCode: "VOICE_TTS_RESPONSE_TOO_LARGE",
          userMessage: "语音合成返回音频超过 10 MB 上限，已安全中止。",
          retryable: false,
        });
      }
      chunks.push(decoded);
    }
  }
}

/**
 * 火山引擎 · 豆包语音（OpenSpeech）官方 V3 HTTP 适配器：
 * - TTS：POST /api/v3/tts/unidirectional（chunked JSONL 累加音频，10 MB 防 OOM + 音频字节验真）
 * - ASR：POST /api/v3/auc/bigmodel/recognize/flash（极速版同步转写，探针兼容 20000000 与静音码 20000003）
 */
export function createVolcengineVoiceAdapter(
  assertValidAudioBytes: AudioBytesValidator,
): VoiceProtocolAdapter {
  return {
    protocol: "volcengine",

    async synthesizeTts(input: VoiceSynthesizeInput): Promise<{ data: Buffer; contentType: string }> {
      const origin = resolveVolcengineOrigin(input.target.endpoint);
      const url = `${input.assertSafeEndpoint(origin)}/api/v3/tts/unidirectional`;
      const speaker = input.target.voiceId?.trim()
        || input.target.voiceConfig?.defaultVoiceId?.trim()
        || VOLCENGINE_DEFAULT_VOICE_ID;

      const body = {
        user: { uid: "rcodex-office" },
        req_params: {
          text: input.spokenText,
          speaker,
          audio_params: {
            format: "mp3",
            sample_rate: 24000,
            speech_rate: mapSpeedToVolcengineSpeechRate(input.target.speed),
          },
        },
      };

      const resp = await input.fetchFn(url, {
        method: "POST",
        headers: buildVolcengineAuthHeaders(input.target, "tts"),
        body: JSON.stringify(body),
        redirect: "error",
        signal: input.signal,
      });

      const headerCode = parseHeaderStatusCode(resp.headers);
      if (!resp.ok) {
        throw mapVolcengineStatusCode(headerCode ?? 0, resp.status);
      }

      const chunks: Buffer[] = [];
      const state = { totalBytes: 0 };

      if (resp.body && typeof resp.body.getReader === "function") {
        const reader = resp.body.getReader();
        const decoder = new TextDecoder("utf-8");
        let pending = "";
        try {
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            pending += decoder.decode(value, { stream: true });
            const lines = pending.split("\n");
            pending = lines.pop() ?? "";
            for (const line of lines) {
              parseVolcengineTtsLine(line, chunks, state);
            }
          }
          pending += decoder.decode();
          if (pending.trim()) {
            parseVolcengineTtsLine(pending, chunks, state);
          }
        } catch (error) {
          await reader.cancel().catch(() => undefined);
          throw error;
        }
      } else {
        const rawText = await resp.text();
        for (const line of rawText.split("\n")) {
          parseVolcengineTtsLine(line, chunks, state);
        }
      }

      const audioBuf = Buffer.concat(chunks);
      const contentType = assertValidAudioBytes(audioBuf, "audio/mpeg");
      return { data: audioBuf, contentType };
    },

    async transcribeShort(
      input: VoiceTranscribeShortInput,
    ): Promise<{ transcript: string; language?: string; durationSec?: number }> {
      const origin = resolveVolcengineOrigin(input.target.endpoint);
      const url = `${input.assertSafeEndpoint(origin)}/api/v3/auc/bigmodel/recognize/flash`;

      const body = {
        user: { uid: "rcodex-office" },
        audio: {
          data: input.audioBuffer.toString("base64"),
        },
        request: {
          model_name: "bigmodel",
          enable_itn: true,
          enable_punc: true,
        },
      };

      const resp = await input.fetchFn(url, {
        method: "POST",
        headers: buildVolcengineAuthHeaders(input.target, "asr"),
        body: JSON.stringify(body),
        redirect: "error",
        signal: input.signal,
      });

      const headerCode = parseHeaderStatusCode(resp.headers);
      if (!resp.ok) {
        throw mapVolcengineStatusCode(headerCode ?? 0, resp.status);
      }

      let payload: Record<string, unknown> = {};
      try {
        const parsed = await resp.json();
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          payload = parsed as Record<string, unknown>;
        }
      } catch {
        payload = {};
      }

      const bodyCode = typeof payload.code === "number" ? payload.code : undefined;
      const effectiveCode = headerCode ?? bodyCode ?? 20000000;

      // 火山极速版对静音探针会返回 20000003（静音音频），探针与正常静音录音均视为连通成功
      if (effectiveCode === 20000003) {
        return { transcript: "" };
      }
      if (effectiveCode !== 0 && effectiveCode !== 20000000) {
        throw mapVolcengineStatusCode(effectiveCode, resp.status);
      }

      let transcript = "";
      const result = payload.result;
      if (result && typeof result === "object" && !Array.isArray(result)) {
        const text = (result as { text?: unknown }).text;
        if (typeof text === "string") transcript = text.trim();
      } else if (Array.isArray(result)) {
        transcript = result
          .map((item) => (item && typeof item === "object" && typeof (item as { text?: unknown }).text === "string"
            ? (item as { text: string }).text
            : ""))
          .join("")
          .trim();
      } else if (typeof payload.text === "string") {
        transcript = payload.text.trim();
      }

      return { transcript };
    },
  };
}
