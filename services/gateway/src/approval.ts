export type ApprovalStatus = "pending" | "approved" | "rejected" | "expired";
export type ApprovalDecision = "approved" | "rejected";
export type ApprovalResolveMode = ApprovalDecision | "always";
export type ApprovalRiskLevel = "L1" | "L2" | "L3";
export const APPROVAL_DEFAULT_L3_TTL_MS = 24 * 60 * 60 * 1000;

export interface ApprovalRule {
  id: string;
  workspacePath: string;
  requestMethod: string;
  commandPreview?: string;
  commandFingerprint?: string;
  createdAt: string;
}

/** 仅供客户端决定展示哪些授权按钮，不携带底层 SDK 原始输入。 */
export interface ApprovalPermissionMetadata {
  allowedDecisions?: ApprovalResolveMode[];
  permissionMode?: string;
}

export interface ApprovalRequest {
  id: string;
  sessionId: string;
  threadId?: string;
  turnId?: string;
  itemId?: string;
  backendRequestId?: string | number;
  status: ApprovalStatus;
  riskLevel?: ApprovalRiskLevel;
  summary: string;
  reason: string;
  businessActionTitle?: string;
  targetSummary?: string;
  triggerSnapshot?: string;
  source: "stdout" | "stderr" | "event";
  requestMethod?: string;
  command?: string;
  cwd?: string;
  sourceEventType?: string;
  rawEvent?: string;
  permissionMetadata?: ApprovalPermissionMetadata;
  createdAt: string;
  expiresAt?: string;
  resolvedAt?: string;
  decisionNote?: string;
  autoApproved?: boolean;
  commandFingerprint?: string;
  /** 一次性防语音绕过确认令牌：仅允许通过用户态 HTTP/WS 独立下发，严禁进入 Agent Prompt 或语音上下文。 */
  confirmChallenge?: string;
  confirmChallengeConsumedAt?: string;
}

/** 将审批对象脱敏给 Agent Prompt 或语音上下文使用，严禁透出一次性 confirmChallenge。 */
export function sanitizeApprovalForAgent(approval: ApprovalRequest): Omit<ApprovalRequest, "confirmChallenge" | "confirmChallengeConsumedAt"> {
  const { confirmChallenge: _challenge, confirmChallengeConsumedAt: _consumed, ...safe } = approval;
  return safe;
}

export function normalizeCommandFingerprint(command: string | undefined): string | undefined {
  if (!command) {
    return undefined;
  }

  const normalized = command.replace(/\s+/g, " ").trim().toLowerCase();
  return normalized.length > 0 ? normalized : undefined;
}

export function buildApprovalRuleCommandPreview(command: string | undefined): string | undefined {
  if (!command) {
    return undefined;
  }

  // 规则列表里只需要一个稳定、可读的来源命令摘要。
  // 这里统一压缩空白并截断长度，避免卡片被超长命令撑爆。
  const normalized = command.replace(/\s+/g, " ").trim();
  if (normalized.length === 0) {
    return undefined;
  }

  return normalized.length > 160 ? "${normalized.substring(0, 157)}..." : normalized;
}
