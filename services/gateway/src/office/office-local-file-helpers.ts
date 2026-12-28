import { HTML_MIME, isHtmlExt } from "./office-html.js";
import type { DeliverableCategory } from "./deliverables-index.js";
import type { ExcelCellValue, ExcelSliceResponse, PreviewManifest } from "./preview-render-engine.js";

export type LocalEntryCategory = "ppt" | "sheet" | "doc" | "pdf" | "image" | "text" | "other";

export const LOCAL_MAX_CSV_PREVIEW_BYTES = 5 * 1024 * 1024;
export const LOCAL_MAX_TEXT_PREVIEW_BYTES = 5 * 1024 * 1024;
export const LOCAL_MAX_OFFICE_PREVIEW_BYTES = 30 * 1024 * 1024;
export const LOCAL_MAX_PDF_PREVIEW_BYTES = 50 * 1024 * 1024;
export const LOCAL_MAX_IMAGE_PREVIEW_BYTES = 20 * 1024 * 1024;
export const LOCAL_MAX_IMAGE_THUMB_BYTES = 10 * 1024 * 1024;
export const LOCAL_MAX_DOWNLOAD_BYTES = 100 * 1024 * 1024;
export const LOCAL_MAX_ATTACH_BYTES = 50 * 1024 * 1024;

const EXT_CATEGORY_MAP = new Map<string, LocalEntryCategory>([
  ["pptx", "ppt"],
  ["ppt", "ppt"],
  ["xlsx", "sheet"],
  ["xls", "sheet"],
  ["csv", "sheet"],
  ["docx", "doc"],
  ["doc", "doc"],
  ["pdf", "pdf"],
  ["png", "image"],
  ["jpg", "image"],
  ["jpeg", "image"],
  ["webp", "image"],
  ["gif", "image"],
  ["html", "text"],
  ["htm", "text"],
  ["md", "text"],
  ["txt", "text"],
]);

const MIME_BY_EXT: Record<string, string> = {
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ppt: "application/vnd.ms-powerpoint",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  xls: "application/vnd.ms-excel",
  csv: "text/csv; charset=utf-8",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  doc: "application/msword",
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  html: HTML_MIME,
  htm: HTML_MIME,
  md: "text/markdown; charset=utf-8",
  txt: "text/plain; charset=utf-8",
};

export function inferLocalEntryCategory(ext: string): LocalEntryCategory {
  return EXT_CATEGORY_MAP.get(ext.toLowerCase()) ?? "other";
}

export function mimeForLocalFileExt(ext: string): string {
  return MIME_BY_EXT[ext.toLowerCase()] ?? "application/octet-stream";
}

export function toDeliverableCategoryForExt(ext: string): DeliverableCategory {
  const cat = inferLocalEntryCategory(ext);
  if (cat === "text") return "doc";
  if (cat === "other") return "doc";
  return cat;
}

export function getPreviewByteLimit(ext: string): number | undefined {
  const e = ext.toLowerCase();
  if (e === "xls") return undefined; // 旧版二进制 .xls 优雅降级
  if (isHtmlExt(e)) return 20 * 1024 * 1024;
  if (e === "csv") return LOCAL_MAX_CSV_PREVIEW_BYTES;
  if (e === "md" || e === "txt") return LOCAL_MAX_TEXT_PREVIEW_BYTES;
  if (e === "pptx" || e === "ppt" || e === "xlsx" || e === "docx" || e === "doc") {
    return LOCAL_MAX_OFFICE_PREVIEW_BYTES;
  }
  if (e === "pdf") return LOCAL_MAX_PDF_PREVIEW_BYTES;
  if (e === "png" || e === "jpg" || e === "jpeg" || e === "webp" || e === "gif") {
    return LOCAL_MAX_IMAGE_PREVIEW_BYTES;
  }
  return undefined;
}

export function checkLocalFilePreviewability(
  ext: string,
  sizeBytes: number,
): { previewable: true } | { previewable: false; reason: "UNSUPPORTED_FORMAT" | "FILE_TOO_LARGE"; userHint: string } {
  const lower = ext.toLowerCase();
  if (lower === "xls") {
    return {
      previewable: false,
      reason: "UNSUPPORTED_FORMAT",
      userHint: "旧版表格（.xls）暂不支持在线预览，请下载原件查看或直接发给数字员工处理。",
    };
  }
  const limit = getPreviewByteLimit(lower);
  if (limit === undefined) {
    return {
      previewable: false,
      reason: "UNSUPPORTED_FORMAT",
      userHint: "当前文件格式暂不支持在线预览，可下载原件或直接发给数字员工处理。",
    };
  }
  if (sizeBytes > limit) {
    const mb = Math.round(limit / (1024 * 1024));
    return {
      previewable: false,
      reason: "FILE_TOO_LARGE",
      userHint: `该文件超过 ${mb} MB 在线预览上限，请下载原件或直接发给数字员工处理。`,
    };
  }
  return { previewable: true };
}

/** 归一化降级文案，严禁向办公用户暴露 LibreOffice 等底层技术词。 */
export function sanitizeLocalManifestHint(category: LocalEntryCategory, manifest: PreviewManifest): PreviewManifest {
  if (!manifest.degradedMode && !manifest.degradeHint) return manifest;
  if (manifest.degradeHint && !/libreoffice|soffice|pdftoppm|poppler|mammoth/i.test(manifest.degradeHint)) {
    return manifest;
  }
  const fallback = category === "sheet"
    ? "已自动切换为清晰表格模式，下载原件可在本地办公软件中查看完整版式与公式重算。"
    : category === "ppt"
      ? "已自动切换为演示页卡阅读模式，下载原件可在本地办公软件中查看完整版式。"
      : "已自动切换为清晰阅读模式，下载原件可在本地办公软件中查看完整版式。";
  return { ...manifest, degradeHint: fallback };
}

/** RFC-4180 轻量 CSV 解析（支持引号转义、CRLF/LF、UTF-8 BOM 与最大行列截断）。 */
export function parseCsvRowsBounded(rawText: string, maxRows = 500, maxCols = 50): string[][] {
  const text = rawText.charCodeAt(0) === 0xfeff ? rawText.slice(1) : rawText;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      if (row.length < maxCols) row.push(field);
      field = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      if (row.length < maxCols) row.push(field);
      field = "";
      if (row.some((c) => c.length > 0) || rows.length > 0) {
        rows.push(row);
      }
      row = [];
      if (rows.length >= maxRows) break;
    } else {
      field += ch;
    }
  }
  if (rows.length < maxRows && (field.length > 0 || row.length > 0)) {
    if (row.length < maxCols) row.push(field);
    rows.push(row);
  }
  return rows;
}

export function buildCsvExcelSlice(input: {
  artifactId: string;
  versionHash: string;
  fileName: string;
  rawText: string;
  rowStart: number;
  rowCount: number;
  colStart: number;
  colCount: number;
}): ExcelSliceResponse {
  const allRows = parseCsvRowsBounded(input.rawText, 2_000, 50);
  const totalCols = allRows.reduce((max, r) => Math.max(max, r.length), 1);
  const rowStart = Math.max(0, input.rowStart);
  const rowCount = Math.max(1, Math.min(100, input.rowCount));
  const colStart = Math.max(0, input.colStart);
  const colCount = Math.max(1, Math.min(50, input.colCount));

  const cells: ExcelCellValue[][] = [];
  for (let r = rowStart; r < rowStart + rowCount; r += 1) {
    const srcRow = allRows[r] ?? [];
    const sliceRow: ExcelCellValue[] = [];
    for (let c = colStart; c < colStart + colCount; c += 1) {
      const raw = srcRow[c];
      if (raw === undefined || raw === "") {
        sliceRow.push({ v: null });
      } else {
        const trimmed = raw.trim();
        const asNum = /^-?\d+(\.\d+)?$/.test(trimmed) ? Number(trimmed) : NaN;
        sliceRow.push({ v: Number.isFinite(asNum) && trimmed.length <= 15 ? asNum : raw });
      }
    }
    cells.push(sliceRow);
  }

  return {
    artifactId: input.artifactId,
    versionHash: input.versionHash,
    sheet: input.fileName,
    rowStart,
    rowCount,
    colStart,
    colCount,
    sheets: [
      {
        name: input.fileName,
        rowCount: allRows.length,
        colCount: totalCols,
        frozenRows: allRows.length > 0 ? 1 : 0,
        frozenCols: 0,
        errorCellCount: 0,
        isAuditSheet: false,
      },
    ],
    cells,
    formulaRecalcMode: "static_checked",
  };
}
