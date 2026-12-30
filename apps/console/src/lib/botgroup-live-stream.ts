import type {
  BotGroupLiveDeltaPayload,
  BotGroupMember,
  BotGroupMessage,
} from "./gateway-api"

export const MAX_SETTLED_LIVE_TURN_IDS = 64

export interface BotGroupLiveStreamItem {
  turnId: string
  botId: string
  botName: string
  botAvatar?: BotGroupLiveDeltaPayload["botAvatar"]
  isLead?: boolean
  model?: string
  seq: number
  text: string
  truncated?: boolean
  startedAt?: string
  updatedAt: string
  /** 首次出现非空可见正文的锁定槽位序号，防止并发流式卡片跳序。 */
  firstVisibleOrder?: number
}

/** 按 seq 合并增量群消息，保持时间顺序且不丢失已向上加载的历史消息。 */
export function mergeBotGroupMessagesBySeq(
  prev: BotGroupMessage[],
  incoming: BotGroupMessage[]
): BotGroupMessage[] {
  if (incoming.length === 0) return prev
  if (prev.length === 0) return incoming
  const bySeq = new Map<number, BotGroupMessage>()
  for (const msg of prev) bySeq.set(msg.seq, msg)
  for (const msg of incoming) bySeq.set(msg.seq, msg)
  return Array.from(bySeq.values()).sort((a, b) => a.seq - b.seq)
}

/** 将已落盘 turnId 写入有界集合（保留最近 maxSize 条，防止长会话内存增长）。 */
export function settleLiveTurnId(
  settled: Set<string>,
  turnId: string,
  maxSize = MAX_SETTLED_LIVE_TURN_IDS
): boolean {
  if (!turnId) return false
  if (settled.has(turnId)) return false
  settled.add(turnId)
  while (settled.size > maxSize) {
    const oldest = settled.values().next().value
    if (oldest === undefined) break
    settled.delete(oldest)
  }
  return true
}

/** 从正式消息批中提取并结算携带 meta.liveTurnId 的流式回合，返回需移除的 turnId 列表。 */
export function settleIncomingLiveTurns(
  incoming: readonly BotGroupMessage[],
  activeStreams: Readonly<Record<string, BotGroupLiveStreamItem>>,
  settledTurnIds: Set<string>,
  streamSettledSeqs: Set<number>
): string[] {
  const newlySettledTurns: string[] = []
  for (const msg of incoming) {
    const turnId = typeof msg.meta?.liveTurnId === "string" ? msg.meta.liveTurnId : ""
    if (!turnId) continue
    if (activeStreams[turnId]) {
      streamSettledSeqs.add(msg.seq)
      newlySettledTurns.push(turnId)
    }
    settleLiveTurnId(settledTurnIds, turnId)
  }
  return newlySettledTurns
}

/** 消费单条 SSE live_delta 增量帧：忽略已定格或乱序旧帧，锁定首现可见顺序。 */
export function applyBotGroupLiveDelta(
  prev: Record<string, BotGroupLiveStreamItem>,
  payload: BotGroupLiveDeltaPayload,
  settledTurnIds: ReadonlySet<string>,
  nextOrder: () => number
): Record<string, BotGroupLiveStreamItem> {
  if (!payload?.turnId) return prev
  if (settledTurnIds.has(payload.turnId)) return prev

  const existing = prev[payload.turnId]
  if (payload.mode === "clear") {
    if (!existing) return prev
    const next = { ...prev }
    delete next[payload.turnId]
    return next
  }

  if (existing && payload.seq <= existing.seq) {
    return prev
  }

  const nextText =
    payload.mode === "append"
      ? (existing?.text ?? "") + (payload.delta ?? "")
      : (payload.text ?? "")

  const hasVisibleText = nextText.trim().length > 0
  const firstVisibleOrder =
    existing?.firstVisibleOrder ?? (hasVisibleText ? nextOrder() : undefined)

  return {
    ...prev,
    [payload.turnId]: {
      turnId: payload.turnId,
      botId: payload.botId || existing?.botId || "",
      botName: payload.botName || existing?.botName || "",
      botAvatar: payload.botAvatar ?? existing?.botAvatar,
      isLead: payload.isLead ?? existing?.isLead,
      model: payload.model ?? existing?.model,
      seq: payload.seq,
      text: nextText,
      truncated: payload.truncated ?? existing?.truncated,
      startedAt: payload.startedAt ?? existing?.startedAt,
      updatedAt: payload.updatedAt,
      firstVisibleOrder,
    },
  }
}

/** 从活跃流状态表中筛选可见正文并按首现槽位升序排列（严禁按 updatedAt 重排）。 */
export function getOrderedVisibleLiveStreams(
  map: Record<string, BotGroupLiveStreamItem>
): BotGroupLiveStreamItem[] {
  return Object.values(map)
    .filter((item) => item.text.trim().length > 0)
    .sort((a, b) => {
      const ao = a.firstVisibleOrder ?? Number.MAX_SAFE_INTEGER
      const bo = b.firstVisibleOrder ?? Number.MAX_SAFE_INTEGER
      if (ao !== bo) return ao - bo
      const at = a.startedAt ?? ""
      const bt = b.startedAt ?? ""
      if (at !== bt) return at.localeCompare(bt)
      return a.turnId.localeCompare(b.turnId)
    })
}

function avatarFingerprint(avatar: BotGroupMember["avatar"]): string {
  if (!avatar) return ""
  if (typeof avatar === "string") return avatar
  return JSON.stringify(avatar)
}

/** 内容级稳定群成员数组引用：群摘要静默刷新未改变成员字段时保留旧引用，防止击穿 React.memo。 */
export function stabilizeBotGroupMembers(
  prev: BotGroupMember[],
  next: BotGroupMember[]
): BotGroupMember[] {
  if (prev === next) return prev
  if (prev.length !== next.length) return next
  for (let i = 0; i < prev.length; i += 1) {
    const a = prev[i]!
    const b = next[i]!
    if (
      a.botId !== b.botId ||
      a.name !== b.name ||
      a.isLead !== b.isLead ||
      a.model !== b.model ||
      a.provider !== b.provider ||
      a.reasoningEffort !== b.reasoningEffort ||
      a.canWriteFiles !== b.canWriteFiles ||
      a.available !== b.available ||
      avatarFingerprint(a.avatar) !== avatarFingerprint(b.avatar)
    ) {
      return next
    }
  }
  return prev
}
