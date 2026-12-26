import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { sanitizeSessionError } from "../session-store.js";
import { ANTIGRAVITY_ACP_PROFILE } from "../acp/profiles/antigravity-profile.js";
import { isAssistantApiSession } from "../assistant-api-session-service.js";
import {
  collectHostHomesSync,
  expandDataDirsSync,
  isSensitiveReferencedFilePath,
} from "../botgroup/botgroup-referenced-file-path.js";
import type { CodexAppServerClient } from "../codex-app-server-client.js";
import {
  type CodexReplayImportProgress,
  type CodexSessionImportService,
  type ImportedSessionReplay,
  type ImportableThreadSummary,
  selectImportableThreadTitle,
} from "../codex-session-import.js";
import {
  buildGroupedImportCatalog,
  buildImportableThreadGroups,
  type ImportableThreadSourceDiagnostic,
} from "../importable-thread-groups.js";
import {
  latestPiTurnId,
  PI_RECOVERY_MAX_EVENTS,
  recoverPiPendingOutputs,
} from "../pi-agent-session-recovery.js";
import type { ServerMessage, SessionFinishedPayload } from "../protocol.js";
import type { StoredProviderConfig } from "../provider-config.js";
import { sessionTypeOf, type RemoteSession, type SessionProvider } from "../session.js";
import type { ResolvedSessionProvider } from "../session-provider-resolver.js";
import { isPathWithinAllowedRoots, normalizeWorkspacePath } from "../workspace-path.js";
import type { SessionManagerContext } from "./session-manager-context.js";
import { rebindReplayEvent } from "./session-payload-helpers.js";
import {
  applySessionProviderBinding,
  getProviderSessionId,
  hasContradictoryFinishedState,
  isActiveSessionStatus,
  normalizeLatestPrompt,
  nowIso,
  terminalStatusFromHistoryMessage,
  toIsoFromEpochSeconds,
} from "./session-runtime-config.js";

const PERSISTED_TERMINAL_STATUS_RECOVERY_EVENT_LIMIT = 1000;
const DEFAULT_IMPORT_SOURCE_TIMEOUT_MS = 5_000;

async function withSourceTimeout<T>(
  task: Promise<T>,
  timeoutMs: number,
  label: string,
): Promise<T> {
  const effectiveTimeout = Math.max(50, Math.floor(timeoutMs));
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      task,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`${label} 扫描超时（>${effectiveTimeout}ms）`));
        }, effectiveTimeout);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * 负责外部会话发现/导入、网关重启后的持久化会话恢复、Provider 绑定回填与终态收敛。
 */
export class SessionImportRestoreController {
  constructor(private readonly ctx: SessionManagerContext) {}

  private buildExistingSessionIndex(): {
    byProviderAndId: Map<string, RemoteSession>;
    byAnyId: Map<string, RemoteSession>;
  } {
    const byProviderAndId = new Map<string, RemoteSession>();
    const byAnyId = new Map<string, RemoteSession>();
    for (const session of this.ctx.sessionStore.listSessions()) {
      const provider = session.provider ?? "codex";
      const ids = [
        session.id,
        getProviderSessionId(session),
        ...(session.pastProviderSessionIds ?? []),
      ].filter((id): id is string => typeof id === "string" && id.trim().length > 0);
      for (const id of ids) {
        const key = `${provider}:${id}`;
        if (!byProviderAndId.has(key)) byProviderAndId.set(key, session);
        if (!byAnyId.has(id)) byAnyId.set(id, session);
      }
    }
    return { byProviderAndId, byAnyId };
  }

  private isWorkspaceAuthorized(workspacePath: string): boolean {
    const trimmed = workspacePath.trim();
    if (!trimmed) return false;
    try {
      const normalized = normalizeWorkspacePath(trimmed);
      return isPathWithinAllowedRoots(normalized, this.ctx.config.allowedFilesystemRoots);
    } catch {
      return false;
    }
  }

  private canImportedThreadResume(
    provider: ImportableThreadSummary["provider"],
    workspacePath: string,
  ): boolean {
    if (!workspacePath.trim()) return false;
    if (provider === "codex") return true;
    if (provider === "claude-code") {
      return !this.ctx.sessionProviderResolver || Boolean(this.resolveImportProvider("claude-code"));
    }
    if (provider === "antigravity") {
      return !this.ctx.sessionProviderResolver || Boolean(this.resolveImportProvider("antigravity"));
    }
    return false;
  }

  private async scanAllImportableThreads(options: { includeImported?: boolean } = {}): Promise<{
    threads: ImportableThreadSummary[];
    sourceDiagnostics: Partial<Record<SessionProvider, ImportableThreadSourceDiagnostic>>;
  }> {
    const includeImported = options.includeImported !== false;
    const timeoutMs = this.ctx.importSourceTimeoutMs ?? DEFAULT_IMPORT_SOURCE_TIMEOUT_MS;
    const { byProviderAndId, byAnyId } = this.buildExistingSessionIndex();
    const emptyFilter = new Set<string>();
    const sourceDiagnostics: Partial<Record<SessionProvider, ImportableThreadSourceDiagnostic>> = {};

    const runCodexSource = async (): Promise<{
      threads: ImportableThreadSummary[];
      partialError?: string;
    }> => {
      let codexThreads: ImportableThreadSummary[] = [];
      let localError: string | undefined;
      try {
        codexThreads = await this.ctx.importService.listLocalArchiveThreads(emptyFilter);
      } catch (error) {
        localError = error instanceof Error ? error.message : String(error);
        console.warn("[gateway] Codex local archive import unavailable:", localError);
      }

      let appServerError: string | undefined;
      try {
        const threads = await this.ctx.appServerClient.listThreads();
        const appServerThreads = await this.ctx.importService.listImportableThreads(
          threads,
          emptyFilter,
        );
        const mergedThreads = new Map(
          codexThreads.map((thread) => [thread.id, thread]),
        );
        for (const thread of appServerThreads) {
          const existingThread = mergedThreads.get(thread.id);
          mergedThreads.set(thread.id, {
            ...thread,
            title: selectImportableThreadTitle(
              thread.title,
              existingThread?.title,
            ),
            preview:
              thread.preview.trim()
              || existingThread?.preview
              || "",
            workspacePath:
              thread.workspacePath.trim()
              || existingThread?.workspacePath
              || "",
            createdAt:
              thread.createdAt
              || existingThread?.createdAt
              || new Date(0).toISOString(),
            updatedAt:
              thread.updatedAt
              || existingThread?.updatedAt
              || new Date(0).toISOString(),
            hasReplayableHistory:
              thread.hasReplayableHistory ||
              existingThread?.hasReplayableHistory === true,
          });
        }
        codexThreads = [...mergedThreads.values()];
      } catch (error) {
        appServerError = error instanceof Error ? error.message : String(error);
        console.warn("[gateway] Codex importable threads unavailable:", appServerError);
      }

      if (codexThreads.length === 0 && (localError || appServerError)) {
        throw new Error(appServerError || localError || "Codex 来源扫描失败");
      }
      return {
        threads: codexThreads,
        ...(appServerError ? { partialError: `Codex 在线列表降级：${appServerError}` } : {}),
      };
    };

    const timed = async <T>(
      provider: SessionProvider,
      label: string,
      fn: () => Promise<T>,
    ): Promise<{ value: T; durationMs: number }> => {
      const started = performance.now();
      try {
        const value = await withSourceTimeout(fn(), timeoutMs, label);
        const durationMs = Math.max(0, Math.round(performance.now() - started));
        sourceDiagnostics[provider] = { durationMs };
        return { value, durationMs };
      } catch (error) {
        const durationMs = Math.max(0, Math.round(performance.now() - started));
        const message = error instanceof Error ? error.message : String(error);
        sourceDiagnostics[provider] = { durationMs, error: message };
        console.warn(`[gateway] ${label} importable threads unavailable:`, message);
        throw error;
      }
    };

    const [codexSettled, claudeSettled, antigravitySettled] = await Promise.allSettled([
      timed("codex", "Codex", runCodexSource),
      timed("claude-code", "Claude Code", () =>
        this.ctx.claudeImportService.listImportableThreads(emptyFilter),
      ),
      timed("antigravity", "Antigravity CLI", () =>
        this.ctx.antigravityImportService.listImportableThreads(emptyFilter),
      ),
    ]);

    const rawThreads: ImportableThreadSummary[] = [];
    if (codexSettled.status === "fulfilled") {
      rawThreads.push(...codexSettled.value.value.threads);
      if (codexSettled.value.value.partialError && sourceDiagnostics.codex) {
        sourceDiagnostics.codex.error = codexSettled.value.value.partialError;
      }
    }
    if (claudeSettled.status === "fulfilled") {
      rawThreads.push(...claudeSettled.value.value);
    }
    if (antigravitySettled.status === "fulfilled") {
      rawThreads.push(...antigravitySettled.value.value);
    }

    const enriched = rawThreads
      .map((item) => {
        const threadId = typeof item.threadId === "string" && item.threadId.trim()
          ? item.threadId.trim()
          : item.id;
        const matched =
          byProviderAndId.get(`${item.provider}:${item.id}`)
          ?? byProviderAndId.get(`${item.provider}:${threadId}`)
          ?? byAnyId.get(item.id);
        const alreadyImported = Boolean(matched);
        return {
          ...item,
          threadId,
          alreadyImported,
          ...(matched ? { existingSessionId: matched.id } : {}),
          workspaceAuthorized: this.isWorkspaceAuthorized(item.workspacePath),
          canResume: this.canImportedThreadResume(item.provider, item.workspacePath),
        };
      })
      .filter((item) => includeImported || !item.alreadyImported)
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));

    return {
      threads: enriched,
      sourceDiagnostics,
    };
  }

  async listImportableThreads(
    options: { includeImported?: boolean } = {},
  ): Promise<ImportableThreadSummary[]> {
    const { threads } = await this.scanAllImportableThreads(options);
    return threads;
  }

  async listImportableThreadGroups(
    providers: readonly StoredProviderConfig[] = [],
    groupsOnly = false,
    options: { includeImported?: boolean } = {},
  ) {
    const buildCatalog = groupsOnly ? buildGroupedImportCatalog : buildImportableThreadGroups;
    const { threads, sourceDiagnostics } = await this.scanAllImportableThreads(options);
    return buildCatalog(threads, {
      providers,
      sourceDiagnostics,
    });
  }

  async restorePersistedSessions(): Promise<void> {
    this.backfillPersistedSessionProviderBindings();
    const restored = this.ctx.sessionStore.listSessions().filter(s => !s.pendingFirstTurn);
    // 在 resume 之前记住活动轮次，idle 先到也仍能补齐重启期间遗漏的回复。
    for (const session of restored) {
      this.ctx.sessionReconciliation.watch(session, true);
    }
    const needsCodexRestore = restored.some((session) =>
      (session.provider ?? "codex") === "codex" && !isAssistantApiSession(session)
        && !(session.handoffPending && !session.providerSessionId));
    const availableThreads = needsCodexRestore ? await this.ctx.appServerClient.listThreads() : [];
    const availableThreadIds = new Set(
      availableThreads.map((thread) => thread.id),
    );

    for (const session of restored) {
      // Gateway 重启后所有运行中的 ComputerUseSession 均已失效，启动即清扫残留的浏览器人工接管僵尸审批。
      for (const approval of this.ctx.approvalStore.listApprovalsBySession(session.id)) {
        if (approval.status !== "pending" || approval.requestMethod !== "computer-use-human-input") continue;
        const rejected = this.ctx.approvalStore.resolveApproval(
          approval.id,
          "rejected",
          "stale-session-not-waiting",
        );
        if (rejected) this.ctx.events.emitApprovalResolved(session.id, rejected, "rejected");
      }
      if (session.handoffPending && !session.providerSessionId) {
        // 首次输入前没有原生线程是正常状态，不能降级为只能回看。
        if (session.status !== "completed" || session.activeTurnId || !session.canResume || session.resumeStatus !== "resumable") {
          this.ctx.sessionStore.updateSession(session.id, (current) => ({
            ...current,
            status: "completed",
            activeTurnId: undefined,
            canResume: true,
            resumeStatus: "resumable",
          }));
        }
        continue;
      }
      if (isAssistantApiSession(session)) {
        this.ctx.assistantApi.restore(session);
        continue;
      }
      if (this.ctx.runtimeAdapters.restore(session)) {
        continue;
      }
      const providerSessionId = getProviderSessionId(session);
      this.ctx.threadToSessionId.set(providerSessionId, session.id);
      for (const pastProviderSessionId of session.pastProviderSessionIds ?? []) {
        this.ctx.threadToSessionId.set(pastProviderSessionId, session.id);
      }

      if (
        session.provider === "claude-code" &&
        (session.status === "starting" ||
          session.status === "running" ||
          session.status === "waiting-approval")
      ) {
        const recoveredSession = this.ctx.sessionStore.updateSession(
          session.id,
          (existingSession) => ({
            ...existingSession,
            status: "failed",
            ...sanitizeSessionError("Gateway 重启导致运行中的 Claude Code 会话中断", "gateway_restart"),
            activeTurnId: undefined,
            canResume: true,
            resumeStatus: "resumable",
            finishedAt: existingSession.finishedAt ?? nowIso(),
            lastTurnFinishedAt: existingSession.lastTurnFinishedAt ?? nowIso(),
            lastUpdatedAt: nowIso(),
          }),
        );
        if (recoveredSession) {
          this.ctx.events.emitSessionStatus(recoveredSession);
        }
        continue;
      }

      if (session.provider === "claude-code") {
        // 已导入且具备有效 workspacePath 与 providerSessionId 的 Claude 会话重启后保持可续聊，不再强退 history-only。
        const canResume = Boolean(session.workspacePath?.trim()) && Boolean(getProviderSessionId(session));
        this.ctx.sessionStore.updateSession(session.id, (existingSession) => ({
          ...existingSession,
          canResume,
          resumeStatus: canResume ? "resumable" : "history-only",
        }));
        continue;
      }

      if (session.provider === "pi-agent") {
        const wasActive = isActiveSessionStatus(session.status);
        // 进程重启后 SDK 的权限等待者已消失，旧审批必须同步失效。
        for (const approval of this.ctx.approvalStore.listApprovalsBySession(session.id)) {
          if (approval.status !== "pending") continue;
          const rejected = this.ctx.approvalStore.resolveApproval(approval.id, "rejected", "Gateway 已重启，授权请求已失效");
          if (rejected) this.ctx.events.emitApprovalResolved(session.id, rejected, "rejected");
        }
        const canResume = await this.ctx.piAgentClient?.canResume(
          session.id,
          session.providerSessionId,
          session.providerConfigId ?? "",
          session.workspacePath,
        ) ?? false;
        const recent = wasActive ? this.ctx.historyStore.listRecentEntries(session.id, PI_RECOVERY_MAX_EVENTS) : [];
        const turnId = session.activeTurnId ?? latestPiTurnId(recent) ?? randomUUID();
        if (wasActive) {
          for (const output of recoverPiPendingOutputs(recent, turnId)) {
            this.ctx.events.emitSessionOutput({ sessionId: session.id, stream: "event", ...output });
          }
        }
        const restored = this.ctx.sessionStore.updateSession(session.id, (current) => ({
          ...current,
          status: wasActive ? "failed" : current.status,
          activeTurnId: undefined,
          canResume,
          resumeStatus: canResume ? "resumable" : "history-only",
          ...(wasActive
            ? { finishedAt: nowIso(), lastTurnFinishedAt: nowIso(), lastUpdatedAt: nowIso(), lastCompletedTurnId: turnId }
            : {}),
        }));
        if (wasActive && restored) {
          this.ctx.completePiTurn(session, turnId, "failed");
          this.ctx.events.emitSessionStatus(restored);
          this.ctx.events.emitSessionFinished(restored, null);
        }
        continue;
      }

      if (this.ctx.isRemoteDeepSeekSession(session)) {
        const wasActive = isActiveSessionStatus(session.status);
        const recoveredTerminalStatus = this.resolvePersistedTerminalStatus(session);
        const nextStatus = wasActive
          ? "failed"
          : recoveredTerminalStatus ?? session.status;
        const canResume = Boolean(session.providerSessionId?.trim());
        const restoredSession = this.ctx.sessionStore.updateSession(
          session.id,
          (existingSession) => ({
            ...existingSession,
            status: nextStatus,
            activeTurnId:
              wasActive || recoveredTerminalStatus
                ? undefined
                : existingSession.activeTurnId,
            canResume,
            resumeStatus: canResume ? "resumable" : "history-only",
            finishedAt: wasActive
              ? existingSession.finishedAt ?? nowIso()
              : existingSession.finishedAt,
            lastTurnFinishedAt: wasActive
              ? existingSession.lastTurnFinishedAt ?? nowIso()
              : existingSession.lastTurnFinishedAt,
            lastUpdatedAt: nowIso(),
          }),
        );
        if (
          restoredSession
          && (
            wasActive
            || recoveredTerminalStatus !== undefined
            || restoredSession.canResume !== session.canResume
            || restoredSession.resumeStatus !== session.resumeStatus
          )
        ) {
          this.ctx.events.emitSessionStatus(restoredSession);
        }
        // 远程 Harness 不存在 Codex thread，不能继续走 app-server resume。
        // 只保留 providerSessionId，下一轮由 Harness session.create 复用它。
        continue;
      }

      const recoveredTerminalStatus = this.resolvePersistedTerminalStatus(session);
      const restoredSession = this.ctx.sessionStore.updateSession(
        session.id,
        (existingSession) => ({
          ...existingSession,
          providerSessionId,
          status: recoveredTerminalStatus ?? existingSession.status,
          activeTurnId: recoveredTerminalStatus
            ? undefined
            : existingSession.activeTurnId,
          canResume: availableThreadIds.has(providerSessionId),
          resumeStatus: availableThreadIds.has(providerSessionId)
            ? "resumable"
            : "history-only",
        }),
      );
      if (recoveredTerminalStatus && restoredSession) {
        this.ctx.events.emitSessionStatus(restoredSession);
      }
    }

    // 网关重启后，当前仍在运行或卡在审批中的 thread 需要重新挂回 app-server 连接，
    // 否则 App 只能看到历史状态，无法继续收到后续事件。
    for (const session of this.ctx.sessionStore.listSessions()) {
      if (this.ctx.runtimeAdapters.isManaged(session.provider)) continue;
      const providerSessionId = getProviderSessionId(session);
      if (!availableThreadIds.has(providerSessionId)) {
        continue;
      }

      if (
        session.status !== "running" &&
        session.status !== "waiting-approval" &&
        session.status !== "starting"
      ) {
        continue;
      }

      try {
        if (sessionTypeOf(session) === "assistant") {
          await this.ctx.assistantSessionRuntime.ensureWorkspace(
            session.id,
            { existingSession: true, persistedWorkspacePath: session.assistantWorkspacePath },
          );
        }
        const executionContext = await this.ctx.resolveCodexExecutionContext({
          providerConfig: session.providerConfigId ? this.ctx.sessionProviderResolver?.resolveBound(session.providerConfigId).config : undefined,
          sessionType: sessionTypeOf(session),
          providerConfigId: session.providerConfigId,
          sessionId: session.id,
          workspacePath: session.workspacePath,
          permissionMode: session.permissionMode,
          prompt: session.latestPrompt ?? session.prompt,
          forceRefresh: sessionTypeOf(session) === "assistant",
          scheduleToolsEnabled: session.scheduleToolsEnabled,
        });
        await this.ctx.appServerClient.resumeThread(providerSessionId, {
          providerConfigId: session.providerConfigId,
          ...(session.codexAccountId ? { codexAccountId: session.codexAccountId } : {}),
          cwd: executionContext.workspacePath,
          ...executionContext.threadPermissionOptions,
          model: session.modelOverride,
          modelProvider: session.modelProvider,
          serviceTier: session.serviceTier,
        });
      } catch {
        // 不把恢复异常当成执行失败；后台以原生轮次重试对账。
        console.warn("[session-reconciliation]", JSON.stringify({ event: "startup_resume_deferred", sessionId: session.id }));
      }
    }
  }

  private async authorizeImportedWorkspaceIfRequested(
    workspacePath: string,
    authorizeWorkspace?: boolean,
  ): Promise<void> {
    if (!authorizeWorkspace) return;
    const trimmed = workspacePath.trim();
    if (!trimmed) return;
    const normalized = normalizeWorkspacePath(trimmed);
    if (isPathWithinAllowedRoots(normalized, this.ctx.config.allowedFilesystemRoots)) {
      return;
    }
    const stats = await fs.stat(normalized).catch(() => undefined);
    if (!stats?.isDirectory()) {
      throw new Error("目标工作区目录不存在，无法自动授权");
    }
    const realWorkspace = await fs.realpath(normalized).catch(() => normalized);
    const homes = collectHostHomesSync();
    const expandedHomes = new Set<string>();
    for (const home of homes) {
      const normalizedHome = normalizeWorkspacePath(home);
      expandedHomes.add(normalizedHome);
      const realHome = await fs.realpath(normalizedHome).catch(() => undefined);
      if (realHome) expandedHomes.add(normalizeWorkspacePath(realHome));
    }
    const isFilesystemRoot =
      normalized === path.parse(normalized).root
      || realWorkspace === path.parse(realWorkspace).root;
    const isHostHomeDir =
      expandedHomes.has(normalized)
      || expandedHomes.has(normalizeWorkspacePath(realWorkspace));
    if (isFilesystemRoot || isHostHomeDir) {
      throw new Error("目标工作区为系统根目录或用户家目录，禁止自动授权");
    }
    const dataDirs = expandDataDirsSync(this.ctx.config.dataDir);
    if (
      isSensitiveReferencedFilePath(normalized, homes, false, [], dataDirs)
      || isSensitiveReferencedFilePath(realWorkspace, homes, false, [], dataDirs)
    ) {
      throw new Error("目标工作区属于系统敏感目录，禁止自动授权");
    }
    if (!this.ctx.authorizeWorkspacePath) {
      throw new Error("当前 Gateway 未开启工作区自动授权能力");
    }
    await this.ctx.authorizeWorkspacePath(realWorkspace);
  }

  async importSession(input: {
    threadId: string;
    title?: string;
    provider?: RemoteSession["provider"];
    accountId?: string;
    authorizeWorkspace?: boolean;
    onProgress?: (
      progress: CodexReplayImportProgress,
    ) => Promise<void> | void;
  }): Promise<RemoteSession | undefined> {
    if (this.ctx.runtimeAdapters.supportsExternalSessionImport(input.provider) === false) {
      const displayName = this.ctx.runtimeAdapters.getManaged(input.provider)?.displayName ?? "当前 Provider";
      throw new Error(`${displayName} 暂不支持导入终端会话`);
    }
    const existing =
      this.ctx.findSessionByProviderSessionId(input.threadId) ??
      this.ctx.getSessionById(input.threadId);
    if (existing) {
      await this.authorizeImportedWorkspaceIfRequested(existing.workspacePath, input.authorizeWorkspace);
      return existing;
    }

    if (input.provider === "claude-code") {
      const replay = await this.ctx.claudeImportService.loadReplayBySessionId(
        input.threadId,
      );
      if (!replay) {
        return undefined;
      }

      const rawWorkspace = replay.workspacePath.trim();
      const workspacePath = rawWorkspace ? normalizeWorkspacePath(rawWorkspace) : "";
      await this.authorizeImportedWorkspaceIfRequested(workspacePath, input.authorizeWorkspace);

      const sessionId = randomUUID();
      const importedProvider = this.resolveImportProvider("claude-code");
      const hasProviderBinding = !this.ctx.sessionProviderResolver || Boolean(importedProvider);
      const canResume = workspacePath.length > 0 && hasProviderBinding;
      const session: RemoteSession = {
        id: sessionId,
        provider: "claude-code",
        providerSessionId: input.threadId,
        ...(importedProvider
          ? {
              providerConfigId: importedProvider.config.id,
              providerDisplayName: importedProvider.displayName,
            }
          : {}),
        title: input.title?.trim() || replay.title,
        latestPrompt: normalizeLatestPrompt(
          replay.latestPrompt ?? replay.prompt,
        ),
        workspacePath,
        status: "completed",
        canResume,
        resumeStatus: canResume ? "resumable" : "history-only",
        command: this.ctx.config.claudeCommand,
        args: ["history/import"],
        prompt: replay.prompt,
        modelLabel: replay.modelLabel,
        modelProvider: replay.modelProvider,
        createdAt: replay.createdAt,
        lastUpdatedAt: replay.updatedAt,
        startedAt: replay.createdAt,
        finishedAt: replay.updatedAt,
        lastTurnFinishedAt: replay.updatedAt,
      };

      this.ctx.threadToSessionId.set(input.threadId, session.id);
      this.ctx.sessionStore.saveSession(session);
      this.appendImportedReplayEvents(session, replay.events);

      return session;
    }

    if (input.provider === "antigravity") {
      const replay = await this.ctx.antigravityImportService.loadReplayByConversationId(
        input.threadId,
        { accountId: input.accountId },
      );
      if (!replay) {
        return undefined;
      }

      const sessionId = randomUUID();
      const rawWorkspace = replay.workspacePath.trim();
      const workspacePath = rawWorkspace ? normalizeWorkspacePath(rawWorkspace) : "";
      await this.authorizeImportedWorkspaceIfRequested(workspacePath, input.authorizeWorkspace);

      const importedProvider = this.resolveImportProvider("antigravity");
      const hasProviderBinding = !this.ctx.sessionProviderResolver || Boolean(importedProvider);
      const canResume = workspacePath.length > 0 && hasProviderBinding;
      const resolvedAccountId = input.accountId?.trim() || replay.accountId || "default";
      const session: RemoteSession = {
        id: sessionId,
        provider: "antigravity",
        providerSessionId: input.threadId,
        ...(importedProvider
          ? {
              providerConfigId: importedProvider.config.id,
              providerDisplayName: importedProvider.displayName,
            }
          : {}),
        antigravityAccountId: resolvedAccountId,
        title: input.title?.trim() || replay.title,
        latestPrompt: normalizeLatestPrompt(
          replay.latestPrompt ?? replay.prompt,
        ),
        workspacePath,
        status: "completed",
        canResume,
        resumeStatus: canResume ? "resumable" : "history-only",
        command: ANTIGRAVITY_ACP_PROFILE.defaultCommand,
        args: canResume
          ? ["history/import", "history/replay", ...ANTIGRAVITY_ACP_PROFILE.defaultArgs]
          : ["history/import"],
        prompt: replay.prompt,
        modelLabel: replay.modelLabel,
        modelProvider: replay.modelProvider ?? ANTIGRAVITY_ACP_PROFILE.modelProvider,
        createdAt: replay.createdAt,
        lastUpdatedAt: replay.updatedAt,
        startedAt: replay.createdAt,
        finishedAt: replay.updatedAt,
        lastTurnFinishedAt: replay.updatedAt,
      };

      this.ctx.threadToSessionId.set(input.threadId, session.id);
      this.ctx.sessionStore.saveSession(session);
      this.appendImportedReplayEvents(session, replay.events);
      await this.ctx.historyStore.flush(session.id);

      return session;
    }

    const sessionId = randomUUID();
    let replay: ImportedSessionReplay | undefined;
    let streamedReplay = false;
    try {
      const streamReplayByThreadId = (
        this.ctx.importService as CodexSessionImportService & {
          streamReplayByThreadId?: CodexSessionImportService["streamReplayByThreadId"];
        }
      ).streamReplayByThreadId;
      if (typeof streamReplayByThreadId === "function") {
        streamedReplay = true;
        replay = await streamReplayByThreadId.call(
          this.ctx.importService,
          input.threadId,
          {
            onProgress: input.onProgress,
            onBatch: async (events) => {
              for (const event of events) {
                this.ctx.historyStore.append(
                  sessionId,
                  rebindReplayEvent(event, sessionId),
                );
              }
              // 进度只在本批事件进入持久化队列后推进，避免 UI 先显示完成。
              await this.ctx.historyStore.flush(sessionId);
            },
          },
        );
      } else {
        replay = await this.ctx.importService.loadReplayByThreadId(input.threadId);
      }
    } catch (error) {
      await this.ctx.historyStore.flush(sessionId).catch(() => undefined);
      this.ctx.historyStore.delete(sessionId);
      throw error;
    }
    let thread:
      | {
          id: string;
          preview?: string;
          cwd?: string;
          createdAt?: number;
          updatedAt?: number;
        }
      | undefined;
    try {
      const availableThreads = await this.ctx.appServerClient.listThreads();
      thread = availableThreads.find((item) => item.id === input.threadId);
    } catch {
      // 本地 Codex 历史导入不应依赖 app-server 当前在线；继续时会再尝试原生恢复。
    }

    if (!thread && !replay) {
      this.ctx.historyStore.delete(sessionId);
      return undefined;
    }

    const createdAt =
      replay?.createdAt ?? toIsoFromEpochSeconds(thread?.createdAt);
    const updatedAt =
      replay?.updatedAt ?? toIsoFromEpochSeconds(thread?.updatedAt);
    const metadata =
      replay ??
      (await this.ctx.importService.loadMetadataByThreadId(input.threadId));
    const runtime = this.ctx.appServerClient as CodexAppServerClient & {
      resolveThreadProviderId?: (threadId: string) => Promise<string | undefined>;
    };
    const importedProviderId = await runtime.resolveThreadProviderId?.(input.threadId);
    let importedProvider: ResolvedSessionProvider | undefined;
    try {
      importedProvider = importedProviderId
        ? this.ctx.sessionProviderResolver?.resolveBound(importedProviderId)
        : undefined;
    } catch {
      /* 停用配置的归档仍可导入回看，但不能改绑到其他服务。 */
    }
    const unresolvedArchive = Boolean(runtime.resolveThreadProviderId && !importedProvider);
    const memoryMode = await this.ctx.resolveDefaultSessionMemoryMode(importedProviderId);
    const codexWorkspacePath = normalizeWorkspacePath(
      replay?.workspacePath || String(thread?.cwd ?? ""),
    );
    try {
      await this.authorizeImportedWorkspaceIfRequested(codexWorkspacePath, input.authorizeWorkspace);
    } catch (error) {
      await this.ctx.historyStore.flush(sessionId).catch(() => undefined);
      this.ctx.historyStore.delete(sessionId);
      throw error;
    }
    const session: RemoteSession = {
      id: sessionId,
      provider: "codex",
      providerSessionId: input.threadId,
      providerConfigId: importedProviderId,
      providerDisplayName: importedProvider?.displayName,
      title:
        input.title?.trim() ||
        replay?.title ||
        String(thread?.preview ?? "已导入会话"),
      latestPrompt: normalizeLatestPrompt(
        replay?.latestPrompt ?? replay?.prompt ?? String(thread?.preview ?? ""),
      ),
      workspacePath: codexWorkspacePath,
      status: "completed",
      canResume: !unresolvedArchive && Boolean(thread || replay?.workspacePath),
      resumeStatus: !unresolvedArchive && (thread || replay?.workspacePath) ? "resumable" : "history-only",
      command: `${this.ctx.config.codexCommandDisplay} app-server`,
      args: thread
        ? ["thread/import", "history/replay"]
        : ["history/import", "history/replay"],
      prompt: replay?.prompt || String(thread?.preview ?? "已导入会话"),
      modelLabel: metadata?.modelLabel,
      modelProvider: metadata?.modelProvider,
      memoryMode,
      createdAt,
      lastUpdatedAt: updatedAt,
      startedAt: createdAt,
      finishedAt: updatedAt,
      lastTurnFinishedAt: updatedAt,
    };

    if (replay && streamedReplay) {
      const finishedPayload: SessionFinishedPayload = {
        sessionId: session.id,
        status: "completed",
        exitCode: 0,
        session,
      };
      this.ctx.historyStore.append(session.id, {
        type: "session-finished",
        sessionId: session.id,
        timestamp: replay.updatedAt,
        payload: finishedPayload,
      });
      await this.ctx.historyStore.flush(session.id);
    }

    this.ctx.threadToSessionId.set(input.threadId, session.id);
    this.ctx.sessionStore.saveSession(session);
    if (!unresolvedArchive) await this.ctx.applyMemoryModeBestEffort(input.threadId, memoryMode);
    if (replay) {
      this.ctx.externalSync.saveImportedReplayCursor(input.threadId, replay);
    }

    if (replay && !streamedReplay) {
      for (const event of replay.events) {
        if (event.type === "session-finished") {
          const payload = {
            ...event.payload,
            session,
          };
          const reboundEvent = rebindReplayEvent(event, session.id);
          this.ctx.historyStore.append(session.id, {
            ...reboundEvent,
            payload: {
              ...payload,
              session,
              sessionId: session.id,
            },
          } as ServerMessage);
          continue;
        }

        this.ctx.historyStore.append(
          session.id,
          rebindReplayEvent(event, session.id),
        );
      }
      await this.ctx.historyStore.flush(session.id);
    }

    return session;
  }

  private resolveImportProvider(
    provider: NonNullable<RemoteSession["provider"]>,
  ): ResolvedSessionProvider | undefined {
    try {
      return this.ctx.sessionProviderResolver?.resolveForStart({ provider });
    } catch {
      return undefined;
    }
  }

  private appendImportedReplayEvents(
    session: RemoteSession,
    events: readonly ServerMessage[],
  ): void {
    for (const event of events) {
      if (event.type === "session-finished") {
        const reboundEvent = rebindReplayEvent(event, session.id);
        this.ctx.historyStore.append(session.id, {
          ...reboundEvent,
          payload: {
            ...(reboundEvent.payload as unknown as Record<string, unknown>),
            session,
          },
        } as ServerMessage);
        continue;
      }

      this.ctx.historyStore.append(
        session.id,
        rebindReplayEvent(event, session.id),
      );
    }
  }

  private resolvePersistedTerminalStatus(
    session: RemoteSession,
  ): RemoteSession["status"] | undefined {
    if (!hasContradictoryFinishedState(session)) {
      return undefined;
    }

    const recentEntries = this.ctx.historyStore.listRecentEntries(
      session.id,
      PERSISTED_TERMINAL_STATUS_RECOVERY_EVENT_LIMIT,
    );
    for (let index = recentEntries.length - 1; index >= 0; index -= 1) {
      const status = terminalStatusFromHistoryMessage(
        recentEntries[index]!.message,
      );
      if (status) {
        return status;
      }
    }

    // 旧数据可能没有终态事件；非零退出码明确按失败处理，其余按已完成收敛。
    return typeof session.exitCode === "number" && session.exitCode !== 0
      ? "failed"
      : "completed";
  }

  private backfillPersistedSessionProviderBindings(): void {
    const resolver = this.ctx.sessionProviderResolver;
    if (!resolver) {
      return;
    }

    const fallbackByProvider = new Map<
      NonNullable<RemoteSession["provider"]>,
      ResolvedSessionProvider | null
    >();
    const resolveFallback = (
      provider: NonNullable<RemoteSession["provider"]>,
    ): ResolvedSessionProvider | undefined => {
      if (fallbackByProvider.has(provider)) {
        return fallbackByProvider.get(provider) ?? undefined;
      }
      try {
        const resolved = resolver.resolveForExistingSession({ provider });
        fallbackByProvider.set(provider, resolved);
        return resolved;
      } catch {
        fallbackByProvider.set(provider, null);
        return undefined;
      }
    };

    const updated = this.ctx.sessionStore.updateSessions((session) => {
      if (session.pendingFirstTurn) return undefined;
      const expectedProvider = session.provider ?? "codex";
      const providerConfigId = session.providerConfigId?.trim();
      let resolved: ResolvedSessionProvider | undefined;

      if (providerConfigId) {
        try {
          resolved = resolver.resolveBound(providerConfigId);
        } catch {
          // 孤儿绑定也要原样保留；更换 Provider 必须由用户明确选择。
          return undefined;
        }
      } else {
        if (this.ctx.runtimeAdapters.requiresProviderConfigBinding(expectedProvider)) return undefined;
        if (session.canResume === false && session.args.includes("history/import")) return undefined;
        resolved = resolveFallback(expectedProvider);
      }

      if (!resolved || resolved.sessionProvider !== expectedProvider) {
        return undefined;
      }
      const nextSession = applySessionProviderBinding(session, resolved, false);
      return nextSession === session ? undefined : nextSession;
    });

    if (updated.length > 0) {
      console.info(
        `[gateway] 已补全 ${updated.length} 个历史会话的 Provider 绑定`,
      );
    }
  }
}
