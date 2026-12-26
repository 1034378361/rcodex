import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { describe, it } from "node:test";
import { ComputerUseBackend } from "../computer-use/computer-use-backend.js";
import { ComputerUseService } from "../computer-use/computer-use-service.js";
import { ComputerUseSettingsStore } from "../computer-use/computer-use-settings-store.js";
import { createComputerUseSandboxRoutes } from "../routes/computer-use-sandbox-routes.js";
import type { GatewayHttpRequestContext } from "../routes/gateway-route-context.js";
import type { DockerCli, DockerCliResult } from "./docker-cli.js";
import {
  assertSafeHttpsUrlWithDns,
  fetchWithSsrfGuard,
  SandboxImageError,
} from "./docker-image-manifest.js";
import { DockerImageManager } from "./docker-image-manager.js";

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
      throw new Error("unused");
    },
  };
  return { cli, calls };
}

function makeHttpCtx(method: string, pathname: string, body?: unknown): {
  ctx: GatewayHttpRequestContext;
  response: () => { status: number; json: Record<string, unknown> };
} {
  const payload = body !== undefined ? JSON.stringify(body) : "";
  const req = Readable.from(payload ? [Buffer.from(payload)] : []) as unknown as GatewayHttpRequestContext["req"];
  (req as unknown as { headers: Record<string, string> }).headers = { "content-type": "application/json" };
  let status = 0;
  let rawOut = "";
  const res = {
    setHeader: () => {},
    writeHead: (code: number) => { status = code; },
    end: (chunk?: string | Buffer) => { rawOut += chunk ? String(chunk) : ""; },
  } as unknown as GatewayHttpRequestContext["res"];
  const ctx = {
    req,
    res,
    method,
    pathname,
    requestUrl: new URL(`http://127.0.0.1${pathname}`),
    authorizedAsUser: true,
  } as unknown as GatewayHttpRequestContext;
  return {
    ctx,
    response: () => ({ status, json: rawOut ? JSON.parse(rawOut) as Record<string, unknown> : {} }),
  };
}

describe("PRD-33 Commit 2: R2 安全拉取状态机、SSRF 守卫与 7 端点路由", () => {
  it("HTTPS + DNS 全 IP SSRF 守卫拦截 HTTP、私网、回环、云元数据与 302 跳往内网", async () => {
    const publicDns = async () => [{ address: "104.21.10.1", family: 4 }];
    const privateDns = async () => [{ address: "192.168.1.10", family: 4 }];
    const metadataDns = async () => [{ address: "169.254.169.254", family: 4 }];

    await assert.rejects(
      () => assertSafeHttpsUrlWithDns("http://dl.rcodex.org/sandbox/manifest.json", publicDns),
      (err: unknown) => err instanceof SandboxImageError && err.code === "SANDBOX_URL_FORBIDDEN",
    );
    await assert.rejects(
      () => assertSafeHttpsUrlWithDns("https://127.0.0.1/manifest.json", publicDns),
      (err: unknown) => err instanceof SandboxImageError && err.code === "SANDBOX_URL_FORBIDDEN",
    );
    await assert.rejects(
      () => assertSafeHttpsUrlWithDns("https://internal.example.com/a.tar.gz", privateDns),
      (err: unknown) => err instanceof SandboxImageError && err.code === "SANDBOX_URL_FORBIDDEN",
    );
    await assert.rejects(
      () => assertSafeHttpsUrlWithDns("https://meta.example.com/a.tar.gz", metadataDns),
      (err: unknown) => err instanceof SandboxImageError && err.code === "SANDBOX_URL_FORBIDDEN",
    );

    // 重定向跳往内网必须被拦截
    await assert.rejects(
      () =>
        fetchWithSsrfGuard("https://dl.rcodex.org/sandbox/manifest.json", {
          dnsLookupImpl: async (host) => (host === "dl.rcodex.org" ? [{ address: "104.21.10.1", family: 4 }] : [{ address: "10.0.0.5", family: 4 }]),
          fetchImpl: async () => new Response(null, { status: 302, headers: { location: "https://evil-internal.local/p.tar.gz" } }),
        }),
      (err: unknown) => err instanceof SandboxImageError && err.code === "SANDBOX_URL_FORBIDDEN",
    );
  });

  it("流式下载 + 边下边算 sha256 + docker load + Tag 对齐 + 100% 删除 .part 残片", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-img-ok-"));
    try {
      const archiveBytes = Buffer.from("fake-gzip-tar-archive-payload-for-docker-load");
      const sha256 = createHash("sha256").update(archiveBytes).digest("hex");
      let inspectedOnce = false;
      const mock = makeMockCli((args) => {
        if (args[0] === "load") return { exitCode: 0, stdout: "Loaded image: rcodex/sandbox-browser:v1.0" };
        if (args[0] === "image" && args[1] === "inspect") {
          if (!inspectedOnce) {
            inspectedOnce = true;
            return { exitCode: 1 };
          }
          return { exitCode: 0, stdout: "sha256:123" };
        }
        return { exitCode: 0 };
      });

      const manager = new DockerImageManager({
        dataDir: tmpDir,
        cli: mock.cli,
        arch: "amd64",
        skipDiskSpaceCheck: true,
        dnsLookupImpl: async () => [{ address: "104.21.10.1", family: 4 }],
        fetchImpl: async (url) => {
          if (String(url).endsWith("manifest.json")) {
            return new Response(
              JSON.stringify({
                schemaVersion: 1,
                imageTag: "rcodex/sandbox-browser:v1.0",
                latestAlias: "rcodex/sandbox-browser:latest",
                artifacts: {
                  amd64: {
                    url: "https://dl.rcodex.org/sandbox/v1.0-amd64.tar.gz",
                    sha256,
                    sizeBytes: archiveBytes.byteLength,
                  },
                },
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          return new Response(archiveBytes, {
            status: 200,
            headers: { "content-length": String(archiveBytes.byteLength) },
          });
        },
      });

      const initial = manager.startPull({
        targetImage: "rcodex/sandbox-browser:latest",
        manifestUrl: "https://dl.rcodex.org/sandbox/manifest.json",
      });
      assert.equal(initial.phase, "fetching_manifest");

      // 并发二次拉取应返回 409 SANDBOX_IMAGE_PULL_IN_PROGRESS
      assert.throws(
        () => manager.startPull({ targetImage: "rcodex/sandbox-browser:latest", manifestUrl: "https://dl.rcodex.org/sandbox/manifest.json" }),
        (err: unknown) => err instanceof SandboxImageError && err.statusCode === 409 && err.code === "SANDBOX_IMAGE_PULL_IN_PROGRESS",
      );

      await manager.waitForIdle();
      const final = manager.getPullSnapshot();
      assert.equal(final.phase, "ready");
      assert.equal(final.percent, 100);
      assert.ok(mock.calls.some((c) => c[0] === "load" && c[1] === "-i"));
      assert.ok(mock.calls.some((c) => c[0] === "tag" && c[1] === "rcodex/sandbox-browser:v1.0" && c[2] === "rcodex/sandbox-browser:latest"));

      // 临时目录中 0 残留 .part 文件
      const leftover = await fs.readdir(manager.tmpDir).catch(() => []);
      assert.equal(leftover.length, 0, "导入完成后必须 100% 删除临时 .part 文件");
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("错 sha256 拦截并删残片；取消下载立即中止并删残片；删除镜像校验活跃容器", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-img-err-"));
    try {
      const mock = makeMockCli((args) => {
        if (args[0] === "ps") return { exitCode: 0, stdout: "" };
        if (args[0] === "image" && args[1] === "inspect") return { exitCode: 0, stdout: "480000000" };
        return { exitCode: 0 };
      });

      // 1. 错 sha256 拦截
      const badShaMgr = new DockerImageManager({
        dataDir: tmpDir,
        cli: mock.cli,
        skipDiskSpaceCheck: true,
        dnsLookupImpl: async () => [{ address: "104.21.10.1", family: 4 }],
        fetchImpl: async () => new Response(Buffer.from("corrupted-bytes"), { status: 200 }),
      });
      badShaMgr.startPull({
        targetImage: "rcodex/sandbox-browser:latest",
        archiveUrl: "https://dl.rcodex.org/sandbox/corrupted.tar.gz",
        expectedSha256: "a".repeat(64),
      });
      await badShaMgr.waitForIdle();
      assert.equal(badShaMgr.getPullSnapshot().phase, "failed");
      assert.equal(badShaMgr.getPullSnapshot().errorCode, "SANDBOX_SHA256_MISMATCH");
      assert.equal((await fs.readdir(badShaMgr.tmpDir)).length, 0);

      // 2. 取消慢速下载并清理残片
      const cancelMgr = new DockerImageManager({
        dataDir: tmpDir,
        cli: mock.cli,
        skipDiskSpaceCheck: true,
        dnsLookupImpl: async () => [{ address: "104.21.10.1", family: 4 }],
        fetchImpl: async (_url, init) =>
          new Response(
            new ReadableStream({
              start(ctrl) {
                ctrl.enqueue(new Uint8Array(1024));
                init?.signal?.addEventListener("abort", () => {
                  try { ctrl.error(new Error("aborted")); } catch { /* ignore */ }
                });
              },
            }),
            { status: 200, headers: { "content-length": "10485760" } },
          ),
      });
      cancelMgr.startPull({
        targetImage: "rcodex/sandbox-browser:latest",
        archiveUrl: "https://dl.rcodex.org/sandbox/slow.tar.gz",
        expectedSha256: "b".repeat(64),
      });
      await new Promise((r) => setTimeout(r, 30));
      const cancelRes = cancelMgr.cancelPull();
      assert.equal(cancelRes.cancelled, true);
      await cancelMgr.waitForIdle();
      assert.equal(cancelMgr.getPullSnapshot().phase, "cancelled");
      assert.equal((await fs.readdir(cancelMgr.tmpDir)).length, 0);

      // 3. 删除镜像：有活跃会话返回 409，无活跃会话成功清理并返回 reclaimedBytes
      await assert.rejects(
        () => cancelMgr.removeImage("rcodex/sandbox-browser:latest", 1),
        (err: unknown) => err instanceof SandboxImageError && err.statusCode === 409 && err.code === "SANDBOX_CONTAINERS_RUNNING",
      );
      const rmOk = await cancelMgr.removeImage("rcodex/sandbox-browser:latest", 0);
      assert.equal(rmOk.removed, true);
      assert.equal(rmOk.reclaimedBytes, 480000000);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("7 端点路由：关闭态 /sandbox/status 0 Docker 探测，PATCH /settings 热启停与进度 O(1) 查询", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-sbx-routes-"));
    try {
      const settingsStore = new ComputerUseSettingsStore(tmpDir, {});
      const initial = await settingsStore.load();
      const backend = new ComputerUseBackend(settingsStore.toComputerUseConfig(initial), tmpDir);
      const mock = makeMockCli(() => ({ exitCode: 0, stdout: "" }));
      const imageManager = new DockerImageManager({ dataDir: tmpDir, cli: mock.cli, skipDiskSpaceCheck: true });
      const service = new ComputerUseService({
        runtime: backend.runtime,
        enabled: backend.enabled,
        limits: backend.limits,
        getRuntime: () => backend.runtime,
        getEnabled: () => backend.enabled,
        getLimits: () => backend.limits,
        getBackend: () => backend.backendKind,
        store: {} as never,
        approvals: {} as never,
        publisher: { emitApprovalRequested: () => {}, emitApprovalResolved: () => {} },
        canAccess: () => false,
        executorFactory: async () => { throw new Error("unused"); },
        onCleanupFailure: () => {},
      });
      const routes = createComputerUseSandboxRoutes({
        settingsStore,
        backend,
        service,
        imageManager,
        dockerCli: mock.cli,
      });

      // 1. GET /computer-use/settings 默认关闭
      const g1 = makeHttpCtx("GET", "/computer-use/settings");
      assert.equal(await routes(g1.ctx), true);
      assert.equal(g1.response().status, 200);
      assert.equal(g1.response().json.enabled, false);

      // 2. 关闭态 GET /computer-use/sandbox/status -> 0 Docker CLI 调用
      const s1 = makeHttpCtx("GET", "/computer-use/sandbox/status");
      await routes(s1.ctx);
      assert.equal(s1.response().status, 200);
      assert.equal(s1.response().json.enabled, false);
      assert.equal(mock.calls.length, 0, "关闭态体检不得调用任何 Docker 命令");

      // 3. PATCH /computer-use/settings 热开启
      const p1 = makeHttpCtx("PATCH", "/computer-use/settings", { enabled: true, docker: { maxConcurrent: 4 } });
      await routes(p1.ctx);
      assert.equal(p1.response().status, 200);
      assert.equal(p1.response().json.enabled, true);
      assert.equal(backend.enabled, true);

      // 4. GET /computer-use/sandbox/image/pull 纯内存 O(1)
      const pullGet = makeHttpCtx("GET", "/computer-use/sandbox/image/pull");
      await routes(pullGet.ctx);
      assert.equal(pullGet.response().status, 200);
      assert.equal(pullGet.response().json.phase, "idle");

      await backend.shutdown();
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
