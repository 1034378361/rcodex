/**
 * 旁路聊天（Side Chat / 旁聊）v2.0 跨端契约类型（对齐 arch-side-chat-v2.md / prd-side-chat-v2.md）。
 * 一期/二期覆盖 Console Web（TaskBot 私聊与 BotGroup 协作群定向持久化多会话旁聊）。
 */

import type { TaskBotAvatar } from "./gateway-api.ts"

export type SideChatScopeType = "taskbot" | "botgroup"

export type SideChatAvailability = "available" | "unavailable"

export type SideChatTurnStatus =
  | "starting"
  | "running"
  | "completed"
  | "aborted"
  | "error"

export type SideChatTurnPhase = "thinking" | "answering"

export type SideChatExecutionMode = "stateless_snapshot" | "hidden_fork"

export interface SideChatScope {
  scopeType: SideChatScopeType
  scopeId: string
  targetBotId?: string
  threadId?: string
}

export interface SideChatGuardrail {
  code: "read_only"
  message: string
}

export interface SideChatQuoteSummary {
  kind: "group_seq" | "taskbot_message" | "selection"
  seq?: number
  messageId?: string
  senderName?: string
  excerpt: string
}

export interface SideChatQuoteDraft {
  kind: "group_seq" | "taskbot_message" | "selection"
  seq?: number
  messageId?: string
  senderName?: string
  excerpt: string
  selectionText?: string
}

export interface SideChatTurnUsage {
  inputTokens?: number
  outputTokens?: number
  cachedInputTokens?: number
}

export interface SideChatTurnError {
  errorCode: string
  userMessage: string
  retryable: boolean
  retryAfterMs?: number
}

export interface SideChatDraftFile {
  name: string
  path: string
  sizeBytes?: number
  href?: string
  /** 群草稿沿用群成员可见性；私聊草稿按当前绑定项目隔离。 */
  visibility?: "group_members" | "project_scoped"
}

export interface SideChatTurnView {
  turnId: string
  prompt: string
  quote?: SideChatQuoteSummary
  status: SideChatTurnStatus
  phase?: SideChatTurnPhase
  text: string
  reasoningText?: string
  reasoningDurationMs?: number
  reasoningStartedAt?: string
  startedAt?: string
  truncated?: boolean
  hitOutputLimit?: boolean
  executionMode?: SideChatExecutionMode
  contextSynced?: boolean
  providerConfigId?: string
  model?: string
  reasoningEffort?: string
  /** v1.5 历史兼容字段，v2.0 UI 不再渲染正则拦截横幅。 */
  guardrail?: SideChatGuardrail
  error?: SideChatTurnError
  draftFiles?: SideChatDraftFile[]
  durationMs?: number
  usage?: SideChatTurnUsage
  createdAt: string
  completedAt?: string
}

export interface SideChatThreadSummary {
  sideChatId: string
  title: string
  turnCount: number
  updatedAt: string
  createdAt?: string
  boundProjectId?: string | null
  boundProjectName?: string | null
  activeTurnId?: string | null
  generating?: boolean
  isGenerating?: boolean
  preview?: string
}

export interface SideChatThreadView {
  sideChatId: string
  scope: SideChatScope
  title?: string
  contextEpoch?: number
  boundProjectId?: string | null
  boundProjectName?: string | null
  contextSynced: boolean
  hasLiveSummary?: boolean
  contextWindowTrimmed?: boolean
  revision: number
  lastEventId: number
  expiresAt?: string
  activeTurnId: string | null
  usedTurns?: number
  maxTurns?: number
  hasMore: boolean
  turns: SideChatTurnView[]
}

export interface SideChatGetResponse {
  ok: true
  availability: SideChatAvailability
  reasonCode?: string
  userMessage?: string
  contextEpoch?: number
  boundProjectId?: string | null
  boundProjectName?: string | null
  hasLiveSummary?: boolean
  contextWindowTrimmed?: boolean
  effectiveDriver?: string
  effectiveProviderConfigId?: string
  effectiveModel?: string
  effectiveReasoningEffort?: string
  activeThread?: SideChatThreadView | null
  thread: SideChatThreadView | null
  threads?: SideChatThreadSummary[]
}

export interface SideChatCreateTurnRequest {
  scopeType: SideChatScopeType
  scopeId: string
  targetBotId?: string
  threadId?: string
  sideChatId?: string
  createNew?: boolean
  expectedRevision?: number
  expectedContextEpoch?: number
  clientRequestId: string
  prompt: string
  providerConfigId?: string
  model?: string
  reasoningEffort?: string
  quoteSeq?: number
  quoteMessageId?: string
  selectionText?: string
}

export interface SideChatCreateTurnResponse {
  ok: true
  sideChatId: string
  turnId: string
  title?: string
  revision: number
  status: "starting"
  lastEventId: number
  usedTurns?: number
  maxTurns?: number
  contextSynced: boolean
  hasLiveSummary?: boolean
  boundProjectId?: string | null
  boundProjectName?: string | null
  quote?: SideChatQuoteSummary
}

export type SideChatEvent =
  | {
      id: number
      type: "side_chat.started"
      sideChatId: string
      turnId: string
      revision: number
      executionMode: SideChatExecutionMode
      contextSynced: boolean
      phase?: SideChatTurnPhase
      providerConfigId?: string
      model?: string
      reasoningEffort?: string
      startedAt: string
    }
  | {
      id: number
      type: "side_chat.reasoning_delta"
      sideChatId: string
      turnId: string
      revision: number
      delta: string
      phase?: SideChatTurnPhase
      durationMs?: number
    }
  | {
      id: number
      type: "side_chat.delta"
      sideChatId: string
      turnId: string
      revision: number
      delta: string
      phase?: SideChatTurnPhase
    }
  | {
      id: number
      type: "side_chat.completed"
      contextWindowTrimmed?: boolean
      sideChatId: string
      turnId: string
      revision: number
      text: string
      reasoningText?: string
      reasoningDurationMs?: number
      truncated?: boolean
      hitOutputLimit?: boolean
      guardrail?: SideChatGuardrail
      draftFiles?: SideChatDraftFile[]
      durationMs: number
      usage?: SideChatTurnUsage
    }
  | {
      id: number
      type: "side_chat.aborted"
      contextWindowTrimmed?: boolean
      sideChatId: string
      turnId: string
      revision: number
      partialText: string
      reasoningText?: string
      reasoningDurationMs?: number
    }
  | {
      id: number
      type: "side_chat.error"
      contextWindowTrimmed?: boolean
      sideChatId: string
      turnId: string
      revision: number
      errorCode: string
      userMessage: string
      retryable: boolean
      retryAfterMs?: number
      partialText?: string
      reasoningText?: string
      reasoningDurationMs?: number
      guardrail?: SideChatGuardrail
    }

export interface SideChatStreamJsonResponse {
  ok: true
  events: SideChatEvent[]
  nextEventId: number
  hasMore: boolean
  status: SideChatTurnStatus | "idle"
  revision: number
}

export interface SideChatAbortResponse {
  ok: true
  aborted: boolean
  turnId: string
  status: SideChatTurnStatus
  revision: number
  partialText: string
  reasoningText?: string
  reasoningDurationMs?: number
  lastEventId: number
}

export interface SideChatDeleteResponse {
  ok: true
  deleted?: boolean
}

export interface SideChatPendingRequest {
  clientRequestId: string
  prompt: string
  quote?: SideChatQuoteDraft
  /** 草稿/首次发起时锁定的上下文代次，重试严禁改写为新代次。 */
  expectedContextEpoch?: number
  boundProjectId?: string | null
  sideChatId?: string
  createNew?: boolean
  expectedRevision?: number
  /** 首次发起时锁定的模型覆盖，确保切模型/思考档位重发不会复用旧幂等键撞 409。 */
  providerConfigId?: string
  model?: string
  reasoningEffort?: string
}

export interface SideChatDeleteTarget {
  sideChatId: string
  title?: string
  isCurrent: boolean
  activeTurnId?: string | null
}

export interface SideChatEntryState {
  key: string
  scope: SideChatScope
  availability: SideChatAvailability
  unavailableReason?: string
  unavailableMessage?: string
  contextEpoch?: number
  /** 当前对象（TaskBot）权威绑定的项目 ID，用于判断正在查看的线程是否属于旧项目。 */
  boundProjectId?: string | null
  boundProjectName?: string | null
  hasLiveSummary?: boolean
  contextWindowTrimmed?: boolean
  windowTrimNoticeDismissedForId: string | null
  effectiveDriver?: string
  effectiveProviderConfigId?: string
  effectiveModel?: string
  effectiveReasoningEffort?: string
  thread: SideChatThreadView | null
  threads: SideChatThreadSummary[]
  threadsLoading: boolean
  /** 用户点击「新建旁聊」后尚未发出首问的空白懒落盘态。 */
  isDraftNewThread: boolean
  /** 用户显式选中的历史线程 ID（用于切项目旧线程回看或刷新保持）。 */
  selectedSideChatId: string | null
  pendingDeleteTarget: SideChatDeleteTarget | null
  loading: boolean
  loadingMore: boolean
  submitting: boolean
  aborting: boolean
  deleting: boolean
  needsConfirmAbortTurnId: string | null
  resyncRequired: boolean
  streamingMode: "idle" | "sse" | "poll"
  draft: string
  quote: SideChatQuoteDraft | null
  pendingRequest: SideChatPendingRequest | null
  lastError: SideChatTurnError | null
  /** 仅用于展示重试按钮冷却时间戳（ms）。 */
  cooldownUntilMs: number
  hydrated: boolean
  /** 后台断线/收起时是否有未读回复完成。 */
  hasUnreadActivity: boolean
}

export type SideChatModelPreference =
  | { mode: "follow_target" }
  | {
      mode: "custom"
      providerConfigId: string
      model: string
      label?: string
      reasoningEffort?: string
    }

export interface SideChatGroupMemberOption {
  botId: string
  name: string
  handle?: string
  avatar?: TaskBotAvatar | null
  isLead?: boolean
  enabled?: boolean
  busy?: boolean
  recentSpeaker?: boolean
}
