import assert from "node:assert/strict";
import test from "node:test";
import {
  createProxyFetch,
  GatewayProxyDispatcher,
  getActiveProxyDispatcher,
  installDispatcher,
} from "./network-proxy-dispatcher.js";
import { callLightweightProvider } from "./lightweight-llm-client.js";
import { generateAiDraftJson, resetAiDraftGuardsForTests } from "./ai-draft-generator.js";
import { apiProbe } from "./model-speed-test-api.js";
import type { StoredProviderConfig } from "./provider-config.js";

test("PATROL-54: createProxyFetch 绑定活跃 GatewayProxyDispatcher，noProxy 走直连，覆盖 AI 草稿/轻量 LLM/测速入口", async (t) => {
  const previous = getActiveProxyDispatcher();
  const dispatcher = new GatewayProxyDispatcher({
    mode: "manual",
    httpProxy: "http://127.0.0.1:7890",
    httpsProxy: "http://127.0.0.1:7890",
    allProxy: "",
    username: "",
    password: "",
    noProxy: ["127.0.0.1", "localhost", "internal.local"],
    bypassPrivateNetworks: true,
    proxyRelayWs: false,
    updatedAt: "",
  });
  installDispatcher(dispatcher);
  t.after(() => {
    if (previous) installDispatcher(previous);
    void dispatcher.drain();
    resetAiDraftGuardsForTests();
  });

  assert.equal(getActiveProxyDispatcher(), dispatcher);

  // 1. 代理路由校验：外网走代理池，noProxy 走直连 directAgent
  const externalPool = dispatcher.forUrl(new URL("https://api.openai.com/v1/chat/completions"));
  const bypassPool = dispatcher.forUrl(new URL("http://internal.local/v1/chat/completions"));
  assert.notEqual(externalPool, bypassPool);

  // 2. createProxyFetch 自动注入 dispatcher，且尊重显式传入的 dispatcher
  const seenInits: Array<Record<string, unknown> | undefined> = [];
  const stubBaseFetch = (async (_url: unknown, init?: RequestInit) => {
    seenInits.push(init as Record<string, unknown> | undefined);
    return new Response(JSON.stringify({
      choices: [{ message: { content: "{\"ok\":true}" } }],
    }), { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;

  const proxiedFetch = createProxyFetch(stubBaseFetch);
  await proxiedFetch("https://api.openai.com/v1/chat/completions", { method: "POST" });
  assert.equal(seenInits.at(-1)?.dispatcher, dispatcher);

  const customDispatcher = { custom: true };
  await proxiedFetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    dispatcher: customDispatcher,
  } as RequestInit);
  assert.equal(seenInits.at(-1)?.dispatcher, customDispatcher);

  // 3. callLightweightProvider / generateAiDraftJson / probeApi 均通过全局 fetch(createProxyFetch) 注入 dispatcher
  const originalGlobalFetch = globalThis.fetch;
  const captured: Array<{ url: string; dispatcher: unknown }> = [];
  globalThis.fetch = (async (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
    captured.push({ url: String(url), dispatcher: (init as Record<string, unknown> | undefined)?.dispatcher });
    return new Response(JSON.stringify({
      choices: [{ message: { content: "{\"title\":\"hello\"}" } }],
    }), { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;

  try {
    const provider: StoredProviderConfig = {
      id: "p-proxy",
      type: "openai-compatible",
      displayName: "ProxyTest",
      providerName: "proxytest",
      baseUrl: "https://api.example.com/v1",
      apiKey: "sk-test",
      models: ["gpt-4o-mini"],
      defaultModel: "gpt-4o-mini",
      enabled: true,
      order: 0,
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    };

    await callLightweightProvider({
      provider,
      model: "gpt-4o-mini",
      instructions: "sys",
      userPrompt: "hi",
      signal: AbortSignal.timeout(5000),
    });
    assert.equal(captured.at(-1)?.dispatcher, dispatcher);

    resetAiDraftGuardsForTests();
    await generateAiDraftJson({
      instructions: "return json",
      userPrompt: "make draft",
      providers: {
        list: () => [provider],
        getStoredSnapshot: (id) => (id === provider.id ? provider : undefined),
      },
    });
    assert.equal(captured.at(-1)?.dispatcher, dispatcher);

    const meter = {
      result: { mode: "api_stream" },
      delta() {},
      thinkingDelta() {},
      usage() {},
    };
    await apiProbe({
      provider,
      model: "gpt-4o-mini",
      signal: AbortSignal.timeout(5000),
      meter: meter as never,
    });
    assert.equal(captured.at(-1)?.dispatcher, dispatcher);
  } finally {
    globalThis.fetch = originalGlobalFetch;
  }
});
