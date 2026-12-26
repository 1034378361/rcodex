import * as React from "react"
import { toast } from "@/components/ui/toast"
import {
  buildDeliverableFileName,
  checkDeliverableMentionGuard,
} from "@/office/office-mention-helpers"
import {
  downloadOfficeDeliverableBlob,
  fetchOfficeDeliverables,
  type OfficeDeliverableItem,
} from "@/office/office-sprint2-api"

const MENTION_DEBOUNCE_MS = 220
const EMPTY_CACHE_TTL_MS = 15_000

let emptyQueryCache: {
  items: OfficeDeliverableItem[]
  fetchedAt: number
} | null = null

/** 成果库发生新增/更新时主动清理空查询 15s 短缓存。 */
export function invalidateOfficeMentionCache(): void {
  emptyQueryCache = null
}

/**
 * 共享 `@` 成果库联想检索 Hook（首页 / 我的任务 / 协作群三端共用）：
 * - 220ms 防抖 + 空查询 15s 客户端短缓存；
 * - 自增请求序号 + AbortController（关面板/切词/卸载即中止并丢弃乱序响应）；
 * - 单次拉取 <= 12 条（协作群可截断渲染前 6 条）。
 */
export function useOfficeDeliverableMention({
  enabled,
  query,
  pageSize = 12,
}: {
  enabled: boolean
  query: string
  pageSize?: number
}) {
  const [items, setItems] = React.useState<OfficeDeliverableItem[]>([])
  const [loading, setLoading] = React.useState(false)
  const requestSeqRef = React.useRef(0)
  const abortRef = React.useRef<AbortController | null>(null)

  React.useEffect(() => {
    if (!enabled) {
      abortRef.current?.abort()
      abortRef.current = null
      setLoading(false)
      return
    }

    const cleanQuery = query.trim()
    if (!cleanQuery && emptyQueryCache && Date.now() - emptyQueryCache.fetchedAt < EMPTY_CACHE_TTL_MS) {
      setItems(emptyQueryCache.items.slice(0, pageSize))
      setLoading(false)
      return
    }

    const seq = ++requestSeqRef.current
    setLoading(true)

    const timer = window.setTimeout(() => {
      abortRef.current?.abort()
      const controller = new AbortController()
      abortRef.current = controller

      void fetchOfficeDeliverables({
        q: cleanQuery || undefined,
        page: 1,
        pageSize: Math.min(12, Math.max(1, pageSize)),
      })
        .then((page) => {
          if (controller.signal.aborted || seq !== requestSeqRef.current) return
          const next = page?.items ?? []
          if (!cleanQuery) {
            emptyQueryCache = { items: next, fetchedAt: Date.now() }
          }
          setItems(next.slice(0, pageSize))
        })
        .catch(() => {
          if (controller.signal.aborted || seq !== requestSeqRef.current) return
          setItems([])
        })
        .finally(() => {
          if (!controller.signal.aborted && seq === requestSeqRef.current) {
            setLoading(false)
          }
        })
    }, cleanQuery ? MENTION_DEBOUNCE_MS : 60)

    return () => {
      window.clearTimeout(timer)
      abortRef.current?.abort()
    }
  }, [enabled, query, pageSize])

  React.useEffect(() => {
    return () => {
      abortRef.current?.abort()
    }
  }, [])

  return { items, loading }
}

/**
 * 统一处理选中成果库条目后的前置校验、去重、非阻断占位挂载与鉴权下载。
 * 失败或超 20 MB 时撤掉占位卡并保留原草稿，绝不静默丢文件。
 */
export async function attachMentionedDeliverable(args: {
  item: OfficeDeliverableItem
  attachedArtifactIds: ReadonlySet<string>
  currentCount: number
  maxCount: number
  addLoadingItem: (id: string, fileName: string, controller: AbortController) => void
  removeLoadingItem: (id: string) => void
  onFileReady: (file: File, artifactId: string) => void
}): Promise<boolean> {
  const guard = checkDeliverableMentionGuard(args.item, args.attachedArtifactIds)
  if (guard === "already_attached") {
    toast.add({ title: "该文件已在附件栏中", type: "info" })
    return false
  }
  const fileName = buildDeliverableFileName(args.item.displayTitle, args.item.ext)
  if (guard === "oversized") {
    toast.add({
      title: `「${fileName}」超过 20 MB 附件上限，建议下载精简后再上传`,
      type: "warning",
    })
    return false
  }
  if (args.currentCount >= args.maxCount) {
    toast.add({ title: `单次最多添加 ${args.maxCount} 个附件`, type: "warning" })
    return false
  }

  const loadingId = `mld-${args.item.artifactId}-${Date.now().toString(36)}`
  const controller = new AbortController()
  args.addLoadingItem(loadingId, fileName, controller)

  try {
    const blob = await downloadOfficeDeliverableBlob(args.item.artifactId, controller.signal)
    if (controller.signal.aborted) return false
    if (!blob || blob.size === 0) {
      toast.add({ title: "原件暂无法读取，请稍后重试", type: "warning" })
      return false
    }
    if (blob.size > 20 * 1024 * 1024) {
      toast.add({
        title: `「${fileName}」超过 20 MB 附件上限，建议下载精简后再上传`,
        type: "warning",
      })
      return false
    }
    const file = new File([blob], fileName, {
      type: blob.type || "application/octet-stream",
      lastModified: Date.now(),
    })
    args.onFileReady(file, args.item.artifactId)
    return true
  } catch {
    if (!controller.signal.aborted) {
      toast.add({ title: "原件暂无法读取，请稍后重试", type: "warning" })
    }
    return false
  } finally {
    args.removeLoadingItem(loadingId)
  }
}
