import fs from "node:fs/promises";
import path from "node:path";
import type { RemoteSession } from "../session.js";
import type { TaskBotService } from "../taskbot-service.js";
import { isPathWithinAllowedRoots } from "../workspace-path.js";
import type { DeliverablePublicView } from "./deliverables-index.js";
import type { DeliverablesIndex } from "./deliverables-index.js";

/** 自动采集仅收入正式办公成品（避免把过程 .md/.txt 笔记刷爆成果库）。 */
export const OFFICE_AUTO_INGEST_EXTS = new Set([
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
]);

/** 判定目录是否为 Git 仓库根目录（含 worktree 的 .git 文件）。 */
export async function isGitRepositoryRoot(dirPath: string): Promise<boolean> {
  try {
    await fs.lstat(path.join(dirPath, ".git"));
    return true;
  } catch {
    return false;
  }
}

export interface CollectSessionDeliverablesInput {
  session: RemoteSession;
  changedPaths: string[];
  deliverablesIndex: DeliverablesIndex;
  taskBotService?: Pick<TaskBotService, "findThreadBySessionId" | "store">;
  sourceThreadId?: string;
  sourceMessageId?: string;
  nowMs?: number;
}

/**
 * 会话回合完成时统一采集办公成品（返回权威入库列表，供对话内结构化成品卡片绑定）。
 * 热路径仅做 stat + SHA-256 + 索引登记，严禁调用 LibreOffice/Poppler。
 */
export async function collectSessionOfficeDeliverablesDetailed(
  input: CollectSessionDeliverablesInput,
): Promise<DeliverablePublicView[]> {
  const { session, changedPaths, deliverablesIndex, taskBotService } = input;
  const nowMs = input.nowMs ?? Date.now();

  const isAssistant = session.sessionType === "assistant" && Boolean(session.assistantWorkspacePath);
  const isOfficeTaskBot = session.internalOrigin === "taskbot";

  if (!isAssistant && !isOfficeTaskBot) {
    return [];
  }

  let sourceBotName = session.modelLabel || "智能助手";
  let sourceSessionId = session.id;
  let sourceThreadId = input.sourceThreadId;
  const sourceMessageId = input.sourceMessageId;
  const fallbackScanDirs: string[] = [];
  let primaryChangedRoot: string | undefined;

  if (isAssistant && session.assistantWorkspacePath) {
    primaryChangedRoot = session.assistantWorkspacePath;
    fallbackScanDirs.push(session.assistantWorkspacePath);
  } else if (isOfficeTaskBot) {
    const owner = taskBotService?.findThreadBySessionId(session.id);
    const bot = owner?.taskBotId
      ? await taskBotService!.store.getBot(owner.taskBotId).catch(() => undefined)
      : undefined;

    if (bot?.name?.trim()) {
      sourceBotName = bot.name.trim().slice(0, 64);
    }
    if (owner?.taskBotId) {
      sourceSessionId = `taskbot:${owner.taskBotId}`;
    }
    if (!sourceThreadId && owner?.threadId) {
      sourceThreadId = owner.threadId;
    }

    const sessionWs = session.workspacePath?.trim() ? path.resolve(session.workspacePath.trim()) : undefined;
    primaryChangedRoot = sessionWs;

    // 仅允许对数字员工自身隔离目录做兜底扫盘（且严格排除 Git 研发代码仓）。
    if (bot) {
      const botDir = path.resolve(taskBotService!.store.botDir(bot.id));
      const outputsDir = path.resolve(taskBotService!.store.outputsDir(bot.id));
      const allowedPrivateRoots = [botDir, outputsDir];

      const candidates = new Set<string>();
      if (sessionWs && sessionWs !== botDir && isPathWithinAllowedRoots(sessionWs, allowedPrivateRoots)) {
        candidates.add(sessionWs);
      }
      if (!bot.workspacePath?.trim()) {
        // 仅扫描专属产物目录 outputsDir，严禁把整个 botDir 加入兜底扫描（防止误采 chat/attachments 附件副本）。
        candidates.add(outputsDir);
      } else {
        const boundWs = path.resolve(bot.workspacePath.trim());
        if (boundWs !== botDir && isPathWithinAllowedRoots(boundWs, allowedPrivateRoots)) {
          candidates.add(boundWs);
        }
      }
      for (const dir of candidates) {
        if (!(await isGitRepositoryRoot(dir))) {
          fallbackScanDirs.push(dir);
        }
      }
    }
  }

  const collected: DeliverablePublicView[] = [];
  if (changedPaths.length > 0 && primaryChangedRoot) {
    const isManagedChangedRoot = fallbackScanDirs.some((dir) => path.resolve(dir) === path.resolve(primaryChangedRoot!))
      || (isAssistant && Boolean(session.assistantWorkspacePath));
    const list = await deliverablesIndex
      .ingestChangedFiles({
        rootDir: primaryChangedRoot,
        filePaths: changedPaths,
        allowedExts: OFFICE_AUTO_INGEST_EXTS,
        maxFiles: 10,
        excludeSideChatSubtree: isManagedChangedRoot,
        sourceSessionId,
        ...(sourceThreadId ? { sourceThreadId } : {}),
        ...(sourceMessageId ? { sourceMessageId } : {}),
        sourceBotName,
      })
      .catch(() => []);
    collected.push(...list);
    if (collected.length > 0) return collected;
  }

  const startedMs = session.lastTurnStartedAt ? Date.parse(session.lastTurnStartedAt) : NaN;
  const sinceMs = Number.isFinite(startedMs) ? startedMs : nowMs - 10 * 60 * 1000;
  for (const dirPath of fallbackScanDirs) {
    if (await isGitRepositoryRoot(dirPath)) continue;
    const list = await deliverablesIndex
      .scanAndIngestDirectory({
        dirPath,
        sinceMs,
        allowedExts: OFFICE_AUTO_INGEST_EXTS,
        maxFiles: 10,
        excludeSideChatSubtree: true,
        sourceSessionId,
        ...(sourceThreadId ? { sourceThreadId } : {}),
        ...(sourceMessageId ? { sourceMessageId } : {}),
        sourceBotName,
      })
      .catch(() => []);
    collected.push(...list);
  }

  return collected;
}

/** 兼容旧调用方与单测，仅返回本轮新入库成果条数。 */
export async function collectSessionOfficeDeliverables(
  input: CollectSessionDeliverablesInput,
): Promise<number> {
  const list = await collectSessionOfficeDeliverablesDetailed(input);
  return list.length;
}
