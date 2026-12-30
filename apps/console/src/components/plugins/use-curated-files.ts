import * as React from "react"
import {
  listBotGroupCuratedFiles,
  type CuratedGroupFileCategory,
  type CuratedGroupFileSourceFilter,
  type CuratedGroupFilesResponse,
} from "@/lib/botgroup-curated-files-api"

export interface FileFilters {
  source: CuratedGroupFileSourceFilter
  category: CuratedGroupFileCategory
  query: string
}
export const initialFilters: FileFilters = { source: "all", category: "all", query: "" }

export function useCuratedFiles(groupId: string) {
  const [filters, setFilters] = React.useState(initialFilters)
  const [page, setPage] = React.useState<CuratedGroupFilesResponse>()
  const [refresh, reload] = React.useReducer((n) => n + 1, 0)
  const [status, setStatus] = React.useState<"loading" | "ready" | "error" | "more" | "retry">("loading")
  const requestSeq = React.useRef(0)
  const pending = React.useRef<AbortController | null>(null)
  const { source, category, query } = filters

  const request = React.useCallback(
    async (cursor?: string) => {
      if (pending.current) return
      const controller = new AbortController()
      pending.current = controller
      const seq = ++requestSeq.current
      if (cursor) setStatus("more")
      try {
        const result = await listBotGroupCuratedFiles(groupId, {
          source,
          category,
          q: query,
          limit: 50,
          cursor,
          signal: controller.signal,
        })
        if (seq !== requestSeq.current) return
        // 降级节点不能按当前页伪造全量来源计数。
        if (!result.sourceCounts && source !== "all") {
          setFilters((prev) => ({ ...prev, source: "all" }))
          return
        }
        if (cursor && cursor === result.nextCursor) throw new Error("Repeated cursor")
        setPage((prev) => {
          if (!cursor || !prev) return result
          const seen = new Set(prev.items.map((item) => item.id))
          return { ...result, items: prev.items.concat(result.items.filter((item) => !seen.has(item.id))) }
        })
        setStatus("ready")
      } catch {
        if (seq === requestSeq.current) setStatus(cursor ? "retry" : "error")
      } finally {
        if (pending.current === controller) pending.current = null
      }
    },
    [groupId, category, source, query]
  )

  React.useLayoutEffect(() => {
    setStatus("loading")
    // 保留上次成功的预览，首屏响应到达前不允许用旧游标翻页。
    setPage((prev) => prev && { ...prev, nextCursor: null })
    const timer = window.setTimeout(() => void request(), query.trim() ? 180 : 0)
    return () => {
      clearTimeout(timer)
      requestSeq.current++
      pending.current?.abort()
      pending.current = null
    }
  }, [request, refresh, query])

  const more = React.useCallback(() => {
    if (page?.nextCursor && (status === "ready" || status === "retry")) void request(page.nextCursor)
  }, [page, status, request])

  return { filters, setFilters, page, status, reload, more, setPage }
}
