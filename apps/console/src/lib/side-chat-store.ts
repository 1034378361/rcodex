/**
 * 旁路聊天（Side Chat / 旁聊）v2.0 纯状态机与隔离辅助函数。
 * 零 React 依赖，便于 Node 直接单测所有持久化多会话、思考流与项目隔离不变量。
 */

import type {
  SideChatEntryState,
  SideChatEvent,
  SideChatGroupMemberOption,
  SideChatPendingRequest,
  SideChatQuoteDraft,
  SideChatScope,
  SideChatThreadSummary,
  SideChatThreadView,
  SideChatTurnView,
} from "./side-chat-types.ts"

export {
  FOLLOW_TARGET_PREFERENCE,
  SIDE_CHAT_MODEL_PREF_KEY,
  buildSideChatModelOverride,
  clearSideChatModelPreference,
  filterSideChatModelCatalog,
  getSideChatModelPreferenceSnapshot,
  groupSideChatModelProviders,
  isFastApiDriver,
  readSideChatModelPreference,
  resetSideChatModelPreferenceCacheForTest,
  resolveEffectiveModelPreference,
  subscribeSideChatModelPreference,
  writeSideChatModelPreference,
} from "./side-chat-model-pref.ts"

export const IDENTITY_STRIP_READY = "只读旁聊 · 提问时自动带入近期上下文 · 不影响主线任务"
export const IDENTITY_STRIP_SYNCED = "只读旁聊 · 已同步近期主线上下文"
export const IDENTITY_STRIP_SYNCED_LIVE = "只读旁聊 · 已同步主线近况与在途进度"
export const IDENTITY_STRIP_UNSYNCED = "只读旁聊 · 暂未同步主线历史"

/** 线程隔离键：taskbot:${botId} 或 botgroup:${groupId}:${targetBotId}。 */
export function buildSideChatThreadKey(scope: SideChatScope): string {
  if (scope.scopeType === "taskbot") {
    return `taskbot:${scope.scopeId}`
  }
  return `botgroup:${scope.scopeId}:${scope.targetBotId ?? ""}`
}

export function createEmptySideChatEntry(scope: SideChatScope): SideChatEntryState {
  return {
    key: buildSideChatThreadKey(scope),
    scope,
    availability: "available",
    thread: null,
    threads: [],
    threadsLoading: false,
    isDraftNewThread: false,
    selectedSideChatId: null,
    pendingDeleteTarget: null,
    windowTrimNoticeDismissedForId: null,
    loading: false,
    loadingMore: false,
    submitting: false,
    aborting: false,
    deleting: false,
    needsConfirmAbortTurnId: null,
    resyncRequired: false,
    streamingMode: "idle",
    draft: "",
    quote: null,
    pendingRequest: null,
    lastError: null,
    cooldownUntilMs: 0,
    hydrated: false,
    hasUnreadActivity: false,
  }
}

/** v2.0 已拆除 20 轮硬上限；仅当服务端显式下发 maxTurns > 0 时返回剩余值。 */
export function getRemainingSideChatTurns(thread: SideChatThreadView | null): number | null {
  if (!thread || typeof thread.maxTurns !== "number" || !Number.isFinite(thread.maxTurns) || thread.maxTurns <= 0) {
    return null
  }
  const used = typeof thread.usedTurns === "number" && Number.isFinite(thread.usedTurns)
    ? Math.max(0, thread.usedTurns)
    : 0
  return Math.max(0, thread.maxTurns - used)
}

/** 判断 TaskBot 当前展示的线程是否属于旧绑定项目（严格只读回看、禁止混入新项目送模）。 */
export function isOldProjectThread(entry: SideChatEntryState | null | undefined): boolean {
  if (!entry || entry.scope.scopeType !== "taskbot" || !entry.thread) return false
  if (entry.boundProjectId === undefined || entry.thread.boundProjectId === undefined) return false
  return (entry.boundProjectId ?? null) !== (entry.thread.boundProjectId ?? null)
}

export function getIdentityStripText(
  thread: SideChatThreadView | null,
  options?: { hasLiveSummary?: boolean }
): string {
  if (!thread) {
    return IDENTITY_STRIP_READY
  }
  if (thread.contextSynced === false) {
    return IDENTITY_STRIP_UNSYNCED
  }
  if (options?.hasLiveSummary || thread.hasLiveSummary) {
    return IDENTITY_STRIP_SYNCED_LIVE
  }
  return IDENTITY_STRIP_SYNCED
}

export function isSideChatGenerating(entry: SideChatEntryState | null | undefined): boolean {
  if (!entry) return false
  if (entry.submitting) return true
  const activeId = entry.thread?.activeTurnId
  if (!activeId) return false
  const turn = entry.thread?.turns.find((t) => t.turnId === activeId)
  return !turn || turn.status === "starting" || turn.status === "running"
}

export function hasSideChatHistory(entry: SideChatEntryState | null | undefined): boolean {
  return Boolean(entry?.thread && entry.thread.turns.length > 0)
}

export function isSideChatSummaryGenerating(item: SideChatThreadSummary): boolean {
  return Boolean(item.generating || item.isGenerating || item.activeTurnId)
}

export function hasBackgroundGeneratingThread(entry: SideChatEntryState | null | undefined): boolean {
  if (!entry) return false
  const currentId = entry.thread?.sideChatId ?? null
  return entry.threads.some(
    (item) => item.sideChatId !== currentId && isSideChatSummaryGenerating(item)
  )
}

export function sortSideChatThreads(threads: SideChatThreadSummary[]): SideChatThreadSummary[] {
  return threads.slice().sort((a, b) => {
    const ta = Date.parse(a.updatedAt || a.createdAt || "") || 0
    const tb = Date.parse(b.updatedAt || b.createdAt || "") || 0
    return tb - ta
  })
}

export function groupSideChatThreadsByProject(
  threads: SideChatThreadSummary[],
  scopeType: "taskbot" | "botgroup",
  currentBoundProjectId?: string | null
): {
  currentProject: SideChatThreadSummary[]
  otherProjects: SideChatThreadSummary[]
} {
  const sorted = sortSideChatThreads(threads)
  if (scopeType !== "taskbot") {
    return { currentProject: sorted, otherProjects: [] }
  }
  const activeProj = currentBoundProjectId ?? null
  const currentProject: SideChatThreadSummary[] = []
  const otherProjects: SideChatThreadSummary[] = []
  for (const item of sorted) {
    if (item.boundProjectId === undefined) {
      currentProject.push(item)
    } else if ((item.boundProjectId ?? null) === activeProj) {
      currentProject.push(item)
    } else {
      otherProjects.push(item)
    }
  }
  return { currentProject, otherProjects }
}

/** 紧凑相对时间格式化（用于历史旁聊列表第 2 行，tabular-nums）。 */
export function formatSideChatRelativeTime(iso?: string, nowMs = Date.now()): string {
  if (!iso) return ""
  const ts = Date.parse(iso)
  if (!Number.isFinite(ts)) return ""
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000))
  if (diffSec < 60) return "刚刚"
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `${diffMin} 分钟前`
  const diffHour = Math.floor(diffMin / 60)
  if (diffHour < 24) return `${diffHour} 小时前`
  const diffDay = Math.floor(diffHour / 24)
  if (diffDay === 1) return "昨天"
  if (diffDay < 30) return `${diffDay} 天前`
  const d = new Date(ts)
  const mm = String(d.getMonth() + 1).padStart(2, "0")
  const dd = String(d.getDate()).padStart(2, "0")
  return `${mm}-${dd}`
}

export function upsertThreadSummary(
  threads: SideChatThreadSummary[],
  summary: SideChatThreadSummary
): SideChatThreadSummary[] {
  const next = threads.filter((item) => item.sideChatId !== summary.sideChatId)
  next.unshift(summary)
  return sortSideChatThreads(next)
}

export function buildSummaryTitleFromPrompt(prompt: string): string {
  const singleLine = prompt.replace(/\s+/g, " ").trim()
  if (!singleLine) return "未命名旁聊"
  return singleLine.length > 36 ? `${singleLine.slice(0, 36)}…` : singleLine
}

/**
 * 将「带入主输入框」/「转为正式主线指令 →」文本换行追加到主输入框。
 * 绝不覆盖原有草稿，绝不自动发送；协作群场景缺失目标 @ 时自动前置 `@成员 `。
 */
export function formatCarryOverDraft(
  currentDraft: string,
  text: string,
  options?: { memberName?: string; memberHandle?: string; scopeType?: "taskbot" | "botgroup" }
): string {
  const cleanText = text.trim()
  if (!cleanText) return currentDraft
  let addition = cleanText
  if (options?.scopeType === "botgroup") {
    const label = (options.memberName || options.memberHandle || "").trim()
    if (label) {
      const targetToken = `@${label}`
      const handleToken = options.memberHandle?.trim() ? `@${options.memberHandle.trim()}` : ""
      const hasMention =
        addition.startsWith(`${targetToken} `) ||
        addition === targetToken ||
        (handleToken &&
          (addition.startsWith(`${handleToken} `) || addition === handleToken))
      if (!hasMention) {
        addition = `${targetToken} ${addition}`
      }
    }
  }
  const base = currentDraft.trimEnd()
  if (!base.trim()) return addition
  return `${base}\n${addition}`
}

/** 从协作群 Steer 预告条携草稿转入旁聊时，剥离行首单个 `@成员 ` 前缀（若剥离后非空）。 */
export function stripLeadingMentionForSideChat(
  draft: string,
  member?: { name?: string; handle?: string }
): string {
  const trimmed = draft.trim()
  if (!trimmed) return ""
  const candidates = [member?.name, member?.handle]
    .map((v) => v?.trim())
    .filter((v): v is string => Boolean(v))
  for (const label of candidates) {
    const prefix = `@${label}`
    if (trimmed.startsWith(prefix)) {
      const rest = trimmed.slice(prefix.length).replace(/^[\s,:：，]+/, "")
      return rest
    }
  }
  const generic = trimmed.match(/^@[^\s@]+\s+(.+)$/s)
  if (generic && generic[1]) {
    return generic[1].trim()
  }
  return trimmed
}

/**
 * 协作群默认目标成员优先级：忙碌成员 > 最近发言者 > 负责人 > 首位启用成员。
 * 绝不返回 `@all`。
 */
export function sortGroupMembersForSideChat(
  members: SideChatGroupMemberOption[]
): SideChatGroupMemberOption[] {
  return members
    .filter((m) => m.enabled !== false && Boolean(m.botId))
    .slice()
    .sort((a, b) => {
      if (Boolean(a.busy) !== Boolean(b.busy)) return a.busy ? -1 : 1
      if (Boolean(a.recentSpeaker) !== Boolean(b.recentSpeaker)) return a.recentSpeaker ? -1 : 1
      if (Boolean(a.isLead) !== Boolean(b.isLead)) return a.isLead ? -1 : 1
      return a.name.localeCompare(b.name, "zh-CN")
    })
}

export function pickDefaultGroupTargetBotId(members: SideChatGroupMemberOption[]): string | null {
  const sorted = sortGroupMembersForSideChat(members)
  return sorted[0]?.botId ?? null
}

/**
 * TaskBot 切项目/代次变更检测：一旦 `contextEpoch` 或 `boundProjectId` 变更，
 * 立即清空本页旧草稿、旧引用与待重试请求（历史仍持久化归档，不会混入新项目送模）。
 */
export function applyTaskBotContextChange(
  entry: SideChatEntryState,
  nextEpoch: number | undefined,
  nextBoundProjectId: string | null | undefined
): SideChatEntryState {
  const prevEpoch = entry.contextEpoch
  const prevProject = entry.boundProjectId
  const epochChanged =
    prevEpoch !== undefined && nextEpoch !== undefined && prevEpoch !== nextEpoch
  const projectChanged =
    prevProject !== undefined &&
    nextBoundProjectId !== undefined &&
    (prevProject ?? null) !== (nextBoundProjectId ?? null)

  if (!epochChanged && !projectChanged) {
    return {
      ...entry,
      contextEpoch: nextEpoch ?? entry.contextEpoch,
      boundProjectId: nextBoundProjectId !== undefined ? nextBoundProjectId : entry.boundProjectId,
    }
  }

  return {
    ...createEmptySideChatEntry(entry.scope),
    contextEpoch: nextEpoch,
    boundProjectId: nextBoundProjectId ?? null,
    availability: entry.availability,
    unavailableReason: entry.unavailableReason,
    unavailableMessage: entry.unavailableMessage,
  }
}

/**
 * 将事件流中的单条事件幂等归并到当前线程视图。
 * - 支持 `side_chat.reasoning_delta` 实时思考流与 `phase: "thinking" | "answering"` 切换；
 * - 中止/错误/断流绝不丢弃已收到的思考内容与正文；
 * - `completed.text` 权威替换累积文本；忽略 `id <= thread.lastEventId` 重复事件。
 */
export function applySideChatEvent(
  thread: SideChatThreadView,
  event: SideChatEvent
): SideChatThreadView {
  if (event.sideChatId && event.sideChatId !== thread.sideChatId) {
    return thread
  }
  if (event.id <= thread.lastEventId) {
    return thread
  }
  const nextRevision = Math.max(thread.revision, event.revision)
  const turns = thread.turns.slice()
  const idx = turns.findIndex((t) => t.turnId === event.turnId)

  const upsertTurn = (updater: (existing: SideChatTurnView | undefined) => SideChatTurnView) => {
    const nextTurn = updater(idx >= 0 ? turns[idx] : undefined)
    if (idx >= 0) {
      turns[idx] = nextTurn
    } else {
      turns.push(nextTurn)
    }
  }

  if (event.type === "side_chat.started") {
    upsertTurn((existing) => ({
      ...existing,
      turnId: event.turnId,
      prompt: existing?.prompt ?? "",
      quote: existing?.quote,
      status: "running",
      phase: event.phase ?? existing?.phase,
      text: existing?.text ?? "",
      reasoningText: existing?.reasoningText,
      reasoningDurationMs: existing?.reasoningDurationMs,
      startedAt: existing?.startedAt ?? event.startedAt,
      executionMode: event.executionMode,
      contextSynced: event.contextSynced,
      providerConfigId: event.providerConfigId ?? existing?.providerConfigId,
      model: event.model ?? existing?.model,
      reasoningEffort: event.reasoningEffort ?? existing?.reasoningEffort,
      createdAt: existing?.createdAt ?? event.startedAt,
    }))
    return {
      ...thread,
      contextSynced: event.contextSynced,
      revision: nextRevision,
      lastEventId: event.id,
      activeTurnId: event.turnId,
      turns,
    }
  }

  if (event.type === "side_chat.reasoning_delta") {
    const nowIso = new Date().toISOString()
    upsertTurn((existing) => ({
      ...existing,
      turnId: event.turnId,
      prompt: existing?.prompt ?? "",
      quote: existing?.quote,
      status: "running",
      phase: event.phase ?? (existing?.text ? "answering" : "thinking"),
      text: existing?.text ?? "",
      reasoningText: `${existing?.reasoningText ?? ""}${event.delta}`,
      reasoningStartedAt: existing?.reasoningStartedAt ?? nowIso,
      reasoningDurationMs: event.durationMs ?? existing?.reasoningDurationMs,
      startedAt: existing?.startedAt ?? nowIso,
      executionMode: existing?.executionMode,
      contextSynced: existing?.contextSynced,
      model: existing?.model,
      createdAt: existing?.createdAt ?? nowIso,
    }))
    return {
      ...thread,
      revision: nextRevision,
      lastEventId: event.id,
      activeTurnId: event.turnId,
      turns,
    }
  }

  if (event.type === "side_chat.delta") {
    upsertTurn((existing) => {
      const nextDuration =
        existing?.reasoningDurationMs !== undefined
          ? existing.reasoningDurationMs
          : existing?.reasoningStartedAt
            ? Math.max(0, Date.now() - Date.parse(existing.reasoningStartedAt))
            : undefined
      return {
        ...existing,
        turnId: event.turnId,
        prompt: existing?.prompt ?? "",
        quote: existing?.quote,
        status: "running",
        phase: event.phase ?? "answering",
        text: `${existing?.text ?? ""}${event.delta}`,
        reasoningText: existing?.reasoningText,
        reasoningDurationMs: nextDuration,
        executionMode: existing?.executionMode,
        contextSynced: existing?.contextSynced,
        model: existing?.model,
        createdAt: existing?.createdAt ?? new Date().toISOString(),
      }
    })
    return {
      ...thread,
      revision: nextRevision,
      lastEventId: event.id,
      activeTurnId: event.turnId,
      turns,
    }
  }

  if (event.contextWindowTrimmed) thread = { ...thread, contextWindowTrimmed: true }
  if (event.type === "side_chat.completed") {
    upsertTurn((existing) => ({
      ...existing,
      turnId: event.turnId,
      prompt: existing?.prompt ?? "",
      quote: existing?.quote,
      status: "completed",
      phase: "answering",
      text: event.text,
      reasoningText: event.reasoningText ?? existing?.reasoningText,
      reasoningDurationMs: event.reasoningDurationMs ?? existing?.reasoningDurationMs,
      truncated: event.truncated,
      hitOutputLimit: event.hitOutputLimit ?? event.truncated,
      executionMode: existing?.executionMode,
      contextSynced: existing?.contextSynced,
      model: existing?.model,
      guardrail: event.guardrail ?? existing?.guardrail,
      draftFiles: event.draftFiles ?? existing?.draftFiles,
      durationMs: event.durationMs,
      usage: event.usage,
      createdAt: existing?.createdAt ?? new Date().toISOString(),
      completedAt: new Date().toISOString(),
    }))
    return {
      ...thread,
      revision: nextRevision,
      lastEventId: event.id,
      activeTurnId: thread.activeTurnId === event.turnId ? null : thread.activeTurnId,
      turns,
    }
  }

  if (event.type === "side_chat.aborted") {
    upsertTurn((existing) => ({
      ...existing,
      turnId: event.turnId,
      prompt: existing?.prompt ?? "",
      quote: existing?.quote,
      status: "aborted",
      phase: event.partialText || existing?.text ? "answering" : existing?.phase,
      text: event.partialText || existing?.text || "",
      reasoningText: event.reasoningText ?? existing?.reasoningText,
      reasoningDurationMs: event.reasoningDurationMs ?? existing?.reasoningDurationMs,
      executionMode: existing?.executionMode,
      contextSynced: existing?.contextSynced,
      model: existing?.model,
      createdAt: existing?.createdAt ?? new Date().toISOString(),
      completedAt: new Date().toISOString(),
    }))
    return {
      ...thread,
      revision: nextRevision,
      lastEventId: event.id,
      activeTurnId: thread.activeTurnId === event.turnId ? null : thread.activeTurnId,
      turns,
    }
  }

  upsertTurn((existing) => ({
    ...existing,
    turnId: event.turnId,
    prompt: existing?.prompt ?? "",
    quote: existing?.quote,
    status: "error",
    phase:
      (event.partialText !== undefined ? event.partialText : (existing?.text ?? ""))
        ? "answering"
        : existing?.phase,
    text: event.partialText !== undefined ? event.partialText : (existing?.text ?? ""),
    reasoningText: event.reasoningText ?? existing?.reasoningText,
    reasoningDurationMs: event.reasoningDurationMs ?? existing?.reasoningDurationMs,
    executionMode: existing?.executionMode,
    contextSynced: existing?.contextSynced,
    model: existing?.model,
    guardrail: event.guardrail ?? existing?.guardrail,
    error: {
      errorCode: event.errorCode,
      userMessage: event.userMessage,
      retryable: event.retryable,
      retryAfterMs: event.retryAfterMs,
    },
    createdAt: existing?.createdAt ?? new Date().toISOString(),
    completedAt: new Date().toISOString(),
  }))
  return {
    ...thread,
    revision: nextRevision,
    lastEventId: event.id,
    activeTurnId: thread.activeTurnId === event.turnId ? null : thread.activeTurnId,
    turns,
  }
}

/** 构造 POST /side-chats/turns 互斥引用字段。 */
export function buildQuotePayloadFields(quote: SideChatQuoteDraft | null | undefined): {
  quoteSeq?: number
  quoteMessageId?: string
  selectionText?: string
} {
  if (!quote) return {}
  if (quote.kind === "group_seq" && typeof quote.seq === "number" && Number.isSafeInteger(quote.seq)) {
    return { quoteSeq: quote.seq }
  }
  if (quote.kind === "taskbot_message" && quote.messageId?.trim()) {
    return { quoteMessageId: quote.messageId.trim() }
  }
  if (quote.kind === "selection") {
    const sel = (quote.selectionText ?? quote.excerpt).trim().slice(0, 2000)
    if (sel) return { selectionText: sel }
  }
  return {}
}

/** 合并分页加载的历史轮次（按 turnId 去重，旧轮次在前）。 */
export function mergeEarlierTurns(
  current: SideChatTurnView[],
  earlier: SideChatTurnView[]
): SideChatTurnView[] {
  const seen = new Set(current.map((t) => t.turnId))
  const uniqueEarlier = earlier.filter((t) => !seen.has(t.turnId))
  return [...uniqueEarlier, ...current]
}

/**
 * 将服务端快照合入当前视图（保留前端尚在编辑的草稿与引用）。
 * 注意：TaskBot 旧项目只读回看时，`options.boundProjectId` 代表当前活跃项目，
 * 而 `thread.boundProjectId` 保留旧项目 ID，二者允许不同，切勿误触发清空！
 */
export function mergeServerSnapshot(
  prev: SideChatEntryState,
  thread: SideChatThreadView | null,
  options?: {
    availability?: "available" | "unavailable"
    reasonCode?: string
    userMessage?: string
    contextEpoch?: number
    boundProjectId?: string | null
    boundProjectName?: string | null
    hasLiveSummary?: boolean
    contextWindowTrimmed?: boolean
    threads?: SideChatThreadSummary[]
    effectiveDriver?: string
    effectiveProviderConfigId?: string
    effectiveModel?: string
    effectiveReasoningEffort?: string
    prependHistory?: boolean
    preserveDraftNewThread?: boolean
  }
): SideChatEntryState {
  const nextEpoch = options?.contextEpoch ?? prev.contextEpoch
  const nextProject =
    options?.boundProjectId !== undefined
      ? options.boundProjectId
      : prev.boundProjectId

  let base = prev
  if (prev.scope.scopeType === "taskbot") {
    base = applyTaskBotContextChange(prev, nextEpoch, nextProject)
  }

  let mergedThread = options?.preserveDraftNewThread ? null : thread
  if (options?.prependHistory && base.thread && thread) {
    mergedThread = {
      ...thread,
      turns: mergeEarlierTurns(base.thread.turns, thread.turns),
      lastEventId: Math.max(base.thread.lastEventId, thread.lastEventId),
      revision: Math.max(base.thread.revision, thread.revision),
    }
  }

  const nextThreads = options?.threads ? sortSideChatThreads(options.threads) : base.threads
  const nextTrimmed = options?.preserveDraftNewThread
    ? false
    : options?.contextWindowTrimmed ?? mergedThread?.contextWindowTrimmed ?? base.contextWindowTrimmed

  return {
    ...base,
    availability: options?.availability ?? base.availability,
    unavailableReason: options?.reasonCode,
    unavailableMessage: options?.userMessage,
    contextEpoch: nextEpoch,
    boundProjectId: nextProject,
    boundProjectName:
      options?.boundProjectName !== undefined ? options.boundProjectName : base.boundProjectName,
    hasLiveSummary:
      options?.hasLiveSummary ?? mergedThread?.hasLiveSummary ?? base.hasLiveSummary,
    contextWindowTrimmed: nextTrimmed,
    effectiveDriver: options?.effectiveDriver ?? base.effectiveDriver,
    effectiveProviderConfigId:
      options?.effectiveProviderConfigId ?? base.effectiveProviderConfigId,
    effectiveModel: options?.effectiveModel ?? base.effectiveModel,
    // 权威快照允许服务端省略字段以清空旧档位；仅加载更早历史分页时保留当前生效档位。
    effectiveReasoningEffort: options?.prependHistory
      ? base.effectiveReasoningEffort
      : options?.effectiveReasoningEffort,
    thread: mergedThread,
    threads: nextThreads,
    threadsLoading: false,
    isDraftNewThread: options?.preserveDraftNewThread ? true : false,
    selectedSideChatId: options?.preserveDraftNewThread
      ? null
      : (mergedThread?.sideChatId ?? base.selectedSideChatId),
    resyncRequired: false,
    needsConfirmAbortTurnId: mergedThread?.activeTurnId ? base.needsConfirmAbortTurnId : null,
    hydrated: true,
    loading: false,
    loadingMore: false,
  }
}

/**
 * 判定未受理请求是否可安全复用原 `clientRequestId` 重试：
 * 须同时匹配正文、引用摘录、新建标志及模型覆盖，避免撞 `409 side_chat_idempotency_conflict`。
 */
export function shouldReuseSideChatPendingRequest(
  pending: SideChatPendingRequest | null | undefined,
  next: {
    prompt: string
    quoteExcerpt?: string
    createNew?: boolean
    providerConfigId?: string
    model?: string
    reasoningEffort?: string
  }
): boolean {
  if (!pending) return false
  return (
    pending.prompt === next.prompt &&
    Boolean(pending.createNew) === Boolean(next.createNew) &&
    (pending.quote?.excerpt ?? "") === (next.quoteExcerpt ?? "") &&
    (pending.providerConfigId?.trim() ?? "") === (next.providerConfigId?.trim() ?? "") &&
    (pending.model?.trim() ?? "") === (next.model?.trim() ?? "") &&
    (pending.reasoningEffort?.trim() ?? "") === (next.reasoningEffort?.trim() ?? "")
  )
}

/** 计算带抖动的指数退避延迟（避免多页同步冲击 Gateway）。 */
export function computeBackoffDelayMs(attempt: number, baseMs = 1000, maxMs = 12_000): number {
  const exp = Math.min(maxMs, baseMs * Math.pow(2, Math.max(0, attempt)))
  const jitter = Math.floor(exp * 0.25 * Math.random())
  return Math.min(maxMs, exp + jitter)
}
