import * as React from "react"
import {
  fetchOfficeVoiceConfig,
  type OfficeVoiceConfig,
} from "@/office/office-api"
import { clearAsrCircuit } from "@/office/voice/office-voice-circuit-breaker"

export const OFFICE_VOICE_UPDATED_EVENT = "rcodex:office-voice-updated"
export const OFFICE_VOICE_RECORDING_START_EVENT = "rcodex:office-voice-recording-start"

let cachedVoiceConfig: OfficeVoiceConfig | null = null
let inflightPromise: Promise<OfficeVoiceConfig | null> | null = null

/** 广播最新的云语音配置到全部挂载点，避免各视图重复请求。 */
export function publishOfficeVoiceConfig(cfg: OfficeVoiceConfig): void {
  cachedVoiceConfig = cfg
  clearAsrCircuit()
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(OFFICE_VOICE_UPDATED_EVENT, { detail: cfg }))
  }
}

/** 广播开始录音事件，通知播报条自动暂停（播录互斥，杜绝回声）。 */
export function emitOfficeVoiceRecordingStarted(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(OFFICE_VOICE_RECORDING_START_EVENT))
  }
}

async function loadSharedVoiceConfig(force = false): Promise<OfficeVoiceConfig | null> {
  if (!force && cachedVoiceConfig) return cachedVoiceConfig
  if (!force && inflightPromise) return inflightPromise
  inflightPromise = fetchOfficeVoiceConfig()
    .then((cfg) => {
      if (cfg) cachedVoiceConfig = cfg
      return cfg
    })
    .finally(() => {
      inflightPromise = null
    })
  return inflightPromise
}

/** 全局共享办公语音配置与就绪状态 Hook。 */
export function useOfficeVoiceStatus(): {
  config: OfficeVoiceConfig | null
  loaded: boolean
  refresh: () => Promise<OfficeVoiceConfig | null>
} {
  const [config, setConfig] = React.useState<OfficeVoiceConfig | null>(cachedVoiceConfig)
  const [loaded, setLoaded] = React.useState<boolean>(Boolean(cachedVoiceConfig))

  React.useEffect(() => {
    let alive = true
    void loadSharedVoiceConfig(false).then((cfg) => {
      if (!alive) return
      if (cfg) setConfig(cfg)
      setLoaded(true)
    })
    const onUpdated = (e: Event) => {
      const detail = (e as CustomEvent<OfficeVoiceConfig>).detail
      if (detail) {
        cachedVoiceConfig = detail
        setConfig(detail)
        setLoaded(true)
      }
    }
    window.addEventListener(OFFICE_VOICE_UPDATED_EVENT, onUpdated)
    return () => {
      alive = false
      window.removeEventListener(OFFICE_VOICE_UPDATED_EVENT, onUpdated)
    }
  }, [])

  const refresh = React.useCallback(async () => {
    const next = await loadSharedVoiceConfig(true)
    if (next) setConfig(next)
    setLoaded(true)
    return next
  }, [])

  return { config, loaded, refresh }
}
