import assert from "node:assert/strict";
import fs from "node:fs/promises";
import test, { type TestContext } from "node:test";
import { GatewayPersistence } from "./persistence.js";
import { UnifiedProviderConfigService } from "./unified-provider-config-service.js";
import { OfficeBootstrapStore } from "./office/office-bootstrap.js";
import { MemoryBridgeService } from "./memory-bridge/memory-bridge-service.js";
import { handleSystemComponentsRoute } from "./memory-bridge/system-components-route.js";
import { LocalVoiceComponentService } from "./memory-bridge/local-voice-component-service.js";
import { hostMemoryProbe } from "./memory-bridge/host-memory-probe.js";

const root = "/console-api/system/components";
const path = root + "/local-voice";
const baseUrl = "http://127.0.0.1:8789/v1";
async function setup(t: TestContext) {
  const dataDir = await fs.mkdtemp(process.cwd() + "/.local-voice-test-");
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  const bridge = new MemoryBridgeService({dataDir, openViking: {
    enabled: false, requestTimeoutMs: 1500, circuitFailureThreshold: 3, circuitCooldownMs: 30000,
  }});
  const providers = new UnifiedProviderConfigService(new GatewayPersistence(dataDir));
  const office = new OfficeBootstrapStore(dataDir);
  const service = new LocalVoiceComponentService(bridge.componentsStore, providers, office);
  const calls: (string | null)[] = [];
  const health = {asrReady: true, ttsReady: true};
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(init.redirect, "error");
    calls.push(new Headers(init.headers).get("authorization"));
    return Response.json(url.endsWith("/health") ? health : {data: [{id:"sensevoice-small"},{id:"tts-1"}]});
  });
  const route = async (method: string, pathname = path, body = {}, authorizedAsUser = true) =>
    (await handleSystemComponentsRoute({method, pathname, authorizedAsUser, readBody: async () => body,
      searchParams: new URLSearchParams("probe=0")}, bridge, undefined, service))!;
  const settings = async () => (await office.readPreset()).voiceSettings;
  return {providers, office, service, calls, health, route, settings, store: bridge.componentsStore, dataDir};
}

test("用户鉴权、安装预设、地址校验与跨地址密钥隔离", async t => {
  const {route, calls, store} = await setup(t);
  for (const target of [root, path, path + "/test", path + "/install-presets"]) {
    assert.equal((await route("GET", target, {}, false)).statusCode, 401);
  }
  assert.match(JSON.stringify((await route("GET", path + "/install-presets")).body), /install-local-voice.sh/);
  for (const baseUrl of ["file:///tmp", "http://a:b@localhost", "http://169.254.169.254", "https://example.org?a", "http://localhost/#a"]) {
    assert.equal((await route("POST", path + "/test", {baseUrl})).statusCode, 400);
  }
  assert.equal(calls.length, 0);
  const apiKey = "test-secret-123456";
  const result = await route("PUT", path, {enabled:true, apiKey, baseUrl});
  assert.equal(result.statusCode, 200, JSON.stringify(result.body));
  assert.ok(!JSON.stringify(result.body).includes(apiKey));
  assert.equal((await fs.stat(store.filePath)).mode & 0o777, 0o600);
  assert.equal((await store.loadDocument())?.components.localVoice?.baseUrl, baseUrl.slice(0,-3));
  const snap = await route("GET", root);
  assert.match(JSON.stringify(snap.body), /localVoice/);
  assert.ok(!JSON.stringify(snap.body).includes(apiKey));
  await route("POST", path + "/test", {baseUrl:"http://127.0.0.1:9001"});
  assert.deepEqual(calls, ["Bearer "+apiKey, "Bearer "+apiKey, null, null]);
});

test("现有源幂等复用，云端独立保护、僵尸接管、停用只解绑受管槽位", async t => {
  const {office, providers, service, settings, route} = await setup(t);
  const local = providers.create({type:"openai-compatible", displayName:"本机", baseUrl, apiKey:"local-key"});
  const cloud = providers.create({type:"voice-service", displayName:"云", voiceProtocol:"openai-compatible",
    baseUrl:"https://voice.example.org/v1", apiKey:"cloud-key"});
  await office.updateVoiceConfig({asrProviderConfigId:cloud.id, ttsProviderConfigId:"missing"});
  assert.equal((await service.snapshot(false)).source, "detected");
  const count = providers.getAllProviders().length;
  for (let i=0; i<2; i++) {
    const result = await service.update({enabled:true});
    assert.equal(result.bindingResult.asrBoundToOtherCloud, true);
    assert.equal((await settings()).ttsProviderConfigId, local.id);
    assert.equal((await settings()).asrProviderConfigId, cloud.id);
  }
  assert.equal(providers.getAllProviders().length, count);
  assert.ok(providers.getStored(local.id)?.models.includes("tts-1"));
  assert.equal((await route("PATCH",path,{enabled:false})).statusCode,200);
  assert.equal((await settings()).asrProviderConfigId,cloud.id);
  assert.equal((await settings()).ttsProviderConfigId,undefined);
  assert.equal(providers.getStored(local.id)?.enabled,false);
  await service.update({enabled:true,overwriteExistingCloudAsr:true});
  assert.equal((await settings()).asrProviderConfigId,local.id);
});

test("分项异常、并发保存与新建模型持久化", async t => {
  const {health, store, service, settings, dataDir} = await setup(t);
  health.ttsReady = false;
  const first = service.update({enabled:true});
  await assert.rejects(service.update({enabled:false}), {code:"local_voice_busy"});
  const [result] = await Promise.all([first,store.saveOpenVikingConfig({enabled:false})]);
  assert.equal(result.component.status?.ttsReady,false);
  assert.equal((await settings()).ttsProviderConfigId,undefined);
  assert.equal((await settings()).asrModel,"sensevoice-small");
  const doc = await store.loadDocument();
  assert.ok(doc?.components.openViking);
  const restored = new UnifiedProviderConfigService(new GatewayPersistence(dataDir));
  assert.ok(restored.getStored(doc!.components.localVoice!.managedProviderId!)?.models.includes("tts-1"));
  health.asrReady = false;
  await assert.rejects(service.update({enabled:true}),{code:"local_voice_unavailable"});
  await service.update({enabled:false});
  assert.equal((await settings()).asrProviderConfigId,undefined);
});

test("cgroup v1/v2、1200MB 边界与非 Linux 回退", () => {
  for (const [limit, usage] of [["memory.max","memory.current"],["memory.limit_in_bytes","memory.usage_in_bytes"]]) {
    const snapshot = hostMemoryProbe("linux", file => file.endsWith("meminfo") ? "MemAvailable: 2097152 kB"
      : file.endsWith(limit) ? "1073741824" : file.endsWith(usage) ? "268435456" : "");
    assert.equal(snapshot.availableMb,768);
    assert.ok(snapshot.cgroupLimited && !snapshot.sufficient);
  }
  assert.ok(hostMemoryProbe("linux", file => file.endsWith("meminfo") ? "MemAvailable: 1228800 kB" : "").sufficient);
  assert.ok(hostMemoryProbe("darwin",()=>assert.fail()).totalMb > 0);
});

test("单端点异常独立降级，受管源被用户改为云端后停用不得误伤", async t => {
  const {service, providers, settings} = await setup(t);
  t.mock.method(globalThis, "fetch", async (url: string) => {
    if (url.endsWith("/health")) throw new Error("offline");
    return Response.json({data:[{id:"tts-1"}]});
  });
  const {component} = await service.update({enabled:true});
  assert.equal(component.status?.asrReady,false);
  assert.equal(component.status?.ttsReady,true);
  const id = (await settings()).ttsProviderConfigId!;
  providers.save(id,{baseUrl:"https://cloud.example.org/v1",apiKey:"cloud-secret"});
  await service.update({enabled:false});
  assert.ok(providers.getStored(id)?.enabled);
  assert.equal((await settings()).ttsProviderConfigId,id);
});

test("单次 PUT 从双空只接入识别，快照与持久化分项一致", async t => {
  const { route, settings, store, service } = await setup(t);
  const result = await route("PUT", path, {
    enabled: true, bindAsr: true, bindTts: false, autoBindOfficeVoice: true,
  });
  assert.equal(result.statusCode, 200);
  const vs = await settings();
  assert.ok(vs.asrProviderConfigId);
  assert.equal(vs.ttsProviderConfigId, undefined);
  const saved = (await store.loadDocument())?.components.localVoice;
  for (const config of [saved, (await service.snapshot(false)).config]) {
    assert.equal(config?.bindAsr, true);
    assert.equal(config?.bindTts, false);
    assert.equal(config?.autoBindOfficeVoice, true);
  }
  assert.equal((result.body as { component: { config: { bindTts: boolean } } }).component.config.bindTts, false);
});

test("双绑后仅解绑播报，部分更新保留未传项，旧总开关仍控制两项", async t => {
  const { service, settings, health } = await setup(t);
  const initial = await service.update({ enabled: true });
  const id = initial.component.config.managedProviderId;
  assert.ok(id);
  assert.equal((await settings()).ttsProviderConfigId, id);
  health.ttsReady = false;
  await service.update({ bindAsr: true, bindTts: false });
  assert.equal((await settings()).asrProviderConfigId, id);
  assert.equal((await settings()).ttsProviderConfigId, undefined);
  health.ttsReady = true;
  const off = await service.update({ bindAsr: false, autoBindOfficeVoice: true });
  assert.equal(off.component.config.autoBindOfficeVoice, false);
  assert.equal((await settings()).asrProviderConfigId, undefined);
  assert.equal((await settings()).ttsProviderConfigId, undefined);
  await service.update({ autoBindOfficeVoice: true });
  assert.equal((await settings()).asrProviderConfigId, id);
  assert.equal((await settings()).ttsProviderConfigId, id);
  await service.update({ autoBindOfficeVoice: false });
  assert.equal((await settings()).asrProviderConfigId, undefined);
  assert.equal((await settings()).ttsProviderConfigId, undefined);
});

test("显式双绑保护云端识别，只绑定空播报，关闭识别也不清空云端", async t => {
  const { providers, office, settings, service } = await setup(t);
  const cloud = providers.create({ type: "voice-service", displayName: "云端识别",
    voiceProtocol: "openai-compatible", baseUrl: "https://voice.example.org/v1", apiKey: "cloud-key" });
  await office.updateVoiceConfig({ asrProviderConfigId: cloud.id });
  const result = await service.update({
    enabled: true, bindAsr: true, bindTts: true, overwriteExistingCloudAsr: false,
  });
  assert.equal(result.bindingResult.asrBoundToOtherCloud, true);
  assert.equal(result.bindingResult.ttsBound, true);
  await service.update({ bindAsr: false });
  assert.equal((await settings()).asrProviderConfigId, cloud.id);
  assert.equal((await settings()).ttsProviderConfigId, result.component.config.managedProviderId);
});

test("旧配置继承总开关，拒绝非布尔分项且不触发探活", async t => {
  const { store, service, route, calls } = await setup(t);
  const { config } = await service.snapshot(false);
  assert.equal(config.bindAsr, true);
  assert.equal(config.bindTts, true);
  await store.saveLocalVoiceConfig({ enabled: false, baseUrl: config.baseUrl, autoBindOfficeVoice: false,
    asrModel: config.asrModel, ttsModel: config.ttsModel, updatedAt: new Date().toISOString() });
  const legacy = await service.snapshot(false);
  assert.equal(legacy.config.bindAsr, false);
  assert.equal(legacy.config.bindTts, false);
  for (const body of [{ bindAsr: 1 }, { bindTts: "false" }, { bindTts: null }]) {
    assert.equal((await route("PATCH", path, { enabled: true, ...body })).statusCode, 400);
  }
  assert.equal(calls.length, 0);
});
