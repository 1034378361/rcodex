import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { ComputerUseBackend } from "./computer-use-backend.js";
import { ComputerUseError } from "./computer-use-errors.js";
import { ComputerUseService } from "./computer-use-service.js";
import { ComputerUseSettingsStore } from "./computer-use-settings-store.js";

describe("PRD-33 Commit 1: 默认关闭零目录污染、环境变量锁与热启停", () => {
  it("AC-1: 无 settings.json 时纯内存返回 enabled=false，0 目录创建且 capabilities 0 Docker 探测", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-cu-ac1-"));
    try {
      const store = new ComputerUseSettingsStore(tmpDir, {});
      const settings = await store.load();
      assert.equal(settings.enabled, false);
      assert.equal(settings.lockedByEnv, false);
      assert.equal(settings.provider, "docker");

      // 确认绝未创建 <dataDir>/computer-use 目录
      await assert.rejects(() => fs.stat(path.join(tmpDir, "computer-use")));

      let runtimeCapabilitiesCalled = 0;
      const service = new ComputerUseService({
        runtime: {
          capabilities: async () => {
            runtimeCapabilitiesCalled += 1;
            throw new Error("should_not_be_called_when_disabled");
          },
          create: async () => { throw new Error("unused"); },
          start: async () => { throw new Error("unused"); },
          pause: async () => {},
          resume: async () => {},
          stop: async () => {},
          destroy: async () => {},
        },
        enabled: false,
        backend: "docker",
        limits: store.toComputerUseConfig(settings).limits,
        store: {} as never,
        approvals: {} as never,
        publisher: { emitApprovalRequested: () => {}, emitApprovalResolved: () => {} },
        canAccess: () => false,
        executorFactory: async () => { throw new Error("unused"); },
        onCleanupFailure: () => {},
      });

      const caps = await service.capabilities();
      assert.equal(caps.enabled, false);
      assert.equal(caps.available, false);
      assert.equal(caps.reason, "disabled");
      assert.equal(runtimeCapabilitiesCalled, 0, "关闭态绝不能触发 runtime.capabilities() 探测");
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("COMPUTER_USE_ENABLED=false 硬锁禁止修改；正常保存原子写盘 0o600 并支持 ComputerUseBackend 热启停", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-cu-hot-"));
    try {
      const lockedStore = new ComputerUseSettingsStore(tmpDir, { COMPUTER_USE_ENABLED: "false" });
      const locked = await lockedStore.load();
      assert.equal(locked.enabled, false);
      assert.equal(locked.lockedByEnv, true);
      await assert.rejects(
        () => lockedStore.save({ enabled: true }),
        (err: unknown) => err instanceof ComputerUseError && err.code === "COMPUTER_USE_CONTROL_REQUIRED",
      );

      const store = new ComputerUseSettingsStore(tmpDir, {});
      const initial = await store.load();
      const backend = new ComputerUseBackend(store.toComputerUseConfig(initial), tmpDir);
      assert.equal(backend.enabled, false);
      assert.equal(backend.fileBridge, undefined);

      // 热开启 Docker 沙箱（不重启 Gateway）
      const enabledSettings = await store.save({
        enabled: true,
        provider: "docker",
        docker: { maxConcurrent: 4, runtime: "runsc" },
      });
      assert.equal(enabledSettings.enabled, true);
      assert.equal(enabledSettings.docker.maxConcurrent, 4);
      const st = await fs.stat(store.filePath);
      assert.equal(st.mode & 0o777, 0o600);

      await backend.applyConfig(store.toComputerUseConfig(enabledSettings));
      assert.equal(backend.enabled, true);
      assert.equal(backend.backendKind, "docker");
      assert.equal(backend.limits.maxConcurrent, 4);
      assert.ok(backend.fileBridge);

      // 热关闭 Docker 沙箱
      const disabledSettings = await store.save({ enabled: false });
      await backend.applyConfig(store.toComputerUseConfig(disabledSettings));
      assert.equal(backend.enabled, false);
      assert.equal(backend.fileBridge, undefined);

      await backend.shutdown();
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
