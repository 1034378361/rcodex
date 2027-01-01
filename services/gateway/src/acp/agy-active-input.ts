import type { PromptResponse } from "@agentclientprotocol/sdk";
import {
  expireAcpTurnInteractions,
  type AcpActiveTurnState,
  type AcpRuntimeEvent,
  type AcpTurnRef,
} from "./acp-interaction-handler.js";
import { normalizeAcpTurnTokenUsage } from "./acp-model-catalog.js";
import { createAcpError, toAcpError, type AcpAgentProfile } from "./acp-profile.js";
import type { AcpSessionSlot } from "./acp-session-config.js";

export type AgyAppendReasonCode =
  | "append_not_enabled"
  | "append_capability_not_ready"
  | "waiting_interaction"
  | "append_already_in_flight"
  | "append_turn_quota_reached"
  | "turn_changed"
  | "task_not_running"
  | "binding_drifted"
  | "slot_quarantined"
  | "append_wait_timeout"
  | "append_rpc_rejected"
  | "unsupported_provider";

export interface AgyAppendPromptTracker {
  /** 当前逻辑回合仍未返回的 session/prompt RPC 数量（初始 P=1；S 发出后=2；归 0 才允许唯一结算）。 */
  activePromptCount: number;
  /** 最新有效 RPC 序号（P=1, S=2）；首批硬限每逻辑回合最多 1 次原生追加。 */
  latestPromptSeq: number;
  /** 当前在途追加对应的 AG-03 inputId。 */
  inFlightInputId?: string;
  /** 进程/连接代次（每次创建/切换 AcpProcess 递增，防跨进程误投）。 */
  processEpoch: number;
  /** 跨 P / S 累加的原始 Token 用量（最后归 0 时统一补报）。 */
  usageSum: {
    inputTokens: number;
    outputTokens: number;
    cachedReadTokens: number;
    cachedWriteTokens: number;
    thoughtTokens: number;
    totalTokens: number;
  };
  /** 是否收到过至少一次真实 usage。 */
  hasUsage: boolean;
  /** 唯一终态结算锁：仅允许执行一次 emit("finished")。 */
  finalSettled: boolean;
  /** 若任一 RPC 超时转 uncertain、异常残留或主逻辑中止但子 RPC 未归零，标为隔离禁复用。 */
  quarantined: boolean;
  /** 最新终态映射信息（供最终归 0 时唯一结算；未设置前默认 completed，failed/cancelled 覆盖）。 */
  finalStatus?: "completed" | "failed" | "cancelled";
  finalError?: string;
  finalRawError?: string;
  finalInterruptionReason?: "gateway_restart";
  /** 当前挂起追加在 P 提前让位时的回调。 */
  onEarlyYield?: () => void;
}

export interface AgyNativeAppendConfig {
  enabled: boolean;
  allowlist: ReadonlySet<string>;
}

function parseBoolEnv(raw: string | undefined, fallback = false): boolean {
  if (raw === undefined || raw.trim() === "") return fallback;
  const v = raw.trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(v)) return true;
  if (["0", "false", "no", "off"].includes(v)) return false;
  return fallback;
}

/**
 * 解析 agy 原生运行中追加灰度开关（默认全关闭，零生产影响）。
 * 白名单格式：`groupId:botId,groupId:*`，亦支持 `*` / `*:*` 全局放行全部协作群与 antigravity 成员（空值 Fail-Closed）。
 */
export function resolveAgyNativeAppendConfig(env: NodeJS.ProcessEnv = process.env): AgyNativeAppendConfig {
  const enabled = parseBoolEnv(env.RCODEX_AGY_NATIVE_APPEND_ENABLED, false);
  const rawList = env.RCODEX_AGY_NATIVE_APPEND_ALLOWLIST ?? "";
  const allowlist = new Set(
    rawList
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean),
  );
  return { enabled, allowlist };
}

export function isAgyNativeAppendAllowed(
  groupId: string,
  botId: string,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const cfg = resolveAgyNativeAppendConfig(env);
  if (!cfg.enabled) return false;
  const g = groupId.trim();
  const b = botId.trim();
  if (!g || !b) return false;
  if (cfg.allowlist.has("*") || cfg.allowlist.has("*:*")) return true;
  return cfg.allowlist.has(`${g}:${b}`) || cfg.allowlist.has(`${g}:*`);
}

export function createAgyAppendPromptTracker(processEpoch: number): AgyAppendPromptTracker {
  return {
    activePromptCount: 1,
    latestPromptSeq: 1,
    processEpoch,
    usageSum: {
      inputTokens: 0,
      outputTokens: 0,
      cachedReadTokens: 0,
      cachedWriteTokens: 0,
      thoughtTokens: 0,
      totalTokens: 0,
    },
    hasUsage: false,
    finalSettled: false,
    quarantined: false,
  };
}

export function accumulateAgyPromptUsage(
  tracker: AgyAppendPromptTracker,
  usage: PromptResponse["usage"] | undefined,
): void {
  if (!usage) return;
  const add = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  tracker.usageSum.inputTokens += add(usage.inputTokens);
  tracker.usageSum.outputTokens += add(usage.outputTokens);
  tracker.usageSum.cachedReadTokens += add(usage.cachedReadTokens);
  tracker.usageSum.cachedWriteTokens += add(usage.cachedWriteTokens);
  tracker.usageSum.thoughtTokens += add(usage.thoughtTokens);
  tracker.usageSum.totalTokens += add(usage.totalTokens);
  tracker.hasUsage = true;
}

export interface AgyAppendPreconditionInput {
  profile: AcpAgentProfile;
  slot: AcpSessionSlot | undefined;
  expectedTurnId: string;
  expectedProcessEpoch?: number;
  groupId?: string;
  botId?: string;
  env?: NodeJS.ProcessEnv;
  hasPendingAskOrInput?: boolean;
}

export type AgyAppendPreconditionResult =
  | { ok: true; tracker: AgyAppendPromptTracker; turn: AcpTurnRef; active: AcpActiveTurnState }
  | { ok: false; statusCode: 409; reasonCode: AgyAppendReasonCode; fallbackSuggested: "queue" };

/**
 * AG-04 硬阀 3：启动能力 5 项前置自检（拦截 DevEco、冷启动 modelUsed:null、待审批/拍板与并发第二条追加）。
 */
export function checkAgyAppendPreconditions(input: AgyAppendPreconditionInput): AgyAppendPreconditionResult {
  // 硬阀 4：物理隔离 DevEco 及其他 ACP 引擎。
  if (input.profile.provider !== "antigravity") {
    return { ok: false, statusCode: 409, reasonCode: "unsupported_provider", fallbackSuggested: "queue" };
  }
  if (input.groupId && input.botId && !isAgyNativeAppendAllowed(input.groupId, input.botId, input.env)) {
    return { ok: false, statusCode: 409, reasonCode: "append_not_enabled", fallbackSuggested: "queue" };
  }
  const slot = input.slot;
  if (!slot || !slot.process?.alive) {
    return { ok: false, statusCode: 409, reasonCode: "binding_drifted", fallbackSuggested: "queue" };
  }
  if (slot.quarantined || slot.appendTracker?.quarantined) {
    return { ok: false, statusCode: 409, reasonCode: "slot_quarantined", fallbackSuggested: "queue" };
  }
  if (input.expectedProcessEpoch !== undefined && slot.processEpoch !== input.expectedProcessEpoch) {
    return { ok: false, statusCode: 409, reasonCode: "binding_drifted", fallbackSuggested: "queue" };
  }
  const active = slot.active;
  const turn = active?.ready;
  if (!active || !turn || active.cancelled || active.steered) {
    return { ok: false, statusCode: 409, reasonCode: "task_not_running", fallbackSuggested: "queue" };
  }
  if (turn.turnId !== input.expectedTurnId) {
    return { ok: false, statusCode: 409, reasonCode: "turn_changed", fallbackSuggested: "queue" };
  }
  // 拦截 AG-01 预实验暴露的冷启动 modelUsed: null。
  if (!slot.model?.trim()) {
    return { ok: false, statusCode: 409, reasonCode: "append_capability_not_ready", fallbackSuggested: "queue" };
  }
  if (input.hasPendingAskOrInput || active.approvals.size > 0 || active.elicitations.size > 0) {
    return { ok: false, statusCode: 409, reasonCode: "waiting_interaction", fallbackSuggested: "queue" };
  }
  const tracker = slot.appendTracker;
  if (!tracker || tracker.finalSettled) {
    return { ok: false, statusCode: 409, reasonCode: "task_not_running", fallbackSuggested: "queue" };
  }
  if (tracker.activePromptCount >= 2 || tracker.inFlightInputId) {
    return { ok: false, statusCode: 409, reasonCode: "append_already_in_flight", fallbackSuggested: "queue" };
  }
  if (tracker.latestPromptSeq >= 2) {
    return { ok: false, statusCode: 409, reasonCode: "append_turn_quota_reached", fallbackSuggested: "queue" };
  }
  return { ok: true, tracker, turn, active };
}

export interface SettleAgyPromptDeps {
  profile: AcpAgentProfile;
  idleMs: number;
  emit(event: AcpRuntimeEvent): void;
  isCurrentSlot(slot: AcpSessionSlot): boolean;
  onTurnSettled(slot: AcpSessionSlot, idleMs: number): void;
  onQuarantinedRetire?(slot: AcpSessionSlot): void;
}

/**
 * 统一递减 activePromptCount；仅当最后一个在途 RPC 归 0 时执行唯一一次终态结算与槽位回收。
 * 若 tracker.quarantined 为 true，则销毁隔离槽位禁止复用。
 */
export function releaseAgyPromptAndMaybeSettle(
  deps: SettleAgyPromptDeps,
  slot: AcpSessionSlot,
  active: AcpActiveTurnState,
  tracker: AgyAppendPromptTracker,
  outcome: {
    usage?: PromptResponse["usage"];
    status: "completed" | "failed" | "cancelled";
    error?: string;
    rawError?: string;
    interruptionReason?: "gateway_restart";
    isPrimary: boolean;
  },
): { settledNow: boolean; remaining: number } {
  accumulateAgyPromptUsage(tracker, outcome.usage);
  // 任一在途 RPC 返回 failed/cancelled 或最新接管者返回时更新汇总终态（取消优先）。
  if (outcome.status === "cancelled" || active.cancelled) {
    tracker.finalStatus = "cancelled";
    tracker.finalError = undefined;
    tracker.finalRawError = undefined;
    tracker.finalInterruptionReason = undefined;
  } else if (outcome.status === "failed") {
    tracker.finalStatus = "failed";
    tracker.finalError = outcome.error ?? tracker.finalError;
    tracker.finalRawError = outcome.rawError ?? tracker.finalRawError;
    tracker.finalInterruptionReason = outcome.interruptionReason ?? tracker.finalInterruptionReason;
  } else if (tracker.finalStatus === undefined) {
    tracker.finalStatus = "completed";
  }

  tracker.activePromptCount = Math.max(0, tracker.activePromptCount - 1);
  if (outcome.isPrimary && tracker.activePromptCount > 0 && tracker.onEarlyYield) {
    const cb = tracker.onEarlyYield;
    tracker.onEarlyYield = undefined;
    cb();
  }

  if (tracker.activePromptCount > 0) {
    return { settledNow: false, remaining: tracker.activePromptCount };
  }
  if (tracker.finalSettled) {
    return { settledNow: false, remaining: 0 };
  }
  tracker.finalSettled = true;
  const turn = active.ready!;
  const isQuarantined = tracker.quarantined || slot.quarantined === true;
  if (isQuarantined) {
    slot.quarantined = true;
  }

  if (tracker.hasUsage) {
    const tokenUsage = normalizeAcpTurnTokenUsage(
      {
        inputTokens: tracker.usageSum.inputTokens,
        outputTokens: tracker.usageSum.outputTokens,
        cachedReadTokens: tracker.usageSum.cachedReadTokens,
        cachedWriteTokens: tracker.usageSum.cachedWriteTokens,
        thoughtTokens: tracker.usageSum.thoughtTokens,
        totalTokens: tracker.usageSum.totalTokens,
      },
      slot.contextWindow,
      slot.contextUsedTokens,
    );
    if (tokenUsage) {
      deps.emit({
        ...turn,
        type: "output",
        output: {
          eventType: "thread/tokenUsage/updated",
          chunk: "",
          jsonPayload: {
            sourceProtocol: "acp",
            sourceProvider: deps.profile.provider,
            turnId: turn.turnId,
            tokenUsage,
          },
        },
      });
    }
  }

  const resolvedStatus = tracker.finalStatus ?? "failed";
  expireAcpTurnInteractions(active);
  try {
    active.output?.finish(resolvedStatus);
    if (!active.steered) {
      deps.emit({
        ...turn,
        type: "finished",
        status: resolvedStatus,
        error: tracker.finalError,
        ...(tracker.finalRawError ? { rawError: tracker.finalRawError } : {}),
        ...(tracker.finalInterruptionReason ? { interruptionReason: tracker.finalInterruptionReason } : {}),
      });
    }
  } finally {
    if (slot.active === active) slot.active = undefined;
    if (slot.appendTracker === tracker) slot.appendTracker = undefined;
    active.settle();
    if (isQuarantined && deps.onQuarantinedRetire) {
      deps.onQuarantinedRetire(slot);
    } else if (!active.steered && deps.isCurrentSlot(slot)) {
      deps.onTurnSettled(slot, deps.idleMs);
    }
  }
  return { settledNow: true, remaining: 0 };
}

export interface AppendActivePromptResult {
  outcome: "accepted" | "rejected_not_applied" | "uncertain";
  reasonCode?: string;
}

export interface ExecuteAgyActiveAppendInput {
  deps: SettleAgyPromptDeps;
  slot: AcpSessionSlot;
  inputId: string;
  expectedTurnId: string;
  expectedProcessEpoch?: number;
  prompt: Array<Record<string, unknown>>;
  groupId?: string;
  botId?: string;
  env?: NodeJS.ProcessEnv;
  hasPendingAskOrInput?: boolean;
  /** 业务观测等待窗口（默认 15s）；超时仅转 uncertain + quarantined，绝不关闭主连接。 */
  observeTimeoutMs?: number;
  onAcceptedEvidence?: (evidence: "early_yield" | "direct_reply") => void;
}

/**
 * 在同一活跃 agy 会话上发送原生追加 `session/prompt`（硬阀 1：底层必传 timeout=0）：
 * - P 提前让位或 S 正常返回均触发 accepted；
 * - 业务等待超时仅将状态置为 uncertain 并隔离槽位（quarantined=true），绝不取消或关闭主进程。
 */
export async function executeAgyActiveAppend(input: ExecuteAgyActiveAppendInput): Promise<AppendActivePromptResult> {
  const pre = checkAgyAppendPreconditions({
    profile: input.deps.profile,
    slot: input.slot,
    expectedTurnId: input.expectedTurnId,
    expectedProcessEpoch: input.expectedProcessEpoch,
    groupId: input.groupId,
    botId: input.botId,
    env: input.env,
    hasPendingAskOrInput: input.hasPendingAskOrInput,
  });
  if (!pre.ok) {
    return { outcome: "rejected_not_applied", reasonCode: pre.reasonCode };
  }
  const { tracker, turn, active } = pre;
  const { slot, deps } = input;
  const observeTimeoutMs = input.observeTimeoutMs ?? 15_000;

  let evidenceReported = false;
  let timedOut = false;
  const markAccepted = (evidence: "early_yield" | "direct_reply") => {
    if (evidenceReported || timedOut) return;
    evidenceReported = true;
    input.onAcceptedEvidence?.(evidence);
  };

  tracker.activePromptCount += 1;
  tracker.latestPromptSeq += 1;
  tracker.inFlightInputId = input.inputId;
  tracker.onEarlyYield = () => {
    if (tracker.inFlightInputId === input.inputId) {
      tracker.inFlightInputId = undefined;
    }
    markAccepted("early_yield");
  };

  // 硬阀 1：显式传入 timeout=0，隔离业务等待超时与 AcpProcess.close() 断连。
  const rpcPromise = slot.process!.call<PromptResponse>(
    (agent) =>
      agent.request("session/prompt", {
        sessionId: turn.providerSessionId,
        prompt: input.prompt,
      }),
    0,
  );

  let settledRpc = false;
  const handledRpc = rpcPromise.then(
    (result) => {
      settledRpc = true;
      if (tracker.inFlightInputId === input.inputId) tracker.inFlightInputId = undefined;
      tracker.onEarlyYield = undefined;
      const status = result?.stopReason === "cancelled"
        ? "cancelled"
        : result?.stopReason === "end_turn"
          ? "completed"
          : "failed";
      const error = status === "failed"
        ? createAcpError(
            deps.profile,
            result?.stopReason === "max_tokens" || result?.stopReason === "max_turn_requests" || result?.stopReason === "refusal"
              ? result.stopReason
              : "failed",
          ).message
        : undefined;
      releaseAgyPromptAndMaybeSettle(deps, slot, active, tracker, {
        usage: result?.usage,
        status,
        error,
        isPrimary: false,
      });
      if (status === "completed") markAccepted("direct_reply");
      return status === "completed" || status === "cancelled"
        ? ({ outcome: "accepted" } as AppendActivePromptResult)
        : ({ outcome: "uncertain", reasonCode: result?.stopReason ?? "unexpected_stop_reason" } as AppendActivePromptResult);
    },
    (failure) => {
      settledRpc = true;
      if (tracker.inFlightInputId === input.inputId) tracker.inFlightInputId = undefined;
      tracker.onEarlyYield = undefined;
      const reason = toAcpError(deps.profile, failure, "failed");
      // 管道写出后断线/退出/异常均不能自动重投，标记 quarantined 禁止槽位复用。
      tracker.quarantined = true;
      slot.quarantined = true;
      releaseAgyPromptAndMaybeSettle(deps, slot, active, tracker, {
        status: active.cancelled ? "cancelled" : "failed",
        error: reason.message,
        isPrimary: false,
      });
      return { outcome: "uncertain", reasonCode: reason.code } as AppendActivePromptResult;
    },
  );

  if (!Number.isFinite(observeTimeoutMs) || observeTimeoutMs <= 0) {
    return handledRpc;
  }

  let timer: NodeJS.Timeout | undefined;
  const timeoutPromise = new Promise<AppendActivePromptResult>((resolve) => {
    timer = setTimeout(() => {
      if (settledRpc || evidenceReported) return;
      // A8 硬约束：业务等待超时仅隔离槽位并返回 uncertain，绝不 cancel/close 存活主连接。
      timedOut = true;
      if (tracker.inFlightInputId === input.inputId) tracker.inFlightInputId = undefined;
      tracker.onEarlyYield = undefined;
      tracker.quarantined = true;
      slot.quarantined = true;
      resolve({ outcome: "uncertain", reasonCode: "append_wait_timeout" });
    }, observeTimeoutMs);
  });

  try {
    return await Promise.race([handledRpc, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export interface BoundSlotMatchResult {
  matched: boolean;
  slot?: AcpSessionSlot;
  reasonCode?: AgyAppendReasonCode;
}

/**
 * 严格只读精确槽位校验（配合 AntigravityRuntimeClient.findActiveBoundSlot 使用，零创建副作用）。
 */
export function matchActiveBoundSlot(input: {
  slot: AcpSessionSlot | undefined;
  expectedTurnId: string;
  expectedProcessEpoch?: number;
}): BoundSlotMatchResult {
  if (!input.slot || !input.slot.process?.alive) {
    return { matched: false, reasonCode: "binding_drifted" };
  }
  if (input.slot.quarantined || input.slot.appendTracker?.quarantined) {
    return { matched: false, reasonCode: "slot_quarantined" };
  }
  if (input.expectedProcessEpoch !== undefined && input.slot.processEpoch !== input.expectedProcessEpoch) {
    return { matched: false, reasonCode: "binding_drifted" };
  }
  if (!input.slot.active?.ready || input.slot.active.cancelled || input.slot.active.steered) {
    return { matched: false, reasonCode: "task_not_running" };
  }
  if (input.slot.active.ready.turnId !== input.expectedTurnId) {
    return { matched: false, reasonCode: "turn_changed" };
  }
  return { matched: true, slot: input.slot };
}
