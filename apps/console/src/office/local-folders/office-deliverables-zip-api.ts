import { requestBlob, requestJson } from "@/lib/gateway-api"
import { isRelayE2eeActiveForCurrentLocation } from "@/lib/relay-e2ee"
import { triggerOfficeBlobDownload } from "@/office/office-attachments"
import { extractLocalFolderErrorMessage } from "@/office/local-folders/office-local-folders-api"

export const DELIVERABLES_ZIP_MAX_FILES = 20
export const DELIVERABLES_ZIP_MAX_RAW_BYTES = 100 * 1024 * 1024
export const RELAY_E2EE_SAFE_ZIP_BYTES = 14 * 1024 * 1024
export const ZIP_RANGE_CHUNK_BYTES = 4 * 1024 * 1024

export interface OfficeDeliverablesZipPrepareResult {
  exportId: string
  fileName: string
  totalBytes: number
  fileCount: number
  downloadUrl: string
  chunkedRecommended: boolean
  expiresAt: string
}

export class DeliverablesZipError extends Error {
  missingTitles: string[]
  constructor(message: string, missingTitles: string[] = [], cause?: unknown) {
    super(message, cause !== undefined ? { cause } : undefined)
    this.missingTitles = missingTitles
  }
}

export async function prepareDeliverablesZip(params: {
  artifactIds: string[]
  archiveName?: string
}): Promise<OfficeDeliverablesZipPrepareResult> {
  try {
    const raw = await requestJson<{
      ok?: boolean
    } & OfficeDeliverablesZipPrepareResult>("/office/deliverables/zip/prepare", {
      method: "POST",
      body: JSON.stringify({
        artifactIds: params.artifactIds,
        ...(params.archiveName?.trim() ? { archiveName: params.archiveName.trim() } : {}),
      }),
    })
    if (!raw.exportId || !raw.downloadUrl) {
      throw new DeliverablesZipError("打包准备未完成，请稍后重试")
    }
    return {
      exportId: raw.exportId,
      fileName: raw.fileName || "办公成果.zip",
      totalBytes: typeof raw.totalBytes === "number" ? raw.totalBytes : 0,
      fileCount: typeof raw.fileCount === "number" ? raw.fileCount : params.artifactIds.length,
      downloadUrl: raw.downloadUrl,
      chunkedRecommended: Boolean(raw.chunkedRecommended),
      expiresAt: raw.expiresAt || "",
    }
  } catch (err) {
    if (err instanceof DeliverablesZipError) throw err
    const details =
      err && typeof err === "object"
        ? (err as { details?: Record<string, unknown> | null }).details
        : undefined
    const missing = Array.isArray(details?.missingTitles)
      ? details.missingTitles.filter((x): x is string => typeof x === "string" && x.trim().length > 0)
      : []
    const msg = extractLocalFolderErrorMessage(err, "打包下载失败，请稍后重试")
    throw new DeliverablesZipError(
      missing.length > 0 ? `有 ${missing.length} 份文件已失效：${missing.join("、")}` : msg,
      missing,
      err
    )
  }
}

export function shouldUseChunkedZipDownload(totalBytes: number, chunkedRecommended: boolean): boolean {
  if (chunkedRecommended) return true
  return isRelayE2eeActiveForCurrentLocation() && totalBytes > RELAY_E2EE_SAFE_ZIP_BYTES
}

/**
 * 两段式 ZIP 下载（>14 MB 或 Relay E2EE 自动切换 4 MB Range 分片 + 真实进度）。
 * 中止或异常时立即清空临时 chunks 数组防内存滞留。
 */
export async function downloadAndSaveDeliverablesZip(params: {
  artifactIds: string[]
  archiveName?: string
  signal?: AbortSignal
  onProgress?: (percent: number, stage: "preparing" | "downloading") => void
}): Promise<OfficeDeliverablesZipPrepareResult> {
  params.onProgress?.(0, "preparing")
  const prepared = await prepareDeliverablesZip({
    artifactIds: params.artifactIds,
    archiveName: params.archiveName,
  })
  params.signal?.throwIfAborted()

  const useChunked = shouldUseChunkedZipDownload(
    prepared.totalBytes,
    prepared.chunkedRecommended
  )
  const chunks: Blob[] = []
  try {
    if (!useChunked || prepared.totalBytes <= 0) {
      params.onProgress?.(10, "downloading")
      const blob = await requestBlob(
        prepared.downloadUrl,
        "application/zip, application/octet-stream, */*",
        params.signal,
        120_000
      )
      params.onProgress?.(100, "downloading")
      triggerOfficeBlobDownload(blob, prepared.fileName)
      return prepared
    }

    let offset = 0
    while (offset < prepared.totalBytes) {
      params.signal?.throwIfAborted()
      const end = Math.min(prepared.totalBytes - 1, offset + ZIP_RANGE_CHUNK_BYTES - 1)
      const part = await requestBlob(
        prepared.downloadUrl,
        "application/zip, application/octet-stream, */*",
        params.signal,
        120_000,
        undefined,
        { Range: `bytes=${offset}-${end}` }
      )
      chunks.push(part)
      offset = end + 1
      const pct = Math.min(100, Math.round((offset / prepared.totalBytes) * 100))
      params.onProgress?.(pct, "downloading")
    }
    const merged = new Blob(chunks, { type: "application/zip" })
    triggerOfficeBlobDownload(merged, prepared.fileName)
    return prepared
  } catch (err) {
    chunks.length = 0
    throw err
  }
}
