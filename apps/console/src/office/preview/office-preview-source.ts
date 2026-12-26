import { requestBlob, requestJson } from "@/lib/gateway-api"
import type { OfficeLocalFileRef } from "@/office/office-handoff-types"
import {
  downloadOfficeDeliverableBlob,
  fetchOfficeExcelSlice,
  fetchOfficePreviewImageBlob,
  fetchOfficePreviewManifest,
  fetchOfficePreviewPageBlob,
  type OfficeExcelCell,
  type OfficeExcelSliceResponse,
  type OfficePreviewManifest,
} from "@/office/office-sprint2-api"

export type { OfficeLocalFileRef }

export type OfficePreviewSourceKind = "deliverable" | "local_file"

export interface OfficePreviewAdapter {
  source: OfficePreviewSourceKind
  fetchManifest: (key: string) => Promise<OfficePreviewManifest | null>
  fetchExcelSlice: (
    key: string,
    params?: {
      sheet?: string
      rowStart?: number
      rowCount?: number
      colStart?: number
      colCount?: number
    }
  ) => Promise<OfficeExcelSliceResponse | null>
  fetchPageBlob: (
    key: string,
    pageNo: number,
    tier: "hd" | "thumb",
    signal?: AbortSignal
  ) => Promise<Blob>
  fetchImageBlob: (
    key: string,
    tier: "preview" | "thumb",
    signal?: AbortSignal
  ) => Promise<Blob>
  downloadBlob: (key: string, signal?: AbortSignal) => Promise<Blob>
}

const LOCAL_KEY_PREFIX = "local:"

/** 为本地文件构造稳定且唯一的预览舞台主键，防止不同目录同名文件冲突。 */
export function buildLocalPreviewTabKey(folderId: string, relativePath: string): string {
  return `${LOCAL_KEY_PREFIX}${encodeURIComponent(folderId)}::${encodeURIComponent(relativePath)}`
}

/** 从复合主键中解析 folderId 与 relativePath。 */
export function parseLocalPreviewTabKey(
  key: string
): { folderId: string; relativePath: string } | null {
  if (!key.startsWith(LOCAL_KEY_PREFIX)) return null
  const body = key.slice(LOCAL_KEY_PREFIX.length)
  const sep = body.indexOf("::")
  if (sep <= 0) return null
  try {
    return {
      folderId: decodeURIComponent(body.slice(0, sep)),
      relativePath: decodeURIComponent(body.slice(sep + 2)),
    }
  } catch {
    return null
  }
}

function buildLocalFileQuery(relativePath: string, extra?: Record<string, string | number | undefined>): string {
  const qs = new URLSearchParams()
  qs.set("path", relativePath)
  if (extra) {
    for (const [k, v] of Object.entries(extra)) {
      if (v !== undefined && v !== "") qs.set(k, String(v))
    }
  }
  return qs.toString()
}

/** 归一化 Excel / CSV 切片返回体，兼容后端 rows/cells、sheetNames/sheets 与 activeSheet/sheet。 */
export function normalizeOfficeExcelSliceResponse(
  raw: OfficeExcelSliceResponse & {
    sheet?: string
    sheets?: Array<string | { name?: string }>
    cells?: Array<Array<OfficeExcelCell | string | number | null>>
  }
): OfficeExcelSliceResponse {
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
}

export function createDeliverablePreviewAdapter(): OfficePreviewAdapter {
  return {
    source: "deliverable",
    fetchManifest: fetchOfficePreviewManifest,
    fetchExcelSlice: fetchOfficeExcelSlice,
    fetchPageBlob: fetchOfficePreviewPageBlob,
    fetchImageBlob: fetchOfficePreviewImageBlob,
    downloadBlob: downloadOfficeDeliverableBlob,
  }
}

export const defaultDeliverablePreviewAdapter = createDeliverablePreviewAdapter()

/** 构造本地文件夹直连只读预览适配器（全部走 ?path= 查询参数）。 */
export function createLocalFilePreviewAdapter(
  fallbackRef?: Pick<OfficeLocalFileRef, "folderId" | "relativePath">
): OfficePreviewAdapter {
  const resolveTarget = (key: string) =>
    parseLocalPreviewTabKey(key) ?? (fallbackRef ? { folderId: fallbackRef.folderId, relativePath: fallbackRef.relativePath } : null)

  return {
    source: "local_file",
    async fetchManifest(key) {
      const target = resolveTarget(key)
      if (!target) return null
      try {
        const qs = buildLocalFileQuery(target.relativePath)
        const raw = await requestJson<
          {
            ok?: boolean
            previewable?: boolean
            unsupportedReason?: string
            userHint?: string
          } & Partial<OfficePreviewManifest>
        >(
          `/office/local-folders/${encodeURIComponent(target.folderId)}/preview/manifest?${qs}`,
          { method: "GET" }
        )
        if (raw.previewable === false) {
          return {
            artifactId: key,
            renderMode: "unsupported",
            renderStatus: "unsupported",
            totalPages: 0,
            readyPages: [],
            degradeReason: raw.unsupportedReason,
            degradeHint:
              raw.userHint || "当前文件格式暂不支持在线预览，可下载原件查看或直接发给员工处理。",
            degradedMode: false,
          }
        }
        const renderMode = typeof raw.renderMode === "string" ? raw.renderMode : "normal"
        const renderStatus = typeof raw.renderStatus === "string" ? raw.renderStatus : "ready"
        return {
          artifactId: typeof raw.artifactId === "string" ? raw.artifactId : key,
          versionHash: typeof raw.versionHash === "string" ? raw.versionHash : undefined,
          renderMode,
          renderStatus,
          totalPages: typeof raw.totalPages === "number" ? raw.totalPages : 0,
          readyPages: Array.isArray(raw.readyPages) ? raw.readyPages : [],
          degradeReason: typeof raw.degradeReason === "string" ? raw.degradeReason : undefined,
          degradeHint:
            typeof raw.degradeHint === "string"
              ? raw.degradeHint
              : typeof raw.userHint === "string"
                ? raw.userHint
                : undefined,
          structuredText: typeof raw.structuredText === "string" ? raw.structuredText : undefined,
          structuredSlides: Array.isArray(raw.structuredSlides) ? raw.structuredSlides : undefined,
          degradedMode: renderStatus === "degraded" || renderMode === "degraded_structured",
        }
      } catch {
        return null
      }
    },
    async fetchExcelSlice(key, params) {
      const target = resolveTarget(key)
      if (!target) return null
      try {
        const qs = buildLocalFileQuery(target.relativePath, {
          sheet: params?.sheet,
          rowStart: params?.rowStart ?? 0,
          rowCount: params?.rowCount ?? 100,
          colStart: params?.colStart ?? 0,
          colCount: params?.colCount ?? 50,
        })
        const raw = await requestJson<
          OfficeExcelSliceResponse & {
            sheet?: string
            sheets?: Array<string | { name?: string }>
            cells?: Array<Array<OfficeExcelCell | string | number | null>>
          }
        >(
          `/office/local-folders/${encodeURIComponent(target.folderId)}/preview/excel?${qs}`,
          { method: "GET" }
        )
        return normalizeOfficeExcelSliceResponse(raw)
      } catch {
        return null
      }
    },
    fetchPageBlob(key, pageNo, tier, signal) {
      const target = resolveTarget(key)
      if (!target) return Promise.reject(new Error("无效的本地文件路径"))
      const qs = buildLocalFileQuery(target.relativePath, { tier })
      return requestBlob(
        `/office/local-folders/${encodeURIComponent(target.folderId)}/preview/page/${Math.max(1, pageNo)}?${qs}`,
        "image/*",
        signal
      )
    },
    fetchImageBlob(key, tier, signal) {
      const target = resolveTarget(key)
      if (!target) return Promise.reject(new Error("无效的本地文件路径"))
      const qs = buildLocalFileQuery(target.relativePath, { tier })
      return requestBlob(
        `/office/local-folders/${encodeURIComponent(target.folderId)}/preview/image?${qs}`,
        "image/*",
        signal
      )
    },
    downloadBlob(key, signal) {
      const target = resolveTarget(key)
      if (!target) return Promise.reject(new Error("无效的本地文件路径"))
      const qs = buildLocalFileQuery(target.relativePath)
      return requestBlob(
        `/office/local-folders/${encodeURIComponent(target.folderId)}/download?${qs}`,
        "*/*",
        signal
      )
    },
  }
}
