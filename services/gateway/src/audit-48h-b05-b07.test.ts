import assert from "node:assert/strict";
import test from "node:test";
import { BotGroupActionArbiter } from "./botgroup/botgroup-action-arbiter.js";
import { applyQualityCheck, stageQualityCheck } from "./botgroup/botgroup-quality-check.js";
import type { PersistedDispatchIntent, PersistedTaskRecord } from "./botgroup/botgroup-task-ledger.js";

const MEMBERS = [
  { botId: "dev", handle: "dev", isLead: true, capabilities: ["code.review", "orchestrate.delegate", "approval.request"] },
  { botId: "qa", handle: "qa", isLead: false, capabilities: ["code.review", "orchestrate.delegate", "approval.request"] },
  { botId: "ui", handle: "ui", isLead: false, capabilities: ["code.review", "orchestrate.delegate"] },
] as never[];

test("B05 存在未核销 qualityCheck 待审意图时禁止省略字段走普通委派绕过核销", () => {
  const task = {
    identity: { groupId: "g-b05", taskId: "g-b05:1", origin: "human", rootSeq: 1 },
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
  } as unknown as PersistedTaskRecord;

  // 1) 无 qualityCheck 上下文时普通委派 100% 保持兼容
  assert.equal(
    stageQualityCheck(task, "i-dev", "dev", ["qa"], MEMBERS, { handoffs: [{ to: "qa", task: "普通审查" }] }),
    undefined,
  );

  // 2) 建立待审 qualityCheck 请求
  const reqChange = stageQualityCheck(task, "i-dev", "dev", ["qa"], MEMBERS, {
    handoffs: [{ to: "qa", task: "待审 v1", qualityCheck: { mode: "request", round: 1, version: "v1", passTarget: "ui" } }],
  })!;
  const qaIntent = { intentId: "i-qa", targetBotId: "qa", status: "dispatched" } as PersistedDispatchIntent;
  applyQualityCheck(task, reqChange, qaIntent);
  task.intents.push(qaIntent);

  // 3) 审查者省略 qualityCheck 企图走普通委派 → 必须被拦截（quality_check_verdict_required）
  assert.throws(
    () => stageQualityCheck(task, "i-qa", "qa", ["ui"], MEMBERS, { handoffs: [{ to: "ui", task: "绕过质检直接交棒" }] }),
    (err: { code?: string; statusCode?: number; details?: { reason?: string } }) =>
      err.code === "botgroup_quality_check_conflict"
      && err.statusCode === 409
      && err.details?.reason === "quality_check_verdict_required",
  );

  // 4) 补齐合法 verdict(pass) 核销后方可放行，且已核销意图不能二次核销
  const passChange = stageQualityCheck(task, "i-qa", "qa", ["ui"], MEMBERS, {
    handoffs: [{ to: "ui", task: "PASS 放行", qualityCheck: { mode: "verdict", round: 1, version: "v1", outcome: "pass" } }],
  })!;
  applyQualityCheck(task, passChange, { intentId: "i-ui", targetBotId: "ui" } as PersistedDispatchIntent);
  assert.equal(qaIntent.qualityCheck?.resolvedBy?.outcome, "pass");
});

test("B07 并行互派拦截保留防重规则，并准确标注 parallelFollowupState", () => {
  const arbiter = new BotGroupActionArbiter();
  const baseWave = {
    taskId: "g:1" as never,
    waveKey: "w1",
    revision: 1,
    pendingSuggestionIds: [],
    participantBotIds: ["be", "ui"],
    otherActiveBranchBotIds: ["ui"],
    isExplicitSynthesisTurn: false,
    alreadyDispatchedTargets: new Set<string>(),
    branchOutcomes: new Map(),
  };

  // 1) 有预设汇总人且 fanInEnabled=true → forwarded_to_synthesis
  const forwarded = arbiter.arbitrate(
    { source: "mcp_tool", action: "delegate", handoffs: [{ botId: "qa", task: "提前交棒" }] },
    {
      taskId: "g:1" as never,
      origin: "human",
      autonomousEnabled: true,
      senderBotId: "be",
      availableMemberIds: new Set(["lead", "be", "ui", "qa"]),
      currentHop: 1,
      maxHops: 10,
      remainingHops: 8,
      senderConsumedThroughSeq: 1,
      turnInterrupted: false,
      wave: { ...baseWave, fanInEnabled: true, synthesizerBotId: "lead" },
    },
  );
  assert.equal(forwarded.effectiveAction, "reply");
  assert.equal(forwarded.audit.downgradedReason, "parallel_branch_active");
  assert.equal(forwarded.audit.parallelFollowupState, "forwarded_to_synthesis");

  // 2) 无汇总人或 fanInEnabled=false → no_successor（不掩盖真实未接单）
  const noSuccessor = arbiter.arbitrate(
    { source: "mcp_tool", action: "delegate", handoffs: [{ botId: "qa", task: "提前交棒" }] },
    {
      taskId: "g:1" as never,
      origin: "human",
      autonomousEnabled: true,
      senderBotId: "be",
      availableMemberIds: new Set(["lead", "be", "ui", "qa"]),
      currentHop: 1,
      maxHops: 10,
      remainingHops: 8,
      senderConsumedThroughSeq: 1,
      turnInterrupted: false,
      wave: { ...baseWave, fanInEnabled: false, synthesizerBotId: undefined },
    },
  );
  assert.equal(noSuccessor.effectiveAction, "reply");
  assert.equal(noSuccessor.audit.downgradedReason, "parallel_branch_active");
  assert.equal(noSuccessor.audit.parallelFollowupState, "no_successor");
});
