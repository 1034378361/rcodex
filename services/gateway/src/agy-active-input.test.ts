import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import test from "node:test";
import type { AcpActiveTurnState, AcpRuntimeEvent } from "./acp/acp-interaction-handler.js";
import type { AcpSessionSlot } from "./acp/acp-session-config.js";
import {
  checkAgyAppendPreconditions,
  createAgyAppendPromptTracker,
  executeAgyActiveAppend,
  isAgyNativeAppendAllowed,
  matchActiveBoundSlot,
  releaseAgyPromptAndMaybeSettle,
  resolveAgyNativeAppendConfig,
} from "./acp/agy-active-input.js";
import { createAntigravityProfile } from "./acp/profiles/antigravity-profile.js";
import { createDevecoCodeProfile } from "./acp/profiles/deveco-code-profile.js";
import { AntigravityRuntimeClient } from "./antigravity-runtime-client.js";
import {
  ACTIVE_INPUT_MAX_TEXT_BYTES,
  BotGroupActiveInputsStore,
  type TaskInputStatusEvent,
} from "./botgroup/botgroup-active-inputs.js";
import { handleBotGroupActiveInputRoute } from "./routes/botgroup-active-input-routes.js";

function makeActiveState(turnId = "turn-1", sessionId = "sess-1", providerSessionId = "ps-1") {
  let settledCount = 0;
  const finishStatuses: string[] = [];
  const active: AcpActiveTurnState = {
    id: turnId,
    ready: { sessionId, turnId, providerSessionId, model: "gemini-4-neon" },
    cancelled: false,
    steered: false,
    setupUpdates: 0,
    approvals: new Map(),
    elicitations: new Map(),
    permissionCount: 0,
    elicitationCount: 0,
    output: {
      update() {},
      finish(status: string) { finishStatuses.push(status); },
    } as any,
    settle() { settledCount += 1; },
    done: Promise.resolve(),
  } as any;
  return { active, getSettledCount: () => settledCount, finishStatuses };
}

function makeSlot(opts?: {
  alive?: boolean;
  model?: string;
  processEpoch?: number;
  callImpl?: (fn: (agent: any) => Promise<any>, timeout?: number) => Promise<any>;
  turnId?: string;
  sessionId?: string;
}) {
  const { active, getSettledCount, finishStatuses } = makeActiveState(opts?.turnId, opts?.sessionId);
  const tracker = createAgyAppendPromptTracker(opts?.processEpoch ?? 7);
  const closeCalls: unknown[] = [];
  const slot: AcpSessionSlot = {
    sessionId: opts?.sessionId ?? "sess-1",
    providerConfigId: "p-agy",
    cwd: "/tmp/work",
    providerSessionId: "ps-1",
    model: opts?.model === undefined ? "gemini-4-neon" : opts.model,
    processEpoch: opts?.processEpoch ?? 7,
    contextWindow: 100_000,
    active,
    appendTracker: tracker,
    process: {
      alive: opts?.alive ?? true,
      close(err?: unknown) { closeCalls.push(err); },
      call(fn: (agent: any) => Promise<any>, timeout?: number) {
        if (opts?.callImpl) return opts.callImpl(fn, timeout);
        return fn({ request: async () => ({ stopReason: "end_turn" }) });
      },
    } as any,
  };
  return { slot, active, tracker, closeCalls, getSettledCount, finishStatuses };
}

async function invokeActiveInputRoute(
  deps: Parameters<typeof handleBotGroupActiveInputRoute>[0]["deps"],
  reqInput: {
    method: string;
    pathname: string;
    query?: string;
    principalId?: string;
    body?: unknown;
  },
) {
  const rawBody = reqInput.body === undefined ? "" : JSON.stringify(reqInput.body);
  const req = Readable.from(rawBody ? [rawBody] : []) as unknown as http.IncomingMessage;
  req.method = reqInput.method;
  req.headers = { "content-type": "application/json" };
  let statusCode = 0;
  const headers: Record<string, string> = {};
  const chunks: Buffer[] = [];
  const res = {
    writeHead(code: number, hdrs?: Record<string, unknown>) {
      statusCode = code;
      for (const [k, v] of Object.entries(hdrs ?? {})) headers[k.toLowerCase()] = String(v);
      return this;
    },
    end(chunk?: string | Buffer) {
      if (chunk !== undefined) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      return this;
    },
  } as unknown as http.ServerResponse;
  const handled = await handleBotGroupActiveInputRoute({
    req,
    res,
    method: reqInput.method,
    pathname: reqInput.pathname,
    searchParams: new URLSearchParams(reqInput.query ?? ""),
    principalId: reqInput.principalId ?? "admin",
    readBody: async () => (rawBody ? JSON.parse(rawBody) : {}),
    deps,
  });
  const text = Buffer.concat(chunks).toString("utf8");
  return { handled, statusCode, headers, json: text ? JSON.parse(text) as Record<string, unknown> : undefined };
}

test("G-01 & G-02: P 提前 end_turn 仅累加用量与推进 accepted，S 终态归零才唯一结算 1 次并回收槽位", async () => {
  const profile = createAntigravityProfile();
  const events: AcpRuntimeEvent[] = [];
  let idleCalled = 0;
  let retiredCalled = 0;
  let acceptedEvidence: string | undefined;
  let resolveSRpc!: (v: any) => void;
  const capturedTimeouts: Array<number | undefined> = [];

  const { slot, active, tracker, getSettledCount, finishStatuses } = makeSlot({
    callImpl: (_fn, timeout) => {
      capturedTimeouts.push(timeout);
      return new Promise((res) => { resolveSRpc = res; });
    },
  });

  const deps = {
    profile,
    idleMs: 1000,
    emit: (ev: AcpRuntimeEvent) => events.push(ev),
    isCurrentSlot: (s: AcpSessionSlot) => s === slot,
    onTurnSettled: () => { idleCalled += 1; },
    onQuarantinedRetire: () => { retiredCalled += 1; },
  };

  // 发起 S（显式 timeout=0）
  const appendPromise = executeAgyActiveAppend({
    deps,
    slot,
    inputId: "agi_1",
    expectedTurnId: "turn-1",
    expectedProcessEpoch: 7,
    prompt: [{ type: "text", text: "NEW-VALUE" }],
    observeTimeoutMs: 5_000,
    onAcceptedEvidence: (ev) => { acceptedEvidence = ev; },
  });
  assert.deepEqual(capturedTimeouts, [0]);
  assert.equal(tracker.activePromptCount, 2);

  // P 提前返回 end_turn：严禁结算/释放 MCP/回 idle
  const early = releaseAgyPromptAndMaybeSettle(deps, slot, active, tracker, {
    usage: { inputTokens: 15_000, outputTokens: 200, cachedReadTokens: 0, totalTokens: 15_200 },
    status: "completed",
    isPrimary: true,
  });
  assert.deepEqual(early, { settledNow: false, remaining: 1 });
  assert.equal(acceptedEvidence, "early_yield");
  assert.equal(getSettledCount(), 0);
  assert.equal(idleCalled, 0);
  assert.equal(finishStatuses.length, 0);
  assert.equal(slot.active, active);
  assert.equal(events.filter((e) => e.type === "finished").length, 0);

  // S 最终返回 end_turn：累加双段 usage 并唯一一次结算
  resolveSRpc({
    stopReason: "end_turn",
    usage: { inputTokens: 30_000, outputTokens: 300, cachedReadTokens: 26_000, totalTokens: 30_300 },
  });
  const appendRes = await appendPromise;
  assert.equal(appendRes.outcome, "accepted");
  assert.equal(getSettledCount(), 1);
  assert.equal(idleCalled, 1);
  assert.equal(retiredCalled, 0);
  assert.deepEqual(finishStatuses, ["completed"]);
  assert.equal(events.filter((e) => e.type === "finished").length, 1);
  const usageEv = events.find((e) => e.type === "output" && e.output.eventType === "thread/tokenUsage/updated") as any;
  assert.ok(usageEv);
  assert.equal(usageEv.output.jsonPayload.tokenUsage.turnUsage.inputTokens, 45_000);
  assert.equal(usageEv.output.jsonPayload.tokenUsage.turnUsage.outputTokens, 500);
  assert.equal(usageEv.output.jsonPayload.tokenUsage.turnUsage.cachedInputTokens, 26_000);
});

test("G-03: 逆序 S 先回 P 后回只结算 1 次，且拒绝同回合第二条并发/链式追加 S2", async () => {
  const profile = createAntigravityProfile();
  const events: AcpRuntimeEvent[] = [];
  let idleCalled = 0;
  const { slot, active, tracker, getSettledCount } = makeSlot();
  const deps = {
    profile,
    idleMs: 1000,
    emit: (ev: AcpRuntimeEvent) => events.push(ev),
    isCurrentSlot: (s: AcpSessionSlot) => s === slot,
    onTurnSettled: () => { idleCalled += 1; },
  };

  const res1 = await executeAgyActiveAppend({
    deps,
    slot,
    inputId: "agi_s1",
    expectedTurnId: "turn-1",
    prompt: [{ type: "text", text: "S1" }],
    observeTimeoutMs: 5_000,
  });
  assert.equal(res1.outcome, "accepted");
  assert.equal(tracker.activePromptCount, 1);
  assert.equal(getSettledCount(), 0);
  assert.equal(events.filter((e) => e.type === "finished").length, 0);

  // 首批锁定单逻辑回合最多 1 次原生追加：拒绝 S2
  const res2 = await executeAgyActiveAppend({
    deps,
    slot,
    inputId: "agi_s2",
    expectedTurnId: "turn-1",
    prompt: [{ type: "text", text: "S2" }],
    observeTimeoutMs: 5_000,
  });
  assert.equal(res2.outcome, "rejected_not_applied");
  assert.equal(res2.reasonCode, "append_turn_quota_reached");

  // P 最后返回：唯一结算 1 次
  const final = releaseAgyPromptAndMaybeSettle(deps, slot, active, tracker, {
    status: "completed",
    isPrimary: true,
  });
  assert.equal(final.settledNow, true);
  assert.equal(getSettledCount(), 1);
  assert.equal(idleCalled, 1);
  assert.equal(events.filter((e) => e.type === "finished").length, 1);
});

test("G-04 & G-06: S 超时仅转 uncertain 并隔离 quarantined，绝不关闭主连接且完成后销毁不回池", async () => {
  const profile = createAntigravityProfile();
  let idleCalled = 0;
  let retiredCalled = 0;
  let resolveSlowS!: (v: any) => void;
  const capturedTimeouts: Array<number | undefined> = [];

  const { slot, active, tracker, closeCalls } = makeSlot({
    callImpl: (_fn, timeout) => {
      capturedTimeouts.push(timeout);
      return new Promise((res) => { resolveSlowS = res; });
    },
  });
  const deps = {
    profile,
    idleMs: 1000,
    emit: () => {},
    isCurrentSlot: (s: AcpSessionSlot) => s === slot,
    onTurnSettled: () => { idleCalled += 1; },
    onQuarantinedRetire: () => { retiredCalled += 1; },
  };

  const res = await executeAgyActiveAppend({
    deps,
    slot,
    inputId: "agi_timeout",
    expectedTurnId: "turn-1",
    prompt: [{ type: "text", text: "slow" }],
    observeTimeoutMs: 30,
  });
  assert.deepEqual(capturedTimeouts, [0]);
  assert.equal(res.outcome, "uncertain");
  assert.equal(res.reasonCode, "append_wait_timeout");
  assert.equal(closeCalls.length, 0);
  assert.equal(slot.quarantined, true);

  // 槽位隔离后拒绝新追加；等 P 与 S 都返回后走 retire 而非回池 idle
  const denied = checkAgyAppendPreconditions({ profile, slot, expectedTurnId: "turn-1" });
  assert.equal(denied.ok, false);
  if (!denied.ok) assert.equal(denied.reasonCode, "slot_quarantined");

  releaseAgyPromptAndMaybeSettle(deps, slot, active, tracker, { status: "completed", isPrimary: true });
  resolveSlowS({ stopReason: "end_turn" });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(idleCalled, 0);
  assert.equal(retiredCalled, 1);
});

test("G-05 & G-07 & G-08 & G-10: 只读查表零创建、冷启动 model 空拦截、审批拦截、灰度默认关与 DevEco 物理隔离", async () => {
  const agyProfile = createAntigravityProfile();
  const devecoProfile = createDevecoCodeProfile();

  // G-05: AntigravityRuntimeClient.findActiveBoundSlot 与 appendActivePrompt 绝不调 getOrCreatePoolEntry
  const client = new AntigravityRuntimeClient(agyProfile, {
    resolveActiveAccountId: () => "acct-1",
  });
  let createCalls = 0;
  (client as any).getOrCreatePoolEntry = () => {
    createCalls += 1;
    throw new Error("must_not_create_pool");
  };
  const missing = client.findActiveBoundSlot("unknown-sess", "acct-1", "turn-1", 1);
  assert.equal(missing.matched, false);
  assert.equal(missing.reasonCode, "binding_drifted");
  const appendMissing = await client.appendActivePrompt({
    sessionId: "unknown-sess",
    expectedAccountId: "acct-1",
    expectedTurnId: "turn-1",
    inputId: "agi_miss",
    text: "hi",
  });
  assert.equal(appendMissing.outcome, "rejected_not_applied");
  assert.equal(appendMissing.reasonCode, "binding_drifted");
  assert.equal(createCalls, 0);

  // 代次漂移与轮次变化均拒绝
  const { slot: driftedSlot } = makeSlot({ processEpoch: 9, turnId: "turn-2" });
  assert.equal(matchActiveBoundSlot({ slot: driftedSlot, expectedTurnId: "turn-2", expectedProcessEpoch: 8 }).reasonCode, "binding_drifted");
  assert.equal(matchActiveBoundSlot({ slot: driftedSlot, expectedTurnId: "turn-1", expectedProcessEpoch: 9 }).reasonCode, "turn_changed");

  // G-07: 冷启动 model 为空 + 默认灰度开关关闭 + 全量通配符 * / *:* 与 Fail-Closed 回归
  assert.equal(resolveAgyNativeAppendConfig({}).enabled, false);
  assert.equal(isAgyNativeAppendAllowed("g1", "agy-bot", {}), false);
  assert.equal(isAgyNativeAppendAllowed("g1", "agy-bot", {
    RCODEX_AGY_NATIVE_APPEND_ENABLED: "false",
    RCODEX_AGY_NATIVE_APPEND_ALLOWLIST: "*",
  }), false);
  assert.equal(isAgyNativeAppendAllowed("g1", "agy-bot", {
    RCODEX_AGY_NATIVE_APPEND_ENABLED: "false",
    RCODEX_AGY_NATIVE_APPEND_ALLOWLIST: "*:*",
  }), false);
  assert.equal(isAgyNativeAppendAllowed("g1", "agy-bot", {
    RCODEX_AGY_NATIVE_APPEND_ENABLED: "true",
    RCODEX_AGY_NATIVE_APPEND_ALLOWLIST: "",
  }), false);
  assert.equal(isAgyNativeAppendAllowed("g1", "agy-bot", {
    RCODEX_AGY_NATIVE_APPEND_ENABLED: "true",
    RCODEX_AGY_NATIVE_APPEND_ALLOWLIST: " ,  , ",
  }), false);
  assert.equal(isAgyNativeAppendAllowed("g1", "agy-bot", {
    RCODEX_AGY_NATIVE_APPEND_ENABLED: "true",
    RCODEX_AGY_NATIVE_APPEND_ALLOWLIST: "*",
  }), true);
  assert.equal(isAgyNativeAppendAllowed("any-group", "any-bot", {
    RCODEX_AGY_NATIVE_APPEND_ENABLED: "true",
    RCODEX_AGY_NATIVE_APPEND_ALLOWLIST: "*:*",
  }), true);
  assert.equal(isAgyNativeAppendAllowed("any-group", "any-bot", {
    RCODEX_AGY_NATIVE_APPEND_ENABLED: "true",
    RCODEX_AGY_NATIVE_APPEND_ALLOWLIST: "g1:agy-bot, *",
  }), true);
  assert.equal(isAgyNativeAppendAllowed("", "agy-bot", {
    RCODEX_AGY_NATIVE_APPEND_ENABLED: "true",
    RCODEX_AGY_NATIVE_APPEND_ALLOWLIST: "*",
  }), false);
  assert.equal(isAgyNativeAppendAllowed("g1", "", {
    RCODEX_AGY_NATIVE_APPEND_ENABLED: "true",
    RCODEX_AGY_NATIVE_APPEND_ALLOWLIST: "*:*",
  }), false);
  assert.equal(isAgyNativeAppendAllowed("g1", "any-bot", {
    RCODEX_AGY_NATIVE_APPEND_ENABLED: "true",
    RCODEX_AGY_NATIVE_APPEND_ALLOWLIST: "g1:*",
  }), true);
  assert.equal(isAgyNativeAppendAllowed("g2", "any-bot", {
    RCODEX_AGY_NATIVE_APPEND_ENABLED: "true",
    RCODEX_AGY_NATIVE_APPEND_ALLOWLIST: "g1:*",
  }), false);
  assert.equal(isAgyNativeAppendAllowed("g1", "agy-bot", {
    RCODEX_AGY_NATIVE_APPEND_ENABLED: "true",
    RCODEX_AGY_NATIVE_APPEND_ALLOWLIST: "g1:agy-bot",
  }), true);
  assert.equal(isAgyNativeAppendAllowed("g1", "other-bot", {
    RCODEX_AGY_NATIVE_APPEND_ENABLED: "true",
    RCODEX_AGY_NATIVE_APPEND_ALLOWLIST: "g1:agy-bot",
  }), false);

  const { slot: nullModelSlot } = makeSlot({ model: "" });
  const nullModelCheck = checkAgyAppendPreconditions({ profile: agyProfile, slot: nullModelSlot, expectedTurnId: "turn-1" });
  assert.equal(nullModelCheck.ok, false);
  if (!nullModelCheck.ok) {
    assert.equal(nullModelCheck.reasonCode, "append_capability_not_ready");
    assert.equal(nullModelCheck.fallbackSuggested, "queue");
  }

  // G-08: 待审批 / 待输入 / 待拍板期间硬拦普通追加
  const { slot: waitSlot, active: waitActive } = makeSlot();
  waitActive.approvals.set("ap-1", {} as any);
  const waitApproval = checkAgyAppendPreconditions({ profile: agyProfile, slot: waitSlot, expectedTurnId: "turn-1" });
  assert.equal(waitApproval.ok, false);
  if (!waitApproval.ok) assert.equal(waitApproval.reasonCode, "waiting_interaction");
  waitActive.approvals.clear();
  const waitAsk = checkAgyAppendPreconditions({ profile: agyProfile, slot: waitSlot, expectedTurnId: "turn-1", hasPendingAskOrInput: true });
  assert.equal(waitAsk.ok, false);
  if (!waitAsk.ok) assert.equal(waitAsk.reasonCode, "waiting_interaction");

  // G-10: DevEco 物理不可达 agy-active-input
  const devecoCheck = checkAgyAppendPreconditions({ profile: devecoProfile, slot: waitSlot, expectedTurnId: "turn-1" });
  assert.equal(devecoCheck.ok, false);
  if (!devecoCheck.ok) assert.equal(devecoCheck.reasonCode, "unsupported_provider");
});

test("G-09 & AG-03: 持久化 0o600、幂等/冲突 409、413/422/403/404、no-store、游标分页、重启恢复与停止优先", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-ag03-"));
  try {
    const wsEvents: TaskInputStatusEvent[] = [];
    const dispatched: string[] = [];
    const store = new BotGroupActiveInputsStore({
      groupId: "grp-1",
      groupDir: dir,
      onStatusEvent: (ev) => wsEvents.push(ev),
    });
    const deps: Parameters<typeof handleBotGroupActiveInputRoute>[0]["deps"] = {
      getStore: async (gid) => (gid === "grp-1" ? store : undefined),
      authorize: async (gid, pid) => (gid === "missing" ? "not_found" : pid === "guest" ? "forbidden" : "ok"),
      precheckTarget: async ({ expectedTurnId }) =>
        expectedTurnId === "turn-1"
          ? { ok: true }
          : { ok: false, statusCode: 409, reasonCode: "turn_changed", message: "轮次已切换" },
      dispatchAppend: async ({ record }) => { dispatched.push(record.inputId); },
    };

    // 404 / 403 / 422 / 413 校验
    assert.equal((await invokeActiveInputRoute(deps, { method: "POST", pathname: "/botgroups/missing/tasks/t1/inputs", body: {} })).statusCode, 404);
    assert.equal((await invokeActiveInputRoute(deps, { method: "POST", pathname: "/botgroups/grp-1/tasks/t1/inputs", principalId: "guest", body: {} })).statusCode, 403);
    assert.equal((await invokeActiveInputRoute(deps, {
      method: "POST", pathname: "/botgroups/grp-1/tasks/t1/inputs",
      body: { clientInputId: "c-non-text", intentId: "i1", expectedTurnId: "turn-1", mode: "append_current", text: 123 },
    })).statusCode, 422);
    assert.equal((await invokeActiveInputRoute(deps, {
      method: "POST", pathname: "/botgroups/grp-1/tasks/t1/inputs",
      body: { clientInputId: "c-big", intentId: "i1", expectedTurnId: "turn-1", mode: "append_current", text: "a".repeat(ACTIVE_INPUT_MAX_TEXT_BYTES + 1) },
    })).statusCode, 413);

    // 正常登记 202 + no-store + 0o600 + WS 零正文事件
    const post1 = await invokeActiveInputRoute(deps, {
      method: "POST", pathname: "/botgroups/grp-1/tasks/t1/inputs",
      body: { clientInputId: "in-1", intentId: "i1", expectedTurnId: "turn-1", mode: "append_current", text: "验证码改成六位" },
    });
    assert.equal(post1.statusCode, 202);
    assert.equal(post1.headers["cache-control"], "no-store");
    assert.equal(post1.json!.status, "recorded");
    assert.equal(dispatched.length, 1);
    assert.equal("text" in wsEvents[0]!, false);
    const stat = await fs.stat(path.join(dir, "active-inputs.json"));
    assert.equal(stat.mode & 0o777, 0o600);

    // 同键同载荷重放不重复外发；同键异内容 409
    const postDup = await invokeActiveInputRoute(deps, {
      method: "POST", pathname: "/botgroups/grp-1/tasks/t1/inputs",
      body: { clientInputId: "in-1", intentId: "i1", expectedTurnId: "turn-1", mode: "append_current", text: "验证码改成六位" },
    });
    assert.equal(postDup.statusCode, 200);
    assert.equal(dispatched.length, 1);
    const postConflict = await invokeActiveInputRoute(deps, {
      method: "POST", pathname: "/botgroups/grp-1/tasks/t1/inputs",
      body: { clientInputId: "in-1", intentId: "i1", expectedTurnId: "turn-1", mode: "append_current", text: "换成别的内容" },
    });
    assert.equal(postConflict.statusCode, 409);
    assert.equal(postConflict.json!.errorCode, "input_idempotency_conflict");

    // 停止优先撤销 recorded；sending 项在重启时收敛为 uncertain（禁止自动重投）
    const { record: r2 } = await store.recordInput({
      principalId: "admin", taskId: "t1",
      body: { clientInputId: "in-2", intentId: "i1", expectedTurnId: "turn-1", mode: "append_current", text: "第二条" },
    });
    assert.equal(await store.freezeAndRevokeForStop("t1"), 2);
    // 迟到状态不得复活已 revoked 记录
    const late = await store.transitionStatus(r2.inputId, "accepted");
    assert.equal(late?.status, "revoked");

    const { record: rSending } = await store.recordInput({
      principalId: "admin", taskId: "t1",
      body: { clientInputId: "in-3", intentId: "i1", expectedTurnId: "turn-1", mode: "append_current", text: "正在发" },
    });
    await store.transitionStatus(rSending.inputId, "sending");

    // 重启恢复：新实例读盘 -> sending 转 uncertain
    const restarted = new BotGroupActiveInputsStore({ groupId: "grp-1", groupDir: dir });
    const recSummary = await restarted.recoverOnStartup();
    assert.equal(recSummary.uncertainCount, 1);
    const page1 = await invokeActiveInputRoute(
      { ...deps, getStore: async () => restarted },
      { method: "GET", pathname: "/botgroups/grp-1/tasks/t1/inputs", query: "limit=2" },
    );
    assert.equal(page1.statusCode, 200);
    assert.equal(page1.headers["cache-control"], "no-store");
    assert.equal(page1.json!.hasMore, true);
    const items1 = page1.json!.items as Array<{ clientInputId: string; status: string }>;
    assert.equal(items1.length, 2);
    const page2 = await invokeActiveInputRoute(
      { ...deps, getStore: async () => restarted },
      { method: "GET", pathname: "/botgroups/grp-1/tasks/t1/inputs", query: `limit=2&cursor=${String(page1.json!.nextCursor)}` },
    );
    assert.equal((page2.json!.items as unknown[]).length, 1);
    assert.equal(page2.json!.hasMore, false);

    // 归档清理严禁裁剪未决项（uncertain 保留，revoked 清理）
    const removed = await restarted.cleanupArchivedTask("t1");
    assert.equal(removed, 2);
    const remain = await restarted.listInputs({ taskId: "t1", principalId: "admin" });
    assert.equal(remain.items.length, 1);
    assert.equal(remain.items[0]?.status, "uncertain");
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("P1-1: 损坏或非法格式的 active-inputs.json 上抛错误且不覆写销毁未决记录", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-active-inputs-corrupt-"));
  const filePath = path.join(dir, "active-inputs.json");
  try {
    const brokenContent = "{\"schemaVersion\":1,\"records\":[{\"status\":\"uncertain\"";
    await fs.writeFile(filePath, brokenContent, { encoding: "utf8", mode: 0o600 });

    const store = new BotGroupActiveInputsStore({ groupId: "grp-corrupt", groupDir: dir });
    await assert.rejects(() => store.listInputs({ taskId: "t1", principalId: "admin" }));
    // 未置 loaded=true，后续写入也必须继续拒绝而非以空表覆写磁盘文件。
    await assert.rejects(() =>
      store.recordInput({
        principalId: "admin",
        taskId: "t1",
        body: { clientInputId: "c1", intentId: "i1", expectedTurnId: "turn-1", mode: "append_current", text: "不应覆写" },
      }),
    );
    assert.equal(await fs.readFile(filePath, "utf8"), brokenContent);

    // 非法结构（records 非数组）同样上抛且不覆写。
    const badSchema = JSON.stringify({ schemaVersion: 1, records: { bad: true } });
    await fs.writeFile(filePath, badSchema, { encoding: "utf8", mode: 0o600 });
    const store2 = new BotGroupActiveInputsStore({ groupId: "grp-corrupt", groupDir: dir });
    await assert.rejects(() => store2.recoverOnStartup());
    assert.equal(await fs.readFile(filePath, "utf8"), badSchema);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("P1-2: 同毫秒状态推进翻页顺序稳定（inputId 降序）且游标校验 version 整数", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-active-inputs-page-"));
  try {
    const fixedNow = Date.parse("2027-01-01T00:00:00.000Z");
    const store = new BotGroupActiveInputsStore({ groupId: "grp-page", groupDir: dir, now: () => fixedNow });
    const { record: r1 } = await store.recordInput({
      principalId: "admin", taskId: "t1",
      body: { clientInputId: "c1", intentId: "i1", expectedTurnId: "turn-1", mode: "append_current", text: "第一条" },
    });
    const { record: r2 } = await store.recordInput({
      principalId: "admin", taskId: "t1",
      body: { clientInputId: "c2", intentId: "i1", expectedTurnId: "turn-1", mode: "append_current", text: "第二条" },
    });
    const { record: r3 } = await store.recordInput({
      principalId: "admin", taskId: "t1",
      body: { clientInputId: "c3", intentId: "i1", expectedTurnId: "turn-1", mode: "append_current", text: "第三条" },
    });
    const expectedOrder = [r1.inputId, r2.inputId, r3.inputId].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));

    // 先拉第 1 页（limit=1），随后把排在后面的记录推进到 accepted（version=3），验证第 2/3 页不重复不漏项。
    const page1 = await store.listInputs({ taskId: "t1", principalId: "admin", limit: 1 });
    assert.equal(page1.items[0]?.inputId, expectedOrder[0]);
    assert.equal(page1.hasMore, true);

    await store.transitionStatus(expectedOrder[2]!, "sending");
    await store.transitionStatus(expectedOrder[2]!, "accepted");

    const page2 = await store.listInputs({ taskId: "t1", principalId: "admin", limit: 1, cursor: page1.nextCursor });
    assert.equal(page2.items[0]?.inputId, expectedOrder[1]);
    assert.equal(page2.hasMore, true);

    const page3 = await store.listInputs({ taskId: "t1", principalId: "admin", limit: 1, cursor: page2.nextCursor });
    assert.equal(page3.items[0]?.inputId, expectedOrder[2]);
    assert.equal(page3.items[0]?.status, "accepted");
    assert.equal(page3.hasMore, false);

    // 游标缺少或非法 version（非整数 / < 1 / 字符串）与作用域不匹配均返回 400 invalid_cursor。
    for (const badPayload of [
      { taskId: "t1", principalId: "admin", lastInputId: expectedOrder[0] },
      { taskId: "t1", principalId: "admin", lastInputId: expectedOrder[0], version: 0 },
      { taskId: "t1", principalId: "admin", lastInputId: expectedOrder[0], version: 1.5 },
      { taskId: "t1", principalId: "admin", lastInputId: expectedOrder[0], version: "1" },
      { taskId: "t1", principalId: "other", lastInputId: expectedOrder[0], version: 1 },
    ]) {
      const badCursor = Buffer.from(JSON.stringify(badPayload)).toString("base64url");
      await assert.rejects(
        () => store.listInputs({ taskId: "t1", principalId: "admin", cursor: badCursor }),
        (err: unknown) => (err as { statusCode?: number; errorCode?: string }).statusCode === 400
          && (err as { errorCode?: string }).errorCode === "invalid_cursor",
      );
    }
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("P1-3: 路径参数非法百分号编码与穿越/超长 ID 入口直接返 400 invalid_path_param", async () => {
  let authorizeCalled = 0;
  const deps = {
    getStore: async () => undefined,
    authorize: async () => {
      authorizeCalled += 1;
      return "ok" as const;
    },
    precheckTarget: async () => ({ ok: true as const }),
    dispatchAppend: async () => {},
  };
  const longId = "a".repeat(129);
  for (const pathname of [
    "/botgroups/%ZZ/tasks/t1/inputs",
    "/botgroups/grp-1/tasks/%E0%A4%A/inputs",
    "/botgroups/../tasks/t1/inputs",
    "/botgroups/grp-1/tasks/../inputs",
    "/botgroups/a..b/tasks/t1/inputs",
    "/botgroups/a%2Fb/tasks/t1/inputs",
    "/botgroups/grp-1/tasks/t%2F1/inputs",
    `/botgroups/${longId}/tasks/t1/inputs`,
    `/botgroups/grp-1/tasks/${longId}/inputs`,
  ]) {
    const res = await invokeActiveInputRoute(deps, { method: "GET", pathname });
    assert.equal(res.statusCode, 400, `expected 400 for ${pathname}`);
    assert.equal(res.json?.errorCode, "invalid_path_param");
    assert.equal(res.headers["cache-control"], "no-store");
  }
  assert.equal(authorizeCalled, 0);
});

test("P1-4: observeTimeoutMs 超时返回 uncertain 后屏蔽迟到 onEarlyYield 与 direct_reply 回调", async () => {
  let resolveAppend!: (v: any) => void;
  const { slot, active, tracker } = makeSlot({
    callImpl: () => new Promise((resolve) => { resolveAppend = resolve; }),
  });
  const deps = {
    profile: createAntigravityProfile(),
    idleMs: 1000,
    emit: () => {},
    isCurrentSlot: (s: AcpSessionSlot) => s === slot,
    onTurnSettled: () => {},
  };

  const evidence: string[] = [];
  const res = await executeAgyActiveAppend({
    slot,
    deps,
    inputId: "in-timeout-late-yield",
    expectedTurnId: "turn-1",
    groupId: "g1",
    botId: "b1",
    prompt: [{ type: "text", text: "超时测试" }],
    env: {
      RCODEX_AGY_NATIVE_APPEND_ENABLED: "true",
      RCODEX_AGY_NATIVE_APPEND_ALLOWLIST: "g1:b1",
    },
    observeTimeoutMs: 25,
    onAcceptedEvidence: (kind) => { evidence.push(kind); },
  });

  assert.equal(res.outcome, "uncertain");
  assert.equal(res.reasonCode, "append_wait_timeout");
  assert.equal(tracker.quarantined, true);
  assert.equal(slot.quarantined, true);
  assert.equal(tracker.onEarlyYield, undefined);
  assert.equal(tracker.inFlightInputId, undefined);

  // 模拟 P 在超时后才提前 end_turn 走 releaseAgyPromptAndMaybeSettle，以及 S 最终迟到返回。
  releaseAgyPromptAndMaybeSettle(deps, slot, active, tracker, { status: "completed", isPrimary: true });
  resolveAppend({ stopReason: "end_turn" });
  await new Promise((r) => setTimeout(r, 20));

  assert.deepEqual(evidence, []);
});
