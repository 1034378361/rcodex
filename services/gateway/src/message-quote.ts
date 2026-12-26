import type { TimelineItem } from "./agent-runtime-event.js";
import type { SessionTimelineEntry } from "./session-history.js";

export const MAX_QUOTE_SENDER_NAME_CHARS = 40;
export const MAX_QUOTE_EXCERPT_CHARS = 240;
const MAX_QUOTE_MESSAGE_ID_CHARS = 160;
export const DELETED_QUOTE_EXCERPT = "（原消息已删除）";
export const ATTACHMENT_ONLY_QUOTE_EXCERPT = "（附件消息）";

export interface MessageQuoteRef {
  messageId: string;
  seq?: number;
  senderRole: "user" | "assistant" | "bot";
  senderName?: string;
  excerpt: string;
}

export type MessageQuoteErrorCode = "invalid_quote_ref" | "quote_target_not_found";

export class MessageQuoteError extends Error {
  constructor(
    readonly code: MessageQuoteErrorCode,
    readonly statusCode: 400 | 404,
    message: string,
  ) {
    super(message);
    this.name = "MessageQuoteError";
  }
}

/** 屏蔽常见凭据并规范化为单行纯文本（线性正则，无回溯风险）。 */
export function sanitizeQuoteText(text: string): string {
  return text
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [REDACTED]")
    .replace(/\bsk-[A-Za-z0-9_-]{4,}\b/g, "sk-[REDACTED]")
    .replace(/\b(token|password|passwd|cookie|secret|api[_-]?key)\s*([:=])\s*[^\s,;'"`&]+/gi, "$1$2[REDACTED]")
    .replace(/```[a-zA-Z0-9_-]*\s*/g, " ")
    .replace(/```/g, " ")
    .replace(/\*\*|__|`/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** 规范化引用摘录并硬截断 ≤ 240 字。 */
export function formatQuoteExcerpt(text: string): string {
  const clean = sanitizeQuoteText(text);
  if (!clean) return DELETED_QUOTE_EXCERPT;
  if (clean.length <= MAX_QUOTE_EXCERPT_CHARS) return clean;
  return `${clean.slice(0, MAX_QUOTE_EXCERPT_CHARS - 1)}…`;
}

/** 规范化发言人名称并硬截断 ≤ 40 字。 */
export function normalizeQuoteSenderName(name: string | undefined): string | undefined {
  if (!name) return undefined;
  const clean = sanitizeQuoteText(name);
  if (!clean) return undefined;
  if (clean.length <= MAX_QUOTE_SENDER_NAME_CHARS) return clean;
  return `${clean.slice(0, MAX_QUOTE_SENDER_NAME_CHARS - 1)}…`;
}

/**
 * 仅解析引用定位标识（messageId / seq），严禁信任客户端传入的 excerpt / senderRole / senderName。
 */
export function parseRawQuoteInput(raw: unknown): { messageId: string; seq?: number } | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new MessageQuoteError("invalid_quote_ref", 400, "引用参数格式不正确");
  }
  const obj = raw as Record<string, unknown>;
  const rawId = typeof obj.messageId === "string" ? obj.messageId.trim() : "";
  const rawSeq = obj.seq;
  let seq: number | undefined;
  if (rawSeq !== undefined && rawSeq !== null) {
    if (typeof rawSeq !== "number" || !Number.isInteger(rawSeq) || rawSeq <= 0) {
      throw new MessageQuoteError("invalid_quote_ref", 400, "引用序号必须为正整数");
    }
    seq = rawSeq;
  }
  const messageId = rawId || (seq !== undefined ? String(seq) : "");
  if (!messageId || messageId.length > MAX_QUOTE_MESSAGE_ID_CHARS) {
    throw new MessageQuoteError("invalid_quote_ref", 400, "引用消息标识无效");
  }
  return { messageId, ...(seq !== undefined ? { seq } : {}) };
}

/** 将结构化引用上下文拼入本轮用户消息动态段头部（严禁触碰静态 System Prompt）。 */
export function prependQuoteContextToPrompt(prompt: string, quote: MessageQuoteRef | undefined): string {
  if (!quote) return prompt;
  const label = quote.senderName || quote.senderRole;
  const seqTag = quote.seq !== undefined ? ` #${quote.seq}` : "";
  const prefix = `> [引用 ${label}${seqTag}] ${quote.excerpt}`;
  return prompt.trim() ? `${prefix}\n\n${prompt}` : prefix;
}

function extractTimelineItemText(item: TimelineItem): { role: "user" | "assistant"; text: string; deleted?: boolean } | undefined {
  const rec = item as unknown as Record<string, unknown>;
  const roleRaw = typeof rec.role === "string" ? rec.role : typeof rec.kind === "string" ? rec.kind : "";
  const role: "user" | "assistant" = roleRaw === "user" || roleRaw === "user_message" ? "user" : "assistant";
  if (rec.deleted === true) {
    return { role, text: "", deleted: true };
  }
  const candidate =
    typeof rec.text === "string" ? rec.text
      : typeof rec.content === "string" ? rec.content
        : typeof rec.summary === "string" ? rec.summary
          : typeof rec.title === "string" ? rec.title
            : "";
  return { role, text: candidate };
}

function extractOutputText(payload: Record<string, unknown>): string {
  if (typeof payload.chunk === "string" && payload.chunk) return payload.chunk;
  const jp = payload.jsonPayload;
  if (jp && typeof jp === "object" && !Array.isArray(jp)) {
    const rec = jp as Record<string, unknown>;
    if (typeof rec.text === "string") return rec.text;
    if (typeof rec.delta === "string") return rec.delta;
    if (typeof rec.content === "string") return rec.content;
    const item = rec.item;
    if (item && typeof item === "object" && !Array.isArray(item)) {
      const itemRec = item as Record<string, unknown>;
      if (typeof itemRec.text === "string") return itemRec.text;
    }
  }
  return "";
}

/**
 * 服务端按 messageId 从当前会话权威历史与时间线反查引用内容：
 * - 强制校验 sessionId 归属，杜绝跨会话 IDOR 伪造；
 * - 若目标消息存在但正文已空/标记删除，降级为「（原消息已删除）」；
 * - 若在当前会话中不存在该 messageId，返回 undefined 由调用方抛 404 quote_target_not_found。
 */
export function resolveSessionQuoteRef(input: {
  sessionId: string;
  messageId: string;
  historyEntries: readonly SessionTimelineEntry[];
  timelineItems?: readonly TimelineItem[];
  assistantName?: string;
}): MessageQuoteRef | undefined {
  const targetId = input.messageId.trim();
  if (!targetId) return undefined;
  const userAliasId = targetId.startsWith("u-") && targetId.length > 2 ? targetId.slice(2) : undefined;
  const assistantAliasId = targetId.startsWith("a-") && targetId.length > 2 ? targetId.slice(2) : undefined;
  const matchesUserId = (candidate: unknown): boolean =>
    typeof candidate === "string" && (candidate === targetId || (userAliasId !== undefined && candidate === userAliasId));
  const matchesAssistantId = (candidate: unknown): boolean =>
    typeof candidate === "string" && (candidate === targetId || (assistantAliasId !== undefined && candidate === assistantAliasId));
  const assistantSenderName = normalizeQuoteSenderName(input.assistantName);

  // 1. 优先在 Agent 时间线项中精确查找（兼容 Console u-/a- 前缀别名）
  if (input.timelineItems && input.timelineItems.length > 0) {
    for (let i = input.timelineItems.length - 1; i >= 0; i -= 1) {
      const item = input.timelineItems[i]!;
      const rec = item as unknown as Record<string, unknown>;
      const extracted = extractTimelineItemText(item);
      if (!extracted) continue;
      const matcher = extracted.role === "user" ? matchesUserId : matchesAssistantId;
      const idMatch = matcher(rec.id) || matcher(rec.itemId) || matcher(rec.turnId);
      if (!idMatch) continue;
      return {
        messageId: targetId,
        senderRole: extracted.role,
        ...(extracted.role === "assistant" && assistantSenderName ? { senderName: assistantSenderName } : {}),
        excerpt: extracted.deleted ? DELETED_QUOTE_EXCERPT : formatQuoteExcerpt(extracted.text),
      };
    }
  }

  // 2. 在当前会话历史事件中反查（强制校验 entry.message.sessionId === input.sessionId）
  const matchedOutputChunks: string[] = [];
  let matchedOutputFound = false;

  for (let i = input.historyEntries.length - 1; i >= 0; i -= 1) {
    const msg = input.historyEntries[i]?.message;
    if (!msg || (msg.sessionId && msg.sessionId !== input.sessionId)) continue;

    if (msg.type === "session-user-input") {
      const payload = msg.payload;
      if (payload.sessionId !== input.sessionId) continue;
      const idMatch =
        matchesUserId(payload.clientUserMessageId)
        || matchesUserId(msg.requestId)
        || matchesUserId(msg.timestamp)
        || `user:${msg.timestamp}` === targetId
        || `user-${input.sessionId}-${msg.timestamp}` === targetId;
      if (idMatch) {
        const hasAttachments = (payload.attachments?.length ?? 0) > 0 || (payload.workspaceFileRefs?.length ?? 0) > 0;
        const cleanPrompt = sanitizeQuoteText(payload.prompt ?? "");
        return {
          messageId: targetId,
          senderRole: "user",
          excerpt: cleanPrompt
            ? formatQuoteExcerpt(cleanPrompt)
            : (hasAttachments ? ATTACHMENT_ONLY_QUOTE_EXCERPT : DELETED_QUOTE_EXCERPT),
        };
      }
    } else if (msg.type === "session-timeline") {
      if (msg.payload.sessionId !== input.sessionId) continue;
      for (const item of msg.payload.items) {
        const rec = item as unknown as Record<string, unknown>;
        const extracted = extractTimelineItemText(item);
        if (!extracted) continue;
        const matcher = extracted.role === "user" ? matchesUserId : matchesAssistantId;
        if (matcher(rec.id) || matcher(rec.itemId) || matcher(rec.turnId)) {
          return {
            messageId: targetId,
            senderRole: extracted.role,
            ...(extracted.role === "assistant" && assistantSenderName ? { senderName: assistantSenderName } : {}),
            excerpt: extracted.deleted ? DELETED_QUOTE_EXCERPT : formatQuoteExcerpt(extracted.text),
          };
        }
      }
    } else if (msg.type === "session-output") {
      if (msg.payload.sessionId !== input.sessionId) continue;
      const jp = msg.payload.jsonPayload;
      const idMatch =
        matchesAssistantId(msg.requestId)
        || matchesAssistantId(msg.timestamp)
        || `assistant:${msg.timestamp}` === targetId
        || `assistant-${input.sessionId}-${msg.timestamp}` === targetId
        || (jp && (matchesAssistantId(jp.id) || matchesAssistantId(jp.itemId) || matchesAssistantId(jp.turnId)));
      if (idMatch) {
        matchedOutputFound = true;
        const text = extractOutputText(msg.payload as unknown as Record<string, unknown>);
        if (text) matchedOutputChunks.unshift(text);
      }
    }
  }

  if (matchedOutputFound) {
    return {
      messageId: targetId,
      senderRole: "assistant",
      ...(assistantSenderName ? { senderName: assistantSenderName } : {}),
      excerpt: formatQuoteExcerpt(matchedOutputChunks.join("")),
    };
  }
  return undefined;
}
