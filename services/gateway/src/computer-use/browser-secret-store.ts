import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { isForbiddenIpAddress } from "../vm/docker-image-manifest.js";

const MASTER_KEY_FILENAME = ".master.key";
const VAULT_FILENAME = "vault.enc.json";
const MAX_SECRETS = 100;
const MAX_ORIGINS_PER_SECRET = 10;
const SECRET_ID_RE = /^sec_[a-f0-9]{12}$/;

export interface BrowserSecretRecord {
  secretId: string;
  label: string;
  allowedOrigins: string[];
  username?: string;
  password: string;
  boundBotIds?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface BrowserSecretPublicItem {
  secretId: string;
  label: string;
  allowedOrigins: string[];
  hasUsername: boolean;
  usernameMasked?: string;
  boundBotIds?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface CreateBrowserSecretInput {
  label: string;
  allowedOrigins: string[];
  username?: string;
  password: string;
  boundBotIds?: string[];
}

export class BrowserSecretValidationError extends Error {
  constructor(message: string, readonly statusCode = 400) {
    super(message);
    this.name = "BrowserSecretValidationError";
  }
}

interface EncryptedVaultEnvelope {
  v: 1;
  iv: string;
  tag: string;
  data: string;
}

async function writeFileAtomic0600(filePath: string, content: Buffer | string): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const tempPath = `${filePath}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    await fs.writeFile(tempPath, content, { mode: 0o600 });
    await fs.chmod(tempPath, 0o600).catch(() => undefined);
    await fs.rename(tempPath, filePath);
    await fs.chmod(filePath, 0o600).catch(() => undefined);
  } catch (error) {
    await fs.rm(tempPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

/** 严格归一化并校验允许填写凭据的网站 Origin（仅允许标准 https://host[:port]，禁私网/通配符/路径/凭据）。 */
export function normalizeAllowedSecretOrigin(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 256 || trimmed.includes("*") || /\s/.test(trimmed)) {
    throw new BrowserSecretValidationError("网站地址格式无效，请填写完整的 https:// 域名，不支持通配符");
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new BrowserSecretValidationError("网站地址格式无效，请填写完整的 https:// 域名");
  }
  if (parsed.protocol !== "https:") {
    throw new BrowserSecretValidationError("仅支持 https:// 安全网站地址");
  }
  if (parsed.username || parsed.password) {
    throw new BrowserSecretValidationError("网站地址不能包含账号或密码");
  }
  if (parsed.search || parsed.hash || (parsed.pathname && parsed.pathname !== "/")) {
    throw new BrowserSecretValidationError("请仅填写网站域名（如 https://github.com），不要附带路径或参数");
  }
  const host = parsed.hostname.toLowerCase();
  const bareIp = host.replace(/^\[|\]$/g, "");
  if (
    !host
    || host === "localhost"
    || host.endsWith(".localhost")
    || host.endsWith(".local")
    || host.endsWith(".internal")
    || (net.isIP(bareIp) !== 0 && isForbiddenIpAddress(bareIp))
  ) {
    throw new BrowserSecretValidationError("不支持填写本机或内网地址");
  }
  return parsed.origin;
}

export function maskSecretUsername(username?: string): string | undefined {
  const trimmed = username?.trim();
  if (!trimmed) return undefined;
  const atIdx = trimmed.indexOf("@");
  if (atIdx > 0) {
    const local = trimmed.slice(0, atIdx);
    const domain = trimmed.slice(atIdx);
    const prefix = local.length <= 2 ? local[0] ?? "" : local.slice(0, 2);
    return `${prefix}***${domain}`;
  }
  if (trimmed.length <= 2) return "***";
  return `${trimmed[0]}***${trimmed[trimmed.length - 1]}`;
}

export function toBrowserSecretPublicItem(record: BrowserSecretRecord): BrowserSecretPublicItem {
  const masked = maskSecretUsername(record.username);
  return {
    secretId: record.secretId,
    label: record.label,
    allowedOrigins: [...record.allowedOrigins],
    hasUsername: Boolean(record.username && record.username.length > 0),
    ...(masked ? { usernameMasked: masked } : {}),
    ...(record.boundBotIds && record.boundBotIds.length > 0 ? { boundBotIds: [...record.boundBotIds] } : {}),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

/**
 * 浏览器网站凭据加密保险箱（AES-256-GCM + 0600 原子落盘）：
 * - 未写入任何凭据前零目录/文件创建；
 * - 串行 writeQueue 保证并发增删无竞态；
 * - 对外脱敏视图严禁返回明文密码。
 */
export class BrowserSecretStore {
  private readonly secretsDir: string;
  private readonly masterKeyPath: string;
  private readonly vaultPath: string;
  private cachedMasterKey?: Buffer;
  private writeQueue: Promise<unknown> = Promise.resolve();

  constructor(dataDir: string) {
    this.secretsDir = path.join(dataDir, "computer-use", "secrets");
    this.masterKeyPath = path.join(this.secretsDir, MASTER_KEY_FILENAME);
    this.vaultPath = path.join(this.secretsDir, VAULT_FILENAME);
  }

  private enqueueWrite<T>(task: () => Promise<T>): Promise<T> {
    const next = this.writeQueue.then(task, task);
    this.writeQueue = next.then(() => undefined, () => undefined);
    return next;
  }

  private async getOrCreateMasterKey(): Promise<Buffer> {
    if (this.cachedMasterKey) return this.cachedMasterKey;
    await fs.mkdir(this.secretsDir, { recursive: true, mode: 0o700 });
    try {
      const existing = await fs.readFile(this.masterKeyPath);
      if (existing.length === 32) {
        await fs.chmod(this.masterKeyPath, 0o600).catch(() => undefined);
        this.cachedMasterKey = existing;
        return existing;
      }
    } catch {
      // 尚未生成主密钥
    }
    const generated = randomBytes(32);
    try {
      await fs.writeFile(this.masterKeyPath, generated, { flag: "wx", mode: 0o600 });
      await fs.chmod(this.masterKeyPath, 0o600).catch(() => undefined);
      this.cachedMasterKey = generated;
      return generated;
    } catch {
      const raced = await fs.readFile(this.masterKeyPath);
      if (raced.length !== 32) throw new Error("browser_secret_master_key_corrupted");
      this.cachedMasterKey = raced;
      return raced;
    }
  }

  private async readRecords(): Promise<BrowserSecretRecord[]> {
    let raw: string;
    try {
      raw = await fs.readFile(this.vaultPath, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") {
        return [];
      }
      throw new BrowserSecretValidationError("读取网站凭据库失败，已中止操作以防止覆盖现有凭据", 500);
    }
    let envelope: EncryptedVaultEnvelope;
    try {
      envelope = JSON.parse(raw) as EncryptedVaultEnvelope;
    } catch {
      throw new BrowserSecretValidationError("网站凭据库文件已损坏，已中止操作以防止覆盖现有凭据", 500);
    }
    if (envelope?.v !== 1 || typeof envelope.iv !== "string" || typeof envelope.tag !== "string" || typeof envelope.data !== "string") {
      throw new BrowserSecretValidationError("网站凭据库格式异常，已中止操作以防止覆盖现有凭据", 500);
    }
    try {
      const key = await this.getOrCreateMasterKey();
      const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(envelope.iv, "base64"));
      decipher.setAuthTag(Buffer.from(envelope.tag, "base64"));
      const plaintext = Buffer.concat([decipher.update(Buffer.from(envelope.data, "base64")), decipher.final()]).toString("utf8");
      const parsed = JSON.parse(plaintext) as unknown;
      if (!Array.isArray(parsed)) {
        throw new Error("vault_not_array");
      }
      return parsed as BrowserSecretRecord[];
    } catch {
      throw new BrowserSecretValidationError("网站凭据库解密失败，已中止操作以防止覆盖现有凭据", 500);
    }
  }

  private async writeRecords(records: BrowserSecretRecord[]): Promise<void> {
    const key = await this.getOrCreateMasterKey();
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    const encrypted = Buffer.concat([cipher.update(Buffer.from(JSON.stringify(records), "utf8")), cipher.final()]);
    const envelope: EncryptedVaultEnvelope = {
      v: 1,
      iv: iv.toString("base64"),
      tag: cipher.getAuthTag().toString("base64"),
      data: encrypted.toString("base64"),
    };
    await writeFileAtomic0600(this.vaultPath, JSON.stringify(envelope));
  }

  async listPublic(): Promise<BrowserSecretPublicItem[]> {
    const records = await this.readRecords();
    return records.map(toBrowserSecretPublicItem);
  }

  async listAvailableForBot(taskBotId?: string): Promise<Array<{ secretId: string; label: string; allowedOrigins: string[]; hasUsername: boolean }>> {
    const records = await this.readRecords();
    return records
      .filter((r) => !r.boundBotIds || r.boundBotIds.length === 0 || (Boolean(taskBotId) && r.boundBotIds.includes(taskBotId!)))
      .map((r) => ({
        secretId: r.secretId,
        label: r.label,
        allowedOrigins: [...r.allowedOrigins],
        hasUsername: Boolean(r.username && r.username.length > 0),
      }));
  }

  async resolveForBot(secretId: string, taskBotId?: string): Promise<BrowserSecretRecord | null> {
    if (!SECRET_ID_RE.test(secretId)) return null;
    const records = await this.readRecords();
    const found = records.find((r) => r.secretId === secretId);
    if (!found) return null;
    if (found.boundBotIds && found.boundBotIds.length > 0) {
      if (!taskBotId || !found.boundBotIds.includes(taskBotId)) return null;
    }
    return found;
  }

  async create(input: CreateBrowserSecretInput): Promise<BrowserSecretPublicItem> {
    const label = typeof input.label === "string" ? input.label.trim() : "";
    if (!label || label.length > 64) {
      throw new BrowserSecretValidationError("名称长度须为 1~64 个字符");
    }
    if (!Array.isArray(input.allowedOrigins) || input.allowedOrigins.length === 0 || input.allowedOrigins.length > MAX_ORIGINS_PER_SECRET) {
      throw new BrowserSecretValidationError(`请至少填写 1 个且不超过 ${MAX_ORIGINS_PER_SECRET} 个允许访问的网站地址`);
    }
    const normalizedOrigins = Array.from(new Set(input.allowedOrigins.map((o) => {
      if (typeof o !== "string") throw new BrowserSecretValidationError("网站地址格式无效");
      return normalizeAllowedSecretOrigin(o);
    })));
    const password = typeof input.password === "string" ? input.password : "";
    if (!password || password.length > 512) {
      throw new BrowserSecretValidationError("密码不能为空且长度不能超过 512 个字符");
    }
    const username = typeof input.username === "string" ? input.username.trim() : undefined;
    if (username && username.length > 128) {
      throw new BrowserSecretValidationError("账号长度不能超过 128 个字符");
    }
    let boundBotIds: string[] | undefined;
    if (input.boundBotIds !== undefined) {
      if (!Array.isArray(input.boundBotIds) || input.boundBotIds.some((id) => typeof id !== "string" || !id.trim() || id.trim().length > 128)) {
        throw new BrowserSecretValidationError("可用助手列表格式无效");
      }
      const uniqueIds = Array.from(new Set(input.boundBotIds.map((id) => id.trim())));
      if (uniqueIds.length > 0) boundBotIds = uniqueIds;
    }

    return await this.enqueueWrite(async () => {
      const records = await this.readRecords();
      if (records.length >= MAX_SECRETS) {
        throw new BrowserSecretValidationError(`最多支持保存 ${MAX_SECRETS} 条网站凭据`);
      }
      const nowIso = new Date().toISOString();
      const record: BrowserSecretRecord = {
        secretId: `sec_${randomBytes(6).toString("hex")}`,
        label,
        allowedOrigins: normalizedOrigins,
        ...(username ? { username } : {}),
        password,
        ...(boundBotIds ? { boundBotIds } : {}),
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      records.push(record);
      await this.writeRecords(records);
      return toBrowserSecretPublicItem(record);
    });
  }

  async delete(secretId: string): Promise<boolean> {
    if (!SECRET_ID_RE.test(secretId)) return false;
    return await this.enqueueWrite(async () => {
      const records = await this.readRecords();
      const next = records.filter((r) => r.secretId !== secretId);
      if (next.length === records.length) return false;
      await this.writeRecords(next);
      return true;
    });
  }
}
