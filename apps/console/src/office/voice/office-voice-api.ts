import {
  GatewayApiError,
  isAbortError,
  requestBlob,
  requestJson,
  requestPostBlob,
} from "@/lib/gateway-api"

/**
 * Sprint 3 云语音接口客户端（严格对齐 services/gateway/src/office/office-sprint3-routes.ts）。
 * - TTS 播报走短音频 HTTP GET + 鉴权 Blob 转 ObjectURL，严禁占用 WS 或裸露 <audio src>；
 * - 多模态洗稿支持 3.5s 超时平滑降级 degraded_raw。
 */

export interface OfficeVoiceDispatchResult {
  polishedText?: string
  rawTranscript?: string
  polishStatus?: "polished" | "degraded_raw" | string
  missingFiles?: string[]
  userMessage?: string
}

export interface OfficeVoiceSummarySegment {
  audioHash: string
  spokenText: string
  displayPoint?: string
}

export interface OfficeVoiceSummaryScriptResult {
  points: string[]
  segments?: OfficeVoiceSummarySegment[]
}

export interface OfficeVoiceTranscribeResult {
  ok: boolean
  transcript?: string
  rawTranscript?: string
  userMessage?: string
  errorCode?: string
  httpStatus?: number
}

export async function transcribeOfficeVoice(params: {
  audioBase64: string
  mimeType: string
  signal?: AbortSignal
}): Promise<OfficeVoiceTranscribeResult> {
  try {
    return await requestJson<OfficeVoiceTranscribeResult>("/office/voice/transcribe", {
      method: "POST",
      body: JSON.stringify({
        audioBase64: params.audioBase64,
        mimeType: params.mimeType,
      }),
      signal: params.signal,
    })
  } catch (err) {
    if (params.signal?.aborted || isAbortError(err)) {
      return { ok: false, errorCode: "ABORTED", userMessage: "已取消识别" }
    }
    if (err instanceof GatewayApiError) {
      const msg = err.message && !/HTTP\s*[45]\d{2}/i.test(err.message) ? err.message : ""
      return {
        ok: false,
        httpStatus: err.status,
        errorCode: err.code || undefined,
        userMessage: msg || "识别未成功，录音已暂存可重试",
      }
    }
    const message = err instanceof Error ? err.message : ""
    return {
      ok: false,
      errorCode: "NETWORK_ERROR",
      userMessage:
        message && !/HTTP\s*[45]\d{2}/i.test(message)
          ? message
          : "识别未成功，录音已暂存可重试",
    }
  }
}

export async function dispatchOfficeVoice(params: {
  rawTranscript: string
  contextMode?: "global_dispatch" | "chat_local"
  attachedArtifactIds?: string[]
  selectedAnchor?: {
    artifactId: string
    pageOrSheet?: string
    excerpt?: string
  }
  signal?: AbortSignal
}): Promise<OfficeVoiceDispatchResult | null> {
  try {
    return await requestJson<OfficeVoiceDispatchResult>("/office/voice/dispatch", {
      method: "POST",
      body: JSON.stringify({
        rawTranscript: params.rawTranscript,
        contextMode: params.contextMode ?? "chat_local",
        attachedArtifactIds: params.attachedArtifactIds ?? [],
        ...(params.selectedAnchor ? { selectedAnchor: params.selectedAnchor } : {}),
      }),
      signal: params.signal,
    })
  } catch {
    return null
  }
}

export async function buildOfficeSummaryScript(params: {
  text: string
  voiceId?: string
  speed?: number
  signal?: AbortSignal
}): Promise<OfficeVoiceSummaryScriptResult | null> {
  try {
    const { signal, ...body } = params
    const resp = await requestJson<{ ok?: boolean } & Partial<OfficeVoiceSummaryScriptResult>>(
      "/office/voice/summary-script",
      {
        method: "POST",
        body: JSON.stringify(body),
        signal,
      }
    )
    const segments = Array.isArray(resp.segments) ? resp.segments : []
    const points = Array.isArray(resp.points)
      ? resp.points.filter((p): p is string => typeof p === "string" && p.trim().length > 0)
      : segments
          .map((s) => (s.displayPoint || s.spokenText || "").trim())
          .filter(Boolean)
    if (points.length === 0 && segments.length === 0) return null
    return {
      points,
      segments: segments.length > 0 ? segments : undefined,
    }
  } catch {
    return null
  }
}

/** 经 E2EE 鉴权通道请求云端音色极速试听（POST 返回音频 Blob 转 ObjectURL，调用方播完/卸载必须 revokeObjectURL） */
export async function previewOfficeTtsBlobUrl(
  params: {
    text?: string
    voiceId?: string
    speed?: number
    ttsProviderConfigId?: string
    ttsModel?: string
  },
  signal?: AbortSignal
): Promise<string | null> {
  try {
    const blob = await requestPostBlob(
      "/office/voice/preview-tts",
      params,
      "audio/mpeg, audio/wav, audio/*;q=0.9, */*;q=0.5",
      signal
    )
    if (signal?.aborted) return null
    if (!blob || blob.size === 0) return null
    return URL.createObjectURL(blob)
  } catch {
    return null
  }
}

/** 经 E2EE 鉴权通道拉取短音频 MP3 并转为 ObjectURL（调用方关闭播报条时必须 revokeObjectURL） */
export async function fetchOfficeTtsSegmentBlobUrl(
  audioHash: string,
  spokenText?: string,
  signal?: AbortSignal
): Promise<string | null> {
  try {
    const qs = spokenText ? `?text=${encodeURIComponent(spokenText)}` : ""
    const blob = await requestBlob(
      `/office/voice/tts-segment/${encodeURIComponent(audioHash)}${qs}`,
      "audio/mpeg, audio/*;q=0.9, */*;q=0.5",
      signal
    )
    if (signal?.aborted) return null
    if (!blob || blob.size === 0) return null
    return URL.createObjectURL(blob)
  } catch {
    return null
  }
}
