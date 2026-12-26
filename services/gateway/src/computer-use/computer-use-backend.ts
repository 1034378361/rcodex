import path from "node:path";
import type { ApprovalStore } from "../approval-store.js";
import type { SessionStore } from "../session-store.js";
import type { SessionEventPublisher } from "../session/session-event-publisher.js";
import { DockerSandboxRuntime } from "../vm/docker-sandbox-runtime.js";
import { DockerVmAgentTransport } from "../vm/docker-vm-agent-transport.js";
import { QemuHost } from "../vm/qemu-host.js";
import { QemuKvmVmRuntime, type QemuVmHost } from "../vm/qemu-kvm-vm-runtime.js";
import { FixedRemoteVmLeaseProvider, RemoteVmRuntime, UnavailableRemoteVmLeaseProvider } from "../vm/remote-vm-runtime.js";
import {
  clearRemoteVmProfile,
  probeRemoteVmHostCapabilities,
  type SshVmHostOptions,
} from "../vm/ssh-vm-agent-transport.js";
import { VmAgentClient } from "../vm/vm-agent-client.js";
import { VmAgentLauncher } from "../vm/vm-agent-launcher.js";
import {
  SHARED_BROWSER_SPACE_ID,
  vmLimits,
  type DockerSandboxMode,
  type VmBackend,
  type VmRuntime,
} from "../vm/vm-runtime.js";
import {
  createSshVncUpstream,
  createUnixSocketVncUpstream,
  type VncUpstreamStream,
} from "../vm/vnc-proxy-service.js";
import type { ComputerUseConfig } from "./computer-use-config.js";
import { ComputerUseError } from "./computer-use-errors.js";
import { ComputerUseSession, type ComputerUseSessionOptions } from "./computer-use-session.js";
import { computerUseSessionBridge } from "./computer-use-session-bridge.js";
import { SandboxFileBridge } from "./sandbox-file-bridge.js";

// 统一装配 docker / remote / qemu-kvm 三种底座；关闭开关时不探测宿主或创建目录，支持免重启热启停。
export class ComputerUseBackend {
  runtime!: VmRuntime & { shutdown(): Promise<void> };
  backendKind!: VmBackend;
  fileBridge?: SandboxFileBridge;
  private config: ComputerUseConfig;
  private readonly dataDir: string;
  private readonly host?: QemuVmHost;
  private dockerRuntime?: DockerSandboxRuntime;
  private remoteRuntime?: RemoteVmRuntime;
  private remoteHostOptions?: SshVmHostOptions;
  private readonly sessions = new Map<string, ComputerUseSession>();
  private closed = false;
  private readonly launcher: VmAgentLauncher;
  private shutdownHook?: () => Promise<void>;
  private configQueue: Promise<void> = Promise.resolve();

  get enabled(): boolean { return this.config.enabled && !this.closed; }
  get limits() { return this.config.limits; }
  get dockerMode(): DockerSandboxMode | undefined { return this.config.docker?.mode; }
  getConfig(): ComputerUseConfig { return this.config; }
  getDockerRuntime(): DockerSandboxRuntime | undefined { return this.dockerRuntime; }
  isSharedLeaseVm(vmId: string): boolean { return this.dockerRuntime?.isSharedLeaseVm(vmId) === true; }
  async teardownIdleSharedContainer(): Promise<void> { await this.dockerRuntime?.teardownIdleSharedContainer(); }
  registerShutdown(hook: () => Promise<void>): void { this.shutdownHook = hook; }

  getRemoteSshOptions(): SshVmHostOptions | undefined {
    if (!this.config.enabled || this.closed) return undefined;
    return this.remoteHostOptions;
  }

  /** 按当前激活底座打开统一 VNC 上游（Docker 走零子进程 UDS，Remote 走受限 SSH）。 */
  async openVncUpstream(vmId: string): Promise<VncUpstreamStream | undefined> {
    if (!this.config.enabled || this.closed) return undefined;
    if (this.dockerRuntime) {
      const sockPath = this.dockerRuntime.getVncSocketPath(vmId);
      if (!sockPath) return undefined;
      return createUnixSocketVncUpstream(sockPath);
    }
    if (this.remoteHostOptions) {
      return createSshVncUpstream(this.remoteHostOptions);
    }
    return undefined;
  }

  async clearPersistentProfile(spaceId: string): Promise<void> {
    if (!this.config.enabled || this.closed) {
      throw new ComputerUseError("COMPUTER_USE_UNAVAILABLE");
    }
    if (this.dockerRuntime) {
      await this.dockerRuntime.clearPersistentProfile(spaceId);
      return;
    }
    if (this.remoteHostOptions) {
      await clearRemoteVmProfile(this.remoteHostOptions, spaceId);
      return;
    }
    throw new ComputerUseError("COMPUTER_USE_UNAVAILABLE");
  }

  async executor(
    vmId: string,
    sessionId: string,
    options?: { initialUrl?: string; persistentBrowserSpaceId?: string; incognito?: boolean },
  ): Promise<import("../vm/vm-agent-client.js").VmExecutor> {
    if (this.dockerRuntime) {
      const containerName = this.dockerRuntime.getContainerName(vmId);
      if (!containerName) throw new ComputerUseError("COMPUTER_USE_NOT_FOUND");
      const sharedPersistBrowser = this.dockerRuntime.isSharedLeaseVm(vmId);
      return new VmAgentClient(
        new DockerVmAgentTransport({
          containerName,
          sessionId,
          userSpec: this.dockerRuntime.getContainerUserSpec(vmId),
          initialUrl: options?.initialUrl ?? this.config.docker?.initialUrl,
          persistentBrowserSpaceId: sharedPersistBrowser ? SHARED_BROWSER_SPACE_ID : options?.persistentBrowserSpaceId,
          sharedPersistBrowser,
          incognito: options?.incognito,
          cli: this.dockerRuntime.getDockerCli(),
        }),
        { width: 1280, height: 900 },
        sessionId,
      );
    }
    if (this.remoteRuntime) {
      return new VmAgentClient(
        this.remoteRuntime.agent(vmId, sessionId, options?.initialUrl, {
          persistentBrowserSpaceId: options?.persistentBrowserSpaceId,
          incognito: options?.incognito,
        }),
        { width: 1280, height: 900 },
        sessionId,
      );
    }
    return this.launcher.client(vmId, sessionId);
  }

  constructor(config: ComputerUseConfig, dataDir: string, host?: QemuVmHost) {
    this.config = config;
    this.dataDir = dataDir;
    this.host = host;
    this.launcher = new VmAgentLauncher(path.join(dataDir, "computer-use", "tasks"));
    this.rebuildRuntime(config);
  }

  private rebuildRuntime(config: ComputerUseConfig): void {
    this.config = config;
    this.dockerRuntime = undefined;
    this.remoteRuntime = undefined;
    this.remoteHostOptions = undefined;
    this.fileBridge = undefined;

    if (config.enabled && config.provider === "docker" && config.docker) {
      this.backendKind = "docker";
      this.dockerRuntime = new DockerSandboxRuntime({
        enabled: true,
        docker: config.docker,
        limits: config.limits,
      });
      this.fileBridge = new SandboxFileBridge({
        transfersDir: config.docker.transfersDir,
        maxUploadFileBytes: config.docker.maxUploadFileBytes,
        maxTransferTotalBytes: config.docker.maxTransferTotalBytes,
      });
      this.runtime = this.dockerRuntime;
      return;
    }
    if (config.enabled && config.remote?.enabled) {
      this.backendKind = "remote";
      const remote = config.remote;
      const complete = Boolean(remote.vmId && remote.host && remote.identityFile && remote.knownHostsFile);
      if (complete) {
        this.remoteHostOptions = {
          host: remote.host,
          user: remote.user,
          port: remote.port,
          identityFile: remote.identityFile,
          knownHostsFile: remote.knownHostsFile,
        };
      }
      this.remoteRuntime = new RemoteVmRuntime({
        limits: config.limits,
        provider: complete
          ? new FixedRemoteVmLeaseProvider(remote.vmId, () => probeRemoteVmHostCapabilities({
              host: remote.host, user: remote.user, port: remote.port,
              identityFile: remote.identityFile, knownHostsFile: remote.knownHostsFile,
            }))
          : new UnavailableRemoteVmLeaseProvider(),
        agent: {
          host: remote.host, user: remote.user, port: remote.port,
          identityFile: remote.identityFile || "/invalid",
          knownHostsFile: remote.knownHostsFile || "/invalid",
          initialUrl: remote.initialUrl,
        },
      });
      this.runtime = this.remoteRuntime;
      return;
    }
    this.backendKind = config.provider ?? "qemu-kvm";
    this.runtime = new QemuKvmVmRuntime(this.host ?? new QemuHost({
      root: path.join(this.dataDir, "computer-use", "tasks"), image: config.imagePath ?? "",
      imageSha256: config.imageSha256 ?? "",
      agentReady: () => config.agentManifestPath ? this.launcher.manifestReady(config.agentManifestPath, config.imageSha256 ?? "") : Promise.resolve(false),
      agentHealth: (socket, signal) => this.launcher.health(socket, signal),
      closeAgent: id => this.launcher.close(id),
    }), config.enabled, config.enabled ? config.limits : vmLimits());
  }

  /** 运行时串行热启停：切换配置并按需销毁旧运行时或惰性构造 Docker 运行时（不重启 Gateway）。 */
  async applyConfig(nextConfig: ComputerUseConfig): Promise<void> {
    const task = this.configQueue.then(async () => {
      if (this.closed) return;
      const prevRuntime = this.runtime;
      await prevRuntime.shutdown().catch(() => undefined);
      this.rebuildRuntime(nextConfig);
    });
    this.configQueue = task.then(() => undefined, () => undefined);
    return task;
  }

  attachSession(
    options: Omit<ComputerUseSessionOptions, "runtime" | "onState" | "onHumanInput">,
    store: SessionStore,
    approvals: ApprovalStore,
    publisher: Pick<SessionEventPublisher, "emitApprovalRequested" | "emitApprovalResolved">,
  ): ComputerUseSession {
    if (!this.config.enabled || this.closed) throw new ComputerUseError("COMPUTER_USE_UNAVAILABLE");
    if (!store.getSessionById(options.gatewaySessionId)) throw new ComputerUseError("COMPUTER_USE_NOT_FOUND");
    if (this.sessions.size >= this.config.limits.maxConcurrent || this.sessions.has(options.sessionId))
      throw new ComputerUseError("COMPUTER_USE_BUSY");
    const session = new ComputerUseSession({
      ...options,
      runtime: this.runtime,
      backend: this.backendKind,
      limits: this.config.limits,
      ...computerUseSessionBridge(options.gatewaySessionId, options.sessionId, store, approvals, publisher),
    });
    this.sessions.set(options.sessionId, session);
    return session;
  }

  async removeSession(id: string): Promise<void> {
    const session = this.sessions.get(id); if (!session) return;
    await session.finish(); this.sessions.delete(id);
  }

  async shutdown(): Promise<void> {
    this.closed = true;
    const hook = await Promise.allSettled([this.shutdownHook?.()]);
    const results = await Promise.allSettled([...this.sessions.values()].map(session => session.finish()));
    await this.runtime.shutdown(); await this.launcher.shutdown(); this.sessions.clear();
    if ([...results, ...hook].some(result => result.status === "rejected")) throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
  }
}
