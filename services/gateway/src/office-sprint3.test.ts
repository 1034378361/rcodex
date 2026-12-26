import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { OfficeBootstrapStore } from "./office/office-bootstrap.js";
import { OfficePackService } from "./office/office-pack-service.js";
import { handleOfficeRoutes } from "./office/office-routes.js";
import { OfficeVoiceOrchestrator } from "./office/voice-orchestrator.js";
import {
  computeTtsAudioHash,
  mapVoiceProviderError,
  OfficeVoiceProvider,
  sanitizeSpokenText,
  VOICE_MAX_AUDIO_BYTES,
} from "./office/voice-provider.js";
import { buildSilentProbeWavBuffer, polishTranscriptViaProvider } from "./office/voice-protocol-adapters.js";

function assertCleanVoiceDto(value: unknown, label: string): void {
  const s = JSON.stringify(value);
  assert.doesNotMatch(s, /\/(?:data|home|Users|tmp|var|etc|opt|mnt)\//, `${label} 不得泄露磁盘绝对路径`);
  assert.doesNotMatch(s, /sk-bailian-secret/, `${label} 不得泄露明文密钥`);
}

async function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-office-s3-"));
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

test("BE-5: POST /office/voice/dispatch 正常洗稿、缺附件提示与 3.5s 超时降级 degraded_raw", async () => {
  await withTempDir(async (dir) => {
    const bootstrapStore = new OfficeBootstrapStore(dir);
    const packService = new OfficePackService(bootstrapStore);
    const voiceProvider = new OfficeVoiceProvider(dir, bootstrapStore);

    // 1. 模拟超慢洗稿超时触发平滑降级
    const slowOrchestrator = new OfficeVoiceOrchestrator(dir, voiceProvider, {
      polishTimeoutMs: 60,
      polishTranscript: async () => {
        await new Promise((r) => setTimeout(r, 250));
        return "永远不会返回";
      },
    });
    const degraded = await handleOfficeRoutes(
      {
        method: "POST",
        pathname: "/office/voice/dispatch",
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({
          rawTranscript: "请帮我把这份表格周五前整理成汇报 PPT",
          contextMode: "global_dispatch",
          attachedArtifactIds: [],
        }),
      },
      { bootstrapStore, packService, voiceProvider, voiceOrchestrator: slowOrchestrator },
    );
    assert.equal(degraded?.statusCode, 200);
    assert.equal(degraded?.body.polishStatus, "degraded_raw");
    assert.equal(degraded?.body.polishedText, "请帮我把这份表格周五前整理成汇报 PPT");
    assert.equal(degraded?.body.routeMode, "confirm_card");
    const card = degraded?.body.confirmCard as Record<string, unknown>;
    assert.ok(typeof card.missingAttachmentWarning === "string", "未附带文件时应提醒缺少附件");
    assert.deepEqual(card.expectedFormats, ["sheet", "ppt"]);
    assert.equal(card.deadlineText, "周五前");
    assertCleanVoiceDto(degraded?.body, "dispatch degraded");

    // 2. 正常洗稿路径
    const fastOrchestrator = new OfficeVoiceOrchestrator(dir, voiceProvider, {
      polishTranscript: async () => "整理本周销售数据并输出简报",
    });
    const polished = await handleOfficeRoutes(
      {
        method: "POST",
        pathname: "/office/voice/dispatch",
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({
          rawTranscript: "那个帮我整理一下本周销售数据",
          contextMode: "chat_local",
        }),
      },
      { bootstrapStore, packService, voiceProvider, voiceOrchestrator: fastOrchestrator },
    );
    assert.equal(polished?.body.polishStatus, "polished");
    assert.equal(polished?.body.routeMode, "fill_input");
    assert.equal(polished?.body.polishedText, "整理本周销售数据并输出简报");
  });
});

test("BE-5: 声画同步脚本清洗、短音频 TTS HTTP GET（零 WS）、100MB LRU 淘汰与标准错误码", async () => {
  await withTempDir(async (dir) => {
    const cleaned = sanitizeSpokenText("## **营收总结** 增长 32% https://example.com/a\n|a|b|\n- 要点二");
    assert.ok(!cleaned.includes("**"));
    assert.ok(!cleaned.includes("##"));
    assert.ok(!cleaned.includes("https://"));
    assert.ok(!cleaned.includes("|"));

    const bootstrapStore = new OfficeBootstrapStore(dir);
    const packService = new OfficePackService(bootstrapStore);
    const voiceProvider = new OfficeVoiceProvider(dir, bootstrapStore, {
      maxCacheBytes: 120,
      adapters: {
        synthesizeTts: async ({ spokenText }) => Buffer.alloc(70, spokenText.charCodeAt(0) || 1),
      },
    });
    const deps = { bootstrapStore, packService, voiceProvider };

    // 未配置密钥时应返回标准错误码 VOICE_NOT_CONFIGURED
    const unconfigured = await handleOfficeRoutes(
      {
        method: "GET",
        pathname: "/office/voice/tts-segment/missing-hash",
        searchParams: new URLSearchParams("text=你好"),
        authorized: true,
        readBody: async () => ({}),
      },
      deps,
    );
    assert.equal(unconfigured?.statusCode, 400);
    assert.equal(unconfigured?.body.errorCode, "VOICE_NOT_CONFIGURED");

    // 写入凭据并验证脚本生成 + HTTP GET 合成 + ETag/304 + LRU 淘汰
    await bootstrapStore.writeCredentials({
      schemaVersion: 1,
      voiceApiKey: "sk-bailian-secret-1234",
      updatedAt: new Date().toISOString(),
    });

    const scriptResp = await handleOfficeRoutes(
      {
        method: "POST",
        pathname: "/office/voice/summary-script",
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({
          text: "1. 本周营收增长百分之二十。\n2. 客户续费率达到九成五。\n3. 重点跟进华南渠道交付。",
        }),
      },
      deps,
    );
    assert.equal(scriptResp?.statusCode, 200);
    const segments = scriptResp?.body.segments as Array<{ audioHash: string; spokenText: string; cached: boolean }>;
    assert.equal(segments.length, 3);
    assert.equal(segments[0]?.cached, false);

    const seg1 = await handleOfficeRoutes(
      {
        method: "GET",
        pathname: `/office/voice/tts-segment/${segments[0]!.audioHash}`,
        searchParams: new URLSearchParams(`text=${encodeURIComponent(segments[0]!.spokenText)}`),
        authorized: true,
        readBody: async () => ({}),
      },
      deps,
    );
    assert.equal(seg1?.statusCode, 200);
    assert.equal(seg1?.rawBody?.contentType, "audio/mpeg");
    assert.equal(seg1?.rawBody?.data.byteLength, 70);
    const etag = String(seg1?.rawBody?.headers?.ETag);

    // 命中强缓存 304
    const seg1NotMod = await handleOfficeRoutes(
      {
        method: "GET",
        pathname: `/office/voice/tts-segment/${segments[0]!.audioHash}`,
        searchParams: new URLSearchParams(),
        headers: { ifNoneMatch: etag },
        authorized: true,
        readBody: async () => ({}),
      },
      deps,
    );
    assert.equal(seg1NotMod?.statusCode, 304);

    // 触发第二条写入，超过 120B 上限应淘汰第一条
    await new Promise((r) => setTimeout(r, 5));
    await handleOfficeRoutes(
      {
        method: "GET",
        pathname: `/office/voice/tts-segment/${segments[1]!.audioHash}`,
        searchParams: new URLSearchParams(`text=${encodeURIComponent(segments[1]!.spokenText)}`),
        authorized: true,
        readBody: async () => ({}),
      },
      deps,
    );
    assert.ok((await voiceProvider.getCacheSizeBytes()) <= 120);
    assert.equal(await voiceProvider.getCachedTtsSegment(segments[0]!.audioHash), undefined);
    assert.ok(await voiceProvider.getCachedTtsSegment(segments[1]!.audioHash));

    // 错误码映射核验
    assert.equal(mapVoiceProviderError(Object.assign(new Error("unauth"), { status: 401 })).errorCode, "VOICE_AUTH_INVALID");
    assert.equal(mapVoiceProviderError(Object.assign(new Error("quota"), { status: 429 })).errorCode, "VOICE_QUOTA_EXCEEDED");
    assert.equal(mapVoiceProviderError(new Error("request aborted timeout")).errorCode, "VOICE_PROVIDER_TIMEOUT");
    assert.equal(mapVoiceProviderError(Object.assign(new Error("too large"), { status: 413 })).errorCode, "VOICE_AUDIO_TOO_LARGE");
  });
});

test("BE-5: 200MB 分片会议长音频转写任务与超限拦截", async () => {
  await withTempDir(async (dir) => {
    const bootstrapStore = new OfficeBootstrapStore(dir);
    await bootstrapStore.writeCredentials({
      schemaVersion: 1,
      voiceApiKey: "sk-bailian-secret-5678",
      updatedAt: new Date().toISOString(),
    });
    const packService = new OfficePackService(bootstrapStore);
    const voiceProvider = new OfficeVoiceProvider(dir, bootstrapStore, {
      adapters: {
        transcribeMeeting: async ({ onProgress }) => {
          onProgress?.(60);
          return {
            transcript: "张三：本周完成华东报价。李四：下周二对齐合同。",
            summary: "确定华东报价与合同排期。",
            speakers: [
              { id: "spk-1", name: "张三", segments: [{ startSec: 0, endSec: 8, text: "本周完成华东报价。" }] },
              { id: "spk-2", name: "李四", segments: [{ startSec: 9, endSec: 16, text: "下周二对齐合同。" }] },
            ],
            actionItems: ["下周二前对齐合同条款"],
            durationSeconds: 120,
          };
        },
      },
    });
    const voiceOrchestrator = new OfficeVoiceOrchestrator(dir, voiceProvider);
    const deps = { bootstrapStore, packService, voiceProvider, voiceOrchestrator };

    // 超 200MB 拦截 413 VOICE_AUDIO_TOO_LARGE
    const tooLarge = await handleOfficeRoutes(
      {
        method: "POST",
        pathname: "/office/voice/meeting-uploads/init",
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({ fileName: "huge.mp3", sizeBytes: VOICE_MAX_AUDIO_BYTES + 1 }),
      },
      deps,
    );
    assert.equal(tooLarge?.statusCode, 413);
    assert.equal(tooLarge?.body.errorCode, "VOICE_AUDIO_TOO_LARGE");

    // 正常分片上传 -> 启动任务 -> 轮询 completed
    const init = await handleOfficeRoutes(
      {
        method: "POST",
        pathname: "/office/voice/meeting-uploads/init",
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({ fileName: "weekly-sync.mp3", sizeBytes: 1024 }),
      },
      deps,
    );
    assert.equal(init?.statusCode, 201);
    const uploadId = String(init?.body.uploadId);
    const chunk = await handleOfficeRoutes(
      {
        method: "PUT",
        pathname: `/office/voice/meeting-uploads/${uploadId}/chunks/0`,
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({ dataBase64: Buffer.alloc(1024, 7).toString("base64") }),
      },
      deps,
    );
    assert.equal(chunk?.statusCode, 200);

    const createJob = await handleOfficeRoutes(
      {
        method: "POST",
        pathname: "/office/voice/meeting-jobs",
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({ uploadId }),
      },
      deps,
    );
    assert.equal(createJob?.statusCode, 202);
    const jobId = String((createJob?.body.job as { jobId: string }).jobId);

    let finalJob: Record<string, unknown> | undefined;
    for (let i = 0; i < 20; i += 1) {
      const poll = await handleOfficeRoutes(
        {
          method: "GET",
          pathname: `/office/voice/meeting-jobs/${jobId}`,
          searchParams: new URLSearchParams(),
          authorized: true,
          readBody: async () => ({}),
        },
        deps,
      );
      finalJob = poll?.body.job as Record<string, unknown>;
      if (finalJob?.status === "completed" || finalJob?.status === "failed") break;
      await new Promise((r) => setTimeout(r, 15));
    }
    assert.equal(finalJob?.status, "completed");
    assert.equal(finalJob?.progressPct, 100);
    assert.equal((finalJob?.speakers as unknown[]).length, 2);
    assert.deepEqual(finalJob?.actionItems, ["下周二前对齐合同条款"]);
    assertCleanVoiceDto(finalJob, "meeting job");
  });
});

test("BE-5: relay-client WS 白名单仅放行 /office/voice/asr-stream，不包含 TTS", async () => {
  const relaySource = await fs.readFile(path.join(process.cwd(), "src", "relay-client.ts"), "utf8");
  assert.ok(relaySource.includes('pathname === "/office/voice/asr-stream"'), "应放行流式 ASR WS");
  assert.ok(!relaySource.includes("tts-segment"), "TTS 严禁进入 WS 白名单");
});

test("BE-5 增量: 统一收口至 Provider 绑定（asrProviderConfigId/ttsProviderConfigId + 协议自动路由 + /office/voice/test）", async () => {
  await withTempDir(async (dir) => {
    const bootstrapStore = new OfficeBootstrapStore(dir);
    const packService = new OfficePackService(bootstrapStore);

    const mockProviders = new Map<string, Record<string, unknown>>([
      [
        "prov-bailian",
        {
          id: "prov-bailian",
          type: "openai-compatible",
          providerName: "bailian",
          displayName: "阿里云百炼",
          enabled: true,
          baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
          apiKey: "sk-bailian-unified-8888",
          models: ["paraformer-realtime-v2", "cosyvoice-v2"],
          defaultModel: "cosyvoice-v2",
          modelsSource: "manual",
          updatedAt: new Date().toISOString(),
          order: 0,
        },
      ],
      [
        "prov-openai",
        {
          id: "prov-openai",
          type: "openai-compatible",
          providerName: "openai",
          displayName: "OpenAI 语音源",
          enabled: true,
          baseUrl: "https://api.openai.example.com/v1",
          apiKey: "sk-openai-unified-9999",
          models: ["whisper-1", "tts-1"],
          defaultModel: "tts-1",
          modelsSource: "manual",
          updatedAt: new Date().toISOString(),
          order: 1,
        },
      ],
      [
        "prov-disabled",
        {
          id: "prov-disabled",
          type: "openai-compatible",
          providerName: "disabled",
          displayName: "已停用模型源",
          enabled: false,
          baseUrl: "https://disabled.example.com/v1",
          apiKey: "sk-disabled",
          models: [],
          defaultModel: "",
          modelsSource: "manual",
          updatedAt: new Date().toISOString(),
          order: 2,
        },
      ],
    ]);

    const unifiedProviderService = {
      list: () => [...mockProviders.values()],
      getStored: (id: string) => mockProviders.get(id),
    } as never;

    let capturedUrl = "";
    let capturedModel = "";
    let capturedAsrModel = "";
    let capturedKey = "";

    const voiceProvider = new OfficeVoiceProvider(dir, bootstrapStore, {
      getProvider: (id) => mockProviders.get(id) as never,
      adapters: {
        transcribeMeeting: async ({ asrModel, apiKey }) => {
          capturedAsrModel = asrModel;
          capturedKey = apiKey;
          return {
            transcript: "ok",
            summary: "ok",
            speakers: [],
            actionItems: [],
            durationSeconds: 60,
          };
        },
        fetchImpl: async (url, init) => {
          const urlStr = String(url);
          const headers = init?.headers as Record<string, string>;
          if (urlStr.includes("/audio/transcriptions")) {
            return new Response(JSON.stringify({ text: "" }), {
              status: 200,
              headers: { "Content-Type": "application/json" },
            });
          }
          capturedUrl = urlStr;
          capturedKey = headers.Authorization ?? "";
          const parsed = JSON.parse(String(init?.body ?? "{}")) as { model?: string };
          capturedModel = parsed.model ?? "";
          const validMp3 = Buffer.concat([Buffer.from("ID3"), Buffer.alloc(128, 0x11)]);
          if (urlStr.includes("multimodal-generation/generation")) {
            return new Response(
              JSON.stringify({ output: { audio: { data: validMp3.toString("base64") } } }),
              { status: 200, headers: { "Content-Type": "application/json" } },
            );
          }
          return new Response(validMp3, { status: 200, headers: { "Content-Type": "audio/mpeg" } });
        },
      },
    });
    const deps = { bootstrapStore, packService, voiceProvider, unifiedProviderService };

    // 1. 初始未绑定 -> configured: false，默认模型字段齐全
    const initial = await handleOfficeRoutes(
      { method: "GET", pathname: "/office/voice/config", searchParams: new URLSearchParams(), authorized: true, readBody: async () => ({}) },
      deps,
    );
    const initCfg = initial?.body.config as Record<string, unknown>;
    assert.equal(initCfg.configured, false);
    assert.equal(initCfg.asrModel, "qwen3-asr-flash");
    assert.equal(initCfg.ttsModel, "qwen3-tts-flash");
    assert.equal("maskedApiKey" in initCfg, false, "统一收口后不得再吐出独立 maskedApiKey");

    // 2. 绑定不存在的 Provider 返回 404
    const missingBind = await handleOfficeRoutes(
      {
        method: "PUT",
        pathname: "/office/voice/config",
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({ asrProviderConfigId: "not-exist" }),
      },
      deps,
    );
    assert.equal(missingBind?.statusCode, 404);
    assert.equal(missingBind?.body.errorCode, "VOICE_PROVIDER_NOT_FOUND");

    // 3. 绑定已停用 Provider 后测试应提示 VOICE_NOT_CONFIGURED
    const disabledTest = await handleOfficeRoutes(
      {
        method: "POST",
        pathname: "/office/voice/test",
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({ ttsProviderConfigId: "prov-disabled" }),
      },
      deps,
    );
    assert.equal(disabledTest?.statusCode, 400);
    assert.equal(disabledTest?.body.errorCode, "VOICE_NOT_CONFIGURED");

    // 4. 绑定 OpenAI 兼容 ASR + 百炼 TTS 并校验标签与零密钥泄露
    const putResp = await handleOfficeRoutes(
      {
        method: "PUT",
        pathname: "/office/voice/config",
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({
          asrProviderConfigId: "prov-openai",
          asrModel: "whisper-1",
          ttsProviderConfigId: "prov-bailian",
          ttsModel: "cosyvoice-v2",
          voiceId: "longxiaochun",
        }),
      },
      deps,
    );
    assert.equal(putResp?.statusCode, 200);
    const savedCfg = putResp?.body.config as Record<string, unknown>;
    assert.equal(savedCfg.configured, true);
    assert.equal(savedCfg.asrConfigured, true);
    assert.equal(savedCfg.ttsConfigured, true);
    assert.equal(savedCfg.asrProviderLabel, "OpenAI 语音源");
    assert.equal(savedCfg.ttsProviderLabel, "阿里云百炼");
    assert.ok(!JSON.stringify(putResp?.body).includes("sk-bailian-unified-8888"));
    assert.ok(!JSON.stringify(putResp?.body).includes("sk-openai-unified-9999"));

    // 5. 测试百炼协议自动路由与密钥解析（旧 cosyvoice-v2 自动升级为真实 HTTP 模型 qwen3-tts-flash）
    const testBailian = await handleOfficeRoutes(
      { method: "POST", pathname: "/office/voice/test", searchParams: new URLSearchParams(), authorized: true, readBody: async () => ({}) },
      deps,
    );
    assert.equal(testBailian?.statusCode, 200);
    assert.equal(testBailian?.body.protocol, "bailian");
    assert.ok(capturedUrl.includes("dashscope.aliyuncs.com"));
    assert.equal(capturedModel, "qwen3-tts-flash");
    assert.equal(capturedKey, "Bearer sk-bailian-unified-8888");
    assert.ok(!JSON.stringify(testBailian?.body).includes("sk-bailian-unified-8888"));

    // 6. 测试 OpenAI 兼容协议自动路由（/audio/speech）
    const testOpenAi = await handleOfficeRoutes(
      {
        method: "POST",
        pathname: "/office/voice/test",
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({ ttsProviderConfigId: "prov-openai", ttsModel: "tts-1" }),
      },
      deps,
    );
    assert.equal(testOpenAi?.statusCode, 200);
    assert.equal(testOpenAi?.body.protocol, "openai");
    assert.equal(capturedUrl, "https://api.openai.example.com/v1/audio/speech");
    assert.equal(capturedModel, "tts-1");
    assert.equal(capturedKey, "Bearer sk-openai-unified-9999");

    // 7. 验证 ASR 转写读取绑定 OpenAI Provider 凭据与模型
    await voiceProvider.transcribeMeetingAudio({ audioFilePath: path.join(dir, "dummy.mp3") });
    assert.equal(capturedAsrModel, "whisper-1");
    assert.equal(capturedKey, "sk-openai-unified-9999");

    // 8. Wave A: 验证 directSendVoice / defaultMuteVoice 持久化读写
    const prefResp = await handleOfficeRoutes(
      {
        method: "PUT",
        pathname: "/office/voice/config",
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({ directSendVoice: true, defaultMuteVoice: false }),
      },
      deps,
    );
    assert.equal(prefResp?.statusCode, 200);
    const prefCfg = prefResp?.body.config as Record<string, unknown>;
    assert.equal(prefCfg.directSendVoice, true);
    assert.equal(prefCfg.defaultMuteVoice, false);

    // 9. Wave A: POST /office/voice/transcribe 短录音真实转写（空音频 400 + OpenAI 协议透传 + 零密钥泄露）
    const emptyTx = await handleOfficeRoutes(
      {
        method: "POST",
        pathname: "/office/voice/transcribe",
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({ audioBase64: "" }),
      },
      deps,
    );
    assert.equal(emptyTx?.statusCode, 400);
    assert.equal(emptyTx?.body.errorCode, "VOICE_AUDIO_EMPTY");

    let shortUrl = "";
    let shortAuth = "";
    let shortModel = "";
    const shortProvider = new OfficeVoiceProvider(dir, bootstrapStore, {
      getProvider: (id) => mockProviders.get(id) as never,
      adapters: {
        fetchImpl: async (url, init) => {
          shortUrl = String(url);
          shortAuth = (init?.headers as Record<string, string>)?.Authorization ?? "";
          const form = init?.body as FormData;
          shortModel = String(form.get("model") ?? "");
          return new Response(JSON.stringify({ text: "请把这份表格汇总成周报", language: "zh", duration: 4.2 }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        },
      },
    });
    const txResp = await handleOfficeRoutes(
      {
        method: "POST",
        pathname: "/office/voice/transcribe",
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({
          audioBase64: Buffer.from("fake-webm-audio").toString("base64"),
          mimeType: "audio/webm",
          fileName: "mic.webm",
        }),
      },
      { ...deps, voiceProvider: shortProvider },
    );
    assert.equal(txResp?.statusCode, 200);
    assert.equal(txResp?.body.transcript, "请把这份表格汇总成周报");
    assert.equal(txResp?.body.durationSec, 4.2);
    assert.equal(shortUrl, "https://api.openai.example.com/v1/audio/transcriptions");
    assert.equal(shortAuth, "Bearer sk-openai-unified-9999");
    assert.equal(shortModel, "whisper-1");
    assert.ok(!JSON.stringify(txResp?.body).includes("sk-openai-unified-9999"));
  });
});

test("ARCH-26a: 百炼真实 HTTP 协议、非音频拦截、双项诚实检测、一键 auto-setup 与 preview-tts", async () => {
  await withTempDir(async (dir) => {
    const bootstrapStore = new OfficeBootstrapStore(dir);
    const packService = new OfficePackService(bootstrapStore);
    const validWav = buildSilentProbeWavBuffer(300);
    const validMp3 = Buffer.concat([Buffer.from("ID3"), Buffer.alloc(128, 0x22)]);

    const mockProviders = new Map<string, Record<string, unknown>>([
      [
        "prov-anthropic",
        {
          id: "prov-anthropic",
          type: "anthropic",
          protocol: "anthropic",
          providerName: "anthropic",
          displayName: "Anthropic 纯文本",
          enabled: true,
          baseUrl: "https://api.anthropic.com",
          apiKey: "sk-ant-text-only",
          models: ["claude-sonnet-4-5"],
          defaultModel: "claude-sonnet-4-5",
          modelsSource: "manual",
          updatedAt: new Date().toISOString(),
          order: 0,
        },
      ],
      [
        "prov-deepseek",
        {
          id: "prov-deepseek",
          type: "openai-compatible",
          providerName: "deepseek",
          displayName: "DeepSeek 纯文本",
          enabled: true,
          baseUrl: "https://api.deepseek.com/v1",
          apiKey: "sk-ds-text-only",
          models: ["deepseek-chat"],
          defaultModel: "deepseek-chat",
          modelsSource: "manual",
          updatedAt: new Date().toISOString(),
          order: 1,
        },
      ],
      [
        "prov-bailian-intl",
        {
          id: "prov-bailian-intl",
          type: "openai-compatible",
          providerName: "dashscope",
          displayName: "阿里云百炼国际站",
          enabled: true,
          baseUrl: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
          apiKey: "sk-bailian-intl-1234",
          models: ["qwen3-asr-flash", "qwen3-tts-flash", "qwen-turbo"],
          defaultModel: "qwen-turbo",
          modelsSource: "manual",
          updatedAt: new Date().toISOString(),
          order: 2,
        },
      ],
    ]);

    const unifiedProviderService = {
      list: () => [...mockProviders.values()],
      getStored: (id: string) => mockProviders.get(id),
    } as never;

    // 1. bootstrap 与 voice/config 输出分项 voiceStatus（自动过滤 Anthropic/DeepSeek 纯文本厂商，推荐百炼）
    const bootResp = await handleOfficeRoutes(
      { method: "GET", pathname: "/office/bootstrap", searchParams: new URLSearchParams(), authorized: true, readBody: async () => ({}) },
      { bootstrapStore, packService, unifiedProviderService },
    );
    assert.equal(bootResp?.statusCode, 200);
    const bootStatus = bootResp?.body.voiceStatus as Record<string, unknown>;
    assert.equal(bootStatus.asrReady, false);
    assert.equal(bootStatus.ttsReady, false);
    assert.equal(bootStatus.canAutoSetup, true);
    assert.equal(bootStatus.recommendedProviderId, "prov-bailian-intl");
    assert.equal(bootStatus.recommendedProtocol, "bailian");

    const cfgBefore = await handleOfficeRoutes(
      { method: "GET", pathname: "/office/voice/config", searchParams: new URLSearchParams(), authorized: true, readBody: async () => ({}) },
      { bootstrapStore, packService, unifiedProviderService },
    );
    const presets = (cfgBefore?.body.config as Record<string, unknown>).voicePresets as Array<{ id: string }>;
    assert.ok(presets.some((p) => p.id === "Cherry") && presets.some((p) => p.id === "alloy"));

    // 2. POST /office/voice/auto-setup 一键开启（拒绝纯文本厂商，自动选中百炼并写入 qwen3-asr-flash / qwen3-tts-flash / Cherry）
    const rejectTextOnly = await handleOfficeRoutes(
      {
        method: "POST",
        pathname: "/office/voice/auto-setup",
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({ providerConfigId: "prov-deepseek" }),
      },
      { bootstrapStore, packService, unifiedProviderService },
    );
    assert.equal(rejectTextOnly?.statusCode, 400);
    assert.equal(rejectTextOnly?.body.errorCode, "VOICE_PROVIDER_UNSUPPORTED");

    const autoResp = await handleOfficeRoutes(
      {
        method: "POST",
        pathname: "/office/voice/auto-setup",
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({}),
      },
      { bootstrapStore, packService, unifiedProviderService },
    );
    assert.equal(autoResp?.statusCode, 200);
    const autoCfg = autoResp?.body.config as Record<string, unknown>;
    assert.equal(autoCfg.asrProviderConfigId, "prov-bailian-intl");
    assert.equal(autoCfg.ttsProviderConfigId, "prov-bailian-intl");
    assert.equal(autoCfg.asrModel, "qwen3-asr-flash");
    assert.equal(autoCfg.ttsModel, "qwen3-tts-flash");
    assert.equal(autoCfg.voiceId, "Cherry");
    assert.equal((autoCfg.voiceStatus as Record<string, unknown>).asrReady, true);
    assert.equal((autoCfg.voiceStatus as Record<string, unknown>).ttsReady, true);

    await bootstrapStore.addHotword("季度营收");

    // 3. 百炼真实 HTTP ASR（qwen3-asr-flash + 国际站域名 + hotwords 透传）+ 非法格式拦截
    let asrReqUrl = "";
    let asrReqBody: Record<string, unknown> = {};
    let ttsReqUrl = "";
    let ttsReqBody: Record<string, unknown> = {};
    let failAsr = false;
    let returnBadJsonForTts = false;

    const voiceProvider = new OfficeVoiceProvider(dir, bootstrapStore, {
      getProvider: (id) => mockProviders.get(id) as never,
      adapters: {
        fetchImpl: async (url, init) => {
          const urlStr = String(url);
          if (urlStr.includes("/chat/completions")) {
            asrReqUrl = urlStr;
            asrReqBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
            if (failAsr) {
              return new Response(JSON.stringify({ error: { message: "asr failed" } }), { status: 500 });
            }
            return new Response(
              JSON.stringify({ choices: [{ message: { content: "请核对季度营收报表" } }] }),
              { status: 200, headers: { "Content-Type": "application/json" } },
            );
          }
          if (urlStr.includes("/multimodal-generation/generation")) {
            ttsReqUrl = urlStr;
            ttsReqBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
            if (returnBadJsonForTts) {
              return new Response(JSON.stringify({ code: "InvalidModel", message: "bad model" }), {
                status: 200,
                headers: { "Content-Type": "application/json" },
              });
            }
            return new Response(
              JSON.stringify({ output: { audio: { data: validWav.toString("base64") } } }),
              { status: 200, headers: { "Content-Type": "application/json" } },
            );
          }
          return new Response(validMp3, { status: 200, headers: { "Content-Type": "audio/mpeg" } });
        },
      },
    });
    const deps = { bootstrapStore, packService, voiceProvider, unifiedProviderService };

    // 16kHz WAV + 带 codecs 参数的 webm 均标准化成功
    const wavTx = await handleOfficeRoutes(
      {
        method: "POST",
        pathname: "/office/voice/transcribe",
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({
          audioBase64: validWav.toString("base64"),
          mimeType: "audio/webm;codecs=opus",
          fileName: "voice.webm",
        }),
      },
      deps,
    );
    assert.equal(wavTx?.statusCode, 200);
    assert.equal(wavTx?.body.transcript, "请核对季度营收报表");
    assert.equal(asrReqUrl, "https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions");
    assert.equal(asrReqBody.model, "qwen3-asr-flash");
    assert.ok(JSON.stringify(asrReqBody.messages).includes("季度营收"), "百炼 ASR 必须透传 hotwords");
    assert.ok(JSON.stringify(asrReqBody.messages).includes("audio/wav"), "按真实魔数标准化为 audio/wav");

    // 非音频格式拦截 400 VOICE_UNSUPPORTED_AUDIO_FORMAT
    const badFmt = await handleOfficeRoutes(
      {
        method: "POST",
        pathname: "/office/voice/transcribe",
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({
          audioBase64: Buffer.from("plain-text-not-audio").toString("base64"),
          mimeType: "text/plain",
          fileName: "notes.txt",
        }),
      },
      deps,
    );
    assert.equal(badFmt?.statusCode, 400);
    assert.equal(badFmt?.body.errorCode, "VOICE_UNSUPPORTED_AUDIO_FORMAT");

    // 4. POST /office/voice/preview-tts 音色试听（校验百炼 JSON 请求体与 WAV 音频解包 + Cache-Control）
    const previewResp = await handleOfficeRoutes(
      {
        method: "POST",
        pathname: "/office/voice/preview-tts",
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({ voiceId: "Ethan", speed: 1.1 }),
      },
      deps,
    );
    assert.equal(previewResp?.statusCode, 200);
    assert.equal(ttsReqUrl, "https://dashscope-intl.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation");
    assert.equal(ttsReqBody.model, "qwen3-tts-flash");
    assert.deepEqual((ttsReqBody.input as Record<string, unknown>).voice, "Ethan");
    assert.equal(previewResp?.rawBody?.contentType, "audio/wav");
    assert.equal(previewResp?.rawBody?.headers?.["Cache-Control"], "private, max-age=3600");
    assert.ok((previewResp?.rawBody?.data.byteLength ?? 0) >= validWav.byteLength);

    // 5. 百炼返回错误 JSON 时绝不写进缓存，明确报 502 VOICE_INVALID_AUDIO_PAYLOAD
    returnBadJsonForTts = true;
    const badTtsHash = computeTtsAudioHash("测试错误响应不入缓存", "Cherry", 1);
    const badTtsResp = await handleOfficeRoutes(
      {
        method: "GET",
        pathname: `/office/voice/tts-segment/${badTtsHash}`,
        searchParams: new URLSearchParams({ text: "测试错误响应不入缓存" }),
        authorized: true,
        readBody: async () => ({}),
      },
      deps,
    );
    assert.equal(badTtsResp?.statusCode, 502);
    assert.equal(badTtsResp?.body.errorCode, "VOICE_INVALID_AUDIO_PAYLOAD");
    assert.equal(await voiceProvider.getCachedTtsSegment(badTtsHash), undefined, "非音频 JSON 严禁写入缓存");
    returnBadJsonForTts = false;

    // 6. POST /office/voice/test 双项诚实实测：ASR 失败时 ok=false、asr.ok=false、tts.ok=true（杜绝单脚假绿）
    failAsr = true;
    const halfFailTest = await handleOfficeRoutes(
      {
        method: "POST",
        pathname: "/office/voice/test",
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({ scope: "all" }),
      },
      deps,
    );
    assert.equal(halfFailTest?.statusCode, 200);
    assert.equal(halfFailTest?.body.ok, false);
    assert.equal((halfFailTest?.body.asr as Record<string, unknown>).ok, false);
    assert.equal((halfFailTest?.body.tts as Record<string, unknown>).ok, true);

    failAsr = false;
    const allPassTest = await handleOfficeRoutes(
      {
        method: "POST",
        pathname: "/office/voice/test",
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({ scope: "all" }),
      },
      deps,
    );
    assert.equal(allPassTest?.statusCode, 200);
    assert.equal(allPassTest?.body.ok, true);
    assert.equal((allPassTest?.body.asr as Record<string, unknown>).ok, true);
    assert.equal((allPassTest?.body.tts as Record<string, unknown>).ok, true);

    // 7. 真实轻量口语洗稿器透传热词并返回整理文本
    let polishPrompt = "";
    const polished = await polishTranscriptViaProvider({
      rawTranscript: "那个嗯请帮我看一下季度营收",
      hotwords: ["季度营收"],
      provider: mockProviders.get("prov-bailian-intl") as never,
      signal: new AbortController().signal,
      assertSafeEndpoint: (u) => u,
      fetchImpl: async (_url, init) => {
        polishPrompt = String(init?.body ?? "");
        return new Response(
          JSON.stringify({ choices: [{ message: { content: "请帮我看一下季度营收。" } }] }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      },
    });
    assert.equal(polished, "请帮我看一下季度营收。");
    assert.ok(polishPrompt.includes("季度营收"));
  });
});
