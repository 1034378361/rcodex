import path from "node:path";
import {
  cleanupCopiedBotAttachmentPaths,
  copyLocalFileAsBotAttachment,
} from "../bot-attachment-shared.js";
import type { BotGroupService } from "../botgroup/botgroup-service.js";
import type { TaskBotService } from "../taskbot-service.js";
import { LOCAL_MAX_ATTACH_BYTES, mimeForLocalFileExt } from "./office-local-file-helpers.js";
import type {
  LocalAttachAttachment,
  OfficeLocalFoldersService,
  ResolvedLocalTarget,
} from "./office-local-folders-service.js";
import { OfficeActionError } from "./office-types.js";

export const LOCAL_ATTACH_BATCH_MAX_FILES = 10;
const LOCAL_ATTACH_BATCH_CONCURRENCY = 4;

export interface LocalAttachBatchFailedItem {
  relativePath: string;
  fileName: string;
  errorCode: string;
  userMessage: string;
}

/**
 * 原子批量免上传直转（上限 10 份）：
 * 阶段一全量预检（0 拷贝），任一失效立即中止并精确返回 failedItems；
 * 阶段二受控 4 并发直转，中途任意失败调用 cleanupCopiedBotAttachmentPaths 原子回滚零孤儿。
 */
export async function attachBatchOfficeLocalFiles(
  service: OfficeLocalFoldersService,
  input: {
    folderId: string;
    relativePaths: unknown;
    targetScope: unknown;
    botId?: unknown;
    groupId?: unknown;
    taskBotService?: TaskBotService;
    botGroupService?: BotGroupService;
  },
): Promise<LocalAttachAttachment[]> {
  const scope = typeof input.targetScope === "string" ? input.targetScope.trim() : "";
  if (scope !== "taskbot" && scope !== "botgroup") {
    throw new OfficeActionError({
      statusCode: 400,
      errorCode: "INVALID_TARGET_SCOPE",
      userMessage: "请选择要发送给哪位数字员工或协作群。",
      retryable: false,
    });
  }
  if (!Array.isArray(input.relativePaths)) {
    throw new OfficeActionError({
      statusCode: 400,
      errorCode: "INVALID_RELATIVE_PATHS",
      userMessage: "请选择要发送的本地文件。",
      retryable: false,
    });
  }
  const paths = [...new Set(input.relativePaths.filter((x): x is string => typeof x === "string" && x.trim().length > 0))];
  if (paths.length === 0) {
    throw new OfficeActionError({
      statusCode: 400,
      errorCode: "INVALID_RELATIVE_PATHS",
      userMessage: "请至少选择 1 个本地文件。",
      retryable: false,
    });
  }
  if (paths.length > LOCAL_ATTACH_BATCH_MAX_FILES) {
    throw new OfficeActionError({
      statusCode: 400,
      errorCode: "ATTACH_BATCH_LIMIT_EXCEEDED",
      userMessage: `单次最多同时发送 ${LOCAL_ATTACH_BATCH_MAX_FILES} 份本地文件。`,
      retryable: false,
    });
  }

  let ownerId = "";
  let attachmentsDir = "";
  let relativePathSegments: string[] = [];
  let urlPrefix = "";
  let ownerField: "botId" | "groupId" = "botId";
  let errorPrefix: "taskbot" | "botgroup" = "taskbot";

  if (scope === "taskbot") {
    const botId = typeof input.botId === "string" ? input.botId.trim() : "";
    if (!botId) throw new OfficeActionError({ statusCode: 400, errorCode: "MISSING_TARGET_BOT", userMessage: "请先选择数字员工。", retryable: false });
    if (!input.taskBotService) throw new OfficeActionError({ statusCode: 503, errorCode: "TASKBOT_SERVICE_UNAVAILABLE", userMessage: "数字员工服务暂不可用。", retryable: true });
    const bot = await input.taskBotService.store.getBot(botId).catch(() => undefined);
    if (!bot) throw new OfficeActionError({ statusCode: 404, errorCode: "TASKBOT_NOT_FOUND", userMessage: "未找到对应的数字员工。", retryable: false });
    ownerId = bot.id;
    attachmentsDir = input.taskBotService.store.chatAttachmentsDir(bot.id);
    relativePathSegments = [".rcodex", "taskbot-attachments", bot.id];
    urlPrefix = `/taskbots/${encodeURIComponent(bot.id)}/chat/attachments/`;
    ownerField = "botId";
    errorPrefix = "taskbot";
  } else {
    const groupId = typeof input.groupId === "string" ? input.groupId.trim() : "";
    if (!groupId) throw new OfficeActionError({ statusCode: 400, errorCode: "MISSING_TARGET_GROUP", userMessage: "请先选择协作群。", retryable: false });
    if (!input.botGroupService) throw new OfficeActionError({ statusCode: 503, errorCode: "BOTGROUP_SERVICE_UNAVAILABLE", userMessage: "协作群服务暂不可用。", retryable: true });
    const group = await input.botGroupService.getGroup(groupId).catch(() => undefined);
    if (!group) throw new OfficeActionError({ statusCode: 404, errorCode: "BOTGROUP_NOT_FOUND", userMessage: "未找到对应的协作群。", retryable: false });
    ownerId = group.id;
    attachmentsDir = input.botGroupService.store.attachmentsDir(group.id);
    relativePathSegments = [".rcodex", "attachments", group.id];
    urlPrefix = `/botgroups/${encodeURIComponent(group.id)}/attachments/`;
    ownerField = "groupId";
    errorPrefix = "botgroup";
  }

  // 阶段一：全量预检（0 拷贝）
  const validTargets: ResolvedLocalTarget[] = [];
  const failedItems: LocalAttachBatchFailedItem[] = [];
  let firstStatus = 400;
  for (const rel of paths) {
    const fallbackName = path.posix.basename(rel.replace(/\\/g, "/")) || rel;
    try {
      const target = await service.resolveSafeTarget(input.folderId, rel, "file");
      if (target.stat.size > LOCAL_MAX_ATTACH_BYTES) {
        throw new OfficeActionError({ statusCode: 413, errorCode: "ATTACHMENT_TOO_LARGE", userMessage: "单个文件超过 50 MB 上限。", retryable: false });
      }
      validTargets.push(target);
    } catch (error) {
      const err = error instanceof OfficeActionError
        ? error
        : new OfficeActionError({ statusCode: 400, errorCode: "LOCAL_FILE_UNAVAILABLE", userMessage: "文件暂时无法读取。", retryable: false });
      if (failedItems.length === 0) firstStatus = err.statusCode;
      failedItems.push({ relativePath: rel, fileName: fallbackName, errorCode: err.errorCode, userMessage: err.userMessage });
    }
  }
  if (failedItems.length > 0) {
    const sampleNames = failedItems.slice(0, 3).map((f) => f.fileName).join("、");
    throw new OfficeActionError({
      statusCode: firstStatus,
      errorCode: "ATTACH_BATCH_PREFLIGHT_FAILED",
      userMessage: `部分本地文件无法读取，已中止发送：${sampleNames}${failedItems.length > 3 ? " 等" : ""}`,
      retryable: false,
      details: { failedItems },
    });
  }

  // 阶段二：受控 4 并发直转 + 任意失败全量原子回滚
  const createCopyError = (message: string, code: string, statusCode: number) =>
    new OfficeActionError({ statusCode, errorCode: code.toUpperCase(), userMessage: message, retryable: false });
  const allCreatedPaths: string[] = [];
  const ordered: Array<LocalAttachAttachment | undefined> = new Array(validTargets.length);
  let cursor = 0;
  let firstCopyError: unknown;
  try {
    const worker = async () => {
      while (cursor < validTargets.length && firstCopyError === undefined) {
        const idx = cursor;
        cursor += 1;
        const target = validTargets[idx]!;
        try {
          const copied = await copyLocalFileAsBotAttachment({
            sourceAbsolutePath: target.realPath,
            originalName: target.fileName,
            mimeType: mimeForLocalFileExt(target.ext),
            ownerField,
            ownerId,
            attachmentsDir,
            relativePathSegments,
            errorPrefix,
            createError: createCopyError,
            maxFileBytes: LOCAL_MAX_ATTACH_BYTES,
          });
          allCreatedPaths.push(...copied.createdPaths);
          ordered[idx] = { ...copied.attachment, url: `${urlPrefix}${encodeURIComponent(copied.attachment.id)}` };
        } catch (error) {
          if (firstCopyError === undefined) firstCopyError = error;
          return;
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(LOCAL_ATTACH_BATCH_CONCURRENCY, validTargets.length) }, worker));
    if (firstCopyError !== undefined) throw firstCopyError;
    return ordered.filter((x): x is LocalAttachAttachment => Boolean(x));
  } catch (error) {
    await cleanupCopiedBotAttachmentPaths(allCreatedPaths);
    throw error;
  }
}
