import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { DeliverablesIndex } from "./office/deliverables-index.js";
import { OfficeBootstrapStore } from "./office/office-bootstrap.js";
import { OfficePackService } from "./office/office-pack-service.js";
import { handleOfficeRoutes } from "./office/office-routes.js";
import { OFFICE_INGEST_MAX_TEXT_BYTES, OFFICE_SCHEDULE_RUN_OUTPUT_LIST_MAX_BYTES } from "./office/office-types.js";
import { ScheduleStore } from "./schedule-store.js";
import type { ScheduleRunOutput } from "./schedule-run-output.js";

const CRON_PATTERN = /(?:^|[\s"'])(?:[0-5]?\d|\*)\s+(?:[01]?\d|2[0-3]|\*)\s+(?:[1-9]|[12]\d|3[01]|\*)\s+(?:[1-9]|1[0-2]|\*)\s+(?:[0-7]|\*|1-5)(?:[\s"']|$)/;

function assertCleanOpsDto(value: unknown, label: string): void {
  const s = JSON.stringify(value);
  assert.doesNotMatch(s, /\/(?:data|home|Users|tmp|var|etc|opt|mnt)\//, `${label} 不得泄露磁盘绝对路径`);
  assert.doesNotMatch(s, /[A-Za-z]:\\\\/, `${label} 不得泄露 Windows 路径`);
  assert.doesNotMatch(s, /"cronExpr"|"officePreset"/, `${label} 不得泄露原始 Cron 或 officePreset`);
  assert.doesNotMatch(s, CRON_PATTERN, `${label} 不得包含原始 Cron 表达式`);
}

async function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-office-w1-"));
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

test("Wave 1 定时汇报: 执行主体校验/失效409/运行回显与零 N+1", async () => {
  await withTempDir(async (dir) => {
    const bootstrapStore = new OfficeBootstrapStore(dir);
    const packService = new OfficePackService(bootstrapStore);
    const scheduleStore = new ScheduleStore();

    const bots: Array<{ id: string; name: string; enabled: boolean }> = [
      { id: "bot-fin", name: "财务小助", enabled: true },
      { id: "bot-off", name: "停用员工", enabled: false },
    ];
    const groups: Array<{ id: string; name: string; enabled: boolean }> = [
      { id: "grp-ops", name: "运营周报群", enabled: true },
    ];
    let readOutputCalls = 0;
    const outputMap = new Map<string, ScheduleRunOutput>();

    const deps = {
      bootstrapStore,
      packService,
      scheduleStore,
      taskBotService: { store: { listBots: async () => bots } } as never,
      botGroupService: { listGroups: async () => groups } as never,
      readScheduleRunOutput: (run: { id: string }) => {
        readOutputCalls += 1;
        return outputMap.get(run.id);
      },
      scheduleEngine: {
        dispatchRun: () => true,
        refresh: () => undefined,
      },
    };

    // 1. 绑定停用/不存在 Bot 返回 400
    const badBot = await handleOfficeRoutes(
      {
        method: "POST",
        pathname: "/office/schedules",
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({ name: "坏任务", prompt: "汇总", executionMode: "taskbot", targetBotId: "bot-off" }),
      },
      deps,
    );
    assert.equal(badBot?.statusCode, 400);
    assert.equal(badBot?.body.errorCode, "TARGET_BOT_UNAVAILABLE");

    // 2. 分别创建 heartbeat / taskbot / botgroup
    const schBot = await handleOfficeRoutes(
      {
        method: "POST",
        pathname: "/office/schedules",
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({
          name: "财务日报",
          prompt: "汇总昨日开支",
          executionMode: "taskbot",
          targetBotId: "bot-fin",
          frequencyPreset: "weekly",
          time: "09:30",
          weekday: 3,
        }),
      },
      deps,
    );
    assert.equal(schBot?.statusCode, 201);
    const botItem = schBot?.body.item as Record<string, unknown>;
    assert.equal(botItem.executionMode, "taskbot");
    assert.equal(botItem.targetBotId, "bot-fin");
    assert.equal(botItem.targetName, "财务小助");
    assert.equal(botItem.targetAvailable, true);
    assert.equal(botItem.prompt, "汇总昨日开支");
    assert.equal(botItem.time, "09:30");
    assert.equal(botItem.weekday, 3);
    assertCleanOpsDto(schBot?.body, "schedule create bot");

    const schGroup = await handleOfficeRoutes(
      {
        method: "POST",
        pathname: "/office/schedules",
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({
          name: "运营周报",
          prompt: "复盘本周渠道",
          executionMode: "botgroup",
          targetGroupId: "grp-ops",
          frequencyPreset: "monthly",
          time: "14:00",
          dayOfMonth: 15,
        }),
      },
      deps,
    );
    assert.equal(schGroup?.statusCode, 201);
    const grpItem = schGroup?.body.item as Record<string, unknown>;
    assert.equal(grpItem.targetName, "运营周报群");
    assert.equal(grpItem.dayOfMonth, 15);

    const schDefault = await handleOfficeRoutes(
      {
        method: "POST",
        pathname: "/office/schedules",
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({ name: "默认晨报", prompt: "汇总今日待办", frequencyPreset: "daily", time: "08:00" }),
      },
      deps,
    );
    assert.equal(schDefault?.statusCode, 201);
    assert.equal((schDefault?.body.item as Record<string, unknown>).targetName, "默认办公助手");

    // 3. 模拟最新简报空态
    const emptyBrief = await handleOfficeRoutes(
      { method: "GET", pathname: "/office/schedules/latest-briefing", searchParams: new URLSearchParams(), authorized: true, readBody: async () => ({}) },
      deps,
    );
    assert.equal(emptyBrief?.statusCode, 200);
    assert.equal(emptyBrief?.body.briefing, null);

    // 4. 列表查询零 N+1：绝不调用 readScheduleRunOutput
    readOutputCalls = 0;
    const listResp = await handleOfficeRoutes(
      { method: "GET", pathname: "/office/schedules", searchParams: new URLSearchParams(), authorized: true, readBody: async () => ({}) },
      deps,
    );
    assert.equal(listResp?.statusCode, 200);
    assert.equal(readOutputCalls, 0, "GET /office/schedules 严禁调用 readScheduleRunOutput");
    assertCleanOpsDto(listResp?.body, "schedules list");

    // 5. 立即运行返回 runId，并验证跨任务 IDOR 与 16KB/64KB 截断
    const runResp = await handleOfficeRoutes(
      { method: "POST", pathname: `/office/schedules/${String(botItem.id)}/run`, searchParams: new URLSearchParams(), authorized: true, readBody: async () => ({}) },
      deps,
    );
    assert.equal(runResp?.statusCode, 200);
    const runId = String(runResp?.body.runId);
    assert.ok(runId);

    // 写入超过 16KB 的中文正文，验证列表 UTF-8 安全截断且完整接口不丢失
    const hugeChinese = "财务摘要：华东区回款正常，成本同比下降。".repeat(600);
    assert.ok(Buffer.byteLength(hugeChinese, "utf8") > OFFICE_SCHEDULE_RUN_OUTPUT_LIST_MAX_BYTES);
    const existingRun = scheduleStore.getRun(runId)!;
    scheduleStore.updateRun(existingRun.id, (r) => ({
      ...r,
      status: "succeeded",
      startedAt: "2026-12-24T00:00:00.000Z",
      finishedAt: "2026-12-24T00:00:05.000Z",
    }));
    outputMap.set(runId, { content: hugeChinese, truncated: false });

    const runsResp = await handleOfficeRoutes(
      {
        method: "GET",
        pathname: `/office/schedules/${String(botItem.id)}/runs`,
        searchParams: new URLSearchParams("limit=999"),
        authorized: true,
        readBody: async () => ({}),
      },
      deps,
    );
    assert.equal(runsResp?.statusCode, 200);
    assert.equal(runsResp?.body.limit, 50, "limit 必须被硬上限锁定在 50");
    const runItems = runsResp?.body.items as Array<Record<string, unknown>>;
    assert.equal(runItems.length, 1);
    assert.equal(runItems[0]?.outputTruncated, true);
    assert.equal(runItems[0]?.durationMs, 5000);
    assert.ok(Buffer.byteLength(String(runItems[0]?.outputText), "utf8") <= OFFICE_SCHEDULE_RUN_OUTPUT_LIST_MAX_BYTES);
    assert.ok(!String(runItems[0]?.outputText).includes("\uFFFD"), "UTF-8 截断不得出现乱码替换符");
    assertCleanOpsDto(runsResp?.body, "schedule runs");

    // 完整正文接口返回未截断 64KB 内正文
    const fullOut = await handleOfficeRoutes(
      { method: "GET", pathname: `/office/schedules/${String(botItem.id)}/runs/${runId}/output`, searchParams: new URLSearchParams(), authorized: true, readBody: async () => ({}) },
      deps,
    );
    assert.equal(fullOut?.statusCode, 200);
    assert.equal(fullOut?.body.outputText, hugeChinese);
    assert.equal(fullOut?.body.outputTruncated, false);

    // 跨任务越权查 run 返 404
    const idor = await handleOfficeRoutes(
      { method: "GET", pathname: `/office/schedules/${String(grpItem.id)}/runs/${runId}/output`, searchParams: new URLSearchParams(), authorized: true, readBody: async () => ({}) },
      deps,
    );
    assert.equal(idor?.statusCode, 404);
    assert.equal(idor?.body.errorCode, "SCHEDULE_RUN_NOT_FOUND");

    // 最新简报接口命中刚才的成功记录
    const latest = await handleOfficeRoutes(
      { method: "GET", pathname: "/office/schedules/latest-briefing", searchParams: new URLSearchParams(), authorized: true, readBody: async () => ({}) },
      deps,
    );
    assert.equal(latest?.statusCode, 200);
    const brief = latest?.body.briefing as Record<string, unknown>;
    assert.equal(brief.runId, runId);
    assert.equal(brief.scheduleName, "财务日报");
    assert.equal(brief.targetName, "财务小助");
    assertCleanOpsDto(latest?.body, "latest briefing");

    // 6. 停用绑定 Bot 后列表显示 targetAvailable: false，立即运行返 409
    bots[0]!.enabled = false;
    const afterDisable = await handleOfficeRoutes(
      { method: "GET", pathname: "/office/schedules", searchParams: new URLSearchParams(), authorized: true, readBody: async () => ({}) },
      deps,
    );
    const botAfter = (afterDisable?.body.items as Array<Record<string, unknown>>).find((i) => i.id === botItem.id);
    assert.equal(botAfter?.targetAvailable, false);
    assert.equal(botAfter?.targetName, "财务小助");

    const blockedRun = await handleOfficeRoutes(
      { method: "POST", pathname: `/office/schedules/${String(botItem.id)}/run`, searchParams: new URLSearchParams(), authorized: true, readBody: async () => ({}) },
      deps,
    );
    assert.equal(blockedRun?.statusCode, 409);
    assert.equal(blockedRun?.body.errorCode, "SCHEDULE_TARGET_UNAVAILABLE");

    // 7. 编辑切换回 heartbeat 清空失效目标后可正常运行
    const resetTarget = await handleOfficeRoutes(
      {
        method: "PATCH",
        pathname: `/office/schedules/${String(botItem.id)}`,
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({ executionMode: "heartbeat", targetBotId: null, targetGroupId: null }),
      },
      deps,
    );
    assert.equal(resetTarget?.statusCode, 200);
    assert.equal((resetTarget?.body.item as Record<string, unknown>).executionMode, "heartbeat");
    assert.equal((resetTarget?.body.item as Record<string, unknown>).targetAvailable, true);
    assert.equal((resetTarget?.body.item as Record<string, unknown>).targetName, "默认办公助手");
  });
});

test("Wave 1 成果库再流转: projectTags 校验/继承/聚合过滤、contentText 直存入库与并发写安全", async () => {
  await withTempDir(async (dir) => {
    const bootstrapStore = new OfficeBootstrapStore(dir);
    const packService = new OfficePackService(bootstrapStore);
    const deliverablesIndex = new DeliverablesIndex(dir);
    const deps = { bootstrapStore, packService, deliverablesIndex };

    // 1. contentText 直存入库（自动 .md + projectTags 去重 + 定时汇报归档标签）
    const ingestRes = await handleOfficeRoutes(
      {
        method: "POST",
        pathname: "/office/deliverables/ingest",
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({
          displayTitle: "华东Q4复盘",
          contentText: "# 复盘摘要\n营收增长 28%",
          projectTags: ["华东项目", "Q4复盘", "q4复盘"],
          sourceScheduleId: "sch-1",
          sourceRunId: "run-1",
        }),
      },
      deps,
    );
    assert.equal(ingestRes?.statusCode, 201);
    const art1 = ingestRes?.body.item as { artifactId: string; versionGroupId: string; projectTags: string[]; ext: string; versionLabel: string };
    assert.equal(art1.ext, "md");
    assert.deepEqual(art1.projectTags, ["华东项目", "Q4复盘"]);
    assert.ok(art1.versionLabel.includes("定时汇报归档"));
    assertCleanOpsDto(ingestRes?.body, "ingest contentText");

    // 2. contentText 超 2MB 返回 413
    const tooBig = await handleOfficeRoutes(
      {
        method: "POST",
        pathname: "/office/deliverables/ingest",
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({ contentText: "a".repeat(OFFICE_INGEST_MAX_TEXT_BYTES + 10) }),
      },
      deps,
    );
    assert.equal(tooBig?.statusCode, 413);

    // 3. 标签数量 >5 / 单标签 >20 字 / 非数组均返回 400
    const tooManyTags = await handleOfficeRoutes(
      {
        method: "PATCH",
        pathname: `/office/deliverables/${art1.artifactId}/tags`,
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({ projectTags: ["1", "2", "3", "4", "5", "6"] }),
      },
      deps,
    );
    assert.equal(tooManyTags?.statusCode, 400);
    assert.equal(tooManyTags?.body.errorCode, "PROJECT_TAGS_LIMIT_EXCEEDED");

    const tooLongTag = await handleOfficeRoutes(
      {
        method: "PATCH",
        pathname: `/office/deliverables/${art1.artifactId}/tags`,
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({ projectTags: ["这是一个超过二十个字限制的超长项目标签名称啊"] }),
      },
      deps,
    );
    assert.equal(tooLongTag?.statusCode, 400);
    assert.equal(tooLongTag?.body.errorCode, "PROJECT_TAG_TOO_LONG");

    // 4. 升版自动继承 projectTags
    const v2File = path.join(dir, "v2.md");
    await fs.writeFile(v2File, "# 复盘摘要 v2", "utf8");
    const art1v2 = await deliverablesIndex.registerArtifact({
      versionGroupId: art1.versionGroupId,
      displayTitle: "华东Q4复盘",
      fileName: "华东Q4复盘.md",
      storageFilePath: v2File,
      sourceSessionId: "s-1",
      sourceBotName: "汇报助手",
    });
    assert.equal(art1v2.versionNum, 2);
    assert.deepEqual(art1v2.projectTags, ["华东项目", "Q4复盘"]);

    // 5. 再录入第二份文档验证 availableTags 聚合与 AND 组合过滤
    const art2Res = await handleOfficeRoutes(
      {
        method: "POST",
        pathname: "/office/deliverables/ingest",
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({
          displayTitle: "合同条款草稿",
          contentText: "甲方乙方约定...",
          projectTags: ["华东项目"],
        }),
      },
      deps,
    );
    const art2 = art2Res?.body.item as { artifactId: string };

    // 并发写标签与注册新文件验证无丢写
    await Promise.all([
      deliverablesIndex.setProjectTags(art2.artifactId, ["华东项目", "法务审批"]),
      deliverablesIndex.setProjectTags(art1v2.artifactId, ["华东项目", "Q4复盘", "重点"]),
      deliverablesIndex.registerArtifact({
        displayTitle: "预算表",
        fileName: "budget.md",
        storageFilePath: v2File,
        sourceSessionId: "s-2",
        sourceBotName: "财务助手",
        projectTags: ["预算"],
      }),
    ]);

    const filtered = await handleOfficeRoutes(
      {
        method: "GET",
        pathname: "/office/deliverables",
        searchParams: new URLSearchParams("tag=法务审批&q=合同"),
        authorized: true,
        readBody: async () => ({}),
      },
      deps,
    );
    assert.equal(filtered?.statusCode, 200);
    assert.equal(filtered?.body.total, 1);
    const avail = filtered?.body.availableTags as Array<{ tag: string; count: number }>;
    assert.equal(avail[0]?.tag, "华东项目");
    assert.equal(avail[0]?.count, 2);
    assertCleanOpsDto(filtered?.body, "deliverables tag filter");
  });
});
