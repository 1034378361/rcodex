import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import test from "node:test";
import { DeliverablesIndex } from "../office/deliverables-index.js";
import {
  buildBwrapArgsForTurnDir,
  buildCodexSideChatSandboxPolicy,
  resolveSideChatDriverAvailability,
  streamOpenAiSideChat,
} from "./side-chat-adapters.js";
import {
  isWithinManagedSideChatSubtree,
  readAuthorizedWorkspaceExcerpt,
  readFileNoFollowVerified,
  SideChatDraftManager,
} from "./side-chat-file-reader.js";
import { handleSideChatHttpRoute } from "./side-chat-routes.js";
import { runAgyAcpProcess, SIDE_CHAT_AGY_REQUEST_TIMEOUT_MS } from "./side-chat-agy-acp.js";
import { sideChatStorageDir } from "./side-chat-disk-store.js";
import { createSideChatRealAdapters, SIDE_CHAT_CODEX_REQUEST_TIMEOUT_MS } from "./side-chat-real-adapters.js";
import { trimSideChatMessagesToBudget } from "./side-chat-runner.js";
import { SideChatService, type SideChatTargetContext } from "./side-chat-service.js";
import { ACTIVE_MESSAGES_FILE, MESSAGE_INDEX_FILE } from "../botgroup/botgroup-message-file-references.js";
import { BotGroupStore } from "../botgroup/botgroup-store.js";
import { TaskBotStore } from "../taskbot-store.js";
import { readPrimaryThreadMetaReadOnly, resolveTaskBotPrimaryThreadPath } from "./side-chat-file-reader.js";
import { readBotGroupSideChatSnapshot, readTaskBotSideChatSnapshot } from "./side-chat-snapshot.js";
import {
  doesCachedAntigravityQuotaAllowCall,
  mapSideChatDriverKind,
  resolveSideChatFeatureFlags,
  SIDE_CHAT_DRAFT_FILE_MAX_BYTES,
  SIDE_CHAT_DRAFT_TTL_MS,
  SIDE_CHAT_MAX_OUTPUT_TOKENS,
  SIDE_CHAT_TIMEOUT_MS,
  SideChatError,
  type SideChatInferenceAdapter,
} from "./side-chat-types.js";

const PAGE_A = "page_alpha_1234567890";
const PAGE_B = "page_beta__1234567890";

async function invokeRoute(
  service: SideChatService,
  input: {
    method: string;
    path: string;
    query?: string;
    headers?: Record<string, string>;
    body?: unknown;
    authorized?: boolean;
    principalId?: string;
  },
) {
  let statusCode = 0;
  let respHeaders: Record<string, string> = {};
  const chunks: Buffer[] = [];
  const req = new Readable({ read() { this.push(null); } }) as unknown as http.IncomingMessage;
  req.headers = Object.fromEntries(
    Object.entries({ "x-side-chat-page-id": PAGE_A, ...input.headers }).map(([k, v]) => [k.toLowerCase(), v]),
  );
  const res = {
    writeHead(code: number, hdrs?: Record<string, string | number>) {
      statusCode = code;
      if (hdrs) {
        for (const [k, v] of Object.entries(hdrs)) respHeaders[k.toLowerCase()] = String(v);
      }
      return this;
    },
    write(chunk: string | Buffer) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      return true;
    },
    end(chunk?: string | Buffer) {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      return this;
    },
  } as unknown as http.ServerResponse;

  const url = new URL(`http://127.0.0.1${input.path}${input.query ? `?${input.query}` : ""}`);
  await handleSideChatHttpRoute({
    req,
    res,
    method: input.method,
    pathname: url.pathname,
    searchParams: url.searchParams,
    authorized: input.authorized ?? true,
    principalId: input.principalId ?? "user:admin",
    readBody: async () => input.body ?? {},
    service,
  });
  const text = Buffer.concat(chunks).toString("utf8");
  const json = respHeaders["content-type"]?.includes("application/json") && text
    ? JSON.parse(text) as Record<string, unknown>
    : undefined;
  return { statusCode, headers: respHeaders, text, json };
}

test("默认特性开关：五主力驱动全部默认开启免配置、仍支持环境变量回退且缺宿主隔离返 503", () => {
  const flags = resolveSideChatFeatureFlags({});
  assert.equal(flags.enabled, true);
  assert.equal(flags.drivers["openai-compatible"], true);
  assert.equal(flags.drivers["pi-agent"], true);
  assert.equal(flags.drivers["claude-code"], true);
  assert.equal(flags.drivers.codex, true);
  assert.equal(flags.drivers.antigravity, true);
  assert.equal(flags.drivers["deveco-code"], false);
  assert.equal(flags.drivers["deepseek-harness"], false);

  const codexDisabledByEnv = resolveSideChatDriverAvailability({
    driver: "codex",
    flags: resolveSideChatFeatureFlags({ RCODEX_SIDE_CHAT_DRIVER_CODEX: "false" }),
    hasAdapter: true,
    sandbox: { available: true, kind: "bwrap" },
  });
  assert.equal(codexDisabledByEnv.available, false);

  const agyNoSandbox = resolveSideChatDriverAvailability({
    driver: "antigravity",
    flags,
    hasAdapter: true,
    sandbox: { available: false, kind: "none" },
  });
  assert.equal(agyNoSandbox.available, false);
  assert.equal(agyNoSandbox.reasonCode, "side_chat_sandbox_unavailable");

  const disabledAll = resolveSideChatDriverAvailability({
    driver: "openai-compatible",
    flags: { ...flags, enabled: false },
    hasAdapter: true,
  });
  assert.equal(disabledAll.available, false);
  assert.equal(disabledAll.reasonCode, "side_chat_disabled");
});

test("首工具帧早停：Responses 与 Chat Completions 遇到首个工具帧立即中止上游", async () => {
  let respFramesRead = 0;
  let respAborted = false;
  const respFrames = [
    'data: {"type":"response.output_text.delta","delta":"先回答"}\n\n',
    'data: {"type":"response.output_item.added","output_index":0,"item":{"type":"function_call","name":"exec"}}\n\n',
    'data: {"type":"response.function_call_arguments.delta","delta":"{\\"cmd\\":\\"ls\\"}"}\n\n',
    'data: {"type":"response.completed","response":{"status":"completed"}}\n\n',
  ];
  const respFetch = async () => new Response(new ReadableStream({
    start(ctrl) {
      for (const f of respFrames) { respFramesRead += 1; ctrl.enqueue(new TextEncoder().encode(f)); }
      ctrl.close();
    },
    cancel() { respAborted = true; },
  }), { status: 200, headers: { "content-type": "text/event-stream" } });

  const respRes = await streamOpenAiSideChat(
    {
      driver: "openai-compatible",
      instructions: "只读",
      messages: [{ role: "user", content: "执行 ls" }],
      maxOutputTokens: 256,
      signal: new AbortController().signal,
      onDelta: () => {},
    },
    { baseUrl: "http://mock.invalid", apiKey: "dummy", model: "m1", protocol: "responses" },
    respFetch as unknown as typeof fetch,
  );
  assert.equal(respAborted, true);
  assert.equal(respRes.guardrail?.code, "read_only");
  assert.equal(respRes.text, "先回答");
  assert.ok(respFramesRead <= 4);

  let chatAborted = false;
  const chatFetch = async () => new Response(new ReadableStream({
    start(ctrl) {
      ctrl.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"name":"sh"}}]}}]}\n\n'));
      ctrl.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"不应到达"}}]}\n\n'));
      ctrl.close();
    },
    cancel() { chatAborted = true; },
  }), { status: 200, headers: { "content-type": "text/event-stream" } });

  const chatRes = await streamOpenAiSideChat(
    {
      driver: "openai-compatible",
      instructions: "只读",
      messages: [{ role: "user", content: "run" }],
      maxOutputTokens: 256,
      signal: new AbortController().signal,
      onDelta: () => {},
    },
    { baseUrl: "http://mock.invalid", apiKey: "dummy", model: "m1", protocol: "chat_completions" },
    chatFetch as unknown as typeof fetch,
  );
  assert.equal(chatAborted, true);
  assert.equal(chatRes.guardrail?.code, "read_only");
  assert.equal(chatRes.text, "");
});

test("五端点契约、单线程忙拒绝、幂等、afterEventId=0 首拉、免 If-Match 自动中止删除", async () => {
  let adapterCalls = 0;
  let releasePending!: () => void;
  const adapter: SideChatInferenceAdapter = {
    driver: "openai-compatible",
    supportsDraftFiles: false,
    checkAvailability: () => ({ available: true }),
    async run(input) {
      adapterCalls += 1;
      input.onDelta("你好");
      await new Promise<void>((resolve) => {
        releasePending = resolve;
        input.signal.addEventListener("abort", () => resolve(), { once: true });
      });
      if (input.signal.aborted) throw new Error("aborted");
      input.onDelta("，已完成");
      return { text: "你好，已完成", executionMode: "stateless_snapshot", model: "mock-1", usage: { inputTokens: 12, outputTokens: 6 } };
    },
  };

  const botDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-sc-http-"));
  try {
    const service = new SideChatService({
      adapters: { "openai-compatible": adapter },
      resolveTarget: async () => ({
        authorized: true,
        driver: "openai-compatible",
        model: "mock-1",
        botName: "助手",
        botDir,
        contextEpoch: 1,
        boundProjectId: "proj-a",
      }),
    });

    // 未鉴权 401；省略 pageId 允许通过（v2 去 pageId）；携带非法非空 pageId 仍返 400
    assert.equal((await invokeRoute(service, { method: "GET", path: "/side-chats", authorized: false })).statusCode, 401);
    assert.equal((await invokeRoute(service, { method: "GET", path: "/side-chats", query: "scopeType=taskbot&scopeId=bot-1", headers: { "x-side-chat-page-id": "" } })).statusCode, 200);
    assert.equal((await invokeRoute(service, { method: "GET", path: "/side-chats", headers: { "x-side-chat-page-id": "bad" } })).statusCode, 400);

    // 首发 POST 202 + no-store
    const post1 = await invokeRoute(service, {
      method: "POST",
      path: "/side-chats/turns",
      body: { scopeType: "taskbot", scopeId: "bot-1", clientRequestId: "req-1", prompt: "解释一下", expectedContextEpoch: 1 },
    });
    assert.equal(post1.statusCode, 202);
    assert.equal(post1.headers["cache-control"], "no-store");
    const sideChatId = String(post1.json!.sideChatId);
    const turnId = String(post1.json!.turnId);

    // 同键同载荷幂等重放不重复调用模型
    const postDup = await invokeRoute(service, {
      method: "POST",
      path: "/side-chats/turns",
      body: { scopeType: "taskbot", scopeId: "bot-1", clientRequestId: "req-1", prompt: "解释一下", expectedContextEpoch: 1 },
    });
    assert.equal(postDup.statusCode, 202);
    assert.equal(postDup.json!.turnId, turnId);
    assert.equal(adapterCalls, 1);

    // 同键异载荷 409
    const postConflict = await invokeRoute(service, {
      method: "POST",
      path: "/side-chats/turns",
      body: { scopeType: "taskbot", scopeId: "bot-1", clientRequestId: "req-1", prompt: "换个问题", expectedContextEpoch: 1 },
    });
    assert.equal(postConflict.statusCode, 409);

    // 他页同线程并发 -> 409 side_chat_busy（仅同一生成中线程互斥）
    const busyOtherPage = await invokeRoute(service, {
      method: "POST",
      path: "/side-chats/turns",
      headers: { "x-side-chat-page-id": PAGE_B },
      body: { scopeType: "taskbot", scopeId: "bot-1", sideChatId, clientRequestId: "req-2", prompt: "并发问题", expectedContextEpoch: 1 },
    });
    assert.equal(busyOtherPage.statusCode, 409);
    assert.equal(busyOtherPage.json!.errorCode, "side_chat_busy");

    // afterEventId=0 环首 1 正常首拉（Relay JSON 模式）
    const poll0 = await invokeRoute(service, {
      method: "GET",
      path: `/side-chats/${sideChatId}/stream`,
      query: "afterEventId=0",
      headers: { accept: "application/json" },
    });
    assert.equal(poll0.statusCode, 200);
    assert.equal((poll0.json!.events as Array<{ id: number }>)[0]?.id, 1);

    // 超前游标 -> 409 side_chat_resync_required
    const pollAhead = await invokeRoute(service, {
      method: "GET",
      path: `/side-chats/${sideChatId}/stream`,
      query: "afterEventId=999",
      headers: { accept: "application/json" },
    });
    assert.equal(pollAhead.statusCode, 409);
    assert.equal(pollAhead.json!.errorCode, "side_chat_resync_required");

    // 完成本轮并校验 SSE 终态
    releasePending();
    await service.waitForIdle();
    const sse = await invokeRoute(service, {
      method: "GET",
      path: `/side-chats/${sideChatId}/stream`,
      query: "afterEventId=0",
      headers: { accept: "text/event-stream" },
    });
    assert.equal(sse.statusCode, 200);
    assert.match(sse.text, /event: side_chat\.completed/);

    // 空闲线程携带陈旧 expectedRevision 仍允许连续发送
    const staleRevPost = await invokeRoute(service, {
      method: "POST",
      path: "/side-chats/turns",
      body: {
        scopeType: "taskbot",
        scopeId: "bot-1",
        sideChatId,
        expectedRevision: 0,
        clientRequestId: "req-stale-rev",
        prompt: "继续追问",
        expectedContextEpoch: 1,
      },
    });
    assert.equal(staleRevPost.statusCode, 202);
    releasePending();
    await service.waitForIdle();

    // v2 DELETE 免 If-Match 与 confirmAbortTurnId 直接删除成功
    const okDel = await invokeRoute(service, {
      method: "DELETE",
      path: `/side-chats/${sideChatId}`,
    });
    assert.equal(okDel.statusCode, 200);
    assert.equal(okDel.json!.deleted, true);
  } finally {
    await fs.rm(botDir, { recursive: true, force: true });
  }
});

test("私聊切项目强隔离：迟到首问 expectedContextEpoch 不一致返 409 且 0 模型调用、旧引用 404", async () => {
  const botDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-sc-epoch-"));
  try {
    const primaryPath = resolveTaskBotPrimaryThreadPath(botDir);
    await fs.mkdir(path.dirname(primaryPath), { recursive: true });
    await fs.writeFile(
      primaryPath,
      JSON.stringify({
        contextEpoch: 2,
        boundProjectId: "proj-b",
        contextResetBeforeMessageId: "msg-boundary",
        messages: [
          { id: "msg-old-a", role: "user", content: "A-only 秘密需求" },
          { id: "msg-boundary", role: "assistant", content: "项目切换边界" },
          { id: "msg-new-b", role: "user", content: "B 项目新任务" },
        ],
      }),
    );

    // 校验 readPrimaryThreadMetaReadOnly 与真实 chat/primary.json 路径一致（防止回退到 chat/threads/primary.json）。
    const meta = await readPrimaryThreadMetaReadOnly(botDir);
    assert.equal(meta.contextEpoch, 2);
    assert.equal(meta.boundProjectId, "proj-b");

    const snap = await readTaskBotSideChatSnapshot({ botDir, botName: "小助手" });
    assert.equal(snap.contextSynced, true);
    assert.doesNotMatch(snap.contextText, /A-only/);
    assert.match(snap.contextText, /B 项目新任务/);

    await assert.rejects(
      () => readTaskBotSideChatSnapshot({ botDir, botName: "小助手", quoteMessageId: "msg-old-a" }),
      (e: unknown) => e instanceof SideChatError && e.statusCode === 404,
    );

    let modelCalls = 0;
    const service = new SideChatService({
      adapters: {
        "openai-compatible": {
          driver: "openai-compatible",
          supportsDraftFiles: false,
          checkAvailability: () => ({ available: true }),
          async run() {
            modelCalls += 1;
            return { text: "ok", executionMode: "stateless_snapshot" };
          },
        },
      },
      resolveTarget: async () => ({
        authorized: true,
        driver: "openai-compatible",
        botName: "小助手",
        botDir,
        contextEpoch: 2,
        boundProjectId: "proj-b",
      }),
    });

    // 迟到项目 A 首问携带 expectedContextEpoch: 1 -> 409 且 0 模型调用
    const latePost = await invokeRoute(service, {
      method: "POST",
      path: "/side-chats/turns",
      body: { scopeType: "taskbot", scopeId: "bot-1", clientRequestId: "late-a", prompt: "继续看 A", expectedContextEpoch: 1 },
    });
    assert.equal(latePost.statusCode, 409);
    assert.equal(latePost.json!.errorCode, "side_chat_context_epoch_mismatch");
    assert.equal(modelCalls, 0);
  } finally {
    await fs.rm(botDir, { recursive: true, force: true });
  }
});

test("群独立 overlay 删除可见性：真实 messages.index.json 与超 256KiB overlay 流式过滤及 rollingSummary", async () => {
  const groupDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-sc-overlay-"));
  try {
    await fs.writeFile(
      path.join(groupDir, MESSAGE_INDEX_FILE),
      JSON.stringify({ latestSeq: 2, rollingSummary: "近期聚焦旁聊上下文修复", padding: "p".repeat(120 * 1024) }),
    );
    await fs.writeFile(
      path.join(groupDir, ACTIVE_MESSAGES_FILE),
      [
        JSON.stringify({ seq: 1, id: "m1", senderName: "管理员", content: "已撤回的敏感消息" }),
        JSON.stringify({ seq: 2, id: "m2", senderName: "管理员", content: "正常可见消息" }),
      ].join("\n") + "\n",
    );
    // 构造 > 650 KiB 的历史无关 overlay（复刻 product-design-studio 617 KiB 实盘体积），再追加真实 m1 删除标记与未完成尾行。
    const paddingLine = JSON.stringify({ id: "old_msg", meta: { note: "x".repeat(1000) } }) + "\n";
    const bigOverlay =
      paddingLine.repeat(680)
      + JSON.stringify({ id: "m1", meta: { deleted: true } }) + "\n"
      + "{\"id\":\"m2\",\"meta\":{\"deleted\":true";
    await fs.writeFile(path.join(groupDir, `${ACTIVE_MESSAGES_FILE}.meta.ndjson`), bigOverlay);

    const snap = await readBotGroupSideChatSnapshot({ groupDir, groupName: "研发群", targetBotName: "后端" });
    assert.equal(snap.contextSynced, true);
    assert.doesNotMatch(snap.contextText, /已撤回的敏感消息/);
    assert.match(snap.contextText, /正常可见消息/);
    assert.match(snap.contextText, /近期聚焦旁聊上下文修复/);

    await assert.rejects(
      () => readBotGroupSideChatSnapshot({ groupDir, groupName: "研发群", targetBotName: "后端", quoteSeq: 1 }),
      (e: unknown) => e instanceof SideChatError && e.statusCode === 404,
    );
  } finally {
    await fs.rm(groupDir, { recursive: true, force: true });
  }
});

test("老私聊 primary.json 超 512 KiB 仍安全读取顶层元数据与尾窗消息且严守代次边界", async () => {
  const botDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-sc-big-primary-"));
  try {
    const primaryPath = resolveTaskBotPrimaryThreadPath(botDir);
    await fs.mkdir(path.dirname(primaryPath), { recursive: true });
    await fs.writeFile(
      primaryPath,
      JSON.stringify({
        contextEpoch: 5,
        boundProjectId: "proj-large",
        contextResetBeforeMessageId: "boundary-msg",
        messages: [
          { id: "old-secret", role: "user", content: "旧项目机密-" + "A".repeat(700 * 1024) },
          { id: "boundary-msg", role: "assistant", content: "切换项目边界" },
          { id: "new-msg", role: "user", content: "新项目 1MiB 线程问题" },
        ],
      }),
    );

    const meta = await readPrimaryThreadMetaReadOnly(botDir);
    assert.equal(meta.contextEpoch, 5);
    assert.equal(meta.boundProjectId, "proj-large");

    const snap = await readTaskBotSideChatSnapshot({
      botDir,
      botName: "大线程助手",
      expectedContextEpoch: 5,
      expectedBoundProjectId: "proj-large",
    });
    assert.equal(snap.contextSynced, true);
    assert.doesNotMatch(snap.contextText, /旧项目机密/);
    assert.match(snap.contextText, /新项目 1MiB 线程问题/);

    await assert.rejects(
      () => readTaskBotSideChatSnapshot({ botDir, botName: "大线程助手", quoteMessageId: "old-secret" }),
      (e: unknown) => e instanceof SideChatError && e.statusCode === 404,
    );
  } finally {
    await fs.rm(botDir, { recursive: true, force: true });
  }
});

test("真实 Store 契约集成：BotGroupStore 删除墓碑/段轮转归档回补 + TaskBotStore 切项目强隔离", async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-sc-real-stores-"));
  try {
    // 1) 真实 BotGroupStore（maxSegmentLines=2 触发真实归档切段）+ patchMessageMeta(deleted:true)
    const groupStore = new BotGroupStore(dataDir, { maxSegmentLines: 2 });
    const group = await groupStore.createGroup({
      name: "真实契约测试群",
      members: [{ botId: "backend", handle: "backend", isLead: true }],
    });
    const m1 = await groupStore.appendMessage(group.id, {
      senderType: "user", senderName: "管理员", kind: "chat", content: "归档段可见消息一",
    });
    const m2 = await groupStore.appendMessage(group.id, {
      senderType: "user", senderName: "管理员", kind: "chat", content: "归档段将被删除消息二",
    });
    // 追加第 3 条触发将前 2 条轮转入真实 messages-archive-...ndjson
    await groupStore.appendMessage(group.id, {
      senderType: "user", senderName: "管理员", kind: "chat", content: "活跃段新消息三",
    });
    assert.equal(await groupStore.patchMessageMeta(group.id, m2.id, { deleted: true }), true);

    const groupSnap = await readBotGroupSideChatSnapshot({
      groupDir: groupStore.groupDir(group.id),
      groupName: group.name,
      targetBotName: "后端",
      committedLatestSeqOverride: groupStore.getLatestSeqReadOnly(group.id),
    });
    assert.equal(groupSnap.contextSynced, true);
    assert.match(groupSnap.contextText, /归档段可见消息一/);
    assert.match(groupSnap.contextText, /活跃段新消息三/);
    assert.doesNotMatch(groupSnap.contextText, /归档段将被删除消息二/);

    const quoteArchived = await readBotGroupSideChatSnapshot({
      groupDir: groupStore.groupDir(group.id),
      groupName: group.name,
      targetBotName: "后端",
      quoteSeq: m1.seq,
    });
    assert.equal(quoteArchived.quote?.kind, "group_seq");
    assert.equal(quoteArchived.quote?.seq, m1.seq);
    assert.match(quoteArchived.quote?.excerpt ?? "", /归档段可见消息一/);

    await assert.rejects(
      () => readBotGroupSideChatSnapshot({
        groupDir: groupStore.groupDir(group.id),
        groupName: group.name,
        targetBotName: "后端",
        quoteSeq: m2.seq,
      }),
      (e: unknown) => e instanceof SideChatError && e.statusCode === 404,
    );

    // 2) 真实 TaskBotStore 创建智能体 -> 写旧项目消息 -> 切项目（contextEpoch+1 + contextResetBeforeMessageId）-> 写新项目消息
    const taskBotStore = new TaskBotStore(dataDir);
    const { bot } = await taskBotStore.createBot({
      name: "真实私聊助手",
      provider: "openai-compatible",
      model: "gpt-4o-mini",
    } as any);
    await taskBotStore.getOrCreatePrimaryChatThread(bot.id);
    await taskBotStore.updateChatThread(bot.id, "primary", (cur) => ({
      ...cur,
      contextEpoch: 1,
      boundProjectId: "proj-alpha",
      messages: [
        ...cur.messages,
        { id: "real-a1", role: "user", content: "Alpha 私有需求", createdAt: new Date().toISOString() } as any,
      ],
    }));
    await taskBotStore.updateChatThread(bot.id, "primary", (cur) => ({
      ...cur,
      contextEpoch: 2,
      boundProjectId: "proj-beta",
      contextResetBeforeMessageId: "real-a1",
      messages: [
        ...cur.messages,
        { id: "real-b1", role: "user", content: "Beta 正式需求", createdAt: new Date().toISOString() } as any,
      ],
    }));

    const botDir = taskBotStore.botDir(bot.id);
    const meta = await readPrimaryThreadMetaReadOnly(botDir);
    assert.equal(meta.contextEpoch, 2);
    assert.equal(meta.boundProjectId, "proj-beta");

    const tbSnap = await readTaskBotSideChatSnapshot({
      botDir,
      botName: bot.name,
      expectedContextEpoch: 2,
      expectedBoundProjectId: "proj-beta",
    });
    assert.equal(tbSnap.contextSynced, true);
    assert.doesNotMatch(tbSnap.contextText, /Alpha 私有需求/);
    assert.match(tbSnap.contextText, /Beta 正式需求/);

    await assert.rejects(
      () => readTaskBotSideChatSnapshot({ botDir, botName: bot.name, quoteMessageId: "real-a1" }),
      (e: unknown) => e instanceof SideChatError && e.statusCode === 404,
    );
  } finally {
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});

test("托管 side-chat/ 草稿隔离：自动采集排除、私聊项目槽同权、防软链、并发独占、超限与 7 天清理", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-sc-draft-"));
  try {
    const managedRoot = path.join(tmpDir, "managed");
    const repoRoot = path.join(tmpDir, "repo");
    const dataDir = path.join(tmpDir, "data");
    await fs.mkdir(path.join(managedRoot, "side-chat", "t1"), { recursive: true });
    await fs.mkdir(path.join(repoRoot, "side-chat"), { recursive: true });
    await fs.writeFile(path.join(managedRoot, "main.pdf"), "main-pdf-bytes");
    await fs.writeFile(path.join(managedRoot, "side-chat", "t1", "draft.pdf"), "draft-pdf-bytes");
    await fs.writeFile(path.join(repoRoot, "side-chat", "biz.pdf"), "repo-biz-pdf");

    // 1. 托管交付根自动采集精确排除 side-chat/，业务代码仓同名目录不受影响
    assert.equal(isWithinManagedSideChatSubtree(managedRoot, path.join(managedRoot, "side-chat", "t1", "draft.pdf")), true);
    assert.equal(isWithinManagedSideChatSubtree(managedRoot, path.join(repoRoot, "side-chat", "biz.pdf")), false);

    const index = new DeliverablesIndex(dataDir);
    const managedScanned = await index.scanAndIngestDirectory({
      dirPath: managedRoot,
      sourceSessionId: "group:g1",
      sourceBotName: "测试",
      excludeSideChatSubtree: true,
    });
    assert.deepEqual(managedScanned.map((i) => i.fileName), ["main.pdf"]);

    const managedChanged = await index.ingestChangedFiles({
      rootDir: managedRoot,
      filePaths: ["main.pdf", "side-chat/t1/draft.pdf"],
      sourceSessionId: "group:g1",
      sourceBotName: "测试",
      excludeSideChatSubtree: true,
    });
    assert.deepEqual(managedChanged.map((i) => i.fileName), []);

    const repoScanned = await index.scanAndIngestDirectory({
      dirPath: repoRoot,
      sourceSessionId: "group:g2",
      sourceBotName: "测试",
      excludeSideChatSubtree: false,
    });
    assert.deepEqual(repoScanned.map((i) => i.fileName), ["biz.pdf"]);

    // 2. 双成员同名文件互不覆盖 + 取消后迟到发布拒绝 + 单文件 10 MiB 上限
    let fakeNow = Date.now();
    const mgr = new SideChatDraftManager({ now: () => fakeNow });
    const homeDir = path.join(tmpDir, "bot-home");
    const leaseA = await mgr.allocateTurnDir({ scopeType: "taskbot", managedBaseDir: homeDir, boundProjectId: "proj-a", turnId: "turn-a" });
    const leaseB = await mgr.allocateTurnDir({ scopeType: "taskbot", managedBaseDir: homeDir, boundProjectId: "proj-a", turnId: "turn-b" });
    const fA = await mgr.publishDraftFile(leaseA, "report.md", "alpha");
    const fB = await mgr.publishDraftFile(leaseB, "report.md", "beta");
    assert.notEqual(fA.path, fB.path);

    // 切项目访问旧草稿拒绝（同时覆盖 workspace/side-chat/... 与 side-chat/... 两种相对形态）
    assert.throws(
      () => mgr.assertTaskBotDraftProjectAccess(fA.relativeFromManagedRoot, "proj-b"),
      (e: unknown) => e instanceof SideChatError && e.statusCode === 404,
    );
    assert.throws(
      () => mgr.assertTaskBotDraftProjectAccess(`workspace/${fA.relativeFromManagedRoot}`, "proj-b"),
      (e: unknown) => e instanceof SideChatError && e.statusCode === 404,
    );
    const denyRead = await readAuthorizedWorkspaceExcerpt({
      scopeType: "taskbot",
      relativePath: `workspace/${fA.relativeFromManagedRoot}`,
      taskBotHomeDir: homeDir,
      taskBotBoundProjectDir: "proj-b",
      draftManager: mgr,
    });
    assert.equal(denyRead.ok, false);

    // 取消后拒发迟到文件
    mgr.releaseTurnLease(leaseA);
    await assert.rejects(
      () => mgr.publishDraftFile(leaseA, "late.md", "late"),
      (e: unknown) => e instanceof SideChatError && e.statusCode === 409,
    );

    // 超 10 MiB 拒绝写入
    await assert.rejects(
      () => mgr.publishDraftFile(leaseB, "huge.bin", Buffer.alloc(SIDE_CHAT_DRAFT_FILE_MAX_BYTES + 1)),
      (e: unknown) => e instanceof SideChatError && e.statusCode === 413,
    );

    // 7 天惰性清理仅删已登记空闲文件，不删未登记用户文件
    const userKeep = path.join(leaseA.turnDir, "user-keep.txt");
    await fs.writeFile(userKeep, "keep-me");
    mgr.releaseTurnLease(leaseB);
    fakeNow += SIDE_CHAT_DRAFT_TTL_MS + 1_000;
    const removed = await mgr.cleanupIdleExpiredDrafts(leaseA.managedRoot, fakeNow);
    assert.equal(removed, 2);
    assert.equal(await fs.readFile(userKeep, "utf8"), "keep-me");

    // 3. O_NOFOLLOW 拒绝符号链接与敏感文件 + Codex 沙箱强置唯一写根
    const secretFile = path.join(tmpDir, ".env");
    await fs.writeFile(secretFile, "SECRET=1");
    await assert.rejects(
      () => readFileNoFollowVerified(tmpDir, ".env"),
      (e: unknown) => e instanceof SideChatError && e.statusCode === 403,
    );
    const linkPath = path.join(tmpDir, "sym.txt");
    await fs.symlink(secretFile, linkPath);
    await assert.rejects(
      () => readFileNoFollowVerified(tmpDir, "sym.txt"),
      (e: unknown) => e instanceof SideChatError && e.statusCode === 403,
    );
    const policy = buildCodexSideChatSandboxPolicy("/srv/rcodex-data/botgroups/g1/workspace/side-chat/turn-x");
    assert.equal(policy.excludeTmpdirEnvVar, true);
    assert.equal(policy.excludeSlashTmp, true);
    assert.equal(policy.networkAccess, false);
    assert.throws(() => buildCodexSideChatSandboxPolicy("/tmp/shared-unsafe"));
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("BotGroup 隔离模式工作树缺失时严禁回落主仓、纯文档群不读代码", async () => {
  const resIso = await readAuthorizedWorkspaceExcerpt({
    scopeType: "botgroup",
    relativePath: "README.md",
    groupMode: "isolated",
    groupBoundDir: "/should/not/fallback",
  });
  assert.equal(resIso.ok, false);
  assert.match(resIso.reason, /未回落/);

  const resDoc = await readAuthorizedWorkspaceExcerpt({
    scopeType: "botgroup",
    relativePath: "src/index.ts",
    groupMode: "office_doc_only",
    groupBoundDir: "/should/not/read",
  });
  assert.equal(resDoc.ok, false);
  assert.match(resDoc.reason, /纯文档/);
});

test("空正文发射 side_chat_empty_response、Codex/AGY 终态透出 draftFiles、统一项目槽路径哈希防碰撞", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-sc-p1-"));
  try {
    // 1. 空正文必须发射 side_chat.error（side_chat_empty_response, retryable: true）
    const emptySvc = new SideChatService({
      adapters: {
        "openai-compatible": {
          driver: "openai-compatible",
          supportsDraftFiles: false,
          checkAvailability: () => ({ available: true }),
          async run() {
            return { text: "   \n  ", executionMode: "stateless_snapshot" };
          },
        },
      },
      resolveTarget: async () => ({
        authorized: true,
        driver: "openai-compatible",
        botName: "助手",
        botDir: tmpDir,
      }),
    });
    const postEmpty = await invokeRoute(emptySvc, {
      method: "POST",
      path: "/side-chats/turns",
      body: { scopeType: "taskbot", scopeId: "bot-empty", clientRequestId: "empty-1", prompt: "你好" },
    });
    assert.equal(postEmpty.statusCode, 202);
    await emptySvc.waitForIdle();
    const emptyStream = await invokeRoute(emptySvc, {
      method: "GET",
      path: `/side-chats/${String(postEmpty.json!.sideChatId)}/stream`,
      query: "afterEventId=0",
      headers: { accept: "application/json" },
    });
    const emptyErrEv = (emptyStream.json!.events as Array<Record<string, unknown>>).find((e) => e.type === "side_chat.error");
    assert.ok(emptyErrEv);
    assert.equal(emptyErrEv.errorCode, "side_chat_empty_response");
    assert.equal(emptyErrEv.retryable, true);

    // 2. 支持草稿的驱动完成时自动登记独占目录文件并随 side_chat.completed 透出 draftFiles
    const draftSvc = new SideChatService({
      flags: { ...resolveSideChatFeatureFlags({}), drivers: { ...resolveSideChatFeatureFlags({}).drivers, codex: true } },
      sandbox: { available: true, kind: "bwrap" },
      adapters: {
        codex: {
          driver: "codex",
          supportsDraftFiles: true,
          checkAvailability: () => ({ available: true }),
          async run(input) {
            await fs.writeFile(path.join(input.draftTurnDir!, "summary.md"), "# 摘要草稿");
            return { text: "已生成草稿 summary.md", executionMode: "stateless_snapshot" };
          },
        },
      },
      resolveTarget: async () => ({
        authorized: true,
        driver: "codex",
        botName: "助手",
        botDir: tmpDir,
        managedBaseDir: tmpDir,
        boundProjectId: "proj-alpha",
      }),
    });
    const postDraft = await invokeRoute(draftSvc, {
      method: "POST",
      path: "/side-chats/turns",
      body: { scopeType: "taskbot", scopeId: "bot-draft", clientRequestId: "draft-1", prompt: "写份摘要" },
    });
    assert.equal(postDraft.statusCode, 202);
    await draftSvc.waitForIdle();
    const draftStream = await invokeRoute(draftSvc, {
      method: "GET",
      path: `/side-chats/${String(postDraft.json!.sideChatId)}/stream`,
      query: "afterEventId=0",
      headers: { accept: "application/json" },
    });
    const completedEv = (draftStream.json!.events as Array<Record<string, unknown>>).find((e) => e.type === "side_chat.completed");
    assert.ok(completedEv);
    const files = completedEv.draftFiles as Array<{ name: string; visibility: string; path: string }>;
    assert.equal(files.length, 1);
    assert.equal(files[0]?.name, "summary.md");
    assert.equal(files[0]?.visibility, "project_scoped");
    assert.match(files[0]?.path ?? "", /^workspace\/side-chat\/proj-alpha\//);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("Fail-Closed 驱动映射、Antigravity 缓存配额桶判定与 Codex/Claude/AGY 生命周期防护", async () => {
  // 1. 未知或缺失驱动一律返 null，禁止静默落回 openai-compatible
  assert.equal(mapSideChatDriverKind(undefined), null);
  assert.equal(mapSideChatDriverKind(""), null);
  assert.equal(mapSideChatDriverKind("unknown-driver"), null);
  assert.equal(mapSideChatDriverKind("antigravity"), "antigravity");
  assert.equal(mapSideChatDriverKind("openai-compatible"), "openai-compatible");

  // 2. 缓存配额桶判定：缺快照/空组/全过期/坏时间/NaN/0% 一律 false；有效未过期且最低 > 0 才为 true
  const nowMs = Date.parse("2026-12-31T12:00:00.000Z");
  const future = "2026-12-31T15:00:00.000Z";
  const past = "2026-12-31T11:00:00.000Z";
  assert.equal(doesCachedAntigravityQuotaAllowCall(undefined, nowMs), false);
  assert.equal(doesCachedAntigravityQuotaAllowCall({ groups: [] }, nowMs), false);
  assert.equal(doesCachedAntigravityQuotaAllowCall({ groups: [{ buckets: [{ remainingPercent: 80, resetTime: past }] }] }, nowMs), false);
  assert.equal(doesCachedAntigravityQuotaAllowCall({ groups: [{ buckets: [{ remainingPercent: 80, resetTime: "not-a-date" }] }] }, nowMs), false);
  assert.equal(doesCachedAntigravityQuotaAllowCall({ groups: [{ buckets: [{ remainingPercent: Number.NaN, resetTime: future }] }] }, nowMs), false);
  assert.equal(doesCachedAntigravityQuotaAllowCall({ groups: [{ buckets: [{ remainingPercent: 80, resetTime: future }, { remainingPercent: 0, resetTime: future }] }] }, nowMs), false);
  assert.equal(doesCachedAntigravityQuotaAllowCall({ groups: [{ buckets: [{ remainingPercent: 80, resetTime: future }, { remainingPercent: 15, resetTime: future }] }] }, nowMs), true);
  // 按模型组隔离判定：Claude/GPT 组 0% 不得误杀仍有余量的 Gemini 组，反之 Claude 组仍拦截
  const mixedGroups = {
    groups: [
      { name: "Gemini Models", buckets: [{ remainingPercent: 32, resetTime: future }, { remainingPercent: 71, resetTime: future }] },
      { name: "Claude and GPT models", buckets: [{ remainingPercent: 0, resetTime: future }, { remainingPercent: 100 }] },
    ],
  };
  assert.equal(doesCachedAntigravityQuotaAllowCall(mixedGroups, nowMs, "gemini"), true);
  assert.equal(doesCachedAntigravityQuotaAllowCall(mixedGroups, nowMs, "claude"), false);
  assert.equal(doesCachedAntigravityQuotaAllowCall(mixedGroups, nowMs, "*"), false);

  // 3. Codex 已中止信号竞态：立刻 reject 且仍清理 thread/unsubscribe
  const unsubscribed: string[] = [];
  let observedClaudeCwd: string | undefined;
  const adapters = createSideChatRealAdapters({
    getProvider: (id) => id === "cc-1"
      ? ({ id: "cc-1", name: "cc", type: "claude-code", command: "claude", models: [], enabled: true } as any)
      : undefined,
    claudeRuntimeInstaller: {
      loadQuery: async () => async function* (args: any) {
        observedClaudeCwd = args?.options?.cwd;
        yield { type: "result", subtype: "success", result: "ok" };
      },
    },
    appServerClient: {
      async request(method: string, params: Record<string, unknown>) {
        if (method === "thread/start") return { thread: { id: "th-abort" } } as any;
        if (method === "turn/start") return { turn: { id: "tn-abort" } } as any;
        if (method === "thread/unsubscribe") unsubscribed.push(String(params.threadId));
        return {} as any;
      },
      onNotification: () => () => {},
    },
  });
  const abortCtrl = new AbortController();
  abortCtrl.abort(new Error("already_aborted"));
  await assert.rejects(
    adapters.codex!.run({
      instructions: "sys",
      messages: [{ role: "user", content: "hi" }],
      maxOutputTokens: 128,
      signal: abortCtrl.signal,
      draftTurnDir: "/srv/rcodex-data/side-chat-abort",
      onDelta: () => {},
    }),
    /already_aborted/,
  );
  assert.deepEqual(unsubscribed, ["th-abort"]);

  // 4. Claude Code 显式使用空只读临时 cwd，不继承 GW 仓库根目录
  const ccRes = await adapters["claude-code"]!.run({
    instructions: "sys",
    messages: [{ role: "user", content: "hi" }],
    maxOutputTokens: 128,
    providerConfigId: "cc-1",
    signal: new AbortController().signal,
    onDelta: () => {},
  });
  assert.equal(ccRes.text, "ok");
  assert.ok(observedClaudeCwd && observedClaudeCwd !== process.cwd());

  // 5. AGY ACP 子进程防护：ENOENT 立刻失败、早退不空挂/无 EPIPE、stderr 溢出不死锁、已中止立刻退出
  await assert.rejects(
    runAgyAcpProcess({
      command: "rcodex-nonexistent-agy-binary-xyz",
      args: [],
      cwd: os.tmpdir(),
      prompt: "hi",
      signal: new AbortController().signal,
      onDelta: () => {},
      requestTimeoutMs: 5_000,
    }),
    /ENOENT/,
  );
  await assert.rejects(
    runAgyAcpProcess({
      command: process.execPath,
      args: ["-e", "process.exit(1)"],
      cwd: os.tmpdir(),
      prompt: "hi",
      signal: new AbortController().signal,
      onDelta: () => {},
      requestTimeoutMs: 5_000,
    }),
    /acp_exited:1/,
  );
  const stderrFloodScript = [
    "const rl = require('readline').createInterface({ input: process.stdin });",
    "process.stderr.write('E'.repeat(120 * 1024));",
    "rl.on('line', (line) => {",
    "  const m = JSON.parse(line);",
    "  if (m.method === 'initialize') console.log(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: {} }));",
    "  else if (m.method === 'session/new') console.log(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { sessionId: 's1' } }));",
    "  else if (m.method === 'session/prompt') {",
    "    console.log(JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: { update: { sessionUpdate: 'agent_message_chunk', content: { text: 'ok-flood' } } } }));",
    "    console.log(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { usage: { inputTokens: 1, outputTokens: 2 } } }));",
    "  } else if (m.method === 'session/close') console.log(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: {} }));",
    "});",
  ].join("\n");
  const floodRes = await runAgyAcpProcess({
    command: process.execPath,
    args: ["-e", stderrFloodScript],
    cwd: os.tmpdir(),
    prompt: "hi",
    signal: new AbortController().signal,
    onDelta: () => {},
    requestTimeoutMs: 5_000,
  });
  assert.equal(floodRes.text, "ok-flood");
  const agyAbort = new AbortController();
  agyAbort.abort(new Error("agy_already_aborted"));
  await assert.rejects(
    runAgyAcpProcess({
      command: process.execPath,
      args: ["-e", "setTimeout(() => {}, 10000)"],
      cwd: os.tmpdir(),
      prompt: "hi",
      signal: agyAbort.signal,
      onDelta: () => {},
      requestTimeoutMs: 5_000,
    }),
    /agy_already_aborted/,
  );

  // 6. bwrap 挂载边界：单文件只读挂载 agy、隔离槽位整目录、宿主家目录仅挂 .gemini、不重复挂 nested runtimeDir
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-sc-bwrap-"));
  try {
    const fakeBin = path.join(tmpRoot, "agy");
    const fakeTurn = path.join(tmpRoot, "turn-1");
    const fakeSlotHome = path.join(tmpRoot, "antigravity-profiles", "acct-test");
    const fakeSlotRun = path.join(fakeSlotHome, "run");
    const fakeHostHome = path.join(tmpRoot, "host-home");
    const fakeHostGemini = path.join(fakeHostHome, ".gemini");
    await fs.writeFile(fakeBin, "#!/bin/sh\n");
    await fs.mkdir(fakeTurn, { recursive: true });
    await fs.mkdir(fakeSlotRun, { recursive: true });
    await fs.mkdir(fakeHostGemini, { recursive: true });

    const slotArgs = buildBwrapArgsForTurnDir(fakeTurn, {
      executablePath: fakeBin,
      homeDir: fakeSlotHome,
      runtimeDir: fakeSlotRun,
    });
    assert.ok(slotArgs.includes("--ro-bind") && slotArgs.includes(fakeBin));
    assert.ok(slotArgs.includes(fakeSlotHome));
    assert.ok(!slotArgs.includes(fakeSlotRun));
    assert.ok(slotArgs.includes("--chdir") && slotArgs.includes(fakeTurn));
    assert.ok(slotArgs.includes("/lib64") || slotArgs.includes("/usr/lib64"));

    const hostArgs = buildBwrapArgsForTurnDir(fakeTurn, {
      executablePath: fakeBin,
      homeDir: fakeHostHome,
    });
    assert.ok(!hostArgs.includes(fakeHostHome));
    assert.ok(hostArgs.includes(fakeHostGemini));
  } finally {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  }

  // 7. AGY 收到 session/request_permission 时秒拒并返回 read_only guardrail，不抛 acp_exited:SIGTERM
  const permScript = [
    "const rl = require('readline').createInterface({ input: process.stdin });",
    "rl.on('line', (line) => {",
    "  const m = JSON.parse(line);",
    "  if (m.method === 'initialize') console.log(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: {} }));",
    "  else if (m.method === 'session/new') console.log(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { sessionId: 's-perm' } }));",
    "  else if (m.method === 'session/prompt') console.log(JSON.stringify({ jsonrpc: '2.0', id: 99, method: 'session/request_permission', params: {} }));",
    "});",
  ].join("\n");
  const permRes = await runAgyAcpProcess({
    command: process.execPath,
    args: ["-e", permScript],
    cwd: os.tmpdir(),
    prompt: "write file",
    signal: new AbortController().signal,
    onDelta: () => {},
    requestTimeoutMs: 5_000,
  });
  assert.equal(permRes.guardrail?.code, "read_only");

  // 8. Codex 协议契约与 item/completed 兜底：thread/start 不传 sandboxPolicy，turn/start 必传 cwd，delta 与 completed 不重复不丢字
  let capturedThreadStart: Record<string, unknown> | undefined;
  let capturedTurnStart: Record<string, unknown> | undefined;
  let notifyFn: ((msg: { method: string; params?: Record<string, unknown> }) => void) | undefined;
  const codexOnly = createSideChatRealAdapters({
    getProvider: () => undefined,
    appServerClient: {
      async request(method: string, params: Record<string, unknown>) {
        if (method === "thread/start") {
          capturedThreadStart = params;
          return { thread: { id: "th-item" } } as any;
        }
        if (method === "turn/start") {
          capturedTurnStart = params;
          queueMicrotask(() => {
            notifyFn?.({ method: "item/completed", params: { threadId: "th-item", item: { id: "i1", type: "agentMessage", text: "完整回复" } } });
            notifyFn?.({ method: "item/agentMessage/delta", params: { threadId: "th-item", itemId: "i2", delta: "增量" } });
            notifyFn?.({ method: "item/completed", params: { threadId: "th-item", item: { id: "i2", type: "agentMessage", text: "增量补全" } } });
            notifyFn?.({ method: "turn/completed", params: { threadId: "th-item", turn: { id: "tn-1", status: "completed" } } });
          });
          return { turn: { id: "tn-1" } } as any;
        }
        return {} as any;
      },
      onNotification(cb) {
        notifyFn = cb;
        return () => { notifyFn = undefined; };
      },
    },
  });
  const deltas: string[] = [];
  const codexItemRes = await codexOnly.codex!.run({
    instructions: "sys",
    messages: [{ role: "user", content: "hi" }],
    maxOutputTokens: 128,
    signal: new AbortController().signal,
    draftTurnDir: "/srv/rcodex-data/side-chat-item",
    onDelta: (d) => deltas.push(d),
  });
  assert.equal("sandboxPolicy" in (capturedThreadStart ?? {}), false);
  assert.equal(capturedTurnStart?.cwd, "/srv/rcodex-data/side-chat-item");
  assert.ok(capturedTurnStart?.sandboxPolicy);
  assert.equal(codexItemRes.text, "完整回复增量补全");
  assert.deepEqual(deltas, ["完整回复", "增量", "补全"]);
});

test("方案 2：模型覆盖路由/幂等哈希冲突、AGY 切模型与思考降档、OpenAI prompt_cache_key", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-sc-override-"));
  try {
    // 1. 模型覆盖 + effective* + started 透出 + 同 clientRequestId 换模型返 409
    let capturedCacheKey: string | undefined;
    let capturedOverride: { providerConfigId?: string; model?: string } | undefined;
    const svc = new SideChatService({
      adapters: {
        "openai-compatible": {
          driver: "openai-compatible",
          supportsDraftFiles: false,
          checkAvailability: () => ({ available: true }),
          async run(input) {
            capturedCacheKey = input.promptCacheKey;
            return { text: `ok:${input.model ?? "default"}`, executionMode: "stateless_snapshot", model: input.model };
          },
        },
      },
      resolveTarget: async (_scope, _principal, override) => {
        capturedOverride = override;
        if (override?.providerConfigId === "missing-prov") {
          throw new SideChatError({ statusCode: 400, errorCode: "side_chat_provider_unavailable", userMessage: "所选模型源不存在。" });
        }
        return {
          authorized: true,
          driver: "openai-compatible",
          providerConfigId: override?.providerConfigId ?? "orig-prov",
          model: override?.model ?? "orig-model",
          botName: "助手",
          botDir: tmpDir,
        };
      },
    });

    const badQuery = await invokeRoute(svc, { method: "GET", path: "/side-chats", query: "scopeType=taskbot&scopeId=bot-1&model=bad%20model!" });
    assert.equal(badQuery.statusCode, 400);
    const missingProv = await invokeRoute(svc, { method: "GET", path: "/side-chats", query: "scopeType=taskbot&scopeId=bot-1&providerConfigId=missing-prov" });
    assert.equal(missingProv.statusCode, 400);

    const getState = await invokeRoute(svc, {
      method: "GET",
      path: "/side-chats",
      query: "scopeType=taskbot&scopeId=bot-1&providerConfigId=fast-prov&model=gpt-4o-mini",
    });
    assert.equal(getState.statusCode, 200);
    assert.equal(getState.json!.effectiveDriver, "openai-compatible");
    assert.equal(getState.json!.effectiveProviderConfigId, "fast-prov");
    assert.equal(getState.json!.effectiveModel, "gpt-4o-mini");

    const post1 = await invokeRoute(svc, {
      method: "POST",
      path: "/side-chats/turns",
      body: {
        scopeType: "taskbot",
        scopeId: "bot-1",
        clientRequestId: "ovr-req-1",
        prompt: "hi",
        providerConfigId: "fast-prov",
        model: "gpt-4o-mini",
      },
    });
    assert.equal(post1.statusCode, 202);
    assert.deepEqual(capturedOverride, { providerConfigId: "fast-prov", model: "gpt-4o-mini" });
    await svc.waitForIdle();
    assert.ok(capturedCacheKey && /^sc_[A-Za-z0-9_-]+$/.test(capturedCacheKey));

    // 同 clientRequestId 更换模型必须返 409
    const postConflict = await invokeRoute(svc, {
      method: "POST",
      path: "/side-chats/turns",
      body: {
        scopeType: "taskbot",
        scopeId: "bot-1",
        clientRequestId: "ovr-req-1",
        prompt: "hi",
        providerConfigId: "fast-prov",
        model: "gpt-4.1-mini",
      },
    });
    assert.equal(postConflict.statusCode, 409);

    const streamRes = await invokeRoute(svc, {
      method: "GET",
      path: `/side-chats/${String(post1.json!.sideChatId)}/stream`,
      query: "afterEventId=0",
      headers: { accept: "application/json" },
    });
    const startedEv = (streamRes.json!.events as Array<Record<string, unknown>>).find((e) => e.type === "side_chat.started");
    assert.equal(startedEv?.model, "gpt-4o-mini");
    assert.equal(startedEv?.providerConfigId, "fast-prov");

    // 2. OpenAI Responses API 透传稳定 prompt_cache_key，同时保持 tools: [] 与 store: false
    let sentBody: Record<string, unknown> | undefined;
    const mockFetch: typeof fetch = async (_url, init) => {
      sentBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      return new Response('data: {"type":"response.output_text.delta","delta":"ok"}\n\ndata: {"type":"response.completed","response":{"status":"completed"}}\n\n', {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      });
    };
    await streamOpenAiSideChat(
      {
        driver: "openai-compatible",
        model: "gpt-4o-mini",
        instructions: "sys",
        messages: [{ role: "user", content: "hi" }],
        maxOutputTokens: 128,
        promptCacheKey: "sc_thread_123",
        signal: new AbortController().signal,
        onDelta: () => {},
      },
      { baseUrl: "https://api.example.com/v1", apiKey: "k", model: "gpt-4o-mini", protocol: "responses" },
      mockFetch,
    );
    assert.equal(sentBody?.prompt_cache_key, "sc_thread_123");
    assert.deepEqual(sentBody?.tools, []);
    assert.equal(sentBody?.store, false);

    // 3. AGY session/set_config_option 切模型并按 off > minimal > low 降档 thought_level
    const cfgScript = [
      "const rl = require('readline').createInterface({ input: process.stdin });",
      "const calls = [];",
      "rl.on('line', (line) => {",
      "  const m = JSON.parse(line);",
      "  if (m.method === 'initialize') console.log(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: {} }));",
      "  else if (m.method === 'session/new') console.log(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { sessionId: 's-cfg', configOptions: [{ id: 'model', category: 'model', currentValue: 'gemini-4-neon', options: [{ value: 'gemini-4-neon' }, { value: 'gemini-4-hydrogen' }] }, { id: 'thought_level', category: 'thought_level', currentValue: 'high', options: [{ value: 'high' }, { value: 'low' }] }] } }));",
      "  else if (m.method === 'session/set_config_option') {",
      "    calls.push({ configId: m.params.configId, value: m.params.value });",
      "    const nextOpts = m.params.configId === 'model' ? [{ id: 'model', category: 'model', currentValue: m.params.value, options: [{ value: 'gemini-4-neon' }, { value: 'gemini-4-hydrogen' }] }, { id: 'thought_level', category: 'thought_level', currentValue: 'high', options: [{ value: 'high' }, { value: 'low' }, { value: 'minimal' }] }] : [{ id: 'model', category: 'model', currentValue: 'gemini-4-hydrogen', options: [] }, { id: 'thought_level', category: 'thought_level', currentValue: m.params.value, options: [] }];",
      "    console.log(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { configOptions: nextOpts } }));",
      "  } else if (m.method === 'session/prompt') {",
      "    console.log(JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: { update: { sessionUpdate: 'agent_message_chunk', content: { text: JSON.stringify(calls) } } } }));",
      "    console.log(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { usage: { inputTokens: 1, outputTokens: 1 } } }));",
      "  } else if (m.method === 'session/close') console.log(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: {} }));",
      "});",
    ].join("\n");
    const cfgRes = await runAgyAcpProcess({
      command: process.execPath,
      args: ["-e", cfgScript],
      cwd: tmpDir,
      prompt: "hi",
      model: "gemini-4-hydrogen",
      signal: new AbortController().signal,
      onDelta: () => {},
      requestTimeoutMs: 5_000,
    });
    assert.deepEqual(JSON.parse(cfgRes.text), [
      { configId: "model", value: "gemini-4-hydrogen" },
      { configId: "thought_level", value: "minimal" },
    ]);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("reasoningEffort 全链路：校验/归一、幂等冲突、透出及各驱动透传与默认低档保持", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-sc-effort-"));
  try {
    const svc = new SideChatService({
      adapters: {
        "openai-compatible": {
          driver: "openai-compatible",
          supportsDraftFiles: false,
          checkAvailability: () => ({ available: true }),
          async run(input) {
            return { text: `effort:${input.reasoningEffort ?? "unset"}`, executionMode: "stateless_snapshot", model: input.model };
          },
        },
      },
      resolveTarget: async (_scope, _principal, override) => ({
        authorized: true,
        driver: "openai-compatible",
        providerConfigId: "p-1",
        model: "m-1",
        ...(override?.reasoningEffort ? { reasoningEffort: override.reasoningEffort } : {}),
        botName: "助手",
        botDir: tmpDir,
      }),
    });

    // 1. 非法档位返 400 side_chat_invalid_reasoning_effort；空串 / default 归一为 undefined
    const badGet = await invokeRoute(svc, { method: "GET", path: "/side-chats", query: "scopeType=taskbot&scopeId=bot-1&reasoningEffort=bad!tier" });
    assert.equal(badGet.statusCode, 400);
    assert.equal(badGet.json!.errorCode, "side_chat_invalid_reasoning_effort");

    const badPost = await invokeRoute(svc, {
      method: "POST",
      path: "/side-chats/turns",
      body: { scopeType: "taskbot", scopeId: "bot-1", clientRequestId: "eff-bad", prompt: "hi", reasoningEffort: 123 },
    });
    assert.equal(badPost.statusCode, 400);
    assert.equal(badPost.json!.errorCode, "side_chat_invalid_reasoning_effort");

    const defaultGet = await invokeRoute(svc, { method: "GET", path: "/side-chats", query: "scopeType=taskbot&scopeId=bot-1&reasoningEffort=default" });
    assert.equal(defaultGet.statusCode, 200);
    assert.equal("effectiveReasoningEffort" in defaultGet.json!, false);

    const highGet = await invokeRoute(svc, { method: "GET", path: "/side-chats", query: "scopeType=taskbot&scopeId=bot-1&reasoningEffort=high" });
    assert.equal(highGet.statusCode, 200);
    assert.equal(highGet.json!.effectiveReasoningEffort, "high");

    // 2. 同 clientRequestId 换思考档返 409；started 与 turn view 透出 reasoningEffort
    const post1 = await invokeRoute(svc, {
      method: "POST",
      path: "/side-chats/turns",
      body: { scopeType: "taskbot", scopeId: "bot-1", clientRequestId: "eff-req-1", prompt: "hi", reasoningEffort: "high" },
    });
    assert.equal(post1.statusCode, 202);
    await svc.waitForIdle();

    const conflictPost = await invokeRoute(svc, {
      method: "POST",
      path: "/side-chats/turns",
      body: { scopeType: "taskbot", scopeId: "bot-1", clientRequestId: "eff-req-1", prompt: "hi", reasoningEffort: "low" },
    });
    assert.equal(conflictPost.statusCode, 409);
    assert.equal(conflictPost.json!.errorCode, "side_chat_idempotency_conflict");

    const streamRes = await invokeRoute(svc, {
      method: "GET",
      path: `/side-chats/${String(post1.json!.sideChatId)}/stream`,
      query: "afterEventId=0",
      headers: { accept: "application/json" },
    });
    const startedEv = (streamRes.json!.events as Array<Record<string, unknown>>).find((e) => e.type === "side_chat.started");
    assert.equal(startedEv?.reasoningEffort, "high");

    const stateAfter = await invokeRoute(svc, { method: "GET", path: "/side-chats", query: "scopeType=taskbot&scopeId=bot-1" });
    const turns = (stateAfter.json!.thread as { turns: Array<Record<string, unknown>> }).turns;
    assert.equal(turns[0]?.reasoningEffort, "high");

    // 3. OpenAI Responses / Chat Completions：仅显式传时透传，未传不强加
    const bodies: Array<Record<string, unknown>> = [];
    const mockFetch: typeof fetch = async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
      return new Response('data: {"type":"response.output_text.delta","delta":"ok"}\n\ndata: {"type":"response.completed","response":{"status":"completed"}}\n\n', {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      });
    };
    const baseInput = { driver: "openai-compatible" as const, model: "gpt-4o", instructions: "s", messages: [{ role: "user" as const, content: "hi" }], maxOutputTokens: 64, signal: new AbortController().signal, onDelta: () => {} };
    await streamOpenAiSideChat(baseInput, { baseUrl: "https://api.example.com/v1", apiKey: "k", model: "gpt-4o", protocol: "responses" }, mockFetch);
    await streamOpenAiSideChat({ ...baseInput, reasoningEffort: "medium" }, { baseUrl: "https://api.example.com/v1", apiKey: "k", model: "gpt-4o", protocol: "responses" }, mockFetch);
    await streamOpenAiSideChat(baseInput, { baseUrl: "https://api.example.com/v1", apiKey: "k", model: "gpt-4o", protocol: "chat_completions" }, mockFetch);
    await streamOpenAiSideChat({ ...baseInput, reasoningEffort: "high" }, { baseUrl: "https://api.example.com/v1", apiKey: "k", model: "gpt-4o", protocol: "chat_completions" }, mockFetch);
    assert.equal("reasoning" in bodies[0]!, false);
    assert.deepEqual(bodies[1]?.reasoning, { effort: "medium" });
    assert.equal("reasoning_effort" in bodies[2]!, false);
    assert.equal(bodies[3]?.reasoning_effort, "high");

    // 4. Codex：未传默认 "low"，显式传按值透传
    const codexEfforts: Array<unknown> = [];
    let notifyFn: ((msg: { method: string; params?: Record<string, unknown> }) => void) | undefined;
    const codexAdapters = createSideChatRealAdapters({
      getProvider: () => undefined,
      appServerClient: {
        async request(method: string, params: Record<string, unknown>) {
          if (method === "thread/start") return { thread: { id: "th-eff" } } as any;
          if (method === "turn/start") {
            codexEfforts.push(params.effort);
            queueMicrotask(() => {
              notifyFn?.({ method: "item/completed", params: { threadId: "th-eff", item: { id: "i1", type: "agentMessage", text: "done" } } });
              notifyFn?.({ method: "turn/completed", params: { threadId: "th-eff", turn: { id: "t1", status: "completed" } } });
            });
            return { turn: { id: "t1" } } as any;
          }
          return {} as any;
        },
        onNotification(cb) { notifyFn = cb; return () => { notifyFn = undefined; }; },
      },
    });
    await codexAdapters.codex!.run({ instructions: "s", messages: [{ role: "user", content: "hi" }], maxOutputTokens: 64, signal: new AbortController().signal, draftTurnDir: "/srv/rcodex-data/eff-1", onDelta: () => {} });
    await codexAdapters.codex!.run({ instructions: "s", messages: [{ role: "user", content: "hi" }], maxOutputTokens: 64, reasoningEffort: "high", signal: new AbortController().signal, draftTurnDir: "/srv/rcodex-data/eff-2", onDelta: () => {} });
    assert.deepEqual(codexEfforts, ["low", "high"]);

    // 5. AGY：显式且支持时按指定值设置，不支持时回落 off > minimal > low
    const agyScript = [
      "const rl = require('readline').createInterface({ input: process.stdin });",
      "const calls = [];",
      "rl.on('line', (line) => {",
      "  const m = JSON.parse(line);",
      "  if (m.method === 'initialize') console.log(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: {} }));",
      "  else if (m.method === 'session/new') console.log(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { sessionId: 's-eff', configOptions: [{ id: 'thought_level', category: 'thought_level', currentValue: 'high', options: [{ value: 'high' }, { value: 'medium' }, { value: 'low' }] }] } }));",
      "  else if (m.method === 'session/set_config_option') { calls.push(m.params.value); console.log(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { configOptions: [] } })); }",
      "  else if (m.method === 'session/prompt') { console.log(JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: { update: { sessionUpdate: 'agent_message_chunk', content: { text: JSON.stringify(calls) } } } })); console.log(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: {} })); }",
      "  else if (m.method === 'session/close') console.log(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: {} }));",
      "});",
    ].join("\n");
    const agyExplicit = await runAgyAcpProcess({ command: process.execPath, args: ["-e", agyScript], cwd: tmpDir, prompt: "hi", reasoningEffort: "medium", signal: new AbortController().signal, onDelta: () => {}, requestTimeoutMs: 5_000 });
    const agyFallback = await runAgyAcpProcess({ command: process.execPath, args: ["-e", agyScript], cwd: tmpDir, prompt: "hi", reasoningEffort: "max", signal: new AbortController().signal, onDelta: () => {}, requestTimeoutMs: 5_000 });
    assert.deepEqual(JSON.parse(agyExplicit.text), ["medium"]);
    assert.deepEqual(JSON.parse(agyFallback.text), ["low"]);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("旁聊超时拉齐（300s/295s）、16384 输出预算与 OpenAI 非流式/终态帧/错误帧兜底", async () => {
  assert.equal(SIDE_CHAT_TIMEOUT_MS, 300_000);
  assert.equal(SIDE_CHAT_MAX_OUTPUT_TOKENS, 16_384);
  assert.equal(SIDE_CHAT_AGY_REQUEST_TIMEOUT_MS, 295_000);
  assert.equal(SIDE_CHAT_CODEX_REQUEST_TIMEOUT_MS, 295_000);

  // 1. Codex thread/start 与 turn/start 显式传入 timeoutMs: 295_000 且透传 effort: low
  const codexCalls: Array<{ method: string; timeoutMs?: number; effort?: unknown }> = [];
  let notifyFn: ((msg: { method: string; params?: Record<string, unknown> }) => void) | undefined;
  const codexAdapters = createSideChatRealAdapters({
    getProvider: () => undefined,
    appServerClient: {
      async request(method: string, params: Record<string, unknown>, opts?: { timeoutMs?: number }) {
        codexCalls.push({ method, timeoutMs: opts?.timeoutMs, effort: params.effort });
        if (method === "thread/start") return { thread: { id: "th-to" } } as any;
        if (method === "turn/start") {
          queueMicrotask(() => {
            notifyFn?.({ method: "item/completed", params: { threadId: "th-to", item: { id: "i1", type: "agentMessage", text: "ok" } } });
            notifyFn?.({ method: "turn/completed", params: { threadId: "th-to", turn: { id: "t1", status: "completed" } } });
          });
          return { turn: { id: "t1" } } as any;
        }
        return {} as any;
      },
      onNotification(cb) { notifyFn = cb; return () => { notifyFn = undefined; }; },
    },
  });
  await codexAdapters.codex!.run({
    instructions: "s",
    messages: [{ role: "user", content: "hi" }],
    maxOutputTokens: 8_192,
    reasoningEffort: "low",
    signal: new AbortController().signal,
    draftTurnDir: "/srv/rcodex-data/to-1",
    onDelta: () => {},
  });
  assert.deepEqual(
    codexCalls.filter((c) => c.method === "thread/start" || c.method === "turn/start").map((c) => c.timeoutMs),
    [295_000, 295_000],
  );
  assert.equal(codexCalls.find((c) => c.method === "turn/start")?.effort, "low");

  const makeSse = (chunks: string[]) => new Response(
    new ReadableStream({
      start(ctrl) {
        for (const c of chunks) ctrl.enqueue(new TextEncoder().encode(c));
        ctrl.close();
      },
    }),
    { status: 200, headers: { "content-type": "text/event-stream" } },
  );

  // 2. Responses 仅返 response.completed（含 output[].content[].text）无 delta，应兜底吐字且不丢 low
  const capturedBodies: Array<Record<string, any>> = [];
  const respCompletedDeltas: string[] = [];
  const respCompleted = await streamOpenAiSideChat(
    {
      instructions: "sys",
      messages: [{ role: "user", content: "q" }],
      maxOutputTokens: 8_192,
      reasoningEffort: "low",
      signal: new AbortController().signal,
      onDelta: (d) => respCompletedDeltas.push(d),
    },
    { baseUrl: "https://example.test/v1", apiKey: "k", model: "m", protocol: "responses" },
    async (_url, init) => {
      capturedBodies.push(JSON.parse(String(init?.body ?? "{}")));
      return makeSse([
        `data: ${JSON.stringify({
          type: "response.completed",
          response: {
            status: "completed",
            output: [{ type: "message", content: [{ type: "output_text", text: "终态兜底回复" }] }],
            usage: { input_tokens: 10, output_tokens: 5 },
          },
        })}\n\n`,
      ]);
    },
  );
  assert.equal(capturedBodies[0]?.max_output_tokens, 8_192);
  assert.deepEqual(capturedBodies[0]?.reasoning, { effort: "low" });
  assert.equal(respCompleted.text, "终态兜底回复");
  assert.deepEqual(respCompletedDeltas, ["终态兜底回复"]);

  // 3. Responses 同时有 delta + output_text.done + completed 时严禁重复吐字
  const dedupeDeltas: string[] = [];
  const respDeduped = await streamOpenAiSideChat(
    {
      instructions: "sys",
      messages: [{ role: "user", content: "q" }],
      maxOutputTokens: 8_192,
      signal: new AbortController().signal,
      onDelta: (d) => dedupeDeltas.push(d),
    },
    { baseUrl: "https://example.test/v1", apiKey: "k", model: "m", protocol: "responses" },
    async () => makeSse([
      `data: ${JSON.stringify({ type: "response.output_text.delta", delta: "甲乙" })}\n\n`,
      `data: ${JSON.stringify({ type: "response.output_text.done", text: "甲乙" })}\n\n`,
      `data: ${JSON.stringify({ type: "response.completed", response: { output_text: "甲乙" } })}\n\n`,
    ]),
  );
  assert.equal(respDeduped.text, "甲乙");
  assert.deepEqual(dedupeDeltas, ["甲乙"]);

  // 4. 非流式 application/json 兜底（Responses 与 Chat Completions）
  const jsonResp = await streamOpenAiSideChat(
    {
      instructions: "sys",
      messages: [{ role: "user", content: "q" }],
      maxOutputTokens: 8_192,
      reasoningEffort: "low",
      signal: new AbortController().signal,
      onDelta: () => {},
    },
    { baseUrl: "https://example.test/v1", apiKey: "k", model: "m", protocol: "chat_completions" },
    async (_url, init) => {
      capturedBodies.push(JSON.parse(String(init?.body ?? "{}")));
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: "非流式JSON正文" }, finish_reason: "stop" }],
          usage: { prompt_tokens: 12, completion_tokens: 6 },
        }),
        { status: 200, headers: { "content-type": "application/json; charset=utf-8" } },
      );
    },
  );
  assert.equal(capturedBodies[1]?.max_tokens, 8_192);
  assert.equal(capturedBodies[1]?.reasoning_effort, "low");
  assert.equal(jsonResp.text, "非流式JSON正文");

  // 5. Chat Completions SSE 仅含 choices[0].message.content 兜底
  const chatMsgOnly = await streamOpenAiSideChat(
    {
      instructions: "sys",
      messages: [{ role: "user", content: "q" }],
      maxOutputTokens: 8_192,
      signal: new AbortController().signal,
      onDelta: () => {},
    },
    { baseUrl: "https://example.test/v1", apiKey: "k", model: "m", protocol: "chat_completions" },
    async () => makeSse([
      `data: ${JSON.stringify({ choices: [{ message: { content: "单帧完整正文" } }] })}\n\n`,
    ]),
  );
  assert.equal(chatMsgOnly.text, "单帧完整正文");

  // 6. SSE event: error / response.failed 显式抛错且脱敏 sk- / Bearer 凭据，而非静默空回复或泄漏密钥
  await assert.rejects(
    () => streamOpenAiSideChat(
      {
        instructions: "sys",
        messages: [{ role: "user", content: "q" }],
        maxOutputTokens: 8_192,
        signal: new AbortController().signal,
        onDelta: () => {},
      },
      { baseUrl: "https://example.test/v1", apiKey: "k", model: "m", protocol: "responses" },
      async () => makeSse([
        `event: error\ndata: ${JSON.stringify({
          type: "response.failed",
          response: { error: { message: "upstream boom sk-proj-secret12345678 Bearer eyJhbGciOiJIUzI1NiJ9.abcdef123456.xyz" } },
        })}\n\n`,
      ]),
    ),
    (err: unknown) =>
      err instanceof SideChatError
      && err.errorCode === "side_chat_upstream_error"
      && err.userMessage.includes("upstream boom")
      && err.userMessage.includes("[REDACTED]")
      && !err.userMessage.includes("sk-proj-secret12345678")
      && !err.userMessage.includes("eyJhbGciOiJIUzI1NiJ9"),
  );

  // 7. P1-1: 非流式 JSON error 中的 api_key= 同样脱敏
  await assert.rejects(
    () => streamOpenAiSideChat(
      {
        instructions: "sys",
        messages: [{ role: "user", content: "q" }],
        maxOutputTokens: 8_192,
        signal: new AbortController().signal,
        onDelta: () => {},
      },
      { baseUrl: "https://example.test/v1", apiKey: "k", model: "m", protocol: "responses" },
      async () => new Response(
        JSON.stringify({ error: { message: "bad api_key=my_real_secret_token_999" } }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    ),
    (err: unknown) =>
      err instanceof SideChatError
      && err.userMessage.includes("[REDACTED]")
      && !err.userMessage.includes("my_real_secret_token_999"),
  );

  // 8. P1-2: Responses output 含 reasoning + message 时严禁将内部思考拼入正文（SSE completed 与非流式 JSON 均覆盖）
  const mixedOutput = [
    { type: "reasoning", content: [{ type: "reasoning_text", text: "内部思考" }] },
    { type: "function_call", content: [{ type: "text", text: "工具载荷" }] },
    { type: "message", content: [{ type: "reasoning_text", text: "内嵌思考" }, { type: "output_text", text: "最终答复" }] },
  ];
  const respMixedSse = await streamOpenAiSideChat(
    {
      instructions: "sys",
      messages: [{ role: "user", content: "q" }],
      maxOutputTokens: 8_192,
      reasoningEffort: "low",
      signal: new AbortController().signal,
      onDelta: () => {},
    },
    { baseUrl: "https://example.test/v1", apiKey: "k", model: "m", protocol: "responses" },
    async () => makeSse([
      `data: ${JSON.stringify({ type: "response.completed", response: { status: "completed", output: mixedOutput } })}\n\n`,
    ]),
  );
  assert.equal(respMixedSse.text, "最终答复");

  const respMixedJson = await streamOpenAiSideChat(
    {
      instructions: "sys",
      messages: [{ role: "user", content: "q" }],
      maxOutputTokens: 8_192,
      signal: new AbortController().signal,
      onDelta: () => {},
    },
    { baseUrl: "https://example.test/v1", apiKey: "k", model: "m", protocol: "responses" },
    async () => new Response(
      JSON.stringify({ status: "completed", output: mixedOutput }),
      { status: 200, headers: { "content-type": "application/json" } },
    ),
  );
  assert.equal(respMixedJson.text, "最终答复");
  assert.equal(respMixedJson.guardrail?.code, "read_only");

  // 9. P2: Chat SSE 单帧 message.tool_calls 触发只读守卫
  const chatToolGuard = await streamOpenAiSideChat(
    {
      instructions: "sys",
      messages: [{ role: "user", content: "q" }],
      maxOutputTokens: 8_192,
      signal: new AbortController().signal,
      onDelta: () => {},
    },
    { baseUrl: "https://example.test/v1", apiKey: "k", model: "m", protocol: "chat_completions" },
    async () => makeSse([
      `data: ${JSON.stringify({ choices: [{ message: { tool_calls: [{ id: "tc1", type: "function" }] } }] })}\n\n`,
    ]),
  );
  assert.equal(chatToolGuard.guardrail?.code, "read_only");
});

test("v2 独立磁盘持久化、重启恢复、无 pageId 跨标签页一致、冷删保留托管草稿", async () => {
  const botDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-sc-v2-disk-"));
  try {
    let draftPath = "";
    const adapter: SideChatInferenceAdapter = {
      driver: "openai-compatible",
      supportsDraftFiles: true,
      checkAvailability: () => ({ available: true }),
      async run(input) {
        if (input.draftTurnDir) {
          draftPath = path.join(input.draftTurnDir, "keep-draft.md");
          await fs.writeFile(draftPath, "保留草稿正文");
        }
        input.onReasoningDelta?.("先梳理原因。");
        input.onDelta("这是正式答复。");
        return { text: "这是正式答复。", executionMode: "stateless_snapshot", model: "v2-model" };
      },
    };
    let resolveCalls = 0;
    const service1 = new SideChatService({
      sandbox: { available: true, kind: "bwrap" },
      adapters: { "openai-compatible": adapter },
      resolveTarget: async () => {
        resolveCalls += 1;
        return {
          authorized: true,
          driver: "openai-compatible",
          model: "v2-model",
          botName: "助手",
          botDir,
          managedBaseDir: botDir,
          contextEpoch: 1,
          boundProjectId: "/srv/proj-alpha",
        };
      },
    });

    // 无 X-Side-Chat-Page-Id 发送且包含“修改文件/派单”等普通词不误报 guardrail
    const post = await invokeRoute(service1, {
      method: "POST",
      path: "/side-chats/turns",
      headers: { "x-side-chat-page-id": "" },
      body: { scopeType: "taskbot", scopeId: "bot-disk", clientRequestId: "disk-1", prompt: "帮我分析怎么修改文件和派单流程" },
    });
    assert.equal(post.statusCode, 202);
    assert.equal(resolveCalls, 1); // submitTurn 仅调用 1 次 resolveTarget
    await service1.waitForIdle();
    assert.equal(resolveCalls, 1); // executeSideChatTurn 零冗余 resolveTarget 调用
    const sideChatId = String(post.json!.sideChatId);

    // 验证磁盘原子写入存在
    const diskDir = sideChatStorageDir(botDir);
    const stat = await fs.stat(path.join(diskDir, `${sideChatId}.json`));
    assert.ok(stat.size > 0);
    assert.equal(await fs.readFile(draftPath, "utf8"), "保留草稿正文");

    // 模拟重启：全新 SideChatService 实例无内存缓存，无 pageId 直接读回历史与思考内容
    const service2 = new SideChatService({
      adapters: { "openai-compatible": adapter },
      resolveTarget: async () => ({
        authorized: true,
        driver: "openai-compatible",
        model: "v2-model",
        botName: "助手",
        botDir,
        managedBaseDir: botDir,
        contextEpoch: 1,
        boundProjectId: "/srv/proj-alpha",
      }),
    });
    const recovered = await invokeRoute(service2, {
      method: "GET",
      path: "/side-chats",
      query: "scopeType=taskbot&scopeId=bot-disk",
      headers: { "x-side-chat-page-id": "" },
    });
    assert.equal(recovered.statusCode, 200);
    const threads = recovered.json!.threads as Array<{ sideChatId: string; title: string; isCurrentProject: boolean; boundProjectName: string }>;
    assert.equal(threads.length, 1);
    assert.equal(threads[0]?.sideChatId, sideChatId);
    assert.equal(threads[0]?.isCurrentProject, true);
    assert.equal(threads[0]?.boundProjectName, "proj-alpha");
    const activeThread = recovered.json!.activeThread as { turns: Array<{ text: string; reasoningText?: string; guardrail?: unknown; effectiveModel?: string }> };
    assert.ok(recovered.json!.thread); // 向后兼容别名
    assert.equal(activeThread.turns[0]?.text, "这是正式答复。");
    assert.equal(activeThread.turns[0]?.reasoningText, "先梳理原因。");
    assert.equal(activeThread.turns[0]?.effectiveModel, "v2-model");
    assert.equal(activeThread.turns[0]?.guardrail, undefined);

    // 模拟冷删：再起新实例不打开线程直接 DELETE（免 If-Match），仅删记录文件且保留托管草稿
    const service3 = new SideChatService({
      adapters: { "openai-compatible": adapter },
      resolveTarget: async () => ({
        authorized: true,
        driver: "openai-compatible",
        model: "v2-model",
        botName: "助手",
        botDir,
        managedBaseDir: botDir,
        contextEpoch: 1,
        boundProjectId: "/srv/proj-alpha",
      }),
    });
    const delRes = await invokeRoute(service3, {
      method: "DELETE",
      path: `/side-chats/${sideChatId}`,
      query: "scopeType=taskbot&scopeId=bot-disk",
      headers: { "x-side-chat-page-id": "" },
    });
    assert.equal(delRes.statusCode, 200);
    assert.equal(delRes.json!.deleted, true);
    await assert.rejects(() => fs.stat(path.join(diskDir, `${sideChatId}.json`)));
    assert.equal(await fs.readFile(draftPath, "utf8"), "保留草稿正文");
  } finally {
    await fs.rm(botDir, { recursive: true, force: true });
  }
});

test("v2 突破 20 轮上限、滑动窗口裁剪标记、并发多旁聊线程与 DELETE 自动中止生成中轮次", async () => {
  const botDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-sc-v2-limits-"));
  try {
    let releaseHold!: () => void;
    let holdNext = false;
    const svc = new SideChatService({
      adapters: {
        "openai-compatible": {
          driver: "openai-compatible",
          supportsDraftFiles: false,
          checkAvailability: () => ({ available: true }),
          async run(input) {
            input.onReasoningDelta?.("思考中");
            if (holdNext) {
              holdNext = false;
              await new Promise<void>((res) => {
                releaseHold = res;
                input.signal.addEventListener("abort", () => res(), { once: true });
              });
              if (input.signal.aborted) throw new Error("aborted");
            }
            return { text: "答复", executionMode: "stateless_snapshot", model: "m-fast" };
          },
        },
      },
      resolveTarget: async () => ({
        authorized: true,
        driver: "openai-compatible",
        model: "m-fast",
        botName: "助手",
        botDir,
      }),
    });

    // 连续 22 轮不受 20 轮上限阻拦
    let sideChatId = "";
    for (let i = 1; i <= 22; i += 1) {
      const r = await invokeRoute(svc, {
        method: "POST",
        path: "/side-chats/turns",
        body: {
          scopeType: "taskbot",
          scopeId: "bot-22",
          ...(sideChatId ? { sideChatId } : {}),
          clientRequestId: `turn-${i}`,
          prompt: `第 ${i} 问`,
        },
      });
      assert.equal(r.statusCode, 202);
      sideChatId = String(r.json!.sideChatId);
      await svc.waitForIdle();
    }
    const state = await invokeRoute(svc, {
      method: "GET",
      path: "/side-chats",
      query: `scopeType=taskbot&scopeId=bot-22&sideChatId=${sideChatId}&limit=50`,
    });
    assert.equal((state.json!.activeThread as { turns: unknown[] }).turns.length, 22);

    // 滑动窗口裁剪：优先裁掉最旧旁聊轮次，保留主线 contextText 并标记 contextWindowTrimmed
    const trimmed = trimSideChatMessagesToBudget({
      instructions: "sys",
      contextText: "MAIN_LINE_CONTEXT",
      history: [
        { role: "user", content: "old-" + "x".repeat(400) },
        { role: "assistant", content: "old-ans-" + "y".repeat(400) },
        { role: "user", content: "recent-q" },
        { role: "assistant", content: "recent-a" },
      ],
      prompt: "new-q",
      maxInputTokens: 120,
    });
    assert.equal(trimmed.contextWindowTrimmed, true);
    assert.equal(trimmed.messages[0]?.content, "MAIN_LINE_CONTEXT");
    assert.ok(!trimmed.messages.some((m) => m.content.includes("old-")));

    // 跨线程并发（放开单账号 concurrency=1 枷锁）+ 生成中 DELETE 自动中止
    holdNext = true;
    const tA = await invokeRoute(svc, {
      method: "POST",
      path: "/side-chats/turns",
      body: { scopeType: "taskbot", scopeId: "bot-22", createNew: true, clientRequestId: "par-a", prompt: "并发A" },
    });
    assert.equal(tA.statusCode, 202);
    const tB = await invokeRoute(svc, {
      method: "POST",
      path: "/side-chats/turns",
      body: { scopeType: "taskbot", scopeId: "bot-22", createNew: true, clientRequestId: "par-b", prompt: "并发B" },
    });
    assert.equal(tB.statusCode, 202);
    const delA = await invokeRoute(svc, {
      method: "DELETE",
      path: `/side-chats/${String(tA.json!.sideChatId)}`,
    });
    assert.equal(delA.statusCode, 200);
    assert.equal(delA.json!.deleted, true);
    releaseHold?.();
    await svc.waitForIdle();
  } finally {
    await fs.rm(botDir, { recursive: true, force: true });
  }
});

test("v2 TaskBot 跨项目历史只读隔离与全驱动实时思考流透传（含中止/报错保留）", async () => {
  const botDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-sc-v2-proj-"));
  try {
    // 1. TaskBot 切项目后：旧线程仍留在列表（isCurrentProject: false），GET ?sideChatId= 只读回看，POST 续发返 409
    let currentProj = "/srv/proj-old";
    let currentEpoch = 1;
    const svc = new SideChatService({
      adapters: {
        "openai-compatible": {
          driver: "openai-compatible",
          supportsDraftFiles: false,
          checkAvailability: () => ({ available: true }),
          async run(input) {
            input.onReasoningDelta?.("第一步分析");
            input.onDelta("旧项目答案");
            return { text: "旧项目答案", executionMode: "stateless_snapshot", model: "m1" };
          },
        },
      },
      resolveTarget: async () => ({
        authorized: true,
        driver: "openai-compatible",
        model: "m1",
        botName: "助手",
        botDir,
        boundProjectId: currentProj,
        contextEpoch: currentEpoch,
      }),
    });
    const oldPost = await invokeRoute(svc, {
      method: "POST",
      path: "/side-chats/turns",
      body: { scopeType: "taskbot", scopeId: "bot-p", clientRequestId: "old-1", prompt: "旧项目问题" },
    });
    assert.equal(oldPost.statusCode, 202);
    const oldId = String(oldPost.json!.sideChatId);
    await svc.waitForIdle();

    // 切项目
    currentProj = "/srv/proj-new";
    currentEpoch = 2;
    const defaultNew = await invokeRoute(svc, { method: "GET", path: "/side-chats", query: "scopeType=taskbot&scopeId=bot-p" });
    assert.equal(defaultNew.json!.activeThread, null);
    const list = defaultNew.json!.threads as Array<{ sideChatId: string; isCurrentProject: boolean; boundProjectName: string }>;
    assert.equal(list.length, 1);
    assert.equal(list[0]?.sideChatId, oldId);
    assert.equal(list[0]?.isCurrentProject, false);
    assert.equal(list[0]?.boundProjectName, "proj-old");

    const readonlyOld = await invokeRoute(svc, { method: "GET", path: "/side-chats", query: `scopeType=taskbot&scopeId=bot-p&sideChatId=${oldId}` });
    assert.equal(readonlyOld.statusCode, 200);
    assert.equal((readonlyOld.json!.activeThread as { isCurrentProject: boolean }).isCurrentProject, false);

    const denyContinue = await invokeRoute(svc, {
      method: "POST",
      path: "/side-chats/turns",
      body: { scopeType: "taskbot", scopeId: "bot-p", sideChatId: oldId, clientRequestId: "old-2", prompt: "继续追问旧项目" },
    });
    assert.equal(denyContinue.statusCode, 409);
    assert.equal(denyContinue.json!.errorCode, "side_chat_context_epoch_mismatch");

    // 2. 中止时保留已产出的思考过程与耗时
    let releaseAbort!: () => void;
    const abortSvc = new SideChatService({
      adapters: {
        "openai-compatible": {
          driver: "openai-compatible",
          supportsDraftFiles: false,
          checkAvailability: () => ({ available: true }),
          async run(input) {
            input.onReasoningDelta?.("正在深入推理");
            await new Promise<void>((res) => {
              releaseAbort = res;
              input.signal.addEventListener("abort", () => res(), { once: true });
            });
            throw new Error("aborted");
          },
        },
      },
      resolveTarget: async () => ({
        authorized: true,
        driver: "openai-compatible",
        model: "m1",
        botName: "助手",
        botDir,
      }),
    });
    const aPost = await invokeRoute(abortSvc, {
      method: "POST",
      path: "/side-chats/turns",
      body: { scopeType: "taskbot", scopeId: "bot-a", clientRequestId: "abort-r1", prompt: "思考一下" },
    });
    const aId = String(aPost.json!.sideChatId);
    const aTurnId = String(aPost.json!.turnId);
    await new Promise((r) => setTimeout(r, 15));
    const aRes = await invokeRoute(abortSvc, {
      method: "POST",
      path: `/side-chats/${aId}/abort`,
      body: { turnId: aTurnId },
    });
    assert.equal(aRes.statusCode, 200);
    assert.equal(aRes.json!.reasoningText, "正在深入推理");
    releaseAbort?.();
    await abortSvc.waitForIdle();

    // 3. 适配器思考流透传：OpenAI Responses / Chat / AGY / Codex / Claude / Pi
    const makeSse = (chunks: string[]) => new Response(
      new ReadableStream({ start(c) { for (const x of chunks) c.enqueue(new TextEncoder().encode(x)); c.close(); } }),
      { status: 200, headers: { "content-type": "text/event-stream" } },
    );
    const respThoughts: string[] = [];
    await streamOpenAiSideChat(
      { driver: "openai-compatible", instructions: "s", messages: [{ role: "user", content: "q" }], maxOutputTokens: 128, signal: new AbortController().signal, onDelta: () => {}, onReasoningDelta: (d) => respThoughts.push(d) },
      { baseUrl: "https://example.test/v1", apiKey: "k", model: "m", protocol: "responses" },
      async () => makeSse([
        `data: ${JSON.stringify({ type: "response.reasoning_summary_text.delta", delta: "摘要思考" })}\n\n`,
        `data: ${JSON.stringify({ type: "response.reasoning_text.delta", delta: "明细思考" })}\n\n`,
        `data: ${JSON.stringify({ type: "response.output_text.delta", delta: "正文" })}\n\n`,
      ]),
    );
    assert.deepEqual(respThoughts, ["摘要思考", "明细思考"]);

    const chatThoughts: string[] = [];
    await streamOpenAiSideChat(
      { driver: "openai-compatible", instructions: "s", messages: [{ role: "user", content: "q" }], maxOutputTokens: 128, signal: new AbortController().signal, onDelta: () => {}, onReasoningDelta: (d) => chatThoughts.push(d) },
      { baseUrl: "https://example.test/v1", apiKey: "k", model: "m", protocol: "chat_completions" },
      async () => makeSse([
        `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: "深度思考" } }] })}\n\n`,
        `data: ${JSON.stringify({ choices: [{ delta: { reasoning: "补充思考" } }] })}\n\n`,
        `data: ${JSON.stringify({ choices: [{ delta: { content: "答案" } }] })}\n\n`,
      ]),
    );
    assert.deepEqual(chatThoughts, ["深度思考", "补充思考"]);

    const agyThoughts: string[] = [];
    const agyThoughtScript = [
      "const rl = require('readline').createInterface({ input: process.stdin });",
      "rl.on('line', (line) => {",
      "  const m = JSON.parse(line);",
      "  if (m.method === 'initialize') console.log(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: {} }));",
      "  else if (m.method === 'session/new') console.log(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { sessionId: 'st1' } }));",
      "  else if (m.method === 'session/prompt') {",
      "    console.log(JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: { update: { sessionUpdate: 'agent_thought_chunk', content: { text: 'AGY思考' } } } }));",
      "    console.log(JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: { update: { sessionUpdate: 'agent_message_chunk', content: { text: 'AGY答复' } } } }));",
      "    console.log(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: {} }));",
      "  } else if (m.method === 'session/close') console.log(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: {} }));",
      "});",
    ].join("\n");
    const agyRes = await runAgyAcpProcess({
      command: process.execPath, args: ["-e", agyThoughtScript], cwd: botDir, prompt: "q",
      signal: new AbortController().signal, onDelta: () => {}, onReasoningDelta: (d) => agyThoughts.push(d), requestTimeoutMs: 5_000,
    });
    assert.deepEqual(agyThoughts, ["AGY思考"]);
    assert.equal(agyRes.reasoningText, "AGY思考");

    const codexThoughts: string[] = [];
    const claudeThoughts: string[] = [];
    let notifyFn: ((msg: { method: string; params?: Record<string, unknown> }) => void) | undefined;
    const realAdapters = createSideChatRealAdapters({
      getProvider: (id) => id === "cc-t" ? ({ id: "cc-t", name: "cc", type: "claude-code", command: "claude", models: [], enabled: true } as any) : undefined,
      claudeRuntimeInstaller: {
        loadQuery: async () => async function* () {
          yield { type: "stream_event", event: { type: "content_block_delta", delta: { type: "thinking_delta", thinking: "CC思考" } } };
          yield { type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "CC答复" } } };
          yield { type: "result", subtype: "success", result: "CC答复" };
        },
      },
      appServerClient: {
        async request(method: string) {
          if (method === "thread/start") return { thread: { id: "th-rt" } } as any;
          if (method === "turn/start") {
            queueMicrotask(() => {
              notifyFn?.({ method: "item/reasoning/summaryTextDelta", params: { threadId: "th-rt", delta: "Codex摘要" } });
              notifyFn?.({ method: "item/reasoning/textDelta", params: { threadId: "th-rt", delta: "Codex明细" } });
              notifyFn?.({ method: "item/agentMessage/delta", params: { threadId: "th-rt", itemId: "i1", delta: "Codex正文" } });
              notifyFn?.({ method: "turn/completed", params: { threadId: "th-rt", turn: { id: "t1", status: "completed" } } });
            });
            return { turn: { id: "t1" } } as any;
          }
          return {} as any;
        },
        onNotification(cb) { notifyFn = cb; return () => { notifyFn = undefined; }; },
      },
    });
    const codexRes = await realAdapters.codex!.run({
      driver: "codex", instructions: "s", messages: [{ role: "user", content: "q" }], maxOutputTokens: 128,
      signal: new AbortController().signal, draftTurnDir: "/srv/rcodex-data/rt-1",
      onDelta: () => {}, onReasoningDelta: (d) => codexThoughts.push(d),
    });
    assert.deepEqual(codexThoughts, ["Codex摘要", "Codex明细"]);
    assert.equal(codexRes.reasoningText, "Codex摘要Codex明细");

    const ccRes = await realAdapters["claude-code"]!.run({
      driver: "claude-code", providerConfigId: "cc-t", instructions: "s", messages: [{ role: "user", content: "q" }], maxOutputTokens: 128,
      signal: new AbortController().signal, onDelta: () => {}, onReasoningDelta: (d) => claudeThoughts.push(d),
    });
    assert.deepEqual(claudeThoughts, ["CC思考"]);
    assert.equal(ccRes.reasoningText, "CC思考");
  } finally {
    await fs.rm(botDir, { recursive: true, force: true });
  }
});
