import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { sideChatStorageDir } from "./side-chat-disk-store.js";
import { SideChatService } from "./side-chat-service.js";

const scope = { nodeId: "local", scopeType: "botgroup", scopeId: "g1", targetBotId: "botB" } as const;
const principalId = "owner";
const sideChatId = "sc_latest";
const request = { scope, principalId };

async function fixture(t: TestContext) {
  const dir = await fs.mkdtemp(path.resolve(".side-chat-test-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const service = new SideChatService({
    sandbox: { available: true, kind: "bwrap" },
    adapters: { "openai-compatible": {
      driver: "openai-compatible", supportsDraftFiles: false,
      checkAvailability: () => ({ available: true }),
      async run() { throw new Error("不应调用模型"); },
    } },
    resolveTarget: async () => ({
      authorized: true, driver: "openai-compatible", botName: "助手", model: "test",
      groupDir: dir, botDir: dir, managedBaseDir: dir,
    }),
  });
  const seed = async (id: string, updatedAt: string) => {
    const entry = { ...request, sideChatId: id, title: id, turnCount: 0, createdAt: updatedAt, updatedAt };
    await service.disk.writeThreadFile(dir, {
      ...entry, schemaVersion: 2, contextSynced: true, revision: 0, lastEventId: 0, usedTurns: 0, turns: [],
    });
    await service.disk.upsertIndexEntry(dir, entry);
  };
  await seed(sideChatId, "2026-12-31T01:00:00Z");
  return { service, dir, seed };
}

for (const hot of [false, true]) {
  test(`旁聊${hot ? "热缓存" : "冷文件"}拒绝跨成员和跨类型读写删除`, async (t) => {
    const { service, dir } = await fixture(t);
    if (hot) await service.getThreadState(request);
    for (const other of [
      { ...scope, targetBotId: "botA" },
      { nodeId: "local", scopeType: "taskbot" as const, scopeId: "botA" },
    ]) {
      const input = { principalId, scope: other, sideChatId };
      const denied = { statusCode: 404, errorCode: "side_chat_not_found" };
      const state = await service.getThreadState(input);
      assert.equal(state.activeThread, null);
      assert.deepEqual(state.threads, []);
      await assert.rejects(service.submitTurn({ ...input, prompt: "测试", clientRequestId: "req-1" }), denied);
      await assert.rejects(service.deleteThread(input), denied);
      assert.equal(Boolean(service.store.getById(sideChatId)), hot);
      assert.equal((await service.disk.readThreadFile(dir, sideChatId))?.turns.length, 0);
      assert.equal((await service.disk.readIndex(dir)).length, 1);
    }
  });
}

for (const warm of [false, true]) {
  test(`回看旧线程不改变默认线程（${warm ? "已有默认" : "重启后首次访问"}）`, async (t) => {
    const { service, seed } = await fixture(t);
    await seed("sc_old", "2026-12-30T01:00:00Z");
    if (warm) await service.getThreadState(request);
    assert.equal((await service.getThreadState({ ...request, sideChatId: "sc_old" })).activeThread?.sideChatId, "sc_old");
    assert.equal((await service.getThreadState(request)).activeThread?.sideChatId, sideChatId);
  });
}

test("损坏索引在下次写入前备份原文", async (t) => {
  const { service, dir, seed } = await fixture(t);
  const root = sideChatStorageDir(dir);
  await fs.writeFile(path.join(root, "index.json"), "{broken");
  await seed("sc_new", "2027-01-01T01:00:00Z");
  const backups = (await fs.readdir(root)).filter(name => name.startsWith("index.json.corrupt."));
  assert.equal(backups.length, 1);
  assert.equal(await fs.readFile(path.join(root, backups[0]!), "utf8"), "{broken");
  assert.equal((await service.disk.readIndex(dir))[0]?.sideChatId, "sc_new");
});
