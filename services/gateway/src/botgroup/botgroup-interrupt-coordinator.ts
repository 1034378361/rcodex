import type { BotGroupDeliveryCoordinator } from "./botgroup-delivery.js";
import { mapWithConcurrency, type BotGroupLiveMemberActivity } from "./botgroup-types.js";

export const BOTGROUP_INTERRUPT_SESSION_TIMEOUT_MS = 7_000;
export const BOTGROUP_INTERRUPT_CONCURRENCY = 16;

export type BotGroupInterruptReason =
  | "interrupt"
  | "reset_context"
  | "delete_group"
  | "forced_interrupt"
  | "service_destroy";

export interface InterruptOptions {
  botId?: string;
  resetSession?: boolean;
  reason?: BotGroupInterruptReason;
}

export interface InterruptExecutionResult {
  ok: boolean;
  interrupted: number;
  timedOutCount: number;
  timedOutBotIds: string[];
  bots: Set<string>;
}

interface Binding {
  groupId: string;
  botId: string;
  activityKey: string;
}

interface Dependencies {
  bindings: Map<string, Binding>;
  controllers: Map<string, AbortController>;
  live: Map<string, Map<string, BotGroupLiveMemberActivity>>;
  delivery: Pick<BotGroupDeliveryCoordinator, "getActiveBotIds" | "interruptBot" | "interruptGroup">;
  interruptSession(sessionId: string): Promise<unknown>;
  clearLiveStreams(groupId: string, botId?: string): void;
  flushNow(groupId: string): void;
  timeoutMs?: number;
}

/**
 * 协作群中断协调器：
 * - 先同步清理目标 liveStreams（发 live_delta clear）与 liveActivities，并立即广播 live 快照；
 * - 使用 activityKey CAS 解绑会话路由，防止超时回调或旧轮次清理误删新轮次绑定；
 * - 有界并发（16）与单会话超时（7000ms）回收底层会话，超时不计入 interrupted 且显式上报 ok: false。
 */
export class BotGroupInterruptCoordinator {
  // 同群同成员由 enqueueBotTurn 串行化，建连取消期仅覆盖 startSession / continueSession。
  private readonly inFlightStartByBotKey = new Map<string, AbortController>();

  constructor(private readonly deps: Dependencies) {}

  beginStart(groupId: string, botId: string): { signal: AbortSignal; end: () => void } {
    const key = `${groupId}:${botId}`;
    const controller = new AbortController();
    this.inFlightStartByBotKey.set(key, controller);
    return {
      signal: controller.signal,
      end: () => {
        if (this.inFlightStartByBotKey.get(key) === controller) {
          this.inFlightStartByBotKey.delete(key);
        }
      },
    };
  }

  /** 仅当当前绑定仍属于指定 activityKey 时才执行解绑（CAS 防误删新轮次）。 */
  unbind(sessionId: string, expectedActivityKey: string): boolean {
    if (this.deps.bindings.get(sessionId)?.activityKey === expectedActivityKey) {
      this.deps.bindings.delete(sessionId);
      return true;
    }
    return false;
  }

  async interruptSession(sessionId: string, binding: Binding): Promise<boolean> {
    const current = this.deps.bindings.get(sessionId);
    if (current && current.activityKey !== binding.activityKey) {
      return false;
    }
    const { groupId, botId, activityKey } = binding;
    let timer: NodeJS.Timeout | undefined;
    try {
      const timeout = new Promise<boolean>((resolve) => {
        timer = setTimeout(
          () => resolve(true),
          this.deps.timeoutMs ?? BOTGROUP_INTERRUPT_SESSION_TIMEOUT_MS,
        );
      });
      const timedOut = await Promise.race([
        this.deps.interruptSession(sessionId).then(() => false),
        timeout,
      ]);
      if (timedOut) {
        console.warn("[botgroup] 会话中断超时", { groupId, botId, sessionId, timedOut });
      }
      return timedOut;
    } catch {
      console.warn("[botgroup] 会话中断失败", { groupId, botId, sessionId });
      return false;
    } finally {
      clearTimeout(timer);
      this.unbind(sessionId, activityKey);
    }
  }

  async interrupt(
    groupId: string,
    { botId, reason = "interrupt" }: InterruptOptions = {},
  ): Promise<InterruptExecutionResult> {
    const { delivery, bindings, live, controllers } = this.deps;
    const matches = (id: string) => !botId || botId === id;
    const bots = new Set([...delivery.getActiveBotIds(groupId)].filter(matches));
    const targets = [...bindings].filter(([, binding]) => binding.groupId === groupId && matches(binding.botId));
    for (const [, binding] of targets) {
      bots.add(binding.botId);
    }

    const prefix = `${groupId}:`;
    for (const map of [controllers, this.inFlightStartByBotKey]) {
      for (const [key, controller] of [...map]) {
        const id = key.slice(prefix.length);
        if (!key.startsWith(prefix) || !matches(id)) continue;
        bots.add(id);
        map.delete(key);
        if (!controller.signal.aborted) {
          controller.abort(reason);
        }
      }
    }

    if (botId) {
      delivery.interruptBot(groupId, botId);
    } else {
      delivery.interruptGroup(groupId);
    }

    // 先断开流式路由、同步清理 liveStreams 与 liveActivities 并即时广播快照。
    for (const [sessionId, binding] of targets) {
      this.unbind(sessionId, binding.activityKey);
    }
    this.deps.clearLiveStreams(groupId, botId);

    const activities = live.get(groupId);
    if (activities) {
      for (const [key, activity] of activities) {
        if (!matches(activity.botId)) continue;
        activities.delete(key);
      }
      if (activities.size === 0) {
        live.delete(groupId);
      }
    }
    this.deps.flushNow(groupId);

    // 底层会话中断并发有界执行；超时会话不计入 interrupted，并显式返回 ok: false。
    const outcomes = await mapWithConcurrency(
      targets,
      BOTGROUP_INTERRUPT_CONCURRENCY,
      async ([sessionId, binding]) => ({
        botId: binding.botId,
        timedOut: await this.interruptSession(sessionId, binding),
      }),
    );

    const timedOutCount = outcomes.filter((item) => item.timedOut).length;
    const timedOutBotIdSet = new Set(
      outcomes.filter((item) => item.timedOut).map((item) => item.botId),
    );
    const timedOutBotIds = [...timedOutBotIdSet];
    let interrupted = 0;
    for (const id of bots) {
      if (!timedOutBotIdSet.has(id)) {
        interrupted += 1;
      }
    }

    return {
      ok: timedOutCount === 0,
      interrupted,
      timedOutCount,
      timedOutBotIds,
      bots,
    };
  }

  dispose(): void {
    for (const controller of this.inFlightStartByBotKey.values()) {
      if (!controller.signal.aborted) {
        controller.abort("service_destroy");
      }
    }
    this.inFlightStartByBotKey.clear();
  }
}
