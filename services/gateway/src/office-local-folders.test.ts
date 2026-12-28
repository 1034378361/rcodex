import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { FilesystemRootsStore } from "./filesystem-roots-store.js";
import { DeliverablesIndex } from "./office/deliverables-index.js";
import { OfficeBootstrapStore } from "./office/office-bootstrap.js";
import { browseOfficeLocalFolders } from "./office/office-local-folder-browse.js";
import { OfficeLocalFoldersService } from "./office/office-local-folders-service.js";
import {
  MAX_OFFICE_LOCAL_FOLDERS,
  OfficeLocalFoldersStore,
} from "./office/office-local-folders-store.js";
import { OfficePackService } from "./office/office-pack-service.js";
import { handleOfficeRoutes } from "./office/office-routes.js";
import { compileOfficeDocument } from "./office/ooxml-generator.js";
import { PreviewRenderEngine } from "./office/preview-render-engine.js";
import type { BotGroupService } from "./botgroup/botgroup-service.js";
import type { TaskBotService } from "./taskbot-service.js";

async function createLocalFoldersHarness() {
  const baseDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-lcl-test-"));
  const dataDir = path.join(baseDir, "gateway-data");
  const docsDir = path.join(baseDir, "docs-biz");
  const outsideDir = path.join(baseDir, "outside-secret");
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

  const publishedRoots: string[] = [];
  const localFoldersStore = new OfficeLocalFoldersStore(dataDir, {
    filesystemRootsStore,
    onRootPublished: (r) => publishedRoots.push(r),
    probeTimeoutMs: 500,
  });
  const localFoldersService = new OfficeLocalFoldersService(localFoldersStore);
  const bootstrapStore = new OfficeBootstrapStore(dataDir);
  const packService = new OfficePackService(bootstrapStore);
  const deliverablesIndex = new DeliverablesIndex(dataDir);
  const previewEngine = new PreviewRenderEngine(dataDir, {
    checkLibreOffice: async () => false,
    checkPoppler: async () => false,
  });

  const botAttachmentsDir = path.join(dataDir, "taskbots", "bot-1", "chat", "attachments");
  const groupAttachmentsDir = path.join(dataDir, "botgroups", "grp-1", "attachments");

  const fakeTaskBotService = {
    store: {
      getBot: async (id: string) => (id === "bot-1" ? { id, name: "财务助理", enabled: true } : undefined),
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
    previewEngine,
    localFoldersStore,
    localFoldersService,
    taskBotService: fakeTaskBotService,
    botGroupService: fakeBotGroupService,
  };

  return {
    baseDir,
    dataDir,
    docsDir,
    outsideDir,
    allowedRoots,
    publishedRoots,
    deliverablesIndex,
    localFoldersStore,
    localFoldersService,
    deps,
    cleanup: () => fs.rm(baseDir, { recursive: true, force: true }),
  };
}

describe("PRD-22 Console 办公模式本地文件夹直连（Phase 1 后端）", () => {
  it("敏感系统目录与 Gateway 数据目录硬拒绝 403，正常目录协同登记并支持改别名/解绑不删盘", async () => {
    const h = await createLocalFoldersHarness();
    try {
      for (const badPath of ["/", "/etc", "/proc", h.dataDir]) {
        const res = await handleOfficeRoutes(
          {
            method: "POST",
            pathname: "/office/local-folders",
            searchParams: new URLSearchParams(),
            authorized: true,
            readBody: async () => ({ path: badPath, alias: "危险目录" }),
          },
          h.deps,
        );
        assert.equal(res.statusCode, 403, `${badPath} 必须返回 403`);
        assert.equal(res.body.errorCode, "LOCAL_FOLDER_FORBIDDEN");
      }

      // 符号链接本体禁止绑定
      const linkPath = path.join(h.baseDir, "docs-link");
      await fs.symlink(h.docsDir, linkPath);
      const linkRes = await handleOfficeRoutes(
        {
          method: "POST",
          pathname: "/office/local-folders",
          searchParams: new URLSearchParams(),
          authorized: true,
          readBody: async () => ({ path: linkPath }),
        },
        h.deps,
      );
      assert.equal(linkRes.statusCode, 403);
      assert.equal(linkRes.body.errorCode, "LOCAL_SYMLINK_FORBIDDEN");

      // 正常绑定 + 协同写入 FilesystemRootsStore
      const addRes = await handleOfficeRoutes(
        {
          method: "POST",
          pathname: "/office/local-folders",
          searchParams: new URLSearchParams(),
          authorized: true,
          readBody: async () => ({ path: h.docsDir, alias: "Q4汇报资料" }),
        },
        h.deps,
      );
      assert.equal(addRes.statusCode, 201);
      const folder = addRes.body.folder as { folderId: string; alias: string; status: string };
      assert.match(folder.folderId, /^lfd_[a-f0-9]{12}$/);
      assert.equal(folder.alias, "Q4汇报资料");
      assert.equal(folder.status, "available");
      assert.equal(h.publishedRoots.length, 1);

      // 重复绑定幂等
      const dupRes = await handleOfficeRoutes(
        {
          method: "POST",
          pathname: "/office/local-folders",
          searchParams: new URLSearchParams(),
          authorized: true,
          readBody: async () => ({ path: h.docsDir }),
        },
        h.deps,
      );
      assert.equal(dupRes.body.alreadyBound, true);

      // 列表返回 maxFolders: 24
      const listRes = await handleOfficeRoutes(
        {
          method: "GET",
          pathname: "/office/local-folders",
          searchParams: new URLSearchParams(),
          authorized: true,
          readBody: async () => ({}),
        },
        h.deps,
      );
      assert.equal(listRes.body.maxFolders, MAX_OFFICE_LOCAL_FOLDERS);
      assert.equal(listRes.body.maxFolders, 24);

      // 仅改别名，宿主机目录名不变
      const patchRes = await handleOfficeRoutes(
        {
          method: "PATCH",
          pathname: `/office/local-folders/${folder.folderId}`,
          searchParams: new URLSearchParams(),
          authorized: true,
          readBody: async () => ({ alias: "年度经营资料" }),
        },
        h.deps,
      );
      assert.equal(patchRes.statusCode, 200);
      assert.equal((patchRes.body.folder as { alias: string }).alias, "年度经营资料");
      await fs.access(h.docsDir);

      // 解绑不删除宿主机文件
      const sentinel = path.join(h.docsDir, "keep.txt");
      await fs.writeFile(sentinel, "preserve-me");
      const delRes = await handleOfficeRoutes(
        {
          method: "DELETE",
          pathname: `/office/local-folders/${folder.folderId}`,
          searchParams: new URLSearchParams(),
          authorized: true,
          readBody: async () => ({}),
        },
        h.deps,
      );
      assert.equal(delRes.statusCode, 200);
      assert.equal(await fs.readFile(sentinel, "utf8"), "preserve-me");
    } finally {
      await h.cleanup();
    }
  });

  it("双边界防逃逸（符号链接 / .. 穿越 / 隐藏噪音过滤）与 2,000 项大目录流式截断", async () => {
    const h = await createLocalFoldersHarness();
    try {
      const bindRes = await h.localFoldersStore.addFolder({ path: h.docsDir, alias: "业务目录" });
      const fid = bindRes.folder.folderId;

      await fs.writeFile(path.join(h.outsideDir, "secret.txt"), "top-secret");
      await fs.symlink(path.join(h.outsideDir, "secret.txt"), path.join(h.docsDir, "escape.txt"));
      await fs.writeFile(path.join(h.docsDir, ".env"), "SECRET=1");
      await fs.writeFile(path.join(h.docsDir, "~$lock.xlsx"), "lock");
      await fs.mkdir(path.join(h.docsDir, "node_modules"), { recursive: true });
      await fs.writeFile(path.join(h.docsDir, "report.txt"), "ok");

      // 列表自动过滤符号链接与噪音
      const entriesRes = await handleOfficeRoutes(
        {
          method: "GET",
          pathname: `/office/local-folders/${fid}/entries`,
          searchParams: new URLSearchParams(),
          authorized: true,
          readBody: async () => ({}),
        },
        h.deps,
      );
      assert.equal(entriesRes.statusCode, 200);
      const names = (entriesRes.body.entries as Array<{ name: string }>).map((e) => e.name);
      assert.deepEqual(names, ["report.txt"]);

      // 符号链接直访 403
      const symRes = await handleOfficeRoutes(
        {
          method: "GET",
          pathname: `/office/local-folders/${fid}/download`,
          searchParams: new URLSearchParams("path=escape.txt"),
          authorized: true,
          readBody: async () => ({}),
        },
        h.deps,
      );
      assert.equal(symRes.statusCode, 403);
      assert.equal(symRes.body.errorCode, "LOCAL_SYMLINK_FORBIDDEN");

      // .. 穿越拦截 403
      const travRes = await handleOfficeRoutes(
        {
          method: "GET",
          pathname: `/office/local-folders/${fid}/preview/manifest`,
          searchParams: new URLSearchParams("path=../outside-secret/secret.txt"),
          authorized: true,
          readBody: async () => ({}),
        },
        h.deps,
      );
      assert.equal(travRes.statusCode, 403);
      assert.equal(travRes.body.errorCode, "LOCAL_PATH_ESCAPE");

      // 2,000 项大目录截断保护
      const bigDir = path.join(h.docsDir, "big-folder");
      await fs.mkdir(bigDir, { recursive: true });
      await Promise.all(
        Array.from({ length: 2_050 }, (_, i) => fs.writeFile(path.join(bigDir, `f_${String(i).padStart(4, "0")}.txt`), "")),
      );
      const bigRes = await handleOfficeRoutes(
        {
          method: "GET",
          pathname: `/office/local-folders/${fid}/entries`,
          searchParams: new URLSearchParams("path=big-folder&pageSize=200"),
          authorized: true,
          readBody: async () => ({}),
        },
        h.deps,
      );
      assert.equal(bigRes.statusCode, 200);
      assert.equal(bigRes.body.truncated, true);
      assert.equal(bigRes.body.total, 2_000);
      assert.equal((bigRes.body.entries as unknown[]).length, 200);
      assert.equal(bigRes.body.hasMore, true);
      assert.ok(String(bigRes.body.truncatedHint ?? "").includes("2,000"));
    } finally {
      await h.cleanup();
    }
  });

  it("本地 HTML 仅允许隔离下载原件", async () => {
    const h = await createLocalFoldersHarness();
    try {
      const { folder } = await h.localFoldersStore.addFolder({ path: h.docsDir, alias: "报告" });
      for (const fileName of ["index.html", "page.HTM"]) {
        await fs.writeFile(path.join(h.docsDir, fileName), "<html>ok</html>");
        const response = await handleOfficeRoutes({
          method: "GET", pathname: "/office/local-folders/" + folder.folderId + "/download",
          searchParams: new URLSearchParams({ path: fileName }), authorized: true, readBody: async () => ({}),
        }, h.deps);
        assert.equal(response?.statusCode, 200);
        assert.equal(response.rawBody?.contentType, "text/html; charset=utf-8");
        const headers = response.rawBody?.headers;
        assert.match(String(headers?.["Content-Disposition"]), /^attachment;/);
        assert.equal(headers?.["X-Content-Type-Options"], "nosniff");
        assert.equal(headers?.["Content-Security-Policy"], "sandbox");
      }
    } finally {
      await h.cleanup();
    }
  });

  it("CSV 切片、.xls 兜底、mtime 变更缓存失效、下载 Range 206、attach 直转与成果库 0 污染", async () => {
    const h = await createLocalFoldersHarness();
    try {
      const bindRes = await h.localFoldersStore.addFolder({ path: h.docsDir, alias: "财务部" });
      const fid = bindRes.folder.folderId;

      // 1. .csv 切片预览
      const csvPath = path.join(h.docsDir, "sales.csv");
      await fs.writeFile(csvPath, "\uFEFF区域,销售额,备注\r\n华东,125000,\"含\"\"重点\"\"客户\"\r\n华南,98000,稳定\r\n", "utf8");
      const csvManifest = await handleOfficeRoutes(
        {
          method: "GET",
          pathname: `/office/local-folders/${fid}/preview/manifest`,
          searchParams: new URLSearchParams("path=sales.csv"),
          authorized: true,
          readBody: async () => ({}),
        },
        h.deps,
      );
      assert.equal(csvManifest.statusCode, 200);
      assert.equal(csvManifest.body.previewable, true);
      assert.equal(csvManifest.body.renderMode, "excel_slice");

      const csvSlice = await handleOfficeRoutes(
        {
          method: "GET",
          pathname: `/office/local-folders/${fid}/preview/excel`,
          searchParams: new URLSearchParams("path=sales.csv&rowStart=0&rowCount=10&colStart=0&colCount=5"),
          authorized: true,
          readBody: async () => ({}),
        },
        h.deps,
      );
      assert.equal(csvSlice.statusCode, 200);
      const cells = csvSlice.body.cells as Array<Array<{ v: unknown }>>;
      assert.equal(cells[0]?.[0]?.v, "区域");
      assert.equal(cells[1]?.[1]?.v, 125000);
      assert.equal(cells[1]?.[2]?.v, '含"重点"客户');

      // 2. .xls 优雅降级（不 500）
      await fs.writeFile(path.join(h.docsDir, "legacy.xls"), Buffer.from("fake-xls"));
      const xlsManifest = await handleOfficeRoutes(
        {
          method: "GET",
          pathname: `/office/local-folders/${fid}/preview/manifest`,
          searchParams: new URLSearchParams("path=legacy.xls"),
          authorized: true,
          readBody: async () => ({}),
        },
        h.deps,
      );
      assert.equal(xlsManifest.statusCode, 200);
      assert.equal(xlsManifest.body.previewable, false);
      assert.equal(xlsManifest.body.unsupportedReason, "UNSUPPORTED_FORMAT");
      assert.doesNotMatch(String(xlsManifest.body.userHint ?? ""), /LibreOffice|soffice/i);

      // 3. mtime 变更即时失效 versionHash + 降级文案零内部词
      const pptx = await compileOfficeDocument("pptx", "复盘稿", "# 第一页\n- 内容A");
      const pptxPath = path.join(h.docsDir, "review.pptx");
      await fs.writeFile(pptxPath, pptx.buffer);
      const m1 = await handleOfficeRoutes(
        {
          method: "GET",
          pathname: `/office/local-folders/${fid}/preview/manifest`,
          searchParams: new URLSearchParams("path=review.pptx"),
          authorized: true,
          readBody: async () => ({}),
        },
        h.deps,
      );
      assert.equal(m1.statusCode, 200);
      assert.doesNotMatch(String(m1.body.degradeHint ?? ""), /LibreOffice|soffice|pdftoppm/i);
      const future = new Date(Date.now() + 5_000);
      await fs.utimes(pptxPath, future, future);
      const m2 = await handleOfficeRoutes(
        {
          method: "GET",
          pathname: `/office/local-folders/${fid}/preview/manifest`,
          searchParams: new URLSearchParams("path=review.pptx"),
          authorized: true,
          readBody: async () => ({}),
        },
        h.deps,
      );
      assert.notEqual(m1.body.versionHash, m2.body.versionHash, "mtime 变更必须刷新 versionHash");

      // 4. 下载 Range 206 & ETag 304
      const dl = await handleOfficeRoutes(
        {
          method: "GET",
          pathname: `/office/local-folders/${fid}/download`,
          searchParams: new URLSearchParams("path=review.pptx"),
          headers: { range: "bytes=0-63" },
          authorized: true,
          readBody: async () => ({}),
        },
        h.deps,
      );
      assert.equal(dl.statusCode, 206);
      assert.equal(dl.rawBody?.data.byteLength, 64);
      const etag = String(dl.rawBody?.headers?.ETag ?? "");
      const dl304 = await handleOfficeRoutes(
        {
          method: "GET",
          pathname: `/office/local-folders/${fid}/download`,
          searchParams: new URLSearchParams("path=review.pptx"),
          headers: { ifNoneMatch: etag },
          authorized: true,
          readBody: async () => ({}),
        },
        h.deps,
      );
      assert.equal(dl304.statusCode, 304);

      // 5. attach 直转给员工 & 协作群（含 .pptx 自动抽取文本）
      const attachBot = await handleOfficeRoutes(
        {
          method: "POST",
          pathname: `/office/local-folders/${fid}/attach`,
          searchParams: new URLSearchParams(),
          authorized: true,
          readBody: async () => ({ relativePath: "review.pptx", targetScope: "taskbot", botId: "bot-1" }),
        },
        h.deps,
      );
      assert.equal(attachBot.statusCode, 201);
      const att = attachBot.body.attachment as Record<string, unknown>;
      assert.match(String(att.id), /^att_[0-9a-f]{32}$/);
      assert.match(String(att.url), /^\/taskbots\/bot-1\/chat\/attachments\/att_/);
      assert.ok(String(att.extractedTextAbsolutePath ?? "").endsWith(".extracted.txt"));

      const attachGrp = await handleOfficeRoutes(
        {
          method: "POST",
          pathname: `/office/local-folders/${fid}/attach`,
          searchParams: new URLSearchParams(),
          authorized: true,
          readBody: async () => ({ relativePath: "sales.csv", targetScope: "botgroup", groupId: "grp-1" }),
        },
        h.deps,
      );
      assert.equal(attachGrp.statusCode, 201);
      assert.match(String((attachGrp.body.attachment as Record<string, unknown>).url), /^\/botgroups\/grp-1\/attachments\/att_/);

      // 6. 个人成果库全程严格 0 污染
      const listed = await h.deliverablesIndex.listDeliverables({});
      assert.equal(listed.total, 0);
      assert.equal(listed.items.length, 0);
    } finally {
      await h.cleanup();
    }
  });

  it("P0-1 防穿透：阻断直访 .env / .config/gcloud / ~$ 临时文件及祖先目录穿透读 Gateway 凭据", async () => {
    const h = await createLocalFoldersHarness();
    try {
      // 在业务目录内放置隐藏点文件与 Office 锁文件
      await fs.writeFile(path.join(h.docsDir, ".env"), "SECRET=123\n");
      await fs.mkdir(path.join(h.docsDir, ".config", "gcloud"), { recursive: true });
      await fs.writeFile(path.join(h.docsDir, ".config", "gcloud", "a.json"), "{\"token\":\"x\"}");
      await fs.writeFile(path.join(h.docsDir, "~$draft.docx"), "lock");

      // 在 gatewayDataDir 下放置模拟凭据密钥文件
      await fs.mkdir(path.join(h.dataDir, "office"), { recursive: true });
      await fs.writeFile(path.join(h.dataDir, "office", "credentials.key"), "master-key-bytes");

      const addBiz = await handleOfficeRoutes(
        {
          method: "POST",
          pathname: "/office/local-folders",
          searchParams: new URLSearchParams(),
          authorized: true,
          readBody: async () => ({ path: h.docsDir, alias: "业务目录" }),
        },
        h.deps,
      );
      assert.equal(addBiz.statusCode, 201);
      const bizId = String((addBiz.body.folder as Record<string, unknown>).folderId);

      // 1. 直访 .env / .config/gcloud/a.json / ~$draft.docx 一律 403 LOCAL_PATH_FORBIDDEN
      for (const secretRel of [".env", ".config/gcloud/a.json", "~$draft.docx"]) {
        const dl = await handleOfficeRoutes(
          {
            method: "GET",
            pathname: `/office/local-folders/${bizId}/download`,
            searchParams: new URLSearchParams({ path: secretRel }),
            authorized: true,
            readBody: async () => ({}),
          },
          h.deps,
        );
        assert.equal(dl.statusCode, 403, `直访 ${secretRel} 必须返回 403`);
        assert.equal(dl.body.errorCode, "LOCAL_PATH_FORBIDDEN");
      }

      // 2. 绑定 gatewayDataDir 的祖先目录（baseDir），直访 gateway-data/office/credentials.key 必须 403
      const addParent = await handleOfficeRoutes(
        {
          method: "POST",
          pathname: "/office/local-folders",
          searchParams: new URLSearchParams(),
          authorized: true,
          readBody: async () => ({ path: h.baseDir, alias: "上级目录" }),
        },
        h.deps,
      );
      assert.equal(addParent.statusCode, 201);
      const parentId = String((addParent.body.folder as Record<string, unknown>).folderId);

      const credDl = await handleOfficeRoutes(
        {
          method: "GET",
          pathname: `/office/local-folders/${parentId}/download`,
          searchParams: new URLSearchParams({ path: "gateway-data/office/credentials.key" }),
          authorized: true,
          readBody: async () => ({}),
        },
        h.deps,
      );
      assert.equal(credDl.statusCode, 403);
      assert.equal(credDl.body.errorCode, "LOCAL_FOLDER_FORBIDDEN");

      // 3. 列目录与 BFS 快搜均不得暴露 gateway-data 目录或其中凭据文件
      const parentList = await handleOfficeRoutes(
        {
          method: "GET",
          pathname: `/office/local-folders/${parentId}/entries`,
          searchParams: new URLSearchParams(),
          authorized: true,
          readBody: async () => ({}),
        },
        h.deps,
      );
      assert.equal(parentList.statusCode, 200);
      const entryNames = (parentList.body.entries as Array<{ name: string }>).map((e) => e.name);
      assert.ok(!entryNames.includes("gateway-data"), "列表不得透出 Gateway 数据目录");

      const parentSearch = await handleOfficeRoutes(
        {
          method: "GET",
          pathname: `/office/local-folders/${parentId}/search`,
          searchParams: new URLSearchParams({ q: "credentials" }),
          authorized: true,
          readBody: async () => ({}),
        },
        h.deps,
      );
      assert.equal(parentSearch.statusCode, 200);
      assert.equal((parentSearch.body.items as unknown[]).length, 0, "BFS 快搜不得穿透进 Gateway 数据目录");
    } finally {
      await h.cleanup();
    }
  });

  it("ARCH-25b-1: GET /office/local-folders/browse 默认落点优先 homedir 且返回洁净结构", async () => {
    const h = await createLocalFoldersHarness();
    try {
      // 1. 真实 HTTP 路由冒烟：无论宿主 HOME 是否为内部隔离目录，均返回 200 且零内部路径泄露
      const resp = await handleOfficeRoutes(
        {
          method: "GET",
          pathname: "/office/local-folders/browse",
          searchParams: new URLSearchParams(),
          authorized: true,
          readBody: async () => ({}),
        },
        h.deps,
      );
      assert.equal(resp.statusCode, 200);
      assert.equal(resp.body.ok, true);
      assert.equal(typeof resp.body.currentFileCount, "number");
      assert.ok(!String(resp.body.currentPath ?? "").includes("antigravity-profiles"));

      // 2. 洁净主目录场景：常用位置按 主目录→桌面→文档 排序，默认落点优先落入「文档」
      const mockHome = path.join(h.baseDir, "clean-home");
      await Promise.all([
        fs.mkdir(path.join(mockHome, "Desktop"), { recursive: true }),
        fs.mkdir(path.join(mockHome, "Documents", "2026Q4"), { recursive: true }),
      ]);
      const realHome = await fs.realpath(mockHome);
      const realDocs = path.join(realHome, "Documents");
      const res = await browseOfficeLocalFolders(
        h.deps.localFoldersStore,
        {},
        { homeDir: mockHome, allowedTestRoot: h.baseDir },
      );
      assert.equal(res.currentPath, realDocs, "存在 Documents 时默认起始目录应优先落入文档");
      assert.equal(res.currentName, "文档");
      assert.deepEqual(
        res.shortcuts.slice(0, 3).map((s) => s.label),
        ["主目录", "桌面", "文档"],
      );
      assert.deepEqual(res.breadcrumbs, [{ name: "文档", path: realDocs }]);

      // 下钻子目录时面包屑自动锚定至最具体 shortcut（文档 -> 2026Q4）
      const q4Path = path.join(realHome, "Documents", "2026Q4");
      const subRes = await browseOfficeLocalFolders(
        h.deps.localFoldersStore,
        { path: q4Path },
        { homeDir: mockHome, allowedTestRoot: h.baseDir },
      );
      assert.deepEqual(subRes.breadcrumbs, [
        { name: "文档", path: path.join(realHome, "Documents") },
        { name: "2026Q4", path: q4Path },
      ]);
    } finally {
      await h.cleanup();
    }
  });

  it("ARCH-25b-2: 内部路径、Gateway 数据目录与 /tmp 路径在 shortcuts 与浏览结果中 0 露出", async () => {
    const h = await createLocalFoldersHarness();
    try {
      const fakeBotgroupDir = path.join(h.baseDir, "botgroups", "g1");
      const fakeRcodexDir = path.join(h.baseDir, ".rcodex");
      await Promise.all([
        fs.mkdir(fakeBotgroupDir, { recursive: true }),
        fs.mkdir(fakeRcodexDir, { recursive: true }),
      ]);
      const storeWithNoise = new OfficeLocalFoldersStore(h.dataDir, {
        allowedFilesystemRoots: [h.dataDir, h.docsDir, fakeBotgroupDir, fakeRcodexDir, os.tmpdir()],
        probeTimeoutMs: 500,
      });

      const res = await browseOfficeLocalFolders(storeWithNoise, {});
      for (const sc of res.shortcuts) {
        assert.ok(!sc.path.startsWith(h.dataDir), `shortcuts 不得暴露 gatewayDataDir: ${sc.path}`);
        assert.ok(!sc.path.startsWith(os.tmpdir()), `shortcuts 不得暴露 tmpdir: ${sc.path}`);
        assert.ok(!sc.path.includes("botgroups"), `shortcuts 不得暴露 botgroups: ${sc.path}`);
        assert.ok(!sc.path.includes(".rcodex"), `shortcuts 不得暴露 .rcodex: ${sc.path}`);
      }
    } finally {
      await h.cleanup();
    }
  });

  it("ARCH-25b-3: 默认彻底过滤 . 隐藏目录、研发构建噪音目录与符号链接目录", async () => {
    const h = await createLocalFoldersHarness();
    try {
      const mockHome = path.join(h.baseDir, "mock-home");
      await Promise.all([
        fs.mkdir(path.join(mockHome, "项目资料"), { recursive: true }),
        fs.mkdir(path.join(mockHome, "财务报表"), { recursive: true }),
        fs.mkdir(path.join(mockHome, ".gemini"), { recursive: true }),
        fs.mkdir(path.join(mockHome, ".rcodex"), { recursive: true }),
        fs.mkdir(path.join(mockHome, "node_modules"), { recursive: true }),
        fs.mkdir(path.join(mockHome, "dist"), { recursive: true }),
        fs.mkdir(path.join(mockHome, "__pycache__"), { recursive: true }),
      ]);
      await fs.symlink(h.outsideDir, path.join(mockHome, "link-outside"));

      const res = await browseOfficeLocalFolders(
        h.deps.localFoldersStore,
        { path: mockHome },
        { homeDir: mockHome, allowedTestRoot: h.baseDir },
      );
      const names = res.directories.map((d) => d.name);
      assert.deepEqual(names, ["财务报表", "项目资料"]);
      assert.equal(res.total, 2);
    } finally {
      await h.cleanup();
    }
  });

  it("ARCH-25b-4: alreadyBound / currentAlreadyBound / boundAlias 准确标记防重复添加", async () => {
    const h = await createLocalFoldersHarness();
    try {
      const mockHome = path.join(h.baseDir, "mock-home");
      const boundSub = path.join(mockHome, "合同库");
      const freeSub = path.join(mockHome, "周报库");
      await Promise.all([
        fs.mkdir(boundSub, { recursive: true }),
        fs.mkdir(freeSub, { recursive: true }),
      ]);

      const added = await h.deps.localFoldersStore.addFolder({ path: boundSub, alias: "法务合同" });

      const parentRes = await browseOfficeLocalFolders(
        h.deps.localFoldersStore,
        { path: mockHome },
        { homeDir: mockHome, allowedTestRoot: h.baseDir },
      );
      const boundItem = parentRes.directories.find((d) => d.name === "合同库");
      const freeItem = parentRes.directories.find((d) => d.name === "周报库");
      assert.ok(boundItem);
      assert.equal(boundItem.alreadyBound, true);
      assert.equal(boundItem.boundFolderId, added.folder.folderId);
      assert.equal(boundItem.boundAlias, "法务合同");
      assert.equal(boundItem.canBind, false);
      assert.ok(freeItem);
      assert.equal(freeItem.alreadyBound, false);
      assert.equal(freeItem.canBind, true);

      // 进入已绑定目录本身时，currentAlreadyBound=true 且 canBindCurrent=false
      const selfRes = await browseOfficeLocalFolders(
        h.deps.localFoldersStore,
        { path: boundSub },
        { homeDir: mockHome, allowedTestRoot: h.baseDir },
      );
      assert.equal(selfRes.currentAlreadyBound, true);
      assert.equal(selfRes.currentBoundAlias, "法务合同");
      assert.equal(selfRes.canBindCurrent, false);
      assert.match(String(selfRes.bindDisabledReason ?? ""), /法务合同/);
    } finally {
      await h.cleanup();
    }
  });

  it("ARCH-25b-5: 中转挂载容器允许 200 浏览下钻但 canBindCurrent=false 并附纯中文提示", async () => {
    const h = await createLocalFoldersHarness();
    try {
      const mountRoot = path.join(h.baseDir, "mock-mnt");
      const nasShare = path.join(mountRoot, "团队共享盘");
      await fs.mkdir(nasShare, { recursive: true });

      const res = await browseOfficeLocalFolders(
        h.deps.localFoldersStore,
        { path: mountRoot },
        { homeDir: h.docsDir, mountContainers: [mountRoot], allowedTestRoot: h.baseDir },
      );
      assert.equal(res.canBindCurrent, false);
      assert.match(String(res.bindDisabledReason ?? ""), /下级/);
      assert.equal(res.directories.length, 1);
      assert.equal(res.directories[0]!.name, "团队共享盘");
      assert.equal(res.directories[0]!.canBind, true);
    } finally {
      await h.cleanup();
    }
  });

  it("ARCH-25b-6: 同一次 opendir 顺手统计 currentFileCount（排除隐藏/锁/噪音/软链且不受 q 影响）", async () => {
    const h = await createLocalFoldersHarness();
    try {
      const mockHome = path.join(h.baseDir, "mock-home");
      await fs.mkdir(mockHome, { recursive: true });
      await Promise.all([
        fs.mkdir(path.join(mockHome, "子目录A"), { recursive: true }),
        fs.mkdir(path.join(mockHome, "子目录B"), { recursive: true }),
        fs.writeFile(path.join(mockHome, "预算.xlsx"), "1"),
        fs.writeFile(path.join(mockHome, "会议纪要.docx"), "2"),
        fs.writeFile(path.join(mockHome, "报价.pdf"), "3"),
        fs.writeFile(path.join(mockHome, ".env"), "secret"),
        fs.writeFile(path.join(mockHome, "~$预算.xlsx"), "lock"),
        fs.writeFile(path.join(mockHome, "Thumbs.db"), "noise"),
      ]);
      await fs.symlink(path.join(mockHome, "预算.xlsx"), path.join(mockHome, "link.xlsx"));

      const res = await browseOfficeLocalFolders(
        h.deps.localFoldersStore,
        { path: mockHome, q: "目录A" },
        { homeDir: mockHome, allowedTestRoot: h.baseDir },
      );
      assert.equal(res.directories.length, 1);
      assert.equal(res.directories[0]!.name, "子目录A");
      assert.equal(res.currentFileCount, 3, "应精确计入 3 个可浏览普通文件并排除隐藏/锁/噪音/软链");
    } finally {
      await h.cleanup();
    }
  });

  it("ARCH-25b-7: 非法路径、文件、软链与系统黑名单路径返回纯中文友好报错且零路径泄露", async () => {
    const h = await createLocalFoldersHarness();
    try {
      const sampleFile = path.join(h.docsDir, "notes.txt");
      await fs.writeFile(sampleFile, "hello");
      const symDir = path.join(h.docsDir, "sym-dir");
      await fs.symlink(h.outsideDir, symDir);

      const cases: Array<{ path: string; status: number; code: string }> = [
        { path: "relative/folder", status: 400, code: "LOCAL_FOLDER_INVALID_PATH" },
        { path: "/path/that/does/not/exist-rcodex-25b", status: 404, code: "LOCAL_FOLDER_UNAVAILABLE" },
        { path: sampleFile, status: 400, code: "LOCAL_FOLDER_NOT_DIRECTORY" },
        { path: symDir, status: 403, code: "LOCAL_SYMLINK_FORBIDDEN" },
        { path: "/etc", status: 403, code: "LOCAL_FOLDER_FORBIDDEN" },
        { path: h.dataDir, status: 403, code: "LOCAL_FOLDER_FORBIDDEN" },
        { path: os.tmpdir(), status: 403, code: "LOCAL_FOLDER_FORBIDDEN" },
      ];

      for (const c of cases) {
        const resp = await handleOfficeRoutes(
          {
            method: "GET",
            pathname: "/office/local-folders/browse",
            searchParams: new URLSearchParams({ path: c.path }),
            authorized: true,
            readBody: async () => ({}),
          },
          h.deps,
        );
        assert.equal(resp.statusCode, c.status, `路径 ${c.path} 状态码应为 ${c.status}`);
        assert.equal(resp.body.errorCode, c.code, `路径 ${c.path} 错误码应为 ${c.code}`);
        const msg = String(resp.body.userMessage ?? "");
        assert.ok(msg.length > 0 && !msg.includes(h.dataDir) && !msg.includes("/etc"), `报错应为纯中文且零路径泄露: ${msg}`);
      }
    } finally {
      await h.cleanup();
    }
  });

  it("ARCH-25b-8: HOME 指向内部隔离路径时自动回退至系统真实家目录并优先落入文档→桌面→主目录", async () => {
    const h = await createLocalFoldersHarness();
    try {
      const isolatedHome = path.join(h.baseDir, "antigravity-profiles", "acct-test");
      const realUserHome = path.join(h.baseDir, "real-user-home");
      await Promise.all([
        fs.mkdir(isolatedHome, { recursive: true }),
        fs.mkdir(path.join(realUserHome, "Desktop"), { recursive: true }),
        fs.mkdir(path.join(realUserHome, "Documents"), { recursive: true }),
        fs.mkdir(path.join(realUserHome, "Downloads"), { recursive: true }),
      ]);
      const realHomeCanon = await fs.realpath(realUserHome);

      // 1. 主家目录命中内部路径时自动回退 fallbackHomeDir（生产为 os.userInfo().homedir），默认落入「文档」
      const res = await browseOfficeLocalFolders(
        h.deps.localFoldersStore,
        {},
        { homeDir: isolatedHome, fallbackHomeDir: realUserHome, allowedTestRoot: h.baseDir },
      );
      assert.deepEqual(
        res.shortcuts.slice(0, 4).map((s) => s.label),
        ["主目录", "桌面", "文档", "下载"],
      );
      assert.equal(res.currentPath, path.join(realHomeCanon, "Documents"));
      assert.equal(res.currentName, "文档");

      // 2. 无 Documents 时自动降级落入「桌面」；均无时落入「主目录」
      await fs.rm(path.join(realUserHome, "Documents"), { recursive: true, force: true });
      const resDesktop = await browseOfficeLocalFolders(
        h.deps.localFoldersStore,
        {},
        { homeDir: isolatedHome, fallbackHomeDir: realUserHome, allowedTestRoot: h.baseDir },
      );
      assert.equal(resDesktop.currentPath, path.join(realHomeCanon, "Desktop"));
      assert.equal(resDesktop.currentName, "桌面");

      await fs.rm(path.join(realUserHome, "Desktop"), { recursive: true, force: true });
      const resHome = await browseOfficeLocalFolders(
        h.deps.localFoldersStore,
        {},
        { homeDir: isolatedHome, fallbackHomeDir: realUserHome, allowedTestRoot: h.baseDir },
      );
      assert.equal(resHome.currentPath, realHomeCanon);
      assert.equal(resHome.currentName, "主目录");
    } finally {
      await h.cleanup();
    }
  });
});
