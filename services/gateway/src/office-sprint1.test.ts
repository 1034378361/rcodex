import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { BotGroupService } from "./botgroup/botgroup-service.js";
import { BotGroupStore } from "./botgroup/botgroup-store.js";
import { OfficeBootstrapStore } from "./office/office-bootstrap.js";
import { OfficePackService } from "./office/office-pack-service.js";
import { handleOfficeRoutes } from "./office/office-routes.js";
import { parseOfficeScheduleNl } from "./office/office-schedule-adapter.js";
import { ScheduleStore } from "./schedule-store.js";
import { SkillCenterManager } from "./skill-center/manager.js";
import { SkillMarketplaceService } from "./skill-center/marketplace-service.js";
import { TaskBotStore } from "./taskbot-store.js";
import { TemplateStore } from "./templates/template-store.js";
import { UsageLedgerStore } from "./usage-ledger.js";

const CRON_PATTERN = /(?:^|[\s"'])(?:[0-5]?\d|\*)\s+(?:[01]?\d|2[0-3]|\*)\s+(?:[1-9]|[12]\d|3[01]|\*)\s+(?:[1-9]|1[0-2]|\*)\s+(?:[0-7]|\*|1-5)(?:[\s"']|$)/;

function assertCleanOfficeDto(value: unknown, label: string): void {
  const serialized = JSON.stringify(value);
  assert.doesNotMatch(serialized, /\/(?:data|home|Users|tmp|var|etc|opt|mnt)\//, `${label} 不得泄露磁盘绝对路径`);
  assert.doesNotMatch(serialized, /[A-Za-z]:\\\\/, `${label} 不得泄露 Windows 路径`);
  assert.doesNotMatch(serialized, /"officePreset"/, `${label} 不得残留 officePreset 字段`);
  assert.doesNotMatch(serialized, /"worktree"|"workspacePath"|"gitBranch"|"cronExpr"/, `${label} 不得泄露研发/Cron 字段`);
  assert.doesNotMatch(serialized, CRON_PATTERN, `${label} 不得泄露原始 Cron 表达式`);
}

async function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-office-s1-"));
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

test("BE-1: /office/bootstrap 与偏好持久化（清零 officePreset + 物理隔离凭据）", async () => {
  await withTempDir(async (dir) => {
    const bootstrapStore = new OfficeBootstrapStore(dir, {
      binaryProbe: async () => ({ libreOfficeAvailable: false, popplerAvailable: false }),
    });
    const packService = new OfficePackService(bootstrapStore);

    const unauth = await handleOfficeRoutes(
      { method: "GET", pathname: "/office/bootstrap", searchParams: new URLSearchParams(), authorized: false, readBody: async () => ({}) },
      { bootstrapStore, packService },
    );
    assert.equal(unauth?.statusCode, 401);

    const boot = await handleOfficeRoutes(
      { method: "GET", pathname: "/office/bootstrap", searchParams: new URLSearchParams(), authorized: true, readBody: async () => ({}) },
      {
        bootstrapStore,
        packService,
        hasLegacyDevHistory: () => true,
        getConnectionInfo: () => ({ mode: "relay_e2ee", estimatedRttMs: 180 }),
        getPendingL3Count: () => 2,
      },
    );
    assert.equal(boot?.statusCode, 200);
    assert.equal(boot?.body.preferredShell, "unset");
    assert.equal(boot?.body.hasLegacyDevHistory, true);
    assert.deepEqual(boot?.body.connection, { mode: "relay_e2ee", estimatedRttMs: 180, dataSaverRecommended: true });
    assert.equal(boot?.body.pendingL3Count, 2);
    assertCleanOfficeDto(boot?.body, "bootstrap");

    // 显式拒绝历史 officePreset 字段
    const legacy = await handleOfficeRoutes(
      {
        method: "PUT",
        pathname: "/office/preferences",
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({ preferredShell: "office", officePreset: "boss" }),
      },
      { bootstrapStore, packService },
    );
    assert.equal(legacy?.statusCode, 400);
    assert.equal(legacy?.body.errorCode, "LEGACY_OFFICE_PRESET_REJECTED");

    const updated = await handleOfficeRoutes(
      {
        method: "PUT",
        pathname: "/office/preferences",
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({ preferredShell: "office", softBudgetCny: 200 }),
      },
      { bootstrapStore, packService },
    );
    assert.equal(updated?.statusCode, 200);
    assert.equal(updated?.body.preferredShell, "office");

    // 验证凭据密文落盘与业务资产物理隔离
    const secretKey = "sk-bailian-secret-value-9876";
    const voicePut = await handleOfficeRoutes(
      {
        method: "PUT",
        pathname: "/office/voice/config",
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({ apiKey: secretKey, hotwords: ["报销单", "周报", "报销单"] }),
      },
      { bootstrapStore, packService },
    );
    assert.equal(voicePut?.statusCode, 200);
    const config = voicePut?.body.config as Record<string, unknown>;
    assert.equal(config.configured, true);
    assert.equal(config.asrConfigured, true);
    assert.equal(config.ttsConfigured, true);
    assert.deepEqual(config.hotwords, ["报销单", "周报"]);
    assert.ok(!JSON.stringify(voicePut?.body).includes(secretKey), "响应不得泄露明文密钥");

    const rawPreset = await fs.readFile(bootstrapStore.presetFilePath, "utf8");
    const rawCreds = await fs.readFile(bootstrapStore.credentialsFilePath, "utf8");
    assert.ok(!rawPreset.includes(secretKey), "workspace.preset.json 不得包含密钥");
    assert.ok(!rawCreds.includes(secretKey), "credentials.local.enc 不得包含明文密钥");
    assert.ok(rawCreds.includes("aes-256-gcm"));
  });
});

test("BE-1: .rcodex-pack 两阶段导入导出（不覆写已有凭据、assets_only 隔离、异常原子回滚）", async () => {
  await withTempDir(async (dir) => {
    const srcStore = new OfficeBootstrapStore(path.join(dir, "src"));
    const srcPack = new OfficePackService(srcStore);
    await srcStore.writePreset({
      schemaVersion: 1,
      preferredShell: "office",
      hotwords: ["立项单", "预算表"],
      templates: [{ id: "tpl-1", name: "季度汇报", category: "office" }],
      botsPreset: [{ id: "bot-writer", name: "文案专员", role: "specialist" }],
      masterTemplates: ["标准周报模板"],
      voiceSettings: { provider: "bailian", asrModel: "paraformer-realtime-v2", ttsModel: "cosyvoice-v2", voiceId: "longxiaochun", speed: 1, autoPolish: true, asrLanguage: "zh-CN", directSendVoice: false, defaultMuteVoice: true },
      updatedAt: new Date().toISOString(),
    });
    await srcStore.writeCredentials({
      schemaVersion: 1,
      voiceApiKey: "sk-incoming-pack-key-1111",
      updatedAt: new Date().toISOString(),
    });

    // 1. 完整包短口令拦截
    await assert.rejects(() => srcPack.exportPack({ mode: "full", passphrase: "123" }), /至少/);

    // 2. 导出完整包 & 纯资产包
    const fullExport = await srcPack.exportPack({ mode: "full", passphrase: "strong-passphrase" });
    assert.equal(fullExport.encrypted, true);
    assert.equal(fullExport.packType, "full");
    const assetsExport = await srcPack.exportPack({ mode: "assets_only" });
    assert.equal(assetsExport.encrypted, false);
    assert.equal(assetsExport.packType, "assets_only");
    assert.ok(!Buffer.from(assetsExport.packData, "base64").toString("utf8").includes("1111"));

    // 3. 目标机已有凭据时导入完整包默认不覆写
    const dstDir = path.join(dir, "dst");
    await fs.mkdir(path.join(dstDir, "sessions"), { recursive: true });
    await fs.writeFile(path.join(dstDir, "sessions", "keep.txt"), "user-session", "utf8");
    const dstStore = new OfficeBootstrapStore(dstDir);
    await dstStore.writeCredentials({
      schemaVersion: 1,
      voiceApiKey: "sk-local-existing-9999",
      updatedAt: new Date().toISOString(),
    });
    await dstStore.addHotword("本地热词");
    const dstPack = new OfficePackService(dstStore);

    await assert.rejects(
      () => dstPack.inspectPack({ packData: fullExport.packData, passphrase: "wrong-passphrase" }),
      /口令不正确/,
    );

    const inspected = await dstPack.inspectPack({ packData: fullExport.packData, passphrase: "strong-passphrase" });
    assert.equal(inspected.credentialImpact.included, true);
    assert.equal(inspected.credentialImpact.willOverwriteExisting, false);
    assert.deepEqual(inspected.diff.hotwordsAdded, ["立项单", "预算表"]);
    assert.deepEqual(inspected.diff.templatesAdded, ["季度汇报"]);
    assertCleanOfficeDto(inspected, "pack inspect");

    const applied = await dstPack.applyPack({ previewToken: inspected.previewToken, overwriteCredentials: false });
    assert.equal(applied.credentialsApplied, false);
    assert.equal(applied.credentialsPreserved, true);
    assert.equal((await dstStore.readCredentials()).voiceApiKey, "sk-local-existing-9999");
    assert.deepEqual((await dstStore.readPreset()).hotwords, ["本地热词", "立项单", "预算表"]);

    // 一次性 token 防重放
    await assert.rejects(() => dstPack.applyPack({ previewToken: inspected.previewToken }), /过期或已使用/);

    // 4. assets_only 包即使传 overwriteCredentials=true 也严禁触碰凭据
    const assetInspect = await dstPack.inspectPack({ packData: assetsExport.packData });
    const assetApplied = await dstPack.applyPack({ previewToken: assetInspect.previewToken, overwriteCredentials: true });
    assert.equal(assetApplied.credentialsApplied, false);
    assert.equal((await dstStore.readCredentials()).voiceApiKey, "sk-local-existing-9999");

    // 5. 写入凭据阶段故障触发原子回滚，且不触碰 sessions/
    const rollbackStore = new OfficeBootstrapStore(path.join(dir, "rollback"));
    await rollbackStore.writePreset({
      schemaVersion: 1,
      preferredShell: "office",
      hotwords: ["原始热词"],
      templates: [],
      botsPreset: [],
      masterTemplates: [],
      voiceSettings: { provider: "bailian", asrModel: "paraformer-realtime-v2", ttsModel: "cosyvoice-v2", voiceId: "longxiaochun", speed: 1, autoPolish: true, asrLanguage: "zh-CN", directSendVoice: false, defaultMuteVoice: true },
      updatedAt: new Date().toISOString(),
    });
    await rollbackStore.writeCredentials({
      schemaVersion: 1,
      voiceApiKey: "sk-original-7777",
      updatedAt: new Date().toISOString(),
    });
    const beforePresetRaw = await fs.readFile(rollbackStore.presetFilePath, "utf8");
    const beforeCredsRaw = await fs.readFile(rollbackStore.credentialsFilePath, "utf8");
    const failingPack = new OfficePackService(rollbackStore, {
      beforeWriteCredentials: () => {
        throw new Error("simulated_disk_full");
      },
    });
    const failInspect = await failingPack.inspectPack({ packData: fullExport.packData, passphrase: "strong-passphrase" });
    await assert.rejects(
      () => failingPack.applyPack({ previewToken: failInspect.previewToken, overwriteCredentials: true }),
      /已自动回滚/,
    );
    assert.equal(await fs.readFile(rollbackStore.presetFilePath, "utf8"), beforePresetRaw);
    assert.equal(await fs.readFile(rollbackStore.credentialsFilePath, "utf8"), beforeCredsRaw);
    assert.equal(await fs.readFile(path.join(dstDir, "sessions", "keep.txt"), "utf8"), "user-session");
  });
});

test("BE-2: 合并费用账本与 80%/100% 软预算提醒态", async () => {
  await withTempDir(async (dir) => {
    const bootstrapStore = new OfficeBootstrapStore(dir);
    const packService = new OfficePackService(bootstrapStore);
    await bootstrapStore.updatePreferences({ softBudgetCny: 100 });
    await bootstrapStore.recordOfficeMediaUsage({ month: "2026-12", voiceCostCny: 30, imageCostCny: 20 });

    const ledger = new UsageLedgerStore();
    ledger.recordLightweightUsage({
      channel: "ai-draft",
      model: "gpt-5",
      usage: { inputTokens: 1_000_000, outputTokens: 0 },
      timestamp: "2026-12-10T08:00:00.000Z",
    });

    const respNormal = await handleOfficeRoutes(
      {
        method: "GET",
        pathname: "/office/usage/monthly",
        searchParams: new URLSearchParams("month=2026-12"),
        authorized: true,
        readBody: async () => ({}),
      },
      { bootstrapStore, packService, usageLedgerStore: ledger },
    );
    assert.equal(respNormal?.statusCode, 200);
    assert.equal(respNormal?.body.budgetState, "normal");
    assert.equal(respNormal?.body.voiceCostCny, 30);
    assert.equal(respNormal?.body.imageCostCny, 20);
    assert.ok(Number(respNormal?.body.llmCostCny) > 0);
    assertCleanOfficeDto(respNormal?.body, "usage monthly");

    await bootstrapStore.recordOfficeMediaUsage({ month: "2026-12", voiceCostCny: 25 });
    const respWarn = await bootstrapStore.getMonthlyUsage({ usageLedgerStore: ledger, month: "2026-12" });
    assert.equal(respWarn.budgetState, "warn_80");

    await bootstrapStore.recordOfficeMediaUsage({ month: "2026-12", imageCostCny: 30 });
    const respExceeded = await bootstrapStore.getMonthlyUsage({ usageLedgerStore: ledger, month: "2026-12" });
    assert.equal(respExceeded.budgetState, "exceeded_100");
  });
});

test("BE-2: 无 Git 仓办公协作群（workspaceMode: office_doc_only）与零路径 DTO", async () => {
  await withTempDir(async (dir) => {
    const taskBotStore = new TaskBotStore(dir);
    const { bot } = await taskBotStore.createBot({
      id: "office-writer",
      name: "行政文秘",
      description: "负责撰写纪要与汇报",
      provider: "codex",
      executionMode: "direct",
      permissionMode: "auto",
      worktreeMode: "direct",
      identity: "行政文秘",
      soul: "简洁准确",
    });

    const botGroupStore = new BotGroupStore(dir);
    let gitValidatorCalled = false;
    let worktreeInspected = false;
    const botGroupService = new BotGroupService({
      store: botGroupStore,
      taskBotStore,
      sessions: {
        listSessions: () => [],
        getSessionById: () => undefined,
        createSession: async () => {
          throw new Error("not_used");
        },
        listRecentSessionEvents: () => [],
        onSessionEvent: () => () => undefined,
        onSessionChange: () => () => undefined,
      } as never,
      validateWorkspacePath: () => {
        gitValidatorCalled = true;
        throw new Error("should_not_validate_git_path");
      },
      inspectWorktree: async () => {
        worktreeInspected = true;
        return { active: true, workspacePath: "/tmp/should-not-happen", gitBranch: "botgroup/x" };
      },
    });

    const created = await botGroupService.createGroup({
      name: "市场周报组",
      description: "每周汇总市场数据",
      workspaceMode: "office_doc_only",
      workspacePath: "/nonexistent/not-a-git-repo",
      members: [{ botId: bot.id, role: "lead", handle: "writer", focus: "周报撰写" }],
    });

    assert.equal(gitValidatorCalled, false, "office_doc_only 不得触发仓库路径校验");
    assert.equal(worktreeInspected, false, "office_doc_only 不得触发 git worktree 检测");
    assert.equal(created.workspaceMode, "office_doc_only");
    assert.equal(created.workspacePath, undefined);
    assert.equal(created.worktree, undefined);

    // 验证产物目录已自动创建
    const workspaceStat = await fs.stat(botGroupStore.workspaceDir(created.id));
    assert.equal(workspaceStat.isDirectory(), true);

    // 验证 /office/botgroups DTO 零路径/零 Git 泄露
    const bootstrapStore = new OfficeBootstrapStore(dir);
    const packService = new OfficePackService(bootstrapStore);
    const officeList = await handleOfficeRoutes(
      { method: "GET", pathname: "/office/botgroups", searchParams: new URLSearchParams(), authorized: true, readBody: async () => ({}) },
      { bootstrapStore, packService, botGroupService },
    );
    assert.equal(officeList?.statusCode, 200);
    assert.equal((officeList?.body.groups as unknown[]).length, 1);
    assertCleanOfficeDto(officeList?.body, "office botgroups");
    await botGroupService.destroy?.();
  });
});

test("BE-2: 定时汇报纯中文频率解析、CRUD 与 0 原始 Cron 泄露", async () => {
  await withTempDir(async (dir) => {
    const daily = parseOfficeScheduleNl("每天上午9点");
    assert.equal(daily.frequencyPreset, "daily");
    assert.equal(daily.humanLabel, "每天 09:00");
    assert.equal(daily.cronExpr, "0 9 * * *");

    const weekdays = parseOfficeScheduleNl("每个工作日晚上6点半");
    assert.equal(weekdays.frequencyPreset, "weekdays");
    assert.equal(weekdays.humanLabel, "每个工作日 18:30");

    const weekly = parseOfficeScheduleNl("每周五下午3点");
    assert.equal(weekly.frequencyPreset, "weekly");
    assert.equal(weekly.humanLabel, "每周五 15:00");

    const monthly = parseOfficeScheduleNl("每月15号10:15");
    assert.equal(monthly.frequencyPreset, "monthly");
    assert.equal(monthly.humanLabel, "每月 15 号 10:15");

    const bootstrapStore = new OfficeBootstrapStore(dir);
    const packService = new OfficePackService(bootstrapStore);
    const scheduleStore = new ScheduleStore();

    const parsedResp = await handleOfficeRoutes(
      {
        method: "POST",
        pathname: "/office/schedules/parse-nl",
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({ text: "每个工作日早上8点半" }),
      },
      { bootstrapStore, packService, scheduleStore },
    );
    assert.equal(parsedResp?.statusCode, 200);
    assert.equal(parsedResp?.body.humanLabel, "每个工作日 08:30");
    assertCleanOfficeDto(parsedResp?.body, "parse-nl");

    const createdResp = await handleOfficeRoutes(
      {
        method: "POST",
        pathname: "/office/schedules",
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({ name: "晨间早报", prompt: "汇总昨日重点", nlText: "每个工作日早上8点半" }),
      },
      { bootstrapStore, packService, scheduleStore },
    );
    assert.equal(createdResp?.statusCode, 201);
    const item = createdResp?.body.item as Record<string, unknown>;
    assert.equal(item.humanLabel, "每个工作日 08:30");
    assertCleanOfficeDto(createdResp?.body, "schedules create");

    const toggled = await handleOfficeRoutes(
      {
        method: "PATCH",
        pathname: `/office/schedules/${String(item.id)}/toggle`,
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({ enabled: false }),
      },
      { bootstrapStore, packService, scheduleStore },
    );
    assert.equal(toggled?.statusCode, 200);
    assert.equal((toggled?.body.item as Record<string, unknown>).status, "paused");
    assertCleanOfficeDto(toggled?.body, "schedules toggle");

    const listResp = await handleOfficeRoutes(
      { method: "GET", pathname: "/office/schedules", searchParams: new URLSearchParams(), authorized: true, readBody: async () => ({}) },
      { bootstrapStore, packService, scheduleStore },
    );
    assert.equal(listResp?.statusCode, 200);
    assertCleanOfficeDto(listResp?.body, "schedules list");

    // Wave B: 编辑 / 立即运行 / 删除定时汇报 CRUD 闭环
    const dispatchedRunIds: string[] = [];
    let refreshed = 0;
    const scheduleEngine = {
      dispatchRun: (runId: string) => {
        dispatchedRunIds.push(runId);
        return true;
      },
      refresh: () => {
        refreshed += 1;
      },
    };
    const patchResp = await handleOfficeRoutes(
      {
        method: "PATCH",
        pathname: `/office/schedules/${String(item.id)}`,
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({ name: "每周经营周报", prompt: "汇总本周数据", nlText: "每周五下午4点" }),
      },
      { bootstrapStore, packService, scheduleStore, scheduleEngine },
    );
    assert.equal(patchResp?.statusCode, 200);
    const patchedItem = patchResp?.body.item as Record<string, unknown>;
    assert.equal(patchedItem.name, "每周经营周报");
    assert.equal(patchedItem.humanLabel, "每周五 16:00");
    assertCleanOfficeDto(patchResp?.body, "schedules patch");

    const runResp = await handleOfficeRoutes(
      {
        method: "POST",
        pathname: `/office/schedules/${String(item.id)}/run`,
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({}),
      },
      { bootstrapStore, packService, scheduleStore, scheduleEngine },
    );
    assert.equal(runResp?.statusCode, 200);
    assert.ok(typeof runResp?.body.triggeredAt === "string");
    assert.equal(dispatchedRunIds.length, 1);
    assertCleanOfficeDto(runResp?.body, "schedules run");

    const delResp = await handleOfficeRoutes(
      {
        method: "DELETE",
        pathname: `/office/schedules/${String(item.id)}`,
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({}),
      },
      { bootstrapStore, packService, scheduleStore, scheduleEngine },
    );
    assert.equal(delResp?.statusCode, 200);
    assert.equal(delResp?.body.deletedId, String(item.id));
    assert.ok(refreshed >= 2);

    const missingDel = await handleOfficeRoutes(
      {
        method: "DELETE",
        pathname: `/office/schedules/${String(item.id)}`,
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({}),
      },
      { bootstrapStore, packService, scheduleStore, scheduleEngine },
    );
    assert.equal(missingDel?.statusCode, 404);
    assert.equal(missingDel?.body.errorCode, "SCHEDULE_NOT_FOUND");
  });
});

test("BE-2: 技能市场与模板库 domain=office 过滤", async () => {
  await withTempDir(async (dir) => {
    const templateStore = new TemplateStore(dir);
    const officeRoles = await templateStore.listRoles({ domain: "office" });
    assert.ok(officeRoles.roles.length > 0, "应返回内置办公相关角色模板");
    assert.ok(officeRoles.roles.every((r) => r.category !== "engineering"), "domain=office 不得包含纯研发工程模板");

    const officeBlueprints = await templateStore.listBlueprints({ domain: "office" });
    assert.ok(officeBlueprints.blueprints.every((b) => b.category !== "engineering"));

    const manager = new SkillCenterManager({ dataDir: dir });
    const marketplace = new SkillMarketplaceService({
      manager,
      dataDir: dir,
      fetchImpl: async () => {
        throw new Error("offline");
      },
    });
    const officeSkills = await marketplace.listSkills({ domain: "office", pageSize: 50 });
    assert.ok(officeSkills.items.length > 0, "内置市场应包含办公领域技能");
    assert.ok(officeSkills.items.every((item) => item.categories.includes("office")));
  });
});
