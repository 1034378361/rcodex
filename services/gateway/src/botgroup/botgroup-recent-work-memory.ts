/**
 * 同群实时工作态势纯内存记录器（防跨任务撞车与重复执行参考）：
 * 零磁盘 I/O，不触碰 task-ledger 热台账；强制按 groupId 隔离、脱敏凭据并严控容量与时效。
 */

export interface ActiveWorkEntry {
  readonly runId: string;
  readonly groupId: string;
  readonly botId: string;
  readonly botName: string;
  readonly taskSummary: string;
  readonly sourceSeq?: number;
  readonly startedAtMs: number;
}

export interface CompletedWorkEntry {
  readonly groupId: string;
  readonly botId: string;
  readonly botName: string;
  readonly resultSeq: number;
  readonly taskSummary: string;
  readonly artifactAnchors: string[];
  readonly conclusionLine: string;
  readonly completedAtMs: number;
}

const MAX_COMPLETED_PER_GROUP = 12;
const COMPLETED_TTL_MS = 15 * 60 * 1000;
const ACTIVE_STALE_MS = 60 * 60 * 1000;
const MAX_INJECT_ACTIVE = 4;
const MAX_INJECT_COMPLETED = 4;
const MAX_HINT_BLOCK_CHARS = 520;
const MIN_EFFECTIVE_REPLY_CHARS = 15;

const HINT_HEADER = "## 同群实时工作态势（防重复执行参考）";
const HINT_FOOTER =
  "> 协同规则：① 若本轮任务与上述在途或刚交付工作完全等价（版本/参数/依赖一致），优先直接引用 `#seq` 产物或等待其完成，避免重复耗时操作；② 若目标版本、参数有变或用户明确要求重做，必须重新执行；③ 外部发布/推送、管理员审批与独立评审绝不跳过，须独立履约。";

/** 屏蔽常见敏感凭据片段（线性正则，无嵌套回溯）。 */
export function sanitizeSensitiveText(text: string): string {
  return text
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [REDACTED]")
    .replace(/\bsk-[A-Za-z0-9_-]{4,}\b/g, "sk-[REDACTED]")
    .replace(/\b(token|password|passwd|cookie|secret|api[_-]?key)\s*([:=])\s*[^\s,;'"`&]+/gi, "$1$2[REDACTED]");
}

function normalizeOneLine(text: string, maxChars: number): string {
  const clean = sanitizeSensitiveText(text).replace(/\s+/g, " ").trim();
  if (clean.length <= maxChars) return clean;
  return maxChars > 1 ? `${clean.slice(0, maxChars - 1)}…` : clean.slice(0, maxChars);
}

/** 确定性提取高价值产物锚点（URL、关键文件路径、commit 短哈希，最多 3 项）。 */
export function extractArtifactAnchors(replyText: string): string[] {
  const anchors: string[] = [];
  const seen = new Set<string>();
  const push = (raw: string) => {
    if (anchors.length >= 3) return;
    const item = sanitizeSensitiveText(raw).trim();
    if (!item || seen.has(item)) return;
    seen.add(item);
    anchors.push(item.length > 64 ? `${item.slice(0, 63)}…` : item);
  };
  // 先提取 URL 并从副本移除，避免从 URL 内重复提取同一文件名
  const withoutUrls = replyText.replace(/https?:\/\/[^\s<>()[\]"'`]+/gi, (m) => {
    push(m.replace(/[.,;:!?。，；：！？）】》]+$/u, ""));
    return " ";
  });
  for (const match of withoutUrls.matchAll(/(?:[\w./-]+\/)?[\w.-]+\.(?:apk|html|md|ts|dart)\b/gi)) {
    push(match[0]);
    if (anchors.length >= 3) return anchors;
  }
  // commit 上下文或反引号内的 7-12 位十六进制短哈希（需含数字避免英文词误判）
  for (const match of withoutUrls.matchAll(/(?:commit|提交)\s*[`'"：:\s]*([0-9a-f]{7,12})\b|`([0-9a-f]{7,12})`/gi)) {
    const hash = (match[1] ?? match[2] ?? "").toLowerCase();
    if (hash && /\d/.test(hash)) push(hash);
    if (anchors.length >= 3) return anchors;
  }
  return anchors;
}

/** 剥离 Markdown 符号与开头客套词，提取实质首句（≤ 55 字）。 */
export function extractConclusionLine(replyText: string): string {
  for (const rawLine of replyText.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("```") || /^[-*_]{3,}$/.test(trimmed)) continue;
    const stripped = trimmed
      .replace(/^#{1,6}\s+/, "")
      .replace(/^>\s*/, "")
      .replace(/^(?:[-*+]|\d+[.)])\s+/, "")
      .replace(/\*\*|__|`/g, "")
      .trim()
      .replace(/^(?:(?:老大|收到|好的|明白|了解|ok|好的呢)[，,。！!：:\s]*)+/iu, "")
      .trim();
    if (stripped.length > 0) return normalizeOneLine(stripped, 55);
  }
  return normalizeOneLine(replyText, 55);
}

function formatElapsed(diffMs: number, mode: "running" | "completed"): string {
  const mins = Math.floor(Math.max(0, diffMs) / 60_000);
  if (mode === "running") return mins < 1 ? "已运行不足 1 分钟" : `已运行 ${mins} 分钟`;
  return mins < 1 ? "刚刚" : `${mins} 分钟前`;
}

export class BotGroupRecentWorkMemory {
  private readonly activeByGroup = new Map<string, Map<string, ActiveWorkEntry>>();
  private readonly completedByGroup = new Map<string, CompletedWorkEntry[]>();

  constructor(private readonly nowMs: () => number = () => Date.now()) {}

  beginRun(input: {
    runId: string; groupId: string; botId: string; botName: string;
    taskSummary: string; sourceSeq?: number; startedAtMs?: number;
  }): ActiveWorkEntry {
    const entry: ActiveWorkEntry = {
      runId: input.runId, groupId: input.groupId, botId: input.botId, botName: input.botName,
      taskSummary: normalizeOneLine(input.taskSummary, 50),
      ...(input.sourceSeq !== undefined ? { sourceSeq: input.sourceSeq } : {}),
      startedAtMs: input.startedAtMs ?? this.nowMs(),
    };
    let groupActive = this.activeByGroup.get(input.groupId);
    if (!groupActive) {
      groupActive = new Map();
      this.activeByGroup.set(input.groupId, groupActive);
    }
    groupActive.set(entry.runId, entry);
    return entry;
  }

  endRun(groupId: string, runId: string): void {
    const groupActive = this.activeByGroup.get(groupId);
    if (!groupActive) return;
    groupActive.delete(runId);
    if (groupActive.size === 0) this.activeByGroup.delete(groupId);
  }

  recordCompleted(input: {
    groupId: string; botId: string; botName: string; resultSeq: number;
    taskSummary: string; replyText: string; completedAtMs?: number; interrupted?: boolean; isError?: boolean;
  }): CompletedWorkEntry | undefined {
    if (input.interrupted || input.isError) return undefined;
    const raw = input.replyText.trim();
    if (!raw || /^\[PASS\]\b/i.test(raw) || raw.replace(/\s+/g, "").length < MIN_EFFECTIVE_REPLY_CHARS) return undefined;
    const now = input.completedAtMs ?? this.nowMs();
    const entry: CompletedWorkEntry = {
      groupId: input.groupId, botId: input.botId, botName: input.botName, resultSeq: input.resultSeq,
      taskSummary: normalizeOneLine(input.taskSummary, 45),
      artifactAnchors: extractArtifactAnchors(raw),
      conclusionLine: extractConclusionLine(raw),
      completedAtMs: now,
    };
    const fresh = [...(this.completedByGroup.get(input.groupId) ?? []), entry]
      .filter((e) => now - e.completedAtMs <= COMPLETED_TTL_MS);
    this.completedByGroup.set(
      input.groupId,
      fresh.length > MAX_COMPLETED_PER_GROUP ? fresh.slice(fresh.length - MAX_COMPLETED_PER_GROUP) : fresh,
    );
    return entry;
  }

  formatHintBlock(input: {
    groupId: string; currentBotId: string; currentRunId?: string;
    parallelPeerIds?: ReadonlySet<string> | readonly string[]; isSynthesisTurn?: boolean; nowMs?: number;
  }): string | undefined {
    if (input.isSynthesisTurn) return undefined;
    const now = input.nowMs ?? this.nowMs();
    const peerSet = input.parallelPeerIds instanceof Set ? input.parallelPeerIds : new Set(input.parallelPeerIds ?? []);
    const running = [...(this.activeByGroup.get(input.groupId)?.values() ?? [])]
      .filter((e) => now - e.startedAtMs <= ACTIVE_STALE_MS && e.runId !== input.currentRunId && e.botId !== input.currentBotId && !peerSet.has(e.botId))
      .sort((a, b) => b.startedAtMs - a.startedAtMs)
      .slice(0, MAX_INJECT_ACTIVE);
    const completed = (this.completedByGroup.get(input.groupId) ?? [])
      .filter((e) => now - e.completedAtMs <= COMPLETED_TTL_MS)
      .sort((a, b) => b.completedAtMs - a.completedAtMs)
      .slice(0, MAX_INJECT_COMPLETED);
    if (running.length === 0 && completed.length === 0) return undefined;

    const lines = [
      ...running.map((e) => `- 【在途】${e.botName}（${formatElapsed(now - e.startedAtMs, "running")}）：${e.taskSummary}`),
      ...completed.map((e) => {
        const anchors = e.artifactAnchors.length > 0 ? `产物 ${e.artifactAnchors.map((a) => `\`${a}\``).join(" / ")} — ` : "";
        return `- 【刚交付 #${e.resultSeq} · ${formatElapsed(now - e.completedAtMs, "completed")}】${e.botName}：${anchors}${e.conclusionLine}`;
      }),
    ];
    const itemBudget = MAX_HINT_BLOCK_CHARS - HINT_HEADER.length - HINT_FOOTER.length - 2;
    const kept: string[] = [];
    let used = 0;
    for (const line of lines) {
      const next = used + (kept.length > 0 ? 1 : 0) + line.length;
      if (next <= itemBudget) { kept.push(line); used = next; }
      else { if (kept.length === 0 && itemBudget > 1) kept.push(`${line.slice(0, itemBudget - 1)}…`); break; }
    }
    return kept.length > 0 ? [HINT_HEADER, ...kept, HINT_FOOTER].join("\n") : undefined;
  }
}
