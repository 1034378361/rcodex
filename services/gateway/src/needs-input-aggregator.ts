import type { ApprovalStore } from "./approval-store.js";
import type { BotGroupStore } from "./botgroup/botgroup-store.js";
import type { BotGroupService } from "./botgroup/botgroup-service.js";
import type { TaskBotService } from "./taskbot-service.js";
import type { SessionStore } from "./session-store.js";
import type { CodexSessionManager } from "./codex-session-manager.js";
import { isInternalManagedSession } from "./session.js";
import { stripPathsForUser } from "./office/office-types.js";

export type NeedsInputDomain = "session" | "taskbot" | "botgroup";
export type NeedsInputKind =
  | "approval"
  | "computer_use_takeover"
  | "input_request"
  | "botgroup_ask";
export type NeedsInputActionMode = "inline_action" | "jump_only";

export interface NeedsInputItem {
  id: string;
  domain: NeedsInputDomain;
  kind: NeedsInputKind;
  actionMode: NeedsInputActionMode;
  sourceTitle: string;
  title: string;
  summary?: string;
  riskLevel?: "L1" | "L2" | "L3";
  createdAt: string;
  expiresAt?: string;
  target: {
    sessionId?: string;
    botId?: string;
    threadId?: string;
    groupId?: string;
    messageId?: string;
    seq?: number;
    approvalId?: string;
    requestId?: string;
  };
  inlinePayload?: {
    options?: string[];
    questionId?: string;
    allowAlways?: boolean;
    review?: {
      workId: string;
      revision: number;
      directEnabled: boolean;
      optionId?: string;
      options: { optionIndex: number; optionId: string }[];
      nextTargetName?: string;
      nextTaskPreview?: string;
    };
  };
}

export interface NeedsInputSummaryResponse {
  ok: true;
  revision: number;
  totalPendingCount: number;
  truncated: boolean;
  byDomain: { session: number; taskbot: number; botgroup: number };
  runningSummary: { total: number; sessions: number; taskbots: number; botgroups: number };
  items: NeedsInputItem[];
  updatedAt: string;
}
export interface NeedsInputUpdatedPayload {
  revision: number;
  totalPendingCount: number;
  byDomain: { session: number; taskbot: number; botgroup: number };
  runningSummary: { total: number; sessions: number; taskbots: number; botgroups: number };
  changedIds?: string[];
  updatedAt: string;
}

export interface InboxSources {
  approvals: Pick<ApprovalStore, "listPendingApprovals">;
  sessions: Pick<SessionStore, "activeSessions" | "getSessionById">;
  manager: Pick<CodexSessionManager, "listInputRequests">;
  groups: Pick<BotGroupStore, "listPendingAsksInbox" | "inboxGroup">;
  workers: Pick<BotGroupService, "runningGroupCount" | "getActiveSessionAttributions">;
  bots: Pick<TaskBotService, "runningThreadCount" | "findThreadBySessionId" | "getActiveSessionAttributions">;
}

function clean(raw: string, size = 120) {
  // 先清理再截断，避免仅露出凭据前缀。命令中的环境变量和鉴权参数整段隐藏。
  if (raw.length > 8192 || /(?:bearer\s|\$\w|\$\{|%\w+%|(?:token|password|passwd|secret|api[_-]?key|access[_-]?key|private[_-]?key|authorization|cookie|credential)(?:[_-]\w+)?["']?\s*[: =]|sk-[\w-]{8}|gh[pousr]_[\w-]+|github_pat_|AKIA[A-Z0-9]{16}|-----BEGIN .*PRIVATE KEY|eyJ[\w-]+\.eyJ|https?:\/\/[^\s/]+@)/i.test(raw)) return "[已隐藏敏感信息]";
  // POSIX 路径从独立边界开始，避免把 UI/UX 等选项中的分隔符当作根目录。
  return stripPathsForUser(raw)
    .replace(/(?:[a-z]:|(?<=^|[\s"'\x60=：:（(\[，,;]))\/[^\s"'\x60，,;)]+|\\\\[^\s]+/gi, "[已隐藏路径]")
    .trim().slice(0, size);
}

function safeOptions(labels: string[]) {
  return labels.length > 0 && labels.length <= 32 && new Set(labels).size === labels.length
    && labels.every(label => label.length > 0 && clean(label) === label);
}

function bucket(item: NeedsInputItem) {
  return item.kind === "computer_use_takeover" || item.riskLevel === "L3" ? 0 : item.kind === "approval" ? 1 : 2;
}

export async function aggregate(s: InboxSources) {
  const asks = await s.groups.listPendingAsksInbox();
  const groupOwners = new Map(s.workers.getActiveSessionAttributions().map(x => [x.sessionId, x]));
  const botOwners = new Map(s.bots.getActiveSessionAttributions().map(x => [x.sessionId, x.botId]));
  const items: NeedsInputItem[] = [];
  const runningSummary = { sessions: 0, taskbots: s.bots.runningThreadCount(), botgroups: s.workers.runningGroupCount(), total: 0 };

  function source(sessionId: string) {
    const session = s.sessions.getSessionById(sessionId);
    const group = groupOwners.get(sessionId);
    const chat = s.bots.findThreadBySessionId(sessionId);
    const botId = group?.botId ?? chat?.taskBotId ?? botOwners.get(sessionId);
    const domain: NeedsInputDomain = group || session?.internalOrigin === "botgroup" ? "botgroup"
      : botId || session?.internalOrigin === "taskbot" ? "taskbot" : "session";
    const name = group && s.groups.inboxGroup(group.groupId)?.name;
    return { domain, sourceTitle: clean(name || session?.displayName || session?.title || group?.botName || "会话"),
      target: { sessionId, botId, groupId: group?.groupId, threadId: chat?.threadId } };
  }

  // listPendingApprovals 内部先执行过期回收，不复制原始命令上下文或核验口令。
  const awaitingApproval = new Set<string>();
  for (const a of s.approvals.listPendingApprovals()) {
    awaitingApproval.add(a.sessionId);
    const takeover = a.requestMethod === "computer-use-human-input";
    const from = source(a.sessionId);
    // 旧版命令审批没有 riskLevel，仍走原命令审批接口；未知且无命令的请求回现场。
    const inline = !takeover && (a.riskLevel === "L1" || a.riskLevel === "L2" || (!a.riskLevel && !!a.command));
    items.push({ ...from, id: "approval:" + a.id, kind: takeover ? "computer_use_takeover" : "approval",
      target: { ...from.target, approvalId: a.id }, riskLevel: a.riskLevel,
      actionMode: inline ? "inline_action" : "jump_only",
      ...(inline && a.permissionMetadata?.allowedDecisions?.includes("always") && { inlinePayload: { allowAlways: true } }),
      title: clean(a.businessActionTitle || a.summary), summary: clean(a.targetSummary || a.command || a.reason, 240),
      createdAt: a.createdAt, expiresAt: a.expiresAt });
  }
  for (const session of s.sessions.activeSessions()) {
    const from = source(session.id);
    let waiting = false;
    for (const req of s.manager.listInputRequests(session.id)) {
      if (req.status !== "pending") continue;
      waiting = true;
      const q = req.questions[0];
      const options = q?.options.map(o => o.label) ?? [];
      const inline = req.questions.length === 1 && !q.isOther && !q.isSecret && !q.multiSelect
        && !req.transport?.endsWith("elicitation") && safeOptions(options);
      items.push({ ...from, id: "input:" + session.id + ":" + req.id, kind: "input_request",
        target: { ...from.target, requestId: req.id }, title: clean(q?.question || req.summary),
        summary: clean(req.summary, 240), createdAt: req.createdAt,
        actionMode: inline ? "inline_action" : "jump_only", ...(inline && { inlinePayload: { options, questionId: q.id } }) });
    }
    if (!waiting && !awaitingApproval.has(session.id) && from.domain === "session" && session.status !== "waiting-approval"
      && !isInternalManagedSession(session)) runningSummary.sessions++;
  }
  for (const { groupId, group, ask } of asks) {
    const options = ask.options ?? [];
    const review = ask.review;
    const next = review?.options.find(o => o.to);
    const handle = next && group.members.find(m => m.botId === next.to)?.handle;
    const preview = clean(next?.task ?? "", 240);
    const direct = review?.enabled && handle && preview && next?.optionId && options[next.optionIndex]
      && review.options.length === options.length && review.options.every((o,i) => o.optionIndex === i && o.optionId)
      && review.options.filter(o => o.to).length === 1 && !preview.includes("[已隐藏敏感信息]");
    const inline = options.length >= 2 && options.length <= 6 && safeOptions(options) && (!review || !!direct);
    items.push({ id: "botgroup_ask:" + groupId + ":" + ask.messageId, kind: "botgroup_ask", domain: "botgroup",
      target: { groupId, messageId: ask.messageId, seq: ask.seq, botId: ask.botId },
      title: clean(ask.question), sourceTitle: clean(group.name), createdAt: ask.createdAt,
      actionMode: inline ? "inline_action" : "jump_only",
      ...(inline && { inlinePayload: { options, ...(review && next && handle && { review: {
        workId: review.workId, revision: review.revision, directEnabled: true, optionId: next.optionId,
        options: review.options.map(({ optionIndex, optionId }) => ({ optionIndex, optionId })),
        nextTargetName: clean("@" + handle), nextTaskPreview: preview,
      } }) } }) });
  }
  runningSummary.total = runningSummary.sessions + runningSummary.taskbots + runningSummary.botgroups;
  const byDomain = { session: 0, taskbot: 0, botgroup: 0 };
  for (const item of items) byDomain[item.domain]++;
  items.sort((a,b) => bucket(a) - bucket(b) || Date.parse(a.createdAt) - Date.parse(b.createdAt)
    || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { items, byDomain, runningSummary, updatedAt: new Date().toISOString() };
}

export class NeedsInputAggregator {
  private revision = 0;
  private timer?: NodeJS.Timeout;
  private pending?: ReturnType<typeof aggregate>;
  private previous = new Set<string>();
  private lastCounts = "";
  private changed = new Set<string>();

  constructor(private sources: InboxSources, private publish: (payload: NeedsInputUpdatedPayload) => void) {}

  private read() {
    // 同一批跨端对账共享台账读取。失效后，旧请求不能清除新请求。
    if (!this.pending) {
      const job = aggregate(this.sources).finally(() => { if (this.pending === job) this.pending = undefined; });
      this.pending = job;
    }
    return this.pending;
  }

  async query(params: URLSearchParams): Promise<NeedsInputSummaryResponse | undefined> {
    const domain = params.get("domain");
    if (domain !== null && !["session", "taskbot", "botgroup"].includes(domain)) return;
    const n = Number(params.get("limit") ?? 50);
    const limit = Number.isInteger(n) && n > 0 ? Math.min(100, n) : 50;
    const revision = this.revision;
    const result = await this.read();
    const rows = domain ? result.items.filter(x => x.domain === domain) : result.items;
    return { ...result, ok: true, revision, totalPendingCount: rows.length,
      truncated: rows.length > limit, items: rows.slice(0, limit) };
  }

  notify(id?: string) {
    if (id && this.changed.size < 16) this.changed.add(id);
    this.pending = undefined;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      void this.flush().catch(error => console.warn("[needs-input] 汇总失败", error.name));
    }, 150);
    this.timer.unref();
  }

  private async flush() {
    const timer = this.timer;
    const { items, ...summary } = await this.read();
    if (timer !== this.timer) return;
    const ids = new Set(items.map(i => i.id));
    for (const id of ids) if (!this.previous.has(id) && this.changed.size < 16) this.changed.add(id);
    for (const id of this.previous) if (!ids.has(id) && this.changed.size < 16) this.changed.add(id);
    this.previous = ids;
    const changedIds = [...this.changed];
    this.changed.clear();
    const counts = JSON.stringify([summary.byDomain, summary.runningSummary]);
    if (!changedIds.length && counts === this.lastCounts) return;
    this.lastCounts = counts;
    this.publish({ ...summary, revision: ++this.revision, totalPendingCount: items.length, changedIds });
  }
}
