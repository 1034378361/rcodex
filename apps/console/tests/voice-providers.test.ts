import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  BAILIAN_VOICE_REGIONS,
  FALLBACK_VOICE_TIMBRES_BY_PROTOCOL,
  SILICONFLOW_VOICE_QUICK_FILL,
  WAVE1_VOICE_SERVICE_PRESETS,
  buildInitialVoiceDraft,
  buildVoiceProviderPayload,
  filterVoiceServicePresets,
  isVoiceServiceProvider,
  resolveVoicePresetWithServerTemplate,
  resolveVoicePresetsForProtocol,
  sanitizePastedSecret,
} from "../src/components/voice-providers/voice-provider-presets.ts";
import type { ProviderConfigItem, VoiceServiceTemplate } from "../src/lib/platform-api.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONSOLE_SRC = path.resolve(__dirname, "../src");

function readSrc(relPath: string): string {
  return readFileSync(path.join(CONSOLE_SRC, relPath), "utf8");
}

function makeProvider(overrides: Partial<ProviderConfigItem>): ProviderConfigItem {
  return {
    id: "p-1",
    name: "测试服务",
    type: "openai-compatible",
    baseUrl: "https://api.example.com/v1",
    apiKey: "",
    apiKeyConfigured: true,
    enabled: true,
    models: [],
    defaultModel: "",
    ...overrides,
  };
}

test("isVoiceServiceProvider 同时识别 serviceCategory=voice 与 type=voice-service", () => {
  assert.equal(isVoiceServiceProvider(makeProvider({ serviceCategory: "voice" })), true);
  assert.equal(isVoiceServiceProvider(makeProvider({ type: "voice-service" })), true);
  assert.equal(
    isVoiceServiceProvider(makeProvider({ type: "openai-compatible", serviceCategory: "llm" })),
    false,
  );
  assert.equal(isVoiceServiceProvider(makeProvider({ type: "openai-compatible" })), false);
});

test("sanitizePastedSecret 自动清理 Bearer 前缀、引号与不可见换行", () => {
  assert.equal(sanitizePastedSecret("  Bearer   sk-abc123\r\n "), "sk-abc123");
  assert.equal(sanitizePastedSecret('"sk-quoted-key"'), "sk-quoted-key");
  assert.equal(sanitizePastedSecret("'sk-single-key'"), "sk-single-key");
  assert.equal(sanitizePastedSecret("sk-plain"), "sk-plain");
});

test("Wave 1 预设包含火山豆包、阿里云百炼（qwen3-*-flash）与硅基流动/兼容语音", () => {
  const protocols = WAVE1_VOICE_SERVICE_PRESETS.map((item) => item.voiceProtocol);
  assert.deepEqual(protocols, ["volcengine", "bailian", "openai-compatible"]);

  const bailian = WAVE1_VOICE_SERVICE_PRESETS.find((item) => item.voiceProtocol === "bailian")!;
  assert.equal(bailian.defaults.defaultAsrModel, "qwen3-asr-flash");
  assert.equal(bailian.defaults.defaultTtsModel, "qwen3-tts-flash");
  assert.equal(BAILIAN_VOICE_REGIONS.length, 2);
  assert.match(SILICONFLOW_VOICE_QUICK_FILL.baseUrl, /siliconflow\.cn/);
});

test("resolveVoicePresetWithServerTemplate 优先合并服务端模板默认模型与端点", () => {
  const base = WAVE1_VOICE_SERVICE_PRESETS.find((item) => item.voiceProtocol === "volcengine")!;
  const serverTemplates: VoiceServiceTemplate[] = [
    {
      id: "volcengine",
      label: "火山引擎豆包语音",
      description: "后端下发描述",
      voiceProtocol: "volcengine",
      defaultBaseUrl: "https://openspeech.bytedance.com",
      defaults: {
        defaultAsrModel: "bigmodel-v2",
        defaultTtsModel: "doubao-seed-tts-3.0",
        asrResourceId: "volc.bigasr.custom",
        ttsResourceId: "seed-tts-3.0",
      },
      fields: [],
    },
  ];

  const merged = resolveVoicePresetWithServerTemplate(base, serverTemplates);
  assert.equal(merged.defaults.defaultAsrModel, "bigmodel-v2");
  assert.equal(merged.defaults.defaultTtsModel, "doubao-seed-tts-3.0");
  assert.equal(merged.defaults.asrResourceId, "volc.bigasr.custom");
  assert.equal(merged.defaults.ttsResourceId, "seed-tts-3.0");
});

test("resolveVoicePresetsForProtocol 按协议筛选服务端音色并在缺失时降级到本地音色池", () => {
  const serverPresets = [
    { id: "Cherry", label: "Cherry", description: "温和女声", protocol: "bailian" as const },
    { id: "zh_female_shuangkuaisisi_moon_bigtts", label: "爽快思思", description: "自然女声", protocol: "volcengine" as const },
  ];

  const bailianList = resolveVoicePresetsForProtocol("bailian", serverPresets);
  assert.deepEqual(bailianList.map((item) => item.id), ["Cherry"]);

  const volcList = resolveVoicePresetsForProtocol("volcengine", serverPresets);
  assert.deepEqual(volcList.map((item) => item.id), ["zh_female_shuangkuaisisi_moon_bigtts"]);

  // 服务端未下发 openai-compatible 音色时，回退到本地兼容音色池
  const fallbackList = resolveVoicePresetsForProtocol("openai-compatible", serverPresets);
  assert.equal(fallbackList.length, FALLBACK_VOICE_TIMBRES_BY_PROTOCOL["openai-compatible"].length);
  assert.ok(fallbackList.some((item) => item.id === "alloy"));
});

test("filterVoiceServicePresets 支持中英文关键词与默认模型搜索", () => {
  assert.equal(
    filterVoiceServicePresets(WAVE1_VOICE_SERVICE_PRESETS, "火山").map((p) => p.voiceProtocol).join(","),
    "volcengine",
  );
  assert.equal(
    filterVoiceServicePresets(WAVE1_VOICE_SERVICE_PRESETS, "qwen3-tts-flash").map((p) => p.voiceProtocol).join(","),
    "bailian",
  );
  assert.equal(
    filterVoiceServicePresets(WAVE1_VOICE_SERVICE_PRESETS, "硅基").map((p) => p.voiceProtocol).join(","),
    "openai-compatible",
  );
  assert.equal(filterVoiceServicePresets(WAVE1_VOICE_SERVICE_PRESETS, "").length, 3);
});

test("语音服务 UI 组件严守零毛玻璃、零硬编码 hex 与草稿探针接入红线", () => {
  const files = [
    "components/voice-providers/voice-provider-card.tsx",
    "components/voice-providers/voice-provider-config-drawer.tsx",
    "office/voice/voice-provider-model-picker.tsx",
    "office/voice/office-voice-settings-panel.tsx",
  ];

  for (const file of files) {
    const src = readSrc(file);
    assert.equal(/backdrop-blur|backdrop-filter/.test(src), false, `${file} 不得出现毛玻璃类或样式`);
    assert.equal(/#[0-9a-fA-F]{3,8}\b/.test(src), false, `${file} 不得出现硬编码 hex 色值`);
  }

  const drawerSrc = readSrc("components/voice-providers/voice-provider-config-drawer.tsx");
  assert.ok(drawerSrc.includes("disableBlur"), "语音配置弹窗/抽屉必须启用 disableBlur 实底遮罩");
  assert.ok(drawerSrc.includes("testProviderDraft"), "新建态必须调用 testProviderDraft 执行保存前双项探针");
  assert.ok(drawerSrc.includes("去语音设置选用"), "保存成功后必须提供去语音设置选用跳转动作");

  const providersViewSrc = readSrc("views/providers-view.tsx");
  assert.ok(providersViewSrc.includes("VoiceProviderCard"), "Providers 页必须使用专属 VoiceProviderCard");
  assert.ok(providersViewSrc.includes("VoiceProviderConfigModal"), "Providers 页必须挂载 VoiceProviderConfigModal");
  assert.ok(providersViewSrc.includes('"voice"'), "Providers 页必须支持 voice 独立分类过滤");

  const pickerSrc = readSrc("office/voice/voice-provider-model-picker.tsx");
  assert.ok(pickerSrc.includes("其他模型服务"), "云语音选择器必须保留「语音服务 + 其他模型服务」两区并开放可选");
  assert.ok(pickerSrc.includes("添加语音服务"), "云语音选择器必须提供直达添加语音服务入口");

  const drawerLines = drawerSrc.split("\n").length;
  assert.ok(drawerLines <= 800, `voice-provider-config-drawer.tsx 行数应 <= 800，当前 ${drawerLines}`);

  const devShellSrc = readSrc("shells/dev-shell.tsx");
  assert.ok(
    devShellSrc.includes("/^#system(?:[?/]|$)/"),
    "dev-shell.tsx 必须前缀匹配全部 #system/* 与 #system? 深链（含 #system/voice）",
  );
  assert.ok(
    devShellSrc.includes("/^#providers(?:[?/]|$)/"),
    "dev-shell.tsx 必须前缀匹配 #providers?tab=voice 深链，不得弹回 #sessions",
  );
});

test("buildVoiceProviderPayload 新建与编辑态键名 100% 落在后端 PROVIDER_INPUT_FIELDS 白名单（不含 id）", () => {
  const BACKEND_WHITELIST = new Set([
    "type",
    "displayName",
    "baseUrl",
    "apiKey",
    "clearApiKey",
    "models",
    "modelsSource",
    "providerName",
    "enabled",
    "command",
    "homePath",
    "defaultModel",
    "permissionMode",
    "autoApprove",
    "modelProvider",
    "thinkingLevel",
    "sessionDir",
    "trustMode",
    "approvedTools",
    "plugins",
    "authToken",
    "clearAuthToken",
    "modelApi",
    "modelCompat",
    "modelDefinitions",
    "voiceProtocol",
    "voiceConfig",
    "voiceSecrets",
    "clearVoiceSecrets",
  ]);

  const volcPreset = WAVE1_VOICE_SERVICE_PRESETS.find((p) => p.voiceProtocol === "volcengine")!;
  const existing = makeProvider({
    id: "voice-volc-1",
    type: "voice-service",
    serviceCategory: "voice",
    voiceProtocol: "volcengine",
    displayName: "火山豆包语音",
    baseUrl: "https://openspeech.bytedance.com",
    enabled: false,
    voiceConfig: {
      appId: "app-123",
      ttsResourceId: "seed-tts-2.0",
    },
  });

  const editDraft = buildInitialVoiceDraft(volcPreset, existing);
  const editPayload = buildVoiceProviderPayload({
    draft: editDraft,
    preset: volcPreset,
    existingProvider: existing,
  });

  assert.equal("id" in editPayload, false, "编辑态 payload 严禁携带 id 字段，否则后端 assertProviderConfigInput 必报 400");
  assert.equal("apiKey" in editPayload, false, "编辑态留空密钥时不得覆盖发送空 apiKey");
  assert.equal(editPayload.enabled, false);
  for (const key of Object.keys(editPayload)) {
    assert.ok(BACKEND_WHITELIST.has(key), `编辑态出现非白名单字段: ${key}`);
  }

  const createDraft = {
    ...buildInitialVoiceDraft(volcPreset),
    apiKey: "  Bearer sk-volc-secret  ",
  };
  const createPayload = buildVoiceProviderPayload({
    draft: createDraft,
    preset: volcPreset,
  });
  assert.equal("id" in createPayload, false);
  assert.equal(createPayload.apiKey, "sk-volc-secret");
  assert.equal(createPayload.enabled, true);
  for (const key of Object.keys(createPayload)) {
    assert.ok(BACKEND_WHITELIST.has(key), `新建态出现非白名单字段: ${key}`);
  }
});
