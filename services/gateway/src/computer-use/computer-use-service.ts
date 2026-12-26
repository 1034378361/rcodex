import { ComputerUseLoop } from "./computer-use-loop.js";
import { ComputerUseProviderAdapter, type ComputerModel } from "./computer-use-provider-adapter.js";
import { randomUUID } from "node:crypto";
import type { ApprovalStore } from "../approval-store.js";
import type { SessionStore } from "../session-store.js";
import type { SessionEventPublisher } from "../session/session-event-publisher.js";
import { ComputerUseSession, type ComputerUseSnapshot } from "./computer-use-session.js";
import { computerUseSessionBridge, sanitizeComputerUseSnapshot } from "./computer-use-session-bridge.js";
import type { ComputerUseErrorCode } from "./computer-use-errors.js";
import { ComputerUseError } from "./computer-use-errors.js";
import { record, validComputerId, type DisplaySize } from "./computer-action.js";
import {
  PERSISTENT_SPACE_ID_RE,
  SHARED_BROWSER_SPACE_ID,
  type DockerSandboxMode,
  type VmBackend,
  type VmRuntime,
  type VmResourceLimits,
} from "../vm/vm-runtime.js";
import type { VmExecutor } from "../vm/vm-agent-client.js";
export type ComputerUseMode = "direct" | "manual" | "loop";
export interface CreateComputerUseRequest {
  gatewaySessionId?: string;
  taskBotId?: string;
  threadId?: string;
  mode?: ComputerUseMode;
  initialUrl?: string;
  incognito?: boolean;
  prompt?: string; providerId?: string; model?: string;
  networkPolicy: { allowedHosts: string[] }; persistentBrowserSpaceId: string | null;
}
export interface ComputerUseServiceDeps {
  runtime: VmRuntime; enabled: boolean; limits: VmResourceLimits; store: SessionStore; approvals: ApprovalStore;
  backend?: VmBackend;
  getRuntime?: () => VmRuntime;
  getEnabled?: () => boolean;
  getLimits?: () => VmResourceLimits;
  getBackend?: () => VmBackend | undefined;
  getDockerMode?: () => DockerSandboxMode | undefined;
  isSharedLeaseVm?: (vmId: string) => boolean;
  getPersistentReady?: () => boolean;
  onSessionRemoved?: (sessionId: string) => void;
  publisher: Pick<SessionEventPublisher, "emitApprovalRequested" | "emitApprovalResolved"> & {
    emitComputerUseUpdated?: (snapshot: ComputerUseSnapshot) => void;
  };
  canAccess: (ownerId: string, gatewaySessionId: string) => boolean;
  executorFactory: (vmId: string, sessionId: string, options?: {
    initialUrl?: string;
    persistentBrowserSpaceId?: string;
    incognito?: boolean;
  }) => Promise<VmExecutor>;
  modelFactory?: (providerId: string, model: string) => ComputerModel;
  resolveTaskBotSession?: (taskBotId: string, threadId?: string) => Promise<{ botId: string; threadId: string; sessionId: string }>;
  getTaskBotSessionId?: (taskBotId: string, threadId?: string) => Promise<{ botId: string; threadId: string; sessionId?: string }>;
  findTaskBotBySessionId?: (gatewaySessionId: string) => { taskBotId: string; threadId: string } | undefined;
  clearPersistentProfile?: (spaceId: string) => Promise<void>;
  display?: DisplaySize; onCleanupFailure: (sessionId: string) => void;
  // 网络出口和加密持久卷未就绪时，不能只接受策略却暗中绕过。
  networkReady?: boolean; persistentReady?: boolean;
}
const TERMINAL_STATES = new Set(["completed", "failed", "expired", "stopped"]);
export function validTaskBotOrThreadId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{1,127}$/.test(value);
}
export interface ComputerUseHandle {
  ownerId: string;
  vmId: string;
  session: ComputerUseSession;
  display: DisplaySize;
  taskBotId?: string;
  transferSpaceId: string;
}
export class ComputerUseService {
  private readonly sessions = new Map<string, ComputerUseHandle>();
  private readonly creating = new Set<string>();
  private closed = false;
  private readonly loops = new Map<string, ComputerUseLoop>();
  constructor(private readonly deps: ComputerUseServiceDeps) {}
  private currentRuntime(): VmRuntime { return this.deps.getRuntime?.() ?? this.deps.runtime; }
  private currentEnabled(): boolean { return this.deps.getEnabled?.() ?? this.deps.enabled; }
  private currentLimits(): VmResourceLimits { return this.deps.getLimits?.() ?? this.deps.limits; }
  private currentBackend(): VmBackend | undefined { return this.deps.getBackend?.() ?? this.deps.backend; }
  private currentPersistentReady(): boolean { return this.deps.getPersistentReady?.() ?? Boolean(this.deps.persistentReady); }

  activeSessionCount(): number {
    let count = this.creating.size;
    for (const handle of this.sessions.values()) {
      if (!TERMINAL_STATES.has(handle.session.snapshot().status)) count += 1;
    }
    return count;
  }

  async stopAllActive(): Promise<void> {
    const activeIds: string[] = [];
    for (const [id, handle] of this.sessions.entries()) {
      if (!TERMINAL_STATES.has(handle.session.snapshot().status)) activeIds.push(id);
    }
    for (const id of activeIds) {
      const h = this.sessions.get(id);
      if (!h) continue;
      const loop = this.loops.get(id);
      const stopPromise = loop?.stop();
      try {
        await h.session.finish();
      } catch {
        // 强制清理时吞掉单条清理失败，确保其余会话继续收尾
      } finally {
        await stopPromise;
        if (this.loops.get(id) === loop) this.loops.delete(id);
        if (this.sessions.get(id) === h) this.sessions.delete(id);
        try { this.deps.onSessionRemoved?.(id); } catch { /* 忽略 */ }
      }
    }
  }

  async capabilities() {
    const enabled = this.currentEnabled() && !this.closed;
    // PRD-33 AC-1：关闭态立即短路，严禁触发 Docker/KVM/SSH 任何探测调用
    if (!enabled) {
      const backend = this.currentBackend() ?? "docker";
      return {
        available: false,
        enabled: false,
        backend,
        reason: "disabled" as const,
        transport: (backend === "docker" ? "docker-stdio" : backend === "remote" ? "ssh-stdio" : "virtio-serial") as "docker-stdio" | "ssh-stdio" | "virtio-serial",
        maxConcurrent: this.currentLimits().maxConcurrent,
        vncAvailable: false,
        persistentProfile: false,
        streamTransport: "jpeg" as const,
      };
    }
    const capabilities = await this.currentRuntime().capabilities();
    const available = enabled && capabilities.available;
    const vncAvailable = available && capabilities.vncAvailable === true;
    const persistentProfile = available && capabilities.persistentProfile === true;
    return {
      ...capabilities,
      enabled,
      available,
      vncAvailable,
      persistentProfile,
      streamTransport: (vncAvailable ? "vnc" : "jpeg") as "vnc" | "jpeg",
    };
  }
  isWaitingHumanInput(gatewaySessionId: string, computerSessionId: string): boolean {
    if (this.closed) return false;
    const handle = this.sessions.get(computerSessionId);
    if (!handle) return false;
    const snapshot = handle.session.snapshot();
    return snapshot.gatewaySessionId === gatewaySessionId && snapshot.status === "waiting_user";
  }
  get(ownerId: string, id: string): ComputerUseHandle {
    const handle = this.sessions.get(id);
    if (!handle || handle.ownerId !== ownerId || !this.deps.canAccess(ownerId, handle.session.snapshot().gatewaySessionId))
      throw new ComputerUseError("COMPUTER_USE_NOT_FOUND");
    return handle;
  }
  getSnapshot(ownerId: string, id: string): ComputerUseSnapshot {
    return sanitizeComputerUseSnapshot(this.get(ownerId, id).session.snapshot());
  }
  subscribeSession(ownerId: string, id: string, listener: (snapshot: ComputerUseSnapshot) => void): () => void {
    return this.get(ownerId, id).session.subscribe(listener);
  }
  findLatestForGatewaySession(ownerId: string, gatewaySessionId: string): ComputerUseSnapshot | null {
    if (!validComputerId(ownerId) || !validComputerId(gatewaySessionId)
      || !this.deps.canAccess(ownerId, gatewaySessionId)
      || !this.deps.store.getSessionById(gatewaySessionId)) {
      return null;
    }
    let latestTerminal: ComputerUseSnapshot | undefined;
    for (const handle of this.sessions.values()) {
      if (handle.ownerId !== ownerId) continue;
      const snapshot = handle.session.snapshot();
      if (snapshot.gatewaySessionId !== gatewaySessionId) continue;
      if (!TERMINAL_STATES.has(snapshot.status)) {
        return sanitizeComputerUseSnapshot(snapshot);
      }
      latestTerminal = sanitizeComputerUseSnapshot(snapshot);
    }
    if (latestTerminal) return latestTerminal;
    const stored = this.deps.store.getSessionById(gatewaySessionId)?.computerUse;
    return stored ? sanitizeComputerUseSnapshot(stored) : null;
  }
  async create(ownerId: string, raw: unknown, trustedMeta?: { taskBotId?: string }) {
    if (!this.currentEnabled() || this.closed) throw new ComputerUseError("COMPUTER_USE_UNAVAILABLE");
    const input = parseCreate(raw);
    if (!validComputerId(ownerId)) throw new ComputerUseError("COMPUTER_USE_NOT_FOUND");
    let gatewaySessionId = input.gatewaySessionId;
    let resolvedTaskBotId = input.taskBotId ?? trustedMeta?.taskBotId;
    if (!gatewaySessionId) {
      if (!input.taskBotId || !this.deps.resolveTaskBotSession) {
        throw new ComputerUseError("COMPUTER_USE_UNAVAILABLE");
      }
      try {
        const resolved = await this.deps.resolveTaskBotSession(input.taskBotId, input.threadId);
        gatewaySessionId = resolved.sessionId;
        resolvedTaskBotId = resolved.botId;
      } catch (error) {
        const statusCode = typeof (error as { statusCode?: unknown })?.statusCode === "number"
          ? (error as { statusCode: number }).statusCode
          : undefined;
        const mapped: ComputerUseErrorCode = statusCode === 404
          ? "COMPUTER_USE_NOT_FOUND"
          : statusCode === 400
            ? "COMPUTER_USE_CONTROL_REQUIRED"
            : "COMPUTER_USE_UNAVAILABLE";
        throw new ComputerUseError(mapped);
      }
    } else if (!resolvedTaskBotId) {
      resolvedTaskBotId = this.deps.findTaskBotBySessionId?.(gatewaySessionId)?.taskBotId;
    }
    if (!validComputerId(gatewaySessionId) || !this.deps.canAccess(ownerId, gatewaySessionId)
      || !this.deps.store.getSessionById(gatewaySessionId)) throw new ComputerUseError("COMPUTER_USE_NOT_FOUND");
    const existing = this.deps.store.getSessionById(gatewaySessionId)?.computerUseSessionId;
    const limits = this.currentLimits();
    const runtime = this.currentRuntime();
    const mode: ComputerUseMode = input.mode ?? (input.providerId && input.model ? "loop" : "manual");
    if (existing) {
      const existingHandle = this.sessions.get(existing);
      const existingSnap = existingHandle?.session.snapshot();
      const existingActive = Boolean(existingHandle && existingSnap && !TERMINAL_STATES.has(existingSnap.status));
      if (existingActive && existingHandle && existingSnap) {
        // 同一 owner 对同一 gatewaySessionId 再次打开浏览器（如客户端退出重开未及时拉回 active 快照）时，
        // 非无痕、非 loop 新任务场景直接幂等返回活跃会话快照，允许无感重连查看实时画面，不再误报 429 占用。
        if (
          existingHandle.ownerId === ownerId
          && input.incognito !== true
          && mode !== "loop"
        ) {
          return sanitizeComputerUseSnapshot(existingSnap);
        }
        throw new ComputerUseError("COMPUTER_USE_BUSY");
      }
      // 若 store 中的 computerUseSessionId 已不在内存或已进入终态（脏指针），不拦死新建。
    }
    if (this.creating.has(gatewaySessionId) || this.creating.size >= limits.maxConcurrent)
      throw new ComputerUseError("COMPUTER_USE_BUSY");
    if ((!this.deps.networkReady && input.networkPolicy.allowedHosts.length) || (!this.currentPersistentReady() && input.persistentBrowserSpaceId))
      throw new ComputerUseError("COMPUTER_USE_UNAVAILABLE");
    this.creating.add(gatewaySessionId);
    let vmId: string | undefined;
    try {
      const isSharedDocker = this.currentBackend() === "docker"
        && this.deps.getDockerMode?.() === "shared"
        && input.incognito !== true;
      const candidateSpaceId = resolvedTaskBotId && input.incognito !== true ? `bot-${resolvedTaskBotId}` : undefined;
      const derivedProfileSpaceId = candidateSpaceId && PERSISTENT_SPACE_ID_RE.test(candidateSpaceId)
        ? candidateSpaceId
        : undefined;
      const effectiveSpaceId = input.incognito === true
        ? undefined
        : isSharedDocker
          ? SHARED_BROWSER_SPACE_ID
          : (input.persistentBrowserSpaceId ?? derivedProfileSpaceId);
      const id = randomUUID();
      let vm: Awaited<ReturnType<VmRuntime["create"]>>;
      try {
        vm = await runtime.create({
          ownerId,
          sessionId: id,
          ...(resolvedTaskBotId ? { taskBotId: resolvedTaskBotId } : {}),
          persistentBrowserSpaceId: effectiveSpaceId,
          ...(input.incognito === true ? { incognito: true } : {}),
        });
      } catch (createError) {
        if (
          createError instanceof ComputerUseError
          && createError.code === "COMPUTER_USE_BUSY"
          && createError.details?.busyReason === "shared_lease_occupied"
        ) {
          // 严格 fail-closed：仅当占用会话已落入 sessions 且当前 ownerId 具备访问权限时才透出脱敏 activeLease
          const rawLease = createError.details.activeLease;
          const occupiedHandle = rawLease ? this.sessions.get(rawLease.sessionId) : undefined;
          const canExposeLease = Boolean(
            rawLease
            && occupiedHandle
            && occupiedHandle.ownerId === ownerId
            && this.deps.canAccess(ownerId, occupiedHandle.session.snapshot().gatewaySessionId),
          );
          throw new ComputerUseError("COMPUTER_USE_BUSY", {
            busyReason: "shared_lease_occupied",
            ...(canExposeLease && rawLease ? {
              activeLease: {
                sessionId: rawLease.sessionId,
                ...(rawLease.taskBotId ? { taskBotId: rawLease.taskBotId } : {}),
                acquiredAt: rawLease.acquiredAt,
              },
            } : {}),
            activeSessionCount: this.activeSessionCount(),
          });
        }
        throw createError;
      }
      vmId = vm.id;
      if (this.closed || !this.deps.canAccess(ownerId, gatewaySessionId)) throw new ComputerUseError("COMPUTER_USE_NOT_FOUND");
      const model = mode === "loop" ? this.deps.modelFactory?.(input.providerId!, input.model!) : undefined;
      const executor = await this.deps.executorFactory(vm.id, id, {
        ...(input.initialUrl ? { initialUrl: input.initialUrl } : {}),
        ...(effectiveSpaceId ? { persistentBrowserSpaceId: effectiveSpaceId } : {}),
        ...(input.incognito === true ? { incognito: true } : {}),
      });
      const bridge = computerUseSessionBridge(gatewaySessionId, id, this.deps.store, this.deps.approvals, this.deps.publisher);
      const session = new ComputerUseSession({ sessionId: id, gatewaySessionId, ownerId, vmId: vm.id,
        runtime, executor, display: this.deps.display ?? { width: 1280, height: 900 },
        backend: this.currentBackend(), limits,
        ...bridge, onCleanupFailure: this.deps.onCleanupFailure });
      this.prune();
      const transferSpaceId = (isSharedDocker || this.deps.isSharedLeaseVm?.(vm.id))
        ? SHARED_BROWSER_SPACE_ID
        : id;
      this.sessions.set(id, {
        ownerId,
        vmId: vm.id,
        session,
        display: this.deps.display ?? { width: 1280, height: 900 },
        ...(resolvedTaskBotId ? { taskBotId: resolvedTaskBotId } : {}),
        transferSpaceId,
      });
      if (mode === "loop" && model) this.loops.set(id, new ComputerUseLoop(session,
        new ComputerUseProviderAdapter(model, this.deps.display ?? { width: 1280, height: 900 }),
        { prompt: input.prompt ?? "浏览器任务", providerId: input.providerId!, model: input.model! },
        limits.maxActions));
      bridge.onState(session.snapshot()); return session.snapshot();
    } catch (error) {
      if (vmId) await runtime.destroy(vmId);
      throw error instanceof ComputerUseError ? error : new ComputerUseError("COMPUTER_USE_VM_FAILED");
    } finally { this.creating.delete(gatewaySessionId); }
  }
  getActive(ownerId: string, gatewaySessionId: string): ComputerUseSnapshot | null {
    if (!validComputerId(ownerId) || !validComputerId(gatewaySessionId)
      || !this.deps.canAccess(ownerId, gatewaySessionId)
      || !this.deps.store.getSessionById(gatewaySessionId)) {
      return null;
    }
    for (const handle of this.sessions.values()) {
      if (handle.ownerId !== ownerId) continue;
      const snapshot = handle.session.snapshot();
      if (snapshot.gatewaySessionId === gatewaySessionId && !TERMINAL_STATES.has(snapshot.status)) {
        return sanitizeComputerUseSnapshot(snapshot);
      }
    }
    return null;
  }
  async getActiveByTaskBot(ownerId: string, taskBotId: string, threadId?: string): Promise<ComputerUseSnapshot | null> {
    if (!validComputerId(ownerId) || !validTaskBotOrThreadId(taskBotId) || (threadId !== undefined && !validTaskBotOrThreadId(threadId))) {
      return null;
    }
    if (this.deps.getTaskBotSessionId) {
      try {
        const resolved = await this.deps.getTaskBotSessionId(taskBotId, threadId);
        if (resolved.sessionId) {
          const direct = this.getActive(ownerId, resolved.sessionId);
          if (direct) return direct;
        }
      } catch {
        // 查不到默认线程会话时继续走内存活跃会话兜底扫描
      }
    }
    // 兜底按 taskBotId 扫描当前 owner 有权访问的活跃浏览器会话，防止客户端退出重开/切线程后丢失重连入口。
    for (const handle of this.sessions.values()) {
      if (handle.ownerId !== ownerId) continue;
      const snap = handle.session.snapshot();
      if (TERMINAL_STATES.has(snap.status)) continue;
      if (!this.deps.canAccess(ownerId, snap.gatewaySessionId)) continue;
      if (handle.taskBotId === taskBotId || this.deps.findTaskBotBySessionId?.(snap.gatewaySessionId)?.taskBotId === taskBotId) {
        return sanitizeComputerUseSnapshot(snap);
      }
    }
    return null;
  }
  async hasActiveForTaskBot(ownerId: string, taskBotId: string): Promise<boolean> {
    if (!validComputerId(ownerId) || !validTaskBotOrThreadId(taskBotId)) return false;
    for (const handle of this.sessions.values()) {
      if (handle.ownerId !== ownerId) continue;
      const snap = handle.session.snapshot();
      if (TERMINAL_STATES.has(snap.status)) continue;
      if (handle.taskBotId === taskBotId || this.deps.findTaskBotBySessionId?.(snap.gatewaySessionId)?.taskBotId === taskBotId) {
        return true;
      }
    }
    const active = await this.getActiveByTaskBot(ownerId, taskBotId);
    return Boolean(active);
  }
  /** 解析会话对应的宿主机传输空间目录 ID（共享模式为 shared-default，独立/无痕模式为 sessionId）。 */
  resolveTransferSpaceId(ownerId: string, computerSessionId: string): string {
    const handle = this.sessions.get(computerSessionId);
    if (handle && handle.ownerId === ownerId) {
      return handle.transferSpaceId;
    }
    if (this.currentBackend() === "docker" && this.deps.getDockerMode?.() === "shared") {
      return SHARED_BROWSER_SPACE_ID;
    }
    return computerSessionId;
  }

  /** 清空统一共享登录态（shared-default）：有活跃共享租约返 409 COMPUTER_USE_BUSY，否则先停删空闲共享容器再清目录。 */
  async clearSharedBrowserState(ownerId: string): Promise<void> {
    if (!validComputerId(ownerId)) throw new ComputerUseError("COMPUTER_USE_NOT_FOUND");
    if (!this.currentEnabled() || this.closed || !this.deps.clearPersistentProfile) {
      throw new ComputerUseError("COMPUTER_USE_UNAVAILABLE");
    }
    await this.deps.clearPersistentProfile(SHARED_BROWSER_SPACE_ID);
  }

  async clearTaskBotBrowserState(ownerId: string, taskBotId: string): Promise<void> {
    if (!validComputerId(ownerId)) throw new ComputerUseError("COMPUTER_USE_NOT_FOUND");
    if (!validTaskBotOrThreadId(taskBotId)) throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
    const spaceId = `bot-${taskBotId}`;
    if (!PERSISTENT_SPACE_ID_RE.test(spaceId)) throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
    if (!this.currentEnabled() || this.closed || !this.deps.clearPersistentProfile) {
      throw new ComputerUseError("COMPUTER_USE_UNAVAILABLE");
    }
    if (await this.hasActiveForTaskBot(ownerId, taskBotId)) {
      throw new ComputerUseError("COMPUTER_USE_BUSY");
    }
    await this.deps.clearPersistentProfile(spaceId);
  }
  humanApproval(ownerId: string, gatewayId: string, approvalId: string) {
    const approval = this.deps.approvals.getApprovalById(approvalId);
    if (approval?.requestMethod !== "computer-use-human-input") return undefined;
    if (approval.sessionId !== gatewayId || !approval.itemId) throw new ComputerUseError("COMPUTER_USE_NOT_FOUND");
    this.get(ownerId, approval.itemId); return approval;
  }
  async rejectHuman(ownerId: string, taskId: string, approvalId: string) {
    const h = this.get(ownerId, taskId); await h.session.revokeInput();
    const approval = this.deps.approvals.resolveApproval(approvalId, "rejected");
    if (approval) this.deps.publisher.emitApprovalResolved(h.session.snapshot().gatewaySessionId, approval, "rejected");
    return approval;
  }
  async start(ownerId: string, id: string) {
    const h = this.get(ownerId, id);
    const current = h.session.snapshot();
    // 对已处于运行态/等待接管态的活跃会话做幂等返回，支持客户端退出重开后通过 create+start 无感重连。
    if (!TERMINAL_STATES.has(current.status) && current.status !== "created") {
      return sanitizeComputerUseSnapshot(current);
    }
    await h.session.start();
    const loop = this.loops.get(id);
    if (loop) void loop.run().catch(() => this.deps.onCleanupFailure(id));
    return h.session.snapshot();
  }
  async remove(ownerId: string, id: string): Promise<void> {
    const h = this.get(ownerId, id);
    const loop = this.loops.get(id);
    // 先触发 loop.stop() 置 stopped 并中止模型请求，再由 session.finish() 中断在途动作并销毁 VM；无论成功或失败均确保句柄释放。
    const stopPromise = loop?.stop();
    try {
      await h.session.finish();
    } finally {
      await stopPromise;
      if (this.loops.get(id) === loop) this.loops.delete(id);
      if (this.sessions.get(id) === h) this.sessions.delete(id);
      try {
        // 共享模式共用 transfers/shared-default，释放单个会话租约时不销毁共享传输目录
        if (h.transferSpaceId !== SHARED_BROWSER_SPACE_ID) {
          this.deps.onSessionRemoved?.(id);
        }
      } catch {
        // 清理回调异常不影响会话关闭
      }
    }
  }
  private prune(): void {
    for (const [id, h] of this.sessions) if (this.sessions.size >= 32 && ["completed", "failed", "expired", "stopped"].includes(h.session.snapshot().status)) { this.sessions.delete(id); this.loops.delete(id); }
    if (this.sessions.size >= 32) throw new ComputerUseError("COMPUTER_USE_BUSY");
  }
  async shutdown(): Promise<void> {
    this.closed = true;
    const loops = [...this.loops.values()];
    const sessions = [...this.sessions.values()];
    const stopPromises = loops.map(loop => loop.stop());
    try {
      const results = await Promise.allSettled(sessions.map(h => h.session.finish()));
      await Promise.allSettled(stopPromises);
      if (results.some(r => r.status === "rejected")) throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
    } finally {
      this.loops.clear();
      this.sessions.clear();
    }
  }
}
const INITIAL_URL_HOST_RE = /^https?:\/\/[A-Za-z0-9.-]{1,253}(?::\d{1,5})?(?:[/?#][^\r\n]*)?$/;
export function normalizeComputerInitialUrl(raw: unknown): string | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== "string" || raw.includes("\0") || raw.length > 2048) {
    throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
  }
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
  }
  if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password || !INITIAL_URL_HOST_RE.test(trimmed)) {
    throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
  }
  return trimmed;
}
export function parseCreate(raw: unknown): CreateComputerUseRequest {
  const fail = (): never => { throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED"); };
  if (!record(raw)) return fail();
  const allowedKeys = new Set([
    "gatewaySessionId", "taskBotId", "threadId", "mode", "initialUrl", "incognito",
    "prompt", "providerId", "model", "networkPolicy", "persistentBrowserSpaceId",
  ]);
  const requiredCommon = ["networkPolicy", "persistentBrowserSpaceId"];
  if (!Object.keys(raw).every(k => allowedKeys.has(k)) || !requiredCommon.every(k => Object.hasOwn(raw, k))) return fail();
  const hasGateway = Object.hasOwn(raw, "gatewaySessionId");
  const hasTaskBot = Object.hasOwn(raw, "taskBotId");
  const hasThread = Object.hasOwn(raw, "threadId");
  if (hasGateway === hasTaskBot || (hasThread && !hasTaskBot)) return fail();
  if (hasGateway && !validComputerId(raw.gatewaySessionId)) return fail();
  if (hasTaskBot && !validTaskBotOrThreadId(raw.taskBotId)) return fail();
  if (hasThread && raw.threadId !== undefined && !validTaskBotOrThreadId(raw.threadId)) return fail();
  if (raw.mode !== undefined && raw.mode !== "direct" && raw.mode !== "manual" && raw.mode !== "loop") return fail();
  if (raw.incognito !== undefined && typeof raw.incognito !== "boolean") return fail();
  const mode: ComputerUseMode = (raw.mode as ComputerUseMode | undefined)
    ?? ((raw.providerId !== undefined || raw.model !== undefined) ? "loop" : "manual");
  const initialUrl = normalizeComputerInitialUrl(raw.initialUrl);
  if (raw.prompt !== undefined && (typeof raw.prompt !== "string" || raw.prompt.length > 16000)) return fail();
  if (raw.providerId !== undefined && (typeof raw.providerId !== "string" || raw.providerId.length > 128)) return fail();
  if (raw.model !== undefined && (typeof raw.model !== "string" || raw.model.length > 128)) return fail();
  if (mode === "loop") {
    if (typeof raw.prompt !== "string" || !raw.prompt.trim()
      || typeof raw.providerId !== "string" || !raw.providerId
      || typeof raw.model !== "string" || !raw.model) return fail();
  }
  if ((raw.persistentBrowserSpaceId !== null && !validComputerId(raw.persistentBrowserSpaceId))
    || !record(raw.networkPolicy) || Object.keys(raw.networkPolicy).length !== 1 || !Array.isArray(raw.networkPolicy.allowedHosts)
    || raw.networkPolicy.allowedHosts.length > 32 || !raw.networkPolicy.allowedHosts.every(v => typeof v === "string"
      && v.length <= 253 && /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(v))) return fail();
  const cloned = structuredClone(raw) as unknown as CreateComputerUseRequest;
  cloned.mode = mode;
  if (initialUrl !== undefined) cloned.initialUrl = initialUrl;
  else delete cloned.initialUrl;
  if (mode !== "loop" && !cloned.prompt?.trim()) {
    cloned.prompt = mode === "direct" ? "智能体浏览器控制" : "浏览器操作";
  }
  return cloned;
}
