import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { copyFile, lstat, mkdir, readdir, realpath, rm, stat } from "node:fs/promises";
import path from "node:path";
import { copyLocalFileAsBotAttachment } from "../bot-attachment-shared.js";
import type { SessionAttachment } from "../session.js";
import { ComputerUseError } from "./computer-use-errors.js";

const SAFE_SESSION_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const INCOMPLETE_EXT_RE = /\.(?:crdownload|part|tmp)$/i;
const DEFAULT_MAX_FILE_BYTES = 50 * 1024 * 1024;
const DEFAULT_MAX_TOTAL_BYTES = 200 * 1024 * 1024;
const MAX_LIST_FILES = 200;

export interface SandboxDownloadEntry {
  name: string;
  sizeBytes: number;
  mtime: string;
  sha256: string;
}

export interface SandboxExportedAttachment {
  attachmentId: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  attachment?: SessionAttachment;
}

export interface SandboxFileBridgeOptions {
  transfersDir: string;
  maxUploadFileBytes?: number;
  maxTransferTotalBytes?: number;
}

export type SandboxAttachmentSink = (input: {
  sourceAbsolutePath: string;
  fileName: string;
  sizeBytes: number;
  sha256: string;
}) => Promise<Omit<SandboxExportedAttachment, "sha256">>;

function assertSafeSessionId(sessionId: string): string {
  const clean = sessionId.trim();
  if (!SAFE_SESSION_ID_RE.test(clean)) {
    throw new ComputerUseError("COMPUTER_USE_NOT_FOUND");
  }
  return clean;
}

function assertSafeFileName(fileName: string): string {
  const trimmed = fileName.trim();
  if (
    !trimmed
    || trimmed === "."
    || trimmed === ".."
    || trimmed.length > 200
    || /[\\/\0\r\n]/.test(trimmed)
    || trimmed.startsWith(".")
    || INCOMPLETE_EXT_RE.test(trimmed)
  ) {
    throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
  }
  return trimmed;
}

function sanitizeUploadFileName(raw: string): string {
  const base = path.basename(raw.replace(/\\/g, "/"))
    .replace(/[\x00-\x1f\x7f\\/:*?"<>|]+/g, "_")
    .replace(/^\.+/, "")
    .trim()
    .slice(0, 160);
  return base || "upload.bin";
}

async function computeFileSha256(filePath: string): Promise<string> {
  return await new Promise<string>((resolve, reject) => {
    const hash = createHash("sha256");
    const stream = createReadStream(filePath);
    stream.on("data", (chunk: Buffer | string) => hash.update(chunk));
    stream.once("error", reject);
    stream.once("end", () => resolve(hash.digest("hex")));
  });
}

/**
 * Docker 轻量沙箱受控文件桥接器（WP-5）：
 * - 严格隔离 `<transfersDir>/<sessionId>/downloads` 与 `uploads`；
 * - 强制 `lstat` 拒绝符号链接/目录/设备文件 + `realpath` 双边界校验；
 * - 忽略 `.crdownload`/`.part`/`.tmp` 未完成下载，守住 50 MB 单文件与 200 MB 总配额；
 * - 复用 `copyLocalFileAsBotAttachment` 生成权威 `att_*` 附件。
 */
export class SandboxFileBridge {
  readonly transfersDir: string;
  readonly maxUploadFileBytes: number;
  readonly maxTransferTotalBytes: number;

  constructor(options: SandboxFileBridgeOptions) {
    this.transfersDir = path.resolve(options.transfersDir);
    this.maxUploadFileBytes = Math.max(1024, options.maxUploadFileBytes ?? DEFAULT_MAX_FILE_BYTES);
    this.maxTransferTotalBytes = Math.max(this.maxUploadFileBytes, options.maxTransferTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES);
  }

  private async resolveSessionSubdir(sessionId: string, sub: "downloads" | "uploads", createIfMissing: boolean): Promise<string | undefined> {
    const safeId = assertSafeSessionId(sessionId);
    const rootResolved = path.resolve(this.transfersDir);
    const target = path.resolve(rootResolved, safeId, sub);
    if (!target.startsWith(rootResolved + path.sep)) {
      throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
    }
    if (createIfMissing) {
      await mkdir(target, { recursive: true, mode: 0o700 });
    }
    const dirStat = await lstat(target).catch(() => undefined);
    if (!dirStat) return undefined;
    if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
      throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
    }
    const rootReal = await realpath(rootResolved);
    const targetReal = await realpath(target);
    if (!targetReal.startsWith(rootReal + path.sep)) {
      throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
    }
    return targetReal;
  }

  async listDownloads(sessionId: string): Promise<SandboxDownloadEntry[]> {
    const dirReal = await this.resolveSessionSubdir(sessionId, "downloads", false);
    if (!dirReal) return [];
    const entries = await readdir(dirReal, { withFileTypes: true }).catch(() => []);
    const out: SandboxDownloadEntry[] = [];
    for (const entry of entries) {
      if (out.length >= MAX_LIST_FILES) break;
      if (entry.isSymbolicLink() || !entry.isFile()) continue;
      if (entry.name.startsWith(".") || INCOMPLETE_EXT_RE.test(entry.name)) continue;
      const fullPath = path.join(dirReal, entry.name);
      const st = await lstat(fullPath).catch(() => undefined);
      if (!st || st.isSymbolicLink() || !st.isFile()) continue;
      const real = await realpath(fullPath).catch(() => undefined);
      if (!real || !real.startsWith(dirReal + path.sep)) continue;
      const sha256 = await computeFileSha256(real).catch(() => "");
      if (!sha256) continue;
      out.push({
        name: entry.name,
        sizeBytes: st.size,
        mtime: st.mtime.toISOString(),
        sha256,
      });
    }
    out.sort((a, b) => b.mtime.localeCompare(a.mtime));
    return out;
  }

  async resolveSafeDownloadFile(sessionId: string, fileName: string): Promise<{
    realPath: string;
    fileName: string;
    sizeBytes: number;
    sha256: string;
  }> {
    const safeName = assertSafeFileName(fileName);
    const dirReal = await this.resolveSessionSubdir(sessionId, "downloads", false);
    if (!dirReal) throw new ComputerUseError("COMPUTER_USE_NOT_FOUND");
    const candidate = path.resolve(dirReal, safeName);
    if (!candidate.startsWith(dirReal + path.sep)) {
      throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
    }
    const st = await lstat(candidate).catch(() => undefined);
    if (!st) throw new ComputerUseError("COMPUTER_USE_NOT_FOUND");
    if (st.isSymbolicLink() || !st.isFile()) {
      throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
    }
    const real = await realpath(candidate);
    if (!real.startsWith(dirReal + path.sep)) {
      throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
    }
    if (st.size <= 0 || st.size > this.maxUploadFileBytes) {
      throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
    }
    const sha256 = await computeFileSha256(real);
    return { realPath: real, fileName: safeName, sizeBytes: st.size, sha256 };
  }

  async importDownloadToAttachment(input: {
    sessionId: string;
    fileName: string;
    taskBotTarget?: { botId: string; attachmentsDir: string };
    sink?: SandboxAttachmentSink;
  }): Promise<SandboxExportedAttachment> {
    const resolved = await this.resolveSafeDownloadFile(input.sessionId, input.fileName);
    if (input.taskBotTarget) {
      const { attachment } = await copyLocalFileAsBotAttachment({
        sourceAbsolutePath: resolved.realPath,
        originalName: resolved.fileName,
        ownerField: "botId",
        ownerId: input.taskBotTarget.botId,
        attachmentsDir: input.taskBotTarget.attachmentsDir,
        relativePathSegments: ["taskbots", input.taskBotTarget.botId, "chat", "attachments"],
        errorPrefix: "taskbot",
        createError: () => new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED"),
        maxFileBytes: this.maxUploadFileBytes,
      });
      return {
        attachmentId: attachment.id,
        name: attachment.originalName,
        mimeType: attachment.mimeType,
        sizeBytes: attachment.size,
        sha256: resolved.sha256,
        attachment,
      };
    }
    if (!input.sink) {
      throw new ComputerUseError("COMPUTER_USE_UNAVAILABLE");
    }
    const exported = await input.sink({
      sourceAbsolutePath: resolved.realPath,
      fileName: resolved.fileName,
      sizeBytes: resolved.sizeBytes,
      sha256: resolved.sha256,
    });
    return { ...exported, sha256: resolved.sha256 };
  }

  async stageUploadFile(sessionId: string, sourcePath: string, displayName?: string): Promise<{
    containerPath: string;
    fileName: string;
    sizeBytes: number;
  }> {
    const srcStat = await lstat(sourcePath).catch(() => undefined);
    if (!srcStat || srcStat.isSymbolicLink() || !srcStat.isFile()) {
      throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
    }
    if (srcStat.size <= 0 || srcStat.size > this.maxUploadFileBytes) {
      throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
    }
    const uploadsDir = await this.resolveSessionSubdir(sessionId, "uploads", true);
    if (!uploadsDir) throw new ComputerUseError("COMPUTER_USE_VM_FAILED");

    // 校验总交换区配额
    let usedBytes = 0;
    for (const sub of ["uploads", "downloads"] as const) {
      const subDir = await this.resolveSessionSubdir(sessionId, sub, false);
      if (!subDir) continue;
      const items = await readdir(subDir, { withFileTypes: true }).catch(() => []);
      for (const it of items) {
        if (it.isSymbolicLink() || !it.isFile()) continue;
        const st = await stat(path.join(subDir, it.name)).catch(() => undefined);
        if (st) usedBytes += st.size;
      }
    }
    if (usedBytes + srcStat.size > this.maxTransferTotalBytes) {
      throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
    }

    const safeName = sanitizeUploadFileName(displayName || path.basename(sourcePath));
    const destPath = path.join(uploadsDir, safeName);
    await copyFile(sourcePath, destPath);
    return {
      containerPath: `/workspace/uploads/${safeName}`,
      fileName: safeName,
      sizeBytes: srcStat.size,
    };
  }

  async cleanupSession(sessionId: string): Promise<void> {
    if (!SAFE_SESSION_ID_RE.test(sessionId.trim())) return;
    const rootResolved = path.resolve(this.transfersDir);
    const target = path.resolve(rootResolved, sessionId.trim());
    if (!target.startsWith(rootResolved + path.sep)) return;
    const st = await lstat(target).catch(() => undefined);
    if (!st || st.isSymbolicLink()) return;
    await rm(target, { recursive: true, force: true }).catch(() => undefined);
  }

  async pruneStaleSessions(ttlMs = 30 * 60 * 1000, nowMs = Date.now()): Promise<number> {
    let removed = 0;
    const entries = await readdir(this.transfersDir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (!SAFE_SESSION_ID_RE.test(entry.name) || entry.isSymbolicLink() || !entry.isDirectory()) continue;
      const target = path.join(this.transfersDir, entry.name);
      const st = await lstat(target).catch(() => undefined);
      if (!st || st.isSymbolicLink()) continue;
      if (nowMs - st.mtimeMs >= ttlMs) {
        await rm(target, { recursive: true, force: true }).catch(() => undefined);
        removed += 1;
      }
    }
    return removed;
  }
}
