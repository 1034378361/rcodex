import { randomUUID } from "node:crypto";
import type { MessageQuoteRef } from "../message-quote.js";
import type { SessionAttachment } from "../session.js";
import type { WorkspaceFileReference } from "../workspace-file.js";

export const MAX_FOLLOWUP_QUEUE_PER_SESSION = 8;
const MAX_DISPATCHED_HISTORY_PER_SESSION = 32;
const MAX_PROMPT_PREVIEW_CHARS = 80;

export type FollowUpQueueEventReason =
  | "enqueued"
  | "dequeued"
  | "cancelled"
  | "cleared_on_interrupt"
  | "paused_on_error";

export interface QueuedFollowUpInput {
  readonly queueId: string;
  readonly sessionId: string;
  readonly clientUserMessageId?: string;
  readonly prompt: string;
  readonly attachments?: SessionAttachment[];
  readonly workspaceFileRefs?: WorkspaceFileReference[];
  readonly quote?: MessageQuoteRef;
  readonly createdAt: string;
}

export interface QueuedFollowUpSummary {
  readonly queueId: string;
  readonly clientUserMessageId?: string;
  readonly promptPreview: string;
  readonly attachmentCount: number;
  readonly createdAt: string;
}

export interface SessionFollowUpQueuePayload {
  readonly sessionId: string;
  readonly items: QueuedFollowUpSummary[];
  readonly reason?: FollowUpQueueEventReason;
}

export interface EnqueueFollowUpResult {
  readonly item: QueuedFollowUpInput;
  readonly position: number;
  readonly deduplicated: boolean;
  readonly queue: QueuedFollowUpSummary[];
}

export type SessionFollowUpQueueErrorCode =
  | "queue_full"
  | "already_dispatched"
  | "queued_input_not_found";

export class SessionFollowUpQueueError extends Error {
  constructor(
    readonly code: SessionFollowUpQueueErrorCode,
    readonly statusCode: 404 | 409,
    message: string,
    readonly sessionId: string,
  ) {
    super(message);
    this.name = "SessionFollowUpQueueError";
  }
}

interface SessionQueueState {
  items: QueuedFollowUpInput[];
  dispatchedIds: string[];
  dispatchingQueueId?: string;
  draining: boolean;
  interruptGuardCount: number;
  paused: boolean;
  generation: number;
  /** 仅在 clearOnInterrupt / deleteSession 递增，用于区分手动清空与嵌套 interruptGuard。 */
  clearGeneration: number;
}

function buildPromptPreview(prompt: string): string {
  const singleLine = prompt.replace(/\s+/g, " ").trim();
  if (singleLine.length <= MAX_PROMPT_PREVIEW_CHARS) return singleLine;
  return `${singleLine.slice(0, MAX_PROMPT_PREVIEW_CHARS - 1)}…`;
}

function toSummary(item: QueuedFollowUpInput): QueuedFollowUpSummary {
  return {
    queueId: item.queueId,
    ...(item.clientUserMessageId ? { clientUserMessageId: item.clientUserMessageId } : {}),
    promptPreview: buildPromptPreview(item.prompt),
    attachmentCount: (item.attachments?.length ?? 0) + (item.workspaceFileRefs?.length ?? 0),
    createdAt: item.createdAt,
  };
}

/**
 * 会话级有界排队追问管理器（用于 ACP/agy 等 queue_default 引擎）：
 * - 单会话 FIFO 上限 8 条，支持 clientUserMessageId 幂等去重，超限抛 409 queue_full；
 * - 严格串行锁 + generation 代次防护：防止自动续发与 interrupt / interrupt_and_send / cancel 并发双发；
 * - 记录有界最近已出队 queueId，取消已出队项精准返回 409 already_dispatched。
 */
export class SessionFollowUpQueue {
  private readonly states = new Map<string, SessionQueueState>();

  constructor(
    private readonly onQueueChanged?: (payload: SessionFollowUpQueuePayload) => void,
    private readonly nowIso: () => string = () => new Date().toISOString(),
  ) {}

  private getOrCreateState(sessionId: string): SessionQueueState {
    let state = this.states.get(sessionId);
    if (!state) {
      state = {
        items: [],
        dispatchedIds: [],
        draining: false,
        interruptGuardCount: 0,
        paused: false,
        generation: 0,
        clearGeneration: 0,
      };
      this.states.set(sessionId, state);
    }
    return state;
  }

  private recordDispatchedId(state: SessionQueueState, queueId: string): void {
    state.dispatchedIds.push(queueId);
    if (state.dispatchedIds.length > MAX_DISPATCHED_HISTORY_PER_SESSION) {
      state.dispatchedIds.splice(0, state.dispatchedIds.length - MAX_DISPATCHED_HISTORY_PER_SESSION);
    }
  }

  private emit(sessionId: string, state: SessionQueueState, reason?: FollowUpQueueEventReason): void {
    this.onQueueChanged?.({
      sessionId,
      items: state.items.map(toSummary),
      ...(reason ? { reason } : {}),
    });
  }

  listSummaries(sessionId: string): QueuedFollowUpSummary[] {
    const state = this.states.get(sessionId);
    return state ? state.items.map(toSummary) : [];
  }

  isPaused(sessionId: string): boolean {
    return this.states.get(sessionId)?.paused ?? false;
  }

  enqueue(input: {
    sessionId: string;
    prompt: string;
    clientUserMessageId?: string;
    attachments?: SessionAttachment[];
    workspaceFileRefs?: WorkspaceFileReference[];
    quote?: MessageQuoteRef;
  }): EnqueueFollowUpResult {
    const state = this.getOrCreateState(input.sessionId);
    // 幂等去重：同 clientUserMessageId 已在队列中直接返回原项与位置
    if (input.clientUserMessageId) {
      const existingIdx = state.items.findIndex(
        (item) => item.clientUserMessageId === input.clientUserMessageId,
      );
      if (existingIdx >= 0) {
        return {
          item: state.items[existingIdx]!,
          position: existingIdx + 1,
          deduplicated: true,
          queue: state.items.map(toSummary),
        };
      }
    }
    if (state.items.length >= MAX_FOLLOWUP_QUEUE_PER_SESSION) {
      throw new SessionFollowUpQueueError(
        "queue_full",
        409,
        `当前会话排队追问已达上限（最多 ${MAX_FOLLOWUP_QUEUE_PER_SESSION} 条）`,
        input.sessionId,
      );
    }
    const item: QueuedFollowUpInput = {
      queueId: `q_${randomUUID().slice(0, 12)}`,
      sessionId: input.sessionId,
      ...(input.clientUserMessageId ? { clientUserMessageId: input.clientUserMessageId } : {}),
      prompt: input.prompt,
      ...(input.attachments && input.attachments.length > 0 ? { attachments: [...input.attachments] } : {}),
      ...(input.workspaceFileRefs && input.workspaceFileRefs.length > 0
        ? { workspaceFileRefs: [...input.workspaceFileRefs] }
        : {}),
      ...(input.quote ? { quote: input.quote } : {}),
      createdAt: this.nowIso(),
    };
    state.items.push(item);
    state.paused = false;
    this.emit(input.sessionId, state, "enqueued");
    return {
      item,
      position: state.items.length,
      deduplicated: false,
      queue: state.items.map(toSummary),
    };
  }

  cancel(sessionId: string, queueId: string): QueuedFollowUpSummary[] {
    const state = this.states.get(sessionId);
    if (!state) {
      throw new SessionFollowUpQueueError(
        "queued_input_not_found",
        404,
        "未找到对应的排队消息",
        sessionId,
      );
    }
    const idx = state.items.findIndex((item) => item.queueId === queueId);
    if (idx >= 0) {
      state.items.splice(idx, 1);
      const summaries = state.items.map(toSummary);
      this.emit(sessionId, state, "cancelled");
      return summaries;
    }
    if (state.dispatchingQueueId === queueId || state.dispatchedIds.includes(queueId)) {
      throw new SessionFollowUpQueueError(
        "already_dispatched",
        409,
        "该条排队消息已开始发送，无法取消",
        sessionId,
      );
    }
    throw new SessionFollowUpQueueError(
      "queued_input_not_found",
      404,
      "未找到对应的排队消息",
      sessionId,
    );
  }

  /** 手动停止、取消或会话销毁时原子清空未消费队列并递增代次防幽灵续发。 */
  clearOnInterrupt(sessionId: string): boolean {
    const state = this.states.get(sessionId);
    if (!state) return false;
    state.generation += 1;
    state.clearGeneration += 1;
    state.paused = false;
    const hadItems = state.items.length > 0;
    state.items = [];
    if (hadItems) {
      this.emit(sessionId, state, "cleared_on_interrupt");
    }
    return hadItems;
  }

  /** 当前回合报错时暂停自动续发，保留队列交用户决定取消或重试。 */
  pauseOnError(sessionId: string): boolean {
    const state = this.states.get(sessionId);
    if (!state || state.items.length === 0) return false;
    state.paused = true;
    this.emit(sessionId, state, "paused_on_error");
    return true;
  }

  deleteSession(sessionId: string): void {
    this.clearOnInterrupt(sessionId);
    this.states.delete(sessionId);
  }

  /**
   * 为 `interrupt_and_send` 提供并发互斥护栏：
   * 执行期间阻止旧轮次中断收尾触发自动 drainNext，避免与新消息并发双发。
   */
  async runWithInterruptGuard<T>(sessionId: string, fn: () => Promise<T>): Promise<T> {
    const state = this.getOrCreateState(sessionId);
    state.generation += 1;
    state.interruptGuardCount += 1;
    try {
      return await fn();
    } finally {
      state.interruptGuardCount = Math.max(0, state.interruptGuardCount - 1);
    }
  }

  /**
   * 原子按 queueId 立即发送完整排队消息（保留完整 prompt/attachments/workspaceFileRefs）：
   * - 派发期间持有 interruptGuard 防止并发 drainNext 双发，且并发 cancel/sendNow 均返回 409 already_dispatched；
   * - 派发成功才标记已出队、解除 paused 锁定并广播 dequeued；
   * - 派发失败且未被手动中断/销毁时，将原项恢复到原位置，严禁静默丢消息。
   */
  async sendNow<T>(
    sessionId: string,
    queueId: string,
    dispatch: (item: QueuedFollowUpInput) => Promise<T>,
  ): Promise<{ result: T; queue: QueuedFollowUpSummary[] }> {
    const state = this.states.get(sessionId);
    if (!state) {
      throw new SessionFollowUpQueueError(
        "queued_input_not_found",
        404,
        "未找到对应的排队消息",
        sessionId,
      );
    }
    const idx = state.items.findIndex((item) => item.queueId === queueId);
    if (idx < 0) {
      if (state.dispatchingQueueId === queueId || state.dispatchedIds.includes(queueId)) {
        throw new SessionFollowUpQueueError(
          "already_dispatched",
          409,
          "该条排队消息已开始发送，无法重复发送",
          sessionId,
        );
      }
      throw new SessionFollowUpQueueError(
        "queued_input_not_found",
        404,
        "未找到对应的排队消息",
        sessionId,
      );
    }
    const [item] = state.items.splice(idx, 1);
    state.generation += 1;
    const guardClearGeneration = state.clearGeneration;
    state.interruptGuardCount += 1;
    state.dispatchingQueueId = item!.queueId;
    try {
      const result = await dispatch(item!);
      this.recordDispatchedId(state, item!.queueId);
      state.paused = false;
      this.emit(sessionId, state, "dequeued");
      return {
        result,
        queue: state.items.map(toSummary),
      };
    } catch (error) {
      // 派发失败且期间未被手动中断/删除（clearGeneration 未变），恢复原项到原位置防静默丢消息
      if (this.states.get(sessionId) === state && state.clearGeneration === guardClearGeneration) {
        const restoreIdx = Math.min(idx, state.items.length);
        state.items.splice(restoreIdx, 0, item!);
      }
      throw error;
    } finally {
      state.interruptGuardCount = Math.max(0, state.interruptGuardCount - 1);
      if (state.dispatchingQueueId === item!.queueId) {
        state.dispatchingQueueId = undefined;
      }
    }
  }

  /**
   * 仅当当前回合自然 completed 后调用：
   * 先执行前置可派发检查，再按串行锁原子 shift() 队首消息并交由 dispatch 续发。
   */
  async drainNext(
    sessionId: string,
    dispatch: (item: QueuedFollowUpInput) => Promise<void>,
    canDispatch?: () => boolean,
  ): Promise<boolean> {
    const state = this.states.get(sessionId);
    if (!state || state.paused || state.draining || state.interruptGuardCount > 0 || state.items.length === 0) {
      return false;
    }
    if (canDispatch && !canDispatch()) {
      return false;
    }
    const nextItem = state.items.shift();
    if (!nextItem) return false;
    const expectedGeneration = state.generation;
    state.draining = true;
    state.dispatchingQueueId = nextItem.queueId;
    this.recordDispatchedId(state, nextItem.queueId);
    this.emit(sessionId, state, "dequeued");
    try {
      await dispatch(nextItem);
      return true;
    } catch {
      // 续发失败时若队列仍有剩余且代次未变，暂停自动续发防盲发风暴
      if (state.generation === expectedGeneration && state.items.length > 0) {
        state.paused = true;
        this.emit(sessionId, state, "paused_on_error");
      }
      return false;
    } finally {
      state.draining = false;
      if (state.dispatchingQueueId === nextItem.queueId) {
        state.dispatchingQueueId = undefined;
      }
    }
  }
}
