/**
 * 运营增效第一波共享类型与纯函数（零 React / 路径别名依赖，供 Node 单测直接引入）。
 */

export const MAX_PROJECT_TAGS_PER_ITEM = 5
export const MAX_PROJECT_TAG_LENGTH = 20

export interface OfficeBriefingQuote {
  title: string
  content: string
  scheduleId?: string
  runId?: string
}

export interface OfficeLocalFileRef {
  folderId: string
  relativePath: string
  name: string
  sizeBytes?: number
  ext?: string
  category?: "ppt" | "sheet" | "doc" | "pdf" | "image" | "text" | "other"
  previewable?: boolean
}

export function buildLocalFileRefKey(ref: Pick<OfficeLocalFileRef, "folderId" | "relativePath">): string {
  return `${ref.folderId}\0${ref.relativePath}`
}

export interface OfficeDeliverableHandoffPayload {
  target:
    | { kind: "workspace" }
    | { kind: "taskbot"; botId: string }
    | { kind: "botgroup"; groupId: string }
  files?: File[]
  /** 来自本地文件夹直连的零上传引用（发送前走 attach，严禁入成果库）。 */
  localFileRefs?: OfficeLocalFileRef[]
  quote?: OfficeBriefingQuote
}

/** 从 Markdown / 文本回复中提取默认成果标题（剥离标记取首行，最多 24 字）。 */
export function extractDefaultDeliverableTitle(raw: string, maxLen = 24): string {
  const lines = String(raw ?? "").replace(/\r\n/g, "\n").split("\n")
  for (const line of lines) {
    const cleaned = line
      .replace(/^#{1,6}\s*/, "")
      .replace(/^[-*•\d.)、]+\s*/, "")
      .replace(/[*_~`]/g, "")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/\s+/g, " ")
      .trim()
    if (cleaned) {
      return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen)}` : cleaned
    }
  }
  return "对话成果整理"
}

/** 轻量项目标签标准化：trim、长度 1~20 字、忽略大小写去重、单份上限 5 个。 */
export function normalizeLocalProjectTags(tags: readonly string[]): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of tags) {
    const clean = String(raw ?? "").replace(/[\r\n\t]+/g, " ").trim()
    if (!clean || clean.length > MAX_PROJECT_TAG_LENGTH) continue
    const key = clean.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(clean)
    if (out.length >= MAX_PROJECT_TAGS_PER_ITEM) break
  }
  return out
}

/** 组装安全的 Markdown 文件名（供定时汇报/对话直存入库使用）。 */
export function buildSafeMarkdownFileName(title: string): string {
  const cleaned = String(title ?? "")
    .replace(/[\\/:*?"<>|\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60)
  const base = cleaned || "汇报成果"
  return base.toLowerCase().endsWith(".md") ? base : `${base}.md`
}

/** 格式化短月日时间 MM-DD HH:mm。 */
export function formatShortMonthDayTime(iso?: string): string {
  if (!iso) return ""
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso.slice(5, 16).replace("T", " ")
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/**
 * 判断版本标签旁是否还需追加独立员工姓名，避免出现「v1 · 张三 · 张三」重复拼接。
 */
export function shouldShowDeliverableOwner(versionLabel?: string, ownerName?: string): boolean {
  const owner = String(ownerName ?? "").trim()
  if (!owner) return false
  const version = String(versionLabel ?? "").trim()
  if (!version) return true
  return !version.includes(owner)
}

export interface OfficeDeliverableSnapshotItem {
  artifactId: string
  versionHash?: string
  versionLabel?: string
  displayTitle?: string
  sourceBotName?: string
  isStarred?: boolean
  projectTags?: readonly string[]
}

/** 对比两次成果列表快照是否实质相同，避免轮询/实时推送下无意义重渲染引发右侧预览闪动。 */
export function isSameDeliverableSnapshot(
  prev: readonly OfficeDeliverableSnapshotItem[],
  next: readonly OfficeDeliverableSnapshotItem[]
): boolean {
  if (prev === next) return true
  if (prev.length !== next.length) return false
  for (let i = 0; i < prev.length; i++) {
    const a = prev[i]!
    const b = next[i]!
    if (
      a.artifactId !== b.artifactId ||
      (a.versionHash ?? "") !== (b.versionHash ?? "") ||
      (a.versionLabel ?? "") !== (b.versionLabel ?? "") ||
      (a.displayTitle ?? "") !== (b.displayTitle ?? "") ||
      (a.sourceBotName ?? "") !== (b.sourceBotName ?? "") ||
      Boolean(a.isStarred) !== Boolean(b.isStarred)
    ) {
      return false
    }
    const at = a.projectTags ?? []
    const bt = b.projectTags ?? []
    if (at.length !== bt.length) return false
    for (let j = 0; j < at.length; j++) {
      if (at[j] !== bt[j]) return false
    }
  }
  return true
}

const OFFICE_TIME_GROUP_LABELS: Record<string, string> = {
  today: "今天",
  yesterday: "昨天",
  last7d: "近 7 天",
  last_7d: "近 7 天",
  thisweek: "本周",
  this_week: "本周",
  last30d: "近 30 天",
  last_30d: "近 30 天",
  earlier: "更早",
  older: "更早",
}

/** 将后端英文时间分组键映射为中文（P2-1：清零英文 today/yesterday 等直出）。 */
export function formatOfficeTimeGroup(raw?: string): string {
  const clean = String(raw ?? "").trim()
  if (!clean) return "最近"
  return OFFICE_TIME_GROUP_LABELS[clean.toLowerCase()] ?? clean
}
