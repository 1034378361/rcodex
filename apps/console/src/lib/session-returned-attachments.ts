/**
 * PATROL-80：普通会话与智能体单聊结构化「返回附件」契约、安全校验与折叠策略。
 */

export type ReturnedAttachmentScope = "workspace" | "taskbot_output"
export type ReturnedAttachmentKind =
  | "image"
  | "document"
  | "spreadsheet"
  | "presentation"
  | "code"
  | "archive"
  | "file"

export interface SessionReturnedAttachment {
  id: string
  name: string
  relativePath: string
  scope: ReturnedAttachmentScope
  mimeType: string
  sizeBytes: number
  kind: ReturnedAttachmentKind
  previewable: boolean
}

export interface SessionReturnedAttachmentsBatch {
  turnId?: string
  attachments: SessionReturnedAttachment[]
  truncatedCount?: number
}

export const MAX_RETURNED_ATTACHMENTS_PER_TURN = 12
export const RETURNED_ATTACHMENTS_COLLAPSE_THRESHOLD = 3

const VALID_KINDS = new Set<ReturnedAttachmentKind>([
  "image",
  "document",
  "spreadsheet",
  "presentation",
  "code",
  "archive",
  "file",
])

/**
 * 校验相对 POSIX 路径：拒绝空路径、前导 `/` 或 `\`、Windows 盘符、`..` 穿越与控制字符。
 */
export function sanitizeReturnedAttachmentPath(raw: unknown): string | null {
  if (typeof raw !== "string") return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (trimmed.includes("\0") || trimmed.includes("\\")) return null
  if (trimmed.startsWith("/")) return null
  if (/^[a-zA-Z]:/.test(trimmed)) return null
  const segments = trimmed.split("/")
  for (const seg of segments) {
    if (!seg || seg === "." || seg === "..") return null
  }
  return trimmed
}

/**
 * 校验外部下载/打开 URL 仅允许 http: / https: 协议（拦截 javascript:/file:/data:）。
 */
export function isSafeReturnedAttachmentUrl(raw: unknown): boolean {
  if (typeof raw !== "string") return false
  const trimmed = raw.trim()
  if (!trimmed) return false
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === "http:" || parsed.protocol === "https:"
  } catch {
    return false
  }
}

export function parseSessionReturnedAttachment(raw: unknown): SessionReturnedAttachment | null {
  if (!raw || typeof raw !== "object") return null
  const rec = raw as Record<string, unknown>
  const safePath = sanitizeReturnedAttachmentPath(rec.relativePath)
  if (!safePath) return null
  const rawName = typeof rec.name === "string" ? rec.name.trim() : ""
  const name = rawName || safePath.split("/").pop() || safePath
  const rawId = typeof rec.id === "string" ? rec.id.trim() : ""
  const scope: ReturnedAttachmentScope =
    rec.scope === "taskbot_output" ? "taskbot_output" : "workspace"
  const mimeType =
    typeof rec.mimeType === "string" && rec.mimeType.trim()
      ? rec.mimeType.trim()
      : "application/octet-stream"
  const sizeBytes =
    typeof rec.sizeBytes === "number" && Number.isFinite(rec.sizeBytes) && rec.sizeBytes >= 0
      ? Math.floor(rec.sizeBytes)
      : 0
  const rawKind = typeof rec.kind === "string" ? rec.kind.trim() : ""
  const kind: ReturnedAttachmentKind = VALID_KINDS.has(rawKind as ReturnedAttachmentKind)
    ? (rawKind as ReturnedAttachmentKind)
    : "file"
  return {
    id: rawId || `${scope}:${safePath}`,
    name,
    relativePath: safePath,
    scope,
    mimeType,
    sizeBytes,
    kind,
    previewable: rec.previewable === true,
  }
}

export function parseSessionReturnedAttachments(raw: unknown): SessionReturnedAttachment[] {
  if (!Array.isArray(raw)) return []
  const out: SessionReturnedAttachment[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    const parsed = parseSessionReturnedAttachment(item)
    if (!parsed) continue
    const dedupKey = `${parsed.scope}:${parsed.relativePath}`
    if (seen.has(dedupKey)) continue
    seen.add(dedupKey)
    out.push(parsed)
    if (out.length >= MAX_RETURNED_ATTACHMENTS_PER_TURN) break
  }
  return out
}

export function shouldCollapseReturnedAttachments(
  attachments: readonly SessionReturnedAttachment[],
  truncatedCount = 0
): boolean {
  return (
    attachments.length > RETURNED_ATTACHMENTS_COLLAPSE_THRESHOLD ||
    (Number.isFinite(truncatedCount) && truncatedCount > 0)
  )
}

export function formatReturnedAttachmentSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B"
  if (bytes < 1024) return `${Math.floor(bytes)} B`
  if (bytes < 1024 * 1024) {
    const kb = bytes / 1024
    return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
