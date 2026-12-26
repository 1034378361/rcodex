import { GatewayApiError } from "./gateway-api.ts"
import type { RuntimeStatusInfo } from "./platform-api.ts"

export type CliDiscoveryReadiness =
  | "ready_managed"
  | "ready_local"
  | "needs_sdk"
  | "not_found"

export type CliDetectedSource = "env" | "managed" | "bundled" | "system" | "none"

export type RuntimeInstallJobPhase = "idle" | "installing" | "succeeded" | "failed"

export interface RuntimeInstallJobStatus {
  phase: RuntimeInstallJobPhase
  startedAt?: string
  finishedAt?: string
  errorCode?: string
  errorMessage?: string
}

export interface RescanNewlyProvisionedItem {
  runtimeId: string
  providerId: string
  displayName: string
}

export interface RescanRuntimesResponse {
  ok: boolean
  scannedAt: string
  durationMs: number
  runtimes: RuntimeStatusInfo[]
  newlyProvisioned: RescanNewlyProvisionedItem[]
}

export interface ProvisionRuntimeResponse {
  ok: boolean
  created: boolean
  provider?: {
    id: string
    displayName: string
  }
  runtime?: RuntimeStatusInfo
}

export const CLAUDE_POLL_INTERVAL_MS = 1500

export function resolveRuntimeReadiness(rt: RuntimeStatusInfo): CliDiscoveryReadiness {
  if (
    rt.readiness === "ready_managed" ||
    rt.readiness === "ready_local" ||
    rt.readiness === "needs_sdk" ||
    rt.readiness === "not_found"
  ) {
    return rt.readiness
  }
  if (rt.installed) {
    const src = rt.detectedCliSource || rt.source
    if (src === "managed" || src === "bundled") return "ready_managed"
    return "ready_local"
  }
  return "not_found"
}

export function isRuntimeInstalling(rt: RuntimeStatusInfo): boolean {
  return Boolean(rt.installing || rt.installJob?.phase === "installing")
}

export function isRuntimeReady(rt: RuntimeStatusInfo): boolean {
  const readiness = resolveRuntimeReadiness(rt)
  return readiness === "ready_managed" || readiness === "ready_local"
}

export function resolveRuntimeSourceDisplay(rt: RuntimeStatusInfo): string {
  const readiness = resolveRuntimeReadiness(rt)
  if (readiness === "not_found") return ""
  const src = rt.detectedCliSource || rt.source || ""
  if (src === "managed") return "托管组件"
  if (src === "bundled") return "内置组件"
  if (src === "system") return "本机已安装"
  if (src === "env") return "自定义路径"
  return readiness === "ready_managed" ? "托管组件" : "本机已安装"
}

export function resolveRuntimeStatusDisplay(rt: RuntimeStatusInfo): {
  tone: "success" | "warning" | "info" | "muted"
  label: string
  installing: boolean
} {
  if (isRuntimeInstalling(rt)) {
    return { tone: "info", label: "补齐中…", installing: true }
  }
  const readiness = resolveRuntimeReadiness(rt)
  if (readiness === "ready_managed" || readiness === "ready_local") {
    return { tone: "success", label: "已就绪", installing: false }
  }
  if (readiness === "needs_sdk") {
    return { tone: "warning", label: "待补齐运行组件", installing: false }
  }
  return { tone: "muted", label: "未发现", installing: false }
}

/** 提取可展示与复制的本机命中路径（排除无路径含义的裸命令名）。 */
export function resolveRuntimePathDisplay(rt: RuntimeStatusInfo): string {
  const candidate = (rt.detectedCliPath || rt.displayCommand || "").trim()
  if (!candidate) return ""
  if (!/[\\/]/.test(candidate)) return ""
  return candidate
}

/** 仅当 Claude Code 处于待补齐态、未在补齐中且未被当前会话收起时展示主画布轻提示条。 */
export function shouldShowClaudeSetupBanner(
  runtimes: ReadonlyArray<RuntimeStatusInfo>,
  dismissed: boolean
): boolean {
  if (dismissed) return false
  const claude = runtimes.find((rt) => rt.id === "claude-code")
  if (!claude) return false
  if (isRuntimeInstalling(claude)) return false
  return resolveRuntimeReadiness(claude) === "needs_sdk"
}

export function summarizeRuntimeCounts(runtimes: ReadonlyArray<RuntimeStatusInfo>) {
  let readyCount = 0
  let needsSdkCount = 0
  let installingCount = 0
  for (const rt of runtimes) {
    if (isRuntimeInstalling(rt)) {
      installingCount += 1
      continue
    }
    const readiness = resolveRuntimeReadiness(rt)
    if (readiness === "ready_managed" || readiness === "ready_local") {
      readyCount += 1
    } else if (readiness === "needs_sdk") {
      needsSdkCount += 1
    }
  }
  const claude = runtimes.find((rt) => rt.id === "claude-code")
  return {
    readyCount,
    totalCount: runtimes.length,
    needsSdkCount,
    installingCount,
    anyInstalling: installingCount > 0,
    claudeNeedsSdk: Boolean(
      claude && !isRuntimeInstalling(claude) && resolveRuntimeReadiness(claude) === "needs_sdk"
    ),
    allNotFound: runtimes.length > 0 && readyCount === 0 && needsSdkCount === 0 && installingCount === 0,
  }
}

export function formatRescanToastMessage(resp: {
  newlyProvisioned?: ReadonlyArray<{ displayName?: string; runtimeId?: string }>
}): string {
  const added = (resp.newlyProvisioned || [])
    .map((item) => (item.displayName || item.runtimeId || "").trim())
    .filter(Boolean)
  if (added.length > 0) {
    return `已发现并接入：${added.join("、")}`
  }
  return "扫描完成，未发现新变化"
}

/** 脱敏运行时安装/补齐/接入报错，严禁向界面泄漏内部错误码或研发包名。 */
export function formatRuntimeActionError(
  error: unknown,
  fallback = "网络连接失败，暂无法下载运行组件"
): string {
  const code =
    error instanceof GatewayApiError && error.code
      ? error.code.trim()
      : String((error as { code?: unknown } | null | undefined)?.code || "")

  if (code === "runtime_not_ready") {
    return "当前运行环境尚未就绪，请先补齐运行组件"
  }
  if (error instanceof TypeError) {
    return "网络连接失败，暂无法下载运行组件"
  }
  const raw = error instanceof Error ? error.message.trim() : ""
  if (!raw) return fallback
  if (/@anthropic-ai\/|claude-agent-sdk|launchd|systemd|ECONNREFUSED|ETIMEDOUT|ENOTFOUND/i.test(raw)) {
    return "网络连接失败，暂无法下载运行组件"
  }
  return raw
}
