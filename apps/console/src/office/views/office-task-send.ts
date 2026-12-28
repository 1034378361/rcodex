import { toast } from "@/components/ui/toast"
import { gatewayApi } from "@/lib/gateway-api"
import { sanitizeOfficePreviewErrorMessage } from "@/lib/office-taskbot-preview-helpers"
import {
  LocalAttachBatchError,
  resolvePendingAttachmentsForSend,
} from "@/office/local-folders/office-local-folders-api"
import {
  fileToBase64,
  isIngestableOfficeFile,
  type useOfficeAttachments,
} from "@/office/office-attachments"
import type { OfficeBriefingQuote } from "@/office/office-handoff-types"
import { ingestOfficeDeliverable } from "@/office/office-sprint2-api"
import { invalidateOfficeMentionCache } from "@/office/use-office-deliverable-mention"

/**
 * 1v1 对话发送消息、附件上传与自动收录（从 OfficeTaskView 抽离以遵守单文件行数上限）。
 */
export async function sendOfficeTaskMessage(opts: {
  activeBotId: string
  activeBotName?: string
  effectiveModelConfigured: boolean
  overrideText?: string
  draft: string
  activeQuote: OfficeBriefingQuote | null
  effectivePlanMode: boolean
  attachments: ReturnType<typeof useOfficeAttachments>
  onOpenModelSettings: () => void
  onAfterSendClear: () => void
  onRefreshChat: () => Promise<void>
  onRefreshDeliverables: () => void
  onLedgerDirty?: () => void
}): Promise<boolean> {
  if (!opts.activeBotId) return false
  if (!opts.effectiveModelConfigured) {
    toast.add({ title: "请先配置模型服务后开始对话", type: "info" })
    opts.onOpenModelSettings()
    return false
  }
  const baseText = (opts.overrideText ?? opts.draft).trim()
  const pendingItems = opts.attachments.items
  if (!baseText && pendingItems.length === 0) return false

  const finalText = opts.activeQuote
    ? `【引用：《${opts.activeQuote.title}》】\n${opts.activeQuote.content.slice(0, 1800)}\n\n${baseText || "请基于以上内容继续帮我分析。"}`
    : baseText || "请查看并处理我上传的附件"

  try {
    const { uploaded, filesToIngest } = await resolvePendingAttachmentsForSend({
      items: pendingItems,
      targetScope: "taskbot",
      botId: opts.activeBotId,
      uploadFiles: (files) => gatewayApi.uploadTaskBotAttachments(opts.activeBotId, files),
    })
    await gatewayApi.sendTaskBotChat(
      opts.activeBotId,
      finalText,
      undefined,
      uploaded,
      opts.effectivePlanMode ? { officePlanMode: true } : undefined
    )
    for (const file of filesToIngest) {
      if (!isIngestableOfficeFile(file)) continue
      void fileToBase64(file)
        .then((contentBase64) =>
          ingestOfficeDeliverable({
            fileName: file.name,
            contentBase64,
            sessionId: `taskbot:${opts.activeBotId}`,
            sourceBotName: opts.activeBotName || "数字员工",
          })
        )
        .then(() => {
          invalidateOfficeMentionCache()
          opts.onRefreshDeliverables()
        })
        .catch(() => {})
    }
    if (!opts.overrideText) opts.onAfterSendClear()
    await opts.onRefreshChat()
    opts.onLedgerDirty?.()
    return true
  } catch (err) {
    if (err instanceof LocalAttachBatchError) {
      if (err.failedItems.length > 0) opts.attachments.setLocalFileErrors(err.failedItems)
      toast.add({ title: `${err.message}，已为您保留草稿与其余附件`, type: "warning" })
    } else {
      toast.add({
        title: sanitizeOfficePreviewErrorMessage(err, "发送失败，请稍后重试"),
        type: "error",
      })
    }
    return false
  }
}
