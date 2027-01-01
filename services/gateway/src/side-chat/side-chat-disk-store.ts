import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import {
  SIDE_CHAT_SAFE_ID_RE,
  truncateCodePoints,
  type SideChatScope,
  type SideChatThreadSummary,
  type SideChatTurnView,
} from "./side-chat-types.js";

const SIDE_CHAT_DISK_DIR_NAME = "side-chats";
const SIDE_CHAT_INDEX_FILE = "index.json";
const SIDE_CHAT_TITLE_MAX_CHARS = 60;
const SIDE_CHAT_MAX_INDEX_ENTRIES = 200;

export interface SideChatDiskIndexEntry {
  sideChatId: string;
  principalId: string;
  scope: SideChatScope;
  title: string;
  turnCount: number;
  updatedAt: string;
  createdAt: string;
  boundProjectId?: string;
  boundProjectName?: string;
  contextEpoch?: number;
  effectiveModel?: string;
}

export interface SideChatDiskThreadFile {
  schemaVersion: 2;
  sideChatId: string;
  principalId: string;
  scope: SideChatScope;
  title: string;
  contextEpoch?: number;
  boundProjectId?: string;
  boundProjectName?: string;
  contextSynced: boolean;
  hasLiveSummary?: boolean;
  contextWindowTrimmed?: boolean;
  effectiveModel?: string;
  revision: number;
  lastEventId: number;
  usedTurns: number;
  createdAt: string;
  updatedAt: string;
  turns: SideChatTurnView[];
}

export function deriveSideChatTitle(prompt: string): string {
  const compact = prompt.replace(/\s+/g, " ").trim();
  if (!compact) return "新旁聊";
  return truncateCodePoints(compact, SIDE_CHAT_TITLE_MAX_CHARS);
}

export function deriveBoundProjectName(boundProjectId?: string, explicitName?: string): string | undefined {
  const explicit = explicitName?.trim();
  if (explicit) return explicit;
  const raw = boundProjectId?.trim();
  if (!raw) return undefined;
  const base = path.basename(raw);
  return base || raw;
}

export function sideChatStorageDir(baseDir: string): string {
  return path.join(baseDir, SIDE_CHAT_DISK_DIR_NAME);
}

function assertSafeThreadId(sideChatId: string): string {
  const trimmed = sideChatId.trim();
  if (!SIDE_CHAT_SAFE_ID_RE.test(trimmed) || trimmed === "." || trimmed.includes("..")) {
    throw new Error("side_chat_invalid_id");
  }
  return trimmed;
}

async function atomicWriteJson(filePath: string, payload: unknown): Promise<void> {
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  const tmp = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(tmp, JSON.stringify(payload), { encoding: "utf8", mode: 0o600 });
    await fs.rename(tmp, filePath);
  } catch (err) {
    await fs.rm(tmp, { force: true }).catch(() => undefined);
    throw err;
  }
}

/**
 * 旁聊独立磁盘持久化存储（<groupDir|botDir>/side-chats/）：
 * - 按目录与线程独立异步串行化原子写（0o600），绝不触碰主线 BotGroupStore / TaskBotStore 写锁；
 * - 删除线程仅清理 <sideChatId>.json 与 index.json 条目，绝不删除 workspace/side-chat/ 托管草稿文件。
 */
export class SideChatDiskStore {
  private readonly indexChains = new Map<string, Promise<void>>();
  private readonly threadChains = new Map<string, Promise<void>>();

  private enqueue(map: Map<string, Promise<void>>, key: string, fn: () => Promise<void>): Promise<void> {
    const prev = map.get(key) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(fn);
    map.set(key, next);
    return next.finally(() => {
      if (map.get(key) === next) map.delete(key);
    });
  }

  private indexPath(baseDir: string): string {
    return path.join(sideChatStorageDir(baseDir), SIDE_CHAT_INDEX_FILE);
  }

  private threadPath(baseDir: string, sideChatId: string): string {
    return path.join(sideChatStorageDir(baseDir), `${assertSafeThreadId(sideChatId)}.json`);
  }

  async readIndex(baseDir: string, forUpdate = false): Promise<SideChatDiskIndexEntry[]> {
    const file = this.indexPath(baseDir);
    try {
      const raw = await fs.readFile(file, "utf8");
      const parsed = JSON.parse(raw) as { entries?: unknown } | SideChatDiskIndexEntry[];
      const list = Array.isArray(parsed)
        ? parsed
        : (parsed && typeof parsed === "object" && Array.isArray(parsed.entries) ? parsed.entries : null);
      if (!list) throw new SyntaxError("invalid_index");
      return (list as SideChatDiskIndexEntry[])
        .filter((e) => e && typeof e.sideChatId === "string" && SIDE_CHAT_SAFE_ID_RE.test(e.sideChatId))
        .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === "ENOENT") return [];
      // 仅在串行写队列中备份，读取异常或备份失败时禁止覆盖。
      if (forUpdate) {
        if (!(err instanceof SyntaxError)) throw err;
        await fs.copyFile(file, `${file}.corrupt.${Date.now()}`, fs.constants.COPYFILE_EXCL);
      }
      console.warn("[side-chat-disk] 读取 index.json 失败，已保留原文件", {
        code: (err as NodeJS.ErrnoException)?.code ?? "invalid_index",
      });
      return [];
    }
  }

  async upsertIndexEntry(baseDir: string, entry: SideChatDiskIndexEntry): Promise<void> {
    const safeId = assertSafeThreadId(entry.sideChatId);
    const dir = sideChatStorageDir(baseDir);
    await this.enqueue(this.indexChains, dir, async () => {
      const entries = await this.readIndex(baseDir, true);
      const filtered = entries.filter((e) => e.sideChatId !== safeId);
      filtered.unshift({ ...entry, sideChatId: safeId });
      filtered.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
      const bounded = filtered.slice(0, SIDE_CHAT_MAX_INDEX_ENTRIES);
      await atomicWriteJson(this.indexPath(baseDir), { schemaVersion: 2, entries: bounded });
    });
  }

  async removeIndexEntry(baseDir: string, sideChatId: string): Promise<void> {
    const safeId = assertSafeThreadId(sideChatId);
    const dir = sideChatStorageDir(baseDir);
    await this.enqueue(this.indexChains, dir, async () => {
      const entries = await this.readIndex(baseDir);
      const next = entries.filter((e) => e.sideChatId !== safeId);
      if (next.length === entries.length) return;
      await atomicWriteJson(this.indexPath(baseDir), { schemaVersion: 2, entries: next });
    });
  }

  async writeThreadFile(baseDir: string, data: SideChatDiskThreadFile): Promise<void> {
    const safeId = assertSafeThreadId(data.sideChatId);
    const file = this.threadPath(baseDir, safeId);
    await this.enqueue(this.threadChains, file, async () => {
      await atomicWriteJson(file, { ...data, sideChatId: safeId });
    });
  }

  async readThreadFile(baseDir: string, sideChatId: string): Promise<SideChatDiskThreadFile | undefined> {
    let file: string;
    try {
      file = this.threadPath(baseDir, sideChatId);
    } catch {
      return undefined;
    }
    try {
      const raw = await fs.readFile(file, "utf8");
      const parsed = JSON.parse(raw) as SideChatDiskThreadFile;
      if (!parsed || typeof parsed !== "object" || parsed.sideChatId !== sideChatId || !Array.isArray(parsed.turns)) {
        return undefined;
      }
      return parsed;
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === "ENOENT") return undefined;
      return undefined;
    }
  }

  async deleteThreadFile(baseDir: string, sideChatId: string): Promise<void> {
    const file = this.threadPath(baseDir, sideChatId);
    await this.enqueue(this.threadChains, file, async () => {
      await fs.rm(file, { force: true }).catch(() => undefined);
    });
  }

  toSummary(
    entry: SideChatDiskIndexEntry,
    opts: { generating: boolean; currentBoundProjectId?: string; isTaskBot: boolean },
  ): SideChatThreadSummary {
    const isCurrentProject = opts.isTaskBot
      ? (entry.boundProjectId ?? undefined) === (opts.currentBoundProjectId ?? undefined)
      : true;
    return {
      sideChatId: entry.sideChatId,
      title: entry.title,
      turnCount: entry.turnCount,
      updatedAt: entry.updatedAt,
      generating: opts.generating,
      ...(entry.boundProjectId !== undefined ? { boundProjectId: entry.boundProjectId } : {}),
      ...(entry.boundProjectName ? { boundProjectName: entry.boundProjectName } : {}),
      ...(opts.isTaskBot ? { isCurrentProject } : {}),
    };
  }
}
