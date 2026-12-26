import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { FILESYSTEM_ROOT_LIMITS, FilesystemRootsStore } from "./filesystem-roots-store.js";
import { discoverFilesystemPlaces } from "./filesystem-places.js";
import { handleFilesystemRootsRoute } from "./filesystem-roots-route.js";
import { JsonBodyReadError, readJsonBody } from "./http-json-body.js";
import { PassThrough } from "node:stream";
import type http from "node:http";
import { UndoWorkspaceAccess } from "./turn-file-undo-files.js";
import { isPathWithinAllowedRoots } from "./workspace-path.js";
import { WorkspaceGitStatusService } from "./workspace-git-status.js";
import { WorkspaceGitHistoryService } from "./workspace-git-history.js";

async function fixture(t: test.TestContext) {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-roots-")));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const configured = path.join(base, "configured");
  const extra = path.join(base, " extra root ");
  await fs.mkdir(configured); await fs.mkdir(extra);
  return { base, configured, extra, file: path.join(base, "data", "filesystem-roots.json") };
}

test("只持久化新增根，0600 原子文件，重启合并且保留空格和默认根", async (t) => {
  const { configured, extra, file, base } = await fixture(t);
  const shared = [configured];
  const store = new FilesystemRootsStore(file, shared);
  await store.load();
  assert.equal((await store.add(configured)).path, configured);
  await assert.rejects(fs.stat(file), { code: "ENOENT" });
  const addedExtra = await store.add(extra);
  assert.deepEqual(addedExtra.roots, [configured, extra]);
  assert.equal(addedExtra.defaultRoot, configured);
  assert.equal(addedExtra.path, extra);
  assert.ok(addedExtra.items.some((item) => item.path === extra && item.kind === "added" && item.removable && item.writable));
  assert.deepEqual(shared, [configured, extra]);
  assert.deepEqual(JSON.parse(await fs.readFile(file, "utf8")), { version: 1, roots: [extra] });
  if (process.platform !== "win32") assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
  assert.deepEqual(await fs.readdir(path.dirname(file)), ["filesystem-roots.json"]);
  const another = path.join(base, "another"); await fs.mkdir(another);
  const restarted = new FilesystemRootsStore(file, [another, configured]);
  await restarted.load(); await restarted.load();
  assert.deepEqual(restarted.snapshot().roots, [another, configured, extra]);
  const adopted = new FilesystemRootsStore(file, [configured, extra]);
  await adopted.load(); await adopted.add(another);
  assert.deepEqual(JSON.parse(await fs.readFile(file, "utf8")).roots, [another]);
});

test("POST 后共享 config/会话浅拷贝、目录授权、Undo 和两类 Git 立即生效", async (t) => {
  const { configured, extra, file, base } = await fixture(t);
  const shared = [configured];
  const config = { allowedFilesystemRoots: shared };
  const sessionConfig = { ...config };
  const store = new FilesystemRootsStore(file, shared); await store.load();
  const undo = new UndoWorkspaceAccess(shared, path.join(base, "undo"));
  const status = new WorkspaceGitStatusService(shared);
  const history = new WorkspaceGitHistoryService(shared);
  assert.equal(isPathWithinAllowedRoots(extra, config.allowedFilesystemRoots), false);
  await assert.rejects(undo.resolve(extra), { code: "unsafe_path" });
  await assert.rejects(status.load({ workspacePath: extra }), /workspace_not_allowed/);
  await assert.rejects(history.load({ workspacePath: extra }), /workspace_not_allowed/);
  const response = await handleFilesystemRootsRoute({ method: "POST", pathname: "/filesystem/roots", authorized: true,
    readBody: async () => ({ path: extra }) }, store, (root) => {
    status.addAllowedFilesystemRoot(root); history.addAllowedFilesystemRoot(root);
  });
  assert.equal(response?.statusCode, 200);
  assert.equal(config.allowedFilesystemRoots, sessionConfig.allowedFilesystemRoots);
  assert.equal(isPathWithinAllowedRoots(extra, sessionConfig.allowedFilesystemRoots), true);
  assert.equal((await undo.resolve(extra)).root, extra);
  assert.equal((await status.load({ workspacePath: extra })).state, "not-repository");
  assert.equal((await history.load({ workspacePath: extra })).state, "not-repository");
});

test("并发添加不丢更新，别名/重复幂等，128 个新增上限不限制配置根", async (t) => {
  const { configured, extra, file, base } = await fixture(t);
  const alias = path.join(base, "alias"); await fs.symlink(extra, alias, "dir");
  const store = new FilesystemRootsStore(file, [configured]); await store.load();
  await Promise.all([store.add(extra), store.add(alias), store.add(extra + path.sep)]);
  const additions = Array.from({ length: 127 }, (_, index) => path.join(base, String(index)));
  await Promise.all(additions.map((root) => fs.mkdir(root)));
  for (let offset = 0; offset < additions.length; offset += FILESYSTEM_ROOT_LIMITS.pending) {
    await Promise.all(additions.slice(offset, offset + FILESYSTEM_ROOT_LIMITS.pending).map((root) => store.add(root)));
  }
  assert.equal(store.snapshot().roots.length, 129);
  assert.equal(JSON.parse(await fs.readFile(file, "utf8")).roots.length, 128);
  const overflow = path.join(base, "overflow"); await fs.mkdir(overflow);
  await assert.rejects(store.add(overflow), /filesystem_roots_limit/);
  assert.equal((await store.add(alias)).path, extra);
  assert.equal((await store.add(configured)).path, configured);
  const child = path.join(extra, "child"); await fs.mkdir(child);
  const persisted = await fs.readFile(file, "utf8");
  assert.deepEqual(await store.add(child), { ...store.snapshot(), path: child });
  assert.equal(store.snapshot().roots.length, 129);
  assert.equal(await fs.readFile(file, "utf8"), persisted);
});

test("选择已有根内子目录仅返回真实路径，同前缀的兄弟目录仍需独立授权", async (t) => {
  const { base, configured, file } = await fixture(t);
  const child = path.join(configured, "nested", "child");
  const sibling = configured + "-sibling";
  const alias = path.join(base, "alias");
  await fs.mkdir(child, { recursive: true });
  await fs.mkdir(sibling);
  await fs.symlink(child, alias, "dir");
  const saved: string[][] = [];
  const published: string[] = [];
  const store = new FilesystemRootsStore(file, [configured], {
    save: (_, document) => { saved.push([...document.roots]); },
  });
  await store.load();
  const post = (value: string) => handleFilesystemRootsRoute({
    method: "POST", pathname: "/filesystem/roots", authorized: true, readBody: async () => ({ path: value }),
  }, store, (root) => published.push(root));
  const initial = store.snapshot();
  assert.deepEqual(await post(alias), { statusCode: 200, body: { ...initial, path: child } });
  assert.deepEqual(store.snapshot(), initial);
  assert.deepEqual(saved, []);
  assert.deepEqual(published, []);
  await post(sibling);
  assert.deepEqual(saved, [[sibling]]);
  assert.deepEqual(published, [sibling]);
  const nested = path.join(sibling, "nested");
  await fs.mkdir(nested);
  assert.deepEqual(await post(nested), { statusCode: 200, body: { ...store.snapshot(), path: nested } });
  assert.deepEqual(saved, [[sibling]]);
  assert.deepEqual(published, [sibling]);
});

test("非法路径、文件、不存在及无访问权限拒绝，保存失败不发布且后续能恢复", async (t) => {
  const { configured, extra, file, base } = await fixture(t);
  const store = new FilesystemRootsStore(file, [configured]); await store.load();
  for (const invalid of [undefined, null, 123, [], {}, "", "relative", " /root", "/a\0b", "/" + "a".repeat(4096)]) {
    await assert.rejects(store.add(invalid), /filesystem_root_invalid/);
  }
  await assert.rejects(store.add(path.join(base, "missing")), /filesystem_root_unavailable/);
  const regular = path.join(base, "regular"); await fs.writeFile(regular, "file");
  await assert.rejects(store.add(regular), /filesystem_root_not_directory/);
  const inaccessible = new FilesystemRootsStore(file, [configured], { access: async () => { throw new Error("EACCES"); } });
  await inaccessible.load(); await assert.rejects(inaccessible.add(extra), /filesystem_root_unavailable/);
  // 真实 rename 失败，而不是只 mock 保存函数：正式文件位置为目录。
  await fs.mkdir(file, { recursive: true });
  await assert.rejects(store.add(extra), /filesystem_roots_storage_failed/);
  assert.deepEqual(store.snapshot().roots, [configured]);
  assert.deepEqual(await fs.readdir(path.dirname(file)), ["filesystem-roots.json"]);
  await fs.rmdir(file);
  await store.add(extra);
  assert.deepEqual(store.snapshot().roots, [configured, extra]);
});

test("新增不重新 realpath 已有根；重启拒绝被替换为 symlink 的持久化根", async (t) => {
  const { configured, extra, file, base } = await fixture(t);
  const outside = path.join(base, "outside"); await fs.mkdir(outside);
  const store = new FilesystemRootsStore(file, [configured]); await store.load();
  await store.add(extra);
  await fs.rmdir(configured); await fs.symlink(outside, configured, "dir");
  const newRoot = path.join(outside, "new"); await fs.mkdir(newRoot); await store.add(newRoot);
  assert.deepEqual(store.snapshot().roots, [configured, extra, newRoot]);
  await fs.rmdir(extra); await fs.symlink(outside, extra, "dir");
  const restarted = new FilesystemRootsStore(file, [configured]);
  await assert.rejects(restarted.load(), /filesystem_roots_storage_failed/);
  assert.deepEqual(restarted.snapshot().roots, [configured]);
});

test("损坏/超限存储不部分发布，队列最多32个且读取不阻塞", async (t) => {
  const { configured, extra, file } = await fixture(t);
  await fs.mkdir(path.dirname(file));
  for (const content of ["invalid", JSON.stringify({ version: 2, roots: [] }),
    JSON.stringify({ version: 1, roots: [extra, "relative"] }), " ".repeat(FILESYSTEM_ROOT_LIMITS.storageBytes + 1)]) {
    await fs.writeFile(file, content);
    const broken = new FilesystemRootsStore(file, [configured]);
    await assert.rejects(broken.load(), /filesystem_roots_storage_failed/);
    assert.deepEqual(broken.snapshot().roots, [configured]);
  }
  await fs.unlink(file);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const store = new FilesystemRootsStore(file, [configured], { save: () => gate }); await store.load();
  const pending = Array.from({ length: 32 }, () => store.add(extra));
  await assert.rejects(store.add(extra), /filesystem_roots_busy/);
  assert.deepEqual(store.snapshot().roots, [configured]);
  release(); await Promise.all(pending);
  assert.deepEqual(store.snapshot().roots, [configured, extra]);
});

test("roots 路由认证、body 8KiB 上限、错误脱敏和成功发布", async (t) => {
  const { configured, extra, file } = await fixture(t);
  const store = new FilesystemRootsStore(file, [configured]); await store.load();
  let reads = 0; const published: string[] = [];
  const request = { method: "POST", pathname: "/filesystem/roots", authorized: false,
    readBody: async () => { reads++; return { path: extra }; } };
  const run = (override: Partial<typeof request> = {}) => handleFilesystemRootsRoute({ ...request, ...override }, store, (root) => published.push(root));
  assert.equal((await run())?.statusCode, 401); assert.equal(reads, 0);
  const getBody = (await run({ authorized: true, method: "GET" }))?.body as {
    roots: string[]; defaultRoot: string; items: Array<{ path: string; kind: string; removable: boolean; writable: boolean }>;
  };
  assert.deepEqual(getBody.roots, [configured]);
  assert.equal(getBody.defaultRoot, configured);
  assert.ok(getBody.items.some((item) => item.path === configured && item.kind === "configured" && !item.removable && item.writable));
  assert.ok(getBody.items.some((item) => item.kind === "builtin_tmp" && !item.removable && !item.writable));
  assert.equal((await run({ authorized: true, method: "PUT" }))?.statusCode, 405);
  assert.equal((await run({ authorized: true }))?.statusCode, 200);
  assert.deepEqual(published, [extra]);
  const unpublished: string[] = [];
  const del = (override: Partial<typeof request> & { searchParams?: URLSearchParams }) =>
    handleFilesystemRootsRoute({ ...request, method: "DELETE", authorized: true, ...override }, store,
      (root) => published.push(root), (root) => unpublished.push(root));
  // 配置根与系统内置目录不可删除（403 filesystem_root_protected）。
  const blockedConfigured = await del({ readBody: async () => ({ path: configured }) });
  assert.equal(blockedConfigured?.statusCode, 403);
  assert.equal((blockedConfigured?.body as { error: string }).error, "filesystem_root_protected");
  const blockedTmp = await del({ searchParams: new URLSearchParams({ path: os.tmpdir() }) });
  assert.equal(blockedTmp?.statusCode, 403);
  assert.equal((blockedTmp?.body as { error: string }).error, "filesystem_root_protected");
  // 动态添加的目录支持 body 或 query 删除，并触发 unpublish。
  const removedByBody = await del({ readBody: async () => ({ path: extra }) });
  assert.equal(removedByBody?.statusCode, 200);
  assert.deepEqual((removedByBody?.body as { roots: string[] }).roots, [configured]);
  assert.deepEqual(unpublished, [extra]);
  assert.equal((await run({ authorized: true }))?.statusCode, 200);
  const removedByQuery = await del({ searchParams: new URLSearchParams({ path: extra }) });
  assert.equal(removedByQuery?.statusCode, 200);
  assert.deepEqual((removedByQuery?.body as { roots: string[] }).roots, [configured]);
  assert.deepEqual(unpublished, [extra, extra]);
  for (const [code, status] of [["invalid_json_body", 400], ["request_body_too_large", 413]] as const) {
    assert.equal((await run({ authorized: true, readBody: async () => { throw new JsonBodyReadError(code); } }))?.statusCode, status);
  }
  const stream = new PassThrough();
  const oversized = readJsonBody(stream as http.IncomingMessage, FILESYSTEM_ROOT_LIMITS.bodyBytes);
  stream.end(JSON.stringify({ path: "/" + "a".repeat(8192) }));
  await assert.rejects(oversized, /request_body_too_large/);
  const failing = new FilesystemRootsStore(file, [configured], { save: () => { throw new Error("secret /private/path"); } });
  await failing.load();
  const result = await handleFilesystemRootsRoute({ ...request, authorized: true, readBody: async () => ({ path: os.tmpdir() }) }, failing,
    () => assert.fail("保存失败不能发布"));
  assert.equal(result?.statusCode, 500); assert.doesNotMatch(JSON.stringify(result), /secret|private/);
});

test("重启仅对目录 ENOENT 告警跳过并保留磁盘记录；悬空 symlink/非目录/EACCES 仍拒绝启动", async (t) => {
  const { configured, extra, file, base } = await fixture(t);
  const removed = path.join(base, "temp-removed");
  const added = path.join(base, "after-restart");
  await fs.mkdir(removed);
  await fs.mkdir(added);
  const initial = new FilesystemRootsStore(file, [configured]);
  await initial.load();
  await initial.add(removed);
  await initial.add(extra);
  await fs.rmdir(removed);

  const warnings: string[] = [];
  const restarted = new FilesystemRootsStore(file, [configured], { warn: (msg) => warnings.push(msg) });
  await restarted.load();
  assert.deepEqual(restarted.snapshot().roots, [configured, extra]);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0]!, /temp-removed/);

  // 后续新增其他根目录时，仍保留磁盘中暂时不可用的记录（防外置盘误删）。
  await restarted.add(added);
  assert.deepEqual(JSON.parse(await fs.readFile(file, "utf8")).roots, [removed, extra, added]);

  // 若目录恢复后重新 add，直接激活而不重复写入磁盘记录。
  await fs.mkdir(removed);
  const beforeReadd = await fs.readFile(file, "utf8");
  assert.equal((await restarted.add(removed)).path, removed);
  assert.equal(await fs.readFile(file, "utf8"), beforeReadd);
  assert.deepEqual(restarted.snapshot().roots, [configured, extra, added, removed]);

  // 悬空 symlink 不能被误判为 ENOENT 跳过。
  const dangling = path.join(base, "dangling");
  await fs.symlink(path.join(base, "never-existed"), dangling, "dir");
  await fs.writeFile(file, JSON.stringify({ version: 1, roots: [dangling] }));
  const badSymlink = new FilesystemRootsStore(file, [configured]);
  await assert.rejects(badSymlink.load(), /filesystem_roots_storage_failed/);
  assert.deepEqual(badSymlink.snapshot().roots, [configured]);

  // 非目录（普通文件）与访问权限错误（EACCES）仍保持 fail-closed。
  const regular = path.join(base, "regular-root");
  await fs.writeFile(regular, "x");
  await fs.writeFile(file, JSON.stringify({ version: 1, roots: [regular] }));
  await assert.rejects(new FilesystemRootsStore(file, [configured]).load(), /filesystem_roots_storage_failed/);

  await fs.writeFile(file, JSON.stringify({ version: 1, roots: [extra] }));
  const denied = new FilesystemRootsStore(file, [configured], { access: async () => { throw new Error("EACCES"); } });
  await assert.rejects(denied.load(), /filesystem_roots_storage_failed/);
  assert.deepEqual(denied.snapshot().roots, [configured]);
});

test("getBuiltinReadonlyRoots 动态感知运行期新建 AGY 槽位目录并支持 10s 短 TTL 缓存与 snapshot 同源刷新", async (t) => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-roots-builtin-ttl-"));
  t.after(async () => {
    await fs.rm(base, { recursive: true, force: true });
  });
  const dataDir = path.join(base, "data");
  const configured = path.join(base, "workspace");
  await fs.mkdir(dataDir, { recursive: true });
  await fs.mkdir(configured, { recursive: true });

  let currentMs = 1_000_000;
  const store = new FilesystemRootsStore(path.join(dataDir, "roots.json"), [configured], {
    dataDir,
    builtinCacheTtlMs: 10_000,
    now: () => currentMs,
  });
  await store.load();

  const newBrainDir = path.join(
    dataDir,
    "antigravity-profiles",
    "acct-runtime-new",
    ".gemini",
    "antigravity-cli",
    "brain",
  );
  const initialRoots = store.getBuiltinReadonlyRoots();
  assert.equal(initialRoots.includes(newBrainDir), false);

  // 运行期新建 AGY 槽位 brain 目录：TTL 内命中缓存，snapshot() 立即刷新缓存保证列表与鉴权 100% 同源。
  await fs.mkdir(newBrainDir, { recursive: true });
  const realNewBrainDir = await fs.realpath(newBrainDir);
  assert.equal(store.getBuiltinReadonlyRoots().includes(realNewBrainDir), false);

  const snap = store.snapshot();
  assert.equal(snap.items.some((item) => item.path === realNewBrainDir), true);
  assert.equal(store.getBuiltinReadonlyRoots().includes(realNewBrainDir), true);

  // 超过 10s TTL 后自动重扫感知第二个运行期新建槽位目录。
  const secondBrainDir = path.join(
    dataDir,
    "antigravity-profiles",
    "acct-runtime-second",
    ".gemini",
    "antigravity-cli",
    "brain",
  );
  await fs.mkdir(secondBrainDir, { recursive: true });
  const realSecondBrainDir = await fs.realpath(secondBrainDir);
  currentMs += 11_000;
  assert.equal(store.getBuiltinReadonlyRoots().includes(realSecondBrainDir), true);
});

test("GET /filesystem/places 要求认证并按 OS 探测常用位置、按 realpath 去重及过滤敏感目录", async (t) => {
  const { configured, extra, file, base } = await fixture(t);
  const fakeHome = path.join(base, "home");
  const desktop = path.join(fakeHome, "Desktop");
  const documents = path.join(fakeHome, "Documents");
  const sshDir = path.join(fakeHome, ".ssh");
  await fs.mkdir(desktop, { recursive: true });
  await fs.mkdir(documents, { recursive: true });
  await fs.mkdir(sshDir, { recursive: true });
  // 创建指向 desktop 的软链作为 configured root，验证按 realpath 去重
  const desktopLink = path.join(base, "desktop-link");
  await fs.symlink(desktop, desktopLink, "dir");

  const store = new FilesystemRootsStore(file, [configured]);
  await store.load();

  // 未认证返回 401
  const unauth = await handleFilesystemRootsRoute(
    { method: "GET", pathname: "/filesystem/places", authorized: false, readBody: async () => ({}) },
    store,
    () => undefined,
  );
  assert.equal(unauth?.statusCode, 401);

  // 非 GET 返回 405
  const wrongMethod = await handleFilesystemRootsRoute(
    { method: "POST", pathname: "/filesystem/places", authorized: true, readBody: async () => ({}) },
    store,
    () => undefined,
  );
  assert.equal(wrongMethod?.statusCode, 405);

  // 认证后返回 places / defaultPath / platform
  const ok = await handleFilesystemRootsRoute(
    { method: "GET", pathname: "/filesystem/places", authorized: true, readBody: async () => ({}) },
    store,
    () => undefined,
  );
  assert.equal(ok?.statusCode, 200);
  const body = ok?.body as { places: Array<{ path: string; section: string }>; defaultPath: string; platform: string };
  assert.equal(Array.isArray(body.places), true);
  assert.equal(body.platform, process.platform);

  // 直接校验 discoverFilesystemPlaces：常用位置、去重、过滤敏感目录（.ssh）
  const probed = discoverFilesystemPlaces({
    platform: "linux",
    homedir: fakeHome,
    configuredRoots: [desktopLink, sshDir, extra],
  });
  const realHome = await fs.realpath(fakeHome);
  const realDesktop = await fs.realpath(desktop);
  const realExtra = await fs.realpath(extra);
  const realSsh = await fs.realpath(sshDir);
  assert.equal(probed.defaultPath, realHome);
  assert.equal(probed.places.filter((p) => p.path === realDesktop).length, 1);
  assert.equal(probed.places.some((p) => p.path === realExtra && p.section === "storage"), true);
  assert.equal(probed.places.some((p) => p.path === realSsh), false);
});

test("POST /filesystem/roots 支持自定义 label 持久化、超长 400、更新、移除清理、旧文件兼容与敏感路径 403", async (t) => {
  const { configured, extra, file, base } = await fixture(t);
  const sshDir = path.join(base, ".ssh");
  await fs.mkdir(sshDir, { recursive: true });

  // 1. 旧版无 labels 的 filesystem-roots.json 100% 兼容
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify({ version: 1, roots: [extra] }));
  const legacyStore = new FilesystemRootsStore(file, [configured]);
  await legacyStore.load();
  const legacyExtraItem = legacyStore.snapshot().items.find((i) => i.path === extra);
  assert.equal(legacyExtraItem?.label, path.basename(extra));

  // 2. 对已有根提交新 label 可更新显示名称，并持久化到 labels
  const updatedRes = await handleFilesystemRootsRoute(
    { method: "POST", pathname: "/filesystem/roots", authorized: true, readBody: async () => ({ path: extra, label: "  我的工作盘\u0007 " }) },
    legacyStore,
    () => undefined,
  );
  assert.equal(updatedRes?.statusCode, 200);
  const updatedItems = (updatedRes?.body as { items: Array<{ path: string; label: string }> }).items;
  assert.equal(updatedItems.find((i) => i.path === extra)?.label, "我的工作盘");

  // 3. 重启重新加载后保留自定义 label
  const reloaded = new FilesystemRootsStore(file, [configured]);
  await reloaded.load();
  assert.equal(reloaded.snapshot().items.find((i) => i.path === extra)?.label, "我的工作盘");

  // 4. label 超 64 字符或非字符串返回 400 filesystem_root_label_invalid
  for (const badLabel of ["a".repeat(65), 123, { name: "x" }]) {
    const res = await handleFilesystemRootsRoute(
      { method: "POST", pathname: "/filesystem/roots", authorized: true, readBody: async () => ({ path: extra, label: badLabel }) },
      reloaded,
      () => undefined,
    );
    assert.equal(res?.statusCode, 400);
    assert.equal((res?.body as { error: string }).error, "filesystem_root_label_invalid");
  }

  // 5. 敏感目录返回 403 filesystem_root_sensitive
  const sensitiveRes = await handleFilesystemRootsRoute(
    { method: "POST", pathname: "/filesystem/roots", authorized: true, readBody: async () => ({ path: sshDir }) },
    reloaded,
    () => undefined,
  );
  assert.equal(sensitiveRes?.statusCode, 403);
  assert.equal((sensitiveRes?.body as { error: string }).error, "filesystem_root_sensitive");

  // 6. 移除目录时同步清理对应的 labels 键
  const removedRes = await handleFilesystemRootsRoute(
    { method: "DELETE", pathname: "/filesystem/roots", authorized: true, readBody: async () => ({ path: extra }) },
    reloaded,
    () => undefined,
  );
  assert.equal(removedRes?.statusCode, 200);
  const persistedDoc = JSON.parse(await fs.readFile(file, "utf8")) as { roots: string[]; labels?: Record<string, string> };
  assert.deepEqual(persistedDoc.roots, []);
  assert.equal(persistedDoc.labels?.[extra], undefined);
});
