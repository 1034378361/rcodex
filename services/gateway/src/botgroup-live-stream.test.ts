import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { EventEmitter } from "node:events";
import {
  BotGroupLiveStreamStore,
  MAX_STREAM_TEXT_CHARS,
  sanitizeLiveStreamText,
  STREAM_DELTA_FLUSH_MS,
} from "./botgroup/botgroup-live-stream.js";
import { handleBotGroupStreamRoute } from "./botgroup/botgroup-route.js";
import { BotGroupService } from "./botgroup/botgroup-service.js";
import { BotGroupStore } from "./botgroup/botgroup-store.js";
import type { BotGroupLiveDeltaPayload, BotGroupStreamEvent } from "./botgroup/botgroup-types.js";
import type { ServerMessage } from "./protocol.js";
import type { TaskBotSessionManager } from "./taskbot-service.js";
import { TaskBotStore } from "./taskbot-store.js";

function deltaMsg(delta: string): ServerMessage {
  return {
    type: "session-output",
    payload: { eventType: "item/agentMessage/delta", jsonPayload: { delta } },
  } as unknown as ServerMessage;
}

function completedMsg(text: string): ServerMessage {
  return {
    type: "session-output",
    payload: {
      eventType: "item/completed",
      jsonPayload: { item: { type: "agentMessage", phase: "final_answer", text } },
    },
  } as unknown as ServerMessage;
}

test("sanitizeLiveStreamText 跨帧隐藏动作块与半闭合前缀，不误伤普通代码块且不做 720 字截尾", () => {
  // 1) 普通代码块闭合围栏保留，未闭合普通代码块自动补齐
  assert.equal(sanitizeLiveStreamText("说明\n```ts\nconst x = 1;\n```"), "说明\n```ts\nconst x = 1;\n```");
  assert.equal(sanitizeLiveStreamText("说明\n```ts\nconst x = 1;"), "说明\n```ts\nconst x = 1;\n```");

  // 2) 半闭合动作块前缀隐藏
  for (const prefix of ["```", "```b", "```bot", "```botgroup", "```botgroup-action"]) {
    assert.equal(sanitizeLiveStreamText(`正文\n${prefix}`), "正文");
  }
  assert.equal(sanitizeLiveStreamText("正文\n```botgroup-action\n{\"action\":\"delegate\""), "正文");

  // 3) 过滤纯 [PASS] 行
  assert.equal(sanitizeLiveStreamText("[PASS]"), "");
  assert.equal(sanitizeLiveStreamText("先看这里\n  [PASS]  \n收尾"), "先看这里\n\n收尾");

  // 4) 不做 720 字截尾
  const longText = "甲".repeat(2200);
  assert.equal(sanitizeLiveStreamText(longText), longText);
  assert.equal(sanitizeLiveStreamText(longText).length, 2200);
});

test("BotGroupLiveStreamStore 覆盖 append/replace/clear、seq 单调递增、60ms 节流与无订阅者零广播", async () => {
  const emitted: BotGroupStreamEvent[] = [];
  let listeners = 0;
  const store = new BotGroupLiveStreamStore({
    hasListeners: () => listeners > 0,
    emit: (_groupId, ev) => emitted.push(ev),
    nowIso: () => "2026-12-30T00:00:00.000Z",
    flushMs: 25,
  });

  store.begin("g1", { turnId: "t1", botId: "b1", botName: "成员1", startedAt: "2026-12-30T00:00:00.000Z" });

  // 无订阅者时零广播，仅维护内部缓冲
  store.applyServerMessage("g1", "t1", deltaMsg("先发"), "2026-12-30T00:00:00.000Z");
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(emitted.length, 0);

  // 首连建连快照补发 replace 首帧（与 botgroup-route.ts 一致：在 subscribe 登记之前取快照）
  const snapshots = store.getSnapshotEvents("g1");
  listeners = 1;
  assert.equal(snapshots.length, 1);
  const s0 = snapshots[0]!.payload as BotGroupLiveDeltaPayload;
  assert.equal(s0.mode, "replace");
  assert.equal(s0.seq, 1);
  assert.equal(s0.text, "先发");

  // 同一节流窗口内多次 delta 合并为 1 帧 append
  store.applyServerMessage("g1", "t1", deltaMsg("一"), "2026-12-30T00:00:00.001Z");
  store.applyServerMessage("g1", "t1", deltaMsg("二三"), "2026-12-30T00:00:00.002Z");
  store.applyServerMessage("g1", "t1", deltaMsg("\n```botgroup-action\n{\"secret\":1}"), "2026-12-30T00:00:00.003Z");
  await new Promise((r) => setTimeout(r, 45));
  assert.equal(emitted.length, 1);
  const p1 = emitted[0]!.payload as BotGroupLiveDeltaPayload;
  assert.equal(p1.mode, "append");
  assert.equal(p1.seq, 2);
  assert.equal(p1.delta, "一二三");
  assert.doesNotMatch(JSON.stringify(p1), /secret|botgroup-action/);

  // 动作块内部纯 JSON 流静默跳过不发帧
  store.applyServerMessage("g1", "t1", deltaMsg("{\"more\":true}"), "2026-12-30T00:00:00.004Z");
  store.flushGroup("g1");
  assert.equal(emitted.length, 1);

  // 前缀变化自动降级 replace
  store.applyServerMessage("g1", "t1", completedMsg("重写后的完整正文"), "2026-12-30T00:00:00.005Z");
  store.flushGroup("g1");
  assert.equal(emitted.length, 2);
  const p2 = emitted[1]!.payload as BotGroupLiveDeltaPayload;
  assert.equal(p2.mode, "replace");
  assert.equal(p2.seq, 3);
  assert.equal(p2.text, "重写后的完整正文");

  // 变成纯 [PASS] 发 clear
  store.applyServerMessage("g1", "t1", completedMsg("[PASS]"), "2026-12-30T00:00:00.006Z");
  store.flushGroup("g1");
  assert.equal(emitted.length, 3);
  const p3 = emitted[2]!.payload as BotGroupLiveDeltaPayload;
  assert.equal(p3.mode, "clear");
  assert.equal(p3.seq, 4);

  // clearTurn 对未可见流不重复发 clear；对并发可见流只清目标 turnId
  store.begin("g1", { turnId: "t2", botId: "b2", botName: "成员2", startedAt: "2026-12-30T00:00:00.000Z" });
  store.applyServerMessage("g1", "t2", deltaMsg("并发输出"), "2026-12-30T00:00:00.007Z");
  store.flushGroup("g1");
  assert.equal(emitted.length, 4);
  store.clearTurn("g1", "t1");
  assert.equal(emitted.length, 4);
  store.clearTurn("g1", "t2");
  assert.equal(emitted.length, 5);
  assert.equal((emitted[4]!.payload as BotGroupLiveDeltaPayload).turnId, "t2");
  assert.equal((emitted[4]!.payload as BotGroupLiveDeltaPayload).mode, "clear");

  store.dispose();
  assert.equal(STREAM_DELTA_FLUSH_MS, 60);
});

test("BotGroupLiveStreamStore 超 64KB 缓冲置 truncated=true 并冻结追加", () => {
  const emitted: BotGroupStreamEvent[] = [];
  const store = new BotGroupLiveStreamStore({
    hasListeners: () => true,
    emit: (_groupId, ev) => emitted.push(ev),
    nowIso: () => "2026-12-30T00:00:00.000Z",
  });
  store.begin("g-cap", { turnId: "t-cap", botId: "b1", botName: "成员", startedAt: "2026-12-30T00:00:00.000Z" });
  store.applyServerMessage("g-cap", "t-cap", deltaMsg("A".repeat(MAX_STREAM_TEXT_CHARS + 500)), "2026-12-30T00:00:00.000Z");
  store.flushGroup("g-cap");
  assert.equal(emitted.length, 1);
  const p = emitted[0]!.payload as BotGroupLiveDeltaPayload;
  assert.equal(p.truncated, true);
  assert.equal(p.text?.length, MAX_STREAM_TEXT_CHARS);

  // 后续追加被冻结不再发帧
  store.applyServerMessage("g-cap", "t-cap", deltaMsg("尾部追加"), "2026-12-30T00:00:00.001Z");
  store.flushGroup("g-cap");
  assert.equal(emitted.length, 1);
  store.dispose();
});

test("P1-1 回归：Client A 在途未冲刷时 Client B 建连快照，A/B 均完整收到 甲乙丙", () => {
  const applyPayload = (current: string, p: BotGroupLiveDeltaPayload): string => {
    if (p.mode === "clear") return "";
    if (p.mode === "replace") return p.text ?? "";
    return `${current}${p.delta ?? ""}`;
  };
  let textA = "";
  let seqA = 0;
  let textB = "";
  let seqB = 0;
  let bJoined = false;

  const store = new BotGroupLiveStreamStore({
    hasListeners: () => true,
    emit: (_groupId, ev) => {
      const p = ev.payload as BotGroupLiveDeltaPayload;
      if (p.seq > seqA) {
        seqA = p.seq;
        textA = applyPayload(textA, p);
      }
      if (bJoined && p.seq > seqB) {
        seqB = p.seq;
        textB = applyPayload(textB, p);
      }
    },
    nowIso: () => "2026-12-30T00:00:00.000Z",
    flushMs: 60,
  });

  store.begin("g-multi", { turnId: "t1", botId: "b1", botName: "成员1", startedAt: "2026-12-30T00:00:00.000Z" });
  store.applyServerMessage("g-multi", "t1", deltaMsg("甲"), "2026-12-30T00:00:00.000Z");
  store.flushGroup("g-multi");
  assert.equal(textA, "甲");
  assert.equal(seqA, 1);

  // 新 token 乙 到达但 60ms 定时器尚未冲刷
  store.applyServerMessage("g-multi", "t1", deltaMsg("乙"), "2026-12-30T00:00:00.010Z");

  // Client B 建连/重连触发快照：须先冲刷给 A，再给 B 只读 replace 快照
  const snapshots = store.getSnapshotEvents("g-multi");
  bJoined = true;
  for (const snap of snapshots) {
    const p = snap.payload as BotGroupLiveDeltaPayload;
    if (p.seq > seqB) {
      seqB = p.seq;
      textB = applyPayload(textB, p);
    }
  }
  assert.equal(textA, "甲乙");
  assert.equal(textB, "甲乙");
  assert.equal(seqA, 2);
  assert.equal(seqB, 2);

  // 再来 丙，A/B 同步递增至 seq=3 并完整收敛为 甲乙丙
  store.applyServerMessage("g-multi", "t1", deltaMsg("丙"), "2026-12-30T00:00:00.020Z");
  store.flushGroup("g-multi");
  assert.equal(textA, "甲乙丙");
  assert.equal(textB, "甲乙丙");
  assert.equal(seqA, 3);
  assert.equal(seqB, 3);

  store.dispose();
});

test("BotGroupService 端到端：live_delta 零触发 WS 更新、严格先 message 后清 live、纯 [PASS] 发 clear、SSE 补发快照", async (t) => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-bg-stream-"));
  const taskBotStore = new TaskBotStore(dataDir);
  await taskBotStore.ensureRoot();
  await taskBotStore.createBot({ id: "dev-1", name: "Dev", provider: "codex" });
  const store = new BotGroupStore(dataDir);
  await store.ensureRoot();

  const listeners = new Set<(msg: ServerMessage) => void>();
  let mode: "normal" | "pass" = "normal";
  let releaseStream!: () => void;
  let streamStarted!: () => void;
  let streamGate = new Promise<void>((r) => { releaseStream = r; });
  let startedPromise = new Promise<void>((r) => { streamStarted = r; });
  let seq = 0;

  const sessions: TaskBotSessionManager = {
    async startSession(input) {
      seq += 1;
      const id = `s-${seq}`;
      const now = new Date().toISOString();
      return {
        id,
        sessionType: "development",
        title: input.title || "stream",
        provider: input.provider || "codex",
        status: "running",
        createdAt: now,
        updatedAt: now,
        events: [],
        approvals: [],
      };
    },
    getSessionById: () => undefined,
    async waitForSessionTerminal(sessionId) {
      for (const l of listeners) {
        l({
          type: "session-output",
          sessionId,
          payload: { eventType: "item/agentMessage/delta", jsonPayload: { delta: "流式前半段" } },
        } as unknown as ServerMessage);
      }
      streamStarted();
      await streamGate;
      for (const l of listeners) {
        l({
          type: "session-output",
          sessionId,
          payload: { eventType: "item/agentMessage/delta", jsonPayload: { delta: "与后半段" } },
        } as unknown as ServerMessage);
      }
      const now = new Date().toISOString();
      return {
        id: sessionId,
        sessionType: "development",
        title: "stream",
        provider: "codex",
        status: "completed",
        createdAt: now,
        updatedAt: now,
        events: [],
        approvals: [],
      };
    },
    listRecentSessionEvents: (sessionId) => [{
      seq: 1,
      message: {
        type: "session-output",
        sessionId,
        payload: {
          eventType: "item/completed",
          jsonPayload: {
            item: {
              type: "agentMessage",
              phase: "final_answer",
              text: mode === "pass" ? "[PASS]" : "流式前半段与后半段",
            },
          },
        },
      } as never,
    }],
    interruptSession: async () => undefined,
    resolveApproval: async () => undefined,
    onSessionEvent: (listener) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };

  const service = new BotGroupService({ store, taskBotStore, sessions });
  const wsReasons: string[] = [];
  const offWs = service.onGroupUpdate((notice) => { wsReasons.push(notice.reason); });
  t.after(async () => {
    offWs();
    service.dispose();
    await fs.rm(dataDir, { recursive: true, force: true, maxRetries: 4 });
  });

  const group = await service.createGroup({
    name: "流式测试群",
    members: [{ botId: "dev-1", role: "dev", handle: "dev", isLead: true }],
    orchestration: { autonomousEnabled: true, maxAutonomousHops: 4 },
  });

  const sseEvents: BotGroupStreamEvent[] = [];
  const unsub = service.subscribe(group.id, (ev) => sseEvents.push(ev));
  t.after(() => unsub());

  // 1) 正常流式回复：建连补发快照 + 零 WS live_delta + 严格先 message 后清 live
  await service.sendGroupMessage(group.id, { content: "@dev 请输出" });
  await startedPromise;
  await new Promise((r) => setTimeout(r, 90));

  // 模拟 SSE 中途重连（不带 afterSeq）应补发当前活跃流 replace 快照
  const req = new EventEmitter() as never;
  const written: string[] = [];
  const res = Object.assign(new EventEmitter(), {
    statusCode: 200,
    writableEnded: false,
    headers: {} as Record<string, string>,
    setHeader(k: string, v: string) { this.headers[k] = v; },
    writeHead(code: number, h: Record<string, string>) { this.statusCode = code; Object.assign(this.headers, h); },
    write(chunk: string) { written.push(chunk); return true; },
    end(chunk?: string) { if (chunk) written.push(chunk); this.writableEnded = true; },
  }) as never;
  const handled = await handleBotGroupStreamRoute({
    method: "GET",
    pathname: `/botgroups/${group.id}/stream`,
    searchParams: new URLSearchParams(),
    authorized: true,
    req,
    res,
    service,
  });
  assert.equal(handled, true);
  assert.ok(written.some((c) => c.includes("event: live_delta") && c.includes("\"mode\":\"replace\"") && c.includes("流式前半段")));
  (req as EventEmitter).emit("close");

  releaseStream();
  await service.waitForIdle();
  await new Promise((r) => setTimeout(r, 300));

  assert.equal(wsReasons.includes("live_delta"), false, "live_delta 严禁触发全局 WS emitGroupUpdate");
  const deltaIdx = sseEvents.findIndex((e) => e.type === "live_delta");
  const msgIdx = sseEvents.findIndex(
    (e) => e.type === "message" && (e.payload as { senderType?: string }).senderType === "bot",
  );
  const lastLiveEmptyIdx = sseEvents.findLastIndex(
    (e) => e.type === "live" && ((e.payload as { liveActivities?: unknown[] }).liveActivities?.length ?? 0) === 0,
  );
  assert.ok(deltaIdx >= 0 && msgIdx > deltaIdx, JSON.stringify(sseEvents.map((e) => e.type)));
  assert.ok(lastLiveEmptyIdx > msgIdx, "严格先广播 message，再清 live");
  const botMsgPayload = sseEvents[msgIdx]!.payload as { meta?: { liveTurnId?: string } };
  const firstDeltaTurnId = (sseEvents[deltaIdx]!.payload as BotGroupLiveDeltaPayload).turnId;
  assert.equal(botMsgPayload.meta?.liveTurnId, firstDeltaTurnId);
  // 正常落盘后不得再发同 turnId 的迟到 live_delta
  const lateAfterMsg = sseEvents
    .slice(msgIdx + 1)
    .filter((e) => e.type === "live_delta" && (e.payload as BotGroupLiveDeltaPayload).turnId === firstDeltaTurnId);
  assert.equal(lateAfterMsg.length, 0);

  // 2) 纯 [PASS] 无消息落盘路径必须广播 live_delta(clear)
  sseEvents.length = 0;
  mode = "pass";
  streamGate = new Promise<void>((r) => { releaseStream = r; });
  startedPromise = new Promise<void>((r) => { streamStarted = r; });
  await service.sendGroupMessage(group.id, { content: "@dev 可跳过" });
  await startedPromise;
  await new Promise((r) => setTimeout(r, 90));
  releaseStream();
  await service.waitForIdle();
  await new Promise((r) => setTimeout(r, 80));

  assert.ok(
    sseEvents.some((e) => e.type === "live_delta" && (e.payload as BotGroupLiveDeltaPayload).mode === "clear"),
    "纯 [PASS] 无落盘退出路径必须发 live_delta(clear)",
  );
});

test("bot_progress 广播后 resetAfterProgress 清空同轮缓冲并发 clear，保留 turnId 与递增 seq，新段不拼旧文本且最终仍可流式", () => {
  const emitted: BotGroupStreamEvent[] = [];
  const store = new BotGroupLiveStreamStore({
    hasListeners: () => true,
    emit: (_groupId, ev) => emitted.push(ev),
    nowIso: () => "2026-12-30T07:06:00.000Z",
    flushMs: 60,
  });

  store.begin("g-prog", { turnId: "t-prog", botId: "b1", botName: "成员1", startedAt: "2026-12-30T07:06:00.000Z" });
  store.applyServerMessage("g-prog", "t-prog", deltaMsg("正在等待 npm run build 完成。"), "2026-12-30T07:06:00.000Z");
  store.flushGroup("g-prog");
  assert.equal(emitted.length, 1);
  const p1 = emitted[0]!.payload as BotGroupLiveDeltaPayload;
  assert.equal(p1.turnId, "t-prog");
  assert.equal(p1.seq, 1);
  assert.equal(p1.mode, "replace");
  assert.equal(p1.text, "正在等待 npm run build 完成。");

  // 模拟 bot_progress 已落盘广播后调用 resetAfterProgress
  store.resetAfterProgress("g-prog", "t-prog", "2026-12-30T07:06:01.000Z");
  assert.equal(emitted.length, 2);
  const p2 = emitted[1]!.payload as BotGroupLiveDeltaPayload;
  assert.equal(p2.turnId, "t-prog");
  assert.equal(p2.seq, 2);
  assert.equal(p2.mode, "clear");
  assert.equal(store.hasActiveStream("g-prog", "t-prog"), true);

  // 新段落到达：不拼接旧文本，保留同一 turnId 且 seq 单调递增
  store.applyServerMessage("g-prog", "t-prog", deltaMsg("构建已完成，"), "2026-12-30T07:06:02.000Z");
  store.flushGroup("g-prog");
  assert.equal(emitted.length, 3);
  const p3 = emitted[2]!.payload as BotGroupLiveDeltaPayload;
  assert.equal(p3.turnId, "t-prog");
  assert.equal(p3.seq, 3);
  assert.equal(p3.mode, "replace");
  assert.equal(p3.text, "构建已完成，");

  // 最终回复继续正常增量 append
  store.applyServerMessage("g-prog", "t-prog", deltaMsg("全部校验通过。"), "2026-12-30T07:06:03.000Z");
  store.flushGroup("g-prog");
  assert.equal(emitted.length, 4);
  const p4 = emitted[3]!.payload as BotGroupLiveDeltaPayload;
  assert.equal(p4.turnId, "t-prog");
  assert.equal(p4.seq, 4);
  assert.equal(p4.mode, "append");
  assert.equal(p4.delta, "全部校验通过。");

  store.settleAfterMessage("g-prog", "t-prog");
  assert.equal(store.hasActiveStream("g-prog", "t-prog"), false);
  store.dispose();
});

test("BotGroupService 端到端：bot_progress 落盘后先发进度消息再发 live_delta(clear)，最终回复继续流式不重复", async (t) => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-bg-prog-stream-"));
  const taskBotStore = new TaskBotStore(dataDir);
  await taskBotStore.ensureRoot();
  await taskBotStore.createBot({ id: "dev-1", name: "Dev", provider: "codex" });
  const store = new BotGroupStore(dataDir);
  await store.ensureRoot();

  const listeners = new Set<(msg: ServerMessage) => void>();
  let releaseTurn!: () => void;
  const turnGate = new Promise<void>((r) => { releaseTurn = r; });

  const sessions: TaskBotSessionManager = {
    async startSession(input) {
      const now = new Date().toISOString();
      return {
        id: "s-prog-1",
        sessionType: "development",
        title: input.title || "prog",
        provider: input.provider || "codex",
        status: "running",
        createdAt: now,
        updatedAt: now,
        events: [],
        approvals: [],
      };
    },
    getSessionById: () => undefined,
    async waitForSessionTerminal(sessionId) {
      const emit = (msg: object) => {
        for (const l of listeners) l({ ...msg, sessionId } as unknown as ServerMessage);
      };
      // 1) 阶段性正文先流式上屏，随后完成并触发工具调用 -> bot_progress 落盘
      emit({
        type: "session-output",
        payload: { eventType: "item/agentMessage/delta", jsonPayload: { delta: "正在等待 npm run build 完成。" } },
      });
      await new Promise((r) => setTimeout(r, 90));
      emit({
        type: "session-output",
        payload: {
          eventType: "item/completed",
          jsonPayload: { item: { type: "agentMessage", id: "msg-1", text: "正在等待 npm run build 完成。" } },
        },
      });
      emit({
        type: "session-output",
        payload: { eventType: "item/started", jsonPayload: { item: { type: "commandExecution", id: "cmd-1", command: "npm run build" } } },
      });
      await new Promise((r) => setTimeout(r, 120));
      // 2) 新段落（最终回复）流式输出
      emit({
        type: "session-output",
        payload: { eventType: "item/agentMessage/delta", jsonPayload: { delta: "构建已成功收口。" } },
      });
      await new Promise((r) => setTimeout(r, 90));
      releaseTurn();
      await turnGate;
      const now = new Date().toISOString();
      return {
        id: sessionId,
        sessionType: "development",
        title: "prog",
        provider: "codex",
        status: "completed",
        createdAt: now,
        updatedAt: now,
        events: [],
        approvals: [],
      };
    },
    listRecentSessionEvents: (sessionId) => [{
      seq: 1,
      message: {
        type: "session-output",
        sessionId,
        payload: {
          eventType: "item/completed",
          jsonPayload: { item: { type: "agentMessage", phase: "final_answer", text: "构建已成功收口。" } },
        },
      } as never,
    }],
    interruptSession: async () => undefined,
    resolveApproval: async () => undefined,
    onSessionEvent: (listener) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };

  const service = new BotGroupService({ store, taskBotStore, sessions });
  t.after(async () => {
    service.dispose();
    await fs.rm(dataDir, { recursive: true, force: true, maxRetries: 4 });
  });
  const group = await service.createGroup({
    name: "进度流式防重群",
    members: [{ botId: "dev-1", role: "dev", handle: "dev", isLead: true }],
    orchestration: { autonomousEnabled: true, maxAutonomousHops: 4 },
  });

  const sseEvents: BotGroupStreamEvent[] = [];
  const unsub = service.subscribe(group.id, (ev) => sseEvents.push(ev));
  t.after(() => unsub());

  await service.sendGroupMessage(group.id, { content: "@dev 请执行构建" });
  await service.waitForIdle();

  const progIdx = sseEvents.findIndex(
    (e) => e.type === "message" && (e.payload as { kind?: string }).kind === "bot_progress",
  );
  assert.ok(progIdx >= 0, "必须广播 bot_progress 消息");
  const clearAfterProgIdx = sseEvents.findIndex(
    (e, idx) => idx > progIdx && e.type === "live_delta" && (e.payload as BotGroupLiveDeltaPayload).mode === "clear",
  );
  assert.ok(clearAfterProgIdx > progIdx, "bot_progress 后必须广播 live_delta(clear)");

  const clearPayload = sseEvents[clearAfterProgIdx]!.payload as BotGroupLiveDeltaPayload;
  const nextDeltaAfterClear = sseEvents.find(
    (e, idx) => idx > clearAfterProgIdx && e.type === "live_delta",
  )?.payload as BotGroupLiveDeltaPayload | undefined;
  assert.ok(nextDeltaAfterClear, "clear 后最终回复仍必须继续流式输出");
  assert.equal(nextDeltaAfterClear.turnId, clearPayload.turnId);
  assert.ok(nextDeltaAfterClear.seq > clearPayload.seq);
  assert.equal(nextDeltaAfterClear.mode, "replace");
  assert.equal(nextDeltaAfterClear.text, "构建已成功收口。");
  assert.ok(!nextDeltaAfterClear.text?.includes("正在等待 npm run build 完成。"));
});

test("P1 竞态回归：bot_progress 异步落盘 await 期间到达的新 delta 或 final_answer 均不被 clear 吞掉", () => {
  // 子场景 A：await 期间仅追加了新段落 B → 仅剥离旧进度 A，保留 B 并发 replace（不发 clear）
  const emittedA: BotGroupStreamEvent[] = [];
  const storeA = new BotGroupLiveStreamStore({
    hasListeners: () => true,
    emit: (_groupId, ev) => emittedA.push(ev),
    nowIso: () => "2026-12-30T07:12:00.000Z",
    flushMs: 60,
  });
  storeA.begin("g-race", { turnId: "t-a", botId: "b1", botName: "成员", startedAt: "2026-12-30T07:12:00.000Z" });
  storeA.applyServerMessage("g-race", "t-a", deltaMsg("正在执行构建。"), "2026-12-30T07:12:00.000Z");
  storeA.flushGroup("g-race");
  const boundaryA = storeA.captureProgressBoundary("g-race", "t-a");
  assert.ok(boundaryA);

  // await 落盘窗口内新段落 B 到达并已冲刷上屏
  storeA.applyServerMessage("g-race", "t-a", deltaMsg("新段落 B 开始输出。"), "2026-12-30T07:12:00.020Z");
  storeA.flushGroup("g-race");
  // bot_progress await 完成并触发 resetAfterProgress
  storeA.resetAfterProgress("g-race", "t-a", "2026-12-30T07:12:00.050Z", boundaryA);

  const lastA = emittedA.at(-1)!.payload as BotGroupLiveDeltaPayload;
  assert.equal(lastA.turnId, "t-a");
  assert.equal(lastA.mode, "replace");
  assert.equal(lastA.text, "新段落 B 开始输出。");
  assert.ok(!emittedA.some((e) => (e.payload as BotGroupLiveDeltaPayload).mode === "clear"), "绝不能发 clear 吞掉 B");

  // 后续继续 append C，应无缝拼为 B+C
  storeA.applyServerMessage("g-race", "t-a", deltaMsg("收尾 C。"), "2026-12-30T07:12:00.080Z");
  storeA.flushGroup("g-race");
  const tailA = emittedA.at(-1)!.payload as BotGroupLiveDeltaPayload;
  assert.equal(tailA.mode, "append");
  assert.equal(tailA.delta, "收尾 C。");
  assert.ok(tailA.seq > lastA.seq);
  storeA.dispose();

  // 子场景 B：await 期间发生全量快照覆盖（如 final_answer 恰以旧进度前缀开头）→ 完整保留整段新正文
  const emittedB: BotGroupStreamEvent[] = [];
  const storeB = new BotGroupLiveStreamStore({
    hasListeners: () => true,
    emit: (_groupId, ev) => emittedB.push(ev),
    nowIso: () => "2026-12-30T07:12:00.000Z",
    flushMs: 60,
  });
  storeB.begin("g-race", { turnId: "t-b", botId: "b1", botName: "成员", startedAt: "2026-12-30T07:12:00.000Z" });
  storeB.applyServerMessage("g-race", "t-b", deltaMsg("正在执行构建。"), "2026-12-30T07:12:00.000Z");
  storeB.flushGroup("g-race");
  const boundaryB = storeB.captureProgressBoundary("g-race", "t-b");
  assert.ok(boundaryB);

  const finalText = "正在执行构建。\n最终完整答复已出炉。";
  storeB.applyServerMessage("g-race", "t-b", completedMsg(finalText), "2026-12-30T07:12:00.030Z");
  storeB.resetAfterProgress("g-race", "t-b", "2026-12-30T07:12:00.050Z", boundaryB);

  const lastB = emittedB.at(-1)!.payload as BotGroupLiveDeltaPayload;
  assert.equal(lastB.turnId, "t-b");
  assert.equal(lastB.mode, "replace");
  assert.equal(lastB.text, finalText);
  assert.ok(!emittedB.some((e) => (e.payload as BotGroupLiveDeltaPayload).mode === "clear"), "绝不能发 clear 吞掉 final_answer");
  storeB.dispose();
});

test("BotGroupService 端到端 P1 竞态：appendAndBroadcastMessage(bot_progress) 阻塞期间注入新 delta 不被吞掉", async (t) => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-bg-prog-race-"));
  const taskBotStore = new TaskBotStore(dataDir);
  await taskBotStore.ensureRoot();
  await taskBotStore.createBot({ id: "dev-1", name: "Dev", provider: "codex" });
  const store = new BotGroupStore(dataDir);
  await store.ensureRoot();

  const listeners = new Set<(msg: ServerMessage) => void>();
  let releaseWrite!: () => void;
  let writeEntered!: () => void;
  const writeGate = new Promise<void>((r) => { releaseWrite = r; });
  const enteredPromise = new Promise<void>((r) => { writeEntered = r; });
  const origAppend = store.appendMessage.bind(store);
  store.appendMessage = async (groupId, input, now) => {
    if (input.kind === "bot_progress") {
      writeEntered();
      await writeGate;
    }
    return origAppend(groupId, input, now);
  };

  const sessions: TaskBotSessionManager = {
    async startSession(input) {
      const now = new Date().toISOString();
      return {
        id: "s-race-1",
        sessionType: "development",
        title: input.title || "race",
        provider: input.provider || "codex",
        status: "running",
        createdAt: now,
        updatedAt: now,
        events: [],
        approvals: [],
      };
    },
    getSessionById: () => undefined,
    async waitForSessionTerminal(sessionId) {
      const emit = (msg: object) => {
        for (const l of listeners) l({ ...msg, sessionId } as unknown as ServerMessage);
      };
      emit({
        type: "session-output",
        payload: { eventType: "item/agentMessage/delta", jsonPayload: { delta: "正在执行构建任务并等待完成。" } },
      });
      await new Promise((r) => setTimeout(r, 80));
      emit({
        type: "session-output",
        payload: {
          eventType: "item/completed",
          jsonPayload: { item: { type: "agentMessage", id: "msg-a", text: "正在执行构建任务并等待完成。" } },
        },
      });
      emit({
        type: "session-output",
        payload: { eventType: "item/started", jsonPayload: { item: { type: "commandExecution", id: "cmd-1", command: "echo ok" } } },
      });
      // 等待 bot_progress 真正卡在写盘 await 门闸上
      await enteredPromise;
      // 就在 await 落盘窗口内注入新段落 B
      emit({
        type: "session-output",
        payload: { eventType: "item/agentMessage/delta", jsonPayload: { delta: "新段落 B 已开始输出。" } },
      });
      await new Promise((r) => setTimeout(r, 80));
      // 释放写盘门闸，触发 resetAfterProgress
      releaseWrite();
      await new Promise((r) => setTimeout(r, 80));
      const now = new Date().toISOString();
      return {
        id: sessionId,
        sessionType: "development",
        title: "race",
        provider: "codex",
        status: "completed",
        createdAt: now,
        updatedAt: now,
        events: [],
        approvals: [],
      };
    },
    listRecentSessionEvents: (sessionId) => [{
      seq: 1,
      message: {
        type: "session-output",
        sessionId,
        payload: {
          eventType: "item/completed",
          jsonPayload: { item: { type: "agentMessage", phase: "final_answer", text: "新段落 B 已开始输出。" } },
        },
      } as never,
    }],
    interruptSession: async () => undefined,
    resolveApproval: async () => undefined,
    onSessionEvent: (listener) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };

  const service = new BotGroupService({ store, taskBotStore, sessions });
  t.after(async () => {
    service.dispose();
    await fs.rm(dataDir, { recursive: true, force: true, maxRetries: 4 });
  });
  const group = await service.createGroup({
    name: "异步竞态群",
    members: [{ botId: "dev-1", role: "dev", handle: "dev", isLead: true }],
    orchestration: { autonomousEnabled: true, maxAutonomousHops: 4 },
  });

  const sseEvents: BotGroupStreamEvent[] = [];
  const unsub = service.subscribe(group.id, (ev) => sseEvents.push(ev));
  t.after(() => unsub());

  await service.sendGroupMessage(group.id, { content: "@dev 测试竞态" });
  await service.waitForIdle();

  const progIdx = sseEvents.findIndex(
    (e) => e.type === "message" && (e.payload as { kind?: string }).kind === "bot_progress",
  );
  assert.ok(progIdx >= 0);
  const clearAfterProg = sseEvents.filter(
    (e, idx) => idx > progIdx && e.type === "live_delta" && (e.payload as BotGroupLiveDeltaPayload).mode === "clear",
  );
  assert.equal(clearAfterProg.length, 0, "await 期间已有新段落 B 时严禁发 clear 吞掉");
  const afterProgDelta = sseEvents.find(
    (e, idx) => idx > progIdx && e.type === "live_delta",
  )?.payload as BotGroupLiveDeltaPayload | undefined;
  assert.ok(afterProgDelta);
  assert.equal(afterProgDelta.text, "新段落 B 已开始输出。");
  assert.ok(!afterProgDelta.text?.includes("正在执行构建任务并等待完成。"));
});
