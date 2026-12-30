import type { PersistedDispatchIntent as Intent, PersistedTaskRecord as Task } from "./botgroup-task-ledger.js";
import { BotGroupValidationError, type BotGroupMemberBinding } from "./botgroup-types.js";

export type QualityCheckOutcome = "pass" | "rework" | "escalate";

export type QualityCheckConflictReason =
  | "quality_check_review_conflict"
  | "invalid_quality_check"
  | "quality_check_disabled"
  | "quality_check_unauthorized_target"
  | "quality_check_stale_version"
  | "quality_check_task_cancelled"
  | "quality_check_duplicate_verdict"
  | "quality_check_escalate_requires_decision"
  | "quality_check_verdict_required";

const QUALITY_CHECK_MESSAGES: Record<QualityCheckConflictReason, string> = {
  quality_check_review_conflict:
    "handoffs[].qualityCheck 与 handoffs[].review 严格互斥；内部质检请仅传 qualityCheck（省略 review），最终确认请仅传 review（省略 qualityCheck）",
  invalid_quality_check:
    "qualityCheck 参数不合法或包含不允许自报的来源字段（禁止传入 author/authorBotId/owner/sourceIntentId）",
  quality_check_disabled:
    "当前运行模式不支持结构化 qualityCheck 协议，已拒绝执行以避免丢弃校验条件",
  quality_check_unauthorized_target:
    "qualityCheck 结论的目标成员与台账授权的后继/提交方不一致，已拒绝派发",
  quality_check_stale_version:
    "qualityCheck 轮次或版本与当前待审意图不匹配，旧结论不能放行新版本",
  quality_check_task_cancelled:
    "当前任务已结束或已取消，无法继续执行 qualityCheck 交接",
  quality_check_duplicate_verdict:
    "同一 qualityCheck 审查结论已提交过一次后继，禁止重复派发",
  quality_check_escalate_requires_decision:
    "qualityCheck 结论为 escalate（超出原范围/需决策），请改用 botgroup_ask_user 生成一次明确的待决事项",
  quality_check_verdict_required:
    "当前回合存在未核销的 qualityCheck 待审意图，禁止省略 qualityCheck 改走普通委派；请补齐 qualityCheck={mode:\"verdict\",round,version,outcome:\"pass\"|\"rework\"|\"escalate\"} 或改用 botgroup_ask_user",
};

const CONTROL_CHAR_RE = /[\u0000-\u0008\u200b-\u200f\u202a-\u202e\u2066-\u2069]/u;
const ALLOWED_QC_KEYS = new Set([
  "mode",
  "round",
  "version",
  "passTarget",
  "reworkScope",
  "outcome",
  "summary",
]);

export interface QualityCheckContext {
  round: number;
  version: string;
  /** 服务端从来源意图/发送方身份解析，严禁采信模型自报 */
  authorBotId: string;
  /** 审核通过（含仅非阻塞 P2）后的约定后继 botId */
  passTargetBotId: string;
  /** 可选返工范围说明（仅审计展示） */
  reworkScope?: string;
  /** 发起该审查请求的来源意图 ID */
  sourceIntentId: string;
  /** 同一结论最多提交 1 个后继，防重复回执与重放 */
  resolvedBy?: {
    outcome: QualityCheckOutcome;
    verdictIntentId: string;
    targetBotId: string;
    round: number;
    version: string;
  };
}

export interface QualityCheckChange {
  mode: "request" | "verdict";
  round: number;
  version: string;
  authorBotId: string;
  passTargetBotId: string;
  reworkScope?: string;
  sourceIntentId: string;
  outcome?: QualityCheckOutcome;
  targetBotId: string;
  summary?: string;
}

export function throwQualityCheckConflict(
  reason: QualityCheckConflictReason,
  statusCode: number,
  message?: string,
  meta?: { groupId?: string },
): never {
  console.warn(
    "[botgroup-quality-check-conflict]",
    JSON.stringify({
      reason,
      status: statusCode,
      ...(meta?.groupId ? { groupId: meta.groupId } : {}),
    }),
  );
  throw new BotGroupValidationError(
    message ?? QUALITY_CHECK_MESSAGES[reason],
    "botgroup_quality_check_conflict",
    statusCode,
    { reason },
  );
}

export function hasQualityCheckConflictWithReview(handoffs: unknown): boolean {
  if (!Array.isArray(handoffs)) return false;
  const hasReview = handoffs.some((row) => row && typeof row === "object" && (row as { review?: unknown }).review !== undefined);
  const hasQualityCheck = handoffs.some(
    (row) => row && typeof row === "object" && (row as { qualityCheck?: unknown }).qualityCheck !== undefined,
  );
  return hasReview && hasQualityCheck;
}

function resolveUniqueMemberBotId(raw: string, members: readonly BotGroupMemberBinding[]): string | undefined {
  const trimmed = raw.trim().replace(/^@/, "");
  if (!trimmed) return undefined;
  const matched = members.filter((m) => m.botId === raw.trim() || m.handle === trimmed);
  return matched.length === 1 ? matched[0]!.botId : undefined;
}

/**
 * 在创建 workId 或预留回执前校验结构化 qualityCheck 协议。
 * 仅读取当前任务内意图（O(task.intents)），严禁扫描全群历史消息或引入跨任务授权缓存。
 */
export function stageQualityCheck(
  t: Task,
  sourceIntentId: string,
  senderBotId: string,
  targets: string[],
  members: readonly BotGroupMemberBinding[],
  args: Record<string, unknown>,
): QualityCheckChange | undefined {
  const rows = args.handoffs;
  if (!Array.isArray(rows) || !rows.some((r) => r && typeof r === "object" && (r as { qualityCheck?: unknown }).qualityCheck !== undefined)) {
    // B05：存在未核销的 qualityCheck 待审意图时，禁止省略 qualityCheck 改走普通委派绕过结论核销。
    const activeSource = t.intents.find((i) => i.intentId === sourceIntentId)?.qualityCheck;
    if (activeSource && !activeSource.resolvedBy) {
      throwQualityCheckConflict(
        "quality_check_verdict_required",
        409,
        undefined,
        { groupId: t.identity.groupId },
      );
    }
    return undefined;
  }
  const meta = { groupId: t.identity.groupId };
  if (hasQualityCheckConflictWithReview(rows)) {
    throwQualityCheckConflict("quality_check_review_conflict", 400, undefined, meta);
  }
  if (t.status !== "running") {
    throwQualityCheckConflict("quality_check_task_cancelled", 409, undefined, meta);
  }
  if (t.identity.origin !== "human" || rows.length !== 1 || targets.length !== 1 || Boolean(args.onAllSettled)) {
    throwQualityCheckConflict("invalid_quality_check", 400, undefined, meta);
  }
  const row = rows[0] as { qualityCheck?: unknown; task?: unknown };
  const rawQc = row.qualityCheck;
  if (!rawQc || typeof rawQc !== "object" || Array.isArray(rawQc)) {
    throwQualityCheckConflict("invalid_quality_check", 400, undefined, meta);
  }
  const qc = rawQc as Record<string, unknown>;
  for (const key of Object.keys(qc)) {
    if (!ALLOWED_QC_KEYS.has(key)) {
      throwQualityCheckConflict("invalid_quality_check", 400, undefined, meta);
    }
  }
  if (typeof row.task !== "string" || !row.task.trim() || row.task.length > 4000) {
    throwQualityCheckConflict("invalid_quality_check", 400, undefined, meta);
  }
  const round = qc.round;
  const version = typeof qc.version === "string" ? qc.version.trim() : "";
  if (
    typeof round !== "number"
    || !Number.isSafeInteger(round)
    || round < 1
    || round > 99
    || !version
    || version.length > 128
    || CONTROL_CHAR_RE.test(version)
  ) {
    throwQualityCheckConflict("invalid_quality_check", 400, undefined, meta);
  }
  const summary = qc.summary === undefined
    ? undefined
    : typeof qc.summary === "string" && qc.summary.trim().length <= 400 && !CONTROL_CHAR_RE.test(qc.summary)
      ? qc.summary.trim()
      : throwQualityCheckConflict("invalid_quality_check", 400, undefined, meta);
  const targetBotId = targets[0]!;

  if (qc.mode === "request") {
    if (qc.outcome !== undefined || typeof qc.passTarget !== "string") {
      throwQualityCheckConflict("invalid_quality_check", 400, undefined, meta);
    }
    const reworkScope = qc.reworkScope === undefined
      ? undefined
      : typeof qc.reworkScope === "string" && qc.reworkScope.trim() && qc.reworkScope.trim().length <= 200 && !CONTROL_CHAR_RE.test(qc.reworkScope)
        ? qc.reworkScope.trim()
        : throwQualityCheckConflict("invalid_quality_check", 400, undefined, meta);
    const passTargetBotId = resolveUniqueMemberBotId(qc.passTarget, members);
    if (!passTargetBotId || passTargetBotId === senderBotId || passTargetBotId === targetBotId) {
      throwQualityCheckConflict("quality_check_unauthorized_target", 403, undefined, meta);
    }
    return {
      mode: "request",
      round,
      version,
      authorBotId: senderBotId,
      passTargetBotId,
      ...(reworkScope ? { reworkScope } : {}),
      sourceIntentId,
      targetBotId,
      ...(summary ? { summary } : {}),
    };
  }

  if (qc.mode === "verdict") {
    if (qc.passTarget !== undefined || qc.reworkScope !== undefined) {
      throwQualityCheckConflict("invalid_quality_check", 400, undefined, meta);
    }
    const sourceIntent = t.intents.find((i) => i.intentId === sourceIntentId);
    const active = sourceIntent?.qualityCheck;
    if (!active) {
      throwQualityCheckConflict(
        "invalid_quality_check",
        400,
        "当前回合无台账授权的待审 qualityCheck 来源意图，禁止自报审查结论",
        meta,
      );
    }
    if (active.resolvedBy) {
      throwQualityCheckConflict("quality_check_duplicate_verdict", 409, undefined, meta);
    }
    if (active.round !== round || active.version !== version) {
      throwQualityCheckConflict("quality_check_stale_version", 409, undefined, meta);
    }
    if (qc.outcome === "escalate") {
      throwQualityCheckConflict("quality_check_escalate_requires_decision", 409, undefined, meta);
    }
    if (qc.outcome !== "pass" && qc.outcome !== "rework") {
      throwQualityCheckConflict("invalid_quality_check", 400, undefined, meta);
    }
    const expectedTarget = qc.outcome === "pass" ? active.passTargetBotId : active.authorBotId;
    if (targetBotId !== expectedTarget) {
      throwQualityCheckConflict("quality_check_unauthorized_target", 403, undefined, meta);
    }
    return {
      mode: "verdict",
      round,
      version,
      authorBotId: active.authorBotId,
      passTargetBotId: active.passTargetBotId,
      ...(active.reworkScope ? { reworkScope: active.reworkScope } : {}),
      sourceIntentId,
      outcome: qc.outcome,
      targetBotId,
      ...(summary ? { summary } : {}),
    };
  }

  throwQualityCheckConflict("invalid_quality_check", 400, undefined, meta);
}

/**
 * 在 bindReceipt 的同一台账事务内原子写入 qualityCheck 上下文或核销唯一结论后继。
 */
export function applyQualityCheck(t: Task, change: QualityCheckChange, intent: Intent): void {
  const meta = { groupId: t.identity.groupId };
  if (intent.targetBotId !== change.targetBotId) {
    throwQualityCheckConflict("quality_check_unauthorized_target", 403, undefined, meta);
  }
  if (change.mode === "request") {
    intent.qualityCheck = {
      round: change.round,
      version: change.version,
      authorBotId: change.authorBotId,
      passTargetBotId: change.passTargetBotId,
      ...(change.reworkScope ? { reworkScope: change.reworkScope } : {}),
      sourceIntentId: change.sourceIntentId,
    };
    return;
  }
  const source = t.intents.find((i) => i.intentId === change.sourceIntentId);
  const active = source?.qualityCheck;
  if (!active) {
    throwQualityCheckConflict("invalid_quality_check", 400, undefined, meta);
  }
  if (active.resolvedBy) {
    throwQualityCheckConflict("quality_check_duplicate_verdict", 409, undefined, meta);
  }
  if (active.round !== change.round || active.version !== change.version) {
    throwQualityCheckConflict("quality_check_stale_version", 409, undefined, meta);
  }
  const expectedTarget = change.outcome === "pass" ? active.passTargetBotId : active.authorBotId;
  if (intent.targetBotId !== expectedTarget || (change.outcome !== "pass" && change.outcome !== "rework")) {
    throwQualityCheckConflict("quality_check_unauthorized_target", 403, undefined, meta);
  }
  active.resolvedBy = {
    outcome: change.outcome,
    verdictIntentId: intent.intentId,
    targetBotId: intent.targetBotId,
    round: change.round,
    version: change.version,
  };
}

/** 仅从当前任务传入意图读取结构化质检提醒，不扫描群历史。 */
export function qualityCheckContext(t: Task, intentIds: string[], members: readonly BotGroupMemberBinding[]): string {
  const activeIntent = t.intents.find((i) => intentIds.includes(i.intentId) && i.qualityCheck && !i.qualityCheck.resolvedBy);
  const qc = activeIntent?.qualityCheck;
  if (!qc) return "";
  const authorHandle = members.find((m) => m.botId === qc.authorBotId)?.handle ?? qc.authorBotId;
  const passHandle = members.find((m) => m.botId === qc.passTargetBotId)?.handle ?? qc.passTargetBotId;
  return (
    " 本轮为结构化内部质检（严禁同时传 review）："
    + JSON.stringify({
      round: qc.round,
      version: qc.version,
      passTarget: passHandle,
      reworkTarget: authorHandle,
      ...(qc.reworkScope ? { reworkScope: qc.reworkScope } : {}),
    })
    + "；通过用 qualityCheck={mode:\"verdict\",round,version,outcome:\"pass\"} 交 passTarget，返工用 outcome:\"rework\" 退 reworkTarget，超范围决策请用 botgroup_ask_user。"
  );
}
