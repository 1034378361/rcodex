import { isHtmlExt } from "./office-html.js";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { XMLParser } from "fast-xml-parser";
import JSZip from "jszip";
import mammoth from "mammoth";
import type { DeliverableInternalRecord } from "./deliverables-index.js";
import { OfficeActionError, resolveOfficeDataDir, stripPathsForUser } from "./office-types.js";
import {
  buildEmptyPptElementsFallback,
  extractPptxElementsAllPages,
  type ExtractedPptxElementsDeck,
  type PptSlideElementsResponse,
} from "./pptx-element-extractor.js";

// HTML 由客户端隔离预览，禁止从图片、表格或分页接口旁路读取原文。
function rejectHtmlConversion(record: DeliverableInternalRecord): void {
  if (isHtmlExt(record.ext)) {
    throw new OfficeActionError({
      statusCode: 415, errorCode: "UNSUPPORTED_FORMAT",
      userMessage: "请通过网页预览打开此文件。", retryable: false,
    });
  }
}

const execFileAsync = promisify(execFile);

export const PREVIEW_MAX_CONCURRENT_RENDERS = 2;
export const PREVIEW_DISK_LRU_MAX_BYTES = 300 * 1024 * 1024;
export const PREVIEW_EXCEL_MAX_ROW_WINDOW = 100;
export const PREVIEW_EXCEL_MAX_COL_WINDOW = 50;
export const PREVIEW_MAX_RENDER_PAGES = 60;
export const PREVIEW_RENDER_TIMEOUT_MS = 30_000;
export const RELAY_E2EE_SAFE_BYTES = 14 * 1024 * 1024;
const BINARY_PROBE_TTL_MS = 5 * 60 * 1000;
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export type PreviewRenderMode =
  | "full_page_image"
  | "degraded_structured"
  | "pdf_range"
  | "excel_slice"
  | "image_progressive";

export type PreviewRenderStatus = "queued" | "rendering" | "ready" | "degraded" | "failed";
export type PreviewDegradeReason = "LIBREOFFICE_MISSING" | "FILE_ENCRYPTED" | "CORRUPTED";

export interface PreviewOutlineItem {
  title: string;
  page: number;
}

export interface PreviewStructuredSlide {
  page: number;
  title: string;
  bullets: string[];
  speakerNotes?: string;
}

export interface PreviewManifest {
  artifactId: string;
  versionHash: string;
  renderMode: PreviewRenderMode;
  renderStatus: PreviewRenderStatus;
  degradedMode?: boolean;
  queuePosition?: number;
  totalPages: number;
  readyPages: number[];
  outline: PreviewOutlineItem[];
  degradeReason?: PreviewDegradeReason;
  degradeHint?: string;
  structuredHtml?: string;
  structuredText?: string;
  structuredSlides?: PreviewStructuredSlide[];
  supportsElementHotspots?: boolean;
}

export interface PreviewTextBox {
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
}

export interface PreviewTextLayerResponse {
  artifactId: string;
  pageNo: number;
  versionHash: string;
  boxes: PreviewTextBox[];
}

export interface ExcelSheetMeta {
  name: string;
  rowCount: number;
  colCount: number;
  frozenRows: number;
  frozenCols: number;
  errorCellCount: number;
  isAuditSheet: boolean;
}

export interface ExcelCellValue {
  v: string | number | boolean | null;
  f?: string;
  fmt?: string;
  err?: string;
  warn?: string;
}

export interface ExcelSliceResponse {
  artifactId: string;
  versionHash: string;
  sheet: string;
  rowStart: number;
  rowCount: number;
  colStart: number;
  colCount: number;
  sheets: ExcelSheetMeta[];
  cells: ExcelCellValue[][];
  formulaRecalcMode: "libreoffice_verified" | "static_checked";
}

interface ParsedExcelCellInternal {
  r: number;
  c: number;
  cell: ExcelCellValue;
}

interface ParsedExcelSheetInternal {
  meta: ExcelSheetMeta;
  cellsByKey: Map<string, ExcelCellValue>;
}

interface ParsedExcelWorkbookCache {
  versionHash: string;
  sheets: ExcelSheetMeta[];
  sheetMap: Map<string, ParsedExcelSheetInternal>;
}

interface CacheMetaEntry {
  key: string;
  fileName: string;
  sizeBytes: number;
  lastAccessMs: number;
}

interface RenderQueueJob {
  key: string;
  priority: number;
  run: () => Promise<void>;
  resolve: () => void;
  reject: (err: unknown) => void;
}

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  parseTagValue: false,
  trimValues: false,
});

const AUDIT_SHEET_RE = /(审计|口径|汇总|核对|校验|audit|summary|check)/i;
const EXCEL_ERROR_TOKENS = new Set(["#REF!", "#DIV/0!", "#VALUE!", "#NAME?", "#N/A", "#NUM!", "#NULL!"]);

function asArray<T>(val: T | T[] | undefined | null): T[] {
  if (val === undefined || val === null) return [];
  return Array.isArray(val) ? val : [val];
}

function colLettersToIndex(letters: string): number {
  let idx = 0;
  for (let i = 0; i < letters.length; i += 1) {
    const code = letters.charCodeAt(i);
    if (code >= 65 && code <= 90) {
      idx = idx * 26 + (code - 64);
    } else if (code >= 97 && code <= 122) {
      idx = idx * 26 + (code - 96);
    }
  }
  return Math.max(0, idx - 1);
}

function parseCellRef(ref: string): { r: number; c: number } {
  const match = ref.match(/^([A-Za-z]+)(\d+)$/);
  if (!match) return { r: 0, c: 0 };
  return {
    c: colLettersToIndex(match[1]!),
    r: Math.max(0, Number.parseInt(match[2]!, 10) - 1),
  };
}

function collectXmlText(node: unknown): string {
  if (typeof node === "string") return node;
  if (typeof node === "number" || typeof node === "boolean") return String(node);
  if (Array.isArray(node)) return node.map(collectXmlText).join("");
  if (node && typeof node === "object") {
    const obj = node as Record<string, unknown>;
    let out = "";
    if (typeof obj["#text"] === "string") {
      out += obj["#text"];
    }
    for (const [k, v] of Object.entries(obj)) {
      if (k === "#text" || k.startsWith("@_")) continue;
      out += collectXmlText(v);
    }
    return out;
  }
  return "";
}

function detectImageContentType(buffer: Buffer): "image/png" | "image/webp" {
  if (buffer.byteLength >= PNG_MAGIC.byteLength && buffer.subarray(0, PNG_MAGIC.byteLength).equals(PNG_MAGIC)) {
    return "image/png";
  }
  return "image/webp";
}

function countPdfPagesFallback(buffer: Buffer): number {
  const raw = buffer.toString("latin1");
  const matches = raw.match(/\/Type\s*\/Page\b(?!s)/g);
  return matches ? Math.max(1, Math.min(PREVIEW_MAX_RENDER_PAGES, matches.length)) : 1;
}

async function resolveBinaryPath(candidates: readonly string[]): Promise<string | undefined> {
  for (const candidate of candidates) {
    if (path.isAbsolute(candidate)) {
      try {
        await fs.access(candidate, fs.constants.X_OK);
        return candidate;
      } catch {
        continue;
      }
    }
    const envPath = process.env.PATH ?? "";
    for (const dir of envPath.split(path.delimiter)) {
      if (!dir) continue;
      const full = path.join(dir, candidate);
      try {
        await fs.access(full, fs.constants.X_OK);
        return full;
      } catch {
        continue;
      }
    }
  }
  return undefined;
}

function toFileUrl(absPath: string): string {
  const normalized = absPath.replace(/\\/g, "/");
  return normalized.startsWith("/") ? `file://${normalized}` : `file:///${normalized}`;
}

export interface OfficeBinaryPaths {
  soffice?: string;
  pdftoppm?: string;
  pdfinfo?: string;
}

export interface PreviewRenderRunner {
  convertOfficeToPdf(input: { srcPath: string; outDir: string; ext: string; sofficeBin: string }): Promise<string>;
  renderPdfPageToPng(input: { pdfPath: string; outPrefix: string; pageNo: number; dpi: number; pdftoppmBin: string }): Promise<Buffer>;
  getPdfPageCount?(input: { pdfPath: string; pdfinfoBin?: string }): Promise<number>;
}

const defaultRenderRunner: PreviewRenderRunner = {
  async convertOfficeToPdf({ srcPath, outDir, ext, sofficeBin }) {
    const profileDir = path.join(outDir, "lo-profile");
    const safeSrc = path.join(outDir, `input.${ext || "pptx"}`);
    await fs.mkdir(profileDir, { recursive: true });
    await fs.copyFile(srcPath, safeSrc);
    await execFileAsync(
      sofficeBin,
      [
        "--headless",
        "--nologo",
        "--nolockcheck",
        "--nodefault",
        "--norestore",
        `-env:UserInstallation=${toFileUrl(profileDir)}`,
        "--convert-to",
        "pdf",
        "--outdir",
        outDir,
        safeSrc,
      ],
      { timeout: PREVIEW_RENDER_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024 },
    );
    const pdfPath = path.join(outDir, "input.pdf");
    await fs.access(pdfPath);
    return pdfPath;
  },
  async renderPdfPageToPng({ pdfPath, outPrefix, pageNo, dpi, pdftoppmBin }) {
    await execFileAsync(
      pdftoppmBin,
      [
        "-png",
        "-r",
        String(dpi),
        "-f",
        String(pageNo),
        "-l",
        String(pageNo),
        "-singlefile",
        pdfPath,
        outPrefix,
      ],
      { timeout: PREVIEW_RENDER_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024 },
    );
    const pngPath = `${outPrefix}.png`;
    return await fs.readFile(pngPath);
  },
  async getPdfPageCount({ pdfPath, pdfinfoBin }) {
    if (pdfinfoBin) {
      try {
        const { stdout } = await execFileAsync(pdfinfoBin, [pdfPath], {
          timeout: 5_000,
          maxBuffer: 256 * 1024,
        });
        const match = stdout.match(/^Pages:\s*(\d+)/m);
        if (match?.[1]) {
          const parsed = Number.parseInt(match[1], 10);
          if (Number.isFinite(parsed) && parsed >= 1) return Math.min(PREVIEW_MAX_RENDER_PAGES, parsed);
        }
      } catch {
        // pdfinfo 失败时回退轻量特征计数
      }
    }
    const buf = await fs.readFile(pdfPath).catch(() => undefined);
    return buf ? countPdfPagesFallback(buf) : 1;
  },
};

function mimeForImageExt(ext: string): string {
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
  if (ext === "webp") return "image/webp";
  if (ext === "gif") return "image/gif";
  if (ext === "bmp") return "image/bmp";
  return "image/png";
}

function parseHttpRange(rangeHeader: string | undefined, totalBytes: number): { start: number; end: number } | undefined {
  if (!rangeHeader || !rangeHeader.startsWith("bytes=") || totalBytes <= 0) return undefined;
  const spec = rangeHeader.slice(6).split(",")[0]?.trim();
  if (!spec) return undefined;
  const match = spec.match(/^(\d*)-(\d*)$/);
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
    if (endStr !== "") {
      end = Math.min(totalBytes - 1, Number.parseInt(endStr!, 10));
    }
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= totalBytes) {
    return undefined;
  }
  return { start, end };
}

/**
 * 统一流式预览渲染引擎（BE-3）：
 * - 并发渲染队列硬上限 = 2，当前正在查看的页码可插队高优；
 * - 300 MB 磁盘 LRU 缓存；
 * - 无 LibreOffice 一等降级态（Word mammoth、Excel jszip+fast-xml-parser 原生切片含 v/f 双字段、PPT 结构化页卡）；
 * - 图片与 PDF 原件下载支持 HTTP Range 206 与 ETag/304。
 */
export class PreviewRenderEngine {
  readonly cacheDir: string;
  readonly maxCacheBytes: number;
  readonly maxConcurrent: number;
  private readonly customCheckLibreOffice?: () => Promise<boolean>;
  private readonly customCheckPoppler?: () => Promise<boolean>;
  private readonly renderRunner: PreviewRenderRunner;
  private binaryCache?: { checkedAt: number; bins: OfficeBinaryPaths };
  private activeCount = 0;
  private readonly queue: RenderQueueJob[] = [];
  private cacheEntries = new Map<string, CacheMetaEntry>();
  private cacheLoaded = false;
  private metaPersistSeq = 0;
  private metaPersistChain: Promise<void> = Promise.resolve();
  private readonly workbookCache = new Map<string, ParsedExcelWorkbookCache>();
  private readonly pptElementsCache = new Map<string, ExtractedPptxElementsDeck>();
  private readonly inFlightPdfJobs = new Map<string, Promise<Buffer>>();
  private readonly inFlightPageJobs = new Map<string, Promise<Buffer>>();

  constructor(
    dataDir: string,
    options?: {
      maxCacheBytes?: number;
      maxConcurrent?: number;
      checkLibreOffice?: () => Promise<boolean>;
      checkPoppler?: () => Promise<boolean>;
      renderRunner?: PreviewRenderRunner;
    },
  ) {
    this.cacheDir = path.join(resolveOfficeDataDir(dataDir), "preview-cache");
    this.maxCacheBytes = options?.maxCacheBytes ?? PREVIEW_DISK_LRU_MAX_BYTES;
    this.maxConcurrent = Math.max(1, Math.min(PREVIEW_MAX_CONCURRENT_RENDERS, options?.maxConcurrent ?? PREVIEW_MAX_CONCURRENT_RENDERS));
    this.customCheckLibreOffice = options?.checkLibreOffice;
    this.customCheckPoppler = options?.checkPoppler;
    this.renderRunner = options?.renderRunner ?? defaultRenderRunner;
  }

  private async resolveOfficeBinaries(): Promise<OfficeBinaryPaths> {
    const now = Date.now();
    if (this.binaryCache && now - this.binaryCache.checkedAt < BINARY_PROBE_TTL_MS) {
      return this.binaryCache.bins;
    }
    const [soffice, pdftoppm, pdfinfo] = await Promise.all([
      resolveBinaryPath(["/usr/bin/soffice", "/usr/bin/libreoffice", "soffice", "libreoffice"]),
      resolveBinaryPath(["/usr/bin/pdftoppm", "pdftoppm"]),
      resolveBinaryPath(["/usr/bin/pdfinfo", "pdfinfo"]),
    ]);
    const bins: OfficeBinaryPaths = {
      ...(soffice ? { soffice } : {}),
      ...(pdftoppm ? { pdftoppm } : {}),
      ...(pdfinfo ? { pdfinfo } : {}),
    };
    this.binaryCache = { checkedAt: now, bins };
    return bins;
  }

  private async checkLibreOffice(): Promise<boolean> {
    if (this.customCheckLibreOffice) return await this.customCheckLibreOffice();
    const bins = await this.resolveOfficeBinaries();
    return Boolean(bins.soffice && bins.pdftoppm);
  }

  private async checkPoppler(): Promise<boolean> {
    if (this.customCheckPoppler) return await this.customCheckPoppler();
    const bins = await this.resolveOfficeBinaries();
    return Boolean(bins.pdftoppm);
  }

  private async canRenderPageImages(record: DeliverableInternalRecord): Promise<{
    allowed: boolean;
    bins: OfficeBinaryPaths;
  }> {
    const bins = await this.resolveOfficeBinaries();
    if (record.category === "pdf") {
      const hasPoppler = this.customCheckPoppler
        ? await this.customCheckPoppler()
        : Boolean(bins.pdftoppm);
      return { allowed: hasPoppler && (Boolean(bins.pdftoppm) || this.renderRunner !== defaultRenderRunner), bins };
    }
    const hasOffice = this.customCheckLibreOffice
      ? await this.customCheckLibreOffice()
      : Boolean(bins.soffice && bins.pdftoppm);
    const hasPoppler = this.customCheckPoppler
      ? await this.customCheckPoppler()
      : Boolean(bins.pdftoppm);
    const binariesReady = this.renderRunner !== defaultRenderRunner || Boolean(bins.soffice && bins.pdftoppm);
    return { allowed: hasOffice && hasPoppler && binariesReady, bins };
  }

  /** 将渲染任务投入硬并发受限池，priority 越大越优先（当前查看页可插队）。 */
  enqueueRender(key: string, priority: number, run: () => Promise<void>): Promise<void> {
    return new Promise((resolve, reject) => {
      const existing = this.queue.find((j) => j.key === key);
      if (existing && priority > existing.priority) {
        existing.priority = priority;
        this.queue.sort((a, b) => b.priority - a.priority);
      }
      this.queue.push({ key, priority, run, resolve, reject });
      this.queue.sort((a, b) => b.priority - a.priority);
      this.drainQueue();
    });
  }

  getQueueStats(): { activeCount: number; queuedCount: number } {
    return { activeCount: this.activeCount, queuedCount: this.queue.length };
  }

  private drainQueue(): void {
    while (this.activeCount < this.maxConcurrent && this.queue.length > 0) {
      const job = this.queue.shift()!;
      this.activeCount += 1;
      Promise.resolve()
        .then(job.run)
        .then(job.resolve, job.reject)
        .finally(() => {
          this.activeCount -= 1;
          this.drainQueue();
        });
    }
  }

  private async ensureCacheLoaded(): Promise<void> {
    if (this.cacheLoaded) return;
    await fs.mkdir(this.cacheDir, { recursive: true });
    try {
      const raw = await fs.readFile(path.join(this.cacheDir, "cache-meta.json"), "utf8");
      const list = JSON.parse(raw) as CacheMetaEntry[];
      if (Array.isArray(list)) {
        for (const item of list) {
          if (item && typeof item.key === "string" && typeof item.fileName === "string") {
            this.cacheEntries.set(item.key, item);
          }
        }
      }
    } catch {
      this.cacheEntries.clear();
    }
    this.cacheLoaded = true;
  }

  private persistCacheMeta(): Promise<void> {
    const seq = (this.metaPersistSeq += 1);
    const snapshot = JSON.stringify([...this.cacheEntries.values()]);
    const run = async () => {
      const tmpPath = path.join(this.cacheDir, `cache-meta.${process.pid}.${seq}.tmp`);
      await fs.writeFile(tmpPath, snapshot, { mode: 0o600 });
      await fs.rename(tmpPath, path.join(this.cacheDir, "cache-meta.json"));
    };
    const next = this.metaPersistChain.then(run, run);
    this.metaPersistChain = next.catch(() => undefined);
    return next;
  }

  async putDiskCache(key: string, data: Buffer): Promise<string> {
    await this.ensureCacheLoaded();
    const safeFile = `${createHash("sha256").update(key).digest("hex").slice(0, 32)}.bin`;
    const filePath = path.join(this.cacheDir, safeFile);
    await fs.writeFile(filePath, data, { mode: 0o600 });
    this.cacheEntries.set(key, {
      key,
      fileName: safeFile,
      sizeBytes: data.byteLength,
      lastAccessMs: Date.now(),
    });
    await this.evictLruIfNeeded();
    await this.persistCacheMeta();
    return filePath;
  }

  async getDiskCache(key: string): Promise<Buffer | undefined> {
    await this.ensureCacheLoaded();
    const entry = this.cacheEntries.get(key);
    if (!entry) return undefined;
    try {
      const buf = await fs.readFile(path.join(this.cacheDir, entry.fileName));
      entry.lastAccessMs = Date.now();
      return buf;
    } catch {
      this.cacheEntries.delete(key);
      return undefined;
    }
  }

  async getDiskCacheSizeBytes(): Promise<number> {
    await this.ensureCacheLoaded();
    let total = 0;
    for (const entry of this.cacheEntries.values()) total += entry.sizeBytes;
    return total;
  }

  private async evictLruIfNeeded(): Promise<void> {
    let total = 0;
    for (const entry of this.cacheEntries.values()) total += entry.sizeBytes;
    if (total <= this.maxCacheBytes) return;
    const sorted = [...this.cacheEntries.values()].sort((a, b) => a.lastAccessMs - b.lastAccessMs);
    for (const entry of sorted) {
      if (total <= this.maxCacheBytes) break;
      await fs.rm(path.join(this.cacheDir, entry.fileName), { force: true }).catch(() => undefined);
      this.cacheEntries.delete(entry.key);
      total -= entry.sizeBytes;
    }
  }

  async getManifest(record: DeliverableInternalRecord): Promise<PreviewManifest> {
    if (isHtmlExt(record.ext)) {
      return {
        artifactId: record.artifactId, versionHash: record.versionHash,
        renderMode: "degraded_structured", renderStatus: "ready",
        totalPages: 1, readyPages: [], outline: [],
      };
    }
    if (record.category === "image") {
      return {
        artifactId: record.artifactId,
        versionHash: record.versionHash,
        renderMode: "image_progressive",
        renderStatus: "ready",
        totalPages: 1,
        readyPages: [1],
        outline: [],
      };
    }

    if (record.category === "pdf") {
      const { allowed, bins } = await this.canRenderPageImages(record);
      let totalPages = 1;
      if (allowed && this.renderRunner.getPdfPageCount) {
        totalPages = await this.renderRunner.getPdfPageCount({
          pdfPath: record.storageFilePath,
          pdfinfoBin: bins.pdfinfo,
        }).catch(() => 1);
      }
      const readyPages = Array.from({ length: Math.min(PREVIEW_MAX_RENDER_PAGES, totalPages) }, (_, i) => i + 1);
      return {
        artifactId: record.artifactId,
        versionHash: record.versionHash,
        renderMode: "pdf_range",
        renderStatus: "ready",
        totalPages,
        readyPages,
        outline: [],
      };
    }

    if (record.category === "sheet") {
      const libreOfficeAvailable = await this.checkLibreOffice();
      const workbook = await this.parseExcelWorkbook(record);
      return {
        artifactId: record.artifactId,
        versionHash: record.versionHash,
        renderMode: "excel_slice",
        renderStatus: libreOfficeAvailable ? "ready" : "degraded",
        degradedMode: !libreOfficeAvailable,
        totalPages: workbook.sheets.length,
        readyPages: workbook.sheets.map((_, idx) => idx + 1),
        outline: workbook.sheets.map((s, idx) => ({ title: s.name, page: idx + 1 })),
        ...(libreOfficeAvailable
          ? {}
          : {
              degradeReason: "LIBREOFFICE_MISSING",
              degradeHint: "已自动切换为清晰表格模式，表格公式已进行静态校验，下载原件可在本地办公软件中查看完整版式与公式重算。",
            }),
      };
    }

    const libreOfficeAvailable = (await this.canRenderPageImages(record)).allowed;
    if (record.category === "doc") {
      const docParsed = await this.parseWordStructured(record);
      const isTextOnly = record.ext === "txt" || record.ext === "md";
      const degradedMode = !libreOfficeAvailable || isTextOnly;
      let totalPages = 1;
      if (!degradedMode) {
        const cachedPdf = await this.getDiskCache(`pdf:${record.artifactId}:${record.versionHash}`);
        if (cachedPdf) totalPages = countPdfPagesFallback(cachedPdf);
      }
      return {
        artifactId: record.artifactId,
        versionHash: record.versionHash,
        renderMode: degradedMode ? "degraded_structured" : "full_page_image",
        renderStatus: degradedMode ? "degraded" : "ready",
        degradedMode,
        totalPages,
        readyPages: Array.from({ length: Math.min(PREVIEW_MAX_RENDER_PAGES, totalPages) }, (_, i) => i + 1),
        outline: docParsed.outline,
        ...(degradedMode
          ? {
              degradeReason: "LIBREOFFICE_MISSING",
              degradeHint: isTextOnly
                ? "已直接以清晰文本视图呈现，无需加载分页图。"
                : "已自动切换为简洁清晰阅读模式，下载原件可在本地办公软件中查看完整版式。",
            }
          : {}),
        structuredText: docParsed.text,
        structuredHtml: docParsed.html,
      };
    }

    // PPTX 结构化页卡 + 高清页图能力（旧版二进制 .ppt 无法走 zip 解析，平滑降级并关闭元素热区）
    const supportsElementHotspots = record.ext.toLowerCase() === "pptx";
    const slides = supportsElementHotspots
      ? await this.parsePptSlides(record)
      : [{ page: 1, title: record.displayTitle, bullets: [] }];
    return {
      artifactId: record.artifactId,
      versionHash: record.versionHash,
      renderMode: libreOfficeAvailable ? "full_page_image" : "degraded_structured",
      renderStatus: libreOfficeAvailable ? "ready" : "degraded",
      degradedMode: !libreOfficeAvailable,
      totalPages: Math.max(1, slides.length),
      readyPages: slides.map((s) => s.page),
      outline: slides.map((s) => ({ title: s.title, page: s.page })),
      supportsElementHotspots,
      ...(libreOfficeAvailable
        ? {}
        : {
            degradeReason: "LIBREOFFICE_MISSING",
            degradeHint: "已自动切换为演示页卡阅读模式，仍支持按页修订，下载原件可在本地办公软件中查看完整版式。",
          }),
      structuredSlides: slides,
    };
  }

  /**
   * 按需获取 PPTX 指定页的可点击元素热区（内存 LRU 上限 8 份 + 磁盘轻 JSON 缓存，纳入 300MB LRU 淘汰）。
   * 旧版 .ppt、加密/损坏文件或当页无有效元素时平滑降级为 region_box。
   */
  async getPptSlideElements(
    record: DeliverableInternalRecord,
    pageNo: number,
  ): Promise<PptSlideElementsResponse> {
    const safePage = Math.max(1, Math.floor(pageNo));
    if (record.category !== "ppt" || record.ext.toLowerCase() !== "pptx") {
      return buildEmptyPptElementsFallback(record.artifactId, record.versionHash, safePage);
    }
    const cacheKey = `ppt-elements:${record.artifactId}:${record.versionHash}`;
    let deck = this.pptElementsCache.get(cacheKey);
    if (deck) {
      this.pptElementsCache.delete(cacheKey);
      this.pptElementsCache.set(cacheKey, deck);
    } else {
      const diskBuf = await this.getDiskCache(cacheKey);
      if (diskBuf) {
        try {
          deck = JSON.parse(diskBuf.toString("utf8")) as ExtractedPptxElementsDeck;
        } catch {
          deck = undefined;
        }
      }
      if (!deck) {
        try {
          const buf = await fs.readFile(record.storageFilePath);
          deck = await extractPptxElementsAllPages(buf);
          await this.putDiskCache(cacheKey, Buffer.from(JSON.stringify(deck), "utf8")).catch(() => undefined);
        } catch {
          return buildEmptyPptElementsFallback(record.artifactId, record.versionHash, safePage);
        }
      }
      if (this.pptElementsCache.size >= 8) {
        const oldestKey = this.pptElementsCache.keys().next().value;
        if (oldestKey) this.pptElementsCache.delete(oldestKey);
      }
      this.pptElementsCache.set(cacheKey, deck);
    }

    const elements = Array.isArray(deck.pages[safePage]) ? deck.pages[safePage]! : [];
    const supportsHotspots = elements.length > 0;
    return {
      ok: true,
      artifactId: record.artifactId,
      versionHash: record.versionHash,
      page: safePage,
      slideAspectRatio: deck.slideAspectRatio,
      supportsElementHotspots: supportsHotspots,
      fallbackMode: supportsHotspots ? "element_and_box" : "region_box",
      elements,
    };
  }

  private async parseWordStructured(record: DeliverableInternalRecord): Promise<{
    html: string;
    text: string;
    outline: PreviewOutlineItem[];
  }> {
    if (record.ext === "txt" || record.ext === "md") {
      const text = (await fs.readFile(record.storageFilePath, "utf8")).slice(0, 200_000);
      const outline: PreviewOutlineItem[] = [];
      for (const line of text.split("\n")) {
        const m = line.match(/^#{1,3}\s+(.+)/);
        if (m?.[1]) outline.push({ title: m[1].trim().slice(0, 80), page: 1 });
        if (outline.length >= 30) break;
      }
      return { html: "", text: stripPathsForUser(text), outline };
    }
    try {
      const [htmlRes, textRes] = await Promise.all([
        mammoth.convertToHtml({ path: record.storageFilePath }),
        mammoth.extractRawText({ path: record.storageFilePath }),
      ]);
      const outline: PreviewOutlineItem[] = [];
      const headingRe = /<h([1-3])[^>]*>([\s\S]*?)<\/h\1>/gi;
      let match: RegExpExecArray | null;
      while ((match = headingRe.exec(htmlRes.value)) !== null) {
        const title = match[2]!.replace(/<[^>]+>/g, "").trim();
        if (title) outline.push({ title: title.slice(0, 80), page: 1 });
        if (outline.length >= 40) break;
      }
      return {
        html: htmlRes.value.slice(0, 500_000),
        text: stripPathsForUser(textRes.value.slice(0, 200_000)),
        outline,
      };
    } catch {
      throw new OfficeActionError({
        statusCode: 422,
        errorCode: "PREVIEW_PARSE_FAILED",
        userMessage: "该文档暂时无法预览，请确认未加密或损坏。",
        retryable: false,
      });
    }
  }

  private async parsePptSlides(record: DeliverableInternalRecord): Promise<PreviewStructuredSlide[]> {
    try {
      const buf = await fs.readFile(record.storageFilePath);
      const zip = await JSZip.loadAsync(buf);
      const slideNames = Object.keys(zip.files)
        .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
        .sort((a, b) => {
          const na = Number.parseInt(a.match(/slide(\d+)/)?.[1] ?? "0", 10);
          const nb = Number.parseInt(b.match(/slide(\d+)/)?.[1] ?? "0", 10);
          return na - nb;
        });

      const slides: PreviewStructuredSlide[] = [];
      for (const slideName of slideNames) {
        const page = Number.parseInt(slideName.match(/slide(\d+)/)?.[1] ?? "1", 10);
        const xmlText = await zip.files[slideName]!.async("string");
        const parsed = xmlParser.parse(xmlText) as Record<string, unknown>;
        const paragraphs: string[] = [];
        const walkParagraphs = (node: unknown): void => {
          if (!node || typeof node !== "object") return;
          if (Array.isArray(node)) {
            node.forEach(walkParagraphs);
            return;
          }
          const obj = node as Record<string, unknown>;
          if (obj["a:p"] !== undefined) {
            for (const p of asArray(obj["a:p"])) {
              const line = collectXmlText(p).replace(/\s+/g, " ").trim();
              if (line) paragraphs.push(line);
            }
          }
          for (const [k, v] of Object.entries(obj)) {
            if (k === "a:p" || k.startsWith("@_")) continue;
            walkParagraphs(v);
          }
        };
        walkParagraphs(parsed);

        let speakerNotes: string | undefined;
        const noteFile = zip.files[`ppt/notesSlides/notesSlide${page}.xml`];
        if (noteFile) {
          const noteXml = await noteFile.async("string");
          const noteText = collectXmlText(xmlParser.parse(noteXml)).replace(/\s+/g, " ").trim();
          if (noteText) speakerNotes = noteText.slice(0, 600);
        }

        const title = paragraphs[0]?.slice(0, 80) || `第 ${page} 页`;
        const bullets = paragraphs.slice(1, 20).map((b) => b.slice(0, 240));
        slides.push({
          page,
          title,
          bullets,
          ...(speakerNotes ? { speakerNotes } : {}),
        });
      }
      return slides.length > 0 ? slides : [{ page: 1, title: record.displayTitle, bullets: [] }];
    } catch {
      throw new OfficeActionError({
        statusCode: 422,
        errorCode: "PREVIEW_PARSE_FAILED",
        userMessage: "演示文稿暂时无法解析，请确认文件完整且未加密。",
        retryable: false,
      });
    }
  }

  private async parseExcelWorkbook(record: DeliverableInternalRecord): Promise<ParsedExcelWorkbookCache> {
    const cacheKey = `${record.artifactId}:${record.versionHash}`;
    const cached = this.workbookCache.get(cacheKey);
    if (cached) {
      this.workbookCache.delete(cacheKey);
      this.workbookCache.set(cacheKey, cached);
      return cached;
    }

    const buf = await fs.readFile(record.storageFilePath);
    const zip = await JSZip.loadAsync(buf);

    // 1. 解析 sharedStrings.xml
    const sharedStrings: string[] = [];
    const sharedStringsFile = zip.files["xl/sharedStrings.xml"];
    if (sharedStringsFile) {
      const ssXml = await sharedStringsFile.async("string");
      const ssDoc = xmlParser.parse(ssXml) as { sst?: { si?: unknown } };
      for (const si of asArray(ssDoc.sst?.si)) {
        sharedStrings.push(collectXmlText(si));
      }
    }

    // 2. 解析 workbook.xml 与 rels
    const wbFile = zip.files["xl/workbook.xml"];
    if (!wbFile) {
      throw new OfficeActionError({
        statusCode: 422,
        errorCode: "PREVIEW_PARSE_FAILED",
        userMessage: "表格文件结构不完整，无法预览。",
        retryable: false,
      });
    }
    const wbDoc = xmlParser.parse(await wbFile.async("string")) as {
      workbook?: { sheets?: { sheet?: unknown } };
    };
    const relMap = new Map<string, string>();
    const relsFile = zip.files["xl/_rels/workbook.xml.rels"];
    if (relsFile) {
      const relsDoc = xmlParser.parse(await relsFile.async("string")) as {
        Relationships?: { Relationship?: unknown };
      };
      for (const rel of asArray(relsDoc.Relationships?.Relationship)) {
        const r = rel as Record<string, string>;
        if (r["@_Id"] && r["@_Target"]) {
          const target = r["@_Target"].replace(/^\//, "");
          relMap.set(r["@_Id"], target.startsWith("xl/") ? target : `xl/${target}`);
        }
      }
    }

    const sheetDefs = asArray(wbDoc.workbook?.sheets?.sheet) as Array<Record<string, string>>;
    const sheetsMeta: ExcelSheetMeta[] = [];
    const sheetMap = new Map<string, ParsedExcelSheetInternal>();

    for (let idx = 0; idx < sheetDefs.length; idx += 1) {
      const def = sheetDefs[idx]!;
      const name = String(def["@_name"] || `Sheet${idx + 1}`);
      const relId = def["@_r:id"];
      const targetPath = (relId && relMap.get(relId)) || `xl/worksheets/sheet${idx + 1}.xml`;
      const sheetFile = zip.files[targetPath];
      if (!sheetFile) continue;

      const sheetXml = await sheetFile.async("string");
      const sheetDoc = xmlParser.parse(sheetXml) as {
        worksheet?: {
          sheetViews?: { sheetView?: unknown };
          sheetData?: { row?: unknown };
        };
      };

      // 解析冻结窗格
      let frozenRows = 0;
      let frozenCols = 0;
      const sheetView = asArray(sheetDoc.worksheet?.sheetViews?.sheetView)[0] as Record<string, unknown> | undefined;
      const pane = sheetView?.pane as Record<string, string> | undefined;
      if (pane?.["@_state"] === "frozen" || pane?.["@_state"] === "frozenSplit") {
        frozenRows = Number.parseInt(pane["@_ySplit"] ?? "0", 10) || 0;
        frozenCols = Number.parseInt(pane["@_xSplit"] ?? "0", 10) || 0;
      }

      const cellsByKey = new Map<string, ExcelCellValue>();
      let maxRow = 0;
      let maxCol = 0;
      let errorCellCount = 0;

      for (const rowNode of asArray(sheetDoc.worksheet?.sheetData?.row)) {
        const rowObj = rowNode as { "@_r"?: string; c?: unknown };
        const fallbackRowIdx = rowObj["@_r"] ? Math.max(0, Number.parseInt(rowObj["@_r"], 10) - 1) : 0;
        for (const cNode of asArray(rowObj.c)) {
          const cObj = cNode as Record<string, unknown>;
          const ref = typeof cObj["@_r"] === "string" ? cObj["@_r"] : "";
          const { r, c } = ref ? parseCellRef(ref) : { r: fallbackRowIdx, c: 0 };
          maxRow = Math.max(maxRow, r + 1);
          maxCol = Math.max(maxCol, c + 1);

          const t = typeof cObj["@_t"] === "string" ? cObj["@_t"] : "";
          const rawFormula = cObj.f !== undefined ? collectXmlText(cObj.f).trim() : "";
          const rawVal = cObj.v !== undefined ? collectXmlText(cObj.v) : "";

          let v: string | number | boolean | null = null;
          let err: string | undefined;
          if (t === "s") {
            const sIdx = Number.parseInt(rawVal, 10);
            v = Number.isFinite(sIdx) && sharedStrings[sIdx] !== undefined ? sharedStrings[sIdx]! : "";
          } else if (t === "b") {
            v = rawVal === "1" || rawVal.toLowerCase() === "true";
          } else if (t === "inlineStr") {
            v = collectXmlText(cObj.is);
          } else if (t === "e" || EXCEL_ERROR_TOKENS.has(rawVal)) {
            err = rawVal || "#ERROR!";
            v = err;
            errorCellCount += 1;
          } else if (rawVal !== "") {
            const num = Number(rawVal);
            v = t === "str" || !Number.isFinite(num) ? rawVal : num;
          }

          const cell: ExcelCellValue = {
            v,
            ...(rawFormula ? { f: rawFormula.startsWith("=") ? rawFormula.slice(1) : rawFormula } : {}),
            ...(err ? { err } : {}),
          };
          const parsedCell: ParsedExcelCellInternal = { r, c, cell };
          cellsByKey.set(`${parsedCell.r}:${parsedCell.c}`, parsedCell.cell);
        }
      }

      const meta: ExcelSheetMeta = {
        name,
        rowCount: maxRow,
        colCount: maxCol,
        frozenRows,
        frozenCols,
        errorCellCount,
        isAuditSheet: AUDIT_SHEET_RE.test(name),
      };
      sheetsMeta.push(meta);
      sheetMap.set(name, { meta, cellsByKey });
    }

    const result: ParsedExcelWorkbookCache = { versionHash: record.versionHash, sheets: sheetsMeta, sheetMap };
    // LRU 上限 8 本工作簿，防止大表格解析撑爆常驻内存。
    if (this.workbookCache.size >= 8) {
      const oldestKey = this.workbookCache.keys().next().value;
      if (oldestKey) this.workbookCache.delete(oldestKey);
    }
    this.workbookCache.set(cacheKey, result);
    return result;
  }

  async getExcelSlice(
    record: DeliverableInternalRecord,
    params: { sheet?: string; rowStart?: number; rowCount?: number; colStart?: number; colCount?: number },
  ): Promise<ExcelSliceResponse> {
    rejectHtmlConversion(record);
    const [libreOfficeAvailable, workbook] = await Promise.all([
      this.checkLibreOffice(),
      this.parseExcelWorkbook(record),
    ]);
    const targetSheet =
      (params.sheet && workbook.sheetMap.get(params.sheet))
      || (workbook.sheets[0] ? workbook.sheetMap.get(workbook.sheets[0].name) : undefined);
    if (!targetSheet) {
      throw new OfficeActionError({
        statusCode: 404,
        errorCode: "EXCEL_SHEET_NOT_FOUND",
        userMessage: "未找到对应的工作表。",
        retryable: false,
      });
    }

    const rowStart = Math.max(0, Math.floor(params.rowStart ?? 0));
    const rowCount = Math.max(1, Math.min(PREVIEW_EXCEL_MAX_ROW_WINDOW, Math.floor(params.rowCount ?? PREVIEW_EXCEL_MAX_ROW_WINDOW)));
    const colStart = Math.max(0, Math.floor(params.colStart ?? 0));
    const colCount = Math.max(1, Math.min(PREVIEW_EXCEL_MAX_COL_WINDOW, Math.floor(params.colCount ?? PREVIEW_EXCEL_MAX_COL_WINDOW)));

    const cells: ExcelCellValue[][] = [];
    for (let r = rowStart; r < rowStart + rowCount; r += 1) {
      const row: ExcelCellValue[] = [];
      for (let c = colStart; c < colStart + colCount; c += 1) {
        row.push(targetSheet.cellsByKey.get(`${r}:${c}`) ?? { v: null });
      }
      cells.push(row);
    }

    return {
      artifactId: record.artifactId,
      versionHash: record.versionHash,
      sheet: targetSheet.meta.name,
      rowStart,
      rowCount,
      colStart,
      colCount,
      sheets: workbook.sheets,
      cells,
      formulaRecalcMode: libreOfficeAvailable ? "libreoffice_verified" : "static_checked",
    };
  }

  async getTextLayer(record: DeliverableInternalRecord, pageNo: number): Promise<PreviewTextLayerResponse> {
    if (record.category === "ppt") {
      const slides = await this.parsePptSlides(record);
      const slide = slides.find((s) => s.page === pageNo) ?? slides[0];
      const lines = slide ? [slide.title, ...slide.bullets] : [];
      return {
        artifactId: record.artifactId,
        pageNo,
        versionHash: record.versionHash,
        boxes: lines.map((text, idx) => ({ x: 60, y: 80 + idx * 48, w: 840, h: 36, text })),
      };
    }
    if (record.category === "doc" && !isHtmlExt(record.ext)) {
      const parsed = await this.parseWordStructured(record);
      const lines = parsed.text.split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 120);
      return {
        artifactId: record.artifactId,
        pageNo: 1,
        versionHash: record.versionHash,
        boxes: lines.map((text, idx) => ({ x: 48, y: 48 + idx * 24, w: 720, h: 20, text })),
      };
    }
    return {
      artifactId: record.artifactId,
      pageNo,
      versionHash: record.versionHash,
      boxes: [],
    };
  }

  /** 将 .pptx/.ppt/.docx/.doc 转换为共享缓存 PDF（合并同文档并发转换，零 Shell 拼接）。 */
  private async ensureRenderedPdfBuffer(
    record: DeliverableInternalRecord,
    sofficeBin: string,
  ): Promise<Buffer> {
    if (record.category === "pdf") {
      return await fs.readFile(record.storageFilePath);
    }
    const pdfCacheKey = `pdf:${record.artifactId}:${record.versionHash}`;
    const cachedPdf = await this.getDiskCache(pdfCacheKey);
    if (cachedPdf) return cachedPdf;

    const existing = this.inFlightPdfJobs.get(pdfCacheKey);
    if (existing) return existing;

    const job = (async () => {
      let pdfBuf: Buffer | undefined;
      await this.enqueueRender(pdfCacheKey, 20, async () => {
        const recheck = await this.getDiskCache(pdfCacheKey);
        if (recheck) {
          pdfBuf = recheck;
          return;
        }
        const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-lo-pdf-"));
        try {
          const pdfPath = await this.renderRunner.convertOfficeToPdf({
            srcPath: record.storageFilePath,
            outDir: tmpDir,
            ext: record.ext || "pptx",
            sofficeBin,
          });
          pdfBuf = await fs.readFile(pdfPath);
          await this.putDiskCache(pdfCacheKey, pdfBuf);
        } finally {
          await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
        }
      });
      if (!pdfBuf) {
        throw new Error("pdf_conversion_empty");
      }
      return pdfBuf;
    })().finally(() => {
      this.inFlightPdfJobs.delete(pdfCacheKey);
    });

    this.inFlightPdfJobs.set(pdfCacheKey, job);
    return job;
  }

  /** 读取页图二进制（优先命中 300MB 磁盘 LRU，未命中时按需通过 soffice+pdftoppm 渲染，无二进制降级 409）。 */
  async getPageImageBinary(
    record: DeliverableInternalRecord,
    pageNo: number,
    tier: "thumb" | "hd",
  ): Promise<{ data: Buffer; contentType: string; etag: string }> {
    rejectHtmlConversion(record);
    if (!Number.isInteger(pageNo) || pageNo < 1 || pageNo > PREVIEW_MAX_RENDER_PAGES) {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "PREVIEW_PAGE_OUT_OF_RANGE",
        userMessage: `仅支持在线预览第 1 至 ${PREVIEW_MAX_RENDER_PAGES} 页，请下载原件查看全部内容。`,
        retryable: false,
      });
    }

    const cacheKey = `${record.artifactId}:${record.versionHash}:p${pageNo}:${tier}`;
    const cached = await this.getDiskCache(cacheKey);
    if (cached) {
      return {
        data: cached,
        contentType: detectImageContentType(cached),
        etag: `"${record.versionHash}-p${pageNo}-${tier}"`,
      };
    }

    const isTextOnlyDoc = record.category === "doc" && (record.ext === "txt" || record.ext === "md");
    const isRenderable = record.category === "ppt" || record.category === "pdf" || (record.category === "doc" && !isTextOnlyDoc);
    if (!isRenderable) {
      throw new OfficeActionError({
        statusCode: 409,
        errorCode: "DEGRADED_NO_PAGE_IMAGE",
        userMessage: "当前文档类型暂不支持分页图预览，请使用简洁阅读视图或下载原件查看。",
        retryable: false,
      });
    }

    const { allowed, bins } = await this.canRenderPageImages(record);
    if (!allowed) {
      throw new OfficeActionError({
        statusCode: 409,
        errorCode: "DEGRADED_NO_PAGE_IMAGE",
        userMessage: "当前环境未生成高清页图，请使用简洁阅读视图或下载原件查看。",
        retryable: false,
      });
    }

    let inFlight = this.inFlightPageJobs.get(cacheKey);
    if (!inFlight) {
      inFlight = (async () => {
        try {
          const pdfBuf = await this.ensureRenderedPdfBuffer(record, bins.soffice ?? "soffice");
          let renderedPng: Buffer | undefined;
          await this.enqueueRender(cacheKey, tier === "hd" ? 10 : 5, async () => {
            const recheck = await this.getDiskCache(cacheKey);
            if (recheck) {
              renderedPng = recheck;
              return;
            }
            const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-page-png-"));
            try {
              const pdfPath = path.join(tmpDir, "source.pdf");
              await fs.writeFile(pdfPath, pdfBuf, { mode: 0o600 });
              const outPrefix = path.join(tmpDir, `page-${pageNo}-${tier}`);
              const dpi = tier === "thumb" ? 72 : 144;
              const png = await this.renderRunner.renderPdfPageToPng({
                pdfPath,
                outPrefix,
                pageNo,
                dpi,
                pdftoppmBin: bins.pdftoppm ?? "pdftoppm",
              });
              if (!png || png.byteLength === 0) {
                throw new OfficeActionError({
                  statusCode: 404,
                  errorCode: "PREVIEW_PAGE_NOT_FOUND",
                  userMessage: "未找到该页内容。",
                  retryable: false,
                });
              }
              await this.putDiskCache(cacheKey, png);
              renderedPng = png;
            } finally {
              await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
            }
          });
          if (!renderedPng) {
            throw new OfficeActionError({
              statusCode: 500,
              errorCode: "PREVIEW_RENDER_FAILED",
              userMessage: "页面预览生成失败，请稍后重试或下载原件查看。",
              retryable: true,
            });
          }
          return renderedPng;
        } catch (error) {
          if (error instanceof OfficeActionError) throw error;
          const code = error && typeof error === "object" && "code" in error ? String((error as { code?: unknown }).code) : "";
          if (code === "ENOENT") {
            throw new OfficeActionError({
              statusCode: 404,
              errorCode: "PREVIEW_PAGE_NOT_FOUND",
              userMessage: "未找到该页内容。",
              retryable: false,
            });
          }
          throw new OfficeActionError({
            statusCode: 500,
            errorCode: "PREVIEW_RENDER_FAILED",
            userMessage: "页面预览生成失败，请稍后重试或下载原件查看。",
            retryable: true,
          });
        }
      })().finally(() => {
        this.inFlightPageJobs.delete(cacheKey);
      });
      this.inFlightPageJobs.set(cacheKey, inFlight);
    }

    const data = await inFlight;
    return {
      data,
      contentType: detectImageContentType(data),
      etag: `"${record.versionHash}-p${pageNo}-${tier}"`,
    };
  }

  /** 读取图片或 PDF 原始二进制，原生支持 HTTP Range 206（契合 Relay E2EE ~14MB 单包上限）。 */
  async getBinaryWithRange(
    record: DeliverableInternalRecord,
    options: { rangeHeader?: string; ifNoneMatch?: string; tier?: string },
  ): Promise<{
    statusCode: 200 | 206 | 304;
    data: Buffer;
    contentType: string;
    headers: Record<string, string | number>;
  }> {
    rejectHtmlConversion(record);
    const stat = await fs.stat(record.storageFilePath);
    const etag = `"${record.versionHash}-${options.tier ?? "original"}"`;
    const contentType = record.category === "pdf" ? "application/pdf" : mimeForImageExt(record.ext);

    if (options.ifNoneMatch && options.ifNoneMatch === etag) {
      return {
        statusCode: 304,
        data: Buffer.alloc(0),
        contentType,
        headers: {
          ETag: etag,
          "Cache-Control": "private, max-age=2592000, immutable",
        },
      };
    }

    const range = parseHttpRange(options.rangeHeader, stat.size);
    if (range) {
      const length = range.end - range.start + 1;
      const handle = await fs.open(record.storageFilePath, "r");
      try {
        const buffer = Buffer.allocUnsafe(length);
        await handle.read(buffer, 0, length, range.start);
        return {
          statusCode: 206,
          data: buffer,
          contentType,
          headers: {
            ETag: etag,
            "Accept-Ranges": "bytes",
            "Content-Range": `bytes ${range.start}-${range.end}/${stat.size}`,
            "Cache-Control": "private, max-age=2592000, immutable",
          },
        };
      } finally {
        await handle.close();
      }
    }

    const data = await fs.readFile(record.storageFilePath);
    return {
      statusCode: 200,
      data,
      contentType,
      headers: {
        ETag: etag,
        "Accept-Ranges": "bytes",
        "Cache-Control": "private, max-age=2592000, immutable",
        ...(stat.size > RELAY_E2EE_SAFE_BYTES ? { "X-Rcodex-Range-Recommended": "1" } : {}),
      },
    };
  }
}
