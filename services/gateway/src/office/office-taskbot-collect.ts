import fs from "node:fs/promises";
import path from "node:path";
import type { RemoteSession } from "../session.js";
import type { TaskBotService } from "../taskbot-service.js";
import { isPathWithinAllowedRoots } from "../workspace-path.js";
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
  nowMs?: number;
}

/**
 * 会话回合完成时统一采集办公成品：
 * - assistant 私有会话：优先 `ingestChangedFiles`，无 diff 时兜底扫描 `assistantWorkspacePath`；
 * - 数字员工（taskbot）：解析真实员工姓名作 `sourceBotName`；无 `turnFileChanges`（如 python3 生成 PPT）时，
 *   仅在目录位于数字员工自身隔离工作区/产物目录且非 Git 仓时触发有界扫描；
 * - 严禁递归扫描任何绑定了 `.git` 的研发代码仓目录。
 */
export async function collectSessionOfficeDeliverables(
  input: CollectSessionDeliverablesInput,
): Promise<number> {
  const { session, changedPaths, deliverablesIndex, taskBotService } = input;
  const nowMs = input.nowMs ?? Date.now();

  const isAssistant = session.sessionType === "assistant" && Boolean(session.assistantWorkspacePath);
  const isOfficeTaskBot = session.internalOrigin === "taskbot";

  if (!isAssistant && !isOfficeTaskBot) {
    return 0;
  }

  let sourceBotName = session.modelLabel || "智能助手";
  let sourceSessionId = session.id;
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

  let ingestedCount = 0;
  if (changedPaths.length > 0 && primaryChangedRoot) {
    const list = await deliverablesIndex
      .ingestChangedFiles({
        rootDir: primaryChangedRoot,
        filePaths: changedPaths,
        allowedExts: OFFICE_AUTO_INGEST_EXTS,
        maxFiles: 10,
        sourceSessionId,
        sourceBotName,
      })
      .catch(() => []);
    ingestedCount += list.length;
    if (ingestedCount > 0) return ingestedCount;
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
        sourceSessionId,
        sourceBotName,
      })
      .catch(() => []);
    ingestedCount += list.length;
  }

  return ingestedCount;
}
