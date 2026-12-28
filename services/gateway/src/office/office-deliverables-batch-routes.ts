import { SANDBOX_DOWNLOAD_HEADERS } from "./office-html.js";
import path from "node:path";
import type { DeliverablesIndex } from "./deliverables-index.js";
import type { OfficeDeliverablesZipService } from "./office-deliverables-zip-service.js";
import type { OfficeRouteRequest, OfficeRouteResponse } from "./office-routes.js";
import { isPlainObject, OfficeActionError } from "./office-types.js";

export interface OfficeDeliverablesBatchRouteDeps {
  deliverablesIndex?: DeliverablesIndex;
  deliverablesZipService?: OfficeDeliverablesZipService;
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

function buildSafeContentDisposition(fileName: string): string {
  const clean = path.basename(fileName).replace(/[\r\n"\\]/g, "_").slice(0, 180) || "archive.zip";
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
 * 成果多选两段式打包 ZIP 下载路由（独立拆分，严禁继续膨胀 1,132 行的 office-sprint2-routes.ts）。
 */
export async function handleOfficeDeliverablesBatchRoutes(
  request: OfficeRouteRequest,
  deps: OfficeDeliverablesBatchRouteDeps,
): Promise<OfficeRouteResponse | undefined> {
  const { method, pathname } = request;
  if (pathname !== "/office/deliverables/zip/prepare" && !pathname.startsWith("/office/deliverables/zip/")) {
    return undefined;
  }
  if (!deps.deliverablesZipService) {
    throw new OfficeActionError({
      statusCode: 503,
      errorCode: "ZIP_SERVICE_UNAVAILABLE",
      userMessage: "打包下载服务暂不可用。",
      retryable: true,
    });
  }

  if (pathname === "/office/deliverables/zip/prepare" && method === "POST") {
    const raw = await request.readBody(32 * 1024);
    const body = isPlainObject(raw) ? raw : {};
    const result = await deps.deliverablesZipService.prepareZip({
      artifactIds: body.artifactIds,
      archiveName: body.archiveName,
      deliverablesIndex: deps.deliverablesIndex,
    });
    return { statusCode: 201, body: { ok: true, ...result } };
  }

  const downloadMatch = pathname.match(/^\/office\/deliverables\/zip\/([^/]+)$/);
  if (downloadMatch && method === "GET") {
    const exportId = decodeSegment(downloadMatch[1]!);
    const rec = await deps.deliverablesZipService.getExportMeta(exportId);
    const range = parseByteRange(request.headers?.range, rec.totalBytes);
    const data = await deps.deliverablesZipService.readExportBytes(rec, range);
    const baseHeaders: Record<string, string | number> = {
      "Accept-Ranges": "bytes",
      "Content-Disposition": buildSafeContentDisposition(rec.fileName),
      ...SANDBOX_DOWNLOAD_HEADERS,
      "Cache-Control": "private, no-store",
    };
    if (range) {
      return {
        statusCode: 206,
        body: {},
        rawBody: {
          data,
          contentType: "application/zip",
          headers: {
            ...baseHeaders,
            "Content-Range": `bytes ${range.start}-${range.end}/${rec.totalBytes}`,
          },
        },
      };
    }
    return {
      statusCode: 200,
      body: {},
      rawBody: { data, contentType: "application/zip", headers: baseHeaders },
    };
  }

  return undefined;
}
