/**
 * 旁路聊天（Side Chat v1.5）共享类型、冻结边界常量、分级特性开关与 UTF-8/保守 Token 工具。
 */

export const SIDE_CHAT_MAX_THREADS = 32;
export const SIDE_CHAT_MAX_THREAD_BYTES = 16 * 1024 * 1024;
export const SIDE_CHAT_MAX_GLOBAL_BYTES = 256 * 1024 * 1024;
/** v2 取消 20 轮硬上限，仅保留 0 表示不设硬截断；送模走滑动窗口渐进裁剪。 */
export const SIDE_CHAT_MAX_TURNS_PER_THREAD = 0;
export const SIDE_CHAT_IDLE_TTL_MS = 30 * 60 * 1000;
export const SIDE_CHAT_IDEMPOTENCY_TTL_MS = 10 * 60 * 1000;
export const SIDE_CHAT_RING_MAX_EVENTS = 512;
export const SIDE_CHAT_RING_MAX_BYTES = 256 * 1024;
export const SIDE_CHAT_STREAM_PAGE_SIZE = 128;
export const SIDE_CHAT_DEFAULT_TURN_LIMIT = 20;
export const SIDE_CHAT_MAX_TURN_LIMIT = 200;
export const SIDE_CHAT_MAX_PROMPT_CHARS = 32_000;
export const SIDE_CHAT_MAX_QUOTE_CHARS = 8_000;
export const SIDE_CHAT_MAX_CONTEXT_CHARS = 48_000;
export const SIDE_CHAT_MAX_INPUT_TOKENS = 48_000;
export const SIDE_CHAT_MAX_OUTPUT_TOKENS = 16_384;
export const SIDE_CHAT_MAX_OUTPUT_BYTES = 512 * 1024;
export const SIDE_CHAT_TIMEOUT_MS = 300_000;
export const SIDE_CHAT_COLD_READ_MAX_BYTES = 256 * 1024;
export const SIDE_CHAT_MAX_CONCURRENCY_SCOPE = 1;
export const SIDE_CHAT_MAX_CONCURRENCY_PRINCIPAL = 8;
export const SIDE_CHAT_MAX_CONCURRENCY_ACCOUNT = 8;
export const SIDE_CHAT_MAX_CONCURRENCY_GLOBAL = 16;
export const SIDE_CHAT_DRAFT_ROOT_MAX_BYTES = 50 * 1024 * 1024;
export const SIDE_CHAT_DRAFT_FILE_MAX_BYTES = 10 * 1024 * 1024;
export const SIDE_CHAT_DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const SIDE_CHAT_PAGE_ID_RE = /^[A-Za-z0-9._-]{16,64}$/;
export const SIDE_CHAT_SAFE_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;
export const SIDE_CHAT_SAFE_MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;
export const SIDE_CHAT_SAFE_REASONING_EFFORT_RE = /^[a-zA-Z0-9._-]{1,32}$/;

export interface SideChatModelOverride {
  providerConfigId?: string;
  model?: string;
  reasoningEffort?: string;
}

export type SideChatScopeType = "taskbot" | "botgroup";
export type SideChatAvailability = "available" | "unavailable";
export type SideChatExecutionMode = "stateless_snapshot" | "hidden_fork";
export type SideChatTurnStatus = "starting" | "running" | "completed" | "aborted" | "error";
export type SideChatPhase = "thinking" | "answering";
export type SideChatDriverKind =
  | "openai-compatible"
  | "pi-agent"
  | "claude-code"
  | "codex"
  | "antigravity"
  | "deveco-code"
  | "deepseek-harness";

export interface SideChatScope {
  nodeId: string;
  scopeType: SideChatScopeType;
  scopeId: string;
  targetBotId?: string;
  threadId?: string;
}

export interface SideChatQuoteView {
  kind: "group_seq" | "taskbot_message" | "selection";
  seq?: number;
  messageId?: string;
  senderName?: string;
  excerpt: string;
}

export interface SideChatGuardrail {
  code: "read_only";
  message: string;
}

export interface SideChatUsage {
  inputTokens?: number;
  outputTokens?: number;
  cachedInputTokens?: number;
}

export interface SideChatTurnError {
  errorCode: string;
  userMessage: string;
  retryable: boolean;
  retryAfterMs?: number;
}

export interface SideChatDraftFileView {
  name: string;
  path: string;
  sizeBytes?: number;
  href?: string;
  visibility?: "group_members" | "project_scoped";
}

export interface SideChatTurnView {
  turnId: string;
  prompt: string;
  quote?: SideChatQuoteView;
  status: SideChatTurnStatus;
  text: string;
  reasoningText?: string;
  reasoningDurationMs?: number;
  contextWindowTrimmed?: boolean;
  effectiveModel?: string;
  hasLiveSummary?: boolean;
  truncated?: boolean;
  executionMode?: SideChatExecutionMode;
  contextSynced?: boolean;
  guardrail?: SideChatGuardrail;
  error?: SideChatTurnError;
  draftFiles?: SideChatDraftFileView[];
  createdAt: string;
  completedAt?: string;
  model?: string;
  providerConfigId?: string;
  reasoningEffort?: string;
  durationMs?: number;
  usage?: SideChatUsage;
}

export interface SideChatThreadSummary {
  sideChatId: string;
  title: string;
  turnCount: number;
  updatedAt: string;
  generating: boolean;
  boundProjectId?: string;
  boundProjectName?: string;
  isCurrentProject?: boolean;
}

export interface SideChatThreadView {
  sideChatId: string;
  title?: string;
  scope: SideChatScope;
  contextEpoch?: number;
  boundProjectId?: string;
  boundProjectName?: string;
  isCurrentProject?: boolean;
  contextSynced: boolean;
  hasLiveSummary?: boolean;
  contextWindowTrimmed?: boolean;
  effectiveModel?: string;
  revision: number;
  lastEventId: number;
  expiresAt?: string;
  activeTurnId: string | null;
  usedTurns: number;
  maxTurns: number;
  hasMore: boolean;
  turns: SideChatTurnView[];
}

export type SideChatEvent =
  | {
      id: number;
      type: "side_chat.started";
      sideChatId: string;
      turnId: string;
      revision: number;
      executionMode: SideChatExecutionMode;
      contextSynced: boolean;
      hasLiveSummary?: boolean;
      model?: string;
      effectiveModel?: string;
      providerConfigId?: string;
      reasoningEffort?: string;
      startedAt: string;
    }
  | {
      id: number;
      type: "side_chat.reasoning_delta";
      sideChatId: string;
      turnId: string;
      revision: number;
      delta: string;
      phase: "thinking";
    }
  | {
      id: number;
      type: "side_chat.delta";
      sideChatId: string;
      turnId: string;
      revision: number;
      delta: string;
      phase?: "answering";
    }
  | {
      id: number;
      type: "side_chat.completed";
      sideChatId: string;
      turnId: string;
      revision: number;
      text: string;
      reasoningText?: string;
      reasoningDurationMs?: number;
      contextWindowTrimmed?: boolean;
      effectiveModel?: string;
      truncated?: boolean;
      guardrail?: SideChatGuardrail;
      draftFiles?: SideChatDraftFileView[];
      durationMs: number;
      usage?: SideChatUsage;
    }
  | {
      id: number;
      type: "side_chat.aborted";
      sideChatId: string;
      turnId: string;
      revision: number;
      partialText: string;
      reasoningText?: string;
      reasoningDurationMs?: number;
      contextWindowTrimmed?: boolean;
      effectiveModel?: string;
    }
  | {
      id: number;
      type: "side_chat.error";
      sideChatId: string;
      turnId: string;
      revision: number;
      errorCode: string;
      userMessage: string;
      retryable: boolean;
      retryAfterMs?: number;
      partialText?: string;
      reasoningText?: string;
      reasoningDurationMs?: number;
      contextWindowTrimmed?: boolean;
      effectiveModel?: string;
      guardrail?: SideChatGuardrail;
    };

export interface SideChatFeatureFlags {
  enabled: boolean;
  drivers: Record<SideChatDriverKind, boolean>;
}

function parseBoolEnv(raw: string | undefined, fallback: boolean): boolean {
  if (raw === undefined || raw.trim() === "") return fallback;
  const v = raw.trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(v)) return true;
  if (["0", "false", "no", "off"].includes(v)) return false;
  return fallback;
}

/**
 * 解析旁聊总开关与分驱动特性开关。
 * 默认开箱即用：一期五主力驱动（openai-compatible / pi-agent / claude-code / codex / antigravity）全部默认开启，
 * 无需用户手动配置；环境变量仅作运维紧急回退开关（设为 false 即秒级降级 503）。
 * 宿主隔离能力、只读守卫与配额护栏仍严格 Fail-Closed。
 */
export function resolveSideChatFeatureFlags(env: NodeJS.ProcessEnv = process.env): SideChatFeatureFlags {
  return {
    enabled: parseBoolEnv(env.RCODEX_SIDE_CHAT_ENABLED, true),
    drivers: {
      "openai-compatible": parseBoolEnv(env.RCODEX_SIDE_CHAT_DRIVER_OPENAI_COMPATIBLE, true),
      "pi-agent": parseBoolEnv(env.RCODEX_SIDE_CHAT_DRIVER_PI_AGENT, true),
      "claude-code": parseBoolEnv(env.RCODEX_SIDE_CHAT_DRIVER_CLAUDE_CODE, true),
      codex: parseBoolEnv(env.RCODEX_SIDE_CHAT_DRIVER_CODEX, true),
      antigravity: parseBoolEnv(env.RCODEX_SIDE_CHAT_DRIVER_ANTIGRAVITY, true),
      "deveco-code": parseBoolEnv(env.RCODEX_SIDE_CHAT_DRIVER_DEVECO_CODE, false),
      "deepseek-harness": parseBoolEnv(env.RCODEX_SIDE_CHAT_DRIVER_DEEPSEEK_HARNESS, false),
    },
  };
}

export class SideChatError extends Error {
  readonly statusCode: number;
  readonly errorCode: string;
  readonly userMessage: string;
  readonly retryable: boolean;
  readonly retryAfterMs?: number;

  constructor(options: {
    statusCode: number;
    errorCode: string;
    userMessage: string;
    retryable?: boolean;
    retryAfterMs?: number;
  }) {
    super(options.userMessage);
    this.name = "SideChatError";
    this.statusCode = options.statusCode;
    this.errorCode = options.errorCode;
    this.userMessage = options.userMessage;
    this.retryable = options.retryable ?? false;
    this.retryAfterMs = options.retryAfterMs;
  }

  toResponseBody(): Record<string, unknown> {
    return {
      ok: false,
      errorCode: this.errorCode,
      userMessage: this.userMessage,
      retryable: this.retryable,
      ...(this.retryAfterMs !== undefined ? { retryAfterMs: this.retryAfterMs } : {}),
    };
  }
}

export interface SideChatAdapterInput {
  driver: SideChatDriverKind;
  model?: string;
  instructions: string;
  messages: Array<{ role: "user" | "assistant"; content: string }>;
  maxOutputTokens: number;
  accountId?: string;
  providerConfigId?: string;
  reasoningEffort?: string;
  draftTurnDir?: string;
  promptCacheKey?: string;
  signal: AbortSignal;
  onDelta(delta: string): void;
  onReasoningDelta?(delta: string): void;
  onUsage?(usage: SideChatUsage): void;
}

export interface SideChatAdapterResult {
  text: string;
  reasoningText?: string;
  reasoningDurationMs?: number;
  truncated?: boolean;
  usage?: SideChatUsage;
  guardrail?: SideChatGuardrail;
  executionMode: SideChatExecutionMode;
  model?: string;
}

export interface SideChatInferenceAdapter {
  readonly driver: SideChatDriverKind;
  readonly supportsDraftFiles: boolean;
  checkAvailability(): { available: boolean; reasonCode?: string; userMessage?: string };
  run(input: SideChatAdapterInput): Promise<SideChatAdapterResult>;
}

/** 精确按 Unicode 码点计长。 */
export function codePointLength(text: string): number {
  let count = 0;
  for (const _ of text) count += 1;
  return count;
}

/** 按 Unicode 码点截断，绝不拆裂代理对。 */
export function truncateCodePoints(text: string, maxPoints: number): string {
  if (maxPoints <= 0) return "";
  let count = 0;
  let idx = 0;
  for (const ch of text) {
    if (count >= maxPoints) return text.slice(0, idx);
    idx += ch.length;
    count += 1;
  }
  return text;
}

/** 按完整 UTF-8 码点截断到 maxBytes 字节内，并返回是否发生截断。 */
export function clampUtf8Bytes(text: string, maxBytes: number): { text: string; truncated: boolean } {
  if (Buffer.byteLength(text, "utf8") <= maxBytes) {
    return { text, truncated: false };
  }
  let used = 0;
  let end = 0;
  for (const ch of text) {
    const size = Buffer.byteLength(ch, "utf8");
    if (used + size > maxBytes) {
      return { text: text.slice(0, end), truncated: true };
    }
    used += size;
    end += ch.length;
  }
  return { text, truncated: false };
}

/**
 * 保守最坏情况 Token 上界估算（避免乐观的 4 ASCII = 1 token 估算放穿窗口）：
 * - 非 ASCII（CJK/Emoji）按 1 字符 ≈ 1.5 token 计；
 * - ASCII 符号/标点/数字按 1 字符 ≈ 0.75 token 计；
 * - ASCII 字母/空白按 1 字符 ≈ 0.5 token 计；
 * - 每条消息额外加 8 token 协议包装开销。
 */
export function estimateConservativeTokens(text: string): number {
  let weight = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp > 0x7f) {
      weight += 1.5;
    } else if ((cp >= 0x41 && cp <= 0x5a) || (cp >= 0x61 && cp <= 0x7a) || cp === 0x20 || cp === 0x0a) {
      weight += 0.5;
    } else {
      weight += 0.75;
    }
  }
  return Math.ceil(weight);
}

const KNOWN_SIDE_CHAT_DRIVERS: ReadonlySet<string> = new Set<SideChatDriverKind>([
  "openai-compatible",
  "pi-agent",
  "claude-code",
  "codex",
  "antigravity",
  "deveco-code",
  "deepseek-harness",
]);

/** 严格映射驱动标识；未知或缺失一律返回 null（Fail-Closed，严禁静默落回 openai-compatible）。 */
export function mapSideChatDriverKind(raw: string | undefined): SideChatDriverKind | null {
  if (!raw || !KNOWN_SIDE_CHAT_DRIVERS.has(raw)) return null;
  return raw as SideChatDriverKind;
}

export interface SideChatCachedQuotaSnapshotLike {
  groups?: ReadonlyArray<{
    name?: string;
    buckets: ReadonlyArray<{
      remainingPercent?: number;
      resetTime?: string;
    }>;
  }>;
}

/**
 * 仅基于未过期缓存配额桶判定是否允许发起旁聊（热路径 0 次 /quota 探测，Fail-Closed）。
 * 传入 scopeKey（如 "gemini" / "claude"）时按模型组隔离判定，避免其他模型组 0% 误杀当前可用模型；
 * 缺失快照、无有效未过期桶或目标组最低剩余百分比 <= 0 时一律返回 false。
 */
export function doesCachedAntigravityQuotaAllowCall(
  snapshot: SideChatCachedQuotaSnapshotLike | undefined,
  nowMs = Date.now(),
  scopeKey?: string,
): boolean {
  if (!snapshot?.groups?.length) return false;
  const normalizedScope = typeof scopeKey === "string" ? scopeKey.trim().toLowerCase() : "";
  const matchedGroups = normalizedScope && normalizedScope !== "*"
    ? snapshot.groups.filter((group) => (group.name ?? "").toLowerCase().includes(normalizedScope))
    : [];
  const targetGroups = matchedGroups.length > 0 ? matchedGroups : snapshot.groups;
  let minRemaining: number | undefined;
  for (const group of targetGroups) {
    for (const bucket of group.buckets) {
      if (typeof bucket.remainingPercent !== "number" || !Number.isFinite(bucket.remainingPercent)) continue;
      if (bucket.resetTime) {
        const resetMs = Date.parse(bucket.resetTime);
        if (!Number.isFinite(resetMs) || resetMs <= nowMs) continue;
      }
      if (minRemaining === undefined || bucket.remainingPercent < minRemaining) {
        minRemaining = bucket.remainingPercent;
      }
    }
  }
  return minRemaining !== undefined && minRemaining > 0;
}
