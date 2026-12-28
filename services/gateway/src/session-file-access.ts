import { parseSessionFileLinkHref, type ParsedSessionFileLink, orderedCandidates, verifyRootPath, readonlyRoot } from "./file-access/unified-file-resolver.js";
import fs from "node:fs/promises";
import { createHash } from "node:crypto";
import type { Stats } from "node:fs";
import path from "node:path";
import type { DirectoryEntry } from "./directory-entry.js";
import type { RemoteSession } from "./session.js";
import { isPathWithinAllowedRoots } from "./workspace-path.js";
import { normalizeWorkspaceRelativePath } from "./workspace-file.js";
import { resolveLinkedFileWorkspace, resolveSessionFileWorkspace, sessionFileWorkspace } from "./session-file-worktree.js";
import {
  collectBuiltinExemptedRootsSync,
  collectHostHomesSync,
  computeSafeSuggestedRoot,
  expandDataDirsSync,
  isSensitiveReferencedFilePath,
  logFilesystemSecurityBlock,
  parseAbsoluteFileReference,
} from "./botgroup/botgroup-referenced-file-path.js";

export class SessionFileAccessError extends Error {
  readonly code: string;
  readonly statusCode: number;
  readonly details?: Record<string, unknown>;

  constructor(
    message: string,
    code: string,
    statusCode: number,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "SessionFileAccessError";
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

export const MAX_SESSION_FILE_PREVIEW_BYTES = 10 * 1_048_576;
export const MAX_SESSION_DIRECTORY_ENTRIES = 500;

export interface SessionDirectoryListing {
  path: string;
  parentPath: string | null;
  entries: DirectoryEntry[];
  totalCount: number;
  truncated: boolean;
}

export interface SessionTextFile {
  absolutePath: string;
  relativePath: string;
  displayName: string;
  content: string;
  size: number;
  modifiedAt: string;
}

export interface SessionDownloadFile {
  absolutePath: string;
  relativePath: string;
  displayName: string;
  size: number;
  modifiedAt: string;
  etag: string;
}

export function sessionFileETag(stats: Stats): string {
  // 元数据指纹不扫描文件内容；替换文件或原地修改都会使后续分段的 If-Match 失效。
  const fingerprint = `${stats.dev}:${stats.ino}:${stats.size}:${stats.mtimeMs}:${stats.ctimeMs}`;
  return `"${createHash("sha256").update(fingerprint).digest("hex")}"`;
}

export interface ResolvedSessionFileLink extends SessionDownloadFile {
  entryType?: "file";
  scope?: "workspace" | "external";
  accessMode?: "referenced-readonly";
  rootPath?: string;
  readonly?: boolean;
  worktreePath?: string;
  line?: number;
  column?: number;
}

export interface ResolvedSessionDirectoryLink {
  entryType: "directory";
  scope?: "workspace" | "external";
  accessMode?: "referenced-readonly";
  rootPath?: string;
  worktreePath?: string;
  absolutePath: string;
  relativePath: string;
  displayName: string;
  modifiedAt: string;
  readonly: boolean;
}

export type ResolvedSessionLinkTarget = ResolvedSessionFileLink | ResolvedSessionDirectoryLink;

export { parseFileLocationSuffix, parseSessionFileLinkHref, type ParsedSessionFileLink } from "./file-access/unified-file-resolver.js";


async function resolveSafeSessionPath(input: {
  workspacePath: string;
  relativePath: string;
  allowRoot?: boolean;
  notFoundCode: string;
}): Promise<{ absolutePath: string; relativePath: string }> {
  const relativePath = normalizeWorkspaceRelativePath(input.relativePath, {
    allowRoot: input.allowRoot,
  });
  const absolutePath = await verifyRootPath(input.workspacePath, relativePath, (reason) => {
    if (reason === "missing") return new Error(input.notFoundCode);
    if (reason === "symlink") return new Error("session_file_symlink_not_allowed");
    return new SessionFileAccessError(
      "受安全策略保护，无法打开此路径",
      "session_sensitive_path_forbidden",
      403,
    );
  });
  return { absolutePath, relativePath };
}

function createSessionSensitiveChecker(dataDir?: string): (targetPath: string) => boolean {
  const homes = collectHostHomesSync();
  const agyBrainRoots = collectBuiltinExemptedRootsSync({ dataDir }).flatMap((entry) => entry.aliases);
  const dataDirs = expandDataDirsSync(dataDir);
  return (targetPath: string) => isSensitiveReferencedFilePath(targetPath, homes, false, agyBrainRoots, dataDirs);
}

async function resolveSessionOrBuiltinWorkspace(input: {
  session: RemoteSession;
  allowedFilesystemRoots: string[];
  worktreePath?: string;
  builtinReadonlyRoots?: readonly string[];
}): Promise<string> {
  if (input.worktreePath) {
    const normalized = path.resolve(input.worktreePath);
    if (
      input.builtinReadonlyRoots?.length
      && isPathWithinAllowedRoots(normalized, [...input.builtinReadonlyRoots])
    ) {
      return normalized;
    }
    if (isPathWithinAllowedRoots(normalized, input.allowedFilesystemRoots)) {
      return normalized;
    }
  }
  return resolveSessionFileWorkspace(input);
}

export async function listSessionWorkspaceDirectory(input: {
  session: RemoteSession;
  relativePath: string;
  allowedFilesystemRoots: string[];
  worktreePath?: string;
  builtinReadonlyRoots?: readonly string[];
  dataDir?: string;
}): Promise<SessionDirectoryListing> {
  const workspacePath = await resolveSessionOrBuiltinWorkspace(input);
  const resolved = await resolveSafeSessionPath({
    workspacePath,
    relativePath: input.relativePath,
    allowRoot: true,
    notFoundCode: "session_directory_not_found",
  });
  const isSensitive = createSessionSensitiveChecker(input.dataDir);
  if (isSensitive(resolved.absolutePath)) {
    logFilesystemSecurityBlock({ source: "session_list", targetPath: resolved.absolutePath, reason: "sensitive_blacklist" });
    throw new Error("session_file_path_escape");
  }
  const directoryStats = await fs.lstat(resolved.absolutePath).catch(() => undefined);
  if (!directoryStats?.isDirectory() || directoryStats.isSymbolicLink()) {
    throw new Error("session_directory_not_found");
  }

  const entries = await fs.readdir(resolved.absolutePath, { withFileTypes: true });
  const sortedEntries = entries.sort((left, right) => {
    if (left.isDirectory() !== right.isDirectory()) {
      return left.isDirectory() ? -1 : 1;
    }
    return left.name.localeCompare(right.name);
  });
  const limitedEntries = sortedEntries.slice(0, MAX_SESSION_DIRECTORY_ENTRIES);
  const visibleEntries = await Promise.all(limitedEntries.map(async (entry): Promise<DirectoryEntry | null> => {
    const entryAbsolutePath = path.join(resolved.absolutePath, entry.name);
    if (isSensitive(entryAbsolutePath)) {
      return null;
    }
    const stats = await fs.lstat(entryAbsolutePath).catch(() => undefined);
    if (!stats || stats.isSymbolicLink()) {
      return null;
    }
    const entryRelativePath = path.posix.join(resolved.relativePath, entry.name);
    if (stats.isDirectory()) {
      return {
        name: entry.name,
        path: entryRelativePath,
        type: "directory",
        size: null,
        modifiedAt: stats.mtime.toISOString(),
      } satisfies DirectoryEntry;
    }
    if (!stats.isFile()) {
      return null;
    }
    return {
      name: entry.name,
      path: entryRelativePath,
      type: "file",
      size: stats.size,
      modifiedAt: stats.mtime.toISOString(),
    } satisfies DirectoryEntry;
  }));

  return {
    path: resolved.relativePath,
    parentPath: resolved.relativePath.length === 0
      ? null
      : path.posix.dirname(resolved.relativePath) === "."
        ? ""
        : path.posix.dirname(resolved.relativePath),
    entries: visibleEntries.filter((entry): entry is DirectoryEntry => entry !== null),
    totalCount: entries.length,
    truncated: entries.length > MAX_SESSION_DIRECTORY_ENTRIES,
  };
}

async function resolveRegularSessionFile(input: {
  session: RemoteSession;
  relativePath: string;
  allowedFilesystemRoots: string[];
  worktreePath?: string;
  builtinReadonlyRoots?: readonly string[];
  dataDir?: string;
  maxBytes?: number;
  tooLargeCode?: string;
}): Promise<SessionDownloadFile> {
  const workspacePath = await resolveSessionOrBuiltinWorkspace(input);
  const resolved = await resolveSafeSessionPath({
    workspacePath,
    relativePath: input.relativePath,
    notFoundCode: "session_file_not_found",
  });
  const isSensitive = createSessionSensitiveChecker(input.dataDir);
  if (isSensitive(resolved.absolutePath)) {
    logFilesystemSecurityBlock({ source: "session_file", targetPath: resolved.absolutePath, reason: "sensitive_blacklist" });
    throw new SessionFileAccessError("受安全策略保护，无法打开此类敏感文件或目录", "session_sensitive_path_forbidden", 403);
  }
  const stats = await fs.lstat(resolved.absolutePath).catch(() => undefined);
  if (!stats) {
    throw new Error("session_file_not_found");
  }
  if (stats.isSymbolicLink()) {
    throw new SessionFileAccessError("无法打开符号链接指向的目标", "session_symlink_not_allowed", 403);
  }
  if (stats.isDirectory()) {
    throw new SessionFileAccessError("这是文件夹，请在目录列表中打开查看", "session_file_is_directory", 400);
  }
  if (!stats.isFile()) {
    throw new Error("session_file_not_found");
  }
  const [realWorkspace, realTarget] = await Promise.all([
    fs.realpath(workspacePath).catch(() => undefined),
    fs.realpath(resolved.absolutePath).catch(() => undefined),
  ]);
  if (!realWorkspace || !realTarget) {
    throw new Error("session_file_not_found");
  }
  if (!isPathWithinAllowedRoots(realTarget, [realWorkspace])) {
    throw new SessionFileAccessError("无法打开符号链接指向的目标", "session_symlink_not_allowed", 403);
  }
  if (isSensitive(realTarget)) {
    logFilesystemSecurityBlock({ source: "session_file", targetPath: realTarget, reason: "sensitive_blacklist_realpath" });
    throw new SessionFileAccessError("受安全策略保护，无法打开此类敏感文件或目录", "session_sensitive_path_forbidden", 403);
  }
  if (input.maxBytes !== undefined && stats.size > input.maxBytes) {
    throw new Error(input.tooLargeCode);
  }
  return {
    absolutePath: resolved.absolutePath,
    relativePath: resolved.relativePath,
    displayName: path.posix.basename(resolved.relativePath),
    size: stats.size,
    modifiedAt: stats.mtime.toISOString(),
    etag: sessionFileETag(stats),
  };
}

export async function readSessionTextFile(input: {
  session: RemoteSession;
  relativePath: string;
  allowedFilesystemRoots: string[];
  worktreePath?: string;
  builtinReadonlyRoots?: readonly string[];
  dataDir?: string;
}): Promise<SessionTextFile> {
  const file = await resolveRegularSessionFile({
    ...input,
    maxBytes: MAX_SESSION_FILE_PREVIEW_BYTES,
    tooLargeCode: "session_file_preview_too_large",
  });
  const bytes = await fs.readFile(file.absolutePath);
  if (bytes.length > MAX_SESSION_FILE_PREVIEW_BYTES) {
    throw new Error("session_file_preview_too_large");
  }

  let content: string;
  try {
    content = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new Error("session_file_invalid_utf8");
  }

  return { ...file, content, size: bytes.length };
}

export async function resolveSessionDownloadFile(input: {
  session: RemoteSession;
  relativePath: string;
  allowedFilesystemRoots: string[];
  worktreePath?: string;
  builtinReadonlyRoots?: readonly string[];
  dataDir?: string;
}): Promise<SessionDownloadFile> {
  return resolveRegularSessionFile(input);
}

export async function resolveSessionFileLink(input: {
  session: RemoteSession;
  href: string;
  messageId?: string;
  loadAttachments?: (messageId:string)=>Promise<readonly import("./protocol.js").SessionReturnedAttachment[]>;
  allowedFilesystemRoots: string[];
  worktreePath?: string;
  builtinReadonlyRoots?: readonly string[];
  dataDir?: string;
}): Promise<ResolvedSessionLinkTarget> {
  const sessionRoot = sessionFileWorkspace(input);
  let workspacePath = await resolveSessionOrBuiltinWorkspace(input);
  let externalReadonlyRoot: string | undefined;
  let candidates: ParsedSessionFileLink[];
  try {
    candidates = await orderedCandidates(
      input.href.trim(),
      [{ scope: "workspace", directory: workspacePath, aliases: ["workspace"] }],
      async () => {
        if (!input.messageId || !input.loadAttachments || workspacePath !== sessionRoot) return [];
        const items = await input.loadAttachments(input.messageId);
        return items
          .filter((a) => a.scope === "workspace")
          .map((a) => ({ scope: "workspace", relativePath: a.relativePath }));
      },
    );
    if (!candidates.length) throw new Error("session_file_path_escape");
  } catch (error) {
    if (error instanceof Error && error.message==="invalid_document_path") {
      throw new SessionFileAccessError("invalid_document_path","session_file_path_escape",403);
    }
    if (!(error instanceof Error) || error.message !== "session_file_path_escape") throw error;
    const absCandidates = parseAbsoluteFileReference(input.href);
    const root = path.parse(workspacePath).root;
    const fallbackAbsoluteCandidates = absCandidates.length > 0
      ? absCandidates
      : parseSessionFileLinkHref({ workspacePath: root, href: input.href }).map((item) => ({
          absolutePath: path.resolve(root, item.relativePath),
          line: item.line,
          column: item.column,
        }));
    const absolutePath = fallbackAbsoluteCandidates[0]!.absolutePath;
    const homes = collectHostHomesSync();
    const agyBrainRoots = collectBuiltinExemptedRootsSync({ dataDir: input.dataDir }).flatMap((entry) => entry.aliases);
    const dataDirs = expandDataDirsSync(input.dataDir);
    const isSensitive = (targetPath: string) =>
      isSensitiveReferencedFilePath(targetPath, homes, false, agyBrainRoots, dataDirs);
    if (isSensitive(absolutePath)) {
      logFilesystemSecurityBlock({ source: "session_resolve", targetPath: absolutePath, reason: "sensitive_blacklist" });
      throw new SessionFileAccessError("受安全策略保护，无法打开此类敏感文件或目录", "session_sensitive_path_forbidden", 403);
    }

    try {
      workspacePath = await resolveLinkedFileWorkspace({ ...input, absolutePath });
    } catch {
      const matchedRoot = readonlyRoot(absolutePath,input)?.directory;
      if (!matchedRoot) {
        const rawStat = await fs.lstat(absolutePath).catch(() => undefined);
        if (!rawStat) {
          throw new SessionFileAccessError("找不到该文件或文件夹，可能已移动或删除", "session_file_not_found", 404);
        }
        if (rawStat.isSymbolicLink()) {
          throw new SessionFileAccessError("无法打开符号链接指向的目标", "session_symlink_not_allowed", 403);
        }
        const realTarget = await fs.realpath(absolutePath).catch(() => undefined);
        if (!realTarget) {
          throw new SessionFileAccessError("找不到该文件或文件夹，可能已移动或删除", "session_file_not_found", 404);
        }
        if (isSensitive(realTarget)) {
          logFilesystemSecurityBlock({ source: "session_resolve", targetPath: realTarget, reason: "sensitive_blacklist_realpath" });
          throw new SessionFileAccessError("受安全策略保护，无法打开此类敏感文件或目录", "session_sensitive_path_forbidden", 403);
        }
        if (path.relative(absolutePath, realTarget) !== "") {
          throw new SessionFileAccessError("无法打开符号链接指向的目标", "session_symlink_not_allowed", 403);
        }
        const isDir = rawStat.isDirectory();
        const suggestedRoot = computeSafeSuggestedRoot(realTarget, isDir, homes, dataDirs, agyBrainRoots);
        if (!suggestedRoot) {
          logFilesystemSecurityBlock({ source: "session_resolve", targetPath: realTarget, reason: "suggested_root_forbidden" });
          throw new SessionFileAccessError("受安全策略保护，无法打开此类敏感文件或目录", "session_sensitive_path_forbidden", 403);
        }
        throw new SessionFileAccessError(
          "所在目录尚未授权访问",
          "session_external_root_not_allowed",
          403,
          { suggestedRoot, fileName: path.basename(realTarget), entryType: isDir ? "directory" : "file" },
        );
      }
      workspacePath = path.resolve(matchedRoot);
      externalReadonlyRoot = workspacePath;
    }
    candidates = parseSessionFileLinkHref({ workspacePath, href: input.href });
  }

  const worktreePath = workspacePath === sessionRoot ? undefined : workspacePath;
  const isSensitive = createSessionSensitiveChecker(input.dataDir);
  let lastNotFoundError: unknown;
  for (const candidate of candidates) {
    try {
      const file = await resolveSessionDownloadFile({
        session: input.session,
        relativePath: candidate.relativePath,
        allowedFilesystemRoots: input.allowedFilesystemRoots,
        builtinReadonlyRoots: input.builtinReadonlyRoots,
        dataDir: input.dataDir,
        worktreePath,
      });
      return {
        ...file,
        entryType: "file",
        ...(externalReadonlyRoot
          ? {
              scope: "external" as const,
              accessMode: "referenced-readonly" as const,
              rootPath: externalReadonlyRoot,
              readonly: true,
            }
          : { scope: "workspace" as const, readonly: false }),
        ...(worktreePath ? { worktreePath } : {}),
        ...(candidate.line ? { line: candidate.line } : {}),
        ...(candidate.column ? { column: candidate.column } : {}),
      };
    } catch (error) {
      if (error instanceof SessionFileAccessError && error.code === "session_file_is_directory") {
        const resolvedDir = await resolveSafeSessionPath({
          workspacePath,
          relativePath: candidate.relativePath,
          allowRoot: true,
          notFoundCode: "session_file_not_found",
        });
        if (isSensitive(resolvedDir.absolutePath)) {
          logFilesystemSecurityBlock({ source: "session_resolve_dir", targetPath: resolvedDir.absolutePath, reason: "sensitive_blacklist" });
          throw new SessionFileAccessError("受安全策略保护，无法打开此类敏感文件或目录", "session_sensitive_path_forbidden", 403);
        }
        const dirStats = await fs.lstat(resolvedDir.absolutePath).catch(() => undefined);
        if (!dirStats || dirStats.isSymbolicLink() || !dirStats.isDirectory()) {
          throw new SessionFileAccessError("无法打开符号链接指向的目标", "session_symlink_not_allowed", 403);
        }
        const [realWorkspace, realTarget] = await Promise.all([
          fs.realpath(workspacePath).catch(() => undefined),
          fs.realpath(resolvedDir.absolutePath).catch(() => undefined),
        ]);
        if (!realWorkspace || !realTarget || !isPathWithinAllowedRoots(realTarget, [realWorkspace])) {
          throw new SessionFileAccessError("无法打开符号链接指向的目标", "session_symlink_not_allowed", 403);
        }
        if (isSensitive(realTarget)) {
          logFilesystemSecurityBlock({ source: "session_resolve_dir", targetPath: realTarget, reason: "sensitive_blacklist_realpath" });
          throw new SessionFileAccessError("受安全策略保护，无法打开此类敏感文件或目录", "session_sensitive_path_forbidden", 403);
        }
        return {
          entryType: "directory",
          ...(externalReadonlyRoot
            ? {
                scope: "external" as const,
                accessMode: "referenced-readonly" as const,
                rootPath: realWorkspace,
                readonly: true,
              }
            : { scope: "workspace" as const, readonly: false }),
          ...(worktreePath ? { worktreePath } : {}),
          absolutePath: realTarget,
          relativePath: resolvedDir.relativePath,
          displayName: resolvedDir.relativePath ? path.posix.basename(resolvedDir.relativePath) : path.basename(realWorkspace) || "workspace",
          modifiedAt: dirStats.mtime.toISOString(),
        };
      }
      if (error instanceof Error && error.message === "session_file_not_found") {
        lastNotFoundError = error;
        continue;
      }
      throw error;
    }
  }
  throw lastNotFoundError ?? new Error("session_file_not_found");
}
