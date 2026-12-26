import { requestJson } from "@/lib/gateway-api"
import {
  sanitizePrecisionError,
  type PptSlideElementsResponse,
  type PrecisionEditCapabilities,
  type PrecisionMarkerSubmitItem,
  type PrecisionPrepareResponse,
  type PrecisionTargetScope,
} from "@/office/precision-edit/precision-edit-types"

/**
 * 办公模式「图片与 PPT 选中微调」轻量接口客户端（对齐 da295dd4c）。
 * - 独立于 office-sprint2-api.ts，保持零臃肿；
 * - 所有错误文案经过脱敏，绝不将路径或研发字段暴露到界面。
 */

export async function fetchPptSlideElements(
  artifactId: string,
  page: number,
  signal?: AbortSignal
): Promise<PptSlideElementsResponse | null> {
  try {
    const qs = new URLSearchParams({ page: String(Math.max(1, Math.round(page))) })
    const resp = await requestJson<PptSlideElementsResponse>(
      `/office/deliverables/${encodeURIComponent(artifactId)}/preview/ppt-elements?${qs.toString()}`,
      { method: "GET", signal }
    )
    if (!resp || !resp.ok) return null
    return resp
  } catch {
    return null
  }
}

export async function fetchPrecisionEditCapabilities(
  artifactId: string,
  signal?: AbortSignal
): Promise<PrecisionEditCapabilities> {
  try {
    const resp = await requestJson<PrecisionEditCapabilities & { ok?: boolean }>(
      `/office/deliverables/${encodeURIComponent(artifactId)}/edit-capabilities`,
      { method: "GET", signal }
    )
    return {
      imageEditConfigured: Boolean(resp?.imageEditConfigured),
      imageEditMode:
        resp?.imageEditMode === "inpaint_ready"
          ? "inpaint_ready"
          : "agent_regen_fallback",
      artifactId: resp?.artifactId,
      category: resp?.category,
      supportsElementHotspots: resp?.supportsElementHotspots,
      fallbackMode: resp?.fallbackMode,
    }
  } catch {
    return {
      imageEditConfigured: false,
      imageEditMode: "agent_regen_fallback",
    }
  }
}

export async function preparePrecisionEdit(
  artifactId: string,
  body: {
    targetScope: PrecisionTargetScope
    botId?: string
    groupId?: string
    markers: PrecisionMarkerSubmitItem[]
    globalNote?: string
  }
): Promise<PrecisionPrepareResponse> {
  try {
    const resp = await requestJson<PrecisionPrepareResponse & { userMessage?: string; message?: string }>(
      `/office/deliverables/${encodeURIComponent(artifactId)}/precision-edit/prepare`,
      {
        method: "POST",
        body: JSON.stringify(body),
      }
    )
    if (!resp || !resp.ok || !resp.jobId) {
      throw new Error(sanitizePrecisionError(resp?.userMessage || resp?.message))
    }
    return resp
  } catch (err) {
    const msg =
      err && typeof err === "object" && "message" in err
        ? String((err as { message?: unknown }).message ?? "")
        : ""
    throw new Error(sanitizePrecisionError(msg), { cause: err })
  }
}
