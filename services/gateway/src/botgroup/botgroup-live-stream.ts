import type { ServerMessage } from "../protocol.js";
import type { TaskBotAvatarConfig } from "../taskbot-types.js";
import { compactActions, hasOpenFence } from "./botgroup-live.js";
import type { BotGroupLiveDeltaPayload, BotGroupStreamEvent } from "./botgroup-types.js";

/** 与 250ms 底部胶囊 live 节流解耦的主消息流高频增量刷新窗口。 */
export const STREAM_DELTA_FLUSH_MS = 60;
/** 单轮正文字符缓冲上限（64KB 字符），超限冻结追加并置 truncated=true 等待最终 message 落盘。 */
export const MAX_STREAM_TEXT_CHARS = 65_536;

export interface LiveStreamMeta {
  turnId: string;
  botId: string;
  botName: string;
  botAvatar?: TaskBotAvatarConfig;
  isLead?: boolean;
  model?: string;
  startedAt: string;
}

export interface LiveStreamProgressBoundary {
  rawSnapshot: string;
  revision: number;
}

interface LiveStreamState extends LiveStreamMeta {
  rawBuffer: string;
  sanitizedText: string;
  emittedText: string;
  emittedVisible: boolean;
  seq: number;
  revision: number;
  lastReplaceRevision: number;
  truncated: boolean;
  updatedAt: string;
}

/**
 * 复用 botgroup-live.ts 的 compactActions 跨帧动作块清洗逻辑，
 * 隐藏完整/未闭合 botgroup-action 围栏及半闭合前缀，不误伤普通代码块，不做 720 字截尾。
 */
export function sanitizeLiveStreamText(raw: string): string {
  let text = compactActions(raw)
    .replace(/```botgroup-action`{0,2}$/i, "")
    .replace(/\r\n?/g, "\n")
    .replace(/(?<![ \t])[ \t]+$/gm, "")
    .replace(/^[ \t]*\[PASS\][ \t]*$/gim, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  // 抑制末帧只收到动作块语言名的一部分，同时保留普通代码块的闭合围栏。
  const partial = /```[ \t]*([a-z-]*)$/i.exec(text);
  if (partial && "botgroup-action".startsWith(partial[1]!.toLowerCase())) {
    const before = text.slice(0, partial.index).trimEnd();
    if (partial[1] || !hasOpenFence(before)) text = before;
  } else {
    text = text.replace(/(?:^|\n)[ \t]*`{1,2}$/, "").trimEnd();
  }
  if (hasOpenFence(text)) text += "\n```";
  return /[\p{L}\p{N}\p{S}]/u.test(text) ? text : "";
}

/**
 * 从实时 ServerMessage 提取正文更新（仅处理回复文本流，忽略工具调用与推理）。
 * append=true 表示增量追加；append=false 表示快照覆盖（timeline/completed/legacy）。
 */
function extractStreamTextUpdate(message: ServerMessage): { text: string; append: boolean } | undefined {
  const rec = message as unknown as Record<string, unknown>;
  if (rec.type === "session_event" && rec.event && typeof rec.event === "object") {
    const ev = rec.event as Record<string, unknown>;
    if (typeof ev.text === "string") return { text: ev.text, append: false };
    return undefined;
  }
  if (message.type === "session-timeline" && Array.isArray(message.payload?.items)) {
    let lastText: string | undefined;
    for (const item of message.payload.items) {
      if (item.kind === "assistant-message" && typeof item.text === "string") {
        lastText = item.text;
      }
    }
    return lastText !== undefined ? { text: lastText, append: false } : undefined;
  }
  if (message.type === "session-output" && message.payload) {
    const { eventType, jsonPayload, chunk } = message.payload;
    if (eventType === "item/agentMessage/delta") {
      const delta = typeof jsonPayload?.delta === "string"
        ? jsonPayload.delta
        : typeof chunk === "string"
          ? chunk
          : "";
      return delta ? { text: delta, append: true } : undefined;
    }
    if (eventType === "item/started" || eventType === "item/updated" || eventType === "item/completed") {
      const item = jsonPayload?.item;
      if (!item || typeof item !== "object" || Array.isArray(item)) return undefined;
      const itemRec = item as Record<string, unknown>;
      if (itemRec.type === "agentMessage" && typeof itemRec.text === "string") {
        return { text: itemRec.text, append: false };
      }
    }
  }
  return undefined;
}

/**
 * 独立于 WS/Push/250ms 底部胶囊的协作群主消息流增量广播器（60ms 节流、有界内存、零泄漏）。
 */
export class BotGroupLiveStreamStore {
  private readonly groups = new Map<string, Map<string, LiveStreamState>>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly dirty = new Map<string, Set<string>>();

  constructor(
    private readonly options: {
      hasListeners: (groupId: string) => boolean;
      emit: (groupId: string, event: BotGroupStreamEvent) => void;
      nowIso?: () => string;
      flushMs?: number;
    },
  ) {}

  private nowIso(): string {
    return this.options.nowIso?.() ?? new Date().toISOString();
  }

  private toPayload(
    state: LiveStreamState,
    mode: BotGroupLiveDeltaPayload["mode"],
    extra: { delta?: string; text?: string },
  ): BotGroupLiveDeltaPayload {
    return {
      turnId: state.turnId,
      botId: state.botId,
      botName: state.botName,
      ...(state.botAvatar ? { botAvatar: state.botAvatar } : {}),
      ...(state.isLead ? { isLead: true } : {}),
      ...(state.model ? { model: state.model } : {}),
      seq: state.seq,
      mode,
      ...(extra.delta !== undefined ? { delta: extra.delta } : {}),
      ...(extra.text !== undefined ? { text: extra.text } : {}),
      ...(state.truncated ? { truncated: true } : {}),
      startedAt: state.startedAt,
      updatedAt: state.updatedAt,
    };
  }

  begin(groupId: string, meta: LiveStreamMeta): void {
    let map = this.groups.get(groupId);
    if (!map) {
      map = new Map();
      this.groups.set(groupId, map);
    }
    const existing = map.get(meta.turnId);
    if (existing) {
      existing.botName = meta.botName;
      if (meta.botAvatar) existing.botAvatar = meta.botAvatar;
      if (meta.isLead) existing.isLead = true;
      if (meta.model) existing.model = meta.model;
      return;
    }
    map.set(meta.turnId, {
      ...meta,
      rawBuffer: "",
      sanitizedText: "",
      emittedText: "",
      emittedVisible: false,
      seq: 0,
      revision: 0,
      lastReplaceRevision: 0,
      truncated: false,
      updatedAt: meta.startedAt,
    });
  }

  applyServerMessage(groupId: string, turnId: string, message: ServerMessage, nowIso: string): boolean {
    const update = extractStreamTextUpdate(message);
    if (!update) return false;
    const state = this.groups.get(groupId)?.get(turnId);
    if (!state) return false;
    // 已截断且为追加流时提前短路，避免重复字符串拼接与 compactActions 正则扫描。
    if (state.truncated && update.append) return false;

    const merged = compactActions(update.append ? `${state.rawBuffer}${update.text}` : update.text);

    let nextRaw = merged;
    let nextTruncated = update.append ? state.truncated : false;
    if (nextRaw.length > MAX_STREAM_TEXT_CHARS) {
      // 保留完整前 64KB 字符，避免破坏代理对并冻结后续追加。
      nextRaw = nextRaw.slice(0, MAX_STREAM_TEXT_CHARS);
      if (/[\uD800-\uDBFF]$/.test(nextRaw)) nextRaw = nextRaw.slice(0, -1);
      nextTruncated = true;
    }
    // 拷贝字符串避免 V8 长期持有历史切片。
    state.rawBuffer = nextRaw === merged ? merged : `${nextRaw}`;
    const nextSanitized = sanitizeLiveStreamText(state.rawBuffer);
    const bounded = nextSanitized.length > MAX_STREAM_TEXT_CHARS
      ? nextSanitized.slice(0, MAX_STREAM_TEXT_CHARS)
      : nextSanitized;
    const sanitizedTruncated = nextTruncated || nextSanitized.length > MAX_STREAM_TEXT_CHARS;

    if (bounded === state.sanitizedText && sanitizedTruncated === state.truncated && state.rawBuffer === merged) {
      return false;
    }
    state.revision += 1;
    if (!update.append) {
      state.lastReplaceRevision = state.revision;
    }
    state.sanitizedText = bounded;
    state.truncated = sanitizedTruncated;
    state.updatedAt = nowIso;

    if (!this.options.hasListeners(groupId)) {
      return false;
    }
    this.markDirtyAndSchedule(groupId, turnId);
    return true;
  }

  private markDirtyAndSchedule(groupId: string, turnId: string): void {
    let set = this.dirty.get(groupId);
    if (!set) {
      set = new Set();
      this.dirty.set(groupId, set);
    }
    set.add(turnId);
    if (this.timers.has(groupId)) return;
    const timer = setTimeout(() => {
      this.flushGroup(groupId);
    }, this.options.flushMs ?? STREAM_DELTA_FLUSH_MS);
    timer.unref?.();
    this.timers.set(groupId, timer);
  }

  /** 立即冲刷指定群的待发增量（单测与时序校验可直接调用）。 */
  flushGroup(groupId: string): void {
    const timer = this.timers.get(groupId);
    if (timer) {
      clearTimeout(timer);
      this.timers.delete(groupId);
    }
    const pending = this.dirty.get(groupId);
    if (!pending || pending.size === 0) {
      this.dirty.delete(groupId);
      return;
    }
    this.dirty.delete(groupId);
    if (!this.options.hasListeners(groupId)) return;

    const map = this.groups.get(groupId);
    if (!map) return;
    const now = this.nowIso();
    for (const turnId of pending) {
      const state = map.get(turnId);
      if (!state) continue;
      this.emitStateDiff(groupId, state, now);
    }
  }

  private emitStateDiff(groupId: string, state: LiveStreamState, at: string): void {
    const next = state.sanitizedText;
    const prev = state.emittedText;
    if (!next) {
      if (!state.emittedVisible) return;
      state.seq += 1;
      state.emittedText = "";
      state.emittedVisible = false;
      this.options.emit(groupId, {
        type: "live_delta",
        groupId,
        payload: this.toPayload(state, "clear", {}),
        at,
      });
      return;
    }
    if (state.emittedVisible && next === prev) return;
    state.seq += 1;
    if (state.emittedVisible && prev && next.startsWith(prev)) {
      const delta = next.slice(prev.length);
      state.emittedText = next;
      this.options.emit(groupId, {
        type: "live_delta",
        groupId,
        payload: this.toPayload(state, "append", { delta }),
        at,
      });
      return;
    }
    state.emittedText = next;
    state.emittedVisible = true;
    this.options.emit(groupId, {
      type: "live_delta",
      groupId,
      payload: this.toPayload(state, "replace", { text: next }),
      at,
    });
  }

  /**
   * SSE 建连/重连快照：对当前已有可见正文的每个活跃 turnId 补发 1 帧 replace。
   * 若已有其他订阅者在线，先将挂起脏增量统一冲刷给既有订阅者，再以只读方式生成快照，
   * 严禁背着既有订阅者私自推进 seq / emittedText 导致多标签丢字。
   */
  getSnapshotEvents(groupId: string, at = this.nowIso()): BotGroupStreamEvent[] {
    const map = this.groups.get(groupId);
    if (!map || map.size === 0) return [];
    const hasExistingListeners = this.options.hasListeners(groupId);
    if (hasExistingListeners) {
      this.flushGroup(groupId);
    }
    const events: BotGroupStreamEvent[] = [];
    for (const state of map.values()) {
      if (!state.sanitizedText) continue;
      if (!state.emittedVisible || state.emittedText !== state.sanitizedText || state.seq === 0) {
        if (hasExistingListeners) {
          this.emitStateDiff(groupId, state, at);
        } else {
          state.seq += 1;
          state.emittedText = state.sanitizedText;
          state.emittedVisible = true;
        }
      }
      events.push({
        type: "live_delta",
        groupId,
        payload: this.toPayload(state, "replace", { text: state.emittedText }),
        at,
      });
    }
    return events;
  }

  private removeDirty(groupId: string, turnId: string): void {
    const set = this.dirty.get(groupId);
    if (!set) return;
    set.delete(turnId);
    if (set.size === 0) {
      this.dirty.delete(groupId);
      const timer = this.timers.get(groupId);
      if (timer) {
        clearTimeout(timer);
        this.timers.delete(groupId);
      }
    }
  }

  /**
   * 正常落盘结束态原子清理（必须在正式 message 广播之后调用）：
   * 取消挂起 timer / 清除状态，不再发 clear 以免与 message 原地定格竞争。
   */
  settleAfterMessage(groupId: string, turnId: string): void {
    this.removeDirty(groupId, turnId);
    const map = this.groups.get(groupId);
    if (!map) return;
    map.delete(turnId);
    if (map.size === 0) this.groups.delete(groupId);
  }

  /** 在 bot_progress 异步落盘入队前同步捕获当前流式缓冲边界，供落盘后精准剥离旧前缀防吞字。 */
  captureProgressBoundary(groupId: string, turnId: string): LiveStreamProgressBoundary | undefined {
    const state = this.groups.get(groupId)?.get(turnId);
    if (!state) return undefined;
    return {
      rawSnapshot: state.rawBuffer,
      revision: state.revision,
    };
  }

  /**
   * 阶段性进度消息（bot_progress）落盘广播后重置同轮流式缓冲：
   * - 无新增内容：清空缓冲并广播 1 帧 clear，保留 turnId 与递增 seq；
   * - await 期间仅追加了新 delta：仅剥离已落盘旧前缀，保留新段落并发 replace（不发 clear）；
   * - await 期间发生了全量快照覆盖（如 final_answer）：完整保留新正文，绝不误清或丢段。
   */
  resetAfterProgress(
    groupId: string,
    turnId: string,
    at = this.nowIso(),
    boundary?: LiveStreamProgressBoundary,
  ): void {
    this.removeDirty(groupId, turnId);
    const state = this.groups.get(groupId)?.get(turnId);
    if (!state) return;

    // 情况 1：无边界快照，或落盘期间未有新写入，按原语义清空并发 clear。
    const unchanged = !boundary || state.revision === boundary.revision || !state.rawBuffer || state.rawBuffer === boundary.rawSnapshot;
    if (unchanged) {
      state.rawBuffer = "";
      state.sanitizedText = "";
      state.emittedText = "";
      state.truncated = false;
      state.updatedAt = at;
      if (state.emittedVisible) {
        state.emittedVisible = false;
        if (this.options.hasListeners(groupId)) {
          state.seq += 1;
          this.options.emit(groupId, {
            type: "live_delta",
            groupId,
            payload: this.toPayload(state, "clear", {}),
            at,
          });
        }
      }
      return;
    }

    // 情况 2：await 期间发生了全量快照覆盖（如 final_answer），完整保留新正文并发 replace 同步。
    if (state.lastReplaceRevision > boundary.revision || !state.rawBuffer.startsWith(boundary.rawSnapshot)) {
      state.updatedAt = at;
      if (this.options.hasListeners(groupId) && state.sanitizedText && (!state.emittedVisible || state.emittedText !== state.sanitizedText)) {
        state.seq += 1;
        state.emittedText = state.sanitizedText;
        state.emittedVisible = true;
        this.options.emit(groupId, {
          type: "live_delta",
          groupId,
          payload: this.toPayload(state, "replace", { text: state.sanitizedText }),
          at,
        });
      }
      return;
    }

    // 情况 3：await 期间仅追加了新段落 delta，仅剥离已落盘的旧进度前缀。
    const remainingRaw = state.rawBuffer.slice(boundary.rawSnapshot.length);
    const remainingSanitized = sanitizeLiveStreamText(remainingRaw);
    const bounded = remainingSanitized.length > MAX_STREAM_TEXT_CHARS
      ? remainingSanitized.slice(0, MAX_STREAM_TEXT_CHARS)
      : remainingSanitized;
    state.rawBuffer = remainingRaw;
    state.sanitizedText = bounded;
    state.truncated = remainingSanitized.length > MAX_STREAM_TEXT_CHARS;
    state.updatedAt = at;
    if (!bounded) {
      if (state.emittedVisible) {
        state.emittedText = "";
        state.emittedVisible = false;
        if (this.options.hasListeners(groupId)) {
          state.seq += 1;
          this.options.emit(groupId, {
            type: "live_delta",
            groupId,
            payload: this.toPayload(state, "clear", {}),
            at,
          });
        }
      } else {
        state.emittedText = "";
      }
      return;
    }
    state.emittedText = bounded;
    state.emittedVisible = true;
    if (this.options.hasListeners(groupId)) {
      state.seq += 1;
      this.options.emit(groupId, {
        type: "live_delta",
        groupId,
        payload: this.toPayload(state, "replace", { text: bounded }),
        at,
      });
    }
  }

  /**
   * 无消息落盘路径（异常失败 / 取消 / 纯 [PASS] / 中断）：
   * 若该 turnId 曾向订阅者发出可见正文，先发 1 帧 clear 再彻底清理。
   */
  clearTurn(groupId: string, turnId: string, at = this.nowIso()): void {
    this.removeDirty(groupId, turnId);
    const map = this.groups.get(groupId);
    const state = map?.get(turnId);
    if (!state) return;
    map!.delete(turnId);
    if (map!.size === 0) this.groups.delete(groupId);
    if (state.emittedVisible && this.options.hasListeners(groupId)) {
      state.seq += 1;
      state.emittedText = "";
      state.emittedVisible = false;
      this.options.emit(groupId, {
        type: "live_delta",
        groupId,
        payload: this.toPayload(state, "clear", {}),
        at,
      });
    }
  }

  /** 按群与成员批量清理（如单成员强制打断）。 */
  clearBotTurns(groupId: string, botId: string, at = this.nowIso()): void {
    const map = this.groups.get(groupId);
    if (!map) return;
    const toClear: string[] = [];
    for (const [turnId, state] of map.entries()) {
      if (state.botId === botId) toClear.push(turnId);
    }
    for (const turnId of toClear) {
      this.clearTurn(groupId, turnId, at);
    }
  }

  /** 清空整群活跃流（如群中止 / 删群）。 */
  clearGroup(groupId: string, at = this.nowIso()): void {
    const timer = this.timers.get(groupId);
    if (timer) {
      clearTimeout(timer);
      this.timers.delete(groupId);
    }
    this.dirty.delete(groupId);
    const map = this.groups.get(groupId);
    if (!map) return;
    const states = [...map.values()];
    this.groups.delete(groupId);
    if (!this.options.hasListeners(groupId)) return;
    for (const state of states) {
      if (!state.emittedVisible) continue;
      state.seq += 1;
      state.emittedText = "";
      state.emittedVisible = false;
      this.options.emit(groupId, {
        type: "live_delta",
        groupId,
        payload: this.toPayload(state, "clear", {}),
        at,
      });
    }
  }

  hasActiveStream(groupId: string, turnId: string): boolean {
    return Boolean(this.groups.get(groupId)?.has(turnId));
  }

  dispose(): void {
    for (const timer of this.timers.values()) {
      clearTimeout(timer);
    }
    this.timers.clear();
    this.dirty.clear();
    this.groups.clear();
  }
}
