import { createHash } from "node:crypto";
import type { Stats } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import {
  collectBuiltinExemptedRootsSync,
  collectHostHomesSync,
  expandDataDirsSync,
  isSensitiveReferencedFilePath,
  logFilesystemSecurityBlock,
  READ_REGULAR_NOFOLLOW,
} from "./botgroup/botgroup-referenced-file-path.js";
import type { DirectoryEntry } from "./directory-entry.js";
import type { SessionDownloadFile } from "./session-file-access.js";
import { isPathWithinAllowedRoots, normalizeWorkspacePath } from "./workspace-path.js";

export interface WorkspaceFileDocument {
  title: string;
  markdown: string;
  sourceUrl: string;
}

export interface ReadWorkspaceFileInput {
  workspacePath: string;
  relativePath: string;
  allowedFilesystemRoots: string[];
  builtinReadonlyRoots?: readonly string[];
  dataDir?: string;
  maxBytes?: number;
}

export type WorkspaceDirectorySort = "mtime" | "name";

export interface ListWorkspaceDirectoryInput {
  workspacePath: string;
  relativePath?: string;
  allowedFilesystemRoots: string[];
  builtinReadonlyRoots?: readonly string[];
  dataDir?: string;
  sort?: WorkspaceDirectorySort;
  offset?: number;
  limit?: number;
  bypassCache?: boolean;
}

export interface WorkspaceDirectoryListing {
  path: string;
  parentPath: string | null;
  entries: DirectoryEntry[];
  totalCount?: number;
  truncated?: boolean;
  hasMore?: boolean;
  nextOffset?: number | null;
  sort?: WorkspaceDirectorySort;
}

export interface WorkspaceFileReference {
  name: string;
  path: string;
  size: number;
  modifiedAt: string;
}

export interface WorkspaceFileSearchInput {
  workspacePath: string;
  query: string;
  allowedFilesystemRoots: string[];
  builtinReadonlyRoots?: readonly string[];
  dataDir?: string;
  limit?: number;
}

export interface WorkspaceFileReferenceValidationInput {
  workspacePath: string;
  references: unknown;
  allowedFilesystemRoots: string[];
  maxFileBytes?: number;
  maxTotalBytes?: number;
}

export const UPLOAD_TEMP_PREFIX = ".rcodex-upload-";
export const MAX_WORKSPACE_FILE_REFERENCES_PER_TURN = 10;
export const MAX_WORKSPACE_DOWNLOAD_BYTES = 100 * 1_048_576;
const MAX_WORKSPACE_REFERENCE_FILE_BYTES = 2 * 1_048_576;
const MAX_WORKSPACE_REFERENCE_TOTAL_BYTES = 6 * 1_048_576;
const MAX_WORKSPACE_FILE_SEARCH_RESULTS = 50;
const MAX_SEARCH_DIRECTORIES = 500;
const MAX_SEARCH_DEPTH = 8;
const MAX_SEARCH_ENTRIES_PER_DIR = 2_000;
export const DEFAULT_WORKSPACE_READ_MAX_BYTES = 2 * 1_048_576;
export const DEFAULT_WORKSPACE_LIST_LIMIT = 200;
export const MAX_WORKSPACE_LIST_LIMIT = 500;
const LIST_STAT_CONCURRENCY = 32;
const LIST_CACHE_TTL_MS = 10_000;
const MAX_LIST_CACHE_ENTRIES = 32;
const MAX_LIST_CACHE_TOTAL_ITEMS = 20_000;

interface CachedDirectoryListing {
  expiresAt: number;
  mtimeMs: number;
  entries: DirectoryEntry[];
}

const workspaceDirListCache = new Map<string, CachedDirectoryListing>();
let workspaceDirCacheTotalItems = 0;

function evictListCacheKey(key: string): void {
  const existing = workspaceDirListCache.get(key);
  if (!existing) return;
  workspaceDirListCache.delete(key);
  workspaceDirCacheTotalItems = Math.max(0, workspaceDirCacheTotalItems - existing.entries.length);
}

function setListCache(key: string, value: CachedDirectoryListing): void {
  evictListCacheKey(key);
  workspaceDirListCache.set(key, value);
  workspaceDirCacheTotalItems += value.entries.length;
  while (
    workspaceDirListCache.size > MAX_LIST_CACHE_ENTRIES
    || (workspaceDirListCache.size > 1 && workspaceDirCacheTotalItems > MAX_LIST_CACHE_TOTAL_ITEMS)
  ) {
    const oldestKey = workspaceDirListCache.keys().next().value;
    if (!oldestKey) break;
    evictListCacheKey(oldestKey);
  }
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const workerCount = Math.max(1, Math.min(concurrency, items.length));
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIndex < items.length) {
        const index = nextIndex;
        nextIndex += 1;
        results[index] = await worker(items[index]!);
      }
    }),
  );
  return results;
}
const SKIPPED_SEARCH_DIRECTORIES = new Set([
  ".git",
  ".dart_tool",
  ".gradle",
  ".idea",
  ".vscode",
  "build",
  "coverage",
  "dist",
  "node_modules",
  "Pods",
]);

export function normalizeWorkspaceRelativePath(
  relativePath: string,
  options: { allowRoot?: boolean } = {},
): string {
  const trimmed = relativePath.trim();
  if (trimmed.length === 0 || trimmed === ".") {
    if (options.allowRoot) {
      return "";
    }
    throw new Error("invalid_document_path");
  }

  const normalized = trimmed.replaceAll("\\", "/");
  if (path.posix.isAbsolute(normalized)) {
    throw new Error("invalid_document_path");
  }
  if (normalized.split("/").some(part => part === ".." || part.startsWith(UPLOAD_TEMP_PREFIX))) {
    throw new Error("invalid_document_path");
  }

  const cleaned = path.posix.normalize(normalized);
  if (cleaned === "." && options.allowRoot) {
    return "";
  }

  if (cleaned === "." || cleaned === ".." || cleaned.startsWith("../") || cleaned.includes("\0")) {
    throw new Error("invalid_document_path");
  }

  return cleaned;
}

function extractDocumentTitle(relativePath: string, markdown: string): string {
  const heading = markdown
    .split(/\r?\n/)
    .find((line) => /^#\s+\S/.test(line.trim()));

  if (heading) {
    return heading.replace(/^#\s+/, "").trim();
  }

  const baseName = path.basename(relativePath, path.extname(relativePath));
  return baseName || relativePath;
}

function resolveReadAllowedRoots(
  allowedFilesystemRoots: readonly string[],
  builtinReadonlyRoots?: readonly string[],
): string[] {
  if (!builtinReadonlyRoots?.length) return [...allowedFilesystemRoots];
  return [...new Set([...allowedFilesystemRoots, ...builtinReadonlyRoots])];
}

function createSensitivePathChecker(dataDir?: string): (targetPath: string) => boolean {
  const homes = collectHostHomesSync();
  const agyBrainRoots = collectBuiltinExemptedRootsSync({ dataDir }).flatMap((entry) => entry.aliases);
  const dataDirs = expandDataDirsSync(dataDir);
  return (targetPath: string) => isSensitiveReferencedFilePath(targetPath, homes, false, agyBrainRoots, dataDirs);
}

/**
 * 逐级校验相对路径并阻断任意中间目录或目标文件符号链接、敏感黑名单及 realpath 越界。
 */
async function resolveContainedRegularFile(
  workspacePath: string,
  relativePath: string,
  isSensitive: (targetPath: string) => boolean,
  source: string,
): Promise<{ absolutePath: string; stats: Stats }> {
  const absolutePath = normalizeWorkspacePath(path.resolve(workspacePath, relativePath));
  if (!isPathWithinAllowedRoots(absolutePath, [workspacePath])) {
    throw new Error("document_path_escape");
  }
  if (isSensitive(absolutePath)) {
    logFilesystemSecurityBlock({ source, targetPath: absolutePath, reason: "sensitive_blacklist" });
    throw new Error("document_path_escape");
  }

  let currentPath = workspacePath;
  for (const segment of relativePath.split("/").filter(Boolean)) {
    currentPath = path.join(currentPath, segment);
    const segStats = await fs.lstat(currentPath).catch(() => undefined);
    if (!segStats) {
      throw new Error("document_not_found");
    }
    if (segStats.isSymbolicLink()) {
      throw new Error("document_path_escape");
    }
  }

  const stats = await fs.lstat(absolutePath).catch(() => undefined);
  if (!stats?.isFile() || stats.isSymbolicLink()) {
    throw new Error("document_not_found");
  }

  const [realWorkspace, realTarget] = await Promise.all([
    fs.realpath(workspacePath).catch(() => undefined),
    fs.realpath(absolutePath).catch(() => undefined),
  ]);
  if (!realWorkspace || !realTarget) {
    throw new Error("document_not_found");
  }
  const normalizedRealWorkspace = normalizeWorkspacePath(realWorkspace);
  const normalizedRealTarget = normalizeWorkspacePath(realTarget);
  if (!isPathWithinAllowedRoots(normalizedRealTarget, [normalizedRealWorkspace])) {
    throw new Error("document_path_escape");
  }
  if (isSensitive(normalizedRealTarget)) {
    logFilesystemSecurityBlock({ source, targetPath: normalizedRealTarget, reason: "sensitive_blacklist_realpath" });
    throw new Error("document_path_escape");
  }

  return { absolutePath, stats };
}

export async function readWorkspaceFile(
  input: ReadWorkspaceFileInput,
): Promise<WorkspaceFileDocument> {
  const workspacePath = normalizeWorkspacePath(input.workspacePath);
  const readAllowedRoots = resolveReadAllowedRoots(input.allowedFilesystemRoots, input.builtinReadonlyRoots);
  if (!isPathWithinAllowedRoots(workspacePath, readAllowedRoots)) {
    throw new Error("workspace_not_allowed");
  }

  // 文件浏览只接受相对路径，避免客户端通过绝对路径或 .. 离开当前会话工作区。
  const relativePath = normalizeWorkspaceRelativePath(input.relativePath);
  const isSensitive = createSensitivePathChecker(input.dataDir);
  const { absolutePath } = await resolveContainedRegularFile(
    workspacePath,
    relativePath,
    isSensitive,
    "workspace_read",
  );

  const maxBytes = input.maxBytes ?? DEFAULT_WORKSPACE_READ_MAX_BYTES;
  // 通过 O_NOFOLLOW 句柄读取并基于句柄 stat 复核类型与体积，消除 lstat→readFile 间的 TOCTOU 竞态。
  const handle = await fs.open(absolutePath, READ_REGULAR_NOFOLLOW).catch((error) => {
    const code = (error as NodeJS.ErrnoException)?.code;
    if (code === "ELOOP") throw new Error("document_path_escape");
    if (code === "ENOENT") throw new Error("document_not_found");
    throw error;
  });
  let markdown: string;
  try {
    const handleStats = await handle.stat();
    if (!handleStats.isFile()) {
      throw new Error("document_not_found");
    }
    if (handleStats.size > maxBytes) {
      throw new Error("document_too_large");
    }
    const buffer = Buffer.allocUnsafe(handleStats.size);
    let offset = 0;
    while (offset < handleStats.size) {
      const { bytesRead } = await handle.read(buffer, offset, handleStats.size - offset, offset);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    markdown = buffer.subarray(0, offset).toString("utf8");
  } finally {
    await handle.close();
  }
  return {
    title: extractDocumentTitle(relativePath, markdown),
    markdown,
    sourceUrl: `workspace://${relativePath}`,
  };
}

/**
 * 解析并校验工作区下载文件，禁止路径穿越、敏感黑名单、中间目录/目标符号链接及超过 100 MB 的超大产物。
 */
export async function resolveWorkspaceDownloadFile(
  input: Omit<ReadWorkspaceFileInput, "maxBytes">,
): Promise<SessionDownloadFile> {
  const workspacePath = normalizeWorkspacePath(input.workspacePath);
  const readAllowedRoots = resolveReadAllowedRoots(input.allowedFilesystemRoots, input.builtinReadonlyRoots);
  if (!isPathWithinAllowedRoots(workspacePath, readAllowedRoots)) {
    throw new Error("workspace_not_allowed");
  }

  const relativePath = normalizeWorkspaceRelativePath(input.relativePath);
  const isSensitive = createSensitivePathChecker(input.dataDir);
  const { absolutePath, stats } = await resolveContainedRegularFile(
    workspacePath,
    relativePath,
    isSensitive,
    "workspace_download",
  );

  if (stats.size > MAX_WORKSPACE_DOWNLOAD_BYTES) {
    throw new Error("document_too_large");
  }

  const fingerprint = `${stats.dev}:${stats.ino}:${stats.size}:${stats.mtimeMs}:${stats.ctimeMs}`;
  const etag = `"${createHash("sha256").update(fingerprint).digest("hex")}"`;
  return {
    absolutePath,
    relativePath,
    displayName: path.basename(relativePath) || relativePath,
    size: stats.size,
    modifiedAt: stats.mtime.toISOString(),
    etag,
  };
}

export async function listWorkspaceDirectory(
  input: ListWorkspaceDirectoryInput,
): Promise<WorkspaceDirectoryListing> {
  const workspacePath = normalizeWorkspacePath(input.workspacePath);
  const readAllowedRoots = resolveReadAllowedRoots(input.allowedFilesystemRoots, input.builtinReadonlyRoots);
  if (!isPathWithinAllowedRoots(workspacePath, readAllowedRoots)) {
    throw new Error("workspace_not_allowed");
  }

  const relativePath = normalizeWorkspaceRelativePath(input.relativePath ?? "", { allowRoot: true });
  const absolutePath = normalizeWorkspacePath(path.resolve(workspacePath, relativePath || "."));
  if (!isPathWithinAllowedRoots(absolutePath, [workspacePath])) {
    throw new Error("document_path_escape");
  }
  const isSensitive = createSensitivePathChecker(input.dataDir);
  if (isSensitive(absolutePath)) {
    logFilesystemSecurityBlock({ source: "workspace_list", targetPath: absolutePath, reason: "sensitive_blacklist" });
    throw new Error("document_path_escape");
  }

  // 目录导航同样禁用符号链接，防止链接跳到 workspace 外部后继续枚举内容。
  const directoryStats = await fs.lstat(absolutePath).catch(() => undefined);
  if (!directoryStats?.isDirectory() || directoryStats.isSymbolicLink()) {
    throw new Error("directory_not_found");
  }

  const sort: WorkspaceDirectorySort = input.sort === "mtime" ? "mtime" : "name";
  const offset = Number.isFinite(input.offset) ? Math.max(0, Math.trunc(input.offset!)) : 0;
  const limit = Number.isFinite(input.limit)
    ? Math.max(1, Math.min(MAX_WORKSPACE_LIST_LIMIT, Math.trunc(input.limit!)))
    : MAX_WORKSPACE_LIST_LIMIT;
  const cacheKey = `${absolutePath}\0${sort}\0${input.dataDir ?? ""}`;
  const now = Date.now();
  let sortedEntries: DirectoryEntry[] | undefined;

  if (!input.bypassCache) {
    const cached = workspaceDirListCache.get(cacheKey);
    if (cached) {
      if (cached.expiresAt > now && cached.mtimeMs === directoryStats.mtimeMs) {
        workspaceDirListCache.delete(cacheKey);
        workspaceDirListCache.set(cacheKey, cached);
        sortedEntries = cached.entries;
      } else {
        evictListCacheKey(cacheKey);
      }
    }
  }

  if (!sortedEntries) {
    const entries = await fs.readdir(absolutePath, { withFileTypes: true });
    const filtered = entries.filter((entry) => {
      if (entry.name.startsWith(UPLOAD_TEMP_PREFIX)) return false;
      const entryAbsolutePath = path.join(absolutePath, entry.name);
      return !isSensitive(entryAbsolutePath);
    });
    // 受控并发 lstat，避免 /tmp 等万级目录一次性打满线程池。
    const statResults = await mapWithConcurrency(
      filtered,
      LIST_STAT_CONCURRENCY,
      async (entry): Promise<{ entry: DirectoryEntry; mtimeMs: number } | null> => {
      const entryAbsolutePath = path.join(absolutePath, entry.name);
      const entryRelativePath = path.posix.join(relativePath, entry.name);
      const entryStats = await fs.lstat(entryAbsolutePath).catch(() => undefined);
      if (!entryStats || entryStats.isSymbolicLink()) {
        return null;
      }
      if (entryStats.isDirectory()) {
        return {
          entry: {
            name: entry.name,
            path: entryRelativePath,
            type: "directory",
            size: null,
            modifiedAt: entryStats.mtime.toISOString(),
          } satisfies DirectoryEntry,
          mtimeMs: entryStats.mtimeMs,
        };
      }
      if (!entryStats.isFile()) {
        return null;
      }
      return {
        entry: {
          name: entry.name,
          path: entryRelativePath,
          type: "file",
          size: entryStats.size,
          modifiedAt: entryStats.mtime.toISOString(),
        } satisfies DirectoryEntry,
        mtimeMs: entryStats.mtimeMs,
      };
    });

    const valid = statResults.filter((item): item is { entry: DirectoryEntry; mtimeMs: number } => item !== null);
    valid.sort((a, b) => {
      if (sort === "mtime") {
        if (a.mtimeMs !== b.mtimeMs) return b.mtimeMs - a.mtimeMs;
        return a.entry.name.localeCompare(b.entry.name);
      }
      if (a.entry.type !== b.entry.type) {
        return a.entry.type === "directory" ? -1 : 1;
      }
      return a.entry.name.localeCompare(b.entry.name);
    });
    sortedEntries = valid.map((item) => item.entry);
    setListCache(cacheKey, {
      expiresAt: now + LIST_CACHE_TTL_MS,
      mtimeMs: directoryStats.mtimeMs,
      entries: sortedEntries,
    });
  }

  const totalCount = sortedEntries.length;
  const pageEntries = sortedEntries.slice(offset, offset + limit);
  const hasMore = offset + pageEntries.length < totalCount;

  return {
    path: relativePath,
    parentPath:
      relativePath.length === 0
        ? null
        : path.posix.dirname(relativePath) === "."
          ? ""
          : path.posix.dirname(relativePath),
    entries: pageEntries,
    totalCount,
    truncated: hasMore,
    hasMore,
    nextOffset: hasMore ? offset + pageEntries.length : null,
    sort,
  };
}

export async function searchWorkspaceFiles(
  input: WorkspaceFileSearchInput,
): Promise<WorkspaceFileReference[]> {
  const workspacePath = normalizeWorkspacePath(input.workspacePath);
  const readAllowedRoots = resolveReadAllowedRoots(input.allowedFilesystemRoots, input.builtinReadonlyRoots);
  if (!isPathWithinAllowedRoots(workspacePath, readAllowedRoots)) {
    throw new Error("workspace_not_allowed");
  }
  const isSensitive = createSensitivePathChecker(input.dataDir);
  if (isSensitive(workspacePath)) {
    logFilesystemSecurityBlock({ source: "workspace_search", targetPath: workspacePath, reason: "sensitive_blacklist" });
    throw new Error("document_path_escape");
  }

  const query = input.query.trim().toLowerCase();
  if (!query) {
    return [];
  }

  const limit = Math.max(1, Math.min(input.limit ?? MAX_WORKSPACE_FILE_SEARCH_RESULTS, 100));
  const results: WorkspaceFileReference[] = [];
  let visitedDirs = 0;

  async function visitDirectory(absoluteDirectory: string, relativeDirectory: string, depth: number): Promise<void> {
    if (results.length >= limit || visitedDirs >= MAX_SEARCH_DIRECTORIES || depth > MAX_SEARCH_DEPTH) {
      return;
    }
    visitedDirs += 1;

    const entries = await fs.readdir(absoluteDirectory, { withFileTypes: true }).catch(() => []);
    const limitedEntries = entries
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, MAX_SEARCH_ENTRIES_PER_DIR);
    for (const entry of limitedEntries) {
      if (results.length >= limit || visitedDirs >= MAX_SEARCH_DIRECTORIES) {
        return;
      }

      if (entry.name.startsWith(UPLOAD_TEMP_PREFIX) || SKIPPED_SEARCH_DIRECTORIES.has(entry.name)) {
        continue;
      }

      const entryAbsolutePath = path.join(absoluteDirectory, entry.name);
      if (isSensitive(entryAbsolutePath)) {
        continue;
      }
      const entryRelativePath = path.posix.join(relativeDirectory, entry.name);
      const stats = await fs.lstat(entryAbsolutePath).catch(() => undefined);
      if (!stats || stats.isSymbolicLink()) {
        continue;
      }

      if (entry.isDirectory()) {
        await visitDirectory(entryAbsolutePath, entryRelativePath, depth + 1);
        continue;
      }

      if (!stats.isFile()) {
        continue;
      }

      const searchablePath = entryRelativePath.toLowerCase();
      if (!searchablePath.includes(query)) {
        continue;
      }

      results.push({
        name: entry.name,
        path: entryRelativePath,
        size: stats.size,
        modifiedAt: stats.mtime.toISOString(),
      });
    }
  }

  await visitDirectory(workspacePath, "", 0);
  return results
    .sort((a, b) => a.path.length - b.path.length || a.path.localeCompare(b.path))
    .slice(0, limit);
}

export async function validateWorkspaceFileReferences(
  input: WorkspaceFileReferenceValidationInput,
): Promise<WorkspaceFileReference[]> {
  if (input.references === undefined) {
    return [];
  }

  if (!Array.isArray(input.references)) {
    throw new Error("invalid_workspace_file_refs");
  }

  // 合法空数组表示本轮没有使用工作区文件引用，不应额外触发工作区白名单校验。
  if (input.references.length === 0) {
    return [];
  }

  if (input.references.length > MAX_WORKSPACE_FILE_REFERENCES_PER_TURN) {
    throw new Error("too_many_workspace_file_refs");
  }

  const workspacePath = normalizeWorkspacePath(input.workspacePath);
  if (!isPathWithinAllowedRoots(workspacePath, input.allowedFilesystemRoots)) {
    throw new Error("workspace_not_allowed");
  }

  const references: WorkspaceFileReference[] = [];
  const seenPaths = new Set<string>();
  let totalBytes = 0;
  const maxFileBytes = input.maxFileBytes ?? MAX_WORKSPACE_REFERENCE_FILE_BYTES;
  const maxTotalBytes = input.maxTotalBytes ?? MAX_WORKSPACE_REFERENCE_TOTAL_BYTES;

  for (const item of input.references) {
    if (!item || typeof item !== "object" || typeof (item as { path?: unknown }).path !== "string") {
      throw new Error("invalid_workspace_file_ref");
    }

    const relativePath = normalizeWorkspaceRelativePath((item as { path: string }).path);
    if (seenPaths.has(relativePath)) {
      continue;
    }

    const absolutePath = normalizeWorkspacePath(path.resolve(workspacePath, relativePath));
    if (!isPathWithinAllowedRoots(absolutePath, [workspacePath])) {
      throw new Error("workspace_file_ref_path_escape");
    }

    const stats = await fs.lstat(absolutePath).catch(() => undefined);
    if (!stats?.isFile() || stats.isSymbolicLink()) {
      throw new Error("workspace_file_ref_not_found");
    }

    if (stats.size > maxFileBytes) {
      throw new Error("workspace_file_ref_too_large");
    }

    totalBytes += stats.size;
    if (totalBytes > maxTotalBytes) {
      throw new Error("workspace_file_refs_too_large");
    }

    seenPaths.add(relativePath);
    references.push({
      name: path.basename(relativePath),
      path: relativePath,
      size: stats.size,
      modifiedAt: stats.mtime.toISOString(),
    });
  }

  return references;
}

export async function buildWorkspaceFileReferencePromptSuffix(
  workspacePathInput: string,
  references: WorkspaceFileReference[],
): Promise<string> {
  if (references.length === 0) {
    return "";
  }

  const workspacePath = normalizeWorkspacePath(workspacePathInput);
  const lines = [
    "",
    "本轮引用了以下工作区文件，请作为上下文：",
    "",
  ];

  for (const reference of references) {
    const relativePath = normalizeWorkspaceRelativePath(reference.path);
    const absolutePath = normalizeWorkspacePath(path.resolve(workspacePath, relativePath));
    if (!isPathWithinAllowedRoots(absolutePath, [workspacePath])) {
      throw new Error("workspace_file_ref_path_escape");
    }

    const content = await fs.readFile(absolutePath, "utf8");
    lines.push(
      `--- 文件：${relativePath} ---`,
      content.trimEnd(),
      `--- 结束：${relativePath} ---`,
      "",
    );
  }

  return lines.join("\n").trimEnd();
}

export async function appendWorkspaceFileReferencePrompt(
  prompt: string,
  workspacePath: string,
  references: WorkspaceFileReference[],
): Promise<string> {
  const suffix = await buildWorkspaceFileReferencePromptSuffix(workspacePath, references);
  if (!suffix) {
    return prompt;
  }

  return `${prompt.trimEnd()}\n${suffix}`;
}
