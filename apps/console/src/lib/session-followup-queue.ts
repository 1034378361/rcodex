/**
 * PATROL-78：会话运行中排队追问纯状态管理与事件解析（严格按 sessionId 隔离）。
 */

export type SessionMidTurnInputMode = "steer" | "queue_default"
export type SessionSteerDeliveryMode = "steer" | "followUp" | "interrupt_and_send"

export interface QueuedInputSummary {
  queueId: string
  clientUserMessageId?: string
  promptPreview: string
  attachmentCount: number
  createdAt: string
  position?: number
}

export type SessionFollowUpQueueReason =
  | "enqueued"
  | "dequeued"
  | "cancelled"
  | "cleared_on_interrupt"
  | "paused_on_error"

export interface SessionFollowUpQueueState {
  sessionId: string
  items: QueuedInputSummary[]
  reason?: SessionFollowUpQueueReason | string
}

export function resolveSessionSteerDeliveryMode(
  midTurnInputMode: string | undefined,
  forceInterrupt: boolean
): SessionSteerDeliveryMode | undefined {
  if (forceInterrupt) return "interrupt_and_send"
  if (midTurnInputMode === "queue_default") return "followUp"
  return undefined
}

export function parseQueuedInputSummary(raw: unknown): QueuedInputSummary | null {
  if (!raw || typeof raw !== "object") return null
  const record = raw as Record<string, unknown>
  const queueId = typeof record.queueId === "string" ? record.queueId.trim() : ""
  if (!queueId) return null
  return {
    queueId,
    clientUserMessageId:
      typeof record.clientUserMessageId === "string" && record.clientUserMessageId.trim()
        ? record.clientUserMessageId.trim()
        : undefined,
    promptPreview:
      typeof record.promptPreview === "string" ? record.promptPreview.trim() : "",
    attachmentCount:
      typeof record.attachmentCount === "number" && Number.isFinite(record.attachmentCount)
        ? Math.max(0, Math.floor(record.attachmentCount))
        : 0,
    createdAt: typeof record.createdAt === "string" ? record.createdAt : "",
    position:
      typeof record.position === "number" && Number.isFinite(record.position)
        ? Math.floor(record.position)
        : undefined,
  }
}

export function parseSessionFollowUpQueueEvent(
  input: unknown
): SessionFollowUpQueueState | null {
  if (!input || typeof input !== "object") return null
  const outer = input as Record<string, unknown>
  const event =
    outer.event && typeof outer.event === "object"
      ? (outer.event as Record<string, unknown>)
      : outer
  if (event.type !== "session-followup-queue") return null
  const payload = event.payload
  if (!payload || typeof payload !== "object") return null
  const payloadObj = payload as Record<string, unknown>
  const sessionId =
    (typeof payloadObj.sessionId === "string" && payloadObj.sessionId.trim()) ||
    (typeof event.sessionId === "string" && event.sessionId.trim()) ||
    (typeof outer.sessionId === "string" && outer.sessionId.trim()) ||
    ""
  if (!sessionId) return null
  const rawItems = Array.isArray(payloadObj.items) ? payloadObj.items : []
  const items: QueuedInputSummary[] = []
  for (const raw of rawItems) {
    const parsed = parseQueuedInputSummary(raw)
    if (parsed) items.push(parsed)
  }
  const reason =
    typeof payloadObj.reason === "string" && payloadObj.reason.trim()
      ? payloadObj.reason.trim()
      : undefined
  return { sessionId, items, reason }
}

export interface FollowUpQueueEventCursorResult {
  snapshot: SessionFollowUpQueueState
  cursor: string
}

function buildQueueEventCursor(
  input: unknown,
  snapshot: SessionFollowUpQueueState
): string {
  const outer = input && typeof input === "object" ? (input as Record<string, unknown>) : {}
  const inner =
    outer.event && typeof outer.event === "object"
      ? (outer.event as Record<string, unknown>)
      : outer
  const idPart =
    (typeof inner.id === "string" && inner.id) ||
    (typeof outer.id === "string" && outer.id) ||
    (typeof inner.seq === "number" ? String(inner.seq) : "") ||
    (typeof outer.seq === "number" ? String(outer.seq) : "") ||
    (typeof inner.timestamp === "string" ? inner.timestamp : "") ||
    (typeof outer.timestamp === "string" ? outer.timestamp : "")
  const ids = snapshot.items.map((item) => item.queueId).join(",")
  return `${idPart}|${snapshot.reason ?? ""}|${ids}`
}

export function extractLatestFollowUpQueueWithCursor(
  events: ReadonlyArray<unknown>,
  sessionId: string
): FollowUpQueueEventCursorResult | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const parsed = parseSessionFollowUpQueueEvent(events[i])
    if (parsed && parsed.sessionId === sessionId) {
      return {
        snapshot: parsed,
        cursor: buildQueueEventCursor(events[i], parsed),
      }
    }
  }
  return null
}

/**
 * 仅当出现尚未消费过的新队列事件指纹时才更新本地队列态，防止流式文本刷新 `eventPages`
 * 重放历史旧快照而回滚刚完成的取消/乐观入队/send-now 状态。
 */
export function consumeFollowUpQueueIfNew(
  lastConsumedBySession: Map<string, string>,
  found: FollowUpQueueEventCursorResult | null
): SessionFollowUpQueueState | null {
  if (!found) return null
  const sid = found.snapshot.sessionId
  if (lastConsumedBySession.get(sid) === found.cursor) {
    return null
  }
  lastConsumedBySession.set(sid, found.cursor)
  return found.snapshot
}

export function extractLatestFollowUpQueueForSession(
  events: ReadonlyArray<unknown>,
  sessionId: string
): SessionFollowUpQueueState | null {
  return extractLatestFollowUpQueueWithCursor(events, sessionId)?.snapshot ?? null
}

export function applyFollowUpQueueSnapshot(
  prev: Record<string, SessionFollowUpQueueState>,
  snapshot: SessionFollowUpQueueState
): Record<string, SessionFollowUpQueueState> {
  if (snapshot.items.length === 0) {
    if (!(snapshot.sessionId in prev)) return prev
    const next = { ...prev }
    delete next[snapshot.sessionId]
    return next
  }
  return {
    ...prev,
    [snapshot.sessionId]: snapshot,
  }
}

export function appendOptimisticQueuedInput(
  prev: Record<string, SessionFollowUpQueueState>,
  sessionId: string,
  item: QueuedInputSummary
): Record<string, SessionFollowUpQueueState> {
  const existing = prev[sessionId]?.items ?? []
  if (existing.some((entry) => entry.queueId === item.queueId)) {
    return prev
  }
  return {
    ...prev,
    [sessionId]: {
      sessionId,
      items: [...existing, item],
      reason: "enqueued",
    },
  }
}
