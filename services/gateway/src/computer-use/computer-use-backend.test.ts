import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { ComputerUseBackend } from "./computer-use-backend.js";
import { readComputerUseConfig } from "./computer-use-config.js";
import { ComputerUseError } from "./computer-use-errors.js";

describe("WP-6: ComputerUseBackend Docker 总装与旧底座兼容", () => {
  it("provider=docker 正确装配 DockerSandboxRuntime、SandboxFileBridge 与 clearPersistentProfile", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-cu-be-"));
    try {
      const cfg = readComputerUseConfig(
        {
          COMPUTER_USE_ENABLED: "true",
          COMPUTER_USE_PROVIDER: "docker",
          COMPUTER_USE_MAX_CONCURRENT: "4",
        },
        tmpDir,
      );
      const backend = new ComputerUseBackend(cfg, tmpDir);
      assert.equal(backend.backendKind, "docker");
      assert.equal(backend.limits.maxConcurrent, 4);
      assert.ok(backend.fileBridge, "docker 模式必须装配 SandboxFileBridge");
      assert.equal(backend.getRemoteSshOptions(), undefined);

      // 不存在的 vmId openVncUpstream 返回 undefined
      assert.equal(await backend.openVncUpstream("sbx_0123456789abcdef"), undefined);

      // clearPersistentProfile 在 Docker 模式下走宿主机目录清理
      const profileDir = path.join(cfg.docker!.profilesDir, "bot-demo");
      await fs.mkdir(profileDir, { recursive: true });
      await fs.writeFile(path.join(profileDir, "Cookies"), "dummy");
      await backend.clearPersistentProfile("bot-demo");
      await assert.rejects(() => fs.stat(profileDir));

      await backend.shutdown();
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("关闭开关或旧 qemu-kvm/remote 配置保持向后兼容，不误创建 Docker 目录", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-cu-legacy-"));
    try {
      const disabledCfg = readComputerUseConfig({ COMPUTER_USE_ENABLED: "false" }, tmpDir);
      const disabledBe = new ComputerUseBackend(disabledCfg, tmpDir);
      assert.equal(disabledBe.backendKind, "qemu-kvm");
      assert.equal(disabledBe.fileBridge, undefined);
      await assert.rejects(
        () => disabledBe.clearPersistentProfile("bot-demo"),
        (err: unknown) => err instanceof ComputerUseError && err.code === "COMPUTER_USE_UNAVAILABLE",
      );
      await disabledBe.shutdown();

      const remoteCfg = readComputerUseConfig(
        {
          COMPUTER_USE_ENABLED: "true",
          COMPUTER_USE_REMOTE_ENABLED: "true",
          COMPUTER_USE_REMOTE_HOST: "10.0.0.5",
          COMPUTER_USE_REMOTE_VM_ID: "vm-remote-1",
          COMPUTER_USE_REMOTE_IDENTITY_FILE: "/tmp/id",
          COMPUTER_USE_REMOTE_KNOWN_HOSTS_FILE: "/tmp/kh",
        },
        tmpDir,
      );
      const remoteBe = new ComputerUseBackend(remoteCfg, tmpDir);
      assert.equal(remoteBe.backendKind, "remote");
      assert.ok(remoteBe.getRemoteSshOptions());
      await remoteBe.shutdown();
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
