import { HTML_MIME, isHtmlExt, SANDBOX_DOWNLOAD_HEADERS } from "./office-html.js";
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { ApprovalStore } from "../approval-store.js";
import type { BotGroupService } from "../botgroup/botgroup-service.js";
import { resolveTaskBotFileForDispatch, type TaskBotFileScope } from "../taskbot-files.js";
import type { TaskBotService } from "../taskbot-service.js";
import { TaskBotValidationError } from "../taskbot-types.js";
import { computeBufferVersionHash, type DeliverablesIndex } from "./deliverables-index.js";
import { compileOfficeDocument } from "./ooxml-generator.js";
import type { OfficeAuditEventType, OfficeAuditLog } from "./office-audit-log.js";
import {
  isPlainObject,
  normalizeProjectTags,
  OFFICE_INGEST_MAX_TEXT_BYTES,
  OfficeActionError,
  stripPathsForUser,
} from "./office-types.js";
import {
  PRECISION_EDIT_MAX_BODY_BYTES,
  preparePrecisionEdit,
  resolveImageEditCapability,
} from "./precision-edit-service.js";
import type { PreviewRenderEngine } from "./preview-render-engine.js";
import type { OfficeRevisionsService, RevisionResolution, RevisionSource } from "./revisions-service.js";

export interface OfficeSprint2RouteRequest {
  method: string;
  pathname: string;
  searchParams: URLSearchParams;
  headers?: {
    range?: string;
    ifNoneMatch?: string;
  };
  readBody: (maxBytes?: number) => Promise<unknown>;
}

export interface OfficeSprint2RouteResponse {
  statusCode: number;
  body: Record<string, unknown>;
  rawBody?: {
    data: Buffer;
    contentType: string;
    headers?: Record<string, string | number>;
  };
}

export interface OfficeSprint2RouteDeps {
  deliverablesIndex?: DeliverablesIndex;
  previewEngine?: PreviewRenderEngine;
  revisionsService?: OfficeRevisionsService;
  approvalStore?: ApprovalStore;
  auditLog?: OfficeAuditLog;
  taskBotService?: TaskBotService;
  botGroupService?: BotGroupService;
  isImageEditConfigured?: () => boolean;
  allowedFilesystemRoots?: string[];
  resolveAntigravityHomeDir?: (accountId?: string) => string | undefined;
  onApprovalResolved?: (input: {
    approvalId: string;
    sessionId: string;
    decision: "approved" | "rejected";
    note?: string;
  }) => Promise<void> | void;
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

const MAX_INGEST_BYTES = 20 * 1024 * 1024;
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
  "html",
  "htm",
]);

function mimeForDeliverableExt(ext: string): string {
  switch (ext.toLowerCase()) {
    case "docx":
      return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    case "doc":
      return "application/msword";
    case "xlsx":
      return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    case "xls":
      return "application/vnd.ms-excel";
    case "csv":
      return "text/csv; charset=utf-8";
    case "pptx":
      return "application/vnd.openxmlformats-officedocument.presentationml.presentation";
    case "ppt":
      return "application/vnd.ms-powerpoint";
    case "pdf":
      return "application/pdf";
    case "png":
      return "image/png";
    case "jpg":
    case "jpeg":
      return "image/jpeg";
    case "webp":
      return "image/webp";
    case "gif":
      return "image/gif";
    case "bmp":
      return "image/bmp";
    case "html":
    case "htm":
      return HTML_MIME;
    case "md":
      return "text/markdown; charset=utf-8";
    case "txt":
      return "text/plain; charset=utf-8";
    default:
      return "application/octet-stream";
  }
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

/**
 * Sprint 2 办公壳路由处理器（BE-3 成果库/流式预览/修订冲突 + BE-4 L3 审批防语音绕过/审计日志）。
 */
export async function handleOfficeSprint2Routes(
  request: OfficeSprint2RouteRequest,
  deps: OfficeSprint2RouteDeps,
): Promise<OfficeSprint2RouteResponse | undefined> {
  const { method, pathname, searchParams } = request;

  // 1. 零文件夹成果库分页列表与语义模糊搜索（支持 botId / sessionId / groupId / tag 精准过滤 + availableTags 聚合）
  if (pathname === "/office/deliverables" && method === "GET") {
    if (!deps.deliverablesIndex) {
      return { statusCode: 200, body: { ok: true, items: [], availableTags: [], total: 0, page: 1, pageSize: 20, hasMore: false } };
    }
    const botId = searchParams.get("botId")?.trim() || "";
    let sessionIds: string[] | undefined;
    if (botId) {
      sessionIds = [`taskbot:${botId}`];
      if (deps.taskBotService) {
        const threads = await deps.taskBotService.store.listChatThreads(botId).catch(() => []);
        for (const t of threads) {
          if (t.sessionId?.trim()) sessionIds.push(t.sessionId.trim());
        }
      }
    }
    const result = await deps.deliverablesIndex.listDeliverables({
      q: searchParams.get("q") ?? undefined,
      category: searchParams.get("category") ?? "all",
      tag: searchParams.get("tag")?.trim() || undefined,
      sessionId: searchParams.get("sessionId")?.trim() || undefined,
      ...(sessionIds ? { sessionIds } : {}),
      groupId: searchParams.get("groupId")?.trim() || undefined,
      starredOnly: searchParams.get("starredOnly") === "1" || searchParams.get("starredOnly") === "true",
      page: parseIntParam(searchParams.get("page"), 1),
      pageSize: parseIntParam(searchParams.get("pageSize"), 20),
    });
    return { statusCode: 200, body: { ok: true, ...result } };
  }

  // 1a. 成果轻量项目标签幂等更新（PATCH/PUT，单份 ≤5 个、单标签 1~20 字）
  const tagsMatch = pathname.match(/^\/office\/deliverables\/([^/]+)\/tags$/);
  if (tagsMatch && (method === "PATCH" || method === "PUT")) {
    if (!deps.deliverablesIndex) {
      throw new OfficeActionError({
        statusCode: 503,
        errorCode: "DELIVERABLES_UNAVAILABLE",
        userMessage: "成果库服务暂不可用。",
        retryable: true,
      });
    }
    const artifactId = decodeSegment(tagsMatch[1]!);
    const raw = await request.readBody(16 * 1024);
    const body = isPlainObject(raw) ? raw : {};
    const result = await deps.deliverablesIndex.setProjectTags(artifactId, body.projectTags);
    return { statusCode: 200, body: { ok: true, ...result } };
  }

  // 1b. 办公会话/群附件与定时汇报正文自动入库（兼容 contentBase64，新增 contentText ≤2MB 与 projectTags）
  if (pathname === "/office/deliverables/ingest" && method === "POST") {
    if (!deps.deliverablesIndex) {
      throw new OfficeActionError({
        statusCode: 503,
        errorCode: "DELIVERABLES_UNAVAILABLE",
        userMessage: "成果库服务暂不可用。",
        retryable: true,
      });
    }
    const raw = await request.readBody(30 * 1024 * 1024);
    const body = isPlainObject(raw) ? raw : {};
    const hasContentText = typeof body.contentText === "string" && body.contentText.length > 0;
    const rawOutputFormat = body.outputFormat;
    let outputFormat: "md" | "docx" | "xlsx" | "pptx" = "md";
    if (hasContentText && rawOutputFormat !== undefined && rawOutputFormat !== null && rawOutputFormat !== "") {
      if (rawOutputFormat === "md" || rawOutputFormat === "docx" || rawOutputFormat === "xlsx" || rawOutputFormat === "pptx") {
        outputFormat = rawOutputFormat;
      } else {
        throw new OfficeActionError({
          statusCode: 400,
          errorCode: "DELIVERABLE_UNSUPPORTED_TYPE",
          userMessage: "暂不支持该导出格式，请选择 Markdown、Word、Excel 或 PPT。",
          retryable: false,
        });
      }
    }
    const rawFileName = typeof body.fileName === "string" ? body.fileName.trim() : "";
    const fallbackTitle = typeof body.displayTitle === "string" && body.displayTitle.trim()
      ? body.displayTitle.trim().replace(/[\\/:*?"<>|\r\n]+/g, "_").slice(0, 60)
      : "简报归档";
    const candidateName = rawFileName || (hasContentText ? `${fallbackTitle}.${outputFormat}` : "");
    let safeBaseName = path.basename(candidateName.replace(/\\/g, "/")).replace(/[\r\n]/g, "").trim();
    let ext = path.extname(safeBaseName).replace(/^\./, "").toLowerCase();
    if (hasContentText && outputFormat !== "md" && safeBaseName) {
      const stem = safeBaseName.replace(/\.[^.]+$/, "") || fallbackTitle;
      safeBaseName = `${stem}.${outputFormat}`;
      ext = outputFormat;
    }
    if (!safeBaseName || !ext || !ALLOWED_INGEST_EXTS.has(ext)) {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "DELIVERABLE_UNSUPPORTED_TYPE",
        userMessage: "暂不支持该文件格式，请上传文档、表格、演示稿、PDF 或常见图片。",
        retryable: false,
      });
    }

    const projectTags = body.projectTags !== undefined ? normalizeProjectTags(body.projectTags) : undefined;
    let buffer: Buffer;
    let formatNote: string | undefined;
    if (hasContentText) {
      const contentText = body.contentText as string;
      const textBytes = Buffer.byteLength(contentText, "utf8");
      if (textBytes <= 0 || textBytes > OFFICE_INGEST_MAX_TEXT_BYTES) {
        throw new OfficeActionError({
          statusCode: textBytes <= 0 ? 400 : 413,
          errorCode: textBytes <= 0 ? "DELIVERABLE_EMPTY_FILE" : "DELIVERABLE_TOO_LARGE",
          userMessage: textBytes <= 0 ? "归档文本内容为空。" : "文本归档超出 2 MB 上限。",
          retryable: false,
        });
      }
      if (outputFormat !== "md") {
        const displayTitle = typeof body.displayTitle === "string" && body.displayTitle.trim()
          ? body.displayTitle.trim()
          : safeBaseName.replace(/\.[^.]+$/, "");
        const compiled = await compileOfficeDocument(outputFormat, displayTitle, contentText);
        buffer = compiled.buffer;
        formatNote = compiled.formatNote;
      } else {
        buffer = Buffer.from(contentText, "utf8");
      }
    } else {
      const contentBase64 = typeof body.contentBase64 === "string" ? body.contentBase64.trim() : "";
      if (!contentBase64) {
        throw new OfficeActionError({
          statusCode: 400,
          errorCode: "DELIVERABLE_EMPTY_FILE",
          userMessage: "上传文件内容为空，请重新选择文件。",
          retryable: false,
        });
      }
      buffer = Buffer.from(contentBase64, "base64");
      if (buffer.byteLength <= 0 || buffer.byteLength > MAX_INGEST_BYTES) {
        throw new OfficeActionError({
          statusCode: buffer.byteLength <= 0 ? 400 : 413,
          errorCode: buffer.byteLength <= 0 ? "DELIVERABLE_EMPTY_FILE" : "DELIVERABLE_TOO_LARGE",
          userMessage: buffer.byteLength <= 0 ? "上传文件内容为空。" : "单个文件超出 20 MB 直传上限，请使用分片上传。",
          retryable: false,
        });
      }
    }

    const isScheduleArchive = Boolean(
      (typeof body.sourceScheduleId === "string" && body.sourceScheduleId.trim())
      || (typeof body.sourceRunId === "string" && body.sourceRunId.trim()),
    );
    const defaultOriginLabel = isScheduleArchive ? "定时汇报归档" : "用户上传";
    const sourceSessionId = typeof body.sessionId === "string" && body.sessionId.trim()
      ? body.sessionId.trim().slice(0, 128)
      : isScheduleArchive
        ? `schedule:${String(body.sourceScheduleId ?? "briefing").trim().slice(0, 80)}`
        : "office-upload";
    const sourceGroupId = typeof body.groupId === "string" && body.groupId.trim()
      ? body.groupId.trim().slice(0, 128)
      : undefined;
    const versionHash = computeBufferVersionHash(buffer);

    // 同会话同文件名同哈希幂等复用既有记录，避免重复直传建出冗余版本组与重复标签。
    const existing = await deps.deliverablesIndex.findExistingByHash(versionHash, {
      sourceSessionId,
      fileName: safeBaseName,
    });
    if (
      existing
      && existing.sourceSessionId === sourceSessionId
      && (existing.sourceGroupId ?? "") === (sourceGroupId ?? "")
    ) {
      const existingRec = await deps.deliverablesIndex.getInternalRecord(existing.artifactId);
      if (existingRec && existingRec.fileName === safeBaseName) {
        return {
          statusCode: 200,
          body: { ok: true, item: existing, reused: true, ...(formatNote ? { formatNote } : {}) },
        };
      }
    }

    await fs.mkdir(deps.deliverablesIndex.filesDir, { recursive: true });
    const storedPath = path.join(deps.deliverablesIndex.filesDir, `ing_${randomBytes(8).toString("hex")}.${ext}`);
    await fs.writeFile(storedPath, buffer, { mode: 0o600 });

    const snippetPreview =
      !isHtmlExt(ext) && typeof body.snippetPreview === "string" && body.snippetPreview.trim()
        ? body.snippetPreview.trim()
        : (ext === "txt" || ext === "md" || ext === "csv")
          ? buffer.toString("utf8").replace(/\s+/g, " ").trim().slice(0, 200)
          : `${safeBaseName}（${Math.max(1, Math.round(buffer.byteLength / 1024))} KB）`;

    const item = await deps.deliverablesIndex.registerArtifact({
      displayTitle: typeof body.displayTitle === "string" && body.displayTitle.trim() ? body.displayTitle.trim() : safeBaseName,
      fileName: safeBaseName,
      storageFilePath: storedPath,
      sizeBytes: buffer.byteLength,
      versionHash,
      snippetPreview,
      taskPromptSnippet: typeof body.taskPromptSnippet === "string" ? body.taskPromptSnippet : undefined,
      sourceSessionId,
      sourceGroupId,
      sourceBotName: typeof body.sourceBotName === "string" && body.sourceBotName.trim()
        ? body.sourceBotName.trim().slice(0, 64)
        : isScheduleArchive
          ? "定时汇报"
          : "本地上传",
      originLabel: typeof body.originLabel === "string" && body.originLabel.trim()
        ? body.originLabel.trim().slice(0, 40)
        : defaultOriginLabel,
      ...(projectTags !== undefined ? { projectTags } : {}),
      upstreamArtifactId: typeof body.upstreamArtifactId === "string" && body.upstreamArtifactId.trim() ? body.upstreamArtifactId.trim() : undefined,
    });
    return { statusCode: 201, body: { ok: true, item, reused: false, ...(formatNote ? { formatNote } : {}) } };
  }

  // 1b-2. 从数字员工隔离目录按需幂等导入至成果库（复用 taskbot-files 防穿越校验，秒开高清预览）
  if (pathname === "/office/deliverables/import-taskbot-file" && method === "POST") {
    if (!deps.deliverablesIndex || !deps.taskBotService) {
      throw new OfficeActionError({
        statusCode: 503,
        errorCode: "DELIVERABLES_UNAVAILABLE",
        userMessage: "成果库或数字员工服务暂不可用。",
        retryable: true,
      });
    }
    const raw = await request.readBody(32 * 1024);
    const body = isPlainObject(raw) ? raw : {};
    const botId = typeof body.botId === "string" ? body.botId.trim() : "";
    const relativePath = typeof body.relativePath === "string" ? body.relativePath.trim() : "";
    const rawScope = typeof body.scope === "string" ? body.scope.trim().toLowerCase() : "workspace";
    const displayName = typeof body.displayName === "string" && body.displayName.trim()
      ? stripPathsForUser(body.displayName.trim()).slice(0, 120)
      : undefined;

    if (!botId || !relativePath) {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "INVALID_IMPORT_REQUEST",
        userMessage: "缺少数字员工或文件路径信息。",
        retryable: false,
      });
    }
    if (rawScope !== "workspace" && rawScope !== "home") {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "INVALID_FILE_SCOPE",
        userMessage: "文件作用域仅支持工作区或个人目录。",
        retryable: false,
      });
    }
    const scope: TaskBotFileScope = rawScope;

    const bot = await deps.taskBotService.store.getBot(botId).catch(() => undefined);
    if (!bot) {
      throw new OfficeActionError({
        statusCode: 404,
        errorCode: "TASKBOT_NOT_FOUND",
        userMessage: "未找到对应的数字员工。",
        retryable: false,
      });
    }

    const botDir = path.resolve(deps.taskBotService.store.botDir(bot.id));
    const outputsDir = path.resolve(deps.taskBotService.store.outputsDir(bot.id));
    const allowedRoots = deps.allowedFilesystemRoots?.length
      ? [...new Set([...deps.allowedFilesystemRoots, botDir, outputsDir])]
      : [botDir, outputsDir];

    let resolvedFile;
    try {
      resolvedFile = await resolveTaskBotFileForDispatch({
        resolveAntigravityHomeDir: deps.resolveAntigravityHomeDir,
        service: deps.taskBotService,
        botId: bot.id,
        scope,
        relativePath,
        allowedFilesystemRoots: allowedRoots,
      });
    } catch (error) {
      if (error instanceof TaskBotValidationError) {
        throw new OfficeActionError({
          statusCode: error.statusCode,
          errorCode: error.code.toUpperCase(),
          userMessage: stripPathsForUser(error.message),
          retryable: false,
        });
      }
      throw new OfficeActionError({
        statusCode: 403,
        errorCode: "TASKBOT_FILE_ACCESS_DENIED",
        userMessage: "无法访问该文件，请确认文件位于数字员工目录内。",
        retryable: false,
      });
    }

    const safeBaseName = path.basename(resolvedFile.displayName || resolvedFile.absolutePath).replace(/[\r\n]/g, "").trim();
    const ext = path.extname(safeBaseName).replace(/^\./, "").toLowerCase();
    if (!safeBaseName || !ext || !ALLOWED_INGEST_EXTS.has(ext)) {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "DELIVERABLE_UNSUPPORTED_TYPE",
        userMessage: "暂不支持在线预览该文件格式。",
        retryable: false,
      });
    }

    const stat = await fs.stat(resolvedFile.absolutePath).catch(() => undefined);
    if (!stat || !stat.isFile() || stat.size <= 0) {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "DELIVERABLE_EMPTY_FILE",
        userMessage: "目标文件为空或不可读取。",
        retryable: false,
      });
    }
    if (stat.size > MAX_INGEST_BYTES) {
      throw new OfficeActionError({
        statusCode: 413,
        errorCode: "DELIVERABLE_TOO_LARGE",
        userMessage: "单个文件超出 20 MB 在线预览上限，请直接下载查看。",
        retryable: false,
      });
    }

    const buffer = await fs.readFile(resolvedFile.absolutePath);
    const versionHash = computeBufferVersionHash(buffer);
    const sourceSessionId = `taskbot:${bot.id}`;
    const existing = await deps.deliverablesIndex.findExistingByHash(versionHash, {
      sourceSessionId,
      fileName: safeBaseName,
    });
    if (existing) {
      return { statusCode: 200, body: { ok: true, item: existing, reused: true } };
    }

    await fs.mkdir(deps.deliverablesIndex.filesDir, { recursive: true });
    const storedPath = path.join(deps.deliverablesIndex.filesDir, `tb_${randomBytes(8).toString("hex")}.${ext}`);
    await fs.writeFile(storedPath, buffer, { mode: 0o600 });
    const snippetPreview = (ext === "txt" || ext === "md" || ext === "csv")
      ? buffer.toString("utf8").replace(/\s+/g, " ").trim().slice(0, 200)
      : `${displayName || safeBaseName}（${Math.max(1, Math.round(buffer.byteLength / 1024))} KB）`;

    const resolvedBotName = bot.name.trim().slice(0, 64) || "数字员工";
    const item = await deps.deliverablesIndex.registerArtifact({
      displayTitle: displayName || safeBaseName,
      fileName: safeBaseName,
      storageFilePath: storedPath,
      sizeBytes: buffer.byteLength,
      versionHash,
      snippetPreview,
      sourceSessionId,
      sourceBotName: resolvedBotName,
      originLabel: resolvedBotName,
    });
    return { statusCode: 201, body: { ok: true, item, reused: false } };
  }

  // 1c. 原件鉴权下载（支持 HTTP Range 206 与 ETag/304，零磁盘路径泄露）
  const downloadMatch = pathname.match(/^\/office\/deliverables\/([^/]+)\/download$/);
  if (downloadMatch && method === "GET") {
    if (!deps.deliverablesIndex) {
      throw new OfficeActionError({
        statusCode: 503,
        errorCode: "DELIVERABLES_UNAVAILABLE",
        userMessage: "成果库服务暂不可用。",
        retryable: true,
      });
    }
    const rec = await deps.deliverablesIndex.getInternalRecord(decodeSegment(downloadMatch[1]!));
    if (!rec) {
      throw new OfficeActionError({
        statusCode: 404,
        errorCode: "DELIVERABLE_NOT_FOUND",
        userMessage: "未找到对应的成果文件。",
        retryable: false,
      });
    }
    const stat = await fs.stat(rec.storageFilePath).catch(() => undefined);
    if (!stat || !stat.isFile()) {
      throw new OfficeActionError({
        statusCode: 404,
        errorCode: "DELIVERABLE_FILE_MISSING",
        userMessage: "文件原件已不在当前存储位置。",
        retryable: false,
      });
    }
    const etag = `"dl-${rec.versionHash}"`;
    const contentType = mimeForDeliverableExt(rec.ext);
    const baseHeaders: Record<string, string | number> = {
      ETag: etag,
      "Accept-Ranges": "bytes",
      "Content-Disposition": buildSafeContentDisposition(rec.fileName),
      ...(isHtmlExt(rec.ext) && SANDBOX_DOWNLOAD_HEADERS),
      "Cache-Control": "private, no-store",
    };
    if (request.headers?.ifNoneMatch && request.headers.ifNoneMatch === etag) {
      return { statusCode: 304, body: {}, rawBody: { data: Buffer.alloc(0), contentType, headers: baseHeaders } };
    }
    const range = parseByteRange(request.headers?.range, stat.size);
    if (range) {
      const length = range.end - range.start + 1;
      const handle = await fs.open(rec.storageFilePath, "r");
      try {
        const buffer = Buffer.allocUnsafe(length);
        await handle.read(buffer, 0, length, range.start);
        return {
          statusCode: 206,
          body: {},
          rawBody: {
            data: buffer,
            contentType,
            headers: {
              ...baseHeaders,
              "Content-Range": `bytes ${range.start}-${range.end}/${stat.size}`,
            },
          },
        };
      } finally {
        await handle.close();
      }
    }
    const data = await fs.readFile(rec.storageFilePath);
    return { statusCode: 200, body: {}, rawBody: { data, contentType, headers: baseHeaders } };
  }

  // 2. 版本折叠历史展开
  const versionsMatch = pathname.match(/^\/office\/deliverables\/([^/]+)\/versions$/);
  if (versionsMatch && method === "GET") {
    if (!deps.deliverablesIndex) {
      return { statusCode: 200, body: { ok: true, versions: [] } };
    }
    const groupId = decodeSegment(versionsMatch[1]!);
    const versions = await deps.deliverablesIndex.listVersions(groupId);
    return { statusCode: 200, body: { ok: true, versions } };
  }

  // 3. 星标切换
  const starMatch = pathname.match(/^\/office\/deliverables\/([^/]+)\/star$/);
  if (starMatch && (method === "PATCH" || method === "PUT" || method === "POST")) {
    if (!deps.deliverablesIndex) {
      throw new OfficeActionError({
        statusCode: 503,
        errorCode: "DELIVERABLES_UNAVAILABLE",
        userMessage: "成果库服务暂不可用。",
        retryable: true,
      });
    }
    const artifactId = decodeSegment(starMatch[1]!);
    const raw = await request.readBody(4 * 1024);
    const isStarred = isPlainObject(raw) && raw.isStarred === true;
    const item = await deps.deliverablesIndex.setStarred(artifactId, isStarred);
    return { statusCode: 200, body: { ok: true, item } };
  }

  // 4. 预览 manifest
  const manifestMatch = pathname.match(/^\/office\/deliverables\/([^/]+)\/preview\/manifest$/);
  if (manifestMatch && method === "GET") {
    if (!deps.deliverablesIndex || !deps.previewEngine) {
      throw new OfficeActionError({
        statusCode: 503,
        errorCode: "PREVIEW_ENGINE_UNAVAILABLE",
        userMessage: "预览引擎暂不可用。",
        retryable: true,
      });
    }
    const rec = await deps.deliverablesIndex.getInternalRecord(decodeSegment(manifestMatch[1]!));
    if (!rec) {
      throw new OfficeActionError({
        statusCode: 404,
        errorCode: "DELIVERABLE_NOT_FOUND",
        userMessage: "未找到对应的成果文件。",
        retryable: false,
      });
    }
    const manifest = await deps.previewEngine.getManifest(rec);
    return { statusCode: 200, body: { ok: true, ...manifest } };
  }

  // 4b. PPTX 指定页可点击元素热区（按需提取 + 8 份 LRU + 磁盘轻 JSON 缓存）
  const pptElementsMatch = pathname.match(/^\/office\/deliverables\/([^/]+)\/preview\/ppt-elements$/);
  if (pptElementsMatch && method === "GET") {
    if (!deps.deliverablesIndex || !deps.previewEngine) {
      throw new OfficeActionError({
        statusCode: 503,
        errorCode: "PREVIEW_ENGINE_UNAVAILABLE",
        userMessage: "预览引擎暂不可用。",
        retryable: true,
      });
    }
    const rec = await deps.deliverablesIndex.getInternalRecord(decodeSegment(pptElementsMatch[1]!));
    if (!rec) {
      throw new OfficeActionError({
        statusCode: 404,
        errorCode: "DELIVERABLE_NOT_FOUND",
        userMessage: "未找到对应的成果文件。",
        retryable: false,
      });
    }
    const pageNo = Math.max(1, parseIntParam(searchParams.get("page"), 1));
    const result = await deps.previewEngine.getPptSlideElements(rec, pageNo);
    return { statusCode: 200, body: result as unknown as Record<string, unknown> };
  }

  // 4c. 精准微调能力探测（诚实报告是否接入专用局部修图能力）
  const editCapsMatch = pathname.match(/^\/office\/deliverables\/([^/]+)\/edit-capabilities$/);
  if (editCapsMatch && method === "GET") {
    if (!deps.deliverablesIndex) {
      throw new OfficeActionError({
        statusCode: 503,
        errorCode: "DELIVERABLES_UNAVAILABLE",
        userMessage: "成果库服务暂不可用。",
        retryable: true,
      });
    }
    const rec = await deps.deliverablesIndex.getInternalRecord(decodeSegment(editCapsMatch[1]!));
    if (!rec) {
      throw new OfficeActionError({
        statusCode: 404,
        errorCode: "DELIVERABLE_NOT_FOUND",
        userMessage: "未找到对应的成果文件。",
        retryable: false,
      });
    }
    const cap = resolveImageEditCapability(deps.isImageEditConfigured);
    const supportsElementHotspots = rec.category === "ppt" && rec.ext.toLowerCase() === "pptx";
    return {
      statusCode: 200,
      body: {
        ok: true,
        artifactId: rec.artifactId,
        category: rec.category,
        imageEditConfigured: cap.imageEditConfigured,
        imageEditMode: cap.imageEditMode,
        supportsElementHotspots,
        fallbackMode: supportsElementHotspots ? "element_and_box" : "region_box",
      },
    };
  }

  // 4d. 精准微调多点标号打包准备（16 MB 上限兼容 8 张 Base64 PNG 蒙版）
  const precisionPrepareMatch = pathname.match(/^\/office\/deliverables\/([^/]+)\/precision-edit\/prepare$/);
  if (precisionPrepareMatch && method === "POST") {
    if (!deps.deliverablesIndex) {
      throw new OfficeActionError({
        statusCode: 503,
        errorCode: "DELIVERABLES_UNAVAILABLE",
        userMessage: "成果库服务暂不可用。",
        retryable: true,
      });
    }
    const artifactId = decodeSegment(precisionPrepareMatch[1]!);
    const raw = await request.readBody(PRECISION_EDIT_MAX_BODY_BYTES);
    const body = isPlainObject(raw) ? raw : {};
    const result = await preparePrecisionEdit({
      deliverablesIndex: deps.deliverablesIndex,
      artifactId,
      body,
      taskBotService: deps.taskBotService,
      botGroupService: deps.botGroupService,
      isImageEditConfigured: deps.isImageEditConfigured,
    });
    return { statusCode: 201, body: result as unknown as Record<string, unknown> };
  }

  // 5. 透明文本划选层
  const textLayerMatch = pathname.match(/^\/office\/deliverables\/([^/]+)\/preview\/page\/(\d+)\/text-layer$/);
  if (textLayerMatch && method === "GET") {
    if (!deps.deliverablesIndex || !deps.previewEngine) {
      throw new OfficeActionError({
        statusCode: 503,
        errorCode: "PREVIEW_ENGINE_UNAVAILABLE",
        userMessage: "预览引擎暂不可用。",
        retryable: true,
      });
    }
    const rec = await deps.deliverablesIndex.getInternalRecord(decodeSegment(textLayerMatch[1]!));
    if (!rec) {
      throw new OfficeActionError({
        statusCode: 404,
        errorCode: "DELIVERABLE_NOT_FOUND",
        userMessage: "未找到对应的成果文件。",
        retryable: false,
      });
    }
    const pageNo = Math.max(1, Number.parseInt(textLayerMatch[2]!, 10));
    const layer = await deps.previewEngine.getTextLayer(rec, pageNo);
    return { statusCode: 200, body: { ok: true, ...layer } };
  }

  // 6. 按页 WebP 预览图（私有强缓存 + ETag/304）
  const pageImgMatch = pathname.match(/^\/office\/deliverables\/([^/]+)\/preview\/page\/(\d+)$/);
  if (pageImgMatch && method === "GET") {
    if (!deps.deliverablesIndex || !deps.previewEngine) {
      throw new OfficeActionError({
        statusCode: 503,
        errorCode: "PREVIEW_ENGINE_UNAVAILABLE",
        userMessage: "预览引擎暂不可用。",
        retryable: true,
      });
    }
    const rec = await deps.deliverablesIndex.getInternalRecord(decodeSegment(pageImgMatch[1]!));
    if (!rec) {
      throw new OfficeActionError({
        statusCode: 404,
        errorCode: "DELIVERABLE_NOT_FOUND",
        userMessage: "未找到对应的成果文件。",
        retryable: false,
      });
    }
    const pageNo = Math.max(1, Number.parseInt(pageImgMatch[2]!, 10));
    const tier = searchParams.get("tier") === "thumb" ? "thumb" : "hd";
    const img = await deps.previewEngine.getPageImageBinary(rec, pageNo, tier);
    if (request.headers?.ifNoneMatch && request.headers.ifNoneMatch === img.etag) {
      return {
        statusCode: 304,
        body: {},
        rawBody: {
          data: Buffer.alloc(0),
          contentType: img.contentType,
          headers: {
            ETag: img.etag,
            "Cache-Control": "private, max-age=2592000, immutable",
          },
        },
      };
    }
    return {
      statusCode: 200,
      body: {},
      rawBody: {
        data: img.data,
        contentType: img.contentType,
        headers: {
          ETag: img.etag,
          "Cache-Control": "private, max-age=2592000, immutable",
        },
      },
    };
  }

  // 7. Excel 100×50 窗口切片（含 v/f 双字段 + 末尾口径审计页）
  const excelMatch = pathname.match(/^\/office\/deliverables\/([^/]+)\/preview\/excel$/);
  if (excelMatch && method === "GET") {
    if (!deps.deliverablesIndex || !deps.previewEngine) {
      throw new OfficeActionError({
        statusCode: 503,
        errorCode: "PREVIEW_ENGINE_UNAVAILABLE",
        userMessage: "表格预览引擎暂不可用。",
        retryable: true,
      });
    }
    const rec = await deps.deliverablesIndex.getInternalRecord(decodeSegment(excelMatch[1]!));
    if (!rec) {
      throw new OfficeActionError({
        statusCode: 404,
        errorCode: "DELIVERABLE_NOT_FOUND",
        userMessage: "未找到对应的表格文件。",
        retryable: false,
      });
    }
    const slice = await deps.previewEngine.getExcelSlice(rec, {
      sheet: searchParams.get("sheet") ?? undefined,
      rowStart: parseIntParam(searchParams.get("rowStart"), 0),
      rowCount: parseIntParam(searchParams.get("rowCount"), 100),
      colStart: parseIntParam(searchParams.get("colStart"), 0),
      colCount: parseIntParam(searchParams.get("colCount"), 50),
    });
    return { statusCode: 200, body: { ok: true, ...slice } };
  }

  // 8. 图片 / PDF Range 206 二进制拉取
  const imageMatch = pathname.match(/^\/office\/deliverables\/([^/]+)\/preview\/image$/);
  if (imageMatch && method === "GET") {
    if (!deps.deliverablesIndex || !deps.previewEngine) {
      throw new OfficeActionError({
        statusCode: 503,
        errorCode: "PREVIEW_ENGINE_UNAVAILABLE",
        userMessage: "预览引擎暂不可用。",
        retryable: true,
      });
    }
    const rec = await deps.deliverablesIndex.getInternalRecord(decodeSegment(imageMatch[1]!));
    if (!rec) {
      throw new OfficeActionError({
        statusCode: 404,
        errorCode: "DELIVERABLE_NOT_FOUND",
        userMessage: "未找到对应的文件。",
        retryable: false,
      });
    }
    const tier = searchParams.get("tier") ?? "preview";
    const resp = await deps.previewEngine.getBinaryWithRange(rec, {
      rangeHeader: request.headers?.range,
      ifNoneMatch: request.headers?.ifNoneMatch,
      tier,
    });
    return {
      statusCode: resp.statusCode,
      body: {},
      rawBody: {
        data: resp.data,
        contentType: resp.contentType,
        headers: resp.headers,
      },
    };
  }

  // 9. 远程编辑修订 init（冲突直接返回 409 VERSION_CONFLICT）
  const revInitMatch = pathname.match(/^\/office\/deliverables\/([^/]+)\/revisions\/init$/);
  if (revInitMatch && method === "POST") {
    if (!deps.revisionsService) {
      throw new OfficeActionError({
        statusCode: 503,
        errorCode: "REVISIONS_UNAVAILABLE",
        userMessage: "修订同步服务暂不可用。",
        retryable: true,
      });
    }
    const raw = await request.readBody(32 * 1024);
    const body = isPlainObject(raw) ? raw : {};
    const source: RevisionSource = body.source === "local_wps_watch" ? "local_wps_watch" : "manual_reupload";
    const result = await deps.revisionsService.initRevision({
      artifactId: decodeSegment(revInitMatch[1]!),
      baseVersionHash: typeof body.baseVersionHash === "string" ? body.baseVersionHash.trim() : "",
      sizeBytes: typeof body.sizeBytes === "number" ? body.sizeBytes : 0,
      fileName: typeof body.fileName === "string" ? body.fileName : "",
      source,
      allowConflictStaging: body.allowConflictStaging === true,
    });
    if (result.conflict) {
      return { statusCode: 409, body: result.body };
    }
    return {
      statusCode: 201,
      body: {
        ok: true,
        uploadId: result.uploadId,
        chunkSizeBytes: result.chunkSizeBytes,
        totalChunks: result.totalChunks,
        expiresAt: result.expiresAt,
      },
    };
  }

  // 10. 远程编辑分片上传（base64 JSON 兼容 Relay E2EE RPC）
  const revChunkMatch = pathname.match(/^\/office\/deliverables\/([^/]+)\/revisions\/([^/]+)\/chunks\/(\d+)$/);
  if (revChunkMatch && (method === "PUT" || method === "POST")) {
    if (!deps.revisionsService) {
      throw new OfficeActionError({
        statusCode: 503,
        errorCode: "REVISIONS_UNAVAILABLE",
        userMessage: "修订同步服务暂不可用。",
        retryable: true,
      });
    }
    const uploadId = decodeSegment(revChunkMatch[2]!);
    const chunkIndex = Number.parseInt(revChunkMatch[3]!, 10);
    const raw = await request.readBody(4 * 1024 * 1024);
    const dataBase64 = isPlainObject(raw) && typeof raw.dataBase64 === "string" ? raw.dataBase64 : "";
    if (!dataBase64) {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "REVISION_CHUNK_EMPTY",
        userMessage: "上传分片内容为空。",
        retryable: false,
      });
    }
    const uploaded = await deps.revisionsService.uploadChunk(uploadId, chunkIndex, Buffer.from(dataBase64, "base64"));
    return { statusCode: 200, body: { ...uploaded } };
  }

  // 11. 远程编辑修订完成（兼容 /revisions/complete 与 /revisions/:uploadId/complete）
  const revCompleteMatch =
    pathname.match(/^\/office\/deliverables\/([^/]+)\/revisions\/complete$/)
    ?? pathname.match(/^\/office\/deliverables\/([^/]+)\/revisions\/([^/]+)\/complete$/);
  if (revCompleteMatch && method === "POST") {
    if (!deps.revisionsService) {
      throw new OfficeActionError({
        statusCode: 503,
        errorCode: "REVISIONS_UNAVAILABLE",
        userMessage: "修订同步服务暂不可用。",
        retryable: true,
      });
    }
    const raw = await request.readBody(32 * 1024);
    const body = isPlainObject(raw) ? raw : {};
    const uploadId = revCompleteMatch[2]
      ? decodeSegment(revCompleteMatch[2])
      : typeof body.uploadId === "string"
        ? body.uploadId.trim()
        : "";
    const resolution: RevisionResolution | undefined =
      body.resolution === "overwrite_new_version" || body.resolution === "save_as_new_artifact"
        ? body.resolution
        : undefined;
    const result = await deps.revisionsService.completeRevision({
      uploadId,
      resolution,
      displayTitle: typeof body.displayTitle === "string" ? body.displayTitle : undefined,
    });
    if (result.conflict) {
      return { statusCode: 409, body: result.body };
    }
    return {
      statusCode: 200,
      body: {
        ok: true,
        deliverable: result.deliverable,
        resolution: result.resolution,
      },
    };
  }

  // 12. 办公壳 L3 待审批列表（confirmChallenge 仅通过本用户态接口下发，绝不进 Agent Prompt/语音上下文）
  if (pathname === "/office/approvals" && method === "GET") {
    if (!deps.approvalStore) {
      return { statusCode: 200, body: { ok: true, approvals: [] } };
    }
    const pending = deps.approvalStore.listPendingApprovals({ riskLevel: "L3" });
    return {
      statusCode: 200,
      body: {
        ok: true,
        approvals: pending.map((a) => ({
          approvalId: a.id,
          sessionId: a.sessionId,
          riskLevel: a.riskLevel ?? "L3",
          status: a.status,
          businessActionTitle: stripPathsForUser(a.businessActionTitle ?? a.summary),
          targetSummary: stripPathsForUser(a.targetSummary ?? a.reason),
          ...(a.triggerSnapshot ? { triggerSnapshot: stripPathsForUser(a.triggerSnapshot) } : {}),
          createdAt: a.createdAt,
          ...(a.expiresAt ? { expiresAt: a.expiresAt } : {}),
          ...(a.confirmChallenge ? { confirmChallenge: a.confirmChallenge } : {}),
        })),
      },
    };
  }

  // 13. L3 高危审批提交（防语音绕过 + 一次性 challenge + 审计日志 + 驳回回灌会话）
  const decisionMatch = pathname.match(/^\/office\/approvals\/([^/]+)\/decision$/);
  if (decisionMatch && method === "POST") {
    if (!deps.approvalStore) {
      throw new OfficeActionError({
        statusCode: 503,
        errorCode: "APPROVAL_SERVICE_UNAVAILABLE",
        userMessage: "审批服务暂不可用。",
        retryable: true,
      });
    }
    const approvalId = decodeSegment(decisionMatch[1]!);
    const raw = await request.readBody(16 * 1024);
    const body = isPlainObject(raw) ? raw : {};
    const decision = body.decision;
    if (decision !== "approved" && decision !== "rejected") {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "INVALID_APPROVAL_DECISION",
        userMessage: "请选择同意或驳回。",
        retryable: false,
      });
    }
    const note = typeof body.note === "string" ? body.note.trim().slice(0, 1000) : undefined;
    const interactionOrigin = typeof body.interactionOrigin === "string" ? body.interactionOrigin.trim() : "";
    const confirmChallenge = typeof body.confirmChallenge === "string" ? body.confirmChallenge : undefined;

    const result = deps.approvalStore.decideL3Approval({
      approvalId,
      decision,
      note,
      confirmChallenge,
      interactionOrigin,
    });

    if (!result.ok) {
      const eventType: OfficeAuditEventType =
        result.errorCode === "VOICE_APPROVAL_BLOCKED"
          ? "approval_blocked_voice"
          : result.errorCode === "APPROVAL_EXPIRED"
            ? "approval_expired"
            : "approval_blocked_challenge";
      await deps.auditLog?.append({
        eventType,
        approvalId,
        sessionId: result.approval?.sessionId,
        riskLevel: "L3",
        decision: result.errorCode === "APPROVAL_EXPIRED" ? "expired" : "blocked",
        interactionOrigin: interactionOrigin || "unknown",
        businessActionTitle: result.approval?.businessActionTitle ?? result.approval?.summary,
        targetSummary: result.approval?.targetSummary ?? result.approval?.reason,
        reason: result.errorCode,
      });
      return {
        statusCode: result.statusCode,
        body: {
          ok: false,
          errorCode: result.errorCode,
          userMessage: result.userMessage,
          retryable: false,
        },
      };
    }

    const approvedOrRejected = result.approval;
    await deps.auditLog?.append({
      eventType: decision === "approved" ? "approval_approved" : "approval_rejected",
      approvalId: approvedOrRejected.id,
      sessionId: approvedOrRejected.sessionId,
      riskLevel: approvedOrRejected.riskLevel ?? "L3",
      decision,
      interactionOrigin,
      businessActionTitle: approvedOrRejected.businessActionTitle ?? approvedOrRejected.summary,
      targetSummary: approvedOrRejected.targetSummary ?? approvedOrRejected.reason,
      ...(note ? { note } : {}),
    });

    if (deps.onApprovalResolved) {
      await deps.onApprovalResolved({
        approvalId: approvedOrRejected.id,
        sessionId: approvedOrRejected.sessionId,
        decision,
        note,
      });
    }

    return {
      statusCode: 200,
      body: {
        ok: true,
        approval: {
          approvalId: approvedOrRejected.id,
          sessionId: approvedOrRejected.sessionId,
          riskLevel: approvedOrRejected.riskLevel ?? "L3",
          status: approvedOrRejected.status,
          resolvedAt: approvedOrRejected.resolvedAt,
          ...(approvedOrRejected.decisionNote ? { note: stripPathsForUser(approvedOrRejected.decisionNote) } : {}),
        },
      },
    };
  }

  // 14. 审计日志分页只读接口
  if (pathname === "/office/audit-logs" && method === "GET") {
    if (!deps.auditLog) {
      return { statusCode: 200, body: { ok: true, items: [], total: 0, page: 1, pageSize: 20, hasMore: false } };
    }
    const eventTypeRaw = searchParams.get("eventType")?.trim() as OfficeAuditEventType | undefined;
    const page = await deps.auditLog.listEntries({
      page: parseIntParam(searchParams.get("page"), 1),
      pageSize: parseIntParam(searchParams.get("pageSize"), 20),
      eventType: eventTypeRaw || undefined,
    });
    return { statusCode: 200, body: { ok: true, ...page } };
  }

  return undefined;
}
