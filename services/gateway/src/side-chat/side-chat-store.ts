import { randomUUID } from "node:crypto";
import { SideChatAdmissionGate } from "./side-chat-admission.js";
import {
  SIDE_CHAT_IDEMPOTENCY_TTL_MS,
  SIDE_CHAT_IDLE_TTL_MS,
  SIDE_CHAT_MAX_GLOBAL_BYTES,
  SIDE_CHAT_MAX_THREAD_BYTES,
  SIDE_CHAT_MAX_THREADS,
  SIDE_CHAT_RING_MAX_BYTES,
  SIDE_CHAT_RING_MAX_EVENTS,
  SIDE_CHAT_STREAM_PAGE_SIZE,
  SideChatError,
  type SideChatEvent,
  type SideChatScope,
  type SideChatTurnView,
} from "./side-chat-types.js";

export {
  buildIdempotencyKey,
  buildSideChatLogicalKey,
  buildSideChatStorageKey,
  hashSideChatPayload,
  SideChatAdmissionGate,
} from "./side-chat-admission.js";

export interface SideChatTurnRecord {
  view: SideChatTurnView;
  clientRequestId: string;
  payloadHash: string;
  abortController?: AbortController;
  accountKey?: string;
  contextEpoch?: number;
  boundProjectId?: string;
  onInvalidate?: () => void;
}

export interface SideChatThreadRecord {
  sideChatId: string;
  storageKey: string;
  logicalKey: string;
  principalId: string;
  pageId?: string;
  title: string;
  scope: SideChatScope;
  contextEpoch?: number;
  boundProjectId?: string;
  boundProjectName?: string;
  contextSynced: boolean;
  hasLiveSummary?: boolean;
  contextWindowTrimmed?: boolean;
  effectiveModel?: string;
  baseDir?: string;
  createdAt: string;
  updatedAt: string;
  revision: number;
  lastEventId: number;
  usedTurns: number;
  activeTurnId: string | null;
  lastActivityAtMs: number;
  expiresAtMs: number;
  closed: boolean;
  turns: SideChatTurnRecord[];
  ring: SideChatEvent[];
  ringBytes: number;
  oldestEventId: number;
  serializedBytes: number;
  listeners: Set<(event: SideChatEvent) => void>;
}

interface IdempotencyEntry {
  sideChatId: string;
  turnId: string;
  payloadHash: string;
  createdAtMs: number;
  tombstone?: boolean;
}

/**
 * v2 活跃线程有界内存 LRU 缓存（默认 32 活跃线程；冷线程按需从 SideChatDiskStore 懒加载，绝不因 TTL 丢历史）。
 * 严禁触碰主线 AccountFailoverCoordinator 或写锁。
 */
export class SideChatMemoryStore {
  private readonly threads = new Map<string, SideChatThreadRecord>();
  private readonly storageIndex = new Map<string, string>();
  private readonly idempotency = new Map<string, IdempotencyEntry>();
  private readonly admission: SideChatAdmissionGate;
  private globalBytes = 0;
  private readonly now: () => number;

  constructor(options: { now?: () => number } = {}) {
    this.now = options.now ?? (() => Date.now());
    this.admission = new SideChatAdmissionGate({ now: this.now });
  }

  get totalBytes(): number { return this.globalBytes; }
  get threadCount(): number { return this.threads.size; }

  private pruneExpired(): void {
    const nowMs = this.now();
    this.admission.pruneExpired();
    for (const [key, entry] of this.idempotency) {
      if (nowMs - entry.createdAtMs > SIDE_CHAT_IDEMPOTENCY_TTL_MS) this.idempotency.delete(key);
    }
    for (const thread of [...this.threads.values()]) {
      if (!thread.activeTurnId && (thread.closed || thread.expiresAtMs <= nowMs)) {
        this.dropThreadInternal(thread);
      }
    }
  }

  private dropThreadInternal(thread: SideChatThreadRecord): void {
    this.threads.delete(thread.sideChatId);
    if (this.storageIndex.get(thread.storageKey) === thread.sideChatId) {
      this.storageIndex.delete(thread.storageKey);
    }
    this.globalBytes = Math.max(0, this.globalBytes - thread.serializedBytes);
    thread.listeners.clear();
  }

  private evictOneIdleThread(): boolean {
    let oldest: SideChatThreadRecord | undefined;
    for (const thread of this.threads.values()) {
      if (thread.activeTurnId) continue;
      if (!oldest || thread.lastActivityAtMs < oldest.lastActivityAtMs) oldest = thread;
    }
    if (!oldest) return false;
    this.dropThreadInternal(oldest);
    return true;
  }

  private touchBytes(thread: SideChatThreadRecord, nextBytes: number): void {
    const delta = nextBytes - thread.serializedBytes;
    if (nextBytes > SIDE_CHAT_MAX_THREAD_BYTES) {
      throw new SideChatError({
        statusCode: 413,
        errorCode: "side_chat_thread_full",
        userMessage: "当前旁聊占用内存已达上限，请新建旁聊或清空后重开。",
      });
    }
    while (this.globalBytes + delta > SIDE_CHAT_MAX_GLOBAL_BYTES && this.evictOneIdleThread()) {
      // 持续回收最久空闲线程直到释放空间。
    }
    if (this.globalBytes + delta > SIDE_CHAT_MAX_GLOBAL_BYTES) {
      throw new SideChatError({
        statusCode: 429,
        errorCode: "side_chat_memory_limit",
        userMessage: "旁聊内存配额已满，请稍后再试。",
        retryable: true,
      });
    }
    thread.serializedBytes = nextBytes;
    this.globalBytes += delta;
  }

  estimateThreadBytes(thread: SideChatThreadRecord): number {
    return Buffer.byteLength(JSON.stringify(thread.turns), "utf8") + thread.ringBytes;
  }

  getById(sideChatId: string): SideChatThreadRecord | undefined {
    this.pruneExpired();
    const thread = this.threads.get(sideChatId);
    return !thread || thread.closed ? undefined : thread;
  }

  findByStorageKey(storageKey: string): SideChatThreadRecord | undefined {
    this.pruneExpired();
    const id = this.storageIndex.get(storageKey);
    return id ? this.getById(id) : undefined;
  }

  lookupIdempotency(key: string): IdempotencyEntry | undefined {
    this.pruneExpired();
    return this.idempotency.get(key);
  }

  saveIdempotency(key: string, entry: Omit<IdempotencyEntry, "createdAtMs">): void {
    this.idempotency.set(key, { ...entry, createdAtMs: this.now() });
  }

  checkCooldown(cooldownKey: string): number { return this.admission.checkCooldown(cooldownKey); }
  setCooldown(cooldownKey: string, durationMs: number): void { this.admission.setCooldown(cooldownKey, durationMs); }
  acquireAdmission(input: { logicalKey: string; principalId: string; accountKey: string }): () => void {
    return this.admission.acquire(input);
  }

  getOrCreateThread(input: {
    storageKey: string;
    logicalKey: string;
    principalId: string;
    pageId?: string;
    title?: string;
    scope: SideChatScope;
    contextEpoch?: number;
    boundProjectId?: string;
    boundProjectName?: string;
    baseDir?: string;
    contextSynced: boolean;
    hasLiveSummary?: boolean;
    effectiveModel?: string;
    forceNew?: boolean;
  }): SideChatThreadRecord {
    if (!input.forceNew) {
      const existing = this.findByStorageKey(input.storageKey);
      if (existing) return existing;
    }
    while (this.threads.size >= SIDE_CHAT_MAX_THREADS && this.evictOneIdleThread()) {
      // 淘汰最久空闲线程（磁盘文件完好保留，后续可懒加载回看）。
    }
    if (this.threads.size >= SIDE_CHAT_MAX_THREADS) {
      throw new SideChatError({
        statusCode: 429,
        errorCode: "side_chat_thread_limit",
        userMessage: `当前同时生成中的旁聊已达上限（${SIDE_CHAT_MAX_THREADS}），请稍后再试。`,
        retryable: true,
      });
    }
    const nowMs = this.now();
    const nowIso = new Date(nowMs).toISOString();
    const record: SideChatThreadRecord = {
      sideChatId: `sc_${randomUUID()}`,
      storageKey: input.storageKey,
      logicalKey: input.logicalKey,
      principalId: input.principalId,
      pageId: input.pageId,
      title: input.title ?? "新旁聊",
      scope: { ...input.scope },
      contextEpoch: input.contextEpoch,
      boundProjectId: input.boundProjectId,
      boundProjectName: input.boundProjectName,
      contextSynced: input.contextSynced,
      hasLiveSummary: input.hasLiveSummary,
      effectiveModel: input.effectiveModel,
      baseDir: input.baseDir,
      createdAt: nowIso,
      updatedAt: nowIso,
      revision: 0,
      lastEventId: 0,
      usedTurns: 0,
      activeTurnId: null,
      lastActivityAtMs: nowMs,
      expiresAtMs: nowMs + SIDE_CHAT_IDLE_TTL_MS,
      closed: false,
      turns: [],
      ring: [],
      ringBytes: 0,
      oldestEventId: 1,
      serializedBytes: 0,
      listeners: new Set(),
    };
    this.threads.set(record.sideChatId, record);
    this.storageIndex.set(record.storageKey, record.sideChatId);
    return record;
  }

  /** 将从磁盘懒加载的冷线程挂入热 LRU 缓存（若已在内存则直接返回）。 */
  hydrateThread(record: SideChatThreadRecord): SideChatThreadRecord {
    const live = this.getById(record.sideChatId);
    if (live) return live;
    while (this.threads.size >= SIDE_CHAT_MAX_THREADS && this.evictOneIdleThread()) {
      // 淘汰最久空闲线程。
    }
    record.serializedBytes = this.estimateThreadBytes(record);
    this.globalBytes += record.serializedBytes;
    this.threads.set(record.sideChatId, record);
    // 指定 ID 回看只填充缓存，不能改变默认续聊目标。
    return record;
  }

  setDefaultThread(thread: SideChatThreadRecord, onlyIfMissing = false): void {
    // 异步恢复期间可能已提交新轮次，保留新的默认入口。
    if (onlyIfMissing && this.storageIndex.has(thread.storageKey)) return;
    this.storageIndex.set(thread.storageKey, thread.sideChatId);
  }

  renewTtl(thread: SideChatThreadRecord): void {
    const nowMs = this.now();
    thread.lastActivityAtMs = nowMs;
    thread.expiresAtMs = nowMs + SIDE_CHAT_IDLE_TTL_MS;
    thread.updatedAt = new Date(nowMs).toISOString();
  }

  /** v2 移除 20 轮硬上限，保留方法名兼容调用。 */
  canStartNewTurn(_thread: SideChatThreadRecord): void {
    // 无轮数硬截断，送模按滑动窗口自动裁剪。
  }

  appendEvent(thread: SideChatThreadRecord, build: (id: number) => SideChatEvent): SideChatEvent | null {
    const id = thread.lastEventId + 1;
    const event = build(id);
    const eventBytes = Buffer.byteLength(JSON.stringify(event), "utf8");
    thread.lastEventId = id;
    const isTerminal =
      event.type === "side_chat.completed"
      || event.type === "side_chat.aborted"
      || event.type === "side_chat.error";
    // 超大终态跳过环缓冲，引导客户端 GET /side-chats 全量重同步。
    if (eventBytes > SIDE_CHAT_RING_MAX_BYTES) {
      if (isTerminal) {
        thread.ring = [];
        thread.ringBytes = 0;
        thread.oldestEventId = id + 1;
      }
      for (const listener of thread.listeners) listener(event);
      return null;
    }
    thread.ring.push(event);
    thread.ringBytes += eventBytes;
    while (thread.ring.length > SIDE_CHAT_RING_MAX_EVENTS || thread.ringBytes > SIDE_CHAT_RING_MAX_BYTES) {
      const dropped = thread.ring.shift();
      if (!dropped) break;
      thread.ringBytes = Math.max(0, thread.ringBytes - Buffer.byteLength(JSON.stringify(dropped), "utf8"));
    }
    thread.oldestEventId = thread.ring[0]?.id ?? id + 1;
    this.touchBytes(thread, this.estimateThreadBytes(thread));
    for (const listener of thread.listeners) listener(event);
    return event;
  }

  readEventsAfter(
    thread: SideChatThreadRecord,
    afterEventId: number,
  ): { events: SideChatEvent[]; nextEventId: number; hasMore: boolean } {
    if (!Number.isSafeInteger(afterEventId) || afterEventId < 0) {
      throw new SideChatError({
        statusCode: 400,
        errorCode: "side_chat_invalid_cursor",
        userMessage: "事件游标 afterEventId 必须是非负整数。",
      });
    }
    if (afterEventId > thread.lastEventId) {
      throw new SideChatError({
        statusCode: 409,
        errorCode: "side_chat_resync_required",
        userMessage: "旁聊事件游标已超前，需要重新同步。",
      });
    }
    if (thread.ring.length === 0) {
      if (afterEventId < thread.lastEventId) {
        throw new SideChatError({
          statusCode: 409,
          errorCode: "side_chat_resync_required",
          userMessage: "旁聊事件缓冲已滚动，需要重新同步。",
        });
      }
      return { events: [], nextEventId: thread.lastEventId, hasMore: false };
    }
    // 首拉 afterEventId=0 且环首为 1 时连续返回。
    if (afterEventId < thread.oldestEventId - 1) {
      throw new SideChatError({
        statusCode: 409,
        errorCode: "side_chat_resync_required",
        userMessage: "旁聊事件缓冲已滚动，需要重新同步。",
      });
    }
    const filtered = thread.ring.filter((e) => e.id > afterEventId);
    const page = filtered.slice(0, SIDE_CHAT_STREAM_PAGE_SIZE);
    return {
      events: page,
      nextEventId: page.at(-1)?.id ?? afterEventId,
      hasMore: filtered.length > page.length,
    };
  }

  invalidateLogicalScope(logicalKey: string): void {
    for (const thread of [...this.threads.values()]) {
      if (thread.logicalKey !== logicalKey) continue;
      thread.closed = true;
      if (thread.activeTurnId) {
        const active = thread.turns.find((t) => t.view.turnId === thread.activeTurnId);
        active?.onInvalidate?.();
        active?.abortController?.abort(new Error("side_chat_context_invalidated"));
      }
      this.dropThreadInternal(thread);
    }
    for (const [key] of this.idempotency) {
      if (key.includes(`|${logicalKey}|`)) this.idempotency.delete(key);
    }
  }

  deleteThread(thread: SideChatThreadRecord): void {
    thread.closed = true;
    for (const [key, entry] of this.idempotency) {
      if (entry.sideChatId === thread.sideChatId) {
        this.idempotency.set(key, { ...entry, tombstone: true });
      }
    }
    this.dropThreadInternal(thread);
  }
}
