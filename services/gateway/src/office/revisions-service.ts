import { createHash, randomBytes } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import type { DeliverablePublicView, DeliverablesIndex } from "./deliverables-index.js";
import type { OfficeAuditLog } from "./office-audit-log.js";
import { OfficeActionError, resolveOfficeDataDir } from "./office-types.js";

export const REVISION_CHUNK_BYTES = 2 * 1024 * 1024;
export const REVISION_MAX_FILE_BYTES = 200 * 1024 * 1024;
export const REVISION_MAX_CONCURRENT_SESSIONS = 32;
export const REVISION_SESSION_TTL_MS = 30 * 60 * 1000;

export type RevisionSource = "local_wps_watch" | "manual_reupload";
export type RevisionResolution = "overwrite_new_version" | "save_as_new_artifact";

interface RevisionUploadSession {
  uploadId: string;
  artifactId: string;
  baseVersionHash: string;
  fileName: string;
  sizeBytes: number;
  expectedChunks: number;
  source: RevisionSource;
  receivedChunks: Set<number>;
  tempDir: string;
  expiresAtMs: number;
}

/**
 * 远程编辑分片回传与并发版本冲突服务（FR-L5-04）：
 * - 固定 2MB/片，契合 Relay E2EE ~14MB 单包上限；
 * - init 与 complete 双阶段均校验 baseVersionHash，命中并发修改一律返回 409 VERSION_CONFLICT。
 */
export class OfficeRevisionsService {
  readonly stagingDir: string;
  private readonly sessions = new Map<string, RevisionUploadSession>();

  constructor(
    dataDir: string,
    private readonly deliverablesIndex: DeliverablesIndex,
    private readonly auditLog?: OfficeAuditLog,
  ) {
    this.stagingDir = path.join(resolveOfficeDataDir(dataDir), "revision-uploads");
  }

  /** 启动时清理异常重启残留的分片临时目录。 */
  async purgeStaleUploadsOnStartup(): Promise<void> {
    this.sessions.clear();
    await fs.rm(this.stagingDir, { recursive: true, force: true }).catch(() => undefined);
  }

  private async pruneExpired(nowMs = Date.now()): Promise<void> {
    for (const [id, session] of this.sessions) {
      if (session.expiresAtMs <= nowMs) {
        this.sessions.delete(id);
        await fs.rm(session.tempDir, { recursive: true, force: true }).catch(() => undefined);
      }
    }
  }

  private buildConflictPayload(latest: {
    versionNum: number;
    updatedAt: string;
    originLabel: string;
  }): Record<string, unknown> {
    return {
      ok: false,
      errorCode: "VERSION_CONFLICT",
      userMessage: "该文件已有更新版本，请选择覆盖生成新版或另存为独立版本。",
      retryable: false,
      latestVersionNum: latest.versionNum,
      latestUpdatedAt: latest.updatedAt,
      latestOriginLabel: latest.originLabel,
      resolutionOptions: ["overwrite_new_version", "save_as_new_artifact"],
    };
  }

  async initRevision(input: {
    artifactId: string;
    baseVersionHash: string;
    sizeBytes: number;
    fileName: string;
    source: RevisionSource;
    allowConflictStaging?: boolean;
  }): Promise<
    | {
        conflict: true;
        statusCode: 409;
        body: Record<string, unknown>;
      }
    | {
        conflict: false;
        uploadId: string;
        chunkSizeBytes: number;
        totalChunks: number;
        expiresAt: string;
      }
  > {
    await this.pruneExpired();
    if (this.sessions.size >= REVISION_MAX_CONCURRENT_SESSIONS) {
      throw new OfficeActionError({
        statusCode: 429,
        errorCode: "REVISION_UPLOAD_BUSY",
        userMessage: "当前正在同步的修订较多，请稍后再试。",
        retryable: true,
      });
    }
    const base = await this.deliverablesIndex.getInternalRecord(input.artifactId);
    if (!base) {
      throw new OfficeActionError({
        statusCode: 404,
        errorCode: "DELIVERABLE_NOT_FOUND",
        userMessage: "未找到对应的成果文件。",
        retryable: false,
      });
    }
    const latest = (await this.deliverablesIndex.getLatestInGroupInternal(base.versionGroupId)) ?? base;
    if (!input.allowConflictStaging && input.baseVersionHash !== latest.versionHash) {
      await this.auditLog?.append({
        eventType: "revision_conflict",
        artifactId: latest.artifactId,
        targetSummary: latest.displayTitle,
        reason: "base_version_hash_mismatch_on_init",
      });
      return {
        conflict: true,
        statusCode: 409,
        body: this.buildConflictPayload(latest),
      };
    }

    if (!Number.isFinite(input.sizeBytes) || input.sizeBytes <= 0 || input.sizeBytes > REVISION_MAX_FILE_BYTES) {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "REVISION_SIZE_INVALID",
        userMessage: "修订文件大小须在 1 字节到 200 MB 之间。",
        retryable: false,
      });
    }

    const uploadId = `rev_${randomBytes(10).toString("hex")}`;
    const totalChunks = Math.ceil(input.sizeBytes / REVISION_CHUNK_BYTES);
    const tempDir = path.join(this.stagingDir, uploadId);
    await fs.mkdir(tempDir, { recursive: true });
    const expiresAtMs = Date.now() + REVISION_SESSION_TTL_MS;
    this.sessions.set(uploadId, {
      uploadId,
      artifactId: base.artifactId,
      baseVersionHash: input.baseVersionHash,
      fileName: path.basename(input.fileName || base.fileName),
      sizeBytes: Math.trunc(input.sizeBytes),
      expectedChunks: totalChunks,
      source: input.source,
      receivedChunks: new Set(),
      tempDir,
      expiresAtMs,
    });
    return {
      conflict: false,
      uploadId,
      chunkSizeBytes: REVISION_CHUNK_BYTES,
      totalChunks,
      expiresAt: new Date(expiresAtMs).toISOString(),
    };
  }

  async uploadChunk(uploadId: string, chunkIndex: number, data: Buffer): Promise<{ ok: true; received: number; total: number }> {
    await this.pruneExpired();
    const session = this.sessions.get(uploadId);
    if (!session) {
      throw new OfficeActionError({
        statusCode: 404,
        errorCode: "REVISION_UPLOAD_NOT_FOUND",
        userMessage: "修订上传会话已过期，请重新发起。",
        retryable: true,
      });
    }
    if (!Number.isInteger(chunkIndex) || chunkIndex < 0 || chunkIndex >= session.expectedChunks) {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "REVISION_CHUNK_INDEX_INVALID",
        userMessage: "分片序号无效。",
        retryable: false,
      });
    }
    if (data.byteLength <= 0 || data.byteLength > REVISION_CHUNK_BYTES) {
      throw new OfficeActionError({
        statusCode: 413,
        errorCode: "REVISION_CHUNK_SIZE_INVALID",
        userMessage: "单个分片大小超出 2 MB 上限。",
        retryable: false,
      });
    }
    await fs.writeFile(path.join(session.tempDir, `chunk-${chunkIndex}`), data, { mode: 0o600 });
    session.receivedChunks.add(chunkIndex);
    return { ok: true, received: session.receivedChunks.size, total: session.expectedChunks };
  }

  async completeRevision(input: {
    uploadId: string;
    resolution?: RevisionResolution;
    displayTitle?: string;
  }): Promise<
    | { conflict: true; statusCode: 409; body: Record<string, unknown> }
    | { conflict: false; deliverable: DeliverablePublicView; resolution: RevisionResolution }
  > {
    await this.pruneExpired();
    const session = this.sessions.get(input.uploadId);
    if (!session) {
      throw new OfficeActionError({
        statusCode: 404,
        errorCode: "REVISION_UPLOAD_NOT_FOUND",
        userMessage: "修订上传会话已过期，请重新发起。",
        retryable: true,
      });
    }
    if (session.receivedChunks.size !== session.expectedChunks) {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "REVISION_INCOMPLETE_CHUNKS",
        userMessage: "文件分片尚未上传完整，请继续上传后再提交。",
        retryable: true,
      });
    }

    const base = await this.deliverablesIndex.getInternalRecord(session.artifactId);
    if (!base) {
      throw new OfficeActionError({
        statusCode: 404,
        errorCode: "DELIVERABLE_NOT_FOUND",
        userMessage: "原成果文件已不存在。",
        retryable: false,
      });
    }
    const latest = (await this.deliverablesIndex.getLatestInGroupInternal(base.versionGroupId)) ?? base;
    if (session.baseVersionHash !== latest.versionHash && !input.resolution) {
      await this.auditLog?.append({
        eventType: "revision_conflict",
        artifactId: latest.artifactId,
        targetSummary: latest.displayTitle,
        reason: "base_version_hash_mismatch_on_complete",
      });
      return {
        conflict: true,
        statusCode: 409,
        body: this.buildConflictPayload(latest),
      };
    }

    // 流式合并分片并同步计算 SHA-256 哈希，避免 200 MB 合并触发 ~400 MB 瞬时堆峰
    await fs.mkdir(this.deliverablesIndex.filesDir, { recursive: true });
    const safeExt = path.extname(session.fileName).replace(/[^a-zA-Z0-9.]/g, "") || `.${base.ext}`;
    const storedPath = path.join(this.deliverablesIndex.filesDir, `${randomBytes(8).toString("hex")}${safeExt}`);
    const hash = createHash("sha256");
    let totalBytes = 0;
    const writeStream = createWriteStream(storedPath, { flags: "wx", mode: 0o600 });
    try {
      for (let i = 0; i < session.expectedChunks; i += 1) {
        const chunkPath = path.join(session.tempDir, `chunk-${i}`);
        const readStream = createReadStream(chunkPath);
        readStream.on("data", (chunk: Buffer | string) => {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          hash.update(buf);
          totalBytes += buf.byteLength;
        });
        await pipeline(readStream, writeStream, { end: false });
      }
      await new Promise<void>((resolve, reject) => {
        writeStream.once("error", reject);
        writeStream.end(() => resolve());
      });
    } catch (error) {
      writeStream.destroy();
      await fs.unlink(storedPath).catch(() => undefined);
      throw error;
    }
    const versionHash = hash.digest("hex").slice(0, 24);

    const resolution: RevisionResolution = input.resolution ?? "overwrite_new_version";
    const originLabel = session.source === "local_wps_watch" ? "WPS 同步修订" : "手动修订";
    const deliverable = await this.deliverablesIndex.registerArtifact({
      ...(resolution === "overwrite_new_version" ? { versionGroupId: base.versionGroupId } : {}),
      displayTitle:
        resolution === "save_as_new_artifact"
          ? input.displayTitle?.trim() || `${base.displayTitle}（副本）`
          : base.displayTitle,
      fileName: session.fileName,
      storageFilePath: storedPath,
      sizeBytes: totalBytes,
      versionHash,
      snippetPreview: base.snippetPreview,
      sourceSessionId: base.sourceSessionId,
      sourceBotName: base.sourceBotName,
      originLabel,
    });

    this.sessions.delete(session.uploadId);
    await fs.rm(session.tempDir, { recursive: true, force: true }).catch(() => undefined);
    await this.auditLog?.append({
      eventType: "revision_uploaded",
      artifactId: deliverable.artifactId,
      targetSummary: deliverable.displayTitle,
      note: resolution === "save_as_new_artifact" ? "冲突另存为独立版本" : originLabel,
    });

    return { conflict: false, deliverable, resolution };
  }
}
