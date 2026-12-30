import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { TaskBotStore } from "../taskbot-store.js";
import { BotGroupStore } from "./botgroup-store.js";
import { BotGroupService } from "./botgroup-service.js";
import { handleBotGroupRoute } from "./botgroup-route.js";
import { writeArchive } from "./botgroup-message-segments.js";
import { MESSAGE_INDEX_FILE, ACTIVE_MESSAGES_FILE } from "./botgroup-message-file-references.js";

async function fixture(t: TestContext, sizes: number[], override = (seq: number): object => ({})) {
  const root = await fs.mkdtemp(path.resolve(".demand-test-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const store = new BotGroupStore(root);
  const taskBotStore = new TaskBotStore(root);
  await taskBotStore.ensureRoot();
  await taskBotStore.createBot({ id: "lead-a", name: "产品经理", provider: "codex" });
  const group = await store.createGroup({ name: "测试", members: [{ botId: "lead-a", role: "lead", handle: "pm" }] });
  const id = group.id;
  const dir = store.groupDir(id);
  const segments = [];
  let seq = 0;
  for (const [i, count] of sizes.entries()) {
    const minSeq = seq + 1;
    const lines = Array.from({ length: count }, () => {
      seq++;
      return JSON.stringify({ seq, id: String(seq), senderType: "user", senderName: "管理员", groupId: id,
        createdAt: group.createdAt, content: "消息" + seq, kind: "text", mentions: [], ...override(seq) });
    });
    const active = i === sizes.length - 1;
    const fileName = active ? ACTIVE_MESSAGES_FILE
      : "messages-archive-" + String(minSeq).padStart(7, "0") + "-" + String(seq).padStart(7, "0") + ".ndjson.gz";
    if (!active) segments.push({ fileName, minSeq, maxSeq: seq, count });
    await writeArchive(path.join(dir, fileName), lines.join("\n") + "\n");
  }
  await fs.writeFile(path.join(dir, MESSAGE_INDEX_FILE), JSON.stringify({
    latestSeq: seq, totalCount: seq, segments, updatedAt: group.createdAt, rollingSummary: "",
  }));
  const service = new BotGroupService({ store, taskBotStore, sessions: { onSessionEvent: () => () => {} } as never });
  const get = (endpoint: string, query = "", authorized = true, prefix = "/api", groupId = id) =>
    handleBotGroupRoute({ method: "GET", pathname: prefix + "/botgroups/" + groupId + "/" + endpoint,
      searchParams: new URLSearchParams(query), authorized, readBody: async () => ({}) }, service);
  return { store, id, get };
}

test("需求仅按结构过滤，附件兜底、路径脱敏、码点上限和可选拍板", async t => {
  const image = { originalName: "C:\\secret\\图.png", kind: "image", absolutePath: "/tmp/secret" };
  const file = { originalName: "/data/secret/文档.pdf", kind: "file" };
  const rows = [
    { content: "选择方案 1" }, { meta: { resolvedAskSeqs: [1] } }, { meta: { replyToAskSeq: 1 } },
    { meta: { replyToAskId: "ask" } }, { meta: { forcedInterrupt: true } }, { senderType: "bot" },
    { content: " " }, { content: "", attachments: [image] }, { content: "", attachments: [file, image] },
    { content: "## 测试\n> /home/secret/a C:\\secret\\b\n```hidden```" }, { content: "😀".repeat(121) },
  ];
  const { store, id, get } = await fixture(t, [rows.length], n => rows[n - 1]!);
  const page = await store.queryDemandAnchors(id);
  assert.deepEqual(page.items.map(x => x.seq), [11, 10, 9, 8, 1]);
  assert.equal(page.items[0]?.preview, "😀".repeat(120));
  assert.equal(page.items[1]?.preview, "测试 [已隐藏路径] [已隐藏路径]");
  assert.equal(page.items[2]?.preview, "[附件] 文档.pdf 等 2 个附件");
  assert.equal(page.items[2]?.hasImage, true);
  assert.equal(page.items[3]?.preview, "[图片] 图.png");
  assert.doesNotMatch(JSON.stringify(page), /secret|hidden/);
  const response = await get("demand-anchors", "includeDecisions=true");
  assert.equal(response?.status, 200);
  assert.deepEqual((response?.body as typeof page).items.filter(x => x.isDecision).map(x => x.seq), [4, 3, 2]);
  assert.equal((response?.body as typeof page).items.length, 8);
});

for (const [sizes, cursor] of [[Array(14).fill(2), 5], [[10, 1500, 1500], 11]] as const) {
  test("分段或消息上限早停后续扫无漏重 " + cursor, async t => {
    const { store, id } = await fixture(t, [...sizes], n => ({ senderType: n % 7 === 1 && n < 20 ? "user" : "bot" }));
    const first = await store.queryDemandAnchors(id);
    assert.equal(first.scanTruncated, true);
    assert.equal(first.nextBeforeSeq, cursor);
    const second = await store.queryDemandAnchors(id, { beforeSeq: cursor });
    assert.deepEqual([...first.items, ...second.items].map(x => x.seq), [15, 8, 1]);
    assert.equal(second.hasMore, false);
    assert.equal(second.nextBeforeSeq, null);
    assert.equal(second.scanTruncated, false);
  });
}

test("跨归档时间窗、偶数窗口、双向游标与空目标", async t => {
  const { store, id, get } = await fixture(t, [30, 30, 60]);
  const query = (aroundSeq: number, limit?: number) => store.queryMessages(id, { aroundSeq, limit });
  assert.equal((await query(60)).messages.length, 41);
  const result = await get("timeline", "aroundSeq=60&limit=4", true, "");
  assert.equal(result?.status, 200);
  const page = result?.body as Awaited<ReturnType<typeof query>>;
  assert.deepEqual(page.messages.map(x => x.seq), [59, 60, 61, 62]);
  assert.ok(page.hasMore && page.hasMoreOlder && page.hasMoreNewer && page.targetFound);
  assert.equal((await query(1)).hasMoreOlder, false);
  assert.equal((await query(120)).hasMoreNewer, false);
  assert.deepEqual(await query(121), { latestSeq: 120, messages: [], targetFound: false,
    hasMore: false, hasMoreOlder: false, hasMoreNewer: false });
  const before = await store.queryMessages(id, { beforeSeq: 4, limit: 3 });
  assert.ok(!before.hasMore && !before.hasMoreOlder && before.hasMoreNewer);
  const after = await store.queryMessages(id, { afterSeq: 117, limit: 3 });
  assert.ok(!after.hasMore && after.hasMoreOlder && !after.hasMoreNewer);
  const anchors = await store.queryDemandAnchors(id);
  assert.equal(anchors.items.length, 50);
  assert.equal(anchors.nextBeforeSeq, 71);
  assert.equal(anchors.scanTruncated, false);
  assert.equal((await store.queryDemandAnchors(id, { limit: 200 })).items.length, 100);
});

test("参数互斥、正整数、鉴权与群存在性", async t => {
  const { get } = await fixture(t, [1]);
  for (const q of ["aroundSeq=1&beforeSeq=1", "afterSeq=1&aroundSeq=1", "beforeSeq=2&afterSeq=1",
    "limit=1.2", "afterSeq=0", "beforeSeq=x", "aroundSeq=-2"]) {
    const res = await get("timeline", q);
    assert.equal(res?.status, 400);
    assert.equal((res.body as { error: string }).error, "botgroup_invalid_timeline_query");
  }
  for (const q of ["limit=0", "beforeSeq=-1", "includeDecisions=yes"]) {
    const res = await get("demand-anchors", q);
    assert.equal(res?.status, 400);
    assert.equal((res.body as { error: string }).error, "botgroup_invalid_query");
  }
  assert.equal((await get("demand-anchors", "", false))?.status, 401);
  assert.equal((await get("demand-anchors", "", true, "", "missing-group"))?.status, 404);
});
