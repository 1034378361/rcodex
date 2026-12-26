import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import type { DeliverablesIndex } from "./deliverables-index.js";
import type { OfficeLocalFoldersService } from "./office-local-folders-service.js";
import { assertNotSensitiveLocalFolder } from "./office-local-folders-store.js";
import { OfficeActionError } from "./office-types.js";

export const MAX_ARCHIVE_ITEMS = 20;
export const MAX_ARCHIVE_COLLISION_TRIES = 99;
const ARCHIVE_STREAM_CHUNK_BYTES = 64 * 1024;
const ARCHIVE_STEM_MAX_CHARS = 120;

export interface ArchiveSingleResult {
  artifactId: string;
  displayTitle: string;
  ok: boolean;
  savedFileName?: string;
  savedRelativePath?: string;
  renamed?: boolean;
  errorCode?: string;
  userMessage?: string;
}

export interface ArchiveBatchOutcome {
  httpStatus: number;
  body: {
    ok: boolean;
    status: "all_succeeded" | "partial_succeeded" | "all_failed";
    folderId: string;
    folderAlias: string;
    targetPath: string;
    savedCount: number;
    failedCount: number;
    results: ArchiveSingleResult[];
    errorCode?: string;
    userMessage?: string;
    retryable?: boolean;
  };
}

/** 净化归档文件名：剔除非法字符、前导点与 ~$ 锁前缀，确保带目标扩展名。 */
export function sanitizeArchiveFileName(displayTitle: string, ext: string): { stem: string; extSuffix: string } {
  const safeExt = ext.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 12);
  const extSuffix = safeExt ? `.${safeExt}` : "";
  let base = path.basename(displayTitle.replace(/\\/g, "/")).replace(/[\u0000-\u001f\u007f:*?"<>|]/g, "_").trim();
  if (extSuffix && base.toLowerCase().endsWith(extSuffix)) {
    base = base.slice(0, -extSuffix.length);
  }
  base = base.replace(/^[.\s~]+/, "").replace(/^\$+/, "").trim();
  if (!base || base === "." || base === "..") {
    base = "办公成果";
  }
  const stem = base.slice(0, ARCHIVE_STEM_MAX_CHARS).trim() || "办公成果";
  return { stem, extSuffix };
}

function mapArchiveErrno(error: unknown): { statusCode: number; errorCode: string; userMessage: string } {
  if (error instanceof OfficeActionError) {
    return { statusCode: error.statusCode, errorCode: error.errorCode, userMessage: error.userMessage };
  }
  const code = (error as NodeJS.ErrnoException)?.code;
  if (code === "EROFS") {
    return {
      statusCode: 403,
      errorCode: "LOCAL_ARCHIVE_READ_ONLY",
      userMessage: "该文件夹所在的硬盘或网络存储为只读状态，无法保存文件。",
    };
  }
  if (code === "EACCES" || code === "EPERM") {
    return {
      statusCode: 403,
      errorCode: "LOCAL_ARCHIVE_PERMISSION_DENIED",
      userMessage: "当前没有该文件夹的保存权限，请检查权限设置或更换目录。",
    };
  }
  if (code === "ENOSPC" || code === "EDQUOT") {
    return {
      statusCode: 507,
      errorCode: "LOCAL_ARCHIVE_NO_SPACE",
      userMessage: "目标硬盘空间不足，请清理空间或更换其他文件夹后重试。",
    };
  }
  if (code === "ENOENT" || code === "ENOTDIR") {
    return {
      statusCode: 404,
      errorCode: "LOCAL_FOLDER_UNAVAILABLE",
      userMessage: "目标文件夹已移动或暂时无法访问，请刷新后重试。",
    };
  }
  if (code === "ENAMETOOLONG") {
    return {
      statusCode: 400,
      errorCode: "LOCAL_ARCHIVE_NAME_TOO_LONG",
      userMessage: "文件名过长，无法保存到该目录。",
    };
  }
  if (code === "ELOOP") {
    return {
      statusCode: 403,
      errorCode: "LOCAL_SYMLINK_FORBIDDEN",
      userMessage: "出于安全保护，暂不支持保存到包含快捷方式或符号链接的位置。",
    };
  }
  return {
    statusCode: 500,
    errorCode: "LOCAL_ARCHIVE_FAILED",
    userMessage: "保存文件时遇到异常，请稍后重试。",
  };
}

/**
 * 四步内核级独占创建协议（O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW）：
 * - 绝不覆盖、绝不删除目标目录内任何已有文件；
 * - 同名自动避让 `文件名 (1).ext` ~ `(99)`；
 * - 64 KiB 分块流式写入并 sync，任何中断均 unlink 本次刚独占创建的半成品。
 */
async function writeExclusiveCopy(input: {
  sourcePath: string;
  targetDir: string;
  displayTitle: string;
  ext: string;
}): Promise<{ savedFileName: string; renamed: boolean }> {
  const { stem, extSuffix } = sanitizeArchiveFileName(input.displayTitle, input.ext);
  let destHandle: fsp.FileHandle | undefined;
  let destAbsPath = "";
  let savedFileName = "";
  let renamed = false;

  for (let attempt = 0; attempt <= MAX_ARCHIVE_COLLISION_TRIES; attempt += 1) {
    const candidateName = attempt === 0 ? `${stem}${extSuffix}` : `${stem} (${attempt})${extSuffix}`;
    const candidateAbs = path.join(input.targetDir, candidateName);
    try {
      destHandle = await fsp.open(
        candidateAbs,
        fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW ?? 0),
        0o644,
      );
      destAbsPath = candidateAbs;
      savedFileName = candidateName;
      renamed = attempt > 0;
      break;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code;
      if (code === "EEXIST") continue;
      if (code === "ELOOP") {
        throw new OfficeActionError({
          statusCode: 403,
          errorCode: "LOCAL_SYMLINK_FORBIDDEN",
          userMessage: "出于安全保护，暂不支持覆盖或写入快捷方式。",
          retryable: false,
        });
      }
      throw error;
    }
  }

  if (!destHandle || !destAbsPath) {
    throw new OfficeActionError({
      statusCode: 409,
      errorCode: "LOCAL_ARCHIVE_NAME_CONFLICT",
      userMessage: "该目录下同名文件过多，请更换子文件夹后再保存。",
      retryable: false,
    });
  }

  let srcHandle: fsp.FileHandle | undefined;
  try {
    srcHandle = await fsp.open(
      input.sourcePath,
      fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0),
    );
    const buffer = Buffer.allocUnsafe(ARCHIVE_STREAM_CHUNK_BYTES);
    let offset = 0;
    while (true) {
      const { bytesRead } = await srcHandle.read(buffer, 0, buffer.length, offset);
      if (bytesRead <= 0) break;
      await destHandle.write(buffer, 0, bytesRead, offset);
      offset += bytesRead;
    }
    await destHandle.sync();
    return { savedFileName, renamed };
  } catch (error) {
    await destHandle.close().catch(() => undefined);
    destHandle = undefined;
    // 仅清理本次刚由 O_EXCL 独占创建的残缺半成品，绝不触碰任何已有文件
    await fsp.unlink(destAbsPath).catch(() => undefined);
    throw error;
  } finally {
    if (srcHandle) await srcHandle.close().catch(() => undefined);
    if (destHandle) await destHandle.close().catch(() => undefined);
  }
}

export async function archiveDeliverablesToLocalFolder(input: {
  folderId: string;
  targetPath?: string;
  artifactIds: unknown;
  gatewayDataDir: string;
  localFoldersService: OfficeLocalFoldersService;
  deliverablesIndex?: DeliverablesIndex;
}): Promise<ArchiveBatchOutcome> {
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
      userMessage: "请选择要保存的成果文件。",
      retryable: false,
    });
  }
  const dedupedIds = [...new Set(input.artifactIds.filter((x): x is string => typeof x === "string" && x.trim().length > 0).map((x) => x.trim()))];
  if (dedupedIds.length === 0) {
    throw new OfficeActionError({
      statusCode: 400,
      errorCode: "INVALID_ARTIFACT_IDS",
      userMessage: "请至少选择 1 份成果文件。",
      retryable: false,
    });
  }
  if (dedupedIds.length > MAX_ARCHIVE_ITEMS) {
    throw new OfficeActionError({
      statusCode: 400,
      errorCode: "ARCHIVE_LIMIT_EXCEEDED",
      userMessage: `单次最多保存 ${MAX_ARCHIVE_ITEMS} 份成果文件，请分批操作。`,
      retryable: false,
    });
  }

  const targetDir = await input.localFoldersService.resolveSafeTarget(input.folderId, input.targetPath ?? "", "dir");
  if (targetDir.record.readOnly) {
    throw new OfficeActionError({
      statusCode: 403,
      errorCode: "LOCAL_ARCHIVE_READ_ONLY",
      userMessage: "该文件夹当前设为只读，暂不支持保存文件。",
      retryable: false,
    });
  }
  assertNotSensitiveLocalFolder(targetDir.realPath, input.gatewayDataDir);
  if (fs.existsSync(path.join(targetDir.realPath, "credentials.local.enc"))) {
    throw new OfficeActionError({
      statusCode: 403,
      errorCode: "LOCAL_FOLDER_FORBIDDEN",
      userMessage: "该系统目录受安全保护，请选择具体业务文件夹。",
      retryable: false,
    });
  }

  // 批量落盘前先做一次目录可写预检，避免只读挂载逐份报错
  try {
    await fsp.access(targetDir.realPath, fs.constants.W_OK | fs.constants.X_OK);
  } catch (error) {
    const mapped = mapArchiveErrno(error);
    throw new OfficeActionError({
      statusCode: mapped.statusCode,
      errorCode: mapped.errorCode,
      userMessage: mapped.userMessage,
      retryable: false,
    });
  }

  const results: ArchiveSingleResult[] = [];
  let savedCount = 0;
  let failedCount = 0;
  let firstError: { statusCode: number; errorCode: string; userMessage: string } | undefined;

  // 串行落盘，避免同批同名文件争抢序号与 NAS 写抖动
  for (const artifactId of dedupedIds) {
    const rec = await input.deliverablesIndex.getInternalRecord(artifactId);
    if (!rec) {
      failedCount += 1;
      const err = {
        statusCode: 404,
        errorCode: "DELIVERABLE_NOT_FOUND",
        userMessage: "未找到对应的成果文件。",
      };
      if (!firstError) firstError = err;
      results.push({ artifactId, displayTitle: artifactId, ok: false, errorCode: err.errorCode, userMessage: err.userMessage });
      continue;
    }

    try {
      const saved = await writeExclusiveCopy({
        sourcePath: rec.storageFilePath,
        targetDir: targetDir.realPath,
        displayTitle: rec.displayTitle,
        ext: rec.ext,
      });
      const savedRelativePath = targetDir.relativePath
        ? `${targetDir.relativePath}/${saved.savedFileName}`
        : saved.savedFileName;
      savedCount += 1;
      results.push({
        artifactId,
        displayTitle: rec.displayTitle,
        ok: true,
        savedFileName: saved.savedFileName,
        savedRelativePath,
        renamed: saved.renamed,
      });
    } catch (error) {
      failedCount += 1;
      const mapped = mapArchiveErrno(error);
      if (!firstError) firstError = mapped;
      results.push({
        artifactId,
        displayTitle: rec.displayTitle,
        ok: false,
        errorCode: mapped.errorCode,
        userMessage: mapped.userMessage,
      });
    }
  }

  const status = failedCount === 0 ? "all_succeeded" : savedCount > 0 ? "partial_succeeded" : "all_failed";
  const allFailed = status === "all_failed";
  return {
    httpStatus: allFailed ? (firstError?.statusCode ?? 500) : 200,
    body: {
      ok: !allFailed,
      status,
      folderId: targetDir.record.folderId,
      folderAlias: targetDir.record.alias,
      targetPath: targetDir.relativePath,
      savedCount,
      failedCount,
      results,
      ...(allFailed && firstError
        ? {
            errorCode: firstError.errorCode,
            userMessage: firstError.userMessage,
            retryable: false,
          }
        : {}),
    },
  };
}
