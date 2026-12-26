import { GatewayApiError } from "./gateway-api.ts"

export type FileAccessEntryType = "file" | "directory"

export interface SuggestedDirectoryPrompt {
  root: string
  fileName: string
  entryType: FileAccessEntryType
}

export interface FileAccessToastPayload {
  title: string
  description: string
  type: "info" | "warning" | "error"
}

export interface PendingLocalFilesTarget {
  rootPath: string
  relativePath: string
  displayName?: string
  returnHash?: string
  returnLabel?: string
  nonce: number
}

export type ResolvedDirectoryRoute =
  | {
      route: "entity-sheet"
      scope?: string
      relativePath: string
      displayName: string
    }
  | {
      route: "local-files"
      rootPath: string
      relativePath: string
      displayName: string
    }

const EXTERNAL_ROOT_NOT_ALLOWED_CODES = new Set([
  "botgroup_external_root_not_allowed",
  "taskbot_external_root_not_allowed",
  "session_external_root_not_allowed",
])

const IS_DIRECTORY_CODES = new Set([
  "botgroup_file_is_directory",
  "taskbot_file_is_directory",
  "session_file_is_directory",
  "file_is_directory",
])

const NOT_FOUND_CODES = new Set([
  "botgroup_file_not_found",
  "taskbot_file_not_found",
  "session_file_not_found",
  "document_not_found",
])

const SENSITIVE_FORBIDDEN_CODES = new Set([
  "botgroup_sensitive_path_forbidden",
  "taskbot_sensitive_path_forbidden",
  "session_sensitive_path_forbidden",
  "workspace_not_allowed",
  "filesystem_root_protected",
])

const SYMLINK_NOT_ALLOWED_CODES = new Set([
  "botgroup_symlink_not_allowed",
  "taskbot_file_symlink_not_allowed",
  "session_symlink_not_allowed",
])

function extractErrorCode(error: unknown): string {
  if (error instanceof GatewayApiError && error.code) {
    return error.code.trim()
  }
  const code = (error as { code?: unknown; error?: unknown } | null | undefined)?.code ??
    (error as { error?: unknown } | null | undefined)?.error
  return typeof code === "string" ? code.trim() : ""
}

function extractErrorStatus(error: unknown): number | undefined {
  if (error instanceof GatewayApiError) return error.status
  const status = (error as { status?: unknown; statusCode?: unknown } | null | undefined)?.status ??
    (error as { statusCode?: unknown } | null | undefined)?.statusCode
  return typeof status === "number" ? status : undefined
}

/**
 * 统一从三端 403 *_external_root_not_allowed 响应中提取服务端建议授权目录。
 * 严格拒绝根目录、相对路径及控制字符，绝不从消息文本反推权限。
 */
export function extractSuggestedDirectory(error: unknown): SuggestedDirectoryPrompt | null {
  const status = extractErrorStatus(error)
  const code = extractErrorCode(error)
  if (status !== 403 || !EXTERNAL_ROOT_NOT_ALLOWED_CODES.has(code)) {
    return null
  }
  const details =
    error instanceof GatewayApiError
      ? error.details
      : (error as { details?: Record<string, unknown> } | null | undefined)?.details
  const root = details?.suggestedRoot
  if (
    typeof root !== "string" ||
    !root.trim() ||
    !/^(?:\/|[a-z]:[/\\]|\\\\)/i.test(root) ||
    /^(?:[a-z]:)?[/\\]*$/i.test(root.trim()) ||
    /[\r\n\0]/.test(root)
  ) {
    return null
  }
  const rawName = details?.fileName
  const entryType: FileAccessEntryType =
    details?.entryType === "directory" ? "directory" : "file"
  return {
    root: root.trim(),
    fileName: typeof rawName === "string" ? rawName.trim() : "",
    entryType,
  }
}

/**
 * 将三端文件/目录解析与读取错误映射为 6 类面向用户的人话 Toast，
 * 严禁暴露 HTTP 状态码、下划线错误码或研发术语。
 */
export function formatFileAccessErrorToast(
  error: unknown,
  displayName?: string
): FileAccessToastPayload {
  const name = (displayName || "").trim() || "该目标"
  const code = extractErrorCode(error)
  const status = extractErrorStatus(error)

  if (IS_DIRECTORY_CODES.has(code)) {
    return {
      title: `「${name}」是文件夹`,
      description: "请在目录列表中打开查看",
      type: "info",
    }
  }
  if (NOT_FOUND_CODES.has(code) || status === 404) {
    return {
      title: `找不到「${name}」`,
      description: "该文件或文件夹可能已移动或删除",
      type: "warning",
    }
  }
  if (EXTERNAL_ROOT_NOT_ALLOWED_CODES.has(code)) {
    return {
      title: `无法打开「${name}」`,
      description: "所在目录尚未授权访问",
      type: "warning",
    }
  }
  if (SENSITIVE_FORBIDDEN_CODES.has(code)) {
    return {
      title: `无法打开「${name}」`,
      description: "受安全策略保护，此类敏感路径不支持访问",
      type: "error",
    }
  }
  if (SYMLINK_NOT_ALLOWED_CODES.has(code)) {
    return {
      title: `无法打开「${name}」`,
      description: "暂不支持通过符号链接访问该目标",
      type: "warning",
    }
  }
  if (code === "botgroup_external_not_referenced") {
    return {
      title: `无法打开「${name}」`,
      description: "当前群聊消息中没有关联该路径的记录",
      type: "warning",
    }
  }
  if (status === 401 || code === "unauthorized") {
    return {
      title: `打开「${name}」失败`,
      description: "登录状态已失效，请重新登录",
      type: "error",
    }
  }

  const rawMsg = error instanceof Error ? error.message : ""
  if (
    error instanceof TypeError ||
    /failed to fetch|networkerror|network request failed|load failed/i.test(rawMsg)
  ) {
    return {
      title: `打开「${name}」失败`,
      description: "网络连接异常，请稍后重试",
      type: "error",
    }
  }

  return {
    title: `打开「${name}」失败`,
    description: "请稍后重试",
    type: "error",
  }
}

/**
 * 判断解析结果是否为目录，并按归属分流到「当前实体右侧抽屉」或「#files 本地文件视图」。
 */
export function classifyResolvedDirectoryTarget(resolved: {
  entryType?: FileAccessEntryType
  scope?: string
  accessMode?: string
  rootPath?: string
  relativePath?: string
  displayName?: string
} | null | undefined): ResolvedDirectoryRoute | null {
  if (!resolved || resolved.entryType !== "directory") return null
  const relativePath = (resolved.relativePath || "").replace(/^\/+|\/+$/g, "")
  const displayName = (resolved.displayName || "").trim() || relativePath.split("/").pop() || ""
  const rootPath = typeof resolved.rootPath === "string" ? resolved.rootPath.trim() : ""
  const isExternal =
    Boolean(rootPath) ||
    resolved.accessMode === "referenced-readonly" ||
    resolved.scope === "external"

  if (isExternal && rootPath) {
    return {
      route: "local-files",
      rootPath,
      relativePath,
      displayName,
    }
  }

  return {
    route: "entity-sheet",
    scope: resolved.scope,
    relativePath,
    displayName,
  }
}

/**
 * 构建目录逐级展开路径链（含目标目录本身，由浅到深）：
 * 如 "src/components/ui" -> ["src", "src/components", "src/components/ui"]。
 */
export function buildDirectoryExpandChain(relativePath: string): string[] {
  const cleaned = relativePath.trim().replace(/^\/+|\/+$/g, "")
  if (!cleaned) return []
  const parts = cleaned.split("/").filter(Boolean)
  const chain: string[] = []
  for (let i = 0; i < parts.length; i += 1) {
    chain.push(parts.slice(0, i + 1).join("/"))
  }
  return chain
}

/** 从完整目录路径中取尾段名称，用于判断授权弹窗是否应省略重复副标。 */
export function pathTailName(rawPath: string): string {
  const cleaned = rawPath.trim().replace(/[\\/]+$/, "")
  const parts = cleaned.split(/[/\\]/).filter(Boolean)
  return parts[parts.length - 1] || ""
}

type LocalFilesTargetListener = (target: PendingLocalFilesTarget) => void
let pendingLocalFilesTarget: PendingLocalFilesTarget | null = null
let targetNonce = 0
const targetListeners = new Set<LocalFilesTargetListener>()

/** 从任意对话视图发起跳转至 #files 并定位高亮指定外部目录。 */
export function requestNavigateToLocalFiles(
  target: Omit<PendingLocalFilesTarget, "nonce">
): PendingLocalFilesTarget {
  targetNonce += 1
  const entry: PendingLocalFilesTarget = { ...target, nonce: targetNonce }
  pendingLocalFilesTarget = entry
  for (const listener of targetListeners) {
    listener(entry)
  }
  return entry
}

export function peekPendingLocalFilesTarget(): PendingLocalFilesTarget | null {
  return pendingLocalFilesTarget
}

export function clearPendingLocalFilesTarget(nonce?: number): void {
  if (nonce === undefined || pendingLocalFilesTarget?.nonce === nonce) {
    pendingLocalFilesTarget = null
  }
}

export function subscribeLocalFilesNavigation(
  listener: LocalFilesTargetListener
): () => void {
  targetListeners.add(listener)
  return () => {
    targetListeners.delete(listener)
  }
}
