import crypto from "node:crypto";
import fs from "node:fs";
import type http from "node:http";
import { isIP } from "node:net";
import os, { type NetworkInterfaceInfo } from "node:os";
import path from "node:path";
import {
  buildConnectionUrls,
  isLoopbackOrigin,
  renderQrSvg,
} from "./console-connection.js";

export const GATEWAY_INSTANCE_ID_FILE = "gateway-instance-id.txt";
export const CONSOLE_QR_TTL_MS = 120_000;
export const CONSOLE_QR_POLL_INTERVAL_MS = 1_500;
export const CONSOLE_QR_MAX_GLOBAL_ENTRIES = 256;
export const CONSOLE_QR_MAX_ACTIVE_PER_IP = 3;
export const CONSOLE_QR_RATE_WINDOW_MS = 60_000;
export const CONSOLE_QR_CREATE_LIMIT_PER_MIN = 10;
export const CONSOLE_QR_POLL_LIMIT_PER_MIN = 60;
const CONSOLE_QR_EXPIRED_GRACE_MS = 5 * 60_000;
const CONSOLE_QR_RATE_MAX_IPS = 2_000;

const GATEWAY_INSTANCE_ID_PATTERN = /^[a-f0-9]{32}$/;
const CHALLENGE_ID_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;
const RELAY_GATEWAY_ID_PATTERN = /^gw-[a-f0-9]{16}$/;
const IPV6_ZONE_PATTERN = /^[A-Za-z0-9._-]+$/;

const EXACT_DISALLOWED_PROXY_HEADERS = new Set([
  "x-real-ip",
  "forwarded",
  "via",
  "cf-connecting-ip",
  "true-client-ip",
]);

const TRUSTED_LOCAL_PROXY_HEADERS = new Set([
  "x-real-ip",
  "x-forwarded-for",
  "x-forwarded-proto",
  "x-forwarded-port",
]);

export interface ConsoleQrClientContextOptions {
  trustLocalProxy?: boolean;
}

export interface ConsoleQrClientContext {
  allowed: boolean;
  requesterIp?: string;
  viaTrustedLocalProxy: boolean;
}

export type ConsoleQrChallengeStatus =
  | "pending"
  | "scanned"
  | "approved"
  | "consumed"
  | "rejected"
  | "expired";

export type ConsoleQrDecisionAction = "approve" | "reject";

export type ConsoleQrLookupError =
  | "challenge_not_found"
  | "challenge_expired"
  | "challenge_already_resolved";

export type ConsoleQrRateLimitResult =
  | { allowed: true }
  | { allowed: false; retryAfterSec: number };

export interface CreatedConsoleQrChallenge {
  challengeId: string;
  pollSecret: string;
  gatewayName: string;
  createdAt: string;
  expiresAt: string;
  expiresInSeconds: number;
  pollIntervalMs: number;
}

export interface InspectedConsoleQrChallenge {
  challengeId: string;
  status: "scanned";
  gatewayName: string;
  requesterIp: string;
  requesterDevice: string;
  createdAt: string;
  expiresAt: string;
}

export type ConsoleQrPollResult =
  | { ok: false; error: "challenge_not_found" }
  | { ok: true; status: "approved"; expiresAt: string }
  | {
    ok: true;
    status: "pending" | "scanned" | "rejected" | "expired" | "consumed";
    expiresAt: string;
  };

export type ConsoleQrInspectResult =
  | { ok: false; error: ConsoleQrLookupError }
  | { ok: true; challenge: InspectedConsoleQrChallenge };

export type ConsoleQrDecisionResult =
  | { ok: false; error: ConsoleQrLookupError }
  | { ok: true; challengeId: string; status: "approved" | "rejected" };

interface StoredConsoleQrChallenge {
  challengeId: string;
  pollSecretHash: Buffer;
  requesterIp: string;
  requesterDevice: string;
  gatewayName: string;
  status: ConsoleQrChallengeStatus;
  createdAtMs: number;
  expiresAtMs: number;
}

export interface ConsoleQrLoginStoreOptions {
  ttlMs?: number;
  maxGlobalEntries?: number;
  maxActivePerIp?: number;
  expiredGraceMs?: number;
  rateWindowMs?: number;
  createLimitPerWindow?: number;
  pollLimitPerWindow?: number;
  now?: () => number;
}

/**
 * 在 dataDir/gateway-instance-id.txt 读取或原子创建独立的 128-bit 随机网关实例指纹（0o600）。
 * 严禁由 authToken 派生，避免低熵令牌被离线爆破。
 */
export function loadOrCreateGatewayInstanceId(dataDir: string): string {
  fs.mkdirSync(dataDir, { recursive: true });
  const filePath = path.join(dataDir, GATEWAY_INSTANCE_ID_FILE);

  const readValid = (): string | undefined => {
    try {
      const value = fs.readFileSync(filePath, "utf8").trim().toLowerCase();
      if (!GATEWAY_INSTANCE_ID_PATTERN.test(value)) {
        return undefined;
      }
      try {
        fs.chmodSync(filePath, 0o600);
      } catch {
        // 某些文件系统（如 Windows/只读 ACL）忽略 chmod 失败。
      }
      return value;
    } catch {
      return undefined;
    }
  };

  const existing = readValid();
  if (existing) {
    return existing;
  }

  const generated = crypto.randomBytes(16).toString("hex");
  try {
    fs.writeFileSync(filePath, `${generated}\n`, { encoding: "utf8", mode: 0o600, flag: "wx" });
    return generated;
  } catch (error) {
    if ((error as NodeJS.ErrnoException | undefined)?.code === "EEXIST") {
      const concurrent = readValid();
      if (concurrent) {
        return concurrent;
      }
    }
  }

  // 文件损坏或不可直接独占创建时，使用同目录临时文件 + 原子 rename 覆盖修复。
  const tmpPath = `${filePath}.tmp-${process.pid}-${crypto.randomBytes(6).toString("hex")}`;
  try {
    fs.writeFileSync(tmpPath, `${generated}\n`, { encoding: "utf8", mode: 0o600 });
    fs.renameSync(tmpPath, filePath);
    try {
      fs.chmodSync(filePath, 0o600);
    } catch {
      // 忽略不支持 POSIX 权限位的文件系统。
    }
    return generated;
  } catch {
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // 忽略清理失败。
    }
    return generated;
  }
}

/** 规范化传输层 IP：剥离 IPv6 zone 与 IPv4-mapped 前缀 `::ffff:`，非法值返回 undefined。 */
export function normalizeRemoteIp(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  let candidate = raw.trim();
  if (!candidate || candidate.length > 128) return undefined;

  const zoneIdx = candidate.indexOf("%");
  if (zoneIdx !== -1) {
    const addrPart = candidate.slice(0, zoneIdx);
    const zonePart = candidate.slice(zoneIdx + 1);
    if (!zonePart || !IPV6_ZONE_PATTERN.test(zonePart) || isIP(addrPart) !== 6) {
      return undefined;
    }
    candidate = addrPart;
  }

  const lower = candidate.toLowerCase();
  if (lower.startsWith("::ffff:")) {
    const v4Candidate = candidate.slice("::ffff:".length);
    if (isIP(v4Candidate) === 4) {
      return v4Candidate;
    }
  }

  const family = isIP(candidate);
  if (family === 4) {
    return candidate;
  }
  if (family === 6) {
    return lower;
  }
  return undefined;
}

/** 校验 IP 是否属于回环、RFC1918 私网、IPv6 ULA（fc00::/7）或 Link-Local（fe80::/10）。 */
export function isDirectLanOrLoopbackIp(raw: string | undefined): boolean {
  const normalized = normalizeRemoteIp(raw);
  if (!normalized) return false;

  const family = isIP(normalized);
  if (family === 4) {
    const parts = normalized.split(".").map((seg) => Number.parseInt(seg, 10));
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return false;
    }
    const [a, b] = parts as [number, number, number, number];
    if (a === 127) return true;
    if (a === 10) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    return false;
  }

  if (family === 6) {
    if (normalized === "::1") return true;
    // 以 ":" 开头的地址首段必为 0（如 ::、::1 已处理、::xxxx），不属于 fc00::/7 或 fe80::/10。
    if (normalized.startsWith(":")) return false;
    const firstSegment = normalized.split(":")[0] ?? "";
    if (!/^[0-9a-f]{1,4}$/.test(firstSegment)) return false;
    const firstGroup = Number.parseInt(firstSegment, 16);
    if ((firstGroup & 0xfe00) === 0xfc00) return true; // fc00::/7 (ULA)
    if ((firstGroup & 0xffc0) === 0xfe80) return true; // fe80::/10 (Link-Local)
    return false;
  }

  return false;
}

function isLoopbackIp(raw: string | undefined): boolean {
  const normalized = normalizeRemoteIp(raw);
  if (!normalized) return false;
  const family = isIP(normalized);
  if (family === 4) {
    return normalized.startsWith("127.");
  }
  if (family === 6) {
    return normalized === "::1";
  }
  return false;
}

function collectHeaderEntries(
  headers: http.IncomingHttpHeaders | undefined,
): Map<string, Array<string | string[]>> {
  const collected = new Map<string, Array<string | string[]>>();
  if (!headers) return collected;
  for (const [rawKey, value] of Object.entries(headers)) {
    if (value === undefined) continue;
    const key = rawKey.toLowerCase();
    const list = collected.get(key);
    if (list) {
      list.push(value);
    } else {
      collected.set(key, [value]);
    }
  }
  return collected;
}

function getSingleStringHeader(
  collected: Map<string, Array<string | string[]>>,
  name: string,
): { present: boolean; value?: string; valid: boolean } {
  const entries = collected.get(name);
  if (!entries || entries.length === 0) {
    return { present: false, valid: true };
  }
  if (entries.length !== 1) {
    return { present: true, valid: false };
  }
  const value = entries[0];
  if (typeof value !== "string") {
    return { present: true, valid: false };
  }
  return { present: true, value, valid: true };
}

/**
 * 解析 Console 扫码登录客户端上下文（Fail-Closed）：
 * - 无代理/中继头：仅采信 `socket.remoteAddress` 私网/回环直连；
 * - 含代理/中继头：默认一律拒绝；仅当 `trustLocalProxy === true` 且满足本机回环来源、
 *   代理头白名单、私网单值 `X-Real-IP`、单跳一致 `X-Forwarded-For` 与合法 `X-Forwarded-Proto` 时放行。
 */
export function resolveConsoleQrClientContext(
  req: Pick<http.IncomingMessage, "socket" | "headers">,
  options: ConsoleQrClientContextOptions = {},
): ConsoleQrClientContext {
  const denied: ConsoleQrClientContext = {
    allowed: false,
    viaTrustedLocalProxy: false,
  };
  const headers = collectHeaderEntries(req.headers);

  let hasAnyProxyHeader = false;
  let hasUntrustedProxyHeader = false;
  for (const key of headers.keys()) {
    const isProxyHeader =
      key.startsWith("x-rcodex-relay")
      || key.startsWith("x-forwarded-")
      || EXACT_DISALLOWED_PROXY_HEADERS.has(key);
    if (!isProxyHeader) continue;
    hasAnyProxyHeader = true;
    if (!TRUSTED_LOCAL_PROXY_HEADERS.has(key)) {
      hasUntrustedProxyHeader = true;
    }
  }

  // 直连分支：无任何代理/中继头时沿用 socket.remoteAddress 判定。
  if (!hasAnyProxyHeader) {
    const normalizedSocketIp = normalizeRemoteIp(req.socket?.remoteAddress);
    if (!normalizedSocketIp || !isDirectLanOrLoopbackIp(normalizedSocketIp)) {
      return denied;
    }
    return {
      allowed: true,
      requesterIp: normalizedSocketIp,
      viaTrustedLocalProxy: false,
    };
  }

  // 受信任本机反代分支：默认关闭；任一校验失败一律 Fail-Closed。
  if (options.trustLocalProxy !== true || hasUntrustedProxyHeader) {
    return denied;
  }

  // 仅信任来自本机回环（127.0.0.0/8 或 ::1，含 ::ffff: 映射）的反代连接。
  if (!isLoopbackIp(req.socket?.remoteAddress)) {
    return denied;
  }

  const realIpHeader = getSingleStringHeader(headers, "x-real-ip");
  if (!realIpHeader.present || !realIpHeader.valid || !realIpHeader.value) {
    return denied;
  }
  if (realIpHeader.value.includes(",")) {
    return denied;
  }
  const normalizedRealIp = normalizeRemoteIp(realIpHeader.value);
  if (!normalizedRealIp || !isDirectLanOrLoopbackIp(normalizedRealIp)) {
    return denied;
  }

  const xffHeader = getSingleStringHeader(headers, "x-forwarded-for");
  if (xffHeader.present) {
    if (!xffHeader.valid || !xffHeader.value) {
      return denied;
    }
    const trimmedXff = xffHeader.value.trim();
    if (!trimmedXff) {
      return denied;
    }
    const hops = trimmedXff.split(",");
    if (hops.length !== 1) {
      return denied;
    }
    const normalizedXff = normalizeRemoteIp(hops[0]);
    if (!normalizedXff || normalizedXff !== normalizedRealIp) {
      return denied;
    }
  }

  const protoHeader = getSingleStringHeader(headers, "x-forwarded-proto");
  if (protoHeader.present) {
    if (!protoHeader.valid || !protoHeader.value) {
      return denied;
    }
    const normalizedProto = protoHeader.value.trim().toLowerCase();
    if (normalizedProto !== "http" && normalizedProto !== "https") {
      return denied;
    }
  }

  return {
    allowed: true,
    requesterIp: normalizedRealIp,
    viaTrustedLocalProxy: true,
  };
}

/**
 * 服务端权威内网/本机直连判定（Fail-Closed）：
 * 无参调用默认 `trustLocalProxy = false`，保持既有直连判定语义不变。
 */
export function isDirectLanOrLoopbackRequest(
  req: Pick<http.IncomingMessage, "socket" | "headers">,
  options?: ConsoleQrClientContextOptions,
): boolean {
  return resolveConsoleQrClientContext(req, options).allowed;
}

/** 从 User-Agent 按白名单提取脱敏设备摘要（上限 48 字符，兜底 `Web 浏览器`）。 */
export function parseRequesterDeviceSummary(
  userAgent: string | string[] | undefined,
): string {
  const raw = Array.isArray(userAgent) ? userAgent[0] : userAgent;
  if (!raw || typeof raw !== "string") {
    return "Web 浏览器";
  }
  const ua = raw.slice(0, 512);

  let browser = "";
  if (/\b(?:Edg|EdgA|EdgiOS|Edge)\//i.test(ua)) {
    browser = "Edge";
  } else if (/\b(?:OPR|Opera)\//i.test(ua)) {
    browser = "Opera";
  } else if (/\bMicroMessenger\//i.test(ua)) {
    browser = "微信";
  } else if (/\b(?:Firefox|FxiOS)\//i.test(ua)) {
    browser = "Firefox";
  } else if (/\b(?:CriOS|Chrome)\//i.test(ua) && !/\bChromium\//i.test(ua)) {
    browser = "Chrome";
  } else if (/\bChromium\//i.test(ua)) {
    browser = "Chromium";
  } else if (/\bSafari\//i.test(ua)) {
    browser = "Safari";
  }

  let osName = "";
  if (/\biPhone\b/i.test(ua)) {
    osName = "iPhone";
  } else if (/\biPad\b/i.test(ua)) {
    osName = "iPad";
  } else if (/\bAndroid\b/i.test(ua)) {
    osName = "Android";
  } else if (/\b(?:Macintosh|Mac OS X)\b/i.test(ua)) {
    osName = "macOS";
  } else if (/\bWindows\b/i.test(ua)) {
    osName = "Windows";
  } else if (/\bCrOS\b/i.test(ua)) {
    osName = "ChromeOS";
  } else if (/\bLinux\b/i.test(ua)) {
    osName = "Linux";
  }

  const summary = browser && osName
    ? `${browser} · ${osName}`
    : browser || osName || "Web 浏览器";
  return summary.slice(0, 48);
}

/**
 * 解析供二维码写入的宿主机局域网可达 URL：
 * 优先取 `urls.lan[0]`，无局域网网卡时仅在 `urls.primary` 非回环时回退，严禁写入 `127.0.0.1`。
 */
export function selectConsoleQrLanBaseUrl(input: {
  host: string;
  port: number;
  currentOrigin: string;
  networkInterfaces?: () => NodeJS.Dict<NetworkInterfaceInfo[]>;
}): string | undefined {
  const urls = buildConnectionUrls({
    host: input.host,
    port: input.port,
    currentOrigin: input.currentOrigin,
    networkInterfaces: input.networkInterfaces ?? os.networkInterfaces,
  });
  if (urls.lan.length > 0) {
    return urls.lan[0];
  }
  if (!isLoopbackOrigin(urls.primary)) {
    return urls.primary;
  }
  return undefined;
}

/** 构造与现网 `rcodex-gateway://login` 隔离的 Console 登录授权二维码 URI。 */
export function buildConsoleQrAuthUri(input: {
  challengeId: string;
  gatewayInstanceId: string;
  lanBaseUrl?: string;
  relayGatewayId?: string;
  gatewayName?: string;
}): string {
  const params = new URLSearchParams();
  params.set("v", "1");
  params.set("cid", input.challengeId);
  params.set("gid", input.gatewayInstanceId);
  if (input.lanBaseUrl?.trim() && !isLoopbackOrigin(input.lanBaseUrl.trim())) {
    params.set("lan", input.lanBaseUrl.trim());
  }
  if (input.relayGatewayId && RELAY_GATEWAY_ID_PATTERN.test(input.relayGatewayId)) {
    params.set("rid", input.relayGatewayId);
  }
  const trimmedName = input.gatewayName?.trim();
  if (trimmedName) {
    params.set("name", trimmedName.slice(0, 64));
  }
  return `rcodex-gateway://console-auth?${params.toString()}`;
}

/** 复用现网整数像素 SVG 渲染参数生成二维码。 */
export async function renderConsoleQrSvg(qrUri: string): Promise<string> {
  return renderQrSvg(qrUri, {
    errorCorrectionLevel: "L",
    margin: 4,
    scale: 6,
  });
}

class SlidingWindowRateLimiter {
  private readonly buckets = new Map<string, number[]>();

  constructor(
    private readonly windowMs: number,
    private readonly maxRequests: number,
    private readonly maxIps = CONSOLE_QR_RATE_MAX_IPS,
  ) {}

  checkAndConsume(ip: string, nowMs: number): ConsoleQrRateLimitResult {
    const key = (normalizeRemoteIp(ip) ?? (ip.trim() || "unknown")).slice(0, 128);
    const cutoff = nowMs - this.windowMs;

    let hits = this.buckets.get(key);
    if (hits) {
      let firstValid = 0;
      while (firstValid < hits.length && hits[firstValid]! <= cutoff) {
        firstValid += 1;
      }
      if (firstValid > 0) {
        hits = hits.slice(firstValid);
      }
    } else {
      if (this.buckets.size >= this.maxIps) {
        this.prune(cutoff);
        while (this.buckets.size >= this.maxIps) {
          const oldestKey = this.buckets.keys().next().value;
          if (oldestKey === undefined) break;
          this.buckets.delete(oldestKey);
        }
      }
      hits = [];
    }

    if (hits.length >= this.maxRequests) {
      const oldest = hits[0] ?? nowMs;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - nowMs) / 1000));
      this.buckets.delete(key);
      this.buckets.set(key, hits);
      return { allowed: false, retryAfterSec };
    }

    hits.push(nowMs);
    this.buckets.delete(key);
    this.buckets.set(key, hits);
    return { allowed: true };
  }

  private prune(cutoff: number): void {
    for (const [key, hits] of this.buckets.entries()) {
      const lastHit = hits[hits.length - 1];
      if (lastHit === undefined || lastHit <= cutoff) {
        this.buckets.delete(key);
      }
    }
  }
}

function sha256Buffer(value: string): Buffer {
  return crypto.createHash("sha256").update(value, "utf8").digest();
}

function isResolvedStatus(status: ConsoleQrChallengeStatus): boolean {
  return status === "approved" || status === "consumed" || status === "rejected";
}

function isActiveStatus(status: ConsoleQrChallengeStatus): boolean {
  return status === "pending" || status === "scanned";
}

/**
 * Console 局域网扫码授权挑战码内存状态机：
 * - 不保存明文 authToken，pollSecret 仅存 SHA-256 摘要并使用 timingSafeEqual 校验；
 * - 强制同源 IP 绑定、单次原子消费、120s TTL、全局 256 上限与单 IP 3 活跃上限；
 * - 独立滑动窗口频控，不污染 AuthRateLimiter 全局令牌熔断。
 */
export class ConsoleQrLoginStore {
  private readonly records = new Map<string, StoredConsoleQrChallenge>();
  private readonly ttlMs: number;
  private readonly maxGlobalEntries: number;
  private readonly maxActivePerIp: number;
  private readonly expiredGraceMs: number;
  private readonly createLimiter: SlidingWindowRateLimiter;
  private readonly pollLimiter: SlidingWindowRateLimiter;
  private readonly now: () => number;

  constructor(options: ConsoleQrLoginStoreOptions = {}) {
    this.ttlMs = Math.max(1_000, options.ttlMs ?? CONSOLE_QR_TTL_MS);
    this.maxGlobalEntries = Math.max(1, Math.trunc(options.maxGlobalEntries ?? CONSOLE_QR_MAX_GLOBAL_ENTRIES));
    this.maxActivePerIp = Math.max(1, Math.trunc(options.maxActivePerIp ?? CONSOLE_QR_MAX_ACTIVE_PER_IP));
    this.expiredGraceMs = Math.max(0, options.expiredGraceMs ?? CONSOLE_QR_EXPIRED_GRACE_MS);
    const rateWindowMs = Math.max(1_000, options.rateWindowMs ?? CONSOLE_QR_RATE_WINDOW_MS);
    this.createLimiter = new SlidingWindowRateLimiter(
      rateWindowMs,
      Math.max(1, Math.trunc(options.createLimitPerWindow ?? CONSOLE_QR_CREATE_LIMIT_PER_MIN)),
    );
    this.pollLimiter = new SlidingWindowRateLimiter(
      rateWindowMs,
      Math.max(1, Math.trunc(options.pollLimitPerWindow ?? CONSOLE_QR_POLL_LIMIT_PER_MIN)),
    );
    this.now = options.now ?? Date.now;
  }

  get size(): number {
    return this.records.size;
  }

  checkCreateRateLimit(ip: string): ConsoleQrRateLimitResult {
    return this.createLimiter.checkAndConsume(ip, this.now());
  }

  checkPollRateLimit(ip: string): ConsoleQrRateLimitResult {
    return this.pollLimiter.checkAndConsume(ip, this.now());
  }

  createChallenge(input: {
    requesterIp: string;
    requesterDevice?: string;
    gatewayName: string;
  }): CreatedConsoleQrChallenge {
    const nowMs = this.now();
    this.cleanup(nowMs);

    const normalizedIp = normalizeRemoteIp(input.requesterIp) ?? input.requesterIp.trim();
    this.enforcePerIpActiveLimit(normalizedIp);

    const challengeId = crypto.randomBytes(16).toString("base64url");
    const pollSecret = crypto.randomBytes(32).toString("base64url");
    const expiresAtMs = nowMs + this.ttlMs;

    this.records.set(challengeId, {
      challengeId,
      pollSecretHash: sha256Buffer(pollSecret),
      requesterIp: normalizedIp,
      requesterDevice: (input.requesterDevice?.trim() || "Web 浏览器").slice(0, 48),
      gatewayName: input.gatewayName,
      status: "pending",
      createdAtMs: nowMs,
      expiresAtMs,
    });
    this.enforceGlobalCap();

    return {
      challengeId,
      pollSecret,
      gatewayName: input.gatewayName,
      createdAt: new Date(nowMs).toISOString(),
      expiresAt: new Date(expiresAtMs).toISOString(),
      expiresInSeconds: Math.round(this.ttlMs / 1000),
      pollIntervalMs: CONSOLE_QR_POLL_INTERVAL_MS,
    };
  }

  pollChallenge(input: {
    challengeId: string;
    pollSecret: string;
    requesterIp: string;
  }): ConsoleQrPollResult {
    const nowMs = this.now();
    this.cleanup(nowMs);

    if (
      !CHALLENGE_ID_PATTERN.test(input.challengeId)
      || !input.pollSecret
      || input.pollSecret.length > 256
    ) {
      return { ok: false, error: "challenge_not_found" };
    }

    const record = this.records.get(input.challengeId);
    if (!record) {
      return { ok: false, error: "challenge_not_found" };
    }

    const normalizedIp = normalizeRemoteIp(input.requesterIp);
    const secretHash = sha256Buffer(input.pollSecret);
    const secretMatches =
      secretHash.length === record.pollSecretHash.length
      && crypto.timingSafeEqual(secretHash, record.pollSecretHash);
    if (!secretMatches || !normalizedIp || normalizedIp !== record.requesterIp) {
      return { ok: false, error: "challenge_not_found" };
    }

    const expiresAt = new Date(record.expiresAtMs).toISOString();
    if (record.status === "approved") {
      // 同步原子置为 consumed，保证单次消费、杜绝重放。
      record.status = "consumed";
      return { ok: true, status: "approved", expiresAt };
    }

    return { ok: true, status: record.status, expiresAt };
  }

  inspectChallenge(challengeId: string): ConsoleQrInspectResult {
    const nowMs = this.now();
    this.cleanup(nowMs);

    if (!CHALLENGE_ID_PATTERN.test(challengeId)) {
      return { ok: false, error: "challenge_not_found" };
    }
    const record = this.records.get(challengeId);
    if (!record) {
      return { ok: false, error: "challenge_not_found" };
    }
    if (record.status === "expired") {
      return { ok: false, error: "challenge_expired" };
    }
    if (isResolvedStatus(record.status)) {
      return { ok: false, error: "challenge_already_resolved" };
    }

    record.status = "scanned";
    return {
      ok: true,
      challenge: {
        challengeId: record.challengeId,
        status: "scanned",
        gatewayName: record.gatewayName,
        requesterIp: record.requesterIp,
        requesterDevice: record.requesterDevice,
        createdAt: new Date(record.createdAtMs).toISOString(),
        expiresAt: new Date(record.expiresAtMs).toISOString(),
      },
    };
  }

  decideChallenge(
    challengeId: string,
    action: ConsoleQrDecisionAction,
  ): ConsoleQrDecisionResult {
    const nowMs = this.now();
    this.cleanup(nowMs);

    if (!CHALLENGE_ID_PATTERN.test(challengeId)) {
      return { ok: false, error: "challenge_not_found" };
    }
    const record = this.records.get(challengeId);
    if (!record) {
      return { ok: false, error: "challenge_not_found" };
    }
    if (record.status === "expired") {
      return { ok: false, error: "challenge_expired" };
    }
    if (isResolvedStatus(record.status)) {
      return { ok: false, error: "challenge_already_resolved" };
    }

    const nextStatus = action === "approve" ? "approved" : "rejected";
    record.status = nextStatus;
    return { ok: true, challengeId: record.challengeId, status: nextStatus };
  }

  private cleanup(nowMs: number): void {
    for (const [id, record] of this.records.entries()) {
      if (record.expiresAtMs <= nowMs && !isResolvedStatus(record.status) && record.status !== "expired") {
        record.status = "expired";
      }
      if (record.expiresAtMs + this.expiredGraceMs <= nowMs) {
        this.records.delete(id);
      }
    }
  }

  private enforcePerIpActiveLimit(normalizedIp: string): void {
    const active = [...this.records.values()]
      .filter((record) => record.requesterIp === normalizedIp && isActiveStatus(record.status))
      .sort((left, right) => left.createdAtMs - right.createdAtMs);

    const overflow = active.length - this.maxActivePerIp + 1;
    if (overflow <= 0) return;

    for (const record of active.slice(0, overflow)) {
      record.status = "expired";
    }
  }

  private enforceGlobalCap(): void {
    if (this.records.size <= this.maxGlobalEntries) {
      return;
    }

    const rank = (status: ConsoleQrChallengeStatus): number => {
      if (status === "expired") return 0;
      if (status === "consumed" || status === "rejected") return 1;
      if (status === "pending") return 2;
      if (status === "scanned") return 3;
      return 4;
    };

    const sorted = [...this.records.values()].sort((left, right) => {
      const rankDiff = rank(left.status) - rank(right.status);
      return rankDiff !== 0 ? rankDiff : left.createdAtMs - right.createdAtMs;
    });

    const removeCount = this.records.size - this.maxGlobalEntries;
    for (const record of sorted.slice(0, removeCount)) {
      this.records.delete(record.challengeId);
    }
  }
}
