import assert from "node:assert/strict";
import fs from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { CliAutoProvisionService } from "./cli-auto-provision.js";
import { GatewayPersistence } from "./persistence.js";
import { UnifiedProviderConfigService } from "./unified-provider-config-service.js";

test("首启幂等装配可用 CLI，缺 SDK 的 claude-code 不建半残卡", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "rcodex-cli-provision-"));
  t.after(async () => { await rm(dir, { recursive: true, force: true }); });

  const persistence = new GatewayPersistence(dir);
  const providers = new UnifiedProviderConfigService(persistence);
  const service = new CliAutoProvisionService({
    stateFilePath: path.join(dir, "cli-auto-provision.json"),
    unifiedProviderService: providers,
  });
  service.attachProviderLifecycleHooks();

  // 首次启动：codex & antigravity 可用，claude-code 缺 SDK（false）
  const first = service.provisionAvailableClis({
    codex: true,
    "claude-code": false,
    antigravity: true,
  });
  assert.deepEqual(first.map((item) => item.runtimeId), ["codex", "antigravity"]);
  assert.equal(providers.findFirstByType("claude-code"), undefined);

  // 重复调用幂等，不重复建卡
  const second = service.provisionAvailableClis({
    codex: true,
    "claude-code": false,
    antigravity: true,
  });
  assert.deepEqual(second, []);
  assert.equal(providers.list().length, 2);

  // 待 Claude SDK 补齐后回调，自动装配 Claude 模型源
  const afterSdk = service.provisionAvailableClis({ "claude-code": true });
  assert.deepEqual(afterSdk.map((item) => item.runtimeId), ["claude-code"]);
  assert.ok(providers.findFirstByType("claude-code"));

  // 落盘文件权限为 0o600
  const mode = fs.statSync(path.join(dir, "cli-auto-provision.json")).mode & 0o777;
  assert.equal(mode, 0o600);
});

test("用户删除或禁用模型源写入墓碑，重启与重扫绝不复活，显式 provision 可恢复接入", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "rcodex-cli-tombstone-"));
  t.after(async () => { await rm(dir, { recursive: true, force: true }); });

  const stateFilePath = path.join(dir, "cli-auto-provision.json");
  const persistence = new GatewayPersistence(dir);
  const providers = new UnifiedProviderConfigService(persistence);
  const service = new CliAutoProvisionService({
    stateFilePath,
    unifiedProviderService: providers,
  });
  service.attachProviderLifecycleHooks();

  service.provisionAvailableClis({ codex: true, "claude-code": true, antigravity: true });
  const codexProvider = providers.findFirstByType("codex")!;
  const agyProvider = providers.findFirstByType("antigravity")!;

  // 删除 codex、禁用 antigravity
  providers.delete(codexProvider.id);
  providers.save(agyProvider.id, { enabled: false });

  assert.equal(service.isDismissed("codex"), true);
  assert.equal(service.getEntry("codex")?.reason, "user_deleted");
  assert.equal(service.isDismissed("antigravity"), true);
  assert.equal(service.getEntry("antigravity")?.reason, "user_disabled");

  // 模拟进程重启后重新加载墓碑文件与 providers
  const reloadedProviders = new UnifiedProviderConfigService(new GatewayPersistence(dir));
  const reloadedService = new CliAutoProvisionService({
    stateFilePath,
    unifiedProviderService: reloadedProviders,
  });
  const resurrected = reloadedService.provisionAvailableClis({
    codex: true,
    "claude-code": true,
    antigravity: true,
  });
  assert.deepEqual(resurrected, []);
  assert.equal(reloadedProviders.findFirstByType("codex"), undefined);
  assert.equal(reloadedProviders.findFirstByType("antigravity")?.enabled, false);

  // 未就绪时显式 provision 拒绝
  assert.throws(() => reloadedService.provisionExplicit("codex", false), /runtime_not_ready/);

  // 就绪时显式 provision 清除墓碑并重建模型源
  const explicit = reloadedService.provisionExplicit("codex", true);
  assert.equal(explicit.created, true);
  assert.equal(explicit.provider.type, "codex");
  assert.equal(reloadedService.isDismissed("codex"), false);
  assert.equal(reloadedService.getEntry("codex")?.reason, "user_explicit");

  // 命中已被禁用的旧模型源时，显式 provision 清除墓碑并同步重新启用（enabled: true）
  const reenabled = reloadedService.provisionExplicit("antigravity", true);
  assert.equal(reenabled.created, false);
  assert.equal(reenabled.provider.enabled, true);
  assert.equal(reloadedProviders.findFirstByType("antigravity")?.enabled, true);
  assert.equal(reloadedService.isDismissed("antigravity"), false);
  assert.equal(reloadedService.getEntry("antigravity")?.reason, "user_explicit");
});
