import { GatewayApiError, isAbortError, requestBlob, requestJson } from "./gateway-api.ts"
import {
  HTML_PREVIEW_CONCURRENCY,
  HTML_PREVIEW_MAX_ASSET_BYTES,
  HTML_PREVIEW_MAX_ASSETS,
  HTML_PREVIEW_MAX_ENTRY_BYTES,
  HTML_PREVIEW_MAX_TOTAL_BYTES,
  HTML_PREVIEW_TOKEN_HEADER,
  isAllowedHtmlPreviewScope,
  isAllowedPreviewMime,
  isValidAssetId,
  normalizePreviewMime,
  normalizeRelativeAssetPath,
  shouldFallbackToSingleFile,
  shouldRetryPreviewSession,
  utf8ByteLength,
  type BotGroupHtmlPreviewTarget,
  type HtmlPreviewAssetItem,
  type HtmlPreviewBundle,
  type HtmlPreviewLoadedAsset,
  type HtmlPreviewManifestResponse,
} from "./html-preview-protocol.ts"

export type HtmlPreviewLoadResult =
  | { kind: "enhanced"; bundle: HtmlPreviewBundle }
  | { kind: "fallback"; reason: "unsupported" | "oversize" }

export interface HtmlPreviewClientDeps {
  requestJson: typeof requestJson
  requestBlob: typeof requestBlob
}

const defaultDeps: HtmlPreviewClientDeps = {
  requestJson,
  requestBlob,
}

function validateManifest(raw: HtmlPreviewManifestResponse): {
  html: string
  previewToken: string
  expiresAt: string
  assets: HtmlPreviewAssetItem[]
  partial: boolean
} {
  if (
    !raw ||
    typeof raw.html !== "string" ||
    typeof raw.previewToken !== "string" ||
    !raw.previewToken.trim() ||
    !Array.isArray(raw.assets)
  ) {
    throw new Error("预览清单响应格式无效")
  }
  if (utf8ByteLength(raw.html) > HTML_PREVIEW_MAX_ENTRY_BYTES) {
    throw new GatewayApiError("入口 HTML 超出 5 MiB 增强预览上限", 413, "html_preview_entry_too_large")
  }
  const seenPath = new Set<string>()
  const seenId = new Set<string>()
  const assets: HtmlPreviewAssetItem[] = []
  let partial = Boolean(raw.partial)

  for (const item of raw.assets) {
    if (assets.length >= HTML_PREVIEW_MAX_ASSETS) {
      partial = true
      break
    }
    const id = typeof item?.id === "string" ? item.id.trim() : ""
    const normPath = normalizeRelativeAssetPath(typeof item?.path === "string" ? item.path : "")
    const mime = normalizePreviewMime(item?.mime)
    const size = typeof item?.size === "number" && Number.isFinite(item.size) ? item.size : -1
    if (
      !isValidAssetId(id) ||
      !normPath ||
      !isAllowedPreviewMime(mime) ||
      size < 0 ||
      size > HTML_PREVIEW_MAX_ASSET_BYTES
    ) {
      partial = true
      continue
    }
    if (seenPath.has(normPath) || seenId.has(id)) continue
    seenPath.add(normPath)
    seenId.add(id)
    assets.push({ id, path: normPath, mime, size })
  }

  return {
    html: raw.html,
    previewToken: raw.previewToken,
    expiresAt: typeof raw.expiresAt === "string" ? raw.expiresAt : "",
    assets,
    partial,
  }
}

async function fetchWithConcurrency(
  target: BotGroupHtmlPreviewTarget,
  previewToken: string,
  assets: HtmlPreviewAssetItem[],
  signal: AbortSignal,
  deps: HtmlPreviewClientDeps
): Promise<{
  loaded: HtmlPreviewLoadedAsset[]
  partial: boolean
  retryStatus: number | null
}> {
  const loaded: HtmlPreviewLoadedAsset[] = new Array(assets.length)
  const kept = new Array<boolean>(assets.length).fill(false)
  let nextIndex = 0
  let totalBytes = 0
  let partial = false
  let retryStatus: number | null = null
  let authError: unknown = null
  const localAbort = new AbortController()
  const onParentAbort = () => localAbort.abort(signal.reason)
  signal.addEventListener("abort", onParentAbort, { once: true })

  const prefix = `/botgroups/${encodeURIComponent(target.groupId)}/files/html-preview/assets/`

  const worker = async () => {
    while (!localAbort.signal.aborted && retryStatus === null && authError === null) {
      const idx = nextIndex++
      if (idx >= assets.length) return
      const item = assets[idx]!
      if (totalBytes + item.size > HTML_PREVIEW_MAX_TOTAL_BYTES) {
        partial = true
        continue
      }
      try {
        let contentType = ""
        const blob = await deps.requestBlob(
          `${prefix}${encodeURIComponent(item.id)}`,
          item.mime,
          localAbort.signal,
          60_000,
          (headers) => {
            contentType = headers.get("content-type") || ""
          },
          { [HTML_PREVIEW_TOKEN_HEADER]: previewToken }
        )
        localAbort.signal.throwIfAborted()
        const actualMime = normalizePreviewMime(contentType || blob.type || item.mime)
        if (!isAllowedPreviewMime(actualMime) || actualMime !== item.mime) {
          partial = true
          continue
        }
        if (blob.size > HTML_PREVIEW_MAX_ASSET_BYTES) {
          partial = true
          continue
        }
        if (totalBytes + blob.size > HTML_PREVIEW_MAX_TOTAL_BYTES) {
          partial = true
          continue
        }
        const buf = await blob.arrayBuffer()
        localAbort.signal.throwIfAborted()
        totalBytes += buf.byteLength
        loaded[idx] = {
          id: item.id,
          path: item.path,
          mime: actualMime,
          size: buf.byteLength,
          bytes: new Uint8Array(buf),
        }
        kept[idx] = true
      } catch (err) {
        if (isAbortError(err) || localAbort.signal.aborted) return
        if (err instanceof GatewayApiError) {
          if (err.status === 401 || err.status === 403) {
            authError = err
            localAbort.abort()
            return
          }
          if (shouldRetryPreviewSession(err.status)) {
            retryStatus = err.status
            localAbort.abort()
            return
          }
        }
        // 单项资源缺失或失败不阻断整页预览，仅标记 partial=true。
        partial = true
      }
    }
  }

  try {
    const count = Math.min(HTML_PREVIEW_CONCURRENCY, assets.length)
    await Promise.all(Array.from({ length: count }, () => worker()))
  } finally {
    signal.removeEventListener("abort", onParentAbort)
  }

  signal.throwIfAborted()
  if (authError) throw authError
  return {
    loaded: loaded.filter((_, i) => kept[i]),
    partial,
    retryStatus,
  }
}

/**
 * 加载群内自有设计稿的多文件增强预览包。
 * - 票据仅存在于本函数局部内存中，绝不进入 URL、DOM、预览脚本或缓存；
 * - 遇 409 / 410 整会话最多重建一次，绝不混用新旧资源；
 * - 遇 404 / 405 / 501 / 413 优雅标记回退单文件；遇 401 / 403 严格透传拒绝。
 */
export async function loadBotGroupHtmlPreviewBundle(
  target: BotGroupHtmlPreviewTarget,
  signal: AbortSignal,
  deps: HtmlPreviewClientDeps = defaultDeps
): Promise<HtmlPreviewLoadResult> {
  if (!target.groupId || !isAllowedHtmlPreviewScope(target.scope) || !target.path.trim()) {
    return { kind: "fallback", reason: "unsupported" }
  }
  const route = `/botgroups/${encodeURIComponent(target.groupId)}/files/html-preview`

  for (let attempt = 0; attempt < 2; attempt++) {
    signal.throwIfAborted()
    let manifestRaw: HtmlPreviewManifestResponse
    try {
      manifestRaw = await deps.requestJson<HtmlPreviewManifestResponse>(route, {
        method: "POST",
        body: JSON.stringify({ scope: target.scope, path: target.path }),
        signal,
        timeoutMs: 30_000,
      })
    } catch (err) {
      if (isAbortError(err) || signal.aborted) throw err
      if (err instanceof GatewayApiError) {
        if (err.status === 401 || err.status === 403) throw err
        if (shouldRetryPreviewSession(err.status) && attempt === 0) continue
        if (shouldFallbackToSingleFile(err.status)) {
          return {
            kind: "fallback",
            reason: err.status === 413 ? "oversize" : "unsupported",
          }
        }
      }
      throw err
    }

    let manifest: ReturnType<typeof validateManifest>
    try {
      manifest = validateManifest(manifestRaw)
    } catch (err) {
      if (err instanceof GatewayApiError && err.status === 413) {
        return { kind: "fallback", reason: "oversize" }
      }
      throw err
    }

    if (manifest.assets.length === 0) {
      return {
        kind: "enhanced",
        bundle: {
          html: manifest.html,
          assets: [],
          partial: manifest.partial,
          expiresAt: manifest.expiresAt,
        },
      }
    }

    const res = await fetchWithConcurrency(
      target,
      manifest.previewToken,
      manifest.assets,
      signal,
      deps
    )
    if (res.retryStatus !== null) {
      if (attempt === 0) continue
      return { kind: "fallback", reason: "unsupported" }
    }
    return {
      kind: "enhanced",
      bundle: {
        html: manifest.html,
        assets: res.loaded,
        partial: manifest.partial || res.partial,
        expiresAt: manifest.expiresAt,
      },
    }
  }

  return { kind: "fallback", reason: "unsupported" }
}
