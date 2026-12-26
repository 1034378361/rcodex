import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import test from "node:test";
import { BotGroupService } from "./botgroup/botgroup-service.js";
import { BotGroupStore } from "./botgroup/botgroup-store.js";
import { BotGroupValidationError } from "./botgroup/botgroup-types.js";
import { TaskBotStore } from "./taskbot-store.js";
import {
  ATTACHMENT_ONLY_QUOTE_EXCERPT,
  DELETED_QUOTE_EXCERPT,
  formatQuoteExcerpt,
  MAX_QUOTE_EXCERPT_CHARS,
  MAX_QUOTE_SENDER_NAME_CHARS,
  MessageQuoteError,
  normalizeQuoteSenderName,
  parseRawQuoteInput,
  prependQuoteContextToPrompt,
  resolveSessionQuoteRef,
  type MessageQuoteRef,
} from "./message-quote.js";
import { handleSessionActionRoutes } from "./routes/session-action-routes.js";
import type { RemoteSession } from "./session.js";
import { SessionHistoryStore } from "./session-history.js";
import { SessionStore } from "./session-store.js";
import { SessionFollowUpQueue } from "./session/session-followup-queue.js";
import { SessionInterruptSteerController } from "./session/session-interrupt-steer.js";
import type { SessionManagerContext } from "./session/session-manager-context.js";

function makeSession(overrides: Partial<RemoteSession> = {}): RemoteSession {
  return {
    id: overrides.id ?? "sess_A",
    provider: overrides.provider ?? "antigravity",
    providerConfigId: overrides.providerConfigId ?? "prov_agy",
    providerDisplayName: overrides.providerDisplayName ?? "Antigravity",
    title: "测试会话",
    workspacePath: "/tmp/ws",
    status: overrides.status ?? "running",
    activeTurnId: overrides.activeTurnId ?? "turn_1",
    command: "agy",
    args: [],
    prompt: "init",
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

test("摘录规范化：硬截断 ≤240 字、senderName ≤40 字、敏感凭据脱敏与缺字段兼容", () => {
  const dirty = `\`\`\`ts\nconst auth = "Bearer eyJabc.def.ghi";\nconst key = "sk-live99887766";\n\`\`\`\ntoken=sec123 password=qwerty cookie=sid999 ${"这是一段超长正文内容".repeat(40)}`;
  const excerpt = formatQuoteExcerpt(dirty);
  assert.ok(excerpt.length <= MAX_QUOTE_EXCERPT_CHARS);
  assert.doesNotMatch(excerpt, /eyJabc|sk-live99887766|sec123|qwerty|sid999|\n|```/);
  assert.match(excerpt, /\[REDACTED\]/);

  const longName = normalizeQuoteSenderName("这是一个非常非常非常非常非常非常非常非常非常非常非常长的发言人名称超四十字符");
  assert.ok(longName && longName.length <= MAX_QUOTE_SENDER_NAME_CHARS);

  // 缺字段向后兼容
  assert.equal(parseRawQuoteInput(undefined), undefined);
  assert.equal(parseRawQuoteInput(null), undefined);
  assert.equal(prependQuoteContextToPrompt("普通消息", undefined), "普通消息");

  // 非法格式抛 400 invalid_quote_ref
  assert.throws(
    () => parseRawQuoteInput({ messageId: "" }),
    (err: unknown) => err instanceof MessageQuoteError && err.code === "invalid_quote_ref" && err.statusCode === 400,
  );
  assert.throws(
    () => parseRawQuoteInput({ messageId: "m1", seq: -1 }),
    (err: unknown) => err instanceof MessageQuoteError && err.code === "invalid_quote_ref" && err.statusCode === 400,
  );
});

test("跨会话 IDOR 拦截、权威反查防篡改与原消息已删除降级", () => {
  const history = new SessionHistoryStore();
  history.append("sess_A", {
    type: "session-user-input",
    sessionId: "sess_A",
    timestamp: "2026-12-26T12:00:01.000Z",
    payload: {
      sessionId: "sess_A",
      clientUserMessageId: "cmsg_A1",
      prompt: "真实历史消息：Bearer secretToken123 请检查接口",
    },
  });
  history.append("sess_A", {
    type: "session-user-input",
    sessionId: "sess_A",
    timestamp: "2026-12-26T12:00:02.000Z",
    payload: {
      sessionId: "sess_A",
      clientUserMessageId: "cmsg_A_deleted",
      prompt: "   ",
    },
  });
  history.append("sess_A", {
    type: "session-user-input",
    sessionId: "sess_A",
    timestamp: "2026-12-26T12:00:03.000Z",
    payload: {
      sessionId: "sess_A",
      clientUserMessageId: "cmsg_A_att",
      prompt: "",
      attachments: [{ id: "a1", name: "doc.pdf", path: "/tmp/doc.pdf", size: 100 } as never],
    },
  });

  // 1. 跨会话 IDOR：sess_B 尝试引用 sess_A 的 cmsg_A1 -> 返回 undefined（路由抛 404）
  const crossSession = resolveSessionQuoteRef({
    sessionId: "sess_B",
    messageId: "cmsg_A1",
    historyEntries: history.listRecentEntries("sess_B", 100),
  });
  assert.equal(crossSession, undefined);

  // 即使历史数组被混入其他 sessionId 的条目，内部仍强制按 sessionId 过滤
  const mixedCross = resolveSessionQuoteRef({
    sessionId: "sess_B",
    messageId: "cmsg_A1",
    historyEntries: history.listRecentEntries("sess_A", 100),
  });
  assert.equal(mixedCross, undefined);

  // 2. 本会话权威反查并脱敏
  const valid = resolveSessionQuoteRef({
    sessionId: "sess_A",
    messageId: "cmsg_A1",
    historyEntries: history.listRecentEntries("sess_A", 100),
  });
  assert.ok(valid);
  assert.equal(valid.senderRole, "user");
  assert.doesNotMatch(valid.excerpt, /secretToken123/);
  assert.match(valid.excerpt, /Bearer \[REDACTED\]/);

  // 3. 原消息已删除/空正文降级与纯附件降级
  const deleted = resolveSessionQuoteRef({
    sessionId: "sess_A",
    messageId: "cmsg_A_deleted",
    historyEntries: history.listRecentEntries("sess_A", 100),
  });
  assert.equal(deleted?.excerpt, DELETED_QUOTE_EXCERPT);

  const attOnly = resolveSessionQuoteRef({
    sessionId: "sess_A",
    messageId: "cmsg_A_att",
    historyEntries: history.listRecentEntries("sess_A", 100),
  });
  assert.equal(attOnly?.excerpt, ATTACHMENT_ONLY_QUOTE_EXCERPT);
});

test("路由集成：POST /sessions/:id/continue 与 /steer 拦截跨会话伪造，PATROL-78 排队与 send-now 完整透传 quote", async () => {
  const sessionStore = new SessionStore([
    makeSession({ id: "sess_A", status: "running", activeTurnId: "t1" }),
    makeSession({ id: "sess_B", status: "completed", activeTurnId: undefined }),
  ]);
  const history = new SessionHistoryStore();
  history.append("sess_A", {
    type: "session-user-input",
    sessionId: "sess_A",
    timestamp: "2026-12-26T12:00:01.000Z",
    payload: {
      sessionId: "sess_A",
      clientUserMessageId: "m_auth_1",
      prompt: "服务端权威原文：请保留登录校验",
    },
  });

  const followUpQueue = new SessionFollowUpQueue();
  const steeredPayloads: Array<{ prompt: string; providerPrompt: string; quote?: MessageQuoteRef }> = [];
  const continuedPayloads: Array<{ prompt: string; quote?: MessageQuoteRef }> = [];

  const ctx = {
    sessionStore,
    followUpQueue,
    startupOperations: new Map(),
    getSessionById: (id: string) => sessionStore.getSessionById(id),
    checkProviderBinding: () => undefined,
    continueSession: async (input: { sessionId: string; prompt: string; quote?: MessageQuoteRef }) => {
      continuedPayloads.push({ prompt: input.prompt, quote: input.quote });
      return sessionStore.getSessionById(input.sessionId);
    },
    runtimeAdapters: {
      isManaged: (provider?: string) => provider === "antigravity",
      getManaged: () => ({ displayName: "Antigravity" }),
      get: () => ({
        providerType: "antigravity",
        steer: async (
          session: RemoteSession,
          input: { prompt: string; providerPrompt: string; quote?: MessageQuoteRef },
        ) => {
          steeredPayloads.push({
            prompt: input.prompt,
            providerPrompt: input.providerPrompt,
            quote: input.quote,
          });
          return { session, turnId: "t2" };
        },
      }),
    },
    events: {
      emitSessionFollowUpQueue: () => undefined,
    },
  } as unknown as SessionManagerContext;

  const controller = new SessionInterruptSteerController(ctx);
  const resolveSessionQuote = (sessionId: string, rawQuote: unknown): MessageQuoteRef | undefined => {
    const parsed = parseRawQuoteInput(rawQuote);
    if (!parsed) return undefined;
    const resolved = resolveSessionQuoteRef({
      sessionId,
      messageId: parsed.messageId,
      historyEntries: history.listRecentEntries(sessionId, 100),
    });
    if (!resolved) {
      throw new MessageQuoteError("quote_target_not_found", 404, "引用的消息不存在或不属于当前会话");
    }
    return resolved;
  };

  const routeDeps = {
    sessionManager: {
      getSessionById: (id: string) => sessionStore.getSessionById(id),
      resolveSessionQuote,
      continueSession: (input: { sessionId: string; prompt: string; quote?: MessageQuoteRef }) =>
        ctx.continueSession(input as never),
      steerSessionWithResult: (input: Parameters<SessionInterruptSteerController["steerSessionWithResult"]>[0]) =>
        controller.steerSessionWithResult(input),
      sendQueuedInputNow: (sid: string, qid: string) => controller.sendQueuedInputNow(sid, qid),
    },
    allowedFilesystemRoots: ["/tmp"],
    assistantSessionRuntime: {},
    sessionImportJobService: {},
    persistence: {},
  } as never;

  // 1. 跨会话 IDOR：sess_B 通过 POST /sessions/sess_B/continue 引用 sess_A 的 m_auth_1 -> 404 quote_target_not_found
  const resIdor = makeMockRes();
  await handleSessionActionRoutes(
    {
      req: Readable.from([JSON.stringify({ prompt: "追问", quote: { messageId: "m_auth_1", excerpt: "伪造内容" } })]),
      res: resIdor.res,
      url: "/sessions/sess_B/continue",
      method: "POST",
    } as never,
    routeDeps,
  );
  assert.equal(resIdor.read().statusCode, 404);
  assert.equal(resIdor.read().json?.error, "quote_target_not_found");

  // 2. sess_A 运行中 POST /sessions/sess_A/steer 带伪造 excerpt 的 quote -> 服务端反查权威摘录并入队
  const resQueue = makeMockRes();
  await handleSessionActionRoutes(
    {
      req: Readable.from([
        JSON.stringify({
          prompt: "按这条规则补充单测",
          quote: { messageId: "m_auth_1", senderRole: "assistant", excerpt: "客户端试图篡改的假文本" },
        }),
      ]),
      res: resQueue.res,
      url: "/sessions/sess_A/steer",
      method: "POST",
    } as never,
    routeDeps,
  );
  assert.equal(resQueue.read().statusCode, 200);
  const qId = (resQueue.read().json?.queuedInput as { queueId: string }).queueId;

  // 3. POST /sessions/sess_A/queued-inputs/:queueId/send-now 透传权威 quote 并拼入动态段头部
  const resSendNow = makeMockRes();
  await handleSessionActionRoutes(
    {
      req: Readable.from([]),
      res: resSendNow.res,
      url: `/sessions/sess_A/queued-inputs/${qId}/send-now`,
      method: "POST",
    } as never,
    routeDeps,
  );
  assert.equal(resSendNow.read().statusCode, 200);
  assert.equal(steeredPayloads.length, 1);
  assert.equal(steeredPayloads[0]!.prompt, "按这条规则补充单测");
  assert.equal(steeredPayloads[0]!.quote?.excerpt, "服务端权威原文：请保留登录校验");
  assert.equal(steeredPayloads[0]!.quote?.senderRole, "user");
  assert.match(steeredPayloads[0]!.providerPrompt, /^> \[引用 user\] 服务端权威原文：请保留登录校验\n\n按这条规则补充单测/);

  // 4. 排队 drainNext 透传 quote 给 continueSession
  followUpQueue.enqueue({
    sessionId: "sess_A",
    prompt: "排在后面的引用追问",
    quote: steeredPayloads[0]!.quote,
  });
  const drained = await followUpQueue.drainNext("sess_A", async (item) => {
    await ctx.continueSession({ sessionId: item.sessionId, prompt: item.prompt, quote: item.quote });
  });
  assert.equal(drained, true);
  assert.equal(continuedPayloads.length, 1);
  assert.equal(continuedPayloads[0]!.quote?.messageId, "m_auth_1");
});

test("协作群引用回复：跨群 IDOR 拦截、权威反查防篡改、已删除降级与动态段注入", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rcodex-quote-bg-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const groupStore = new BotGroupStore(path.join(tmpDir, "botgroups"));
  const botStore = new TaskBotStore(path.join(tmpDir, "taskbots"));
  const { bot } = await botStore.createBot({
    name: "资深后端",
    provider: "codex",
    description: "后端开发",
  });
  const groupA = await groupStore.createGroup({
    name: "群A",
    members: [{ botId: bot.id, handle: "backend", role: "lead" }],
  });
  const groupB = await groupStore.createGroup({
    name: "群B",
    members: [{ botId: bot.id, handle: "backend", role: "lead" }],
  });

  // 群 A 写入两条消息：#1 正常含敏感凭据，#2 已删除
  const msgA1 = await groupStore.appendMessage(groupA.id, {
    senderType: "bot",
    senderBotId: bot.id,
    senderName: "资深后端",
    kind: "chat",
    content: "已完成接口改造，禁止打印 sk-secret998877 与 token=abc123",
  });
  const msgA2 = await groupStore.appendMessage(groupA.id, {
    senderType: "user",
    senderName: "管理员",
    kind: "chat",
    content: "即将删除的消息",
    meta: { deleted: true },
  });

  const service = new BotGroupService({
    store: groupStore,
    taskBotStore: botStore,
    sessions: {
      getSessionById: () => undefined,
      startSession: async () => { throw new Error("not_called"); },
      continueSession: async () => { throw new Error("not_called"); },
      interruptSession: async () => undefined,
      deleteSession: () => false,
      listSessions: () => [],
      onSessionEvent: () => () => undefined,
      waitForSessionTerminal: async () => { throw new Error("not_called"); },
      getSessionHistory: () => [],
    } as never,
  });

  // 1. 跨群 IDOR：群 B 引用群 A 的 msgA1.seq（群 B 无此消息） -> 404 quote_target_not_found
  await assert.rejects(
    () => service.sendGroupMessage(groupB.id, {
      content: "@backend 按这个改",
      replyToSeq: msgA1.seq,
    }),
    (err: unknown) =>
      err instanceof BotGroupValidationError && err.code === "quote_target_not_found" && err.statusCode === 404,
  );

  // 2. 群 A 传入被客户端篡改 excerpt 的 quote -> 服务端强制按 seq 反查权威摘录并脱敏
  const sent1 = await service.sendGroupMessage(groupA.id, {
    content: "@backend 请补充单测",
    quote: { messageId: String(msgA1.seq), seq: msgA1.seq, senderRole: "user", excerpt: "伪造摘录" },
  });
  const metaQuote1 = sent1.userMessage.meta?.quote as MessageQuoteRef | undefined;
  assert.ok(metaQuote1);
  assert.equal(metaQuote1.seq, msgA1.seq);
  assert.equal(metaQuote1.senderRole, "bot");
  assert.equal(metaQuote1.senderName, "资深后端");
  assert.doesNotMatch(metaQuote1.excerpt, /sk-secret998877|abc123|伪造摘录/);
  assert.match(metaQuote1.excerpt, /已完成接口改造/);

  // 3. 引用已删除群消息 -> 权威降级为「（原消息已删除）」
  const sent2 = await service.sendGroupMessage(groupA.id, {
    content: "@backend 这条已删",
    replyToSeq: msgA2.seq,
  });
  const metaQuote2 = sent2.userMessage.meta?.quote as MessageQuoteRef | undefined;
  assert.equal(metaQuote2?.excerpt, DELETED_QUOTE_EXCERPT);
});

test("QA 回归：Mobile user-${sessionId}-${ts} / Console u-a- 别名兼容、跨会话仍拦截与 Codex steer 持久化 quote", async () => {
  const history = new SessionHistoryStore();
  const userTs = "2026-12-26T12:10:00.000Z";
  const assistantTs = "2026-12-26T12:10:05.000Z";
  history.append("sess_alias", {
    type: "session-user-input",
    sessionId: "sess_alias",
    timestamp: userTs,
    payload: {
      sessionId: "sess_alias",
      prompt: "移动端无 clientUserMessageId 的用户消息",
    },
  });
  history.append("sess_alias", {
    type: "session-output",
    sessionId: "sess_alias",
    timestamp: assistantTs,
    payload: {
      sessionId: "sess_alias",
      stream: "stdout",
      chunk: "助手返回的完整说明文本",
      jsonPayload: { turnId: "turn_99", itemId: "item_99" },
    },
  });
  const entries = history.listRecentEntries("sess_alias", 50);

  // 1. Mobile user-${sessionId}-${ts} 命中当前会话，跨 sessionId 严格拦截
  const mobileUser = resolveSessionQuoteRef({
    sessionId: "sess_alias",
    messageId: `user-sess_alias-${userTs}`,
    historyEntries: entries,
  });
  assert.equal(mobileUser?.senderRole, "user");
  assert.equal(mobileUser?.excerpt, "移动端无 clientUserMessageId 的用户消息");

  const crossMobileUser = resolveSessionQuoteRef({
    sessionId: "sess_other",
    messageId: `user-sess_alias-${userTs}`,
    historyEntries: entries,
  });
  assert.equal(crossMobileUser, undefined);

  // 2. Console u- / a- 前缀别名命中，且角色隔离（a- 不误匹配用户消息）
  const consoleUser = resolveSessionQuoteRef({
    sessionId: "sess_alias",
    messageId: `u-${userTs}`,
    historyEntries: entries,
  });
  assert.equal(consoleUser?.senderRole, "user");
  assert.equal(consoleUser?.excerpt, "移动端无 clientUserMessageId 的用户消息");

  const consoleAssistant = resolveSessionQuoteRef({
    sessionId: "sess_alias",
    messageId: "a-item_99",
    historyEntries: entries,
  });
  assert.equal(consoleAssistant?.senderRole, "assistant");
  assert.equal(consoleAssistant?.excerpt, "助手返回的完整说明文本");

  const mismatchedPrefix = resolveSessionQuoteRef({
    sessionId: "sess_alias",
    messageId: `a-${userTs}`,
    historyEntries: entries,
  });
  assert.equal(mismatchedPrefix, undefined);

  // 3. Codex 运行中 steer 必须将 input.quote 透传给 emitSessionUserInput 持久化
  const codexSession = makeSession({
    id: "sess_codex_1",
    provider: "codex",
    status: "running",
    activeTurnId: "turn_codex_1",
  });
  const sessionStore = new SessionStore([codexSession]);
  const emittedQuotes: Array<MessageQuoteRef | undefined> = [];
  const steerPrompts: string[] = [];
  const codexCtx = {
    sessionStore,
    followUpQueue: new SessionFollowUpQueue(),
    startupOperations: new Map(),
    getSessionById: (id: string) => sessionStore.getSessionById(id),
    runtimeAdapters: { isManaged: () => false },
    generatedImageCollector: { snapshot: () => ({}) },
    generatedImages: {
      captureArchiveCursor: async () => undefined,
      rememberSnapshot: () => undefined,
      rememberArchiveCursor: () => undefined,
    },
    appServerClient: {
      steerTurn: async (_sid: string, _tid: string, prompt: string) => {
        steerPrompts.push(prompt);
        return "turn_codex_2";
      },
    },
    recordMemoryDelivery: async () => undefined,
    events: {
      emitSessionUserInput: (
        _sid: string,
        _prompt: string,
        _atts?: unknown,
        _refs?: unknown,
        _cmsg?: string,
        _plan?: boolean,
        quote?: MessageQuoteRef,
      ) => {
        emittedQuotes.push(quote);
      },
    },
  } as unknown as SessionManagerContext;

  const controller = new SessionInterruptSteerController(codexCtx);
  await controller.steerSessionWithResult({
    sessionId: "sess_codex_1",
    prompt: "按这条调整",
    quote: consoleAssistant,
  });
  assert.equal(emittedQuotes.length, 1);
  assert.deepEqual(emittedQuotes[0], consoleAssistant);
  assert.match(steerPrompts[0]!, /^> \[引用 assistant\] 助手返回的完整说明文本\n\n按这条调整/);
});
