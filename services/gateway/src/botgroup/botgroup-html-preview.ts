import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import fs from "node:fs/promises";
import type http from "node:http";
import path from "node:path";
import { verifyRootPath } from "../file-access/unified-file-resolver.js";
import { JsonBodyReadError, readJsonBody } from "../http-json-body.js";
import {
  resolveScopeRoot,
  type BotGroupFileScope,
} from "./botgroup-files.js";
import {
  extractCssAssetReferences,
  extractHtmlAssetReferences,
  extractJsAssetReferences,
  getAllowedPreviewMime,
  HTML_PREVIEW_MAX_ASSET_BYTES,
  HTML_PREVIEW_MAX_ASSETS,
  HTML_PREVIEW_MAX_ENTRY_BYTES,
  HTML_PREVIEW_MAX_TOTAL_BYTES,
  matchesAllowedMimeMagic,
  resolvePreviewAssetPath,
  validatePreviewRelativePath,
} from "./botgroup-html-preview-refs.js";
import { READ_REGULAR_NOFOLLOW, isSensitiveReferencedFilePath } from "./botgroup-referenced-file-path.js";
import type { BotGroupService } from "./botgroup-service.js";
import { assertValidGroupId, BotGroupValidationError } from "./botgroup-types.js";

const PREVIEW_TOKEN_HEADER = "x-rcodex-preview-token";
const PREVIEW_TOKEN_TTL_MS = 5 * 60 * 1000;
const MAX_PREVIEW_SESSIONS = 64;
const MAX_CONCURRENT_ASSET_READS_PER_SESSION = 4;
const MAX_JSON_BODY_BYTES = 16 * 1024;
const ASSET_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

export interface HtmlPreviewAssetManifestItem {
  id: string;
  path: string;
  mime: string;
  size: number;
}

interface BoundAssetRecord extends HtmlPreviewAssetManifestItem {
  scopeRelativePath: string;
  ino: number;
  mtimeMs: number;
}

interface PreviewSessionRecord {
  tokenHash: Buffer;
  subjectHash: string;
  groupId: string;
  scope: "workspace" | "deliverables";
  rootDir: string;
  realRoot: string;
  entryPath: string;
  entryIno: number;
  entrySize: number;
  entryMtimeMs: number;
  assetsById: Map<string, BoundAssetRecord>;
  expiresAtMs: number;
  activeReads: number;
}

const storesByService = new WeakMap<BotGroupService, BotGroupHtmlPreviewStore>();

function getStore(service: BotGroupService): BotGroupHtmlPreviewStore {
  let store = storesByService.get(service);
  if (!store) {
    store = new BotGroupHtmlPreviewStore();
    storesByService.set(service, store);
  }
  return store;
}

function sha256Buf(raw: string): Buffer {
  return createHash("sha256").update(raw).digest();
}

function sha256Hex(raw: string): string {
  return createHash("sha256").update(raw).digest("hex");
}

function deriveAssetId(assetPath: string): string {
  return createHash("sha256").update(assetPath).digest("base64url").slice(0, 16);
}

function deriveSubjectHash(authHeader: string | undefined): string {
  return sha256Hex(authHeader?.trim() || "authorized-user");
}

function normalizeBotGroupPath(pathname: string): string | undefined {
  if (pathname === "/botgroups" || pathname.startsWith("/botgroups/")) return pathname;
  if (pathname === "/api/botgroups" || pathname.startsWith("/api/botgroups/")) return pathname.slice(4);
  return undefined;
}

function writeError(res: http.ServerResponse, status: number, error: string): void {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.end(JSON.stringify({ error }));
}

function writeJson(res: http.ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.end(JSON.stringify(body));
}

function parseAllowedScope(raw: unknown): "workspace" | "deliverables" {
  const val = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (val === "workspace" || val === "deliverables") return val;
  throw new BotGroupValidationError("preview_scope_not_allowed", "preview_scope_not_allowed", 400);
}

async function verifyAndReadRegularFile(input: {
  rootDir: string;
  realRoot: string;
  relativePath: string;
  maxBytes: number;
  expected?: { ino: number; size: number; mtimeMs: number };
}): Promise<{ buffer: Buffer; ino: number; size: number; mtimeMs: number }> {
  if (isSensitiveReferencedFilePath(input.relativePath)) {
    throw new BotGroupValidationError("preview_forbidden", "preview_forbidden", 403);
  }
  const absPath = await verifyRootPath(input.rootDir, input.relativePath, (reason) => {
    if (reason === "missing") return new BotGroupValidationError("preview_not_found", "preview_not_found", 404);
    if (reason === "symlink") return new BotGroupValidationError("preview_forbidden", "preview_forbidden", 403);
    return new BotGroupValidationError("preview_forbidden", "preview_forbidden", 403);
  });
  const handle = await fs.open(absPath, READ_REGULAR_NOFOLLOW).catch((err: NodeJS.ErrnoException) => {
    if (err.code === "ENOENT") throw new BotGroupValidationError("preview_not_found", "preview_not_found", 404);
    if (err.code === "ELOOP") throw new BotGroupValidationError("preview_forbidden", "preview_forbidden", 403);
    throw err;
  });
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) {
      throw new BotGroupValidationError("preview_forbidden", "preview_forbidden", 403);
    }
    const realTarget = await fs.realpath(absPath).catch(() => undefined);
    if (!realTarget || (realTarget !== input.realRoot && !realTarget.startsWith(`${input.realRoot}${path.sep}`))) {
      throw new BotGroupValidationError("preview_forbidden", "preview_forbidden", 403);
    }
    if (input.expected) {
      if (
        stat.ino !== input.expected.ino
        || stat.size !== input.expected.size
        || Math.abs(stat.mtimeMs - input.expected.mtimeMs) > 0.5
      ) {
        throw new BotGroupValidationError("preview_version_changed", "preview_version_changed", 409);
      }
    }
    if (stat.size > input.maxBytes) {
      throw new BotGroupValidationError("preview_budget_exceeded", "preview_budget_exceeded", 413);
    }
    const buf = Buffer.allocUnsafe(stat.size);
    let offset = 0;
    while (offset < stat.size) {
      const { bytesRead } = await handle.read(buf, offset, stat.size - offset, offset);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    if (offset !== stat.size) {
      throw new BotGroupValidationError("preview_version_changed", "preview_version_changed", 409);
    }
    return { buffer: buf, ino: stat.ino, size: stat.size, mtimeMs: stat.mtimeMs };
  } finally {
    await handle.close().catch(() => undefined);
  }
}

export class BotGroupHtmlPreviewStore {
  private readonly sessions = new Map<string, PreviewSessionRecord>();
  private readonly now: () => number;

  constructor(options?: { now?: () => number }) {
    this.now = options?.now ?? (() => Date.now());
  }

  private pruneExpired(): void {
    const nowMs = this.now();
    for (const [key, session] of this.sessions.entries()) {
      if (session.expiresAtMs <= nowMs) {
        this.sessions.delete(key);
      }
    }
  }

  create(record: Omit<PreviewSessionRecord, "tokenHash" | "expiresAtMs" | "activeReads">): {
    token: string;
    expiresAt: string;
  } {
    this.pruneExpired();
    if (this.sessions.size >= MAX_PREVIEW_SESSIONS) {
      const oldestKey = this.sessions.keys().next().value;
      if (oldestKey) this.sessions.delete(oldestKey);
    }
    const token = randomBytes(32).toString("base64url");
    const tokenHash = sha256Buf(token);
    const key = tokenHash.toString("hex");
    const expiresAtMs = this.now() + PREVIEW_TOKEN_TTL_MS;
    this.sessions.set(key, {
      ...record,
      tokenHash,
      expiresAtMs,
      activeReads: 0,
    });
    return { token, expiresAt: new Date(expiresAtMs).toISOString() };
  }

  lookup(token: string): PreviewSessionRecord | undefined {
    this.pruneExpired();
    const tokenHash = sha256Buf(token);
    const key = tokenHash.toString("hex");
    const session = this.sessions.get(key);
    if (!session) return undefined;
    if (session.tokenHash.length !== tokenHash.length || !timingSafeEqual(session.tokenHash, tokenHash)) {
      return undefined;
    }
    return session;
  }
}

/**
 * 薄挂载路由：
 * - POST /botgroups/:groupId/files/html-preview（及 /api 别名）
 * - GET  /botgroups/:groupId/files/html-preview/assets/:id（及 /api 别名）
 */
export async function handleBotGroupHtmlPreviewRoute(input: {
  method: string;
  pathname: string;
  authorized: boolean;
  authorizationHeader?: string;
  req: http.IncomingMessage;
  res: http.ServerResponse;
  service: BotGroupService;
  allowedFilesystemRoots: string[];
}): Promise<boolean> {
  const normalized = normalizeBotGroupPath(input.pathname);
  if (!normalized) return false;

  const initMatch = normalized.match(/^\/botgroups\/([^/]+)\/files\/html-preview$/);
  const assetMatch = normalized.match(/^\/botgroups\/([^/]+)\/files\/html-preview\/assets\/([^/]+)$/);
  if (!initMatch && !assetMatch) return false;

  if (initMatch && input.method !== "POST") return false;
  if (assetMatch && input.method !== "GET") return false;

  if (!input.authorized) {
    writeError(input.res, 401, "unauthorized");
    return true;
  }

  let groupId: string;
  try {
    groupId = assertValidGroupId(decodeURIComponent((initMatch ?? assetMatch)![1]!));
  } catch {
    writeError(input.res, 400, "invalid_group_id");
    return true;
  }

  const subjectHash = deriveSubjectHash(input.authorizationHeader);
  const store = getStore(input.service);

  if (initMatch) {
    let body: unknown;
    try {
      body = await readJsonBody(input.req, MAX_JSON_BODY_BYTES);
    } catch (err) {
      if (err instanceof JsonBodyReadError) {
        writeError(input.res, err.code === "request_body_too_large" ? 413 : 400, "invalid_request");
        return true;
      }
      writeError(input.res, 400, "invalid_request");
      return true;
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      writeError(input.res, 400, "invalid_request");
      return true;
    }
    const rec = body as { scope?: unknown; path?: unknown };
    let scope: "workspace" | "deliverables";
    try {
      scope = parseAllowedScope(rec.scope);
    } catch {
      writeError(input.res, 400, "preview_scope_not_allowed");
      return true;
    }
    if (typeof rec.path !== "string") {
      writeError(input.res, 400, "invalid_preview_path");
      return true;
    }
    const entryPath = validatePreviewRelativePath(rec.path);
    if (!entryPath || !/\.html?$/i.test(entryPath)) {
      writeError(input.res, 400, "invalid_preview_path");
      return true;
    }

    try {
      const { rootDir } = await resolveScopeRoot({
        service: input.service,
        groupId,
        scope: scope as BotGroupFileScope,
        allowedFilesystemRoots: input.allowedFilesystemRoots,
      });
      const realRoot = await fs.realpath(rootDir).catch(() => undefined);
      if (!realRoot) {
        writeError(input.res, 404, "preview_not_found");
        return true;
      }
      const entry = await verifyAndReadRegularFile({
        rootDir,
        realRoot,
        relativePath: entryPath,
        maxBytes: HTML_PREVIEW_MAX_ENTRY_BYTES,
      });
      const html = entry.buffer.toString("utf8");
      const htmlDirPosix = path.posix.dirname(entryPath) === "." ? "" : path.posix.dirname(entryPath);

      const assetsById = new Map<string, BoundAssetRecord>();
      const seenAssetPaths = new Set<string>();
      const queue: Array<{ rawRef: string; baseSubDir: string }> = extractHtmlAssetReferences(html).map((rawRef) => ({
        rawRef,
        baseSubDir: "",
      }));
      let totalBytes = 0;
      let partial = false;
      const scannedSecondaryPaths = new Set<string>();

      while (queue.length > 0) {
        const next = queue.shift()!;
        const resolved = resolvePreviewAssetPath(htmlDirPosix, next.rawRef, next.baseSubDir);
        if (!resolved) {
          partial = true;
          continue;
        }
        if (seenAssetPaths.has(resolved.assetPath)) continue;
        seenAssetPaths.add(resolved.assetPath);

        const mime = getAllowedPreviewMime(resolved.assetPath);
        if (!mime) {
          partial = true;
          continue;
        }

        let fileResult: { buffer: Buffer; ino: number; size: number; mtimeMs: number };
        try {
          fileResult = await verifyAndReadRegularFile({
            rootDir,
            realRoot,
            relativePath: resolved.scopeRelativePath,
            maxBytes: HTML_PREVIEW_MAX_ASSET_BYTES,
          });
        } catch (err) {
          if (err instanceof BotGroupValidationError && err.statusCode === 413) {
            writeError(input.res, 413, "preview_budget_exceeded");
            return true;
          }
          partial = true;
          continue;
        }

        if (!matchesAllowedMimeMagic(fileResult.buffer, mime)) {
          partial = true;
          continue;
        }

        if (assetsById.size >= HTML_PREVIEW_MAX_ASSETS || totalBytes + fileResult.size > HTML_PREVIEW_MAX_TOTAL_BYTES) {
          writeError(input.res, 413, "preview_budget_exceeded");
          return true;
        }

        const id = deriveAssetId(resolved.assetPath);
        assetsById.set(id, {
          id,
          path: resolved.assetPath,
          mime,
          size: fileResult.size,
          scopeRelativePath: resolved.scopeRelativePath,
          ino: fileResult.ino,
          mtimeMs: fileResult.mtimeMs,
        });
        totalBytes += fileResult.size;

        // 单层有界二次扫描外链 CSS/JS 的同目录资源引用（防环）。
        if ((mime === "text/css" || mime === "text/javascript") && !scannedSecondaryPaths.has(resolved.assetPath)) {
          scannedSecondaryPaths.add(resolved.assetPath);
          const subDir = path.posix.dirname(resolved.assetPath) === "." ? "" : path.posix.dirname(resolved.assetPath);
          const text = fileResult.buffer.toString("utf8");
          const nested = mime === "text/css" ? extractCssAssetReferences(text) : extractJsAssetReferences(text);
          for (const nestedRef of nested) {
            queue.push({ rawRef: nestedRef, baseSubDir: subDir });
          }
        }
      }

      const { token, expiresAt } = store.create({
        subjectHash,
        groupId,
        scope,
        rootDir,
        realRoot,
        entryPath,
        entryIno: entry.ino,
        entrySize: entry.size,
        entryMtimeMs: entry.mtimeMs,
        assetsById,
      });

      const assets: HtmlPreviewAssetManifestItem[] = [...assetsById.values()].map(({ id, path: assetPath, mime, size }) => ({
        id,
        path: assetPath,
        mime,
        size,
      }));
      writeJson(input.res, 200, { html, previewToken: token, expiresAt, assets, partial });
      return true;
    } catch (err) {
      if (err instanceof BotGroupValidationError) {
        const code = err.statusCode === 413 ? "preview_budget_exceeded"
          : err.statusCode === 404 ? "preview_not_found"
            : err.statusCode === 403 ? "preview_forbidden"
              : err.statusCode === 409 ? "preview_version_changed"
                : "preview_error";
        writeError(input.res, err.statusCode, code);
        return true;
      }
      writeError(input.res, 500, "preview_error");
      return true;
    }
  }

  // GET /botgroups/:groupId/files/html-preview/assets/:id
  const rawAssetId = assetMatch![2]!;
  if (!ASSET_ID_RE.test(rawAssetId)) {
    writeError(input.res, 400, "invalid_asset_id");
    return true;
  }
  const rawTokenHeader = input.req.headers[PREVIEW_TOKEN_HEADER];
  const token = typeof rawTokenHeader === "string" ? rawTokenHeader.trim() : "";
  if (!token) {
    writeError(input.res, 401, "preview_token_required");
    return true;
  }
  const session = store.lookup(token);
  if (!session) {
    writeError(input.res, 410, "preview_token_expired");
    return true;
  }
  if (session.groupId !== groupId || session.subjectHash !== subjectHash) {
    writeError(input.res, 403, "preview_access_denied");
    return true;
  }
  const asset = session.assetsById.get(rawAssetId);
  if (!asset) {
    writeError(input.res, 404, "preview_asset_not_found");
    return true;
  }
  if (session.activeReads >= MAX_CONCURRENT_ASSET_READS_PER_SESSION) {
    writeError(input.res, 429, "preview_rate_limited");
    return true;
  }

  session.activeReads += 1;
  try {
    const { rootDir: currentRoot } = await resolveScopeRoot({
      service: input.service,
      groupId,
      scope: session.scope,
      allowedFilesystemRoots: input.allowedFilesystemRoots,
    });
    if (path.resolve(currentRoot) !== path.resolve(session.rootDir)) {
      writeError(input.res, 409, "preview_version_changed");
      return true;
    }
    const currentRealRoot = await fs.realpath(currentRoot).catch(() => undefined);
    if (!currentRealRoot || currentRealRoot !== session.realRoot) {
      writeError(input.res, 409, "preview_version_changed");
      return true;
    }
    // 复核入口 HTML 未变更，防混用旧清单与新文件。
    await verifyAndReadRegularFile({
      rootDir: session.rootDir,
      realRoot: session.realRoot,
      relativePath: session.entryPath,
      maxBytes: HTML_PREVIEW_MAX_ENTRY_BYTES,
      expected: { ino: session.entryIno, size: session.entrySize, mtimeMs: session.entryMtimeMs },
    });
    // 复核并读取目标资源（打开句柄后复查边界、inode、size 与 mtime）。
    const data = await verifyAndReadRegularFile({
      rootDir: session.rootDir,
      realRoot: session.realRoot,
      relativePath: asset.scopeRelativePath,
      maxBytes: HTML_PREVIEW_MAX_ASSET_BYTES,
      expected: { ino: asset.ino, size: asset.size, mtimeMs: asset.mtimeMs },
    });
    if (!matchesAllowedMimeMagic(data.buffer, asset.mime)) {
      writeError(input.res, 415, "preview_unsupported_mime");
      return true;
    }
    input.res.statusCode = 200;
    input.res.setHeader("Content-Type", asset.mime);
    input.res.setHeader("Content-Length", String(data.buffer.byteLength));
    input.res.setHeader("Cache-Control", "private, no-store");
    input.res.setHeader("X-Content-Type-Options", "nosniff");
    input.res.setHeader("Content-Security-Policy", "sandbox; default-src 'none'");
    input.res.setHeader("Content-Disposition", "attachment");
    input.res.end(data.buffer);
    return true;
  } catch (err) {
    if (err instanceof BotGroupValidationError) {
      const code = err.statusCode === 409 ? "preview_version_changed"
        : err.statusCode === 403 ? "preview_forbidden"
          : err.statusCode === 404 ? "preview_not_found"
            : err.statusCode === 413 ? "preview_budget_exceeded"
              : "preview_error";
      writeError(input.res, err.statusCode, code);
      return true;
    }
    writeError(input.res, 500, "preview_error");
    return true;
  } finally {
    session.activeReads = Math.max(0, session.activeReads - 1);
  }
}
