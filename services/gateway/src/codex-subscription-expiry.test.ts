import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  CodexOfficialAccountService,
  parseCodexIdTokenSubscriptionActiveUntil,
} from "./codex-official-account-service.js";
import { ProviderUsageService } from "./provider-usage.js";

function encodeJwt(payload: unknown): string {
  const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${header}.${body}.sig-secret-value`;
}

function writeAuthJson(dir: string, content: unknown): string {
  fs.mkdirSync(dir, { recursive: true });
  const fp = path.join(dir, "auth.json");
  fs.writeFileSync(fp, typeof content === "string" ? content : JSON.stringify(content), "utf8");
  return fp;
}

test("parseCodexIdTokenSubscriptionActiveUntil 覆盖正常、过期、畸形与非法日期", () => {
  // 正常未来日期
  const futureToken = encodeJwt({
    "https://api.openai.com/auth": {
      chatgpt_plan_type: "plus",
      chatgpt_subscription_active_until: "2027-01-15T08:30:00+00:00",
    },
  });
  assert.equal(parseCodexIdTokenSubscriptionActiveUntil(futureToken), "2027-01-15T08:30:00.000Z");

  // 已过期日期如实透出
  const expiredToken = encodeJwt({
    "https://api.openai.com/auth": {
      chatgpt_subscription_active_until: "2025-02-01T00:00:00Z",
    },
  });
  assert.equal(parseCodexIdTokenSubscriptionActiveUntil(expiredToken), "2025-02-01T00:00:00.000Z");

  // 畸形/缺段/非 JSON/非法日期/缺失字段静默降级为 undefined
  assert.equal(parseCodexIdTokenSubscriptionActiveUntil(undefined), undefined);
  assert.equal(parseCodexIdTokenSubscriptionActiveUntil(""), undefined);
  assert.equal(parseCodexIdTokenSubscriptionActiveUntil("only-two.parts"), undefined);
  assert.equal(parseCodexIdTokenSubscriptionActiveUntil("a.!!!not-json!!!.c"), undefined);
  assert.equal(parseCodexIdTokenSubscriptionActiveUntil(encodeJwt({ sub: "u1" })), undefined);
  assert.equal(
    parseCodexIdTokenSubscriptionActiveUntil(
      encodeJwt({ "https://api.openai.com/auth": { chatgpt_subscription_active_until: "not-a-date" } }),
    ),
    undefined,
  );
  assert.equal(
    parseCodexIdTokenSubscriptionActiveUntil(
      encodeJwt({ "https://api.openai.com/auth": { chatgpt_subscription_active_until: "" } }),
    ),
    undefined,
  );
});

test("CodexOfficialAccountService 与 ProviderUsageService 透出订阅到期时间、mtimeMs 缓存刷新、API Key 省略且零 token 泄露", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "rcodex-sub-expiry-"));
  const defaultDir = path.join(root, "codex-providers", "prov-1");
  const apiKeyDir = path.join(root, "codex-providers", "prov-1__acct-key");
  const metaPath = path.join(root, "codex-official-accounts.json");

  const secretIdToken = encodeJwt({
    email: "user@example.com",
    "https://api.openai.com/auth": {
      chatgpt_plan_type: "plus",
      chatgpt_subscription_active_until: "2027-01-20T00:00:00+00:00",
    },
  });
  const secretAccessToken = encodeJwt({
    "https://api.openai.com/auth": { chatgpt_plan_type: "plus" },
  });
  const defaultAuthPath = writeAuthJson(defaultDir, {
    auth_mode: "chatgpt",
    tokens: { id_token: secretIdToken, access_token: secretAccessToken },
  });
  writeAuthJson(apiKeyDir, {
    auth_mode: "apikey",
    OPENAI_API_KEY: "sk-test-never-leak",
  });
  fs.writeFileSync(
    metaPath,
    JSON.stringify({
      version: 1,
      activeAccountId: "default",
      updatedAt: new Date().toISOString(),
      accounts: [
        {
          id: "default",
          label: "主号",
          isDefault: true,
          hasCredentials: true,
          accountType: "chatgpt",
          email: "user@example.com",
          planType: "plus",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        {
          id: "acct-key",
          label: "API Key 号",
          isDefault: false,
          hasCredentials: true,
          accountType: "apiKey",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ],
    }),
    "utf8",
  );

  try {
    let liveAccountType = "chatgpt";
    const official = new CodexOfficialAccountService({
      metadataFilePath: metaPath,
      runtime: {
        getProviderHomePath: (pid, acctId = "default") =>
          acctId === "default" ? path.join(root, "codex-providers", pid) : path.join(root, "codex-providers", `${pid}__${acctId}`),
        request: async (method) => {
          if (method === "account/read") {
            return {
              account: { type: liveAccountType, email: "user@example.com", planType: "plus" },
              requiresOpenaiAuth: true,
            };
          }
          return {};
        },
      },
    });

    // 1. getStatus 顶层与 chatgpt 槽位透出 subscriptionActiveUntil；apiKey 槽位严格省略该键且不含 token
    const state = await official.getStatus("prov-1");
    assert.equal(state.subscriptionActiveUntil, "2027-01-20T00:00:00.000Z");
    const defaultSlot = state.accounts.find((a) => a.id === "default")!;
    const keySlot = state.accounts.find((a) => a.id === "acct-key")!;
    assert.equal(defaultSlot.subscriptionActiveUntil, "2027-01-20T00:00:00.000Z");
    assert.equal("subscriptionActiveUntil" in keySlot, false, "API Key 槽位必须省略该键");
    const serializedState = JSON.stringify(state);
    assert.equal(serializedState.includes("sig-secret-value"), false);
    assert.equal(serializedState.includes(secretIdToken), false);
    assert.equal(serializedState.includes(secretAccessToken), false);

    // 2. mtimeMs 缓存命中：不改 mtimeMs 读到缓存；更新 auth.json 且推进 mtimeMs 后立即刷新
    const origReadFileSync = fs.readFileSync;
    let authReadCount = 0;
    const patchedReadFileSync: typeof fs.readFileSync = ((p: fs.PathOrFileDescriptor, ...rest: unknown[]) => {
      if (String(p) === defaultAuthPath) authReadCount += 1;
      return (origReadFileSync as (...args: unknown[]) => unknown)(p, ...rest);
    }) as typeof fs.readFileSync;
    fs.readFileSync = patchedReadFileSync;
    try {
      assert.equal(official.getSlotSubscriptionActiveUntil("prov-1", "default", "chatgpt"), "2027-01-20T00:00:00.000Z");
      assert.equal(authReadCount, 0, "同一 mtimeMs 应直接命中内存缓存");
    } finally {
      fs.readFileSync = origReadFileSync;
    }

    const updatedToken = encodeJwt({
      "https://api.openai.com/auth": {
        chatgpt_subscription_active_until: "2027-02-20T12:00:00Z",
      },
    });
    writeAuthJson(defaultDir, { auth_mode: "chatgpt", tokens: { id_token: updatedToken } });
    const bumped = new Date(Date.now() + 5_000);
    fs.utimesSync(defaultAuthPath, bumped, bumped);
    assert.equal(official.getSlotSubscriptionActiveUntil("prov-1", "default", "chatgpt"), "2027-02-20T12:00:00.000Z");

    // 3. ProviderUsageService 透出 subscriptionActiveUntil 且与 windows[].resetsAt 分离
    const fixedNowIso = new Date().toISOString();
    let mockNow = Date.now();
    const providerUsage = new ProviderUsageService(
      {
        getStoredSnapshot: () => ({
          id: "prov-1",
          type: "codex",
          displayName: "Codex 官方",
          enabled: true,
          baseUrl: "",
          model: "gpt-5",
          createdAt: fixedNowIso,
          updatedAt: fixedNowIso,
        } as never),
      },
      {
        getSnapshot: async () => ({
          supported: true,
          accountType: liveAccountType,
          planType: "plus",
          requiresOpenaiAuth: true,
          rateLimits: [{ id: "primary", primary: { usedPercent: 10, resetsAt: 1790000000 } }],
          summary: {},
          dailyUsage: [],
          fetchedAt: new Date(mockNow).toISOString(),
        }),
        getSnapshotForAccount: async () => ({
          supported: true,
          accountType: liveAccountType,
          planType: "plus",
          requiresOpenaiAuth: true,
          rateLimits: [{ id: "primary", primary: { usedPercent: 10, resetsAt: 1790000000 } }],
          summary: {},
          dailyUsage: [],
          fetchedAt: new Date(mockNow).toISOString(),
        }),
      },
      { codexOfficialAccount: official, now: () => mockNow },
    );

    const snapshots = await providerUsage.getCodexAccountSnapshots("prov-1", true);
    const snapDefault = snapshots.find((s) => s.kind === "rate-limits" && s.accountId === "default");
    const snapKey = snapshots.find((s) => s.kind === "rate-limits" && s.accountId === "acct-key");
    assert.ok(snapDefault && snapDefault.kind === "rate-limits");
    assert.equal(snapDefault.subscriptionActiveUntil, "2027-02-20T12:00:00.000Z");
    assert.equal(snapDefault.windows[0]?.resetsAt, 1790000000);
    assert.ok(snapKey && snapKey.kind === "rate-limits");
    assert.equal("subscriptionActiveUntil" in snapKey, false);

    // 4. 切到 API Key 类型后（推进时钟跨过探测冷却），立即省略 subscriptionActiveUntil
    liveAccountType = "apiKey";
    mockNow += 60_000;
    const afterKey = await providerUsage.getCodexAccountSnapshots("prov-1", true);
    const snapAfterKey = afterKey.find((s) => s.kind === "rate-limits" && s.accountId === "default");
    assert.ok(snapAfterKey && snapAfterKey.kind === "rate-limits");
    assert.equal("subscriptionActiveUntil" in snapAfterKey, false);

    // 5. 不存在 getProviderHomePath 时返回 undefined（绝不回退读 ~/.codex/auth.json）
    const noHomeOfficial = new CodexOfficialAccountService({
      runtime: { request: async () => ({ account: { type: "chatgpt" }, requiresOpenaiAuth: true }) },
    });
    assert.equal(noHomeOfficial.getSlotSubscriptionActiveUntil("prov-1", "default", "chatgpt"), undefined);

    official.shutdown();
    noHomeOfficial.shutdown();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
