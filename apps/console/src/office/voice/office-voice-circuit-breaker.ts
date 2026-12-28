/**
 * 办公语音服务端 ASR 短期熔断冷却与零探活自动路由：
 * - 纯前端零后端改造：单次命中连通/鉴权/超时/5xx 失败即冷却 5 分钟，下一次按住自动切浏览器原生听写；
 * - 按配置指纹隔离（providerConfigId + model + label），变更配置或手动重试成功立即清零恢复主通道；
 * - 使用 sessionStorage + 内存双写（隐私模式自动降级纯内存），同标签页刷新防重复撞墙。
 */

export const ASR_CIRCUIT_COOLDOWN_MS = 300_000
export const ASR_CIRCUIT_STORAGE_KEY = "rcodex:office-voice:asr-circuit:v1"

export type VoiceCaptureRoute =
  | "server_asr"
  | "browser_speech"
  | "lan_upload"
  | "unconfigured_guide"

export interface VoiceCircuitState {
  fingerprint: string
  openedAtMs: number
  expiresAtMs: number
  notifiedOnce: boolean
}

export interface VoiceRouteResolution {
  route: VoiceCaptureRoute
  degradedFromAsr: boolean
}

const CIRCUIT_ERROR_CODES = new Set([
  "NETWORK_ERROR",
  "VOICE_PROVIDER_UNAVAILABLE",
  "VOICE_TRANSCRIBE_UNAVAILABLE",
  "VOICE_PROVIDER_TIMEOUT",
  "VOICE_PROVIDER_ERROR",
  "VOICE_AUTH_INVALID",
  "VOICE_QUOTA_EXCEEDED",
  "VOICE_NOT_CONFIGURED",
  "INVALID_VOICE_ENDPOINT",
  "VOICE_ENDPOINT_REDIRECT_BLOCKED",
])

const NON_CIRCUIT_ERROR_CODES = new Set([
  "ABORTED",
  "VOICE_AUDIO_EMPTY",
  "VOICE_AUDIO_TOO_LARGE",
])

let memoryState: VoiceCircuitState | null = null

/** 生成当前语音识别配置指纹；全空时归一为 "default"。 */
export function buildVoiceConfigFingerprint(cfg?: {
  asrProviderConfigId?: string | null
  asrModel?: string | null
  asrProviderLabel?: string | null
} | null): string {
  const raw = `${cfg?.asrProviderConfigId ?? ""}::${cfg?.asrModel ?? ""}::${cfg?.asrProviderLabel ?? ""}`
  return raw === "::::" ? "default" : raw
}

/** 判断转写失败是否应触发服务端 ASR 短期熔断。 */
export function shouldTripAsrCircuit(result: {
  ok?: boolean
  errorCode?: string
  httpStatus?: number
}): boolean {
  if (result.ok) return false
  const code = (result.errorCode ?? "").trim().toUpperCase()
  if (NON_CIRCUIT_ERROR_CODES.has(code)) return false
  if (CIRCUIT_ERROR_CODES.has(code)) return true
  if (result.httpStatus === 400 || result.httpStatus === 413) return false
  if (typeof result.httpStatus === "number") {
    if (result.httpStatus === 0 || result.httpStatus >= 500) return true
    if (result.httpStatus === 401 || result.httpStatus === 403 || result.httpStatus === 429) {
      return true
    }
  }
  return false
}

function readPersistedState(): VoiceCircuitState | null {
  if (memoryState) return memoryState
  if (typeof window === "undefined") return null
  try {
    const raw = window.sessionStorage.getItem(ASR_CIRCUIT_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<VoiceCircuitState>
    if (
      typeof parsed.fingerprint !== "string" ||
      typeof parsed.expiresAtMs !== "number" ||
      typeof parsed.openedAtMs !== "number"
    ) {
      return null
    }
    memoryState = {
      fingerprint: parsed.fingerprint,
      openedAtMs: parsed.openedAtMs,
      expiresAtMs: parsed.expiresAtMs,
      notifiedOnce: Boolean(parsed.notifiedOnce),
    }
    return memoryState
  } catch {
    return null
  }
}

function writePersistedState(state: VoiceCircuitState | null): void {
  memoryState = state
  if (typeof window === "undefined") return
  try {
    if (state) {
      window.sessionStorage.setItem(ASR_CIRCUIT_STORAGE_KEY, JSON.stringify(state))
    } else {
      window.sessionStorage.removeItem(ASR_CIRCUIT_STORAGE_KEY)
    }
  } catch {
    // 隐私模式或存储受限时静默降级为纯内存态
  }
}

/** 打开当前配置指纹的 5 分钟熔断冷却。 */
export function tripAsrCircuit(fingerprint: string, now = Date.now()): void {
  writePersistedState({
    fingerprint,
    openedAtMs: now,
    expiresAtMs: now + ASR_CIRCUIT_COOLDOWN_MS,
    notifiedOnce: false,
  })
}

/** 立即清空熔断状态（保存配置 / 一键配置 / 重试成功时调用）。 */
export function clearAsrCircuit(): void {
  writePersistedState(null)
}

/** 检查指定配置指纹是否处于有效冷却期内；过期或指纹变更自动清零。 */
export function isAsrCircuitOpen(fingerprint: string, now = Date.now()): boolean {
  const current = readPersistedState()
  if (!current) return false
  if (current.fingerprint !== fingerprint || now >= current.expiresAtMs) {
    writePersistedState(null)
    return false
  }
  return true
}

/** 冷却期内仅在首次自动降级时返回 true，防止连续录音反复弹提示。 */
export function consumeAsrDegradeNotice(fingerprint: string, now = Date.now()): boolean {
  if (!isAsrCircuitOpen(fingerprint, now)) return false
  const current = readPersistedState()
  if (!current || current.notifiedOnce) return false
  writePersistedState({ ...current, notifiedOnce: true })
  return true
}

/** 0ms 同步路由决策：严禁在开麦热路径做同步网络探活。 */
export function resolveVoiceCaptureRoute(input: {
  asrReady: boolean
  fingerprint: string
  micSupported: boolean
  browserSpeechSupported: boolean
  now?: number
}): VoiceRouteResolution {
  const circuitOpen = input.asrReady && isAsrCircuitOpen(input.fingerprint, input.now)
  if (input.asrReady && !circuitOpen) {
    return input.micSupported
      ? { route: "server_asr", degradedFromAsr: false }
      : { route: "lan_upload", degradedFromAsr: false }
  }
  if (input.browserSpeechSupported) {
    return { route: "browser_speech", degradedFromAsr: input.asrReady }
  }
  if (!input.micSupported && input.asrReady) {
    return { route: "lan_upload", degradedFromAsr: false }
  }
  return { route: "unconfigured_guide", degradedFromAsr: false }
}
