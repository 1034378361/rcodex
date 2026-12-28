import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { BotGroupService } from "./botgroup/botgroup-service.js";
import { BotGroupStore } from "./botgroup/botgroup-store.js";
import { DeliverablesIndex, type DeliverablePublicView } from "./office/deliverables-index.js";
import { OfficeBootstrapStore } from "./office/office-bootstrap.js";
import {
  collectDeliverablesBounded,
  OfficeCollectDedupeTracker,
} from "./office/office-deliverable-collect-service.js";
import { OfficeLocalFoldersStore } from "./office/office-local-folders-store.js";
import { OfficePackService } from "./office/office-pack-service.js";
import { handleOfficeRoutes } from "./office/office-routes.js";
import { collectSessionOfficeDeliverablesDetailed } from "./office/office-taskbot-collect.js";
import { buildOfficeTasksLedger } from "./office/office-tasks-service.js";
import { compileMarkdownToPptx } from "./office/ooxml-generator.js";
import type { StoredProviderConfig } from "./provider-config.js";
import type { RemoteSession } from "./session.js";
import { handleTaskBotAdminRoute } from "./taskbot-route.js";
import type { TaskBotService } from "./taskbot-service.js";
import { TaskBotStore } from "./taskbot-store.js";

function makeLlmProvider(id = "prov-1"): StoredProviderConfig {
  return {
    id,
    type: "openai-compatible",
    displayName: "测试模型源",
    enabled: true,
    order: 0,
    providerName: "test",
    baseUrl: "https://example.invalid/v1",
    apiKey: "sk-test-secret-key",
    models: ["gpt-test-1"],
    defaultModel: "gpt-test-1",
    updatedAt: new Date().toISOString(),
  };
}

function makeVoiceOnlyProvider(): StoredProviderConfig {
  return {
    id: "prov-voice",
    type: "voice-service",
    displayName: "语音服务",
    enabled: true,
    order: 0,
    voiceProtocol: "openai",
    baseUrl: "https://voice.example.invalid/v1",
    voiceConfig: {},
    updatedAt: new Date().toISOString(),
  };
}

function makeOfficeReq(method: string, pathname: string, body?: unknown, search = "") {
  return {
    method,
    pathname,
    searchParams: new URLSearchParams(search),
    authorized: true,
    readBody: async () => body ?? {},
  };
}

function makeFakeDeliverableView(index: number, rootDir: string): DeliverablePublicView {
  return {
    artifactId: `art_${String(index).padStart(12, "0")}`,
    versionGroupId: `grp_${String(index).padStart(12, "0")}`,
    versionNum: 1,
    versionCount: 1,
    versionLabel: "v1 · 办公总助",
    displayTitle: `${rootDir}/第${index}份周报.pptx`,
    fileName: `${rootDir}/第${index}份周报.pptx`,
    category: "ppt",
    ext: "pptx",
    sizeBytes: 1024 + index,
    timeGroup: "today",
    isStarred: false,
    projectTags: [],
    thumbUrl: `/office/deliverables/art_${index}/preview/page/1?tier=thumb`,
    downloadUrl: `/office/deliverables/art_${index}/download`,
    snippetPreview: "周报摘要",
    sourceSessionId: "taskbot:bot_1",
    sourceBotName: "办公总助",
    versionHash: `hash_${index}`,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

test("POST /office/default-assistant/ensure: 无模型报错、仅惰性创建、并发幂等与安全隔离红线", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-p1-ensure-"));
  try {
    const botStore = new TaskBotStore(rootDir);
    const bootstrapStore = new OfficeBootstrapStore(rootDir);
    const packService = new OfficePackService(bootstrapStore, rootDir);
    let providers: StoredProviderConfig[] = [makeVoiceOnlyProvider()];

    const deps = {
      bootstrapStore,
      packService,
      taskBotService: { store: botStore, runningChatCount: () => 0 } as unknown as TaskBotService,
      unifiedProviderService: {
        getAllProviders: () => providers,
      } as unknown as import("./unified-provider-config-service.js").UnifiedProviderConfigService,
    };

    // 1. 仅存在 voice-service 时视为无可用对话模型
    const noModel = await handleOfficeRoutes(makeOfficeReq("POST", "/office/default-assistant/ensure"), deps);
    assert.equal(noModel.statusCode, 400);
    assert.equal(noModel.body.errorCode, "NO_MODEL_CONFIGURED");
    assert.equal((await botStore.listBots()).length, 0);

    // 2. 配置可用模型后并发调用 3 次，必须只创建 1 个标准默认总助
    providers = [makeLlmProvider("prov-main")];
    const responses = await Promise.all([
      handleOfficeRoutes(makeOfficeReq("POST", "/office/default-assistant/ensure"), deps),
      handleOfficeRoutes(makeOfficeReq("POST", "/office/default-assistant/ensure"), deps),
      handleOfficeRoutes(makeOfficeReq("POST", "/office/default-assistant/ensure"), deps),
    ]);
    assert.equal(responses.filter((r) => r.statusCode === 201 && r.body.created === true).length, 1);
    assert.equal(responses.filter((r) => r.statusCode === 200 && r.body.created === false).length, 2);

    const ids = new Set(responses.map((r) => (r.body.bot as { id: string }).id));
    assert.equal(ids.size, 1);

    const bots = await botStore.listBots();
    assert.equal(bots.length, 1);
    const createdBot = bots[0]!;
    assert.equal(createdBot.systemRole, "office_default");
    assert.equal(createdBot.sourceTemplateId, "builtin-role-office-general");
    assert.equal(createdBot.managedOutputs, true);
    assert.equal(createdBot.workspacePath, undefined);
    assert.equal(createdBot.permissionMode, "auto");
    assert.equal(createdBot.worktreeMode, "direct");
    assert.deepEqual(createdBot.skills, []);
    assert.ok(!JSON.stringify(responses).includes(rootDir));
    assert.ok(!JSON.stringify(responses).includes("sk-test-secret-key"));
  } finally {
    await fs.rm(rootDir, { recursive: true, force: true });
  }
});

test("MessageDeliverableRef 1500ms 有界采集、10 条截断、超时异步回填与去重器", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-p1-collect-"));
  try {
    // 1. 去重器按 turnKey 幂等认领
    const dedupe = new OfficeCollectDedupeTracker({ ttlMs: 10_000, maxEntries: 32 });
    assert.equal(dedupe.claim("sess-1:turn-1", 1000), true);
    assert.equal(dedupe.claim("sess-1:turn-1", 2000), false);
    assert.equal(dedupe.claim("sess-1:turn-2", 2000), true);
    assert.equal(dedupe.claim("sess-1:turn-1", 12_000), true);

    // 2. 命中窗口 + 12 条输入截断为 10 条 + 零宿主机路径
    const fast = await collectDeliverablesBounded({
      timeoutMs: 1500,
      collector: async () => Array.from({ length: 12 }, (_, i) => makeFakeDeliverableView(i + 1, rootDir)),
    });
    assert.equal(fast.timedOut, false);
    assert.equal(fast.deliverables.length, 10);
    assert.equal(fast.truncated, true);
    assert.ok(!JSON.stringify(fast.deliverables).includes(rootDir));
    assert.ok(!JSON.stringify(fast.deliverables).includes("storageFilePath"));
    assert.equal(fast.deliverables[0]?.fileName, "第1份周报.pptx");

    // 3. 超时兜底：立即放行文本落盘，后台完成后异步回填 TaskBot 消息与 BotGroup 消息 meta
    const botStore = new TaskBotStore(rootDir);
    const { bot } = await botStore.createBot({
      name: "办公总助",
      provider: "codex",
      executionMode: "direct",
    });
    const thread = await botStore.getOrCreatePrimaryChatThread(bot.id);
    await botStore.updateChatThread(bot.id, thread.id, (current) => ({
      ...current,
      messages: [
        ...current.messages,
        {
          id: "msg_async_1",
          role: "assistant",
          content: "报告已生成",
          createdAt: new Date().toISOString(),
        },
      ],
    }));

    const groupStore = new BotGroupStore(rootDir);
    await groupStore.ensureRoot();
    const group = await groupStore.createGroup({
      name: "季度汇报专班",
      workspaceMode: "office_doc_only",
      members: [{ botId: bot.id, isLead: true, handle: "lead" }],
    });
    const groupMsg = await groupStore.appendMessage(group.id, {
      senderType: "bot",
      senderBotId: bot.id,
      senderName: bot.name,
      kind: "chat",
      mentions: [],
      content: "专班稿件完成",
    });

    const slow = await collectDeliverablesBounded({
      timeoutMs: 80,
      collector: async () => {
        await new Promise((resolve) => setTimeout(resolve, 160));
        return [makeFakeDeliverableView(99, rootDir)];
      },
    });
    assert.equal(slow.timedOut, true);
    assert.equal(slow.deliverables.length, 0);
    assert.ok(slow.pendingPromise);

    const late = await slow.pendingPromise!;
    assert.equal(late.deliverables.length, 1);

    const updatedTb = await botStore.updateChatMessageDeliverables(
      bot.id,
      thread.id,
      "msg_async_1",
      late.deliverables,
      late.truncated,
    );
    assert.equal(updatedTb, true);
    const reloadedThread = await botStore.getChatThread(bot.id, thread.id);
    assert.equal(reloadedThread?.messages[0]?.deliverables?.length, 1);

    const patchedGrp = await groupStore.patchMessageMeta(group.id, groupMsg.id, {
      deliverables: late.deliverables,
    });
    assert.equal(patchedGrp, true);
    const savedMap = await groupStore.getMessagesBySeqs(group.id, [groupMsg.seq]);
    const savedGrpMsg = savedMap.get(groupMsg.seq);
    assert.equal((savedGrpMsg?.meta?.deliverables as unknown[] | undefined)?.length, 1);

    // 4. sourceThreadId / sourceMessageId 落盘并保持 sourceSessionId = taskbot:<botId> 兼容
    const deliverablesIndex = new DeliverablesIndex(rootDir);
    const outputsDir = botStore.outputsDir(bot.id);
    await fs.mkdir(outputsDir, { recursive: true });
    const pptx = await compileMarkdownToPptx("测试汇报", "# 测试\n- 要点");
    await fs.writeFile(path.join(outputsDir, "测试汇报.pptx"), pptx.buffer);
    const fakeSession: RemoteSession = {
      id: "sess_detail_1",
      sessionType: "development",
      internalOrigin: "taskbot",
      workspacePath: outputsDir,
      status: "completed",
      title: "t",
      command: "",
      args: [],
      prompt: "p",
      createdAt: new Date().toISOString(),
      lastUpdatedAt: new Date().toISOString(),
      lastTurnStartedAt: new Date(Date.now() - 5_000).toISOString(),
    };
    const detailed = await collectSessionOfficeDeliverablesDetailed({
      session: fakeSession,
      changedPaths: [],
      deliverablesIndex,
      sourceThreadId: "primary",
      sourceMessageId: "msg_async_1",
      taskBotService: {
        store: botStore,
        findThreadBySessionId: () => ({ taskBotId: bot.id, threadId: "primary" }),
      },
    });
    assert.equal(detailed.length, 1);
    assert.equal(detailed[0]?.sourceSessionId, `taskbot:${bot.id}`);
    assert.equal(detailed[0]?.sourceThreadId, "primary");
    assert.equal(detailed[0]?.sourceMessageId, "msg_async_1");
    assert.equal(detailed[0]?.fileName, "测试汇报.pptx");

    const byThread = await deliverablesIndex.listDeliverables({
      sessionId: `taskbot:${bot.id}`,
      threadId: "primary",
    });
    assert.equal(byThread.items.length, 1);
    const otherThread = await deliverablesIndex.listDeliverables({
      sessionId: `taskbot:${bot.id}`,
      threadId: "thr_other",
    });
    assert.equal(otherThread.items.length, 0);
  } finally {
    await fs.rm(rootDir, { recursive: true, force: true });
  }
});

test("GET /office/tasks 双区台账、5 态进度映射与任务/群级只读本地目录绑定及失联降级", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-p1-tasks-"));
  const businessDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-p1-biz-"));
  const gitRepoDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-p1-git-"));
  try {
    await fs.mkdir(path.join(gitRepoDir, ".git"), { recursive: true });
    await fs.writeFile(path.join(businessDir, "原件合同.txt"), "不可误改");

    const botStore = new TaskBotStore(rootDir);
    const { bot: runningBot } = await botStore.createBot({
      name: "办公总助",
      systemRole: "office_default",
      provider: "codex",
      executionMode: "direct",
    });
    const { bot: waitingBot } = await botStore.createBot({
      name: "法务审查",
      provider: "codex",
      executionMode: "direct",
    });
    const waitingThread = await botStore.getOrCreatePrimaryChatThread(waitingBot.id);
    await botStore.updateChatThread(waitingBot.id, waitingThread.id, (cur) => ({
      ...cur,
      status: "waiting_approval",
      pendingApproval: {
        id: "apr_1",
        sessionId: "sess_w",
        kind: "command",
        title: "等待确认",
        requestedAt: new Date().toISOString(),
      },
    }));

    const groupStore = new BotGroupStore(rootDir);
    await groupStore.ensureRoot();
    const fakeSessions = {
      listSessions: () => [],
      getSessionById: () => undefined,
      onSessionEvent: () => () => undefined,
    };
    const groupService = new BotGroupService({
      store: groupStore,
      taskBotStore: botStore,
      sessions: fakeSessions as unknown as import("./botgroup/botgroup-service.js").BotGroupServiceOptions["sessions"],
    });
    const officeGroup = await groupService.createGroup({
      name: "周报协作专班",
      workspaceMode: "office_doc_only",
      members: [
        { botId: runningBot.id, isLead: true, handle: "lead" },
        { botId: waitingBot.id, handle: "legal" },
      ],
    });
    // 创建纯研发群，默认不应混入办公台账
    await groupService.createGroup({
      name: "研发代码群",
      workspaceMode: "git_repo",
      workspacePath: gitRepoDir,
      members: [{ botId: runningBot.id, isLead: true, handle: "lead" }],
    });

    const localFoldersStore = new OfficeLocalFoldersStore(rootDir, {
      allowedFilesystemRoots: [businessDir],
    });
    const added = await localFoldersStore.addFolder({ path: businessDir, alias: "商务合同袋" });

    // 1. 绑定任务级只读资料袋（严禁写入 bot.workspacePath）
    const fakeTaskBotService = {
      store: botStore,
      runningChatCount: (id: string) => (id === runningBot.id ? 1 : 0),
    } as unknown as TaskBotService;

    const bindRes = await handleTaskBotAdminRoute(
      {
        method: "PATCH",
        pathname: `/taskbots/${runningBot.id}/chats/primary/local-folder`,
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({ folderId: added.folder.folderId }),
      },
      { service: fakeTaskBotService, localFoldersStore },
    );
    assert.equal(bindRes.status, 200);
    const bindBody = bindRes.body as Record<string, unknown>;
    assert.equal(bindBody.boundLocalFolderId, added.folder.folderId);
    assert.equal(bindBody.boundLocalFolderStatus, "available");
    assert.ok(!JSON.stringify(bindBody).includes(businessDir));

    const reloadedBot = await botStore.getBot(runningBot.id);
    assert.equal(reloadedBot?.workspacePath, undefined);
    assert.equal(reloadedBot?.managedOutputs, true);

    // 2. 绑定协作群只读资料袋（严禁写入 group.workspacePath）
    const bootstrapStore = new OfficeBootstrapStore(rootDir);
    const packService = new OfficePackService(bootstrapStore, rootDir);
    const deliverablesIndex = new DeliverablesIndex(rootDir);
    const officeDeps = {
      bootstrapStore,
      packService,
      taskBotService: fakeTaskBotService,
      botGroupService: groupService,
      deliverablesIndex,
      localFoldersStore,
    };
    const grpBind = await handleOfficeRoutes(
      makeOfficeReq("PATCH", `/office/botgroups/${officeGroup.id}/local-folder`, {
        folderId: added.folder.folderId,
      }),
      officeDeps,
    );
    assert.equal(grpBind.statusCode, 200);
    assert.equal(grpBind.body.boundLocalFolderStatus, "available");
    assert.equal((await groupStore.getGroup(officeGroup.id))?.workspacePath, undefined);

    // 3. GET /office/tasks 返回双区结构、过滤研发群、零路径泄露
    const ledgerRes = await handleOfficeRoutes(makeOfficeReq("GET", "/office/tasks"), officeDeps);
    assert.equal(ledgerRes.statusCode, 200);
    const ledger = ledgerRes.body as unknown as Awaited<ReturnType<typeof buildOfficeTasksLedger>>;
    assert.equal(ledger.groups.length, 1);
    assert.equal(ledger.groups[0]?.groupId, officeGroup.id);
    assert.equal(ledger.groups[0]?.members.length, 2);
    assert.equal(ledger.groups[0]?.boundLocalFolderStatus, "available");
    assert.equal(ledger.employees.find((e) => e.botId === runningBot.id)?.status, "running");
    assert.equal(ledger.employees.find((e) => e.botId === runningBot.id)?.boundLocalFolderStatus, "available");
    assert.equal(ledger.employees.find((e) => e.botId === waitingBot.id)?.status, "waiting");
    assert.equal(ledger.employees.find((e) => e.botId === waitingBot.id)?.boundLocalFolderStatus, "unbound");
    assert.ok(!JSON.stringify(ledger).includes(businessDir));
    assert.ok(!JSON.stringify(ledger).includes(rootDir));

    // 4. 目录失联后优雅降级 unavailable，不阻断历史对话
    await fs.rm(businessDir, { recursive: true, force: true });
    const degradedRes = await handleOfficeRoutes(makeOfficeReq("GET", "/office/tasks"), officeDeps);
    assert.equal(degradedRes.statusCode, 200);
    const degraded = degradedRes.body as unknown as Awaited<ReturnType<typeof buildOfficeTasksLedger>>;
    assert.equal(degraded.employees.find((e) => e.botId === runningBot.id)?.boundLocalFolderStatus, "unavailable");
    assert.equal(degraded.groups[0]?.boundLocalFolderStatus, "unavailable");

    // 5. 解除绑定恢复 unbound
    const unbindRes = await handleTaskBotAdminRoute(
      {
        method: "PATCH",
        pathname: `/taskbots/${runningBot.id}/chats/primary/local-folder`,
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({ folderId: null }),
      },
      { service: fakeTaskBotService, localFoldersStore },
    );
    assert.equal(unbindRes.status, 200);
    assert.equal((unbindRes.body as Record<string, unknown>).boundLocalFolderStatus, "unbound");
  } finally {
    await fs.rm(rootDir, { recursive: true, force: true });
    await fs.rm(businessDir, { recursive: true, force: true }).catch(() => undefined);
    await fs.rm(gitRepoDir, { recursive: true, force: true });
  }
});
