import { createHash, randomBytes } from "node:crypto";
import { constants as fsConstants } from "node:fs";
import fs from "node:fs/promises";
import type http from "node:http";
import path from "node:path";
import { JsonBodyReadError, readJsonBody } from "../http-json-body.js";
import {
  computeBufferVersionHash,
  type DeliverableInternalRecord,
  type DeliverablePublicView,
  type DeliverablesIndex,
} from "../office/deliverables-index.js";
import { stripPathsForUser } from "../office/office-types.js";
import { MAX_SESSION_FILE_PREVIEW_BYTES } from "../session-file-access.js";
import { UPLOAD_TEMP_PREFIX } from "../workspace-file.js";
import {
  formatDisplayName,
  isHiddenInternalAttachmentFile,
  resolveRegularGroupFile,
  resolveScopeRoot,
  type BotGroupFileScope,
} from "./botgroup-files.js";
import { isSensitiveReferencedFilePath } from "./botgroup-referenced-file-path.js";
import type { BotGroupService } from "./botgroup-service.js";
import { assertValidGroupId, BotGroupValidationError } from "./botgroup-types.js";

export type CuratedFileCategory = "image" | "ppt" | "doc" | "sheet" | "web" | "other";
export type CuratedFileCategoryFilter = "all" | CuratedFileCategory;
export type CuratedFileSource = "deliverables" | "attachments" | "office_deliverable";

export type CuratedFileSourceFilter = "all" | "deliverables" | "attachments";
export type BotGroupCuratedFileSourceCounts = Record<CuratedFileSourceFilter, number>;

export interface BotGroupCuratedFileItem {
  id: string;
  source: CuratedFileSource;
  fileName: string;
  ext: string;
  category: CuratedFileCategory;
  sizeBytes: number;
  updatedAt: string;
  ownerName?: string;
  artifactId?: string;
  versionLabel?: string;
  scope?: BotGroupFileScope;
  relativePath?: string;
  previewable: boolean;
  canPrecisionEdit: boolean;
  tooLargeForPreview: boolean;
}

export interface BotGroupCuratedFileCounts {
  all: number;
  image: number;
  ppt: number;
  doc: number;
  sheet: number;
  web: number;
  other: number;
}

export interface BotGroupCuratedFilesResponse {
  ok: true;
  groupId: string;
  items: BotGroupCuratedFileItem[];
  sourceCounts: BotGroupCuratedFileSourceCounts;
  counts: BotGroupCuratedFileCounts;
  total: number;
  nextCursor: string | null;
  truncated: boolean;
}

export interface EnsureDeliverableResult {
  reused: boolean;
  item: DeliverablePublicView;
}

const VALID_CATEGORY_FILTERS = new Set<CuratedFileCategoryFilter>([
  "all",
  "image",
  "ppt",
  "doc",
  "sheet",
  "web",
  "other",
]);

const MAX_SCAN_DEPTH = 4;
const MAX_SCAN_FILES_PER_SOURCE = 1_000;
const STAT_BATCH_SIZE = 16;
const MAX_QUERY_LENGTH = 120;
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;
const MAX_PREVIEW_BYTES = 20 * 1024 * 1024;
const MAX_WEB_PREVIEW_BYTES = 10 * 1024 * 1024;
const MAX_ENSURE_DELIVERABLE_BYTES = 20 * 1024 * 1024;
const DUAL_DIR_DEDUP_MTIME_TOLERANCE_MS = 5_000;

const IGNORED_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  ".next",
  ".nuxt",
  ".turbo",
  ".cache",
  "coverage",
  "__pycache__",
  ".venv",
  ".rcodex-edit-jobs",
]);

const IGNORED_FILE_NAMES = new Set([
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "cargo.lock",
  "poetry.lock",
  "composer.lock",
  "gemfile.lock",
  ".ds_store",
]);

const IGNORED_SOURCE_CODE_EXTS = new Set([
  "ts",
  "tsx",
  "js",
  "jsx",
  "mjs",
  "cjs",
  "py",
  "go",
  "rs",
  "java",
  "kt",
  "swift",
  "dart",
  "c",
  "cpp",
  "h",
  "css",
  "scss",
  "sh",
  "yml",
  "yaml",
  "toml",
  "lock",
]);

const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "webp", "gif"]);
const PPT_EXTS = new Set(["pptx", "ppt"]);
const DOC_OFFICE_EXTS = new Set(["docx", "doc", "pdf"]);
const DOC_TEXT_EXTS = new Set(["md", "mdx", "txt"]);
const SHEET_EXTS = new Set(["xlsx", "xls", "csv"]);
const WEB_EXTS = new Set(["html", "htm", "json"]);

const ALLOWED_INGEST_EXTS = new Set([
  "docx",
  "doc",
  "xlsx",
  "xls",
  "csv",
  "pptx",
  "ppt",
  "pdf",
  "png",
  "jpg",
  "jpeg",
  "webp",
  "gif",
  "bmp",
  "txt",
  "md",
]);

/** 进程内并发单飞表：按 `${groupId}:${scope}:${relativePath}` 合并并发入库请求。 */
const inFlightEnsureDeliverables = new Map<string, Promise<EnsureDeliverableResult>>();

function normalizeBotGroupPath(pathname: string): string | undefined {
  if (pathname === "/botgroups" || pathname.startsWith("/botgroups/")) {
    return pathname;
  }
  if (pathname === "/api/botgroups" || pathname.startsWith("/api/botgroups/")) {
    return pathname.slice(4);
  }
  return undefined;
}

function writeJsonResponse(res: http.ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

function makeCuratedItemId(seed: string): string {
  return `cur_${createHash("sha256").update(seed).digest("hex").slice(0, 12)}`;
}

function normalizeExt(fileName: string): string {
  return path.extname(fileName).replace(/^\./, "").toLowerCase();
}

function isIgnoredCuratedFile(scope: BotGroupFileScope, entryName: string, displayName: string, relPath: string): boolean {
  if (entryName.startsWith(UPLOAD_TEMP_PREFIX)) return true;
  if (isHiddenInternalAttachmentFile(scope, entryName)) return true;
  const lowerEntry = entryName.toLowerCase();
  const lowerDisplay = displayName.toLowerCase();
  if (lowerEntry.endsWith(".meta.json") || lowerEntry.endsWith(".extracted.txt")) return true;
  if (IGNORED_FILE_NAMES.has(lowerEntry) || IGNORED_FILE_NAMES.has(lowerDisplay)) return true;
  if (isSensitiveReferencedFilePath(relPath)) return true;
  const ext = normalizeExt(displayName);
  if (ext && IGNORED_SOURCE_CODE_EXTS.has(ext)) return true;
  return false;
}

function classifyCuratedCapabilities(ext: string, sizeBytes: number): {
  category: CuratedFileCategory;
  previewable: boolean;
  canPrecisionEdit: boolean;
  tooLargeForPreview: boolean;
} {
  if (IMAGE_EXTS.has(ext)) {
    const ok = sizeBytes <= MAX_PREVIEW_BYTES;
    return { category: "image", previewable: ok, canPrecisionEdit: ok, tooLargeForPreview: !ok };
  }
  if (PPT_EXTS.has(ext)) {
    const ok = sizeBytes <= MAX_PREVIEW_BYTES;
    return {
      category: "ppt",
      previewable: ok,
      canPrecisionEdit: ext === "pptx" && ok,
      tooLargeForPreview: !ok,
    };
  }
  if (DOC_OFFICE_EXTS.has(ext)) {
    const ok = sizeBytes <= MAX_PREVIEW_BYTES;
    return { category: "doc", previewable: ok, canPrecisionEdit: false, tooLargeForPreview: !ok };
  }
  if (DOC_TEXT_EXTS.has(ext)) {
    const limit = Math.min(MAX_PREVIEW_BYTES, MAX_SESSION_FILE_PREVIEW_BYTES);
    const ok = sizeBytes <= limit;
    return { category: "doc", previewable: ok, canPrecisionEdit: false, tooLargeForPreview: !ok };
  }
  if (SHEET_EXTS.has(ext)) {
    const ok = sizeBytes <= MAX_PREVIEW_BYTES;
    return { category: "sheet", previewable: ok, canPrecisionEdit: false, tooLargeForPreview: !ok };
  }
  if (WEB_EXTS.has(ext)) {
    const ok = sizeBytes <= MAX_WEB_PREVIEW_BYTES;
    return { category: "web", previewable: ok, canPrecisionEdit: false, tooLargeForPreview: !ok };
  }
  return { category: "other", previewable: false, canPrecisionEdit: false, tooLargeForPreview: false };
}

function normalizeIsoTimestamp(raw: string): string {
  const ms = Date.parse(raw);
  return Number.isNaN(ms) ? new Date(0).toISOString() : new Date(ms).toISOString();
}

function encodeCursor(updatedAt: string, id: string): string {
  return Buffer.from(JSON.stringify({ u: updatedAt, id }), "utf8").toString("base64url");
}

function decodeCursor(raw: string): { u: string; id: string } {
  try {
    const decoded = Buffer.from(raw, "base64url").toString("utf8");
    const parsed = JSON.parse(decoded) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("not object");
    }
    const u = (parsed as Record<string, unknown>).u;
    const id = (parsed as Record<string, unknown>).id;
    if (typeof u !== "string" || Number.isNaN(Date.parse(u))) {
      throw new Error("invalid timestamp");
    }
    if (typeof id !== "string" || id.length === 0 || id.length > 128) {
      throw new Error("invalid id");
    }
    return { u: new Date(u).toISOString(), id };
  } catch {
    throw new BotGroupValidationError("分页游标格式无效", "botgroup_invalid_cursor", 400);
  }
}

interface ScannedDiskFile {
  scope: "deliverables" | "attachments";
  relativePath: string;
  fileName: string;
  ext: string;
  sizeBytes: number;
  mtimeMs: number;
  updatedAt: string;
}

/** 轻量受限遍历群目录（不计算文件哈希、不读 .meta.json、跳过噪声与软链）。 */
async function scanGroupScopeFiles(
  rootDir: string,
  scope: "deliverables" | "attachments",
): Promise<{ files: ScannedDiskFile[]; truncated: boolean }> {
  const rootStat = await fs.lstat(rootDir).catch(() => undefined);
  if (!rootStat || !rootStat.isDirectory() || rootStat.isSymbolicLink()) {
    return { files: [], truncated: false };
  }

  const files: ScannedDiskFile[] = [];
  let truncated = false;
  const queue: Array<{ absDir: string; relDir: string; depth: number }> = [
    { absDir: rootDir, relDir: "", depth: 0 },
  ];

  while (queue.length > 0 && !truncated) {
    const current = queue.shift()!;
    let entries;
    try {
      entries = await fs.readdir(current.absDir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (let i = 0; i < entries.length && !truncated; i += STAT_BATCH_SIZE) {
      const batch = entries.slice(i, i + STAT_BATCH_SIZE);
      const statsList = await Promise.all(
        batch.map(async (entry) => {
          const absPath = path.join(current.absDir, entry.name);
          const stat = await fs.lstat(absPath).catch(() => undefined);
          return { entry, absPath, stat };
        }),
      );

      for (const { entry, absPath, stat } of statsList) {
        if (!stat || stat.isSymbolicLink()) continue;
        const relPath = current.relDir ? `${current.relDir}/${entry.name}` : entry.name;

        if (stat.isDirectory()) {
          if (IGNORED_DIRS.has(entry.name.toLowerCase())) continue;
          if (isSensitiveReferencedFilePath(relPath)) continue;
          if (current.depth < MAX_SCAN_DEPTH) {
            queue.push({ absDir: absPath, relDir: relPath, depth: current.depth + 1 });
          }
          continue;
        }
        if (!stat.isFile()) continue;

        const displayName = formatDisplayName(scope, entry.name);
        if (isIgnoredCuratedFile(scope, entry.name, displayName, relPath)) continue;

        if (files.length >= MAX_SCAN_FILES_PER_SOURCE) {
          truncated = true;
          break;
        }

        files.push({
          scope,
          relativePath: relPath,
          fileName: displayName,
          ext: normalizeExt(displayName),
          sizeBytes: stat.size,
          mtimeMs: stat.mtimeMs,
          updatedAt: stat.mtime.toISOString(),
        });
      }
    }
  }

  return { files, truncated };
}

/** 聚合三源（deliverables + attachments + groupId 关联 OfficeDeliverable）并按 3 层规则去重。 */
export async function listBotGroupCuratedFiles(input: {
  service: BotGroupService;
  deliverablesIndex?: DeliverablesIndex;
  groupId: string;
  allowedFilesystemRoots: string[];
  source?: string | null;
  category?: string | null;
  q?: string | null;
  limit?: number;
  cursor?: string | null;
}): Promise<BotGroupCuratedFilesResponse> {
  const groupId = assertValidGroupId(input.groupId);
  const sourceFilter = input.source?.trim().toLowerCase() || "all";
  if (sourceFilter !== "all" && sourceFilter !== "deliverables" && sourceFilter !== "attachments") {
    throw new BotGroupValidationError(
      "文件来源仅支持 all、deliverables 或 attachments", "botgroup_invalid_source", 400,
    );
  }
  const rawCategory = (input.category ?? "all").trim().toLowerCase() || "all";
  if (!VALID_CATEGORY_FILTERS.has(rawCategory as CuratedFileCategoryFilter)) {
    throw new BotGroupValidationError(
      "文件分类仅支持 all、image、ppt、doc、sheet、web 或 other",
      "botgroup_invalid_category",
      400,
    );
  }
  const categoryFilter = rawCategory as CuratedFileCategoryFilter;
  const queryText = (input.q ?? "").trim().slice(0, MAX_QUERY_LENGTH).toLowerCase();
  const limit = Math.max(
    1,
    Math.min(MAX_LIMIT, Number.isFinite(input.limit) ? Math.floor(input.limit!) : DEFAULT_LIMIT),
  );
  const parsedCursor = input.cursor?.trim() ? decodeCursor(input.cursor.trim()) : undefined;

  const [delivRoot, attRoot] = await Promise.all([
    resolveScopeRoot({
      service: input.service,
      groupId,
      scope: "deliverables",
      allowedFilesystemRoots: input.allowedFilesystemRoots,
    }),
    resolveScopeRoot({
      service: input.service,
      groupId,
      scope: "attachments",
      allowedFilesystemRoots: input.allowedFilesystemRoots,
    }),
  ]);

  const [delivScan, attScan, officeRecords] = await Promise.all([
    scanGroupScopeFiles(delivRoot.rootDir, "deliverables"),
    scanGroupScopeFiles(attRoot.rootDir, "attachments"),
    input.deliverablesIndex ? input.deliverablesIndex.listLatestByGroupId(groupId, 500) : Promise.resolve([]),
  ]);

  const truncated = delivScan.truncated || attScan.truncated;

  // 1) 双目录去重：deliverables 优先，合并 mtime 差 <= 5s 且文件名与大小一致的 attachments 副本
  interface MergedItem {
    item: BotGroupCuratedFileItem;
    aliases: Set<string>;
  }
  const mergedList: MergedItem[] = [];
  const bySourceKey = new Map<string, MergedItem>();
  const delivByNameSize = new Map<string, Array<{ entry: MergedItem; mtimeMs: number }>>();

  for (const file of delivScan.files) {
    const caps = classifyCuratedCapabilities(file.ext, file.sizeBytes);
    const sourceKey = `${file.scope}:${file.relativePath}`;
    const merged: MergedItem = {
      item: {
        id: makeCuratedItemId(sourceKey),
        source: "deliverables",
        fileName: file.fileName,
        ext: file.ext,
        category: caps.category,
        sizeBytes: file.sizeBytes,
        updatedAt: file.updatedAt,
        scope: "deliverables",
        relativePath: file.relativePath,
        previewable: caps.previewable,
        canPrecisionEdit: caps.canPrecisionEdit,
        tooLargeForPreview: caps.tooLargeForPreview,
      },
      aliases: new Set([sourceKey]),
    };
    mergedList.push(merged);
    bySourceKey.set(sourceKey, merged);
    const nsKey = `${file.fileName.toLowerCase()}\0${file.sizeBytes}`;
    const bucket = delivByNameSize.get(nsKey);
    if (bucket) bucket.push({ entry: merged, mtimeMs: file.mtimeMs });
    else delivByNameSize.set(nsKey, [{ entry: merged, mtimeMs: file.mtimeMs }]);
  }

  for (const file of attScan.files) {
    const sourceKey = `${file.scope}:${file.relativePath}`;
    const nsKey = `${file.fileName.toLowerCase()}\0${file.sizeBytes}`;
    const candidates = delivByNameSize.get(nsKey);
    const dup = candidates?.find(
      (c) => Math.abs(c.mtimeMs - file.mtimeMs) <= DUAL_DIR_DEDUP_MTIME_TOLERANCE_MS,
    );
    if (dup) {
      dup.entry.aliases.add(sourceKey);
      bySourceKey.set(sourceKey, dup.entry);
      if (file.updatedAt > dup.entry.item.updatedAt) {
        dup.entry.item.updatedAt = file.updatedAt;
      }
      continue;
    }

    const caps = classifyCuratedCapabilities(file.ext, file.sizeBytes);
    const merged: MergedItem = {
      item: {
        id: makeCuratedItemId(sourceKey),
        source: "attachments",
        fileName: file.fileName,
        ext: file.ext,
        category: caps.category,
        sizeBytes: file.sizeBytes,
        updatedAt: file.updatedAt,
        scope: "attachments",
        relativePath: file.relativePath,
        previewable: caps.previewable,
        canPrecisionEdit: caps.canPrecisionEdit,
        tooLargeForPreview: caps.tooLargeForPreview,
      },
      aliases: new Set([sourceKey]),
    };
    mergedList.push(merged);
    bySourceKey.set(sourceKey, merged);
  }

  // 2) OfficeDeliverable 合并：精确来源绑定优先，历史无 sourceRelativePath 按 lower(fileName)+sizeBytes 兜底
  const applyOfficeMetadata = (target: BotGroupCuratedFileItem, rec: DeliverableInternalRecord): void => {
    if (target.artifactId) return;
    target.artifactId = rec.artifactId;
    target.versionLabel = rec.versionLabel;
    if (rec.sourceBotName?.trim()) {
      target.ownerName = rec.sourceBotName.trim();
    }
    const recIso = normalizeIsoTimestamp(rec.updatedAt);
    if (recIso > target.updatedAt) {
      target.updatedAt = recIso;
    }
  };

  for (const rec of officeRecords) {
    let matched: MergedItem | undefined;
    if (rec.sourceScope && rec.sourceRelativePath) {
      matched = bySourceKey.get(`${rec.sourceScope}:${rec.sourceRelativePath}`);
    }
    if (!matched) {
      const recNameLower = rec.fileName.toLowerCase();
      matched = mergedList.find(
        (m) => !m.item.artifactId && m.item.source === "deliverables" && m.item.fileName.toLowerCase() === recNameLower && m.item.sizeBytes === rec.sizeBytes,
      ) ?? mergedList.find(
        (m) => !m.item.artifactId && m.item.source === "attachments" && m.item.fileName.toLowerCase() === recNameLower && m.item.sizeBytes === rec.sizeBytes,
      );
    }
    if (matched) {
      applyOfficeMetadata(matched.item, rec);
      continue;
    }

    const ext = rec.ext || normalizeExt(rec.fileName);
    const caps = classifyCuratedCapabilities(ext, rec.sizeBytes);
    const item: BotGroupCuratedFileItem = {
      id: makeCuratedItemId(`office:${rec.artifactId}`),
      source: "office_deliverable",
      fileName: rec.fileName,
      ext,
      category: caps.category,
      sizeBytes: rec.sizeBytes,
      updatedAt: normalizeIsoTimestamp(rec.updatedAt),
      ...(rec.sourceBotName?.trim() ? { ownerName: rec.sourceBotName.trim() } : {}),
      artifactId: rec.artifactId,
      versionLabel: rec.versionLabel,
      ...(rec.sourceScope ? { scope: rec.sourceScope } : {}),
      ...(rec.sourceRelativePath ? { relativePath: rec.sourceRelativePath } : {}),
      previewable: caps.previewable,
      canPrecisionEdit: caps.canPrecisionEdit,
      tooLargeForPreview: caps.tooLargeForPreview,
    };
    mergedList.push({ item, aliases: new Set() });
  }

  // 3) 去重后单次遍历，来源计数只受搜索影响，分类计数再叠加来源筛选。
  const tokens = queryText ? queryText.split(/\s+/).filter(Boolean) : [];
  const sourceCounts: BotGroupCuratedFileSourceCounts = { all: 0, deliverables: 0, attachments: 0 };
  const counts: BotGroupCuratedFileCounts = {
    all: 0, image: 0, ppt: 0, doc: 0, sheet: 0, web: 0, other: 0,
  };
  const categoryFiltered: BotGroupCuratedFileItem[] = [];
  for (const { item } of mergedList) {
    if (tokens.length) {
      const hay = `${item.fileName} ${item.relativePath ?? ""} ${item.ownerName ?? ""}`.toLowerCase();
      if (!tokens.every((token) => hay.includes(token))) continue;
    }
    const group = item.source === "attachments" ? "attachments" : "deliverables";
    sourceCounts.all += 1;
    sourceCounts[group] += 1;
    if (sourceFilter !== "all" && sourceFilter !== group) continue;
    counts.all += 1;
    counts[item.category] += 1;
    if (categoryFilter === "all" || item.category === categoryFilter) categoryFiltered.push(item);
  }

  // 4) 同时间戳按与游标一致的字符串顺序比较 ID。
  categoryFiltered.sort((a, b) =>
    b.updatedAt.localeCompare(a.updatedAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const afterCursor = parsedCursor
    ? categoryFiltered.filter(
      (item) =>
        item.updatedAt < parsedCursor.u
        || (item.updatedAt === parsedCursor.u && item.id > parsedCursor.id),
    )
    : categoryFiltered;

  const pageItems = afterCursor.slice(0, limit);
  const hasMore = afterCursor.length > limit;
  const lastItem = pageItems[pageItems.length - 1];
  const nextCursor = hasMore && lastItem ? encodeCursor(lastItem.updatedAt, lastItem.id) : null;

  return {
    ok: true,
    groupId,
    items: pageItems,
    sourceCounts,
    counts,
    total: categoryFiltered.length,
    nextCursor,
    truncated,
  };
}

function parseEnsureScope(raw: unknown): BotGroupFileScope {
  if (raw === "deliverables" || raw === "attachments" || raw === "workspace") {
    return raw;
  }
  throw new BotGroupValidationError(
    "文件作用域仅支持 workspace、deliverables 或 attachments",
    "botgroup_invalid_file_scope",
    400,
  );
}

/** 服务端免中转入库：复用 resolveRegularGroupFile + O_NOFOLLOW 防 TOCTOU + 进程内单飞防双击重入。 */
export async function ensureBotGroupFileDeliverable(input: {
  service: BotGroupService;
  deliverablesIndex?: DeliverablesIndex;
  groupId: string;
  scope: unknown;
  path: unknown;
  displayTitle?: unknown;
  allowedFilesystemRoots: string[];
}): Promise<EnsureDeliverableResult> {
  if (!input.deliverablesIndex) {
    throw new BotGroupValidationError("成果库服务暂不可用", "deliverables_unavailable", 503);
  }
  const groupId = assertValidGroupId(input.groupId);
  const scope = parseEnsureScope(input.scope);
  const rawPath = typeof input.path === "string" ? input.path.trim() : "";
  if (!rawPath) {
    throw new BotGroupValidationError("文件路径无效或试图离开群目录", "botgroup_file_path_escape", 403);
  }

  const resolved = await resolveRegularGroupFile({
    service: input.service,
    groupId,
    scope,
    relativePath: rawPath,
    allowedFilesystemRoots: input.allowedFilesystemRoots,
    maxBytes: MAX_ENSURE_DELIVERABLE_BYTES,
    tooLargeCode: "botgroup_file_too_large",
  });

  const safeBaseName = path.basename(resolved.displayName.replace(/\\/g, "/")).replace(/[\r\n]/g, "").trim();
  const ext = normalizeExt(safeBaseName);
  if (!safeBaseName || !ext || !ALLOWED_INGEST_EXTS.has(ext)) {
    throw new BotGroupValidationError(
      "暂不支持该文件格式入库精修",
      "botgroup_deliverable_unsupported_type",
      400,
    );
  }

  const cleanTitle = typeof input.displayTitle === "string" && input.displayTitle.trim()
    ? stripPathsForUser(input.displayTitle.trim()).slice(0, 120)
    : stripPathsForUser(safeBaseName).slice(0, 120) || safeBaseName;

  const singleFlightKey = `${groupId}:${scope}:${resolved.relativePath}`;
  const existingFlight = inFlightEnsureDeliverables.get(singleFlightKey);
  if (existingFlight) {
    const shared = await existingFlight;
    return { reused: true, item: shared.item };
  }

  const deliverablesIndex = input.deliverablesIndex;
  const task = (async (): Promise<EnsureDeliverableResult> => {
    let handle: fs.FileHandle;
    try {
      handle = await fs.open(resolved.absolutePath, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code;
      if (code === "ELOOP") {
        throw new BotGroupValidationError("无法打开符号链接指向的目标", "botgroup_symlink_not_allowed", 403);
      }
      if (code === "ENOENT") {
        throw new BotGroupValidationError("找不到指定的文件", "botgroup_file_not_found", 404);
      }
      throw error;
    }

    let buffer: Buffer;
    try {
      const stats = await handle.stat();
      if (!stats.isFile()) {
        throw new BotGroupValidationError("找不到指定的文件", "botgroup_file_not_found", 404);
      }
      if (stats.size > MAX_ENSURE_DELIVERABLE_BYTES) {
        throw new BotGroupValidationError("源文件超过 20 MB 入库上限", "botgroup_file_too_large", 413);
      }
      buffer = await handle.readFile();
      if (buffer.byteLength > MAX_ENSURE_DELIVERABLE_BYTES) {
        throw new BotGroupValidationError("源文件超过 20 MB 入库上限", "botgroup_file_too_large", 413);
      }
    } finally {
      await handle.close();
    }

    const versionHash = computeBufferVersionHash(buffer);
    const existing = await deliverablesIndex.findExistingForGroup({
      versionHash,
      groupId,
      fileName: safeBaseName,
      sourceScope: scope,
      sourceRelativePath: resolved.relativePath,
    });
    if (existing) {
      return { reused: true, item: existing };
    }

    await fs.mkdir(deliverablesIndex.filesDir, { recursive: true });
    const storedPath = path.join(deliverablesIndex.filesDir, `ing_${randomBytes(8).toString("hex")}.${ext}`);
    await fs.writeFile(storedPath, buffer, { mode: 0o600 });

    const snippetPreview = (ext === "txt" || ext === "md" || ext === "csv")
      ? buffer.toString("utf8").replace(/\s+/g, " ").trim().slice(0, 200)
      : `${safeBaseName}（${Math.max(1, Math.round(buffer.byteLength / 1024))} KB）`;

    const item = await deliverablesIndex.registerArtifact({
      displayTitle: cleanTitle,
      fileName: safeBaseName,
      storageFilePath: storedPath,
      sizeBytes: buffer.byteLength,
      versionHash,
      snippetPreview,
      sourceSessionId: `botgroup:${groupId}`,
      sourceGroupId: groupId,
      sourceScope: scope,
      sourceRelativePath: resolved.relativePath,
      sourceBotName: "群文件整理",
      originLabel: "群文件入库",
    });

    return { reused: false, item };
  })();

  inFlightEnsureDeliverables.set(singleFlightKey, task);
  try {
    return await task;
  } finally {
    if (inFlightEnsureDeliverables.get(singleFlightKey) === task) {
      inFlightEnsureDeliverables.delete(singleFlightKey);
    }
  }
}

/**
 * 处理群文件自动整理聚合与服务端免中转入库路由：
 * - GET /botgroups/:groupId/curated-files（兼容 /api/botgroups/...）
 * - POST /botgroups/:groupId/files/ensure-deliverable（兼容 /api/botgroups/...）
 */
export async function handleBotGroupCuratedFilesRoute(input: {
  method: string;
  pathname: string;
  searchParams: URLSearchParams;
  authorized: boolean;
  req: http.IncomingMessage;
  res: http.ServerResponse;
  service: BotGroupService;
  deliverablesIndex?: DeliverablesIndex;
  allowedFilesystemRoots: string[];
}): Promise<boolean> {
  const normalized = normalizeBotGroupPath(input.pathname);
  if (!normalized) return false;

  const curatedMatch = normalized.match(/^\/botgroups\/([^/]+)\/curated-files$/);
  const ensureMatch = normalized.match(/^\/botgroups\/([^/]+)\/files\/ensure-deliverable$/);
  const matched = curatedMatch ?? ensureMatch;
  if (!matched) return false;

  if (curatedMatch && input.method !== "GET") return false;
  if (ensureMatch && input.method !== "POST") return false;

  if (!input.authorized) {
    writeJsonResponse(input.res, 401, {
      ok: false,
      error: "unauthorized",
      message: "缺少有效认证信息",
    });
    return true;
  }

  try {
    const groupId = assertValidGroupId(decodeURIComponent(matched[1]!));

    if (curatedMatch) {
      const rawLimit = input.searchParams.get("limit");
      const parsedLimit = rawLimit !== null && rawLimit.trim() !== "" ? Number(rawLimit) : undefined;
      const result = await listBotGroupCuratedFiles({
        service: input.service,
        deliverablesIndex: input.deliverablesIndex,
        groupId,
        allowedFilesystemRoots: input.allowedFilesystemRoots,
        source: input.searchParams.get("source"),
        category: input.searchParams.get("category"),
        q: input.searchParams.get("q"),
        limit: parsedLimit,
        cursor: input.searchParams.get("cursor"),
      });
      writeJsonResponse(input.res, 200, result);
      return true;
    }

    const rawBody = await readJsonBody(input.req, 16 * 1024);
    const body = rawBody && typeof rawBody === "object" && !Array.isArray(rawBody)
      ? (rawBody as Record<string, unknown>)
      : {};
    const result = await ensureBotGroupFileDeliverable({
      service: input.service,
      deliverablesIndex: input.deliverablesIndex,
      groupId,
      scope: body.scope,
      path: body.path,
      displayTitle: body.displayTitle,
      allowedFilesystemRoots: input.allowedFilesystemRoots,
    });
    writeJsonResponse(input.res, result.reused ? 200 : 201, {
      ok: true,
      reused: result.reused,
      item: result.item,
    });
    return true;
  } catch (error) {
    if (input.res.headersSent || input.res.destroyed) {
      input.res.destroy();
      return true;
    }
    if (error instanceof BotGroupValidationError) {
      writeJsonResponse(input.res, error.statusCode, {
        ...(error.statusCode >= 400 && error.statusCode < 500 ? error.details : {}),
        ok: false,
        error: error.code,
        message: error.message,
      });
      return true;
    }
    if (error instanceof URIError) {
      writeJsonResponse(input.res, 400, {
        ok: false,
        error: "botgroup_invalid_uri",
        message: "请求路径编码不正确",
      });
      return true;
    }
    if (error instanceof JsonBodyReadError) {
      writeJsonResponse(input.res, error.code === "request_body_too_large" ? 413 : 400, {
        ok: false,
        error: error.code,
        message: "请求正文无效或超出体积上限",
      });
      return true;
    }
    writeJsonResponse(input.res, 500, {
      ok: false,
      error: "botgroup_curated_files_error",
      message: "群文件整理服务处理失败",
    });
    return true;
  }
}
