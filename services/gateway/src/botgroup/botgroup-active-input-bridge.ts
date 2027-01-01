import { randomUUID } from "node:crypto";
import { isAgyNativeAppendAllowed } from "../acp/agy-active-input.js";
import type { AntigravityRuntimeClient } from "../antigravity-runtime-client.js";
import type { ActiveInputRouteHandlerDeps } from "../routes/botgroup-active-input-routes.js";
import type { TaskBotStore } from "../taskbot-store.js";
import {
  BotGroupActiveInputsStore,
  validateActiveInputSubmitBody,
  type BotGroupActiveInputView,
} from "./botgroup-active-inputs.js";
import type { BotGroupStore } from "./botgroup-store.js";
import type { BotGroupTaskLedger, PersistedDispatchIntent } from "./botgroup-task-ledger.js";
import type {
  BotGroupLiveMemberActivity,
  BotGroupStreamEvent,
} from "./botgroup-types.js";

export interface BotGroupActiveInputBridgeDeps {
  groupStore: BotGroupStore;
  taskBotStore: TaskBotStore;
  getLedger(groupId: string): BotGroupTaskLedger;
  getLiveActivities(groupId: string): BotGroupLiveMemberActivity[];
  broadcast(groupId: string, event: BotGroupStreamEvent): void;
  antigravityClient?: AntigravityRuntimeClient;
  env?: NodeJS.ProcessEnv;
}

const QUEUE_FALLBACK_REASONS = new Set<string>([
  "append_not_enabled",
  "append_capability_not_ready",
  "waiting_interaction",
  "append_already_in_flight",
  "append_turn_quota_reached",
  "slot_quarantined",
]);

function isIntentRunning(intent: PersistedDispatchIntent): boolean {
  return intent.status === "dispatched" || intent.status === "steered";
}

function precheckError(
  statusCode: 404 | 409,
  reasonCode: string,
  message: string,
): { ok: false; statusCode: 404 | 409; reasonCode: string; message: string; fallbackSuggested?: "queue" } {
  return {
    ok: false,
    statusCode,
    reasonCode,
    message,
    ...(QUEUE_FALLBACK_REASONS.has(reasonCode) ? { fallbackSuggested: "queue" as const } : {}),
  };
}

/**
 * 协作群运行中追加（AG-03 / AG-04）生命周期与路由桥接：
 * - 按群惰性缓存 BotGroupActiveInputsStore，零侵入主热台账；
 * - 负责启动恢复、停止优先同步标记 + 异步落盘撤销、归档终态清理、WS 零正文广播与能力声明；
 * - 默认受 RCODEX_AGY_NATIVE_APPEND_ENABLED=false 与白名单保护，绝不影响非 antigravity 驱动。
 */
export class BotGroupActiveInputBridge {
  private readonly stores = new Map<string, BotGroupActiveInputsStore>();
  private readonly stoppingGroupEpoch = new Map<string, number>();
  private readonly stoppingBotEpoch = new Map<string, number>();
  private readonly activeStopsByGroup = new Map<string, number>();
  private readonly activeStopsByBot = new Map<string, number>();

  constructor(private readonly deps: BotGroupActiveInputBridgeDeps) {}

  private env(): NodeJS.ProcessEnv {
    return this.deps.env ?? process.env;
  }

  private getOrCreateStore(groupId: string): BotGroupActiveInputsStore {
    let store = this.stores.get(groupId);
    if (!store) {
      store = new BotGroupActiveInputsStore({
        groupId,
        groupDir: this.deps.groupStore.groupDir(groupId),
        onStatusEvent: (event) => {
          this.deps.broadcast(groupId, {
            type: "task_input_status",
            groupId,
            payload: event,
            at: event.updatedAt,
          });
        },
      });
      this.stores.set(groupId, store);
    }
    return store;
  }

  async getStoreIfGroupExists(groupId: string): Promise<BotGroupActiveInputsStore | undefined> {
    const group = await this.deps.groupStore.getGroup(groupId);
    if (!group) return undefined;
    return this.getOrCreateStore(groupId);
  }

  forgetGroup(groupId: string): void {
    this.stores.delete(groupId);
    this.stoppingGroupEpoch.delete(groupId);
    this.activeStopsByGroup.delete(groupId);
    const prefix = `${groupId}:`;
    for (const key of this.stoppingBotEpoch.keys()) {
      if (key.startsWith(prefix)) this.stoppingBotEpoch.delete(key);
    }
    for (const key of this.activeStopsByBot.keys()) {
      if (key.startsWith(prefix)) this.activeStopsByBot.delete(key);
    }
  }

  /** 仅当灰度总开关与白名单命中且成员 provider 为 antigravity 时声明能力。 */
  isMemberNativeAppendEnabled(groupId: string, botId: string, provider: string | undefined): boolean {
    if (provider !== "antigravity") return false;
    return isAgyNativeAppendAllowed(groupId, botId, this.env());
  }

  /** 服务启动时收敛未决项（recorded -> revoked, sending -> uncertain），单群损坏不影响 Gateway 启动。 */
  async recoverGroupOnStartup(groupId: string): Promise<{ revokedCount: number; uncertainCount: number }> {
    try {
      return await this.getOrCreateStore(groupId).recoverOnStartup();
    } catch (error) {
      console.warn("[botgroup-active-inputs] 启动恢复失败，已保留原文件待核对", {
        groupId,
        code: (error as NodeJS.ErrnoException)?.code ?? "invalid_file",
      });
      return { revokedCount: 0, uncertainCount: 0 };
    }
  }

  /** 同步递增停止代次，阻断尚未跨入底层管道的在途 dispatchAppend。 */
  markStopping(groupId: string, botId?: string): void {
    if (botId) {
      const key = `${groupId}:${botId}`;
      this.stoppingBotEpoch.set(key, (this.stoppingBotEpoch.get(key) ?? 0) + 1);
      return;
    }
    this.stoppingGroupEpoch.set(groupId, (this.stoppingGroupEpoch.get(groupId) ?? 0) + 1);
  }

  private captureStopSnapshot(groupId: string, botId: string): { groupEpoch: number; botEpoch: number } {
    return {
      groupEpoch: this.stoppingGroupEpoch.get(groupId) ?? 0,
      botEpoch: this.stoppingBotEpoch.get(`${groupId}:${botId}`) ?? 0,
    };
  }

  private didStopSince(
    groupId: string,
    botId: string,
    snapshot: { groupEpoch: number; botEpoch: number },
  ): boolean {
    return (this.stoppingGroupEpoch.get(groupId) ?? 0) !== snapshot.groupEpoch
      || (this.stoppingBotEpoch.get(`${groupId}:${botId}`) ?? 0) !== snapshot.botEpoch;
  }

  private isStopInFlight(groupId: string, botId: string): boolean {
    return (this.activeStopsByGroup.get(groupId) ?? 0) > 0
      || (this.activeStopsByBot.get(`${groupId}:${botId}`) ?? 0) > 0;
  }

  /** 停止优先：异步持久化撤销 recorded 追加（单成员时仅撤销该成员在途意图）。 */
  async revokeForStop(groupId: string, targetBotId?: string): Promise<number> {
    this.markStopping(groupId, targetBotId);
    const botKey = targetBotId ? `${groupId}:${targetBotId}` : undefined;
    if (botKey) {
      this.activeStopsByBot.set(botKey, (this.activeStopsByBot.get(botKey) ?? 0) + 1);
    } else {
      this.activeStopsByGroup.set(groupId, (this.activeStopsByGroup.get(groupId) ?? 0) + 1);
    }
    const store = this.getOrCreateStore(groupId);
    try {
      if (!targetBotId) {
        return await store.freezeAndRevokeAll();
      }
      const ledger = this.deps.getLedger(groupId);
      if (!(await ledger.exists())) return 0;
      const file = await ledger.read();
      const intentIds = new Set<string>();
      for (const task of Object.values(file.tasks)) {
        for (const intent of task.intents) {
          if (intent.targetBotId === targetBotId) {
            intentIds.add(intent.intentId);
          }
        }
      }
      if (intentIds.size === 0) return 0;
      return await store.freezeAndRevokeAll(intentIds);
    } catch (error) {
      console.warn("[botgroup-active-inputs] 中断撤销追加失败", {
        groupId,
        code: (error as NodeJS.ErrnoException)?.code ?? "revoke_failed",
      });
      return 0;
    } finally {
      if (botKey) {
        const next = (this.activeStopsByBot.get(botKey) ?? 1) - 1;
        if (next <= 0) this.activeStopsByBot.delete(botKey);
        else this.activeStopsByBot.set(botKey, next);
      } else {
        const next = (this.activeStopsByGroup.get(groupId) ?? 1) - 1;
        if (next <= 0) this.activeStopsByGroup.delete(groupId);
        else this.activeStopsByGroup.set(groupId, next);
      }
    }
  }

  /** 整任务归档完成后安全清理终态记录（底层严格保留 recorded / sending / uncertain）。 */
  async cleanupArchivedTasks(groupId: string, taskIds: readonly string[]): Promise<number> {
    if (taskIds.length === 0) return 0;
    let total = 0;
    const store = this.getOrCreateStore(groupId);
    for (const taskId of taskIds) {
      total += await store.cleanupArchivedTask(taskId).catch(() => 0);
    }
    return total;
  }

  private async resolveTargetIntent(groupId: string, taskId: string, intentId: string): Promise<
    | { ok: true; intent: PersistedDispatchIntent; pendingAskCount: number }
    | { ok: false; statusCode: 404; reasonCode: string; message: string }
  > {
    const ledger = this.deps.getLedger(groupId);
    if (!(await ledger.exists())) {
      return { ok: false, statusCode: 404, reasonCode: "task_not_found", message: "未找到目标任务台账。" };
    }
    const file = await ledger.read();
    const task = file.tasks[taskId as keyof typeof file.tasks];
    if (!task) {
      return { ok: false, statusCode: 404, reasonCode: "task_not_found", message: "未找到目标任务。" };
    }
    const intent = task.intents.find((item) => item.intentId === intentId);
    if (!intent) {
      return { ok: false, statusCode: 404, reasonCode: "intent_not_found", message: "未找到目标执行意图。" };
    }
    return { ok: true, intent, pendingAskCount: task.pendingAskSeqs.length };
  }

  private hasPendingInteractionForBot(groupId: string, botId: string, pendingAskCount: number): boolean {
    if (pendingAskCount > 0) return true;
    const activities = this.deps.getLiveActivities(groupId);
    return activities.some(
      (item) => item.botId === botId && (item.status === "waiting_approval" || item.status === "waiting_input"),
    );
  }

  /** 生成挂载到 handleBotGroupActiveInputRoute 的完整依赖适配器。 */
  createRouteDeps(): ActiveInputRouteHandlerDeps {
    return {
      authorize: async (groupId) => {
        const group = await this.deps.groupStore.getGroup(groupId);
        return group ? "ok" : "not_found";
      },
      getStore: (groupId) => this.getStoreIfGroupExists(groupId),
      precheckTarget: async ({ groupId, taskId, intentId, expectedTurnId }) => {
        const group = await this.deps.groupStore.getGroup(groupId);
        if (!group) return precheckError(404, "group_not_found", "未找到目标协作群。");
        if (!group.enabled) return precheckError(409, "task_not_running", "目标协作群已停用。");

        const target = await this.resolveTargetIntent(groupId, taskId, intentId);
        if (!target.ok) return target;
        const { intent, pendingAskCount } = target;

        const bot = await this.deps.taskBotStore.getBot(intent.targetBotId);
        if (!bot || !bot.enabled || !this.isMemberNativeAppendEnabled(groupId, intent.targetBotId, bot.provider)) {
          return precheckError(409, "append_not_enabled", "当前成员未开启运行中原生追加，可改为排队发送。");
        }
        if (!isIntentRunning(intent) || !intent.accepted?.sessionId) {
          return precheckError(409, "task_not_running", "目标任务当前不在运行中，无法追加。");
        }
        if (intent.accepted.turnId !== expectedTurnId) {
          return precheckError(409, "turn_changed", "目标回合已切换，请保留草稿并确认后再发送。");
        }
        if (this.hasPendingInteractionForBot(groupId, intent.targetBotId, pendingAskCount)) {
          return precheckError(409, "waiting_interaction", "当前任务正等待审批、拍板或追问回复，暂不可原生追加。");
        }
        const client = this.deps.antigravityClient;
        if (!client) {
          return precheckError(409, "append_capability_not_ready", "运行时原生追加能力尚未就绪，可改为排队发送。");
        }
        const accountId = client.getBoundAccountIdReadOnly(intent.accepted.sessionId);
        if (!accountId) {
          return precheckError(409, "binding_drifted", "会话账号绑定已漂移或失效，请核对后再试。");
        }
        const matched = client.findActiveBoundSlot(intent.accepted.sessionId, accountId, expectedTurnId);
        if (!matched.matched) {
          const reasonCode = matched.reasonCode ?? "binding_drifted";
          return precheckError(409, reasonCode, "当前会话暂不满足原生追加条件。");
        }
        if (matched.slot) {
          if (!matched.slot.model?.trim()) {
            return precheckError(409, "append_capability_not_ready", "当前模型能力尚未就绪，可改为排队发送。");
          }
          if ((matched.slot.active?.approvals.size ?? 0) > 0 || (matched.slot.active?.elicitations.size ?? 0) > 0) {
            return precheckError(409, "waiting_interaction", "当前任务正等待审批、拍板或追问回复，暂不可原生追加。");
          }
          const tracker = matched.slot.appendTracker;
          if (!tracker || tracker.finalSettled) {
            return precheckError(409, "task_not_running", "目标回合已结束，无法追加。");
          }
          if (tracker.activePromptCount >= 2 || tracker.inFlightInputId) {
            return precheckError(409, "append_already_in_flight", "当前回合已有在途原生追加，可改为排队发送。");
          }
          if (tracker.latestPromptSeq >= 2) {
            return precheckError(409, "append_turn_quota_reached", "当前回合已使用过原生追加配额，可改为排队发送。");
          }
        }
        return { ok: true };
      },
      dispatchAppend: async ({ groupId, taskId, record, text }) => {
        await this.dispatchAppend({ groupId, taskId, record, text });
      },
    };
  }

  async dispatchAppend(input: {
    groupId: string;
    taskId: string;
    record: BotGroupActiveInputView;
    text: string;
  }): Promise<void> {
    const store = this.getOrCreateStore(input.groupId);
    const target = await this.resolveTargetIntent(input.groupId, input.taskId, input.record.intentId);
    if (!target.ok) {
      await store.transitionStatus(input.record.inputId, "rejected_not_applied", target.reasonCode);
      return;
    }
    const { intent, pendingAskCount } = target;
    const stopSnapshot = this.captureStopSnapshot(input.groupId, intent.targetBotId);

    // 若中断已在途，直接按停止优先收敛为 revoked，严禁抢占发送权。
    if (this.isStopInFlight(input.groupId, intent.targetBotId)) {
      await store.transitionStatus(input.record.inputId, "revoked", "stopped_by_user");
      return;
    }

    // 领取发送权前再次核对停止状态与绑定；若已被 stop 抢先撤销，绝不调用底层管道。
    const claimed = await store.transitionStatus(input.record.inputId, "sending");
    if (!claimed || claimed.status !== "sending") return;

    if (this.didStopSince(input.groupId, intent.targetBotId, stopSnapshot) || this.isStopInFlight(input.groupId, intent.targetBotId)) {
      await store.transitionStatus(input.record.inputId, "rejected_not_applied", "stopped_by_user");
      return;
    }
    const client = this.deps.antigravityClient;
    const sessionId = intent.accepted?.sessionId;
    const accountId = sessionId ? client?.getBoundAccountIdReadOnly(sessionId) : undefined;
    if (!client || !sessionId || !accountId) {
      await store.transitionStatus(input.record.inputId, "rejected_not_applied", "binding_drifted");
      return;
    }

    const result = await client.appendActivePrompt({
      sessionId,
      expectedAccountId: accountId,
      expectedTurnId: input.record.expectedTurnId,
      inputId: input.record.inputId,
      text: input.text,
      groupId: input.groupId,
      botId: intent.targetBotId,
      env: this.env(),
      hasPendingAskOrInput: this.hasPendingInteractionForBot(input.groupId, intent.targetBotId, pendingAskCount),
      onAcceptedEvidence: (evidence) => {
        void store.transitionStatus(input.record.inputId, "accepted", evidence).catch(() => undefined);
      },
    });
    await store.transitionStatus(input.record.inputId, result.outcome, result.reasonCode);
  }

  /**
   * 统一供 trySteerActiveBot 调用的白名单 AGY 原生追加入口：
   * - 同步/毫秒级前置校验失败（附件、超 8KiB、缺 taskScope、审批、配额已满、槽位隔离等）直接返 fallback 降级排队；
   * - 合法登记并跨入底层发送管道后立即返 steered，绝不阻塞 POST /messages 等待整个 S 回合。
   */
  async steerViaActiveInput(input: {
    groupId: string;
    targetBotId: string;
    sessionId: string;
    expectedTurnId: string;
    taskScope?: { taskId: string; intentId: string };
    prompt: string;
    hasAttachments?: boolean;
  }): Promise<{ status: "steered"; sessionId: string } | { status: "fallback" }> {
    if (
      input.hasAttachments
      || !input.taskScope?.taskId
      || !input.taskScope.intentId
      || !input.expectedTurnId.trim()
      || this.isStopInFlight(input.groupId, input.targetBotId)
    ) {
      return { status: "fallback" };
    }

    let validated: ReturnType<typeof validateActiveInputSubmitBody>;
    try {
      validated = validateActiveInputSubmitBody({
        clientInputId: `steer_${randomUUID().replaceAll("-", "").slice(0, 16)}`,
        intentId: input.taskScope.intentId,
        expectedTurnId: input.expectedTurnId,
        mode: "append_current",
        text: input.prompt,
      });
    } catch {
      return { status: "fallback" };
    }

    const store = await this.getStoreIfGroupExists(input.groupId);
    if (!store) return { status: "fallback" };

    const routeDeps = this.createRouteDeps();
    const precheck = await routeDeps.precheckTarget({
      groupId: input.groupId,
      taskId: input.taskScope.taskId,
      intentId: input.taskScope.intentId,
      expectedTurnId: input.expectedTurnId,
    });
    if (!precheck.ok) return { status: "fallback" };

    const stopSnapshot = this.captureStopSnapshot(input.groupId, input.targetBotId);
    const { record } = await store.recordInput({
      principalId: "owner",
      taskId: input.taskScope.taskId,
      body: validated,
    });

    if (this.didStopSince(input.groupId, input.targetBotId, stopSnapshot) || this.isStopInFlight(input.groupId, input.targetBotId)) {
      await store.transitionStatus(record.inputId, "revoked", "stopped_by_user");
      return { status: "fallback" };
    }

    const target = await this.resolveTargetIntent(input.groupId, input.taskScope.taskId, record.intentId);
    if (!target.ok) {
      await store.transitionStatus(record.inputId, "rejected_not_applied", target.reasonCode);
      return { status: "fallback" };
    }
    const { intent, pendingAskCount } = target;
    const claimed = await store.transitionStatus(record.inputId, "sending");
    if (!claimed || claimed.status !== "sending") return { status: "fallback" };

    if (this.didStopSince(input.groupId, intent.targetBotId, stopSnapshot) || this.isStopInFlight(input.groupId, intent.targetBotId)) {
      await store.transitionStatus(record.inputId, "rejected_not_applied", "stopped_by_user");
      return { status: "fallback" };
    }

    const client = this.deps.antigravityClient;
    const sessionId = intent.accepted?.sessionId;
    const accountId = sessionId ? client?.getBoundAccountIdReadOnly(sessionId) : undefined;
    if (!client || !sessionId || !accountId) {
      await store.transitionStatus(record.inputId, "rejected_not_applied", "binding_drifted");
      return { status: "fallback" };
    }

    const appendPromise = client.appendActivePrompt({
      sessionId,
      expectedAccountId: accountId,
      expectedTurnId: record.expectedTurnId,
      inputId: record.inputId,
      text: validated.text,
      groupId: input.groupId,
      botId: intent.targetBotId,
      env: this.env(),
      hasPendingAskOrInput: this.hasPendingInteractionForBot(input.groupId, intent.targetBotId, pendingAskCount),
      onAcceptedEvidence: (evidence) => {
        void store.transitionStatus(record.inputId, "accepted", evidence).catch(() => undefined);
      },
    });
    // 直接与底层 Promise 竞态 1 轮事件循环检测同步前置拒收（避免先 await 落盘误输给 setImmediate）；一旦跨入底层管道即刻返 steered。
    const immediate = await Promise.race([
      appendPromise.then(
        (res) => ({ ok: true as const, res }),
        () => ({ ok: false as const }),
      ),
      new Promise<undefined>((resolve) => setImmediate(() => resolve(undefined))),
    ]);
    if (immediate) {
      if (immediate.ok) {
        await store.transitionStatus(record.inputId, immediate.res.outcome, immediate.res.reasonCode).catch(() => undefined);
        return immediate.res.outcome === "rejected_not_applied"
          ? { status: "fallback" }
          : { status: "steered", sessionId };
      }
      await store.transitionStatus(record.inputId, "uncertain", "append_dispatch_error").catch(() => undefined);
      return { status: "steered", sessionId };
    }
    void appendPromise.then(
      (res) => store.transitionStatus(record.inputId, res.outcome, res.reasonCode).catch(() => undefined),
      () => store.transitionStatus(record.inputId, "uncertain", "append_dispatch_error").catch(() => undefined),
    );
    return { status: "steered", sessionId };
  }
}
