/**
 * 办公模式下数字员工产出文件预览拦截纯函数（零 React / 路径别名依赖，供 Node 单测直接导入）。
 */

export const OFFICE_TASKBOT_PREVIEW_MAX_BYTES = 20 * 1024 * 1024

export const OFFICE_TASKBOT_PREVIEW_EXTS = new Set([
  "docx",
  "doc",
  "xlsx",
  "xls",
  "csv",
  "pptx",
  "ppt",
  "pdf",
  "png",
  "jpg",
  "jpeg",
  "webp",
  "md",
  "html",
  "htm",
  "txt",
])

export interface OfficeTaskBotFilePreviewRequest {
  botId: string
  scope: "workspace" | "home"
  relativePath: string
  displayName?: string
  attachmentId?: string
  sizeBytes?: number
}

/** 提取安全的小写扩展名（自动剥离 file://、sandbox:、查询串与行号锚点）。 */
export function extractOfficeTaskBotFileExt(nameOrPath: string): string {
  const cleaned = String(nameOrPath ?? "")
    .trim()
    .replace(/^(?:file|sandbox):(?:\/\/(?:localhost)?(?=\/))?/i, "")
    .replace(/[?#].*$/, "")
    .replace(/:\d+(?::\d+)?$/, "")
  const base = cleaned.split(/[/\\]/).pop() ?? ""
  const dot = base.lastIndexOf(".")
  if (dot <= 0 || dot === base.length - 1) return ""
  return base.slice(dot + 1).toLowerCase()
}

/** 判断文件名或路径是否属于办公高清预览白名单格式。 */
export function isOfficeTaskBotPreviewable(nameOrPath: string): boolean {
  const ext = extractOfficeTaskBotFileExt(nameOrPath)
  return Boolean(ext && OFFICE_TASKBOT_PREVIEW_EXTS.has(ext))
}

/** 根据附件相对路径推断其在数字员工目录中的作用域。 */
export function inferBotAttachmentScope(relativePath?: string): "workspace" | "home" {
  const normalized = String(relativePath ?? "")
    .trim()
    .replace(/^[/\\]+/, "")
    .replace(/\\/g, "/")
  if (normalized.startsWith("attachments/")) return "home"
  return "workspace"
}

/** 净化面向用户的预览错误提示，绝不透传物理磁盘路径。 */
export function sanitizeOfficePreviewErrorMessage(raw: unknown, fallback: string): string {
  const msg = raw instanceof Error ? raw.message : typeof raw === "string" ? raw : ""
  const trimmed = msg.trim()
  if (!trimmed) return fallback
  if (/(?:\/(?:data|home|tmp|var|etc|Users)\/|[A-Za-z]:\\)/.test(trimmed)) {
    return fallback
  }
  return trimmed.slice(0, 120)
}
