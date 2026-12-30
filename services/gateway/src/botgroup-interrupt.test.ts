import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { handleBotGroupRoute } from "./botgroup/botgroup-route.js";
import { BotGroupService } from "./botgroup/botgroup-service.js";
import { BotGroupStore } from "./botgroup/botgroup-store.js";
import type { BotGroupLiveMemberActivity, BotGroupStreamEvent } from "./botgroup/botgroup-types.js";
import type { ServerMessage } from "./protocol.js";
import type { RemoteSession } from "./session.js";
import type { TaskBotSessionManager } from "./taskbot-service.js";
import { TaskBotStore } from "./taskbot-store.js";

const groupId = "test-group";
const bounded = { timeout: 6_000 };
const never = new Promise<never>(() => {});

async function fixture(t: TestContext) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-int-test-")));
  let instance: BotGroupService | undefined;
  t.after(async () => {
    try {
      instance?.dispose();
    } finally {
      await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });
  const dataDir = path.join(root, "data");
  const repoDir = path.join(root, "repo");
  await fs.mkdir(repoDir);
  const store = new BotGroupStore(dataDir);
  await store.ensureRoot();

  const calls: string[] = [];
  const cleared: string[] = [];
  const snapshots: BotGroupLiveMemberActivity[][] = [];
  const liveDeltas: Array<{ mode?: string; turnId?: string }> = [];

  const sessions = {
    startSession: async () => assert.fail("unexpected start"),
    getSessionById: () => undefined,
    listRecentSessionEvents: () => [],
    interruptSession: async (id: string) => {
      calls.push(id);
      return undefined;
    },
    onSessionEvent: () => () => {},
  } as unknown as TaskBotSessionManager;
  store.clearMemberSessions = async (_id, bot) => {
    if (bot) cleared.push(bot);
  };

  const service = (instance = new BotGroupService({
    store,
    sessions,
    taskBotStore: new TaskBotStore(dataDir),
    interruptSessionTimeoutMs: 50,
    ensureWorktree: async () => ({ workspacePath: repoDir, usedWorktree: false }),
  }));

  service.subscribe(groupId, (event: BotGroupStreamEvent) => {
    if (event.type === "live") {
      const payload = event.payload as { liveActivities: BotGroupLiveMemberActivity[] };
      snapshots.push(structuredClone(payload.liveActivities));
    }
    if (event.type === "live_delta") {
      const payload = event.payload as { mode?: string; turnId?: string };
      liveDeltas.push({ mode: payload.mode, turnId: payload.turnId });
    }
  });

  const bindings = service["activeBindingsBySessionId"];
  const live = service["liveActivitiesByGroup"];
  const bind = (botId: string, activityKey = "turn-" + botId) => {
    const sessionId = "session-" + botId;
    bindings.set(sessionId, {
      activityKey,
      botId,
      groupId,
      botName: botId,
      botModel: "mock-model",
    });
    service["liveStreamStore"].begin(groupId, {
      turnId: activityKey,
      botId,
      botName: botId,
      model: "mock-model",
      startedAt: new Date().toISOString(),
    });
    // 推送一段可见流式文本并立即 flush，确保中断时验证真实 live_delta(mode: "clear") 广播。
    service["liveStreamStore"].applyServerMessage(
      groupId,
      activityKey,
      {
        type: "session-output",
        sessionId,
        payload: {
          stream: "event",
          eventType: "item/agentMessage/delta",
          jsonPayload: { itemId: "msg-" + botId, delta: "正在处理…" },
        },
      } as ServerMessage,
      new Date().toISOString(),
    );
    service["liveStreamStore"]["flushGroup"](groupId);
    service["setLiveActivity"](groupId, activityKey, {
      groupId,
      botId,
      botName: botId,
      turnId: activityKey,
      sessionId,
      model: "mock-model",
      stage: "chat",
      status: "running",
      label: "执行中",
      startedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
  };
  const update = (botId: string) =>
    service["handleSessionEvent"]({
      type: "session-output",
      sessionId: "session-" + botId,
      payload: { stream: "event", eventType: "test/update", chunk: "progress" },
    } as ServerMessage);
  const request = (body?: object) =>
    handleBotGroupRoute(
      {
        pathname: "/api/botgroups/" + groupId + "/interrupt",
        method: "POST",
        authorized: true,
        searchParams: new URLSearchParams(),
        readBody: async () => {
          if (!body) throw new Error("empty");
          return body;
        },
      },
      service,
    );

  return { service, sessions, calls, cleared, snapshots, liveDeltas, bind, request, bindings, live, update, repoDir };
}

test("并发回收前同步清空 liveStreams(clear) 与 live 并即时广播，超时不计入 interrupted 且 CAS 防误删新轮次", bounded, async (t) => {
  const env = await fixture(t);
  for (const id of ["slow", "ok", "error"]) env.bind(id);
  const order: string[] = [];
  env.service.subscribe(groupId, (event) => {
    if (event.type === "live_delta" && (event.payload as { mode?: string }).mode === "clear") {
      order.push("live_delta:clear");
    }
    if (event.type === "live") {
      order.push("live");
    }
  });
  env.sessions.interruptSession = async (id) => {
    order.push(id);
    if (id === "session-slow") return never;
    if (id === "session-error") throw new Error("injected");
    return undefined;
  };

  const pending = env.service.interruptGroupWithStats(groupId);
  assert.deepEqual(order, [
    "live_delta:clear",
    "live_delta:clear",
    "live_delta:clear",
    "live",
    "session-slow",
    "session-ok",
    "session-error",
  ]);
  assert.deepEqual(env.snapshots, [[]]);
  assert.equal(env.service["liveThrottleTimers"].has(groupId), false);
  assert.equal(env.live.has(groupId), false);
  assert.equal(env.bindings.size, 0);

  // 旧会话迟到事件不得复活 live；新轮次绑定不得被超时回调 CAS 误删。
  env.update("slow");
  assert.equal(env.live.has(groupId), false);
  env.bind("slow", "new-turn");

  const stats = await pending;
  assert.deepEqual(stats, {
    ok: false,
    interrupted: 2,
    timedOutCount: 1,
    timedOutBotIds: ["slow"],
  });
  assert.equal(env.bindings.get("session-slow")?.activityKey, "new-turn");
  assert.ok(env.live.get(groupId)?.has("new-turn"));
});

test("超过 16 个会话时有界并发且每个会话只中断一次", bounded, async (t) => {
  const env = await fixture(t);
  for (let n = 0; n < 19; n += 1) env.bind(String(n));
  let active = 0;
  let peak = 0;
  const started = new Set<string>();
  const release = Promise.withResolvers<void>();
  env.sessions.interruptSession = async (id) => {
    active += 1;
    peak = Math.max(peak, active);
    started.add(id);
    await release.promise;
    active -= 1;
    return undefined;
  };

  const pending = env.service.interruptGroup(groupId);
  assert.equal(peak, 16);
  release.resolve();
  assert.equal(await pending, 19);
  assert.equal(peak, 16);
  assert.equal(started.size, 19);
});

test("单成员中断精准清理对应 liveStreams 与绑定，其他成员不受影响", bounded, async (t) => {
  const env = await fixture(t);
  env.bind("b");
  for (const resetSession of [false, true, undefined]) {
    env.bind("a");
    const count = await env.service.interruptGroup(groupId, { botId: "a", resetSession });
    assert.equal(count, 1);
    assert.deepEqual(env.snapshots.at(-1)?.map((a) => a.botId), ["b"]);
    assert.deepEqual([...env.bindings.keys()], ["session-b"]);
    assert.deepEqual([...env.live.get(groupId)!.keys()], ["turn-b"]);
    if (resetSession === false) assert.deepEqual(env.cleared, []);
  }
  assert.deepEqual(env.calls, ["session-a", "session-a", "session-a"]);
  assert.deepEqual(env.cleared, ["a", "a"]);
});

for (const botId of ["a", undefined]) {
  test("建连期中断计数并有界回收迟到会话 " + (botId ?? "all"), bounded, async (t) => {
    const env = await fixture(t);
    const reached = Promise.withResolvers<void>();
    const session = Promise.withResolvers<RemoteSession>();
    env.sessions.startSession = async () => {
      reached.resolve();
      return session.promise;
    };
    env.sessions.interruptSession = async (id) => {
      env.calls.push(id);
      return never;
    };

    const turn = env.service["executeBotTurn"](
      {
        group: { id: groupId, name: "test" },
        resolved: { bot: { id: "a", name: "a", provider: "codex" }, member: { botId: "a", handle: "a" } },
        stage: "chat",
        title: "test",
        prompt: "sample",
        permissionMode: "ask",
        workspacePath: env.repoDir,
      } as Parameters<BotGroupService["executeBotTurn"]>[0],
      "turn-a",
    );
    await reached.promise;
    assert.equal(await env.service.interruptGroup(groupId, { botId }), 1);
    session.resolve({ id: "late" } as RemoteSession);
    assert.equal((await turn).cancelled, true);
    assert.deepEqual(env.calls, ["late"]);
    assert.equal(env.bindings.size, 0);
    assert.equal(env.live.size, 0);
    assert.equal(env.service["interrupts"]["inFlightStartByBotKey"].size, 0);
  });
}

test("POST /interrupt 路由干净中断返回 ok:true，超时返回 ok:false/partial:true 绝不误报成功", bounded, async (t) => {
  const env = await fixture(t);
  for (const body of [undefined, { botId: "a" }, { resetSession: true }]) {
    env.bind("a");
    const response = await env.request(body);
    assert.equal(response?.status, 200);
    assert.deepEqual(response?.body, {
      ok: true,
      interrupted: 1,
      interruptedCount: 1,
      timedOutCount: 0,
    });
  }

  env.bind("a");
  env.sessions.interruptSession = () => never;
  const response = await env.request();
  assert.equal(response?.status, 200);
  assert.deepEqual(response?.body, {
    ok: false,
    partial: true,
    error: "interrupt_timeout",
    interrupted: 0,
    interruptedCount: 0,
    timedOutCount: 1,
    timedOutBotIds: ["a"],
    message: "部分成员会话中断超时，系统已清理状态并继续回收底层进程",
  });
});
