import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  applyPartialCancelledProjection,
  isPartialCancelledTask,
} from "./botgroup/botgroup-task-board-projector.js";
import { BotGroupTaskBoardStore } from "./botgroup/botgroup-task-board-store.js";
import type { BotGroupBoardTask } from "./botgroup/botgroup-task-board-types.js";
import { BotGroupStore } from "./botgroup/botgroup-store.js";
import { BotGroupTaskLedger } from "./botgroup/botgroup-task-ledger.js";
import { BotGroupService, formatDeduplicatedRestartReminder } from "./botgroup/botgroup-service.js";
import { TaskBotStore } from "./taskbot-store.js";

test("B04-A 多人任务存在未豁免 cancelled 分支不得投影为 done，尊重 manualOverride", () => {
  assert.equal(
    isPartialCancelledTask({
      wholeTaskCancelled: false,
      expectedParticipants: 2,
      doneCount: 1,
      unwaivedCancelledCount: 1,
    }),
    true,
  );
  // 整单取消或已豁免单分支不触发 partial_cancelled
  assert.equal(
    isPartialCancelledTask({
      wholeTaskCancelled: true,
      expectedParticipants: 2,
      doneCount: 1,
      unwaivedCancelledCount: 1,
    }),
    false,
  );
  assert.equal(
    isPartialCancelledTask({
      wholeTaskCancelled: false,
      expectedParticipants: 2,
      doneCount: 1,
      unwaivedCancelledCount: 0,
    }),
    false,
  );

  const task = {
    id: "bt_g_293",
    autoStatus: "done",
    effectiveStatus: "done",
    steps: [
      { id: "s1", state: "done" },
      { id: "s2", state: "cancelled" },
    ],
  } as unknown as BotGroupBoardTask;
  applyPartialCancelledProjection(task, {
    wholeTaskCancelled: false,
    expectedParticipants: 2,
    unwaivedCancelledCount: 1,
  });
  assert.equal(task.autoStatus, "attention");
  assert.equal(task.attentionReason, "partial_cancelled");
  assert.equal(task.effectiveStatus, "attention");
  assert.equal(task.completedAt, undefined);

  // 尊重用户 manualOverride 视图偏好，不覆盖手动标记
  const overridden = {
    id: "bt_g_294",
    autoStatus: "done",
    effectiveStatus: "done",
    manualOverride: { status: "done", at: "2026-12-30T00:00:00.000Z" },
    steps: [{ id: "s1", state: "done" }],
  } as unknown as BotGroupBoardTask;
  applyPartialCancelledProjection(overridden, {
    wholeTaskCancelled: false,
    expectedParticipants: 2,
    unwaivedCancelledCount: 1,
  });
  assert.equal(overridden.autoStatus, "attention");
  assert.equal(overridden.attentionReason, "partial_cancelled");
  assert.equal(overridden.effectiveStatus, "done");
});

test("B04-B 重启提醒按 (taskId, stateVersion) 去重、折叠超 20 项并在重开后恢复提醒", () => {
  const baseTasks = Array.from({ length: 20 }, (_, i) => ({
    taskId: `g:${100 + i}`,
    rootSeq: 100 + i,
    status: "needs_attention",
    stateVersion: "needs_attention:1",
    label: "待核对",
  }));

  // 第 1 次重启：20 项新增 + 超出 20 项的 5 项总数折叠
  const r1 = formatDeduplicatedRestartReminder({
    tasks: baseTasks,
    totalCount: 25,
    previousWatermark: new Map(),
  });
  assert.equal(r1.changedCount, 20);
  assert.equal(r1.unchangedCount, 0);
  assert.equal(r1.omittedCount, 5);
  assert.match(r1.text, /#100 待核对/);
  assert.match(r1.text, /总计 25 项/);

  // 第 2、3 次连续重启无变化：逐条不再刷屏，只输出单条折叠汇总
  const r2 = formatDeduplicatedRestartReminder({
    tasks: baseTasks,
    totalCount: 25,
    previousWatermark: r1.nextWatermark,
  });
  assert.equal(r2.changedCount, 0);
  assert.equal(r2.unchangedCount, 20);
  assert.doesNotMatch(r2.text, /#100/);
  assert.match(r2.text, /未变化历史待核对项 20 项/);

  // 任务结案（从列表消失）+ 另一任务重开（stateVersion 变更）：仅提醒重开任务
  const reopened = [
    { ...baseTasks[0]!, stateVersion: "needs_attention:2" },
    ...baseTasks.slice(2),
  ];
  const r3 = formatDeduplicatedRestartReminder({
    tasks: reopened,
    totalCount: 19,
    previousWatermark: r2.nextWatermark,
  });
  assert.equal(r3.changedCount, 1);
  assert.equal(r3.unchangedCount, 18);
  assert.match(r3.text, /#100 待核对/);
  assert.doesNotMatch(r3.text, /#101/);
  assert.equal(r3.nextWatermark.has("g:101"), false);
});

test("B04-A 端到端：真实 BotGroupTaskBoardStore.syncGroupNow 联动台账将部分取消任务投为 partial_cancelled", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-b04a-e2e-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  const store = new BotGroupStore(dir);
  const taskBotStore = new TaskBotStore(dir);
  await store.ensureRoot();
  await taskBotStore.ensureRoot();
  await taskBotStore.createBot({ id: "bot-a", name: "甲", provider: "codex" });
  await taskBotStore.createBot({ id: "bot-b", name: "乙", provider: "codex" });
  const group = await store.createGroup({
    name: "部分取消群",
    members: [
      { botId: "bot-a", handle: "bot-a", isLead: true },
      { botId: "bot-b", handle: "bot-b", isLead: false },
    ],
  });

  const rootMsg = await store.appendMessage(group.id, {
    senderType: "user",
    senderName: "管理员",
    kind: "chat",
    content: "@甲 @乙 协作任务",
  });
  await store.appendMessage(group.id, {
    senderType: "bot",
    senderBotId: "bot-a",
    senderName: "甲",
    kind: "chat",
    content: "甲已完成",
    meta: { sourceMessageSeqs: [rootMsg.seq] },
  });

  const ledger = new BotGroupTaskLedger(store.groupDir(group.id), group.id);
  await ledger.write(() => undefined, true);
  const created = await ledger.createTask(
    { groupId: group.id, taskId: `${group.id}:${rootMsg.seq}`, origin: "human", rootSeq: rootMsg.seq },
    ["bot-a", "bot-b"],
    "message",
  );
  await ledger.update(created.identity.taskId, undefined, (rec) => {
    rec.status = "needs_attention";
    rec.intents[0]!.status = "completed";
    rec.intents[1]!.status = "cancelled";
  });

  const boardStore = new BotGroupTaskBoardStore({
    dataDir: dir,
    groupStore: store,
    taskBotStore,
    getLiveActivities: () => [],
  });
  t.after(() => boardStore.dispose());

  const board = await boardStore.syncGroupNow(group.id, false);
  const projected = board?.tasks.find((item) => item.rootSeq === rootMsg.seq);
  assert.ok(projected, "看板必须生成任务");
  assert.equal(projected.autoStatus, "attention");
  assert.equal(projected.attentionReason, "partial_cancelled");
  assert.equal(projected.effectiveStatus, "attention");

  // 若用户手动标记看板完成，仍保留 manualOverride 视图偏好但 autoStatus 保持 attention
  await boardStore.patchTaskOverride(group.id, projected.id, { action: "mark_done" });
  const afterOverride = await boardStore.syncGroupNow(group.id, false);
  const overridden = afterOverride?.tasks.find((item) => item.rootSeq === rootMsg.seq);
  assert.equal(overridden?.autoStatus, "attention");
  assert.equal(overridden?.attentionReason, "partial_cancelled");
  assert.equal(overridden?.effectiveStatus, "done");
});

test("B04-B 端到端：新建 BotGroupService 实例模拟连续 3 次重启，水印跨进程持久化去重", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-b04b-e2e-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  const store = new BotGroupStore(dir);
  const taskBotStore = new TaskBotStore(dir);
  await store.ensureRoot();
  await taskBotStore.ensureRoot();
  await taskBotStore.createBot({ id: "ops", name: "运维", provider: "codex" });
  const group = await store.createGroup({
    name: "重启去重群",
    members: [{ botId: "ops", handle: "ops", isLead: true }],
    orchestration: { taskIsolationMode: "enforced" },
  });
  const rootMsg = await store.appendMessage(group.id, {
    senderType: "user",
    senderName: "管理员",
    kind: "chat",
    content: "历史任务",
  });
  const ledger = new BotGroupTaskLedger(store.groupDir(group.id), group.id);
  await ledger.write(() => undefined, true);
  const task = await ledger.createTask(
    { groupId: group.id, taskId: `${group.id}:${rootMsg.seq}`, origin: "human", rootSeq: rootMsg.seq },
    ["ops"],
    "message",
  );
  await ledger.update(task.identity.taskId, undefined, (rec) => {
    rec.status = "needs_attention";
  });

  const makeService = () =>
    new BotGroupService({
      store,
      taskBotStore,
      sessions: {
        startSession: async () => { throw new Error("not used"); },
        getSessionById: () => undefined,
        waitForSessionTerminal: async () => { throw new Error("not used"); },
        listRecentSessionEvents: () => [],
        interruptSession: async () => undefined,
        onSessionEvent: () => () => undefined,
      } as never,
    });

  const runRestart = async (handoffId: string): Promise<string> => {
    const svc = makeService();
    try {
      await svc.handleDeployPendingCompleted(
        {
          version: 1,
          handoffId,
          targetCommit: "5c488e68",
          groupId: group.id,
          phase: "verifying",
          requestedAt: new Date().toISOString(),
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
        },
        { commitMatched: true, runningCommit: "5c488e68", newPid: 1234, buildVerification: "verified" },
        { autoVerifyTurn: false },
      );
      const msgs = (await store.queryMessages(group.id, { limit: 20 })).messages;
      return msgs.at(-1)?.content ?? "";
    } finally {
      svc.dispose();
    }
  };

  // 第 1 次重启：显式提醒 #rootSeq（真实 initializeLedger 会标为 重启中断）
  const m1 = await runRestart("h1");
  assert.match(m1, new RegExp(`#${rootMsg.seq} (?:待核对|重启中断)`));

  // 第 2、3 次新进程重启：未变化历史项折叠汇总，不再逐条刷屏
  const m2 = await runRestart("h2");
  assert.doesNotMatch(m2, new RegExp(`#${rootMsg.seq} `));
  assert.match(m2, /未变化历史待核对项 1 项/);
  const m3 = await runRestart("h3");
  assert.doesNotMatch(m3, new RegExp(`#${rootMsg.seq} `));
  assert.match(m3, /未变化历史待核对项 1 项/);

  // 任务状态版本变化（重开/更新）后，第 4 次重启恢复显式提醒
  await ledger.update(task.identity.taskId, undefined, (rec) => {
    rec.revision = (rec.revision ?? 0) + 1;
  });
  const m4 = await runRestart("h4");
  assert.match(m4, new RegExp(`#${rootMsg.seq} (?:待核对|重启中断)`));

  // 正式结案后，第 5 次重启不再出现该任务
  await ledger.update(task.identity.taskId, undefined, (rec) => {
    rec.status = "completed";
  });
  const m5 = await runRestart("h5");
  assert.doesNotMatch(m5, new RegExp(`#${rootMsg.seq}`));
  assert.doesNotMatch(m5, /未变化历史待核对项/);
});
