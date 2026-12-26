import dns from "node:dns/promises";
import net from "node:net";

export const SANDBOX_MANIFEST_MAX_BYTES = 64 * 1024;
export const SANDBOX_ARCHIVE_MAX_BYTES = 2 * 1024 * 1024 * 1024; // 2 GiB
export const SANDBOX_MAX_REDIRECTS = 3;

const DOCKER_IMAGE_RE = /^[A-Za-z0-9][A-Za-z0-9._/:@-]{0,255}$/;
const SHA256_HEX_RE = /^[a-f0-9]{64}$/;

export type SandboxArch = "amd64" | "arm64";

export interface SandboxImageArtifact {
  url: string;
  sha256: string;
  sizeBytes: number;
  uncompressedSizeBytes?: number;
}

export interface SandboxImageManifest {
  schemaVersion: 1;
  imageTag: string;
  latestAlias?: string;
  publishedAt?: string;
  minGatewayVersion?: string;
  artifacts: Partial<Record<SandboxArch, SandboxImageArtifact>>;
}

export type DnsLookupFn = (hostname: string) => Promise<Array<{ address: string; family: number }>>;

export class SandboxImageError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(code: string, message: string, statusCode = 400, details?: Record<string, unknown>) {
    super(message);
    this.name = "SandboxImageError";
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

export function resolveHostSandboxArch(arch: string = process.arch): SandboxArch {
  if (arch === "x64") return "amd64";
  if (arch === "arm64") return "arm64";
  throw new SandboxImageError(
    "SANDBOX_ARCH_UNSUPPORTED",
    `当前主机架构（${arch}）暂不支持官方预构建沙箱镜像。`,
    400,
  );
}

function isForbiddenIpv4(ip: string): boolean {
  const parts = ip.split(".").map((n) => Number.parseInt(n, 10));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

export function isForbiddenIpAddress(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, "");
  const version = net.isIP(ip);
  if (version === 4) return isForbiddenIpv4(ip);
  if (version === 6) {
    if (ip === "::" || ip === "::1" || ip === "0:0:0:0:0:0:0:1" || ip === "0:0:0:0:0:0:0:0") return true;
    if (/^f[cd][0-9a-f]{2}:/.test(ip)) return true; // fc00::/7 ULA
    if (/^fe[89ab][0-9a-f]:/.test(ip)) return true; // fe80::/10 link-local
    const mappedV4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(ip);
    if (mappedV4) return isForbiddenIpv4(mappedV4[1]!);
    if (ip.startsWith("::ffff:")) return true;
    return false;
  }
  return true;
}

const defaultDnsLookup: DnsLookupFn = async (hostname) => {
  const records = await dns.lookup(hostname, { all: true });
  return records.map((r) => ({ address: r.address, family: r.family }));
};

/** 严格 HTTPS + DNS 全 IP 私网/回环/元数据 SSRF 防护。 */
export async function assertSafeHttpsUrlWithDns(
  rawUrl: string,
  dnsLookupImpl: DnsLookupFn = defaultDnsLookup,
): Promise<URL> {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048 || /[\s\r\n\0]/.test(trimmed)) {
    throw new SandboxImageError("SANDBOX_URL_FORBIDDEN", "下载地址格式不合法。", 400);
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new SandboxImageError("SANDBOX_URL_FORBIDDEN", "下载地址不是有效的 URL。", 400);
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
    throw new SandboxImageError("SANDBOX_URL_FORBIDDEN", "仅允许使用不带凭据的 HTTPS 安全地址。", 400);
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".localhost") || host === "metadata.google.internal") {
    throw new SandboxImageError("SANDBOX_URL_FORBIDDEN", "禁止访问本机或内网地址。", 400);
  }
  if (net.isIP(host)) {
    if (isForbiddenIpAddress(host)) {
      throw new SandboxImageError("SANDBOX_URL_FORBIDDEN", "禁止访问回环、私网或云元数据 IP 地址。", 400);
    }
    return parsed;
  }

  let resolved: Array<{ address: string; family: number }>;
  try {
    resolved = await dnsLookupImpl(host);
  } catch {
    throw new SandboxImageError("SANDBOX_FETCH_FAILED", "无法解析下载地址域名，请检查网络连接。", 502);
  }
  if (resolved.length === 0 || resolved.some((r) => isForbiddenIpAddress(r.address))) {
    throw new SandboxImageError("SANDBOX_URL_FORBIDDEN", "下载地址解析到了受限内网或回环地址，已拒绝访问。", 400);
  }
  return parsed;
}

/** 携带 SSRF 守卫的受控 fetch：手动处理最多 3 跳重定向，每一跳均复检 HTTPS + DNS 全 IP。 */
export async function fetchWithSsrfGuard(
  rawUrl: string,
  options: {
    signal?: AbortSignal;
    fetchImpl?: typeof fetch;
    dnsLookupImpl?: DnsLookupFn;
  } = {},
): Promise<Response> {
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  let currentUrl = rawUrl;
  for (let hop = 0; hop <= SANDBOX_MAX_REDIRECTS; hop += 1) {
    const parsed = await assertSafeHttpsUrlWithDns(currentUrl, options.dnsLookupImpl);
    const resp = await fetchFn(parsed.toString(), {
      method: "GET",
      redirect: "manual",
      signal: options.signal,
    });
    if (resp.status >= 300 && resp.status < 400) {
      const location = resp.headers.get("location")?.trim();
      if (!location) {
        throw new SandboxImageError("SANDBOX_FETCH_FAILED", "下载地址返回了无效的重定向响应。", 502);
      }
      if (hop >= SANDBOX_MAX_REDIRECTS) {
        throw new SandboxImageError("SANDBOX_URL_FORBIDDEN", "下载地址重定向次数超过上限（3 次）。", 400);
      }
      currentUrl = new URL(location, parsed).toString();
      continue;
    }
    return resp;
  }
  throw new SandboxImageError("SANDBOX_URL_FORBIDDEN", "下载地址重定向次数超过上限。", 400);
}

export function parseSandboxImageManifest(raw: unknown): SandboxImageManifest {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new SandboxImageError("SANDBOX_MANIFEST_INVALID", "镜像清单格式不正确。", 502);
  }
  const obj = raw as Record<string, unknown>;
  if (obj.schemaVersion !== 1) {
    throw new SandboxImageError("SANDBOX_MANIFEST_INVALID", "不支持的镜像清单版本。", 502);
  }
  const imageTag = typeof obj.imageTag === "string" ? obj.imageTag.trim() : "";
  if (!DOCKER_IMAGE_RE.test(imageTag) || imageTag.includes("..")) {
    throw new SandboxImageError("SANDBOX_MANIFEST_INVALID", "镜像清单中的 imageTag 不合法。", 502);
  }
  const latestAlias = typeof obj.latestAlias === "string" && DOCKER_IMAGE_RE.test(obj.latestAlias.trim())
    ? obj.latestAlias.trim()
    : undefined;
  if (!obj.artifacts || typeof obj.artifacts !== "object" || Array.isArray(obj.artifacts)) {
    throw new SandboxImageError("SANDBOX_MANIFEST_INVALID", "镜像清单缺少 artifacts 字段。", 502);
  }
  const rawArtifacts = obj.artifacts as Record<string, unknown>;
  const artifacts: Partial<Record<SandboxArch, SandboxImageArtifact>> = {};
  for (const arch of ["amd64", "arm64"] as const) {
    const entry = rawArtifacts[arch];
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const item = entry as Record<string, unknown>;
    const url = typeof item.url === "string" ? item.url.trim() : "";
    const sha256 = typeof item.sha256 === "string" ? item.sha256.trim().toLowerCase() : "";
    const sizeBytes = typeof item.sizeBytes === "number" ? item.sizeBytes : -1;
    const uncompressedSizeBytes = typeof item.uncompressedSizeBytes === "number" && Number.isFinite(item.uncompressedSizeBytes)
      ? item.uncompressedSizeBytes
      : undefined;
    if (!url || !SHA256_HEX_RE.test(sha256) || !Number.isSafeInteger(sizeBytes) || sizeBytes <= 0 || sizeBytes > SANDBOX_ARCHIVE_MAX_BYTES) {
      throw new SandboxImageError("SANDBOX_MANIFEST_INVALID", `镜像清单 ${arch} 产物元数据不合法。`, 502);
    }
    artifacts[arch] = { url, sha256, sizeBytes, ...(uncompressedSizeBytes ? { uncompressedSizeBytes } : {}) };
  }
  return {
    schemaVersion: 1,
    imageTag,
    ...(latestAlias ? { latestAlias } : {}),
    ...(typeof obj.publishedAt === "string" ? { publishedAt: obj.publishedAt } : {}),
    ...(typeof obj.minGatewayVersion === "string" ? { minGatewayVersion: obj.minGatewayVersion } : {}),
    artifacts,
  };
}

export async function fetchSandboxImageManifest(
  manifestUrl: string,
  options: {
    arch?: SandboxArch;
    signal?: AbortSignal;
    fetchImpl?: typeof fetch;
    dnsLookupImpl?: DnsLookupFn;
  } = {},
): Promise<{ manifest: SandboxImageManifest; arch: SandboxArch; artifact: SandboxImageArtifact }> {
  const arch = options.arch ?? resolveHostSandboxArch();
  const timeoutSignal = AbortSignal.timeout(15_000);
  const combined = options.signal ? AbortSignal.any([options.signal, timeoutSignal]) : timeoutSignal;
  const resp = await fetchWithSsrfGuard(manifestUrl, {
    signal: combined,
    fetchImpl: options.fetchImpl,
    dnsLookupImpl: options.dnsLookupImpl,
  });
  if (!resp.ok) {
    throw new SandboxImageError("SANDBOX_FETCH_FAILED", `拉取镜像清单失败（HTTP ${resp.status}）。`, 502);
  }
  const text = await resp.text();
  if (Buffer.byteLength(text, "utf8") > SANDBOX_MANIFEST_MAX_BYTES) {
    throw new SandboxImageError("SANDBOX_MANIFEST_INVALID", "镜像清单体积超出 64 KiB 上限。", 502);
  }
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(text);
  } catch {
    throw new SandboxImageError("SANDBOX_MANIFEST_INVALID", "镜像清单 JSON 解析失败。", 502);
  }
  const manifest = parseSandboxImageManifest(parsedJson);
  const artifact = manifest.artifacts[arch];
  if (!artifact) {
    throw new SandboxImageError("SANDBOX_ARCH_UNSUPPORTED", `镜像清单中未提供 ${arch} 架构安装包。`, 400);
  }
  return { manifest, arch, artifact };
}
