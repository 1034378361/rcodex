import type { BatchPinnedActionResponse } from "./memory-api.ts"

export interface PartitionedPinnedBatchResult {
  succeededIds: string[]
  versionById: Map<string, number>
  skipped: BatchPinnedActionResponse["skipped"]
  currentVersionBySkippedId: Map<string, number>
  outcome: "all_succeeded" | "partial_skipped" | "all_skipped"
  firstSkippedMessage: string
}

/**
 * 将后端 batch-pinned-action 响应严格分流为成功与跳过两类，
 * 杜绝将 skipped / 护栏拦截误判为成功并确保撤销使用后端返回的最新 version。
 */
export function partitionPinnedActionResponse(
  res: BatchPinnedActionResponse,
): PartitionedPinnedBatchResult {
  const succeeded = Array.isArray(res.succeeded) ? res.succeeded : []
  const skipped = Array.isArray(res.skipped) ? res.skipped : []
  const succeededIds: string[] = []
  const versionById = new Map<string, number>()
  const currentVersionBySkippedId = new Map<string, number>()

  for (const item of succeeded) {
    if (!item?.id) continue
    succeededIds.push(item.id)
    if (typeof item.version === "number" && Number.isFinite(item.version)) {
      versionById.set(item.id, item.version)
    }
  }

  for (const item of skipped) {
    if (
      item?.id &&
      typeof item.currentVersion === "number" &&
      Number.isFinite(item.currentVersion)
    ) {
      currentVersionBySkippedId.set(item.id, item.currentVersion)
    }
  }

  const outcome: PartitionedPinnedBatchResult["outcome"] =
    succeededIds.length === 0
      ? "all_skipped"
      : skipped.length > 0
        ? "partial_skipped"
        : "all_succeeded"

  return {
    succeededIds,
    versionById,
    skipped,
    currentVersionBySkippedId,
    outcome,
    firstSkippedMessage: skipped[0]?.message?.trim() || "",
  }
}
