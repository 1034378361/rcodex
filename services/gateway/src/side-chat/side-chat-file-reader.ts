import { createHash } from "node:crypto";
import { constants as fsConstants } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import {
  SIDE_CHAT_DRAFT_FILE_MAX_BYTES,
  SIDE_CHAT_DRAFT_ROOT_MAX_BYTES,
  SIDE_CHAT_DRAFT_TTL_MS,
  SideChatError,
  truncateCodePoints,
} from "./side-chat-types.js";

const SENSITIVE_FILE_RE = /(?:^|\/)(?:\.env(?:\..*)?|secrets\.json|credentials\.json|auth\.json|\.git|\.ssh|id_rsa|id_ed25519)(?:$|\/)/i;
const SAFE_PROJECT_SCOPE_RE = /^[A-Za-z0-9._-]{1,64}$/;
const SAFE_DRAFT_FILE_RE = /^[A-Za-z0-9._\u4e00-\u9fff-]{1,120}$/;

export function normalizeProjectScopeSegment(boundProjectId?: string): string {
  const raw = boundProjectId?.trim();
  if (!raw) return "_default";
  // 绝对/相对路径统一 resolve 后做 SHA-256 前缀哈希，避免路径泄露与分隔符碰撞。
  if (raw.includes("/") || raw.includes("\\")) {
    const resolved = path.resolve(raw);
    return `p_${createHash("sha256").update(resolved).digest("hex").slice(0, 16)}`;
  }
  const safe = raw.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 64);
  return SAFE_PROJECT_SCOPE_RE.test(safe) && safe !== "." && safe !== ".." ? safe : "_default";
}

/** 统一解析私聊权威项目槽键（供 side-chat-service、taskbot-files、index.ts 共同消费）。 */
export function resolveCanonicalTaskBotProjectKey(bot: {
  boundProjectId?: string;
  workspacePath?: string;
}): string | undefined {
  const bp = bot.boundProjectId?.trim();
  if (bp) return bp;
  const wp = bot.workspacePath?.trim();
  return wp ? path.resolve(wp) : undefined;
}

/** 旁聊只读读取 TaskBot primary.json 的受控体积上限（4 MiB，覆盖老私聊大线程并防 OOM）。 */
export const SIDE_CHAT_PRIMARY_THREAD_MAX_BYTES = 4 * 1024 * 1024;

/** 统一返回 TaskBot 主对话真实落盘路径（与 TaskBotStore.chatThreadPath(botId, "primary") 对齐）。 */
export function resolveTaskBotPrimaryThreadPath(homeDir: string): string {
  return path.join(homeDir, "chat", "primary.json");
}

/** 锁外只读提取 primary.json 的 boundProjectId 与 contextEpoch，零建线程、零写盘。 */
export async function readPrimaryThreadMetaReadOnly(homeDir: string): Promise<{ boundProjectId?: string; contextEpoch: number }> {
  const primaryPath = resolveTaskBotPrimaryThreadPath(homeDir);
  const handle = await fs.open(primaryPath, "r").catch(() => undefined);
  if (!handle) return { contextEpoch: 0 };
  try {
    const st = await handle.stat();
    if (!st.isFile() || st.size > SIDE_CHAT_PRIMARY_THREAD_MAX_BYTES) return { contextEpoch: 0 };
    const buf = Buffer.allocUnsafe(st.size);
    const { bytesRead } = await handle.read(buf, 0, st.size, 0);
    const parsed = JSON.parse(buf.subarray(0, bytesRead).toString("utf8")) as Record<string, unknown>;
    const boundProjectId = typeof parsed.boundProjectId === "string" && parsed.boundProjectId.trim()
      ? parsed.boundProjectId.trim()
      : undefined;
    const contextEpoch = typeof parsed.contextEpoch === "number" && Number.isSafeInteger(parsed.contextEpoch)
      ? parsed.contextEpoch
      : 0;
    return { boundProjectId, contextEpoch };
  } catch {
    return { contextEpoch: 0 };
  } finally {
    await handle.close().catch(() => undefined);
  }
}

export async function readPrimaryBoundProjectIdReadOnly(homeDir: string): Promise<string | undefined> {
  return (await readPrimaryThreadMetaReadOnly(homeDir)).boundProjectId;
}

/** 判定任意绝对路径是否落入 homeDir/workspace/side-chat/ 子树（无视访问 scope 参数）。 */
export function isSideChatHomePath(absPath: string, homeDir: string): boolean {
  const scRoot = path.resolve(homeDir, "workspace", "side-chat");
  const resolved = path.resolve(absPath);
  return resolved === scRoot || resolved.startsWith(scRoot + path.sep);
}

/**
 * 精确判定 targetPath 是否位于「已登记的托管交付根下的 side-chat/ 子树」。
 * 普通业务代码仓中的同名 side-chat/ 目录绝不受影响。
 */
export function isWithinManagedSideChatSubtree(managedRoot: string, targetPath: string): boolean {
  const resolvedRoot = path.resolve(managedRoot);
  const sideChatDir = path.join(resolvedRoot, "side-chat");
  const resolvedTarget = path.resolve(targetPath);
  return resolvedTarget === sideChatDir || resolvedTarget.startsWith(sideChatDir + path.sep);
}

/**
 * 使用 O_NOFOLLOW 打开句柄并复核 realpath + dev/ino 身份，防软链跟随与 TOCTOU 并发替换。
 */
export async function readFileNoFollowVerified(
  rootDir: string,
  relativePath: string,
  maxBytes = 64 * 1024,
): Promise<{ content: string; sizeBytes: number; realPath: string }> {
  const cleaned = relativePath.replace(/\\/g, "/").replace(/^\/+/, "");
  if (!cleaned || cleaned.split("/").some((s) => !s || s === "." || s === "..")) {
    throw new SideChatError({ statusCode: 403, errorCode: "side_chat_file_escape", userMessage: "文件路径非法。" });
  }
  if (SENSITIVE_FILE_RE.test(cleaned)) {
    throw new SideChatError({ statusCode: 403, errorCode: "side_chat_file_forbidden", userMessage: "安全策略禁止读取该文件。" });
  }
  const realRoot = await fs.realpath(rootDir).catch(() => {
    throw new SideChatError({ statusCode: 404, errorCode: "side_chat_file_not_found", userMessage: "未读取到该文件。" });
  });
  const candidate = path.resolve(realRoot, cleaned);
  if (!candidate.startsWith(realRoot + path.sep)) {
    throw new SideChatError({ statusCode: 403, errorCode: "side_chat_file_escape", userMessage: "文件路径越出授权目录。" });
  }
  const lstat = await fs.lstat(candidate).catch(() => {
    throw new SideChatError({ statusCode: 404, errorCode: "side_chat_file_not_found", userMessage: "未读取到该文件。" });
  });
  if (lstat.isSymbolicLink() || !lstat.isFile()) {
    throw new SideChatError({ statusCode: 403, errorCode: "side_chat_file_symlink", userMessage: "禁止读取符号链接或非普通文件。" });
  }
  const realTarget = await fs.realpath(candidate).catch(() => {
    throw new SideChatError({ statusCode: 404, errorCode: "side_chat_file_not_found", userMessage: "未读取到该文件。" });
  });
  if (!realTarget.startsWith(realRoot + path.sep)) {
    throw new SideChatError({ statusCode: 403, errorCode: "side_chat_file_escape", userMessage: "文件路径越出授权目录。" });
  }

  const openFlags = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0);
  const handle = await fs.open(realTarget, openFlags);
  try {
    const fstat = await handle.stat();
    if (!fstat.isFile() || fstat.dev !== lstat.dev || fstat.ino !== lstat.ino) {
      throw new SideChatError({
        statusCode: 403,
        errorCode: "side_chat_file_race",
        userMessage: "文件在读取期间发生变化，已中止读取。",
      });
    }
    const readLen = Math.min(fstat.size, maxBytes);
    const buf = Buffer.allocUnsafe(readLen);
    const { bytesRead } = await handle.read(buf, 0, readLen, 0);
    const slice = buf.subarray(0, bytesRead);
    if (slice.includes(0)) {
      throw new SideChatError({ statusCode: 400, errorCode: "side_chat_file_binary", userMessage: "不支持读取二进制文件摘录。" });
    }
    return {
      content: truncateCodePoints(slice.toString("utf8"), 6_000),
      sizeBytes: fstat.size,
      realPath: realTarget,
    };
  } finally {
    await handle.close().catch(() => undefined);
  }
}

export interface SideChatDraftLease {
  managedRoot: string;
  draftRoot: string;
  turnDir: string;
  turnId: string;
  projectScope?: string;
  closed: boolean;
}

interface RegisteredDraftEntry {
  realPath: string;
  turnId: string;
  projectScope?: string;
  sizeBytes: number;
  createdAtMs: number;
}

/**
 * 托管 `side-chat/` 草稿目录管理器（v1.5 §0.1 / §6 / §7）：
 * - 协作群：`<groupWorkspaceDir>/side-chat/<turnId>/`
 * - 智能体私聊：`<botDir>/workspace/side-chat/<projectScope>/<turnId>/`（严格使用 home 根，禁写绑定项目）
 * - 每托管根 50 MiB 并发计容、单文件写期 10 MiB 上限、超 7 天仅惰性清理已登记且空闲的旁聊文件。
 */
export class SideChatDraftManager {
  private readonly managedRoots = new Set<string>();
  private readonly rootLocks = new Map<string, Promise<unknown>>();
  private readonly registry = new Map<string, Map<string, RegisteredDraftEntry>>();
  private readonly activeTurnDirs = new Set<string>();
  private readonly now: () => number;

  constructor(options: { now?: () => number } = {}) {
    this.now = options.now ?? (() => Date.now());
  }

  registerManagedRoot(rootDir: string): string {
    const resolved = path.resolve(rootDir);
    this.managedRoots.add(resolved);
    return resolved;
  }

  isManagedSideChatPath(targetPath: string): boolean {
    for (const root of this.managedRoots) {
      if (isWithinManagedSideChatSubtree(root, targetPath)) return true;
    }
    return false;
  }

  private runWithRootLock<T>(root: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.rootLocks.get(root) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    this.rootLocks.set(root, next.then(() => undefined, () => undefined));
    return next;
  }

  async allocateTurnDir(input: {
    scopeType: "taskbot" | "botgroup";
    managedBaseDir: string;
    boundProjectId?: string;
    turnId: string;
  }): Promise<SideChatDraftLease> {
    const safeTurn = input.turnId.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 64);
    const managedRoot = this.registerManagedRoot(
      input.scopeType === "taskbot"
        ? path.join(input.managedBaseDir, "workspace")
        : input.managedBaseDir,
    );
    const projectScope = input.scopeType === "taskbot"
      ? normalizeProjectScopeSegment(input.boundProjectId)
      : undefined;
    const draftRoot = projectScope
      ? path.join(managedRoot, "side-chat", projectScope)
      : path.join(managedRoot, "side-chat");
    const turnDir = path.join(draftRoot, safeTurn);
    await fs.mkdir(turnDir, { recursive: true, mode: 0o700 });
    this.activeTurnDirs.add(turnDir);
    return {
      managedRoot,
      draftRoot,
      turnDir,
      turnId: input.turnId,
      projectScope,
      closed: false,
    };
  }

  releaseTurnLease(lease: SideChatDraftLease): void {
    lease.closed = true;
    this.activeTurnDirs.delete(lease.turnDir);
  }

  private async computeRootUsedBytes(managedRoot: string): Promise<number> {
    const entries = this.registry.get(managedRoot);
    if (!entries) return 0;
    let total = 0;
    for (const [key, entry] of entries) {
      const st = await fs.lstat(entry.realPath).catch(() => undefined);
      if (!st || !st.isFile()) {
        entries.delete(key);
        continue;
      }
      entry.sizeBytes = st.size;
      total += st.size;
    }
    return total;
  }

  /**
   * 写入并登记本轮受控草稿文件：
   * - 取消/超时/切项目后立即拒写（不发布迟到文件）；
   * - 单文件实时 ≤ 10 MiB，托管根并发总计 ≤ 50 MiB；
   * - O_NOFOLLOW 独占写 + 句柄身份复核；失败绝不回退写项目主目录。
   */
  async publishDraftFile(
    lease: SideChatDraftLease,
    fileName: string,
    content: Buffer | string,
  ): Promise<{ path: string; sizeBytes: number; relativeFromManagedRoot: string }> {
    const safeName = path.basename(fileName.trim());
    if (!safeName || !SAFE_DRAFT_FILE_RE.test(safeName) || safeName === "." || safeName === "..") {
      throw new SideChatError({ statusCode: 400, errorCode: "side_chat_invalid_filename", userMessage: "草稿文件名不合法。" });
    }
    const buf = typeof content === "string" ? Buffer.from(content, "utf8") : content;
    if (buf.byteLength > SIDE_CHAT_DRAFT_FILE_MAX_BYTES) {
      throw new SideChatError({
        statusCode: 413,
        errorCode: "side_chat_draft_too_large",
        userMessage: "单个旁聊草稿文件不能超过 10 MiB。",
      });
    }
    return this.runWithRootLock(lease.managedRoot, async () => {
      if (lease.closed || !this.activeTurnDirs.has(lease.turnDir)) {
        throw new SideChatError({
          statusCode: 409,
          errorCode: "side_chat_turn_closed",
          userMessage: "当前旁聊已结束或项目已切换，已阻止迟到草稿发布。",
        });
      }
      const used = await this.computeRootUsedBytes(lease.managedRoot);
      if (used + buf.byteLength > SIDE_CHAT_DRAFT_ROOT_MAX_BYTES) {
        throw new SideChatError({
          statusCode: 413,
          errorCode: "side_chat_draft_quota_exceeded",
          userMessage: "当前托管旁聊草稿目录已达 50 MiB 上限，请清理后再生成。",
        });
      }
      const targetPath = path.join(lease.turnDir, safeName);
      const flags = fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | (fsConstants.O_NOFOLLOW ?? 0);
      const handle = await fs.open(targetPath, flags, 0o600);
      try {
        await handle.writeFile(buf);
        const st = await handle.stat();
        if (!st.isFile() || st.size > SIDE_CHAT_DRAFT_FILE_MAX_BYTES) {
          throw new SideChatError({
            statusCode: 413,
            errorCode: "side_chat_draft_too_large",
            userMessage: "草稿文件写入异常或超过上限。",
          });
        }
        const realPath = await fs.realpath(targetPath);
        let rootReg = this.registry.get(lease.managedRoot);
        if (!rootReg) {
          rootReg = new Map();
          this.registry.set(lease.managedRoot, rootReg);
        }
        rootReg.set(realPath, {
          realPath,
          turnId: lease.turnId,
          projectScope: lease.projectScope,
          sizeBytes: st.size,
          createdAtMs: this.now(),
        });
        return {
          path: realPath,
          sizeBytes: st.size,
          relativeFromManagedRoot: path.relative(lease.managedRoot, realPath).split(path.sep).join("/"),
        };
      } finally {
        await handle.close().catch(() => undefined);
      }
    });
  }

  /**
   * 扫描并登记本轮独占托管目录中由 Codex/AGY 受控生成的新草稿文件：
   * - 取消/超时/切项目后立即拒绝登记（绝不发布迟到文件）；
   * - 跳过符号链接、超 10 MiB 单文件及超出 50 MiB 托管根上限的文件。
   */
  async registerExistingTurnFiles(
    lease: SideChatDraftLease,
    scopeType: "taskbot" | "botgroup",
  ): Promise<Array<{ name: string; path: string; sizeBytes: number; href: string; visibility: "group_members" | "project_scoped" }>> {
    return this.runWithRootLock(lease.managedRoot, async () => {
      if (lease.closed || !this.activeTurnDirs.has(lease.turnDir)) return [];
      const entries = await fs.readdir(lease.turnDir, { withFileTypes: true }).catch(() => []);
      if (entries.length === 0) return [];
      let used = await this.computeRootUsedBytes(lease.managedRoot);
      const out: Array<{ name: string; path: string; sizeBytes: number; href: string; visibility: "group_members" | "project_scoped" }> = [];
      for (const entry of entries.slice(0, 16)) {
        if (!entry.isFile() || entry.isSymbolicLink() || !SAFE_DRAFT_FILE_RE.test(entry.name)) continue;
        const fullPath = path.join(lease.turnDir, entry.name);
        const lstat = await fs.lstat(fullPath).catch(() => undefined);
        if (!lstat || lstat.isSymbolicLink() || !lstat.isFile() || lstat.size <= 0) continue;
        if (lstat.size > SIDE_CHAT_DRAFT_FILE_MAX_BYTES) continue;
        if (used + lstat.size > SIDE_CHAT_DRAFT_ROOT_MAX_BYTES) break;
        const realPath = await fs.realpath(fullPath).catch(() => undefined);
        if (!realPath || !realPath.startsWith(lease.turnDir + path.sep)) continue;
        let rootReg = this.registry.get(lease.managedRoot);
        if (!rootReg) {
          rootReg = new Map();
          this.registry.set(lease.managedRoot, rootReg);
        }
        rootReg.set(realPath, {
          realPath,
          turnId: lease.turnId,
          projectScope: lease.projectScope,
          sizeBytes: lstat.size,
          createdAtMs: this.now(),
        });
        used += lstat.size;
        const relFromManaged = path.relative(lease.managedRoot, realPath).split(path.sep).join("/");
        const displayPath = scopeType === "taskbot" ? `workspace/${relFromManaged}` : relFromManaged;
        out.push({
          name: entry.name,
          path: displayPath,
          sizeBytes: lstat.size,
          href: displayPath,
          visibility: scopeType === "botgroup" ? "group_members" : "project_scoped",
        });
      }
      return out;
    });
  }

  /**
   * 惰性清理：仅删除已登记、当前非活动且超过 7 天的旁聊草稿文件，严禁递归误删未登记/用户文件。
   */
  async cleanupIdleExpiredDrafts(managedRoot: string, nowMs = this.now()): Promise<number> {
    const resolved = path.resolve(managedRoot);
    return this.runWithRootLock(resolved, async () => {
      const rootReg = this.registry.get(resolved);
      if (!rootReg) return 0;
      let removed = 0;
      for (const [key, entry] of [...rootReg.entries()]) {
        const dir = path.dirname(entry.realPath);
        if (this.activeTurnDirs.has(dir)) continue;
        if (nowMs - entry.createdAtMs < SIDE_CHAT_DRAFT_TTL_MS) continue;
        const st = await fs.lstat(entry.realPath).catch(() => undefined);
        if (!st || st.isSymbolicLink() || !st.isFile()) {
          rootReg.delete(key);
          continue;
        }
        await fs.rm(entry.realPath, { force: true }).catch(() => undefined);
        rootReg.delete(key);
        removed += 1;
      }
      return removed;
    });
  }

  /** 全链路同权：私聊访问 `workspace/side-chat/<projectScope>/...` 或 `side-chat/<projectScope>/...` 时核对当前有效项目槽。 */
  assertTaskBotDraftProjectAccess(relativePath: string, activeBoundProjectId?: string): void {
    const normalized = relativePath.replace(/\\/g, "/").replace(/^\/+/, "");
    const parts = normalized.split("/");
    let requestedScope: string | undefined;
    if (parts[0] === "workspace" && parts[1] === "side-chat") {
      requestedScope = parts[2];
    } else if (parts[0] === "side-chat") {
      requestedScope = parts[1];
    } else {
      return;
    }
    if (!requestedScope) return;
    const expectedScope = normalizeProjectScopeSegment(activeBoundProjectId);
    if (requestedScope !== expectedScope) {
      throw new SideChatError({
        statusCode: 404,
        errorCode: "side_chat_file_not_found",
        userMessage: "找不到指定的文件。",
      });
    }
  }
}

/**
 * 统一授权工作目录代读（五驱动共享，不复制项目、不回落主仓）：
 * - TaskBot 未绑项目时不读本地代码；
 * - BotGroup 隔离模式仅认当前激活隔离工作树，缺失不回落主仓；office_doc_only 不读代码。
 */
export async function readAuthorizedWorkspaceExcerpt(input: {
  scopeType: "taskbot" | "botgroup";
  relativePath: string;
  taskBotBoundProjectDir?: string;
  taskBotHomeDir?: string;
  groupMode?: "isolated" | "direct" | "office_doc_only";
  groupActiveWorktreeDir?: string;
  groupBoundDir?: string;
  draftManager?: SideChatDraftManager;
}): Promise<{ ok: true; content: string; path: string } | { ok: false; reason: string }> {
  let rootDir: string | undefined;
  if (input.scopeType === "taskbot") {
    const rel = input.relativePath.replace(/\\/g, "/").replace(/^\/+/, "");
    if (rel.startsWith("workspace/side-chat/") || rel.startsWith("side-chat/")) {
      if (!input.taskBotHomeDir) return { ok: false, reason: "未读取到该文件（无托管根目录）。" };
      try {
        input.draftManager?.assertTaskBotDraftProjectAccess(rel, input.taskBotBoundProjectDir);
      } catch {
        return { ok: false, reason: "未读取到该文件（无权跨项目访问旁聊草稿）。" };
      }
      rootDir = rel.startsWith("workspace/side-chat/")
        ? input.taskBotHomeDir
        : path.join(input.taskBotHomeDir, "workspace");
    } else {
      if (!input.taskBotBoundProjectDir) return { ok: false, reason: "当前未绑定项目目录，未读取本地代码文件。" };
      rootDir = input.taskBotBoundProjectDir;
    }
  } else {
    if (input.groupMode === "office_doc_only") {
      return { ok: false, reason: "纯文档协作群不读取代码目录。" };
    }
    if (input.groupMode === "isolated") {
      if (!input.groupActiveWorktreeDir) {
        return { ok: false, reason: "隔离工作树尚未就绪，未回落读取主仓库。" };
      }
      rootDir = input.groupActiveWorktreeDir;
    } else {
      rootDir = input.groupBoundDir;
    }
  }
  if (!rootDir) return { ok: false, reason: "未读取到该文件。" };
  try {
    const file = await readFileNoFollowVerified(rootDir, input.relativePath);
    return { ok: true, content: file.content, path: input.relativePath };
  } catch (err) {
    return { ok: false, reason: err instanceof SideChatError ? err.userMessage : "未读取到该文件。" };
  }
}
