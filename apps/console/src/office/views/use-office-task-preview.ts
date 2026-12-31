import * as React from "react"
import { toast } from "@/components/ui/toast"
import { officeHtmlFileName, taskHtmlSource, type OfficeHtmlSource } from "@/lib/office-html-preview"
import type { FileLinkContext } from "@/lib/session-returned-attachments"
import { gatewayApi, requestBlob } from "@/lib/gateway-api"
import {
  isOfficeTaskBotPreviewable,
  OFFICE_TASKBOT_PREVIEW_MAX_BYTES,
  sanitizeOfficePreviewErrorMessage,
  type OfficeTaskBotFilePreviewRequest,
} from "@/lib/office-taskbot-preview-helpers"
import {
  OFFICE_LAPTOP_MIN_VIEWPORT,
  readOfficePreviewPreference,
  writeOfficePreviewPreference,
} from "@/office/lib/office-layout-state"
import type { OfficeTagCount } from "@/office/office-api"
import {
  fileToBase64,
  isIngestableOfficeFile,
  triggerOfficeBlobDownload,
} from "@/office/office-attachments"
import { isSameDeliverableSnapshot } from "@/office/office-handoff-types"
import type { MessageDeliverableRef } from "@/office/office-p1-api"
import {
  fetchOfficeDeliverables,
  importTaskBotFileToOfficeDeliverable,
  ingestOfficeDeliverable,
  updateOfficeDeliverableTags,
  type OfficeDeliverableItem,
} from "@/office/office-sprint2-api"
import { invalidateOfficeMentionCache } from "@/office/use-office-deliverable-mention"

function extractFileNameFromHref(href: string, label: string): string {
  const cleaned = String(href || label || "")
    .trim()
    .replace(/^file:\/\//i, "")
    .replace(/[?#].*$/, "")
    .replace(/:\d+(?::\d+)?$/, "")
  return cleaned.split(/[/\\]/).pop() || label || ""
}

/**
 * 1v1 对话按需预览与交付物状态管理（PRD-34 Phase 1）。
 * - 默认收起（0px）；手动收起后新产物到达绝不强行抢屏，仅点亮未读与顶栏 +N；
 * - 复用 PATROL-81 localStorage 偏好键与脏值容错。
 */
export function useOfficeTaskPreview(opts: {
  activeBotId: string
  activeBotName?: string
  activeBotIdRef: React.MutableRefObject<string>
  onPreviewOpenChange?: (open: boolean) => void
}) {
  const { activeBotId, activeBotName, activeBotIdRef, onPreviewOpenChange } = opts
  const [htmlSource, setHtmlSource] = React.useState<OfficeHtmlSource | null>(null)
  const [deliverables, setDeliverables] = React.useState<OfficeDeliverableItem[]>([])
  const [availableTags, setAvailableTags] = React.useState<OfficeTagCount[]>([])
  const [deliverablesLoading, setDeliverablesLoading] = React.useState(false)
  const [activePreviewId, setActivePreviewId] = React.useState("")
  const [unreadIds, setUnreadIds] = React.useState<Set<string>>(() => new Set())
  const [newCollectedCount, setNewCollectedCount] = React.useState(0)
  const [previewExpanded, setPreviewExpanded] = React.useState<boolean>(() =>
    typeof window !== "undefined" &&
    window.innerWidth >= OFFICE_LAPTOP_MIN_VIEWPORT &&
    readOfficePreviewPreference() === "expanded"
  )
  const [mobilePreviewOpen, setMobilePreviewOpen] = React.useState(false)
  const seenDeliverableIdsRef = React.useRef<Set<string>>(new Set())

  React.useEffect(() => {
    onPreviewOpenChange?.(previewExpanded)
  }, [previewExpanded, onPreviewOpenChange])

  const expandPreview = React.useCallback((persist = false) => {
    setPreviewExpanded(true)
    if (persist) writeOfficePreviewPreference("expanded")
  }, [])

  const collapsePreview = React.useCallback((persist = false) => {
    setPreviewExpanded(false)
    setMobilePreviewOpen(false)
    if (persist) writeOfficePreviewPreference("collapsed")
  }, [])

  const openPreviewSurface = React.useCallback(() => {
    const isMobile = typeof window !== "undefined" && window.innerWidth < 1024
    if (isMobile) setMobilePreviewOpen(true)
    else expandPreview(true)
  }, [expandPreview])

  const resetForBotSwitch = React.useCallback(() => {
    setHtmlSource(null)
    seenDeliverableIdsRef.current = new Set()
    setDeliverables([])
    setActivePreviewId("")
    setUnreadIds(new Set())
    setNewCollectedCount(0)
    const keepExpanded =
      typeof window !== "undefined" &&
      window.innerWidth >= OFFICE_LAPTOP_MIN_VIEWPORT &&
      readOfficePreviewPreference() === "expanded"
    setPreviewExpanded(keepExpanded)
    setMobilePreviewOpen(false)
  }, [])

  const loadDeliverables = React.useCallback(
    async (botId: string, loadOpts?: { silent?: boolean; signal?: AbortSignal }) => {
      if (!botId) {
        setDeliverables([])
        setActivePreviewId("")
        return []
      }
      if (!loadOpts?.silent) setDeliverablesLoading(true)
      try {
        const page = await fetchOfficeDeliverables({ botId, page: 1, pageSize: 20 })
        if (loadOpts?.signal?.aborted || activeBotIdRef.current !== botId) return []
        const items = page?.items ?? []
        if (page?.availableTags) setAvailableTags(page.availableTags)

        const prevSeen = seenDeliverableIdsRef.current
        const isInitialLoad = prevSeen.size === 0
        const freshIds: string[] = []
        for (const it of items) {
          if (!prevSeen.has(it.artifactId)) {
            if (!isInitialLoad) freshIds.push(it.artifactId)
            prevSeen.add(it.artifactId)
          }
        }
        setDeliverables((prev) => (isSameDeliverableSnapshot(prev, items) ? prev : items))
        if (freshIds.length > 0 && loadOpts?.silent) {
          // Click-to-Open 平静防抢屏：一律不自动弹开右侧预览，仅标「新」与顶栏 +N 微点
          setUnreadIds((prev) => {
            const next = new Set(prev)
            for (const id of freshIds) next.add(id)
            return next
          })
          setNewCollectedCount((c) => c + freshIds.length)
        }
        setActivePreviewId((prev) => {
          if (prev && items.some((i) => i.artifactId === prev)) return prev
          return items[0]?.artifactId ?? ""
        })
        return items
      } catch {
        return []
      } finally {
        if (!loadOpts?.silent && !loadOpts?.signal?.aborted) {
          setDeliverablesLoading(false)
        }
      }
    },
    [activeBotIdRef]
  )

  const openArtifactCard = React.useCallback(
    (ref: MessageDeliverableRef, isMobile: boolean) => {
      setActivePreviewId(ref.artifactId)
      setUnreadIds((prev) => {
        if (!prev.has(ref.artifactId)) return prev
        const next = new Set(prev)
        next.delete(ref.artifactId)
        return next
      })
      setNewCollectedCount(0)
      if (!deliverables.some((d) => d.artifactId === ref.artifactId) && activeBotId) {
        void loadDeliverables(activeBotId, { silent: true })
      }
      if (isMobile) {
        setMobilePreviewOpen(true)
      } else {
        expandPreview(true)
      }
    },
    [activeBotId, deliverables, expandPreview, loadDeliverables]
  )

  const downloadArtifactCard = React.useCallback(async (ref: MessageDeliverableRef) => {
    try {
      const blob = await requestBlob(`/office/deliverables/${encodeURIComponent(ref.artifactId)}/download`)
      triggerOfficeBlobDownload(blob, ref.fileName || ref.displayTitle)
    } catch {
      toast.add({ title: "下载失败，请稍后重试", type: "error" })
    }
  }, [])

  const handleOpenPreviewRequest = React.useCallback(
    async (req: OfficeTaskBotFilePreviewRequest) => {
      if (req.sizeBytes && req.sizeBytes > OFFICE_TASKBOT_PREVIEW_MAX_BYTES) {
        toast.add({ title: "文件超出 20 MB 在线预览上限，请直接下载查看", type: "warning" })
        return
      }
      // 同名原件必须按附件 ID 或当前消息解析，不能按成果库标题猜测。
      const html = taskHtmlSource(req)
      if (html) {
        setHtmlSource(html)
        return
      }
      const targetName = (req.displayName || req.relativePath || "").toLowerCase()
      const matchedLocal = deliverables.find(
        (d) => targetName && d.displayTitle.toLowerCase() === targetName
      )
      if (matchedLocal) {
        setActivePreviewId(matchedLocal.artifactId)
        openPreviewSurface()
        return
      }
      try {
        let imported: OfficeDeliverableItem | null = null
        if (req.relativePath.trim()) {
          try {
            const res = await importTaskBotFileToOfficeDeliverable({
              botId: req.botId,
              scope: req.scope,
              relativePath: req.relativePath,
              displayName: req.displayName,
            })
            imported = res.item
          } catch (err) {
            if (!req.attachmentId) throw err
          }
        }
        if (!imported && req.attachmentId) {
          const blob = await gatewayApi.downloadTaskBotAttachment(req.botId, req.attachmentId)
          if (blob.size > OFFICE_TASKBOT_PREVIEW_MAX_BYTES) {
            throw new Error("文件超出 20 MB 在线预览上限，请直接下载查看")
          }
          const fileName = req.displayName?.trim() || "document"
          const base64 = await fileToBase64(new File([blob], fileName, { type: blob.type }))
          imported = await ingestOfficeDeliverable({
            fileName,
            displayTitle: fileName,
            contentBase64: base64,
            sessionId: `taskbot:${req.botId}`,
            sourceBotName: activeBotName || "数字员工",
            originLabel: activeBotName || "数字员工",
          })
        }
        if (!imported) throw new Error("未获取到文件预览信息")
        seenDeliverableIdsRef.current.add(imported.artifactId)
        setDeliverables((prev) =>
          prev.some((i) => i.artifactId === imported!.artifactId) ? prev : [imported!, ...prev]
        )
        invalidateOfficeMentionCache()
        setActivePreviewId(imported.artifactId)
        openPreviewSurface()
      } catch (err) {
        toast.add({
          title: sanitizeOfficePreviewErrorMessage(err, "暂时无法在线预览该文件，请稍后重试"),
          type: "error",
        })
      }
    },
    [activeBotName, deliverables, openPreviewSurface]
  )

  const handleOpenFileLink = React.useCallback(
    (href: string, label: string, context?: FileLinkContext) => {
      if (!activeBotId) return
      const name = officeHtmlFileName(href)
      if (name) {
        setHtmlSource({ kind: "task", botId: activeBotId, href, name, messageId: context?.messageId, threadId: context?.threadId })
        return
      }
      const cleanName = extractFileNameFromHref(href, label)
      if (!isOfficeTaskBotPreviewable(cleanName)) {
        toast.add({ title: "该文件格式暂不支持在线预览", type: "info" })
        return
      }
      void (async () => {
        try {
          const resolved = await gatewayApi.resolveTaskBotFileLink(activeBotId, href, undefined, context?.messageId, context?.threadId)
          const file = resolved.file
          if (!file || file.scope === "external") throw new Error("未定位到对应文件")
          await handleOpenPreviewRequest({
            botId: activeBotId,
            scope: file.scope,
            relativePath: file.relativePath,
            displayName: file.displayName || label || cleanName,
            sizeBytes: file.size,
          })
        } catch (err) {
          toast.add({
            title: sanitizeOfficePreviewErrorMessage(err, "暂时无法打开该文件，请稍后重试"),
            type: "error",
          })
        }
      })()
    },
    [activeBotId, handleOpenPreviewRequest]
  )

  const handleUploadToPreview = React.useCallback(
    async (files: File[]) => {
      if (!activeBotId) return
      const valid = files.filter(isIngestableOfficeFile)
      if (valid.length === 0) return
      try {
        let lastId = ""
        for (const file of valid) {
          const contentBase64 = await fileToBase64(file)
          const item = await ingestOfficeDeliverable({
            fileName: file.name,
            contentBase64,
            sessionId: `taskbot:${activeBotId}`,
            sourceBotName: activeBotName || "用户上传",
          })
          if (item?.artifactId) lastId = item.artifactId
        }
        invalidateOfficeMentionCache()
        await loadDeliverables(activeBotId, { silent: true })
        if (lastId) {
          setActivePreviewId(lastId)
          openPreviewSurface()
        }
        toast.add({ title: "文件已上传并可预览", type: "success" })
      } catch {
        toast.add({ title: "上传失败，请稍后重试", type: "error" })
      }
    },
    [activeBotId, activeBotName, loadDeliverables, openPreviewSurface]
  )

  const handleUpdateTags = React.useCallback(async (artifactId: string, nextTags: string[]) => {
    try {
      const res = await updateOfficeDeliverableTags(artifactId, nextTags)
      if (!res.ok) return
      setAvailableTags(res.availableTags)
      setDeliverables((prev) =>
        prev.map((d) => (d.artifactId === artifactId ? { ...d, projectTags: nextTags } : d))
      )
    } catch {
      toast.add({ title: "标签保存失败，请稍后重试", type: "error" })
    }
  }, [])

  return {
    deliverables,
    setDeliverables,
    availableTags,
    deliverablesLoading,
    activePreviewId,
    setActivePreviewId,
    unreadIds,
    setUnreadIds,
    newCollectedCount,
    setNewCollectedCount,
    previewExpanded,
    mobilePreviewOpen,
    setMobilePreviewOpen,
    seenDeliverableIdsRef,
    expandPreview,
    collapsePreview,
    resetForBotSwitch,
    loadDeliverables,
    openArtifactCard,
    downloadArtifactCard,
    htmlSource, setHtmlSource,
    handleOpenPreviewRequest,
    handleOpenFileLink,
    handleUploadToPreview,
    handleUpdateTags,
  }
}
