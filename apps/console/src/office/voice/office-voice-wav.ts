/**
 * 办公语音纯前端无依赖工具：
 * 1. 16kHz 单声道 16-bit PCM WAV 编码器（兼容阿里云百炼与全部 OpenAI 兼容 ASR 节点）；
 * 2. 播报要点 Markdown 符号彻底清洗与分句（根治播报条叠字与朗读符号噪音）；
 * 3. 时长格式化与音频文件格式/体积校验。
 */

export const OFFICE_VOICE_TARGET_SAMPLE_RATE = 16000
export const OFFICE_VOICE_MAX_DURATION_SEC = 60
export const OFFICE_VOICE_WARN_DURATION_SEC = 50
export const OFFICE_VOICE_MIN_DURATION_MS = 500
export const OFFICE_VOICE_MAX_FILE_BYTES = 15 * 1024 * 1024
export const OFFICE_VOICE_ACCEPT_ATTR = ".wav,.mp3,.m4a,.ogg,.webm,.flac,audio/*"

/** 将归一化 Float32 或原始 Int16 单声道采样编码为标准 44 字节头 PCM16 WAV。 */
export function encodePcm16ToWav(
  samples: Float32Array | Int16Array,
  sampleRate = OFFICE_VOICE_TARGET_SAMPLE_RATE
): Uint8Array<ArrayBuffer> {
  const numChannels = 1
  const bitsPerSample = 16
  const bytesPerSample = bitsPerSample / 8
  const blockAlign = numChannels * bytesPerSample
  const byteRate = sampleRate * blockAlign
  const dataSize = samples.length * bytesPerSample
  const buffer = new ArrayBuffer(44 + dataSize)
  const view = new DataView(buffer)

  const writeStr = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) {
      view.setUint8(offset + i, text.charCodeAt(i))
    }
  }

  writeStr(0, "RIFF")
  view.setUint32(4, 36 + dataSize, true)
  writeStr(8, "WAVE")
  writeStr(12, "fmt ")
  view.setUint32(16, 16, true) // PCM fmt chunk size
  view.setUint16(20, 1, true) // PCM format
  view.setUint16(22, numChannels, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, byteRate, true)
  view.setUint16(32, blockAlign, true)
  view.setUint16(34, bitsPerSample, true)
  writeStr(36, "data")
  view.setUint32(40, dataSize, true)

  if (samples instanceof Int16Array) {
    for (let i = 0; i < samples.length; i++) view.setInt16(44 + i * 2, samples[i]!, true)
    return new Uint8Array(buffer)
  }
  let offset = 44
  for (let i = 0; i < samples.length; i += 1) {
    const s = Math.max(-1, Math.min(1, samples[i] ?? 0))
    view.setInt16(offset, s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff), true)
    offset += 2
  }
  return new Uint8Array(buffer)
}

/** 浏览器原生无依赖重采样：将录音 Blob 转为 16kHz 单声道 PCM WAV；若环境不支持则平滑回退原 Blob。 */
export async function transcodeAudioBlobToWav16k(
  blob: Blob
): Promise<{ blob: Blob; mimeType: string }> {
  const fallbackType = blob.type || "audio/webm"
  if (typeof window === "undefined") {
    return { blob, mimeType: fallbackType }
  }
  const AudioCtxCtor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  const OfflineCtxCtor =
    window.OfflineAudioContext ??
    (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext })
      .webkitOfflineAudioContext
  if (!AudioCtxCtor || !OfflineCtxCtor) {
    return { blob, mimeType: fallbackType }
  }

  let decodeCtx: AudioContext | null = null
  try {
    const arrayBuf = await blob.arrayBuffer()
    if (!arrayBuf || arrayBuf.byteLength === 0) {
      return { blob, mimeType: fallbackType }
    }
    decodeCtx = new AudioCtxCtor()
    const decoded = await decodeCtx.decodeAudioData(arrayBuf.slice(0))
    const targetLen = Math.max(
      1,
      Math.ceil(decoded.duration * OFFICE_VOICE_TARGET_SAMPLE_RATE)
    )
    const offline = new OfflineCtxCtor(1, targetLen, OFFICE_VOICE_TARGET_SAMPLE_RATE)
    const source = offline.createBufferSource()
    source.buffer = decoded
    source.connect(offline.destination)
    source.start(0)
    const rendered = await offline.startRendering()
    const pcm = rendered.getChannelData(0)
    const wavBytes = encodePcm16ToWav(pcm, OFFICE_VOICE_TARGET_SAMPLE_RATE)
    const wavBuffer = wavBytes.buffer.slice(
      wavBytes.byteOffset,
      wavBytes.byteOffset + wavBytes.byteLength
    ) as ArrayBuffer
    return {
      blob: new Blob([wavBuffer], { type: "audio/wav" }),
      mimeType: "audio/wav",
    }
  } catch {
    return { blob, mimeType: fallbackType }
  } finally {
    if (decodeCtx) {
      try {
        await decodeCtx.close()
      } catch {
        // 忽略关闭异常
      }
    }
  }
}

/** 格式化秒表显示（00:14） */
export function formatVoiceDuration(totalSeconds: number): string {
  const sec = Math.max(0, Math.floor(totalSeconds))
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
}

/** 彻底剥离 Markdown 标记与多余符号，确保播报条展示清爽且朗读不念出“井号星号”。 */
export function sanitizeSpeechText(raw: string): string {
  return String(raw || "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*\d+[.)]\s+/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/(\*\*|__|\*|~~)/g, "")
    .replace(/\|/g, " ")
    .replace(/[-=]{3,}/g, " ")
    .replace(/\s+/g, " ")
    .trim()
}

const SPEECH_SEGMENT_MAX_CHARS = 160

/** 将超长单句按逗号/顿号/空格安全切分，防浏览器 speechSynthesis 单段过长卡断且不丢字。 */
function chunkLongSpeechSentence(sentence: string, maxChars = SPEECH_SEGMENT_MAX_CHARS): string[] {
  const clean = sentence.trim()
  if (clean.length <= maxChars) return clean ? [clean] : []
  const chunks: string[] = []
  let rest = clean
  while (rest.length > maxChars) {
    const windowText = rest.slice(0, maxChars)
    let cut = -1
    for (let i = windowText.length - 1; i >= Math.floor(maxChars * 0.5); i--) {
      if (/[，,、；;：:\s]/.test(windowText[i] ?? "")) {
        cut = i + 1
        break
      }
    }
    if (cut <= 0) cut = maxChars
    const piece = rest.slice(0, cut).trim()
    if (piece) chunks.push(piece)
    rest = rest.slice(cut).trim()
  }
  if (rest) chunks.push(rest)
  return chunks
}

/**
 * 将长文本清洗并拆分为适合逐段高亮与连续朗读的洁净分段数组。
 * 默认不限制总段数（传 maxPoints 可按需截断用于简报摘要），每段控制在 <=160 字。
 */
export function splitCleanSpeechPoints(
  raw: string,
  maxPoints = Number.POSITIVE_INFINITY
): string[] {
  const lines = String(raw || "")
    .split(/\r?\n+/)
    .map((line) => sanitizeSpeechText(line))
    .filter((line) => line.length >= 2)

  const out: string[] = []
  const limit = Number.isFinite(maxPoints) && maxPoints > 0 ? Math.floor(maxPoints) : Number.POSITIVE_INFINITY

  for (const line of lines) {
    const sentences =
      line.length <= SPEECH_SEGMENT_MAX_CHARS
        ? [line]
        : line
            .split(/(?<=[。！？!?；;])/)
            .map((p) => p.trim())
            .filter((p) => p.length >= 2)
    for (const sentence of sentences) {
      for (const chunk of chunkLongSpeechSentence(sentence)) {
        out.push(chunk)
        if (out.length >= limit) return out
      }
    }
  }

  if (out.length === 0) {
    const fallback = sanitizeSpeechText(raw)
    if (fallback) {
      return chunkLongSpeechSentence(fallback).slice(0, limit)
    }
  }
  return out
}

/** 校验用户选择的本地录音文件是否符合格式与 15 MB 上限。 */
export function validateVoiceUploadFile(file: {
  name: string
  size: number
  type?: string
}): string | null {
  if (!file || file.size <= 0) {
    return "所选录音文件为空，请重新选择。"
  }
  if (file.size > OFFICE_VOICE_MAX_FILE_BYTES) {
    return "录音文件超过 15 MB 上限，请剪短后重试。"
  }
  const lower = file.name.toLowerCase()
  const okExt = /\.(wav|mp3|m4a|ogg|webm|flac|aac|mp4)$/.test(lower)
  const okMime = Boolean(file.type && file.type.startsWith("audio/"))
  if (!okExt && !okMime) {
    return "暂不支持该文件格式，请选择常见录音文件（MP3、WAV、M4A 等）。"
  }
  return null
}
