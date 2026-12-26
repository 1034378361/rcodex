import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { describe, it } from "node:test";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { ComputerUseError } from "../computer-use/computer-use-errors.js";
import type { DockerCli, DockerCliResult } from "./docker-cli.js";
import { DockerSandboxRuntime } from "./docker-sandbox-runtime.js";
import { DockerVmAgentTransport } from "./docker-vm-agent-transport.js";

function makeMockCli(handler: (args: readonly string[]) => Partial<DockerCliResult> | Promise<Partial<DockerCliResult>>): {
  cli: DockerCli;
  calls: Array<readonly string[]>;
} {
  const calls: Array<readonly string[]> = [];
  const cli: DockerCli = {
    binary: "/usr/bin/docker",
    async run(args) {
      calls.push(args);
      const res = await handler(args);
      return {
        exitCode: res.exitCode ?? 0,
        signal: res.signal ?? null,
        stdout: res.stdout ?? "",
        stderr: res.stderr ?? "",
        timedOut: res.timedOut ?? false,
      };
    },
    spawnInteractive() {
      throw new Error("not_implemented_in_run_mock");
    },
  };
  return { cli, calls };
}

function makeBaseDockerConfig(tmpDir: string) {
  return {
    image: "rcodex/sandbox-browser:latest",
    networkName: "rcodex-sandbox-net",
    enforcePrivateNetBlock: true,
    shmSizeMiB: 512,
    pidsLimit: 256,
    socketDir: path.join(tmpDir, "sockets"),
    profilesDir: path.join(tmpDir, "profiles"),
    transfersDir: path.join(tmpDir, "transfers"),
    maxUploadFileBytes: 50 * 1024 * 1024,
    maxTransferTotalBytes: 200 * 1024 * 1024,
  };
}

describe("WP-3: DockerSandboxRuntime & DockerVmAgentTransport", () => {
  it("capabilities 校验隔离网桥 enable_icc=false（Fail-Closed）、镜像存在性与 runsc/runc isolationLevel", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-sbx-cap-"));
    try {
      // 1. 隔离网络未启用 enable_icc=false -> network-unready
      const badNet = makeMockCli((args) => {
        if (args[0] === "info") return { stdout: JSON.stringify({ Runtimes: { runc: {} } }) };
        if (args[0] === "image") return { stdout: "sha256:abc" };
        if (args[0] === "network") return { stdout: JSON.stringify([{ Options: { "com.docker.network.bridge.enable_icc": "true" } }]) };
        return {};
      });
      const rtBad = new DockerSandboxRuntime({ enabled: true, docker: makeBaseDockerConfig(tmpDir), cli: badNet.cli });
      const capBad = await rtBad.capabilities();
      assert.equal(capBad.available, false);
      assert.equal(capBad.reason, "network-unready");

      // 2. 网络合格且存在 runsc + runtime=auto -> gvisor-container，并触发启动 reapOrphans
      const goodNet = makeMockCli((args) => {
        if (args[0] === "info") return { stdout: JSON.stringify({ Runtimes: { runc: {}, runsc: {} } }) };
        if (args[0] === "image") return { stdout: "sha256:abc" };
        if (args[0] === "network") return { stdout: JSON.stringify([{ Options: { "com.docker.network.bridge.enable_icc": "false" } }]) };
        if (args[0] === "ps") return { stdout: "deadbeef1234\n" };
        return {};
      });
      const rtGood = new DockerSandboxRuntime({
        enabled: true,
        docker: { ...makeBaseDockerConfig(tmpDir), runtime: "auto" },
        cli: goodNet.cli,
        probeGuestScript: async () => ({ ok: true, realPath: "/tmp/rcodex-guest.cjs", sizeBytes: 1024, sha256Short: "abcdef012345" }),
      });
      const capGood = await rtGood.capabilities();
      assert.equal(capGood.available, true);
      assert.equal(capGood.isolationLevel, "gvisor-container");
      assert.equal(capGood.vncAvailable, true);
      assert.equal(capGood.persistentProfile, true);
      assert.ok(goodNet.calls.some((c) => c[0] === "rm" && c[1] === "-f" && c[2] === "deadbeef1234"), "首次探活应清理孤儿容器");
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("全套安全启动参数、D-04 UID/GID 自适应、并发上限与 Profile 独占锁、pause/resume/destroy 与 clearPersistentProfile", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-sbx-rt-"));
    try {
      const mock = makeMockCli(() => ({ exitCode: 0, stdout: "cid-1" }));
      const guestFile = path.join(tmpDir, "rcodex-guest.cjs");
      await fs.writeFile(guestFile, "console.log('guest');", { mode: 0o644 });
      const runtime = new DockerSandboxRuntime({
        enabled: true,
        docker: { ...makeBaseDockerConfig(tmpDir), runtime: "runsc", guestScriptHostPath: guestFile },
        limits: { maxConcurrent: 2, memoryMiB: 2048, cpus: 2 },
        cli: mock.cli,
        readyTimeoutMs: 500,
        getUid: () => 1005,
        getGid: () => 1005,
      });

      // 1. 创建容器并验证安全参数与 D-04 非 root UID/GID 对齐
      const vm1 = await runtime.create({
        ownerId: "user-1",
        sessionId: "sess-1",
        persistentBrowserSpaceId: "bot-finance",
      });
      const runCall = mock.calls.find((c) => c[0] === "run");
      assert.ok(runCall);
      assert.ok(runCall.includes("--read-only"));
      assert.ok(runCall.includes("--cap-drop=ALL"));
      assert.ok(runCall.includes("no-new-privileges:true"));
      assert.ok(runCall.includes("--runtime") && runCall.includes("runsc"));
      assert.ok(runCall.includes("--user") && runCall.includes("1005:1005"));
      assert.ok(runCall.includes("RCODEX_GUEST_CHROME_NO_SANDBOX=1"));
      assert.ok(runCall.includes("RCODEX_BROWSER_PROFILE_DIR=/workspace/profile"));
      assert.ok(
        runCall.some((arg) => arg.endsWith(":/usr/local/libexec/rcodex-guest.cjs:ro")),
        "必须将宿主机 rcodex-guest.cjs 以只读挂载进容器",
      );

      // 2. 同 Profile 独占锁拦截并发创建
      await assert.rejects(
        () => runtime.create({ ownerId: "user-1", sessionId: "sess-2", persistentBrowserSpaceId: "bot-finance" }),
        (err: unknown) => err instanceof ComputerUseError && err.code === "COMPUTER_USE_BUSY",
      );

      // 3. 写入 ready 与 vnc.sock 哨兵后 start 成功
      const vncPath = runtime.getVncSocketPath(vm1.id)!;
      await fs.writeFile(path.join(path.dirname(vncPath), "ready"), "1");
      await fs.writeFile(vncPath, "");
      const started = await runtime.start(vm1.id);
      assert.equal(started.status, "running");

      // 4. pause / resume / stop
      await runtime.pause(vm1.id);
      await runtime.resume(vm1.id);
      await runtime.stop(vm1.id);
      assert.ok(mock.calls.some((c) => c[0] === "pause"));
      assert.ok(mock.calls.some((c) => c[0] === "unpause"));
      assert.ok(mock.calls.some((c) => c[0] === "stop"));

      // 5. 并发达上限 2 拦截第 3 个容器
      const vm2 = await runtime.create({ ownerId: "user-1", sessionId: "sess-3", incognito: true });
      await assert.rejects(
        () => runtime.create({ ownerId: "user-1", sessionId: "sess-4", incognito: true }),
        (err: unknown) => err instanceof ComputerUseError && err.code === "COMPUTER_USE_BUSY",
      );

      // 6. 活跃 Profile 不可被 clearPersistentProfile 清除；destroy 释放锁后可安全清空且不删错目录
      await assert.rejects(
        () => runtime.clearPersistentProfile("bot-finance"),
        (err: unknown) => err instanceof ComputerUseError && err.code === "COMPUTER_USE_BUSY",
      );
      await runtime.destroy(vm1.id);
      await runtime.destroy(vm2.id);
      // 持久化目录仍在，可手动清空
      const profilePath = path.join(tmpDir, "profiles", "bot-finance");
      assert.ok((await fs.stat(profilePath)).isDirectory());
      await runtime.clearPersistentProfile("bot-finance");
      await assert.rejects(() => fs.stat(profilePath));

      // 非法 spaceId 被正则拒绝
      await assert.rejects(
        () => runtime.clearPersistentProfile("../etc"),
        (err: unknown) => err instanceof ComputerUseError && err.code === "COMPUTER_USE_CONTROL_REQUIRED",
      );
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("start 超时自动回滚销毁容器并释放 Profile 锁", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-sbx-to-"));
    try {
      const mock = makeMockCli(() => ({ exitCode: 0, stdout: "cid-timeout" }));
      const guestFile = path.join(tmpDir, "rcodex-guest.cjs");
      await fs.writeFile(guestFile, "console.log('guest');", { mode: 0o644 });
      const runtime = new DockerSandboxRuntime({
        enabled: true,
        docker: { ...makeBaseDockerConfig(tmpDir), guestScriptHostPath: guestFile },
        cli: mock.cli,
        readyTimeoutMs: 220,
      });
      const vm = await runtime.create({ ownerId: "u1", persistentBrowserSpaceId: "bot-timeout" });
      await assert.rejects(
        () => runtime.start(vm.id),
        (err: unknown) => err instanceof ComputerUseError && err.code === "COMPUTER_USE_VM_FAILED",
      );
      assert.ok(mock.calls.some((c) => c[0] === "rm" && c[1] === "-f"));
      // 锁已释放，可再次创建
      const vmRetry = await runtime.create({ ownerId: "u1", persistentBrowserSpaceId: "bot-timeout" });
      await runtime.destroy(vmRetry.id);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("DockerVmAgentTransport: bind 后 seq=1 health 握手、动作执行与异常退出触发 disconnected", async () => {
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    const proc = Object.assign(new EventEmitter(), {
      stdin,
      stdout,
      stderr,
      kill: () => {
        proc.emit("close", 0, null);
        return true;
      },
    }) as unknown as ChildProcessWithoutNullStreams;

    let capturedExecArgs: readonly string[] = [];
    let boundToken = "";
    const receivedFrames: Array<Record<string, unknown>> = [];
    stdin.on("data", (buf: Buffer) => {
      for (const line of buf.toString("utf8").split("\n").filter(Boolean)) {
        const frame = JSON.parse(line) as Record<string, unknown>;
        receivedFrames.push(frame);
        if (frame.type === "bind") {
          boundToken = String(frame.token);
        } else if (frame.operation === "health") {
          stdout.write(
            JSON.stringify({
              version: 1,
              seq: frame.seq,
              ok: true,
              sessionId: frame.sessionId,
              token: boundToken,
              result: { ready: true, transport: "ssh-stdio" },
            }) + "\n",
          );
        } else if (frame.operation === "action") {
          stdout.write(
            JSON.stringify({
              version: 1,
              seq: frame.seq,
              ok: true,
              sessionId: frame.sessionId,
              token: boundToken,
              result: { ok: true },
            }) + "\n",
          );
        }
      }
    });

    const cli: DockerCli = {
      binary: "/usr/bin/docker",
      async run() {
        return { exitCode: 0, signal: null, stdout: "", stderr: "", timedOut: false };
      },
      spawnInteractive(args) {
        capturedExecArgs = args;
        return proc;
      },
    };

    const transport = new DockerVmAgentTransport({
      containerName: "rcodex-sbx_0123456789abcdef",
      sessionId: "sess-transport-1",
      userSpec: "1000:1000",
      persistentBrowserSpaceId: "bot-alpha",
      cli,
      closeGraceMs: 80,
    });

    const healthy = await transport.health(AbortSignal.timeout(3_000));
    assert.equal(healthy, true);
    assert.equal(capturedExecArgs[0], "exec");
    assert.equal(capturedExecArgs[1], "-i");
    assert.equal(receivedFrames[0]?.type, "bind");
    assert.equal(receivedFrames[1]?.operation, "health");
    assert.equal(receivedFrames[1]?.seq, 1);

    const actRes = await transport.request({ type: "screenshot" }, AbortSignal.timeout(3_000));
    assert.deepEqual(actRes, { ok: true });

    // 子进程意外退出触发 disconnected 信号
    assert.equal(transport.disconnected.aborted, false);
    proc.emit("close", 137, "SIGKILL");
    assert.equal(transport.disconnected.aborted, true);
  });
});
