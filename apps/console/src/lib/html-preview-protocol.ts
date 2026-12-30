/**
 * 群设计稿多文件 HTML 预览共同契约 v1 常量、路径归一与错误分类纯函数。
 * 严禁将预览票据写入 URL、日志、DOM 或持久存储。
 */

export const HTML_PREVIEW_TOKEN_HEADER = "X-RCodex-Preview-Token"
export const HTML_PREVIEW_MAX_ENTRY_BYTES = 5 * 1024 * 1024
export const HTML_PREVIEW_MAX_ASSET_BYTES = 8 * 1024 * 1024
export const HTML_PREVIEW_MAX_TOTAL_BYTES = 32 * 1024 * 1024
export const HTML_PREVIEW_MAX_ASSETS = 128
export const HTML_PREVIEW_CONCURRENCY = 4

export const HTML_PREVIEW_ALLOWED_MIMES = new Set<string>([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/avif",
  "image/svg+xml",
  "text/css",
  "text/javascript",
  "font/woff",
  "font/woff2",
])

export type BotGroupHtmlPreviewScope = "workspace" | "deliverables"

export interface BotGroupHtmlPreviewTarget {
  groupId: string
  scope: BotGroupHtmlPreviewScope
  path: string
}

export interface HtmlPreviewAssetItem {
  id: string
  path: string
  mime: string
  size: number
}

export interface HtmlPreviewManifestResponse {
  html: string
  previewToken: string
  expiresAt: string
  assets: HtmlPreviewAssetItem[]
  partial: boolean
}

export interface HtmlPreviewLoadedAsset {
  id: string
  path: string
  mime: string
  size: number
  bytes: Uint8Array
}

export interface HtmlPreviewBundle {
  html: string
  assets: HtmlPreviewLoadedAsset[]
  partial: boolean
  expiresAt: string
}

const ASSET_ID_RE = /^[A-Za-z0-9_-]{1,128}$/

export function isAllowedHtmlPreviewScope(
  scope: string | undefined | null
): scope is BotGroupHtmlPreviewScope {
  return scope === "workspace" || scope === "deliverables"
}

export function isValidAssetId(id: string): boolean {
  return ASSET_ID_RE.test(id)
}

export function normalizePreviewMime(raw: string | undefined | null): string {
  const base = (raw || "").split(";")[0]?.trim().toLowerCase() ?? ""
  if (base === "application/javascript" || base === "application/x-javascript") {
    return "text/javascript"
  }
  return base
}

export function isAllowedPreviewMime(mime: string): boolean {
  return HTML_PREVIEW_ALLOWED_MIMES.has(normalizePreviewMime(mime))
}

/**
 * 将 HTML/CSS/JS 中的相对资源引用归一为相对入口 HTML 父目录的 POSIX 路径；
 * 拒绝协议 URL、协议相对 URL、绝对路径、越界 `..` 与空路径。
 */
export function normalizeRelativeAssetPath(raw: string): string | null {
  let value = (raw || "").trim()
  if (!value) return null
  if (value.startsWith("//") || value.startsWith("/") || value.startsWith("\\")) {
    return null
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(value)) {
    return null
  }
  value = value.split("#")[0] ?? ""
  value = value.split("?")[0] ?? ""
  if (!value) return null
  try {
    value = decodeURIComponent(value)
  } catch {
    return null
  }
  value = value.replaceAll("\\", "/")
  if (value.startsWith("/") || /^[a-zA-Z]:/.test(value)) return null
  const out: string[] = []
  for (const part of value.split("/")) {
    if (!part || part === ".") continue
    if (part === "..") {
      if (out.length === 0) return null
      out.pop()
      continue
    }
    if (part.includes("\0")) return null
    out.push(part)
  }
  if (out.length === 0) return null
  return out.join("/")
}

export function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length
}

/** 仅允许对旧网关（路由缺失/未实现）或增强预算超限（413）回退单文件预览；严禁绕过 401/403。 */
export function shouldFallbackToSingleFile(status?: number): boolean {
  return status === 404 || status === 405 || status === 501 || status === 413
}

/** 409（入口版本变化）与 410（票据失效）允许整会话最多重建一次。 */
export function shouldRetryPreviewSession(status?: number): boolean {
  return status === 409 || status === 410
}
