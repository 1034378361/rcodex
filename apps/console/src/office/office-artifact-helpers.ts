/** 20 MB 在线预览上限常量。 */
export const OFFICE_ARTIFACT_PREVIEW_MAX_BYTES = 20 * 1024 * 1024

/** 格式化文件大小（纯前端紧凑展示，等宽对齐）。 */
export function formatDeliverableSize(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return ""
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(bytes >= 10 * 1024 * 1024 ? 0 : 1)} MB`
}

/** 扩展名优先，只有旧版条目缺少扩展名时才回退到文件名。 */
export function isOfficeMarkdown(item: { ext?: string; title: string }): boolean {
  const ext = item.ext?.trim().replace(/^\./, "")
  return ext ? /^(md|markdown)$/i.test(ext) : /\.(md|markdown)$/i.test(item.title.trim())
}
