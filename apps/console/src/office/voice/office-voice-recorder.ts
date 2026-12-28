import { attachPreviewPcm, type PreviewWav } from "./office-voice-preview-pcm"
import { startVoiceLivePreview, type PreviewCallbacks } from "./office-voice-live-preview"
import {
  OFFICE_VOICE_MAX_DURATION_SEC,
  transcodeAudioBlobToWav16k,
} from "@/office/voice/office-voice-wav"

/**
 * 办公云语音按需录音控制器：
 * - 严禁复用全局常驻 AudioContext；每次录音按需创建并在结束/取消/隐藏后 ≤200ms 内
 *   停止全部轨道并关闭 AudioContext，确保系统麦克风指示灯立即熄灭；
 * - 协商 MediaRecorder 编码 + 真实 AnalyserNode 音量采样 + 停止后重采样为 16kHz 单声道 PCM WAV。
 */

export type OfficeVoiceRecordingErrorReason =
  | "insecure_context"
  | "permission_denied"
  | "unsupported"
  | "failed"

export interface OfficeAudioSessionHandle {
  capturePreviewWav?: (fromSample16k: number) => PreviewWav | null
  stop: () => Promise<{
    blob: Blob
    durationMs: number
    durationSec: number
    mimeType: string
  } | null>
  cancel: () => Promise<void>
}

/** 判定当前页面是否处于允许直接调用麦克风的安全上下文（HTTPS 或 localhost）。 */
export function isVoiceMicSupported(): {
  supported: boolean
  reason?: OfficeVoiceRecordingErrorReason
} {
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    return { supported: false, reason: "unsupported" }
  }
  if (window.isSecureContext === false) {
    return { supported: false, reason: "insecure_context" }
  }
  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== "function") {
    return { supported: false, reason: "unsupported" }
  }
  return { supported: true }
}

function negotiateRecorderMimeType(): string | undefined {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
    return undefined
  }
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/mp4",
    "audio/ogg;codecs=opus",
  ]
  for (const mime of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) return mime
    } catch {
      // 忽略个别浏览器探测异常
    }
  }
  return undefined
}

export async function startOfficeVoiceRecording(options?: {
  preview?: PreviewCallbacks
  maxDurationSec?: number
  onLevel?: (level: number) => void
  onMaxDuration?: () => void
  onError?: (reason: OfficeVoiceRecordingErrorReason) => void
}): Promise<OfficeAudioSessionHandle | null> {
  const envCheck = isVoiceMicSupported()
  if (!envCheck.supported) {
    options?.onError?.(envCheck.reason ?? "unsupported")
    return null
  }

  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    })
  } catch (err) {
    const name = err instanceof Error ? err.name : ""
    options?.onError?.(
      name === "NotAllowedError" || name === "PermissionDeniedError"
        ? "permission_denied"
        : "failed"
    )
    return null
  }

  const startedAt = Date.now()
  let pcm: ReturnType<typeof attachPreviewPcm> | undefined
  let stopPreview: (() => void) | undefined
  let audioCtx: AudioContext | null = null
  let levelTimer: number | null = null
  let maxTimer: number | null = null

  try {
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (Ctor && (options?.onLevel || options?.preview)) {
      // 仅分析麦克风，不打开扬声器，避免首次加载输出设备时漏采开头。
      if (options?.preview && "sinkId" in Ctor.prototype) {
        try {
          const silent = { sinkId: { type: "none" }, latencyHint: "interactive" as const }
          audioCtx = new Ctor(silent)
        } catch { /* 部分浏览器只支持字符串设备 ID */ }
      }
      audioCtx ??= new Ctor()
      if (audioCtx.state === "suspended") void audioCtx.resume().catch(() => {})
      const src = audioCtx.createMediaStreamSource(stream)
      const analyser = audioCtx.createAnalyser()
      analyser.fftSize = 256
      analyser.smoothingTimeConstant = 0.72
      src.connect(analyser)
      const buf = new Uint8Array(analyser.frequencyBinCount)
      levelTimer = window.setInterval(() => {
        try {
          analyser.getByteTimeDomainData(buf)
          let sumSq = 0
          for (let i = 0; i < buf.length; i += 1) {
            const v = ((buf[i] ?? 128) - 128) / 128
            sumSq += v * v
          }
          const rms = Math.sqrt(sumSq / buf.length)
          // 放大语音段动态范围并钳制在 [0, 1]
          const normalized = Math.max(0, Math.min(1, rms * 4.2))
          options.onLevel?.(normalized)
        } catch {
          // 忽略采样异常
        }
      }, 80)
      if (options.preview) pcm = attachPreviewPcm(audioCtx, src)
    }
  } catch {
    // 旁路不可用时继续保音，上下文仍由 teardownHardware 释放。
  }

  const chunks: Blob[] = []
  const preferredMime = negotiateRecorderMimeType()
  let mimeType = preferredMime || "audio/webm"
  let recorder: MediaRecorder | null = null
  if (typeof MediaRecorder !== "undefined") {
    try {
      recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream)
      mimeType = recorder.mimeType || mimeType
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data)
      }
      recorder.start(250)
    } catch {
      recorder = null
    }
  }

  if (pcm && recorder && options?.preview) {
    const { buffer } = pcm
    stopPreview = startVoiceLivePreview(buffer.capturePreviewWav, () => buffer.ready, options.preview)
  }

  const maxSec = options?.maxDurationSec ?? OFFICE_VOICE_MAX_DURATION_SEC
  if (maxSec > 0 && options?.onMaxDuration) {
    maxTimer = window.setTimeout(() => {
      options.onMaxDuration?.()
    }, maxSec * 1000)
  }

  let cleaned = false
  const teardownHardware = async () => {
    if (cleaned) return
    cleaned = true
    stopPreview?.()
    try { pcm?.dispose() } catch { /* 节点已被浏览器断开 */ }
    pcm = undefined
    if (levelTimer !== null) {
      window.clearInterval(levelTimer)
      levelTimer = null
    }
    if (maxTimer !== null) {
      window.clearTimeout(maxTimer)
      maxTimer = null
    }
    for (const track of stream.getTracks()) {
      try {
        track.stop()
      } catch {
        // 忽略重复停止
      }
    }
    if (audioCtx) {
      try {
        await audioCtx.close()
      } catch {
        // 忽略已关闭上下文
      }
      audioCtx = null
    }
  }

  return {
    capturePreviewWav: (from) => pcm?.buffer.capturePreviewWav(from) ?? null,
    stop: async () => {
      const durationMs = Math.max(0, Date.now() - startedAt)
      let drained: Promise<void> | undefined
      if (recorder && recorder.state !== "inactive") {
        drained = new Promise<void>((resolve) => {
          const timer = window.setTimeout(resolve, 180)
          recorder!.addEventListener(
            "stop",
            () => {
              window.clearTimeout(timer)
              resolve()
            },
            { once: true }
          )
          try {
            recorder!.stop()
          } catch {
            window.clearTimeout(timer)
            resolve()
          }
        })
      }
      await Promise.all([teardownHardware(), drained])
      const durationSec = Math.max(1, Math.round(durationMs / 1000))
      const rawBlob = new Blob(chunks, { type: mimeType })
      if (rawBlob.size === 0) {
        return { blob: rawBlob, durationMs, durationSec, mimeType }
      }
      const transcoded = await transcodeAudioBlobToWav16k(rawBlob)
      return {
        blob: transcoded.blob,
        durationMs,
        durationSec,
        mimeType: transcoded.mimeType,
      }
    },
    cancel: async () => {
      if (recorder && recorder.state !== "inactive") {
        try {
          recorder.stop()
        } catch {
          // 忽略异常
        }
      }
      await teardownHardware()
    },
  }
}
