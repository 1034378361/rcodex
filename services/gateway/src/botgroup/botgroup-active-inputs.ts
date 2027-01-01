import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { PersistedDispatchIntent } from "./botgroup-task-ledger.js";

export const ACTIVE_INPUT_MAX_TEXT_BYTES = 8 * 1024;
export const ACTIVE_INPUT_DEFAULT_PAGE_LIMIT = 20;
export const ACTIVE_INPUT_MAX_PAGE_LIMIT = 100;
export const ACTIVE_INPUT_SAFE_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;

export type BotGroupActiveInputStatus =
  | "recorded"
  | "sending"
  | "accepted"
  | "rejected_not_applied"
  | "uncertain"
  | "revoked";

export const UNSETTLED_ACTIVE_INPUT_STATUSES: ReadonlySet<BotGroupActiveInputStatus> = new Set([
  "recorded",
  "sending",
  "uncertain",
]);

export interface BotGroupActiveInputRecord {
  inputId: string;
  groupId: string;
  principalId: string;
  clientInputId: string;
  taskId: string;
  intentId: string;
  expectedTurnId: string;
  mode: "append_current";
  payloadHash: string;
  text: string;
  status: BotGroupActiveInputStatus;
  version: number;
  reasonCode?: string;
  createdAt: string;
  updatedAt: string;
}

export interface BotGroupActiveInputView {
  inputId: string;
  clientInputId: string;
  taskId: string;
  intentId: string;
  expectedTurnId: string;
  mode: "append_current";
  status: BotGroupActiveInputStatus;
  version: number;
  reasonCode?: string;
  createdAt: string;
  updatedAt: string;
}

/** 零正文 WS 增量事件载荷。 */
export interface TaskInputStatusEvent {
  type: "task_input_status";
  groupId: string;
  taskId: string;
  intentId: string;
  inputId: string;
  clientInputId: string;
  status: BotGroupActiveInputStatus;
  version: number;
  reasonCode?: string;
  updatedAt: string;
}

export class BotGroupActiveInputError extends Error {
  readonly statusCode: number;
  readonly errorCode: string;
  readonly reasonCode?: string;
  readonly fallbackSuggested?: "queue";

  constructor(options: {
    statusCode: number;
    errorCode: string;
    message: string;
    reasonCode?: string;
    fallbackSuggested?: "queue";
  }) {
    super(options.message);
    this.name = "BotGroupActiveInputError";
    this.statusCode = options.statusCode;
    this.errorCode = options.errorCode;
    this.reasonCode = options.reasonCode;
    this.fallbackSuggested = options.fallbackSuggested;
  }

  toResponseBody(): Record<string, unknown> {
    return {
      ok: false,
      errorCode: this.errorCode,
      ...(this.reasonCode ? { reasonCode: this.reasonCode } : {}),
      message: this.message,
      ...(this.fallbackSuggested ? { fallbackSuggested: this.fallbackSuggested } : {}),
    };
  }
}

export interface ValidatedActiveInputSubmit {
  clientInputId: string;
  intentId: string;
  expectedTurnId: string;
  mode: "append_current";
  text: string;
}

/** 严格校验运行中追加请求体：非文本 422、超 8 KiB 413、非法标识/模式 400。 */
export function validateActiveInputSubmitBody(raw: unknown): ValidatedActiveInputSubmit {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new BotGroupActiveInputError({ statusCode: 400, errorCode: "invalid_input_body", message: "请求体格式不正确。" });
  }
  const obj = raw as Record<string, unknown>;
  const clientInputId = typeof obj.clientInputId === "string" ? obj.clientInputId.trim() : "";
  const intentId = typeof obj.intentId === "string" ? obj.intentId.trim() : "";
  const expectedTurnId = typeof obj.expectedTurnId === "string" ? obj.expectedTurnId.trim() : "";
  if (!ACTIVE_INPUT_SAFE_ID_RE.test(clientInputId)) {
    throw new BotGroupActiveInputError({ statusCode: 400, errorCode: "invalid_client_input_id", message: "clientInputId 非法。" });
  }
  if (!ACTIVE_INPUT_SAFE_ID_RE.test(intentId) || !ACTIVE_INPUT_SAFE_ID_RE.test(expectedTurnId)) {
    throw new BotGroupActiveInputError({ statusCode: 400, errorCode: "invalid_target_binding", message: "intentId 或 expectedTurnId 非法。" });
  }
  if (obj.mode !== "append_current") {
    throw new BotGroupActiveInputError({ statusCode: 400, errorCode: "invalid_input_mode", message: "mode 仅支持 append_current。" });
  }
  if (typeof obj.text !== "string") {
    throw new BotGroupActiveInputError({ statusCode: 422, errorCode: "non_text_input", message: "首期仅支持纯文本运行中追加。" });
  }
  if (!obj.text.trim()) {
    throw new BotGroupActiveInputError({ statusCode: 422, errorCode: "empty_input_text", message: "追加文本不能为空。" });
  }
  if (Buffer.byteLength(obj.text, "utf8") > ACTIVE_INPUT_MAX_TEXT_BYTES) {
    throw new BotGroupActiveInputError({ statusCode: 413, errorCode: "input_payload_too_large", message: "追加文本超过 8 KiB 上限。" });
  }
  return { clientInputId, intentId, expectedTurnId, mode: "append_current", text: obj.text };
}

export function hashActiveInputPayload(input: {
  taskId: string;
  intentId: string;
  expectedTurnId: string;
  mode: "append_current";
  text: string;
}): string {
  return createHash("sha256")
    .update(JSON.stringify([input.taskId, input.intentId, input.expectedTurnId, input.mode, input.text]))
    .digest("hex");
}

function toView(record: BotGroupActiveInputRecord): BotGroupActiveInputView {
  return {
    inputId: record.inputId,
    clientInputId: record.clientInputId,
    taskId: record.taskId,
    intentId: record.intentId,
    expectedTurnId: record.expectedTurnId,
    mode: record.mode,
    status: record.status,
    version: record.version,
    ...(record.reasonCode ? { reasonCode: record.reasonCode } : {}),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

function toWsEvent(record: BotGroupActiveInputRecord): TaskInputStatusEvent {
  return {
    type: "task_input_status",
    groupId: record.groupId,
    taskId: record.taskId,
    intentId: record.intentId,
    inputId: record.inputId,
    clientInputId: record.clientInputId,
    status: record.status,
    version: record.version,
    ...(record.reasonCode ? { reasonCode: record.reasonCode } : {}),
    updatedAt: record.updatedAt,
  };
}

const ALLOWED_TRANSITIONS: Record<BotGroupActiveInputStatus, ReadonlySet<BotGroupActiveInputStatus>> = {
  recorded: new Set(["sending", "revoked"]),
  sending: new Set(["accepted", "rejected_not_applied", "uncertain"]),
  accepted: new Set([]),
  rejected_not_applied: new Set([]),
  uncertain: new Set([]),
  revoked: new Set([]),
};

interface ActiveInputsFile {
  schemaVersion: 1;
  records: BotGroupActiveInputRecord[];
}

export interface BotGroupActiveInputsStoreOptions {
  groupId: string;
  groupDir: string;
  now?: () => number;
  onStatusEvent?: (event: TaskInputStatusEvent) => void;
}

/**
 * AG-03 协作群活动任务追加输入独立持久化存储（`active-inputs.json`，原子写 `0o600`）。
 * 仅只读引用 `PersistedDispatchIntent`，绝不向热台账写入追加流水。
 */
export class BotGroupActiveInputsStore {
  readonly groupId: string;
  private readonly filePath: string;
  private readonly now: () => number;
  private readonly onStatusEvent?: (event: TaskInputStatusEvent) => void;
  private loaded = false;
  private records: BotGroupActiveInputRecord[] = [];
  private writeChain: Promise<void> = Promise.resolve();

  constructor(options: BotGroupActiveInputsStoreOptions) {
    this.groupId = options.groupId;
    this.filePath = path.join(options.groupDir, "active-inputs.json");
    this.now = options.now ?? (() => Date.now());
    this.onStatusEvent = options.onStatusEvent;
  }

  private async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    try {
      const raw = await fs.readFile(this.filePath, "utf8");
      const parsed = JSON.parse(raw) as Partial<ActiveInputsFile>;
      if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.records)) {
        throw new Error("active_inputs_invalid_format");
      }
      this.records = parsed.records;
      this.loaded = true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === "ENOENT") {
        this.records = [];
        this.loaded = true;
        return;
      }
      throw err;
    }
  }

  private async persistAtomic(): Promise<void> {
    const dir = path.dirname(this.filePath);
    await fs.mkdir(dir, { recursive: true });
    const tmp = `${this.filePath}.${process.pid}.${randomUUID()}.tmp`;
    const body = JSON.stringify({ schemaVersion: 1, records: this.records } satisfies ActiveInputsFile);
    await fs.writeFile(tmp, body, { encoding: "utf8", mode: 0o600 });
    await fs.rename(tmp, this.filePath);
  }

  private withLock<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.writeChain.then(fn, fn);
    this.writeChain = next.then(() => undefined, () => undefined);
    return next;
  }

  private emitStatus(record: BotGroupActiveInputRecord): void {
    this.onStatusEvent?.(toWsEvent(record));
    // 脱敏日志：零正文、零凭据。
    console.info("[botgroup-active-inputs]", {
      groupId: record.groupId,
      taskId: record.taskId,
      intentId: record.intentId,
      inputId: record.inputId,
      status: record.status,
      version: record.version,
      ...(record.reasonCode ? { reasonCode: record.reasonCode } : {}),
    });
  }

  /** 按只读派单意图快照检查轮次绑定与是否可受理。 */
  verifyIntentBinding(
    intent: Readonly<PersistedDispatchIntent> | undefined,
    expectedTurnId: string,
  ): { ok: true; sessionId: string; turnId: string } | { ok: false; reasonCode: string } {
    if (!intent || !intent.accepted?.sessionId || !intent.accepted?.turnId) {
      return { ok: false, reasonCode: "binding_drifted" };
    }
    if (intent.status !== "dispatched" && intent.status !== "steered") {
      return { ok: false, reasonCode: "task_not_running" };
    }
    if (intent.accepted.turnId !== expectedTurnId) {
      return { ok: false, reasonCode: "turn_changed" };
    }
    return { ok: true, sessionId: intent.accepted.sessionId, turnId: intent.accepted.turnId };
  }

  /**
   * 仅按 (groupId, principalId, clientInputId) 执行幂等先查：
   * - 同键同载荷返回已存在视图；
   * - 同键异载荷立即抛 409 input_idempotency_conflict（不依赖轮次是否仍在运行）。
   */
  async lookupByClientInputId(input: {
    principalId: string;
    taskId: string;
    body: ValidatedActiveInputSubmit;
  }): Promise<BotGroupActiveInputView | undefined> {
    await this.ensureLoaded();
    const existing = this.records.find(
      (r) => r.principalId === input.principalId && r.clientInputId === input.body.clientInputId,
    );
    if (!existing) return undefined;
    const payloadHash = hashActiveInputPayload({
      taskId: input.taskId,
      intentId: input.body.intentId,
      expectedTurnId: input.body.expectedTurnId,
      mode: input.body.mode,
      text: input.body.text,
    });
    if (existing.payloadHash !== payloadHash) {
      throw new BotGroupActiveInputError({
        statusCode: 409,
        errorCode: "input_idempotency_conflict",
        reasonCode: "input_idempotency_conflict",
        message: "同一 clientInputId 携带了不同的追加内容。",
      });
    }
    return toView(existing);
  }

  /**
   * 幂等持久化登记（status: recorded, version: 1）。
   * 同 (groupId, principalId, clientInputId) 同载荷返回原记录；异载荷抛 409 input_idempotency_conflict。
   */
  async recordInput(input: {
    principalId: string;
    taskId: string;
    body: ValidatedActiveInputSubmit;
  }): Promise<{ record: BotGroupActiveInputView; deduped: boolean }> {
    return this.withLock(async () => {
      await this.ensureLoaded();
      const payloadHash = hashActiveInputPayload({
        taskId: input.taskId,
        intentId: input.body.intentId,
        expectedTurnId: input.body.expectedTurnId,
        mode: input.body.mode,
        text: input.body.text,
      });
      const existing = this.records.find(
        (r) => r.principalId === input.principalId && r.clientInputId === input.body.clientInputId,
      );
      if (existing) {
        if (existing.payloadHash !== payloadHash) {
          throw new BotGroupActiveInputError({
            statusCode: 409,
            errorCode: "input_idempotency_conflict",
            reasonCode: "input_idempotency_conflict",
            message: "同一 clientInputId 携带了不同的追加内容。",
          });
        }
        return { record: toView(existing), deduped: true };
      }
      const nowIso = new Date(this.now()).toISOString();
      const record: BotGroupActiveInputRecord = {
        inputId: `agi_${randomUUID()}`,
        groupId: this.groupId,
        principalId: input.principalId,
        clientInputId: input.body.clientInputId,
        taskId: input.taskId,
        intentId: input.body.intentId,
        expectedTurnId: input.body.expectedTurnId,
        mode: input.body.mode,
        payloadHash,
        text: input.body.text,
        status: "recorded",
        version: 1,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      this.records.push(record);
      await this.persistAtomic();
      this.emitStatus(record);
      return { record: toView(record), deduped: false };
    });
  }

  /** 单向状态推进（非法/逆向/重复终态转移将被忽略，保证版本单调）。 */
  async transitionStatus(
    inputId: string,
    nextStatus: BotGroupActiveInputStatus,
    reasonCode?: string,
  ): Promise<BotGroupActiveInputView | undefined> {
    return this.withLock(async () => {
      await this.ensureLoaded();
      const record = this.records.find((r) => r.inputId === inputId);
      if (!record) return undefined;
      if (!ALLOWED_TRANSITIONS[record.status].has(nextStatus)) {
        return toView(record);
      }
      record.status = nextStatus;
      record.version += 1;
      record.reasonCode = reasonCode;
      record.updatedAt = new Date(this.now()).toISOString();
      await this.persistAtomic();
      this.emitStatus(record);
      return toView(record);
    });
  }

  /** 用户停止优先：原子撤销该任务下全部尚未发出的 recorded 追加，保留已发出证据。 */
  async freezeAndRevokeForStop(taskId: string, intentId?: string): Promise<number> {
    return this.withLock(async () => {
      await this.ensureLoaded();
      const nowIso = new Date(this.now()).toISOString();
      const changed: BotGroupActiveInputRecord[] = [];
      for (const r of this.records) {
        if (r.taskId !== taskId) continue;
        if (intentId && r.intentId !== intentId) continue;
        if (r.status === "recorded") {
          r.status = "revoked";
          r.version += 1;
          r.reasonCode = "stopped_by_user";
          r.updatedAt = nowIso;
          changed.push(r);
        }
      }
      if (changed.length > 0) {
        await this.persistAtomic();
        for (const r of changed) this.emitStatus(r);
      }
      return changed.length;
    });
  }

  /** 群或单成员中断时原子撤销全部尚未发出的 recorded 追加；传 intentIds 时仅撤销命中意图的项。 */
  async freezeAndRevokeAll(intentIds?: ReadonlySet<string>): Promise<number> {
    return this.withLock(async () => {
      await this.ensureLoaded();
      const nowIso = new Date(this.now()).toISOString();
      const changed: BotGroupActiveInputRecord[] = [];
      for (const r of this.records) {
        if (intentIds && !intentIds.has(r.intentId)) continue;
        if (r.status === "recorded") {
          r.status = "revoked";
          r.version += 1;
          r.reasonCode = "stopped_by_user";
          r.updatedAt = nowIso;
          changed.push(r);
        }
      }
      if (changed.length > 0) {
        await this.persistAtomic();
        for (const r of changed) this.emitStatus(r);
      }
      return changed.length;
    });
  }

  /** Gateway 重启恢复：recorded -> revoked，sending -> uncertain，严禁自动重投。 */
  async recoverOnStartup(): Promise<{ revokedCount: number; uncertainCount: number }> {
    return this.withLock(async () => {
      await this.ensureLoaded();
      const nowIso = new Date(this.now()).toISOString();
      let revokedCount = 0;
      let uncertainCount = 0;
      const changed: BotGroupActiveInputRecord[] = [];
      for (const r of this.records) {
        if (r.status === "recorded") {
          r.status = "revoked";
          r.version += 1;
          r.reasonCode = "gateway_restart";
          r.updatedAt = nowIso;
          revokedCount += 1;
          changed.push(r);
        } else if (r.status === "sending") {
          r.status = "uncertain";
          r.version += 1;
          r.reasonCode = "gateway_restart";
          r.updatedAt = nowIso;
          uncertainCount += 1;
          changed.push(r);
        }
      }
      if (changed.length > 0) {
        await this.persistAtomic();
        for (const r of changed) this.emitStatus(r);
      }
      return { revokedCount, uncertainCount };
    });
  }

  /** 按 taskId + principalId 游标分页查询（游标绑定 taskId + principalId + version）。 */
  async listInputs(input: {
    taskId: string;
    principalId: string;
    cursor?: string;
    limit?: number;
  }): Promise<{ ok: true; taskId: string; items: BotGroupActiveInputView[]; nextCursor?: string; hasMore: boolean }> {
    await this.ensureLoaded();
    const limit = Math.max(1, Math.min(ACTIVE_INPUT_MAX_PAGE_LIMIT, input.limit ?? ACTIVE_INPUT_DEFAULT_PAGE_LIMIT));
    const filtered = this.records
      .filter((r) => r.taskId === input.taskId && r.principalId === input.principalId)
      .sort((a, b) => (
        a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1
        : a.inputId < b.inputId ? 1 : a.inputId > b.inputId ? -1 : 0
      ));
    let startIdx = 0;
    if (input.cursor) {
      try {
        const decoded = JSON.parse(Buffer.from(input.cursor, "base64url").toString("utf8")) as {
          taskId?: unknown;
          principalId?: unknown;
          lastInputId?: unknown;
          version?: unknown;
        } | null;
        if (
          !decoded || typeof decoded !== "object"
          || decoded.taskId !== input.taskId
          || decoded.principalId !== input.principalId
          || typeof decoded.lastInputId !== "string"
          || !ACTIVE_INPUT_SAFE_ID_RE.test(decoded.lastInputId)
          || typeof decoded.version !== "number"
          || !Number.isInteger(decoded.version)
          || decoded.version < 1
        ) {
          throw new Error("cursor_invalid");
        }
        const idx = filtered.findIndex((r) => r.inputId === decoded.lastInputId);
        if (idx >= 0) startIdx = idx + 1;
      } catch {
        throw new BotGroupActiveInputError({ statusCode: 400, errorCode: "invalid_cursor", message: "分页游标无效或已失效。" });
      }
    }
    const slice = filtered.slice(startIdx, startIdx + limit);
    const hasMore = startIdx + limit < filtered.length;
    const last = slice.at(-1);
    const nextCursor = hasMore && last
      ? Buffer.from(JSON.stringify({
          taskId: input.taskId,
          principalId: input.principalId,
          lastInputId: last.inputId,
          version: last.version,
        })).toString("base64url")
      : undefined;
    return {
      ok: true,
      taskId: input.taskId,
      items: slice.map(toView),
      ...(nextCursor ? { nextCursor } : {}),
      hasMore,
    };
  }

  /** 仅清理已归档任务的终态记录；严禁裁剪 recorded / sending / uncertain 未决项。 */
  async cleanupArchivedTask(taskId: string): Promise<number> {
    return this.withLock(async () => {
      await this.ensureLoaded();
      const before = this.records.length;
      this.records = this.records.filter(
        (r) => r.taskId !== taskId || UNSETTLED_ACTIVE_INPUT_STATUSES.has(r.status),
      );
      const removed = before - this.records.length;
      if (removed > 0) await this.persistAtomic();
      return removed;
    });
  }
}
