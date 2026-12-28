/**
 * 浏览器原生听写（Web Speech API）轻量封装：
 * - 与 Gateway 云端/本地 ASR 录音通道解耦，仅在未配置 ASR 时作为零成本兜底；
 * - 全量兜底 `try/catch`，取消/完成/异常后立即清理定时器与事件监听并释放麦克风；
 * - 统一输出面向用户的自然语言错误提示与尾部截断预览。
 */

const DEFAULT_BROWSER_SPEECH_MAX_SEC = 60

export type BrowserSpeechSupportReason = "insecure_context" | "unsupported"

export type BrowserSpeechErrorReason =
  | "insecure_context"
  | "unsupported"
  | "permission_denied"
  | "network"
  | "no_speech"
  | "audio_capture"
  | "aborted"
  | "failed"

export interface BrowserSpeechErrorInfo {
  reason: BrowserSpeechErrorReason
  code?: string
  message: string
  /** 是否应顺势引导用户前往语音设置启用服务端/本地识别。 */
  shouldSuggestAsr: boolean
  /** 主动取消等场景静默处理，不弹警告提示。 */
  silent: boolean
}

export interface BrowserSpeechSessionHandle {
  stop: () => Promise<string>
  cancel: () => void
}

interface SpeechRecognitionAlternativeLike {
  transcript?: string
}

interface SpeechRecognitionResultLike {
  isFinal?: boolean
  length: number
  [index: number]: SpeechRecognitionAlternativeLike | undefined
}

interface SpeechRecognitionResultListLike {
  length: number
  [index: number]: SpeechRecognitionResultLike | undefined
}

interface SpeechRecognitionEventLike {
  results?: SpeechRecognitionResultListLike
}

interface SpeechRecognitionErrorEventLike {
  error?: string
}

interface SpeechRecognitionLike {
  lang: string
  continuous: boolean
  interimResults: boolean
  maxAlternatives: number
  onresult: ((event: SpeechRecognitionEventLike) => void) | null
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
  abort: () => void
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor
    webkitSpeechRecognition?: SpeechRecognitionCtor
  }
  const ctor = win.SpeechRecognition ?? win.webkitSpeechRecognition
  return typeof ctor === "function" ? ctor : null
}

/** 判定当前浏览器环境是否支持原生实时听写（需安全上下文 + 可用构造器）。 */
export function isBrowserSpeechSupported(): {
  supported: boolean
  reason?: BrowserSpeechSupportReason
} {
  if (typeof window === "undefined") {
    return { supported: false, reason: "unsupported" }
  }
  if (window.isSecureContext === false) {
    return { supported: false, reason: "insecure_context" }
  }
  if (!getSpeechRecognitionCtor()) {
    return { supported: false, reason: "unsupported" }
  }
  return { supported: true }
}

/** 将应用语言偏好映射到浏览器听写 BCP-47 标签。 */
export function resolveBrowserSpeechLang(asrLanguage?: string | null): string {
  return asrLanguage === "en-US" ? "en-US" : "zh-CN"
}

/** 生成引导浮层在未配置语音服务且当前浏览器无法直接听写时的说明文案。 */
export function getBrowserSpeechFallbackHint(
  reason?: BrowserSpeechSupportReason | null
): string {
  if (reason === "insecure_context") {
    return "当前地址暂不支持直接听写，请在本机或加密地址打开，或前往语音设置开启。"
  }
  if (reason === "unsupported") {
    return "当前浏览器暂不支持直接听写，可换用 Safari / Edge，或前往语音设置开启。"
  }
  return "请先在「设置 → 模型与语音」中启用支持语音的服务。"
}

/** 将浏览器听写错误码映射为用户可读提示与恢复建议。 */
export function mapBrowserSpeechError(code?: string): BrowserSpeechErrorInfo {
  switch (code) {
    case "not-allowed":
    case "service-not-allowed":
      return {
        reason: "permission_denied",
        code,
        message: "未开启麦克风权限，请在地址栏允许后重试，或上传录音转写",
        shouldSuggestAsr: true,
        silent: false,
      }
    case "network":
      return {
        reason: "network",
        code,
        message: "无法连接浏览器听写服务，可改用 Safari / Edge 或前往语音设置开启",
        shouldSuggestAsr: true,
        silent: false,
      }
    case "no-speech":
      return {
        reason: "no_speech",
        code,
        message: "未听到说话内容，请再试一次",
        shouldSuggestAsr: false,
        silent: false,
      }
    case "audio-capture":
      return {
        reason: "audio_capture",
        code,
        message: "未检测到可用麦克风，请检查设备连接或系统权限",
        shouldSuggestAsr: false,
        silent: false,
      }
    case "aborted":
      return {
        reason: "aborted",
        code,
        message: "",
        shouldSuggestAsr: false,
        silent: true,
      }
    default:
      return {
        reason: "failed",
        code,
        message: "语音听写中断，请重试或前往语音设置开启",
        shouldSuggestAsr: true,
        silent: false,
      }
  }
}

const CJK_CHAR_RE = /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/

/** 聚合单次听写事件里的已定稿文本与临时文本（相邻中文不插多余空格）。 */
export function collectBrowserSpeechTranscript(
  results?: SpeechRecognitionResultListLike
): string {
  if (!results || typeof results.length !== "number") return ""
  let out = ""
  for (let i = 0; i < results.length; i += 1) {
    const transcript = results[i]?.[0]?.transcript?.trim()
    if (!transcript) continue
    if (!out) {
      out = transcript
      continue
    }
    const prev = out[out.length - 1] ?? ""
    const next = transcript[0] ?? ""
    out += CJK_CHAR_RE.test(prev) && CJK_CHAR_RE.test(next) ? transcript : ` ${transcript}`
  }
  return out.replace(/\s+/g, " ").trim()
}

/** 单行实时预览仅保留末尾片段，避免听写内容变长导致控件抖动或看不到最新词。 */
export function formatLiveSpeechTail(text: string, maxChars = 18): string {
  const clean = text.replace(/\s+/g, " ").trim()
  if (clean.length <= maxChars) return clean
  return `…${clean.slice(-maxChars)}`
}

const STOP_WAIT_TIMEOUT_MS = 450

/** 启动一次浏览器原生连续听写会话；不支持或启动失败时返回 null 并回调 onError。 */
export function startBrowserSpeechSession(options?: {
  lang?: string
  maxDurationSec?: number
  onTranscript?: (previewText: string) => void
  onMaxDuration?: () => void
  onError?: (error: BrowserSpeechErrorInfo) => void
  onEnd?: (finalText: string) => void
}): BrowserSpeechSessionHandle | null {
  const support = isBrowserSpeechSupported()
  if (!support.supported) {
    const reason = support.reason ?? "unsupported"
    options?.onError?.({
      reason,
      message: getBrowserSpeechFallbackHint(reason),
      shouldSuggestAsr: true,
      silent: false,
    })
    return null
  }

  const Ctor = getSpeechRecognitionCtor()
  if (!Ctor) return null

  let recognition: SpeechRecognitionLike
  try {
    recognition = new Ctor()
  } catch {
    options?.onError?.(mapBrowserSpeechError("unsupported"))
    return null
  }

  recognition.lang = resolveBrowserSpeechLang(options?.lang)
  recognition.continuous = true
  recognition.interimResults = true
  recognition.maxAlternatives = 1

  let latestText = ""
  let settled = false
  let stopping = false
  let cancelled = false
  let failed = false
  let maxTimer: number | null = null
  let stopTimer: number | null = null
  let resolveStop: ((text: string) => void) | null = null

  const clearTimers = () => {
    if (maxTimer !== null) {
      window.clearTimeout(maxTimer)
      maxTimer = null
    }
    if (stopTimer !== null) {
      window.clearTimeout(stopTimer)
      stopTimer = null
    }
  }

  const detach = () => {
    recognition.onresult = null
    recognition.onerror = null
    recognition.onend = null
  }

  const finishStopPromise = () => {
    if (!resolveStop) return
    const resolver = resolveStop
    resolveStop = null
    resolver(latestText.trim())
  }

  const cleanup = () => {
    if (settled) return
    settled = true
    clearTimers()
    detach()
    finishStopPromise()
  }

  recognition.onresult = (event) => {
    if (cancelled) return
    const next = collectBrowserSpeechTranscript(event?.results)
    if (next) {
      latestText = next
      options?.onTranscript?.(next)
    }
  }

  recognition.onerror = (event) => {
    if (cancelled) return
    const mapped = mapBrowserSpeechError(event?.error)
    if (mapped.silent) return
    // 主动停止收口期间收到错误：保留已识别文本并立即结算 stop()，避免挂起或吞终稿
    if (stopping) {
      cleanup()
      return
    }
    failed = true
    cleanup()
    options?.onError?.(mapped)
  }

  recognition.onend = () => {
    const finalText = latestText.trim()
    const shouldNotifyEnd = !cancelled && !stopping && !failed
    cleanup()
    if (shouldNotifyEnd) {
      options?.onEnd?.(finalText)
    }
  }

  try {
    recognition.start()
  } catch {
    cleanup()
    options?.onError?.(mapBrowserSpeechError("failed"))
    return null
  }

  const maxSec = options?.maxDurationSec ?? DEFAULT_BROWSER_SPEECH_MAX_SEC
  if (maxSec > 0) {
    maxTimer = window.setTimeout(() => {
      if (cancelled || settled || stopping) return
      options?.onMaxDuration?.()
    }, maxSec * 1000)
  }

  return {
    stop: () => {
      if (cancelled || settled) {
        return Promise.resolve(cancelled ? "" : latestText.trim())
      }
      if (stopping) {
        return Promise.resolve(latestText.trim())
      }
      stopping = true
      if (maxTimer !== null) {
        window.clearTimeout(maxTimer)
        maxTimer = null
      }
      return new Promise<string>((resolve) => {
        resolveStop = resolve
        stopTimer = window.setTimeout(() => {
          cleanup()
        }, STOP_WAIT_TIMEOUT_MS)
        try {
          recognition.stop()
        } catch {
          cleanup()
        }
      })
    },
    cancel: () => {
      if (cancelled) return
      cancelled = true
      latestText = ""
      clearTimers()
      detach()
      if (!settled) {
        settled = true
        try {
          recognition.abort()
        } catch {
          // 忽略浏览器已停状态重复 abort 抛错
        }
      }
      finishStopPromise()
    },
  }
}
