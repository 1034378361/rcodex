import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import test from "node:test";
import { providerCapabilitiesForType } from "../provider-capabilities.js";
import { handleSessionActionRoutes } from "../routes/session-action-routes.js";
import type { RemoteSession, SessionAttachment } from "../session.js";
import { SessionStore } from "../session-store.js";
import {
  MAX_FOLLOWUP_QUEUE_PER_SESSION,
  SessionFollowUpQueue,
  SessionFollowUpQueueError,
  type SessionFollowUpQueuePayload,
} from "./session-followup-queue.js";
import { SessionInterruptSteerController } from "./session-interrupt-steer.js";
import type { SessionManagerContext } from "./session-manager-context.js";

function makeAgySession(overrides: Partial<RemoteSession> = {}): RemoteSession {
  return {
    id: overrides.id ?? "sess_agy_1",
    provider: overrides.provider ?? "antigravity",
    providerConfigId: overrides.providerConfigId ?? "prov_agy",
    title: overrides.title ?? "测试 agy 会话",
    workspacePath: overrides.workspacePath ?? "/tmp/ws",
    status: overrides.status ?? "running",
    activeTurnId: overrides.activeTurnId ?? "turn_1",
    command: "agy",
    args: [],
    prompt: "初始任务",
    createdAt: "2026-12-26T12:00:00.000Z",
    lastUpdatedAt: "2026-12-26T12:00:00.000Z",
    ...overrides,
  };
}

function makeMockRes() {
  let statusCode = 0;
  let body = "";
  const res = {
    setHeader() {},
    once() {},
    writeHead(code: number) {
      statusCode = code;
    },
    end(chunk?: string) {
      body = chunk ?? "";
    },
  };
  return {
    res,
    read: () => ({
      statusCode,
      json: body ? (JSON.parse(body) as Record<string, unknown>) : undefined,
    }),
  };
}

test("能力声明：ACP/agy 返回 queue_default，Codex/Claude/Pi 维持 steer，SessionStore 自动补齐", () => {
  assert.equal(providerCapabilitiesForType("antigravity").actions.midTurnInputMode, "queue_default");
  assert.equal(providerCapabilitiesForType("deveco-code").actions.midTurnInputMode, "queue_default");
  assert.equal(providerCapabilitiesForType("codex").actions.midTurnInputMode, "steer");
  assert.equal(providerCapabilitiesForType("claude-code").actions.midTurnInputMode, "steer");
  assert.equal(providerCapabilitiesForType("pi-agent").actions.midTurnInputMode, "steer");

  const store = new SessionStore([makeAgySession({ id: "s_agy", provider: "antigravity" })]);
  assert.equal(store.getSessionById("s_agy")?.midTurnInputMode, "queue_default");
  const codexSaved = store.saveSession(makeAgySession({ id: "s_codex", provider: "codex" }));
  assert.equal(codexSaved.midTurnInputMode, "steer");
});

test("SessionFollowUpQueue：上限 8 条 409 queue_full、幂等去重、promptPreview 截断与取消/已出队 409", async () => {
  const events: SessionFollowUpQueuePayload[] = [];
  const queue = new SessionFollowUpQueue((e) => events.push(e), () => "2026-12-26T12:00:00.000Z");

  // 超长换行 prompt 规范化单行并截断 ≤ 80 字
  const first = queue.enqueue({
    sessionId: "s1",
    clientUserMessageId: "cmsg_1",
    prompt: `第一条\n${"很长的追问内容".repeat(20)}`,
    attachments: [{ id: "att_1", name: "a.txt", path: "/tmp/a.txt", size: 12 } as SessionAttachment],
  });
  assert.equal(first.position, 1);
  assert.equal(first.deduplicated, false);
  assert.ok(first.queue[0]!.promptPreview.length <= 80);
  assert.equal(first.queue[0]!.attachmentCount, 1);

  // clientUserMessageId 幂等去重
  const dup = queue.enqueue({
    sessionId: "s1",
    clientUserMessageId: "cmsg_1",
    prompt: "重复提交",
  });
  assert.equal(dup.deduplicated, true);
  assert.equal(dup.item.queueId, first.item.queueId);
  assert.equal(dup.position, 1);

  // 填满 8 条
  for (let i = 2; i <= MAX_FOLLOWUP_QUEUE_PER_SESSION; i += 1) {
    const res = queue.enqueue({ sessionId: "s1", prompt: `追问 ${i}` });
    assert.equal(res.position, i);
  }
  assert.equal(queue.listSummaries("s1").length, 8);

  // 第 9 条抛出 409 queue_full
  assert.throws(
    () => queue.enqueue({ sessionId: "s1", prompt: "第 9 条超限" }),
    (err: unknown) => err instanceof SessionFollowUpQueueError && err.code === "queue_full" && err.statusCode === 409,
  );

  // 取消第 2 条成功并广播 cancelled
  const secondId = queue.listSummaries("s1")[1]!.queueId;
  const afterCancel = queue.cancel("s1", secondId);
  assert.equal(afterCancel.length, 7);
  assert.equal(events.at(-1)?.reason, "cancelled");

  // 串行出队第 1 条，随后取消第 1 条精准返回 409 already_dispatched
  const dispatched: string[] = [];
  const drained = await queue.drainNext("s1", async (item) => {
    dispatched.push(item.queueId);
    // 正在派发中尝试取消 -> 409 already_dispatched
    assert.throws(
      () => queue.cancel("s1", item.queueId),
      (err: unknown) =>
        err instanceof SessionFollowUpQueueError && err.code === "already_dispatched" && err.statusCode === 409,
    );
  });
  assert.equal(drained, true);
  assert.deepEqual(dispatched, [first.item.queueId]);
  assert.throws(
    () => queue.cancel("s1", first.item.queueId),
    (err: unknown) =>
      err instanceof SessionFollowUpQueueError && err.code === "already_dispatched" && err.statusCode === 409,
  );
  assert.throws(
    () => queue.cancel("s1", "q_nonexistent"),
    (err: unknown) =>
      err instanceof SessionFollowUpQueueError && err.code === "queued_input_not_found" && err.statusCode === 404,
  );
});

test("SessionFollowUpQueue：手动停止清空、报错暂停与 interrupt_and_send 并发防双发", async () => {
  const events: SessionFollowUpQueuePayload[] = [];
  const queue = new SessionFollowUpQueue((e) => events.push(e));

  queue.enqueue({ sessionId: "s2", prompt: "排队项 A" });
  queue.enqueue({ sessionId: "s2", prompt: "排队项 B" });

  // 报错暂停后 drainNext 不盲发
  assert.equal(queue.pauseOnError("s2"), true);
  assert.equal(events.at(-1)?.reason, "paused_on_error");
  let dispatchCalls = 0;
  assert.equal(await queue.drainNext("s2", async () => { dispatchCalls += 1; }), false);
  assert.equal(dispatchCalls, 0);

  // 新入队解除暂停后，在 runWithInterruptGuard 保护窗口内 drainNext 被阻塞防双发
  queue.enqueue({ sessionId: "s2", prompt: "排队项 C" });
  await queue.runWithInterruptGuard("s2", async () => {
    assert.equal(await queue.drainNext("s2", async () => { dispatchCalls += 1; }), false);
  });
  assert.equal(dispatchCalls, 0);

  // 手动停止原子清空并广播 cleared_on_interrupt
  assert.equal(queue.clearOnInterrupt("s2"), true);
  assert.equal(events.at(-1)?.reason, "cleared_on_interrupt");
  assert.equal(events.at(-1)?.items.length, 0);
  assert.equal(queue.listSummaries("s2").length, 0);
});

test("集成：agy steer 默认入队、interrupt_and_send 原子防双发、DELETE 路由与 interrupt 清空", async () => {
  const sessionStore = new SessionStore([makeAgySession({ id: "sess_agy", status: "running", activeTurnId: "t1" })]);
  const queueEvents: SessionFollowUpQueuePayload[] = [];
  const followUpQueue = new SessionFollowUpQueue((p) => queueEvents.push(p));
  let adapterSteerCalls = 0;
  let adapterInterruptCalls = 0;
  const continuedPrompts: string[] = [];

  const ctx = {
    sessionStore,
    followUpQueue,
    startupOperations: new Map(),
    getSessionById: (id: string) => sessionStore.getSessionById(id),
    checkProviderBinding: () => undefined,
    runtimeAdapters: {
      isManaged: (provider?: string) => provider === "antigravity" || provider === "deveco-code",
      getManaged: () => ({ displayName: "Antigravity" }),
      get: () => ({
        providerType: "antigravity",
        interrupt: async (sessionId: string) => {
          adapterInterruptCalls += 1;
          return sessionStore.updateSession(sessionId, (s) => ({ ...s, status: "cancelled", activeTurnId: undefined }));
        },
        steer: async (session: RemoteSession, input: { prompt: string }) => {
          adapterSteerCalls += 1;
          // 模拟旧轮次在 steer 打断瞬间触发 completed 回调，验证不会并发双发队列项
          await followUpQueue.drainNext(session.id, async (q) => {
            continuedPrompts.push(q.prompt);
          });
          const updated = sessionStore.updateSession(session.id, (s) => ({
            ...s,
            status: "running",
            activeTurnId: "t2",
            latestPrompt: input.prompt,
          }));
          return { session: updated, turnId: "t2" };
        },
      }),
    },
    events: {
      emitSessionFollowUpQueue: (p: SessionFollowUpQueuePayload) => queueEvents.push(p),
    },
  } as unknown as SessionManagerContext;

  const controller = new SessionInterruptSteerController(ctx);
  const fakeSessionManager = {
    getSessionById: (id: string) => sessionStore.getSessionById(id),
    steerSessionWithResult: (input: Parameters<SessionInterruptSteerController["steerSessionWithResult"]>[0]) =>
      controller.steerSessionWithResult(input),
    cancelQueuedInput: (sid: string, qid: string) => followUpQueue.cancel(sid, qid),
  };
  const routeDeps = {
    sessionManager: fakeSessionManager,
    allowedFilesystemRoots: ["/tmp"],
    assistantSessionRuntime: {},
    sessionImportJobService: {},
    persistence: {},
  } as never;

  // 1. 缺省 deliveryMode 走排队，不触发 adapter.steer / interrupt
  const res1 = makeMockRes();
  await handleSessionActionRoutes(
    {
      req: Readable.from([JSON.stringify({ prompt: "排队追问 1", clientUserMessageId: "c1" })]),
      res: res1.res,
      url: "/sessions/sess_agy/steer",
      method: "POST",
    } as never,
    routeDeps,
  );
  const body1 = res1.read();
  assert.equal(body1.statusCode, 200);
  assert.equal(adapterSteerCalls, 0);
  assert.equal(adapterInterruptCalls, 0);
  const queued1 = body1.json?.queuedInput as { queueId: string; position: number };
  assert.equal(queued1.position, 1);

  // 2. 显式 followUp 同样入队不抛错
  const res2 = makeMockRes();
  await handleSessionActionRoutes(
    {
      req: Readable.from([JSON.stringify({ prompt: "排队追问 2", deliveryMode: "followUp" })]),
      res: res2.res,
      url: "/sessions/sess_agy/steer",
      method: "POST",
    } as never,
    routeDeps,
  );
  const body2 = res2.read();
  assert.equal(body2.statusCode, 200);
  const queued2 = body2.json?.queuedInput as { queueId: string; position: number };
  assert.equal(queued2.position, 2);

  // 3. DELETE /sessions/:id/queued-inputs/:queueId 取消第 2 条
  const resDel = makeMockRes();
  await handleSessionActionRoutes(
    {
      req: Readable.from([]),
      res: resDel.res,
      url: `/sessions/sess_agy/queued-inputs/${queued2.queueId}`,
      method: "DELETE",
    } as never,
    routeDeps,
  );
  const bodyDel = resDel.read();
  assert.equal(bodyDel.statusCode, 200);
  assert.equal(bodyDel.json?.cancelled, true);
  assert.equal((bodyDel.json?.queue as unknown[]).length, 1);

  // 4. 显式 interrupt_and_send 走原子打断重发，期间旧轮次收尾不并发双发队列项
  const resIntSend = makeMockRes();
  await handleSessionActionRoutes(
    {
      req: Readable.from([JSON.stringify({ prompt: "立即打断重发", deliveryMode: "interrupt_and_send" })]),
      res: resIntSend.res,
      url: "/sessions/sess_agy/steer",
      method: "POST",
    } as never,
    routeDeps,
  );
  const bodyIntSend = resIntSend.read();
  assert.equal(bodyIntSend.statusCode, 200);
  assert.equal(bodyIntSend.json?.queuedInput, undefined);
  assert.equal(adapterSteerCalls, 1);
  assert.equal(continuedPrompts.length, 0, "interrupt_and_send 期间严禁并发双发排队项");
  assert.equal(followUpQueue.listSummaries("sess_agy").length, 1, "默认不静默丢弃已有排队项");

  // 5. 手动停止 interruptSession 原子清空队列
  await controller.interruptSession("sess_agy");
  assert.equal(adapterInterruptCalls, 1);
  assert.equal(followUpQueue.listSummaries("sess_agy").length, 0);
  assert.equal(queueEvents.at(-1)?.reason, "cleared_on_interrupt");
});

test("P0/P1 回归：POST /queued-inputs/:queueId/send-now 完整保真、paused_on_error 续发、失败回滚与 drainNext 忙态不丢项", async (t) => {
  const tempWs = fs.mkdtempSync(path.join(os.tmpdir(), "rcodex-sendnow-"));
  t.after(() => fs.rmSync(tempWs, { recursive: true, force: true }));
  fs.mkdirSync(path.join(tempWs, "src"), { recursive: true });
  fs.writeFileSync(path.join(tempWs, "src", "app.ts"), "export const ok = true;\n", "utf8");

  const sessionStore = new SessionStore([
    makeAgySession({ id: "sess_sendnow", workspacePath: tempWs, status: "running", activeTurnId: "t1" }),
  ]);
  const queueEvents: SessionFollowUpQueuePayload[] = [];
  const followUpQueue = new SessionFollowUpQueue((p) => queueEvents.push(p));

  const longPrompt = `这是一条超过120字的完整长追问正文：${"保留完整细节与上下文锚点。".repeat(12)}`;
  assert.ok(longPrompt.length > 120);
  const sampleAttachments: SessionAttachment[] = [
    { id: "att_spec", name: "spec.pdf", path: path.join(tempWs, "spec.pdf"), size: 2048 } as SessionAttachment,
  ];
  const sampleRefs = [{ name: "app.ts", path: "src/app.ts", size: 24, modifiedAt: "2026-12-26T12:00:00.000Z" }];

  const receivedSteers: Array<{ prompt: string; attachments?: SessionAttachment[]; workspaceFileRefs?: unknown[] }> = [];
  const receivedContinues: Array<{ prompt: string; attachments?: SessionAttachment[]; workspaceFileRefs?: unknown[]; clientUserMessageId?: string }> = [];
  let failNextContinue = false;
  let failNextSteer = false;
  let drainDuringSteerCalls = 0;

  const ctx = {
    sessionStore,
    followUpQueue,
    startupOperations: new Map(),
    getSessionById: (id: string) => sessionStore.getSessionById(id),
    checkProviderBinding: () => undefined,
    continueSession: async (input: {
      sessionId: string;
      prompt: string;
      attachments?: SessionAttachment[];
      workspaceFileRefs?: unknown[];
      clientUserMessageId?: string;
    }) => {
      if (failNextContinue) {
        throw new Error("simulated_continue_failure");
      }
      receivedContinues.push({
        prompt: input.prompt,
        attachments: input.attachments,
        workspaceFileRefs: input.workspaceFileRefs,
        clientUserMessageId: input.clientUserMessageId,
      });
      return sessionStore.updateSession(input.sessionId, (s) => ({
        ...s,
        status: "running",
        activeTurnId: "t_cont",
        latestPrompt: input.prompt,
      }));
    },
    runtimeAdapters: {
      isManaged: (provider?: string) => provider === "antigravity",
      getManaged: () => ({ displayName: "Antigravity" }),
      get: () => ({
        providerType: "antigravity",
        interrupt: async (sessionId: string) =>
          sessionStore.updateSession(sessionId, (s) => ({ ...s, status: "cancelled", activeTurnId: undefined })),
        steer: async (
          session: RemoteSession,
          input: { prompt: string; attachments?: SessionAttachment[]; workspaceFileRefs?: unknown[] },
        ) => {
          if (failNextSteer) {
            const err = Object.assign(new Error("busy"), { code: "busy" });
            throw err;
          }
          receivedSteers.push({
            prompt: input.prompt,
            attachments: input.attachments,
            workspaceFileRefs: input.workspaceFileRefs,
          });
          // 验证运行中 send-now 持有 interruptGuard，期间 drainNext 绝不并发双发
          const drained = await followUpQueue.drainNext(session.id, async () => {
            drainDuringSteerCalls += 1;
          });
          assert.equal(drained, false);
          const updated = sessionStore.updateSession(session.id, (s) => ({
            ...s,
            status: "running",
            activeTurnId: "t_steered",
            latestPrompt: input.prompt,
          }));
          return { session: updated, turnId: "t_steered" };
        },
      }),
    },
    events: {
      emitSessionFollowUpQueue: (p: SessionFollowUpQueuePayload) => queueEvents.push(p),
    },
  } as unknown as SessionManagerContext;

  const controller = new SessionInterruptSteerController(ctx);
  const routeDeps = {
    sessionManager: {
      getSessionById: (id: string) => sessionStore.getSessionById(id),
      sendQueuedInputNow: (sid: string, qid: string) => controller.sendQueuedInputNow(sid, qid),
    },
    allowedFilesystemRoots: ["/tmp"],
    assistantSessionRuntime: {},
    sessionImportJobService: {},
    persistence: {},
  } as never;

  // 1. 入队两条带附件的完整消息
  const q1 = followUpQueue.enqueue({
    sessionId: "sess_sendnow",
    prompt: longPrompt,
    clientUserMessageId: "c_long_1",
    attachments: sampleAttachments,
    workspaceFileRefs: sampleRefs,
  });
  const q2 = followUpQueue.enqueue({
    sessionId: "sess_sendnow",
    prompt: `${longPrompt}#2`,
    clientUserMessageId: "c_long_2",
    attachments: sampleAttachments,
  });

  // 2. P1 回归：drainNext 忙态（canDispatch=false）不提前 shift()、不发 dequeued、不丢消息
  const eventCountBeforeBusyDrain = queueEvents.length;
  const busyDrained = await followUpQueue.drainNext(
    "sess_sendnow",
    async () => {
      assert.fail("忙态不得调用 dispatch");
    },
    () => false,
  );
  assert.equal(busyDrained, false);
  assert.equal(followUpQueue.listSummaries("sess_sendnow").length, 2);
  assert.equal(queueEvents.length, eventCountBeforeBusyDrain);

  // 2.5 P1 回归：running 态 send-now 当 adapter.steer 抛 session_steer_unavailable 时，原项必须完整恢复到原位
  failNextSteer = true;
  const eventsBeforeSteerFail = queueEvents.length;
  const resSteerFail = makeMockRes();
  await handleSessionActionRoutes(
    {
      req: Readable.from([]),
      res: resSteerFail.res,
      url: `/sessions/sess_sendnow/queued-inputs/${q1.item.queueId}/send-now`,
      method: "POST",
    } as never,
    routeDeps,
  );
  assert.equal(resSteerFail.read().statusCode, 409);
  assert.equal(resSteerFail.read().json?.error, "session_steer_unavailable");
  assert.equal(followUpQueue.listSummaries("sess_sendnow").length, 2, "running 态 steer 失败必须恢复原项");
  assert.equal(followUpQueue.listSummaries("sess_sendnow")[0]!.queueId, q1.item.queueId);
  assert.equal(queueEvents.length, eventsBeforeSteerFail, "running 态 steer 失败不得误广播 dequeued");
  failNextSteer = false;

  // 3. running 态对 q1 调用 POST /queued-inputs/:queueId/send-now -> 走 interrupt_and_send，完整保留 >120 字正文与附件
  const resRunning = makeMockRes();
  await handleSessionActionRoutes(
    {
      req: Readable.from([]),
      res: resRunning.res,
      url: `/sessions/sess_sendnow/queued-inputs/${q1.item.queueId}/send-now`,
      method: "POST",
    } as never,
    routeDeps,
  );
  const bodyRunning = resRunning.read();
  assert.equal(bodyRunning.statusCode, 200);
  assert.equal((bodyRunning.json?.queue as unknown[]).length, 1);
  assert.equal(drainDuringSteerCalls, 0);
  assert.equal(receivedSteers.length, 1);
  assert.equal(receivedSteers[0]!.prompt, longPrompt);
  assert.equal(receivedSteers[0]!.attachments?.length, 1);
  assert.equal(receivedSteers[0]!.workspaceFileRefs?.length, 1);

  // 4. 对已派发的 q1 再次调用 send-now -> 409 already_dispatched
  const resDup = makeMockRes();
  await handleSessionActionRoutes(
    {
      req: Readable.from([]),
      res: resDup.res,
      url: `/sessions/sess_sendnow/queued-inputs/${q1.item.queueId}/send-now`,
      method: "POST",
    } as never,
    routeDeps,
  );
  assert.equal(resDup.read().statusCode, 409);
  assert.equal(resDup.read().json?.error, "already_dispatched");

  // 5. 切入 failed + paused_on_error，先模拟 continueSession 抛错 -> 验证 q2 原位恢复不丢消息
  sessionStore.updateSession("sess_sendnow", (s) => ({ ...s, status: "failed", activeTurnId: undefined }));
  followUpQueue.pauseOnError("sess_sendnow");
  assert.equal(followUpQueue.isPaused("sess_sendnow"), true);

  failNextContinue = true;
  const eventsBeforeFail = queueEvents.length;
  const resFail = makeMockRes();
  await handleSessionActionRoutes(
    {
      req: Readable.from([]),
      res: resFail.res,
      url: `/sessions/sess_sendnow/queued-inputs/${q2.item.queueId}/send-now`,
      method: "POST",
    } as never,
    routeDeps,
  );
  assert.equal(resFail.read().statusCode, 409);
  assert.equal(followUpQueue.listSummaries("sess_sendnow").length, 1, "派发失败必须恢复原项，禁止丢消息");
  assert.equal(followUpQueue.listSummaries("sess_sendnow")[0]!.queueId, q2.item.queueId);
  assert.equal(queueEvents.length, eventsBeforeFail, "派发失败不得误广播 dequeued");

  // 6. 恢复正常后在 paused_on_error 态调用 send-now -> 走 continueSession 完整送达并解除 paused 锁
  failNextContinue = false;
  const resPaused = makeMockRes();
  await handleSessionActionRoutes(
    {
      req: Readable.from([]),
      res: resPaused.res,
      url: `/sessions/sess_sendnow/queued-inputs/${q2.item.queueId}/send-now`,
      method: "POST",
    } as never,
    routeDeps,
  );
  const bodyPaused = resPaused.read();
  assert.equal(bodyPaused.statusCode, 200);
  assert.equal((bodyPaused.json?.queue as unknown[]).length, 0);
  assert.equal(followUpQueue.isPaused("sess_sendnow"), false);
  assert.equal(receivedContinues.length, 1);
  assert.equal(receivedContinues[0]!.prompt, `${longPrompt}#2`);
  assert.equal(receivedContinues[0]!.attachments?.length, 1);
  assert.equal(receivedContinues[0]!.clientUserMessageId, "c_long_2");
});
