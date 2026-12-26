export type VmBackend = "qemu-kvm" | "remote" | "docker";
export type DockerSandboxMode = "shared" | "isolated";
export type VmIsolationLevel = "hardware-vm" | "gvisor-container" | "hardened-container";
export const SHARED_BROWSER_SPACE_ID = "shared-default";
export const PERSISTENT_SPACE_ID_RE = /^(?:shared-default|bot-[A-Za-z0-9][A-Za-z0-9_-]{1,96})$/;
export interface VmCapabilities {
  available: boolean; backend: VmBackend;
  reason?: "disabled" | "host-unavailable" | "image-invalid" | "agent-missing" | "cleanup-pending" | "network-unready";
  transport: "virtio-serial" | "ssh-stdio" | "docker-stdio"; maxConcurrent: number;
  vncAvailable?: boolean; persistentProfile?: boolean;
  isolationLevel?: VmIsolationLevel;
  dockerMode?: DockerSandboxMode;
}
export interface CreateVmInput {
  ownerId: string;
  sessionId?: string;
  taskBotId?: string;
  persistentBrowserSpaceId?: string;
  incognito?: boolean;
}
export interface VmInstance { id: string; status: "created" | "running" | "paused" | "stopped"; persistent: boolean }
export interface VmRuntime {
  capabilities(): Promise<VmCapabilities>;
  create(input: CreateVmInput): Promise<VmInstance>;
  start(vmId: string): Promise<VmInstance>;
  pause(vmId: string): Promise<void>;
  resume(vmId: string): Promise<void>;
  stop(vmId: string): Promise<void>;
  destroy(vmId: string): Promise<void>;
}
export interface VmResourceLimits {
  maxConcurrent: number; memoryMiB: number; cpus: number; diskGiB: number;
  taskTimeoutMs: number; maxActions: number; actionTimeoutMs: number; idleTimeoutMs: number;
}
export const DEFAULT_VM_LIMITS: Readonly<VmResourceLimits> = Object.freeze({ maxConcurrent: 1,
  memoryMiB: 4096, cpus: 2, diskGiB: 10, taskTimeoutMs: 2 * 60 * 60_000, maxActions: 100,
  actionTimeoutMs: 15_000, idleTimeoutMs: 10 * 60_000 });
export const HARD_VM_LIMITS: Readonly<VmResourceLimits> = Object.freeze({ maxConcurrent: 2,
  memoryMiB: 8192, cpus: 4, diskGiB: 30, taskTimeoutMs: 4 * 60 * 60_000, maxActions: 1000,
  actionTimeoutMs: 60_000, idleTimeoutMs: 30 * 60_000 });
export const DOCKER_DEFAULT_VM_LIMITS: Readonly<VmResourceLimits> = Object.freeze({
  ...DEFAULT_VM_LIMITS,
  maxConcurrent: 3,
  memoryMiB: 2048,
  cpus: 2,
});
export const DOCKER_HARD_VM_LIMITS: Readonly<VmResourceLimits> = Object.freeze({
  ...HARD_VM_LIMITS,
  maxConcurrent: 6,
  memoryMiB: 4096,
  cpus: 4,
});
export const DOCKER_SHARED_DEFAULT_VM_LIMITS: Readonly<VmResourceLimits> = Object.freeze({
  ...DEFAULT_VM_LIMITS,
  maxConcurrent: 3,
  memoryMiB: 4096,
  cpus: 4,
});
export const DOCKER_SHARED_HARD_VM_LIMITS: Readonly<VmResourceLimits> = Object.freeze({
  ...HARD_VM_LIMITS,
  maxConcurrent: 6,
  memoryMiB: 8192,
  cpus: 8,
});
export function vmLimits(
  input: Partial<VmResourceLimits> = {},
  backend?: VmBackend,
  dockerMode?: DockerSandboxMode,
): VmResourceLimits {
  const defaults = backend === "docker"
    ? (dockerMode === "shared" ? DOCKER_SHARED_DEFAULT_VM_LIMITS : DOCKER_DEFAULT_VM_LIMITS)
    : DEFAULT_VM_LIMITS;
  const hard = backend === "docker"
    ? (dockerMode === "shared" ? DOCKER_SHARED_HARD_VM_LIMITS : DOCKER_HARD_VM_LIMITS)
    : HARD_VM_LIMITS;
  const out = { ...defaults };
  for (const key of Object.keys(out) as (keyof VmResourceLimits)[]) {
    const v = input[key] ?? out[key];
    if (!Number.isSafeInteger(v) || v < 1 || v > hard[key]) throw new Error("computer_use_limits_invalid");
    out[key] = v;
  }
  return out;
}
