import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { handleBotGroupCuratedFilesRoute } from "./botgroup/botgroup-curated-files.js";
import { BotGroupService } from "./botgroup/botgroup-service.js";
import { BotGroupStore } from "./botgroup/botgroup-store.js";
import { DeliverablesIndex } from "./office/deliverables-index.js";
import type { TaskBotSessionManager } from "./taskbot-service.js";
import { TaskBotStore } from "./taskbot-store.js";
import { UPLOAD_TEMP_PREFIX } from "./workspace-file.js";

function createNoSessionManager(): TaskBotSessionManager {
  return {
    async startSession() {
      throw new Error("should not start session");
    },
    getSessionById: () => undefined,
    async waitForSessionTerminal() {
      throw new Error("should not wait session");
    },
    async interruptSession() {
      return undefined;
    },
    async continueSession() {
      return undefined;
    },
    async getSessionEvents() {
      return [];
    },
    onSessionEvent: () => () => {},
  };
}

async function createCuratedHarness(
  t: test.TestContext,
  options: { withDeliverablesIndex?: boolean } = {},
): Promise<{
  baseUrl: string;
  root: string;
  service: BotGroupService;
  store: BotGroupStore;
  deliverablesIndex?: DeliverablesIndex;
  allowedRoot: string;
  outsideRoot: string;
}> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-curated-files-"));
  const allowedRoot = path.join(root, "allowed-repos");
  const outsideRoot = path.join(root, "outside");
  await fs.mkdir(allowedRoot, { recursive: true });
  await fs.mkdir(outsideRoot, { recursive: true });

  const taskBotStore = new TaskBotStore(root);
  await taskBotStore.ensureRoot();
  await taskBotStore.createBot({
    id: "ui-expert",
    name: "UI 视觉专家",
    provider: "codex",
    model: "gpt-5.4",
    permissionMode: "auto",
  });

  const store = new BotGroupStore(root);
  await store.ensureRoot();
  const service = new BotGroupService({
    store,
    taskBotStore,
    sessions: createNoSessionManager(),
    providers: {
      listProviders: () => [],
      getProvider: () => undefined,
      resolveRuntime: () => ({ provider: "codex", model: "gpt-5.4" }),
    } as never,
    validateWorkspacePath: () => {},
  });

  await store.createGroup({
    id: "design-group",
    name: "产品设计群",
    members: [{ botId: "ui-expert", role: "lead" }],
  });

  const deliverablesIndex = options.withDeliverablesIndex === false ? undefined : new DeliverablesIndex(root);

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const authorized = req.headers.authorization === "Bearer ok-token";
    const handled = await handleBotGroupCuratedFilesRoute({
      method: req.method ?? "GET",
      pathname: url.pathname,
      searchParams: url.searchParams,
      authorized,
      req,
      res,
      service,
      deliverablesIndex,
      allowedFilesystemRoots: [allowedRoot],
    });
    if (!handled) {
      res.statusCode = 404;
      res.end(JSON.stringify({ ok: false, error: "not_found" }));
    }
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const baseUrl = `http://127.0.0.1:${address.port}`;

  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await fs.rm(root, { recursive: true, force: true });
  });

  return { baseUrl, root, service, store, deliverablesIndex, allowedRoot, outsideRoot };
}

test("curated-files: 三源聚合、去重、降噪、分类计数、游标分页与零路径泄露", async (t) => {
  const { baseUrl, root, store, deliverablesIndex, outsideRoot } = await createCuratedHarness(t);
  assert.ok(deliverablesIndex);

  const delivDir = store.workspaceDir("design-group");
  const attDir = store.attachmentsDir("design-group");
  await fs.mkdir(path.join(delivDir, "slides"), { recursive: true });
  await fs.mkdir(path.join(delivDir, "node_modules", "pkg"), { recursive: true });
  await fs.mkdir(path.join(delivDir, ".git"), { recursive: true });
  await fs.mkdir(attDir, { recursive: true });

  // 正常交付文件
  await fs.writeFile(path.join(delivDir, "hero.png"), Buffer.from("png-bytes-1234"));
  await fs.writeFile(path.join(delivDir, "slides", "pitch.pptx"), Buffer.from("pptx-bytes"));
  await fs.writeFile(path.join(delivDir, "legacy.ppt"), Buffer.from("ppt-bytes"));
  await fs.writeFile(path.join(delivDir, "prototype.html"), "<html><body>demo</body></html>");
  await fs.writeFile(path.join(delivDir, "metrics.xlsx"), Buffer.from("xlsx-bytes"));
  await fs.writeFile(path.join(delivDir, "spec.md"), "# 规格文档");
  await fs.writeFile(path.join(delivDir, "bundle.zip"), Buffer.from("zip-bytes"));

  // 噪声与敏感文件（均应被过滤）
  await fs.writeFile(path.join(delivDir, "index.ts"), "export const x = 1;");
  await fs.writeFile(path.join(delivDir, "package-lock.json"), "{}");
  await fs.writeFile(path.join(delivDir, ".env"), "SECRET=123");
  await fs.writeFile(path.join(delivDir, `${UPLOAD_TEMP_PREFIX}tmp.png`), Buffer.from("tmp"));
  await fs.writeFile(path.join(delivDir, "node_modules", "pkg", "ignored.png"), Buffer.from("ignored"));
  await fs.writeFile(path.join(delivDir, ".git", "HEAD"), "ref: refs/heads/main");

  // 软链文件（应被跳过）
  const outsideFile = path.join(outsideRoot, "secret.png");
  await fs.writeFile(outsideFile, Buffer.from("outside-secret"));
  await fs.symlink(outsideFile, path.join(delivDir, "linked.png"));

  // 附件目录：1 个与 deliverables 同名同大小且 mtime 接近的副本（应去重合并），1 个独立附件，1 个隐藏 meta
  await fs.writeFile(path.join(attDir, "att_1234567890abcdef-hero.png"), Buffer.from("png-bytes-1234"));
  await fs.writeFile(path.join(attDir, "att_abcdef1234567890-chat-shot.webp"), Buffer.from("webp-bytes-unique"));
  await fs.writeFile(path.join(attDir, "att_abcdef1234567890-chat-shot.webp.meta.json"), "{}");

  // 成果库记录：
  // 1) 精确绑定 deliverables/slides/pitch.pptx
  await fs.mkdir(deliverablesIndex.filesDir, { recursive: true });
  const storedPpt = path.join(deliverablesIndex.filesDir, "stored-pitch.pptx");
  await fs.writeFile(storedPpt, Buffer.from("pptx-bytes"));
  const pptArtifact = await deliverablesIndex.registerArtifact({
    displayTitle: "融资演示稿",
    fileName: "pitch.pptx",
    storageFilePath: storedPpt,
    sourceSessionId: "botgroup:design-group",
    sourceGroupId: "design-group",
    sourceScope: "deliverables",
    sourceRelativePath: "slides/pitch.pptx",
    sourceBotName: "UI 视觉专家",
    originLabel: "UI 视觉专家",
  });

  // 2) 历史无 sourceRelativePath 兜底匹配 deliverables/metrics.xlsx
  const storedSheet = path.join(deliverablesIndex.filesDir, "stored-metrics.xlsx");
  await fs.writeFile(storedSheet, Buffer.from("xlsx-bytes"));
  const sheetArtifact = await deliverablesIndex.registerArtifact({
    displayTitle: "指标表",
    fileName: "metrics.xlsx",
    storageFilePath: storedSheet,
    sourceSessionId: "botgroup:design-group",
    sourceGroupId: "design-group",
    sourceBotName: "数据分析师",
  });

  // 3) 独立纯成果库条目（磁盘无对应文件）
  const storedReport = path.join(deliverablesIndex.filesDir, "stored-report.pdf");
  await fs.writeFile(storedReport, Buffer.from("pdf-bytes"));
  const pdfArtifact = await deliverablesIndex.registerArtifact({
    displayTitle: "季度总结报告",
    fileName: "quarterly-report.pdf",
    storageFilePath: storedReport,
    sourceSessionId: "botgroup:design-group",
    sourceGroupId: "design-group",
    sourceBotName: "PM 助手",
  });

  // 未鉴权返回 401
  const unauthRes = await fetch(`${baseUrl}/botgroups/design-group/curated-files`);
  assert.equal(unauthRes.status, 401);

  // /api/botgroups/... 前缀兼容 + 全量聚合断言
  const res = await fetch(`${baseUrl}/api/botgroups/design-group/curated-files`, {
    headers: { Authorization: "Bearer ok-token" },
  });
  assert.equal(res.status, 200);
  const rawText = await res.text();
  // 绝对不能泄露宿主机物理路径
  assert.equal(rawText.includes(root), false);
  const data = JSON.parse(rawText);
  assert.equal(data.ok, true);
  assert.equal(data.groupId, "design-group");
  assert.equal(data.truncated, false);

  // 预期 9 个有效去重条目：
  // hero.png(去重合并后1条), chat-shot.webp, pitch.pptx(合并artifact), legacy.ppt,
  // prototype.html, metrics.xlsx(兜底合并artifact), spec.md, bundle.zip, quarterly-report.pdf(纯成果库)
  assert.equal(data.total, 9);
  assert.deepEqual(data.sourceCounts, { all: 9, deliverables: 8, attachments: 1 });
  const deliveries = await fetch(`${baseUrl}/api/botgroups/design-group/curated-files?source=deliverables`, {
    headers: { Authorization: "Bearer ok-token" },
  });
  const filtered = await deliveries.json();
  assert.equal(filtered.total, 8);
  assert.deepEqual(filtered.sourceCounts, data.sourceCounts);
  assert.deepEqual(filtered.items, data.items.filter((item: any) => item.source !== "attachments"));
  assert.deepEqual(data.counts, {
    all: 9,
    image: 2,
    ppt: 2,
    doc: 2,
    sheet: 1,
    web: 1,
    other: 1,
  });

  const byName = new Map<string, any>(data.items.map((item: any) => [item.fileName, item]));
  assert.equal(byName.has("index.ts"), false);
  assert.equal(byName.has("package-lock.json"), false);
  assert.equal(byName.has(".env"), false);
  assert.equal(byName.has("linked.png"), false);
  assert.equal(byName.has("ignored.png"), false);

  // 精确绑定与能力裁定
  const pitchItem = byName.get("pitch.pptx");
  assert.equal(pitchItem.artifactId, pptArtifact.artifactId);
  assert.equal(pitchItem.ownerName, "UI 视觉专家");
  assert.equal(pitchItem.previewable, true);
  assert.equal(pitchItem.canPrecisionEdit, true);

  const legacyPpt = byName.get("legacy.ppt");
  assert.equal(legacyPpt.previewable, true);
  assert.equal(legacyPpt.canPrecisionEdit, false);

  const metricsItem = byName.get("metrics.xlsx");
  assert.equal(metricsItem.artifactId, sheetArtifact.artifactId);
  assert.equal(metricsItem.ownerName, "数据分析师");

  const pdfItem = byName.get("quarterly-report.pdf");
  assert.equal(pdfItem.source, "office_deliverable");
  assert.equal(pdfItem.artifactId, pdfArtifact.artifactId);

  const zipItem = byName.get("bundle.zip");
  assert.equal(zipItem.category, "other");
  assert.equal(zipItem.previewable, false);

  // category 过滤时 counts 仍保持全集稳定
  const pptRes = await fetch(`${baseUrl}/botgroups/design-group/curated-files?category=ppt`, {
    headers: { Authorization: "Bearer ok-token" },
  });
  assert.equal(pptRes.status, 200);
  const pptData = await pptRes.json();
  assert.equal(pptData.total, 2);
  assert.equal(pptData.counts.all, 9);
  assert.equal(pptData.counts.image, 2);

  // q 搜索过滤（按 ownerName）
  const qRes = await fetch(
    `${baseUrl}/botgroups/design-group/curated-files?q=${encodeURIComponent("视觉专家")}`,
    { headers: { Authorization: "Bearer ok-token" } },
  );
  assert.equal(qRes.status, 200);
  const qData = await qRes.json();
  assert.equal(qData.total, 1);
  assert.equal(qData.items[0].fileName, "pitch.pptx");
  assert.equal(qData.counts.all, 1);
  assert.equal(qData.counts.ppt, 1);

  // 稳定游标分页（limit=3 翻完 9 条，无重复无遗漏）
  const seenIds = new Set<string>();
  let cursor: string | null = null;
  let pages = 0;
  do {
    const qs = new URLSearchParams({ limit: "3" });
    if (cursor) qs.set("cursor", cursor);
    const pageRes = await fetch(`${baseUrl}/botgroups/design-group/curated-files?${qs.toString()}`, {
      headers: { Authorization: "Bearer ok-token" },
    });
    assert.equal(pageRes.status, 200);
    const pageData = await pageRes.json();
    for (const item of pageData.items) {
      assert.equal(seenIds.has(item.id), false, `duplicate item id across pages: ${item.id}`);
      seenIds.add(item.id);
    }
    cursor = pageData.nextCursor;
    pages += 1;
  } while (cursor);
  assert.equal(pages, 3);
  assert.equal(seenIds.size, 9);

  // 非法 category 与非法 cursor 返回 400
  const badCatRes = await fetch(`${baseUrl}/botgroups/design-group/curated-files?category=video`, {
    headers: { Authorization: "Bearer ok-token" },
  });
  assert.equal(badCatRes.status, 400);
  assert.equal((await badCatRes.json()).error, "botgroup_invalid_category");

  const badCursorRes = await fetch(`${baseUrl}/botgroups/design-group/curated-files?cursor=not-valid-base64`, {
    headers: { Authorization: "Bearer ok-token" },
  });
  assert.equal(badCursorRes.status, 400);
  assert.equal((await badCursorRes.json()).error, "botgroup_invalid_cursor");
});

test("curated-files: 来源分面、搜索与分类组合、同时间戳按来源翻页", async (t) => {
  const { baseUrl, store } = await createCuratedHarness(t);
  const url = `${baseUrl}/botgroups/design-group/curated-files`;
  const headers = { Authorization: "Bearer ok-token" };
  const read = async (params: Record<string, string>) => {
    const res = await fetch(`${url}?${new URLSearchParams(params)}`, { headers });
    assert.equal(res.status, 200);
    return res.json();
  };
  const stamp = new Date("2026-01-01T00:00:00Z");
  for (const source of ["deliverables", "attachments"] as const) {
    const dir = source === "attachments" ? store.attachmentsDir("design-group") : store.workspaceDir("design-group");
    await fs.mkdir(dir, { recursive: true });
    for (const name of ["shared.png", "demo.png", "demo.zip", "extra.md"]) {
      const file = path.join(dir, name === "shared.png" ? name : `${source}-${name}`);
      await fs.writeFile(file, name);
      await fs.utimes(file, stamp, stamp);
    }
  }
  const all = await read({});
  assert.deepEqual(all.sourceCounts, { all: 7, deliverables: 4, attachments: 3 });
  for (const source of ["", "  ", "all"]) assert.deepEqual(await read({ source }), all);

  for (const source of ["all", "deliverables", "attachments"]) {
    const expected = all.items.filter((item: any) => source === "all" || item.source === source)
      .map((item: any) => item.id).sort();
    let cursor = "";
    for (const [index, id] of expected.entries()) {
      const page = await read({ source, limit: "1", cursor });
      assert.deepEqual(page.sourceCounts, all.sourceCounts);
      assert.equal(page.total, expected.length);
      assert.equal(page.counts.all, page.sourceCounts[source]);
      assert.deepEqual(page.items.map((item: any) => item.id), [id]);
      cursor = page.nextCursor;
      assert.equal(Boolean(cursor), index < expected.length - 1);
    }
  }

  const combo = await read({ source: " Attachments ", category: "other", q: "demo" });
  assert.deepEqual(combo.sourceCounts, { all: 4, deliverables: 2, attachments: 2 });
  assert.deepEqual(combo.counts, { all: 2, image: 1, ppt: 0, doc: 0, sheet: 0, web: 0, other: 1 });
  assert.equal(combo.total, 1);
  assert.equal(combo.items[0].fileName, "attachments-demo.zip");

  const bad = await fetch(`${url}?source=office_deliverable`, { headers });
  assert.equal(bad.status, 400);
  assert.deepEqual(await bad.json(), {
    ok: false, error: "botgroup_invalid_source", message: "文件来源仅支持 all、deliverables 或 attachments",
  });
});

test("ensure-deliverable: 免中转入库幂等复用、并发单飞、超限 413 与路径/软链安全拦截", async (t) => {
  const { baseUrl, store, deliverablesIndex, outsideRoot } = await createCuratedHarness(t);
  assert.ok(deliverablesIndex);

  const delivDir = store.workspaceDir("design-group");
  await fs.mkdir(delivDir, { recursive: true });
  await fs.writeFile(path.join(delivDir, "poster.png"), Buffer.from("png-poster-payload"));
  await fs.writeFile(path.join(delivDir, "archive.zip"), Buffer.from("zip-not-supported"));
  await fs.writeFile(path.join(delivDir, ".env"), "API_KEY=secret");

  // 创建 > 20 MB 的稀疏大文件（避免测试写入慢）
  const hugePath = path.join(delivDir, "huge.png");
  const fh = await fs.open(hugePath, "w");
  await fh.truncate(20 * 1024 * 1024 + 1024);
  await fh.close();

  // 创建软链：1) 指向外部文件；2) 指向目录内文件
  const outsideImg = path.join(outsideRoot, "escape.png");
  await fs.writeFile(outsideImg, Buffer.from("escape-payload"));
  await fs.symlink(outsideImg, path.join(delivDir, "symlink-outside.png"));
  await fs.symlink(path.join(delivDir, "poster.png"), path.join(delivDir, "symlink-inside.png"));

  const postEnsure = (body: unknown, prefix = "/api/botgroups") =>
    fetch(`${baseUrl}${prefix}/design-group/files/ensure-deliverable`, {
      method: "POST",
      headers: {
        Authorization: "Bearer ok-token",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });

  // 1) 并发单飞测试：同时发起 3 次入库同一文件，仅生成 1 条成果记录
  const concurrentRes = await Promise.all([
    postEnsure({ scope: "deliverables", path: "poster.png", displayTitle: "海报终稿" }),
    postEnsure({ scope: "deliverables", path: "poster.png", displayTitle: "海报终稿" }),
    postEnsure({ scope: "deliverables", path: "poster.png", displayTitle: "海报终稿" }),
  ]);
  const concurrentBodies = await Promise.all(concurrentRes.map((r) => r.json()));
  const statuses = concurrentRes.map((r) => r.status).sort();
  assert.deepEqual(statuses, [200, 200, 201]);
  const firstArtifactId = concurrentBodies[0].item.artifactId;
  for (const body of concurrentBodies) {
    assert.equal(body.ok, true);
    assert.equal(body.item.artifactId, firstArtifactId);
  }
  const latestRecords = await deliverablesIndex.listLatestByGroupId("design-group");
  assert.equal(latestRecords.length, 1);
  assert.equal(latestRecords[0]?.sourceScope, "deliverables");
  assert.equal(latestRecords[0]?.sourceRelativePath, "poster.png");

  // 2) 串行二次调用返回 200 reused: true
  const secondRes = await postEnsure({ scope: "deliverables", path: "poster.png" }, "/botgroups");
  assert.equal(secondRes.status, 200);
  const secondBody = await secondRes.json();
  assert.equal(secondBody.reused, true);
  assert.equal(secondBody.item.artifactId, firstArtifactId);

  // 3) 超过 20 MB 返回 413
  const hugeRes = await postEnsure({ scope: "deliverables", path: "huge.png" });
  assert.equal(hugeRes.status, 413);
  assert.equal((await hugeRes.json()).error, "botgroup_file_too_large");

  // 同时在 curated-files 中验证 huge.png 标记 tooLargeForPreview: true
  const curatedRes = await fetch(`${baseUrl}/botgroups/design-group/curated-files?category=image`, {
    headers: { Authorization: "Bearer ok-token" },
  });
  const curatedData = await curatedRes.json();
  const hugeCurated = curatedData.items.find((i: any) => i.fileName === "huge.png");
  assert.ok(hugeCurated);
  assert.equal(hugeCurated.tooLargeForPreview, true);
  assert.equal(hugeCurated.previewable, false);
  assert.equal(hugeCurated.canPrecisionEdit, false);

  // 4) 路径穿越拦截 403
  const escapeRes = await postEnsure({ scope: "deliverables", path: "../outside/escape.png" });
  assert.equal(escapeRes.status, 403);
  assert.equal((await escapeRes.json()).error, "botgroup_file_path_escape");

  // 5) 软链拦截 403（目录外逃逸软链 + 目录内软链）
  const symlinkOutsideRes = await postEnsure({ scope: "deliverables", path: "symlink-outside.png" });
  assert.equal(symlinkOutsideRes.status, 403);
  assert.equal((await symlinkOutsideRes.json()).error, "botgroup_symlink_not_allowed");

  const symlinkInsideRes = await postEnsure({ scope: "deliverables", path: "symlink-inside.png" });
  assert.equal(symlinkInsideRes.status, 403);
  assert.equal((await symlinkInsideRes.json()).error, "botgroup_symlink_not_allowed");

  // 6) 敏感路径拦截 403
  const envRes = await postEnsure({ scope: "deliverables", path: ".env" });
  assert.equal(envRes.status, 403);
  assert.equal((await envRes.json()).error, "botgroup_sensitive_path_forbidden");

  // 7) 不支持类型 400
  const unsupportedRes = await postEnsure({ scope: "deliverables", path: "archive.zip" });
  assert.equal(unsupportedRes.status, 400);
  assert.equal((await unsupportedRes.json()).error, "botgroup_deliverable_unsupported_type");

  // 8) 非法 scope 400
  const badScopeRes = await postEnsure({ scope: "system", path: "poster.png" });
  assert.equal(badScopeRes.status, 400);
  assert.equal((await badScopeRes.json()).error, "botgroup_invalid_file_scope");
});

test("ensure-deliverable: 未挂载 deliverablesIndex 时返回 503 deliverables_unavailable", async (t) => {
  const { baseUrl } = await createCuratedHarness(t, { withDeliverablesIndex: false });
  const res = await fetch(`${baseUrl}/botgroups/design-group/files/ensure-deliverable`, {
    method: "POST",
    headers: {
      Authorization: "Bearer ok-token",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ scope: "deliverables", path: "poster.png" }),
  });
  assert.equal(res.status, 503);
  assert.equal((await res.json()).error, "deliverables_unavailable");
});
