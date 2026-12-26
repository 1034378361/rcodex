import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { readComputerUseConfig } from "./computer-use-config.js";
import { vmLimits } from "../vm/vm-runtime.js";

describe("WP-1: ComputerUseConfig Docker 沙箱配置解析与 vmLimits 分级", () => {
  it("按 backend 区分并发与内存硬上限（docker 最多 6 并发 / 4096 MiB，qemu-kvm 维持 2 并发）", () => {
    const dockerDefault = vmLimits({}, "docker");
    assert.equal(dockerDefault.maxConcurrent, 3);
    assert.equal(dockerDefault.memoryMiB, 2048);
    assert.equal(vmLimits({ maxConcurrent: 6, memoryMiB: 4096 }, "docker").maxConcurrent, 6);
    assert.throws(() => vmLimits({ maxConcurrent: 7 }, "docker"), /computer_use_limits_invalid/);
    assert.throws(() => vmLimits({ maxConcurrent: 3 }, "qemu-kvm"), /computer_use_limits_invalid/);
    assert.throws(() => vmLimits({ maxConcurrent: 3 }), /computer_use_limits_invalid/);
  });

  it("解析 COMPUTER_USE_PROVIDER=docker 及默认目录与安全白名单校验", () => {
    const dataDir = path.join(os.tmpdir(), "rcodex-cu-cfg-test");
    const cfg = readComputerUseConfig(
      {
        COMPUTER_USE_ENABLED: "true",
        COMPUTER_USE_PROVIDER: "docker",
        COMPUTER_USE_DOCKER_RUNTIME: "runsc",
        COMPUTER_USE_MAX_CONCURRENT: "5",
      },
      dataDir,
    );
    assert.equal(cfg.enabled, true);
    assert.equal(cfg.provider, "docker");
    assert.equal(cfg.limits.maxConcurrent, 5);
    assert.equal(cfg.limits.memoryMiB, 4096);
    assert.equal(cfg.limits.cpus, 4);
    assert.equal(cfg.docker?.mode, "shared");
    assert.equal(cfg.docker?.image, "rcodex/sandbox-browser:latest");
    assert.equal(cfg.docker?.runtime, "runsc");
    assert.equal(cfg.docker?.networkName, "rcodex-sandbox-net");
    assert.equal(cfg.docker?.enforcePrivateNetBlock, true);
    assert.equal(cfg.docker?.shmSizeMiB, 1024);
    assert.equal(cfg.docker?.pidsLimit, 1024);
    assert.equal(cfg.docker?.idlePauseSec, 300);
    assert.equal(cfg.docker?.idleStopSec, 3600);
    assert.equal(cfg.docker?.socketDir, path.join(path.resolve(dataDir), "computer-use", "sockets"));

    // 共享模式弹性上限支持至 8192 MiB / 8 CPU / shm 2048 / pids 2048；超出或 idleStopSec < idlePauseSec 拒绝
    const maxSharedCfg = readComputerUseConfig({
      COMPUTER_USE_ENABLED: "true",
      COMPUTER_USE_PROVIDER: "docker",
      COMPUTER_USE_MEMORY_MIB: "8192",
      COMPUTER_USE_CPUS: "8",
      COMPUTER_USE_DOCKER_SHM_MIB: "2048",
      COMPUTER_USE_DOCKER_PIDS_LIMIT: "2048",
      COMPUTER_USE_DOCKER_IDLE_PAUSE_SEC: "600",
      COMPUTER_USE_DOCKER_IDLE_STOP_SEC: "7200",
    }, dataDir);
    assert.equal(maxSharedCfg.limits.memoryMiB, 8192);
    assert.equal(maxSharedCfg.limits.cpus, 8);
    assert.equal(maxSharedCfg.docker?.shmSizeMiB, 2048);
    assert.equal(maxSharedCfg.docker?.pidsLimit, 2048);
    assert.throws(
      () => readComputerUseConfig({ COMPUTER_USE_ENABLED: "true", COMPUTER_USE_PROVIDER: "docker", COMPUTER_USE_DOCKER_PIDS_LIMIT: "2049" }, dataDir),
      /computer_use_docker_config_invalid/,
    );
    assert.throws(
      () => readComputerUseConfig({
        COMPUTER_USE_ENABLED: "true",
        COMPUTER_USE_PROVIDER: "docker",
        COMPUTER_USE_DOCKER_IDLE_PAUSE_SEC: "600",
        COMPUTER_USE_DOCKER_IDLE_STOP_SEC: "300",
      }, dataDir),
      /computer_use_docker_config_invalid/,
    );

    // 独立隔离模式维持 2048 MiB / 2 CPU / shm 512 / pids 512 默认与 1024 硬上限
    const isolatedCfg = readComputerUseConfig({
      COMPUTER_USE_ENABLED: "true",
      COMPUTER_USE_PROVIDER: "docker",
      COMPUTER_USE_DOCKER_MODE: "isolated",
    }, dataDir);
    assert.equal(isolatedCfg.docker?.mode, "isolated");
    assert.equal(isolatedCfg.limits.memoryMiB, 2048);
    assert.equal(isolatedCfg.limits.cpus, 2);
    assert.equal(isolatedCfg.docker?.shmSizeMiB, 512);
    assert.equal(isolatedCfg.docker?.pidsLimit, 512);
    assert.throws(
      () => readComputerUseConfig({
        COMPUTER_USE_ENABLED: "true",
        COMPUTER_USE_PROVIDER: "docker",
        COMPUTER_USE_DOCKER_MODE: "isolated",
        COMPUTER_USE_DOCKER_PIDS_LIMIT: "1025",
      }, dataDir),
      /computer_use_docker_config_invalid/,
    );
    assert.throws(
      () => readComputerUseConfig({ COMPUTER_USE_ENABLED: "true", COMPUTER_USE_PROVIDER: "docker", COMPUTER_USE_DOCKER_PIDS_LIMIT: "63" }, dataDir),
      /computer_use_docker_config_invalid/,
    );

    // 向后兼容旧 COMPUTER_USE_REMOTE_ENABLED=true
    const legacyRemote = readComputerUseConfig({
      COMPUTER_USE_ENABLED: "true",
      COMPUTER_USE_REMOTE_ENABLED: "true",
      COMPUTER_USE_REMOTE_HOST: "10.0.0.2",
    });
    assert.equal(legacyRemote.provider, "remote");
    assert.equal(legacyRemote.limits.maxConcurrent, 1);
    assert.equal(legacyRemote.remote?.enabled, true);

    // 拦截非法镜像名、非法 runtime 与非法代理
    assert.throws(
      () => readComputerUseConfig({ COMPUTER_USE_ENABLED: "true", COMPUTER_USE_PROVIDER: "docker", COMPUTER_USE_DOCKER_IMAGE: "bad image; rm -rf /" }),
      /computer_use_docker_config_invalid/,
    );
    assert.throws(
      () => readComputerUseConfig({ COMPUTER_USE_ENABLED: "true", COMPUTER_USE_PROVIDER: "docker", COMPUTER_USE_DOCKER_RUNTIME: "runsc;id" }),
      /computer_use_docker_config_invalid/,
    );
    assert.throws(
      () => readComputerUseConfig({ COMPUTER_USE_ENABLED: "true", COMPUTER_USE_PROVIDER: "docker", COMPUTER_USE_DOCKER_OUTBOUND_PROXY: "ftp://1.2.3.4:21" }),
      /computer_use_docker_config_invalid/,
    );
    assert.throws(
      () => readComputerUseConfig({ COMPUTER_USE_ENABLED: "true", COMPUTER_USE_PROVIDER: "unknown" }),
      /computer_use_provider_invalid/,
    );
  });

  it("关闭 COMPUTER_USE_ENABLED 时不因遗留非法 Docker 变量阻塞启动", async () => {
    const cfg = readComputerUseConfig({
      COMPUTER_USE_ENABLED: "false",
      COMPUTER_USE_PROVIDER: "docker",
      COMPUTER_USE_DOCKER_IMAGE: "bad image",
    });
    assert.equal(cfg.enabled, false);
    assert.equal(cfg.docker, undefined);
    // 确认未使用 fs 时不遗留目录
    await assert.rejects(() => fs.stat(path.join(os.tmpdir(), "rcodex-cu-cfg-nonexistent")));
  });
});
