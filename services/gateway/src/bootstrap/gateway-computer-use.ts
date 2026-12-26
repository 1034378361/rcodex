import { configuredComputerModel } from "../computer-use/computer-use-http-model.js";
import type { UnifiedProviderConfigService } from "../unified-provider-config-service.js";
import { createHash } from "node:crypto";
import type http from "node:http";
import type { GatewayConfig } from "../config.js";
import type { CodexSessionManager } from "../codex-session-manager.js";
import type { SessionStore } from "../session-store.js";
import type { ApprovalStore } from "../approval-store.js";
import { isInternalManagedSession } from "../session.js";
import type { ComputerUseBackend } from "../computer-use/computer-use-backend.js";
import { ComputerUseService } from "../computer-use/computer-use-service.js";
import { ComputerUseSettingsStore } from "../computer-use/computer-use-settings-store.js";
import { ComputerUseError } from "../computer-use/computer-use-errors.js";
import { sanitizeComputerUseSnapshot, type ComputerUseUpdatedEvent } from "../computer-use/computer-use-session-bridge.js";
import { createComputerUseRoutes } from "../routes/computer-use-routes.js";
import { createComputerUseSandboxRoutes } from "../routes/computer-use-sandbox-routes.js";
import { BrowserMcpRouteService } from "../computer-use/browser-mcp-route.js";
import { BrowserSecretStore } from "../computer-use/browser-secret-store.js";
import { BrowserToolTokenRegistry } from "../computer-use/browser-tool-policy.js";
import { DockerImageManager } from "../vm/docker-image-manager.js";
import { VmStreamService } from "../vm/vm-stream-service.js";
import { attachVmStreamWebSocket } from "../vm/vm-stream-websocket.js";
import { VncProxyService } from "../vm/vnc-proxy-service.js";
import type { TaskBotService } from "../taskbot-service.js";

export type TaskBotComputerUseAccess = Pick<
  TaskBotService,
  "ensureThreadSession" | "getThreadComputerUseSessionId" | "findThreadBySessionId"
> & {
  store?: Pick<TaskBotService["store"], "chatAttachmentsDir">;
};

export function createGatewayComputerUse(
  config: GatewayConfig,
  backend: ComputerUseBackend,
  store: SessionStore,
  approvals: ApprovalStore,
  manager: CodexSessionManager,
  providers: UnifiedProviderConfigService,
  taskBotService?: TaskBotComputerUseAccess,
  browserTokenRegistry?: BrowserToolTokenRegistry,
  dataDir?: string,
) {
  // Gateway当前为单管理员鉴权；授权来源固定为已鉴权的Gateway主体，不能从正文接收ownerId。
  const ownerId = createHash("sha256").update(config.authUsername).digest("hex");
  const updatedListeners = new Set<(event: ComputerUseUpdatedEvent) => void>();
  const resolvedBrowserTokenRegistry = browserTokenRegistry ?? new BrowserToolTokenRegistry({ defaultOwnerId: ownerId });
  const resolvedDataDir = dataDir || config.dataDir || "./data";
  const settingsStore = new ComputerUseSettingsStore(resolvedDataDir);
  const imageManager = new DockerImageManager({ dataDir: resolvedDataDir });
  const secretStore = new BrowserSecretStore(resolvedDataDir);

  // 启动时按 settings.json 惰性对齐动态开关（无文件时 0 目录创建、0 Docker 探测）
  void settingsStore.load().then((effective) => {
    if (effective.enabled !== backend.enabled) {
      return backend.applyConfig(settingsStore.toComputerUseConfig(effective));
    }
    return undefined;
  }).catch(() => undefined);

  const service = new ComputerUseService({
    runtime: backend.runtime,
    backend: backend.backendKind,
    enabled: config.computerUse?.enabled ?? false,
    limits: config.computerUse?.limits ?? backend.limits,
    getRuntime: () => backend.runtime,
    getEnabled: () => backend.enabled,
    getLimits: () => backend.limits,
    getBackend: () => backend.backendKind,
    getDockerMode: () => backend.dockerMode,
    isSharedLeaseVm: (vmId) => backend.isSharedLeaseVm(vmId),
    getPersistentReady: () => backend.backendKind === "docker" || backend.backendKind === "remote",
    persistentReady: backend.backendKind === "docker" || backend.backendKind === "remote",
    onSessionRemoved: (sessionId) => {
      void backend.fileBridge?.cleanupSession(sessionId);
    },
    store,
    approvals,
    // 仅放行普通用户会话与显式 internalOrigin=taskbot；继续拒绝 botgroup/schedule 等内部会话。
    canAccess: (owner, id) => {
      const session = store.getSessionById(id);
      return owner === ownerId && !!session && (!isInternalManagedSession(session) || session.internalOrigin === "taskbot");
    },
    modelFactory: (providerId, model) => configuredComputerModel(providers, providerId, model),
    executorFactory: (vmId, id, options) => backend.executor(vmId, id, options),
    ...(taskBotService ? {
      resolveTaskBotSession: (taskBotId, threadId) => taskBotService.ensureThreadSession(taskBotId, threadId),
      getTaskBotSessionId: (taskBotId, threadId) => taskBotService.getThreadComputerUseSessionId(taskBotId, threadId),
      findTaskBotBySessionId: (gatewaySessionId) => taskBotService.findThreadBySessionId(gatewaySessionId),
    } : {}),
    clearPersistentProfile: (spaceId) => backend.clearPersistentProfile(spaceId),
    publisher: {
      emitApprovalRequested: (sessionId, approval) => manager.publishSessionEvent({
        type: "approval-requested",
        sessionId,
        timestamp: new Date().toISOString(),
        payload: { sessionId, approval },
      }),
      emitApprovalResolved: (sessionId, approval, decision) => manager.publishSessionEvent({
        type: "approval-resolved",
        sessionId,
        timestamp: new Date().toISOString(),
        payload: { sessionId, approval, decision },
      }),
      emitComputerUseUpdated: (snapshot) => {
        if (updatedListeners.size === 0) return;
        const meta = taskBotService?.findThreadBySessionId(snapshot.gatewaySessionId);
        const event: ComputerUseUpdatedEvent = {
          type: "computer-use-updated",
          timestamp: new Date().toISOString(),
          payload: {
            gatewaySessionId: snapshot.gatewaySessionId,
            ...(meta?.taskBotId ? { taskBotId: meta.taskBotId } : {}),
            ...(meta?.threadId ? { threadId: meta.threadId } : {}),
            snapshot: sanitizeComputerUseSnapshot(snapshot),
          },
        };
        for (const listener of updatedListeners) {
          listener(event);
        }
      },
    },
    onCleanupFailure: () => console.error("[computer-use]", new ComputerUseError("COMPUTER_USE_VM_FAILED").code),
  });
  let vncProxy: VncProxyService | undefined;
  const streams = new VmStreamService(service, Date.now, (taskId) => vncProxy?.hasActiveConnection(taskId) === true);
  vncProxy = new VncProxyService(service, {
    openUpstream: ({ vmId }) => backend.openVncUpstream(vmId),
    onConnectionOpened: (connOwnerId, taskId, vncConnectionId) => {
      streams.emitControlEvent(connOwnerId, taskId, { event: "vnc-ready", vncConnectionId });
    },
  });
  const browserMcpRouteService = new BrowserMcpRouteService({
    computerUseService: service,
    tokenRegistry: resolvedBrowserTokenRegistry,
    getFileBridge: () => backend.fileBridge,
    secretStore,
    ...(taskBotService?.store
      ? {
          resolveTaskBotAttachmentTarget: (taskBotId: string) => ({
            botId: taskBotId,
            attachmentsDir: taskBotService.store!.chatAttachmentsDir(taskBotId),
          }),
        }
      : {}),
  });
  const sandboxRoutes = createComputerUseSandboxRoutes({
    settingsStore,
    backend,
    service,
    imageManager,
    secretStore,
  });
  manager.setComputerUseApprovalWaitingCheck((gatewaySessionId, computerSessionId) => (
    service.isWaitingHumanInput(gatewaySessionId, computerSessionId)
  ));
  let stopSocket: (() => Promise<void>) | undefined;
  backend.registerShutdown(async () => {
    imageManager.cancelPull();
    await stopSocket?.();
    await service.shutdown();
  });
  return {
    ownerId,
    service,
    settingsStore,
    imageManager,
    browserMcpRouteService,
    vncProxy,
    handle: createComputerUseRoutes(service, streams, () => ownerId, vncProxy, sandboxRoutes),
    attach: (server: http.Server) => {
      stopSocket = attachVmStreamWebSocket(server, config, ownerId, service, streams, vncProxy);
    },
    onUpdated: (listener: (event: ComputerUseUpdatedEvent) => void) => {
      updatedListeners.add(listener);
      return () => { updatedListeners.delete(listener); };
    },
  };
}
