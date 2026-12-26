import { requestBlob, requestJson } from "@/lib/gateway-api"
import type { OfficeTagCount } from "@/office/office-api"

/**
 * Sprint 2 办公壳接口客户端（严格对齐 services/gateway/src/office/office-sprint2-routes.ts、
 * deliverables-index.ts、preview-render-engine.ts 与 approval-store.ts）。
 */

export interface OfficeDeliverableItem {
  artifactId: string
  versionGroupId: string
  versionNum: number
  versionCount?: number
  versionLabel: string
  displayTitle: string
  category: "doc" | "sheet" | "ppt" | "image" | "other"
  ext?: string
  sizeBytes?: number
  timeGroup: string
  isStarred: boolean
  thumbUrl?: string
  downloadUrl?: string
  snippetPreview?: string
  sourceBotName?: string
  sourceSessionId?: string
  sourceGroupId?: string
  projectTags?: string[]
  versionHash?: string
  updatedAt: string
}

export interface OfficeDeliverablesPage {
  items: OfficeDeliverableItem[]
  total: number
  page: number
  pageSize: number
  hasMore: boolean
  availableTags: OfficeTagCount[]
}

export interface OfficeDeliverableVersion {
  artifactId: string
  versionNum: number
  versionLabel: string
  updatedAt: string
  snippetPreview?: string
  sourceBotName?: string
}

export interface OfficePreviewStructuredSlide {
  page: number
  title: string
  bullets: string[]
  speakerNotes?: string
}

export interface OfficePreviewManifest {
  artifactId: string
  versionHash?: string
  renderMode: string
  renderStatus: string
  totalPages: number
  readyPages: number[]
  degradeReason?: string
  degradeHint?: string
  structuredText?: string
  structuredSlides?: OfficePreviewStructuredSlide[]
  /** 派生便捷标志：降级态判定 */
  degradedMode: boolean
}

export interface OfficeExcelCell {
  v: string | number | boolean | null
  f?: string
}

export interface OfficeExcelSliceResponse {
  ok?: boolean
  sheetNames?: string[]
  activeSheet?: string
  rowStart?: number
  colStart?: number
  totalRows?: number
  totalCols?: number
  rows?: Array<Array<OfficeExcelCell | string | number | null>>
  headers?: string[]
  auditNotes?: string[]
}

export interface OfficeL3ApprovalItem {
  approvalId: string
  sessionId: string
  riskLevel: string
  status: string
  businessActionTitle: string
  targetSummary: string
  triggerSnapshot?: string
  createdAt: string
  expiresAt?: string
  confirmChallenge?: string
}

export async function fetchOfficeDeliverables(params?: {
  q?: string
  botId?: string
  category?: string
  tag?: string
  sessionId?: string
  groupId?: string
  starredOnly?: boolean
  page?: number
  pageSize?: number
  signal?: AbortSignal
}): Promise<OfficeDeliverablesPage | null> {
  try {
    const qs = new URLSearchParams()
    if (params?.q?.trim()) qs.set("q", params.q.trim())
    if (params?.botId?.trim()) qs.set("botId", params.botId.trim())
    if (params?.category && params.category !== "all") qs.set("category", params.category)
    if (params?.tag?.trim()) qs.set("tag", params.tag.trim())
    if (params?.sessionId?.trim()) qs.set("sessionId", params.sessionId.trim())
    if (params?.groupId?.trim()) qs.set("groupId", params.groupId.trim())
    if (params?.starredOnly) qs.set("starredOnly", "1")
    qs.set("page", String(params?.page ?? 1))
    qs.set("pageSize", String(params?.pageSize ?? 20))
    const resp = await requestJson<{ ok?: boolean } & Partial<OfficeDeliverablesPage>>(
      `/office/deliverables?${qs.toString()}`,
      { method: "GET", signal: params?.signal }
    )
    if (!Array.isArray(resp.items)) return null
    return {
      items: resp.items,
      total: typeof resp.total === "number" ? resp.total : resp.items.length,
      page: typeof resp.page === "number" ? resp.page : 1,
      pageSize: typeof resp.pageSize === "number" ? resp.pageSize : 20,
      hasMore: Boolean(resp.hasMore),
      availableTags: Array.isArray(resp.availableTags) ? resp.availableTags : [],
    }
  } catch {
    return null
  }
}

export async function updateOfficeDeliverableTags(
  artifactId: string,
  projectTags: string[]
): Promise<{ ok: boolean; item?: OfficeDeliverableItem; availableTags: OfficeTagCount[] }> {
  const resp = await requestJson<{
    ok?: boolean
    item?: OfficeDeliverableItem
    availableTags?: OfficeTagCount[]
  }>(`/office/deliverables/${encodeURIComponent(artifactId)}/tags`, {
    method: "PATCH",
    body: JSON.stringify({ projectTags }),
  })
  return {
    ok: Boolean(resp.ok),
    item: resp.item,
    availableTags: Array.isArray(resp.availableTags) ? resp.availableTags : [],
  }
}

export interface OfficeDeliverableIngestParams {
  fileName?: string
  displayTitle?: string
  contentBase64?: string
  contentText?: string
  outputFormat?: "md" | "docx" | "xlsx" | "pptx"
  sessionId?: string
  groupId?: string
  sourceBotName?: string
  originLabel?: string
  snippetPreview?: string
  projectTags?: string[]
  sourceScheduleId?: string
  sourceRunId?: string
}

export async function ingestOfficeDeliverableWithMeta(
  params: OfficeDeliverableIngestParams,
  signal?: AbortSignal
): Promise<{ item: OfficeDeliverableItem | null; formatNote?: string }> {
  const resp = await requestJson<{
    ok?: boolean
    item?: OfficeDeliverableItem
    formatNote?: string
  }>("/office/deliverables/ingest", {
    method: "POST",
    body: JSON.stringify(params),
    signal,
  })
  return {
    item: resp.item ?? null,
    formatNote: typeof resp.formatNote === "string" ? resp.formatNote : undefined,
  }
}

export async function ingestOfficeDeliverable(
  params: OfficeDeliverableIngestParams,
  signal?: AbortSignal
): Promise<OfficeDeliverableItem | null> {
  const res = await ingestOfficeDeliverableWithMeta(params, signal)
  return res.item
}

export async function importTaskBotFileToOfficeDeliverable(params: {
  botId: string
  scope?: "workspace" | "home"
  relativePath: string
  displayName?: string
}): Promise<{ item: OfficeDeliverableItem; reused: boolean }> {
  const resp = await requestJson<{
    ok?: boolean
    item?: OfficeDeliverableItem
    reused?: boolean
  }>("/office/deliverables/import-taskbot-file", {
    method: "POST",
    body: JSON.stringify({
      botId: params.botId,
      scope: params.scope ?? "workspace",
      relativePath: params.relativePath,
      ...(params.displayName ? { displayName: params.displayName } : {}),
    }),
  })
  if (!resp.item) {
    throw new Error("未获取到文件预览信息，请稍后重试")
  }
  return {
    item: resp.item,
    reused: Boolean(resp.reused),
  }
}

export async function fetchOfficeDeliverableVersions(
  versionGroupId: string
): Promise<OfficeDeliverableVersion[]> {
  try {
    const resp = await requestJson<{ ok?: boolean; versions?: OfficeDeliverableVersion[] }>(
      `/office/deliverables/${encodeURIComponent(versionGroupId)}/versions`,
      { method: "GET" }
    )
    return Array.isArray(resp.versions) ? resp.versions : []
  } catch {
    return []
  }
}

export async function setOfficeDeliverableStarred(
  artifactId: string,
  isStarred: boolean
): Promise<boolean> {
  try {
    const resp = await requestJson<{ ok?: boolean }>(
      `/office/deliverables/${encodeURIComponent(artifactId)}/star`,
      {
        method: "PATCH",
        body: JSON.stringify({ isStarred }),
      }
    )
    return Boolean(resp.ok)
  } catch {
    return false
  }
}

export async function fetchOfficePreviewManifest(
  artifactId: string
): Promise<OfficePreviewManifest | null> {
  try {
    const raw = await requestJson<{ ok?: boolean } & Partial<OfficePreviewManifest>>(
      `/office/deliverables/${encodeURIComponent(artifactId)}/preview/manifest`,
      { method: "GET" }
    )
    const renderMode = typeof raw.renderMode === "string" ? raw.renderMode : "normal"
    const renderStatus = typeof raw.renderStatus === "string" ? raw.renderStatus : "ready"
    return {
      artifactId: typeof raw.artifactId === "string" ? raw.artifactId : artifactId,
      versionHash: typeof raw.versionHash === "string" ? raw.versionHash : undefined,
      renderMode,
      renderStatus,
      totalPages: typeof raw.totalPages === "number" ? raw.totalPages : 0,
      readyPages: Array.isArray(raw.readyPages) ? raw.readyPages : [],
      degradeReason: typeof raw.degradeReason === "string" ? raw.degradeReason : undefined,
      degradeHint: typeof raw.degradeHint === "string" ? raw.degradeHint : undefined,
      structuredText: typeof raw.structuredText === "string" ? raw.structuredText : undefined,
      structuredSlides: Array.isArray(raw.structuredSlides) ? raw.structuredSlides : undefined,
      degradedMode: renderStatus === "degraded" || renderMode === "degraded_structured",
    }
  } catch {
    return null
  }
}

export async function fetchOfficeExcelSlice(
  artifactId: string,
  params?: { sheet?: string; rowStart?: number; rowCount?: number; colStart?: number; colCount?: number }
): Promise<OfficeExcelSliceResponse | null> {
  try {
    const qs = new URLSearchParams()
    if (params?.sheet) qs.set("sheet", params.sheet)
    qs.set("rowStart", String(params?.rowStart ?? 0))
    qs.set("rowCount", String(params?.rowCount ?? 100))
    qs.set("colStart", String(params?.colStart ?? 0))
    qs.set("colCount", String(params?.colCount ?? 50))
    const raw = await requestJson<
      OfficeExcelSliceResponse & {
        sheet?: string
        sheets?: Array<string | { name?: string }>
        cells?: Array<Array<OfficeExcelCell | string | number | null>>
      }
    >(`/office/deliverables/${encodeURIComponent(artifactId)}/preview/excel?${qs.toString()}`, {
      method: "GET",
    })
    const rows = Array.isArray(raw.rows) ? raw.rows : Array.isArray(raw.cells) ? raw.cells : []
    const sheetNames = Array.isArray(raw.sheetNames)
      ? raw.sheetNames
      : Array.isArray(raw.sheets)
        ? raw.sheets
            .map((s) => (typeof s === "string" ? s : String(s?.name ?? "").trim()))
            .filter(Boolean)
        : []
    const activeSheet = raw.activeSheet || raw.sheet || sheetNames[0] || ""
    return {
      ...raw,
      rows,
      sheetNames,
      activeSheet,
    }
  } catch {
    return null
  }
}

export async function fetchOfficePreviewPageBlob(
  artifactId: string,
  pageNo: number,
  tier: "hd" | "thumb" = "hd",
  signal?: AbortSignal
): Promise<Blob> {
  return requestBlob(
    `/office/deliverables/${encodeURIComponent(artifactId)}/preview/page/${Math.max(1, pageNo)}?tier=${tier}`,
    "image/*",
    signal
  )
}

export async function fetchOfficePreviewImageBlob(
  artifactId: string,
  tier: "preview" | "thumb" = "preview",
  signal?: AbortSignal
): Promise<Blob> {
  return requestBlob(
    `/office/deliverables/${encodeURIComponent(artifactId)}/preview/image?tier=${tier}`,
    "image/*",
    signal
  )
}

export async function downloadOfficeDeliverableBlob(
  artifactId: string,
  signal?: AbortSignal
): Promise<Blob> {
  return requestBlob(
    `/office/deliverables/${encodeURIComponent(artifactId)}/download`,
    "*/*",
    signal
  )
}

export async function fetchOfficeApprovals(): Promise<OfficeL3ApprovalItem[]> {
  try {
    const resp = await requestJson<{ ok?: boolean; approvals?: OfficeL3ApprovalItem[] }>(
      "/office/approvals",
      { method: "GET" }
    )
    return Array.isArray(resp.approvals) ? resp.approvals : []
  } catch {
    return []
  }
}

export async function submitOfficeApprovalDecision(
  approvalId: string,
  payload: {
    decision: "approved" | "rejected"
    confirmChallenge?: string
    note?: string
  }
): Promise<{ ok: boolean; userMessage?: string; errorCode?: string }> {
  return requestJson(`/office/approvals/${encodeURIComponent(approvalId)}/decision`, {
    method: "POST",
    body: JSON.stringify({
      decision: payload.decision,
      confirmChallenge: payload.confirmChallenge,
      note: payload.note,
      // 严格对齐 approval-store.ts 校验常量，严禁语音通道代签 L3 高危审批
      interactionOrigin: "human_ui_click",
    }),
  })
}
