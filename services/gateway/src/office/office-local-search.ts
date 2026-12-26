import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { checkLocalFilePreviewability, inferLocalEntryCategory, LOCAL_MAX_IMAGE_THUMB_BYTES } from "./office-local-file-helpers.js";
import {
  isNoiseEntryName,
  type OfficeLocalEntryView,
  type OfficeLocalFoldersService,
} from "./office-local-folders-service.js";
import type { OfficeLocalFolderView } from "./office-local-folders-store.js";
import { OfficeActionError } from "./office-types.js";

export const LOCAL_SEARCH_MAX_DEPTH = 3;
export const LOCAL_SEARCH_MAX_VISITED_ENTRIES = 2_000;
export const LOCAL_SEARCH_MAX_DIRS = 120;
export const LOCAL_SEARCH_MAX_RESULTS = 100;
export const LOCAL_SEARCH_TIMEOUT_MS = 1_500;
export const LOCAL_SEARCH_LSTAT_CONCURRENCY = 8;
export const LOCAL_SEARCH_MAX_QUERY_LEN = 80;
export const LOCAL_SEARCH_DEFAULT_PAGE_SIZE = 50;
export const LOCAL_SEARCH_MAX_PAGE_SIZE = 100;

export type LocalSearchTruncatedReason = "max_entries" | "max_dirs" | "max_results" | "timeout";

export interface OfficeLocalSearchItem extends OfficeLocalEntryView {
  parentRelativePath: string;
  parentPathLabel: string;
  depth: number;
}

export interface OfficeLocalSearchResult {
  folder: OfficeLocalFolderView;
  basePath: string;
  query: string;
  items: OfficeLocalSearchItem[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
  truncated: boolean;
  truncatedReason?: LocalSearchTruncatedReason;
  truncatedHint?: string;
}

const TRUNCATED_HINTS: Record<LocalSearchTruncatedReason, string> = {
  max_entries: "已扫描部分文件，建议输入更具体的关键词或进入子目录缩小范围。",
  max_dirs: "子目录层级较多，已先展示前 120 个目录内的结果，建议缩小搜索起点。",
  max_results: "匹配文件较多，仅展示前 100 条结果，建议补充关键词精确查找。",
  timeout: "目录响应较慢，已先返回目前找到的结果，可稍后重试或缩小搜索范围。",
};

function buildParentPathLabel(folderAlias: string, parentRelPath: string): string {
  if (!parentRelPath) return folderAlias;
  const parts = parentRelPath.split("/").filter(Boolean);
  return `${folderAlias} / ${parts.join(" / ")}`;
}

async function runWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<R | undefined>,
): Promise<R[]> {
  const out: R[] = [];
  let cursor = 0;
  const next = async () => {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      const val = await worker(items[idx]!);
      if (val !== undefined) out.push(val);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, next));
  return out;
}

interface SearchQueueNode {
  absPath: string;
  relPath: string;
  depth: number;
}

interface MatchedCandidate {
  name: string;
  absPath: string;
  relPath: string;
  parentRelPath: string;
  depth: number;
  ext: string;
}

/**
 * 受控 BFS 跨子目录快搜：
 * - 广度优先保证优先返回浅层高频业务文件；
 * - 严格跳过隐藏项、噪音目录与全部符号链接，用 dev:ino 防环路；
 * - 仅匹配文件名（支持空格分词 AND + 可选品类过滤），绝不读文件内容。
 */
export async function searchOfficeLocalFolder(
  service: OfficeLocalFoldersService,
  storeGetView: (record: {
    folderId: string;
    alias: string;
    canonicalPath: string;
    addedAt: string;
    updatedAt: string;
    readOnly?: boolean;
  }) => Promise<OfficeLocalFolderView>,
  params: {
    folderId: string;
    basePath?: string;
    q?: string;
    category?: string;
    page?: number;
    pageSize?: number;
    limits?: Partial<{
      maxDepth: number;
      maxVisitedEntries: number;
      maxDirs: number;
      maxResults: number;
      timeoutMs: number;
    }>;
  },
): Promise<OfficeLocalSearchResult> {
  const rawQuery = (params.q ?? "").trim();
  if (!rawQuery) {
    throw new OfficeActionError({
      statusCode: 400,
      errorCode: "LOCAL_SEARCH_QUERY_REQUIRED",
      userMessage: "请输入要查找的文件名关键词。",
      retryable: false,
    });
  }
  const query = rawQuery.slice(0, LOCAL_SEARCH_MAX_QUERY_LEN);
  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
  const categoryFilter = (params.category ?? "all").trim().toLowerCase();
  const page = Math.max(1, Math.floor(params.page ?? 1));
  const pageSize = Math.max(
    1,
    Math.min(LOCAL_SEARCH_MAX_PAGE_SIZE, Math.floor(params.pageSize ?? LOCAL_SEARCH_DEFAULT_PAGE_SIZE)),
  );

  const maxDepth = params.limits?.maxDepth ?? LOCAL_SEARCH_MAX_DEPTH;
  const maxVisitedEntries = params.limits?.maxVisitedEntries ?? LOCAL_SEARCH_MAX_VISITED_ENTRIES;
  const maxDirs = params.limits?.maxDirs ?? LOCAL_SEARCH_MAX_DIRS;
  const maxResults = params.limits?.maxResults ?? LOCAL_SEARCH_MAX_RESULTS;
  const timeoutMs = params.limits?.timeoutMs ?? LOCAL_SEARCH_TIMEOUT_MS;
  const deadlineMs = Date.now() + timeoutMs;

  const startTarget = await service.resolveSafeTarget(params.folderId, params.basePath ?? "", "dir");
  const visitedDirs = new Set<string>([`${startTarget.stat.dev}:${startTarget.stat.ino}`]);
  const queue: SearchQueueNode[] = [
    { absPath: startTarget.realPath, relPath: startTarget.relativePath, depth: 0 },
  ];
  const candidates: MatchedCandidate[] = [];

  let visitedEntries = 0;
  let scannedDirs = 0;
  let truncatedReason: LocalSearchTruncatedReason | undefined;

  while (queue.length > 0 && !truncatedReason) {
    if (Date.now() >= deadlineMs) {
      truncatedReason = "timeout";
      break;
    }
    if (scannedDirs >= maxDirs) {
      truncatedReason = "max_dirs";
      break;
    }
    const current = queue.shift()!;
    scannedDirs += 1;

    let dir: fs.Dir | undefined;
    let closedByLoop = false;
    try {
      dir = await fsp.opendir(current.absPath, { bufferSize: 64 });
      for await (const dirent of dir) {
        if (Date.now() >= deadlineMs) {
          truncatedReason = "timeout";
          break;
        }
        visitedEntries += 1;
        if (visitedEntries > maxVisitedEntries) {
          truncatedReason = "max_entries";
          break;
        }
        if (dirent.isSymbolicLink() || isNoiseEntryName(dirent.name)) continue;

        const childAbs = path.join(current.absPath, dirent.name);
        const childRel = current.relPath ? `${current.relPath}/${dirent.name}` : dirent.name;

        if (dirent.isDirectory()) {
          if (current.depth < maxDepth) {
            if (service.isSensitiveTargetPath(childAbs)) continue;
            const dStat = await fsp.lstat(childAbs).catch(() => undefined);
            if (!dStat || dStat.isSymbolicLink() || !dStat.isDirectory()) continue;
            const dirKey = `${dStat.dev}:${dStat.ino}`;
            if (visitedDirs.has(dirKey)) continue;
            visitedDirs.add(dirKey);
            queue.push({ absPath: childAbs, relPath: childRel, depth: current.depth + 1 });
          }
          continue;
        }

        if (!dirent.isFile()) continue;
        const lowerName = dirent.name.toLowerCase();
        if (!tokens.every((tk) => lowerName.includes(tk))) continue;
        const ext = path.extname(dirent.name).replace(/^\./, "").toLowerCase();
        if (categoryFilter !== "all" && inferLocalEntryCategory(ext) !== categoryFilter) continue;

        candidates.push({
          name: dirent.name,
          absPath: childAbs,
          relPath: childRel,
          parentRelPath: current.relPath,
          depth: current.depth,
          ext,
        });
        if (candidates.length >= maxResults) {
          truncatedReason = "max_results";
          break;
        }
      }
      closedByLoop = !truncatedReason;
    } catch {
      // 单个无权限或瞬时消失的子目录跳过，不拖垮整次检索
    } finally {
      if (dir && !closedByLoop) {
        await dir.close().catch(() => undefined);
      }
    }
  }

  const encodedFolderId = encodeURIComponent(startTarget.record.folderId);
  const enriched = await runWithConcurrency(candidates, LOCAL_SEARCH_LSTAT_CONCURRENCY, async (item) => {
    const lst = await fsp.lstat(item.absPath).catch(() => undefined);
    if (!lst || lst.isSymbolicLink() || !lst.isFile()) return undefined;
    const category = inferLocalEntryCategory(item.ext);
    const previewCheck = checkLocalFilePreviewability(item.ext, lst.size);
    const showThumb = category === "image" && previewCheck.previewable && lst.size <= LOCAL_MAX_IMAGE_THUMB_BYTES;
    return {
      name: item.name,
      relativePath: item.relPath,
      kind: "file" as const,
      category,
      ...(item.ext ? { ext: item.ext } : {}),
      sizeBytes: lst.size,
      modifiedAt: lst.mtime.toISOString(),
      modifiedMs: lst.mtimeMs,
      previewable: previewCheck.previewable,
      ...(showThumb
        ? {
            thumbUrl: `/office/local-folders/${encodedFolderId}/preview/image?path=${encodeURIComponent(item.relPath)}&tier=thumb`,
          }
        : {}),
      parentRelativePath: item.parentRelPath,
      parentPathLabel: buildParentPathLabel(startTarget.record.alias, item.parentRelPath),
      depth: item.depth,
    };
  });

  // 浅层优先，同层按修改时间倒序
  enriched.sort((a, b) => a.depth - b.depth || b.modifiedMs - a.modifiedMs);

  const total = enriched.length;
  const start = (page - 1) * pageSize;
  const items: OfficeLocalSearchItem[] = enriched.slice(start, start + pageSize).map(({ modifiedMs: _m, ...rest }) => rest);
  const folderView = await storeGetView(startTarget.record);

  return {
    folder: folderView,
    basePath: startTarget.relativePath,
    query,
    items,
    total,
    page,
    pageSize,
    hasMore: start + items.length < total,
    truncated: Boolean(truncatedReason),
    ...(truncatedReason ? { truncatedReason, truncatedHint: TRUNCATED_HINTS[truncatedReason] } : {}),
  };
}
