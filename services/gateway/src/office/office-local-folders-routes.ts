import { isHtmlExt, SANDBOX_DOWNLOAD_HEADERS } from "./office-html.js";
import path from "node:path";
import type { BotGroupService } from "../botgroup/botgroup-service.js";
import type { TaskBotService } from "../taskbot-service.js";
import type { DeliverablesIndex } from "./deliverables-index.js";
import { archiveDeliverablesToLocalFolder } from "./office-local-archive-service.js";
import { checkLocalFilePreviewability, mimeForLocalFileExt } from "./office-local-file-helpers.js";
import { browseOfficeLocalFolders } from "./office-local-folder-browse.js";
import { searchOfficeLocalFolder } from "./office-local-search.js";
import type { OfficeLocalFoldersService } from "./office-local-folders-service.js";
import type { OfficeLocalFoldersStore } from "./office-local-folders-store.js";
import type { OfficeRouteRequest, OfficeRouteResponse } from "./office-routes.js";
import { isPlainObject, OfficeActionError } from "./office-types.js";
import type { PreviewRenderEngine } from "./preview-render-engine.js";

export interface OfficeLocalFoldersRouteDeps {
  localFoldersStore?: OfficeLocalFoldersStore;
  localFoldersService?: OfficeLocalFoldersService;
  deliverablesIndex?: DeliverablesIndex;
  previewEngine?: PreviewRenderEngine;
  taskBotService?: TaskBotService;
  botGroupService?: BotGroupService;
}

function decodeSegment(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw new OfficeActionError({
      statusCode: 400,
      errorCode: "INVALID_PATH_PARAM",
      userMessage: "请求参数编码不正确。",
      retryable: false,
    });
  }
}

function parseIntParam(raw: string | null, fallback: number): number {
  if (!raw || !raw.trim()) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.floor(n) : fallback;
}

function buildSafeContentDisposition(fileName: string): string {
  const clean = path.basename(fileName).replace(/[\r\n"\\]/g, "_").slice(0, 180) || "file";
  const asciiFallback = clean.replace(/[^\x20-\x7e]/g, "_");
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(clean)}`;
}

function parseByteRange(rangeHeader: string | undefined, totalBytes: number): { start: number; end: number } | undefined {
  if (!rangeHeader || !rangeHeader.startsWith("bytes=") || totalBytes <= 0) return undefined;
  const spec = rangeHeader.slice(6).split(",")[0]?.trim();
  const match = spec?.match(/^(\d*)-(\d*)$/);
  if (!match) return undefined;
  const [, startStr, endStr] = match;
  if (startStr === "" && endStr === "") return undefined;
  let start = 0;
  let end = totalBytes - 1;
  if (startStr === "") {
    const suffix = Number.parseInt(endStr!, 10);
    if (!Number.isFinite(suffix) || suffix <= 0) return undefined;
    start = Math.max(0, totalBytes - suffix);
  } else {
    start = Number.parseInt(startStr!, 10);
    if (endStr !== "") end = Math.min(totalBytes - 1, Number.parseInt(endStr!, 10));
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= totalBytes) {
    return undefined;
  }
  return { start, end };
}

function requireLocalFolders(deps: OfficeLocalFoldersRouteDeps): {
  store: OfficeLocalFoldersStore;
  service: OfficeLocalFoldersService;
} {
  if (!deps.localFoldersStore || !deps.localFoldersService) {
    throw new OfficeActionError({
      statusCode: 503,
      errorCode: "LOCAL_FOLDERS_UNAVAILABLE",
      userMessage: "本地文件夹服务暂不可用。",
      retryable: true,
    });
  }
  return { store: deps.localFoldersStore, service: deps.localFoldersService };
}

function requirePreviewEngine(deps: OfficeLocalFoldersRouteDeps): PreviewRenderEngine {
  if (!deps.previewEngine) {
    throw new OfficeActionError({
      statusCode: 503,
      errorCode: "PREVIEW_ENGINE_UNAVAILABLE",
      userMessage: "预览服务暂不可用，请稍后重试。",
      retryable: true,
    });
  }
  return deps.previewEngine;
}

/**
 * Console 办公模式「本地文件夹直连」全部 11 个只读 HTTP 路由处理器（ARCH-22a §4.2）。
 * 全链路零写盘/删盘接口、零个人成果库污染。
 */
export async function handleOfficeLocalFoldersRoutes(
  request: OfficeRouteRequest,
  deps: OfficeLocalFoldersRouteDeps,
): Promise<OfficeRouteResponse | undefined> {
  const { method, pathname, searchParams } = request;
  if (pathname !== "/office/local-folders" && !pathname.startsWith("/office/local-folders/")) {
    return undefined;
  }

  // 1. 已绑定目录列表（含并发失联探测与 maxFolders: 24）
  if (pathname === "/office/local-folders" && method === "GET") {
    const { store } = requireLocalFolders(deps);
    const result = await store.listFolders();
    return { statusCode: 200, body: { ok: true, ...result } };
  }

  // 2. 绑定新本地文件夹（黑名单校验 + 协同登记 FilesystemRootsStore）
  if (pathname === "/office/local-folders" && method === "POST") {
    const { store } = requireLocalFolders(deps);
    const raw = await request.readBody(16 * 1024);
    const body = isPlainObject(raw) ? raw : {};
    const result = await store.addFolder({ path: body.path, alias: body.alias });
    return {
      statusCode: 201,
      body: {
        ok: true,
        folder: result.folder,
        ...(result.alreadyBound ? { alreadyBound: true } : {}),
      },
    };
  }

  // 2.5 办公专用洁净目录浏览（常用位置发现 + 零隐藏目录 + 中转容器下钻，严禁复用研发态 /filesystem/list）
  if (pathname === "/office/local-folders/browse" && method === "GET") {
    const { store } = requireLocalFolders(deps);
    const result = await browseOfficeLocalFolders(store, {
      path: searchParams.get("path") ?? undefined,
      q: searchParams.get("q") ?? undefined,
    });
    return { statusCode: 200, body: { ok: true, ...result } };
  }

  // 3. 仅修改展示别名（绝不重命名宿主机目录）
  const folderItemMatch = pathname.match(/^\/office\/local-folders\/([^/]+)$/);
  if (folderItemMatch && method === "PATCH") {
    const { store } = requireLocalFolders(deps);
    const raw = await request.readBody(8 * 1024);
    const body = isPlainObject(raw) ? raw : {};
    const folder = await store.renameFolder(decodeSegment(folderItemMatch[1]!), body.alias);
    return { statusCode: 200, body: { ok: true, folder } };
  }

  // 4. 解除绑定（绝不删除宿主机磁盘文件）
  if (folderItemMatch && method === "DELETE") {
    const { store } = requireLocalFolders(deps);
    const removedFolderId = await store.removeFolder(decodeSegment(folderItemMatch[1]!));
    return { statusCode: 200, body: { ok: true, removedFolderId } };
  }

  // 5. 有界流式列举目录（2,000 收集上限 + 并发池 16 + 分页）
  const entriesMatch = pathname.match(/^\/office\/local-folders\/([^/]+)\/entries$/);
  if (entriesMatch && method === "GET") {
    const { service } = requireLocalFolders(deps);
    const result = await service.listEntries({
      folderId: decodeSegment(entriesMatch[1]!),
      path: searchParams.get("path") ?? "",
      category: searchParams.get("category") ?? "all",
      q: searchParams.get("q") ?? undefined,
      sort: searchParams.get("sort") ?? "mtime",
      order: searchParams.get("order") ?? "desc",
      page: parseIntParam(searchParams.get("page"), 1),
      pageSize: parseIntParam(searchParams.get("pageSize"), 100),
    });
    return { statusCode: 200, body: { ok: true, ...result } };
  }

  // 6. 在线预览 manifest（含 .xls / 超限优雅兜底与纯人话降级）
  const manifestMatch = pathname.match(/^\/office\/local-folders\/([^/]+)\/preview\/manifest$/);
  if (manifestMatch && method === "GET") {
    const { service } = requireLocalFolders(deps);
    const previewEngine = requirePreviewEngine(deps);
    const folderId = decodeSegment(manifestMatch[1]!);
    const target = await service.resolveSafeTarget(folderId, searchParams.get("path"), "file");
    const manifest = await service.getPreviewManifest(target, previewEngine);
    return { statusCode: 200, body: { ok: true, ...manifest } };
  }

  // 7. 分页高清/缩略图预览（ETag/304 + immutable 强缓存）
  const pageImgMatch = pathname.match(/^\/office\/local-folders\/([^/]+)\/preview\/page\/(\d+)$/);
  if (pageImgMatch && method === "GET") {
    const { service } = requireLocalFolders(deps);
    const previewEngine = requirePreviewEngine(deps);
    const folderId = decodeSegment(pageImgMatch[1]!);
    const pageNo = Math.max(1, Number.parseInt(pageImgMatch[2]!, 10));
    const tier = searchParams.get("tier") === "thumb" ? "thumb" : "hd";
    const target = await service.resolveSafeTarget(folderId, searchParams.get("path"), "file");
    const rec = service.toSyntheticPreviewRecord(target);
    const img = await previewEngine.getPageImageBinary(rec, pageNo, tier);
    const headers = {
      ETag: img.etag,
      "Cache-Control": "private, max-age=2592000, immutable",
    };
    if (request.headers?.ifNoneMatch && request.headers.ifNoneMatch === img.etag) {
      return { statusCode: 304, body: {}, rawBody: { data: Buffer.alloc(0), contentType: img.contentType, headers } };
    }
    return { statusCode: 200, body: {}, rawBody: { data: img.data, contentType: img.contentType, headers } };
  }

  // 8. Excel / CSV 切片预览（含 .csv 轻量适配，.xls 返回 400）
  const excelMatch = pathname.match(/^\/office\/local-folders\/([^/]+)\/preview\/excel$/);
  if (excelMatch && method === "GET") {
    const { service } = requireLocalFolders(deps);
    const previewEngine = requirePreviewEngine(deps);
    const folderId = decodeSegment(excelMatch[1]!);
    const target = await service.resolveSafeTarget(folderId, searchParams.get("path"), "file");
    const slice = await service.getExcelOrCsvSlice(target, previewEngine, {
      sheet: searchParams.get("sheet") ?? undefined,
      rowStart: parseIntParam(searchParams.get("rowStart"), 0),
      rowCount: parseIntParam(searchParams.get("rowCount"), 100),
      colStart: parseIntParam(searchParams.get("colStart"), 0),
      colCount: parseIntParam(searchParams.get("colCount"), 50),
    });
    return { statusCode: 200, body: { ok: true, ...slice } };
  }

  // 9. 图片 / PDF Range 206 预览拉取
  const imageMatch = pathname.match(/^\/office\/local-folders\/([^/]+)\/preview\/image$/);
  if (imageMatch && method === "GET") {
    const { service } = requireLocalFolders(deps);
    const previewEngine = requirePreviewEngine(deps);
    const folderId = decodeSegment(imageMatch[1]!);
    const target = await service.resolveSafeTarget(folderId, searchParams.get("path"), "file");
    const check = checkLocalFilePreviewability(target.ext, target.stat.size);
    if (!check.previewable) {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: check.reason,
        userMessage: check.userHint,
        retryable: false,
      });
    }
    const rec = service.toSyntheticPreviewRecord(target);
    const tier = searchParams.get("tier") ?? "preview";
    const resp = await previewEngine.getBinaryWithRange(rec, {
      rangeHeader: request.headers?.range,
      ifNoneMatch: request.headers?.ifNoneMatch,
      tier,
    });
    return {
      statusCode: resp.statusCode,
      body: {},
      rawBody: { data: resp.data, contentType: resp.contentType, headers: resp.headers },
    };
  }

  // 10. 原件只读下载（Range 206 + ETag 304 + O_NOFOLLOW + 100 MB 上限）
  const downloadMatch = pathname.match(/^\/office\/local-folders\/([^/]+)\/download$/);
  if (downloadMatch && method === "GET") {
    const { service } = requireLocalFolders(deps);
    const folderId = decodeSegment(downloadMatch[1]!);
    const target = await service.resolveSafeTarget(folderId, searchParams.get("path"), "file");
    const rec = service.toSyntheticPreviewRecord(target);
    const etag = `"lcl-${rec.versionHash}"`;
    const contentType = mimeForLocalFileExt(target.ext);
    const baseHeaders: Record<string, string | number> = {
      ETag: etag,
      "Accept-Ranges": "bytes",
      "Content-Disposition": buildSafeContentDisposition(target.fileName),
      ...(isHtmlExt(target.ext) && SANDBOX_DOWNLOAD_HEADERS),
      "Cache-Control": "private, no-store",
    };
    if (request.headers?.ifNoneMatch && request.headers.ifNoneMatch === etag) {
      return { statusCode: 304, body: {}, rawBody: { data: Buffer.alloc(0), contentType, headers: baseHeaders } };
    }
    const range = parseByteRange(request.headers?.range, target.stat.size);
    const data = await service.readFileForDownload(target, range);
    if (range) {
      return {
        statusCode: 206,
        body: {},
        rawBody: {
          data,
          contentType,
          headers: { ...baseHeaders, "Content-Range": `bytes ${range.start}-${range.end}/${target.stat.size}` },
        },
      };
    }
    return { statusCode: 200, body: {}, rawBody: { data, contentType, headers: baseHeaders } };
  }

  // 11. 免上传服务端直转「发给数字员工 / 协作群」（零成果库污染）
  const attachMatch = pathname.match(/^\/office\/local-folders\/([^/]+)\/attach$/);
  if (attachMatch && method === "POST") {
    const { service } = requireLocalFolders(deps);
    const folderId = decodeSegment(attachMatch[1]!);
    const raw = await request.readBody(16 * 1024);
    const body = isPlainObject(raw) ? raw : {};
    const attachment = await service.attachToTarget({
      folderId,
      relativePath: body.relativePath,
      targetScope: body.targetScope,
      botId: body.botId,
      groupId: body.groupId,
      taskBotService: deps.taskBotService,
      botGroupService: deps.botGroupService,
    });
    return { statusCode: 201, body: { ok: true, attachment } };
  }

  // 12. 受控 BFS 跨子目录快搜（maxDepth=3 / maxVisited=2,000 / maxDirs=120 / maxResults=100 / 1.5s）
  const searchMatch = pathname.match(/^\/office\/local-folders\/([^/]+)\/search$/);
  if (searchMatch && method === "GET") {
    const { store, service } = requireLocalFolders(deps);
    const result = await searchOfficeLocalFolder(
      service,
      (rec) => store.toFolderView(rec),
      {
        folderId: decodeSegment(searchMatch[1]!),
        basePath: searchParams.get("path") ?? "",
        q: searchParams.get("q") ?? "",
        category: searchParams.get("category") ?? "all",
        page: parseIntParam(searchParams.get("page"), 1),
        pageSize: parseIntParam(searchParams.get("pageSize"), 50),
      },
    );
    return { statusCode: 200, body: { ok: true, ...result } };
  }

  // 13. 成果一键归档存回本地文件夹（O_EXCL 只增不覆、同名避让、部分成功 200 / 全失败首因+results[]）
  const archiveMatch = pathname.match(/^\/office\/local-folders\/([^/]+)\/archive$/);
  if (archiveMatch && method === "POST") {
    const { store, service } = requireLocalFolders(deps);
    const raw = await request.readBody(32 * 1024);
    const body = isPlainObject(raw) ? raw : {};
    const outcome = await archiveDeliverablesToLocalFolder({
      folderId: decodeSegment(archiveMatch[1]!),
      targetPath: typeof body.targetPath === "string" ? body.targetPath : "",
      artifactIds: body.artifactIds,
      gatewayDataDir: store.gatewayDataDir,
      localFoldersService: service,
      deliverablesIndex: deps.deliverablesIndex,
    });
    return { statusCode: outcome.httpStatus, body: outcome.body as unknown as Record<string, unknown> };
  }

  // 14. 原子批量免上传直转（上限 10 份，全量预检 + 失败回滚零孤儿）
  const attachBatchMatch = pathname.match(/^\/office\/local-folders\/([^/]+)\/attach-batch$/);
  if (attachBatchMatch && method === "POST") {
    const { service } = requireLocalFolders(deps);
    const raw = await request.readBody(32 * 1024);
    const body = isPlainObject(raw) ? raw : {};
    const attachments = await service.attachBatchToTarget({
      folderId: decodeSegment(attachBatchMatch[1]!),
      relativePaths: body.relativePaths,
      targetScope: body.targetScope,
      botId: body.botId,
      groupId: body.groupId,
      taskBotService: deps.taskBotService,
      botGroupService: deps.botGroupService,
    });
    return { statusCode: 201, body: { ok: true, attachments } };
  }

  return undefined;
}
