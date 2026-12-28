import { routingCounts } from "./botgroup-routing-trace.js";
import {
  BOTGROUP_COALESCE_MAX_ITEMS,
  BOTGROUP_COALESCE_MAX_TASK_CHARS,
  BOTGROUP_COALESCE_MAX_WINDOW_MS,
  BOTGROUP_COALESCE_WINDOW_MS,
  type BotGroupMemberBinding,
} from "./botgroup-types.js";
import type { BotGroupDeliveryItem } from "./botgroup-delivery.js";
import {
  getDelegateTargetBlockReason,
  type DelegateTargetEligibilityContext,
} from "./botgroup-action-arbiter.js";
import { resolveAutonomousTargetMember } from "./botgroup-autonomous.js";

/** 一期 P0 调度提效可观测指标（纯内存计数，可由服务层与单测直接断言）。 */
export interface BotGroupSchedulingMetrics {
  routing: ReturnType<typeof routingCounts>;
  coalescedDeliveryCount: number;
  autoForwardedWaveCount: number;
  autoForwardFallbackCount: number;
  multiMentionSplitCount: number;
  multiMentionFallbackCount: number;
}

export function createBotGroupSchedulingMetrics(): BotGroupSchedulingMetrics {
  return {
    routing: routingCounts(),
    coalescedDeliveryCount: 0,
    autoForwardedWaveCount: 0,
    autoForwardFallbackCount: 0,
    multiMentionSplitCount: 0,
    multiMentionFallbackCount: 0,
  };
}

/** `botgroup_delegate` 的可选波次收尾自动直推声明（仅当 handoffs >= 2 时生效）。 */
export interface BotGroupWaveAutoForwardSpec {
  /** 解析后的目标成员 botId（在 tool-policy 或服务层完成规范化）。 */
  toBotId: string;
  /** 目标成员展示 handle（便于日志与审计追踪）。 */
  toHandle?: string;
  /** 全部并行分支成功后自动直推给目标成员的任务指令（<= 2000 字符）。 */
  task: string;
  /** 是否要求全部并行分支均成功才直推（默认 true，Fail-Safe）。 */
  onlyIfAllSucceeded: boolean;
}

export const BOTGROUP_AUTO_FORWARD_TASK_MAX_CHARS = 2_000;
const AUTO_FORWARD_BRANCH_EXCERPT_MAX_CHARS = 300;
const AUTO_FORWARD_SUMMARY_MAX_CHARS = 3_200;

/**
 * 判定队列头部 `head` 是否可以与当前批首 `first` 合并为单次模型调用：
 * 严格满足 6 条安全边界（同成员、非特殊独占轮、scope 关键域一致、批大小<=4、总字符<=6000、来源边界隔离）。
 */
export function canCoalesceDeliveryItems(
  first: BotGroupDeliveryItem,
  head: BotGroupDeliveryItem,
  currentBatchSize: number,
  currentTaskChars: number,
): boolean {
  if (first.groupId !== head.groupId || first.targetBotId !== head.targetBotId) return false;
  // 批准范围独占一次执行，不能把追问拼入已封存任务。
  if (first.scope?.approvalId !== undefined || head.scope?.approvalId !== undefined) return false;
  if (first.isSynthesis || head.isSynthesis) return false;
  if (first.todo || head.todo) return false;
  if (first.recoveryOnly || head.recoveryOnly) return false;
  if (currentBatchSize >= BOTGROUP_COALESCE_MAX_ITEMS) return false;
  if (currentTaskChars + head.task.length > BOTGROUP_COALESCE_MAX_TASK_CHARS) return false;

  // 若任一方带有 task scope，双方必须同任务且核心上下文域完全一致，杜绝跨任务/跨拍板/跨来源混批。
  if (first.scope || head.scope) {
    if (!first.scope || !head.scope) return false;
    if (
      first.scope.taskId !== head.scope.taskId
      || first.scope.workId !== head.scope.workId
      || first.scope.replyToAskSeq !== head.scope.replyToAskSeq
      || first.scope.origin !== head.scope.origin
      || first.scope.deployHandoffId !== head.scope.deployHandoffId
    ) {
      return false;
    }
  }

  // 来源边界：显式同任务追问（supplement）允许合并；Bot 交棒仅与 Bot 交棒合并；
  // 人类新消息绝不与 Bot 交棒混批（仅 legacy 无 scope 忙碌排队下允许同源人类消息合批）。
  if (head.supplement === true) {
    return true;
  }
  if (first.fromType === "bot" && head.fromType === "bot") {
    return true;
  }
  return first.fromType === "user" && head.fromType === "user" && !first.scope && !head.scope;
}

/** 将合并后的多条投递组装为编号清晰的聚合任务正文，保留每条来源与顺序。 */
export function formatCoalescedBatchTask(batch: readonly BotGroupDeliveryItem[]): string {
  if (batch.length === 0) return "";
  if (batch.length === 1) return batch[0]!.task;
  const total = batch.length;
  return batch
    .map((item, idx) => {
      const fromLabel = item.fromHandle
        ? `@${item.fromHandle}（${item.fromName}）`
        : item.fromName;
      return `[合并任务 ${idx + 1}/${total} · 来自 ${fromLabel}]\n${item.task}`;
    })
    .join("\n\n");
}

/** 规范化合并窗口时长（0 表示立即放行，正值严格限制在 [1, BOTGROUP_COALESCE_MAX_WINDOW_MS]）。 */
export function clampCoalesceWindowMs(windowMs: number | undefined): number {
  if (typeof windowMs !== "number" || !Number.isFinite(windowMs)) {
    return BOTGROUP_COALESCE_WINDOW_MS;
  }
  if (windowMs <= 0) return 0;
  return Math.min(BOTGROUP_COALESCE_MAX_WINDOW_MS, Math.round(windowMs));
}

interface PendingCoalesceTimer {
  groupId: string;
  targetBotId: string;
  timer: ReturnType<typeof setTimeout>;
  onFlush: () => void;
}

/**
 * 轻量 Bot 投递合并窗口管理器：
 * - 仅针对空闲 worker 的 Bot 交棒短暂延迟（默认 1000ms）以吸收多路并发明细；
 * - 同一 `(groupId, targetBotId)` 仅保留首个定时器，不顺延总等待时间；
 * - 支持提前 flush（满批 / 同伴全结 / 人类新消息）与 dispose/cancel 零泄漏清理。
 */
export class CoalesceWindowManager {
  private readonly timers = new Map<string, PendingCoalesceTimer>();

  private keyOf(groupId: string, targetBotId: string): string {
    return `${groupId}:${targetBotId}`;
  }

  hasPending(groupId: string, targetBotId: string): boolean {
    return this.timers.has(this.keyOf(groupId, targetBotId));
  }

  hasPendingForGroup(groupId: string): boolean {
    for (const entry of this.timers.values()) {
      if (entry.groupId === groupId) return true;
    }
    return false;
  }

  schedule(
    groupId: string,
    targetBotId: string,
    delayMs: number,
    onFlush: () => void,
  ): boolean {
    const key = this.keyOf(groupId, targetBotId);
    if (this.timers.has(key)) return true;
    const effectiveDelay = clampCoalesceWindowMs(delayMs);
    if (effectiveDelay <= 0) return false;
    const timer = setTimeout(() => {
      const current = this.timers.get(key);
      if (!current) return;
      this.timers.delete(key);
      current.onFlush();
    }, effectiveDelay);
    this.timers.set(key, { groupId, targetBotId, timer, onFlush });
    return true;
  }

  flushNow(groupId: string, targetBotId: string): boolean {
    const key = this.keyOf(groupId, targetBotId);
    const entry = this.timers.get(key);
    if (!entry) return false;
    clearTimeout(entry.timer);
    this.timers.delete(key);
    entry.onFlush();
    return true;
  }

  flushGroup(groupId: string): number {
    const entries: PendingCoalesceTimer[] = [];
    for (const [key, entry] of this.timers.entries()) {
      if (entry.groupId !== groupId) continue;
      clearTimeout(entry.timer);
      this.timers.delete(key);
      entries.push(entry);
    }
    for (const entry of entries) {
      entry.onFlush();
    }
    return entries.length;
  }

  cancelBot(groupId: string, targetBotId: string): void {
    const key = this.keyOf(groupId, targetBotId);
    const entry = this.timers.get(key);
    if (!entry) return;
    clearTimeout(entry.timer);
    this.timers.delete(key);
  }

  cancelGroup(groupId: string): void {
    for (const [key, entry] of this.timers.entries()) {
      if (entry.groupId !== groupId) continue;
      clearTimeout(entry.timer);
      this.timers.delete(key);
    }
  }

  dispose(): void {
    for (const entry of this.timers.values()) {
      clearTimeout(entry.timer);
    }
    this.timers.clear();
  }
}

export interface AutoForwardBranchSummaryInput {
  botId: string;
  botName: string;
  resultSeq?: number;
  content?: string;
}

/** 为 `onAllSettled` 确定性直推构建紧凑的各分支产出摘要（单分支 <= 300 字，总长 <= 3200 字）。 */
export function buildAutoForwardTaskSummary(input: {
  task: string;
  branches: readonly AutoForwardBranchSummaryInput[];
}): string {
  const header = input.task.trim();
  if (input.branches.length === 0) return header;
  const lines: string[] = [];
  for (const branch of input.branches) {
    const seqTag = typeof branch.resultSeq === "number" ? `#${branch.resultSeq}` : "已产出";
    const normalized = (branch.content ?? "").replace(/\s+/g, " ").trim();
    const excerpt = normalized.length > AUTO_FORWARD_BRANCH_EXCERPT_MAX_CHARS
      ? `${normalized.slice(0, AUTO_FORWARD_BRANCH_EXCERPT_MAX_CHARS)}…`
      : normalized || "（已完成输出，请查看对应楼层正文）";
    lines.push(`- ${branch.botName}（${seqTag}）：${excerpt}`);
  }
  const combined = `${header}\n\n[上游并行分支产出摘要（共 ${input.branches.length} 路已全部完成）]\n${lines.join("\n")}`;
  if (combined.length <= AUTO_FORWARD_SUMMARY_MAX_CHARS) return combined;
  return `${combined.slice(0, AUTO_FORWARD_SUMMARY_MAX_CHARS - 1)}…`;
}

/**
 * 校验并规范化 `onAllSettled` 字段（供 MCP 工具层与文本块/服务层共用，避免规则漂移）：
 * - 当 `handoffTargetBotIds.size < 2` 时静默忽略（返回 `{ ignored: true }`）；
 * - 当 `handoffTargetBotIds.size >= 2` 时严格校验目标存在、非 self、不在本轮 handoffs 中、满足权限白名单且 task 非空 <= 2000 字。
 */
export function validateOnAllSettledSpec(input: {
  raw: unknown;
  handoffTargetBotIds: ReadonlySet<string>;
  senderBotId: string;
  members: BotGroupMemberBinding[];
  nameByBotId: Map<string, string>;
  eligibilityCtx: DelegateTargetEligibilityContext;
  allowedTargetBotIds: ReadonlySet<string>;
}): { ok: true; spec?: BotGroupWaveAutoForwardSpec; ignoredReason?: string } | { ok: false; error: string } {
  if (input.raw === undefined || input.raw === null) {
    return { ok: true };
  }
  if (input.handoffTargetBotIds.size < 2) {
    return { ok: true, ignoredReason: "single_handoff" };
  }
  if (typeof input.raw !== "object" || Array.isArray(input.raw)) {
    return { ok: false, error: "invalid_on_all_settled" };
  }
  const rec = input.raw as Record<string, unknown>;
  const rawTo = typeof rec.to === "string" ? rec.to.trim() : "";
  const rawTask = typeof rec.task === "string" ? rec.task.trim() : "";
  const onlyIfAllSucceeded = rec.onlyIfAllSucceeded === undefined ? true : rec.onlyIfAllSucceeded === true;
  if (
    !rawTo
    || !rawTask
    || rawTask.length > BOTGROUP_AUTO_FORWARD_TASK_MAX_CHARS
    || (rec.onlyIfAllSucceeded !== undefined && typeof rec.onlyIfAllSucceeded !== "boolean")
  ) {
    return { ok: false, error: "invalid_on_all_settled" };
  }
  const targetMember = resolveAutonomousTargetMember(rawTo, input.members, input.nameByBotId, input.senderBotId);
  if (!targetMember || targetMember.botId === input.senderBotId) {
    return { ok: false, error: "invalid_on_all_settled_target" };
  }
  if (input.handoffTargetBotIds.has(targetMember.botId)) {
    return { ok: false, error: "on_all_settled_target_in_handoffs" };
  }
  const blockReason = getDelegateTargetBlockReason(targetMember.botId, rawTask, input.eligibilityCtx)
    ?? (!input.allowedTargetBotIds.has(targetMember.botId) ? "invalid_target" : undefined);
  if (blockReason) {
    return { ok: false, error: `on_all_settled_${blockReason}` };
  }
  return {
    ok: true,
    spec: {
      toBotId: targetMember.botId,
      toHandle: targetMember.handle,
      task: rawTask,
      onlyIfAllSucceeded,
    },
  };
}
