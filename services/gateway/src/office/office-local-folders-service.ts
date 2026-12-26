import { createHash } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { copyLocalFileAsBotAttachment } from "../bot-attachment-shared.js";
import { attachBatchOfficeLocalFiles } from "./office-local-attach-batch.js";
import type { BotGroupService } from "../botgroup/botgroup-service.js";
import type { SessionAttachment } from "../session.js";
import type { TaskBotService } from "../taskbot-service.js";
import { isPathWithinAllowedRoots } from "../workspace-path.js";
import type { DeliverableInternalRecord } from "./deliverables-index.js";
import {
  buildCsvExcelSlice,
  checkLocalFilePreviewability,
  inferLocalEntryCategory,
  LOCAL_MAX_ATTACH_BYTES,
  LOCAL_MAX_CSV_PREVIEW_BYTES,
  LOCAL_MAX_DOWNLOAD_BYTES,
  LOCAL_MAX_IMAGE_THUMB_BYTES,
  mimeForLocalFileExt,
  sanitizeLocalManifestHint,
  toDeliverableCategoryForExt,
  type LocalEntryCategory,
} from "./office-local-file-helpers.js";
import {
  assertNotSensitiveLocalFolder,
  type OfficeLocalFolderRecord,
  type OfficeLocalFoldersStore,
  type OfficeLocalFolderView,
} from "./office-local-folders-store.js";
import { OfficeActionError } from "./office-types.js";
import type { ExcelSliceResponse, PreviewManifest, PreviewRenderEngine } from "./preview-render-engine.js";

export const LOCAL_MAX_RAW_ENTRIES = 5_000;
export const LOCAL_MAX_COLLECTED_ENTRIES = 2_000;
export const LOCAL_DEFAULT_PAGE_SIZE = 100;
export const LOCAL_MAX_PAGE_SIZE = 200;
const LSTAT_CONCURRENCY = 16;
const MAX_RELATIVE_PATH_LENGTH = 2_048;

const NOISE_DIR_AND_FILE_NAMES = new Set([
  "node_modules",
  "dist",
  "build",
  "__pycache__",
  "thumbs.db",
  "desktop.ini",
]);
const BLOCKED_SEGMENTS = new Set([".git", ".ssh", ".gnupg", ".aws", ".kube", ".docker"]);

export interface OfficeLocalEntryView {
  name: string;
  relativePath: string;
  kind: "dir" | "file";
  category?: LocalEntryCategory;
  ext?: string;
  sizeBytes?: number;
  modifiedAt: string;
  previewable: boolean;
  thumbUrl?: string;
}

export interface OfficeLocalEntriesResult {
  folder: OfficeLocalFolderView;
  currentPath: string;
  breadcrumbs: Array<{ name: string; path: string }>;
  entries: OfficeLocalEntryView[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
  truncated: boolean;
  truncatedHint?: string;
}

export interface ResolvedLocalTarget {
  record: OfficeLocalFolderRecord;
  relativePath: string;
  realRoot: string;
  realPath: string;
  fileName: string;
  ext: string;
  stat: fs.Stats;
}

export interface LocalPreviewManifestResponse extends Partial<PreviewManifest> {
  previewable: boolean;
  unsupportedReason?: "UNSUPPORTED_FORMAT" | "FILE_TOO_LARGE";
  userHint?: string;
}

export interface LocalAttachAttachment extends SessionAttachment {
  url: string;
}

function sha256Hex(input: string): string {
  return createHash("sha256").update(input, "utf8").digest("hex");
}

export function isNoiseEntryName(name: string): boolean {
  if (!name || name.startsWith(".") || name.startsWith("~$")) return true;
  return NOISE_DIR_AND_FILE_NAMES.has(name.toLowerCase());
}

/** 规范化并校验相对路径：严禁 `\0`、盘符、前导斜杠、`..` 与敏感目录段。 */
export function normalizeSafeRelativePath(raw: string | undefined | null, allowEmpty: boolean): string {
  const input = typeof raw === "string" ? raw : "";
  if (!input) {
    if (allowEmpty) return "";
    throw new OfficeActionError({
      statusCode: 400,
      errorCode: "LOCAL_PATH_REQUIRED",
      userMessage: "缺少文件路径参数。",
      retryable: false,
    });
  }
  if (input.length > MAX_RELATIVE_PATH_LENGTH || input.includes("\0")) {
    throw new OfficeActionError({
      statusCode: 400,
      errorCode: "LOCAL_PATH_INVALID",
      userMessage: "文件路径格式不正确。",
      retryable: false,
    });
  }
  if (/^[A-Za-z]:/.test(input) || input.startsWith("/") || input.startsWith("\\")) {
    throw new OfficeActionError({
      statusCode: 403,
      errorCode: "LOCAL_PATH_FORBIDDEN",
      userMessage: "仅允许访问已绑定文件夹内的相对路径。",
      retryable: false,
    });
  }
  const normalized = input.replace(/\\/g, "/");
  const segments = normalized.split("/").filter((seg) => seg.length > 0 && seg !== ".");
  for (const seg of segments) {
    if (seg === "..") {
      throw new OfficeActionError({
        statusCode: 403,
        errorCode: "LOCAL_PATH_ESCAPE",
        userMessage: "路径不允许越出已绑定的本地文件夹。",
        retryable: false,
      });
    }
    if (BLOCKED_SEGMENTS.has(seg) || seg.startsWith(".") || seg.startsWith("~$")) {
      throw new OfficeActionError({
        statusCode: 403,
        errorCode: "LOCAL_PATH_FORBIDDEN",
        userMessage: "出于安全保护，暂不支持访问隐藏文件或受限目录。",
        retryable: false,
      });
    }
  }
  if (segments.length === 0) {
    if (allowEmpty) return "";
    throw new OfficeActionError({
      statusCode: 400,
      errorCode: "LOCAL_PATH_REQUIRED",
      userMessage: "缺少文件路径参数。",
      retryable: false,
    });
  }
  return segments.join("/");
}

/** 以 O_RDONLY | O_NOFOLLOW 打开本地文件，彻底阻断 TOCTOU 符号链接替换竞争。 */
export async function openLocalFileReadOnlyNoFollow(realPath: string): Promise<fsp.FileHandle> {
  try {
    return await fsp.open(realPath, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code;
    if (code === "ELOOP" || code === "EACCES" || code === "EPERM") {
      throw new OfficeActionError({
        statusCode: 403,
        errorCode: "LOCAL_SYMLINK_FORBIDDEN",
        userMessage: "出于安全保护，暂不支持直接访问快捷方式或符号链接。",
        retryable: false,
      });
    }
    if (code === "ENOENT" || code === "ENOTDIR") {
      throw new OfficeActionError({
        statusCode: 404,
        errorCode: "LOCAL_FILE_NOT_FOUND",
        userMessage: "文件已移动或不存在，请刷新目录后重试。",
        retryable: false,
      });
    }
    throw error;
  }
}

async function runWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<R | undefined>,
): Promise<R[]> {
  const results: R[] = [];
  let cursor = 0;
  const runWorker = async () => {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      const out = await worker(items[idx]!);
      if (out !== undefined) results.push(out);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, runWorker));
  return results;
}

/**
 * 办公模式本地文件夹严格只读服务：
 * - 双边界 realpath + lstat 禁符号链接 + O_RDONLY | O_NOFOLLOW；
 * - `fs.opendir` 有界流式列举（5,000 扫描 / 2,000 收集上限，16 并发 lstat）；
 * - 内存合成只读记录（`lcl:` 前缀 + size/mtimeMs 哈希），绝对不写入 deliverables-index.json。
 */
export class OfficeLocalFoldersService {
  constructor(private readonly store: OfficeLocalFoldersStore) {}

  /** 检查绝对路径是否命中系统敏感黑名单或 Gateway 自身数据目录（Fail-Closed）。 */
  isSensitiveTargetPath(absPath: string): boolean {
    try {
      assertNotSensitiveLocalFolder(absPath, this.store.gatewayDataDir);
      return false;
    } catch {
      return true;
    }
  }

  async resolveSafeTarget(
    folderId: string,
    rawRelativePath: string | undefined | null,
    expectedKind: "dir" | "file" | "any",
  ): Promise<ResolvedLocalTarget> {
    const record = await this.store.getRecord(folderId);
    if (!record) {
      throw new OfficeActionError({
        statusCode: 404,
        errorCode: "LOCAL_FOLDER_NOT_FOUND",
        userMessage: "未找到对应的本地文件夹入口。",
        retryable: false,
      });
    }
    const relativePath = normalizeSafeRelativePath(rawRelativePath, expectedKind !== "file");

    let realRoot: string;
    try {
      const rootStat = await fsp.lstat(record.canonicalPath);
      if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
        throw new Error("root_invalid");
      }
      realRoot = await fsp.realpath(record.canonicalPath);
    } catch {
      throw new OfficeActionError({
        statusCode: 404,
        errorCode: "LOCAL_FOLDER_UNAVAILABLE",
        userMessage: "目录暂时无法访问，请确认硬盘或网络存储已连接。",
        retryable: false,
      });
    }

    const allowedRoots = this.store.getAllowedRoots();
    if (!isPathWithinAllowedRoots(realRoot, allowedRoots)) {
      throw new OfficeActionError({
        statusCode: 403,
        errorCode: "LOCAL_FOLDER_FORBIDDEN",
        userMessage: "该目录已不在系统授权访问范围内。",
        retryable: false,
      });
    }

    const candidate = relativePath ? path.resolve(realRoot, relativePath) : realRoot;
    let lst: fs.Stats;
    try {
      lst = await fsp.lstat(candidate);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code;
      throw new OfficeActionError({
        statusCode: code === "EACCES" || code === "EPERM" ? 403 : 404,
        errorCode: code === "EACCES" || code === "EPERM" ? "LOCAL_ACCESS_DENIED" : "LOCAL_FILE_NOT_FOUND",
        userMessage: code === "EACCES" || code === "EPERM"
          ? "当前无权限访问该文件或目录。"
          : "文件或目录已移动或不存在，请刷新后重试。",
        retryable: false,
      });
    }

    if (lst.isSymbolicLink()) {
      throw new OfficeActionError({
        statusCode: 403,
        errorCode: "LOCAL_SYMLINK_FORBIDDEN",
        userMessage: "出于安全保护，暂不支持直接访问快捷方式或符号链接。",
        retryable: false,
      });
    }

    let realPath: string;
    try {
      realPath = await fsp.realpath(candidate);
    } catch {
      throw new OfficeActionError({
        statusCode: 404,
        errorCode: "LOCAL_FILE_NOT_FOUND",
        userMessage: "目标路径已失效，请刷新目录后重试。",
        retryable: false,
      });
    }

    // 双边界硬断言：同时落在已绑定办公目录与系统授权根目录内
    const normRoot = realRoot.endsWith(path.sep) ? realRoot : realRoot + path.sep;
    if (realPath !== realRoot && !realPath.startsWith(normRoot)) {
      throw new OfficeActionError({
        statusCode: 403,
        errorCode: "LOCAL_PATH_ESCAPE",
        userMessage: "路径不允许越出已绑定的本地文件夹。",
        retryable: false,
      });
    }
    if (!isPathWithinAllowedRoots(realPath, allowedRoots)) {
      throw new OfficeActionError({
        statusCode: 403,
        errorCode: "LOCAL_FOLDER_FORBIDDEN",
        userMessage: "该目标已不在系统授权访问范围内。",
        retryable: false,
      });
    }
    // 复检解析后的真实路径，阻断绑定祖先目录后下探读取敏感系统目录或 Gateway 数据目录（含 credentials.key/密文）
    assertNotSensitiveLocalFolder(realPath, this.store.gatewayDataDir);

    if (expectedKind === "dir" && !lst.isDirectory()) {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "LOCAL_NOT_DIRECTORY",
        userMessage: "目标路径不是文件夹。",
        retryable: false,
      });
    }
    if (expectedKind === "file" && !lst.isFile()) {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "LOCAL_NOT_FILE",
        userMessage: "目标路径不是常规文件。",
        retryable: false,
      });
    }

    const fileName = relativePath ? path.posix.basename(relativePath) : record.alias;
    const ext = lst.isFile() ? path.extname(fileName).replace(/^\./, "").toLowerCase() : "";
    return { record, relativePath, realRoot, realPath, fileName, ext, stat: lst };
  }

  async listEntries(params: {
    folderId: string;
    path?: string;
    category?: string;
    q?: string;
    sort?: string;
    order?: string;
    page?: number;
    pageSize?: number;
  }): Promise<OfficeLocalEntriesResult> {
    const target = await this.resolveSafeTarget(params.folderId, params.path ?? "", "dir");
    const categoryFilter = (params.category ?? "all").trim().toLowerCase();
    const query = (params.q ?? "").trim().toLowerCase();
    const sortField = params.sort === "name" || params.sort === "size" ? params.sort : "mtime";
    const sortOrder = params.order === "asc" ? "asc" : "desc";
    const page = Math.max(1, Math.floor(params.page ?? 1));
    const pageSize = Math.max(1, Math.min(LOCAL_MAX_PAGE_SIZE, Math.floor(params.pageSize ?? LOCAL_DEFAULT_PAGE_SIZE)));

    const candidates: Array<{ name: string; relPath: string; isDir: boolean; absPath: string }> = [];
    let rawScanned = 0;
    let truncated = false;
    let dir: fs.Dir | undefined;
    let closedByLoop = false;

    try {
      dir = await fsp.opendir(target.realPath, { bufferSize: 128 });
      for await (const dirent of dir) {
        rawScanned += 1;
        if (rawScanned > LOCAL_MAX_RAW_ENTRIES) {
          truncated = true;
          break;
        }
        if (dirent.isSymbolicLink() || isNoiseEntryName(dirent.name)) continue;
        const isDir = dirent.isDirectory();
        if (!isDir && !dirent.isFile()) continue;
        const absPath = path.join(target.realPath, dirent.name);
        if (isDir && this.isSensitiveTargetPath(absPath)) continue;
        if (query && !dirent.name.toLowerCase().includes(query)) continue;
        if (!isDir && categoryFilter !== "all") {
          const ext = path.extname(dirent.name).replace(/^\./, "").toLowerCase();
          if (inferLocalEntryCategory(ext) !== categoryFilter) continue;
        }
        const relPath = target.relativePath ? `${target.relativePath}/${dirent.name}` : dirent.name;
        candidates.push({
          name: dirent.name,
          relPath,
          isDir,
          absPath,
        });
        if (candidates.length >= LOCAL_MAX_COLLECTED_ENTRIES) {
          truncated = true;
          break;
        }
      }
      closedByLoop = !truncated;
    } finally {
      if (dir && !closedByLoop) {
        await dir.close().catch(() => undefined);
      }
    }

    const encodedFolderId = encodeURIComponent(target.record.folderId);
    const enriched = await runWithConcurrency(candidates, LSTAT_CONCURRENCY, async (item) => {
      const lst = await fsp.lstat(item.absPath).catch(() => undefined);
      if (!lst || lst.isSymbolicLink()) return undefined;
      if (item.isDir) {
        return {
          name: item.name,
          relativePath: item.relPath,
          kind: "dir" as const,
          modifiedAt: lst.mtime.toISOString(),
          modifiedMs: lst.mtimeMs,
          sizeSort: 0,
          previewable: false,
        };
      }
      const ext = path.extname(item.name).replace(/^\./, "").toLowerCase();
      const category = inferLocalEntryCategory(ext);
      const previewCheck = checkLocalFilePreviewability(ext, lst.size);
      const showThumb = category === "image" && previewCheck.previewable && lst.size <= LOCAL_MAX_IMAGE_THUMB_BYTES;
      return {
        name: item.name,
        relativePath: item.relPath,
        kind: "file" as const,
        category,
        ...(ext ? { ext } : {}),
        sizeBytes: lst.size,
        modifiedAt: lst.mtime.toISOString(),
        modifiedMs: lst.mtimeMs,
        sizeSort: lst.size,
        previewable: previewCheck.previewable,
        ...(showThumb
          ? {
              thumbUrl: `/office/local-folders/${encodedFolderId}/preview/image?path=${encodeURIComponent(item.relPath)}&tier=thumb`,
            }
          : {}),
      };
    });

    const dirSign = sortOrder === "asc" ? 1 : -1;
    enriched.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === "dir" ? -1 : 1;
      if (sortField === "name") return dirSign * a.name.localeCompare(b.name, "zh-CN");
      if (sortField === "size") return dirSign * (a.sizeSort - b.sizeSort);
      return dirSign * (a.modifiedMs - b.modifiedMs);
    });

    const total = enriched.length;
    const start = (page - 1) * pageSize;
    const entries: OfficeLocalEntryView[] = enriched.slice(start, start + pageSize).map((item) => {
      if (item.kind === "dir") {
        return {
          name: item.name,
          relativePath: item.relativePath,
          kind: "dir" as const,
          modifiedAt: item.modifiedAt,
          previewable: false,
        };
      }
      return {
        name: item.name,
        relativePath: item.relativePath,
        kind: "file" as const,
        category: item.category,
        ...(item.ext ? { ext: item.ext } : {}),
        sizeBytes: item.sizeBytes,
        modifiedAt: item.modifiedAt,
        previewable: item.previewable,
        ...(item.thumbUrl ? { thumbUrl: item.thumbUrl } : {}),
      };
    });

    const breadcrumbs: Array<{ name: string; path: string }> = [{ name: target.record.alias, path: "" }];
    if (target.relativePath) {
      const segs = target.relativePath.split("/");
      let acc = "";
      for (const seg of segs) {
        acc = acc ? `${acc}/${seg}` : seg;
        breadcrumbs.push({ name: seg, path: acc });
      }
    }

    const folderView = await this.store.toFolderView(target.record);
    return {
      folder: folderView,
      currentPath: target.relativePath,
      breadcrumbs,
      entries,
      total,
      page,
      pageSize,
      hasMore: start + entries.length < total,
      truncated,
      ...(truncated
        ? { truncatedHint: `当前目录条目较多，仅展示前 ${LOCAL_MAX_COLLECTED_ENTRIES.toLocaleString("en-US")} 项，建议进入子目录或按关键词筛选。` }
        : {}),
    };
  }

  /** 仅在内存构造合成只读记录（`lcl:` 前缀 + size/mtimeMs 哈希），绝不写 deliverables-index.json。 */
  toSyntheticPreviewRecord(target: ResolvedLocalTarget): DeliverableInternalRecord {
    const artifactId = `lcl:${sha256Hex(`${target.record.folderId}\0${target.relativePath}`).slice(0, 16)}`;
    const versionHash = sha256Hex(`${artifactId}:${target.stat.size}:${Math.trunc(target.stat.mtimeMs)}`).slice(0, 24);
    const iso = target.stat.mtime.toISOString();
    return {
      artifactId,
      versionGroupId: artifactId,
      versionNum: 1,
      versionLabel: "本地文件",
      displayTitle: target.fileName,
      fileName: target.fileName,
      category: toDeliverableCategoryForExt(target.ext),
      ext: target.ext,
      sizeBytes: target.stat.size,
      storageFilePath: target.realPath,
      versionHash,
      isStarred: false,
      snippetPreview: "",
      sourceSessionId: `local-folder:${target.record.folderId}`,
      sourceBotName: "本地文件夹",
      originLabel: "本地文件",
      createdAt: iso,
      updatedAt: iso,
    };
  }

  async getPreviewManifest(
    target: ResolvedLocalTarget,
    previewEngine: PreviewRenderEngine,
  ): Promise<LocalPreviewManifestResponse> {
    const check = checkLocalFilePreviewability(target.ext, target.stat.size);
    if (!check.previewable) {
      return {
        previewable: false,
        unsupportedReason: check.reason,
        userHint: check.userHint,
        renderStatus: "degraded",
        degradedMode: true,
        totalPages: 0,
        readyPages: [],
        outline: [],
      };
    }

    const rec = this.toSyntheticPreviewRecord(target);
    if (target.ext === "csv") {
      return {
        previewable: true,
        artifactId: rec.artifactId,
        versionHash: rec.versionHash,
        renderMode: "excel_slice",
        renderStatus: "ready",
        degradedMode: false,
        totalPages: 1,
        readyPages: [1],
        outline: [{ title: target.fileName, page: 1 }],
      };
    }

    const raw = await previewEngine.getManifest(rec);
    const sanitized = sanitizeLocalManifestHint(inferLocalEntryCategory(target.ext), raw);
    return { previewable: true, ...sanitized };
  }

  async getExcelOrCsvSlice(
    target: ResolvedLocalTarget,
    previewEngine: PreviewRenderEngine,
    params: { sheet?: string; rowStart: number; rowCount: number; colStart: number; colCount: number },
  ): Promise<ExcelSliceResponse> {
    const check = checkLocalFilePreviewability(target.ext, target.stat.size);
    if (!check.previewable) {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: check.reason,
        userMessage: check.userHint,
        retryable: false,
      });
    }
    const rec = this.toSyntheticPreviewRecord(target);
    if (target.ext === "csv") {
      if (target.stat.size > LOCAL_MAX_CSV_PREVIEW_BYTES) {
        throw new OfficeActionError({
          statusCode: 413,
          errorCode: "FILE_TOO_LARGE",
          userMessage: "该 CSV 文件超过在线预览上限，请下载原件查看。",
          retryable: false,
        });
      }
      const handle = await openLocalFileReadOnlyNoFollow(target.realPath);
      try {
        const rawText = await handle.readFile("utf8");
        return buildCsvExcelSlice({
          artifactId: rec.artifactId,
          versionHash: rec.versionHash,
          fileName: target.fileName,
          rawText,
          ...params,
        });
      } finally {
        await handle.close();
      }
    }
    if (target.ext !== "xlsx") {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "UNSUPPORTED_FORMAT",
        userMessage: "仅支持在线预览 .xlsx 与 .csv 表格文件。",
        retryable: false,
      });
    }
    return previewEngine.getExcelSlice(rec, params);
  }

  async readFileForDownload(target: ResolvedLocalTarget, range?: { start: number; end: number }): Promise<Buffer> {
    if (target.stat.size > LOCAL_MAX_DOWNLOAD_BYTES) {
      throw new OfficeActionError({
        statusCode: 413,
        errorCode: "FILE_TOO_LARGE",
        userMessage: "单个文件超过 100 MB 下载上限。",
        retryable: false,
      });
    }
    const handle = await openLocalFileReadOnlyNoFollow(target.realPath);
    try {
      if (range) {
        const length = range.end - range.start + 1;
        const buf = Buffer.allocUnsafe(length);
        await handle.read(buf, 0, length, range.start);
        return buf;
      }
      return await handle.readFile();
    } finally {
      await handle.close();
    }
  }

  /** 将本地只读文件服务端直转至目标员工/群专属附件目录（50 MB 上限，零成果库污染）。 */
  async attachToTarget(input: {
    folderId: string;
    relativePath: unknown;
    targetScope: unknown;
    botId?: unknown;
    groupId?: unknown;
    taskBotService?: TaskBotService;
    botGroupService?: BotGroupService;
  }): Promise<LocalAttachAttachment> {
    const scope = typeof input.targetScope === "string" ? input.targetScope.trim() : "";
    if (scope !== "taskbot" && scope !== "botgroup") {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "INVALID_TARGET_SCOPE",
        userMessage: "请选择要发送给哪位数字员工或协作群。",
        retryable: false,
      });
    }
    const target = await this.resolveSafeTarget(
      input.folderId,
      typeof input.relativePath === "string" ? input.relativePath : "",
      "file",
    );
    if (target.stat.size > LOCAL_MAX_ATTACH_BYTES) {
      throw new OfficeActionError({
        statusCode: 413,
        errorCode: "ATTACHMENT_TOO_LARGE",
        userMessage: "单个文件超过 50 MB 上限，请精简后再发给数字员工。",
        retryable: false,
      });
    }
    const mimeType = mimeForLocalFileExt(target.ext);
    const createCopyError = (message: string, code: string, statusCode: number) =>
      new OfficeActionError({
        statusCode,
        errorCode: code.toUpperCase(),
        userMessage: message,
        retryable: false,
      });

    if (scope === "taskbot") {
      const botId = typeof input.botId === "string" ? input.botId.trim() : "";
      if (!botId) {
        throw new OfficeActionError({ statusCode: 400, errorCode: "MISSING_TARGET_BOT", userMessage: "请先选择数字员工。", retryable: false });
      }
      if (!input.taskBotService) {
        throw new OfficeActionError({ statusCode: 503, errorCode: "TASKBOT_SERVICE_UNAVAILABLE", userMessage: "数字员工服务暂不可用。", retryable: true });
      }
      const bot = await input.taskBotService.store.getBot(botId).catch(() => undefined);
      if (!bot) {
        throw new OfficeActionError({ statusCode: 404, errorCode: "TASKBOT_NOT_FOUND", userMessage: "未找到对应的数字员工。", retryable: false });
      }
      const copied = await copyLocalFileAsBotAttachment({
        sourceAbsolutePath: target.realPath,
        originalName: target.fileName,
        mimeType,
        ownerField: "botId",
        ownerId: bot.id,
        attachmentsDir: input.taskBotService.store.chatAttachmentsDir(bot.id),
        relativePathSegments: [".rcodex", "taskbot-attachments", bot.id],
        errorPrefix: "taskbot",
        createError: createCopyError,
        maxFileBytes: LOCAL_MAX_ATTACH_BYTES,
      });
      return {
        ...copied.attachment,
        url: `/taskbots/${encodeURIComponent(bot.id)}/chat/attachments/${encodeURIComponent(copied.attachment.id)}`,
      };
    }

    const groupId = typeof input.groupId === "string" ? input.groupId.trim() : "";
    if (!groupId) {
      throw new OfficeActionError({ statusCode: 400, errorCode: "MISSING_TARGET_GROUP", userMessage: "请先选择协作群。", retryable: false });
    }
    if (!input.botGroupService) {
      throw new OfficeActionError({ statusCode: 503, errorCode: "BOTGROUP_SERVICE_UNAVAILABLE", userMessage: "协作群服务暂不可用。", retryable: true });
    }
    const group = await input.botGroupService.getGroup(groupId).catch(() => undefined);
    if (!group) {
      throw new OfficeActionError({ statusCode: 404, errorCode: "BOTGROUP_NOT_FOUND", userMessage: "未找到对应的协作群。", retryable: false });
    }
    const copied = await copyLocalFileAsBotAttachment({
      sourceAbsolutePath: target.realPath,
      originalName: target.fileName,
      mimeType,
      ownerField: "groupId",
      ownerId: group.id,
      attachmentsDir: input.botGroupService.store.attachmentsDir(group.id),
      relativePathSegments: [".rcodex", "attachments", group.id],
      errorPrefix: "botgroup",
      createError: createCopyError,
      maxFileBytes: LOCAL_MAX_ATTACH_BYTES,
    });
    return {
      ...copied.attachment,
      url: `/botgroups/${encodeURIComponent(group.id)}/attachments/${encodeURIComponent(copied.attachment.id)}`,
    };
  }

  /** 原子批量免上传直转（上限 10 份，委托独立模块保持单文件体积可控）。 */
  attachBatchToTarget(input: {
    folderId: string;
    relativePaths: unknown;
    targetScope: unknown;
    botId?: unknown;
    groupId?: unknown;
    taskBotService?: TaskBotService;
    botGroupService?: BotGroupService;
  }): Promise<LocalAttachAttachment[]> {
    return attachBatchOfficeLocalFiles(this, input);
  }
}
