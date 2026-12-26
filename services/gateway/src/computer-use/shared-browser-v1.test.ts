import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { describe, it } from "node:test";
import type { ChildProcess } from "node:child_process";
import type { DockerCli, DockerRunResult } from "../vm/docker-cli.js";
import { DockerSandboxRuntime } from "../vm/docker-sandbox-runtime.js";
import { DockerVmAgentTransport } from "../vm/docker-vm-agent-transport.js";
import { DockerImageManager } from "../vm/docker-image-manager.js";
import { GuestX11BrowserDriver } from "../vm/guest-x11-driver.js";
import { SHARED_BROWSER_SPACE_ID } from "../vm/vm-runtime.js";
import { createComputerUseSandboxRoutes } from "../routes/computer-use-sandbox-routes.js";
import { ComputerUseBackend } from "./computer-use-backend.js";
import { ComputerUseError, computerUseErrorResponse } from "./computer-use-errors.js";
import { ComputerUseService } from "./computer-use-service.js";
import { ComputerUseSettingsStore } from "./computer-use-settings-store.js";
import { readComputerUseConfig } from "./computer-use-config.js";

function createMockDockerCli(handlers: (args: string[]) => DockerRunResult | Promise<DockerRunResult>): {
  cli: DockerCli;
  calls: string[][];
} {
  const calls: string[][] = [];
  const cli: DockerCli = {
    async run(args: string[]) {
      calls.push([...args]);
      return await handlers(args);
    },
    spawnInteractive() {
      throw new Error("not_used_in_this_test");
    },
  };
  return { cli, calls };
}

function makeHttpCtx(method: string, pathname: string, body?: unknown) {
  let status = 0;
  let responseBody = "";
  const req = {
    on(event: string, cb: (chunk?: unknown) => void) {
      if (event === "data" && body !== undefined) {
        cb(Buffer.from(JSON.stringify(body), "utf8"));
      }
      if (event === "end") {
        cb();
      }
      return this;
    },
    resume() {},
    destroy() {},
  };
  const res = {
    statusCode: 0,
    setHeader() {},
    writeHead(code: number) {
      status = code;
      this.statusCode = code;
    },
    end(payload?: string) {
      responseBody = payload ?? "";
    },
  };
  return {
    ctx: {
      req,
      res,
      pathname,
      method,
      authorizedAsUser: true,
      requestUrl: new URL(`http://127.0.0.1:8787${pathname}`),
    } as never,
    result: () => ({ status, json: responseBody ? JSON.parse(responseBody) : null }),
  };
}

describe("共享浏览器沙箱 V1 全链路验证", () => {
  it("共享容器租约池：首次拉起、并发互斥 409、无痕并行、释放后秒级复用与 pause/stop 唤醒", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "rcodex-shared-v1-"));
    try {
      const cfg = readComputerUseConfig(
        {
          COMPUTER_USE_ENABLED: "true",
          COMPUTER_USE_PROVIDER: "docker",
          COMPUTER_USE_DOCKER_MODE: "shared",
          COMPUTER_USE_DOCKER_IDLE_PAUSE_SEC: "60",
          COMPUTER_USE_DOCKER_IDLE_STOP_SEC: "300",
        },
        root,
      );
      const guestPath = path.join(root, "rcodex-guest.cjs");
      await writeFile(guestPath, "// stub\n");

      let sharedContainerRunCount = 0;
      const { cli, calls } = createMockDockerCli(async (args) => {
        if (args[0] === "run") {
          const nameIdx = args.indexOf("--name");
          const cname = nameIdx >= 0 ? args[nameIdx + 1] : "";
          if (cname === "rcodex-shared-default") sharedContainerRunCount += 1;
          const sockMount = args.find((a) => a.endsWith(":/run/rcodex:rw"));
          if (sockMount) {
            const hostSockDir = sockMount.slice(0, sockMount.indexOf(":/run/rcodex:rw"));
            await writeFile(path.join(hostSockDir, "ready"), "1");
            await writeFile(path.join(hostSockDir, "vnc.sock"), "");
          }
          return { exitCode: 0, stdout: "cid1234567890ab\n", stderr: "", timedOut: false };
        }
        return { exitCode: 0, stdout: "", stderr: "", timedOut: false };
      });

      const runtime = new DockerSandboxRuntime({
        enabled: true,
        docker: cfg.docker!,
        limits: cfg.limits,
        cli,
        resolveGuestScript: async () => ({ realPath: guestPath, sizeBytes: 8, sha256Short: "abcd1234ef56" }),
      });

      // 1. Bot A 申请共享租约 -> 首次拉起 rcodex-shared-default
      const vmA = await runtime.create({ ownerId: "owner-1", sessionId: "sess-a", taskBotId: "bot-alpha" });
      assert.equal(runtime.isSharedLeaseVm(vmA.id), true);
      assert.equal(runtime.getContainerName(vmA.id), "rcodex-shared-default");
      assert.equal(sharedContainerRunCount, 1);
      const runCall = calls.find((c) => c[0] === "run")!;
      assert.ok(runCall.includes("rcodex.role=shared-pool"));
      assert.ok(runCall.includes("rcodex.profile.space=shared-default"));
      assert.ok(runCall.includes("4096m"));
      assert.ok(runCall.includes("1024"));
      await runtime.start(vmA.id);

      // 2. 租约占用期间，Bot B 非无痕申请 -> 409 COMPUTER_USE_BUSY + shared_lease_occupied + activeLease
      let busyErr: unknown;
      try {
        await runtime.create({ ownerId: "owner-1", sessionId: "sess-b", taskBotId: "bot-beta" });
      } catch (err) {
        busyErr = err;
      }
      assert.ok(busyErr instanceof ComputerUseError);
      const mapped = computerUseErrorResponse(busyErr);
      assert.equal(mapped.status, 409);
      assert.equal(mapped.body.error, "COMPUTER_USE_BUSY");
      assert.equal(mapped.body.busyReason, "shared_lease_occupied");
      assert.equal((mapped.body.activeLease as { sessionId: string; taskBotId?: string }).sessionId, "sess-a");
      assert.equal((mapped.body.activeLease as { taskBotId?: string }).taskBotId, "bot-alpha");

      // 3. 同一时刻显式 incognito=true 并行另起独立无痕容器，互不冲突
      const vmIncognito = await runtime.create({ ownerId: "owner-1", sessionId: "sess-inc", incognito: true });
      assert.equal(runtime.isSharedLeaseVm(vmIncognito.id), false);
      assert.match(runtime.getContainerName(vmIncognito.id) ?? "", /^rcodex-sbx_[a-f0-9]{16}$/);
      await runtime.destroy(vmIncognito.id);

      // 4. Bot A 释放租约不销毁共享容器；Bot B 立即秒级复用同一容器（不重新 docker run）
      await runtime.destroy(vmA.id);
      assert.equal(runtime.getActiveSharedLease(), undefined);
      assert.equal(runtime.getSharedPoolStatus(), "running");

      const vmB = await runtime.create({ ownerId: "owner-1", sessionId: "sess-b2", taskBotId: "bot-beta" });
      assert.equal(sharedContainerRunCount, 1, "复用已运行共享容器不应重复 docker run");
      assert.equal(vmB.status, "running");

      // 5. 模拟容器 paused 后唤醒：应走 docker unpause 而非重新 docker run
      await runtime.pause(vmB.id);
      await runtime.destroy(vmB.id);
      assert.equal(runtime.getSharedPoolStatus(), "paused");
      const vmC = await runtime.create({ ownerId: "owner-1", sessionId: "sess-c", taskBotId: "bot-gamma" });
      assert.ok(calls.some((c) => c[0] === "unpause" && c[1] === "rcodex-shared-default"));
      assert.equal(sharedContainerRunCount, 1);
      await runtime.destroy(vmC.id);

      // 6. 清空共享登录态：先优雅停删空闲共享容器，再安全删除 profiles/shared-default
      const sharedProfileDir = path.join(cfg.docker!.profilesDir, SHARED_BROWSER_SPACE_ID);
      await writeFile(path.join(sharedProfileDir, "Cookies"), "mock-cookie");
      await runtime.clearPersistentProfile(SHARED_BROWSER_SPACE_ID);
      await assert.rejects(() => stat(sharedProfileDir));
      assert.ok(calls.some((c) => c[0] === "stop" && c.includes("rcodex-shared-default")));
      assert.ok(calls.some((c) => c[0] === "rm" && c.includes("rcodex-shared-default")));

      await runtime.shutdown();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("DockerVmAgentTransport 放行共享容器名 rcodex-shared-default 与 shared-default 空间", () => {
    const transport = new DockerVmAgentTransport({
      containerName: "rcodex-shared-default",
      sessionId: "sess-shared-1",
      persistentBrowserSpaceId: SHARED_BROWSER_SPACE_ID,
      sharedPersistBrowser: true,
    });
    assert.equal(transport.kind, "docker-stdio");
  });

  it("GuestX11BrowserDriver 在 RCODEX_SHARED_PERSIST_BROWSER=1 下跨会话保活并复用已有 Chromium", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "rcodex-guest-shared-"));
    try {
      const profileDir = path.join(root, "profile");
      await mkdir(profileDir, { recursive: true });
      const spawned: Array<{ cmd: string; args: string[] }> = [];
      let killedBrowser = false;

      const makeFakeChild = (cmd: string, args: string[]) => {
        const ee = new EventEmitter() as ChildProcess;
        const stdout = new PassThrough();
        const stderr = new PassThrough();
        Object.assign(ee, {
          pid: 43210,
          exitCode: null,
          signalCode: null,
          stdout,
          stderr,
          stdin: new PassThrough(),
          unref() {},
          kill() {
            if (cmd.includes("chromium")) killedBrowser = true;
            return true;
          },
        });
        queueMicrotask(() => {
          ee.emit("spawn");
          if (cmd.includes("xdotool")) {
            const out = args[0] === "getdisplaygeometry" ? "1280 900\n" : "123456\n";
            stdout.end(Buffer.from(out));
            stderr.end();
            (ee as unknown as { exitCode: number }).exitCode = 0;
            ee.emit("close", 0, null);
          } else if (args.includes("https://github.com")) {
            // Singleton 打开新标签子进程瞬时退出
            stdout.end();
            stderr.end();
            (ee as unknown as { exitCode: number }).exitCode = 0;
            ee.emit("close", 0, null);
          }
        });
        return ee;
      };

      // 1. 首次启动：无存活 Chromium，拉起新实例；stop() 严禁向 Chromium 发 kill
      const driver1 = new GuestX11BrowserDriver({
        preferredBinary: "/usr/bin/chromium",
        env: {
          DISPLAY: ":99",
          RCODEX_BROWSER_PROFILE_DIR: profileDir,
          RCODEX_SHARED_PERSIST_BROWSER: "1",
          RCODEX_GUEST_CHROME_NO_SANDBOX: "1",
        },
        hasRunningBrowserForDir: async () => false,
        canExecute: async (bin) => bin.includes("chromium") || bin.includes("xdotool"),
        spawnProcess: (cmd, args) => {
          spawned.push({ cmd, args: [...args] });
          return makeFakeChild(cmd, args);
        },
        killProcessGroupFn: () => {
          killedBrowser = true;
        },
      });
      await driver1.initialize("about:blank", { persistentBrowserSpaceId: SHARED_BROWSER_SPACE_ID });
      assert.equal(await driver1.health(), true);
      await driver1.stop();
      assert.equal(killedBrowser, false, "共享保活模式 stop() 不得杀常驻 Chromium");

      // 2. 第二次会话：检测到已有存活 Chromium，直接复用并通过 Singleton 打开新 URL
      spawned.length = 0;
      const driver2 = new GuestX11BrowserDriver({
        preferredBinary: "/usr/bin/chromium",
        env: {
          DISPLAY: ":99",
          RCODEX_BROWSER_PROFILE_DIR: profileDir,
          RCODEX_SHARED_PERSIST_BROWSER: "1",
          RCODEX_GUEST_CHROME_NO_SANDBOX: "1",
        },
        hasRunningBrowserForDir: async () => true,
        canExecute: async (bin) => bin.includes("chromium") || bin.includes("xdotool"),
        spawnProcess: (cmd, args) => {
          spawned.push({ cmd, args: [...args] });
          return makeFakeChild(cmd, args);
        },
      });
      await driver2.initialize("https://github.com", { persistentBrowserSpaceId: SHARED_BROWSER_SPACE_ID });
      const singletonLaunch = spawned.find((s) => s.cmd.includes("chromium"));
      assert.ok(singletonLaunch, "非 about:blank 应调用 Chromium Singleton 打开新标签");
      assert.ok(singletonLaunch.args.includes("https://github.com"));
      assert.equal(singletonLaunch.args.includes("--start-maximized"), false, "复用态不应重复拉起完整新实例参数");
      assert.equal(await driver2.health(), true);
      await driver2.stop();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("旧 settings.json 自动兼容补齐、PATCH 容器字段 409 门控、DELETE shared-profile 与删镜像无死锁", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "rcodex-shared-routes-"));
    try {
      // 1. 写入旧版 settings.json（无 mode/memoryMiB/cpus/idlePauseSec/idleStopSec）
      const store = new ComputerUseSettingsStore(root, {});
      await mkdir(path.dirname(store.filePath), { recursive: true });
      await writeFile(store.filePath, JSON.stringify({
        version: 1,
        enabled: true,
        provider: "docker",
        docker: {
          image: "rcodex/sandbox-browser:latest",
          manifestUrl: "https://dl.rcodex.org/sandbox/manifest.json",
          runtime: "auto",
          networkName: "rcodex-sandbox-net",
          enforcePrivateNetBlock: true,
          maxConcurrent: 3,
        },
        updatedAt: "2026-12-25T00:00:00.000Z",
      }));

      const loaded = await store.load();
      assert.equal(loaded.docker.mode, "shared");
      assert.equal(loaded.docker.memoryMiB, 4096);
      assert.equal(loaded.docker.cpus, 4);
      assert.equal(loaded.docker.idlePauseSec, 300);
      assert.equal(loaded.docker.idleStopSec, 3600);

      // 2. 路由门控：有活跃会话时 PATCH 修改 docker.mode 返回 409；无活跃会话时允许保存并清理镜像/共享登录态
      let activeCount = 1;
      let stoppedAll = false;
      let clearedSpace: string | undefined;
      let toreDownIdle = false;
      const { cli } = createMockDockerCli(async (args) => {
        if (args[0] === "ps" && args.includes("label=rcodex.role=shared-pool")) {
          return { exitCode: 0, stdout: "abcdef123456\n", stderr: "", timedOut: false };
        }
        if (args[0] === "ps") {
          return { exitCode: 0, stdout: "", stderr: "", timedOut: false };
        }
        if (args[0] === "image" && args[1] === "inspect") {
          return { exitCode: 0, stdout: "1600000000\n", stderr: "", timedOut: false };
        }
        return { exitCode: 0, stdout: "", stderr: "", timedOut: false };
      });
      const backend = new ComputerUseBackend(store.toComputerUseConfig(loaded), root);
      backend.clearPersistentProfile = async (spaceId: string) => {
        if (activeCount > 0) {
          throw new ComputerUseError("COMPUTER_USE_BUSY", {
            busyReason: "shared_lease_occupied",
            activeSessionCount: activeCount,
          });
        }
        clearedSpace = spaceId;
      };
      backend.teardownIdleSharedContainer = async () => {
        toreDownIdle = true;
      };
      const imageManager = new DockerImageManager({ dataDir: root, cli });
      const routes = createComputerUseSandboxRoutes({
        settingsStore: store,
        backend,
        service: {
          activeSessionCount: () => activeCount,
          stopAllActive: async () => {
            stoppedAll = true;
            activeCount = 0;
          },
        } as never,
        imageManager,
        dockerCli: cli,
      });

      // 有活跃会话修改 mode -> 409
      const patchBusy = makeHttpCtx("PATCH", "/computer-use/settings", { docker: { mode: "isolated" } });
      await routes(patchBusy.ctx);
      assert.equal(patchBusy.result().status, 409);
      assert.equal(patchBusy.result().json.error, "COMPUTER_USE_BUSY");

      // 有活跃会话清空 shared-profile -> 409
      const clearBusy = makeHttpCtx("DELETE", "/computer-use/sandbox/shared-profile");
      await routes(clearBusy.ctx);
      assert.equal(clearBusy.result().status, 409);
      assert.equal(clearBusy.result().json.busyReason, "shared_lease_occupied");

      // 带 forceStopActive=true 修改资源 -> 200 并先停活跃会话
      const patchForce = makeHttpCtx("PATCH", "/computer-use/settings", {
        forceStopActive: true,
        docker: { memoryMiB: 6144, cpus: 6 },
      });
      await routes(patchForce.ctx);
      assert.equal(patchForce.result().status, 200);
      assert.equal(stoppedAll, true);
      assert.equal(patchForce.result().json.docker.memoryMiB, 6144);
      assert.equal(patchForce.result().json.docker.cpus, 6);

      // 无活跃会话清空 shared-profile -> 200 { ok: true, cleared: true }
      const clearOk = makeHttpCtx("DELETE", "/computer-use/sandbox/shared-profile");
      await routes(clearOk.ctx);
      assert.equal(clearOk.result().status, 200);
      assert.deepEqual(clearOk.result().json, { ok: true, cleared: true });
      assert.equal(clearedSpace, SHARED_BROWSER_SPACE_ID);

      // 无活跃会话删除镜像 -> 先清掉空闲 shared-pool 容器，返回 200 无 409 死锁
      const rmImg = makeHttpCtx("DELETE", "/computer-use/sandbox/image");
      await routes(rmImg.ctx);
      assert.equal(rmImg.result().status, 200);
      assert.equal(toreDownIdle, true);
      assert.equal(rmImg.result().json.removed, true);

      await backend.shutdown();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("P1 回归：activeLease 在 executorFactory 异步窗口内严格 fail-closed 不跨权泄露", async () => {
    let releaseFirstExecutor!: () => void;
    const firstExecutorStarted = new Promise<void>((r) => {
      releaseFirstExecutor = r;
    });
    let allowFirstFinish!: () => void;
    const gateFirstExecutor = new Promise<void>((r) => {
      allowFirstFinish = r;
    });

    let activeLease: { sessionId: string; taskBotId?: string; acquiredAt: string } | undefined;
    const mockRuntime = {
      capabilities: async () => ({
        available: true,
        backend: "docker" as const,
        transport: "docker-stdio" as const,
        maxConcurrent: 3,
        vncAvailable: true,
        persistentProfile: true,
        dockerMode: "shared" as const,
      }),
      create: async (input: { sessionId?: string; taskBotId?: string }) => {
        if (activeLease) {
          throw new ComputerUseError("COMPUTER_USE_BUSY", {
            busyReason: "shared_lease_occupied",
            activeLease,
            activeSessionCount: 1,
          });
        }
        activeLease = {
          sessionId: input.sessionId ?? "sess-1",
          ...(input.taskBotId ? { taskBotId: input.taskBotId } : {}),
          acquiredAt: "2026-12-26T00:00:00.000Z",
        };
        return { id: "sbx_0000000000000001", status: "running" as const, persistent: true };
      },
      start: async () => ({ id: "sbx_0000000000000001", status: "running" as const, persistent: true }),
      pause: async () => {},
      resume: async () => {},
      stop: async () => {},
      destroy: async () => {
        activeLease = undefined;
      },
    };

    const sessionsById = new Map<string, Record<string, unknown>>([
      ["gw-sess-a", { id: "gw-sess-a" }],
      ["gw-sess-b", { id: "gw-sess-b" }],
    ]);
    const service = new ComputerUseService({
      runtime: mockRuntime,
      enabled: true,
      backend: "docker",
      getDockerMode: () => "shared",
      persistentReady: true,
      limits: {
        maxConcurrent: 3,
        memoryMiB: 4096,
        cpus: 4,
        diskGiB: 10,
        taskTimeoutMs: 60_000,
        maxActions: 100,
        actionTimeoutMs: 15_000,
        idleTimeoutMs: 60_000,
      },
      store: {
        getSessionById: (id: string) => sessionsById.get(id),
        updateComputerUseSnapshot: () => undefined,
      } as never,
      approvals: {
        createApproval: () => ({ id: "ap-1" }),
        resolveApproval: () => undefined,
      } as never,
      publisher: {
        emitApprovalRequested: () => {},
        emitApprovalResolved: () => {},
      },
      canAccess: () => true,
      executorFactory: async () => {
        releaseFirstExecutor();
        await gateFirstExecutor;
        return {
          disconnected: new AbortController().signal,
          health: async () => true,
          execute: async () => null,
          screenshot: async () => ({ type: "screen-frame", sessionId: "s", format: "jpeg", width: 1280, height: 900, seq: 1, dataBase64: "/9j/2Q==" }),
          close: async () => {},
        } as never;
      },
      onCleanupFailure: () => {},
    });

    const firstPromise = service.create("owner-a", {
      gatewaySessionId: "gw-sess-a",
      mode: "manual",
      networkPolicy: { allowedHosts: [] },
      persistentBrowserSpaceId: null,
    }, { taskBotId: "bot-secret" });

    await firstExecutorStarted;

    // 此时 owner-a 的会话尚未注册进 service.sessions，owner-b 并发申请必须 fail-closed（不泄露 activeLease）
    let secondErr: unknown;
    try {
      await service.create("owner-b", {
        gatewaySessionId: "gw-sess-b",
        mode: "manual",
        networkPolicy: { allowedHosts: [] },
        persistentBrowserSpaceId: null,
      });
    } catch (err) {
      secondErr = err;
    }
    assert.ok(secondErr instanceof ComputerUseError);
    assert.equal(secondErr.code, "COMPUTER_USE_BUSY");
    assert.equal(secondErr.details?.busyReason, "shared_lease_occupied");
    assert.equal(secondErr.details?.activeLease, undefined, "并发窗口内 occupiedHandle 未就位时严禁泄露 activeLease");

    allowFirstFinish();
    await firstPromise;
    await service.shutdown();
  });

  it("P1/P2 回归：在途 teardownIdleSharedContainer 与并发 create() 严格串行化，不误杀刚获租约的新容器", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "rcodex-shared-race-"));
    try {
      const cfg = readComputerUseConfig(
        { COMPUTER_USE_ENABLED: "true", COMPUTER_USE_PROVIDER: "docker", COMPUTER_USE_DOCKER_MODE: "shared" },
        root,
      );
      const guestPath = path.join(root, "rcodex-guest.cjs");
      await writeFile(guestPath, "// stub\n");

      let releaseTeardownStop!: () => void;
      const teardownStopStarted = new Promise<void>((r) => {
        releaseTeardownStop = r;
      });
      let allowTeardownFinish!: () => void;
      const gateTeardownStop = new Promise<void>((r) => {
        allowTeardownFinish = r;
      });
      const events: string[] = [];

      const { cli } = createMockDockerCli(async (args) => {
        events.push(args[0] ?? "");
        if (args[0] === "run") {
          const sockMount = args.find((a) => a.endsWith(":/run/rcodex:rw"));
          if (sockMount) {
            const hostSockDir = sockMount.slice(0, sockMount.indexOf(":/run/rcodex:rw"));
            await writeFile(path.join(hostSockDir, "ready"), "1");
            await writeFile(path.join(hostSockDir, "vnc.sock"), "");
          }
          return { exitCode: 0, stdout: "cid1234567890ab\n", stderr: "", timedOut: false };
        }
        if (args[0] === "stop") {
          releaseTeardownStop();
          await gateTeardownStop;
        }
        return { exitCode: 0, stdout: "", stderr: "", timedOut: false };
      });

      const runtime = new DockerSandboxRuntime({
        enabled: true,
        docker: cfg.docker!,
        limits: cfg.limits,
        cli,
        resolveGuestScript: async () => ({ realPath: guestPath, sizeBytes: 8, sha256Short: "abcd1234ef56" }),
      });

      const vm1 = await runtime.create({ ownerId: "owner-1", sessionId: "sess-1" });
      await runtime.start(vm1.id);
      await runtime.destroy(vm1.id);

      // 启动在途 teardown（卡在 docker stop），同时并发发起新 create() 与并发 clearPersistentProfile()
      const teardownPromise = runtime.teardownIdleSharedContainer();
      await teardownStopStarted;

      const createPromise = runtime.create({ ownerId: "owner-1", sessionId: "sess-2" });
      allowTeardownFinish();

      await teardownPromise;
      const vm2 = await createPromise;
      assert.equal(runtime.isSharedLeaseVm(vm2.id), true);
      assert.equal(runtime.getSharedPoolStatus(), "created");
      // 串行化顺序验证：teardown 的 rm 必须先于 create 的第二次 run，绝不会在第二次 run 之后误删新容器
      const lastRmIdx = events.lastIndexOf("rm");
      const lastRunIdx = events.lastIndexOf("run");
      assert.ok(lastRunIdx > lastRmIdx, `预期串行化后第二次 run(${lastRunIdx}) 晚于旧容器清理 rm(${lastRmIdx})，实际序列: ${events.join(",")}`);

      await runtime.destroy(vm2.id);
      await runtime.shutdown();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("客户端退出重开后同会话 create+start 幂等重连、脏指针自愈，且 getActiveByTaskBot 兜底找回活跃会话", async () => {
    const storeRecords = new Map<string, { id: string; computerUseSessionId?: string; computerUse?: unknown }>([
      ["gw-bot-a", { id: "gw-bot-a" }],
      ["gw-dirty", { id: "gw-dirty", computerUseSessionId: "stale-dead-session-id" }],
    ]);
    let runtimeCreateCalls = 0;
    const runtimeStub = {
      capabilities: async () => ({
        available: true,
        backend: "docker" as const,
        transport: "docker-stdio" as const,
        maxConcurrent: 3,
        vncAvailable: true,
        persistentProfile: true,
      }),
      create: async (input: { sessionId: string }) => {
        runtimeCreateCalls += 1;
        return { id: `vm-${input.sessionId}`, status: "created" as const, persistent: true };
      },
      start: async () => ({ id: "vm", status: "running" as const, persistent: true }),
      pause: async () => {},
      resume: async () => {},
      destroy: async () => {},
      agent: async () => ({} as never),
    };

    const service = new ComputerUseService({
      enabled: true,
      backend: "docker",
      getDockerMode: () => "shared",
      persistentReady: true,
      limits: {
        maxConcurrent: 3,
        maxActions: 12,
        idleTimeoutMs: 60_000,
        taskTimeoutMs: 600_000,
        actionTimeoutMs: 15_000,
        memoryMiB: 4096,
        cpus: 4,
        diskGiB: 10,
      },
      runtime: runtimeStub as never,
      store: {
        getSessionById: (id: string) => storeRecords.get(id),
        updateComputerUseSnapshot: (gatewaySessionId: string, snapshot: { sessionId: string; status: string }) => {
          const rec = storeRecords.get(gatewaySessionId);
          if (!rec) return;
          const terminal = ["completed", "failed", "expired", "stopped"].includes(snapshot.status);
          rec.computerUseSessionId = terminal ? undefined : snapshot.sessionId;
          rec.computerUse = snapshot;
        },
      } as never,
      approvals: {
        getApprovalById: () => undefined,
        createApproval: () => ({ id: "ap-1" }),
        resolveApproval: () => undefined,
      } as never,
      publisher: {
        emitApprovalRequested: () => {},
        emitApprovalResolved: () => {},
      },
      canAccess: (ownerId: string, gatewaySessionId: string) =>
        ownerId === "owner-a" && storeRecords.has(gatewaySessionId),
      // 模拟退出重开后 getTaskBotSessionId 未命中当前线程，验证按 taskBotId 兜底找回
      getTaskBotSessionId: async () => ({ botId: "bot-alpha", threadId: "primary" }),
      executorFactory: async () => ({
        disconnected: new AbortController().signal,
        health: async () => true,
        execute: async () => null,
        screenshot: async () => ({ type: "screen-frame", sessionId: "s", format: "jpeg", width: 1280, height: 900, seq: 1, dataBase64: "/9j/2Q==" }),
        close: async () => {},
      } as never),
      onCleanupFailure: () => {},
    });

    // 1. 首次创建并启动
    const created = await service.create("owner-a", {
      gatewaySessionId: "gw-bot-a",
      mode: "manual",
      networkPolicy: { allowedHosts: [] },
      persistentBrowserSpaceId: null,
    }, { taskBotId: "bot-alpha" });
    const started = await service.start("owner-a", created.sessionId);
    assert.equal(started.status, "agent_running");
    assert.equal(runtimeCreateCalls, 1);

    // 2. 客户端退出重开后再次触发 create + start：必须幂等重连返回同一活跃会话，而非报 429 COMPUTER_USE_BUSY
    const reconnected = await service.create("owner-a", {
      gatewaySessionId: "gw-bot-a",
      mode: "manual",
      networkPolicy: { allowedHosts: [] },
      persistentBrowserSpaceId: null,
    }, { taskBotId: "bot-alpha" });
    assert.equal(reconnected.sessionId, created.sessionId);
    assert.equal(reconnected.status, "agent_running");
    assert.equal(runtimeCreateCalls, 1, "幂等重连不得重复创建 VM");

    const startedAgain = await service.start("owner-a", reconnected.sessionId);
    assert.equal(startedAgain.sessionId, created.sessionId);
    assert.equal(startedAgain.status, "agent_running");

    // 3. getActiveByTaskBot 在线程映射缺失时兜底找回当前 owner 的活跃会话，且绝不泄露给其他 owner
    const activeForOwnerA = await service.getActiveByTaskBot("owner-a", "bot-alpha");
    assert.equal(activeForOwnerA?.sessionId, created.sessionId);
    const activeForOwnerB = await service.getActiveByTaskBot("owner-b", "bot-alpha");
    assert.equal(activeForOwnerB, null);

    // 4. store 残留脏 computerUseSessionId（内存中已无该会话）时自动自愈允许新建
    const recovered = await service.create("owner-a", {
      gatewaySessionId: "gw-dirty",
      mode: "manual",
      networkPolicy: { allowedHosts: [] },
      persistentBrowserSpaceId: null,
    });
    assert.ok(recovered.sessionId);
    assert.notEqual(recovered.sessionId, "stale-dead-session-id");
    assert.equal(runtimeCreateCalls, 2);

    await service.shutdown();
  });
});
