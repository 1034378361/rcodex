import { imageMetadata } from "../image-thumbnail-service.js";
import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Stats } from "node:fs";
import fs, { type FileHandle } from "node:fs/promises";
import path from "node:path";
import { sessionFileETag } from "../session-file-access.js";
import { classifyBotGroupFile } from "./botgroup-file-format.js";
import {
  createReferencedFilePolicy,
  logFilesystemSecurityBlock,
  parseAbsoluteFileReference,
  READ_REGULAR_NOFOLLOW,
} from "./botgroup-referenced-file-path.js";
import type { BotGroupStore } from "./botgroup-store.js";
import { BotGroupValidationError } from "./botgroup-types.js";

const TOKEN_TTL_MS = 15 * 60_000;
const MAX_TOKEN_LENGTH = 12 * 1024;
const tokenEncryptionKey = randomBytes(32);
const tokenSigningKey = randomBytes(32);

interface FileTokenPayload {
  groupId: string;
  groupCreatedAt: string;
  realPath: string;
  etag: string;
  exp: number;
}

export interface OpenedGroupFile {
  realPath: string;
  handle: FileHandle;
  stats: Stats;
  etag: string;
}

interface GroupFileAccess {
  store: BotGroupStore;
  groupId: string;
  allowedFilesystemRoots: readonly string[];
  builtinReadonlyRoots?: readonly string[];
}

function tokenSignature(body: string): Buffer {
  return Buffer.from(createHmac("sha256", tokenSigningKey).update(body).digest("base64url"), "ascii");
}

function issueFileToken(payload: FileTokenPayload): string {
  // HMAC 先认证密文、再解密；路径不会出现在可被客户端直接解码的票据正文中。
  const nonce = randomBytes(16);
  const cipher = createCipheriv("aes-256-ctr", tokenEncryptionKey, nonce);
  const encrypted = Buffer.concat([nonce, cipher.update(JSON.stringify(payload), "utf8"), cipher.final()]);
  const body = `bgr_v1.${encrypted.toString("base64url")}`;
  return `${body}.${tokenSignature(body).toString("ascii")}`;
}

function invalidToken(): BotGroupValidationError {
  return new BotGroupValidationError("文件访问票据无效或已过期，请重新打开链接", "botgroup_file_token_invalid", 403);
}

function verifyFileToken(fileToken: string, groupId: string): FileTokenPayload {
  const parts = fileToken.length <= MAX_TOKEN_LENGTH
    ? /^(bgr_v1\.([\w-]+))\.([\w-]{43})$/.exec(fileToken)
    : null;
  if (!parts || parts[0] !== fileToken || !timingSafeEqual(tokenSignature(parts[1]), Buffer.from(parts[3], "ascii"))) throw invalidToken();
  const encrypted = Buffer.from(parts[2], "base64url");
  const cipher = createDecipheriv("aes-256-ctr", tokenEncryptionKey, encrypted.subarray(0, 16));
  const payload = JSON.parse(Buffer.concat([cipher.update(encrypted.subarray(16)), cipher.final()]).toString("utf8")) as FileTokenPayload;
  if (payload.groupId !== groupId || payload.exp <= Date.now()) throw invalidToken();
  return payload;
}

export function groupFileChanged(): BotGroupValidationError {
  return new BotGroupValidationError("文件已变化，请重新打开链接", "botgroup_file_changed", 412);
}

function fileNotFound(): BotGroupValidationError {
  return new BotGroupValidationError("找不到该文件或文件夹，可能已移动或删除", "botgroup_file_not_found", 404);
}

function sensitiveForbidden(targetPath: string, reason: string): BotGroupValidationError {
  logFilesystemSecurityBlock({ source: "botgroup_referenced", targetPath, reason });
  return new BotGroupValidationError("受安全策略保护，无法打开此类敏感文件或目录", "botgroup_sensitive_path_forbidden", 403);
}

function symlinkForbidden(): BotGroupValidationError {
  return new BotGroupValidationError("无法打开符号链接指向的目标", "botgroup_symlink_not_allowed", 403);
}

function forbiddenPath(): BotGroupValidationError {
  return new BotGroupValidationError("文件不在允许访问范围内", "botgroup_external_forbidden", 403);
}

async function hasSymlinkComponent(targetPath: string, baseRoot?: string): Promise<boolean> {
  const start = baseRoot ? path.resolve(baseRoot) : path.parse(targetPath).root;
  const rel = path.relative(start, targetPath);
  if (!rel || rel.startsWith("..")) {
    const stat = await fs.lstat(targetPath).catch(() => undefined);
    return Boolean(stat?.isSymbolicLink());
  }
  let current = start;
  for (const seg of rel.split(path.sep).filter(Boolean)) {
    current = path.join(current, seg);
    const stat = await fs.lstat(current).catch(() => undefined);
    if (stat?.isSymbolicLink()) return true;
  }
  return false;
}

export async function openVerifiedGroupFile(realPath: string, etag: string): Promise<OpenedGroupFile> {
  const before = await fs.lstat(realPath).catch(() => undefined);
  if (!before) throw fileNotFound();
  if (before.isDirectory()) {
    throw new BotGroupValidationError("这是文件夹，请在目录列表中打开查看", "botgroup_file_is_directory", 400);
  }
  if (before.isSymbolicLink()) throw symlinkForbidden();
  if (!before.isFile() || sessionFileETag(before) !== etag) throw groupFileChanged();
  const handle = await fs.open(realPath, READ_REGULAR_NOFOLLOW).catch(() => undefined);
  if (!handle) throw groupFileChanged();
  try {
    const stats = await handle.stat();
    if (!stats.isFile() || sessionFileETag(stats) !== etag || await fs.realpath(realPath).catch(() => undefined) !== realPath) {
      throw groupFileChanged();
    }
    return { realPath, handle, stats, etag };
  } catch (error) {
    await handle.close();
    throw error;
  }
}

export async function resolveReferencedBotGroupFile(input: GroupFileAccess & { href: string }) {
  const candidates = parseAbsoluteFileReference(input.href);
  if (!candidates.length) return;
  const group = await input.store.getGroup(input.groupId);
  if (!group) throw new BotGroupValidationError("找不到当前研发群", "botgroup_not_found", 404);
  const policy = await createReferencedFilePolicy(
    input.allowedFilesystemRoots,
    input.store.rootDir,
    input.store.managedReadableRoots(),
    input.builtinReadonlyRoots,
  );
  let missingReference = false;
  for (const candidate of candidates) {
    const { absolutePath } = candidate;
    if (policy.sensitive(absolutePath)) throw sensitiveForbidden(absolutePath, "sensitive_blacklist");
    const outside = !policy.permits(absolutePath);
    // 未授权路径必须先命中本群的原始引用。引用核验不授予读取权，禁止通过软链建议授权新位置。
    if (outside && !await input.store.hasMessageFileReference({
      groupId: input.groupId, absolutePath, realPath: absolutePath, policy: policy.referenceOnly,
    })) continue;
    const rawStat = await fs.lstat(absolutePath).catch(() => undefined);
    if (!rawStat) {
      if (outside || await input.store.hasMessageFileReference({
        groupId: input.groupId, absolutePath, realPath: absolutePath, policy,
      })) missingReference = true;
      continue;
    }
    if (rawStat.isSymbolicLink()) throw symlinkForbidden();
    const realPath = await fs.realpath(absolutePath).catch(() => undefined);
    if (!realPath) {
      missingReference = true;
      continue;
    }
    if (policy.sensitive(realPath)) throw sensitiveForbidden(realPath, "sensitive_blacklist_realpath");
    const isDir = rawStat.isDirectory();
    if (!isDir && !rawStat.isFile()) throw forbiddenPath();

    if (outside) {
      if (path.relative(absolutePath, realPath) !== "") throw symlinkForbidden();
      const suggestedRoot = policy.suggestedRoot(realPath, isDir);
      if (!suggestedRoot || policy.permits(realPath)) throw forbiddenPath();
      if (await fs.realpath(absolutePath).catch(() => undefined) !== realPath) throw symlinkForbidden();
      throw new BotGroupValidationError(
        "所在目录尚未授权访问", "botgroup_external_root_not_allowed", 403,
        { suggestedRoot, fileName: path.basename(realPath), entryType: isDir ? "directory" : "file" },
      );
    }
    if (!policy.permits(realPath)) throw forbiddenPath();
    const matchedRoot = policy.matchedRoot(realPath);
    if (matchedRoot && await hasSymlinkComponent(absolutePath, matchedRoot)) {
      throw symlinkForbidden();
    }
    if (!await input.store.hasMessageFileReference({ ...candidate, groupId: input.groupId, realPath, policy })) break;

    if (isDir) {
      const rootPath = matchedRoot ? path.resolve(matchedRoot) : path.dirname(realPath);
      const relativePath = path.relative(rootPath, realPath).split(path.sep).join("/");
      return {
        entryType: "directory" as const,
        scope: "external" as const,
        accessMode: "referenced-readonly" as const,
        displayName: path.basename(realPath) || rootPath,
        relativePath: relativePath === "." ? "" : relativePath,
        rootPath,
        modifiedAt: rawStat.mtime.toISOString(),
        readonly: true as const,
        originLabel: "群外目录（只读）",
      };
    }

    const stats = await fs.lstat(realPath).catch(() => undefined);
    if (!stats?.isFile()) throw forbiddenPath();
    const etag = sessionFileETag(stats);
    const file = await openVerifiedGroupFile(realPath, etag);
    try {
      if (await fs.realpath(candidate.absolutePath).catch(() => undefined) !== realPath) throw groupFileChanged();
      const exp = Date.now() + TOKEN_TTL_MS;
      const displayName = path.basename(realPath);
      return {
        entryType: "file" as const,
        accessMode: "referenced-readonly" as const,
        fileToken: issueFileToken({ groupId: input.groupId, groupCreatedAt: group.createdAt, realPath, etag, exp }),
        expiresAt: new Date(exp).toISOString(),
        displayName,
        size: file.stats.size,
        modifiedAt: file.stats.mtime.toISOString(),
        ...classifyBotGroupFile(displayName),
        ...await imageMetadata(realPath, file.handle),
        readonly: true as const,
        canArchiveToDeliverables: true as const,
        originLabel: "群外引用（只读）",
        ...(candidate.line ? { line: candidate.line } : {}),
        ...(candidate.column ? { column: candidate.column } : {}),
      };
    } finally {
      await file.handle.close();
    }
  }
  if (missingReference) throw fileNotFound();
  throw new BotGroupValidationError("当前群聊消息中没有关联该路径的引用记录", "botgroup_external_not_referenced", 403);
}

export async function openReferencedBotGroupFile(input: GroupFileAccess & { fileToken: string }): Promise<OpenedGroupFile> {
  const payload = verifyFileToken(input.fileToken, input.groupId);
  const group = await input.store.getGroup(input.groupId);
  if (!group || group.createdAt !== payload.groupCreatedAt) throw invalidToken();
  const policy = await createReferencedFilePolicy(
    input.allowedFilesystemRoots,
    input.store.rootDir,
    input.store.managedReadableRoots(),
    input.builtinReadonlyRoots,
  );
  if (!policy.permits(payload.realPath)) throw forbiddenPath();
  const realPath = await fs.realpath(payload.realPath).catch(() => undefined);
  if (!realPath) throw fileNotFound();
  if (!policy.permits(realPath)) throw forbiddenPath();
  if (realPath !== payload.realPath) throw groupFileChanged();
  return openVerifiedGroupFile(realPath, payload.etag);
}
