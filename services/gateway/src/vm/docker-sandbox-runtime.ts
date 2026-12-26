import { randomBytes } from "node:crypto";
import { constants as fsConstants } from "node:fs";
import { access, chmod, chown, lstat, mkdir, readdir, realpath, rm } from "node:fs/promises";
import path from "node:path";
import type { DockerSandboxConfig } from "../computer-use/computer-use-config.js";
import { ComputerUseError } from "../computer-use/computer-use-errors.js";
import { createDockerCli, type DockerCli } from "./docker-cli.js";
import { probeDockerSandboxEnvironment } from "./docker-network-guard.js";
import {
  probeGuestScriptHostPath,
  resolveGuestScriptHostPath,
  type GuestScriptProbeResult,
} from "./guest-script-resolver.js";
import {
  PERSISTENT_SPACE_ID_RE,
  SHARED_BROWSER_SPACE_ID,
  vmLimits,
  type CreateVmInput,
  type VmCapabilities,
  type VmInstance,
  type VmIsolationLevel,
  type VmResourceLimits,
  type VmRuntime,
} from "./vm-runtime.js";
import {
  ensureSafeSandboxDir,
  gracefulRemoveSharedContainer,
  gracefulStopSharedContainer,
  SHARED_CONTAINER_NAME,
  SHARED_SOCKET_SUBDIR,
  type ActiveSharedLease,
  type SharedPoolContainerState,
} from "./docker-shared-pool-helpers.js";

export type { ActiveSharedLease };

const SAFE_SESSION_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const VM_ID_RE = /^sbx_[a-f0-9]{16}$/;
const READY_POLL_INTERVAL_MS = 100;
const DEFAULT_READY_TIMEOUT_MS = 8_000;
const DEFAULT_FALLBACK_UID = 1000;
const DEFAULT_FALLBACK_GID = 1000;

interface DockerContainerRecord {
  id: string;
  containerName: string;
  ownerId: string;
  sessionId?: string;
  status: VmInstance["status"];
  persistent: boolean;
  persistentBrowserSpaceId?: string;
  isSharedLease?: boolean;
  socketHostDir: string;
  vncSocketPath: string;
  readyFilePath: string;
  userSpec: string;
}

export interface DockerSandboxRuntimeOptions {
  enabled: boolean;
  docker: DockerSandboxConfig;
  limits?: Partial<VmResourceLimits>;
  cli?: DockerCli;
  readyTimeoutMs?: number;
  getUid?: () => number;
  getGid?: () => number;
  now?: () => number;
  /** 仅用于单测覆盖宿主机 guest 脚本解析逻辑。 */
  resolveGuestScript?: () => Promise<{ realPath: string; sizeBytes: number; sha256Short: string }>;
  probeGuestScript?: () => Promise<GuestScriptProbeResult>;
}

/**
 * Docker 轻量隔离沙箱运行时（WP-3 + 共享浏览器沙箱 V1）：
 * - 默认 shared 模式（单共享容器 + 单常驻 Chromium + 统一 shared-default 登录态 + 两级闲置休眠）；
 * - 显式 incognito: true 或 isolated 模式走独立容器路径（不占共享租约、用完即毁）；
 * - 全套容器安全加固（非 root 自适应 UID/GID、--read-only、--cap-drop=ALL、no-new-privileges、--pids-limit、专用隔离网桥、可选 --runtime=runsc）。
 */
export class DockerSandboxRuntime implements VmRuntime {
  private readonly cli: DockerCli;
  private readonly limits: VmResourceLimits;
  private readonly readyTimeoutMs: number;
  private readonly instances = new Map<string, DockerContainerRecord>();
  private readonly creating = new Set<string>();
  private readonly activeProfileSpaces = new Map<string, string>();
  private sharedPoolContainer?: SharedPoolContainerState;
  private activeSharedLease?: ActiveSharedLease;
  private sharedLeaseLock = false;
  private sharedPoolQueue: Promise<unknown> = Promise.resolve();
  private idlePauseTimer?: ReturnType<typeof setTimeout>;
  private idleStopTimer?: ReturnType<typeof setTimeout>;
  private effectiveRuntime?: string;
  private isolationLevel: VmIsolationLevel = "hardened-container";
  private reapedOnStartup = false;
  private closed = false;

  constructor(private readonly options: DockerSandboxRuntimeOptions) {
    this.cli = options.cli ?? createDockerCli();
    this.limits = vmLimits(options.limits, "docker", options.docker.mode);
    this.readyTimeoutMs = Math.max(200, options.readyTimeoutMs ?? DEFAULT_READY_TIMEOUT_MS);
  }

  /** 按 D-04 策略决定容器内运行 UID:GID（非 root 宿主机与当前进程对齐，root 宿主机降权 1000:1000）。 */
  resolveContainerUser(): { uid: number; gid: number; userSpec: string; needsChown: boolean } {
    const rawUid = this.options.getUid?.() ?? process.getuid?.() ?? DEFAULT_FALLBACK_UID;
    const rawGid = this.options.getGid?.() ?? process.getgid?.() ?? DEFAULT_FALLBACK_GID;
    if (rawUid === 0) {
      return {
        uid: DEFAULT_FALLBACK_UID,
        gid: DEFAULT_FALLBACK_GID,
        userSpec: `${DEFAULT_FALLBACK_UID}:${DEFAULT_FALLBACK_GID}`,
        needsChown: true,
      };
    }
    return {
      uid: rawUid,
      gid: rawGid,
      userSpec: `${rawUid}:${rawGid}`,
      needsChown: false,
    };
  }

  getContainerName(vmId: string): string | undefined {
    return this.instances.get(vmId)?.containerName;
  }

  getContainerUserSpec(vmId: string): string | undefined {
    return this.instances.get(vmId)?.userSpec;
  }

  getVncSocketPath(vmId: string): string | undefined {
    return this.instances.get(vmId)?.vncSocketPath;
  }

  getDockerCli(): DockerCli {
    return this.cli;
  }

  activeCount(): number {
    return this.instances.size + this.creating.size;
  }

  isSharedLeaseVm(vmId: string): boolean {
    return this.instances.get(vmId)?.isSharedLease === true;
  }

  getActiveSharedLease(): ActiveSharedLease | undefined {
    return this.activeSharedLease ? { ...this.activeSharedLease } : undefined;
  }

  getSharedPoolStatus(): SharedPoolContainerState["containerStatus"] | "absent" {
    return this.sharedPoolContainer?.containerStatus ?? "absent";
  }

  private clearIdleTimers(): void {
    if (this.idlePauseTimer) {
      clearTimeout(this.idlePauseTimer);
      this.idlePauseTimer = undefined;
    }
    if (this.idleStopTimer) {
      clearTimeout(this.idleStopTimer);
      this.idleStopTimer = undefined;
    }
  }

  private runSharedPoolSerialized<T>(task: () => Promise<T>): Promise<T> {
    const next = this.sharedPoolQueue.then(task, task);
    this.sharedPoolQueue = next.then(() => undefined, () => undefined);
    return next;
  }

  private scheduleSharedIdleTimers(): void {
    this.clearIdleTimers();
    if (this.closed || !this.sharedPoolContainer || this.activeSharedLease || this.sharedLeaseLock) {
      return;
    }
    const pauseMs = Math.max(1_000, this.options.docker.idlePauseSec * 1000);
    const stopMs = Math.max(pauseMs, this.options.docker.idleStopSec * 1000);

    this.idlePauseTimer = setTimeout(() => {
      this.idlePauseTimer = undefined;
      void this.runSharedPoolSerialized(async () => {
        if (this.closed || this.activeSharedLease || this.sharedLeaseLock) return;
        const pool = this.sharedPoolContainer;
        if (!pool || pool.containerStatus !== "running") return;
        const res = await this.cli.run(["pause", pool.containerName], { timeoutMs: 8_000 });
        if (res.exitCode === 0 && !res.timedOut && !this.activeSharedLease && !this.sharedLeaseLock && this.sharedPoolContainer === pool) {
          pool.containerStatus = "paused";
        }
      }).catch(() => undefined);
    }, pauseMs);
    this.idlePauseTimer.unref?.();

    this.idleStopTimer = setTimeout(() => {
      this.idleStopTimer = undefined;
      void this.runSharedPoolSerialized(async () => {
        if (this.closed || this.activeSharedLease || this.sharedLeaseLock) return;
        const pool = this.sharedPoolContainer;
        if (!pool || pool.containerStatus === "stopped") return;
        await gracefulStopSharedContainer(this.cli, pool.containerName, pool.containerStatus);
        if (!this.activeSharedLease && !this.sharedLeaseLock && this.sharedPoolContainer === pool) {
          pool.containerStatus = "stopped";
        }
      }).catch(() => undefined);
    }, stopMs);
    this.idleStopTimer.unref?.();
  }

  private async teardownIdleSharedContainerUnlocked(): Promise<void> {
    if (this.activeSharedLease || this.sharedLeaseLock) {
      throw new ComputerUseError("COMPUTER_USE_BUSY", {
        busyReason: "shared_lease_occupied",
        ...(this.activeSharedLease ? {
          activeLease: {
            sessionId: this.activeSharedLease.sessionId,
            ...(this.activeSharedLease.taskBotId ? { taskBotId: this.activeSharedLease.taskBotId } : {}),
            acquiredAt: this.activeSharedLease.acquiredAt,
          },
        } : {}),
        activeSessionCount: this.activeCount(),
      });
    }
    this.clearIdleTimers();
    const pool = this.sharedPoolContainer;
    this.sharedPoolContainer = undefined;
    if (pool) {
      await gracefulRemoveSharedContainer(this.cli, pool.containerName, pool.socketHostDir, pool.containerStatus);
      return;
    }
    // 防御性清理可能游离在宿主机上的 shared-pool 容器（例如重启后尚未创建内存句柄）
    const psRes = await this.cli.run(
      ["ps", "-aq", "--filter", "label=rcodex.role=shared-pool"],
      { timeoutMs: 5_000 },
    ).catch(() => ({ exitCode: 1, stdout: "", stderr: "", timedOut: false }));
    if (psRes.exitCode === 0 && psRes.stdout.trim()) {
      for (const cid of psRes.stdout.split(/\s+/).map((s) => s.trim()).filter((s) => /^[a-f0-9]{12,64}$/i.test(s))) {
        await gracefulRemoveSharedContainer(this.cli, cid);
      }
    }
  }

  /** 无活跃共享租约时优雅停删空闲/暂停的共享池容器（经串行锁互斥，供删镜像、清空共享登录态调用防 409 死锁）。 */
  async teardownIdleSharedContainer(): Promise<void> {
    return this.runSharedPoolSerialized(() => this.teardownIdleSharedContainerUnlocked());
  }

  async probeGuestBundle(): Promise<GuestScriptProbeResult> {
    if (this.options.probeGuestScript) return this.options.probeGuestScript();
    const { needsChown } = this.resolveContainerUser();
    return probeGuestScriptHostPath({
      overridePath: this.options.docker.guestScriptHostPath,
      requireWorldReadable: needsChown,
    });
  }

  /** 启动时自动清理上次异常退出遗留的 rcodex.managed=true 孤儿容器与死 socket 目录（共享容器先优雅刷盘）。 */
  async reapOrphans(): Promise<void> {
    // 1. 先对历史残留的 shared-pool 容器优雅 stop -t 4 刷盘后再移除，确保宿主机 profiles/shared-default 完好
    const sharedPs = await this.cli.run(
      ["ps", "-aq", "--filter", "label=rcodex.role=shared-pool"],
      { timeoutMs: 8_000 },
    );
    const reapedIds = new Set<string>();
    if (sharedPs.exitCode === 0 && sharedPs.stdout.trim()) {
      const ids = sharedPs.stdout.split(/\s+/).map((s) => s.trim()).filter((s) => /^[a-f0-9]{12,64}$/i.test(s));
      for (const cid of ids) {
        if (this.sharedPoolContainer && this.activeSharedLease) continue;
        reapedIds.add(cid);
        await gracefulRemoveSharedContainer(this.cli, cid);
      }
    }

    const psRes = await this.cli.run(
      ["ps", "-aq", "--filter", "label=rcodex.managed=true"],
      { timeoutMs: 8_000 },
    );
    if (psRes.exitCode === 0 && psRes.stdout.trim()) {
      const ids = psRes.stdout
        .split(/\s+/)
        .map((s) => s.trim())
        .filter((s) => /^[a-f0-9]{12,64}$/i.test(s));
      const activeNames = new Set([...this.instances.values()].map((r) => r.containerName));
      for (const cid of ids) {
        if (reapedIds.has(cid) || activeNames.has(cid)) continue;
        await this.cli.run(["rm", "-f", cid], { timeoutMs: 5_000 });
      }
    }

    // 清理宿主机 socketDir 下非活跃的孤儿实例目录（含旧 shared-default socket 目录）
    try {
      const entries = await readdir(this.options.docker.socketDir, { withFileTypes: true });
      for (const entry of entries) {
        const isSharedSubdir = entry.name === SHARED_SOCKET_SUBDIR && !this.sharedPoolContainer;
        if ((!VM_ID_RE.test(entry.name) && !isSharedSubdir) || this.instances.has(entry.name)) continue;
        if (entry.isSymbolicLink()) continue;
        await rm(path.join(this.options.docker.socketDir, entry.name), { recursive: true, force: true }).catch(() => undefined);
      }
    } catch {
      // socketDir 尚未创建时忽略
    }
  }

  async capabilities(): Promise<VmCapabilities> {
    if (!this.options.enabled || this.closed) {
      return {
        available: false,
        backend: "docker",
        reason: "disabled",
        transport: "docker-stdio",
        maxConcurrent: this.limits.maxConcurrent,
        vncAvailable: false,
        persistentProfile: false,
        isolationLevel: this.isolationLevel,
      };
    }

    const probe = await probeDockerSandboxEnvironment(this.cli, {
      image: this.options.docker.image,
      networkName: this.options.docker.networkName,
      enforcePrivateNetBlock: this.options.docker.enforcePrivateNetBlock,
      configuredRuntime: this.options.docker.runtime,
    });
    this.effectiveRuntime = probe.effectiveRuntime;
    this.isolationLevel = probe.isolationLevel;

    if (probe.available) {
      const guestProbe = await this.probeGuestBundle();
      if (!guestProbe.ok) {
        return {
          available: false,
          backend: "docker",
          reason: "agent-missing",
          transport: "docker-stdio",
          maxConcurrent: this.limits.maxConcurrent,
          vncAvailable: false,
          persistentProfile: false,
          isolationLevel: probe.isolationLevel,
        };
      }
      if (!this.reapedOnStartup) {
        this.reapedOnStartup = true;
        await this.reapOrphans().catch(() => undefined);
      }
    }

    return {
      available: probe.available,
      backend: "docker",
      ...(probe.reason ? { reason: probe.reason } : {}),
      transport: "docker-stdio",
      maxConcurrent: this.limits.maxConcurrent,
      vncAvailable: probe.available,
      persistentProfile: probe.available,
      isolationLevel: probe.isolationLevel,
      dockerMode: this.options.docker.mode,
    };
  }

  private async ensureSharedPoolContainer(ownerId: string): Promise<SharedPoolContainerState> {
    const existing = this.sharedPoolContainer;
    if (existing) {
      if (existing.containerStatus === "running") {
        return existing;
      }
      if (existing.containerStatus === "paused") {
        const res = await this.cli.run(["unpause", existing.containerName], { timeoutMs: 8_000 });
        if (res.exitCode === 0 && !res.timedOut) {
          existing.containerStatus = "running";
          return existing;
        }
      } else if (existing.containerStatus === "stopped") {
        const res = await this.cli.run(["start", existing.containerName], { timeoutMs: 12_000 });
        if (res.exitCode === 0 && !res.timedOut) {
          existing.containerStatus = "created";
          return existing;
        }
      }
      // 唤醒失败（容器可能被外部删除）时先清理再重建
      this.sharedPoolContainer = undefined;
      await gracefulRemoveSharedContainer(this.cli, existing.containerName, existing.socketHostDir);
    }

    // 防同名残留容器冲突
    await this.cli.run(["rm", "-f", SHARED_CONTAINER_NAME], { timeoutMs: 5_000 }).catch(() => undefined);

    const { uid, gid, userSpec, needsChown } = this.resolveContainerUser();
    let socketHostDir = "";
    try {
      const guestScript = this.options.resolveGuestScript
        ? await this.options.resolveGuestScript()
        : await resolveGuestScriptHostPath({
            overridePath: this.options.docker.guestScriptHostPath,
            requireWorldReadable: needsChown,
          });
      const socketRoot = await ensureSafeSandboxDir(this.options.docker.socketDir, 0o700);
      socketHostDir = await ensureSafeSandboxDir(path.join(socketRoot, SHARED_SOCKET_SUBDIR), 0o700);
      const transfersRoot = await ensureSafeSandboxDir(this.options.docker.transfersDir, 0o700);
      const sharedTransferDir = await ensureSafeSandboxDir(path.join(transfersRoot, SHARED_BROWSER_SPACE_ID), 0o700);
      const downloadsDir = await ensureSafeSandboxDir(path.join(sharedTransferDir, "downloads"), 0o700);
      const uploadsDir = await ensureSafeSandboxDir(path.join(sharedTransferDir, "uploads"), 0o700);
      const profilesRoot = await ensureSafeSandboxDir(this.options.docker.profilesDir, 0o700);
      const profileHostDir = await ensureSafeSandboxDir(path.join(profilesRoot, SHARED_BROWSER_SPACE_ID), 0o700);

      if (needsChown) {
        for (const dir of [socketHostDir, downloadsDir, uploadsDir, profileHostDir]) {
          await chown(dir, uid, gid).catch(() => undefined);
        }
      }

      const args = this.buildDockerRunArgs({
        containerName: SHARED_CONTAINER_NAME,
        userSpec,
        socketHostDir,
        downloadsDir,
        uploadsDir,
        guestScriptPath: guestScript.realPath,
        profileHostDir,
        vmId: SHARED_SOCKET_SUBDIR,
        ownerId,
        spaceId: SHARED_BROWSER_SPACE_ID,
        role: "shared-pool",
      });
      const runRes = await this.cli.run(args, { timeoutMs: 20_000 });
      if (runRes.exitCode !== 0 || runRes.timedOut) {
        throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
      }

      const pool: SharedPoolContainerState = {
        containerName: SHARED_CONTAINER_NAME,
        socketHostDir,
        vncSocketPath: path.join(socketHostDir, "vnc.sock"),
        readyFilePath: path.join(socketHostDir, "ready"),
        userSpec,
        containerStatus: "created",
      };
      this.sharedPoolContainer = pool;
      return pool;
    } catch (error) {
      await this.cli.run(["rm", "-f", SHARED_CONTAINER_NAME], { timeoutMs: 5_000 }).catch(() => undefined);
      if (socketHostDir) {
        await rm(socketHostDir, { recursive: true, force: true }).catch(() => undefined);
      }
      throw error instanceof ComputerUseError ? error : new ComputerUseError("COMPUTER_USE_VM_FAILED");
    }
  }

  private buildDockerRunArgs(input: {
    containerName: string;
    userSpec: string;
    socketHostDir: string;
    downloadsDir: string;
    uploadsDir: string;
    guestScriptPath: string;
    profileHostDir?: string;
    vmId: string;
    ownerId: string;
    spaceId?: string;
    role?: "shared-pool";
  }): string[] {
    const args: string[] = [
      "run", "-d",
      "--name", input.containerName,
      "--hostname", "sandbox",
      "--user", input.userSpec,
      "--read-only",
      "--cap-drop=ALL",
      "--security-opt", "no-new-privileges:true",
      "--pids-limit", String(this.options.docker.pidsLimit),
      "--memory", `${this.limits.memoryMiB}m`,
      "--memory-swap", `${this.limits.memoryMiB}m`,
      "--cpus", String(this.limits.cpus),
      "--shm-size", `${this.options.docker.shmSizeMiB}m`,
      "--network", this.options.docker.networkName,
    ];

    const runtimeArg = this.effectiveRuntime
      ?? (this.options.docker.runtime && this.options.docker.runtime !== "auto" ? this.options.docker.runtime : undefined);
    if (runtimeArg) {
      args.push("--runtime", runtimeArg);
    }

    args.push(
      "--tmpfs", "/tmp:rw,noexec,nosuid,size=256m",
      "--tmpfs", "/var/tmp:rw,noexec,nosuid,size=128m",
      "-e", "HOME=/tmp/home",
      "-e", "DISPLAY=:99",
      "-e", "RCODEX_VM_DRIVER=x11",
      "-e", "RCODEX_BROWSER_DOWNLOAD_DIR=/workspace/downloads",
      "-e", "RCODEX_GUEST_CHROME_NO_SANDBOX=1",
      "-v", `${input.socketHostDir}:/run/rcodex:rw`,
      "-v", `${input.downloadsDir}:/workspace/downloads:rw`,
      "-v", `${input.uploadsDir}:/workspace/uploads:ro`,
      "-v", `${input.guestScriptPath}:/usr/local/libexec/rcodex-guest.cjs:ro`,
    );

    if (input.profileHostDir) {
      args.push("-v", `${input.profileHostDir}:/workspace/profile:rw`);
      args.push("-e", "RCODEX_BROWSER_PROFILE_DIR=/workspace/profile");
    } else {
      args.push("--tmpfs", "/workspace/profile:rw,nosuid,size=512m");
    }

    if (this.options.docker.outboundProxyUrl) {
      args.push(
        "-e", `HTTP_PROXY=${this.options.docker.outboundProxyUrl}`,
        "-e", `HTTPS_PROXY=${this.options.docker.outboundProxyUrl}`,
        "-e", "NO_PROXY=localhost,127.0.0.1",
      );
    }

    args.push(
      "--label", "rcodex.managed=true",
      ...(input.role ? ["--label", `rcodex.role=${input.role}`] : []),
      "--label", `rcodex.gateway.pid=${process.pid}`,
      "--label", `rcodex.vm.id=${input.vmId}`,
      "--label", `rcodex.owner.id=${input.ownerId}`,
      "--label", `rcodex.profile.space=${input.spaceId ?? "ephemeral"}`,
      this.options.docker.image,
    );
    return args;
  }

  async create(input: CreateVmInput): Promise<VmInstance> {
    if (!this.options.enabled || this.closed) {
      throw new ComputerUseError("COMPUTER_USE_UNAVAILABLE");
    }

    const incognito = input.incognito === true;
    const isSharedRequest = this.options.docker.mode === "shared" && !incognito;

    if (isSharedRequest) {
      if (this.activeSharedLease || this.sharedLeaseLock) {
        throw new ComputerUseError("COMPUTER_USE_BUSY", {
          busyReason: "shared_lease_occupied",
          ...(this.activeSharedLease ? {
            activeLease: {
              sessionId: this.activeSharedLease.sessionId,
              ...(this.activeSharedLease.taskBotId ? { taskBotId: this.activeSharedLease.taskBotId } : {}),
              acquiredAt: this.activeSharedLease.acquiredAt,
            },
          } : {}),
          activeSessionCount: this.activeCount(),
        });
      }
      this.sharedLeaseLock = true;
      this.clearIdleTimers();
      const vmId = `sbx_${randomBytes(8).toString("hex")}`;
      this.creating.add(vmId);
      try {
        // 经共享池串行锁等待在途 idlePause/idleStop/teardown 完成后再复核真实状态并唤醒或重建
        const pool = await this.runSharedPoolSerialized(async () => {
          if (this.closed) throw new ComputerUseError("COMPUTER_USE_UNAVAILABLE");
          return this.ensureSharedPoolContainer(input.ownerId);
        });
        const now = this.options.now ?? Date.now;
        const rec: DockerContainerRecord = {
          id: vmId,
          containerName: pool.containerName,
          ownerId: input.ownerId,
          sessionId: input.sessionId,
          status: pool.containerStatus === "running" ? "running" : "created",
          persistent: true,
          persistentBrowserSpaceId: SHARED_BROWSER_SPACE_ID,
          isSharedLease: true,
          socketHostDir: pool.socketHostDir,
          vncSocketPath: pool.vncSocketPath,
          readyFilePath: pool.readyFilePath,
          userSpec: pool.userSpec,
        };
        this.instances.set(vmId, rec);
        this.activeSharedLease = {
          vmId,
          sessionId: input.sessionId ?? vmId,
          ownerId: input.ownerId,
          ...(input.taskBotId ? { taskBotId: input.taskBotId } : {}),
          acquiredAt: new Date(now()).toISOString(),
        };
        return { id: vmId, status: rec.status, persistent: true };
      } finally {
        this.creating.delete(vmId);
        this.sharedLeaseLock = false;
      }
    }

    if (this.instances.size + this.creating.size >= this.limits.maxConcurrent) {
      throw new ComputerUseError("COMPUTER_USE_BUSY");
    }

    const spaceId = !incognito && input.persistentBrowserSpaceId ? input.persistentBrowserSpaceId : undefined;
    if (spaceId) {
      if (!PERSISTENT_SPACE_ID_RE.test(spaceId)) {
        throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
      }
      if (this.activeProfileSpaces.has(spaceId)) {
        throw new ComputerUseError("COMPUTER_USE_BUSY");
      }
    }

    const vmId = `sbx_${randomBytes(8).toString("hex")}`;
    const containerName = `rcodex-${vmId}`;
    const sessionKey = input.sessionId && SAFE_SESSION_ID_RE.test(input.sessionId)
      ? input.sessionId
      : vmId;

    this.creating.add(vmId);
    if (spaceId) this.activeProfileSpaces.set(spaceId, vmId);

    const { uid, gid, userSpec, needsChown } = this.resolveContainerUser();
    let socketHostDir = "";

    try {
      const guestScript = this.options.resolveGuestScript
        ? await this.options.resolveGuestScript()
        : await resolveGuestScriptHostPath({
            overridePath: this.options.docker.guestScriptHostPath,
            requireWorldReadable: needsChown,
          });
      const socketRoot = await ensureSafeSandboxDir(this.options.docker.socketDir, 0o700);
      socketHostDir = await ensureSafeSandboxDir(path.join(socketRoot, vmId), 0o700);
      const transfersRoot = await ensureSafeSandboxDir(this.options.docker.transfersDir, 0o700);
      const sessionTransferDir = await ensureSafeSandboxDir(path.join(transfersRoot, sessionKey), 0o700);
      const downloadsDir = await ensureSafeSandboxDir(path.join(sessionTransferDir, "downloads"), 0o700);
      const uploadsDir = await ensureSafeSandboxDir(path.join(sessionTransferDir, "uploads"), 0o700);

      let profileHostDir: string | undefined;
      if (spaceId) {
        const profilesRoot = await ensureSafeSandboxDir(this.options.docker.profilesDir, 0o700);
        profileHostDir = await ensureSafeSandboxDir(path.join(profilesRoot, spaceId), 0o700);
      }

      if (needsChown) {
        const dirsToChown = [socketHostDir, downloadsDir, uploadsDir, ...(profileHostDir ? [profileHostDir] : [])];
        for (const dir of dirsToChown) {
          await chown(dir, uid, gid).catch(() => undefined);
        }
      }

      const args = this.buildDockerRunArgs({
        containerName,
        userSpec,
        socketHostDir,
        downloadsDir,
        uploadsDir,
        guestScriptPath: guestScript.realPath,
        profileHostDir,
        vmId,
        ownerId: input.ownerId,
        spaceId,
      });

      const runRes = await this.cli.run(args, { timeoutMs: 20_000 });
      if (runRes.exitCode !== 0 || runRes.timedOut) {
        throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
      }

      const rec: DockerContainerRecord = {
        id: vmId,
        containerName,
        ownerId: input.ownerId,
        sessionId: input.sessionId,
        status: "created",
        persistent: Boolean(spaceId),
        persistentBrowserSpaceId: spaceId,
        socketHostDir,
        vncSocketPath: path.join(socketHostDir, "vnc.sock"),
        readyFilePath: path.join(socketHostDir, "ready"),
        userSpec,
      };
      this.instances.set(vmId, rec);
      return { id: vmId, status: "created", persistent: rec.persistent };
    } catch (error) {
      if (spaceId && this.activeProfileSpaces.get(spaceId) === vmId) {
        this.activeProfileSpaces.delete(spaceId);
      }
      await this.cli.run(["rm", "-f", containerName], { timeoutMs: 5_000 }).catch(() => undefined);
      if (socketHostDir) {
        await rm(socketHostDir, { recursive: true, force: true }).catch(() => undefined);
      }
      throw error instanceof ComputerUseError ? error : new ComputerUseError("COMPUTER_USE_VM_FAILED");
    } finally {
      this.creating.delete(vmId);
    }
  }

  async start(vmId: string): Promise<VmInstance> {
    const rec = this.instances.get(vmId);
    if (!rec) throw new ComputerUseError("COMPUTER_USE_NOT_FOUND");
    if (rec.status === "running") {
      return { id: rec.id, status: "running", persistent: rec.persistent };
    }

    const now = this.options.now ?? Date.now;
    const deadline = now() + this.readyTimeoutMs;
    while (now() < deadline) {
      const readyOk = await access(rec.readyFilePath, fsConstants.F_OK).then(() => true, () => false);
      const sockStat = await lstat(rec.vncSocketPath).catch(() => undefined);
      const sockOk = Boolean(sockStat && !sockStat.isSymbolicLink() && (sockStat.isSocket() || sockStat.isFile()));
      if (readyOk && sockOk) {
        rec.status = "running";
        if (rec.isSharedLease && this.sharedPoolContainer) {
          this.sharedPoolContainer.containerStatus = "running";
        }
        return { id: rec.id, status: "running", persistent: rec.persistent };
      }
      await new Promise((r) => setTimeout(r, READY_POLL_INTERVAL_MS));
    }

    // 启动超时立即回滚清理容器与 socket 目录
    if (rec.isSharedLease) {
      this.instances.delete(vmId);
      if (this.activeSharedLease?.vmId === vmId) this.activeSharedLease = undefined;
      await this.runSharedPoolSerialized(async () => {
        const pool = this.sharedPoolContainer;
        this.sharedPoolContainer = undefined;
        if (pool) {
          await gracefulRemoveSharedContainer(this.cli, pool.containerName, pool.socketHostDir, pool.containerStatus);
        }
      });
    } else {
      await this.destroy(vmId).catch(() => undefined);
    }
    throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
  }

  async pause(vmId: string): Promise<void> {
    const rec = this.instances.get(vmId);
    if (!rec) throw new ComputerUseError("COMPUTER_USE_NOT_FOUND");
    const res = await this.cli.run(["pause", rec.containerName], { timeoutMs: 8_000 });
    if (res.exitCode !== 0 || res.timedOut) throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
    rec.status = "paused";
    if (rec.isSharedLease && this.sharedPoolContainer) {
      this.sharedPoolContainer.containerStatus = "paused";
    }
  }

  async resume(vmId: string): Promise<void> {
    const rec = this.instances.get(vmId);
    if (!rec) throw new ComputerUseError("COMPUTER_USE_NOT_FOUND");
    const res = await this.cli.run(["unpause", rec.containerName], { timeoutMs: 8_000 });
    if (res.exitCode !== 0 || res.timedOut) throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
    rec.status = "running";
    if (rec.isSharedLease && this.sharedPoolContainer) {
      this.sharedPoolContainer.containerStatus = "running";
    }
  }

  async stop(vmId: string): Promise<void> {
    const rec = this.instances.get(vmId);
    if (!rec) return;
    if (rec.isSharedLease) {
      // 共享模式会话结束仅释放租约与标记逻辑停机，不杀常驻共享容器
      rec.status = "stopped";
      return;
    }
    await this.cli.run(["stop", "-t", "3", rec.containerName], { timeoutMs: 8_000 });
    rec.status = "stopped";
  }

  async destroy(vmId: string): Promise<void> {
    const rec = this.instances.get(vmId);
    if (!rec) return;
    this.instances.delete(vmId);
    if (rec.isSharedLease) {
      if (this.activeSharedLease?.vmId === vmId) {
        this.activeSharedLease = undefined;
      }
      // 释放共享租约，保留常驻共享容器并启动两级闲置休眠（pause -> 优雅停 Chrome 刷盘 -> stop）
      this.scheduleSharedIdleTimers();
      return;
    }
    if (rec.persistentBrowserSpaceId && this.activeProfileSpaces.get(rec.persistentBrowserSpaceId) === vmId) {
      this.activeProfileSpaces.delete(rec.persistentBrowserSpaceId);
    }
    try {
      await this.cli.run(["rm", "-f", rec.containerName], { timeoutMs: 8_000 });
    } finally {
      // 仅删本次实例的 socket 目录，绝不删除持久化 profilesDir/<spaceId>
      await rm(rec.socketHostDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  /** 安全清空指定持久化浏览器登录态目录（支持 shared-default 与 bot-*；共享空间在串行锁内先优雅停删空闲容器再删目录）。 */
  async clearPersistentProfile(spaceId: string): Promise<void> {
    if (!PERSISTENT_SPACE_ID_RE.test(spaceId)) {
      throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
    }
    const removeDirSafely = async () => {
      const rootResolved = path.resolve(this.options.docker.profilesDir);
      let rootStat;
      try {
        rootStat = await lstat(rootResolved);
      } catch (error) {
        if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return;
        throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
      }
      if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
        throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
      }
      const rootReal = await realpath(rootResolved);
      const target = path.resolve(rootResolved, spaceId);
      if (!target.startsWith(rootResolved + path.sep)) {
        throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
      }
      let targetStat;
      try {
        targetStat = await lstat(target);
      } catch (error) {
        if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return;
        throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
      }
      if (targetStat.isSymbolicLink() || !targetStat.isDirectory()) {
        throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
      }
      const targetReal = await realpath(target);
      if (targetReal !== path.join(rootReal, spaceId)) {
        throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
      }
      await rm(targetReal, { recursive: true, force: true });
    };

    if (spaceId === SHARED_BROWSER_SPACE_ID) {
      await this.runSharedPoolSerialized(async () => {
        await this.teardownIdleSharedContainerUnlocked();
        await removeDirSafely();
      });
      return;
    }
    if (this.activeProfileSpaces.has(spaceId)) {
      throw new ComputerUseError("COMPUTER_USE_BUSY");
    }
    await removeDirSafely();
  }

  async shutdown(): Promise<void> {
    this.closed = true;
    this.clearIdleTimers();
    const isolatedIds = [...this.instances.entries()]
      .filter(([, rec]) => !rec.isSharedLease)
      .map(([id]) => id);
    this.activeSharedLease = undefined;
    for (const [id, rec] of [...this.instances.entries()]) {
      if (rec.isSharedLease) this.instances.delete(id);
    }
    await Promise.allSettled([
      ...isolatedIds.map((id) => this.destroy(id)),
      this.runSharedPoolSerialized(async () => {
        const pool = this.sharedPoolContainer;
        this.sharedPoolContainer = undefined;
        if (pool) {
          await gracefulRemoveSharedContainer(this.cli, pool.containerName, pool.socketHostDir, pool.containerStatus);
        }
      }),
    ]);
  }
}
