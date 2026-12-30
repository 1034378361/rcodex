import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { handleBotGroupHtmlPreviewRoute } from "./botgroup/botgroup-html-preview.js";
import {
  extractHtmlAssetReferences,
  HTML_PREVIEW_MAX_ASSET_BYTES,
  HTML_PREVIEW_MAX_ENTRY_BYTES,
  validatePreviewRelativePath,
} from "./botgroup/botgroup-html-preview-refs.js";
import { BotGroupService } from "./botgroup/botgroup-service.js";
import { BotGroupStore } from "./botgroup/botgroup-store.js";
import { TaskBotStore } from "./taskbot-store.js";

const REAL_SAMPLE_DIR = "/data/remote_vibecoding_app/services/gateway/data/botgroups/product-design-studio/workspace";

interface MockResponse {
  statusCode: number;
  headers: Record<string, string>;
  body: Buffer;
}

function makeMockReq(method: string, bodyObj: unknown, headers: Record<string, string> = {}) {
  const req = new EventEmitter() as EventEmitter & {
    method: string;
    headers: Record<string, string>;
  };
  req.method = method;
  req.headers = headers;
  if (bodyObj !== undefined) {
    queueMicrotask(() => {
      req.emit("data", Buffer.from(JSON.stringify(bodyObj)));
      req.emit("end");
    });
  } else {
    queueMicrotask(() => req.emit("end"));
  }
  return req as never;
}

function makeMockRes() {
  const chunks: Buffer[] = [];
  const res = {
    statusCode: 200,
    headers: {} as Record<string, string>,
    writableEnded: false,
    setHeader(k: string, v: string) {
      this.headers[k.toLowerCase()] = String(v);
    },
    getHeader(k: string) {
      return this.headers[k.toLowerCase()];
    },
    end(chunk?: string | Buffer) {
      if (chunk !== undefined) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      this.writableEnded = true;
    },
    snapshot(): MockResponse {
      return {
        statusCode: this.statusCode,
        headers: { ...this.headers },
        body: Buffer.concat(chunks),
      };
    },
  };
  return res;
}

function makeService(dataDir: string) {
  const store = new BotGroupStore(dataDir);
  const taskBotStore = new TaskBotStore(dataDir);
  const service = new BotGroupService({
    store,
    taskBotStore,
    sessions: {
      startSession: async () => { throw new Error("not used"); },
      getSessionById: () => undefined,
      waitForSessionTerminal: async () => { throw new Error("not used"); },
      listRecentSessionEvents: () => [],
      interruptSession: async () => undefined,
      onSessionEvent: () => () => undefined,
    } as never,
  });
  return { store, taskBotStore, service };
}

test("validatePreviewRelativePath 严格阻断穿越、编码穿越、反斜线、绝对路径与隐藏段", () => {
  assert.equal(validatePreviewRelativePath("./console-audit-shots/00-landing.png"), "console-audit-shots/00-landing.png");
  assert.equal(validatePreviewRelativePath("sub/a.svg?v=1#top"), "sub/a.svg");
  for (const bad of [
    "../secret.png",
    "a/../../secret.png",
    "%2e%2e/secret.png",
    "%252e%252e/secret.png",
    "a%2fb.png",
    "a\\b.png",
    "a%5cb.png",
    "/etc/passwd",
    "C:\\Windows\\win.ini",
    "https://evil.example/a.png",
    "data:image/png;base64,abc",
    ".env",
    "sub/.hidden/a.png",
    "a\0.png",
  ]) {
    assert.equal(validatePreviewRelativePath(bad), null, `应拒绝非法路径: ${bad}`);
  }
});

test("真实只读样本核验：console-deep-ui-audit-10d.html (27 PNG/17,308,984B)、readme-motion-v2/preview.html (9)、console-motion-preview.html", async (t) => {
  const hasSamples = await fs.access(path.join(REAL_SAMPLE_DIR, "console-deep-ui-audit-10d.html"))
    .then(() => true)
    .catch(() => false);
  if (!hasSamples) {
    t.skip("当前环境无只读样本目录");
    return;
  }

  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-html-preview-sample-"));
  const { store, taskBotStore, service } = makeService(dataDir);
  t.after(async () => {
    service.dispose();
    await fs.rm(dataDir, { recursive: true, force: true });
  });
  await store.ensureRoot();
  await taskBotStore.ensureRoot();
  await taskBotStore.createBot({ id: "ui-bot", name: "UI", provider: "codex" });
  const group = await store.createGroup({
    name: "样本预览群",
    workspacePath: REAL_SAMPLE_DIR,
    worktreeMode: "direct",
    members: [{ botId: "ui-bot", handle: "ui-bot", isLead: true }],
  });

  const postPreview = async (relPath: string, pathname = `/botgroups/${group.id}/files/html-preview`) => {
    const res = makeMockRes();
    const handled = await handleBotGroupHtmlPreviewRoute({
      method: "POST",
      pathname,
      authorized: true,
      authorizationHeader: "Bearer user-a",
      req: makeMockReq("POST", { scope: "workspace", path: relPath }),
      res: res as never,
      service,
      allowedFilesystemRoots: [REAL_SAMPLE_DIR],
    });
    assert.equal(handled, true);
    return res.snapshot();
  };

  // 1) console-deep-ui-audit-10d.html: 27 unique PNGs, 17,308,984 bytes
  const auditRes = await postPreview("console-deep-ui-audit-10d.html");
  assert.equal(auditRes.statusCode, 200);
  const auditJson = JSON.parse(auditRes.body.toString("utf8")) as {
    html: string;
    previewToken: string;
    expiresAt: string;
    assets: Array<{ id: string; path: string; mime: string; size: number }>;
    partial: boolean;
  };
  assert.equal(auditJson.partial, false);
  assert.equal(auditJson.assets.length, 27);
  const totalBytes = auditJson.assets.reduce((sum, a) => sum + a.size, 0);
  assert.equal(totalBytes, 17_308_984);
  for (const a of auditJson.assets) {
    assert.equal(a.mime, "image/png");
    assert.match(a.id, /^[A-Za-z0-9_-]+$/);
    assert.ok(!a.path.startsWith("./"));
  }

  // 拉取首张 PNG 并校验安全响应头
  const asset0 = auditJson.assets[0]!;
  const getRes = makeMockRes();
  await handleBotGroupHtmlPreviewRoute({
    method: "GET",
    pathname: `/api/botgroups/${group.id}/files/html-preview/assets/${asset0.id}`,
    authorized: true,
    authorizationHeader: "Bearer user-a",
    req: makeMockReq("GET", undefined, { "x-rcodex-preview-token": auditJson.previewToken }),
    res: getRes as never,
    service,
    allowedFilesystemRoots: [REAL_SAMPLE_DIR],
  });
  const imgSnap = getRes.snapshot();
  assert.equal(imgSnap.statusCode, 200);
  assert.equal(imgSnap.headers["content-type"], "image/png");
  assert.equal(imgSnap.headers["cache-control"], "private, no-store");
  assert.equal(imgSnap.headers["x-content-type-options"], "nosniff");
  assert.equal(imgSnap.headers["content-security-policy"], "sandbox; default-src 'none'");
  assert.equal(imgSnap.headers["content-disposition"], "attachment");
  assert.equal(imgSnap.body.byteLength, asset0.size);

  // 2) readme-motion-v2/preview.html: 9 unique assets
  const readmeRes = await postPreview("readme-motion-v2/preview.html", `/api/botgroups/${group.id}/files/html-preview`);
  assert.equal(readmeRes.statusCode, 200);
  const readmeJson = JSON.parse(readmeRes.body.toString("utf8")) as {
    assets: Array<{ id: string; path: string; mime: string; size: number }>;
    partial: boolean;
  };
  assert.equal(readmeJson.partial, false);
  assert.equal(readmeJson.assets.length, 9);

  // 3) console-motion-preview.html: inline interactive (0 external assets)
  const motionRes = await postPreview("console-motion-preview.html");
  assert.equal(motionRes.statusCode, 200);
  const motionJson = JSON.parse(motionRes.body.toString("utf8")) as {
    assets: unknown[];
    partial: boolean;
  };
  assert.equal(motionJson.assets.length, 0);
  assert.equal(motionJson.partial, false);
});

test("合成夹具：CSS/JS/字体、软链/穿越/伪MIME、无鉴权/错群/主体隔离、文件变更 409 与体积上限 413", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-html-preview-sec-"));
  const wsDir = path.join(dir, "ws");
  const outsideFile = path.join(dir, "secret.png");
  await fs.mkdir(path.join(wsDir, "assets"), { recursive: true });
  await fs.mkdir(path.join(wsDir, "fonts"), { recursive: true });

  const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
  const WOFF2_BYTES = Buffer.concat([Buffer.from("wOF2"), Buffer.alloc(12)]);
  await fs.writeFile(outsideFile, PNG_BYTES);
  await fs.writeFile(path.join(wsDir, "assets", "ok.png"), PNG_BYTES);
  await fs.writeFile(path.join(wsDir, "assets", "fake.png"), "<html>not a png</html>");
  await fs.symlink(outsideFile, path.join(wsDir, "assets", "link.png"));
  await fs.writeFile(path.join(wsDir, "fonts", "demo.woff2"), WOFF2_BYTES);
  await fs.writeFile(path.join(wsDir, "assets", "app.css"), `body{background:url("./ok.png");}@font-face{src:url("../fonts/demo.woff2");}`);
  await fs.writeFile(path.join(wsDir, "assets", "app.js"), `const IMG = "./assets/ok.png"; console.log(IMG);`);
  const htmlPath = path.join(wsDir, "index.html");
  await fs.writeFile(
    htmlPath,
    `<!doctype html><link rel="stylesheet" href="./assets/app.css"><script src="./assets/app.js"></script>`
      + `<img src="./assets/ok.png"><img src="./assets/fake.png"><img src="./assets/link.png">`
      + `<img src="../secret.png"><img src="./assets/missing.png">`,
  );

  const dataDir = path.join(dir, "data");
  const { store, taskBotStore, service } = makeService(dataDir);
  t.after(async () => {
    service.dispose();
    await fs.rm(dir, { recursive: true, force: true });
  });
  await store.ensureRoot();
  await taskBotStore.ensureRoot();
  await taskBotStore.createBot({ id: "ui-bot", name: "UI", provider: "codex" });
  const g1 = await store.createGroup({
    name: "G1",
    workspacePath: wsDir,
    worktreeMode: "direct",
    members: [{ botId: "ui-bot", handle: "ui-bot", isLead: true }],
  });
  const g2 = await store.createGroup({
    name: "G2",
    workspacePath: wsDir,
    worktreeMode: "direct",
    members: [{ botId: "ui-bot", handle: "ui-bot", isLead: true }],
  });

  // 1) 未登录 401
  const unauth = makeMockRes();
  await handleBotGroupHtmlPreviewRoute({
    method: "POST",
    pathname: `/botgroups/${g1.id}/files/html-preview`,
    authorized: false,
    req: makeMockReq("POST", { scope: "workspace", path: "index.html" }),
    res: unauth as never,
    service,
    allowedFilesystemRoots: [wsDir],
  });
  assert.equal(unauth.snapshot().statusCode, 401);

  // 2) attachments scope 拒绝 400
  const attRes = makeMockRes();
  await handleBotGroupHtmlPreviewRoute({
    method: "POST",
    pathname: `/botgroups/${g1.id}/files/html-preview`,
    authorized: true,
    authorizationHeader: "Bearer u1",
    req: makeMockReq("POST", { scope: "attachments", path: "index.html" }),
    res: attRes as never,
    service,
    allowedFilesystemRoots: [wsDir],
  });
  assert.equal(attRes.snapshot().statusCode, 400);

  // 3) 正常建会话：收录 ok.png + app.css + app.js（跳过 fake.png / link.png / ../secret.png / missing.png => partial=true）
  const initRes = makeMockRes();
  await handleBotGroupHtmlPreviewRoute({
    method: "POST",
    pathname: `/botgroups/${g1.id}/files/html-preview`,
    authorized: true,
    authorizationHeader: "Bearer u1",
    req: makeMockReq("POST", { scope: "workspace", path: "index.html" }),
    res: initRes as never,
    service,
    allowedFilesystemRoots: [wsDir],
  });
  const initSnap = initRes.snapshot();
  assert.equal(initSnap.statusCode, 200);
  const initJson = JSON.parse(initSnap.body.toString("utf8")) as {
    previewToken: string;
    assets: Array<{ id: string; path: string; mime: string; size: number }>;
    partial: boolean;
  };
  assert.equal(initJson.partial, true);
  assert.deepEqual(
    initJson.assets.map((a) => a.path).sort(),
    ["assets/app.css", "assets/app.js", "assets/ok.png"],
  );
  const okAsset = initJson.assets.find((a) => a.path === "assets/ok.png")!;

  // 4) 缺少预览令牌 401 / 错误令牌 410 / 跨群 403 / 跨主体 403
  const noTok = makeMockRes();
  await handleBotGroupHtmlPreviewRoute({
    method: "GET",
    pathname: `/botgroups/${g1.id}/files/html-preview/assets/${okAsset.id}`,
    authorized: true,
    authorizationHeader: "Bearer u1",
    req: makeMockReq("GET", undefined, {}),
    res: noTok as never,
    service,
    allowedFilesystemRoots: [wsDir],
  });
  assert.equal(noTok.snapshot().statusCode, 401);

  const badTok = makeMockRes();
  await handleBotGroupHtmlPreviewRoute({
    method: "GET",
    pathname: `/botgroups/${g1.id}/files/html-preview/assets/${okAsset.id}`,
    authorized: true,
    authorizationHeader: "Bearer u1",
    req: makeMockReq("GET", undefined, { "x-rcodex-preview-token": "expired-token" }),
    res: badTok as never,
    service,
    allowedFilesystemRoots: [wsDir],
  });
  assert.equal(badTok.snapshot().statusCode, 410);

  const crossGroup = makeMockRes();
  await handleBotGroupHtmlPreviewRoute({
    method: "GET",
    pathname: `/botgroups/${g2.id}/files/html-preview/assets/${okAsset.id}`,
    authorized: true,
    authorizationHeader: "Bearer u1",
    req: makeMockReq("GET", undefined, { "x-rcodex-preview-token": initJson.previewToken }),
    res: crossGroup as never,
    service,
    allowedFilesystemRoots: [wsDir],
  });
  assert.equal(crossGroup.snapshot().statusCode, 403);

  const crossSubject = makeMockRes();
  await handleBotGroupHtmlPreviewRoute({
    method: "GET",
    pathname: `/botgroups/${g1.id}/files/html-preview/assets/${okAsset.id}`,
    authorized: true,
    authorizationHeader: "Bearer u2",
    req: makeMockReq("GET", undefined, { "x-rcodex-preview-token": initJson.previewToken }),
    res: crossSubject as never,
    service,
    allowedFilesystemRoots: [wsDir],
  });
  assert.equal(crossSubject.snapshot().statusCode, 403);

  // 5) 建会话后修改资源文件 → 409 preview_version_changed
  await fs.writeFile(path.join(wsDir, "assets", "ok.png"), Buffer.concat([PNG_BYTES, Buffer.from([1, 2])]));
  const staleRes = makeMockRes();
  await handleBotGroupHtmlPreviewRoute({
    method: "GET",
    pathname: `/botgroups/${g1.id}/files/html-preview/assets/${okAsset.id}`,
    authorized: true,
    authorizationHeader: "Bearer u1",
    req: makeMockReq("GET", undefined, { "x-rcodex-preview-token": initJson.previewToken }),
    res: staleRes as never,
    service,
    allowedFilesystemRoots: [wsDir],
  });
  assert.equal(staleRes.snapshot().statusCode, 409);

  // 6) 超限整单 413（入口 > 5 MiB 与单资源 > 8 MiB）
  await fs.writeFile(path.join(wsDir, "big.html"), "a".repeat(HTML_PREVIEW_MAX_ENTRY_BYTES + 10));
  const bigHtmlRes = makeMockRes();
  await handleBotGroupHtmlPreviewRoute({
    method: "POST",
    pathname: `/botgroups/${g1.id}/files/html-preview`,
    authorized: true,
    authorizationHeader: "Bearer u1",
    req: makeMockReq("POST", { scope: "workspace", path: "big.html" }),
    res: bigHtmlRes as never,
    service,
    allowedFilesystemRoots: [wsDir],
  });
  assert.equal(bigHtmlRes.snapshot().statusCode, 413);

  await fs.writeFile(path.join(wsDir, "assets", "huge.png"), Buffer.concat([PNG_BYTES, Buffer.alloc(HTML_PREVIEW_MAX_ASSET_BYTES)]));
  await fs.writeFile(path.join(wsDir, "huge.html"), `<img src="./assets/huge.png">`);
  const hugeAssetRes = makeMockRes();
  await handleBotGroupHtmlPreviewRoute({
    method: "POST",
    pathname: `/botgroups/${g1.id}/files/html-preview`,
    authorized: true,
    authorizationHeader: "Bearer u1",
    req: makeMockReq("POST", { scope: "workspace", path: "huge.html" }),
    res: hugeAssetRes as never,
    service,
    allowedFilesystemRoots: [wsDir],
  });
  assert.equal(hugeAssetRes.snapshot().statusCode, 413);

  // 7) extractHtmlAssetReferences 静态扫描验证不误收录模板变量
  const parsed = extractHtmlAssetReferences(`<img src="\${x}"><img src="./a.png"><script>const list=["b.png"]; const s=\`./d/\${f}\`;</script>`);
  assert.ok(parsed.includes("./a.png"));
  assert.ok(parsed.includes("./d/b.png"));
  assert.ok(!parsed.some((r) => r.includes("${")));
});
