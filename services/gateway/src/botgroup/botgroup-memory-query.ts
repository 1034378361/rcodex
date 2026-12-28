import {isBotGroupProgressMessage,type BotGroupMessage} from "./botgroup-types.js";
import type {BotGroupDeliveryItem} from "./botgroup-delivery.js";
const WORKTREE_PREFIX_RE = /(?:\/[^\s`"'()（）]+)?\/_worktrees\/[^/\s`"'()（）]+\//gu;
const FILE_LINK_PREFIX_RE = /file:\/\/(?:\/[^\s)]+?\/(?:services|apps|deploy|packages|docs|scripts)\/)/giu;
const PATH_OR_SYMBOL_RE = /(?:(?:services|apps|deploy|packages|docs|scripts)\/[A-Za-z0-9_./-]+|[A-Za-z_][A-Za-z0-9_]*\.[A-Za-z0-9_]+(?:\([^)]*\))?|`[^`\n]{2,80}`)/gu;
const SHORT_DECISION_HINT_RE =
  /^(?:选择\s*方案|按方案|同意方案|确认方案|方案\s*[A-Za-z0-9一二三四五六]|同意|确认|可以|行|好|好的|收到|继续|推进|开干|执行|选\s*[0-9A-Za-z一二三四])/iu;

function cleanMemoryQueryText(raw: string): string {
  return raw
    .replace(FILE_LINK_PREFIX_RE, (m) => {
      const idx = m.search(/(?:services|apps|deploy|packages|docs|scripts)\//i);
      return idx >= 0 ? m.slice(idx) : "";
    })
    .replace(WORKTREE_PREFIX_RE, "")
    .replace(/工作树[：:]\s*[^\n。；;]*?(?:\s*[（(]分支[^)）]*[)）])?[。；;\s]*/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** 判断提纯后的检索 query 是否属于简短拍板/确认口令，需补带近期群议题上下文。 */
export function needsDecisionContextForMemoryQuery(cleanedQuery: string): boolean {
  const normalized = cleanedQuery.normalize("NFKC").trim();
  if (!normalized) return false;
  if (/[/.]|(?:services|apps|deploy|packages|docs|scripts)\//i.test(normalized)) {
    return false;
  }
  const chars = [...normalized];
  if (chars.length <= 32) return true;
  return SHORT_DECISION_HINT_RE.test(normalized) && chars.length <= 100;
}

function extractRecentDecisionContext(
  messages: readonly BotGroupMessage[],
  currentTaskText: string,
): string {
  const normalizedTask = cleanMemoryQueryText(currentTaskText);
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i]!;
    if (msg.senderType === "system" || msg.kind === "stage_event" || isBotGroupProgressMessage(msg)) {
      continue;
    }
    const rawCandidate =
      msg.senderType === "bot" && msg.meta?.askUser && typeof msg.meta.askUserQuestion === "string"
        ? `${msg.meta.askUserQuestion} ${msg.content ?? ""}`
        : msg.content;
    if (typeof rawCandidate !== "string") continue;
    const candidate = cleanMemoryQueryText(rawCandidate);
    if (!candidate || candidate === normalizedTask) continue;
    if (needsDecisionContextForMemoryQuery(candidate)) continue;
    const chars = [...candidate];
    return chars.length <= 200 ? candidate : chars.slice(0, 200).join("");
  }
  return "";
}

/** 提纯记忆检索 query：剔除工作树长前缀与样板词；短拍板自动附带近期议题上下文，优先保留相对路径、符号与核心问句后截断至 400 字。 */
export function buildMemoryQueryHint(
  batch: readonly Pick<BotGroupDeliveryItem, "task">[],
  recentMessages?: readonly BotGroupMessage[],
): string {
  const raw = batch
    .map((item) => item.task)
    .filter((t) => typeof t === "string" && t.trim().length > 0)
    .join("\n")
    .trim();
  if (!raw) return "";

  let cleaned = cleanMemoryQueryText(raw);
  if (!cleaned) return "";

  if (recentMessages && recentMessages.length > 0 && needsDecisionContextForMemoryQuery(cleaned)) {
    const decisionContext = extractRecentDecisionContext(recentMessages, cleaned);
    if (decisionContext) {
      cleaned = `${cleaned} 相关议题：${decisionContext}`;
    }
  }

  if ([...cleaned].length <= 400) return cleaned;

  const prioritized: string[] = [];
  const seen = new Set<string>();
  const pushUnique = (part: string) => {
    const trimmed = part.trim();
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    prioritized.push(trimmed);
  };

  for (const match of cleaned.matchAll(PATH_OR_SYMBOL_RE)) {
    pushUnique(match[0]);
    if (prioritized.length >= 10) break;
  }

  const sentences = cleaned
    .split(/(?<=[。！？?!])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
  for (const s of sentences) {
    if (/[？?]|怎么|为何|为什么|如何|能否|是否/u.test(s)) {
      pushUnique(s);
    }
  }
  for (const s of sentences) {
    pushUnique(s);
  }

  const combined = prioritized.join(" ").trim() || cleaned;
  const chars = [...combined];
  return chars.length <= 400 ? combined : chars.slice(0, 400).join("");
}
