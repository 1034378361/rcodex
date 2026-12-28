import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { hostMemoryProbe } from "./host-memory-probe.js";
import type { PersistedLocalVoiceComponentConfig as Config } from "./system-components-store.js";

export const defaults = {
  host: "127.0.0.1", port: 8789, installDir: "~/.rcodex/local-voice", modelSource: "modelscope",
  asrModel: "sensevoice-small", ttsModel: "tts-1", estimatedDiskMb: 300, estimatedRamMb: 500,
};

export function localVoicePresets() {
  const localScriptPath = ["../local-voice/", "../../../../scripts/local-voice/"]
    .map(dir => fileURLToPath(new URL(dir + "install-local-voice.sh", import.meta.url))).find(p => existsSync(p));
  return { ok: true, defaults, platformHint: process.platform, hasSystemd: existsSync("/run/systemd/system"),
    hostMemory: hostMemoryProbe(), localScriptPath: localScriptPath ?? null };
}

async function readProbe(url: string, signal: AbortSignal, key?: string) {
  try {
    const response = await fetch(url, { signal, redirect: "error",
      headers: key ? { Authorization: "Bearer " + key } : {} });
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > 65536) return;
      chunks.push(Buffer.from(chunk));
    }
    const data = JSON.parse(Buffer.concat(chunks).toString());
    if (data && typeof data === "object" && !Array.isArray(data)) return data as Record<string, unknown>;
  } catch { /* 上游报错、超时、非 JSON 均按单项不可用处理，不回显响应内容。 */ }
  return undefined;
}

export async function probeVoice(config: Config) {
  const start = performance.now();
  const signal = AbortSignal.timeout(3500);
  const [health, catalog] = await Promise.all(["/health", "/v1/models"].map(
    path => readProbe(config.baseUrl + path, signal, config.apiKey)));
  const safe = (s: unknown): s is string => typeof s === "string" && /^[\w.:-]{1,96}$/.test(s)
    && !(config.apiKey && s.includes(config.apiKey));
  const models: string[] = Array.isArray(catalog?.data)
    ? catalog.data.map(m => m?.id).filter(safe).slice(0, 100) : [];
  const asr = health?.asrReady ?? health?.asr_ready;
  const tts = health?.ttsReady ?? health?.tts_ready;
  const healthy = health?.ok === true || ["ok", "healthy", "ready"].includes(String(health?.status));
  const asrReady = typeof asr === "boolean" ? asr : models.includes(config.asrModel) || (healthy && !catalog);
  const ttsReady = typeof tts === "boolean" ? tts : models.some(m => [config.ttsModel, "edge-tts"].includes(m));
  const ok = asrReady || ttsReady;
  const engine = health?.ttsEngine ?? health?.tts_engine;
  return { ok, reachable: Boolean(health || catalog), asrReady, ttsReady, asrModel: config.asrModel,
    ttsEngine: safe(engine) ? engine : ttsReady ? "edge-tts" : null, models,
    latencyMs: Math.round(performance.now() - start), error: ok ? null : "local_voice_unavailable",
    hostMemory: hostMemoryProbe() };
}
