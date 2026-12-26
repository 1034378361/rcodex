/**
 * PATROL-60：普通会话 / 智能体 / 协作群统一「引用回复」协议模型与状态隔离工具。
 */

export type MessageQuoteTargetKind = "session" | "taskbot" | "botgroup"
export type MessageQuoteSenderRole = "user" | "assistant" | "bot"

export interface MessageQuoteRef {
  messageId: string
  seq?: number
  senderRole: MessageQuoteSenderRole
  senderName?: string
  excerpt: string
}

export type MessageQuoteDraftMap = Record<string, MessageQuoteRef>

export const MAX_QUOTE_EXCERPT_CHARS = 240
export const MAX_QUOTE_SENDER_NAME_CHARS = 40

/**
 * 规范化纯文本引用摘录：剥离代码块/多余换行与 Markdown 标记并硬截断 <= 240 字；
 * 纯图片/纯附件消息提供优雅占位，绝不出现空引用条。
 */
export function normalizeQuoteExcerpt(
  raw: string,
  opts?: {
    maxChars?: number
    hasImageAttachment?: boolean
    firstAttachmentName?: string
    hasImage?: boolean
    hasFile?: boolean
  }
): string {
  const maxChars = opts?.maxChars ?? MAX_QUOTE_EXCERPT_CHARS
  const cleaned = (raw ?? "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/(^|\n)\s{0,3}(?:#{1,6}\s+|>\s*|[-*+]\s+)/g, " ")
    .replace(/\s+/g, " ")
    .trim()

  if (!cleaned) {
    if (opts?.hasImageAttachment || opts?.hasImage) return "[图片]"
    const file = opts?.firstAttachmentName?.trim()
    if (file) return `[文件] ${file}`
    if (opts?.hasFile) return "[文件]"
    return "[消息]"
  }
  if (cleaned.length <= maxChars) return cleaned
  return `${cleaned.slice(0, maxChars - 1).trimEnd()}…`
}

export function parseMessageQuoteRef(raw: unknown): MessageQuoteRef | null {
  if (!raw || typeof raw !== "object") return null
  const record = raw as Record<string, unknown>
  const messageId = typeof record.messageId === "string" ? record.messageId.trim() : ""
  const seq =
    typeof record.seq === "number" && Number.isFinite(record.seq) && record.seq > 0
      ? Math.floor(record.seq)
      : undefined
  if (!messageId && !seq) return null
  const roleRaw = typeof record.senderRole === "string" ? record.senderRole.trim() : ""
  const senderRole: MessageQuoteSenderRole =
    roleRaw === "user" || roleRaw === "assistant" || roleRaw === "bot" ? roleRaw : "assistant"
  const rawName = typeof record.senderName === "string" ? record.senderName.trim() : ""
  const senderName = rawName ? rawName.slice(0, MAX_QUOTE_SENDER_NAME_CHARS) : undefined
  const excerpt = normalizeQuoteExcerpt(
    typeof record.excerpt === "string" ? record.excerpt : ""
  )
  return {
    messageId: messageId || String(seq),
    ...(seq ? { seq } : {}),
    senderRole,
    ...(senderName ? { senderName } : {}),
    excerpt,
  }
}

export function makeQuoteDraftKey(kind: MessageQuoteTargetKind, targetId: string): string {
  return `${kind}:${targetId.trim()}`
}

export function setQuoteDraftForTarget(
  prev: Record<string, MessageQuoteRef>,
  kind: MessageQuoteTargetKind,
  targetId: string,
  quote: MessageQuoteRef
): Record<string, MessageQuoteRef> {
  const key = makeQuoteDraftKey(kind, targetId)
  return { ...prev, [key]: quote }
}

export function getQuoteDraftForTarget(
  map: Record<string, MessageQuoteRef>,
  kind: MessageQuoteTargetKind,
  targetId: string
): MessageQuoteRef | null {
  return map[makeQuoteDraftKey(kind, targetId)] ?? null
}

export function clearQuoteDraftForTarget(
  prev: Record<string, MessageQuoteRef>,
  kind: MessageQuoteTargetKind,
  targetId: string
): Record<string, MessageQuoteRef> {
  const key = makeQuoteDraftKey(kind, targetId)
  if (!(key in prev)) return prev
  const next = { ...prev }
  delete next[key]
  return next
}

/**
 * 解析会话内引用回跳的候选 DOM messageId 列表：
 * 优先按 `quoteMessageId` / `timestamp` 映射回真实渲染 `item.id`，
 * 再兜底补齐剥离与拼接 `u-` / `a-` 前缀变体，确保跨 Mobile↔Console 双向回跳用户与助手消息。
 */
export function resolveQuoteJumpCandidateIds(
  rawMessageId: string,
  items?: ReadonlyArray<{ id: string; quoteMessageId?: string; timestamp?: string }>
): string[] {
  const raw = rawMessageId.trim()
  if (!raw) return []
  const stripped = raw.replace(/^(?:u-|a-|user:|assistant:)/, "")
  const result: string[] = []
  const push = (id?: string) => {
    const clean = id?.trim()
    if (clean && !result.includes(clean)) result.push(clean)
  }

  if (items && items.length > 0) {
    for (const item of items) {
      if (
        item.quoteMessageId === raw ||
        (stripped && item.quoteMessageId === stripped) ||
        item.id === raw ||
        item.timestamp === raw ||
        (stripped && item.timestamp === stripped)
      ) {
        push(item.id)
      }
    }
  }

  push(raw)
  if (stripped) {
    push(stripped)
    push(`u-${stripped}`)
    push(`a-${stripped}`)
  }
  return result
}
