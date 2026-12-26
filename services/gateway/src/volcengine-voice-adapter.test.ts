import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { loadGatewayConfig } from "./config.js";
import { OfficeBootstrapStore } from "./office/office-bootstrap.js";
import { handleOfficeRoutes } from "./office/office-routes.js";
import {
  buildVolcengineAuthHeaders,
  VOLCENGINE_TTS_MAX_BYTES,
} from "./office/voice-adapters/volcengine-voice-adapter.js";
import {
  buildSilentProbeWavBuffer,
  defaultVoiceProtocolRegistry,
  recommendVoiceProvider,
} from "./office/voice-protocol-adapters.js";
import {
  assertSafeVoiceEndpoint,
  OfficeVoiceProvider,
  testVoiceServiceProviderConfig,
} from "./office/voice-provider.js";
import { GatewayPersistence } from "./persistence.js";
import {
  buildProviderConfigSummary,
  isChatProviderType,
  isProviderRuntimeEnabled,
  type VoiceServiceProviderConfig,
} from "./provider-config.js";
import { enabledAgentProviders } from "./provider-protocol.js";
import { buildRuntimeModelCatalogFromProviders } from "./runtime-models.js";
import { UnifiedProviderConfigService } from "./unified-provider-config-service.js";

function makeFakeMp3Buffer(size = 256): Buffer {
  const buf = Buffer.alloc(Math.max(128, size), 0x55);
  buf[0] = 0x49; // I
  buf[1] = 0x44; // D
  buf[2] = 0x33; // 3
  return buf;
}

test("volcengine-adapter: 单 X-Api-Key 与 AppID+Access Key 双模式鉴权头自动适配", () => {
  const singleKeyHeaders = buildVolcengineAuthHeaders(
    { apiKey: "vk-single-key", voiceConfig: { ttsResourceId: "seed-tts-2.0" } },
    "tts",
  );
  assert.equal(singleKeyHeaders["X-Api-Key"], "vk-single-key");
  assert.equal(singleKeyHeaders["X-Api-App-Id"], undefined);
  assert.equal(singleKeyHeaders["X-Api-Access-Key"], undefined);
  assert.equal(singleKeyHeaders["X-Api-Resource-Id"], "seed-tts-2.0");
  assert.ok(singleKeyHeaders["X-Api-Request-Id"]);

  const dualTtsHeaders = buildVolcengineAuthHeaders(
    { apiKey: "vk-access-key", voiceConfig: { appId: "123456", ttsResourceId: "seed-tts-1.0" } },
    "tts",
  );
  assert.equal(dualTtsHeaders["X-Api-App-Id"], "123456");
  assert.equal(dualTtsHeaders["X-Api-Access-Key"], "vk-access-key");
  assert.equal(dualTtsHeaders["X-Api-Key"], undefined);
  assert.equal(dualTtsHeaders["X-Api-Resource-Id"], "seed-tts-1.0");

  const dualAsrHeaders = buildVolcengineAuthHeaders(
    { apiKey: "vk-access-key", voiceConfig: { appId: "123456", asrResourceId: "volc.seedasr.auc" } },
    "asr",
  );
  assert.equal(dualAsrHeaders["X-Api-App-Key"], "123456");
  assert.equal(dualAsrHeaders["X-Api-Access-Key"], "vk-access-key");
  assert.equal(dualAsrHeaders["X-Api-Resource-Id"], "volc.seedasr.auc");
});

test("volcengine-adapter: V3 HTTP 单向流 TTS 累加音频与 10MB 防 OOM 拦截", async () => {
  const adapter = defaultVoiceProtocolRegistry.get("volcengine");
  const mp3 = makeFakeMp3Buffer(256);
  const part1 = mp3.subarray(0, 128).toString("base64");
  const part2 = mp3.subarray(128).toString("base64");

  const captured: Array<{ url: string; headers: Record<string, string>; body: any }> = [];
  const mockFetch: typeof fetch = async (input, init) => {
    captured.push({
      url: String(input),
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: JSON.parse(String(init?.body ?? "{}")),
    });
    const jsonl = [
      JSON.stringify({ code: 0, data: part1 }),
      JSON.stringify({ code: 0, data: part2 }),
      JSON.stringify({ code: 20000000, message: "ok" }),
    ].join("\n");
    return new Response(jsonl, { status: 200, headers: { "content-type": "application/json" } });
  };

  const res = await adapter.synthesizeTts({
    target: {
      providerLabel: "豆包语音",
      protocol: "volcengine",
      apiKey: "vk-test",
      endpoint: "https://openspeech.bytedance.com",
      voiceConfig: { ttsResourceId: "seed-tts-2.0" },
      asrModel: "bigmodel",
      ttsModel: "doubao-seed-tts-2.0",
      voiceId: "zh_female_tianmeitaozi_uranus_bigtts",
      speed: 1.25,
      asrLanguage: "zh-CN",
      hotwords: [],
    },
    spokenText: "你好世界",
    fetchFn: mockFetch,
    assertSafeEndpoint: assertSafeVoiceEndpoint,
    signal: AbortSignal.timeout(5_000),
  });

  assert.equal(captured.length, 1);
  assert.equal(captured[0]!.url, "https://openspeech.bytedance.com/api/v3/tts/unidirectional");
  assert.equal(captured[0]!.body.req_params.audio_params.speech_rate, 25);
  assert.equal(res.contentType, "audio/mpeg");
  assert.deepEqual(res.data, mp3);

  // 超 10 MB 拦截
  const hugeChunk = Buffer.alloc(Math.floor(VOLCENGINE_TTS_MAX_BYTES / 2) + 1024, 0xaa).toString("base64");
  const oomFetch: typeof fetch = async () =>
    new Response(
      `${JSON.stringify({ code: 0, data: hugeChunk })}\n${JSON.stringify({ code: 0, data: hugeChunk })}\n`,
      { status: 200 },
    );
  await assert.rejects(
    () =>
      adapter.synthesizeTts({
        target: {
          providerLabel: "豆包语音",
          protocol: "volcengine",
          apiKey: "vk-test",
          endpoint: "https://openspeech.bytedance.com",
          asrModel: "bigmodel",
          ttsModel: "doubao-seed-tts-2.0",
          voiceId: "zh_female_tianmeitaozi_uranus_bigtts",
          speed: 1,
          asrLanguage: "zh-CN",
          hotwords: [],
        },
        spokenText: "超长音频测试",
        fetchFn: oomFetch,
        assertSafeEndpoint: assertSafeVoiceEndpoint,
        signal: AbortSignal.timeout(5_000),
      }),
    (err: any) => err?.errorCode === "VOICE_TTS_RESPONSE_TOO_LARGE",
  );
});

test("volcengine-adapter: 极速版 ASR 探针兼容静音码 20000003 且正确映射 45000000/45000030 业务错误码", async () => {
  const adapter = defaultVoiceProtocolRegistry.get("volcengine");
  const probeWav = buildSilentProbeWavBuffer(300);

  // 静音码 20000003 -> 探针连通成功
  const silentRes = await adapter.transcribeShort({
    target: {
      providerLabel: "豆包语音",
      protocol: "volcengine",
      apiKey: "vk-test",
      endpoint: "https://openspeech.bytedance.com",
      asrModel: "bigmodel",
      ttsModel: "doubao-seed-tts-2.0",
      voiceId: "zh_female_tianmeitaozi_uranus_bigtts",
      speed: 1,
      asrLanguage: "zh-CN",
      hotwords: [],
    },
    audioBuffer: probeWav,
    mimeType: "audio/wav",
    format: "wav",
    fileName: "probe.wav",
    isProbe: true,
    fetchFn: async () =>
      new Response(JSON.stringify({ result: { text: "" } }), {
        status: 200,
        headers: { "x-api-status-code": "20000003" },
      }),
    assertSafeEndpoint: assertSafeVoiceEndpoint,
    signal: AbortSignal.timeout(5_000),
  });
  assert.equal(silentRes.transcript, "");

  // 正常识别 20000000
  const okRes = await adapter.transcribeShort({
    target: {
      providerLabel: "豆包语音",
      protocol: "volcengine",
      apiKey: "vk-test",
      endpoint: "https://openspeech.bytedance.com",
      asrModel: "bigmodel",
      ttsModel: "doubao-seed-tts-2.0",
      voiceId: "zh_female_tianmeitaozi_uranus_bigtts",
      speed: 1,
      asrLanguage: "zh-CN",
      hotwords: [],
    },
    audioBuffer: probeWav,
    mimeType: "audio/wav",
    format: "wav",
    fileName: "speech.wav",
    fetchFn: async () =>
      new Response(JSON.stringify({ result: { text: "今天下午三点开评审会。" } }), {
        status: 200,
        headers: { "x-api-status-code": "20000000" },
      }),
    assertSafeEndpoint: assertSafeVoiceEndpoint,
    signal: AbortSignal.timeout(5_000),
  });
  assert.equal(okRes.transcript, "今天下午三点开评审会。");

  // 45000000 鉴权/资源无权限
  await assert.rejects(
    () =>
      adapter.transcribeShort({
        target: {
          providerLabel: "豆包语音",
          protocol: "volcengine",
          apiKey: "vk-bad",
          endpoint: "https://openspeech.bytedance.com",
          asrModel: "bigmodel",
          ttsModel: "doubao-seed-tts-2.0",
          voiceId: "zh_female_tianmeitaozi_uranus_bigtts",
          speed: 1,
          asrLanguage: "zh-CN",
          hotwords: [],
        },
        audioBuffer: probeWav,
        mimeType: "audio/wav",
        format: "wav",
        fileName: "probe.wav",
        fetchFn: async () =>
          new Response(JSON.stringify({ message: "unauthorized" }), {
            status: 403,
            headers: { "x-api-status-code": "45000000" },
          }),
        assertSafeEndpoint: assertSafeVoiceEndpoint,
        signal: AbortSignal.timeout(5_000),
      }),
    (err: any) => err?.errorCode === "VOICE_AUTH_INVALID" && err?.statusCode === 403,
  );

  // 45000030 限流/配额不足
  await assert.rejects(
    () =>
      adapter.transcribeShort({
        target: {
          providerLabel: "豆包语音",
          protocol: "volcengine",
          apiKey: "vk-quota",
          endpoint: "https://openspeech.bytedance.com",
          asrModel: "bigmodel",
          ttsModel: "doubao-seed-tts-2.0",
          voiceId: "zh_female_tianmeitaozi_uranus_bigtts",
          speed: 1,
          asrLanguage: "zh-CN",
          hotwords: [],
        },
        audioBuffer: probeWav,
        mimeType: "audio/wav",
        format: "wav",
        fileName: "probe.wav",
        fetchFn: async () =>
          new Response(JSON.stringify({ code: 45000030 }), {
            status: 200,
            headers: { "x-api-status-code": "45000030" },
          }),
        assertSafeEndpoint: assertSafeVoiceEndpoint,
        signal: AbortSignal.timeout(5_000),
      }),
    (err: any) => err?.errorCode === "VOICE_QUOTA_EXCEEDED" && err?.statusCode === 429,
  );
});

test("voice-service Provider: CRUD 脱敏、SSRF 阻断、/api/models/catalog 零污染与草稿双项探针", async (t) => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-voice-provider-"));
  t.after(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  const persistence = new GatewayPersistence(tmpDir);
  const service = new UnifiedProviderConfigService(persistence);

  // 1) 创建火山豆包 voice-service
  const created = service.create({
    type: "voice-service",
    displayName: "火山豆包语音",
    voiceProtocol: "volcengine",
    apiKey: "vk-secret-123456",
    voiceSecrets: { auxSecret: "aux-top-secret" },
    voiceConfig: {
      appId: "app-9988",
      ttsResourceId: "seed-tts-2.0",
      asrResourceId: "volc.bigasr.auc_turbo",
      defaultVoiceId: "zh_female_tianmeitaozi_uranus_bigtts",
    },
  });

  assert.equal(created.type, "voice-service");
  assert.equal(created.serviceCategory, "voice");
  assert.equal(created.sessionProvider, undefined);
  assert.equal(created.hasApiKey, true);
  assert.equal(created.hasVoiceSecret, true);
  assert.equal(created.baseUrl, "https://openspeech.bytedance.com");
  assert.equal(JSON.stringify(created).includes("vk-secret-123456"), false);
  assert.equal(JSON.stringify(created).includes("aux-top-secret"), false);

  // 2) SSRF 阻断：禁止 169.254.169.254 等云元数据地址
  assert.throws(
    () =>
      service.create({
        type: "voice-service",
        displayName: "恶意地址",
        voiceProtocol: "openai-compatible",
        baseUrl: "http://169.254.169.254/latest/meta-data",
        apiKey: "sk-test",
      }),
    (err: any) => err?.errorCode === "INVALID_VOICE_ENDPOINT",
  );

  // 3) 拒绝 voiceConfig 未知键
  assert.throws(
    () =>
      service.create({
        type: "voice-service",
        displayName: "非法字段",
        voiceProtocol: "volcengine",
        apiKey: "sk-test",
        voiceConfig: { unknownField: "bad" },
      }),
    /voice_service_config_field_unknown/,
  );

  // 4) 同时创建一个对话类 openai-compatible Provider，验证 /api/models/catalog 100% 隔离 voice-service
  const chatProvider = service.create({
    type: "openai-compatible",
    displayName: "百炼对话",
    providerName: "bailian_chat",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    apiKey: "sk-bailian-chat",
    models: ["qwen-max"],
    defaultModel: "qwen-max",
  });
  assert.equal(chatProvider.serviceCategory, "llm");
  assert.equal(chatProvider.sessionProvider, "codex");

  const allStored = service.list().map((s) => service.getStored(s.id)!);
  const catalog = buildRuntimeModelCatalogFromProviders(allStored, loadGatewayConfig({}));
  assert.equal(catalog.providers.some((p) => p.providerConfigId === created.id), false);
  assert.equal(catalog.providers.some((p) => p.providerConfigId === chatProvider.id), true);
  assert.equal(isChatProviderType("voice-service"), false);
  assert.equal(isProviderRuntimeEnabled(service.getStored(created.id)!), true);
  assert.deepEqual(enabledAgentProviders(allStored), ["codex"]);

  // 5) recommendVoiceProvider 优先推荐专属 voice-service
  const recommended = recommendVoiceProvider(allStored);
  assert.equal(recommended?.provider.id, created.id);
  assert.equal(recommended?.protocol, "volcengine");

  // 6) 注册 runtimeTester 并通过 test() 与 testDraft() 跑双项探针
  const mp3 = makeFakeMp3Buffer(256);
  const mockFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes("/api/v3/auc/bigmodel/recognize/flash")) {
      return new Response(JSON.stringify({ result: { text: "" } }), {
        status: 200,
        headers: { "x-api-status-code": "20000003" },
      });
    }
    if (url.includes("/api/v3/tts/unidirectional")) {
      return new Response(
        `${JSON.stringify({ code: 0, data: mp3.toString("base64") })}\n${JSON.stringify({ code: 20000000 })}\n`,
        { status: 200 },
      );
    }
    return new Response("not found", { status: 404 });
  };
  service.registerRuntimeTester("voice-service", (provider) =>
    testVoiceServiceProviderConfig(provider, { fetchImpl: mockFetch }),
  );

  const savedTestRes = await service.test(created.id, {});
  assert.equal(savedTestRes.ok, true);
  assert.equal(savedTestRes.details?.asr?.ok, true);
  assert.equal(savedTestRes.details?.tts?.ok, true);

  const draftTestRes = await service.testDraft({
    type: "voice-service",
    displayName: "草稿豆包",
    voiceProtocol: "volcengine",
    apiKey: "vk-draft-key",
    voiceConfig: { ttsResourceId: "seed-tts-2.0", asrResourceId: "volc.bigasr.auc_turbo" },
  });
  assert.equal(draftTestRes.ok, true);
  assert.equal(draftTestRes.details?.asr?.ok, true);
  assert.equal(draftTestRes.details?.tts?.ok, true);

  // 7) 硅基流动 / OpenAI 兼容透传自定义音色 ID
  let capturedOpenAiVoice = "";
  const sfConfig: VoiceServiceProviderConfig = {
    id: "sf-1",
    type: "voice-service",
    voiceProtocol: "openai-compatible",
    displayName: "硅基流动",
    enabled: true,
    baseUrl: "https://api.siliconflow.cn/v1",
    apiKey: "sk-sf-key",
    voiceConfig: {
      defaultAsrModel: "FunAudioLLM/SenseVoiceSmall",
      defaultTtsModel: "FunAudioLLM/CosyVoice2-0.5B",
      defaultVoiceId: "speech:my-custom-cloned-voice:xyz123",
    },
    models: [],
    defaultModel: "",
    modelsSource: "manual",
    updatedAt: new Date().toISOString(),
    order: 1,
  };
  const sfSummary = buildProviderConfigSummary(sfConfig);
  assert.equal(sfSummary.serviceCategory, "voice");
  const sfRes = await testVoiceServiceProviderConfig(sfConfig, {
    fetchImpl: async (input, init) => {
      const url = String(input);
      if (url.endsWith("/audio/transcriptions")) {
        return new Response(JSON.stringify({ text: "" }), { status: 200 });
      }
      if (url.endsWith("/audio/speech")) {
        const body = JSON.parse(String(init?.body ?? "{}"));
        capturedOpenAiVoice = body.voice;
        return new Response(new Uint8Array(mp3), { status: 200, headers: { "content-type": "audio/mpeg" } });
      }
      return new Response("not found", { status: 404 });
    },
  });
  assert.equal(sfRes.ok, true);
  assert.equal(capturedOpenAiVoice, "speech:my-custom-cloned-voice:xyz123");

  // 8) /office/voice/presets 返回 voicePresets + voiceServiceTemplates，且 OfficeVoiceProvider 兼容火山绑定
  const bootstrapStore = new OfficeBootstrapStore(tmpDir);
  const presetsResp = await handleOfficeRoutes(
    {
      method: "GET",
      pathname: "/office/voice/presets",
      searchParams: new URLSearchParams(),
      authorized: true,
      readBody: async () => ({}),
    },
    { bootstrapStore } as any,
  );
  assert.equal(presetsResp?.statusCode, 200);
  const presetsBody = presetsResp?.body as any;
  assert.ok(presetsBody.voicePresets.some((p: any) => p.protocol === "volcengine"));
  assert.ok(presetsBody.voiceServiceTemplates.some((tpl: any) => tpl.id === "volcengine"));
  assert.ok(presetsBody.voiceServiceTemplates.some((tpl: any) => tpl.id === "siliconflow"));

  const voiceProvider = new OfficeVoiceProvider(tmpDir, bootstrapStore, {
    getProvider: (id) => service.getStored(id),
    adapters: { fetchImpl: mockFetch },
  });
  await bootstrapStore.updateVoiceConfig(
    {
      asrProviderConfigId: created.id,
      ttsProviderConfigId: created.id,
      voiceId: "zh_female_tianmeitaozi_uranus_bigtts",
    },
    (id) => service.getStored(id),
  );
  const connRes = await voiceProvider.testVoiceConnection({ scope: "all" });
  assert.equal(connRes.ok, true);
  assert.equal(connRes.protocol, "volcengine");
  assert.equal(connRes.asr?.ok, true);
  assert.equal(connRes.tts?.ok, true);
});
