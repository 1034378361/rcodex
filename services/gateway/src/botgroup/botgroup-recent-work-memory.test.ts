import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  BotGroupRecentWorkMemory,
  extractArtifactAnchors,
  extractConclusionLine,
  sanitizeSensitiveText,
} from "./botgroup-recent-work-memory.js";
import type { BotGroupDeliveryItem } from "./botgroup-delivery.js";
import {
  buildGroupChatStaticInstructions,
  buildGroupChatTurnPrompt,
} from "./botgroup-prompt.js";
import { BotGroupTaskLedger } from "./botgroup-task-ledger.js";
import type { BotGroupConfig, BotGroupMemberBinding } from "./botgroup-types.js";
import type { TaskBotConfig } from "../taskbot-types.js";

function makeDelivery(overrides: Partial<BotGroupDeliveryItem> = {}): BotGroupDeliveryItem {
  return {
    id: overrides.id ?? "dlv_1",
    groupId: overrides.groupId ?? "grp_1",
    generation: overrides.generation ?? 1,
    fromType: overrides.fromType ?? "user",
    fromName: overrides.fromName ?? "管理员",
    targetBotId: overrides.targetBotId ?? "bot_dev",
    task: overrides.task ?? "请验证最新测试包",
    hop: overrides.hop ?? 1,
    createdAt: overrides.createdAt ?? "2026-12-26T12:00:00.000Z",
    ...overrides,
  };
}

test("场景 #10099/#10100/#10102：在途提示、刚交付锚点提取与动态 Prompt 注入位置", () => {
  let now = 1_700_000_000_000;
  const mem = new BotGroupRecentWorkMemory(() => now);

  // #10099 Ops 开始打包 APK
  mem.beginRun({
    runId: "bot_ops:run1",
    groupId: "grp_1",
    botId: "bot_ops",
    botName: "猪耳朵小柒·Ops",
    taskSummary: "打包最新 arm64-v8a 测试 APK 并上传下载目录",
    sourceSeq: 10099,
    startedAtMs: now,
  });

  // 2 分钟后 #10100 唤醒 Dev，能看到 Ops 在途
  now += 2 * 60 * 1000;
  const inFlightHint = mem.formatHintBlock({
    groupId: "grp_1",
    currentBotId: "bot_dev",
    currentRunId: "bot_dev:run2",
  });
  assert.ok(inFlightHint);
  assert.match(inFlightHint, /## 同群实时工作态势（防重复执行参考）/);
  assert.match(inFlightHint, /【在途】猪耳朵小柒·Ops（已运行 2 分钟）：打包最新 arm64-v8a 测试 APK/);
  assert.match(inFlightHint, /协同规则：①/);

  const promptWithHint = buildGroupChatTurnPrompt({
    mode: "delta",
    currentBotId: "bot_dev",
    deliveries: [
      makeDelivery({
        targetBotId: "bot_dev",
        peerBotIds: ["bot_qa"],
        task: "检查测试包并给出回归结论",
      }),
    ],
    messages: [],
    nameByBotId: new Map([
      ["bot_dev", "资深后端"],
      ["bot_qa", "Summer·QA"],
    ]),
    recentWorkHintBlock: inFlightHint,
  });
  const collabIdx = promptWithHint.indexOf("## 本轮协同状态（COLLABORATION_STATE）");
  const hintIdx = promptWithHint.indexOf("## 同群实时工作态势（防重复执行参考）");
  const taskIdx = promptWithHint.indexOf("## 本轮管理员消息");
  assert.ok(collabIdx >= 0 && hintIdx > collabIdx && taskIdx > hintIdx, "态势块应位于 COLLABORATION_STATE 之后、本轮任务之前");

  // #10099 完成并发出 #10102，包含下载链接、commit 短哈希与开头客套词
  now += 60 * 1000;
  const recorded = mem.recordCompleted({
    groupId: "grp_1",
    botId: "bot_ops",
    botName: "猪耳朵小柒·Ops",
    resultSeq: 10102,
    taskSummary: "打包最新 arm64-v8a 测试 APK",
    replyText:
      "老大，收到，好的！**已完成推送与纯 arm64-v8a 测试 APK 交付**：\n- commit `4f14f1ddc`\n- [下载链接](https://dl.example.com/rcodex/rCodex-test.apk)",
    completedAtMs: now,
  });
  mem.endRun("grp_1", "bot_ops:run1");
  assert.ok(recorded);
  assert.ok(recorded.artifactAnchors.includes("https://dl.example.com/rcodex/rCodex-test.apk"));
  assert.ok(recorded.artifactAnchors.includes("4f14f1ddc"));
  assert.ok(!recorded.conclusionLine.startsWith("老大") && !recorded.conclusionLine.startsWith("收到"));
  assert.match(recorded.conclusionLine, /^已完成推送与纯 arm64-v8a 测试 APK 交付/);

  // 1 分钟后后续唤醒，应看到刚交付 #10102 且无残留【在途】
  now += 60 * 1000;
  const completedHint = mem.formatHintBlock({
    groupId: "grp_1",
    currentBotId: "bot_dev",
  });
  assert.ok(completedHint);
  assert.doesNotMatch(completedHint, /【在途】/);
  assert.match(completedHint, /【刚交付 #10102 · 1 分钟前】猪耳朵小柒·Ops：产物 /);
  assert.match(completedHint, /4f14f1ddc/);
});

test("自身排除、同波次 parallelPeerIds 去重与汇总轮免注入", () => {
  const now = 1_700_000_000_000;
  const mem = new BotGroupRecentWorkMemory(() => now);
  mem.beginRun({
    runId: "bot_dev:1",
    groupId: "grp_1",
    botId: "bot_dev",
    botName: "资深后端",
    taskSummary: "实现后端接口",
  });
  mem.beginRun({
    runId: "bot_fe:1",
    groupId: "grp_1",
    botId: "bot_fe",
    botName: "资深前端",
    taskSummary: "实现前端页面",
  });
  mem.beginRun({
    runId: "bot_ops:1",
    groupId: "grp_1",
    botId: "bot_ops",
    botName: "运维",
    taskSummary: "巡检线上日志",
  });

  // bot_dev 看：排除自己、排除同波次队友 bot_fe，只剩跨任务在途的 bot_ops
  const hint = mem.formatHintBlock({
    groupId: "grp_1",
    currentBotId: "bot_dev",
    currentRunId: "bot_dev:1",
    parallelPeerIds: ["bot_fe"],
  });
  assert.ok(hint);
  assert.doesNotMatch(hint, /资深后端/);
  assert.doesNotMatch(hint, /资深前端/);
  assert.match(hint, /【在途】运维/);

  // 汇总轮自动免注入
  assert.equal(
    mem.formatHintBlock({
      groupId: "grp_1",
      currentBotId: "bot_pm",
      isSynthesisTurn: true,
    }),
    undefined,
  );
  const synPrompt = buildGroupChatTurnPrompt({
    mode: "delta",
    currentBotId: "bot_pm",
    deliveries: [
      makeDelivery({
        targetBotId: "bot_pm",
        isSynthesis: true,
        completedBotIds: ["bot_dev"],
        task: "汇总研发结论",
      }),
    ],
    messages: [],
    recentWorkHintBlock: hint,
  });
  assert.doesNotMatch(synPrompt, /同群实时工作态势/);
});

test("噪音过滤（[PASS]/短客套/中断/异常）、TTL 过期、滞留清理、容量上限与空态", () => {
  let now = 1_700_000_000_000;
  const mem = new BotGroupRecentWorkMemory(() => now);

  // 空态返回 undefined
  assert.equal(mem.formatHintBlock({ groupId: "grp_1", currentBotId: "bot_dev" }), undefined);

  // 噪音被拒绝
  assert.equal(
    mem.recordCompleted({
      groupId: "grp_1", botId: "bot_a", botName: "A", resultSeq: 1,
      taskSummary: "t", replyText: "[PASS]",
    }),
    undefined,
  );
  assert.equal(
    mem.recordCompleted({
      groupId: "grp_1", botId: "bot_a", botName: "A", resultSeq: 2,
      taskSummary: "t", replyText: "好的，收到！",
    }),
    undefined,
  );
  assert.equal(
    mem.recordCompleted({
      groupId: "grp_1", botId: "bot_a", botName: "A", resultSeq: 3,
      taskSummary: "t", replyText: "这是一条被中断的长回复内容，不应该进入完成窗口",
      interrupted: true,
    }),
    undefined,
  );
  assert.equal(
    mem.recordCompleted({
      groupId: "grp_1", botId: "bot_a", botName: "A", resultSeq: 4,
      taskSummary: "t", replyText: "这是一条异常错误的长回复内容，不应该进入完成窗口",
      isError: true,
    }),
    undefined,
  );
  assert.equal(mem.formatHintBlock({ groupId: "grp_1", currentBotId: "bot_dev" }), undefined);

  // 写入 15 条，FIFO 上限 12 条，单次最多注入 4 条
  for (let i = 1; i <= 15; i += 1) {
    now += 1000;
    mem.recordCompleted({
      groupId: "grp_1",
      botId: `bot_${i}`,
      botName: `成员${i}`,
      resultSeq: 200 + i,
      taskSummary: `任务${i}`,
      replyText: `已完成第 ${i} 项模块改造并通过单元测试验证，输出文档 report-${i}.md`,
    });
  }
  const latestHint = mem.formatHintBlock({ groupId: "grp_1", currentBotId: "bot_dev" });
  assert.ok(latestHint);
  assert.match(latestHint, /#215/);
  assert.doesNotMatch(latestHint, /#203/);

  // 超 15 分钟 TTL 自动过期
  now += 16 * 60 * 1000;
  assert.equal(mem.formatHintBlock({ groupId: "grp_1", currentBotId: "bot_dev" }), undefined);

  // 异常滞留超 60 分钟的在途项自动过滤
  mem.beginRun({
    runId: "stale:1",
    groupId: "grp_1",
    botId: "bot_ops",
    botName: "Ops",
    taskSummary: "卡死的旧任务",
    startedAtMs: now,
  });
  now += 61 * 60 * 1000;
  assert.equal(mem.formatHintBlock({ groupId: "grp_1", currentBotId: "bot_dev" }), undefined);
});

test("跨群强隔离、敏感凭据脱敏、520 字严格封顶与 finally 清理", () => {
  const now = 1_700_000_000_000;
  const mem = new BotGroupRecentWorkMemory(() => now);

  // 脱敏校验
  assert.equal(
    sanitizeSensitiveText("Bearer eyJhbGci.abc.def sk-secret123456 token=abc123 password=qwerty cookie=sid=999"),
    "Bearer [REDACTED] sk-[REDACTED] token=[REDACTED] password=[REDACTED] cookie=[REDACTED]",
  );

  // 写入群 A（含敏感信息）
  mem.beginRun({
    runId: "r_a",
    groupId: "grp_A",
    botId: "bot_ops",
    botName: "Ops",
    taskSummary: "验证接口 Authorization: Bearer secretToken999 与 sk-live99887766",
  });
  mem.recordCompleted({
    groupId: "grp_A",
    botId: "bot_dev",
    botName: "Dev",
    resultSeq: 301,
    taskSummary: "修复鉴权",
    replyText: "已完成鉴权修复，排查日志 https://api.example.com/v1?token=supersecret&ok=1 详见 auth.ts commit 1a2b3c4d",
  });

  // 群 B 零泄露
  assert.equal(mem.formatHintBlock({ groupId: "grp_B", currentBotId: "bot_other" }), undefined);

  // 群 A 脱敏生效
  const hintA = mem.formatHintBlock({ groupId: "grp_A", currentBotId: "bot_other" });
  assert.ok(hintA);
  assert.doesNotMatch(hintA, /secretToken999|sk-live99887766|supersecret/);
  assert.match(hintA, /\[REDACTED\]/);

  // 520 字严格封顶（多条超长在途 + 完成）
  for (let i = 0; i < 6; i += 1) {
    mem.beginRun({
      runId: `long_run_${i}`,
      groupId: "grp_cap",
      botId: `bot_r_${i}`,
      botName: `超长昵称成员${i}`,
      taskSummary: `执行第${i}个非常非常长且包含大量参数细节的自动化构建与回归验证任务场景`,
    });
    mem.recordCompleted({
      groupId: "grp_cap",
      botId: `bot_c_${i}`,
      botName: `超长交付成员${i}`,
      resultSeq: 400 + i,
      taskSummary: `完成任务${i}`,
      replyText: `已完成核心模块 services/gateway/src/botgroup/module-${i}.ts 与 docs/report-${i}.md 改动并提交 commit a1b2c3d${i}，全部单测通过。`,
    });
  }
  const capped = mem.formatHintBlock({ groupId: "grp_cap", currentBotId: "bot_viewer" });
  assert.ok(capped);
  assert.ok(capped.length <= 520, `期望 <= 520 字，实际 ${capped.length} 字`);
  assert.match(capped, /协同规则：①/);

  // finally 异常清理模拟
  const runId = "err_run:1";
  try {
    mem.beginRun({
      runId,
      groupId: "grp_err",
      botId: "bot_ops",
      botName: "Ops",
      taskSummary: "会抛出异常的任务",
    });
    throw new Error("simulated crash");
  } catch {
    // ignore
  } finally {
    mem.endRun("grp_err", runId);
  }
  assert.equal(mem.formatHintBlock({ groupId: "grp_err", currentBotId: "bot_dev" }), undefined);
});

test("锚点提取细节：忽略纯英文反引号词、过滤 URL 重复文件名", () => {
  const anchors = extractArtifactAnchors(
    "详见 https://host.local/a/demo.apk 与 `abcdefg`（非哈希）以及 commit `9f8e7d6` 和 src/app.ts",
  );
  assert.deepEqual(anchors, ["https://host.local/a/demo.apk", "src/app.ts", "9f8e7d6"]);
  assert.equal(extractConclusionLine("### 好的，收到！**核心改动已完成**\n第二行"), "核心改动已完成");
});

test("静态系统前缀字节级一致 & 热台账零写增量", () => {
  const members: BotGroupMemberBinding[] = [
    { botId: "bot_dev", handle: "dev", role: "dev", focus: "后端落地" },
    { botId: "bot_ops", handle: "ops", role: "ops", focus: "运维发布" },
  ];
  const group = {
    id: "grp_static",
    name: "静态前缀校验群",
    enabled: true,
    members,
    orchestration: { autonomousEnabled: true },
    createdAt: "2026-12-26T00:00:00.000Z",
    updatedAt: "2026-12-26T00:00:00.000Z",
  } as BotGroupConfig;
  const bot = {
    id: "bot_dev",
    name: "资深后端",
    enabled: true,
    provider: "codex",
    permissionMode: "default",
    repoKnowledgePaths: [],
  } as unknown as TaskBotConfig;
  const baseInput = {
    group,
    member: members[0]!,
    bot,
    botHomeDir: "/tmp/bot-dev",
    coreFiles: { identity: "后端身份", soul: "严谨落地", memory: "" },
    knowledgeFiles: [],
    nameByBotId: new Map([["bot_dev", "资深后端"], ["bot_ops", "运维"]]),
  };
  const hashBefore = createHash("sha256").update(buildGroupChatStaticInstructions(baseInput)).digest("hex");

  // 监测 BotGroupTaskLedger.prototype.mutate 写调用增量严格为 0
  let ledgerMutateCalls = 0;
  const origUpdate = BotGroupTaskLedger.prototype.update;
  BotGroupTaskLedger.prototype.update = (async function (...args: unknown[]) {
    ledgerMutateCalls += 1;
    return origUpdate.apply(this, args as Parameters<typeof origUpdate>);
  }) as typeof origUpdate;
  try {
    const mem = new BotGroupRecentWorkMemory();
    mem.beginRun({
      runId: "r1", groupId: group.id, botId: "bot_ops", botName: "运维", taskSummary: "打包测试包",
    });
    const hint = mem.formatHintBlock({ groupId: group.id, currentBotId: "bot_dev" });
    assert.ok(hint);
    mem.recordCompleted({
      groupId: group.id, botId: "bot_ops", botName: "运维", resultSeq: 99,
      taskSummary: "打包测试包", replyText: "已完成测试包打包并上传至 http://127.0.0.1:8787/test.apk commit 1234abcd",
    });
    mem.endRun(group.id, "r1");
  } finally {
    BotGroupTaskLedger.prototype.update = origUpdate;
  }

  const hashAfter = createHash("sha256").update(buildGroupChatStaticInstructions(baseInput)).digest("hex");
  assert.equal(hashAfter, hashBefore, "buildGroupChatStaticInstructions 输出必须 100% 字节级一致");
  assert.equal(ledgerMutateCalls, 0, "BotGroupRecentWorkMemory 热路径对 task-ledger 写增量必须严格为 0");

  // 静态源码断言：零 fs 磁盘 I/O 与零 botgroup-task-ledger 引用
  const srcPath = path.join(path.dirname(fileURLToPath(import.meta.url)), "botgroup-recent-work-memory.ts");
  const src = fs.readFileSync(srcPath, "utf8");
  assert.doesNotMatch(src, /node:fs|botgroup-task-ledger/);
});
