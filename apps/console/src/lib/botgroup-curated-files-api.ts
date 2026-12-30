import { requestJson, type BotGroupFileScope } from "@/lib/gateway-api"
import type { OfficeDeliverableItem } from "@/office/office-sprint2-api"

export type CuratedGroupFileCategory =
  | "all"
  | "image"
  | "ppt"
  | "doc"
  | "sheet"
  | "web"
  | "other"

export type CuratedGroupFileSource =
  | "deliverables"
  | "attachments"
  | "workspace"
  | "office_deliverable"

export interface CuratedGroupFileItem {
  id: string
  source: CuratedGroupFileSource
  fileName: string
  ext: string
  category: Exclude<CuratedGroupFileCategory, "all">
  sizeBytes: number
  updatedAt: string
  ownerName?: string
  artifactId?: string
  versionLabel?: string
  scope?: BotGroupFileScope
  relativePath?: string
  previewable: boolean
  canPrecisionEdit: boolean
  tooLargeForPreview?: boolean
}

export interface CuratedGroupFileCounts {
  all: number
  image: number
  ppt: number
  doc: number
  sheet: number
  web: number
  other: number
}

export type CuratedGroupFileSourceFilter = "all" | "deliverables" | "attachments"
export type BotGroupCuratedFileSourceCounts = Record<CuratedGroupFileSourceFilter, number>

export interface CuratedGroupFilesResponse {
  ok: boolean
  groupId: string
  items: CuratedGroupFileItem[]
  sourceCounts?: BotGroupCuratedFileSourceCounts
  counts: CuratedGroupFileCounts
  total: number
  nextCursor?: string | null
  truncated?: boolean
}

export interface EnsureBotGroupDeliverableResponse {
  ok: boolean
  reused: boolean
  item: OfficeDeliverableItem
}

/**
 * 获取当前协作群自动整理并去重后的文件列表与分类计数。
 * 严格遵循 GET /botgroups/:groupId/curated-files 契约（不带 /api 前缀以兼容远程节点路由）。
 */
export async function listBotGroupCuratedFiles(
  groupId: string,
  options?: {
    source?: CuratedGroupFileSourceFilter
    category?: CuratedGroupFileCategory
    q?: string
    limit?: number
    cursor?: string
    signal?: AbortSignal
  }
): Promise<CuratedGroupFilesResponse> {
  const qs = new URLSearchParams()
  if (options?.source && options.source !== "all") qs.set("source", options.source)
  if (options?.category && options.category !== "all") {
    qs.set("category", options.category)
  }
  if (options?.q?.trim()) {
    qs.set("q", options.q.trim().slice(0, 120))
  }
  if (typeof options?.limit === "number") {
    qs.set("limit", String(Math.max(1, Math.min(100, Math.floor(options.limit)))))
  }
  if (options?.cursor) {
    qs.set("cursor", options.cursor)
  }
  const suffix = qs.toString() ? `?${qs.toString()}` : ""
  return requestJson<CuratedGroupFilesResponse>(
    `/botgroups/${encodeURIComponent(groupId)}/curated-files${suffix}`,
    {
      method: "GET",
      signal: options?.signal,
    }
  )
}

/**
 * 服务端本机免 Base64 中转入库接口：
 * 仅在点击图片「标记修改」或打开未入库的 Office/PDF 文档时按需调用，幂等复用。
 */
export async function ensureBotGroupFileDeliverable(
  groupId: string,
  params: {
    scope: BotGroupFileScope
    path: string
    displayTitle?: string
    signal?: AbortSignal
  }
): Promise<EnsureBotGroupDeliverableResponse> {
  return requestJson<EnsureBotGroupDeliverableResponse>(
    `/botgroups/${encodeURIComponent(groupId)}/files/ensure-deliverable`,
    {
      method: "POST",
      body: JSON.stringify({
        scope: params.scope,
        path: params.path,
        ...(params.displayTitle ? { displayTitle: params.displayTitle } : {}),
      }),
      signal: params.signal,
    }
  )
}
