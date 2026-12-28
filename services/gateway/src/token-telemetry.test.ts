import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { leaderboardRoute } from "./leaderboard-route.js";
import { tokenDays } from "./token-telemetry.js";
import { TokenTelemetryScheduler } from "./token-telemetry-scheduler.js";

const now = Date.parse("2026-12-18T15:59Z");
const row = {
  totalTokens: 100,
  inputTokens: 90,
  cachedInputTokens: 80,
  outputTokens: 10,
  reasoningOutputTokens: 0,
  turnCount: 3,
};
function collect(ms: number) {
  return tokenDays(
    {
      sessions: [],
      usageLedgerSnapshot: {
        version: 3,
        sessions: {},
        hourlyBuckets: {},
        detailedHourlyBuckets: { "2026-12-18T15:00Z": { "private-path": row } },
      },
      localHistory: [
        { ...row, session: "local:claude:hidden", hour: "2026-12-18T14:00Z", model: "private-model" },
      ],
    },
    ms,
  );
}
const route = {
  pathname: "/console-api/leaderboard",
  authorizedAsUser: true,
  method: "GET",
  searchParams: new URLSearchParams("page=2&secret=test"),
  readBody: async () => ({ publicOptIn: true, enableTelemetry: true }),
};
function setup(statePath?: string) {
  let enabled = true;
  const calls: { url: string; init?: RequestInit }[] = [];
  const opts = {
    reportUrl: "https://example.org/relay/reports",
    statePath,
    collect,
    identity: async () => ({ installationId: "ri-private", installationSecret: "secret-token" }),
    preference: {
      getStatus: () => ({ enabled, lockedByEnv: false, tokenReportIntervalMinutes: 60 as const }),
      setEnabled: async (value: boolean) => ({
        enabled: (enabled = value),
        lockedByEnv: false,
        tokenReportIntervalMinutes: 60 as const,
      }),
    },
    request: async (url: unknown, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return Response.json({
        ok: true,
        syncedAt: new Date(now).toISOString(),
        newlyUnlockedBadges: [],
        me: null,
        profile: { publicOptIn: true },
      });
    },
  };
  return { opts, calls, service: new TokenTelemetryScheduler(opts) };
}
test("白名单、UTC+8 小时与缓存净输入，计算结果没有会话或模型信息", () => {
  const [d] = collect(now);
  assert.deepEqual(d, {
    totalTokens: 200,
    inputTokens: 20,
    outputTokens: 20,
    cacheReadTokens: 160,
    turnCount: 6,
    dayKey: "2026-12-18",
    tzOffsetMinutes: 480,
    activeHoursMask: 3 << 22,
    engineTokens: { other: 100, claude: 100 },
  });
});
test("并发单飞、60 秒冷却、跨日封存、重启不重发", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "token-cursor-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { service, calls, opts } = setup(path.join(dir, "state.json"));
  await Promise.all([service.sync(true, now), service.sync(false, now)]);
  await assert.rejects(service.sync(true, now + 1000), /sync_cooldown/);
  await service.sync(false, now + 2000);
  assert.equal(calls.length, 1);
  await service.sync(false, now + 60000);
  await new TokenTelemetryScheduler(opts).sync(false, now + 65000);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].init?.redirect, "error");
  assert.doesNotMatch(String(calls[0].init?.body), /private|secret|hidden/);
});
test("关闭时公榜无身份、同步静默、用户授权后开启，非用户不得访问", async () => {
  const { service, opts, calls } = setup();
  await opts.preference.setEnabled(false);
  await service.sync(false, now);
  await assert.rejects(service.sync(true, now), /telemetry_disabled/);
  assert.equal((await leaderboardRoute({ ...route, authorizedAsUser: false }, service))?.status, 401);
  assert.equal(calls.length, 0);
  const result = await leaderboardRoute(route, service);
  assert.equal(result?.status, 200);
  assert.doesNotMatch(JSON.stringify(calls), /secret|installation/);
  await leaderboardRoute({ ...route, method: "PATCH", pathname: route.pathname + "/profile" }, service);
  assert.equal(service.status().telemetryEnabled, true);
  assert.equal(calls[1].init?.body, '{"publicOptIn":true}');
  assert.equal(new Headers(calls[1].init?.headers).get("x-rcodex-installation-secret"), "secret-token");
});
test("断连不推进游标，身份冲突和恶意响应均不向浏览器泄漏凭据", async () => {
  const { opts } = setup();
  let attempts = 0;
  const service = new TokenTelemetryScheduler({
    ...opts,
    request: async () => {
      attempts++;
      if (attempts === 1) throw new Error("secret-token");
      if (attempts === 2) return new Response("secret-token", { status: 409 });
      return Response.json({ me: { token: "secret-token" } });
    },
  });
  await assert.rejects(service.sync(false, now));
  await assert.rejects(service.sync(false, now), /identity_conflict/);
  assert.equal(service.status().lastSyncedAt, null);
  const result = await leaderboardRoute(route, service);
  assert.equal(result?.status, 502);
  assert.doesNotMatch(JSON.stringify(result), /secret-token/);
});

test("冻结需用户授权与遥测开启，保留配额冲突码", async () => {
  const { service, opts, calls } = setup();
  const req = { ...route, method: "POST", pathname: route.pathname + "/freeze" };
  assert.equal((await leaderboardRoute({ ...req, authorizedAsUser: false }, service))?.status, 401);
  await opts.preference.setEnabled(false);
  assert.equal((await leaderboardRoute(req, service))?.status, 409);
  assert.equal(calls.length, 0);
  await opts.preference.setEnabled(true);
  assert.equal((await leaderboardRoute(req, service))?.status, 200);
  assert.match(calls[0].url, /leaderboard\/freeze$/);
  opts.request = async () => Response.json({ error: "already_frozen" }, { status: 409 });
  assert.match(
    JSON.stringify(await leaderboardRoute(req, new TokenTelemetryScheduler(opts))),
    /already_frozen/,
  );
});
test("王冠持有者头像限制为本地代理，手动同步保留失冠事件", async () => {
  const { opts } = setup();
  const hash = "b".repeat(64);
  opts.request = async () =>
    Response.json({
      ok: true,
      syncedAt: new Date(now),
      newlyUnlockedBadges: [{ stage: 3 }],
      lostCrowns: [{ crownId: "crown_daily_sovereign" }],
      crowns: [{ holders: [{ avatarMode: "custom", avatarHash: hash }] }],
    });
  const s = new TokenTelemetryScheduler(opts);
  assert.ok(
    JSON.stringify(await leaderboardRoute(route, s)).includes("/console-api/leaderboard/avatars/" + hash),
  );
  assert.equal((await s.sync(true, now)).lostCrowns.length, 1);
});

test("手动重报已同步的日累计，无用量返回空清单且不发送", async () => {
  const { service, opts, calls } = setup();
  await service.sync(false, now);
  const result = await service.sync(true, now + 1000);
  assert.equal(calls.length, 2);
  assert.deepEqual(result.reportedDays, [{ dayKey: "2026-12-18", totalTokens: 200 }]);
  opts.collect = () => [];
  assert.deepEqual((await service.sync(true, now + 61000)).reportedDays, []);
  assert.equal(calls.length, 2);
});

test("昨日旧游标升级后补报一次，迟到用量重启后仍能校正", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "token-cursor-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "state.json");
  fs.writeFileSync(file, JSON.stringify({day:"2026-12-18", total:150, sealed:"2026-12-18", syncedAt:null}));
  const { service, opts, calls } = setup(file);
  const after = now + 60000;
  await service.sync(false, after);
  assert.equal(calls.length, 1);
  opts.collect = ms => collect(ms).map(d => ({...d, totalTokens:250}));
  await new TokenTelemetryScheduler(opts).sync(false, after + 1000);
  await new TokenTelemetryScheduler(opts).sync(false, after + 2000);
  assert.equal(calls.length, 2);
  assert.equal(JSON.parse(String(calls[1].init?.body)).days[0].totalTokens, 250);
});

test("自动上报在途时手动同步重新取数", async () => {
  const {service,opts,calls} = setup();
  const request = opts.request;
  let manual!: ReturnType<typeof service.sync>;
  opts.request = async (url,init) => {
    if (!calls.length) {
      opts.collect = ms => collect(ms).map(d => ({...d,totalTokens:300}));
      manual = service.sync(true, now + 1);
    }
    return request(url,init);
  };
  await service.sync(false, now);
  assert.deepEqual((await manual).reportedDays, [{dayKey:"2026-12-18",totalTokens:300}]);
  assert.equal(calls.length,2);
});

const minute = 60_000;
function scheduled(t: import("node:test").TestContext) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now });
  t.mock.method(Math, "random", () => 0);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "token-plan-"));
  const file = path.join(dir, "state.json");
  const { opts, calls } = setup(file);
  let enabled = true;
  let interval: 60 | 180 = 60;
  const getStatus = () => ({ enabled, lockedByEnv: false, tokenReportIntervalMinutes: interval });
  let change: (status: ReturnType<typeof getStatus>) => void;
  let service: TokenTelemetryScheduler;
  function restart() {
    service?.stop();
    service = new TokenTelemetryScheduler({
      ...opts,
      preference: { ...opts.preference, getStatus, onPreferenceChange: (fn) => { change = fn; } },
    });
    service.start();
    return service;
  }
  t.after(() => {
    service?.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return {
    restart, opts, calls, file,
    due: () => JSON.parse(fs.readFileSync(file, "utf8")).nextRunAt,
    configure(value: boolean, minutes: 60 | 180) {
      enabled = value;
      interval = minutes;
      change(getStatus());
    },
    tick(ms: number) {
      t.mock.timers.tick(ms);
      return new Promise<void>((resolve) => setImmediate(resolve));
    },
  };
}

test("重启保留首次计划剩余时间，无增量也推进下一周期", async (t) => {
  const s = scheduled(t);
  s.restart();
  await s.tick(45 * minute);
  s.restart();
  await s.tick(15 * minute - 1);
  assert.equal(s.calls.length, 0);
  await s.tick(1);
  assert.equal(s.calls.length, 1);
  await s.tick(60 * minute);
  assert.equal(s.calls.length, 1);
  assert.equal(s.due(), now + 180 * minute);
});

test("旧游标已逾期多个周期，启动抖动后只补一次并遵守冷却", async (t) => {
  const s = scheduled(t);
  fs.writeFileSync(s.file, JSON.stringify({
    day: "", total: 0, syncedAt: new Date(now - 300 * minute).toISOString(), cooldown: now + minute,
  }));
  s.restart();
  await s.tick(minute - 1);
  assert.equal(s.calls.length, 0);
  await s.tick(1);
  assert.equal(s.calls.length, 1);
  assert.equal(s.due(), now + 61 * minute);
});

test("自动失败按 1、5、15 分钟退避，重启保留上限，成功恢复常规周期", async (t) => {
  const s = scheduled(t);
  const request = s.opts.request;
  let failures = 4;
  s.opts.request = async (...args) => {
    if (failures-- > 0) throw new Error("offline");
    return request(...args);
  };
  s.restart();
  await s.tick(60 * minute);
  for (const delay of [1, 5, 15, 15]) {
    assert.equal(s.due(), Date.now() + delay * minute);
    s.restart();
    await s.tick(delay * minute);
  }
  assert.equal(s.calls.length, 1);
  assert.equal(s.due(), Date.now() + 60 * minute);
});

test("手动成功和改频刷新计划，关闭后不再上报", async (t) => {
  const s = scheduled(t);
  const service = s.restart();
  await s.tick(10 * minute);
  await service.sync(true);
  assert.equal(s.due(), Date.now() + 60 * minute);
  s.configure(true, 180);
  assert.equal(s.due(), Date.now() + 180 * minute);
  s.configure(false, 180);
  await s.tick(181 * minute);
  s.restart();
  await s.tick(181 * minute);
  assert.equal(s.calls.filter((c) => c.url.includes("/telemetry/tokens")).length, 1);
});

test("停机错过多个周期只补一次，补偿前再次重启仍保留原计划", async (t) => {
  const s = scheduled(t);
  s.restart().stop();
  await s.tick(300 * minute);
  s.restart();
  await s.tick(1000);
  assert.equal(s.due(), now + 60 * minute);
  s.restart();
  await s.tick(1999);
  assert.equal(s.calls.length, 0);
  await s.tick(1);
  assert.equal(s.calls.length, 1);
  assert.equal(s.due(), Date.now() + 60 * minute);
});

test("改频后旧请求失败不能覆盖新计划", async (t) => {
  const s = scheduled(t);
  let fail!: () => void;
  s.opts.request = () => new Promise<Response>((_, reject) => {
    fail = () => reject(new Error("offline"));
  });
  s.restart();
  await s.tick(60 * minute);
  s.configure(true, 180);
  fail();
  await s.tick(1);
  assert.equal(s.due(), now + 240 * minute);
});
