import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { AuthRateLimiter, isLoopbackOrPrivateIp } from "./auth-rate-limiter.js";
import { routeGroupMessage } from "./botgroup/botgroup-router.js";
import { hasSubstantiveGroupSchedulingChange } from "./botgroup/botgroup-service.js";
import { BotGroupTaskLedger } from "./botgroup/botgroup-task-ledger.js";
import type { BotGroupConfig, BotGroupMemberBinding } from "./botgroup/botgroup-types.js";
import { handleFilesystemRoutes } from "./routes/filesystem-routes.js";
import type { GatewayHttpRequestContext, GatewayRouteDeps } from "./routes/gateway-route-context.js";

function sampleGroup(overrides: Partial<BotGroupConfig> = {}): BotGroupConfig {
  const now = "2026-12-25T10:00:00.000Z";
  return {
    id: "grp-test",
    name: "测试协作群",
    description: "原始简介",
    workspacePath: "/tmp/ws-a",
    worktreeMode: "isolated",
    enabled: true,
    members: [
      { botId: "bot-1", role: "lead", handle: "lead", focus: "规划" },
      { botId: "bot-2", role: "dev", handle: "dev", focus: "研发" },
    ],
    orchestration: {
      mode: "autonomous",
      taskIsolationMode: "enforced",
      guidelines: "",
      maxAutonomousHops: 4,
      maxPingPongRounds: 2,
    },
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

test("AuthRateLimiter：全局熔断豁免回环与 RFC1918 私网 IP，同时保留单 IP 防爆破", () => {
  assert.equal(isLoopbackOrPrivateIp("127.0.0.1"), true);
  assert.equal(isLoopbackOrPrivateIp("::1"), true);
  assert.equal(isLoopbackOrPrivateIp("::ffff:127.0.0.1"), true);
  assert.equal(isLoopbackOrPrivateIp("10.0.0.5"), true);
  assert.equal(isLoopbackOrPrivateIp("172.16.0.1"), true);
  assert.equal(isLoopbackOrPrivateIp("172.31.255.254"), true);
  assert.equal(isLoopbackOrPrivateIp("192.168.1.20"), true);
  assert.equal(isLoopbackOrPrivateIp("172.15.0.1"), false);
  assert.equal(isLoopbackOrPrivateIp("172.32.0.1"), false);
  assert.equal(isLoopbackOrPrivateIp("8.8.8.8"), false);

  const limiter = new AuthRateLimiter({
    maxFailures: 3,
    globalMaxFailures: 4,
    blockMs: 60_000,
    globalBlockMs: 120_000,
    now: () => 1_000_000,
  });

  // 公网分布式扫描触发全局熔断
  limiter.recordFailure("203.0.113.1");
  limiter.recordFailure("203.0.113.2");
  limiter.recordFailure("203.0.113.3");
  const triggered = limiter.recordFailure("203.0.113.4");
  assert.equal(triggered.blocked, true);
  assert.equal(triggered.scope, "global");

  // 公网新 IP 被全局熔断拦截
  const publicCheck = limiter.checkTokenLogin("198.51.100.9");
  assert.equal(publicCheck.allowed, false);
  if (!publicCheck.allowed) assert.equal(publicCheck.scope, "global");

  // 回环与局域网私网 IP 豁免全局熔断
  assert.equal(limiter.checkTokenLogin("127.0.0.1").allowed, true);
  assert.equal(limiter.checkTokenLogin("192.168.1.88").allowed, true);
  assert.equal(limiter.checkTokenLogin("10.10.0.2").allowed, true);
  assert.equal(limiter.checkGlobal("192.168.1.88").blocked, false);

  // 私网单 IP 连续失败仍受单 IP 防爆破约束
  assert.equal(limiter.recordFailure("192.168.1.88").blocked, false);
  assert.equal(limiter.recordFailure("192.168.1.88").blocked, false);
  const ipBlocked = limiter.recordFailure("192.168.1.88");
  assert.equal(ipBlocked.blocked, true);
  if (ipBlocked.blocked) assert.equal(ipBlocked.scope, "ip");
  assert.equal(limiter.checkTokenLogin("192.168.1.88").allowed, false);
});

test("hasSubstantiveGroupSchedulingChange：元信息微调不触发 409，调度字段变化才触发", () => {
  const before = sampleGroup();
  const metaChanged = sampleGroup({
    name: "改了个名字",
    description: "改了简介",
    updatedAt: "2026-12-25T10:05:00.000Z",
  });
  assert.equal(hasSubstantiveGroupSchedulingChange(before, metaChanged), false);

  assert.equal(hasSubstantiveGroupSchedulingChange(before, sampleGroup({ enabled: false })), true);
  assert.equal(hasSubstantiveGroupSchedulingChange(before, sampleGroup({ workspacePath: "/tmp/ws-b" })), true);
  assert.equal(hasSubstantiveGroupSchedulingChange(before, sampleGroup({ worktreeMode: "direct" })), true);
  assert.equal(
    hasSubstantiveGroupSchedulingChange(
      before,
      sampleGroup({ members: [before.members[0]!] }),
    ),
    true,
  );
  assert.equal(
    hasSubstantiveGroupSchedulingChange(
      before,
      sampleGroup({
        orchestration: { ...before.orchestration, taskIsolationMode: "legacy" },
      }),
    ),
    true,
  );
});

test("BotGroupTaskLedger ensureCapacity：超软水位安全淘汰超 7 天 interrupted_by_restart、已送达 dispatch 与超 7 天 schedule/deploy_verify", async (t) => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-ledger-evict-"));
  t.after(async () => {
    await fs.rm(base, { recursive: true, force: true });
  });
  const groupId = "grp-evict";
  const dir = path.join(base, groupId);
  await fs.mkdir(dir, { recursive: true });

  const nowMs = Date.parse("2026-12-25T10:00:00.000Z");
  const tenDaysAgo = "2026-12-15T10:00:00.000Z";
  const twoDaysAgo = "2026-12-23T10:00:00.000Z";

  const ledger = new BotGroupTaskLedger(dir, groupId, {
    softThresholdBytes: 1_200,
    nowMs: () => nowMs,
  });

  await ledger.write((f) => {
    // 1) 超 7 天无 inFlight/待拍板的 interrupted_by_restart -> 应被安全淘汰
    f.tasks[`${groupId}:1`] = {
      identity: { taskId: `${groupId}:1`, groupId, rootSeq: 1, origin: "human" },
      revision: 1,
      nextWaveOrdinal: 2,
      mode: "enforced",
      status: "interrupted_by_restart",
      resultMessageSeqs: [],
      pendingAskSeqs: [],
      waves: {},
      intents: [],
      createdAt: tenDaysAgo,
      updatedAt: tenDaysAgo,
    };
    // 2) 7 天内的 interrupted_by_restart -> 不得误淘汰
    f.tasks[`${groupId}:2`] = {
      identity: { taskId: `${groupId}:2`, groupId, rootSeq: 2, origin: "human" },
      revision: 1,
      nextWaveOrdinal: 2,
      mode: "enforced",
      status: "interrupted_by_restart",
      resultMessageSeqs: [],
      pendingAskSeqs: [],
      waves: {},
      intents: [],
      createdAt: twoDaysAgo,
      updatedAt: twoDaysAgo,
    };
    // 3) 已送达 callback 的 dispatch 终态 -> 应被安全淘汰并写入 archivedExternalIds
    f.tasks[`${groupId}:3`] = {
      identity: { taskId: `${groupId}:3`, groupId, rootSeq: 3, origin: "dispatch", dispatchId: "disp-old-1" },
      revision: 1,
      nextWaveOrdinal: 2,
      mode: "enforced",
      status: "completed",
      resultMessageSeqs: [3],
      pendingAskSeqs: [],
      waves: {},
      intents: [],
      callback: {
        dispatchId: "disp-old-1",
        sourceBotId: "bot-a",
        sourceThreadId: "th-a",
        wakeSourceBot: false,
        autoCallback: true,
        status: "delivered",
        finalMessageSeq: 3,
        finalStatus: "completed",
        attempts: 1,
        deliveredAt: tenDaysAgo,
      },
      createdAt: tenDaysAgo,
      updatedAt: tenDaysAgo,
    };
    // 4) 超 7 天终态 schedule -> 应被安全淘汰
    f.tasks[`${groupId}:4`] = {
      identity: { taskId: `${groupId}:4`, groupId, rootSeq: 4, origin: "schedule", scheduleRunId: "sched-old-1" },
      revision: 1,
      nextWaveOrdinal: 2,
      mode: "enforced",
      status: "completed",
      resultMessageSeqs: [],
      pendingAskSeqs: [],
      waves: {},
      intents: [],
      createdAt: tenDaysAgo,
      updatedAt: tenDaysAgo,
    };
  }, true);

  await ledger.ensureCapacity();
  const after = await ledger.read();
  assert.equal(after.tasks[`${groupId}:1`], undefined, "超 7 天 interrupted_by_restart 应已归档淘汰");
  assert.ok(after.tasks[`${groupId}:2`], "7 天内 interrupted_by_restart 必须保留");
  assert.equal(after.tasks[`${groupId}:3`], undefined, "已送达回传的 dispatch 终态应已归档淘汰");
  assert.ok(after.archivedExternalIds?.includes("dispatch:disp-old-1"));
});

test("routeGroupMessage：单成员群无多卡待拍板时 0ms 确定性直通，绝不调用 LLM", async () => {
  const soleMember: BotGroupMemberBinding = {
    botId: "bot-only",
    role: "dev",
    handle: "backend",
    focus: "后端",
  };
  let llmCalled = false;
  const decision = await routeGroupMessage({
    group: sampleGroup({ members: [soleMember] }),
    availableMembers: [soleMember],
    memberNamesByBotId: new Map([["bot-only", "资深后端"]]),
    content: "帮我检查一下接口性能",
    recentMessages: [],
    pendingAsks: [],
    globalSettings: {
      routeModel: { providerConfigId: "p-1", model: "gpt-4o-mini" },
    },
    providers: {
      list: () => [],
      get: () => {
        llmCalled = true;
        return undefined;
      },
    },
  });

  assert.equal(llmCalled, false);
  assert.deepEqual(decision.targetBotIds, ["bot-only"]);
  assert.equal(decision.reason, "claim");
});

test("handleFilesystemRoutes /filesystem/read 对超 2MB 文件返回 HTTP 413 与 document_too_large", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-fs-route-413-"));
  t.after(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });
  await fs.writeFile(path.join(dir, "huge.txt"), "x".repeat(2 * 1_048_576 + 10), "utf8");

  let statusCode = 0;
  let bodyText = "";
  const mockRes = {
    writeHead(code: number) {
      statusCode = code;
      return this;
    },
    end(chunk?: string | Buffer) {
      bodyText = chunk ? String(chunk) : "";
      return this;
    },
  } as unknown as http.ServerResponse;

  const query = `/filesystem/read?workspacePath=${encodeURIComponent(dir)}&path=${encodeURIComponent("huge.txt")}`;
  const ctx: GatewayHttpRequestContext = {
    req: { headers: { host: "127.0.0.1:8787" } } as http.IncomingMessage,
    res: mockRes,
    url: query,
    requestUrl: new URL(`http://127.0.0.1:8787${query}`),
    pathname: "/filesystem/read",
    method: "GET",
    authorizedAsUser: true,
    authorizedAsBoard: false,
  };

  const handled = await handleFilesystemRoutes(ctx, {
    allowedFilesystemRoots: [dir],
    getBuiltinReadonlyRoots: () => [],
    config: { dataDir: path.join(dir, ".gateway-data"), allowLocalAppOpen: false },
  } as unknown as GatewayRouteDeps);

  assert.equal(handled, true);
  assert.equal(statusCode, 413);
  const parsed = JSON.parse(bodyText) as { error: string; message: string };
  assert.equal(parsed.error, "document_too_large");
});
