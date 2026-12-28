import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import JSZip from "jszip";
import { FilesystemRootsStore } from "./filesystem-roots-store.js";
import { computeBufferVersionHash, DeliverablesIndex } from "./office/deliverables-index.js";
import { OfficeBootstrapStore } from "./office/office-bootstrap.js";
import { OfficeDeliverablesZipService } from "./office/office-deliverables-zip-service.js";
import { OfficeLocalFoldersService } from "./office/office-local-folders-service.js";
import { OfficeLocalFoldersStore } from "./office/office-local-folders-store.js";
import { OfficePackService } from "./office/office-pack-service.js";
import { handleOfficeRoutes } from "./office/office-routes.js";
import { PreviewRenderEngine } from "./office/preview-render-engine.js";
import type { BotGroupService } from "./botgroup/botgroup-service.js";
import type { TaskBotService } from "./taskbot-service.js";

async function createLoopHarness() {
  const baseDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-loop-test-"));
  const dataDir = path.join(baseDir, "gateway-data");
  const docsDir = path.join(baseDir, "biz-folder");
  const outsideDir = path.join(baseDir, "outside");
  await Promise.all([
    fs.mkdir(dataDir, { recursive: true }),
    fs.mkdir(docsDir, { recursive: true }),
    fs.mkdir(outsideDir, { recursive: true }),
  ]);

  const allowedRoots: string[] = [];
  const filesystemRootsStore = new FilesystemRootsStore(
    path.join(dataDir, "filesystem-roots.json"),
    allowedRoots,
  );
  await filesystemRootsStore.load();

  const localFoldersStore = new OfficeLocalFoldersStore(dataDir, { filesystemRootsStore });
  const localFoldersService = new OfficeLocalFoldersService(localFoldersStore);
  const bootstrapStore = new OfficeBootstrapStore(dataDir);
  const packService = new OfficePackService(bootstrapStore);
  const deliverablesIndex = new DeliverablesIndex(dataDir);
  await fs.mkdir(deliverablesIndex.filesDir, { recursive: true });
  const deliverablesZipService = new OfficeDeliverablesZipService(dataDir);
  const previewEngine = new PreviewRenderEngine(dataDir, {
    checkLibreOffice: async () => false,
    checkPoppler: async () => false,
  });

  const botAttachmentsDir = path.join(dataDir, "taskbots", "bot-1", "chat", "attachments");
  const groupAttachmentsDir = path.join(dataDir, "botgroups", "grp-1", "attachments");

  const fakeTaskBotService = {
    store: {
      getBot: async (id: string) => (id === "bot-1" ? { id, name: "运营助理", enabled: true } : undefined),
      chatAttachmentsDir: () => botAttachmentsDir,
    },
  } as unknown as TaskBotService;

  const fakeBotGroupService = {
    getGroup: async (id: string) => (id === "grp-1" ? { id, name: "办公协作群", enabled: true } : undefined),
    store: {
      attachmentsDir: () => groupAttachmentsDir,
    },
  } as unknown as BotGroupService;

  const deps = {
    bootstrapStore,
    packService,
    deliverablesIndex,
    deliverablesZipService,
    previewEngine,
    localFoldersStore,
    localFoldersService,
    taskBotService: fakeTaskBotService,
    botGroupService: fakeBotGroupService,
  };

  const registerSampleDeliverable = async (displayTitle: string, ext: string, content: Buffer) => {
    const storedPath = path.join(deliverablesIndex.filesDir, `${Date.now()}_${Math.random().toString(16).slice(2)}.${ext}`);
    await fs.writeFile(storedPath, content);
    return deliverablesIndex.registerArtifact({
      displayTitle,
      fileName: `${displayTitle}.${ext}`,
      storageFilePath: storedPath,
      sizeBytes: content.byteLength,
      versionHash: computeBufferVersionHash(content),
      snippetPreview: displayTitle,
      sourceSessionId: "test-session",
      sourceBotName: "运营助理",
      originLabel: "运营助理",
    });
  };

  return {
    baseDir,
    dataDir,
    docsDir,
    outsideDir,
    botAttachmentsDir,
    deliverablesIndex,
    localFoldersStore,
    deps,
    registerSampleDeliverable,
    cleanup: () => fs.rm(baseDir, { recursive: true, force: true }),
  };
}

describe("PRD-23 Console 办公模式本地文件完整闭环（Phase 1 后端）", () => {
  it("BFS 跨子目录快搜：3 层穿透、过滤软链与噪音、防环路、parentPathLabel 无绝对路径及截断提示", async () => {
    const h = await createLoopHarness();
    try {
      const { folder } = await h.localFoldersStore.addFolder({ path: h.docsDir, alias: "2026项目" });
      const fid = folder.folderId;

      await fs.mkdir(path.join(h.docsDir, "Q4", "华东", "客户A"), { recursive: true });
      await fs.mkdir(path.join(h.docsDir, "Q4", "华东", "客户A", "过深层"), { recursive: true });
      await fs.mkdir(path.join(h.docsDir, ".git"), { recursive: true });
      await fs.writeFile(path.join(h.docsDir, "季度报价.txt"), "root");
      await fs.writeFile(path.join(h.docsDir, "Q4", "华东", "客户A", "最终报价表.csv"), "a,b\n1,2");
      await fs.writeFile(path.join(h.docsDir, "Q4", "华东", "客户A", "过深层", "不可见报价.txt"), "deep");
      await fs.writeFile(path.join(h.docsDir, ".git", "隐藏报价.txt"), "git");
      await fs.writeFile(path.join(h.outsideDir, "越界报价.txt"), "secret");
      await fs.symlink(h.outsideDir, path.join(h.docsDir, "外链目录"));

      const searchRes = await handleOfficeRoutes(
        {
          method: "GET",
          pathname: `/office/local-folders/${fid}/search`,
          searchParams: new URLSearchParams("q=报价"),
          authorized: true,
          readBody: async () => ({}),
        },
        h.deps,
      );
      assert.equal(searchRes.statusCode, 200);
      const items = searchRes.body.items as Array<{
        name: string;
        parentRelativePath: string;
        parentPathLabel: string;
        depth: number;
      }>;
      assert.deepEqual(items.map((i) => i.name), ["季度报价.txt", "最终报价表.csv"]);
      assert.equal(items[1]!.parentRelativePath, "Q4/华东/客户A");
      assert.equal(items[1]!.parentPathLabel, "2026项目 / Q4 / 华东 / 客户A");
      assert.ok(!items[1]!.parentPathLabel.includes(h.baseDir), "不得泄露宿主机绝对路径");

      // 空关键词返回 400
      const emptyQ = await handleOfficeRoutes(
        {
          method: "GET",
          pathname: `/office/local-folders/${fid}/search`,
          searchParams: new URLSearchParams("q=%20%20"),
          authorized: true,
          readBody: async () => ({}),
        },
        h.deps,
      );
      assert.equal(emptyQ.statusCode, 400);
      assert.equal(emptyQ.body.errorCode, "LOCAL_SEARCH_QUERY_REQUIRED");

      // 构造超 2,000 条目验证有界截断
      const bigDir = path.join(h.docsDir, "海量目录");
      await fs.mkdir(bigDir, { recursive: true });
      await Promise.all(
        Array.from({ length: 2_050 }, (_, i) => fs.writeFile(path.join(bigDir, `item_${i}.txt`), "")),
      );
      const truncRes = await handleOfficeRoutes(
        {
          method: "GET",
          pathname: `/office/local-folders/${fid}/search`,
          searchParams: new URLSearchParams("path=海量目录&q=item_"),
          authorized: true,
          readBody: async () => ({}),
        },
        h.deps,
      );
      assert.equal(truncRes.statusCode, 200);
      assert.equal(truncRes.body.truncated, true);
      assert.ok(String(truncRes.body.truncatedHint ?? "").length > 0);
    } finally {
      await h.cleanup();
    }
  });

  it("O_EXCL 受控归档：同名自动避让不覆盖原文件、部分成功 200、全失败首因+results[]、软链/缺失拒绝", async () => {
    const h = await createLoopHarness();
    try {
      const { folder } = await h.localFoldersStore.addFolder({ path: h.docsDir, alias: "归档盘" });
      const fid = folder.folderId;

      const originalBuf = Buffer.from("ORIGINAL_DO_NOT_OVERWRITE", "utf8");
      const existingPath = path.join(h.docsDir, "季度汇报.txt");
      await fs.writeFile(existingPath, originalBuf);

      const art1 = await h.registerSampleDeliverable("季度汇报", "txt", Buffer.from("NEW_CONTENT_V2", "utf8"));
      const art2 = await h.registerSampleDeliverable("部门预算", "csv", Buffer.from("科目,金额\n研发,100", "utf8"));

      // 同名自动避让 + 保留原文件 100% 字节不变
      const okRes = await handleOfficeRoutes(
        {
          method: "POST",
          pathname: `/office/local-folders/${fid}/archive`,
          searchParams: new URLSearchParams(),
          authorized: true,
          readBody: async () => ({ artifactIds: [art1.artifactId, art2.artifactId] }),
        },
        h.deps,
      );
      assert.equal(okRes.statusCode, 200);
      assert.equal(okRes.body.status, "all_succeeded");
      assert.equal(okRes.body.savedCount, 2);
      const r0 = (okRes.body.results as Array<{ savedFileName?: string; renamed?: boolean }>)[0]!;
      assert.equal(r0.renamed, true);
      assert.equal(r0.savedFileName, "季度汇报 (1).txt");
      assert.equal(await fs.readFile(existingPath, "utf8"), "ORIGINAL_DO_NOT_OVERWRITE");
      assert.equal(await fs.readFile(path.join(h.docsDir, "季度汇报 (1).txt"), "utf8"), "NEW_CONTENT_V2");

      // 部分成功返回 200
      const partialRes = await handleOfficeRoutes(
        {
          method: "POST",
          pathname: `/office/local-folders/${fid}/archive`,
          searchParams: new URLSearchParams(),
          authorized: true,
          readBody: async () => ({ artifactIds: [art2.artifactId, "art_missing_xyz"] }),
        },
        h.deps,
      );
      assert.equal(partialRes.statusCode, 200);
      assert.equal(partialRes.body.status, "partial_succeeded");
      assert.equal(partialRes.body.savedCount, 1);
      assert.equal(partialRes.body.failedCount, 1);

      // 全失败返回首因状态码 + 完整 results[]
      const failRes = await handleOfficeRoutes(
        {
          method: "POST",
          pathname: `/office/local-folders/${fid}/archive`,
          searchParams: new URLSearchParams(),
          authorized: true,
          readBody: async () => ({ artifactIds: ["art_missing_1", "art_missing_2"] }),
        },
        h.deps,
      );
      assert.equal(failRes.statusCode, 404);
      assert.equal(failRes.body.status, "all_failed");
      assert.equal((failRes.body.results as unknown[]).length, 2);

      // 符号链接子目录禁止写入
      await fs.symlink(h.outsideDir, path.join(h.docsDir, "sym-dir"));
      const symRes = await handleOfficeRoutes(
        {
          method: "POST",
          pathname: `/office/local-folders/${fid}/archive`,
          searchParams: new URLSearchParams(),
          authorized: true,
          readBody: async () => ({ targetPath: "sym-dir", artifactIds: [art1.artifactId] }),
        },
        h.deps,
      );
      assert.equal(symRes.statusCode, 403);
      assert.equal(symRes.body.errorCode, "LOCAL_SYMLINK_FORBIDDEN");
    } finally {
      await h.cleanup();
    }
  });

  it("两段式流式 ZIP 打包：大小写不敏感去重、缺失文件前置 404+missingTitles、HTTP Range 206", async () => {
    const h = await createLoopHarness();
    try {
      const a1 = await h.registerSampleDeliverable("汇报", "txt", Buffer.from("VERSION_1"));
      const a2 = await h.registerSampleDeliverable("汇报", "txt", Buffer.from("VERSION_2"));
      const a3 = await h.registerSampleDeliverable("数据明细", "csv", Buffer.from("a,b\n1,2\n3,4"));

      // 缺失文件前置拦截
      const missingRes = await handleOfficeRoutes(
        {
          method: "POST",
          pathname: "/office/deliverables/zip/prepare",
          searchParams: new URLSearchParams(),
          authorized: true,
          readBody: async () => ({ artifactIds: [a1.artifactId, "art_ghost_id"] }),
        },
        h.deps,
      );
      assert.equal(missingRes.statusCode, 404);
      assert.equal(missingRes.body.errorCode, "DELIVERABLE_FILE_MISSING");
      assert.deepEqual(missingRes.body.missingTitles, ["art_ghost_id"]);

      // 正常流式打包 + 同名自动去重
      const prepRes = await handleOfficeRoutes(
        {
          method: "POST",
          pathname: "/office/deliverables/zip/prepare",
          searchParams: new URLSearchParams(),
          authorized: true,
          readBody: async () => ({ artifactIds: [a1.artifactId, a2.artifactId, a3.artifactId], archiveName: "交付整包" }),
        },
        h.deps,
      );
      assert.equal(prepRes.statusCode, 201);
      assert.equal(prepRes.body.fileName, "交付整包.zip");
      assert.equal(prepRes.body.fileCount, 3);
      const exportId = String(prepRes.body.exportId);
      assert.match(exportId, /^zip_[a-f0-9]{12}$/);

      // 完整下载解压验证不丢文件
      const fullRes = await handleOfficeRoutes(
        {
          method: "GET",
          pathname: `/office/deliverables/zip/${exportId}`,
          searchParams: new URLSearchParams(),
          authorized: true,
          readBody: async () => ({}),
        },
        h.deps,
      );
      assert.equal(fullRes.statusCode, 200);
      assert.ok(fullRes.rawBody);
      assert.match(String(fullRes.rawBody.headers?.["Content-Disposition"]), /^attachment;/);
      assert.equal(fullRes.rawBody.headers?.["X-Content-Type-Options"], "nosniff");
      assert.equal(fullRes.rawBody.headers?.["Content-Security-Policy"], "sandbox");
      const loadedZip = await JSZip.loadAsync(fullRes.rawBody.data);
      const entryNames = Object.keys(loadedZip.files);
      assert.equal(entryNames.length, 3);
      assert.ok(entryNames.includes("汇报.txt"));
      assert.ok(entryNames.includes("汇报_v1.txt") || entryNames.includes("汇报 (1).txt"));

      // Range 206 分片读取
      const rangeRes = await handleOfficeRoutes(
        {
          method: "GET",
          pathname: `/office/deliverables/zip/${exportId}`,
          searchParams: new URLSearchParams(),
          headers: { range: "bytes=0-31" },
          authorized: true,
          readBody: async () => ({}),
        },
        h.deps,
      );
      assert.equal(rangeRes.statusCode, 206);
      assert.equal(rangeRes.rawBody?.data.byteLength, 32);
    } finally {
      await h.cleanup();
    }
  });

  it("attach-batch 原子批处理：全量预检 0 拷贝返回 failedItems、正常 4 并发直转零污染成果库", async () => {
    const h = await createLoopHarness();
    try {
      const { folder } = await h.localFoldersStore.addFolder({ path: h.docsDir, alias: "材料库" });
      const fid = folder.folderId;

      await fs.writeFile(path.join(h.docsDir, "doc1.txt"), "one");
      await fs.writeFile(path.join(h.docsDir, "doc2.txt"), "two");

      // 预检失败：0 拷贝 + failedItems 精确返回
      const failRes = await handleOfficeRoutes(
        {
          method: "POST",
          pathname: `/office/local-folders/${fid}/attach-batch`,
          searchParams: new URLSearchParams(),
          authorized: true,
          readBody: async () => ({
            relativePaths: ["doc1.txt", "gone.txt"],
            targetScope: "taskbot",
            botId: "bot-1",
          }),
        },
        h.deps,
      );
      assert.equal(failRes.statusCode, 404);
      assert.equal(failRes.body.errorCode, "ATTACH_BATCH_PREFLIGHT_FAILED");
      const failedItems = failRes.body.failedItems as Array<{ relativePath: string; fileName: string }>;
      assert.equal(failedItems.length, 1);
      assert.equal(failedItems[0]!.fileName, "gone.txt");
      const attFilesAfterFail = await fs.readdir(h.botAttachmentsDir).catch(() => [] as string[]);
      assert.equal(attFilesAfterFail.length, 0, "预检失败必须 0 拷贝零孤儿");

      // 正常批处理直转 + 成果库 0 污染
      const okRes = await handleOfficeRoutes(
        {
          method: "POST",
          pathname: `/office/local-folders/${fid}/attach-batch`,
          searchParams: new URLSearchParams(),
          authorized: true,
          readBody: async () => ({
            relativePaths: ["doc1.txt", "doc2.txt", "doc1.txt"],
            targetScope: "taskbot",
            botId: "bot-1",
          }),
        },
        h.deps,
      );
      assert.equal(okRes.statusCode, 201);
      const attachments = okRes.body.attachments as Array<{ originalName: string; url: string }>;
      assert.equal(attachments.length, 2);
      assert.deepEqual(attachments.map((a) => a.originalName), ["doc1.txt", "doc2.txt"]);
      assert.ok(attachments[0]!.url.startsWith("/taskbots/bot-1/chat/attachments/att_"));

      const deliverables = await h.deliverablesIndex.listDeliverables({});
      assert.equal(deliverables.total, 0, "attach-batch 严禁污染个人成果库");
    } finally {
      await h.cleanup();
    }
  });
});
