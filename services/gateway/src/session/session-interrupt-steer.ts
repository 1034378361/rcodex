import { sanitizeSessionError } from "../session-store.js";
import { appendAttachmentPrompt } from "../attachment.js";
import { isAssistantApiSession } from "../assistant-api-session-service.js";
import { prependQuoteContextToPrompt, type MessageQuoteRef } from "../message-quote.js";
import { providerCapabilitiesForSessionProvider } from "../provider-capabilities.js";
import {
  appendGatewayMemory,
  gatewayMemoryReference,
  memoryTurnContext,
  prepareGatewayMemory,
} from "../gateway-memory-runtime.js";
import {
  sessionTypeOf,
  type RemoteSession,
  type SessionAttachment,
} from "../session.js";
import {
  appendWorkspaceFileReferencePrompt,
  type WorkspaceFileReference,
} from "../workspace-file.js";
import type { QueuedFollowUpSummary } from "./session-followup-queue.js";
import type { SessionManagerContext } from "./session-manager-context.js";
import {
  requireProviderSessionAction,
  SessionActionUnavailableError,
  type SteerSessionRequest,
  type SteerSessionResult,
} from "./session-manager-types.js";
import {
  getProviderSessionId,
  isActiveSessionStatus,
  isMissingActiveTurnError,
  normalizeLatestPrompt,
  nowIso,
} from "./session-runtime-config.js";

/**
 * 负责会话中断（interrupt）与运行中插话（steer / followUp）的多 Provider 分发。
 */
export class SessionInterruptSteerController {
  constructor(private readonly ctx: SessionManagerContext) {}

  async interruptSession(
    sessionId: string,
  ): Promise<RemoteSession | undefined> {
    this.ctx.onSessionInterrupted?.(sessionId);
    // 手动停止必须先原子清空排队追问，防止中断收尾触发幽灵续发。
    this.ctx.followUpQueue.clearOnInterrupt(sessionId);
    const session = this.ctx.getSessionById(sessionId);
    if (!session) {
      return undefined;
    }
    if (isAssistantApiSession(session)) return this.ctx.assistantApi.interrupt(sessionId);

    const startup = this.ctx.startupOperations.get(sessionId);
    if (startup) {
      startup.cancel();
      await startup.finished;
      const remaining = this.ctx.getSessionById(sessionId);
      if (remaining && isActiveSessionStatus(remaining.status)) {
        // 启动确认丢失时仍需核对真实轮次，停止按钮不能静默返回“仍在运行”。
        return await this.interruptSession(sessionId);
      }
      return this.ctx.getSessionById(sessionId);
    }
    if (!isActiveSessionStatus(session.status)) {
      throw new SessionActionUnavailableError(
        "session_interrupt_unavailable",
        "当前会话没有正在执行或等待处理的任务，无法中断",
        session.id,
      );
    }

    requireProviderSessionAction(session, "interrupt");

    if (this.ctx.runtimeAdapters.isManaged(session.provider)) {
      const adapter = this.ctx.runtimeAdapters.get(session.provider);
      const descriptor = this.ctx.runtimeAdapters.getManaged(session.provider);
      if (!adapter) throw new Error(`${descriptor?.displayName ?? "当前 Provider"} 未启用`);
      return adapter.interrupt(session.id);
    }

    if (session.provider === "claude-code") {
      if (!this.ctx.claudeCodeClient) {
        throw new Error("Claude Code provider 未启用");
      }

      try {
        await this.ctx.claudeCodeClient.interruptSession(session.id);
      } catch (error) {
        const recoveredSession = this.ctx.sessionStore.updateSession(
          session.id,
          (existingSession) => ({
            ...existingSession,
            status: "failed",
            ...sanitizeSessionError(error),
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
          this.ctx.events.emitSessionFinished(recoveredSession, 1);
          return recoveredSession;
        }
        throw error;
      }

      return this.ctx.sessionStore.updateSession(session.id, (existingSession) => ({
        ...existingSession,
        lastUpdatedAt: nowIso(),
      }));
    }

    if (session.provider === "deepseek-harness") {
      if (!this.ctx.deepseekHarnessClient) {
        throw new Error("DeepSeek Harness provider 未启用");
      }

      await this.ctx.deepseekHarnessClient.interruptSession(session.id);
      return this.ctx.sessionStore.updateSession(session.id, (existingSession) => ({
        ...existingSession,
        lastUpdatedAt: nowIso(),
      }));
    }

    if (session.provider === "pi-agent") {
      if (!this.ctx.piAgentClient) {
        throw new Error("PI Agent provider 未启用");
      }

      await this.ctx.piAgentClient.interruptSession(session.id);
      return this.ctx.sessionStore.updateSession(session.id, (existingSession) => ({
        ...existingSession,
        lastUpdatedAt: nowIso(),
      }));
    }

    if (session.provider !== undefined && session.provider !== "codex") {
      throw new SessionActionUnavailableError(
        "session_provider_unsupported",
        "当前会话使用了 Gateway 无法识别的 Provider",
        session.id,
      );
    }

    let activeTurnId = session.activeTurnId;
    if (!activeTurnId) {
      // 启动回包可能丢失；只查询最近轮次元数据，不读取或重放用户历史。
      activeTurnId = await this.ctx.appServerClient.readActiveTurnId(getProviderSessionId(session));
      if (!activeTurnId) {
        const finishedAt = nowIso();
        const recovered = this.ctx.sessionStore.updateSession(session.id, (existing) => ({
          ...existing,
          status: "failed",
          ...sanitizeSessionError("底层活动轮次已不存在", "missing_active_turn"),
          activeTurnId: undefined,
          canResume: true,
          resumeStatus: "resumable",
          finishedAt,
          lastTurnFinishedAt: finishedAt,
          lastUpdatedAt: finishedAt,
        }));
        if (recovered) {
          this.ctx.events.emitSessionStatus(recovered);
          this.ctx.events.emitSessionFinished(recovered, 1);
        }
        return recovered;
      }
      this.ctx.sessionStore.updateSession(session.id, (existing) => ({
        ...existing,
        activeTurnId,
        lastUpdatedAt: nowIso(),
      }));
    }

    try {
      await this.ctx.appServerClient.interruptTurn(
        getProviderSessionId(session),
        activeTurnId,
      );
    } catch (error) {
      if (!isMissingActiveTurnError(error)) {
        throw error;
      }

      // app-server 被外部清理或重建后，Gateway 可能仍保留旧活动轮次。
      // 此时底层任务已经不存在，应收敛本地状态，避免 App 永久显示运行中。
      const finishedAt = nowIso();
      const recoveredSession = this.ctx.sessionStore.updateSession(
        session.id,
        (existingSession) => ({
          ...existingSession,
          status: "failed",
          ...sanitizeSessionError(error, "missing_active_turn"),
          activeTurnId: undefined,
          canResume: true,
          resumeStatus: "resumable",
          finishedAt: existingSession.finishedAt ?? finishedAt,
          lastTurnFinishedAt:
            existingSession.lastTurnFinishedAt ?? finishedAt,
          lastUpdatedAt: finishedAt,
        }),
      );
      if (recoveredSession) {
        this.ctx.events.emitSessionStatus(recoveredSession);
        this.ctx.events.emitSessionFinished(recoveredSession, 1);
        return recoveredSession;
      }

      throw error;
    }

    return this.ctx.sessionStore.updateSession(session.id, (existingSession) => ({
      ...existingSession,
      lastUpdatedAt: nowIso(),
    }));
  }

  async steerSession(
    input: SteerSessionRequest,
  ): Promise<RemoteSession | undefined> {
    const result = await this.steerSessionWithResult(input);
    return result?.session;
  }

  /**
   * 按 queueId 原子立即发送完整排队消息（保留完整正文与附件）：
   * - 运行中且有活动轮次：在 interruptGuard 下走 interrupt_and_send；
   * - 非运行态（含 paused_on_error / failed / completed / cancelled）：走 continueSession 续发。
   */
  async sendQueuedInputNow(
    sessionId: string,
    queueId: string,
  ): Promise<{ session: RemoteSession; queue: QueuedFollowUpSummary[] } | undefined> {
    const existing = this.ctx.getSessionById(sessionId);
    if (!existing) {
      return undefined;
    }
    const dispatched = await this.ctx.followUpQueue.sendNow(sessionId, queueId, async (item) => {
      const current = this.ctx.getSessionById(sessionId);
      if (!current) {
        throw new SessionActionUnavailableError(
          "session_not_found",
          "会话不存在",
          sessionId,
        );
      }
      if (current.status === "running" && current.activeTurnId) {
        const steered = await this.steerSessionWithResult({
          sessionId,
          prompt: item.prompt,
          clientUserMessageId: item.clientUserMessageId,
          attachments: item.attachments,
          workspaceFileRefs: item.workspaceFileRefs,
          ...(item.quote ? { quote: item.quote } : {}),
          deliveryMode: "interrupt_and_send",
        });
        if (!steered) {
          throw new SessionActionUnavailableError(
            "session_steer_unavailable",
            "当前会话暂时无法打断并重发",
            sessionId,
          );
        }
        return steered.session;
      }
      const continued = await this.ctx.continueSession({
        sessionId,
        prompt: item.prompt,
        clientUserMessageId: item.clientUserMessageId,
        attachments: item.attachments,
        workspaceFileRefs: item.workspaceFileRefs,
        ...(item.quote ? { quote: item.quote } : {}),
      });
      if (!continued) {
        throw new SessionActionUnavailableError(
          "session_continue_unavailable",
          "当前会话暂时无法继续发送",
          sessionId,
        );
      }
      return continued;
    });
    return {
      session: dispatched.result,
      queue: dispatched.queue,
    };
  }

  async steerSessionWithResult(
    input: SteerSessionRequest,
  ): Promise<SteerSessionResult | undefined> {
    const session = this.ctx.getSessionById(input.sessionId);
    if (!session) {
      return undefined;
    }

    if (isAssistantApiSession(session)) {
      throw new SessionActionUnavailableError(
        "session_steer_unavailable",
        "请先停止当前回复，再发送新消息",
        session.id,
      );
    }

    requireProviderSessionAction(session, "steer");

    if (!session.activeTurnId) {
      throw new Error("当前没有可插话的活动轮次");
    }

    if (session.status !== "running") {
      throw new SessionActionUnavailableError(
        "session_steer_unavailable",
        "当前会话不在执行中，暂时不能插话",
        session.id,
      );
    }

    const attachments = input.attachments ?? [];
    const workspaceFileRefs = input.workspaceFileRefs ?? [];
    const sessionType = sessionTypeOf(session);
    if (sessionType === "assistant") {
      if (workspaceFileRefs.length > 0) {
        throw new Error("assistant_workspace_reference_unsupported");
      }
    }
    const midTurnInputMode = providerCapabilitiesForSessionProvider(session.provider).actions.midTurnInputMode;
    // ACP/agy 等 queue_default 引擎默认进入有界排队追问，不打断当前运行中回合。
    if (midTurnInputMode === "queue_default" && input.deliveryMode !== "interrupt_and_send") {
      const enqueued = this.ctx.followUpQueue.enqueue({
        sessionId: session.id,
        prompt: input.prompt,
        clientUserMessageId: input.clientUserMessageId,
        attachments,
        workspaceFileRefs,
        ...(input.quote ? { quote: input.quote } : {}),
      });
      return {
        session,
        queuedInput: {
          queueId: enqueued.item.queueId,
          position: enqueued.position,
          createdAt: enqueued.item.createdAt,
        },
      };
    }

    const latestPrompt = normalizeLatestPrompt(input.prompt);
    const quotedPrompt = prependQuoteContextToPrompt(input.prompt, input.quote);
    let providerPrompt = session.provider === "pi-agent"
      ? quotedPrompt
      : appendAttachmentPrompt(quotedPrompt, attachments);
    if (sessionType === "development" && session.provider !== "pi-agent") {
      providerPrompt = await appendWorkspaceFileReferencePrompt(
        providerPrompt,
        session.workspacePath,
        workspaceFileRefs,
      );
    }
    if (session.provider === "pi-agent") {
      if (!this.ctx.piAgentClient) throw new Error("PI Agent 未启用");
      const memoryContext = memoryTurnContext(session, input.prompt, "pi-agent", input.clientUserMessageId);
      const preparedMemory = await prepareGatewayMemory(this.ctx.gatewayMemory, memoryContext);
      const piDeliveryMode = input.deliveryMode === "followUp" ? "followUp" : "steer";
      try {
        await this.ctx.piAgentClient.steerSession(
          session.id,
          appendGatewayMemory(providerPrompt, preparedMemory),
          input.clientUserMessageId,
          piDeliveryMode,
          { attachments, workspaceFileRefs },
        );
      } catch (error) {
        throw new SessionActionUnavailableError(
          "session_steer_unavailable",
          error instanceof Error ? error.message : "当前会话暂不可插话",
          session.id,
        );
      }
      this.ctx.events.emitSessionUserInput(
        session.id,
        input.prompt,
        attachments,
        workspaceFileRefs,
        input.clientUserMessageId,
        undefined,
        input.quote,
      );
      await this.ctx.recordMemoryDelivery(memoryContext, preparedMemory, session.activeTurnId);
      // await 期间可能已经结束；只更新提示和时间，不能把终态回写为 running。
      const updated = this.ctx.sessionStore.updateSession(session.id, (current) => ({
        ...current,
        latestPrompt: latestPrompt ?? current.latestPrompt,
        lastUpdatedAt: nowIso(),
      }));
      return updated ? { session: updated } : undefined;
    }
    if (input.deliveryMode === "followUp") throw new Error("此 Provider 不支持排队输入");
    if (session.provider === "claude-code") {
      const updated = await this.ctx.steerClaudeSession(
        session,
        input.prompt,
        providerPrompt,
        attachments,
        workspaceFileRefs,
        input.quote,
      );
      return updated ? { session: updated } : undefined;
    }
    if (this.ctx.runtimeAdapters.isManaged(session.provider)) {
      const updated = await this.ctx.followUpQueue.runWithInterruptGuard(session.id, () =>
        this.steerAdapterSession(
          session,
          input.prompt,
          providerPrompt,
          attachments,
          workspaceFileRefs,
          input.clientUserMessageId,
          input.quote,
        ));
      return updated ? { session: updated } : undefined;
    }
    const generatedImageSnapshot = this.ctx.generatedImageCollector.snapshot();
    const generatedImageArchiveCursor =
      await this.ctx.generatedImages.captureArchiveCursor(
        getProviderSessionId(session),
      );
    const memoryContext = memoryTurnContext(session, input.prompt, "codex", input.clientUserMessageId);
    const preparedMemory = await prepareGatewayMemory(this.ctx.gatewayMemory, memoryContext);
    const nextTurnId = await this.ctx.appServerClient.steerTurn(
      getProviderSessionId(session),
      session.activeTurnId,
      providerPrompt,
      attachments,
      input.clientUserMessageId,
      gatewayMemoryReference(preparedMemory),
    );
    this.ctx.generatedImages.rememberSnapshot(
      session.id,
      nextTurnId ?? session.activeTurnId,
      generatedImageSnapshot,
    );
    this.ctx.generatedImages.rememberArchiveCursor(
      session.id,
      nextTurnId ?? session.activeTurnId,
      generatedImageArchiveCursor,
    );
    this.ctx.events.emitSessionUserInput(
      session.id,
      input.prompt,
      attachments,
      workspaceFileRefs,
      input.clientUserMessageId,
      undefined,
      input.quote,
    );

    this.ctx.sessionStore.updateSession(session.id, (existingSession) => ({
      ...existingSession,
      title: latestPrompt ?? existingSession.title,
      status: "running",
      activeTurnId: nextTurnId ?? existingSession.activeTurnId,
      latestPrompt: latestPrompt ?? existingSession.latestPrompt,
      lastUpdatedAt: nowIso(),
    }));
    await this.ctx.recordMemoryDelivery(memoryContext, preparedMemory, nextTurnId ?? session.activeTurnId);
    const updated = this.ctx.getSessionById(session.id);
    return updated ? { session: updated } : undefined;
  }

  /**
   * 统一运行时适配器插话（如 ACP 取消当前运行中轮次并在同一原生会话上无缝发起新轮次）。
   * 当旧轮次在取消前已自然收尾或已有并发插话时，抛出 session_steer_unavailable 供客户端降级处理。
   */
  private async steerAdapterSession(
    session: RemoteSession,
    prompt: string,
    providerPrompt: string,
    attachments: SessionAttachment[],
    workspaceFileRefs: WorkspaceFileReference[],
    clientUserMessageId?: string,
    quote?: MessageQuoteRef,
  ): Promise<RemoteSession | undefined> {
    const adapter = this.ctx.runtimeAdapters.get(session.provider);
    const descriptor = this.ctx.runtimeAdapters.getManaged(session.provider);
    if (!adapter || !adapter.steer || !session.providerConfigId) {
      throw new Error(`${descriptor?.displayName ?? "当前 Provider"} 会话配置不可用`);
    }
    const providerConfigId = session.providerConfigId;
    let result: { session: RemoteSession | undefined; turnId: string };
    try {
      result = await adapter.steer(
        session,
        {
          prompt,
          providerPrompt,
          attachments,
          workspaceFileRefs,
          clientUserMessageId,
          ...(quote ? { quote } : {}),
        },
        () => this.ctx.checkProviderBinding(providerConfigId, adapter.providerType),
      );
    } catch (error) {
      if (
        error instanceof Error
        && "code" in error
        && (error.code === "cancelled" || error.code === "busy" || error.code === "closed")
      ) {
        throw new SessionActionUnavailableError(
          "session_steer_unavailable",
          error.code === "busy" ? "当前会话正在处理上一条插话，请稍候" : "当前轮次已结束，请改为继续发送",
          session.id,
        );
      }
      throw error;
    }
    return result.session;
  }
}
