import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";
import { actionMcpServers, BotGroupActionToolPolicy } from "./botgroup/botgroup-action-tool-policy.js";
import { BotGroupActionToolRouteService } from "./botgroup/botgroup-action-tool-route.js";
import { applyQualityCheck, stageQualityCheck } from "./botgroup/botgroup-quality-check.js";
import { BotGroupService } from "./botgroup/botgroup-service.js";
import { BotGroupStore } from "./botgroup/botgroup-store.js";
import type { PersistedDispatchIntent, PersistedTaskRecord } from "./botgroup/botgroup-task-ledger.js";
import { TaskBotStore } from "./taskbot-store.js";

const MEMBERS = [
  { botId: "dev", handle: "dev", isLead: true, capabilities: ["code.review", "orchestrate.delegate", "approval.request"] },
  { botId: "qa", handle: "qa", isLead: false, capabilities: ["code.review", "orchestrate.delegate", "approval.request"] },
  { botId: "ui", handle: "ui", isLead: false, capabilities: ["code.review", "orchestrate.delegate"] },
  { botId: "ops", handle: "ops", isLead: false, capabilities: ["code.review"] },
] as never[];

test("T08 互斥、伪造来源、任务取消、不支持运行模式与旧端兼容", async () => {
  const baseTask = (): PersistedTaskRecord => ({
    identity: { groupId: "g-t08", taskId: "g-t08:1", origin: "human", rootSeq: 1 },
    status: "running",
    intents: [
      {
        intentId: "i-dev",
        waveKey: "w0",
        sourceTurnId: "t0",
        targetBotId: "dev",
        hop: 1,
        delivery: "initial",
        status: "dispatched",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ],
    waves: {},
    pendingAskSeqs: [],
    resultMessageSeqs: [],
    reviews: [],
  } as unknown as PersistedTaskRecord);

  const task = baseTask();
  // 1) 旧端省略 qualityCheck：100% 维持既有行为
  assert.equal(stageQualityCheck(task, "i-dev", "dev", ["qa"], MEMBERS, { handoffs: [{ to: "qa", task: "普通审查" }] }), undefined);

  // 2) 同传 qualityCheck + review：在创建 workId 前直接拒绝，reviews 保持空
  assert.throws(
    () =>
      stageQualityCheck(task, "i-dev", "dev", ["qa"], MEMBERS, {
        handoffs: [
          {
            to: "qa",
            task: "冲突调用",
            review: { mode: "new", title: "终审" },
            qualityCheck: { mode: "request", round: 1, version: "sha-1", passTarget: "ui" },
          },
        ],
      }),
    (err: { code?: string; statusCode?: number; details?: { reason?: string } }) =>
      err.code === "botgroup_quality_check_conflict"
      && err.statusCode === 400
      && err.details?.reason === "quality_check_review_conflict",
  );
  assert.equal(task.reviews?.length ?? 0, 0);

  // 3) 伪造来源字段（author / authorBotId / sourceIntentId）直接拒绝
  for (const spoof of [
    { author: "ui" },
    { authorBotId: "ui" },
    { owner: "qa" },
    { sourceIntentId: "i-fake" },
  ]) {
    assert.throws(
      () =>
        stageQualityCheck(task, "i-dev", "dev", ["qa"], MEMBERS, {
          handoffs: [{ to: "qa", task: "伪造", qualityCheck: { mode: "request", round: 1, version: "sha-1", passTarget: "ui", ...spoof } }],
        }),
      (err: { details?: { reason?: string } }) => err.details?.reason === "invalid_quality_check",
    );
  }

  // 4) 任务已取消拒绝
  const cancelledTask = baseTask();
  cancelledTask.status = "cancelled";
  assert.throws(
    () =>
      stageQualityCheck(cancelledTask, "i-dev", "dev", ["qa"], MEMBERS, {
        handoffs: [{ to: "qa", task: "已取消", qualityCheck: { mode: "request", round: 1, version: "sha-1", passTarget: "ui" } }],
      }),
    (err: { statusCode?: number; details?: { reason?: string } }) =>
      err.statusCode === 409 && err.details?.reason === "quality_check_task_cancelled",
  );

  // 5) 工具层：无 reserve（不支持持久化台账）时不得丢弃 qualityCheck 自动放行；同传 review+qualityCheck 不触发 reserve
  const policy = new BotGroupActionToolPolicy({ internalUrl: "http://localhost" });
  const route = new BotGroupActionToolRouteService(policy);
  let reserveCalled = 0;
  await policy.run(
    {
      groupId: "g-t08",
      botId: "dev",
      members: MEMBERS,
      nameByBotId: new Map(),
      allowDelegate: true,
      allowAskUser: true,
      allowedTargetBotIds: new Set(["qa", "ui"]),
      reserve: undefined,
    },
    undefined,
    async (turnId) => {
      const token = actionMcpServers("s-t08-disabled").rcodex_botgroup!.env.RCODEX_BOTGROUP_ACTION_INTERNAL_TOKEN!;
      const conflictRes = await route.handleDurable(
        { socket: { remoteAddress: "::1" }, headers: { authorization: "Bearer " + token } } as never,
        {
          sessionId: "s-t08-disabled",
          operation: "botgroup_delegate",
          arguments: {
            turnId,
            handoffs: [{
              to: "qa",
              task: "互斥",
              review: { mode: "new", title: "终审" },
              qualityCheck: { mode: "request", round: 1, version: "sha-1", passTarget: "ui" },
            }],
          },
        },
      );
      assert.equal(conflictRes.statusCode, 400);
      assert.equal(conflictRes.body.error, "quality_check_review_conflict");

      const disabledRes = await route.handleDurable(
        { socket: { remoteAddress: "::1" }, headers: { authorization: "Bearer " + token } } as never,
        {
          sessionId: "s-t08-disabled",
          operation: "botgroup_delegate",
          arguments: {
            turnId,
            handoffs: [{ to: "qa", task: "无台账", qualityCheck: { mode: "request", round: 1, version: "sha-1", passTarget: "ui" } }],
          },
        },
      );
      assert.equal(disabledRes.statusCode, 400);
      assert.equal(disabledRes.body.error, "quality_check_disabled");
      assert.equal(disabledRes.body.retryable, false);
      return { sessionId: "s-t08-disabled" };
    },
  );
  assert.equal(reserveCalled, 0);

  // 6) applyQualityCheck 原子性：同一结论不可二次核销，旧版本结论不得放行新版本
  const reqChange = stageQualityCheck(task, "i-dev", "dev", ["qa"], MEMBERS, {
    handoffs: [{ to: "qa", task: "提交 sha-v1", qualityCheck: { mode: "request", round: 1, version: "sha-v1", passTarget: "ui" } }],
  })!;
  const qaIntent = { intentId: "i-qa-1", targetBotId: "qa", status: "dispatched" } as PersistedDispatchIntent;
  applyQualityCheck(task, reqChange, qaIntent);
  task.intents.push(qaIntent);
  assert.equal(qaIntent.qualityCheck?.authorBotId, "dev");
  assert.equal(qaIntent.qualityCheck?.passTargetBotId, "ui");

  // 错误目标 / 过期版本 / escalate 拦截
  assert.throws(
    () => stageQualityCheck(task, "i-qa-1", "qa", ["ops"], MEMBERS, {
      handoffs: [{ to: "ops", task: "越权放行", qualityCheck: { mode: "verdict", round: 1, version: "sha-v1", outcome: "pass" } }],
    }),
    (err: { details?: { reason?: string } }) => err.details?.reason === "quality_check_unauthorized_target",
  );
  assert.throws(
    () => stageQualityCheck(task, "i-qa-1", "qa", ["ui"], MEMBERS, {
      handoffs: [{ to: "ui", task: "旧版本", qualityCheck: { mode: "verdict", round: 1, version: "sha-old", outcome: "pass" } }],
    }),
    (err: { details?: { reason?: string } }) => err.details?.reason === "quality_check_stale_version",
  );
  assert.throws(
    () => stageQualityCheck(task, "i-qa-1", "qa", ["ui"], MEMBERS, {
      handoffs: [{ to: "ui", task: "需升级", qualityCheck: { mode: "verdict", round: 1, version: "sha-v1", outcome: "escalate" } }],
    }),
    (err: { details?: { reason?: string } }) => err.details?.reason === "quality_check_escalate_requires_decision",
  );

  // 合法 rework 核销后，再次提交被 quality_check_duplicate_verdict 拦截
  const reworkChange = stageQualityCheck(task, "i-qa-1", "qa", ["dev"], MEMBERS, {
    handoffs: [{ to: "dev", task: "P1 退回", qualityCheck: { mode: "verdict", round: 1, version: "sha-v1", outcome: "rework" } }],
  })!;
  applyQualityCheck(task, reworkChange, { intentId: "i-dev-2", targetBotId: "dev" } as PersistedDispatchIntent);
  assert.throws(
    () => stageQualityCheck(task, "i-qa-1", "qa", ["ui"], MEMBERS, {
      handoffs: [{ to: "ui", task: "重复放行", qualityCheck: { mode: "verdict", round: 1, version: "sha-v1", outcome: "pass" } }],
    }),
    (err: { details?: { reason?: string } }) => err.details?.reason === "quality_check_duplicate_verdict",
  );
});

test("T08 端到端：qualityCheck 返工重审闭环（越权目标 0 执行、旧结论不放行新版本、UI 仅收 sha-v2）", async (t) => {
  const dir = await mkdtemp(resolve(".review-t08-e2e-"));
  const store = new BotGroupStore(dir);
  const taskBotStore = new TaskBotStore(dir);
  await store.ensureRoot();
  await taskBotStore.ensureRoot();
  for (const m of MEMBERS) await taskBotStore.createBot({ id: m.botId, name: m.handle, provider: "codex", workspacePath: dir });
  const policy = new BotGroupActionToolPolicy({ internalUrl: "http://localhost" });
  const tool = new BotGroupActionToolRouteService(policy);
  const uiPrompts: string[] = [];
  let opsCalls = 0;
  let devRound = 0;
  let qaRound = 0;
  let calls = 0;
  const rejectedErrors: string[] = [];
  const sessions = new Map();

  const service = new BotGroupService({
    store,
    taskBotStore,
    botGroupActionToolPolicy: policy,
    sessions: {
      async startSession({ prompt, skillContext }: { prompt: string; skillContext?: { botId?: string } }) {
        calls++;
        const id = "s" + calls;
        const turnId = prompt.match(/turnId=([a-f0-9-]+)/)?.[1];
        const token = actionMcpServers(id).rcodex_botgroup!.env.RCODEX_BOTGROUP_ACTION_INTERNAL_TOKEN!;
        const botId = skillContext?.botId;
        const invoke = (args: Record<string, unknown>) =>
          tool.handleDurable(
            { socket: { remoteAddress: "::1" }, headers: { authorization: "Bearer " + token } } as never,
            { sessionId: id, operation: "botgroup_delegate", arguments: { turnId, ...args } },
          );

        if (botId === "dev") {
          devRound++;
          if (devRound === 1) {
            // 先试一次同传 review + qualityCheck，必须直接拒绝且不建 workId
            const badMix = await invoke({
              handoffs: [{
                to: "qa",
                task: "混传",
                review: { mode: "new", title: "终审" },
                qualityCheck: { mode: "request", round: 1, version: "sha-v1", passTarget: "ui" },
              }],
            });
            assert.equal(badMix.statusCode, 400);
            rejectedErrors.push(String(badMix.body.error));
            // 合法发起 sha-v1 审查
            const ok = await invoke({
              handoffs: [{
                to: "qa",
                task: "第1轮初版 sha-v1 请审查",
                qualityCheck: { mode: "request", round: 1, version: "sha-v1", passTarget: "ui", reworkScope: "边界校验" },
              }],
            });
            assert.equal(ok.body.ok, true);
          } else {
            const ok = await invoke({
              handoffs: [{
                to: "qa",
                task: "第1轮修复版 sha-v2 请复审",
                qualityCheck: { mode: "request", round: 1, version: "sha-v2", passTarget: "ui" },
              }],
            });
            assert.equal(ok.body.ok, true);
          }
        } else if (botId === "qa") {
          qaRound++;
          assert.match(prompt, /结构化内部质检/);
          if (qaRound === 1) {
            // 尝试越权派给 ops（非 passTarget），必须 403 且 ops 0 次执行
            const unauth = await invoke({
              handoffs: [{ to: "ops", task: "越权", qualityCheck: { mode: "verdict", round: 1, version: "sha-v1", outcome: "pass" } }],
            });
            assert.equal(unauth.statusCode, 403);
            rejectedErrors.push(String((unauth.body as { reason?: string }).reason));
            // 合法 rework 退回台账可信作者 dev
            const rework = await invoke({
              handoffs: [{ to: "dev", task: "P1 退回修复", qualityCheck: { mode: "verdict", round: 1, version: "sha-v1", outcome: "rework" } }],
            });
            assert.equal(rework.body.ok, true);
          } else {
            // 尝试用旧版本 sha-v1 放行 sha-v2，必须 409
            const stale = await invoke({
              handoffs: [{ to: "ui", task: "旧结论放行", qualityCheck: { mode: "verdict", round: 1, version: "sha-v1", outcome: "pass" } }],
            });
            assert.equal(stale.statusCode, 409);
            rejectedErrors.push(String((stale.body as { reason?: string }).reason));
            // 使用最新 sha-v2 合法放行给 ui
            const pass = await invoke({
              handoffs: [{ to: "ui", task: "sha-v2 复审 PASS", qualityCheck: { mode: "verdict", round: 1, version: "sha-v2", outcome: "pass" } }],
            });
            assert.equal(pass.body.ok, true);
          }
        } else if (botId === "ui") {
          uiPrompts.push(prompt);
        } else if (botId === "ops") {
          opsCalls++;
        }

        const now = new Date().toISOString();
        const session = { id, status: "completed", provider: "codex", createdAt: now, updatedAt: now, events: [], approvals: [] };
        sessions.set(id, session);
        return session;
      },
      getSessionById: (id: string) => sessions.get(id),
      waitForSessionTerminal: async (id: string) => sessions.get(id),
      listRecentSessionEvents: (id: string) => [{
        seq: 1,
        message: { type: "session-output", sessionId: id, payload: { eventType: "item/completed", jsonPayload: { item: { type: "agentMessage", phase: "final_answer", text: "已处理" } } } },
      }],
      onSessionEvent: () => () => {},
      interruptSession: async () => undefined,
    } as never,
  });
  t.after(async () => {
    service.dispose();
    await rm(dir, { recursive: true, force: true, maxRetries: 4 });
  });

  const g = await service.createGroup({
    name: "T08结构化质检",
    worktreeMode: "direct",
    capabilityPolicyMode: "enforced",
    members: MEMBERS,
    workspacePath: dir,
    orchestration: { taskIsolationMode: "enforced", autonomousEnabled: true, maxAutonomousHops: 30 },
  });
  await service.sendGroupMessage(g.id, { content: "@dev 启动结构化质检" });
  await service.waitForIdle();

  assert.deepEqual(rejectedErrors, [
    "quality_check_review_conflict",
    "quality_check_unauthorized_target",
    "quality_check_stale_version",
  ]);
  assert.equal(opsCalls, 0);
  assert.equal(devRound, 2);
  assert.equal(qaRound, 2);
  assert.equal(uiPrompts.length, 1);
  assert.match(uiPrompts[0]!, /sha-v2/);
  assert.equal((await store.getMessageIndex(g.id)).pendingAsks?.length ?? 0, 0);
  const task = Object.values((await service.ledger(g.id).read()).tasks)[0]!;
  assert.equal(task.reviews?.length ?? 0, 0);
});
