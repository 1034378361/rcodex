import { randomBytes } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import JSZip from "jszip";
import type { DeliverableInternalRecord, DeliverablesIndex } from "./deliverables-index.js";
import { sanitizeArchiveFileName } from "./office-local-archive-service.js";
import { OfficeActionError, resolveOfficeDataDir } from "./office-types.js";

export const DELIVERABLES_ZIP_MAX_FILES = 20;
export const DELIVERABLES_ZIP_MAX_RAW_BYTES = 100 * 1024 * 1024;
export const ZIP_EXPORT_TTL_MS = 10 * 60 * 1000;
export const ZIP_EXPORT_MAX_COUNT = 16;
export const ZIP_EXPORT_MAX_TOTAL_BYTES = 300 * 1024 * 1024;
export const ZIP_EXPORT_MAX_CONCURRENT_BUILDS = 2;
export const ZIP_EXPORT_ID_RE = /^zip_[a-f0-9]{12}$/;
export const ZIP_RELAY_E2EE_SAFE_BYTES = 14 * 1024 * 1024;

const ZIP_EXPORTS_DIR_NAME = ".zip-exports";
const ALREADY_COMPRESSED_EXTS = new Set([
  "pptx", "xlsx", "docx", "pdf", "png", "jpg", "jpeg", "webp", "gif", "zip", "gz", "mp4",
]);

interface ZipExportRecord {
  exportId: string;
  fileName: string;
  filePath: string;
  totalBytes: number;
  fileCount: number;
  createdAtMs: number;
  expiresAtMs: number;
}

export interface ZipPrepareResult {
  exportId: string;
  fileName: string;
  totalBytes: number;
  fileCount: number;
  downloadUrl: string;
  chunkedRecommended: boolean;
  expiresAt: string;
}

function buildDefaultArchiveName(raw?: unknown): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  const fallback = `办公成果_${y}${m}${d}.zip`;
  if (typeof raw !== "string" || !raw.trim()) return fallback;
  const cleaned = path.basename(raw.replace(/\\/g, "/"))
    .replace(/[\u0000-\u001f\u007f:*?"<>|]/g, "_")
    .replace(/\.zip$/i, "")
    .trim()
    .slice(0, 60);
  return cleaned ? `${cleaned}.zip` : fallback;
}

/** 计算大小写不敏感不重名的包内文件名（优先区分版本号，其次可读序号）。 */
function allocateZipEntryName(rec: DeliverableInternalRecord, usedLower: Set<string>): string {
  const { stem, extSuffix } = sanitizeArchiveFileName(rec.displayTitle, rec.ext);
  const direct = `${stem}${extSuffix}`;
  if (!usedLower.has(direct.toLowerCase())) {
    usedLower.add(direct.toLowerCase());
    return direct;
  }
  const versioned = `${stem}_v${rec.versionNum}${extSuffix}`;
  if (!usedLower.has(versioned.toLowerCase())) {
    usedLower.add(versioned.toLowerCase());
    return versioned;
  }
  for (let i = 1; i <= 999; i += 1) {
    const numbered = `${stem} (${i})${extSuffix}`;
    if (!usedLower.has(numbered.toLowerCase())) {
      usedLower.add(numbered.toLowerCase());
      return numbered;
    }
  }
  const fallback = `${stem}_${rec.artifactId.slice(-6)}${extSuffix}`;
  usedLower.add(fallback.toLowerCase());
  return fallback;
}

/**
 * 成果多选两段式流式 ZIP 打包服务（零新依赖复用 jszip）：
 * - generateNodeStream 流式写盘（峰值堆内存 < 16 MB）；
 * - 已压缩格式走 STORE，纯文本走 DEFLATE level 6；
 * - 临时包独立目录 10 分钟 TTL / 16 份 / 300 MB 治理 + HTTP Range 206 破除 Relay E2EE 14 MB 上限。
 */
export class OfficeDeliverablesZipService {
  readonly exportsDir: string;
  private readonly records = new Map<string, ZipExportRecord>();
  private readonly ttlMs: number;
  private readonly maxConcurrentBuilds: number;
  private readonly maxTotalBytes: number;
  private activeBuilds = 0;

  constructor(
    dataDir: string,
    options?: {
      ttlMs?: number;
      maxConcurrentBuilds?: number;
      maxTotalBytes?: number;
    },
  ) {
    this.exportsDir = path.join(resolveOfficeDataDir(dataDir), ZIP_EXPORTS_DIR_NAME);
    this.ttlMs = options?.ttlMs ?? ZIP_EXPORT_TTL_MS;
    this.maxConcurrentBuilds = Math.max(1, options?.maxConcurrentBuilds ?? ZIP_EXPORT_MAX_CONCURRENT_BUILDS);
    this.maxTotalBytes = Math.max(1, options?.maxTotalBytes ?? ZIP_EXPORT_MAX_TOTAL_BYTES);
  }

  /** 启动时清理残留临时压缩包。 */
  async purgeAllOnStartup(): Promise<void> {
    this.records.clear();
    await fsp.rm(this.exportsDir, { recursive: true, force: true }).catch(() => undefined);
  }

  private async pruneExpiredAndOverflow(
    nowMs: number,
    options?: { protectExportId?: string; reserveSlot?: boolean },
  ): Promise<void> {
    const expiredIds: string[] = [];
    for (const [id, rec] of this.records.entries()) {
      if (id === options?.protectExportId) continue;
      if (rec.expiresAtMs <= nowMs) expiredIds.push(id);
    }
    for (const id of expiredIds) {
      const rec = this.records.get(id);
      this.records.delete(id);
      if (rec) await fsp.unlink(rec.filePath).catch(() => undefined);
    }

    // 超出份数或总容量上限时按创建顺序淘汰最旧条目（保护刚生成的新包不被立即回收）
    const ordered = [...this.records.values()].sort((a, b) => a.createdAtMs - b.createdAtMs);
    let totalBytes = ordered.reduce((sum, r) => sum + r.totalBytes, 0);
    let count = ordered.length;
    const countLimit = options?.reserveSlot ? ZIP_EXPORT_MAX_COUNT - 1 : ZIP_EXPORT_MAX_COUNT;
    for (const rec of ordered) {
      if (count <= countLimit && totalBytes <= this.maxTotalBytes) break;
      if (rec.exportId === options?.protectExportId) continue;
      this.records.delete(rec.exportId);
      await fsp.unlink(rec.filePath).catch(() => undefined);
      totalBytes -= rec.totalBytes;
      count -= 1;
    }
  }

  async prepareZip(input: {
    artifactIds: unknown;
    archiveName?: unknown;
    deliverablesIndex?: DeliverablesIndex;
  }): Promise<ZipPrepareResult> {
    if (!input.deliverablesIndex) {
      throw new OfficeActionError({
        statusCode: 503,
        errorCode: "DELIVERABLES_UNAVAILABLE",
        userMessage: "成果库服务暂不可用。",
        retryable: true,
      });
    }
    if (!Array.isArray(input.artifactIds)) {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "INVALID_ARTIFACT_IDS",
        userMessage: "请选择要打包下载的成果文件。",
        retryable: false,
      });
    }
    const ids = [...new Set(input.artifactIds.filter((x): x is string => typeof x === "string" && x.trim().length > 0).map((x) => x.trim()))];
    if (ids.length === 0) {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "INVALID_ARTIFACT_IDS",
        userMessage: "请至少选择 1 份成果文件。",
        retryable: false,
      });
    }
    if (ids.length > DELIVERABLES_ZIP_MAX_FILES) {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "ZIP_FILES_LIMIT_EXCEEDED",
        userMessage: `单次打包最多支持 ${DELIVERABLES_ZIP_MAX_FILES} 份成果文件，请分批下载。`,
        retryable: false,
      });
    }

    // 前置完整性校验：任一缺失即返回 404 DELIVERABLE_FILE_MISSING + missingTitles
    const missingTitles: string[] = [];
    const validRecords: DeliverableInternalRecord[] = [];
    let rawTotalBytes = 0;

    for (const id of ids) {
      const rec = await input.deliverablesIndex.getInternalRecord(id);
      if (!rec) {
        missingTitles.push(id);
        continue;
      }
      try {
        const handle = await fsp.open(rec.storageFilePath, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
        try {
          const st = await handle.stat();
          if (!st.isFile()) {
            missingTitles.push(rec.displayTitle);
            continue;
          }
          rawTotalBytes += st.size;
          validRecords.push(rec);
        } finally {
          await handle.close();
        }
      } catch {
        missingTitles.push(rec.displayTitle);
      }
    }

    if (missingTitles.length > 0) {
      throw new OfficeActionError({
        statusCode: 404,
        errorCode: "DELIVERABLE_FILE_MISSING",
        userMessage: `部分文件已不在存储位置，请取消勾选后重试：${missingTitles.slice(0, 3).join("、")}${missingTitles.length > 3 ? " 等" : ""}`,
        retryable: false,
        details: { missingTitles },
      });
    }
    if (rawTotalBytes > DELIVERABLES_ZIP_MAX_RAW_BYTES) {
      throw new OfficeActionError({
        statusCode: 413,
        errorCode: "ZIP_SIZE_LIMIT_EXCEEDED",
        userMessage: "所选成果总大小超过 100 MB 打包上限，请减少勾选数量或分批下载。",
        retryable: false,
      });
    }

    if (this.activeBuilds >= this.maxConcurrentBuilds) {
      throw new OfficeActionError({
        statusCode: 429,
        errorCode: "ZIP_BUILD_BUSY",
        userMessage: "当前正在打包其他成果压缩包，请稍后再试。",
        retryable: true,
      });
    }

    this.activeBuilds += 1;
    try {
      const nowMs = Date.now();
      await this.pruneExpiredAndOverflow(nowMs, { reserveSlot: true });
      await fsp.mkdir(this.exportsDir, { recursive: true, mode: 0o700 });

      const zip = new JSZip();
      const usedLower = new Set<string>();
      for (const rec of validRecords) {
        const entryName = allocateZipEntryName(rec, usedLower);
        const isCompressed = ALREADY_COMPRESSED_EXTS.has(rec.ext.toLowerCase());
        zip.file(entryName, fs.createReadStream(rec.storageFilePath), {
          compression: isCompressed ? "STORE" : "DEFLATE",
          ...(isCompressed ? {} : { compressionOptions: { level: 6 } }),
        });
      }

      const exportId = `zip_${randomBytes(6).toString("hex")}`;
      const filePath = path.join(this.exportsDir, `${exportId}.zip`);
      const fileName = buildDefaultArchiveName(input.archiveName);

      try {
        const readStream = zip.generateNodeStream({ type: "nodebuffer", streamFiles: true });
        const writeStream = fs.createWriteStream(filePath, { flags: "wx", mode: 0o600 });
        await pipeline(readStream, writeStream);
      } catch (error) {
        await fsp.unlink(filePath).catch(() => undefined);
        throw new OfficeActionError({
          statusCode: 500,
          errorCode: "ZIP_BUILD_FAILED",
          userMessage: "打包压缩文件时遇到异常，请稍后重试。",
          retryable: true,
        });
      }

      const stat = await fsp.stat(filePath);
      const expiresAtMs = nowMs + this.ttlMs;
      this.records.set(exportId, {
        exportId,
        fileName,
        filePath,
        totalBytes: stat.size,
        fileCount: validRecords.length,
        createdAtMs: nowMs,
        expiresAtMs,
      });
      // 写盘登记后再次执行配额淘汰，守住 300 MB / 16 份总配额
      await this.pruneExpiredAndOverflow(Date.now(), { protectExportId: exportId, reserveSlot: false });

      return {
        exportId,
        fileName,
        totalBytes: stat.size,
        fileCount: validRecords.length,
        downloadUrl: `/office/deliverables/zip/${exportId}`,
        chunkedRecommended: stat.size > ZIP_RELAY_E2EE_SAFE_BYTES,
        expiresAt: new Date(expiresAtMs).toISOString(),
      };
    } finally {
      this.activeBuilds = Math.max(0, this.activeBuilds - 1);
    }
  }

  async getExportMeta(exportId: string): Promise<ZipExportRecord> {
    if (!ZIP_EXPORT_ID_RE.test(exportId)) {
      throw new OfficeActionError({
        statusCode: 404,
        errorCode: "ZIP_EXPORT_NOT_FOUND",
        userMessage: "打包文件已过期或不存在，请重新打包下载。",
        retryable: false,
      });
    }
    const rec = this.records.get(exportId);
    if (!rec || rec.expiresAtMs <= Date.now()) {
      if (rec) {
        this.records.delete(exportId);
        await fsp.unlink(rec.filePath).catch(() => undefined);
      }
      throw new OfficeActionError({
        statusCode: 404,
        errorCode: "ZIP_EXPORT_EXPIRED",
        userMessage: "打包文件已过期，请重新点击打包下载。",
        retryable: false,
      });
    }
    return rec;
  }

  async readExportBytes(rec: ZipExportRecord, range?: { start: number; end: number }): Promise<Buffer> {
    const handle = await fsp.open(rec.filePath, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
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
}
