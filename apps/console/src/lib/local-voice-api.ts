import { requestJson } from "./gateway-api"
import type {
  Presets,
  Probe,
  VoiceSnapshot,
  voicePayload,
} from "./local-voice-component"

const path = "/console-api/system/components/local-voice"
export const localVoiceApi = {
  applyBinding: (input: Record<string, string>, signal: AbortSignal) =>
    requestJson("/office/voice/config", {
      method: "PUT",
      body: JSON.stringify(input),
      signal,
      timeoutMs: 9000,
    }),
  refresh: async (signal: AbortSignal) =>
    (
      await requestJson<{ components: { localVoice?: VoiceSnapshot } }>(
        "/console-api/system/components?probe=0",
        { signal }
      )
    ).components.localVoice,
  presets: (signal: AbortSignal) =>
    requestJson<Presets>(path + "/install-presets", { signal }),
  test: (baseUrl: string, signal: AbortSignal) =>
    requestJson<Probe>(path + "/test", {
      method: "POST",
      body: JSON.stringify({ baseUrl }),
      signal,
      timeoutMs: 9000,
    }),
  save: (input: ReturnType<typeof voicePayload>, signal: AbortSignal) =>
    requestJson<{ component: VoiceSnapshot }>(path, {
      method: "PUT",
      body: JSON.stringify(input),
      signal,
      timeoutMs: 15000,
    }),
}
