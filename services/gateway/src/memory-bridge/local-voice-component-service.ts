import type { OfficeBootstrapStore } from "../office/office-bootstrap.js";
import { assertSafeVoiceEndpoint } from "../office/voice-provider.js";
import type { StoredProviderConfig } from "../provider-config.js";
import type { UnifiedProviderConfigService } from "../unified-provider-config-service.js";
import { hostMemoryProbe } from "./host-memory-probe.js";
import { defaults, probeVoice } from "./local-voice-probe.js";
import {
  maskApiKey, SystemComponentValidationError, validateAndNormalizeOpenVikingBaseUrl,
  type PersistedLocalVoiceComponentConfig as Config, type SystemComponentsStore,
} from "./system-components-store.js";

const root = "http://127.0.0.1:8789";
type Input = Record<string, unknown>;
type Status = Awaited<ReturnType<typeof probeVoice>>;
// 旧文档仅存总开关。读取时补齐分项，写入时由分项反推总开关。
function bindingFlags(config: Config, input: Input = {}) {
  const fallback = config.autoBindOfficeVoice ?? true;
  const legacy = input.bindAsr === undefined && input.bindTts === undefined
    && typeof input.autoBindOfficeVoice === "boolean" ? input.autoBindOfficeVoice : undefined;
  const bindAsr = typeof input.bindAsr === "boolean" ? input.bindAsr : legacy ?? config.bindAsr ?? fallback;
  const bindTts = typeof input.bindTts === "boolean" ? input.bindTts : legacy ?? config.bindTts ?? fallback;
  return { bindAsr, bindTts, autoBindOfficeVoice: bindAsr || bindTts };
}

const busy = new WeakSet<SystemComponentsStore>();

function normalize(raw: unknown) {
  try {
    if (typeof raw === "string" && /^https?:\/\//i.test(raw.trim()) && !/[?#\\]/.test(raw)) {
      const url = validateAndNormalizeOpenVikingBaseUrl(raw);
      if (url && !new URL(url).hostname.endsWith(".") && !new URL(url).hostname.startsWith("[::ffff:")) return assertSafeVoiceEndpoint(url).replace(/\/v1$/, "");
    }
  } catch { /* 转换为本组件错误码 */ }
  throw new SystemComponentValidationError("语音服务地址无效。", "local_voice_invalid_url");
}

function matches(p: StoredProviderConfig | undefined, base: string) {
  return !!p && (p.type === "openai-compatible" || (p.type === "voice-service" && p.voiceProtocol === "openai-compatible"))
    && (p.type !== "openai-compatible" || !p.voucherMeta) && p.baseUrl.replace(/\/+$/, "") === base + "/v1";
}

export class LocalVoiceComponentService {
  constructor(private store: SystemComponentsStore, private providers: UnifiedProviderConfigService,
    private office: OfficeBootstrapStore) {}

  private find(base: string, id?: string) {
    const managed = id ? this.providers.getStored(id) : undefined;
    if (matches(managed, base)) return managed;
    // 禁止把用户指定的任意云端地址当作可停用的既有本机源。
    if (!["127.0.0.1", "localhost", "[::1]"].includes(new URL(base).hostname)) return undefined;
    const candidates = this.providers.getAllProviders().filter(p => matches(p, base));
    return candidates.find(p => p.enabled) ?? candidates[0];
  }

  private async current() {
    const saved = (await this.store.loadDocument())?.components.localVoice;
    if (saved) return { config: { ...saved, ...bindingFlags(saved), baseUrl: normalize(saved.baseUrl) }, saved: true };
    const provider = this.find(root);
    const config: Config = {
      enabled: !!provider?.enabled, baseUrl: root, autoBindOfficeVoice: true,
      managedProviderId: provider?.enabled ? provider.id : undefined,
      apiKey: provider?.apiKey === "local-sidecar" ? undefined : provider?.apiKey,
      asrModel: defaults.asrModel, ttsModel: defaults.ttsModel, updatedAt: "",
    };
    return { config: { ...config, ...bindingFlags(config) }, saved: false };
  }

  private merge(previous: Config, input: Input): Config {
    const invalid = new SystemComponentValidationError("语音配置参数无效。", "local_voice_config_invalid");
    for (const k of ["enabled", "clearApiKey", "autoBindOfficeVoice", "bindAsr", "bindTts", "overwriteExistingCloudAsr", "overwriteExistingCloudTts"]) {
      if (input[k] !== undefined && typeof input[k] !== "boolean") throw invalid;
    }
    const baseUrl = input.baseUrl === undefined ? previous.baseUrl : normalize(input.baseUrl);
    const same = baseUrl === previous.baseUrl;
    const key = input.apiKey;
    const existing = same ? previous.apiKey : undefined;
    if (key != null && (typeof key !== "string" || /[\r\n•*]/.test(key) || key.length > 2048)) throw invalid;
    return { ...previous, baseUrl,
      enabled: typeof input.enabled === "boolean" ? input.enabled : previous.enabled,
      ...bindingFlags(previous, input),
      managedProviderId: same ? previous.managedProviderId : undefined,
      apiKey: input.clearApiKey || key === null ? undefined : typeof key === "string" ? key.trim() || undefined
        : existing === "local-sidecar" ? undefined : existing,
      updatedAt: new Date().toISOString() };
  }

  async test(input: Input) {
    return probeVoice(this.merge((await this.current()).config, input));
  }

  private async view(config: Config, saved: boolean, status: Status | null) {
    const { apiKey, ...fields } = config;
    const source = saved ? "ui" : config.enabled || status?.ok ? "detected" : "default";
    const vs = (await this.office.readPreset()).voiceSettings;
    const slot = (id?: string) => {
      const p = id ? this.providers.getStored(id) : undefined;
      const bound = !!id && id === config.managedProviderId && matches(p, config.baseUrl);
      return { bound, other: !bound && !!(p?.enabled && p.apiKey?.trim()), name: p?.displayName ?? null };
    };
    const a = slot(vs.asrProviderConfigId), t = slot(vs.ttsProviderConfigId);
    return { source, config: { ...fields, source, ...maskApiKey(apiKey) }, status,
      binding: { asrBound: a.bound, ttsBound: t.bound, asrBoundToOtherCloud: a.other, ttsBoundToOtherCloud: t.other,
        asrProviderName: a.name, ttsProviderName: t.name }, hostMemory: status?.hostMemory ?? hostMemoryProbe() };
  }

  async snapshot(probe: boolean) {
    const { config, saved } = await this.current();
    return this.view(config, saved, probe ? await probeVoice(config) : null);
  }

  async update(input: Input) {
    if (busy.has(this.store)) throw new SystemComponentValidationError("语音配置正在保存。", "local_voice_busy", 409);
    busy.add(this.store);
    try {
      const { config: previous } = await this.current();
      const config = this.merge(previous, input);
      const status = config.enabled ? await probeVoice(config) : null;
      if (status && !status.ok) throw new SystemComponentValidationError("未检测到可用语音服务。", "local_voice_unavailable", 422);
      const old = previous.managedProviderId ? this.providers.getStored(previous.managedProviderId) : undefined;
      const retire = matches(old, previous.baseUrl) && (!config.enabled || config.baseUrl !== previous.baseUrl) ? old : undefined;
      if (config.enabled) {
        const p = this.find(config.baseUrl, config.managedProviderId);
        if (p?.apiKey && p.apiKey !== "local-sidecar" && input.apiKey === undefined && !input.clearApiKey && !config.apiKey) {
          config.apiKey = p.apiKey;
        }
        const models = [...new Set([...(p?.models ?? []), config.asrModel, config.ttsModel, "edge-tts"])];
        const patch = { enabled: true, models, apiKey: config.apiKey ?? "local-sidecar" };
        config.managedProviderId = p ? this.providers.save(p.id, patch).id : this.providers.create({
          ...patch, displayName: "本机语音引擎", type: "voice-service", voiceProtocol: "openai-compatible",
          baseUrl: config.baseUrl + "/v1",
        }).id;
      }
      const id = config.managedProviderId;
      await this.office.updateVoiceConfig({}, undefined, vs => {
        const patch: Input = {};
        for (const kind of ["asr", "tts"] as const) {
          const field = `${kind}ProviderConfigId` as const;
          const current = vs[field];
          const p = current ? this.providers.getStored(current) : undefined;
          const retiring = !!retire && current === retire.id && matches(p, previous.baseUrl);
          if (retiring) patch[field] = null;
          const wanted = kind === "asr" ? config.bindAsr : config.bindTts;
          if (!wanted) {
            if (id && current === id && matches(p, config.baseUrl)) patch[field] = null;
            continue;
          }
          if (!status?.[`${kind}Ready`]) continue;
          const force = kind === "asr" ? input.overwriteExistingCloudAsr : input.overwriteExistingCloudTts;
          if (!retiring && p?.enabled && p.apiKey?.trim() && current !== id && !force) continue;
          patch[field] = id;
          patch[`${kind}Model`] = config[`${kind}Model`];
        }
        return patch;
      });
      if (retire && matches(this.providers.getStored(retire.id), previous.baseUrl)) {
        this.providers.save(retire.id, { enabled: false });
      }
      await this.store.saveLocalVoiceConfig(config);
      const component = await this.view(config, true, status);
      return { ok: true, component, bindingResult: component.binding };
    } finally { busy.delete(this.store); }
  }
}
