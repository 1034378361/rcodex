import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { BotGroupService } from "./botgroup/botgroup-service.js";
import { BotGroupStore } from "./botgroup/botgroup-store.js";
import { TaskBotStore } from "./taskbot-store.js";
import { TaskBotService, type TaskBotSessionManager } from "./taskbot-service.js";
import { handleTaskBotAdminRoute } from "./taskbot-route.js";
import { TemplateApplyService } from "./templates/template-apply-service.js";
import { TemplateStore } from "./templates/template-store.js";
import type { StoredProviderConfig } from "./provider-config.js";

test("PATROL-58: 复用建群同步应用新选模型不残留旧模型；活跃会话透出 modelMismatch 且空闲 resetSession=true 立即解绑", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-patrol-58-"));
  t.after(async () => { await fs.rm(root, { recursive: true, force: true }); });

  const taskBotStore = new TaskBotStore(path.join(root, "taskbots"));
  const botGroupStore = new BotGroupStore(path.join(root, "botgroups"));
  const templateStore = new TemplateStore(path.join(root, "templates"));

  // 创建一个旧模型为 old-model 的可复用 Lead 智能体
  const { bot: existingLead } = await taskBotStore.createBot({
    name: "旧架构师",
    sourceTemplateId: "tpl-lead-role",
    provider: "codex",
    providerConfigId: "p-codex",
    model: "old-model",
    executionMode: "direct",
  });

  const providers: StoredProviderConfig[] = [
    {
      id: "p-codex",
      type: "codex",
      displayName: "Codex",
      models: ["old-model", "new-model"],
      defaultModel: "new-model",
      enabled: true,
      order: 0,
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    },
  ];

  // 注册一个仅包含该 Lead 角色的蓝图
  const { blueprint } = await templateStore.createBlueprint({
    name: "复用测验群",
    description: "验证复用成员更新模型",
    members: [{
      memberKey: "lead",
      roleTemplateId: "tpl-lead-role",
      name: "架构师",
      handle: "lead",
      role: "lead",
      focus: "架构设计",
      description: "Lead",
      executionMode: "direct",
      permissionMode: "auto",
      worktreeMode: "direct",
      recommendedSkills: [],
      identity: "# Lead",
      soul: "# Soul",
      knowledgeFiles: [],
    }],
    orchestration: { autonomousEnabled: true },
  });

  const sessionsMap = new Map<string, any>();
  const fakeSessions = {
    getSessionById: (id: string) => sessionsMap.get(id),
    interruptSession: async () => undefined,
    onSessionEvent: () => () => undefined,
    listRecentSessionEvents: () => [],
  } as unknown as TaskBotSessionManager;

  const groupService = new BotGroupService({
    store: botGroupStore,
    taskBotStore,
    sessions: fakeSessions,
  });

  const applyService = new TemplateApplyService({
    templateStore,
    taskBotStore,
    botGroupStore,
    providers: {
      list: () => providers,
      get: (id) => providers.find((p) => p.id === id),
    },
    createGroup: (input) => groupService.createGroup(input),
  });

  // 1. 以 reuse 策略建群并显式指定新模型 new-model
  const applied = await applyService.applyBlueprint(blueprint.id, {
    groupName: "新协作群",
    reuseExistingStrategy: "reuse",
    defaultModelSelection: {
      provider: "codex",
      providerConfigId: "p-codex",
      model: "new-model",
    },
  });

  assert.deepEqual(applied.reusedBotIds, [existingLead.id]);
  const updatedLead = await taskBotStore.getBot(existingLead.id);
  assert.equal(updatedLead?.model, "new-model");

  // 新建群 member-sessions 严格为空，绝不复用旧群 session
  assert.deepEqual(await botGroupStore.getMemberSessions(applied.group.id), {});

  // 2. 模拟该成员已有活跃/可续聊会话运行在 old-model，但 bot 配置为 new-model
  sessionsMap.set("sess-old-1", {
    id: "sess-old-1",
    provider: "codex",
    providerConfigId: "p-codex",
    modelOverride: "old-model",
    status: "completed",
    updatedAt: new Date().toISOString(),
  });
  await botGroupStore.saveMemberSession(applied.group.id, {
    botId: existingLead.id,
    sessionId: "sess-old-1",
    provider: "codex",
    providerConfigId: "p-codex",
    model: "old-model",
    bootstrapHash: "h1",
    softConfigHash: "s1",
    turnCount: 2,
    updatedAt: new Date().toISOString(),
  });

  const listed = await groupService.listGroupSessions(applied.group.id);
  assert.equal(listed.sessions.length, 1);
  assert.equal(listed.sessions[0]?.activeSessionModel, "old-model");
  assert.equal(listed.sessions[0]?.configuredModel, "new-model");
  assert.equal(listed.sessions[0]?.modelMismatch, true);

  // P1-2: GET /botgroups (listGroups) 成员视图同步透出 activeSessionModel / modelMismatch
  const groupsBeforeReset = await groupService.listGroups();
  const groupBeforeReset = groupsBeforeReset.find((g) => g.id === applied.group.id);
  assert.equal(groupBeforeReset?.members[0]?.activeSessionModel, "old-model");
  assert.equal(groupBeforeReset?.members[0]?.activeSessionProvider, "codex");
  assert.equal(groupBeforeReset?.members[0]?.configuredModel, "new-model");
  assert.equal(groupBeforeReset?.members[0]?.modelMismatch, true);

  // 3. 空闲态调用 interruptGroup(groupId, { resetSession: true }) 立即解绑旧会话且成员视图不再误报
  await groupService.interruptGroup(applied.group.id, { resetSession: true });
  assert.deepEqual(await botGroupStore.getMemberSessions(applied.group.id), {});
  const groupsAfterReset = await groupService.listGroups();
  const groupAfterReset = groupsAfterReset.find((g) => g.id === applied.group.id);
  assert.equal(groupAfterReset?.members[0]?.modelMismatch, undefined);
  assert.equal(groupAfterReset?.members[0]?.activeSessionModel, undefined);

  // 4. P1-3 & P1-1: GET /taskbots 透出 modelPendingNewSession，POST /taskbots/:botId/chat/interrupt { resetSession: true } 解绑并保留消息
  const taskBotService = new TaskBotService({
    store: taskBotStore,
    sessions: fakeSessions,
  });
  sessionsMap.set("sess-bot-old", {
    id: "sess-bot-old",
    provider: "codex",
    providerConfigId: "p-codex",
    modelOverride: "old-model",
    status: "completed",
    updatedAt: new Date().toISOString(),
  });
  const primaryThread = await taskBotStore.getOrCreatePrimaryChatThread(existingLead.id);
  await taskBotStore.updateChatThread(existingLead.id, primaryThread.id, (current) => ({
    ...current,
    sessionId: "sess-bot-old",
    messages: [
      {
        id: "msg_keep_1",
        role: "user",
        content: "历史对话消息应保留",
        createdAt: new Date().toISOString(),
      },
    ],
  }));

  const listBefore = await handleTaskBotAdminRoute(
    {
      method: "GET",
      pathname: "/taskbots",
      searchParams: new URLSearchParams(),
      authorized: true,
      readBody: async () => ({}),
    },
    { service: taskBotService },
  );
  assert.equal(listBefore?.status, 200);
  const botsBefore = (listBefore?.body as { bots: Array<Record<string, unknown>> }).bots;
  const targetBefore = botsBefore.find((b) => b.id === existingLead.id);
  assert.equal(targetBefore?.activeSessionModel, "old-model");
  assert.equal(targetBefore?.activeSessionProvider, "codex");
  assert.equal(targetBefore?.modelPendingNewSession, true);

  const interruptRes = await handleTaskBotAdminRoute(
    {
      method: "POST",
      pathname: `/taskbots/${existingLead.id}/chat/interrupt`,
      searchParams: new URLSearchParams(),
      authorized: true,
      readBody: async () => ({ resetSession: true }),
    },
    { service: taskBotService },
  );
  assert.equal(interruptRes?.status, 200);
  const interruptedThread = (interruptRes?.body as { thread: { sessionId?: string; messages: unknown[] } }).thread;
  assert.equal(interruptedThread.sessionId, undefined);
  assert.equal(interruptedThread.messages.length, 1);

  const listAfter = await handleTaskBotAdminRoute(
    {
      method: "GET",
      pathname: "/taskbots",
      searchParams: new URLSearchParams(),
      authorized: true,
      readBody: async () => ({}),
    },
    { service: taskBotService },
  );
  assert.equal(listAfter?.status, 200);
  const botsAfter = (listAfter?.body as { bots: Array<Record<string, unknown>> }).bots;
  const targetAfter = botsAfter.find((b) => b.id === existingLead.id);
  assert.equal(targetAfter?.modelPendingNewSession, undefined);
  assert.equal(targetAfter?.activeSessionModel, undefined);
});
