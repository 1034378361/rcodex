import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import test from "node:test";
import { loadGatewayConfig, type GatewayConfig } from "./config.js";
import {
  buildConsoleQrAuthUri,
  CONSOLE_QR_CREATE_LIMIT_PER_MIN,
  CONSOLE_QR_MAX_ACTIVE_PER_IP,
  CONSOLE_QR_MAX_GLOBAL_ENTRIES,
  CONSOLE_QR_POLL_LIMIT_PER_MIN,
  CONSOLE_QR_TTL_MS,
  ConsoleQrLoginStore,
  GATEWAY_INSTANCE_ID_FILE,
  isDirectLanOrLoopbackIp,
  isDirectLanOrLoopbackRequest,
  loadOrCreateGatewayInstanceId,
  parseRequesterDeviceSummary,
  resolveConsoleQrClientContext,
  selectConsoleQrLanBaseUrl,
} from "./console-qr-login.js";
import { createQrLoginTicket } from "./qr-login-ticket.js";
import { handleConsoleQrProtectedRoutes } from "./routes/console-qr-login-routes.js";
import type {
  GatewayHttpRequestContext,
  GatewayRouteDeps,
} from "./routes/gateway-route-context.js";
import {
  handleProtocolRoute,
  handlePublicAndAuthRoutes,
} from "./routes/public-and-auth-routes.js";

function makeReq(input: {
  method?: string;
  url?: string;
  remoteAddress?: string;
  headers?: http.IncomingHttpHeaders;
  body?: unknown;
  rawBody?: string;
}): http.IncomingMessage {
  const payload = input.rawBody !== undefined
    ? input.rawBody
    : input.body !== undefined
      ? JSON.stringify(input.body)
      : undefined;
  const req = Readable.from(payload !== undefined ? [payload] : []) as unknown as http.IncomingMessage;
  (req as { method?: string }).method = input.method ?? "GET";
  (req as { url?: string }).url = input.url ?? "/";
  (req as { headers: http.IncomingHttpHeaders }).headers = input.headers ?? {};
  (req as { socket: { remoteAddress?: string } }).socket = {
    remoteAddress: input.remoteAddress ?? "127.0.0.1",
  };
  return req;
}

function makeRes() {
  let statusCode = 0;
  let headers: http.OutgoingHttpHeaders = {};
  let rawBody = "";
  const res = {
    writeHead(code: number, responseHeaders: http.OutgoingHttpHeaders = {}) {
      statusCode = code;
      headers = { ...responseHeaders };
    },
    end(chunk?: string | Buffer) {
      rawBody = chunk ? chunk.toString("utf8") : "";
    },
  } as unknown as http.ServerResponse;
  return {
    res,
    read: () => ({
      statusCode,
      headers,
      body: rawBody ? JSON.parse(rawBody) as Record<string, unknown> : undefined,
    }),
  };
}

function makeCtx(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  options: { authorizedAsUser?: boolean; authorizedAsBoard?: boolean } = {},
): GatewayHttpRequestContext {
  const url = req.url ?? "/";
  const requestUrl = new URL(url, `http://${req.headers.host ?? "127.0.0.1:8787"}`);
  return {
    req,
    res,
    url,
    requestUrl,
    pathname: requestUrl.pathname,
    method: req.method ?? "GET",
    authorizedAsUser: options.authorizedAsUser ?? false,
    authorizedAsBoard: options.authorizedAsBoard ?? false,
  };
}

function makeDeps(overrides: {
  store?: ConsoleQrLoginStore;
  gatewayInstanceId?: string;
  relayEnabled?: boolean;
  relayGatewayId?: string;
  consoleQrTrustLocalProxy?: boolean;
  host?: string;
  port?: number;
} = {}): GatewayRouteDeps {
  const config = {
    gatewayName: "Studio Gateway",
    gatewayVersion: "2.2.8",
    host: overrides.host ?? "0.0.0.0",
    port: overrides.port ?? 8787,
    authUsername: "admin",
    authPassword: "secret-password",
    authToken: "gw-secret-token-xyz",
    consoleQrTrustLocalProxy: overrides.consoleQrTrustLocalProxy ?? false,
  } as GatewayConfig;

  return {
    config,
    gatewayInstanceId: overrides.gatewayInstanceId ?? "a1b2c3d4e5f60718293a4b5c6d7e8f90",
    consoleQrLoginStore: overrides.store ?? new ConsoleQrLoginStore(),
    gatewayProtocolCapabilities: {},
    relayController: {
      getE2eePublicInfo: () => undefined,
      getStatus: () => ({
        configured: Boolean(overrides.relayGatewayId),
        enabled: Boolean(overrides.relayEnabled),
        connectionState: overrides.relayEnabled ? "connected" : "disabled",
        ...(overrides.relayGatewayId ? { gatewayId: overrides.relayGatewayId } : {}),
      }),
    } as unknown as GatewayRouteDeps["relayController"],
    unifiedProviderService: {
      getAllProviders: () => [],
    } as unknown as GatewayRouteDeps["unifiedProviderService"],
    accountProfileStore: {
      getProfile: (username: string) => ({
        username,
        displayName: "管理员",
        avatarUrl: "",
        updatedAt: "2026-12-27T00:00:00.000Z",
      }),
    } as unknown as GatewayRouteDeps["accountProfileStore"],
  } as GatewayRouteDeps;
}

test("loadOrCreateGatewayInstanceId: 持久化 32 位随机 hex 且权限为 0o600，损坏时自动重建", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rcodex-gid-"));
  try {
    const first = loadOrCreateGatewayInstanceId(tmpDir);
    assert.match(first, /^[a-f0-9]{32}$/);
    const filePath = path.join(tmpDir, GATEWAY_INSTANCE_ID_FILE);
    const stat = fs.statSync(filePath);
    assert.equal(stat.mode & 0o777, 0o600);

    const second = loadOrCreateGatewayInstanceId(tmpDir);
    assert.equal(second, first);

    fs.writeFileSync(filePath, "corrupted-id\n", "utf8");
    const rebuilt = loadOrCreateGatewayInstanceId(tmpDir);
    assert.match(rebuilt, /^[a-f0-9]{32}$/);
    assert.notEqual(rebuilt, "corrupted-id");
    assert.equal(loadOrCreateGatewayInstanceId(tmpDir), rebuilt);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("isDirectLanOrLoopbackRequest: 白名单放行直连内网/回环，Fail-Closed 拦截公网/CGNAT/反代与 Relay 头", () => {
  const allowedIps = [
    "127.0.0.1",
    "127.10.20.30",
    "::1",
    "::ffff:127.0.0.1",
    "10.0.0.8",
    "172.16.0.1",
    "172.31.255.254",
    "192.168.1.42",
    "::ffff:192.168.1.42",
    "fc00::1",
    "fd12:3456:789a::1",
    "fe80::1%eth0",
    "febf::1234",
  ];
  for (const ip of allowedIps) {
    assert.equal(isDirectLanOrLoopbackIp(ip), true, `应当放行 ${ip}`);
    assert.equal(
      isDirectLanOrLoopbackRequest({ socket: { remoteAddress: ip }, headers: {} } as http.IncomingMessage),
      true,
      `无代理头时应当放行 ${ip}`,
    );
  }

  const deniedIps = [
    undefined,
    "",
    "invalid",
    "8.8.8.8",
    "100.64.0.1",
    "100.127.255.255",
    "172.15.255.255",
    "172.32.0.1",
    "192.169.0.1",
    "169.254.1.1",
    "0.0.0.0",
    "2001:db8::1",
    "::fc00",
    "fec0::1",
    "127.0.0.1%eth0",
  ];
  for (const ip of deniedIps) {
    assert.equal(isDirectLanOrLoopbackIp(ip), false, `应当拒绝 ${String(ip)}`);
  }

  const proxyHeaders = [
    "x-rcodex-relay",
    "x-rcodex-relay-proxy",
    "x-rcodex-relay-custom",
    "x-forwarded-for",
    "x-forwarded-host",
    "x-forwarded-proto",
    "x-forwarded-prefix",
    "x-forwarded-port",
    "x-real-ip",
    "forwarded",
    "via",
    "cf-connecting-ip",
    "true-client-ip",
  ];
  for (const header of proxyHeaders) {
    // 即使来源是 127.0.0.1 且头值留空，也必须一票否决。
    assert.equal(
      isDirectLanOrLoopbackRequest({
        socket: { remoteAddress: "127.0.0.1" },
        headers: { [header]: "" },
      } as http.IncomingMessage),
      false,
      `携带 ${header} 时必须拒绝`,
    );
  }
});

test("parseRequesterDeviceSummary 与 QR payload 构建：脱敏且绝不写入 127.0.0.1 作为 lan", () => {
  assert.equal(
    parseRequesterDeviceSummary("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36"),
    "Chrome · macOS",
  );
  assert.equal(
    parseRequesterDeviceSummary("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Edg/131.0.0.0"),
    "Edge · Windows",
  );
  assert.equal(
    parseRequesterDeviceSummary("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Safari/604.1"),
    "Safari · iPhone",
  );
  assert.equal(parseRequesterDeviceSummary(undefined), "Web 浏览器");

  // 从 127.0.0.1 打开且有局域网网卡 -> 选 lan[0]
  assert.equal(
    selectConsoleQrLanBaseUrl({
      host: "0.0.0.0",
      port: 8787,
      currentOrigin: "http://127.0.0.1:8787",
      networkInterfaces: () => ({
        en0: [{
          address: "192.168.10.22",
          netmask: "255.255.255.0",
          family: "IPv4",
          mac: "00:00:00:00:00:00",
          internal: false,
          cidr: "192.168.10.22/24",
        }],
      }),
    }),
    "http://192.168.10.22:8787",
  );

  // 无局域网网卡且从 127.0.0.1 打开 -> 不返回 127.0.0.1
  assert.equal(
    selectConsoleQrLanBaseUrl({
      host: "0.0.0.0",
      port: 8787,
      currentOrigin: "http://127.0.0.1:8787",
      networkInterfaces: () => ({}),
    }),
    undefined,
  );

  const uri = buildConsoleQrAuthUri({
    challengeId: "abcDEF0123456789_-XY",
    gatewayInstanceId: "a1b2c3d4e5f60718293a4b5c6d7e8f90",
    lanBaseUrl: "http://127.0.0.1:8787",
    relayGatewayId: "gw-0123456789abcdef",
    gatewayName: "我的 Mac",
  });
  const parsed = new URL(uri);
  assert.equal(parsed.protocol, "rcodex-gateway:");
  assert.equal(parsed.host, "console-auth");
  assert.equal(parsed.searchParams.get("v"), "1");
  assert.equal(parsed.searchParams.get("cid"), "abcDEF0123456789_-XY");
  assert.equal(parsed.searchParams.get("gid"), "a1b2c3d4e5f60718293a4b5c6d7e8f90");
  assert.equal(parsed.searchParams.get("lan"), null);
  assert.equal(parsed.searchParams.get("rid"), "gw-0123456789abcdef");
  assert.equal(parsed.searchParams.get("name"), "我的 Mac");
});

test("ConsoleQrLoginStore: 状态机单次原子消费、防枚举、TTL、单 IP 3 活跃与全局 256 上限", () => {
  let nowMs = Date.UTC(2026, 11, 27, 8, 0, 0);
  const store = new ConsoleQrLoginStore({ now: () => nowMs });

  const c1 = store.createChallenge({
    requesterIp: "::ffff:192.168.1.10",
    requesterDevice: "Chrome · macOS",
    gatewayName: "Home",
  });
  assert.equal(c1.expiresInSeconds, 120);

  // 错误 pollSecret 与不同来源 IP 一律返回 challenge_not_found
  assert.deepEqual(
    store.pollChallenge({
      challengeId: c1.challengeId,
      pollSecret: "wrong-secret",
      requesterIp: "192.168.1.10",
    }),
    { ok: false, error: "challenge_not_found" },
  );
  assert.deepEqual(
    store.pollChallenge({
      challengeId: c1.challengeId,
      pollSecret: c1.pollSecret,
      requesterIp: "192.168.1.99",
    }),
    { ok: false, error: "challenge_not_found" },
  );

  assert.equal(
    store.pollChallenge({
      challengeId: c1.challengeId,
      pollSecret: c1.pollSecret,
      requesterIp: "192.168.1.10",
    }).ok,
    true,
  );

  // inspect -> scanned -> approve -> poll approved -> replay consumed
  const inspected = store.inspectChallenge(c1.challengeId);
  assert.equal(inspected.ok, true);
  if (inspected.ok) {
    assert.equal(inspected.challenge.status, "scanned");
    assert.equal(inspected.challenge.requesterIp, "192.168.1.10");
  }

  const approved = store.decideChallenge(c1.challengeId, "approve");
  assert.deepEqual(approved, { ok: true, challengeId: c1.challengeId, status: "approved" });

  // 已决议后不可再 inspect / decide
  assert.deepEqual(store.inspectChallenge(c1.challengeId), { ok: false, error: "challenge_already_resolved" });
  assert.deepEqual(store.decideChallenge(c1.challengeId, "reject"), { ok: false, error: "challenge_already_resolved" });

  const firstPoll = store.pollChallenge({
    challengeId: c1.challengeId,
    pollSecret: c1.pollSecret,
    requesterIp: "192.168.1.10",
  });
  assert.equal(firstPoll.ok && firstPoll.status, "approved");

  const replayPoll = store.pollChallenge({
    challengeId: c1.challengeId,
    pollSecret: c1.pollSecret,
    requesterIp: "192.168.1.10",
  });
  assert.equal(replayPoll.ok && replayPoll.status, "consumed");

  // 120s 过期
  const c2 = store.createChallenge({ requesterIp: "192.168.1.10", gatewayName: "Home" });
  nowMs += CONSOLE_QR_TTL_MS;
  assert.deepEqual(store.inspectChallenge(c2.challengeId), { ok: false, error: "challenge_expired" });
  assert.deepEqual(store.decideChallenge(c2.challengeId, "approve"), { ok: false, error: "challenge_expired" });
  const expiredPoll = store.pollChallenge({
    challengeId: c2.challengeId,
    pollSecret: c2.pollSecret,
    requesterIp: "192.168.1.10",
  });
  assert.equal(expiredPoll.ok && expiredPoll.status, "expired");

  // 单 IP 最多保留 3 个活跃未决
  const perIpList = Array.from({ length: CONSOLE_QR_MAX_ACTIVE_PER_IP + 1 }, () =>
    store.createChallenge({ requesterIp: "10.0.0.5", gatewayName: "Home" }),
  );
  const evicted = store.pollChallenge({
    challengeId: perIpList[0]!.challengeId,
    pollSecret: perIpList[0]!.pollSecret,
    requesterIp: "10.0.0.5",
  });
  assert.equal(evicted.ok && evicted.status, "expired");
  const latest = store.pollChallenge({
    challengeId: perIpList[perIpList.length - 1]!.challengeId,
    pollSecret: perIpList[perIpList.length - 1]!.pollSecret,
    requesterIp: "10.0.0.5",
  });
  assert.equal(latest.ok && latest.status, "pending");

  // 全局上限 256
  for (let i = 0; i < CONSOLE_QR_MAX_GLOBAL_ENTRIES + 40; i += 1) {
    store.createChallenge({
      requesterIp: `10.1.${Math.floor(i / 250)}.${(i % 250) + 1}`,
      gatewayName: "Home",
    });
  }
  assert.ok(store.size <= CONSOLE_QR_MAX_GLOBAL_ENTRIES);
});

test("HTTP 路由全链路：能力探测、穿透拦截、授权/拒绝、Board Token 拒绝、429 与 /auth/qr-login 零回归", async () => {
  let nowMs = Date.UTC(2026, 11, 27, 9, 0, 0);
  const store = new ConsoleQrLoginStore({ now: () => nowMs });
  const deps = makeDeps({ store, relayEnabled: true, relayGatewayId: "gw-0123456789abcdef" });

  // /healthz 透出 gatewayInstanceId
  {
    const req = makeReq({ method: "GET", url: "/healthz" });
    const output = makeRes();
    await handlePublicAndAuthRoutes(makeCtx(req, output.res), deps);
    const result = output.read();
    assert.equal(result.statusCode, 200);
    assert.equal(result.body?.gatewayInstanceId, deps.gatewayInstanceId);
  }

  // /protocol 包含新增路由
  {
    const req = makeReq({ method: "GET", url: "/protocol" });
    const output = makeRes();
    handleProtocolRoute(makeCtx(req, output.res), deps);
    const routes = output.read().body?.httpRoutes as string[];
    assert.ok(routes.includes("/auth/console-qr/capabilities"));
    assert.ok(routes.includes("/auth/console-qr/challenges"));
    assert.ok(routes.includes("/auth/console-qr/challenges/:challengeId/poll"));
    assert.ok(routes.includes("/api/console-qr/challenges/:challengeId"));
    assert.ok(routes.includes("/api/console-qr/challenges/:challengeId/decision"));
  }

  // 公网 / 反代探测返回 { supported: false }，创建返回 403 lan_direct_required
  {
    const capReq = makeReq({
      method: "GET",
      url: "/auth/console-qr/capabilities",
      remoteAddress: "127.0.0.1",
      headers: { "x-forwarded-for": "203.0.113.9" },
    });
    const capOut = makeRes();
    await handlePublicAndAuthRoutes(makeCtx(capReq, capOut.res), deps);
    assert.equal(capOut.read().statusCode, 200);
    assert.equal(capOut.read().headers["Cache-Control"], "no-store");
    assert.deepEqual(capOut.read().body, { supported: false });

    const createReq = makeReq({
      method: "POST",
      url: "/auth/console-qr/challenges",
      remoteAddress: "127.0.0.1",
      headers: { "x-rcodex-relay": "1" },
    });
    const createOut = makeRes();
    await handlePublicAndAuthRoutes(makeCtx(createReq, createOut.res), deps);
    assert.equal(createOut.read().statusCode, 403);
    assert.equal(createOut.read().headers["Cache-Control"], "no-store");
    assert.equal(createOut.read().body?.error, "lan_direct_required");
  }

  // 局域网直连完整授权闭环
  const createReq = makeReq({
    method: "POST",
    url: "/auth/console-qr/challenges",
    remoteAddress: "192.168.1.50",
    headers: { host: "192.168.1.10:8787", "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X) Chrome/131.0" },
  });
  const createOut = makeRes();
  await handlePublicAndAuthRoutes(makeCtx(createReq, createOut.res), deps);
  const created = createOut.read();
  assert.equal(created.statusCode, 200);
  assert.equal(created.headers["Cache-Control"], "no-store");
  const challengeId = created.body?.challengeId as string;
  const pollSecret = created.body?.pollSecret as string;
  assert.ok(String(created.body?.qrSvg).includes("<svg"));
  const qrUrl = new URL(created.body?.qrUri as string);
  assert.equal(qrUrl.host, "console-auth");
  assert.equal(qrUrl.searchParams.get("rid"), "gw-0123456789abcdef");

  // Board Token / 未授权访问受保护路由一律 401
  {
    const inspectReq = makeReq({ method: "GET", url: `/api/console-qr/challenges/${challengeId}` });
    const inspectOut = makeRes();
    await handleConsoleQrProtectedRoutes(
      makeCtx(inspectReq, inspectOut.res, { authorizedAsUser: false, authorizedAsBoard: true }),
      deps,
    );
    assert.equal(inspectOut.read().statusCode, 401);
    assert.equal(inspectOut.read().body?.error, "unauthorized");

    const decisionReq = makeReq({
      method: "POST",
      url: `/api/console-qr/challenges/${challengeId}/decision`,
      body: { action: "approve" },
    });
    const decisionOut = makeRes();
    await handleConsoleQrProtectedRoutes(
      makeCtx(decisionReq, decisionOut.res, { authorizedAsUser: false, authorizedAsBoard: true }),
      deps,
    );
    assert.equal(decisionOut.read().statusCode, 401);
  }

  // App（可走 Relay/公网）拉取详情并批准
  {
    const inspectReq = makeReq({
      method: "GET",
      url: `/api/console-qr/challenges/${challengeId}`,
      remoteAddress: "203.0.113.5",
      headers: { "x-rcodex-relay": "1" },
    });
    const inspectOut = makeRes();
    await handleConsoleQrProtectedRoutes(
      makeCtx(inspectReq, inspectOut.res, { authorizedAsUser: true }),
      deps,
    );
    assert.equal(inspectOut.read().statusCode, 200);
    assert.equal(inspectOut.read().headers["Cache-Control"], "no-store");
    assert.equal(inspectOut.read().body?.status, "scanned");
    assert.equal(inspectOut.read().body?.requesterIp, "192.168.1.50");
    assert.equal(inspectOut.read().body?.requesterDevice, "Chrome · macOS");

    const decisionReq = makeReq({
      method: "POST",
      url: `/api/console-qr/challenges/${challengeId}/decision`,
      body: { action: "approve" },
    });
    const decisionOut = makeRes();
    await handleConsoleQrProtectedRoutes(
      makeCtx(decisionReq, decisionOut.res, { authorizedAsUser: true }),
      deps,
    );
    assert.equal(decisionOut.read().statusCode, 200);
    assert.deepEqual(decisionOut.read().body, { challengeId, status: "approved" });
  }

  // Console 首次轮询消费拿到 auth，第二次重放变为 consumed 且无 auth
  {
    const poll1Req = makeReq({
      method: "POST",
      url: `/auth/console-qr/challenges/${challengeId}/poll`,
      remoteAddress: "192.168.1.50",
      body: { pollSecret },
    });
    const poll1Out = makeRes();
    await handlePublicAndAuthRoutes(makeCtx(poll1Req, poll1Out.res), deps);
    assert.equal(poll1Out.read().statusCode, 200);
    assert.equal(poll1Out.read().body?.status, "approved");
    assert.equal((poll1Out.read().body?.auth as Record<string, unknown>)?.token, "gw-secret-token-xyz");

    const poll2Req = makeReq({
      method: "POST",
      url: `/auth/console-qr/challenges/${challengeId}/poll`,
      remoteAddress: "192.168.1.50",
      body: { pollSecret },
    });
    const poll2Out = makeRes();
    await handlePublicAndAuthRoutes(makeCtx(poll2Req, poll2Out.res), deps);
    assert.equal(poll2Out.read().statusCode, 200);
    assert.equal(poll2Out.read().body?.status, "consumed");
    assert.equal(poll2Out.read().body?.auth, undefined);
  }

  // 独立滑动窗口 429：create 10/min、poll 60/min
  {
    for (let i = 0; i < CONSOLE_QR_CREATE_LIMIT_PER_MIN; i += 1) {
      const req = makeReq({ method: "POST", url: "/auth/console-qr/challenges", remoteAddress: "10.9.9.1" });
      const out = makeRes();
      await handlePublicAndAuthRoutes(makeCtx(req, out.res), deps);
      assert.equal(out.read().statusCode, 200);
    }
    const blockedCreate = makeReq({ method: "POST", url: "/auth/console-qr/challenges", remoteAddress: "10.9.9.1" });
    const blockedCreateOut = makeRes();
    await handlePublicAndAuthRoutes(makeCtx(blockedCreate, blockedCreateOut.res), deps);
    assert.equal(blockedCreateOut.read().statusCode, 429);
    assert.equal(blockedCreateOut.read().body?.error, "rate_limited");
    assert.ok(blockedCreateOut.read().headers["Retry-After"]);

    for (let i = 0; i < CONSOLE_QR_POLL_LIMIT_PER_MIN; i += 1) {
      const req = makeReq({
        method: "POST",
        url: `/auth/console-qr/challenges/${challengeId}/poll`,
        remoteAddress: "10.9.9.2",
        body: { pollSecret: "missing" },
      });
      const out = makeRes();
      await handlePublicAndAuthRoutes(makeCtx(req, out.res), deps);
      assert.equal(out.read().statusCode, 404);
    }
    const blockedPoll = makeReq({
      method: "POST",
      url: `/auth/console-qr/challenges/${challengeId}/poll`,
      remoteAddress: "10.9.9.2",
      body: { pollSecret: "missing" },
    });
    const blockedPollOut = makeRes();
    await handlePublicAndAuthRoutes(makeCtx(blockedPoll, blockedPollOut.res), deps);
    assert.equal(blockedPollOut.read().statusCode, 429);
    assert.ok(blockedPollOut.read().headers["Retry-After"]);

    nowMs += 60_000;
    const recovered = makeReq({ method: "POST", url: "/auth/console-qr/challenges", remoteAddress: "10.9.9.1" });
    const recoveredOut = makeRes();
    await handlePublicAndAuthRoutes(makeCtx(recovered, recoveredOut.res), deps);
    assert.equal(recoveredOut.read().statusCode, 200);
  }

  // 现网 POST /auth/qr-login 零回归
  {
    const ticket = createQrLoginTicket({ lanBaseUrl: "http://192.168.1.10:8787" });
    const req1 = makeReq({
      method: "POST",
      url: "/auth/qr-login",
      body: { pairingToken: ticket.token, baseUrl: "http://192.168.1.10:8787" },
    });
    const out1 = makeRes();
    await handlePublicAndAuthRoutes(makeCtx(req1, out1.res), deps);
    assert.equal(out1.read().statusCode, 200);
    assert.equal(out1.read().body?.token, "gw-secret-token-xyz");

    const req2 = makeReq({
      method: "POST",
      url: "/auth/qr-login",
      body: { pairingToken: ticket.token, baseUrl: "http://192.168.1.10:8787" },
    });
    const out2 = makeRes();
    await handlePublicAndAuthRoutes(makeCtx(req2, out2.res), deps);
    assert.equal(out2.read().statusCode, 401);
    assert.equal(out2.read().body?.error, "qr_login_ticket_invalid");
  }
});

test("loadGatewayConfig: RCODEX_CONSOLE_QR_TRUST_LOCAL_PROXY 默认关闭且仅 true/1 开启", () => {
  assert.equal(loadGatewayConfig({}).consoleQrTrustLocalProxy, false);
  for (const enabledValue of ["true", "TRUE", " true ", "1", " 1 "]) {
    assert.equal(
      loadGatewayConfig({ RCODEX_CONSOLE_QR_TRUST_LOCAL_PROXY: enabledValue }).consoleQrTrustLocalProxy,
      true,
      `值 ${JSON.stringify(enabledValue)} 应开启`,
    );
  }
  for (const disabledValue of ["", "false", "0", "yes", "on", "2"]) {
    assert.equal(
      loadGatewayConfig({ RCODEX_CONSOLE_QR_TRUST_LOCAL_PROXY: disabledValue }).consoleQrTrustLocalProxy,
      false,
      `值 ${JSON.stringify(disabledValue)} 应保持关闭`,
    );
  }
});

test("resolveConsoleQrClientContext: 受信任本机反代 6 重校验放行与全量攻防拦截矩阵", () => {
  const validHeaders: http.IncomingHttpHeaders = {
    "x-real-ip": "192.168.2.50",
    "x-forwarded-for": "192.168.2.50",
    "x-forwarded-proto": "https",
    "x-forwarded-port": "8443",
  };

  // 1. trustLocalProxy=false（默认）零退化：即使回环 + 私网头也一律拒绝
  for (const remoteAddress of ["127.0.0.1", "::1", "::ffff:127.0.0.1"]) {
    assert.deepEqual(
      resolveConsoleQrClientContext({ socket: { remoteAddress }, headers: validHeaders } as http.IncomingMessage),
      { allowed: false, viaTrustedLocalProxy: false },
    );
    assert.equal(
      isDirectLanOrLoopbackRequest({ socket: { remoteAddress }, headers: validHeaders } as http.IncomingMessage),
      false,
    );
  }

  // 2. trustLocalProxy=true 放行场景
  for (const remoteAddress of ["127.0.0.1", "127.10.20.30", "::1", "::ffff:127.0.0.1"]) {
    assert.deepEqual(
      resolveConsoleQrClientContext(
        { socket: { remoteAddress }, headers: validHeaders } as http.IncomingMessage,
        { trustLocalProxy: true },
      ),
      { allowed: true, requesterIp: "192.168.2.50", viaTrustedLocalProxy: true },
    );
  }
  // 仅 X-Real-IP（无 X-Forwarded-For）且大写 Proto 放行
  assert.deepEqual(
    resolveConsoleQrClientContext(
      {
        socket: { remoteAddress: "127.0.0.1" },
        headers: { "x-real-ip": "::ffff:192.168.2.50", "x-forwarded-proto": "HTTPS" },
      } as http.IncomingMessage,
      { trustLocalProxy: true },
    ),
    { allowed: true, requesterIp: "192.168.2.50", viaTrustedLocalProxy: true },
  );
  // IPv4-mapped X-Real-IP 与 IPv4 X-Forwarded-For 归一化后一致放行
  assert.deepEqual(
    resolveConsoleQrClientContext(
      {
        socket: { remoteAddress: "::1" },
        headers: {
          "x-real-ip": "::ffff:10.0.0.9",
          "x-forwarded-for": "10.0.0.9",
          "x-forwarded-proto": "http",
        },
      } as http.IncomingMessage,
      { trustLocalProxy: true },
    ),
    { allowed: true, requesterIp: "10.0.0.9", viaTrustedLocalProxy: true },
  );
  // IPv6 ULA 私网 X-Real-IP 放行
  assert.deepEqual(
    resolveConsoleQrClientContext(
      {
        socket: { remoteAddress: "127.0.0.1" },
        headers: { "x-real-ip": "fd12:3456:789a::1", "x-forwarded-for": "FD12:3456:789A::1" },
      } as http.IncomingMessage,
      { trustLocalProxy: true },
    ),
    { allowed: true, requesterIp: "fd12:3456:789a::1", viaTrustedLocalProxy: true },
  );
  // trustLocalProxy=true 下无代理头直连仍标记 viaTrustedLocalProxy=false
  assert.deepEqual(
    resolveConsoleQrClientContext(
      { socket: { remoteAddress: "192.168.2.50" }, headers: {} } as http.IncomingMessage,
      { trustLocalProxy: true },
    ),
    { allowed: true, requesterIp: "192.168.2.50", viaTrustedLocalProxy: false },
  );

  // 3. trustLocalProxy=true 全量拒绝场景
  const deniedCases: Array<{
    name: string;
    remoteAddress?: string;
    headers: http.IncomingHttpHeaders;
  }> = [
    { name: "公网 X-Real-IP", headers: { "x-real-ip": "203.0.113.5", "x-forwarded-for": "203.0.113.5" } },
    { name: "CGNAT X-Real-IP", headers: { "x-real-ip": "100.64.0.1", "x-forwarded-for": "100.64.0.1" } },
    { name: "缺失 X-Real-IP", headers: { "x-forwarded-for": "192.168.2.50", "x-forwarded-proto": "https" } },
    { name: "非法 X-Real-IP", headers: { "x-real-ip": "not-an-ip" } },
    { name: "含逗号 X-Real-IP", headers: { "x-real-ip": "192.168.2.50, 192.168.2.51" } },
    { name: "重复 X-Real-IP 数组", headers: { "x-real-ip": ["192.168.2.50", "192.168.2.50"] } },
    { name: "大小写重复 X-Real-IP", headers: { "X-Real-IP": "192.168.2.50", "x-real-ip": "203.0.113.5" } },
    { name: "多跳私网 XFF", headers: { "x-real-ip": "192.168.2.50", "x-forwarded-for": "10.0.0.1, 192.168.2.50" } },
    { name: "多跳公网 XFF", headers: { "x-real-ip": "192.168.2.50", "x-forwarded-for": "8.8.8.8, 192.168.2.50" } },
    { name: "尾逗号 XFF", headers: { "x-real-ip": "192.168.2.50", "x-forwarded-for": "192.168.2.50," } },
    { name: "空值 XFF", headers: { "x-real-ip": "192.168.2.50", "x-forwarded-for": "   " } },
    { name: "数组 XFF", headers: { "x-real-ip": "192.168.2.50", "x-forwarded-for": ["192.168.2.50"] } },
    { name: "XFF 与 X-Real-IP 不一致", headers: { "x-real-ip": "192.168.2.50", "x-forwarded-for": "192.168.2.51" } },
    { name: "非法 X-Forwarded-Proto", headers: { ...validHeaders, "x-forwarded-proto": "ws" } },
    { name: "多值 X-Forwarded-Proto", headers: { ...validHeaders, "x-forwarded-proto": "https, http" } },
    { name: "数组 X-Forwarded-Proto", headers: { ...validHeaders, "x-forwarded-proto": ["https"] } },
    { name: "携带 x-rcodex-relay-gateway", headers: { ...validHeaders, "x-rcodex-relay-gateway": "gw-1" } },
    { name: "携带 x-rcodex-relay", headers: { ...validHeaders, "x-rcodex-relay": "" } },
    { name: "携带 forwarded", headers: { ...validHeaders, forwarded: "for=192.168.2.50" } },
    { name: "携带 via", headers: { ...validHeaders, via: "1.1 proxy" } },
    { name: "携带 cf-connecting-ip", headers: { ...validHeaders, "cf-connecting-ip": "192.168.2.50" } },
    { name: "携带 true-client-ip", headers: { ...validHeaders, "true-client-ip": "192.168.2.50" } },
    { name: "携带 x-forwarded-host", headers: { ...validHeaders, "x-forwarded-host": "192.168.1.20:8443" } },
    { name: "携带 x-forwarded-prefix", headers: { ...validHeaders, "x-forwarded-prefix": "/gw-0123456789abcdef" } },
    { name: "非 loopback 来源携带代理头", remoteAddress: "192.168.2.99", headers: validHeaders },
    { name: "公网来源携带代理头", remoteAddress: "203.0.113.5", headers: validHeaders },
  ];

  for (const testCase of deniedCases) {
    assert.deepEqual(
      resolveConsoleQrClientContext(
        {
          socket: { remoteAddress: testCase.remoteAddress ?? "127.0.0.1" },
          headers: testCase.headers,
        } as http.IncomingMessage,
        { trustLocalProxy: true },
      ),
      { allowed: false, viaTrustedLocalProxy: false },
      `应当拒绝：${testCase.name}`,
    );
  }
});

test("HTTP 路由（受信任本机反代开启）：真实私网 IP 分桶限流、同源绑定与 lanBaseUrl 防自签 :8443 污染", async () => {
  const store = new ConsoleQrLoginStore();
  const deps = makeDeps({ store, consoleQrTrustLocalProxy: true, port: 8787 });
  const proxyHeaders = (ip: string): http.IncomingHttpHeaders => ({
    host: "192.168.1.20:8443",
    "user-agent": "Mozilla/5.0 (iPad; CPU OS 18_0) Safari/604.1",
    "x-real-ip": ip,
    "x-forwarded-for": ip,
    "x-forwarded-proto": "https",
    "x-forwarded-port": "8443",
  });

  // 1. capabilities: 私网放行、公网与带中继头拒绝
  {
    const okReq = makeReq({ method: "GET", url: "/auth/console-qr/capabilities", remoteAddress: "127.0.0.1", headers: proxyHeaders("192.168.2.50") });
    const okOut = makeRes();
    await handlePublicAndAuthRoutes(makeCtx(okReq, okOut.res), deps);
    assert.deepEqual(okOut.read().body, { supported: true });

    const pubReq = makeReq({ method: "GET", url: "/auth/console-qr/capabilities", remoteAddress: "127.0.0.1", headers: proxyHeaders("203.0.113.5") });
    const pubOut = makeRes();
    await handlePublicAndAuthRoutes(makeCtx(pubReq, pubOut.res), deps);
    assert.deepEqual(pubOut.read().body, { supported: false });

    const relayReq = makeReq({
      method: "GET",
      url: "/auth/console-qr/capabilities",
      remoteAddress: "127.0.0.1",
      headers: { ...proxyHeaders("192.168.2.50"), "x-rcodex-relay-gateway": "gw-1" },
    });
    const relayOut = makeRes();
    await handlePublicAndAuthRoutes(makeCtx(relayReq, relayOut.res), deps);
    assert.deepEqual(relayOut.read().body, { supported: false });
  }

  // 2. 创建挑战：requesterIp 记录为真实私网 IP，二维码 lan 绝不写入自签 https://...:8443
  const createReq = makeReq({ method: "POST", url: "/auth/console-qr/challenges", remoteAddress: "127.0.0.1", headers: proxyHeaders("192.168.2.50") });
  const createOut = makeRes();
  await handlePublicAndAuthRoutes(makeCtx(createReq, createOut.res), deps);
  const created = createOut.read();
  assert.equal(created.statusCode, 200);
  const challengeId = created.body?.challengeId as string;
  const pollSecret = created.body?.pollSecret as string;
  const qrUrl = new URL(created.body?.qrUri as string);
  const lanParam = qrUrl.searchParams.get("lan");
  if (lanParam !== null) {
    assert.equal(new URL(lanParam).protocol, "http:");
    assert.equal(new URL(lanParam).port, "8787");
    assert.ok(!lanParam.includes("8443"));
  }

  // App 扫码详情展示真实私网 IP
  {
    const inspectReq = makeReq({ method: "GET", url: `/api/console-qr/challenges/${challengeId}` });
    const inspectOut = makeRes();
    await handleConsoleQrProtectedRoutes(makeCtx(inspectReq, inspectOut.res, { authorizedAsUser: true }), deps);
    assert.equal(inspectOut.read().statusCode, 200);
    assert.equal(inspectOut.read().body?.requesterIp, "192.168.2.50");

    const approveReq = makeReq({ method: "POST", url: `/api/console-qr/challenges/${challengeId}/decision`, body: { action: "approve" } });
    const approveOut = makeRes();
    await handleConsoleQrProtectedRoutes(makeCtx(approveReq, approveOut.res, { authorizedAsUser: true }), deps);
    assert.equal(approveOut.read().statusCode, 200);
  }

  // 3. 同源绑定：换私网 IP 轮询拒绝（404），原私网 IP 轮询成功消费
  {
    const wrongIpPoll = makeReq({
      method: "POST",
      url: `/auth/console-qr/challenges/${challengeId}/poll`,
      remoteAddress: "127.0.0.1",
      headers: proxyHeaders("192.168.2.51"),
      body: { pollSecret },
    });
    const wrongIpOut = makeRes();
    await handlePublicAndAuthRoutes(makeCtx(wrongIpPoll, wrongIpOut.res), deps);
    assert.equal(wrongIpOut.read().statusCode, 404);

    const rightIpPoll = makeReq({
      method: "POST",
      url: `/auth/console-qr/challenges/${challengeId}/poll`,
      remoteAddress: "127.0.0.1",
      headers: proxyHeaders("192.168.2.50"),
      body: { pollSecret },
    });
    const rightIpOut = makeRes();
    await handlePublicAndAuthRoutes(makeCtx(rightIpPoll, rightIpOut.res), deps);
    assert.equal(rightIpOut.read().statusCode, 200);
    assert.equal(rightIpOut.read().body?.status, "approved");
    assert.equal((rightIpOut.read().body?.auth as Record<string, unknown>)?.token, "gw-secret-token-xyz");
  }

  // 4. 分桶限流：经同一 127.0.0.1 反代，192.168.2.61 触发 429 后不影响 192.168.2.62
  {
    for (let i = 0; i < CONSOLE_QR_CREATE_LIMIT_PER_MIN; i += 1) {
      const req = makeReq({ method: "POST", url: "/auth/console-qr/challenges", remoteAddress: "127.0.0.1", headers: proxyHeaders("192.168.2.61") });
      const out = makeRes();
      await handlePublicAndAuthRoutes(makeCtx(req, out.res), deps);
      assert.equal(out.read().statusCode, 200);
    }
    const blockedReq = makeReq({ method: "POST", url: "/auth/console-qr/challenges", remoteAddress: "127.0.0.1", headers: proxyHeaders("192.168.2.61") });
    const blockedOut = makeRes();
    await handlePublicAndAuthRoutes(makeCtx(blockedReq, blockedOut.res), deps);
    assert.equal(blockedOut.read().statusCode, 429);

    const otherIpReq = makeReq({ method: "POST", url: "/auth/console-qr/challenges", remoteAddress: "127.0.0.1", headers: proxyHeaders("192.168.2.62") });
    const otherIpOut = makeRes();
    await handlePublicAndAuthRoutes(makeCtx(otherIpReq, otherIpOut.res), deps);
    assert.equal(otherIpOut.read().statusCode, 200);
  }
});
