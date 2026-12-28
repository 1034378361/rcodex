import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { BotGroupActionArbiter } from "./botgroup-action-arbiter.js";
import { BotGroupActionToolPolicy } from "./botgroup-action-tool-policy.js";
import {
  BotGroupDeliveryCoordinator,
  type BotGroupDeliveryItem,
  type DeliveryScope,
} from "./botgroup-delivery.js";
import {
  buildGroupChatStaticInstructions,
  buildGroupChatTurnPrompt,
} from "./botgroup-prompt.js";
import { routeGroupMessage } from "./botgroup-router.js";
import {
  buildAutoForwardTaskSummary,
  canCoalesceDeliveryItems,
  formatCoalescedBatchTask,
} from "./botgroup-scheduling-coalesce.js";
import {
  BOTGROUP_COALESCE_MAX_ITEMS,
  BOTGROUP_COALESCE_MAX_TASK_CHARS,
  BOTGROUP_MAX_DELEGATES_PER_TURN,
  type BotGroupConfig,
  type BotGroupMemberBinding,
} from "./botgroup-types.js";
import type { TaskBotConfig } from "../taskbot-types.js";

function makeDeliveryItem(overrides: Partial<BotGroupDeliveryItem> = {}): BotGroupDeliveryItem {
  return {
    id: overrides.id ?? "dlv_1",
    groupId: overrides.groupId ?? "grp_1",
    generation: overrides.generation ?? 1,
    fromType: overrides.fromType ?? "bot",
    fromBotId: overrides.fromBotId ?? "bot_ux",
    fromName: overrides.fromName ?? "UX",
    fromHandle: overrides.fromHandle ?? "ux",
    targetBotId: overrides.targetBotId ?? "bot_dev",
    task: overrides.task ?? "实现页面交互",
    hop: overrides.hop ?? 2,
    createdAt: overrides.createdAt ?? "2026-12-26T12:00:00.000Z",
    ...overrides,
  };
}

function makeMembers(): BotGroupMemberBinding[] {
  return [
    { botId: "bot_pm", handle: "pm", role: "lead", focus: "产品定义与需求统筹" },
    { botId: "bot_ux", handle: "ux", role: "specialist", focus: "交互流程与状态机设计" },
    { botId: "bot_ui", handle: "ui", role: "specialist", focus: "视觉系统与组件样式规范" },
    { botId: "bot_dev", handle: "dev", role: "dev", focus: "前后端代码落地与单测" },
    { botId: "bot_qa", handle: "qa", role: "qa", focus: "增量代码审计与质量把关" },
    { botId: "bot_ops", handle: "ops", role: "ops", focus: "发布核验与运维保障" },
  ];
}

function makeGroup(members: BotGroupMemberBinding[] = makeMembers()): BotGroupConfig {
  return {
    id: "grp_sched",
    name: "调度提效测试群",
    enabled: true,
    members,
    orchestration: {
      autonomousEnabled: true,
      autoRouteProviderConfigId: "prov_light",
      autoRouteModel: "light-router",
    },
    createdAt: "2026-12-26T00:00:00.000Z",
    updatedAt: "2026-12-26T00:00:00.000Z",
  } as BotGroupConfig;
}

test("WP1: canCoalesceDeliveryItems 严格执行 6 条安全边界与 4 条/6000 字上限", () => {
  const scopeA: DeliveryScope = {
    taskId: "grp_1:10",
    waveKey: "grp_1:10:w:1",
    origin: "human",
    intents: { bot_dev: "int_1" },
  };
  const scopeAOtherWave: DeliveryScope = {
    taskId: "grp_1:10",
    waveKey: "grp_1:10:w:2",
    origin: "human",
    intents: { bot_dev: "int_2" },
  };
  const scopeB: DeliveryScope = {
    taskId: "grp_1:11",
    waveKey: "grp_1:11:w:1",
    origin: "human",
    intents: { bot_dev: "int_3" },
  };

  const first = makeDeliveryItem({ scope: scopeA, task: "任务一" });
  const sameTaskBot = makeDeliveryItem({ id: "dlv_2", fromBotId: "bot_ui", scope: scopeAOtherWave, task: "任务二" });
  assert.equal(canCoalesceDeliveryItems(first, sameTaskBot, 1, first.task.length), true);

  // 跨 taskId / 跨 replyToAskSeq / 跨 origin 不可混批
  const diffTask = makeDeliveryItem({ scope: scopeB, task: "任务三" });
  assert.equal(canCoalesceDeliveryItems(first, diffTask, 1, first.task.length), false);
  const diffAsk = makeDeliveryItem({ scope: { ...scopeA, replyToAskSeq: 99 }, task: "拍板" });
  assert.equal(canCoalesceDeliveryItems(first, diffAsk, 1, first.task.length), false);

  // isSynthesis / recoveryOnly 独占不可混批
  assert.equal(canCoalesceDeliveryItems(first, makeDeliveryItem({ scope: scopeA, isSynthesis: true }), 1, 10), false);
  assert.equal(canCoalesceDeliveryItems(first, makeDeliveryItem({ scope: scopeA, recoveryOnly: true }), 1, 10), false);

  // 人类新消息不与 Bot 交棒混批；显式 supplement 允许合并
  const humanNew = makeDeliveryItem({ fromType: "user", fromBotId: undefined, scope: scopeA });
  assert.equal(canCoalesceDeliveryItems(first, humanNew, 1, 10), false);
  const humanSupplement = makeDeliveryItem({ fromType: "user", fromBotId: undefined, supplement: true, scope: scopeA });
  assert.equal(canCoalesceDeliveryItems(first, humanSupplement, 1, 10), true);

  // 批上限 4 条与总字数 6000 限制
  assert.equal(canCoalesceDeliveryItems(first, sameTaskBot, BOTGROUP_COALESCE_MAX_ITEMS, 100), false);
  const longTask = "x".repeat(BOTGROUP_COALESCE_MAX_TASK_CHARS);
  assert.equal(canCoalesceDeliveryItems(first, makeDeliveryItem({ scope: scopeA, task: longTask }), 1, 10), false);

  const formatted = formatCoalescedBatchTask([first, sameTaskBot]);
  assert.match(formatted, /\[合并任务 1\/2/);
  assert.match(formatted, /\[合并任务 2\/2/);
});

test("WP1: 扇出上限统一为 5（Arbiter 放行 5 路、拦截 6 路）", () => {
  assert.equal(BOTGROUP_MAX_DELEGATES_PER_TURN, 5);
  const arbiter = new BotGroupActionArbiter();
  const memberIds = new Set(["bot_pm", "bot_ux", "bot_ui", "bot_dev", "bot_qa", "bot_ops", "bot_extra"]);
  const baseCtx = {
    taskId: "grp_1:1" as const,
    origin: "human" as const,
    autonomousEnabled: true,
    senderBotId: "bot_pm",
    availableMemberIds: memberIds,
    currentHop: 1,
    maxHops: 20,
    remainingHops: 10,
    turnInterrupted: false,
    senderConsumedThroughSeq: 1,
  };

  const five = arbiter.arbitrate(
    {
      source: "mcp_tool",
      action: "delegate",
      handoffs: [
        { botId: "bot_ux", task: "t1" },
        { botId: "bot_ui", task: "t2" },
        { botId: "bot_dev", task: "t3" },
        { botId: "bot_qa", task: "t4" },
        { botId: "bot_ops", task: "t5" },
      ],
    },
    baseCtx,
  );
  assert.equal(five.effectiveAction, "delegate");
  assert.equal(five.approvedHandoffs.length, 5);

  const six = arbiter.arbitrate(
    {
      source: "mcp_tool",
      action: "delegate",
      handoffs: [
        { botId: "bot_ux", task: "t1" },
        { botId: "bot_ui", task: "t2" },
        { botId: "bot_dev", task: "t3" },
        { botId: "bot_qa", task: "t4" },
        { botId: "bot_ops", task: "t5" },
        { botId: "bot_extra", task: "t6" },
      ],
    },
    baseCtx,
  );
  assert.equal(six.effectiveAction, "reply");
  assert.equal(six.audit.downgradedReason, "invalid_input");
});

test("WP1: Bot 短合并窗口吸收并发交棒为单批，人类消息 0ms 提前 flush", async () => {
  const executedBatches: Array<{ botId: string; tasks: string[] }> = [];
  let releaseUx!: () => void;
  let releaseUi!: () => void;
  const uxGate = new Promise<void>((r) => { releaseUx = r; });
  const uiGate = new Promise<void>((r) => { releaseUi = r; });

  const coordinator = new BotGroupDeliveryCoordinator(
    async (ctx) => {
      executedBatches.push({
        botId: ctx.targetBotId,
        tasks: ctx.batch.map((i) => i.task),
      });
      if (ctx.targetBotId === "bot_ux") {
        await uxGate;
        coordinator.enqueueHandoffs(ctx.groupId, ctx.generation, [
          { fromBotId: "bot_ux", fromName: "UX", targetBotId: "bot_dev", task: "UX 交付", parentHop: 1 },
        ]);
        coordinator.recordTurnOutcome(ctx.groupId, ctx.generation, "bot_ux", { responded: true, hop: 1 });
      } else if (ctx.targetBotId === "bot_ui") {
        await uiGate;
        coordinator.enqueueHandoffs(ctx.groupId, ctx.generation, [
          { fromBotId: "bot_ui", fromName: "UI", targetBotId: "bot_dev", task: "UI 交付", parentHop: 1 },
        ]);
        coordinator.recordTurnOutcome(ctx.groupId, ctx.generation, "bot_ui", { responded: true, hop: 1 });
      } else {
        coordinator.recordTurnOutcome(ctx.groupId, ctx.generation, ctx.targetBotId, { responded: true, hop: 2 });
      }
    },
    () => new Date("2026-12-26T12:00:00.000Z"),
    undefined,
    undefined,
    undefined,
    undefined,
    { coalesceWindowMs: 80 },
  );

  try {
    coordinator.startChain({
      groupId: "grp_win",
      senderName: "管理员",
      content: "一起设计页面",
      targetBotIds: ["bot_ux", "bot_ui"],
      fanInEnabled: false,
    });
    // UX 先完成并发给 dev，此时 UI 仍在运行 → dev 进入 80ms 短合并窗口
    releaseUx();
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(executedBatches.filter((b) => b.botId === "bot_dev").length, 0);

    // UI 在窗口内完成并发给 dev → 两路交棒合并为 1 批，且因同链同伴全部完成自动提前 flush
    releaseUi();
    await coordinator.waitIdle("grp_win");

    const devBatches = executedBatches.filter((b) => b.botId === "bot_dev");
    assert.equal(devBatches.length, 1);
    assert.deepEqual(devBatches[0]!.tasks, ["UX 交付", "UI 交付"]);
    assert.equal(coordinator.metrics.coalescedDeliveryCount, 1);
  } finally {
    coordinator.dispose();
  }
});

test("WP2: ToolPolicy 校验 onAllSettled（合法/单路忽略/禁 self/禁已在 handoffs）", async () => {
  const members = makeMembers();
  const nameByBotId = new Map(members.map((m) => [m.botId, m.handle.toUpperCase()]));
  const policy = new BotGroupActionToolPolicy({ internalUrl: "http://127.0.0.1:0/internal" });

  // 合法 2 路 + onAllSettled
  const okRun = await policy.run(
    {
      groupId: "grp_1",
      botId: "bot_pm",
      members,
      nameByBotId,
      allowDelegate: true,
      allowAskUser: true,
    },
    "sess_ok",
    async (turnId) => {
      const env = policy.servers("sess_ok", (policy as unknown as { turns: Map<string, never> }).turns.get("sess_ok")!).rcodex_botgroup!.env;
      const res = policy.submit("sess_ok", env.RCODEX_BOTGROUP_ACTION_INTERNAL_TOKEN!, "botgroup_delegate", {
        turnId,
        handoffs: [
          { to: "ux", task: "画交互" },
          { to: "ui", task: "画视觉" },
        ],
        onAllSettled: { to: "dev", task: "按交互与视觉落地代码", onlyIfAllSucceeded: true },
      });
      assert.equal(res.ok, true);
      return { sessionId: "sess_ok" };
    },
  );
  assert.equal(okRun.toolAction?.action, "delegate");
  if (okRun.toolAction?.action === "delegate") {
    assert.equal(okRun.toolAction.onAllSettled?.toBotId, "bot_dev");
    assert.equal(okRun.toolAction.onAllSettled?.onlyIfAllSucceeded, true);
  }

  // 单路 handoffs 时静默忽略 onAllSettled
  const singleRun = await policy.run(
    {
      groupId: "grp_1",
      botId: "bot_pm",
      members,
      nameByBotId,
      allowDelegate: true,
      allowAskUser: true,
    },
    "sess_single",
    async (turnId) => {
      const env = policy.servers("sess_single", (policy as unknown as { turns: Map<string, never> }).turns.get("sess_single")!).rcodex_botgroup!.env;
      const res = policy.submit("sess_single", env.RCODEX_BOTGROUP_ACTION_INTERNAL_TOKEN!, "botgroup_delegate", {
        turnId,
        handoffs: [{ to: "ux", task: "单路任务" }],
        onAllSettled: { to: "dev", task: "会被忽略" },
      });
      assert.equal(res.ok, true);
      return { sessionId: "sess_single" };
    },
  );
  assert.equal(singleRun.toolAction?.action, "delegate");
  if (singleRun.toolAction?.action === "delegate") {
    assert.equal(singleRun.toolAction.onAllSettled, undefined);
  }

  // onAllSettled 指向已在 handoffs 中的成员 → 拒绝
  await policy.run(
    {
      groupId: "grp_1",
      botId: "bot_pm",
      members,
      nameByBotId,
      allowDelegate: true,
      allowAskUser: true,
    },
    "sess_dup",
    async (turnId) => {
      const env = policy.servers("sess_dup", (policy as unknown as { turns: Map<string, never> }).turns.get("sess_dup")!).rcodex_botgroup!.env;
      const res = policy.submit("sess_dup", env.RCODEX_BOTGROUP_ACTION_INTERNAL_TOKEN!, "botgroup_delegate", {
        turnId,
        handoffs: [
          { to: "ux", task: "交互" },
          { to: "dev", task: "开发" },
        ],
        onAllSettled: { to: "dev", task: "重复目标" },
      });
      assert.equal(res.ok, false);
      return { sessionId: "sess_dup" };
    },
  );
});

test("WP2: onAllSettled 全成功确定性直推 + 任一失败/PASS/回调拒绝时 100% Fail-Safe 回退原收口人", async () => {
  // 场景 A：全部成功 → 直推给 bot_dev，不二次唤醒 bot_pm
  const logA: Array<{ botId: string; isSynthesis?: boolean; task: string }> = [];
  const coordA = new BotGroupDeliveryCoordinator(
    async (ctx) => {
      const item = ctx.batch[0]!;
      logA.push({ botId: ctx.targetBotId, isSynthesis: item.isSynthesis, task: item.task });
      if (ctx.targetBotId === "bot_pm") {
        coordA.enqueueHandoffs(
          ctx.groupId,
          ctx.generation,
          [
            { fromBotId: "bot_pm", fromName: "PM", targetBotId: "bot_ux", task: "UX", parentHop: 1 },
            { fromBotId: "bot_pm", fromName: "PM", targetBotId: "bot_ui", task: "UI", parentHop: 1 },
          ],
          { toBotId: "bot_dev", toHandle: "dev", task: "请直接编码落地", onlyIfAllSucceeded: true },
        );
        coordA.recordTurnOutcome(ctx.groupId, ctx.generation, "bot_pm", {
          responded: true,
          delegatedTargets: ["bot_ux", "bot_ui"],
          hop: 1,
        });
      } else {
        coordA.recordTurnOutcome(ctx.groupId, ctx.generation, ctx.targetBotId, {
          responded: true,
          hop: item.hop,
          parallelWaveIds: item.parallelWaveId ? [item.parallelWaveId] : [],
        });
      }
    },
    () => new Date("2026-12-26T12:00:00.000Z"),
    undefined,
    undefined,
    undefined,
    undefined,
    {
      coalesceWindowMs: 0,
      onAutoForwardWave: async (ev) => ({
        ok: true,
        task: buildAutoForwardTaskSummary({
          task: ev.spec.task,
          branches: ev.completedBotIds.map((id, idx) => ({
            botId: id,
            botName: id,
            resultSeq: 10 + idx,
            content: `${id} 方案已定稿`,
          })),
        }),
        fromName: "PM",
      }),
    },
  );
  coordA.startChain({
    groupId: "grp_fwd_ok",
    senderName: "管理员",
    content: "做新功能",
    targetBotIds: ["bot_pm"],
    fanInEnabled: true,
    defaultSynthesizerBotId: "bot_pm",
  });
  await coordA.waitIdle("grp_fwd_ok");
  coordA.dispose();

  assert.equal(coordA.metrics.autoForwardedWaveCount, 1);
  assert.equal(coordA.metrics.autoForwardFallbackCount, 0);
  assert.equal(logA.filter((e) => e.botId === "bot_pm").length, 1);
  const devEntry = logA.find((e) => e.botId === "bot_dev");
  assert.ok(devEntry);
  assert.equal(devEntry.isSynthesis, undefined);
  assert.match(devEntry.task, /请直接编码落地/);
  assert.match(devEntry.task, /上游并行分支产出摘要/);

  // 场景 B：UI 失败 → 必须 Fail-Safe 回退标准 isSynthesis 给 bot_pm，绝不直推 bot_dev
  const logB: Array<{ botId: string; isSynthesis?: boolean; fallbackReason?: string }> = [];
  const coordB = new BotGroupDeliveryCoordinator(
    async (ctx) => {
      const item = ctx.batch[0]!;
      logB.push({
        botId: ctx.targetBotId,
        isSynthesis: item.isSynthesis,
        fallbackReason: item.autoForwardFallbackReason,
      });
      if (ctx.targetBotId === "bot_pm" && !item.isSynthesis) {
        coordB.enqueueHandoffs(
          ctx.groupId,
          ctx.generation,
          [
            { fromBotId: "bot_pm", fromName: "PM", targetBotId: "bot_ux", task: "UX", parentHop: 1 },
            { fromBotId: "bot_pm", fromName: "PM", targetBotId: "bot_ui", task: "UI", parentHop: 1 },
          ],
          { toBotId: "bot_dev", toHandle: "dev", task: "请直接编码落地", onlyIfAllSucceeded: true },
        );
        coordB.recordTurnOutcome(ctx.groupId, ctx.generation, "bot_pm", {
          responded: true,
          delegatedTargets: ["bot_ux", "bot_ui"],
          hop: 1,
        });
      } else if (ctx.targetBotId === "bot_ui") {
        coordB.recordTurnOutcome(ctx.groupId, ctx.generation, "bot_ui", {
          failed: true,
          hop: item.hop,
          parallelWaveIds: item.parallelWaveId ? [item.parallelWaveId] : [],
        });
      } else {
        coordB.recordTurnOutcome(ctx.groupId, ctx.generation, ctx.targetBotId, {
          responded: true,
          hop: item.hop,
          parallelWaveIds: item.parallelWaveId ? [item.parallelWaveId] : [],
        });
      }
    },
    () => new Date("2026-12-26T12:00:00.000Z"),
    undefined,
    undefined,
    undefined,
    undefined,
    { coalesceWindowMs: 0 },
  );
  coordB.startChain({
    groupId: "grp_fwd_fb",
    senderName: "管理员",
    content: "做新功能",
    targetBotIds: ["bot_pm"],
    fanInEnabled: true,
    defaultSynthesizerBotId: "bot_pm",
  });
  await coordB.waitIdle("grp_fwd_fb");
  coordB.dispose();

  assert.equal(coordB.metrics.autoForwardedWaveCount, 0);
  assert.equal(coordB.metrics.autoForwardFallbackCount, 1);
  assert.equal(logB.some((e) => e.botId === "bot_dev"), false);
  const synEntry = logB.find((e) => e.botId === "bot_pm" && e.isSynthesis);
  assert.ok(synEntry);
  assert.match(synEntry.fallbackReason ?? "", /失败/);
});

test("WP3: 单 @ 0 LLM 调用；多 @ 支持 parallel/sequential 轻量分拆与 Fail-Open", async () => {
  const members = makeMembers();
  const group = makeGroup(members);
  const nameByBotId = new Map(members.map((m) => [m.botId, m.handle.toUpperCase()]));
  const providers = {
    get: () => ({
      id: "prov_light",
      name: "Light",
      protocol: "openai_compatible" as const,
      baseUrl: "https://mock.local/v1",
      apiKey: "test-key",
      defaultModel: "light-router",
    }),
  };

  // 1. 单 @：绝不调用 fetch
  let fetchCalls = 0;
  const single = await routeGroupMessage({
    group,
    availableMembers: members,
    memberNamesByBotId: nameByBotId,
    content: "@dev 看下后端接口",
    recentMessages: [],
    providers,
    fetchImpl: (async () => {
      fetchCalls += 1;
      throw new Error("should not call LLM on single @");
    }) as typeof fetch,
  });
  assert.equal(fetchCalls, 0);
  assert.deepEqual(single.targetBotIds, ["bot_dev"]);
  assert.equal(single.mentionSplitMode, undefined);
  assert.equal(single.mentionSplitFallback, undefined);

  // 2. 多 @ parallel 模式
  const parallelDecision = await routeGroupMessage({
    group,
    availableMembers: members,
    memberNamesByBotId: nameByBotId,
    content: "@ux @ui 请分别给出交互方案和视觉规范",
    recentMessages: [],
    providers,
    fetchImpl: (async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  mode: "parallel",
                  assignments: [
                    { botId: "bot_ux", subTask: "输出登录页交互状态机与流程" },
                    { botId: "bot_ui", subTask: "输出登录页深浅主题色彩与组件规范" },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )) as typeof fetch,
  });
  assert.equal(parallelDecision.mentionSplitMode, "parallel");
  assert.deepEqual(parallelDecision.targetBotIds, ["bot_ux", "bot_ui"]);
  assert.equal(parallelDecision.taskByBotId?.bot_ux, "输出登录页交互状态机与流程");
  assert.equal(parallelDecision.taskByBotId?.bot_ui, "输出登录页深浅主题色彩与组件规范");

  // 3. 多 @ sequential 模式
  const seqDecision = await routeGroupMessage({
    group,
    availableMembers: members,
    memberNamesByBotId: nameByBotId,
    content: "先 @qa 查清根因，再让 @dev 修复提交",
    recentMessages: [],
    providers,
    fetchImpl: (async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  mode: "sequential",
                  assignments: [
                    { botId: "bot_qa", subTask: "定位线上报错的精确根因与复现路径" },
                    { botId: "bot_dev", subTask: "依据 QA 根因结论修复代码并补单测" },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )) as typeof fetch,
  });
  assert.equal(seqDecision.mentionSplitMode, "sequential");
  assert.deepEqual(seqDecision.targetBotIds, ["bot_qa"]);
  assert.equal(seqDecision.sequentialFollowUps?.length, 1);
  assert.equal(seqDecision.sequentialFollowUps?.[0]?.botId, "bot_dev");

  // 4. 多 @ 非法 JSON → Fail-Open 回退全员并发
  const fallbackDecision = await routeGroupMessage({
    group,
    availableMembers: members,
    memberNamesByBotId: nameByBotId,
    content: "@ux @ui 帮我看下这个页面",
    recentMessages: [],
    providers,
    fetchImpl: (async () =>
      new Response(
        JSON.stringify({ choices: [{ message: { content: "not valid json at all" } }] }),
        { status: 200, headers: { "content-type": "application/json" } },
      )) as typeof fetch,
  });
  assert.equal(fallbackDecision.mentionSplitMode, undefined);
  assert.equal(fallbackDecision.mentionSplitFallback, true);
  assert.deepEqual(fallbackDecision.targetBotIds, ["bot_ux", "bot_ui"]);
});

test("WP3: 动态 COLLABORATION_STATE 携带队友专长互斥与预设接棒链，且静态指令哈希稳定", () => {
  const members = makeMembers();
  const group = makeGroup(members);
  const nameByBotId = new Map(members.map((m) => [m.botId, m.handle.toUpperCase()]));
  const focusByBotId = new Map(members.map((m) => [m.botId, m.focus]));

  const prompt = buildGroupChatTurnPrompt({
    mode: "delta",
    currentBotId: "bot_ux",
    nameByBotId,
    memberFocusByBotId: focusByBotId,
    messages: [],
    deliveries: [
      makeDeliveryItem({
        fromType: "user",
        targetBotId: "bot_ux",
        peerBotIds: ["bot_ui"],
        synthesizerBotId: "bot_pm",
        sequentialFollowUps: [
          { botId: "bot_dev", handle: "dev", name: "DEV", subTask: "依据方案落地代码" },
        ],
        task: "设计交互状态机",
      }),
    ],
  });
  assert.match(prompt, /UI（专注：视觉系统与组件样式规范）/);
  assert.match(prompt, /并行协同与职责互斥约束/);
  assert.match(prompt, /预设下游接棒链/);
  assert.match(prompt, /@dev（DEV）：依据方案落地代码/);

  // 确认 buildGroupChatStaticInstructions 确定性不变（同一输入多次计算哈希完全一致）
  const bot: TaskBotConfig = {
    id: "bot_ux",
    name: "UX",
    provider: "codex",
    enabled: true,
    repoKnowledgePaths: [],
    createdAt: "2026-12-26T00:00:00.000Z",
    updatedAt: "2026-12-26T00:00:00.000Z",
  } as unknown as TaskBotConfig;
  const static1 = buildGroupChatStaticInstructions({
    group,
    member: members[1]!,
    bot,
    botHomeDir: "/tmp/bot_ux",
    coreFiles: { identity: "", soul: "", memory: "" },
    knowledgeFiles: [],
    nameByBotId,
  });
  const static2 = buildGroupChatStaticInstructions({
    group,
    member: members[1]!,
    bot,
    botHomeDir: "/tmp/bot_ux",
    coreFiles: { identity: "", soul: "", memory: "" },
    knowledgeFiles: [],
    nameByBotId,
  });
  const h1 = createHash("sha256").update(static1).digest("hex");
  const h2 = createHash("sha256").update(static2).digest("hex");
  assert.equal(h1, h2);
  assert.doesNotMatch(static1, /预设下游接棒链/);
});

test("WP2 P1-1 回归: handleAutoForwardWave 台账原子推进冲突时不广播任何幽灵直推消息", async () => {
  const appended: Array<Record<string, unknown>> = [];
  const fakeLedger = {
    getTask: async () => ({
      status: "running",
      pendingAskSeqs: [],
      waves: {
        "grp_1:1:w:1": {
          participantBotIds: ["bot_ux", "bot_ui"],
          synthesisState: "waiting",
          suggestions: [],
          dispatchedTargets: [],
          branchResults: {
            bot_ux: { botId: "bot_ux", intentId: "i1", status: "completed", resultSeq: 2 },
            bot_ui: { botId: "bot_ui", intentId: "i2", status: "completed", resultSeq: 3 },
          },
        },
      },
    }),
    update: async (_taskId: string, _rev: unknown, mutator: (t: Record<string, unknown>) => unknown) => {
      // 模拟锁内瞬间新增了 pendingAsk 触发状态冲突
      const liveTask = {
        status: "running",
        pendingAskSeqs: [99],
        waves: {
          "grp_1:1:w:1": {
            participantBotIds: ["bot_ux", "bot_ui"],
            synthesisState: "waiting",
            suggestions: [],
            dispatchedTargets: [],
          },
        },
        intents: [],
      };
      return mutator(liveTask);
    },
  };

  const { BotGroupService } = await import("./botgroup-service.js");
  const members = makeMembers();
  const fakeService = Object.create(BotGroupService.prototype) as {
    store: unknown;
    taskBotStore: unknown;
    now: () => Date;
    ledger: () => unknown;
    appendAndBroadcastMessage: (groupId: string, payload: Record<string, unknown>) => Promise<{ seq: number }>;
    handleAutoForwardWave: (event: unknown) => Promise<{ ok: boolean; reason?: string }>;
  };
  fakeService.now = () => new Date("2026-12-26T12:00:00.000Z");
  fakeService.store = {
    getGroup: async () => makeGroup(members),
    queryMessages: async () => ({ messages: [] }),
  };
  fakeService.taskBotStore = {
    getBot: async (id: string) => ({ id, name: id.toUpperCase(), enabled: true }),
  };
  fakeService.ledger = () => fakeLedger;
  fakeService.appendAndBroadcastMessage = async (_groupId, payload) => {
    appended.push(payload);
    return { seq: 100 };
  };

  const res = await fakeService.handleAutoForwardWave({
    groupId: "grp_sched",
    generation: 1,
    parallelWaveId: "grp_1:1:w:1",
    synthesizerBotId: "bot_pm",
    spec: { toBotId: "bot_dev", toHandle: "dev", task: "直接落地", onlyIfAllSucceeded: true },
    completedBotIds: ["bot_ux", "bot_ui"],
    hop: 3,
    scope: { taskId: "grp_1:1", waveKey: "grp_1:1:w:1", origin: "human", intents: {} },
  });

  assert.equal(res.ok, false);
  assert.equal(appended.length, 0, "台账冲突回退时绝不能向公屏广播幽灵直推消息");
});

test("WP2 P1-2 回归: onAllSettled 直推精确扣减 1 跳（不漏计也不双扣），达到 maxHops 后拦截后续派单", async () => {
  let blockedReasonAtDev: string | undefined;
  let remainingAtDevStart: number | undefined;
  const coord = new BotGroupDeliveryCoordinator(
    async (ctx) => {
      const item = ctx.batch[0]!;
      if (ctx.targetBotId === "bot_pm") {
        coord.enqueueHandoffs(
          ctx.groupId,
          ctx.generation,
          [
            { fromBotId: "bot_pm", fromName: "PM", targetBotId: "bot_ux", task: "UX", parentHop: 1 },
            { fromBotId: "bot_pm", fromName: "PM", targetBotId: "bot_ui", task: "UI", parentHop: 1 },
          ],
          { toBotId: "bot_dev", toHandle: "dev", task: "直推落地", onlyIfAllSucceeded: true },
        );
        coord.recordTurnOutcome(ctx.groupId, ctx.generation, "bot_pm", {
          responded: true,
          delegatedTargets: ["bot_ux", "bot_ui"],
          hop: 1,
        });
      } else if (ctx.targetBotId === "bot_dev") {
        remainingAtDevStart = coord.getRemainingHops(ctx.groupId, ctx.generation);
        const res = coord.prepareHandoffs(ctx.groupId, ctx.generation, [
          { fromBotId: "bot_dev", fromName: "DEV", targetBotId: "bot_qa", task: "再派 QA", parentHop: item.hop },
        ]);
        blockedReasonAtDev = res.blockedReason;
        coord.recordTurnOutcome(ctx.groupId, ctx.generation, "bot_dev", { responded: true, hop: item.hop });
      } else {
        coord.recordTurnOutcome(ctx.groupId, ctx.generation, ctx.targetBotId, {
          responded: true,
          hop: item.hop,
          parallelWaveIds: item.parallelWaveId ? [item.parallelWaveId] : [],
        });
      }
    },
    () => new Date("2026-12-26T12:00:00.000Z"),
    undefined,
    undefined,
    undefined,
    undefined,
    { coalesceWindowMs: 0 },
  );

  // maxHops=4: PM(1) + UX(1) + UI(1) + 直推 DEV(1) = 4 跳刚好耗尽
  coord.startChain({
    groupId: "grp_hop_exact",
    senderName: "管理员",
    content: "四跳精确边界测试",
    targetBotIds: ["bot_pm"],
    maxHops: 4,
    fanInEnabled: true,
    defaultSynthesizerBotId: "bot_pm",
  });
  await coord.waitIdle("grp_hop_exact");
  coord.dispose();

  assert.equal(coord.metrics.autoForwardedWaveCount, 1);
  assert.equal(remainingAtDevStart, 0);
  assert.equal(blockedReasonAtDev, "max_hops");
});

test("WP3 P2 回归: 多 @ 三人但模型仅覆盖两人时 Fail-Open 回退全员并发，不静默漏人", async () => {
  const members = makeMembers();
  const group = makeGroup(members);
  const nameByBotId = new Map(members.map((m) => [m.botId, m.handle.toUpperCase()]));
  const providers = {
    get: () => ({
      id: "prov_light",
      name: "Light",
      protocol: "openai_compatible" as const,
      baseUrl: "https://mock.local/v1",
      apiKey: "test-key",
      defaultModel: "light-router",
    }),
  };

  const decision = await routeGroupMessage({
    group,
    availableMembers: members,
    memberNamesByBotId: nameByBotId,
    content: "@ux @ui @dev 一起看下方案",
    recentMessages: [],
    providers,
    fetchImpl: (async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  mode: "parallel",
                  assignments: [
                    { botId: "bot_ux", subTask: "看交互" },
                    { botId: "bot_ui", subTask: "看视觉" },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )) as typeof fetch,
  });

  assert.equal(decision.mentionSplitMode, undefined);
  assert.equal(decision.mentionSplitFallback, true);
  assert.deepEqual(decision.targetBotIds, ["bot_ux", "bot_ui", "bot_dev"]);
});


test("批准范围独占队列，前后追问和同一批准均不得合批", () => {
  const scope: DeliveryScope = { taskId:"g:1",waveKey:"w",origin:"human",replyToAskSeq:7,intents:{} };
  const approved=makeDeliveryItem({scope:{...scope,approvalId:"approval"}});
  const extra=makeDeliveryItem({scope,supplement:true});
  assert.equal(canCoalesceDeliveryItems(approved,extra,1,5),false);
  assert.equal(canCoalesceDeliveryItems(extra,approved,1,5),false);
  assert.equal(canCoalesceDeliveryItems(approved,approved,1,5),false);
});
