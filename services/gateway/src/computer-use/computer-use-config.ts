import path from "node:path";
import {
  DEFAULT_VM_LIMITS,
  HARD_VM_LIMITS,
  vmLimits,
  type DockerSandboxMode,
  type VmBackend,
  type VmResourceLimits,
} from "../vm/vm-runtime.js";

export type ComputerUseProviderKind = VmBackend;

export interface DockerSandboxConfig {
  mode: DockerSandboxMode;
  image: string;
  manifestUrl?: string;
  guestScriptHostPath?: string;
  runtime?: string;
  networkName: string;
  enforcePrivateNetBlock: boolean;
  shmSizeMiB: number;
  pidsLimit: number;
  idlePauseSec: number;
  idleStopSec: number;
  socketDir: string;
  profilesDir: string;
  transfersDir: string;
  maxUploadFileBytes: number;
  maxTransferTotalBytes: number;
  outboundProxyUrl?: string;
  initialUrl?: string;
}

export interface ComputerUseConfig {
  enabled: boolean;
  provider?: ComputerUseProviderKind;
  limits: VmResourceLimits;
  imagePath?: string;
  imageSha256?: string;
  agentManifestPath?: string;
  defaultProvider?: string;
  defaultModel?: string;
  remote?: {
    enabled: boolean;
    vmId: string;
    host: string;
    user: string;
    port: number;
    identityFile: string;
    knownHostsFile: string;
    initialUrl?: string;
  };
  docker?: DockerSandboxConfig;
}

const DOCKER_IMAGE_RE = /^[A-Za-z0-9][A-Za-z0-9._/:@-]{0,255}$/;
const DOCKER_RUNTIME_RE = /^[a-z0-9][a-z0-9._-]{0,31}$/;
const DOCKER_NETWORK_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const DEFAULT_DOCKER_IMAGE = "rcodex/sandbox-browser:latest";
const DEFAULT_DOCKER_NETWORK = "rcodex-sandbox-net";
const DEFAULT_DOCKER_SHM_MIB = 512;
const HARD_DOCKER_SHM_MIB = 1024;
const DEFAULT_DOCKER_SHARED_SHM_MIB = 1024;
const HARD_DOCKER_SHARED_SHM_MIB = 2048;
const DEFAULT_DOCKER_PIDS_LIMIT = 512;
const HARD_DOCKER_PIDS_LIMIT = 1024;
const DEFAULT_DOCKER_SHARED_PIDS_LIMIT = 1024;
const HARD_DOCKER_SHARED_PIDS_LIMIT = 2048;
const DEFAULT_DOCKER_IDLE_PAUSE_SEC = 300;
const MIN_DOCKER_IDLE_PAUSE_SEC = 60;
const MAX_DOCKER_IDLE_PAUSE_SEC = 3600;
const DEFAULT_DOCKER_IDLE_STOP_SEC = 3600;
const MIN_DOCKER_IDLE_STOP_SEC = 300;
const MAX_DOCKER_IDLE_STOP_SEC = 86400;
const DEFAULT_MAX_UPLOAD_FILE_BYTES = 50 * 1024 * 1024;
const HARD_MAX_UPLOAD_FILE_BYTES = 100 * 1024 * 1024;
const DEFAULT_MAX_TRANSFER_TOTAL_BYTES = 200 * 1024 * 1024;
const HARD_MAX_TRANSFER_TOTAL_BYTES = 500 * 1024 * 1024;

function parseBoundedInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n < min || n > max) {
    throw new Error("computer_use_docker_config_invalid");
  }
  return n;
}

function parseOutboundProxyUrl(raw: string | undefined): string | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  if (/[\s\r\n\0]/.test(trimmed) || trimmed.length > 512) {
    throw new Error("computer_use_docker_config_invalid");
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("computer_use_docker_config_invalid");
  }
  if (!["http:", "https:", "socks5:", "socks5h:"].includes(parsed.protocol)) {
    throw new Error("computer_use_docker_config_invalid");
  }
  return trimmed;
}

function resolveProvider(env: NodeJS.ProcessEnv): ComputerUseProviderKind {
  const explicit = env.COMPUTER_USE_PROVIDER?.trim().toLowerCase();
  if (explicit) {
    if (explicit === "docker" || explicit === "remote" || explicit === "qemu-kvm") {
      return explicit;
    }
    throw new Error("computer_use_provider_invalid");
  }
  if (env.COMPUTER_USE_REMOTE_ENABLED === "true") return "remote";
  return "qemu-kvm";
}

export function readComputerUseConfig(env: NodeJS.ProcessEnv, dataDir?: string): ComputerUseConfig {
  const enabled = env.COMPUTER_USE_ENABLED === "true";
  // 关闭可选能力时不让遗留 VM 参数影响普通会话启动。
  if (!enabled) return { enabled: false, limits: vmLimits() };

  const provider = resolveProvider(env);
  const limits: Partial<VmResourceLimits> = {};
  const fields = {
    maxConcurrent: "MAX_CONCURRENT",
    memoryMiB: "MEMORY_MIB",
    cpus: "CPUS",
    diskGiB: "DISK_GIB",
    taskTimeoutMs: "TASK_TIMEOUT_MS",
    maxActions: "MAX_ACTIONS",
    actionTimeoutMs: "ACTION_TIMEOUT_MS",
    idleTimeoutMs: "IDLE_TIMEOUT_MS",
  };
  for (const [key, suffix] of Object.entries(fields)) {
    const raw = env[`COMPUTER_USE_${suffix}`];
    if (raw !== undefined && raw.trim() !== "") {
      limits[key as keyof VmResourceLimits] = Number(raw);
    }
  }

  const remoteEnabled = provider === "remote";
  if (remoteEnabled) {
    limits.maxConcurrent = 1;
    limits.taskTimeoutMs = Math.min(limits.taskTimeoutMs ?? DEFAULT_VM_LIMITS.taskTimeoutMs, HARD_VM_LIMITS.taskTimeoutMs);
  }

  const remote = remoteEnabled
    ? {
        enabled: true,
        vmId: env.COMPUTER_USE_REMOTE_VM_ID ?? "",
        host: env.COMPUTER_USE_REMOTE_HOST ?? "",
        user: env.COMPUTER_USE_REMOTE_USER ?? "browser",
        port: Number(env.COMPUTER_USE_REMOTE_PORT ?? 22),
        identityFile: env.COMPUTER_USE_REMOTE_IDENTITY_FILE ?? "",
        knownHostsFile: env.COMPUTER_USE_REMOTE_KNOWN_HOSTS_FILE ?? "",
        initialUrl: env.COMPUTER_USE_INITIAL_URL,
      }
    : undefined;

  let docker: DockerSandboxConfig | undefined;
  let dockerMode: DockerSandboxMode | undefined;
  if (provider === "docker") {
    const rawMode = env.COMPUTER_USE_DOCKER_MODE?.trim().toLowerCase();
    if (rawMode && rawMode !== "shared" && rawMode !== "isolated") {
      throw new Error("computer_use_docker_config_invalid");
    }
    dockerMode = rawMode === "isolated" ? "isolated" : "shared";
    const isShared = dockerMode === "shared";
    const image = (env.COMPUTER_USE_DOCKER_IMAGE?.trim() || DEFAULT_DOCKER_IMAGE);
    if (!DOCKER_IMAGE_RE.test(image) || image.includes("..")) {
      throw new Error("computer_use_docker_config_invalid");
    }
    const rawRuntime = env.COMPUTER_USE_DOCKER_RUNTIME?.trim();
    if (rawRuntime && !DOCKER_RUNTIME_RE.test(rawRuntime)) {
      throw new Error("computer_use_docker_config_invalid");
    }
    const networkName = (env.COMPUTER_USE_DOCKER_NETWORK?.trim() || DEFAULT_DOCKER_NETWORK);
    if (!DOCKER_NETWORK_RE.test(networkName)) {
      throw new Error("computer_use_docker_config_invalid");
    }
    const idlePauseSec = parseBoundedInt(
      env.COMPUTER_USE_DOCKER_IDLE_PAUSE_SEC,
      DEFAULT_DOCKER_IDLE_PAUSE_SEC,
      MIN_DOCKER_IDLE_PAUSE_SEC,
      MAX_DOCKER_IDLE_PAUSE_SEC,
    );
    const idleStopSec = parseBoundedInt(
      env.COMPUTER_USE_DOCKER_IDLE_STOP_SEC,
      DEFAULT_DOCKER_IDLE_STOP_SEC,
      MIN_DOCKER_IDLE_STOP_SEC,
      MAX_DOCKER_IDLE_STOP_SEC,
    );
    if (idleStopSec < idlePauseSec) {
      throw new Error("computer_use_docker_config_invalid");
    }
    const manifestUrl = env.COMPUTER_USE_DOCKER_MANIFEST_URL?.trim() || undefined;
    const guestScriptHostPath = env.COMPUTER_USE_DOCKER_GUEST_SCRIPT?.trim() || undefined;
    const baseDataDir = path.resolve(dataDir || env.GATEWAY_DATA_DIR?.trim() || "./data", "computer-use");
    docker = {
      mode: dockerMode,
      image,
      ...(manifestUrl ? { manifestUrl } : {}),
      ...(guestScriptHostPath ? { guestScriptHostPath } : {}),
      ...(rawRuntime ? { runtime: rawRuntime } : {}),
      networkName,
      enforcePrivateNetBlock: env.COMPUTER_USE_DOCKER_ENFORCE_NET_GUARD !== "false",
      shmSizeMiB: parseBoundedInt(
        env.COMPUTER_USE_DOCKER_SHM_MIB,
        isShared ? DEFAULT_DOCKER_SHARED_SHM_MIB : DEFAULT_DOCKER_SHM_MIB,
        64,
        isShared ? HARD_DOCKER_SHARED_SHM_MIB : HARD_DOCKER_SHM_MIB,
      ),
      pidsLimit: parseBoundedInt(
        env.COMPUTER_USE_DOCKER_PIDS_LIMIT,
        isShared ? DEFAULT_DOCKER_SHARED_PIDS_LIMIT : DEFAULT_DOCKER_PIDS_LIMIT,
        64,
        isShared ? HARD_DOCKER_SHARED_PIDS_LIMIT : HARD_DOCKER_PIDS_LIMIT,
      ),
      idlePauseSec,
      idleStopSec,
      socketDir: env.COMPUTER_USE_DOCKER_SOCKET_DIR?.trim()
        ? path.resolve(env.COMPUTER_USE_DOCKER_SOCKET_DIR.trim())
        : path.join(baseDataDir, "sockets"),
      profilesDir: env.COMPUTER_USE_DOCKER_PROFILES_DIR?.trim()
        ? path.resolve(env.COMPUTER_USE_DOCKER_PROFILES_DIR.trim())
        : path.join(baseDataDir, "profiles"),
      transfersDir: env.COMPUTER_USE_DOCKER_TRANSFERS_DIR?.trim()
        ? path.resolve(env.COMPUTER_USE_DOCKER_TRANSFERS_DIR.trim())
        : path.join(baseDataDir, "transfers"),
      maxUploadFileBytes: parseBoundedInt(
        env.COMPUTER_USE_DOCKER_MAX_UPLOAD_BYTES,
        DEFAULT_MAX_UPLOAD_FILE_BYTES,
        1024 * 1024,
        HARD_MAX_UPLOAD_FILE_BYTES,
      ),
      maxTransferTotalBytes: parseBoundedInt(
        env.COMPUTER_USE_DOCKER_MAX_TRANSFER_BYTES,
        DEFAULT_MAX_TRANSFER_TOTAL_BYTES,
        10 * 1024 * 1024,
        HARD_MAX_TRANSFER_TOTAL_BYTES,
      ),
      outboundProxyUrl: parseOutboundProxyUrl(env.COMPUTER_USE_DOCKER_OUTBOUND_PROXY),
      initialUrl: env.COMPUTER_USE_INITIAL_URL,
    };
  }

  return {
    enabled,
    provider,
    limits: vmLimits(limits, provider, dockerMode),
    remote,
    docker,
    defaultProvider: env.COMPUTER_USE_DEFAULT_PROVIDER?.trim() || undefined,
    defaultModel: env.COMPUTER_USE_DEFAULT_MODEL?.trim() || undefined,
    imagePath: env.COMPUTER_USE_IMAGE_PATH,
    imageSha256: env.COMPUTER_USE_IMAGE_SHA256,
    agentManifestPath: env.COMPUTER_USE_AGENT_MANIFEST,
  };
}
