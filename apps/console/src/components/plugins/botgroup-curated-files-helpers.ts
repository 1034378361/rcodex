import type {
  CuratedGroupFileCategory,
  CuratedGroupFileItem,
  CuratedGroupFileSource,
} from "../../lib/botgroup-curated-files-api.ts"

export const CURATED_CATEGORY_OPTIONS: ReadonlyArray<{
  id: CuratedGroupFileCategory
  label: string
}> = [
  { id: "all", label: "全部" },
  { id: "image", label: "图片" },
  { id: "ppt", label: "演示稿" },
  { id: "doc", label: "文档" },
  { id: "sheet", label: "表格" },
  { id: "web", label: "网页与原型" },
  { id: "other", label: "其他" },
]

export type CuratedTimeGroupKey = "today" | "yesterday" | "week" | "month" | "earlier" | `${number}-${string}`

export interface CuratedTimeGroupBucket {
  key: CuratedTimeGroupKey
  label: string
  items: CuratedGroupFileItem[]
}

/** 格式化文件体积（等宽紧凑显示）。 */
export function formatCuratedFileSize(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return ""
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes >= 100 * 1024 ? 0 : 1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(bytes >= 10 * 1024 * 1024 ? 1 : 2)} MB`
}

/** 将来源枚举转换为简洁中文标签（零研发术语）。 */
export function formatCuratedFileSource(source: CuratedGroupFileSource): string {
  switch (source) {
    case "deliverables":
    case "office_deliverable":
      return "交付物"
    case "attachments":
      return "群附件"
    case "workspace":
      return "工作区"
    default:
      return ""
  }
}

/** 格式化单行紧凑时间（今天显示 HH:mm，今年显示 MM-DD，跨年显示 YYYY-MM-DD）。 */
export function formatCuratedFileTime(iso: string, nowMs = Date.now()): string {
  const ts = Date.parse(iso)
  if (!Number.isFinite(ts)) return ""
  const date = new Date(ts)
  const now = new Date(nowMs)
  const pad = (n: number) => String(n).padStart(2, "0")
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  if (sameDay) {
    return `${pad(date.getHours())}:${pad(date.getMinutes())}`
  }
  if (date.getFullYear() === now.getFullYear()) {
    return `${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
  }
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** 按本地日历划分，避免夏令时和跨月时漏掉最近七天。 */
export function groupCuratedFilesByTime(
  items: ReadonlyArray<CuratedGroupFileItem>,
  nowMs = Date.now()
): CuratedTimeGroupBucket[] {
  const now = new Date(nowMs)
  const midnight = (offset: number) =>
    new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset).getTime()
  const today = midnight(0), yesterday = midnight(1), week = midnight(6)
  const month = new Date(now.getFullYear(), now.getMonth(), 1).getTime()
  const buckets = new Map<CuratedTimeGroupKey, CuratedTimeGroupBucket>()
  for (const item of items) {
    const date = new Date(item.updatedAt)
    const ts = date.getTime()
    const year = date.getFullYear(), mm = String(date.getMonth() + 1).padStart(2, "0")
    const [key, label]: [CuratedTimeGroupKey, string] =
      ts >= today ? ["today", "今天"] :
      ts >= yesterday ? ["yesterday", "昨天"] :
      ts >= week ? ["week", "近 7 天"] :
      ts >= month ? ["month", "本月"] :
      Number.isFinite(ts) ? [`${year}-${mm}`, `${year}年${mm}月`] : ["earlier", "更早"]
    if (!buckets.has(key)) buckets.set(key, { key, label, items: [] })
    buckets.get(key)!.items.push(item)
  }
  return [...buckets.values()]
}

/** 拼接单行等宽元信息段（缺项自动跳过，绝不留多余间隔号）。 */
export function buildCuratedFileMetaParts(
  item: CuratedGroupFileItem,
  nowMs = Date.now()
): { parts: string[]; sizeText: string; isTooLarge: boolean } {
  const parts: string[] = []
  if (item.versionLabel?.trim()) parts.push(item.versionLabel.trim())
  const sourceLabel = formatCuratedFileSource(item.source)
  if (sourceLabel) parts.push(sourceLabel)
  if (item.ownerName?.trim()) parts.push(item.ownerName.trim())
  const sizeText = formatCuratedFileSize(item.sizeBytes)
  const timeText = formatCuratedFileTime(item.updatedAt, nowMs)
  if (timeText) parts.push(timeText)
  return {
    parts,
    sizeText,
    isTooLarge: Boolean(item.tooLargeForPreview),
  }
}

/** 判断文件是否属于纯文本/代码/网页直读类别（直走 GET /files/content，无需入库）。 */
export function isCuratedTextOrHtmlFile(item: Pick<CuratedGroupFileItem, "ext" | "category">): boolean {
  const ext = item.ext.toLowerCase()
  return (
    ext === "html" ||
    ext === "htm" ||
    ext === "md" ||
    ext === "mdx" ||
    ext === "txt" ||
    ext === "json"
  )
}

/** 判断文件是否属于需要 OfficeDeliverablePreviewStage 渲染的办公文档（PPT/Word/PDF/Excel）。 */
export function isCuratedOfficeDocFile(item: Pick<CuratedGroupFileItem, "ext">): boolean {
  const ext = item.ext.toLowerCase()
  return (
    ext === "pptx" ||
    ext === "ppt" ||
    ext === "docx" ||
    ext === "doc" ||
    ext === "pdf" ||
    ext === "xlsx" ||
    ext === "xls" ||
    ext === "csv"
  )
}

/** 生成回填至群聊输入框的「引用修改 / 引用到群聊」结构化引导文案。 */
export function buildCuratedFileQuotePrompt(
  item: Pick<CuratedGroupFileItem, "fileName" | "relativePath" | "category">,
  detail?: string
): string {
  const refTarget = item.relativePath?.trim()
    ? `${item.fileName}（${item.relativePath.trim()}）`
    : item.fileName
  const anchor = detail?.trim() ? `，定位：${detail.trim()}` : ""
  if (item.category === "doc" || item.category === "sheet") {
    return `请基于群文件「${refTarget}」${anchor}进行修改：`
  }
  return `关于群文件「${refTarget}」${anchor}，请协助处理：`
}

/** 构造用于按文件查找对应整理条目的归一化匹配键。 */
export function matchCuratedFileTarget(
  items: ReadonlyArray<CuratedGroupFileItem>,
  target: {
    artifactId?: string
    fileName?: string
    relativePath?: string
  }
): CuratedGroupFileItem | null {
  if (target.artifactId) {
    const byArtifact = items.find((i) => i.artifactId === target.artifactId)
    if (byArtifact) return byArtifact
  }
  if (target.relativePath) {
    const normPath = target.relativePath.trim().replace(/^[/\\]+/, "").toLowerCase()
    const byPath = items.find(
      (i) => i.relativePath?.trim().replace(/^[/\\]+/, "").toLowerCase() === normPath
    )
    if (byPath) return byPath
  }
  if (target.fileName) {
    const normName = target.fileName.trim().toLowerCase()
    const byName = items.find((i) => i.fileName.trim().toLowerCase() === normName)
    if (byName) return byName
  }
  return null
}
