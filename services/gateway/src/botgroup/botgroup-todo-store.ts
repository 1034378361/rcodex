import { randomUUID } from "node:crypto";
import { lstat, open, readdir, readFile, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import {
  assertValidGroupId,
  MAX_TODO_ATTACHMENTS,
  BotGroupValidationError,
  type BotGroupTodoFile,
  type BotGroupTodoItem,
} from "./botgroup-types.js";

export const MAX_TODOS_PER_GROUP = 1000;
const DEFAULT_TODO_ARCHIVE_ROLL_BYTES = 16 * 1024 * 1024;
const maxFileBytes = 16 * 1024 * 1024;

export interface BotGroupTodoStoreOptions {
  /** 单群热活跃待办上限（默认 1000）。 */
  maxTodos?: number;
  /** 待办冷归档单卷滚动上限（默认 16 MiB）。 */
  archiveRollBytes?: number;
}

export interface BotGroupTodoArchiveEntry {
  archivedAt: string;
  groupId: string;
  kind: "todo";
  todoId: string;
  item: BotGroupTodoItem;
}

export interface ArchiveDoneResult {
  archivedCount: number;
  failed: boolean;
}

const todoAttachmentSchema = z.strictObject({
  id: z.string().regex(/^att_[a-f0-9]{16,64}$/),
  originalName: z.string(),
  mimeType: z.string(),
  size: z.int().nonnegative(),
  kind: z.enum(["image", "file"]),
  relativePath: z.string(),
  absolutePath: z.string(),
  extractedTextRelativePath: z.string().optional(),
  extractedTextAbsolutePath: z.string().optional(),
});
const fields = {
  attachments: z
    .array(todoAttachmentSchema)
    .max(MAX_TODO_ATTACHMENTS)
    .optional(),
  title: z
    .string()
    .trim()
    .min(1)
    .refine((v) => Array.from(v).length <= 120),
  description: z.string().max(1000).optional(),
  category: z.enum(["idea", "bug"]),
  priority: z.enum(["P0", "P1", "P2"]),
};
const config = z.strictObject({
  enabled: z.boolean(),
  idleThresholdMinutes: z.union([z.literal(5), z.literal(10), z.literal(30)]),
  dailyLimit: z.int().min(1).max(10),
  mode: z.enum(["plan_only", "standard_flow"]),
});
const stamp = z.iso.datetime();
function buildSchema(maxTodos: number) {
  return z.strictObject({
    schemaVersion: z.literal(1),
    groupId: z.string(),
    revision: z.int().nonnegative(),
    updatedAt: stamp,
    dailyQuota: z.strictObject({
      dateKey: z.iso.date(),
      usedCount: z.int().min(0).max(10),
    }),
    autoConfig: config,
    items: z
      .array(
        z.strictObject({
          ...fields,
          id: z.string().regex(/^todo_[a-f0-9-]{12}$/),
          groupId: z.string(),
          status: z.enum(["note", "ready", "in_progress", "interrupted", "done"]),
          createdAt: stamp,
          updatedAt: stamp,
          dispatchedAt: stamp.optional(),
          completedAt: stamp.optional(),
          createdBy: z.string().max(128).optional(),
          linkedMessageSeq: z.int().positive().optional(),
          linkedTaskId: z.string().optional(),
          dispatchToken: z.uuid().optional(),
          queuedForDispatch: z.boolean().optional(),
          dispatchSource: z.enum(["manual", "auto"]).optional(),
          lastRunSummary: z.string().max(160).optional(),
        }),
      )
      .max(maxTodos),
  });
}
export function invalid(
  code = "botgroup_todo_invalid",
  status = 400,
  details?: Record<string, unknown>,
): never {
  throw new BotGroupValidationError(
    (
      {
        botgroup_todo_limit_reached: "待办已满，请清理已完成条目",
        botgroup_todo_no_lead: "请先设置可用的 Lead",
        botgroup_busy_confirm_required: "群忙，请确认是否排队",
        botgroup_todo_store_unavailable: "待办文件异常，已暂停写入",
        botgroup_todo_not_found: "待办不存在",
        botgroup_todo_already_in_progress: "该待办已在推进中",
        botgroup_todo_already_done: "该待办已完成",
        botgroup_todo_in_progress: "推进中仅可标记完成",
      } as Record<string, string>
    )[code] ?? "待办参数或状态无效",
    code,
    status,
    details,
  );
}
export function parse<T>(s: z.ZodType<T>, body: unknown): T {
  const r = s.safeParse(body);
  if (!r.success) invalid();
  return r.data;
}
export const dispatchSchema = z.strictObject({
  confirmQueueWhenBusy: z.boolean().optional(),
  mode: config.shape.mode.optional(),
});
export function day(d: Date) {
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
}
function validate(data: unknown, id: string, maxTodos: number) {
  const f = buildSchema(maxTodos).parse(data);
  if (
    f.groupId !== id ||
    new Set(f.items.map((i) => i.id)).size !== f.items.length ||
    f.items.some(
      (i) =>
        i.groupId !== id ||
        i.linkedTaskId !==
          (i.linkedMessageSeq ? id + ":" + i.linkedMessageSeq : undefined) ||
        (i.status === "in_progress" &&
          (!i.dispatchToken || !i.dispatchedAt || !i.dispatchSource)),
    )
  )
    invalid("botgroup_todo_store_unavailable", 503);
}
export function pickNextReadyTodo(items: BotGroupTodoItem[]) {
  return items
    .filter((i) => i.status === "ready")
    .sort(
      (a, b) =>
        a.priority.localeCompare(b.priority) ||
        a.createdAt.localeCompare(b.createdAt) ||
        a.id.localeCompare(b.id),
    )[0];
}
export function counts(items: BotGroupTodoItem[]) {
  const c = {
    total: items.length,
    note: 0,
    ready: 0,
    inProgress: 0,
    done: 0,
    interrupted: 0,
  };
  for (const i of items)
    c[i.status === "in_progress" ? "inProgress" : i.status]++;
  return c;
}
export function edit(
  f: BotGroupTodoFile,
  method: string,
  key: string,
  body: unknown,
  now: string,
  lead: boolean,
  maxTodos = MAX_TODOS_PER_GROUP,
) {
  if (method === "POST" && key === "clear-done") {
    const clearedCount = counts(f.items).done;
    f.items = f.items.filter((i) => i.status !== "done");
    return { clearedCount };
  }
  if (method === "PATCH" && key === "auto-config") {
    const patch = parse(config.partial(), body);
    if (patch.enabled && !lead) invalid("botgroup_todo_no_lead");
    Object.assign(f.autoConfig, patch);
    return { autoConfig: f.autoConfig, dailyQuota: f.dailyQuota };
  }
  // 纯附件允许省略标题，按完整 Unicode 字符截取首个权威文件名。
  if (method === "POST" && !key) {
    const input = body as Partial<BotGroupTodoItem>;
    if (
      input?.attachments?.length &&
      (input.title === undefined ||
        (typeof input.title === "string" && !input.title.trim()))
    ) {
      const name = input.attachments[0].originalName.trim() || "未命名附件";
      body = { ...input, title: Array.from(name).slice(0, 120).join("") };
    }
  }
  const patch = parse(
    z
      .strictObject({ ...fields, status: z.enum(["note", "ready", "done"]) })
      .partial(),
    body,
  );
  if (method === "POST" && !key) {
    if (!patch.title || patch.status === "done") invalid();
    if (f.items.length >= maxTodos)
      invalid("botgroup_todo_limit_reached", 409, {
        doneCount: counts(f.items).done,
      });
    const item: BotGroupTodoItem = {
      id: "todo_" + randomUUID().slice(0, 12),
      groupId: f.groupId,
      category: "idea",
      priority: "P1",
      status: "note",
      ...patch,
      title: patch.title,
      createdAt: now,
      updatedAt: now,
    };
    if (!item.attachments?.length) delete item.attachments;
    f.items.push(item);
    return { item };
  }
  const item = f.items.find((i) => i.id === key);
  if (!item) invalid("botgroup_todo_not_found", 404);
  if (
    item.status === "in_progress" &&
    (patch.status !== "done" || Object.keys(patch).length !== 1)
  )
    invalid("botgroup_todo_in_progress", 409);
  if (method === "DELETE") {
    f.items = f.items.filter((i) => i !== item);
    return { deletedId: key };
  }
  if (method !== "PATCH" || !Object.keys(patch).length) invalid();
  if (
    item.status === "done" &&
    (patch.status !== "note" || Object.keys(patch).length !== 1)
  )
    invalid("botgroup_todo_already_done", 409);
  if (patch.status && patch.status !== item.status) {
    if (patch.status === "done") item.completedAt = now;
    else {
      delete item.completedAt;
      delete item.linkedTaskId;
      delete item.linkedMessageSeq;
      delete item.dispatchToken;
      delete item.dispatchSource;
      delete item.dispatchedAt;
      delete item.queuedForDispatch;
      delete item.lastRunSummary;
    }
  }
  Object.assign(item, patch, { updatedAt: now });
  if (!item.attachments?.length) delete item.attachments;
  return { item };
}

function archiveFileName(yearMonth: string, volumeIndex: number): string {
  return volumeIndex === 0
    ? `todos-archive-${yearMonth}.ndjson`
    : `todos-archive-${yearMonth}-${String(volumeIndex).padStart(3, "0")}.ndjson`;
}

export class BotGroupTodoStore {
  private chains = new Map<string, Promise<unknown>>();
  readonly maxTodos: number;
  private readonly archiveRollBytes: number;
  constructor(
    private dir: (id: string) => string,
    private now: () => Date,
    options?: BotGroupTodoStoreOptions,
  ) {
    this.maxTodos =
      typeof options?.maxTodos === "number" && Number.isSafeInteger(options.maxTodos) && options.maxTodos > 0
        ? options.maxTodos
        : MAX_TODOS_PER_GROUP;
    this.archiveRollBytes =
      typeof options?.archiveRollBytes === "number" && Number.isFinite(options.archiveRollBytes) && options.archiveRollBytes > 0
        ? Math.floor(options.archiveRollBytes)
        : DEFAULT_TODO_ARCHIVE_ROLL_BYTES;
  }

  /** 先 append + fsync 写入冷归档卷（新建卷同步目录 fsync），失败时返回 false 由调用方保留热数据。 */
  private async appendArchiveLines(groupDir: string, groupId: string, lines: string[], nowDate: Date): Promise<boolean> {
    if (lines.length === 0) return true;
    const yearMonth = nowDate.toISOString().slice(0, 7).replace("-", "");
    const volumePattern = new RegExp(`^todos-archive-${yearMonth}(?:-(\\d{3,}))?\\.ndjson$`);
    try {
      const entries = await readdir(groupDir);
      let volumeIndex = 0;
      let hasCurrent = false;
      for (const name of entries) {
        const match = volumePattern.exec(name);
        if (!match) continue;
        const idx = match[1] ? Number(match[1]) : 0;
        if (!Number.isSafeInteger(idx)) continue;
        if (!hasCurrent || idx > volumeIndex) {
          volumeIndex = idx;
          hasCurrent = true;
        }
      }
      let currentPath = join(groupDir, archiveFileName(yearMonth, volumeIndex));
      let currentSize = 0;
      let currentExists = false;
      if (hasCurrent) {
        const stat = await lstat(currentPath).catch((e: NodeJS.ErrnoException) => {
          if (e.code === "ENOENT") return undefined;
          throw e;
        });
        if (stat) {
          if (!stat.isFile()) throw new Error("待办归档卷路径不是普通文件");
          currentSize = stat.size;
          currentExists = true;
        }
      }

      const batches: Array<{ filePath: string; isNew: boolean; payload: string }> = [];
      let pendingPayload = "";
      let pendingBytes = 0;
      const flushBatch = () => {
        if (!pendingPayload) return;
        batches.push({ filePath: currentPath, isNew: !currentExists, payload: pendingPayload });
        currentSize += pendingBytes;
        currentExists = true;
        pendingPayload = "";
        pendingBytes = 0;
      };
      for (const line of lines) {
        const chunk = `${line}\n`;
        const chunkBytes = Buffer.byteLength(chunk);
        if (currentSize + pendingBytes >= this.archiveRollBytes && (currentExists || pendingBytes > 0)) {
          flushBatch();
          volumeIndex++;
          currentPath = join(groupDir, archiveFileName(yearMonth, volumeIndex));
          currentSize = 0;
          currentExists = false;
        }
        pendingPayload += chunk;
        pendingBytes += chunkBytes;
      }
      flushBatch();

      let createdAnyVolume = false;
      for (const batch of batches) {
        const handle = await open(batch.filePath, "a", 0o600);
        try {
          await handle.writeFile(batch.payload);
          await handle.sync();
        } finally {
          await handle.close();
        }
        if (batch.isNew) createdAnyVolume = true;
      }
      if (createdAnyVolume && process.platform !== "win32") {
        const dirHandle = await open(groupDir, "r");
        try {
          await dirHandle.sync();
        } finally {
          await dirHandle.close();
        }
      }
      return true;
    } catch (error) {
      console.warn(
        `[botgroup-todo-store] 待办冷归档写入失败，保留热数据 groupId=${groupId}:`,
        error instanceof Error ? error.message : String(error),
      );
      return false;
    }
  }

  // 读也排在领取事务之后，避免向客户端暴露尚未绑定消息的中间态。
  run<T>(
    id: string,
    fn: (
      f: BotGroupTodoFile,
      save: () => Promise<void>,
      archiveDone: (minCount: number) => Promise<ArchiveDoneResult>,
    ) => Promise<T>,
  ): Promise<T> {
    assertValidGroupId(id);
    const job = async () => {
      const dir = this.dir(id),
        path = join(dir, "todos.json"),
        now = this.now();
      let f: BotGroupTodoFile;
      try {
        if (!(await lstat(dir)).isDirectory()) invalid();
        const stat = await lstat(path).catch((e) => {
          if (e.code !== "ENOENT") throw e;
        });
        if (stat) {
          if (!stat.isFile() || stat.size > maxFileBytes) invalid();
          f = JSON.parse(await readFile(path, "utf8"));
          validate(f, id, this.maxTodos);
        } else
          f = {
            schemaVersion: 1,
            groupId: id,
            revision: 0,
            items: [],
            autoConfig: {
              enabled: false,
              idleThresholdMinutes: 10,
              dailyLimit: 3,
              mode: "plan_only",
            },
            dailyQuota: { dateKey: day(now), usedCount: 0 },
            updatedAt: now.toISOString(),
          };
      } catch {
        invalid("botgroup_todo_store_unavailable", 503);
      }
      if (f.dailyQuota.dateKey !== day(now))
        f.dailyQuota = { dateKey: day(now), usedCount: 0 };
      const archiveDone = async (minCount: number): Promise<ArchiveDoneResult> => {
        if (minCount <= 0) return { archivedCount: 0, failed: false };
        const doneItems = f.items
          .filter((i) => i.status === "done")
          .sort((a, b) => (a.completedAt ?? a.updatedAt).localeCompare(b.completedAt ?? b.updatedAt) || a.id.localeCompare(b.id));
        if (doneItems.length === 0) return { archivedCount: 0, failed: false };
        const toArchive = doneItems.slice(0, minCount);
        const archivedAt = this.now().toISOString();
        const lines = toArchive.map((item) => {
          const entry: BotGroupTodoArchiveEntry = {
            archivedAt,
            groupId: id,
            kind: "todo",
            todoId: item.id,
            item,
          };
          return JSON.stringify(entry);
        });
        const ok = await this.appendArchiveLines(dir, id, lines, this.now());
        if (!ok) return { archivedCount: 0, failed: true };
        const archivedIds = new Set(toArchive.map((item) => item.id));
        f.items = f.items.filter((item) => !archivedIds.has(item.id));
        return { archivedCount: toArchive.length, failed: false };
      };
      const save = async () => {
        const tmp = path + "." + randomUUID();
        try {
          f.updatedAt = this.now().toISOString();
          f.revision++;
          validate(f, id, this.maxTodos);
          // 附件路径长度不固定，写入前保证下一次读取不会越过文件硬上限。
          const json = JSON.stringify(f);
          if (Buffer.byteLength(json) > maxFileBytes) invalid();
          const h = await open(tmp, "wx", 0o600);
          try {
            await h.writeFile(json);
            await h.sync();
          } finally {
            await h.close();
          }
          await rename(tmp, path);
        } catch {
          await unlink(tmp).catch((e) => {
            if (e.code !== "ENOENT") console.warn("待办临时文件清理失败", id);
          });
          invalid("botgroup_todo_store_unavailable", 503);
        }
      };
      return fn(f, save, archiveDone);
    };
    const p = (this.chains.get(id) ?? Promise.resolve()).then(job, job);
    this.chains.set(id, p);
    return p.finally(() => {
      if (this.chains.get(id) === p) this.chains.delete(id);
    });
  }
}
