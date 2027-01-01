import { randomUUID } from "node:crypto";
import {
  createSideChatDriverRegistry,
  type HostSandboxCapability,
} from "./side-chat-adapters.js";
import {
  deriveBoundProjectName,
  deriveSideChatTitle,
  SideChatDiskStore,
  type SideChatDiskIndexEntry,
  type SideChatDiskThreadFile,
} from "./side-chat-disk-store.js";
import {
  readAuthorizedWorkspaceExcerpt,
  SideChatDraftManager,
  type SideChatDraftLease,
} from "./side-chat-file-reader.js";
import {
  buildSideChatInstructions,
  executeSideChatTurn,
  trimSideChatMessagesToBudget,
  validateSideChatSubmitPayload,
} from "./side-chat-runner.js";
import {
  readBotGroupSideChatSnapshot,
  readTaskBotSideChatSnapshot,
  type SideChatSnapshotResult,
} from "./side-chat-snapshot.js";
import {
  buildIdempotencyKey,
  buildSideChatLogicalKey,
  buildSideChatStorageKey,
  hashSideChatPayload,
  SideChatMemoryStore,
  type SideChatThreadRecord,
  type SideChatTurnRecord,
} from "./side-chat-store.js";
import {
  resolveSideChatFeatureFlags,
  SIDE_CHAT_DEFAULT_TURN_LIMIT,
  SIDE_CHAT_IDLE_TTL_MS,
  SIDE_CHAT_MAX_INPUT_TOKENS,
  SIDE_CHAT_MAX_TURN_LIMIT,
  SIDE_CHAT_MAX_TURNS_PER_THREAD,
  SIDE_CHAT_TIMEOUT_MS,
  SideChatError,
  type SideChatDriverKind,
  type SideChatEvent,
  type SideChatFeatureFlags,
  type SideChatInferenceAdapter,
  type SideChatModelOverride,
  type SideChatScope,
  type SideChatScopeType,
  type SideChatThreadSummary,
  type SideChatThreadView,
} from "./side-chat-types.js";

export interface SideChatTargetContext {
  authorized: boolean;
  driver: SideChatDriverKind;
  model?: string;
  reasoningEffort?: string;
  accountId?: string;
  providerConfigId?: string;
  botName: string;
  personaSummary?: string;
  groupName?: string;
  groupDescription?: string;
  botDir?: string;
  groupDir?: string;
  managedBaseDir?: string;
  contextEpoch?: number;
  boundProjectId?: string;
  boundProjectName?: string;
  taskBotBoundProjectDir?: string;
  groupMode?: "isolated" | "direct" | "office_doc_only";
  groupActiveWorktreeDir?: string;
  groupBoundDir?: string;
  liveSummary?: string;
  /** 群聊内存权威最新 latestSeq（消除 deferIndex 500ms 窗口漏读最新消息）。 */
  committedLatestSeq?: number;
  /** Antigravity 等只读缓存配额核查回调（严禁发起 /quota 同步探测）。 */
  cachedQuotaAllowsCall?: () => boolean;
}

export interface SideChatServiceOptions {
  resolveTarget(
    scope: SideChatScope,
    principalId: string,
    override?: SideChatModelOverride,
  ): Promise<SideChatTargetContext | null>;
  flags?: SideChatFeatureFlags;
  adapters?: Partial<Record<SideChatDriverKind, SideChatInferenceAdapter>>;
  sandbox?: HostSandboxCapability;
  draftManager?: SideChatDraftManager;
  diskStore?: SideChatDiskStore;
  now?: () => number;
  turnTimeoutMs?: number;
}

/**
 * 旁路聊天（Side Chat v2.0）核心服务：
 * - 去 pageId 化 + 独立磁盘持久化（<groupDir|botDir>/side-chats/，零主线写锁）；
 * - 取消 20 轮硬上限、取消正则关键词误拦、放开单账号并发=8；
 * - 实时透传思考流并完整落盘；TaskBot 跨项目历史线程只读回看、续发返 409。
 */
export class SideChatService {
  readonly store: SideChatMemoryStore;
  readonly draftManager: SideChatDraftManager;
  readonly disk: SideChatDiskStore;
  private readonly resolveTarget: SideChatServiceOptions["resolveTarget"];
  private readonly registry: ReturnType<typeof createSideChatDriverRegistry>;
  private readonly now: () => number;
  private readonly turnTimeoutMs: number;
  private readonly inFlightTasks = new Set<Promise<void>>();
  private readonly pendingDiskWrites = new Set<Promise<void>>();

  constructor(options: SideChatServiceOptions) {
    this.resolveTarget = options.resolveTarget;
    this.now = options.now ?? (() => Date.now());
    this.turnTimeoutMs = options.turnTimeoutMs ?? SIDE_CHAT_TIMEOUT_MS;
    this.store = new SideChatMemoryStore({ now: this.now });
    this.draftManager = options.draftManager ?? new SideChatDraftManager({ now: this.now });
    this.disk = options.diskStore ?? new SideChatDiskStore();
    this.registry = createSideChatDriverRegistry({
      flags: options.flags ?? resolveSideChatFeatureFlags(),
      adapters: options.adapters,
      sandbox: options.sandbox,
    });
  }

  private baseDirForTarget(scope: SideChatScope, target: SideChatTargetContext): string | undefined {
    return scope.scopeType === "botgroup" ? target.groupDir : target.botDir;
  }

  private trackDiskWrite(promise: Promise<void>): void {
    const wrapped = promise.catch((err) => {
      console.warn("[side-chat] 独立磁盘持久化失败", {
        code: (err as NodeJS.ErrnoException)?.code ?? "write_failed",
      });
    });
    this.pendingDiskWrites.add(wrapped);
    void wrapped.finally(() => this.pendingDiskWrites.delete(wrapped));
  }

  private buildDiskEntry(thread: SideChatThreadRecord): SideChatDiskIndexEntry {
    return {
      sideChatId: thread.sideChatId,
      principalId: thread.principalId,
      scope: { ...thread.scope },
      title: thread.title,
      turnCount: thread.turns.length,
      updatedAt: thread.updatedAt,
      createdAt: thread.createdAt,
      ...(thread.boundProjectId !== undefined ? { boundProjectId: thread.boundProjectId } : {}),
      ...(thread.boundProjectName ? { boundProjectName: thread.boundProjectName } : {}),
      ...(thread.contextEpoch !== undefined ? { contextEpoch: thread.contextEpoch } : {}),
      ...(thread.effectiveModel ? { effectiveModel: thread.effectiveModel } : {}),
    };
  }

  private buildDiskThreadFile(thread: SideChatThreadRecord): SideChatDiskThreadFile {
    return {
      schemaVersion: 2,
      sideChatId: thread.sideChatId,
      principalId: thread.principalId,
      scope: { ...thread.scope },
      title: thread.title,
      ...(thread.contextEpoch !== undefined ? { contextEpoch: thread.contextEpoch } : {}),
      ...(thread.boundProjectId !== undefined ? { boundProjectId: thread.boundProjectId } : {}),
      ...(thread.boundProjectName ? { boundProjectName: thread.boundProjectName } : {}),
      contextSynced: thread.contextSynced,
      ...(thread.hasLiveSummary !== undefined ? { hasLiveSummary: thread.hasLiveSummary } : {}),
      ...(thread.contextWindowTrimmed ? { contextWindowTrimmed: true } : {}),
      ...(thread.effectiveModel ? { effectiveModel: thread.effectiveModel } : {}),
      revision: thread.revision,
      lastEventId: thread.lastEventId,
      usedTurns: thread.usedTurns,
      createdAt: thread.createdAt,
      updatedAt: thread.updatedAt,
      turns: thread.turns.map((t) => ({ ...t.view })),
    };
  }

  private schedulePersist(thread: SideChatThreadRecord): void {
    if (!thread.baseDir || thread.closed) return;
    const baseDir = thread.baseDir;
    const file = this.buildDiskThreadFile(thread);
    const entry = this.buildDiskEntry(thread);
    this.trackDiskWrite(this.disk.writeThreadFile(baseDir, file));
    this.trackDiskWrite(this.disk.upsertIndexEntry(baseDir, entry));
  }

  private async hydrateFromDisk(input: {
    baseDir: string;
    expectedLogicalKey: string;
    sideChatId: string;
    principalId: string;
  }): Promise<SideChatThreadRecord | undefined> {
    const file = await this.disk.readThreadFile(input.baseDir, input.sideChatId);
    if (!file?.scope || file.principalId !== input.principalId) return undefined;
    const nowMs = this.now();
    const nowIso = new Date(nowMs).toISOString();
    const logicalKey = buildSideChatLogicalKey(file.scope);
    if (logicalKey !== input.expectedLogicalKey) return undefined;
    const storageKey = buildSideChatStorageKey({
      principalId: file.principalId,
      scope: file.scope,
      contextEpoch: file.contextEpoch,
      boundProjectId: file.boundProjectId,
    });
    const turns: SideChatTurnRecord[] = file.turns.map((rawTurn) => {
      const staleRunning = rawTurn.status === "starting" || rawTurn.status === "running";
      return {
        clientRequestId: `disk_${rawTurn.turnId}`,
        payloadHash: "",
        contextEpoch: file.contextEpoch,
        boundProjectId: file.boundProjectId,
        view: staleRunning
          ? { ...rawTurn, status: "aborted", completedAt: rawTurn.completedAt ?? nowIso }
          : { ...rawTurn },
      };
    });
    const record: SideChatThreadRecord = {
      sideChatId: file.sideChatId,
      storageKey,
      logicalKey,
      principalId: file.principalId,
      title: file.title || deriveSideChatTitle(turns[0]?.view.prompt ?? ""),
      scope: { ...file.scope },
      contextEpoch: file.contextEpoch,
      boundProjectId: file.boundProjectId,
      boundProjectName: file.boundProjectName ?? deriveBoundProjectName(file.boundProjectId),
      contextSynced: file.contextSynced,
      hasLiveSummary: file.hasLiveSummary,
      contextWindowTrimmed: file.contextWindowTrimmed,
      effectiveModel: file.effectiveModel,
      baseDir: input.baseDir,
      createdAt: file.createdAt,
      updatedAt: file.updatedAt,
      revision: file.revision,
      lastEventId: file.lastEventId,
      usedTurns: file.usedTurns || turns.length,
      activeTurnId: null,
      lastActivityAtMs: nowMs,
      expiresAtMs: nowMs + SIDE_CHAT_IDLE_TTL_MS,
      closed: false,
      turns,
      ring: [],
      ringBytes: 0,
      oldestEventId: file.lastEventId + 1,
      serializedBytes: 0,
      listeners: new Set(),
    };
    // 等待磁盘期间同 ID 可能已进入缓存，返回前复核实际命中的记录。
    const live = this.store.hydrateThread(record);
    return live.principalId === input.principalId && live.logicalKey === input.expectedLogicalKey ? live : undefined;
  }

  private toThreadView(
    thread: SideChatThreadRecord,
    opts: {
      limit?: number;
      beforeTurnId?: string;
      turnId?: string;
      currentBoundProjectId?: string;
    } = {},
  ): SideChatThreadView {
    const limit = opts.limit ?? SIDE_CHAT_DEFAULT_TURN_LIMIT;
    let slice = thread.turns;
    let hasMore = false;
    if (opts.turnId) {
      slice = thread.turns.filter((t) => t.view.turnId === opts.turnId);
    } else {
      const clampedLimit = Math.max(1, Math.min(SIDE_CHAT_MAX_TURN_LIMIT, limit));
      let endIdx = thread.turns.length;
      if (opts.beforeTurnId) {
        const idx = thread.turns.findIndex((t) => t.view.turnId === opts.beforeTurnId);
        if (idx >= 0) endIdx = idx;
      }
      const startIdx = Math.max(0, endIdx - clampedLimit);
      hasMore = startIdx > 0;
      slice = thread.turns.slice(startIdx, endIdx);
    }
    const isTaskBot = thread.scope.scopeType === "taskbot";
    const isCurrentProject = isTaskBot
      ? (thread.boundProjectId ?? undefined) === (opts.currentBoundProjectId ?? undefined)
      : true;
    return {
      sideChatId: thread.sideChatId,
      title: thread.title,
      scope: { ...thread.scope },
      ...(thread.contextEpoch !== undefined ? { contextEpoch: thread.contextEpoch } : {}),
      ...(thread.boundProjectId !== undefined ? { boundProjectId: thread.boundProjectId } : {}),
      ...(thread.boundProjectName ? { boundProjectName: thread.boundProjectName } : {}),
      ...(isTaskBot ? { isCurrentProject } : {}),
      contextSynced: thread.contextSynced,
      ...(thread.hasLiveSummary !== undefined ? { hasLiveSummary: thread.hasLiveSummary } : {}),
      ...(thread.contextWindowTrimmed ? { contextWindowTrimmed: true } : {}),
      ...(thread.effectiveModel ? { effectiveModel: thread.effectiveModel } : {}),
      revision: thread.revision,
      lastEventId: thread.lastEventId,
      activeTurnId: thread.activeTurnId,
      usedTurns: thread.usedTurns,
      maxTurns: SIDE_CHAT_MAX_TURNS_PER_THREAD,
      hasMore,
      turns: slice.map((t) => ({ ...t.view })),
    };
  }

  private assertThreadOwner(thread: SideChatThreadRecord | undefined, principalId: string, expectedLogicalKey?: string): SideChatThreadRecord {
    if (!thread || thread.principalId !== principalId ||
        (expectedLogicalKey !== undefined && thread.logicalKey !== expectedLogicalKey)) {
      throw new SideChatError({ statusCode: 404, errorCode: "side_chat_not_found", userMessage: "未找到对应的旁聊会话。" });
    }
    return thread;
  }

  async getThreadState(input: {
    principalId: string;
    pageId?: string;
    scope: SideChatScope;
    sideChatId?: string;
    limit?: number;
    beforeTurnId?: string;
    turnId?: string;
    modelOverride?: SideChatModelOverride;
  }) {
    const target = await this.resolveTarget(input.scope, input.principalId, input.modelOverride);
    if (!target || !target.authorized) {
      throw new SideChatError({ statusCode: 404, errorCode: "side_chat_not_found", userMessage: "未找到目标对象或无权访问。" });
    }
    const avail = this.registry.getAvailability(target.driver);
    const baseDir = this.baseDirForTarget(input.scope, target);
    const isTaskBot = input.scope.scopeType === "taskbot";
    const boundProjectName = deriveBoundProjectName(target.boundProjectId, target.boundProjectName);

    const storageKey = buildSideChatStorageKey({
      principalId: input.principalId,
      scope: input.scope,
      contextEpoch: target.contextEpoch,
      boundProjectId: target.boundProjectId,
    });

    const rawEntries = baseDir ? await this.disk.readIndex(baseDir) : [];
    const logicalKey = buildSideChatLogicalKey(input.scope);
    const matchingEntries = rawEntries.filter((entry) =>
      entry.principalId === input.principalId && entry.scope && buildSideChatLogicalKey(entry.scope) === logicalKey,
    );
    const threads: SideChatThreadSummary[] = matchingEntries.map((entry) =>
      this.disk.toSummary(entry, {
        generating: Boolean(this.store.getById(entry.sideChatId)?.activeTurnId),
        currentBoundProjectId: target.boundProjectId,
        isTaskBot,
      }),
    );

    let thread: SideChatThreadRecord | undefined;
    if (input.sideChatId) {
      thread = this.store.getById(input.sideChatId);
      if (!thread && baseDir) {
        thread = await this.hydrateFromDisk({
          baseDir,
          expectedLogicalKey: logicalKey,
          sideChatId: input.sideChatId,
          principalId: input.principalId,
        });
      }
      if (thread && (thread.principalId !== input.principalId || thread.logicalKey !== logicalKey)) {
        thread = undefined;
      }
    } else {
      thread = this.store.findByStorageKey(storageKey);
      if (!thread && baseDir) {
        const latestCurrent = matchingEntries.find((entry) =>
          isTaskBot ? (entry.boundProjectId ?? undefined) === (target.boundProjectId ?? undefined) : true,
        );
        if (latestCurrent) {
          thread = await this.hydrateFromDisk({
            baseDir,
            expectedLogicalKey: logicalKey,
            sideChatId: latestCurrent.sideChatId,
            principalId: input.principalId,
          });
          if (thread && thread.storageKey === storageKey) {
            this.store.setDefaultThread(thread, true);
            thread = this.store.findByStorageKey(storageKey);
          }
        }
      }
    }

    const activeThread = thread
      ? this.toThreadView(thread, {
          limit: input.limit,
          beforeTurnId: input.beforeTurnId,
          turnId: input.turnId,
          currentBoundProjectId: target.boundProjectId,
        })
      : null;

    return {
      ok: true,
      availability: avail.available ? ("available" as const) : ("unavailable" as const),
      ...(avail.reasonCode ? { reasonCode: avail.reasonCode } : {}),
      ...(avail.userMessage ? { userMessage: avail.userMessage } : {}),
      effectiveDriver: target.driver,
      ...(target.providerConfigId ? { effectiveProviderConfigId: target.providerConfigId } : {}),
      ...(target.model ? { effectiveModel: target.model } : {}),
      ...(target.reasoningEffort ? { effectiveReasoningEffort: target.reasoningEffort } : {}),
      ...(target.contextEpoch !== undefined ? { contextEpoch: target.contextEpoch } : {}),
      ...(target.boundProjectId !== undefined ? { boundProjectId: target.boundProjectId } : {}),
      ...(boundProjectName ? { boundProjectName } : {}),
      activeThread,
      thread: activeThread,
      threads,
    };
  }

  async submitTurn(input: {
    principalId: string;
    pageId?: string;
    scope: SideChatScope;
    sideChatId?: string;
    createNew?: boolean;
    expectedRevision?: number;
    expectedContextEpoch?: number;
    clientRequestId: string;
    prompt: string;
    quoteSeq?: number;
    quoteMessageId?: string;
    selectionText?: string;
    modelOverride?: SideChatModelOverride;
  }) {
    validateSideChatSubmitPayload(input);
    // 每轮仅轻量调用 1 次 resolveTarget 校验鉴权与当前项目上下文。
    const target = await this.resolveTarget(input.scope, input.principalId, input.modelOverride);
    if (!target || !target.authorized) {
      throw new SideChatError({ statusCode: 404, errorCode: "side_chat_not_found", userMessage: "未找到目标对象或无权访问。" });
    }
    if (input.expectedContextEpoch !== undefined && target.contextEpoch !== undefined && input.expectedContextEpoch !== target.contextEpoch) {
      throw new SideChatError({ statusCode: 409, errorCode: "side_chat_context_epoch_mismatch", userMessage: "智能体项目上下文已切换，请刷新旁聊后再发送。" });
    }

    const idemKey = buildIdempotencyKey({
      principalId: input.principalId,
      scope: input.scope,
      contextEpoch: target.contextEpoch,
      clientRequestId: input.clientRequestId,
    });
    const payloadHash = hashSideChatPayload({
      prompt: input.prompt,
      quoteSeq: input.quoteSeq,
      quoteMessageId: input.quoteMessageId,
      selectionText: input.selectionText,
      sideChatId: input.sideChatId,
      createNew: input.createNew === true,
      providerConfigId: input.modelOverride?.providerConfigId,
      model: input.modelOverride?.model,
      reasoningEffort: input.modelOverride?.reasoningEffort,
    });

    const priorIdem = this.store.lookupIdempotency(idemKey);
    if (priorIdem) {
      if (priorIdem.payloadHash !== payloadHash) {
        throw new SideChatError({ statusCode: 409, errorCode: "side_chat_idempotency_conflict", userMessage: "同一请求标识携带了不同内容。" });
      }
      const existingThread = this.store.getById(priorIdem.sideChatId);
      const existingTurn = existingThread?.turns.find((t) => t.view.turnId === priorIdem.turnId);
      return {
        ok: true,
        sideChatId: priorIdem.sideChatId,
        turnId: priorIdem.turnId,
        revision: existingThread?.revision ?? 0,
        status: existingTurn?.view.status ?? (priorIdem.tombstone ? "aborted" : "completed"),
        lastEventId: existingThread?.lastEventId ?? 0,
        usedTurns: existingThread?.usedTurns ?? 0,
        maxTurns: SIDE_CHAT_MAX_TURNS_PER_THREAD,
        contextSynced: existingThread?.contextSynced ?? false,
        ...(existingTurn?.view.quote ? { quote: existingTurn.view.quote } : {}),
      };
    }

    const adapter = this.registry.getAdapter(target.driver);
    if (!adapter) {
      const avail = this.registry.getAvailability(target.driver);
      throw new SideChatError({
        statusCode: 503,
        errorCode: avail.reasonCode ?? "side_chat_driver_unavailable",
        userMessage: avail.userMessage ?? "当前驱动暂不支持只读旁聊。",
      });
    }

    const accountKey = `${target.driver}:${target.providerConfigId ?? ""}:${target.accountId ?? "default"}`;
    const cooldownRemain = this.store.checkCooldown(accountKey);
    if (cooldownRemain > 0) {
      throw new SideChatError({ statusCode: 429, errorCode: "side_chat_rate_limited", userMessage: "当前模型账号旁聊处于冷却期，请稍后再试。", retryable: true, retryAfterMs: cooldownRemain });
    }
    if (target.cachedQuotaAllowsCall && !target.cachedQuotaAllowsCall()) {
      throw new SideChatError({ statusCode: 429, errorCode: "side_chat_quota_unconfirmed", userMessage: "当前账号配额余量暂不可确认或已耗尽，请稍后再试。", retryable: true });
    }

    const baseDir = this.baseDirForTarget(input.scope, target);
    const boundProjectName = deriveBoundProjectName(target.boundProjectId, target.boundProjectName);
    const storageKey = buildSideChatStorageKey({
      principalId: input.principalId,
      scope: input.scope,
      contextEpoch: target.contextEpoch,
      boundProjectId: target.boundProjectId,
    });
    const logicalKey = buildSideChatLogicalKey(input.scope);

    let thread: SideChatThreadRecord | undefined;
    if (input.sideChatId && !input.createNew) {
      thread = this.store.getById(input.sideChatId);
      if (!thread && baseDir) {
        thread = await this.hydrateFromDisk({
          baseDir,
          expectedLogicalKey: logicalKey,
          sideChatId: input.sideChatId,
          principalId: input.principalId,
        });
      }
      thread = this.assertThreadOwner(thread, input.principalId, logicalKey);
      if (
        input.scope.scopeType === "taskbot"
        && (thread.boundProjectId ?? undefined) !== (target.boundProjectId ?? undefined)
      ) {
        throw new SideChatError({
          statusCode: 409,
          errorCode: "side_chat_context_epoch_mismatch",
          userMessage: "该历史旁聊属于其他项目，仅支持只读回看；请开启新旁聊继续提问。",
        });
      }
      if (thread.activeTurnId) {
        throw new SideChatError({
          statusCode: 409,
          errorCode: "side_chat_busy",
          userMessage: "当前旁聊正在生成中，请等待完成或停止后再发。",
        });
      }
    } else if (!input.createNew) {
      thread = this.store.findByStorageKey(storageKey);
    }

    // 仅对同一生成中线程返回 409 side_chat_busy；跨线程允许并发（受 principal/account/global 护栏保护）。
    const admissionScopeKey = thread ? thread.sideChatId : `new:${logicalKey}:${randomUUID()}`;
    const releaseAdmission = this.store.acquireAdmission({
      logicalKey: admissionScopeKey,
      principalId: input.principalId,
      accountKey,
    });
    let draftLease: SideChatDraftLease | undefined;
    try {
      const snapshot: SideChatSnapshotResult = input.scope.scopeType === "taskbot"
        ? await readTaskBotSideChatSnapshot({
            botDir: target.botDir ?? "",
            botName: target.botName,
            personaSummary: target.personaSummary,
            expectedBoundProjectId: target.boundProjectId,
            expectedContextEpoch: input.expectedContextEpoch ?? target.contextEpoch,
            quoteMessageId: input.quoteMessageId,
            selectionText: input.selectionText,
            liveSummary: target.liveSummary,
          })
        : await readBotGroupSideChatSnapshot({
            groupDir: target.groupDir ?? "",
            groupName: target.groupName ?? input.scope.scopeId,
            groupDescription: target.groupDescription,
            targetBotName: target.botName,
            quoteSeq: input.quoteSeq,
            selectionText: input.selectionText,
            liveSummary: target.liveSummary,
            committedLatestSeqOverride: target.committedLatestSeq,
          });

      const hasLiveSummary = Boolean(snapshot.liveSummary?.trim());
      const targetThread = thread ?? this.store.getOrCreateThread({
        storageKey,
        logicalKey,
        principalId: input.principalId,
        pageId: input.pageId,
        title: deriveSideChatTitle(input.prompt),
        scope: input.scope,
        contextEpoch: target.contextEpoch,
        boundProjectId: target.boundProjectId,
        boundProjectName,
        baseDir,
        contextSynced: snapshot.contextSynced,
        hasLiveSummary,
        effectiveModel: target.model,
        forceNew: input.createNew === true,
      });
      if (!targetThread.baseDir && baseDir) targetThread.baseDir = baseDir;
      if (!targetThread.boundProjectName && boundProjectName) targetThread.boundProjectName = boundProjectName;

      const instructions = buildSideChatInstructions(target.botName);
      const history: Array<{ role: "user" | "assistant"; content: string }> = [];
      for (const prev of targetThread.turns) {
        if (prev.view.status === "completed" && prev.view.text) {
          history.push({ role: "user", content: prev.view.prompt }, { role: "assistant", content: prev.view.text });
        }
      }
      const excerptBlocks: string[] = [];
      const refMatches = `${input.prompt}\n${snapshot.quote?.excerpt ?? ""}`
        .match(/(?:[A-Za-z0-9._-]+\/)+[A-Za-z0-9._-]+\.[A-Za-z0-9]{1,10}/g) ?? [];
      for (const relPath of [...new Set(refMatches)].slice(0, 2)) {
        const res = await readAuthorizedWorkspaceExcerpt({
          scopeType: input.scope.scopeType,
          relativePath: relPath,
          taskBotBoundProjectDir: target.taskBotBoundProjectDir ?? target.boundProjectId,
          taskBotHomeDir: target.botDir,
          groupMode: target.groupMode,
          groupActiveWorktreeDir: target.groupActiveWorktreeDir,
          groupBoundDir: target.groupBoundDir,
          draftManager: this.draftManager,
        });
        if (res.ok) {
          excerptBlocks.push(`<untrusted_context source="file:${relPath}">\n${res.content}\n</untrusted_context>`);
        } else {
          excerptBlocks.push(`[文件代读未命中 ${relPath}：${res.reason}]`);
        }
      }
      const enrichedContext = [snapshot.contextText, ...excerptBlocks].filter(Boolean).join("\n\n");
      const trimmed = trimSideChatMessagesToBudget({
        instructions,
        contextText: enrichedContext,
        quoteText: snapshot.quote?.excerpt,
        history,
        prompt: input.prompt,
        maxInputTokens: SIDE_CHAT_MAX_INPUT_TOKENS,
      });

      const turnId = `sct_${randomUUID()}`;
      if (adapter.supportsDraftFiles && target.managedBaseDir) {
        draftLease = await this.draftManager.allocateTurnDir({
          scopeType: input.scope.scopeType,
          managedBaseDir: target.managedBaseDir,
          boundProjectId: target.boundProjectId,
          turnId,
        });
      }
      const turnRecord: SideChatTurnRecord = {
        clientRequestId: input.clientRequestId,
        payloadHash,
        abortController: new AbortController(),
        accountKey,
        contextEpoch: target.contextEpoch,
        boundProjectId: target.boundProjectId,
        onInvalidate: () => { if (draftLease) this.draftManager.releaseTurnLease(draftLease); },
        view: {
          turnId,
          prompt: input.prompt,
          ...(snapshot.quote ? { quote: snapshot.quote } : {}),
          status: "starting",
          text: "",
          contextSynced: snapshot.contextSynced,
          hasLiveSummary,
          ...(trimmed.contextWindowTrimmed ? { contextWindowTrimmed: true } : {}),
          ...(target.model ? { model: target.model, effectiveModel: target.model } : {}),
          ...(target.providerConfigId ? { providerConfigId: target.providerConfigId } : {}),
          ...(target.reasoningEffort ? { reasoningEffort: target.reasoningEffort } : {}),
          createdAt: new Date(this.now()).toISOString(),
        },
      };

      targetThread.contextSynced = snapshot.contextSynced;
      targetThread.hasLiveSummary = hasLiveSummary;
      if (trimmed.contextWindowTrimmed) targetThread.contextWindowTrimmed = true;
      if (target.model) targetThread.effectiveModel = target.model;
      targetThread.turns.push(turnRecord);
      targetThread.usedTurns = targetThread.turns.length;
      targetThread.activeTurnId = turnId;
      targetThread.revision += 1;
      this.store.setDefaultThread(targetThread);
      this.store.renewTtl(targetThread);
      this.store.saveIdempotency(idemKey, { sideChatId: targetThread.sideChatId, turnId, payloadHash });
      this.schedulePersist(targetThread);

      const runPromise = executeSideChatTurn({
        store: this.store,
        draftManager: this.draftManager,
        now: this.now,
        turnTimeoutMs: this.turnTimeoutMs,
        thread: targetThread,
        turn: turnRecord,
        adapter,
        target,
        instructions,
        messages: trimmed.messages,
        accountKey,
        draftLease,
        onPersist: () => this.schedulePersist(targetThread),
        releaseAdmission,
      });
      this.inFlightTasks.add(runPromise);
      void runPromise.finally(() => this.inFlightTasks.delete(runPromise));

      return {
        ok: true,
        sideChatId: targetThread.sideChatId,
        title: targetThread.title,
        turnId,
        revision: targetThread.revision,
        status: "starting" as const,
        lastEventId: targetThread.lastEventId,
        usedTurns: targetThread.usedTurns,
        maxTurns: SIDE_CHAT_MAX_TURNS_PER_THREAD,
        contextSynced: snapshot.contextSynced,
        hasLiveSummary,
        ...(trimmed.contextWindowTrimmed ? { contextWindowTrimmed: true } : {}),
        ...(target.model ? { effectiveModel: target.model } : {}),
        ...(snapshot.quote ? { quote: snapshot.quote } : {}),
      };
    } catch (err) {
      if (draftLease) this.draftManager.releaseTurnLease(draftLease);
      releaseAdmission();
      throw err;
    }
  }

  readStreamPage(input: { sideChatId: string; principalId: string; pageId?: string; afterEventId: number }) {
    const thread = this.assertThreadOwner(this.store.getById(input.sideChatId), input.principalId);
    const page = this.store.readEventsAfter(thread, input.afterEventId);
    const activeTurn = thread.activeTurnId
      ? thread.turns.find((t) => t.view.turnId === thread.activeTurnId)
      : thread.turns.at(-1);
    return { ok: true, ...page, status: activeTurn?.view.status ?? "idle", revision: thread.revision };
  }

  subscribeStream(input: { sideChatId: string; principalId: string; pageId?: string; afterEventId: number; onEvent(e: SideChatEvent): void }) {
    const thread = this.assertThreadOwner(this.store.getById(input.sideChatId), input.principalId);
    const initial = this.store.readEventsAfter(thread, input.afterEventId);
    thread.listeners.add(input.onEvent);
    return { initialEvents: initial.events, active: Boolean(thread.activeTurnId), unsubscribe: () => { thread.listeners.delete(input.onEvent); } };
  }

  abortTurn(input: { sideChatId: string; principalId: string; pageId?: string; turnId: string }) {
    const thread = this.assertThreadOwner(this.store.getById(input.sideChatId), input.principalId);
    const turn = thread.turns.find((t) => t.view.turnId === input.turnId);
    if (!turn) throw new SideChatError({ statusCode: 404, errorCode: "side_chat_turn_not_found", userMessage: "未找到对应的旁聊轮次。" });
    let aborted = false;
    if (thread.activeTurnId === input.turnId && (turn.view.status === "starting" || turn.view.status === "running")) {
      aborted = true;
      turn.abortController?.abort(new Error("side_chat_user_aborted"));
      turn.view.status = "aborted";
      turn.view.completedAt = new Date(this.now()).toISOString();
      thread.activeTurnId = null;
      thread.revision += 1;
      turn.onInvalidate?.();
      this.store.renewTtl(thread);
      this.store.appendEvent(thread, (id) => ({
        id,
        type: "side_chat.aborted",
        sideChatId: thread.sideChatId,
        turnId: turn.view.turnId,
        revision: thread.revision,
        partialText: turn.view.text,
        ...(turn.view.reasoningText ? { reasoningText: turn.view.reasoningText } : {}),
        ...(turn.view.reasoningDurationMs !== undefined ? { reasoningDurationMs: turn.view.reasoningDurationMs } : {}),
        ...(turn.view.contextWindowTrimmed ? { contextWindowTrimmed: true } : {}),
        ...(turn.view.effectiveModel ? { effectiveModel: turn.view.effectiveModel } : {}),
      }));
      this.schedulePersist(thread);
    }
    return {
      ok: true,
      aborted,
      turnId: turn.view.turnId,
      status: turn.view.status,
      revision: thread.revision,
      partialText: turn.view.text,
      ...(turn.view.reasoningText ? { reasoningText: turn.view.reasoningText } : {}),
      ...(turn.view.reasoningDurationMs !== undefined ? { reasoningDurationMs: turn.view.reasoningDurationMs } : {}),
      lastEventId: thread.lastEventId,
    };
  }

  /**
   * 删除旁聊记录（v2 免 If-Match / 免 confirmAbortTurnId，生成中自动中止）：
   * - 仅删除 <sideChatId>.json 与 index.json 条目；
   * - 绝不删除 workspace/side-chat/ 托管草稿产物。
   */
  async deleteThread(input: {
    sideChatId: string;
    principalId: string;
    pageId?: string;
    scope?: SideChatScope;
    expectedRevision?: number;
    confirmAbortTurnId?: string;
  }) {
    const thread = this.store.getById(input.sideChatId);
    const logicalKey = input.scope && buildSideChatLogicalKey(input.scope);
    let baseDir = thread?.baseDir;
    if (thread) {
      this.assertThreadOwner(thread, input.principalId, logicalKey);
      if (thread.activeTurnId) {
        const active = thread.turns.find((t) => t.view.turnId === thread.activeTurnId);
        active?.onInvalidate?.();
        active?.abortController?.abort(new Error("side_chat_deleted"));
      }
      this.store.deleteThread(thread);
    } else if (input.scope) {
      const target = await this.resolveTarget(input.scope, input.principalId).catch(() => null);
      if (target && target.authorized) {
        baseDir = this.baseDirForTarget(input.scope, target);
      }
    }
    if (baseDir) {
      const file = await this.disk.readThreadFile(baseDir, input.sideChatId);
      if (!file && !thread) return { ok: true, deleted: false };
      if (file && (file.principalId !== input.principalId ||
          (logicalKey !== undefined && (!file.scope || buildSideChatLogicalKey(file.scope) !== logicalKey)))) {
        throw new SideChatError({ statusCode: 404, errorCode: "side_chat_not_found", userMessage: "未找到对应的旁聊会话。" });
      }
      await this.disk.deleteThreadFile(baseDir, input.sideChatId);
      await this.disk.removeIndexEntry(baseDir, input.sideChatId);
      return { ok: true, deleted: Boolean(thread || file) };
    }
    return { ok: true, deleted: Boolean(thread) };
  }

  /** 仅中止旧项目在途生成并清理热缓存，持久化磁盘历史完整保留供只读回看。 */
  invalidateContext(scope: SideChatScope): void {
    this.store.invalidateLogicalScope(buildSideChatLogicalKey(scope));
  }

  async waitForIdle(): Promise<void> {
    await Promise.allSettled([...this.inFlightTasks]);
    await Promise.allSettled([...this.pendingDiskWrites]);
  }

  parseScopeType(raw: unknown): SideChatScopeType {
    if (raw === "taskbot" || raw === "botgroup") return raw;
    throw new SideChatError({ statusCode: 400, errorCode: "side_chat_invalid_scope", userMessage: "旁聊作用域仅支持 taskbot 或 botgroup。" });
  }
}
