/**
 * `@` 成果库引用纯函数守卫（零 React / 路径别名依赖，供 Node 单测直接导入）。
 */

import { extractActiveMentionQuery } from "./office-group-helpers.ts"

export const OFFICE_MENTION_MAX_BYTES = 20 * 1024 * 1024

export type DeliverableMentionGuardStatus = "ok" | "already_attached" | "oversized"

export function checkDeliverableMentionGuard(
  item: { artifactId: string; sizeBytes?: number },
  attachedArtifactIds: ReadonlySet<string>
): DeliverableMentionGuardStatus {
  if (attachedArtifactIds.has(item.artifactId)) return "already_attached"
  if (typeof item.sizeBytes === "number" && item.sizeBytes > OFFICE_MENTION_MAX_BYTES) {
    return "oversized"
  }
  return "ok"
}

/**
 * 选中成果后移除光标前的 `@关键词` 片段，保留前后全部草稿文字。
 * 忽略邮箱格式（例如 `name@company.com`）。
 */
export function removeMentionToken(
  text: string,
  cursorPos: number
): { nextText: string; nextCursor: number } {
  const active = extractActiveMentionQuery(text, cursorPos)
  if (!active) {
    return { nextText: text, nextCursor: Math.max(0, Math.min(text.length, cursorPos)) }
  }
  const before = text.slice(0, active.start)
  const after = text.slice(Math.max(active.start, Math.min(text.length, cursorPos)))
  // 若前后同时存在空白则折叠掉多余一个空格，保留其余全部文本
  const nextBefore = before.endsWith(" ") && after.startsWith(" ") ? before.slice(0, -1) : before
  return {
    nextText: `${nextBefore}${after}`,
    nextCursor: nextBefore.length,
  }
}

export function buildDeliverableFileName(title: string, ext?: string): string {
  const cleanTitle = String(title ?? "").trim() || "成果文件"
  const cleanExt = String(ext ?? "").replace(/^\./, "").trim()
  if (!cleanExt) return cleanTitle
  return cleanTitle.toLowerCase().endsWith(`.${cleanExt.toLowerCase()}`)
    ? cleanTitle
    : `${cleanTitle}.${cleanExt}`
}
