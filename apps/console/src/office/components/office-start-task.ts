import { toast } from "@/components/ui/toast"
import { gatewayApi } from "@/lib/gateway-api"
import type { HomeAssigneeTarget } from "@/office/components/office-home-starter"
import {
  LocalAttachBatchError,
  resolvePendingAttachmentsForSend,
} from "@/office/local-folders/office-local-folders-api"
import {
  fileToBase64,
  isIngestableOfficeFile,
  type useOfficeAttachments,
} from "@/office/office-attachments"
import {
  bindBotGroupLocalFolder,
  bindTaskBotLocalFolder,
  ensureDefaultOfficeAssistant,
} from "@/office/office-p1-api"
import { saveLastOfficeBotId } from "@/office/office-quick-hire"
import { ingestOfficeDeliverable } from "@/office/office-sprint2-api"
import { invalidateOfficeMentionCache } from "@/office/use-office-deliverable-mention"
import type { OfficeSettingsSection } from "@/office/views/office-settings-view"
import type { OfficeView } from "@/shells/shell-router"

/**
 * 执行首页/新任务派活（单聊自动惰性自举办公总助；群聊直发并可选绑定只读目录）。
 */
export async function executeOfficeStartTask(opts: {
  overrideText?: string
  promptDraft: string
  homeAssignee: HomeAssigneeTarget | null
  homePlanMode: boolean
  homeLocalFolderId?: string
  attachments: ReturnType<typeof useOfficeAttachments>
  onClearDraft: () => void
  onSelectGroup: (groupId: string) => void
  onSelectBot: (botId: string) => void
  onNavigate: (view: OfficeView, section?: OfficeSettingsSection) => void
  onRefreshLedger: () => void
}): Promise<void> {
  const clean = (opts.overrideText ?? opts.promptDraft).trim()
  const pendingItems = opts.attachments.items
  if (!clean && pendingItems.length === 0) return

  const promptText = clean || "请查看并处理我上传的附件"
  try {
    if (opts.homeAssignee?.kind === "group") {
      const targetGroupId = opts.homeAssignee.groupId
      if (opts.homeLocalFolderId) {
        void bindBotGroupLocalFolder(targetGroupId, opts.homeLocalFolderId).catch(() => {})
      }
      const { uploaded } = await resolvePendingAttachmentsForSend({
        items: pendingItems,
        targetScope: "botgroup",
        groupId: targetGroupId,
        uploadFiles: (files) => gatewayApi.uploadBotGroupAttachments(targetGroupId, files),
      })
      await gatewayApi.sendBotGroupMessage(targetGroupId, promptText, uploaded)
      opts.onSelectGroup(targetGroupId)
      opts.onClearDraft()
      opts.onRefreshLedger()
      opts.onNavigate("groups")
      return
    }

    let targetBotId = opts.homeAssignee?.kind === "employee" ? opts.homeAssignee.botId : ""
    let targetBotName = opts.homeAssignee?.kind === "employee" ? opts.homeAssignee.name : "办公总助"

    if (!targetBotId) {
      const ensured = await ensureDefaultOfficeAssistant()
      if (!ensured.ok || !ensured.bot) {
        toast.add({
          title:
            ensured.errorCode === "NO_MODEL_CONFIGURED"
              ? "请先配置一个模型服务后再开始任务"
              : ensured.userMessage || "暂时无法启动办公总助，请稍后重试",
          type: "warning",
        })
        if (ensured.errorCode === "NO_MODEL_CONFIGURED") {
          opts.onNavigate("settings", "model")
        }
        return
      }
      targetBotId = ensured.bot.id
      targetBotName = ensured.bot.name
    }

    if (opts.homeLocalFolderId) {
      void bindTaskBotLocalFolder(targetBotId, opts.homeLocalFolderId).catch(() => {})
    }

    const { uploaded, filesToIngest } = await resolvePendingAttachmentsForSend({
      items: pendingItems,
      targetScope: "taskbot",
      botId: targetBotId,
      uploadFiles: (files) => gatewayApi.uploadTaskBotAttachments(targetBotId, files),
    })
    await gatewayApi.sendTaskBotChat(
      targetBotId,
      promptText,
      undefined,
      uploaded,
      opts.homePlanMode ? { officePlanMode: true } : undefined
    )
    for (const file of filesToIngest) {
      if (!isIngestableOfficeFile(file)) continue
      void fileToBase64(file)
        .then((contentBase64) =>
          ingestOfficeDeliverable({
            fileName: file.name,
            contentBase64,
            sessionId: `taskbot:${targetBotId}`,
            sourceBotName: targetBotName,
          })
        )
        .then(() => invalidateOfficeMentionCache())
        .catch(() => {})
    }
    opts.onClearDraft()
    saveLastOfficeBotId(targetBotId)
    opts.onSelectBot(targetBotId)
    opts.onRefreshLedger()
    opts.onNavigate("workspace")
  } catch (err) {
    if (err instanceof LocalAttachBatchError && err.failedItems.length > 0) {
      opts.attachments.setLocalFileErrors(err.failedItems)
    }
    toast.add({
      title:
        err instanceof LocalAttachBatchError
          ? `${err.message}，已为您保留草稿与其余附件`
          : "暂时无法发送任务，已为您保留草稿与附件",
      type: "warning",
    })
  }
}
