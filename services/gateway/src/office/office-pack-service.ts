import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  scrypt as scryptCallback,
} from "node:crypto";
import fs from "node:fs/promises";
import { promisify } from "node:util";
import type { OfficeBootstrapStore } from "./office-bootstrap.js";
import {
  assertNoLegacyOfficePreset,
  hasUnsafeObjectKeys,
  isPlainObject,
  maskSecret,
  normalizeHotwords,
  OFFICE_MAX_PACK_BYTES,
  OFFICE_MAX_PENDING_PREVIEW_TOKENS,
  OFFICE_MIN_PASSPHRASE_LENGTH,
  OFFICE_PREVIEW_TOKEN_TTL_MS,
  OfficeActionError,
  type OfficeBotPresetItem,
  type OfficeCredentialsPayload,
  type OfficePackApplyResult,
  type OfficePackDiffSummary,
  type OfficePackExportResult,
  type OfficePackInspectResult,
  type OfficePackType,
  type OfficeTemplatePresetItem,
  type OfficeWorkspacePresetFile,
} from "./office-types.js";

const scryptAsync = promisify(scryptCallback) as (
  password: string,
  salt: Buffer,
  keylen: number,
  options: { N: number; r: number; p: number },
) => Promise<Buffer>;

const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 };

interface PackInnerPayload {
  packVersion: 1;
  packType: OfficePackType;
  createdAt: string;
  assets?: {
    hotwords?: string[];
    templates?: OfficeTemplatePresetItem[];
    botsPreset?: OfficeBotPresetItem[];
    masterTemplates?: string[];
    voiceSettings?: Partial<OfficeWorkspacePresetFile["voiceSettings"]>;
    softBudgetCny?: number;
  };
  credentials?: {
    voiceApiKey?: string;
    voiceVoucherCode?: string;
    voiceEndpoint?: string;
    extraSecrets?: Record<string, string>;
  };
}

interface PackEnvelopeEncrypted {
  format: "rcodex-pack";
  version: 1;
  packType: OfficePackType;
  encrypted: true;
  kdf: "scrypt";
  cipher: "aes-256-gcm";
  salt: string;
  iv: string;
  tag: string;
  ciphertext: string;
}

interface PackEnvelopePlainAssets {
  format: "rcodex-pack";
  version: 1;
  packType: "assets_only";
  encrypted: false;
  payload: PackInnerPayload;
}

type PackEnvelope = PackEnvelopeEncrypted | PackEnvelopePlainAssets;

interface PendingPreviewEntry {
  token: string;
  payload: PackInnerPayload;
  diff: OfficePackDiffSummary;
  expiresAtMs: number;
}

function validatePassphrase(passphrase: string | undefined, required: boolean): string | undefined {
  if (passphrase === undefined || passphrase === "") {
    if (required) {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "PACK_PASSPHRASE_TOO_SHORT",
        userMessage: `包含凭据的配置包必须设置至少 ${OFFICE_MIN_PASSPHRASE_LENGTH} 位口令。`,
        retryable: false,
      });
    }
    return undefined;
  }
  if (passphrase.length < OFFICE_MIN_PASSPHRASE_LENGTH) {
    throw new OfficeActionError({
      statusCode: 400,
      errorCode: "PACK_PASSPHRASE_TOO_SHORT",
      userMessage: `配置包口令至少需要 ${OFFICE_MIN_PASSPHRASE_LENGTH} 个字符。`,
      retryable: false,
    });
  }
  return passphrase;
}

async function readRawFileBytesIfExists(filePath: string): Promise<Buffer | undefined> {
  try {
    return await fs.readFile(filePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return undefined;
    throw error;
  }
}

async function restoreFileSnapshot(filePath: string, snapshot: Buffer | undefined): Promise<void> {
  if (snapshot === undefined) {
    await fs.rm(filePath, { force: true }).catch(() => undefined);
    return;
  }
  const tmpPath = `${filePath}.rollback.${process.pid}.${randomBytes(3).toString("hex")}`;
  await fs.writeFile(tmpPath, snapshot, { mode: 0o600 });
  await fs.rename(tmpPath, filePath);
}

function sanitizeTemplates(raw: unknown): OfficeTemplatePresetItem[] {
  if (!Array.isArray(raw)) return [];
  const out: OfficeTemplatePresetItem[] = [];
  for (const item of raw) {
    if (!isPlainObject(item)) continue;
    const id = typeof item.id === "string" ? item.id.trim().slice(0, 64) : "";
    const name = typeof item.name === "string" ? item.name.trim().slice(0, 80) : "";
    if (!id || !name) continue;
    out.push({
      id,
      name,
      category: typeof item.category === "string" ? item.category.trim().slice(0, 40) : "office",
      ...(typeof item.summary === "string" ? { summary: item.summary.trim().slice(0, 200) } : {}),
      ...(typeof item.updatedAt === "string" ? { updatedAt: item.updatedAt } : {}),
    });
    if (out.length >= 200) break;
  }
  return out;
}

function sanitizeBotsPreset(raw: unknown): OfficeBotPresetItem[] {
  if (!Array.isArray(raw)) return [];
  const out: OfficeBotPresetItem[] = [];
  for (const item of raw) {
    if (!isPlainObject(item)) continue;
    const id = typeof item.id === "string" ? item.id.trim().slice(0, 64) : "";
    const name = typeof item.name === "string" ? item.name.trim().slice(0, 80) : "";
    if (!id || !name) continue;
    const legacyRole = typeof item.role === "string" ? item.role.trim().toLowerCase() : "";
    const isLead = typeof item.isLead === "boolean" ? item.isLead : legacyRole === "lead";
    const canWriteFiles = typeof item.canWriteFiles === "boolean"
      ? item.canWriteFiles
      : (legacyRole === "dev" || legacyRole === "ops");
    out.push({
      id,
      name,
      ...(isLead ? { isLead: true } : {}),
      ...(canWriteFiles ? { canWriteFiles: true } : {}),
    });
    if (out.length >= 100) break;
  }
  return out;
}

function computeDiff(
  current: OfficeWorkspacePresetFile,
  incoming: PackInnerPayload,
): OfficePackDiffSummary {
  const existingHotwords = new Set(current.hotwords.map((w) => w.toLowerCase()));
  const hotwordsAdded: string[] = [];
  const hotwordsKept: string[] = [];
  for (const word of normalizeHotwords(incoming.assets?.hotwords)) {
    if (existingHotwords.has(word.toLowerCase())) {
      hotwordsKept.push(word);
    } else {
      hotwordsAdded.push(word);
    }
  }

  const existingTemplateIds = new Set(current.templates.map((t) => t.id));
  const templatesAdded: string[] = [];
  const templatesUpdated: string[] = [];
  for (const tpl of sanitizeTemplates(incoming.assets?.templates)) {
    if (existingTemplateIds.has(tpl.id)) {
      templatesUpdated.push(tpl.name);
    } else {
      templatesAdded.push(tpl.name);
    }
  }

  const botsAffected = sanitizeBotsPreset(incoming.assets?.botsPreset).map((b) => b.name);
  const masterTemplates = Array.isArray(incoming.assets?.masterTemplates)
    ? incoming.assets.masterTemplates.filter((x): x is string => typeof x === "string").slice(0, 100)
    : [];

  return {
    hotwordsAdded,
    hotwordsKept,
    templatesAdded,
    templatesUpdated,
    botsAffected,
    masterTemplates,
  };
}

function collectMaskedCredentialTargets(creds: PackInnerPayload["credentials"]): string[] {
  if (!creds) return [];
  const targets: string[] = [];
  if (creds.voiceApiKey) targets.push(`云语音密钥 (${maskSecret(creds.voiceApiKey)})`);
  if (creds.voiceVoucherCode) targets.push(`体验码 (${maskSecret(creds.voiceVoucherCode)})`);
  if (creds.voiceEndpoint) targets.push("云语音自定义地址");
  if (creds.extraSecrets) {
    for (const key of Object.keys(creds.extraSecrets).slice(0, 20)) {
      targets.push(`扩展凭据 (${key})`);
    }
  }
  return targets;
}

export interface OfficePackServiceOptions {
  /** 仅用于自动化测试验证失败原子回滚。 */
  beforeWriteCredentials?: () => Promise<void> | void;
}

/**
 * `.rcodex-pack` 分层加密配置包服务：
 * - 采用 scrypt + AES-256-GCM 认证加密；
 * - 强制两阶段 inspect -> apply 事务与一次性 previewToken；
 * - assets_only 包严禁触碰 credentials.local.enc；full 包默认不覆写已有凭据；
 * - 任一步失败原子回滚，且绝不读写 sessions/memory/outputs。
 */
export class OfficePackService {
  private readonly pendingPreviews = new Map<string, PendingPreviewEntry>();
  private readonly beforeWriteCredentials?: () => Promise<void> | void;

  constructor(
    private readonly store: OfficeBootstrapStore,
    options?: OfficePackServiceOptions,
  ) {
    this.beforeWriteCredentials = options?.beforeWriteCredentials;
  }

  private pruneExpiredPreviews(nowMs = Date.now()): void {
    for (const [token, entry] of this.pendingPreviews) {
      if (entry.expiresAtMs <= nowMs) {
        this.pendingPreviews.delete(token);
      }
    }
    while (this.pendingPreviews.size > OFFICE_MAX_PENDING_PREVIEW_TOKENS) {
      const oldest = this.pendingPreviews.keys().next().value;
      if (oldest) this.pendingPreviews.delete(oldest);
      else break;
    }
  }

  private async sealEnvelope(payload: PackInnerPayload, passphrase?: string): Promise<PackEnvelope> {
    if (!passphrase) {
      if (payload.packType !== "assets_only") {
        throw new OfficeActionError({
          statusCode: 400,
          errorCode: "PACK_PASSPHRASE_REQUIRED",
          userMessage: "包含凭据的配置包必须加密导出。",
          retryable: false,
        });
      }
      return {
        format: "rcodex-pack",
        version: 1,
        packType: "assets_only",
        encrypted: false,
        payload,
      };
    }
    const salt = randomBytes(16);
    const iv = randomBytes(12);
    const key = await scryptAsync(passphrase, salt, 32, SCRYPT_PARAMS);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    const plaintext = Buffer.from(JSON.stringify(payload), "utf8");
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const tag = cipher.getAuthTag();
    return {
      format: "rcodex-pack",
      version: 1,
      packType: payload.packType,
      encrypted: true,
      kdf: "scrypt",
      cipher: "aes-256-gcm",
      salt: salt.toString("base64"),
      iv: iv.toString("base64"),
      tag: tag.toString("base64"),
      ciphertext: ciphertext.toString("base64"),
    };
  }

  private async openEnvelope(rawPackData: string, passphrase?: string): Promise<{ payload: PackInnerPayload; encrypted: boolean }> {
    const rawBytes = Buffer.byteLength(rawPackData, "utf8");
    if (rawBytes > OFFICE_MAX_PACK_BYTES * 1.5) {
      throw new OfficeActionError({
        statusCode: 413,
        errorCode: "PACK_TOO_LARGE",
        userMessage: "配置包文件超出允许的大小上限（5 MB）。",
        retryable: false,
      });
    }
    let decoded: string;
    try {
      const trimmed = rawPackData.trim();
      decoded = trimmed.startsWith("{") ? trimmed : Buffer.from(trimmed, "base64").toString("utf8");
    } catch {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "PACK_INVALID_FORMAT",
        userMessage: "无法识别该配置包文件，请确认导出完整性。",
        retryable: false,
      });
    }
    let envelope: unknown;
    try {
      envelope = JSON.parse(decoded);
    } catch {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "PACK_INVALID_FORMAT",
        userMessage: "配置包格式已损坏，无法解析内容。",
        retryable: false,
      });
    }
    if (!isPlainObject(envelope) || envelope.format !== "rcodex-pack" || envelope.version !== 1 || hasUnsafeObjectKeys(envelope)) {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "PACK_UNSUPPORTED_VERSION",
        userMessage: "不支持的配置包格式或版本。",
        retryable: false,
      });
    }

    if (envelope.encrypted === false) {
      if (envelope.packType !== "assets_only") {
        throw new OfficeActionError({
          statusCode: 400,
          errorCode: "PACK_ENCRYPTION_REQUIRED",
          userMessage: "包含凭据的配置包必须经过口令加密。",
          retryable: false,
        });
      }
      if (!isPlainObject(envelope.payload) || hasUnsafeObjectKeys(envelope.payload)) {
        throw new OfficeActionError({
          statusCode: 400,
          errorCode: "PACK_INVALID_FORMAT",
          userMessage: "配置包内容不完整。",
          retryable: false,
        });
      }
      assertNoLegacyOfficePreset(envelope.payload);
      // 即使未加密资产包被恶意塞入 credentials 字段，也强制丢弃，杜绝绕过加密。
      const sanitizedPayload: PackInnerPayload = {
        packVersion: 1,
        packType: "assets_only",
        createdAt: typeof envelope.payload.createdAt === "string" ? envelope.payload.createdAt : new Date().toISOString(),
        assets: isPlainObject(envelope.payload.assets) ? (envelope.payload.assets as PackInnerPayload["assets"]) : {},
      };
      return { payload: sanitizedPayload, encrypted: false };
    }

    if (envelope.encrypted !== true || envelope.kdf !== "scrypt" || envelope.cipher !== "aes-256-gcm") {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "PACK_UNSUPPORTED_CIPHER",
        userMessage: "不支持的配置包加密算法。",
        retryable: false,
      });
    }
    if (!passphrase) {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "PACK_PASSPHRASE_REQUIRED",
        userMessage: "该配置包已加密，请输入解包口令。",
        retryable: true,
      });
    }
    try {
      const salt = Buffer.from(String(envelope.salt ?? ""), "base64");
      const iv = Buffer.from(String(envelope.iv ?? ""), "base64");
      const tag = Buffer.from(String(envelope.tag ?? ""), "base64");
      const ciphertext = Buffer.from(String(envelope.ciphertext ?? ""), "base64");
      const key = await scryptAsync(passphrase, salt, 32, SCRYPT_PARAMS);
      const decipher = createDecipheriv("aes-256-gcm", key, iv);
      decipher.setAuthTag(tag);
      const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
      const parsed = JSON.parse(plaintext.toString("utf8")) as unknown;
      if (!isPlainObject(parsed) || hasUnsafeObjectKeys(parsed)) {
        throw new Error("invalid_payload");
      }
      assertNoLegacyOfficePreset(parsed);
      const packType: OfficePackType =
        parsed.packType === "full" || parsed.packType === "credentials_only" ? parsed.packType : "assets_only";
      const payload: PackInnerPayload = {
        packVersion: 1,
        packType,
        createdAt: typeof parsed.createdAt === "string" ? parsed.createdAt : new Date().toISOString(),
        ...(isPlainObject(parsed.assets) ? { assets: parsed.assets as PackInnerPayload["assets"] } : {}),
        ...(packType !== "assets_only" && isPlainObject(parsed.credentials)
          ? { credentials: parsed.credentials as PackInnerPayload["credentials"] }
          : {}),
      };
      return { payload, encrypted: true };
    } catch (error) {
      if (error instanceof OfficeActionError) throw error;
      throw new OfficeActionError({
        statusCode: 403,
        errorCode: "PACK_DECRYPT_FAILED",
        userMessage: "解包口令不正确或文件已损坏，请核对后重试。",
        retryable: true,
      });
    }
  }

  async exportPack(input: {
    mode?: string;
    passphrase?: string;
  }): Promise<OfficePackExportResult> {
    const mode = input.mode === "full" ? "full" : "assets_only";
    const passphrase = validatePassphrase(input.passphrase, mode === "full");
    const preset = await this.store.readPreset();
    const payload: PackInnerPayload = {
      packVersion: 1,
      packType: mode,
      createdAt: new Date().toISOString(),
      assets: {
        hotwords: preset.hotwords,
        templates: preset.templates,
        botsPreset: preset.botsPreset,
        masterTemplates: preset.masterTemplates,
        voiceSettings: preset.voiceSettings,
        ...(preset.softBudgetCny !== undefined ? { softBudgetCny: preset.softBudgetCny } : {}),
      },
    };
    if (mode === "full") {
      const creds = await this.store.readCredentials();
      payload.credentials = {
        ...(creds.voiceApiKey ? { voiceApiKey: creds.voiceApiKey } : {}),
        ...(creds.voiceVoucherCode ? { voiceVoucherCode: creds.voiceVoucherCode } : {}),
        ...(creds.voiceEndpoint ? { voiceEndpoint: creds.voiceEndpoint } : {}),
        ...(creds.extraSecrets ? { extraSecrets: { ...creds.extraSecrets } } : {}),
      };
    }

    const envelope = await this.sealEnvelope(payload, passphrase);
    const jsonBuffer = Buffer.from(JSON.stringify(envelope), "utf8");
    if (jsonBuffer.byteLength > OFFICE_MAX_PACK_BYTES) {
      throw new OfficeActionError({
        statusCode: 413,
        errorCode: "PACK_TOO_LARGE",
        userMessage: "导出内容超过 5 MB 上限，请精简模板数量后重试。",
        retryable: false,
      });
    }
    const sha256 = createHash("sha256").update(jsonBuffer).digest("hex");
    const stamp = new Date().toISOString().slice(0, 10);
    return {
      ok: true,
      packType: mode,
      encrypted: envelope.encrypted,
      fileName: `rcodex-office-${mode === "full" ? "full" : "assets"}-${stamp}.rcodex-pack`,
      sha256,
      sizeBytes: jsonBuffer.byteLength,
      packData: jsonBuffer.toString("base64"),
    };
  }

  async inspectPack(input: {
    packData: string;
    passphrase?: string;
  }): Promise<OfficePackInspectResult> {
    if (typeof input.packData !== "string" || !input.packData.trim()) {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "PACK_DATA_REQUIRED",
        userMessage: "请先选择需要导入的配置包文件。",
        retryable: false,
      });
    }
    const { payload, encrypted } = await this.openEnvelope(input.packData, input.passphrase);
    const [currentPreset, hasLocalCreds] = await Promise.all([
      this.store.readPreset(),
      this.store.hasExistingCredentials(),
    ]);
    const diff = computeDiff(currentPreset, payload);
    const maskedTargets = collectMaskedCredentialTargets(payload.credentials);
    const included = payload.packType !== "assets_only" && maskedTargets.length > 0;
    const warnings: string[] = [];
    if (included && hasLocalCreds) {
      warnings.push("本机已配置云语音凭据，默认保留现有凭据不被覆盖。");
    }
    if (!encrypted && payload.packType === "assets_only") {
      warnings.push("该配置包仅包含办公模板与热词，不包含任何密钥凭据。");
    }

    const nowMs = Date.now();
    this.pruneExpiredPreviews(nowMs);
    const token = `opk_${randomBytes(16).toString("hex")}`;
    const expiresAtMs = nowMs + OFFICE_PREVIEW_TOKEN_TTL_MS;
    this.pendingPreviews.set(token, {
      token,
      payload,
      diff,
      expiresAtMs,
    });

    return {
      previewToken: token,
      packVersion: 1,
      packType: payload.packType,
      encrypted,
      diff,
      credentialImpact: {
        included,
        willOverwriteExisting: false,
        maskedTargets,
      },
      warnings,
      expiresAt: new Date(expiresAtMs).toISOString(),
    };
  }

  async applyPack(input: {
    previewToken: string;
    overwriteCredentials?: boolean;
  }): Promise<OfficePackApplyResult> {
    this.pruneExpiredPreviews();
    const token = typeof input.previewToken === "string" ? input.previewToken.trim() : "";
    const entry = this.pendingPreviews.get(token);
    if (!entry) {
      throw new OfficeActionError({
        statusCode: 410,
        errorCode: "PACK_PREVIEW_EXPIRED",
        userMessage: "导入预检已过期或已使用，请重新选择配置包预检。",
        retryable: true,
      });
    }
    // 一次性消费预检令牌，防重放写入。
    this.pendingPreviews.delete(token);

    const hasLocalCreds = await this.store.hasExistingCredentials();
    const wantsOverwrite = input.overwriteCredentials === true;
    const canTouchCreds = entry.payload.packType !== "assets_only" && Boolean(entry.payload.credentials);
    const shouldWriteCreds = canTouchCreds && (!hasLocalCreds || wantsOverwrite);

    // 写盘前拍取双文件字节快照，任一步失败原子回滚；绝不触碰会话/记忆/产物目录。
    const presetSnapshot = await readRawFileBytesIfExists(this.store.presetFilePath);
    const credsSnapshot = shouldWriteCreds
      ? await readRawFileBytesIfExists(this.store.credentialsFilePath)
      : undefined;

    try {
      if (entry.payload.packType !== "credentials_only" && entry.payload.assets) {
        const current = await this.store.readPreset();
        const mergedTemplates = new Map<string, OfficeTemplatePresetItem>();
        for (const tpl of current.templates) mergedTemplates.set(tpl.id, tpl);
        for (const tpl of sanitizeTemplates(entry.payload.assets.templates)) mergedTemplates.set(tpl.id, tpl);

        const mergedBots = new Map<string, OfficeBotPresetItem>();
        for (const bot of current.botsPreset) mergedBots.set(bot.id, bot);
        for (const bot of sanitizeBotsPreset(entry.payload.assets.botsPreset)) mergedBots.set(bot.id, bot);

        const mergedMasters = Array.from(
          new Set([
            ...current.masterTemplates,
            ...(Array.isArray(entry.payload.assets.masterTemplates)
              ? entry.payload.assets.masterTemplates.filter((x): x is string => typeof x === "string")
              : []),
          ]),
        ).slice(0, 100);

        const incomingVoice = entry.payload.assets.voiceSettings;
        const nextPreset: OfficeWorkspacePresetFile = {
          ...current,
          hotwords: normalizeHotwords([...current.hotwords, ...(entry.payload.assets.hotwords ?? [])]),
          templates: [...mergedTemplates.values()].slice(0, 200),
          botsPreset: [...mergedBots.values()].slice(0, 100),
          masterTemplates: mergedMasters,
          voiceSettings: {
            ...((incomingVoice?.asrProviderConfigId ?? current.voiceSettings.asrProviderConfigId)
              ? { asrProviderConfigId: (incomingVoice?.asrProviderConfigId ?? current.voiceSettings.asrProviderConfigId)?.slice(0, 128) }
              : {}),
            asrModel: typeof incomingVoice?.asrModel === "string" && incomingVoice.asrModel.trim()
              ? incomingVoice.asrModel.trim().slice(0, 80)
              : current.voiceSettings.asrModel,
            ...((incomingVoice?.ttsProviderConfigId ?? current.voiceSettings.ttsProviderConfigId)
              ? { ttsProviderConfigId: (incomingVoice?.ttsProviderConfigId ?? current.voiceSettings.ttsProviderConfigId)?.slice(0, 128) }
              : {}),
            ttsModel: typeof incomingVoice?.ttsModel === "string" && incomingVoice.ttsModel.trim()
              ? incomingVoice.ttsModel.trim().slice(0, 80)
              : current.voiceSettings.ttsModel,
            voiceId: typeof incomingVoice?.voiceId === "string" && incomingVoice.voiceId.trim()
              ? incomingVoice.voiceId.trim().slice(0, 64)
              : current.voiceSettings.voiceId,
            speed: typeof incomingVoice?.speed === "number" && Number.isFinite(incomingVoice.speed)
              ? Math.max(0.5, Math.min(2, incomingVoice.speed))
              : current.voiceSettings.speed,
            autoPolish: typeof incomingVoice?.autoPolish === "boolean"
              ? incomingVoice.autoPolish
              : current.voiceSettings.autoPolish,
            asrLanguage: incomingVoice?.asrLanguage === "en-US" || incomingVoice?.asrLanguage === "auto" || incomingVoice?.asrLanguage === "zh-CN"
              ? incomingVoice.asrLanguage
              : current.voiceSettings.asrLanguage,
            directSendVoice: typeof incomingVoice?.directSendVoice === "boolean"
              ? incomingVoice.directSendVoice
              : current.voiceSettings.directSendVoice,
            defaultMuteVoice: typeof incomingVoice?.defaultMuteVoice === "boolean"
              ? incomingVoice.defaultMuteVoice
              : current.voiceSettings.defaultMuteVoice,
          },
          ...(typeof entry.payload.assets.softBudgetCny === "number" && entry.payload.assets.softBudgetCny > 0
            ? { softBudgetCny: current.softBudgetCny ?? entry.payload.assets.softBudgetCny }
            : {}),
          updatedAt: new Date().toISOString(),
        };
        await this.store.writePreset(nextPreset);
      }

      if (shouldWriteCreds && entry.payload.credentials) {
        if (this.beforeWriteCredentials) {
          await this.beforeWriteCredentials();
        }
        const nextCreds: OfficeCredentialsPayload = {
          schemaVersion: 1,
          ...(entry.payload.credentials.voiceApiKey ? { voiceApiKey: entry.payload.credentials.voiceApiKey } : {}),
          ...(entry.payload.credentials.voiceVoucherCode ? { voiceVoucherCode: entry.payload.credentials.voiceVoucherCode } : {}),
          ...(entry.payload.credentials.voiceEndpoint ? { voiceEndpoint: entry.payload.credentials.voiceEndpoint } : {}),
          ...(entry.payload.credentials.extraSecrets ? { extraSecrets: { ...entry.payload.credentials.extraSecrets } } : {}),
          updatedAt: new Date().toISOString(),
        };
        await this.store.writeCredentials(nextCreds);
      }

      return {
        ok: true,
        packType: entry.payload.packType,
        credentialsApplied: shouldWriteCreds,
        credentialsPreserved: hasLocalCreds && !shouldWriteCreds,
        diff: entry.diff,
      };
    } catch {
      await restoreFileSnapshot(this.store.presetFilePath, presetSnapshot);
      if (shouldWriteCreds) {
        await restoreFileSnapshot(this.store.credentialsFilePath, credsSnapshot);
      }
      throw new OfficeActionError({
        statusCode: 500,
        errorCode: "PACK_APPLY_ROLLED_BACK",
        userMessage: "导入配置包时发生异常，已自动回滚保持原有配置不变。",
        retryable: true,
      });
    }
  }
}
