import { GatewayApiError } from "./gateway-api.ts"
import { SENSITIVE_ACCESS_MESSAGE, isSensitiveLocalFileError } from "./local-files.ts"

export const MAX_FOLDER_DISPLAY_LABEL_LENGTH = 64

export interface FilesystemPlaceItem {
  id: string
  label: string
  path: string
  section: "common" | "storage"
  icon: "home" | "desktop" | "documents" | "downloads" | "drive"
}

export interface HostDirectoryEntryLike {
  name: string
  path: string
  type?: "file" | "directory"
}

export function normalizeComparePath(rawPath: string): string {
  const trimmed = rawPath.trim()
  if (!trimmed) return ""
  if (/^[a-zA-Z]:[/\\]*$/.test(trimmed)) {
    return `${trimmed[0]!.toUpperCase()}:\\`
  }
  if (/^[/\\]+$/.test(trimmed)) return "/"
  return trimmed.replace(/[/\\]+$/, "")
}

/** 推导当前浏览目录的默认友好显示名称（优先匹配常用位置中文名，其次取目录基名）。 */
export function deriveDefaultFolderLabel(
  currentPath: string,
  places: ReadonlyArray<Pick<FilesystemPlaceItem, "path" | "label">>
): string {
  const normCurrent = normalizeComparePath(currentPath)
  if (!normCurrent) return ""
  const matched = places.find((place) => normalizeComparePath(place.path) === normCurrent)
  if (matched?.label?.trim()) return matched.label.trim()
  if (normCurrent === "/") return "/"
  if (/^[a-zA-Z]:\\$/.test(normCurrent)) return normCurrent.slice(0, 2)
  const parts = normCurrent.split(/[/\\]/).filter(Boolean)
  return parts[parts.length - 1] || normCurrent
}

/**
 * 切换目录时决定吸底「显示名称」的值：
 * - 用户手改且保留非空内容时尊重手改锁定；
 * - 未手改或已清空时自动联动同步为新目录默认名。
 */
export function resolveDisplayLabelOnNavigate(params: {
  nextPath: string
  places: ReadonlyArray<Pick<FilesystemPlaceItem, "path" | "label">>
  userEdited: boolean
  currentLabel: string
}): { label: string; userEdited: boolean } {
  const { nextPath, places, userEdited, currentLabel } = params
  if (userEdited && currentLabel.trim()) {
    return { label: currentLabel, userEdited: true }
  }
  return {
    label: deriveDefaultFolderLabel(nextPath, places).slice(0, MAX_FOLDER_DISPLAY_LABEL_LENGTH),
    userEdited: false,
  }
}

export function filterHostDirectories<T extends HostDirectoryEntryLike>(
  entries: ReadonlyArray<T>,
  query: string
): T[] {
  const dirs = entries.filter((entry) => !entry.type || entry.type === "directory")
  const q = query.trim().toLowerCase()
  if (!q) return dirs
  return dirs.filter((entry) => entry.name.toLowerCase().includes(q))
}

export function isRootFilesystemPath(
  rawPath: string,
  parentPath?: string | null
): boolean {
  if (parentPath === null) return true
  const norm = normalizeComparePath(rawPath)
  if (!norm || norm === "/") return true
  return /^[a-zA-Z]:\\$/.test(norm)
}

export function formatFinderBrowseError(error: unknown): {
  sensitive: boolean
  message: string
} {
  const code =
    error instanceof GatewayApiError && error.code
      ? error.code.trim()
      : String((error as { code?: unknown; error?: unknown } | null | undefined)?.code ??
          (error as { error?: unknown } | null | undefined)?.error ?? "")
  const status = error instanceof GatewayApiError ? error.status : undefined

  if (
    isSensitiveLocalFileError(error) ||
    code === "filesystem_path_sensitive" ||
    code === "filesystem_root_sensitive" ||
    status === 403
  ) {
    return { sensitive: true, message: SENSITIVE_ACCESS_MESSAGE }
  }
  if (
    status === 404 ||
    code === "document_not_found" ||
    /ENOENT|not found|不存在/i.test(error instanceof Error ? error.message : "")
  ) {
    return { sensitive: false, message: "找不到该文件夹，请检查路径是否正确" }
  }
  if (code === "filesystem_root_label_invalid") {
    return { sensitive: false, message: "显示名称不能超过 64 个字符" }
  }
  return { sensitive: false, message: "无法读取该文件夹，请稍后重试" }
}

export function formatAddFolderButtonLabel(displayName: string, maxChars = 18): string {
  const clean = displayName.trim()
  if (!clean) return "添加文件夹"
  const chars = Array.from(clean)
  const truncated = chars.length > maxChars ? `${chars.slice(0, maxChars).join("")}…` : clean
  return `添加「${truncated}」`
}
