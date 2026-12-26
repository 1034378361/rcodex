import { randomBytes } from "node:crypto";
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  DOCKER_HARD_VM_LIMITS,
  vmLimits,
  type DockerSandboxMode,
  type VmBackend,
} from "../vm/vm-runtime.js";
import {
  readComputerUseConfig,
  type ComputerUseConfig,
  type ComputerUseProviderKind,
} from "./computer-use-config.js";
import { ComputerUseError } from "./computer-use-errors.js";

export const DEFAULT_SANDBOX_MANIFEST_URL = "https://dl.rcodex.org/sandbox/manifest.json";
export const COMPUTER_USE_SETTINGS_FILE_NAME = "settings.json";

const DOCKER_IMAGE_RE = /^[A-Za-z0-9][A-Za-z0-9._/:@-]{0,255}$/;
const DOCKER_RUNTIME_RE = /^[a-z0-9][a-z0-9._-]{0,31}$/;
const DOCKER_NETWORK_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export interface PersistedDockerSettings {
  mode: DockerSandboxMode;
  image: string;
  manifestUrl: string;
  runtime: string;
  networkName: string;
  enforcePrivateNetBlock: boolean;
  maxConcurrent: number;
  memoryMiB: number;
  cpus: number;
  idlePauseSec: number;
  idleStopSec: number;
  outboundProxyUrl?: string;
}

export interface PersistedComputerUseSettings {
  version: 1;
  enabled: boolean;
  provider: ComputerUseProviderKind;
  docker: PersistedDockerSettings;
  updatedAt: string;
}

export interface EffectiveComputerUseSettings extends PersistedComputerUseSettings {
  lockedByEnv: boolean;
}

export interface ComputerUseSettingsPatch {
  enabled?: boolean;
  provider?: ComputerUseProviderKind;
  docker?: Partial<PersistedDockerSettings> & { outboundProxyUrl?: string | null };
}

function validateHttpsManifestUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048 || /[\s\r\n\0]/.test(trimmed)) {
    throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
    throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
  }
  return trimmed;
}

function validateOutboundProxy(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512 || /[\s\r\n\0]/.test(trimmed)) {
    throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
  }
  if (!["http:", "https:", "socks5:", "socks5h:"].includes(parsed.protocol)) {
    throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
  }
  return trimmed;
}

/**
 * 隔离浏览器沙箱动态开关与设置存储（`<dataDir>/computer-use/settings.json`）：
 * - AC-1 零目录污染：文件不存在时仅纯内存返回 `enabled: false`，绝不创建目录或写入磁盘；
 * - 严格协调环境变量优先级（`COMPUTER_USE_ENABLED=false` 为运维硬锁）；
 * - 仅在保存或开启时原子写盘（`0o700` 目录 + `0o600` 文件）。
 */
export class ComputerUseSettingsStore {
  readonly filePath: string;
  private readonly dataDir: string;
  private readonly env: NodeJS.ProcessEnv;
  private writeQueue: Promise<unknown> = Promise.resolve();

  constructor(dataDir: string, env: NodeJS.ProcessEnv = process.env) {
    this.dataDir = path.resolve(dataDir);
    this.env = env;
    this.filePath = path.join(this.dataDir, "computer-use", COMPUTER_USE_SETTINGS_FILE_NAME);
  }

  private runSerialized<T>(task: () => Promise<T>): Promise<T> {
    const next = this.writeQueue.then(task, task);
    this.writeQueue = next.then(() => undefined, () => undefined);
    return next;
  }

  private buildDefaults(): PersistedComputerUseSettings {
    const envImage = this.env.COMPUTER_USE_DOCKER_IMAGE?.trim();
    const envManifest = this.env.COMPUTER_USE_DOCKER_MANIFEST_URL?.trim();
    const envRuntime = this.env.COMPUTER_USE_DOCKER_RUNTIME?.trim();
    const envNetwork = this.env.COMPUTER_USE_DOCKER_NETWORK?.trim();
    const envProxy = this.env.COMPUTER_USE_DOCKER_OUTBOUND_PROXY?.trim();
    const envProviderRaw = this.env.COMPUTER_USE_PROVIDER?.trim().toLowerCase();
    const provider: ComputerUseProviderKind =
      envProviderRaw === "remote" || envProviderRaw === "qemu-kvm" || envProviderRaw === "docker"
        ? envProviderRaw
        : this.env.COMPUTER_USE_REMOTE_ENABLED === "true"
          ? "remote"
          : "docker";
    const envMaxConcurrent = Number(this.env.COMPUTER_USE_MAX_CONCURRENT);
    const maxConcurrent = Number.isSafeInteger(envMaxConcurrent) && envMaxConcurrent >= 1 && envMaxConcurrent <= 6
      ? envMaxConcurrent
      : 3;
    const envModeRaw = this.env.COMPUTER_USE_DOCKER_MODE?.trim().toLowerCase();
    const mode: DockerSandboxMode = envModeRaw === "isolated" ? "isolated" : "shared";
    const envMemoryMiB = Number(this.env.COMPUTER_USE_MEMORY_MIB);
    const memoryMiB = Number.isSafeInteger(envMemoryMiB) && envMemoryMiB >= 1024 && envMemoryMiB <= 8192
      ? envMemoryMiB
      : (mode === "shared" ? 4096 : 2048);
    const envCpus = Number(this.env.COMPUTER_USE_CPUS);
    const cpus = Number.isSafeInteger(envCpus) && envCpus >= 1 && envCpus <= 8
      ? envCpus
      : (mode === "shared" ? 4 : 2);
    const envIdlePause = Number(this.env.COMPUTER_USE_DOCKER_IDLE_PAUSE_SEC);
    const idlePauseSec = Number.isSafeInteger(envIdlePause) && envIdlePause >= 60 && envIdlePause <= 3600
      ? envIdlePause
      : 300;
    const envIdleStop = Number(this.env.COMPUTER_USE_DOCKER_IDLE_STOP_SEC);
    const idleStopSec = Number.isSafeInteger(envIdleStop) && envIdleStop >= 300 && envIdleStop <= 86400 && envIdleStop >= idlePauseSec
      ? envIdleStop
      : Math.max(3600, idlePauseSec);

    return {
      version: 1,
      enabled: false,
      provider,
      docker: {
        mode,
        image: envImage && DOCKER_IMAGE_RE.test(envImage) ? envImage : "rcodex/sandbox-browser:latest",
        manifestUrl: envManifest && /^https:\/\//i.test(envManifest) ? envManifest : DEFAULT_SANDBOX_MANIFEST_URL,
        runtime: envRuntime && DOCKER_RUNTIME_RE.test(envRuntime) ? envRuntime : "auto",
        networkName: envNetwork && DOCKER_NETWORK_RE.test(envNetwork) ? envNetwork : "rcodex-sandbox-net",
        enforcePrivateNetBlock: this.env.COMPUTER_USE_DOCKER_ENFORCE_NET_GUARD !== "false",
        maxConcurrent,
        memoryMiB,
        cpus,
        idlePauseSec,
        idleStopSec,
        ...(envProxy ? { outboundProxyUrl: envProxy } : {}),
      },
      updatedAt: "",
    };
  }

  private async readPersistedRaw(): Promise<PersistedComputerUseSettings | undefined> {
    try {
      const raw = await readFile(this.filePath, "utf8");
      const parsed = JSON.parse(raw) as Partial<PersistedComputerUseSettings>;
      if (!parsed || typeof parsed !== "object") return undefined;
      const defaults = this.buildDefaults();
      const d = (parsed.docker && typeof parsed.docker === "object" ? parsed.docker : {}) as Partial<PersistedDockerSettings>;
      const provider: ComputerUseProviderKind =
        parsed.provider === "docker" || parsed.provider === "remote" || parsed.provider === "qemu-kvm"
          ? parsed.provider
          : defaults.provider;
      const maxConcurrent = typeof d.maxConcurrent === "number" && Number.isSafeInteger(d.maxConcurrent) && d.maxConcurrent >= 1 && d.maxConcurrent <= 6
        ? d.maxConcurrent
        : defaults.docker.maxConcurrent;
      const mode: DockerSandboxMode = d.mode === "isolated" || d.mode === "shared"
        ? d.mode
        : defaults.docker.mode;
      const memoryMiB = typeof d.memoryMiB === "number" && Number.isSafeInteger(d.memoryMiB) && d.memoryMiB >= 1024 && d.memoryMiB <= 8192
        ? d.memoryMiB
        : defaults.docker.memoryMiB;
      const cpus = typeof d.cpus === "number" && Number.isSafeInteger(d.cpus) && d.cpus >= 1 && d.cpus <= 8
        ? d.cpus
        : defaults.docker.cpus;
      const idlePauseSec = typeof d.idlePauseSec === "number" && Number.isSafeInteger(d.idlePauseSec) && d.idlePauseSec >= 60 && d.idlePauseSec <= 3600
        ? d.idlePauseSec
        : defaults.docker.idlePauseSec;
      const idleStopSec = typeof d.idleStopSec === "number" && Number.isSafeInteger(d.idleStopSec) && d.idleStopSec >= 300 && d.idleStopSec <= 86400 && d.idleStopSec >= idlePauseSec
        ? d.idleStopSec
        : Math.max(defaults.docker.idleStopSec, idlePauseSec);
      return {
        version: 1,
        enabled: parsed.enabled === true,
        provider,
        docker: {
          mode,
          image: typeof d.image === "string" && DOCKER_IMAGE_RE.test(d.image.trim()) ? d.image.trim() : defaults.docker.image,
          manifestUrl: typeof d.manifestUrl === "string" && /^https:\/\//i.test(d.manifestUrl.trim())
            ? d.manifestUrl.trim()
            : defaults.docker.manifestUrl,
          runtime: typeof d.runtime === "string" && DOCKER_RUNTIME_RE.test(d.runtime.trim())
            ? d.runtime.trim()
            : defaults.docker.runtime,
          networkName: typeof d.networkName === "string" && DOCKER_NETWORK_RE.test(d.networkName.trim())
            ? d.networkName.trim()
            : defaults.docker.networkName,
          enforcePrivateNetBlock: typeof d.enforcePrivateNetBlock === "boolean"
            ? d.enforcePrivateNetBlock
            : defaults.docker.enforcePrivateNetBlock,
          maxConcurrent,
          memoryMiB,
          cpus,
          idlePauseSec,
          idleStopSec,
          ...(typeof d.outboundProxyUrl === "string" && d.outboundProxyUrl.trim()
            ? { outboundProxyUrl: d.outboundProxyUrl.trim() }
            : {}),
        },
        updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : "",
      };
    } catch {
      return undefined;
    }
  }

  /** 读取当前生效设置（无文件时零 mkdir、零写盘）。 */
  async load(): Promise<EffectiveComputerUseSettings> {
    const defaults = this.buildDefaults();
    const persisted = await this.readPersistedRaw();
    const envEnabled = this.env.COMPUTER_USE_ENABLED?.trim().toLowerCase();

    // 显式 COMPUTER_USE_ENABLED=false 为运维硬策略锁
    if (envEnabled === "false") {
      return {
        ...(persisted ?? defaults),
        enabled: false,
        lockedByEnv: true,
      };
    }

    // 显式 COMPUTER_USE_ENABLED=true 且无 settings.json 时保持既有 .env 部署 100% 兼容
    if (envEnabled === "true" && !persisted) {
      return {
        ...defaults,
        enabled: true,
        lockedByEnv: defaults.provider !== "docker",
      };
    }

    const base = persisted ?? defaults;
    return {
      ...base,
      lockedByEnv: envEnabled === "true" && base.provider !== "docker",
    };
  }

  /** 原子保存更新后的设置（遵循环境变量锁与严格白名单校验）。 */
  async save(patch: ComputerUseSettingsPatch): Promise<EffectiveComputerUseSettings> {
    return this.runSerialized(async () => {
      const current = await this.load();
      if (current.lockedByEnv) {
        throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
      }

      const nextEnabled = typeof patch.enabled === "boolean" ? patch.enabled : current.enabled;
      const nextProvider: ComputerUseProviderKind = patch.provider !== undefined
        ? (() => {
            if (patch.provider === "docker" || patch.provider === "remote" || patch.provider === "qemu-kvm") {
              return patch.provider;
            }
            throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
          })()
        : current.provider;

      const dp = patch.docker ?? {};
      const nextMode: DockerSandboxMode = dp.mode !== undefined
        ? (() => {
            if (dp.mode === "shared" || dp.mode === "isolated") return dp.mode;
            throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
          })()
        : current.docker.mode;
      const nextImage = dp.image !== undefined
        ? (() => {
            const v = String(dp.image).trim();
            if (!DOCKER_IMAGE_RE.test(v) || v.includes("..")) throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
            return v;
          })()
        : current.docker.image;
      const nextManifestUrl = dp.manifestUrl !== undefined
        ? validateHttpsManifestUrl(String(dp.manifestUrl))
        : current.docker.manifestUrl;
      const nextRuntime = dp.runtime !== undefined
        ? (() => {
            const v = String(dp.runtime).trim();
            if (!DOCKER_RUNTIME_RE.test(v)) throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
            return v;
          })()
        : current.docker.runtime;
      const nextNetwork = dp.networkName !== undefined
        ? (() => {
            const v = String(dp.networkName).trim();
            if (!DOCKER_NETWORK_RE.test(v)) throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
            return v;
          })()
        : current.docker.networkName;
      const nextEnforceNet = typeof dp.enforcePrivateNetBlock === "boolean"
        ? dp.enforcePrivateNetBlock
        : current.docker.enforcePrivateNetBlock;
      const nextMaxConcurrent = dp.maxConcurrent !== undefined
        ? (() => {
            if (typeof dp.maxConcurrent !== "number" || !Number.isSafeInteger(dp.maxConcurrent) || dp.maxConcurrent < 1 || dp.maxConcurrent > 6) {
              throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
            }
            return dp.maxConcurrent;
          })()
        : current.docker.maxConcurrent;
      const nextMemoryMiB = dp.memoryMiB !== undefined
        ? (() => {
            if (typeof dp.memoryMiB !== "number" || !Number.isSafeInteger(dp.memoryMiB) || dp.memoryMiB < 1024 || dp.memoryMiB > 8192) {
              throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
            }
            return dp.memoryMiB;
          })()
        : current.docker.memoryMiB;
      const nextCpus = dp.cpus !== undefined
        ? (() => {
            if (typeof dp.cpus !== "number" || !Number.isSafeInteger(dp.cpus) || dp.cpus < 1 || dp.cpus > 8) {
              throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
            }
            return dp.cpus;
          })()
        : current.docker.cpus;
      const nextIdlePauseSec = dp.idlePauseSec !== undefined
        ? (() => {
            if (typeof dp.idlePauseSec !== "number" || !Number.isSafeInteger(dp.idlePauseSec) || dp.idlePauseSec < 60 || dp.idlePauseSec > 3600) {
              throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
            }
            return dp.idlePauseSec;
          })()
        : current.docker.idlePauseSec;
      const nextIdleStopSec = dp.idleStopSec !== undefined
        ? (() => {
            if (typeof dp.idleStopSec !== "number" || !Number.isSafeInteger(dp.idleStopSec) || dp.idleStopSec < 300 || dp.idleStopSec > 86400) {
              throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
            }
            return dp.idleStopSec;
          })()
        : current.docker.idleStopSec;
      if (nextIdleStopSec < nextIdlePauseSec) {
        throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
      }

      let nextProxy = current.docker.outboundProxyUrl;
      if (dp.outboundProxyUrl === null || dp.outboundProxyUrl === "") {
        nextProxy = undefined;
      } else if (typeof dp.outboundProxyUrl === "string") {
        nextProxy = validateOutboundProxy(dp.outboundProxyUrl);
      }

      const nextDoc: PersistedComputerUseSettings = {
        version: 1,
        enabled: nextEnabled,
        provider: nextProvider,
        docker: {
          mode: nextMode,
          image: nextImage,
          manifestUrl: nextManifestUrl,
          runtime: nextRuntime,
          networkName: nextNetwork,
          enforcePrivateNetBlock: nextEnforceNet,
          maxConcurrent: nextMaxConcurrent,
          memoryMiB: nextMemoryMiB,
          cpus: nextCpus,
          idlePauseSec: nextIdlePauseSec,
          idleStopSec: nextIdleStopSec,
          ...(nextProxy ? { outboundProxyUrl: nextProxy } : {}),
        },
        updatedAt: new Date().toISOString(),
      };

      const dir = path.dirname(this.filePath);
      await mkdir(dir, { recursive: true, mode: 0o700 });
      const tmp = `${this.filePath}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
      await writeFile(tmp, JSON.stringify(nextDoc, null, 2), { mode: 0o600 });
      await rename(tmp, this.filePath);
      await chmod(this.filePath, 0o600).catch(() => undefined);

      return { ...nextDoc, lockedByEnv: false };
    });
  }

  /** 将生效设置转为标准 ComputerUseConfig，供 ComputerUseBackend 热启停消费。 */
  toComputerUseConfig(settings: EffectiveComputerUseSettings): ComputerUseConfig {
    if (!settings.enabled) {
      return { enabled: false, provider: settings.provider, limits: vmLimits({}, settings.provider, settings.docker.mode) };
    }
    const effectiveMemoryMiB = settings.docker.mode === "isolated"
      ? Math.min(settings.docker.memoryMiB, DOCKER_HARD_VM_LIMITS.memoryMiB)
      : settings.docker.memoryMiB;
    const effectiveCpus = settings.docker.mode === "isolated"
      ? Math.min(settings.docker.cpus, DOCKER_HARD_VM_LIMITS.cpus)
      : settings.docker.cpus;
    const mergedEnv: NodeJS.ProcessEnv = {
      ...this.env,
      COMPUTER_USE_ENABLED: "true",
      COMPUTER_USE_PROVIDER: settings.provider,
      COMPUTER_USE_DOCKER_MODE: settings.docker.mode,
      COMPUTER_USE_DOCKER_IMAGE: settings.docker.image,
      COMPUTER_USE_DOCKER_MANIFEST_URL: settings.docker.manifestUrl,
      COMPUTER_USE_DOCKER_RUNTIME: settings.docker.runtime,
      COMPUTER_USE_DOCKER_NETWORK: settings.docker.networkName,
      COMPUTER_USE_DOCKER_ENFORCE_NET_GUARD: settings.docker.enforcePrivateNetBlock ? "true" : "false",
      COMPUTER_USE_MAX_CONCURRENT: String(settings.docker.maxConcurrent),
      COMPUTER_USE_MEMORY_MIB: String(effectiveMemoryMiB),
      COMPUTER_USE_CPUS: String(effectiveCpus),
      COMPUTER_USE_DOCKER_IDLE_PAUSE_SEC: String(settings.docker.idlePauseSec),
      COMPUTER_USE_DOCKER_IDLE_STOP_SEC: String(settings.docker.idleStopSec),
      ...(settings.docker.outboundProxyUrl
        ? { COMPUTER_USE_DOCKER_OUTBOUND_PROXY: settings.docker.outboundProxyUrl }
        : { COMPUTER_USE_DOCKER_OUTBOUND_PROXY: "" }),
    };
    return readComputerUseConfig(mergedEnv, this.dataDir);
  }
}

export type ComputerUseBackendKind = VmBackend;
