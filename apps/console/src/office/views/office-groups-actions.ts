import { toast } from "@/components/ui/toast"
import { resolveGroupMemberByToken } from "@/lib/botgroup-delegation"
import {
  findMentionMatchesInText,
  isAllMentionToken,
  type BotGroupMentionMatcher,
} from "@/lib/botgroup-mention-matcher"
import {
  gatewayApi,
  type BotGroupMember,
  type BotGroupMessage,
  type TaskBot,
} from "@/lib/gateway-api"
import {
  LocalAttachBatchError,
  resolvePendingAttachmentsForSend,
} from "@/office/local-folders/office-local-folders-api"
import {
  createOfficeBotGroup,
  type OfficeBotGroupPublicItem,
} from "@/office/office-api"
import {
  fileToBase64,
  isIngestableOfficeFile,
  type useOfficeAttachments,
} from "@/office/office-attachments"
import { buildOfficeGroupMemberPayloads } from "@/office/office-group-helpers"
import type { OfficeBriefingQuote } from "@/office/office-handoff-types"
import { ingestOfficeDeliverable } from "@/office/office-sprint2-api"
import { invalidateOfficeMentionCache } from "@/office/use-office-deliverable-mention"

/** 员工群发送消息（乐观渲染 + 失败完整回滚草稿/附件/引用）。 */
export async function sendOfficeGroupMessage(opts: {
  groupId: string
  serialized?: { content: string; handles: string[] }
  overrideText?: string
  draft: string
  activeQuote: OfficeBriefingQuote | null
  anchorLock: { docTitle: string; hint: string; ownerBotId?: string } | null
  enrichedMembers: BotGroupMember[]
  mentionMatcher: BotGroupMentionMatcher
  attachments: ReturnType<typeof useOfficeAttachments>
  onOptimisticAdd: (msg: BotGroupMessage) => void
  onOptimisticReplace: (optimisticSeq: number, msg: BotGroupMessage) => void
  onOptimisticRollback: (optimisticSeq: number) => void
  onAfterSendClear: () => void
  onRefreshDeliverables: () => Promise<void>
  onLedgerDirty?: () => void
}): Promise<void> {
  const clean = (opts.overrideText ?? opts.serialized?.content ?? opts.draft).trim()
  const pendingItems = opts.attachments.items
  if (!clean && pendingItems.length === 0 && !opts.activeQuote) return

  const messageBody =
    clean || (opts.activeQuote ? "请各位专家结合以上汇报讨论" : "请各位专家查看并协作处理上传的附件")
  const mentionSet = new Set<string>()
  const addByToken = (token: string) => {
    if (isAllMentionToken(token)) {
      for (const m of opts.enrichedMembers) mentionSet.add(m.botId)
      return
    }
    const matched = resolveGroupMemberByToken(token, opts.enrichedMembers)
    if (matched) mentionSet.add(matched.botId)
  }
  if (opts.serialized?.handles) for (const h of opts.serialized.handles) addByToken(h)
  for (const m of findMentionMatchesInText(messageBody, opts.mentionMatcher)) addByToken(m.token)
  if (opts.anchorLock?.ownerBotId) mentionSet.add(opts.anchorLock.ownerBotId)

  const quotePrefix = opts.activeQuote
    ? `【引用：《${opts.activeQuote.title}》】\n${opts.activeQuote.content.slice(0, 1800)}\n\n`
    : ""
  const composedContent = opts.anchorLock
    ? `${quotePrefix}【针对 ${opts.anchorLock.docTitle} · ${opts.anchorLock.hint}】${messageBody}`
    : `${quotePrefix}${messageBody}`

  const optimisticSeq = Date.now()
  opts.onOptimisticAdd({
    seq: optimisticSeq,
    kind: "chat",
    senderType: "user",
    senderName: "我",
    content: composedContent,
    createdAt: new Date().toISOString(),
  })

  try {
    let uploadedAttachments: Awaited<ReturnType<typeof gatewayApi.uploadBotGroupAttachments>> | undefined
    if (pendingItems.length > 0) {
      const resolved = await resolvePendingAttachmentsForSend({
        items: pendingItems,
        targetScope: "botgroup",
        groupId: opts.groupId,
        uploadFiles: (files) => gatewayApi.uploadBotGroupAttachments(opts.groupId, files),
      })
      uploadedAttachments = resolved.uploaded
      for (const file of resolved.filesToIngest) {
        if (!isIngestableOfficeFile(file)) continue
        void fileToBase64(file)
          .then((contentBase64) =>
            ingestOfficeDeliverable({
              fileName: file.name,
              contentBase64,
              groupId: opts.groupId,
              sourceBotName: "用户上传",
            })
          )
          .then(() => {
            invalidateOfficeMentionCache()
            return opts.onRefreshDeliverables()
          })
          .catch(() => {})
      }
    }
    const res = await gatewayApi.sendBotGroupMessage(
      opts.groupId,
      composedContent,
      uploadedAttachments,
      mentionSet.size > 0 ? Array.from(mentionSet) : undefined
    )
    opts.onAfterSendClear()
    if (res.userMessage) opts.onOptimisticReplace(optimisticSeq, res.userMessage)
    opts.onLedgerDirty?.()
  } catch (err) {
    opts.onOptimisticRollback(optimisticSeq)
    if (err instanceof LocalAttachBatchError && err.failedItems.length > 0) {
      opts.attachments.setLocalFileErrors(err.failedItems)
    }
    toast.add({
      title:
        err instanceof LocalAttachBatchError
          ? `${err.message}，已为您保留草稿与其余附件`
          : "消息发送失败，已为您保留草稿与附件",
      type: "warning",
    })
  }
}

export async function uploadOfficeGroupFiles(groupId: string, files: File[]): Promise<number> {
  let count = 0
  for (const file of files) {
    if (!isIngestableOfficeFile(file)) continue
    try {
      const contentBase64 = await fileToBase64(file)
      const item = await ingestOfficeDeliverable({
        fileName: file.name,
        contentBase64,
        groupId,
        sourceBotName: "本地上传",
      })
      if (item) count += 1
    } catch {
      toast.add({ title: `「${file.name}」上传预览失败`, type: "warning" })
    }
  }
  return count
}

export async function createOfficeGroupFromBots(
  payload: { name: string; goal: string; memberBotIds: string[] },
  bots: TaskBot[]
): Promise<OfficeBotGroupPublicItem | null> {
  const members = buildOfficeGroupMemberPayloads(payload.memberBotIds, bots)
  return createOfficeBotGroup({ name: payload.name, description: payload.goal, members })
}

export async function saveOfficeGroupSettings(
  groupId: string,
  patch: { name: string; goal: string; memberBotIds: string[] },
  bots: TaskBot[],
  preferredLeadBotId?: string
): Promise<void> {
  const members = buildOfficeGroupMemberPayloads(
    patch.memberBotIds,
    bots,
    preferredLeadBotId
  )
  await gatewayApi.updateBotGroup(groupId, {
    name: patch.name,
    description: patch.goal,
    workspaceMode: "office_doc_only",
    members,
  })
}
