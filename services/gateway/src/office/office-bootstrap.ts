import { execFile } from "node:child_process";
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import {
  calculateTokenCost,
  createFallbackPricingCatalog,
  createModelPricingLookup,
  type ModelPricingCatalogService,
} from "../model-pricing-catalog.js";
import type { UsageLedgerStore } from "../usage-ledger.js";
import type { StoredProviderConfig } from "../provider-config.js";
import {
  assertNoLegacyOfficePreset,
  normalizeHotwords,
  OFFICE_DEFAULT_ASR_MODEL,
  OFFICE_DEFAULT_TTS_MODEL,
  OFFICE_DEFAULT_USD_TO_CNY_RATE,
  OFFICE_DEFAULT_VOICE_ID,
  OFFICE_MAX_USAGE_MONTHS,
  OfficeActionError,
  parseBuiltinPluginsPreference,
  parsePreferredShell,
  resolveOfficeDataDir,
  resolveVoiceProtocol,
  type BuiltinCapabilityPluginId,
  type BuiltinPluginsPreferenceMap,
  type OfficeBootstrapView,
  type OfficeBudgetState,
  type OfficeCredentialsPayload,
  type OfficeMonthlyMediaBucket,
  type OfficeMonthlyUsageView,
  type OfficePreferredShell,
  type OfficeVoiceConfigPublicView,
  type OfficeVoicePresetSettings,
  type OfficeVoiceReadinessView,
  type OfficeWorkspacePresetFile,
} from "./office-types.js";
import {
  buildVoiceReadinessView,
  getRecommendedVoiceDefaults,
  isVoiceCapableProvider,
  OFFICE_VOICE_PRESETS,
  recommendVoiceProvider,
  resolveProviderVoiceProtocol,
} from "./voice-protocol-adapters.js";
import type { VoiceServiceProtocol } from "../provider-config.js";

const execFileAsync = promisify(execFile);

export const OFFICE_PRESET_FILE_NAME = "workspace.preset.json";
export const OFFICE_CREDENTIALS_FILE_NAME = "credentials.local.enc";
export const OFFICE_CREDENTIALS_KEY_FILE_NAME = "credentials.key";
export const OFFICE_MEDIA_USAGE_FILE_NAME = "voice-usage.json";

const BINARY_PROBE_CACHE_TTL_MS = 5 * 60 * 1000;
const MONTH_KEY_RE = /^\d{4}-\d{2}$/;

interface MediaUsageDocument {
  schemaVersion: 1;
  months: Record<string, OfficeMonthlyMediaBucket>;
  updatedAt: string;
}

interface EncryptedLocalEnvelope {
  v: 1;
  alg: "aes-256-gcm";
  iv: string;
  tag: string;
  ciphertext: string;
}

interface BinaryProbeCache {
  checkedAt: number;
  libreOfficeAvailable: boolean;
  popplerAvailable: boolean;
}

function defaultVoiceSettings(): OfficeVoicePresetSettings {
  return {
    provider: "bailian",
    asrModel: OFFICE_DEFAULT_ASR_MODEL,
    ttsModel: OFFICE_DEFAULT_TTS_MODEL,
    voiceId: OFFICE_DEFAULT_VOICE_ID,
    speed: 1,
    autoPolish: true,
    asrLanguage: "zh-CN",
    directSendVoice: false,
    defaultMuteVoice: true,
  };
}

function defaultWorkspacePreset(nowIso = new Date().toISOString()): OfficeWorkspacePresetFile {
  return {
    schemaVersion: 1,
    preferredShell: "unset",
    hotwords: [],
    templates: [],
    botsPreset: [],
    masterTemplates: [],
    voiceSettings: defaultVoiceSettings(),
    updatedAt: nowIso,
  };
}

function defaultCredentialsPayload(nowIso = new Date().toISOString()): OfficeCredentialsPayload {
  return {
    schemaVersion: 1,
    updatedAt: nowIso,
  };
}

function currentMonthKey(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  return `${year}-${month}`;
}

function roundCny(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.round(value * 10000) / 10000;
}

async function atomicWriteFileSecure(filePath: string, content: string | Buffer): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  await fs.writeFile(tmpPath, content, { mode: 0o600 });
  await fs.rename(tmpPath, filePath);
  await fs.chmod(filePath, 0o600).catch(() => undefined);
}

async function readTextIfExists(filePath: string): Promise<string | undefined> {
  try {
    return await fs.readFile(filePath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return undefined;
    throw error;
  }
}

async function probeBinary(cmd: string, args: readonly string[] = ["--version"]): Promise<boolean> {
  try {
    await execFileAsync(cmd, [...args], { timeout: 1500 });
    return true;
  } catch {
    return false;
  }
}

export interface OfficeBootstrapRuntimeInput {
  hasLegacyDevHistory: boolean;
  hasConfiguredModel: boolean;
  connectionMode: "local" | "relay_e2ee";
  estimatedRttMs?: number;
  pendingL3Count?: number;
  imageEditConfigured?: boolean;
  voiceConfigured?: boolean;
  voiceStatus?: OfficeVoiceReadinessView;
}

export type OfficeProviderLookup = (providerConfigId: string) => StoredProviderConfig | undefined;

function isUsableVoiceProvider(provider: StoredProviderConfig | undefined): provider is StoredProviderConfig {
  return Boolean(provider && provider.enabled !== false && typeof provider.apiKey === "string" && provider.apiKey.trim());
}

/**
 * 办公壳核心状态存储：
 * - 物理拆分业务资产（workspace.preset.json）与加密凭据（credentials.local.enc）；
 * - 严格拒绝历史 officePreset 二级字段；
 * - 维护语音/生图月度估算费用桶（上限 24 个月），并与 LLM Token 账本合并。
 */
export class OfficeBootstrapStore {
  readonly officeDir: string;
  readonly presetFilePath: string;
  readonly credentialsFilePath: string;
  readonly credentialsKeyPath: string;
  readonly mediaUsageFilePath: string;
  private writeQueue: Promise<unknown> = Promise.resolve();
  private probeCache?: BinaryProbeCache;
  private readonly customBinaryProbe?: () => Promise<{ libreOfficeAvailable: boolean; popplerAvailable: boolean }>;

  constructor(
    dataDir: string,
    options?: {
      binaryProbe?: () => Promise<{ libreOfficeAvailable: boolean; popplerAvailable: boolean }>;
    },
  ) {
    this.officeDir = resolveOfficeDataDir(dataDir);
    this.presetFilePath = path.join(this.officeDir, OFFICE_PRESET_FILE_NAME);
    this.credentialsFilePath = path.join(this.officeDir, OFFICE_CREDENTIALS_FILE_NAME);
    this.credentialsKeyPath = path.join(this.officeDir, OFFICE_CREDENTIALS_KEY_FILE_NAME);
    this.mediaUsageFilePath = path.join(this.officeDir, OFFICE_MEDIA_USAGE_FILE_NAME);
    this.customBinaryProbe = options?.binaryProbe;
  }

  private runSerialized<T>(task: () => Promise<T>): Promise<T> {
    const next = this.writeQueue.catch(() => undefined).then(task);
    this.writeQueue = next;
    return next;
  }

  private async loadOrCreateLocalKey(): Promise<Buffer> {
    const envSecret = process.env.RCODEX_OFFICE_CRED_KEY?.trim();
    if (envSecret) {
      return scryptSync(envSecret, "rcodex-office-local-cred-v1", 32);
    }
    const existing = await readTextIfExists(this.credentialsKeyPath);
    if (existing) {
      const buf = Buffer.from(existing.trim(), "base64");
      if (buf.length === 32) return buf;
    }
    const fresh = randomBytes(32);
    await atomicWriteFileSecure(this.credentialsKeyPath, fresh.toString("base64"));
    return fresh;
  }

  private encryptCredentials(payload: OfficeCredentialsPayload, key: Buffer): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    const plaintext = Buffer.from(JSON.stringify(payload), "utf8");
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const tag = cipher.getAuthTag();
    const env: EncryptedLocalEnvelope = {
      v: 1,
      alg: "aes-256-gcm",
      iv: iv.toString("base64"),
      tag: tag.toString("base64"),
      ciphertext: ciphertext.toString("base64"),
    };
    return JSON.stringify(env);
  }

  private decryptCredentials(raw: string, key: Buffer): OfficeCredentialsPayload {
    const parsed = JSON.parse(raw) as Partial<EncryptedLocalEnvelope>;
    if (parsed.v !== 1 || parsed.alg !== "aes-256-gcm" || !parsed.iv || !parsed.tag || !parsed.ciphertext) {
      throw new OfficeActionError({
        statusCode: 500,
        errorCode: "CREDENTIALS_CORRUPTED",
        userMessage: "本机凭据文件格式异常，请重新配置云语音密钥。",
        retryable: false,
      });
    }
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(parsed.iv, "base64"));
    decipher.setAuthTag(Buffer.from(parsed.tag, "base64"));
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(parsed.ciphertext, "base64")),
      decipher.final(),
    ]);
    const payload = JSON.parse(plaintext.toString("utf8")) as Partial<OfficeCredentialsPayload>;
    return {
      schemaVersion: 1,
      ...(typeof payload.voiceApiKey === "string" && payload.voiceApiKey ? { voiceApiKey: payload.voiceApiKey } : {}),
      ...(typeof payload.voiceVoucherCode === "string" && payload.voiceVoucherCode ? { voiceVoucherCode: payload.voiceVoucherCode } : {}),
      ...(typeof payload.voiceEndpoint === "string" && payload.voiceEndpoint ? { voiceEndpoint: payload.voiceEndpoint } : {}),
      ...(payload.extraSecrets && typeof payload.extraSecrets === "object" ? { extraSecrets: { ...payload.extraSecrets } } : {}),
      updatedAt: typeof payload.updatedAt === "string" ? payload.updatedAt : new Date().toISOString(),
    };
  }

  async readPreset(): Promise<OfficeWorkspacePresetFile> {
    const raw = await readTextIfExists(this.presetFilePath);
    if (!raw) return defaultWorkspacePreset();
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const shellRaw = parsed.preferredShell;
      const preferredShell: OfficePreferredShell =
        shellRaw === "office" || shellRaw === "dev" || shellRaw === "unset" ? shellRaw : "unset";
      const softBudget =
        typeof parsed.softBudgetCny === "number" && Number.isFinite(parsed.softBudgetCny) && parsed.softBudgetCny > 0
          ? Math.round(parsed.softBudgetCny * 100) / 100
          : undefined;
      const vs = parsed.voiceSettings && typeof parsed.voiceSettings === "object"
        ? (parsed.voiceSettings as Partial<OfficeVoicePresetSettings>)
        : {};
      return {
        schemaVersion: 1,
        preferredShell,
        ...(softBudget !== undefined ? { softBudgetCny: softBudget } : {}),
        hotwords: normalizeHotwords(parsed.hotwords),
        templates: Array.isArray(parsed.templates) ? parsed.templates.slice(0, 200) : [],
        botsPreset: Array.isArray(parsed.botsPreset) ? parsed.botsPreset.slice(0, 100) : [],
        masterTemplates: Array.isArray(parsed.masterTemplates)
          ? parsed.masterTemplates.filter((x): x is string => typeof x === "string").slice(0, 100)
          : [],
        voiceSettings: {
          ...(typeof vs.asrProviderConfigId === "string" && vs.asrProviderConfigId.trim()
            ? { asrProviderConfigId: vs.asrProviderConfigId.trim().slice(0, 128) }
            : {}),
          asrModel: typeof vs.asrModel === "string" && vs.asrModel.trim()
            ? vs.asrModel.trim().slice(0, 80)
            : OFFICE_DEFAULT_ASR_MODEL,
          ...(typeof vs.ttsProviderConfigId === "string" && vs.ttsProviderConfigId.trim()
            ? { ttsProviderConfigId: vs.ttsProviderConfigId.trim().slice(0, 128) }
            : {}),
          ttsModel: typeof vs.ttsModel === "string" && vs.ttsModel.trim()
            ? vs.ttsModel.trim().slice(0, 80)
            : OFFICE_DEFAULT_TTS_MODEL,
          voiceId: typeof vs.voiceId === "string" && vs.voiceId.trim() ? vs.voiceId.trim().slice(0, 64) : "longxiaochun",
          speed: typeof vs.speed === "number" && Number.isFinite(vs.speed) ? Math.max(0.5, Math.min(2, vs.speed)) : 1,
          autoPolish: vs.autoPolish !== false,
          asrLanguage: vs.asrLanguage === "en-US" || vs.asrLanguage === "auto" ? vs.asrLanguage : "zh-CN",
          directSendVoice: vs.directSendVoice === true,
          defaultMuteVoice: vs.defaultMuteVoice !== false,
          ...(vs.provider === "custom" || vs.provider === "bailian" ? { provider: vs.provider } : {}),
        },
        ...(typeof parsed.morningBriefReadyAt === "string" ? { morningBriefReadyAt: parsed.morningBriefReadyAt } : {}),
        ...(parsed.builtinPlugins !== undefined
          ? (() => {
              const bp = parseBuiltinPluginsPreference(parsed.builtinPlugins, { strict: false });
              return Object.keys(bp).length > 0 ? { builtinPlugins: bp } : {};
            })()
          : {}),
        updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : new Date().toISOString(),
      };
    } catch {
      return defaultWorkspacePreset();
    }
  }

  async writePreset(preset: OfficeWorkspacePresetFile): Promise<void> {
    assertNoLegacyOfficePreset(preset);
    const sanitized: OfficeWorkspacePresetFile = {
      schemaVersion: 1,
      preferredShell: parsePreferredShell(preset.preferredShell),
      ...(preset.softBudgetCny !== undefined && Number.isFinite(preset.softBudgetCny) && preset.softBudgetCny > 0
        ? { softBudgetCny: Math.round(preset.softBudgetCny * 100) / 100 }
        : {}),
      hotwords: normalizeHotwords(preset.hotwords),
      templates: Array.isArray(preset.templates) ? preset.templates.slice(0, 200) : [],
      botsPreset: Array.isArray(preset.botsPreset) ? preset.botsPreset.slice(0, 100) : [],
      masterTemplates: Array.isArray(preset.masterTemplates)
        ? preset.masterTemplates.filter((x): x is string => typeof x === "string").slice(0, 100)
        : [],
      voiceSettings: {
        ...(preset.voiceSettings.asrProviderConfigId?.trim()
          ? { asrProviderConfigId: preset.voiceSettings.asrProviderConfigId.trim().slice(0, 128) }
          : {}),
        asrModel: (preset.voiceSettings.asrModel || "").trim().slice(0, 80) || OFFICE_DEFAULT_ASR_MODEL,
        ...(preset.voiceSettings.ttsProviderConfigId?.trim()
          ? { ttsProviderConfigId: preset.voiceSettings.ttsProviderConfigId.trim().slice(0, 128) }
          : {}),
        ttsModel: (preset.voiceSettings.ttsModel || "").trim().slice(0, 80) || OFFICE_DEFAULT_TTS_MODEL,
        voiceId: preset.voiceSettings.voiceId.trim().slice(0, 64) || "longxiaochun",
        speed: Math.max(0.5, Math.min(2, Number(preset.voiceSettings.speed) || 1)),
        autoPolish: preset.voiceSettings.autoPolish !== false,
        asrLanguage: preset.voiceSettings.asrLanguage === "en-US" || preset.voiceSettings.asrLanguage === "auto"
          ? preset.voiceSettings.asrLanguage
          : "zh-CN",
        directSendVoice: preset.voiceSettings.directSendVoice === true,
        defaultMuteVoice: preset.voiceSettings.defaultMuteVoice !== false,
        ...(preset.voiceSettings.provider ? { provider: preset.voiceSettings.provider } : {}),
      },
      ...(preset.morningBriefReadyAt ? { morningBriefReadyAt: preset.morningBriefReadyAt } : {}),
      ...(preset.builtinPlugins && Object.keys(preset.builtinPlugins).length > 0
        ? { builtinPlugins: parseBuiltinPluginsPreference(preset.builtinPlugins, { strict: false }) }
        : {}),
      updatedAt: new Date().toISOString(),
    };
    await atomicWriteFileSecure(this.presetFilePath, JSON.stringify(sanitized, null, 2));
  }

  async hasExistingCredentials(): Promise<boolean> {
    const creds = await this.readCredentials();
    return Boolean(
      creds.voiceApiKey
      || creds.voiceVoucherCode
      || creds.voiceEndpoint
      || (creds.extraSecrets && Object.keys(creds.extraSecrets).length > 0),
    );
  }

  async readCredentials(): Promise<OfficeCredentialsPayload> {
    const raw = await readTextIfExists(this.credentialsFilePath);
    if (!raw) return defaultCredentialsPayload();
    try {
      const key = await this.loadOrCreateLocalKey();
      return this.decryptCredentials(raw, key);
    } catch {
      return defaultCredentialsPayload();
    }
  }

  async writeCredentials(payload: OfficeCredentialsPayload): Promise<void> {
    const key = await this.loadOrCreateLocalKey();
    const normalized: OfficeCredentialsPayload = {
      schemaVersion: 1,
      ...(payload.voiceApiKey?.trim() ? { voiceApiKey: payload.voiceApiKey.trim() } : {}),
      ...(payload.voiceVoucherCode?.trim() ? { voiceVoucherCode: payload.voiceVoucherCode.trim() } : {}),
      ...(payload.voiceEndpoint?.trim() ? { voiceEndpoint: payload.voiceEndpoint.trim() } : {}),
      ...(payload.extraSecrets && Object.keys(payload.extraSecrets).length > 0
        ? { extraSecrets: { ...payload.extraSecrets } }
        : {}),
      updatedAt: new Date().toISOString(),
    };
    const encrypted = this.encryptCredentials(normalized, key);
    await atomicWriteFileSecure(this.credentialsFilePath, encrypted);
  }

  async updatePreferences(input: Record<string, unknown>): Promise<OfficeWorkspacePresetFile> {
    assertNoLegacyOfficePreset(input);
    return this.runSerialized(async () => {
      const current = await this.readPreset();
      const nextPreferred = input.preferredShell !== undefined
        ? parsePreferredShell(input.preferredShell)
        : current.preferredShell;
      let nextSoftBudget = current.softBudgetCny;
      if (input.softBudgetCny === null) {
        nextSoftBudget = undefined;
      } else if (input.softBudgetCny !== undefined) {
        if (typeof input.softBudgetCny !== "number" || !Number.isFinite(input.softBudgetCny) || input.softBudgetCny <= 0 || input.softBudgetCny > 10_000_000) {
          throw new OfficeActionError({
            statusCode: 400,
            errorCode: "INVALID_SOFT_BUDGET",
            userMessage: "月度预算提醒阈值须为正数。",
            retryable: false,
          });
        }
        nextSoftBudget = Math.round(input.softBudgetCny * 100) / 100;
      }
      let nextBuiltinPlugins: BuiltinPluginsPreferenceMap | undefined = current.builtinPlugins;
      if (input.builtinPlugins === null) {
        nextBuiltinPlugins = undefined;
      } else if (input.builtinPlugins !== undefined) {
        const patch = parseBuiltinPluginsPreference(input.builtinPlugins, { strict: true });
        const merged: BuiltinPluginsPreferenceMap = { ...(current.builtinPlugins ?? {}) };
        for (const [id, state] of Object.entries(patch)) {
          const pluginId = id as BuiltinCapabilityPluginId;
          merged[pluginId] = { ...(merged[pluginId] ?? {}), ...state };
        }
        nextBuiltinPlugins = Object.keys(merged).length > 0 ? merged : undefined;
      }
      const next: OfficeWorkspacePresetFile = {
        ...current,
        preferredShell: nextPreferred,
        ...(nextSoftBudget !== undefined ? { softBudgetCny: nextSoftBudget } : { softBudgetCny: undefined }),
        ...(nextBuiltinPlugins !== undefined ? { builtinPlugins: nextBuiltinPlugins } : { builtinPlugins: undefined }),
        updatedAt: new Date().toISOString(),
      };
      if (nextSoftBudget === undefined) delete next.softBudgetCny;
      if (nextBuiltinPlugins === undefined) delete next.builtinPlugins;
      await this.writePreset(next);
      return next;
    });
  }

  async probeHostCapabilities(): Promise<{ libreOfficeAvailable: boolean; popplerAvailable: boolean }> {
    const now = Date.now();
    if (this.probeCache && now - this.probeCache.checkedAt < BINARY_PROBE_CACHE_TTL_MS) {
      return {
        libreOfficeAvailable: this.probeCache.libreOfficeAvailable,
        popplerAvailable: this.probeCache.popplerAvailable,
      };
    }
    const result = this.customBinaryProbe
      ? await this.customBinaryProbe()
      : {
          libreOfficeAvailable: await probeBinary("soffice", ["--version"]),
          // Poppler 的 pdftoppm 不识别 --version（退出码 1），仅支持 -v。
          popplerAvailable: await probeBinary("pdftoppm", ["-v"]),
        };
    this.probeCache = { checkedAt: now, ...result };
    return result;
  }

  async getBootstrap(input: OfficeBootstrapRuntimeInput): Promise<OfficeBootstrapView> {
    const [preset, creds, hostBins] = await Promise.all([
      this.readPreset(),
      this.readCredentials(),
      this.probeHostCapabilities(),
    ]);
    const estimatedRttMs = Math.max(0, Math.round(input.estimatedRttMs ?? (input.connectionMode === "local" ? 5 : 85)));
    const dataSaverRecommended = input.connectionMode === "relay_e2ee" || estimatedRttMs >= 150;
    const morningBriefReady = Boolean(
      preset.morningBriefReadyAt
      && preset.morningBriefReadyAt.slice(0, 10) === new Date().toISOString().slice(0, 10),
    );
    const imageEditConfigured = Boolean(input.imageEditConfigured);
    const imageEditMode = imageEditConfigured ? "inpaint_ready" as const : "agent_regen_fallback" as const;
    return {
      preferredShell: preset.preferredShell,
      hasLegacyDevHistory: input.hasLegacyDevHistory,
      hasConfiguredModel: input.hasConfiguredModel,
      connection: {
        mode: input.connectionMode,
        estimatedRttMs,
        dataSaverRecommended,
      },
      hostCapabilities: {
        libreOfficeAvailable: hostBins.libreOfficeAvailable,
        popplerAvailable: hostBins.popplerAvailable,
        voiceConfigured: input.voiceConfigured !== undefined
          ? input.voiceConfigured
          : Boolean(creds.voiceApiKey || creds.voiceVoucherCode),
        imageEditConfigured,
        imageEditMode,
      },
      ...(input.voiceStatus ? { voiceStatus: input.voiceStatus } : {}),
      builtinPlugins: preset.builtinPlugins ?? {},
      imageEditConfigured,
      imageEditMode,
      pendingL3Count: Math.max(0, Math.trunc(input.pendingL3Count ?? 0)),
      morningBriefReady,
    };
  }

  async getVoiceConfig(
    providerLookup?: OfficeProviderLookup,
    availableProviders?: readonly StoredProviderConfig[],
  ): Promise<OfficeVoiceConfigPublicView> {
    const [preset, creds] = await Promise.all([this.readPreset(), this.readCredentials()]);
    const vs = preset.voiceSettings;
    const asrProvider = vs.asrProviderConfigId && providerLookup ? providerLookup(vs.asrProviderConfigId) : undefined;
    const ttsProvider = vs.ttsProviderConfigId && providerLookup ? providerLookup(vs.ttsProviderConfigId) : undefined;
    const legacyKeyConfigured = !providerLookup && Boolean(creds.voiceApiKey || creds.voiceVoucherCode);
    const asrConfigured = providerLookup ? isUsableVoiceProvider(asrProvider) : legacyKeyConfigured;
    const ttsConfigured = providerLookup ? isUsableVoiceProvider(ttsProvider) : legacyKeyConfigured;
    const voiceStatus = buildVoiceReadinessView({
      asrReady: asrConfigured,
      ttsReady: ttsConfigured,
      asrHasBinding: Boolean(vs.asrProviderConfigId),
      ttsHasBinding: Boolean(vs.ttsProviderConfigId),
      providers: availableProviders ?? [],
    });
    return {
      configured: asrConfigured || ttsConfigured,
      asrConfigured,
      ttsConfigured,
      ...(vs.asrProviderConfigId ? { asrProviderConfigId: vs.asrProviderConfigId } : {}),
      ...(asrProvider?.displayName ? { asrProviderLabel: asrProvider.displayName } : {}),
      asrModel: vs.asrModel,
      ...(vs.ttsProviderConfigId ? { ttsProviderConfigId: vs.ttsProviderConfigId } : {}),
      ...(ttsProvider?.displayName ? { ttsProviderLabel: ttsProvider.displayName } : {}),
      ttsModel: vs.ttsModel,
      voiceId: vs.voiceId,
      speed: vs.speed,
      autoPolish: vs.autoPolish,
      asrLanguage: vs.asrLanguage,
      directSendVoice: vs.directSendVoice === true,
      defaultMuteVoice: vs.defaultMuteVoice !== false,
      hotwords: preset.hotwords,
      voiceStatus,
      voicePresets: [...OFFICE_VOICE_PRESETS],
      updatedAt: preset.updatedAt > creds.updatedAt ? preset.updatedAt : creds.updatedAt,
    };
  }

  /** 一键自动配置办公语音：从已启用且支持语音的模型源中优选（专属 voice-service 优先 → 百炼 → OpenAI 兼容）并写入真实可用模型与音色。 */
  async autoSetupVoice(
    availableProviders: readonly StoredProviderConfig[],
    preferredProviderConfigId?: string,
  ): Promise<{
    config: OfficeVoiceConfigPublicView;
    providerLabel: string;
    protocol: VoiceServiceProtocol;
    message: string;
  }> {
    let chosen: { provider: StoredProviderConfig; protocol: VoiceServiceProtocol } | undefined;
    if (preferredProviderConfigId?.trim()) {
      const target = availableProviders.find((p) => p.id === preferredProviderConfigId.trim());
      if (!target) {
        throw new OfficeActionError({
          statusCode: 404,
          errorCode: "VOICE_PROVIDER_NOT_FOUND",
          userMessage: "所选模型源不存在或已被移除，请刷新后重试。",
          retryable: false,
        });
      }
      if (!isVoiceCapableProvider(target)) {
        throw new OfficeActionError({
          statusCode: 400,
          errorCode: "VOICE_PROVIDER_UNSUPPORTED",
          userMessage: `模型源「${target.displayName}」暂不支持语音能力，请选择语音服务、百炼或 OpenAI 兼容模型源。`,
          retryable: false,
        });
      }
      chosen = { provider: target, protocol: resolveProviderVoiceProtocol(target) };
    } else {
      chosen = recommendVoiceProvider(availableProviders);
    }
    if (!chosen) {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "VOICE_AUTO_SETUP_UNAVAILABLE",
        userMessage: "当前没有可用的语音模型源，请先在「模型与服务」中配置语音服务、百炼或 OpenAI 兼容模型源。",
        retryable: false,
        suggestedAction: "前往偏好与设置 → 模型与服务",
      });
    }

    const defaults = getRecommendedVoiceDefaults(
      chosen.protocol,
      chosen.provider.type === "voice-service" ? chosen.provider.voiceConfig : undefined,
    );
    const lookup: OfficeProviderLookup = (id) => availableProviders.find((p) => p.id === id);
    await this.updateVoiceConfig(
      {
        asrProviderConfigId: chosen.provider.id,
        ttsProviderConfigId: chosen.provider.id,
        asrModel: defaults.asrModel,
        ttsModel: defaults.ttsModel,
        voiceId: defaults.voiceId,
      },
      lookup,
    );
    const config = await this.getVoiceConfig(lookup, availableProviders);
    return {
      config,
      providerLabel: chosen.provider.displayName,
      protocol: chosen.protocol,
      message: `已基于「${chosen.provider.displayName}」自动开启语音功能`,
    };
  }

  async updateVoiceConfig(
    input: Record<string, unknown>,
    providerLookup?: OfficeProviderLookup,
    resolvePatch?: (settings: OfficeVoicePresetSettings) => Record<string, unknown>,
  ): Promise<OfficeVoiceConfigPublicView> {
    assertNoLegacyOfficePreset(input);
    return this.runSerialized(async () => {
      const [preset, creds] = await Promise.all([this.readPreset(), this.readCredentials()]);
      // 在同一写锁内判断槽位，防止覆盖刚刚提交的手工绑定。
      if (resolvePatch) input = resolvePatch(preset.voiceSettings);

      const resolveBinding = (field: "asrProviderConfigId" | "ttsProviderConfigId", current: string | undefined): string | undefined => {
        if (input[field] === null || input[field] === "") return undefined;
        if (typeof input[field] !== "string") return current;
        const id = input[field]!.trim().slice(0, 128);
        if (!id) return undefined;
        if (providerLookup && !providerLookup(id)) {
          throw new OfficeActionError({
            statusCode: 404,
            errorCode: "VOICE_PROVIDER_NOT_FOUND",
            userMessage: "所选模型源不存在或已被移除，请刷新后重新选择。",
            retryable: false,
          });
        }
        return id;
      };

      const nextAsrProviderId = resolveBinding("asrProviderConfigId", preset.voiceSettings.asrProviderConfigId);
      const nextTtsProviderId = resolveBinding("ttsProviderConfigId", preset.voiceSettings.ttsProviderConfigId);
      const nextSettings: OfficeVoicePresetSettings = {
        ...(nextAsrProviderId ? { asrProviderConfigId: nextAsrProviderId } : {}),
        asrModel: typeof input.asrModel === "string" && input.asrModel.trim()
          ? input.asrModel.trim().slice(0, 80)
          : preset.voiceSettings.asrModel,
        ...(nextTtsProviderId ? { ttsProviderConfigId: nextTtsProviderId } : {}),
        ttsModel: typeof input.ttsModel === "string" && input.ttsModel.trim()
          ? input.ttsModel.trim().slice(0, 80)
          : preset.voiceSettings.ttsModel,
        voiceId: typeof input.voiceId === "string" && input.voiceId.trim()
          ? input.voiceId.trim().slice(0, 64)
          : preset.voiceSettings.voiceId,
        speed: typeof input.speed === "number" && Number.isFinite(input.speed)
          ? Math.max(0.5, Math.min(2, input.speed))
          : preset.voiceSettings.speed,
        autoPolish: typeof input.autoPolish === "boolean" ? input.autoPolish : preset.voiceSettings.autoPolish,
        asrLanguage: input.asrLanguage === "en-US" || input.asrLanguage === "auto" || input.asrLanguage === "zh-CN"
          ? input.asrLanguage
          : preset.voiceSettings.asrLanguage,
        directSendVoice: typeof input.directSendVoice === "boolean"
          ? input.directSendVoice
          : preset.voiceSettings.directSendVoice,
        defaultMuteVoice: typeof input.defaultMuteVoice === "boolean"
          ? input.defaultMuteVoice
          : preset.voiceSettings.defaultMuteVoice,
      };
      const nextHotwords = input.hotwords !== undefined ? normalizeHotwords(input.hotwords) : preset.hotwords;
      await this.writePreset({
        ...preset,
        voiceSettings: nextSettings,
        hotwords: nextHotwords,
      });

      // 兼容旧客户端传入 apiKey/voucherCode/endpoint（仅保留内部隔离落盘，新前端统一走 Provider 绑定）
      let credsDirty = false;
      const nextCreds: OfficeCredentialsPayload = { ...creds };
      if (input.apiKey === null || input.apiKey === "") {
        delete nextCreds.voiceApiKey;
        credsDirty = true;
      } else if (typeof input.apiKey === "string" && input.apiKey.trim() && !input.apiKey.trim().startsWith("****")) {
        nextCreds.voiceApiKey = input.apiKey.trim().slice(0, 512);
        credsDirty = true;
      }
      if (input.voucherCode === null || input.voucherCode === "") {
        delete nextCreds.voiceVoucherCode;
        credsDirty = true;
      } else if (typeof input.voucherCode === "string" && input.voucherCode.trim() && !input.voucherCode.trim().startsWith("****")) {
        nextCreds.voiceVoucherCode = input.voucherCode.trim().slice(0, 512);
        credsDirty = true;
      }
      if (input.endpoint === null || input.endpoint === "") {
        delete nextCreds.voiceEndpoint;
        credsDirty = true;
      } else if (typeof input.endpoint === "string" && input.endpoint.trim()) {
        const ep = input.endpoint.trim().slice(0, 512);
        if (!/^https?:\/\//i.test(ep)) {
          throw new OfficeActionError({
            statusCode: 400,
            errorCode: "INVALID_VOICE_ENDPOINT",
            userMessage: "云语音服务地址仅支持 http 或 https。",
            retryable: false,
          });
        }
        nextCreds.voiceEndpoint = ep;
        credsDirty = true;
      }
      if (credsDirty) {
        await this.writeCredentials(nextCreds);
      }
      return this.getVoiceConfig(providerLookup);
    });
  }

  async addHotword(word: string): Promise<string[]> {
    return this.runSerialized(async () => {
      const preset = await this.readPreset();
      const cleaned = word.trim();
      if (!cleaned) {
        throw new OfficeActionError({
          statusCode: 400,
          errorCode: "INVALID_HOTWORD",
          userMessage: "热词内容不能为空。",
          retryable: false,
        });
      }
      const next = normalizeHotwords([...preset.hotwords, cleaned]);
      await this.writePreset({ ...preset, hotwords: next });
      return next;
    });
  }

  async removeHotword(word: string): Promise<string[]> {
    return this.runSerialized(async () => {
      const preset = await this.readPreset();
      const target = word.trim().toLowerCase();
      const next = preset.hotwords.filter((item) => item.toLowerCase() !== target);
      await this.writePreset({ ...preset, hotwords: next });
      return next;
    });
  }

  private async readMediaUsageDoc(): Promise<MediaUsageDocument> {
    const raw = await readTextIfExists(this.mediaUsageFilePath);
    if (!raw) return { schemaVersion: 1, months: {}, updatedAt: new Date().toISOString() };
    try {
      const parsed = JSON.parse(raw) as Partial<MediaUsageDocument>;
      return {
        schemaVersion: 1,
        months: parsed.months && typeof parsed.months === "object" ? { ...parsed.months } : {},
        updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : new Date().toISOString(),
      };
    } catch {
      return { schemaVersion: 1, months: {}, updatedAt: new Date().toISOString() };
    }
  }

  async recordOfficeMediaUsage(input: {
    month?: string;
    voiceCostCny?: number;
    imageCostCny?: number;
    voiceMinutes?: number;
    imageCount?: number;
  }): Promise<OfficeMonthlyMediaBucket> {
    return this.runSerialized(async () => {
      const month = input.month && MONTH_KEY_RE.test(input.month) ? input.month : currentMonthKey();
      const doc = await this.readMediaUsageDoc();
      const current = doc.months[month] ?? {
        voiceCostCny: 0,
        imageCostCny: 0,
        voiceMinutes: 0,
        imageCount: 0,
      };
      const updated: OfficeMonthlyMediaBucket = {
        voiceCostCny: roundCny(current.voiceCostCny + Math.max(0, input.voiceCostCny ?? 0)),
        imageCostCny: roundCny(current.imageCostCny + Math.max(0, input.imageCostCny ?? 0)),
        voiceMinutes: Math.round((current.voiceMinutes + Math.max(0, input.voiceMinutes ?? 0)) * 100) / 100,
        imageCount: current.imageCount + Math.max(0, Math.trunc(input.imageCount ?? 0)),
      };
      doc.months[month] = updated;
      // 有界保留最近 24 个自然月，避免文件无限膨胀。
      const keys = Object.keys(doc.months).sort();
      while (keys.length > OFFICE_MAX_USAGE_MONTHS) {
        const oldest = keys.shift();
        if (oldest) delete doc.months[oldest];
      }
      doc.updatedAt = new Date().toISOString();
      await atomicWriteFileSecure(this.mediaUsageFilePath, JSON.stringify(doc, null, 2));
      return updated;
    });
  }

  async getMonthlyUsage(deps: {
    usageLedgerStore?: UsageLedgerStore;
    modelPricingCatalog?: ModelPricingCatalogService;
    month?: string;
    usdToCnyRate?: number;
  }): Promise<OfficeMonthlyUsageView> {
    const month = deps.month && MONTH_KEY_RE.test(deps.month) ? deps.month : currentMonthKey();
    const usdToCnyRate = deps.usdToCnyRate && deps.usdToCnyRate > 0 ? deps.usdToCnyRate : OFFICE_DEFAULT_USD_TO_CNY_RATE;
    const [preset, mediaDoc] = await Promise.all([this.readPreset(), this.readMediaUsageDoc()]);

    let llmCostUsd = 0;
    if (deps.usageLedgerStore) {
      const snapshot = deps.usageLedgerStore.toSnapshot(true);
      const catalog = deps.modelPricingCatalog?.getSnapshot() ?? createFallbackPricingCatalog();
      const lookup = createModelPricingLookup(catalog);
      for (const [hourKey, sessionRows] of deps.usageLedgerStore.detailedBuckets()) {
        if (!hourKey.startsWith(month)) continue;
        for (const [sessionId, breakdown] of sessionRows) {
          const meta = snapshot.sessions?.[sessionId]?.meta;
          const pricing = lookup(meta?.model);
          const cost = calculateTokenCost(
            {
              rawTokens: breakdown.totalTokens,
              effectiveTokens: Math.max(0, breakdown.inputTokens - breakdown.cachedInputTokens) + breakdown.outputTokens,
              inputTokens: breakdown.inputTokens,
              cachedInputTokens: breakdown.cachedInputTokens,
              outputTokens: breakdown.outputTokens,
            },
            pricing,
            2,
          );
          llmCostUsd += cost.costUsd;
        }
      }
    }

    const media = mediaDoc.months[month] ?? {
      voiceCostCny: 0,
      imageCostCny: 0,
      voiceMinutes: 0,
      imageCount: 0,
    };
    const llmCostCny = roundCny(llmCostUsd * usdToCnyRate);
    const voiceCostCny = roundCny(media.voiceCostCny);
    const imageCostCny = roundCny(media.imageCostCny);
    const totalCostCny = roundCny(llmCostCny + voiceCostCny + imageCostCny);
    const softBudgetCny = preset.softBudgetCny;
    let budgetState: OfficeBudgetState = "normal";
    if (softBudgetCny && softBudgetCny > 0) {
      const ratio = totalCostCny / softBudgetCny;
      if (ratio >= 1) budgetState = "exceeded_100";
      else if (ratio >= 0.8) budgetState = "warn_80";
    }

    return {
      month,
      llmCostCny,
      voiceCostCny,
      imageCostCny,
      totalCostCny,
      ...(softBudgetCny !== undefined ? { softBudgetCny } : {}),
      budgetState,
      usdToCnyRate,
    };
  }
}
