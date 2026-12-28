import type { ComputerUseSnapshot } from "./computer-use/computer-use-session.js";
import { providerCapabilitiesForSessionProvider } from "./provider-capabilities.js";
import type { RemoteSession } from "./session.js";

function withMidTurnInputMode(session: RemoteSession): RemoteSession {
  const mode = providerCapabilitiesForSessionProvider(session.provider ?? "codex").actions.midTurnInputMode;
  if (session.midTurnInputMode === mode) return session;
  if (!mode) {
    const { midTurnInputMode: _unused, ...rest } = session;
    return rest;
  }
  return { ...session, midTurnInputMode: mode };
}

const MAX_SESSION_ERROR_SUMMARY_CHARS = 160;
const KNOWN_SESSION_ERROR_CODES = [
  "codex_provider_port_in_use",
  "codex_provider_runtime_busy",
  "codex_provider_runtime_changing",
  "codex_provider_process_stop_timeout",
  "session_steer_unavailable",
  "gateway_restart",
] as const;

function inferSessionErrorCode(rawMessage: string): string | undefined {
  const lower = rawMessage.toLowerCase();
  if (!lower) return undefined;
  if (lower.includes("429") || lower.includes("rate limit") || lower.includes("rate_limit") || lower.includes("too many requests") || lower.includes("quota")) {
    return "rate_limit";
  }
  if (lower.includes("timeout") || lower.includes("timed out") || lower.includes("etimedout") || lower.includes("超时")) {
    return "timeout";
  }
  if (lower.includes("401") || lower.includes("403") || lower.includes("unauthorized") || lower.includes("forbidden") || lower.includes("invalid api key") || lower.includes("authentication")) {
    return "auth_failed";
  }
  if (lower.includes("econnrefused") || lower.includes("econnreset") || lower.includes("enotfound") || lower.includes("fetch failed") || lower.includes("socket hang up") || lower.includes("network")) {
    return "network_error";
  }
  if (lower.includes("context length") || lower.includes("context_length") || lower.includes("maximum context") || lower.includes("token limit")) {
    return "context_length_exceeded";
  }
  if (lower.includes("restart") || lower.includes("重启")) {
    return "gateway_restart";
  }
  return undefined;
}

/** 提取安全的失败态错误码与脱敏摘要（剥离 URL/Token 并限制 ≤160 字符）。 */
export function sanitizeSessionError(
  error: unknown,
  fallbackCode?: string,
): {
  errorCode?: string;
  errorSummary?: string;
} {
  const rawMessage = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  const rawCode =
    typeof (error as { code?: unknown } | undefined)?.code === "string"
      ? String((error as { code?: string }).code).trim()
      : "";
  const matchedKnown = KNOWN_SESSION_ERROR_CODES.find((code) => rawMessage.includes(code));
  const sanitizedFallback = fallbackCode && /^[a-zA-Z0-9_.:-]{1,64}$/.test(fallbackCode.trim())
    ? fallbackCode.trim()
    : undefined;
  const errorCode =
    matchedKnown
    || (/^[a-zA-Z0-9_.:-]{1,64}$/.test(rawCode) ? rawCode : undefined)
    || inferSessionErrorCode(rawMessage)
    || sanitizedFallback;
  const cleaned = rawMessage
    .replace(/https?:\/\/\S+/gi, "[url]")
    .replace(/\b(?:sk|npm|ghp)_[A-Za-z0-9_-]{8,}\b/g, "[redacted]")
    .replace(/\bBearer\s+\S+/gi, "Bearer [redacted]")
    .replace(/\s+/g, " ")
    .trim();
  const errorSummary = cleaned
    ? (cleaned.length > MAX_SESSION_ERROR_SUMMARY_CHARS
        ? `${cleaned.slice(0, MAX_SESSION_ERROR_SUMMARY_CHARS - 1)}…`
        : cleaned)
    : undefined;
  return {
    ...(errorCode ? { errorCode } : {}),
    ...(errorSummary ? { errorSummary } : {}),
  };
}

export class SessionStore {
  // 运行时可读写启动中的快照，列表和持久化在首轮确认前仍只看到原草稿。
  private readonly staged = new Map<string, RemoteSession>();

  committedSession(id: string) { return this.sessions.get(id); }

  isStaging(id: string) { return this.staged.has(id); }

  stageDraft(draft: RemoteSession) {
    this.staged.set(draft.id, withMidTurnInputMode(draft));
    return (commit: boolean) => {
      const current = this.staged.get(draft.id);
      this.staged.delete(draft.id);
      if (commit && current) this.saveSession(current);
    };
  }

  // 只索引暂存会话，查重和巡检无需遍历历史会话。
  private readonly drafts = new Map<string, RemoteSession>();

  listDrafts() { return Array.from(this.drafts.values()); }

  private readonly active = new Map<string, RemoteSession>();
  activeSessions() { return this.active.values(); }

  private setSession(id: string, session: RemoteSession) {
    const normalized = withMidTurnInputMode(session);
    this.sessions.set(id, normalized);
    if (!normalized.pendingFirstTurn && ["starting", "running", "waiting-approval"].includes(normalized.status)) {
      this.active.set(id, normalized);
    } else this.active.delete(id);
    if (normalized.pendingFirstTurn) this.drafts.set(id, normalized);
    else this.drafts.delete(id);
  }

  private readonly sessions = new Map<string, RemoteSession>();

  constructor(
    seedSessions: RemoteSession[],
    private readonly onChange?: (sessions: RemoteSession[]) => void,
  ) {
    for (const session of seedSessions) {
      // Computer Use 的租约不持久化，重启后状态一律收敛为失败。
      this.setSession(session.id, session.computerUse ? { ...session, computerUseSessionId: undefined, computerUse: {
        ...session.computerUse, status: ["completed", "failed", "expired", "stopped"].includes(session.computerUse.status)
          ? session.computerUse.status : "failed", control: "none", sensitiveInput: false,
      } } : session);
    }
  }

  listSessions(): RemoteSession[] {
    return Array.from(this.sessions.values());
  }

  getSessionById(sessionId: string): RemoteSession | undefined {
    return this.staged.get(sessionId) ?? this.sessions.get(sessionId);
  }

  saveSession(session: RemoteSession): RemoteSession {
    const normalized = withMidTurnInputMode(session);
    if (this.staged.has(normalized.id)) { this.staged.set(normalized.id, normalized); return normalized; }
    this.setSession(normalized.id, normalized);
    this.notifyChange();
    return normalized;
  }

  updateSession(sessionId: string, updater: (existingSession: RemoteSession) => RemoteSession): RemoteSession | undefined {
    const existingSession = this.getSessionById(sessionId);

    if (!existingSession) {
      return undefined;
    }

    const nextSession = withMidTurnInputMode(updater(existingSession));
    if (this.staged.has(sessionId)) { this.staged.set(sessionId, nextSession); return nextSession; }
    this.setSession(sessionId, nextSession);
    this.notifyChange();
    return nextSession;
  }

  /**
   * 对一批会话执行内存更新，并把最终快照一次性交给持久化层。
   * 返回 undefined 表示当前会话无需修改，可避免启动迁移产生无效写入。
   */
  updateSessions(
    updater: (existingSession: RemoteSession) => RemoteSession | undefined,
  ): RemoteSession[] {
    const updatedSessions: RemoteSession[] = [];
    for (const [sessionId, existingSession] of this.sessions) {
      const nextSession = updater(existingSession);
      if (!nextSession || nextSession === existingSession) {
        continue;
      }
      this.setSession(sessionId, nextSession);
      updatedSessions.push(nextSession);
    }
    if (updatedSessions.length > 0) {
      this.notifyChange();
    }
    return updatedSessions;
  }

  deleteSession(sessionId: string): boolean {
    const deleted = this.sessions.delete(sessionId);
    if (deleted) {
      this.active.delete(sessionId);
      this.drafts.delete(sessionId);
      this.notifyChange();
    }
    return deleted;
  }

  /** 冷归档成功后从内存索引移除仍满足归档条件的会话（二次复核，防误删并发恢复会话）。 */
  removeArchivedSessions(
    archivedIds: ReadonlySet<string>,
    isStillEligible?: (session: RemoteSession) => boolean,
  ): number {
    let removed = 0;
    for (const id of archivedIds) {
      if (this.staged.has(id)) continue;
      const existing = this.sessions.get(id);
      if (!existing) continue;
      if (isStillEligible && !isStillEligible(existing)) continue;
      if (this.sessions.delete(id)) {
        this.active.delete(id);
        this.drafts.delete(id);
        removed += 1;
      }
    }
    return removed;
  }

  updateComputerUseSnapshot(sessionId: string, snapshot: ComputerUseSnapshot): void {
    if (snapshot.gatewaySessionId !== sessionId) return;
    // 显式逐字段投影，禁止调用方夹带 leaseId、键盘事件或截图进入持久化层。
    this.updateSession(sessionId, session => {
      const terminal = ["completed", "failed", "expired", "stopped"].includes(snapshot.status);
      if (session.computerUseSessionId && session.computerUseSessionId !== snapshot.sessionId) return session;
      return { ...session, computerUseSessionId: terminal ? undefined : snapshot.sessionId, computerUse: {
        sessionId: snapshot.sessionId, gatewaySessionId: sessionId, status: snapshot.status,
        control: snapshot.control, expiresAt: snapshot.expiresAt, sensitiveInput: snapshot.sensitiveInput,
        ...(snapshot.reason ? { reason: snapshot.reason } : {}),
        ...(snapshot.summary ? { summary: snapshot.summary } : {}),
      } };
    });
  }

  private notifyChange(): void {
    this.onChange?.(this.listSessions());
  }
}
