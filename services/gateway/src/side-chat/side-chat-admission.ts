import { createHash } from "node:crypto";
import {
  SIDE_CHAT_MAX_CONCURRENCY_ACCOUNT,
  SIDE_CHAT_MAX_CONCURRENCY_GLOBAL,
  SIDE_CHAT_MAX_CONCURRENCY_PRINCIPAL,
  SIDE_CHAT_MAX_CONCURRENCY_SCOPE,
  SideChatError,
  type SideChatScope,
} from "./side-chat-types.js";

export function buildSideChatLogicalKey(scope: SideChatScope): string {
  const target = scope.scopeType === "botgroup" ? (scope.targetBotId ?? "") : (scope.threadId ?? "primary");
  return `${scope.nodeId}|${scope.scopeType}|${scope.scopeId}|${target}`;
}

/** v2 去 pageId 化：仅按 (principalId, scope, contextEpoch, boundProjectId) 索引，pageId 保留作可选兼容参数。 */
export function buildSideChatStorageKey(input: {
  principalId: string;
  pageId?: string;
  scope: SideChatScope;
  contextEpoch?: number;
  boundProjectId?: string;
}): string {
  return [
    input.principalId,
    buildSideChatLogicalKey(input.scope),
    String(input.contextEpoch ?? 0),
    input.boundProjectId ?? "",
  ].join("|");
}

export function buildIdempotencyKey(input: {
  principalId: string;
  pageId?: string;
  scope: SideChatScope;
  contextEpoch?: number;
  clientRequestId: string;
}): string {
  return [
    input.principalId,
    buildSideChatLogicalKey(input.scope),
    String(input.contextEpoch ?? 0),
    input.clientRequestId,
  ].join("|");
}

export function hashSideChatPayload(payload: unknown): string {
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex").slice(0, 32);
}

/**
 * 旁聊独立四维并发准入闸门与独立账号冷却（绝不调用主线 AccountFailoverCoordinator）。
 * 准入键去掉 pageId，严防多标签页绕过并发限制。
 */
export class SideChatAdmissionGate {
  private readonly cooldowns = new Map<string, number>();
  private readonly activeByScope = new Map<string, number>();
  private readonly activeByPrincipal = new Map<string, number>();
  private readonly activeByAccount = new Map<string, number>();
  private activeGlobal = 0;
  private readonly now: () => number;

  constructor(options: { now?: () => number } = {}) {
    this.now = options.now ?? (() => Date.now());
  }

  pruneExpired(): void {
    const nowMs = this.now();
    for (const [key, untilMs] of this.cooldowns) {
      if (untilMs <= nowMs) this.cooldowns.delete(key);
    }
  }

  checkCooldown(cooldownKey: string): number {
    const until = this.cooldowns.get(cooldownKey) ?? 0;
    const remain = until - this.now();
    if (remain <= 0) {
      this.cooldowns.delete(cooldownKey);
      return 0;
    }
    return remain;
  }

  setCooldown(cooldownKey: string, durationMs: number): void {
    const safeMs = Math.max(1_000, Math.min(durationMs, 10 * 60_000));
    this.cooldowns.set(cooldownKey, this.now() + safeMs);
  }

  acquire(input: { logicalKey: string; principalId: string; accountKey: string }): () => void {
    if ((this.activeByScope.get(input.logicalKey) ?? 0) >= SIDE_CHAT_MAX_CONCURRENCY_SCOPE) {
      throw new SideChatError({
        statusCode: 409,
        errorCode: "side_chat_busy",
        userMessage: "当前旁聊正在生成中，请等待完成或停止后再发。",
      });
    }
    if ((this.activeByPrincipal.get(input.principalId) ?? 0) >= SIDE_CHAT_MAX_CONCURRENCY_PRINCIPAL) {
      throw new SideChatError({
        statusCode: 429,
        errorCode: "side_chat_concurrency_limit",
        userMessage: `当前账号同时进行的旁聊已达上限（${SIDE_CHAT_MAX_CONCURRENCY_PRINCIPAL}），请稍候再试。`,
        retryable: true,
      });
    }
    if ((this.activeByAccount.get(input.accountKey) ?? 0) >= SIDE_CHAT_MAX_CONCURRENCY_ACCOUNT) {
      throw new SideChatError({
        statusCode: 429,
        errorCode: "side_chat_concurrency_limit",
        userMessage: "当前模型账号并发旁聊较多，请稍候再试。",
        retryable: true,
      });
    }
    if (this.activeGlobal >= SIDE_CHAT_MAX_CONCURRENCY_GLOBAL) {
      throw new SideChatError({
        statusCode: 429,
        errorCode: "side_chat_concurrency_limit",
        userMessage: `旁聊并发已满（${SIDE_CHAT_MAX_CONCURRENCY_GLOBAL}），请稍候再试。`,
        retryable: true,
      });
    }
    this.activeByScope.set(input.logicalKey, (this.activeByScope.get(input.logicalKey) ?? 0) + 1);
    this.activeByPrincipal.set(input.principalId, (this.activeByPrincipal.get(input.principalId) ?? 0) + 1);
    this.activeByAccount.set(input.accountKey, (this.activeByAccount.get(input.accountKey) ?? 0) + 1);
    this.activeGlobal += 1;

    let released = false;
    return () => {
      if (released) return;
      released = true;
      const dec = (map: Map<string, number>, key: string) => {
        const next = (map.get(key) ?? 1) - 1;
        if (next <= 0) map.delete(key);
        else map.set(key, next);
      };
      dec(this.activeByScope, input.logicalKey);
      dec(this.activeByPrincipal, input.principalId);
      dec(this.activeByAccount, input.accountKey);
      this.activeGlobal = Math.max(0, this.activeGlobal - 1);
    };
  }
}
