/**
 * PRD-33 隔离浏览器沙箱纯函数辅助模块（零 React / 路径别名依赖，可供 Node 单测直接导入）。
 */

export const DEFAULT_SANDBOX_IMAGE = "rcodex/sandbox-browser:latest"
export const DEFAULT_SANDBOX_MANIFEST_URL = "https://dl.rcodex.org/sandbox/manifest.json"
export const SANDBOX_NET_INIT_COMMAND = "bash scripts/setup-docker-sandbox-net.sh"
export const SANDBOX_DOCKER_START_COMMAND = "sudo systemctl start docker"

export type DockerSandboxMode = "shared" | "isolated"
export const DEFAULT_SANDBOX_MODE: DockerSandboxMode = "shared"
export const DEFAULT_SANDBOX_MEMORY_MIB = 4096
export const DEFAULT_SANDBOX_CPUS = 4
export const DEFAULT_SANDBOX_IDLE_PAUSE_MIN = 5
export const DEFAULT_SANDBOX_IDLE_STOP_MIN = 60

export type ImagePullPhase =
  | "idle"
  | "fetching_manifest"
  | "downloading"
  | "verifying"
  | "loading"
  | "ready"
  | "cancelled"
  | "failed"

export interface ImagePullSnapshot {
  phase: ImagePullPhase
  jobId?: string
  imageTag?: string
  downloadedBytes: number
  totalBytes: number
  percent: number
  speedBytesPerSec: number
  etaSeconds?: number
  startedAt?: string
  finishedAt?: string
  errorCode?: string
  errorMessage?: string
}

export interface SandboxStatusCheckItem {
  ok: boolean
  reason?: string
  detail?: string
}

export interface SandboxStatusView {
  enabled: boolean
  lockedByEnv: boolean
  provider: string
  ready: boolean
  activeSessionCount: number
  isolationLevel?: string
  checks: {
    dockerDaemon: SandboxStatusCheckItem
    network: SandboxStatusCheckItem
    image: SandboxStatusCheckItem
    guestBundle: SandboxStatusCheckItem
  }
  pull: ImagePullSnapshot
}

export interface PersistedDockerSettings {
  mode?: DockerSandboxMode
  image: string
  manifestUrl: string
  runtime: string
  networkName: string
  enforcePrivateNetBlock: boolean
  maxConcurrent: number
  memoryMiB?: number
  cpus?: number
  idlePauseSec?: number
  idleStopSec?: number
  outboundProxyUrl?: string
}

export interface ComputerUseSettingsView {
  version: 1
  enabled: boolean
  lockedByEnv: boolean
  provider: string
  docker: PersistedDockerSettings
  updatedAt: string
}

const ACTIVE_PULL_PHASES = new Set<ImagePullPhase>([
  "fetching_manifest",
  "downloading",
  "verifying",
  "loading",
])

export function isActivePullPhase(phase?: ImagePullPhase | null): boolean {
  return Boolean(phase && ACTIVE_PULL_PHASES.has(phase))
}

/** 校验自定义镜像包清单地址：留空表示恢复默认，填写时仅允许 https:// 协议。 */
export function validateSandboxManifestUrl(
  raw: string
): { ok: true; value: string } | { ok: false; message: string } {
  const trimmed = raw.trim()
  if (!trimmed) {
    return { ok: true, value: DEFAULT_SANDBOX_MANIFEST_URL }
  }
  if (!/^https:\/\//i.test(trimmed) || /[\s\r\n\0]/.test(trimmed)) {
    return { ok: false, message: "下载地址仅支持 https:// 开头" }
  }
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== "https:" || !parsed.hostname) {
      return { ok: false, message: "下载地址仅支持 https:// 开头" }
    }
    return { ok: true, value: trimmed }
  } catch {
    return { ok: false, message: "下载地址仅支持 https:// 开头" }
  }
}

export function formatSandboxBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB"
  const gb = 1024 * 1024 * 1024
  const mb = 1024 * 1024
  if (bytes >= gb) return `${(bytes / gb).toFixed(2)} GB`
  return `${(bytes / mb).toFixed(1)} MB`
}

export function formatSandboxSpeed(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return ""
  const mb = 1024 * 1024
  if (bytesPerSec >= mb) return `${(bytesPerSec / mb).toFixed(1)} MB/s`
  return `${Math.max(1, Math.round(bytesPerSec / 1024))} KB/s`
}

const ERROR_CODE_COPY: Record<string, string> = {
  COMPUTER_USE_BUSY: "当前仍有浏览器沙箱任务运行中，请先停止任务后再操作",
  SANDBOX_IMAGE_DISK_FULL: "本机可用空间不足（至少需要 2.5 GB 临时空间）",
  SANDBOX_IMAGE_SHA256_MISMATCH: "镜像包校验未通过，已自动清理临时文件",
  SANDBOX_IMAGE_STALL_TIMEOUT: "下载长时间无响应，请检查网络连接后重试",
  SANDBOX_IMAGE_NETWORK_ERROR: "下载中断，请检查网络连接后重试",
  SANDBOX_IMAGE_MANIFEST_INVALID: "镜像包清单格式无效，请检查下载地址后重试",
  SANDBOX_IMAGE_LOAD_FAILED: "镜像导入本机环境失败，请确认容器服务运行正常后重试",
  SANDBOX_IMAGE_BUSY: "当前有浏览器沙箱任务运行中，请先停止任务后再清理镜像",
  SANDBOX_IMAGE_URL_FORBIDDEN: "下载地址不受支持，仅允许使用公开可访问的 https:// 地址",
}

/** 将后端错误或网络异常清洗为纯中文人话，屏蔽底层状态码与技术术语。 */
export function sanitizeSandboxErrorMessage(err: unknown, fallback: string): string {
  if (err && typeof err === "object") {
    const rec = err as {
      code?: unknown
      error?: unknown
      message?: unknown
    }
    const code = typeof rec.code === "string" ? rec.code : typeof rec.error === "string" ? rec.error : ""
    if (code && ERROR_CODE_COPY[code]) {
      return ERROR_CODE_COPY[code]!
    }
    if (typeof rec.message === "string" && rec.message.trim()) {
      const msg = rec.message.trim()
      if (
        !/HTTP\s+\d{3}|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|socket|daemon|iptables|sha-?256|ssrf|bucket/i.test(
          msg
        ) &&
        msg.length <= 80
      ) {
        return msg
      }
    }
  }
  return fallback
}

export function resolveSandboxMode(
  docker?: Partial<PersistedDockerSettings> | null
): DockerSandboxMode {
  return docker?.mode === "isolated" ? "isolated" : "shared"
}

export interface SandboxResourceDraft {
  memoryMiB: string
  cpus: string
  idlePauseMin: string
  idleStopMin: string
}

export interface SandboxResourceErrors {
  memoryMiB?: string
  cpus?: string
  idlePauseMin?: string
  idleStopMin?: string
}

export interface ValidatedSandboxResourceValues {
  memoryMiB: number
  cpus: number
  idlePauseSec?: number
  idleStopSec?: number
}

function parseStrictInt(raw: string): number | null {
  const trimmed = raw.trim()
  if (!/^-?\d+$/.test(trimmed)) return null
  const num = Number(trimmed)
  return Number.isSafeInteger(num) ? num : null
}

/** 校验弹性资源与休眠表单（内存 1024-8192 MB、CPU 1-8 核、共享模式空闲暂停 1-60 分钟 / 停止 5-1440 分钟且停止 >= 暂停）。 */
export function validateSandboxResourceDraft(
  draft: SandboxResourceDraft,
  mode: DockerSandboxMode
):
  | { ok: true; values: ValidatedSandboxResourceValues; errors: SandboxResourceErrors }
  | { ok: false; errors: SandboxResourceErrors } {
  const errors: SandboxResourceErrors = {}
  const memoryMiB = parseStrictInt(draft.memoryMiB)
  if (memoryMiB === null || memoryMiB < 1024 || memoryMiB > 8192) {
    errors.memoryMiB = "请输入 1024 至 8192 之间的整数"
  }
  const cpus = parseStrictInt(draft.cpus)
  if (cpus === null || cpus < 1 || cpus > 8) {
    errors.cpus = "请输入 1 至 8 之间的整数"
  }

  let idlePauseSec: number | undefined
  let idleStopSec: number | undefined
  if (mode === "shared") {
    const pauseMin = parseStrictInt(draft.idlePauseMin)
    if (pauseMin === null || pauseMin < 1 || pauseMin > 60) {
      errors.idlePauseMin = "请输入 1 至 60 之间的分钟数"
    }
    const stopMin = parseStrictInt(draft.idleStopMin)
    if (stopMin === null || stopMin < 5 || stopMin > 1440) {
      errors.idleStopMin = "请输入 5 至 1440 之间的分钟数"
    }
    if (
      pauseMin !== null &&
      stopMin !== null &&
      !errors.idlePauseMin &&
      !errors.idleStopMin
    ) {
      if (stopMin < pauseMin) {
        errors.idleStopMin = "自动停止时长不能短于自动暂停时长"
      } else {
        idlePauseSec = pauseMin * 60
        idleStopSec = stopMin * 60
      }
    }
  }

  if (Object.keys(errors).length > 0 || memoryMiB === null || cpus === null) {
    return { ok: false, errors }
  }
  return {
    ok: true,
    errors,
    values: {
      memoryMiB,
      cpus,
      ...(mode === "shared" ? { idlePauseSec, idleStopSec } : {}),
    },
  }
}

export function extractBusyActiveSessionCount(err: unknown): number | null {
  if (!err || typeof err !== "object") return null
  const rec = err as {
    status?: unknown
    code?: unknown
    details?: Record<string, unknown>
  }
  if (rec.status === 409 || rec.code === "COMPUTER_USE_BUSY") {
    const count = rec.details?.activeSessionCount
    if (typeof count === "number" && Number.isFinite(count) && count > 0) {
      return Math.trunc(count)
    }
    return 1
  }
  return null
}
