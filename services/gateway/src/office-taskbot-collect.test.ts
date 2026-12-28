import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DeliverablesIndex } from "./office/deliverables-index.js";
import { OfficeBootstrapStore } from "./office/office-bootstrap.js";
import { OfficePackService } from "./office/office-pack-service.js";
import { handleOfficeRoutes } from "./office/office-routes.js";
import { collectSessionOfficeDeliverables } from "./office/office-taskbot-collect.js";
import { compileMarkdownToPptx } from "./office/ooxml-generator.js";
import type { RemoteSession } from "./session.js";
import type { TaskBotService } from "./taskbot-service.js";
import { TaskBotStore } from "./taskbot-store.js";

test("数字员工无 turnFileChanges 自动采集（带真实员工名）、严禁扫描 .git 研发仓", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-tb-collect-"));
  const devRepoDir = path.join(rootDir, "dev-repo");
  await fs.mkdir(path.join(devRepoDir, ".git"), { recursive: true });
  try {
    const botStore = new TaskBotStore(rootDir);
    const { bot: officeBot } = await botStore.createBot({
      name: "行政与会议秘书",
      description: "会议纪要与汇报 PPT",
      provider: "codex",
      executionMode: "direct",
    });
    const { bot: devBot } = await botStore.createBot({
      name: "后端研发工程师",
      description: "代码开发",
      provider: "codex",
      executionMode: "direct",
      workspacePath: devRepoDir,
    });

    const outputsDir = botStore.outputsDir(officeBot.id);
    await fs.mkdir(outputsDir, { recursive: true });
    const pptx = await compileMarkdownToPptx("季度总结", "# 季度总结\n## 亮点\n- 业绩提升");
    await fs.writeFile(path.join(outputsDir, "季度总结.pptx"), pptx.buffer);

    // 研发仓里即使有 pptx 也严禁被自动采集
    await fs.writeFile(path.join(devRepoDir, "design.pptx"), pptx.buffer);

    const deliverablesIndex = new DeliverablesIndex(rootDir);
    const taskBotService = {
      store: botStore,
      findThreadBySessionId: (sid: string) => {
        if (sid === "sess-office-tb") return { taskBotId: officeBot.id, threadId: "t-1" };
        if (sid === "sess-dev-tb") return { taskBotId: devBot.id, threadId: "t-2" };
        return undefined;
      },
    };

    const officeSession: RemoteSession = {
      id: "sess-office-tb",
      sessionType: "development",
      internalOrigin: "taskbot",
      workspacePath: outputsDir,
      modelLabel: "gpt-5.2-codex",
      status: "completed",
      title: "t",
      command: "",
      args: [],
      prompt: "p",
      createdAt: new Date().toISOString(),
      lastUpdatedAt: new Date().toISOString(),
      lastTurnStartedAt: new Date(Date.now() - 30_000).toISOString(),
    };

    // 1. 数字员工无 turnFileChanges（如 python3 生成 PPT），应自动入库并带真实姓名
    const count = await collectSessionOfficeDeliverables({
      session: officeSession,
      changedPaths: [],
      deliverablesIndex,
      taskBotService,
    });
    assert.equal(count, 1);

    const listed = await deliverablesIndex.listDeliverables({ sessionId: `taskbot:${officeBot.id}` });
    assert.equal(listed.items.length, 1);
    assert.equal(listed.items[0]?.displayTitle, "季度总结.pptx");
    assert.equal(listed.items[0]?.sourceBotName, "行政与会议秘书");
    assert.equal(listed.items[0]?.versionLabel, "v1 · 行政与会议秘书");
    assert.ok(!JSON.stringify(listed.items).includes("数字员工产物"));
    assert.ok(!JSON.stringify(listed.items).includes("智能体产出"));
    assert.ok(!JSON.stringify(listed.items).includes(rootDir));

    // 2. 相同内容再次采集幂等跳过
    const dupCount = await collectSessionOfficeDeliverables({
      session: officeSession,
      changedPaths: [],
      deliverablesIndex,
      taskBotService,
    });
    assert.equal(dupCount, 0);

    // 3. 绑定 .git 研发仓的数字员工严禁触发目录兜底扫描
    const devSession: RemoteSession = {
      ...officeSession,
      id: "sess-dev-tb",
      workspacePath: devRepoDir,
    };
    const devCount = await collectSessionOfficeDeliverables({
      session: devSession,
      changedPaths: [],
      deliverablesIndex,
      taskBotService,
    });
    assert.equal(devCount, 0);
    const devListed = await deliverablesIndex.listDeliverables({ sessionId: `taskbot:${devBot.id}` });
    assert.equal(devListed.items.length, 0);
  } finally {
    await fs.rm(rootDir, { recursive: true, force: true });
  }
});

test("POST /office/deliverables/import-taskbot-file: 幂等导入、防穿越拦截、非法扩展名与零路径泄露", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-tb-import-"));
  try {
    const botStore = new TaskBotStore(rootDir);
    const { bot } = await botStore.createBot({
      name: "行政与会议秘书",
      description: "PPT 助手",
      provider: "codex",
      executionMode: "direct",
    });
    const outputsDir = botStore.outputsDir(bot.id);
    await fs.mkdir(outputsDir, { recursive: true });
    const pptx = await compileMarkdownToPptx("董事会汇报", "# 董事会汇报\n## 议题\n- 年度规划");
    await fs.writeFile(path.join(outputsDir, "board.pptx"), pptx.buffer);
    await fs.writeFile(path.join(outputsDir, "helper.js"), "console.log(1)", "utf8");
    await fs.writeFile(path.join(botStore.botDir(bot.id), "secrets.json"), "{}", "utf8");

    const deliverablesIndex = new DeliverablesIndex(rootDir);
    const bootstrapStore = new OfficeBootstrapStore(rootDir);
    const packService = new OfficePackService(bootstrapStore);
    const taskBotService = { store: botStore } as unknown as TaskBotService;

    const callImport = (body: unknown) =>
      handleOfficeRoutes(
        {
          method: "POST",
          pathname: "/office/deliverables/import-taskbot-file",
          searchParams: new URLSearchParams(),
          authorized: true,
          readBody: async () => body,
        },
        {
          bootstrapStore,
          packService,
          deliverablesIndex,
          taskBotService,
          allowedFilesystemRoots: [rootDir],
        },
      );

    for (const fileName of ["index.html", "page.HTM"]) {
      await fs.writeFile(path.join(outputsDir, fileName), "<script>" + fileName + "</script>");
      const imported = await callImport({
        botId: bot.id, scope: "workspace", relativePath: "outputs/" + fileName, displayName: "<b>标题</b>",
      });
      assert.equal(imported?.statusCode, 201);
      const item = imported.body.item as { ext: string; snippetPreview: string };
      assert.equal(item.ext, fileName.split(".")[1].toLowerCase());
      assert.equal(item.snippetPreview, fileName + "（1 KB）");
    }
    const oversized = path.join(outputsDir, "large.HTM");
    await fs.writeFile(oversized, "");
    await fs.truncate(oversized, 20 * 1024 * 1024 + 1);
    assert.equal((await callImport({ botId: bot.id, scope: "workspace", relativePath: "outputs/large.HTM" }))?.statusCode, 413);

    // 1. 首次导入 -> 201 + reused: false + 真实员工名 + 零物理路径泄露
    const first = await callImport({
      botId: bot.id,
      scope: "workspace",
      relativePath: "outputs/board.pptx",
      displayName: "董事会汇报.pptx",
    });
    assert.equal(first?.statusCode, 201);
    assert.equal(first?.body.reused, false);
    const firstItem = first?.body.item as { artifactId: string; sourceBotName: string; versionLabel: string; ext: string };
    assert.equal(firstItem.sourceBotName, "行政与会议秘书");
    assert.equal(firstItem.versionLabel, "v1 · 行政与会议秘书");
    assert.ok(!JSON.stringify(first?.body).includes("数字员工产物"));
    assert.equal(firstItem.ext, "pptx");
    assert.ok(!JSON.stringify(first?.body).includes(rootDir));

    // 2. 重复导入同一文件 -> 200 + reused: true + 同一 artifactId
    const second = await callImport({
      botId: bot.id,
      scope: "workspace",
      relativePath: "outputs/board.pptx",
    });
    assert.equal(second?.statusCode, 200);
    assert.equal(second?.body.reused, true);
    assert.equal((second?.body.item as { artifactId: string }).artifactId, firstItem.artifactId);

    // 3. 路径穿越 -> 403
    const escape = await callImport({
      botId: bot.id,
      scope: "workspace",
      relativePath: "../../etc/passwd",
    });
    assert.equal(escape?.statusCode, 403);
    assert.ok(!JSON.stringify(escape?.body).includes(rootDir));

    // 4. 内部敏感文件 -> 403
    const secret = await callImport({
      botId: bot.id,
      scope: "home",
      relativePath: "secrets.json",
    });
    assert.equal(secret?.statusCode, 403);

    // 5. 非法扩展名 -> 400 DELIVERABLE_UNSUPPORTED_TYPE
    const badExt = await callImport({
      botId: bot.id,
      scope: "workspace",
      relativePath: "outputs/helper.js",
    });
    assert.equal(badExt?.statusCode, 400);
    assert.equal(badExt?.body.errorCode, "DELIVERABLE_UNSUPPORTED_TYPE");

    // 6. 不存在的员工 -> 404
    const notFound = await callImport({
      botId: "missing-bot-id",
      scope: "workspace",
      relativePath: "outputs/board.pptx",
    });
    assert.equal(notFound?.statusCode, 404);
  } finally {
    await fs.rm(rootDir, { recursive: true, force: true });
  }
});

test("历史旧记录读取投影自动将泛称「数字员工产物 / 智能体产出 / 智能体生成」升级为具体员工名", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-tb-legacy-label-"));
  try {
    const officeDir = path.join(rootDir, "office");
    await fs.mkdir(officeDir, { recursive: true });
    const nowIso = new Date().toISOString();
    const legacyRecords = [
      {
        artifactId: "art_legacy_1",
        versionGroupId: "grp_legacy_1",
        versionNum: 1,
        versionLabel: "v1 · 数字员工产物",
        displayTitle: "机器人行业最新动态_2026-12-24.pptx",
        fileName: "机器人行业最新动态_2026-12-24.pptx",
        category: "ppt",
        ext: "pptx",
        sizeBytes: 24576,
        storageFilePath: path.join(officeDir, "legacy.pptx"),
        versionHash: "hash-legacy-1",
        isStarred: false,
        projectTags: [],
        snippetPreview: "机器人行业最新动态",
        sourceSessionId: "taskbot:bot-sec",
        sourceBotName: "行政与会议秘书",
        originLabel: "数字员工产物",
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        artifactId: "art_legacy_2",
        versionGroupId: "grp_legacy_2",
        versionNum: 2,
        versionLabel: "v2 · 智能体产出",
        displayTitle: "周报.docx",
        fileName: "周报.docx",
        category: "doc",
        ext: "docx",
        sizeBytes: 8192,
        storageFilePath: path.join(officeDir, "legacy2.docx"),
        versionHash: "hash-legacy-2",
        isStarred: false,
        projectTags: [],
        snippetPreview: "周报",
        sourceSessionId: "taskbot:bot-an",
        sourceBotName: "经营数据分析师",
        originLabel: "智能体产出",
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    ];
    await fs.writeFile(
      path.join(officeDir, "deliverables-index.json"),
      JSON.stringify({ schemaVersion: 1, records: legacyRecords }),
      "utf8",
    );

    const index = new DeliverablesIndex(rootDir);
    const listed = await index.listDeliverables();
    assert.equal(listed.items.length, 2);
    const byId = new Map(listed.items.map((x) => [x.artifactId, x]));
    assert.equal(byId.get("art_legacy_1")?.versionLabel, "v1 · 行政与会议秘书");
    assert.equal(byId.get("art_legacy_2")?.versionLabel, "v2 · 经营数据分析师");
    assert.ok(!JSON.stringify(listed.items).includes("数字员工产物"));
    assert.ok(!JSON.stringify(listed.items).includes("智能体产出"));
  } finally {
    await fs.rm(rootDir, { recursive: true, force: true });
  }
});

test("去重防误采: 并发两次采集仅入库 1 条、排除 attachments 附件副本、直传 /ingest 同哈希复用", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-tb-dedupe-"));
  try {
    const botStore = new TaskBotStore(rootDir);
    const { bot } = await botStore.createBot({
      name: "行政与会议秘书",
      description: "PPT 助手",
      provider: "codex",
      executionMode: "direct",
    });

    const botDir = botStore.botDir(bot.id);
    const outputsDir = botStore.outputsDir(bot.id);
    const chatAttachDir = path.join(botDir, "chat", "attachments");
    const nestedAttachDir = path.join(outputsDir, "attachments");
    await fs.mkdir(outputsDir, { recursive: true });
    await fs.mkdir(chatAttachDir, { recursive: true });
    await fs.mkdir(nestedAttachDir, { recursive: true });

    const pptxNew = await compileMarkdownToPptx("简约版", "# 机器人行业动态\n## 简约版\n- 核心趋势");
    const pptxOrig = await compileMarkdownToPptx("原稿", "# 机器人行业动态\n## 原稿\n- 原始数据");

    // 1. 合法产出
    await fs.writeFile(path.join(outputsDir, "机器人行业最新动态_简约版.pptx"), pptxNew.buffer);
    // 2. 各种形式的对话附件副本 —— 必须全部被过滤
    await fs.writeFile(path.join(chatAttachDir, "att_f6e6e0196b2b458d8816ca471b3f951a-原稿.pptx"), pptxOrig.buffer);
    await fs.writeFile(path.join(nestedAttachDir, "copied.pptx"), pptxOrig.buffer);
    await fs.writeFile(path.join(outputsDir, "att_f6e6e0196b2b458d8816ca471b3f951a-原稿2.pptx"), pptxOrig.buffer);

    const deliverablesIndex = new DeliverablesIndex(rootDir);
    const bootstrapStore = new OfficeBootstrapStore(rootDir);
    const packService = new OfficePackService(bootstrapStore);
    const taskBotService = {
      store: botStore,
      findThreadBySessionId: (sid: string) =>
        sid === "sess-concurrent" ? { taskBotId: bot.id, threadId: "t-c" } : undefined,
    } as unknown as TaskBotService;

    const session: RemoteSession = {
      id: "sess-concurrent",
      sessionType: "development",
      internalOrigin: "taskbot",
      workspacePath: outputsDir,
      modelLabel: "gpt-5.2",
      status: "completed",
      title: "t",
      command: "",
      args: [],
      prompt: "p",
      createdAt: new Date().toISOString(),
      lastUpdatedAt: new Date().toISOString(),
      lastTurnStartedAt: new Date(Date.now() - 10_000).toISOString(),
    };

    // ① 并发两次 collectSessionOfficeDeliverables —— 仅允许入库 1 条
    const [c1, c2] = await Promise.all([
      collectSessionOfficeDeliverables({ session, changedPaths: [], deliverablesIndex, taskBotService }),
      collectSessionOfficeDeliverables({ session, changedPaths: [], deliverablesIndex, taskBotService }),
    ]);
    assert.equal(c1 + c2, 1, `并发采集应严格只入库 1 条，实际 c1=${c1}, c2=${c2}`);

    // ② 列表中不含任何 attachments 或 att_<hex>- 附件副本
    const listed = await deliverablesIndex.listDeliverables({ sessionId: `taskbot:${bot.id}` });
    assert.equal(listed.items.length, 1);
    assert.equal(listed.items[0]?.displayTitle, "机器人行业最新动态_简约版.pptx");

    // ③ 直传 /office/deliverables/ingest 重复上传同内容文件 -> 200 reused: true，不新增重复记录
    const callIngest = (body: unknown) =>
      handleOfficeRoutes(
        {
          method: "POST",
          pathname: "/office/deliverables/ingest",
          searchParams: new URLSearchParams(),
          authorized: true,
          readBody: async () => body,
        },
        {
          bootstrapStore,
          packService,
          deliverablesIndex,
          taskBotService,
          allowedFilesystemRoots: [rootDir],
        },
      );

    const payload = {
      fileName: "机器人行业最新动态.pptx",
      contentBase64: pptxOrig.buffer.toString("base64"),
      sessionId: `taskbot:${bot.id}`,
      sourceBotName: "行政与会议秘书",
    };
    const up1 = await callIngest(payload);
    assert.equal(up1?.statusCode, 201);
    assert.equal(up1?.body.reused, false);
    const id1 = (up1?.body.item as { artifactId: string }).artifactId;

    const up2 = await callIngest(payload);
    assert.equal(up2?.statusCode, 200);
    assert.equal(up2?.body.reused, true);
    assert.equal((up2?.body.item as { artifactId: string }).artifactId, id1);

    const after = await deliverablesIndex.listDeliverables({ sessionId: `taskbot:${bot.id}` });
    assert.equal(after.items.length, 2); // 1 简约版 + 1 原稿
  } finally {
    await fs.rm(rootDir, { recursive: true, force: true });
  }
});
