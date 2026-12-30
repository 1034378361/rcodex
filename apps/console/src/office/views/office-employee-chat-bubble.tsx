import * as React from "react"
import {
  ArrowUpRightIcon,
  BookmarkPlusIcon,
  CheckIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  HeadphonesIcon,
  ImageIcon,
  PresentationIcon,
} from "lucide-react"
import { MarkdownContent } from "@/components/markdown-content"
import { CopyMorphButton } from "@/components/ui/motion/morph-button"
import { copyTextToClipboard } from "@/lib/clipboard-files"
import {
  gatewayApi,
  type TaskBot,
  type TaskBotAttachment,
  type TaskBotChatMessage,
} from "@/lib/gateway-api"
import {
  extractOfficeTaskBotFileExt,
  inferBotAttachmentScope,
  isOfficeTaskBotPreviewable,
  type OfficeTaskBotFilePreviewRequest,
} from "@/lib/office-taskbot-preview-helpers"
import { OfficeEmployeeAvatar } from "@/office/office-employee-avatar"
import { OfficeArtifactCardList } from "@/office/components/office-artifact-card"
import type { MessageDeliverableRef } from "@/office/office-p1-api"
import { inferExpertBadge } from "@/office/office-group-helpers"
import { OfficePlanConfirmBar } from "@/office/office-plan-widgets"
import { OfficeProcessCard } from "@/office/office-process-card"
import {
  mapTaskBotStepsToOfficeProcess,
  type TaskBotLiveStepLike,
} from "@/office/office-process-mapper"
import { formatOfficeUserMessageDisplay } from "@/office/precision-edit/precision-edit-types"
import { cn } from "@/lib/utils"

function formatShortTime(iso?: string): string {
  if (!iso) return ""
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ""
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`
}

function getFileChipMeta(ext: string): {
  label: string
  toneClass: string
  Icon: typeof FileTextIcon
} {
  if (ext === "xlsx" || ext === "xls" || ext === "csv") {
    return {
      label: ext.toUpperCase(),
      toneClass: "bg-[var(--office-badge-finance-bg)] text-[var(--office-badge-finance-ink)]",
      Icon: FileSpreadsheetIcon,
    }
  }
  if (ext === "pptx" || ext === "ppt") {
    return {
      label: ext.toUpperCase(),
      toneClass: "bg-[var(--office-badge-slides-bg)] text-[var(--office-badge-slides-ink)]",
      Icon: PresentationIcon,
    }
  }
  if (ext === "png" || ext === "jpg" || ext === "jpeg" || ext === "webp" || ext === "pdf") {
    return {
      label: ext.toUpperCase(),
      toneClass: "bg-[var(--office-badge-visual-bg)] text-[var(--office-badge-visual-ink)]",
      Icon: ImageIcon,
    }
  }
  return {
    label: (ext || "FILE").toUpperCase(),
    toneClass: "bg-[var(--office-badge-legal-bg)] text-[var(--office-badge-legal-ink)]",
    Icon: FileTextIcon,
  }
}

export interface OfficeEmployeeChatBubbleProps {
  bot: TaskBot
  threadId?: string
  message: TaskBotChatMessage
  isLatestTurn: boolean
  isRunning: boolean
  saved: boolean
  planConfirmed: boolean
  confirmingPlan: boolean
  onOpenFileLink: (href: string, label: string, context?: import("@/lib/session-returned-attachments").FileLinkContext) => void
  onOpenAttachment: (req: OfficeTaskBotFilePreviewRequest) => void
  onPlayBriefing?: (content: string) => void
  onSaveDeliverable: (messageId: string, content: string) => void
  onConfirmPlan: (messageId: string) => void
  onRevisePlan: () => void
  activeArtifactId?: string
  unreadArtifactIds?: ReadonlySet<string>
  previewEnabled?: boolean
  canSaveArtifactToFolder?: boolean
  onPreviewArtifact?: (item: MessageDeliverableRef) => void
  onDownloadArtifact?: (item: MessageDeliverableRef) => void
  onSaveArtifactToFolder?: (item: MessageDeliverableRef) => void
}

/**
 * 纯净办公版 1v1 员工消息气泡（严格 3 要素头：头像/徽章 + 员工名 + 时间）。
 * 彻底清零 model、provider、reasoningEffort、usage、tok/s、Shell 原文与物理路径。
 */
export function OfficeEmployeeChatBubble({
  bot,
  threadId,
  message,
  isLatestTurn,
  isRunning,
  saved,
  planConfirmed,
  confirmingPlan,
  onOpenFileLink,
  onOpenAttachment,
  onPlayBriefing,
  onSaveDeliverable,
  onConfirmPlan,
  onRevisePlan,
  activeArtifactId,
  unreadArtifactIds,
  previewEnabled = true,
  canSaveArtifactToFolder = false,
  onPreviewArtifact,
  onDownloadArtifact,
  onSaveArtifactToFolder,
}: OfficeEmployeeChatBubbleProps) {
  const isUser = message.role === "user"
  const [historySteps, setHistorySteps] = React.useState<TaskBotLiveStepLike[] | null>(null)
  const [loadingHistory, setLoadingHistory] = React.useState(false)
  const [historyExpanded, setHistoryExpanded] = React.useState(false)

  const handleLoadHistoryProcess = React.useCallback(() => {
    const turnId = message.processTurnId
    if (!turnId || historySteps || loadingHistory) {
      setHistoryExpanded((v) => !v)
      return
    }
    setHistoryExpanded(true)
    setLoadingHistory(true)
    const ac = new AbortController()
    void gatewayApi
      .getTaskBotProcess(bot.id, turnId, 0, ac.signal)
      .then((page) => {
        const mapped: TaskBotLiveStepLike[] = Array.isArray(page?.events)
          ? page.events.map((ev, idx) => ({
              id: `ev-${ev.seq ?? idx}`,
              kind: String((ev as { kind?: string }).kind ?? "tool"),
              title: String(
                (ev as { title?: string; text?: string }).title ??
                  (ev as { text?: string }).text ??
                  ""
              ),
              status: "done",
              timestamp: (ev as { at?: string }).at,
            }))
          : []
        setHistorySteps(mapped)
      })
      .catch(() => {
        setHistorySteps([])
      })
      .finally(() => {
        setLoadingHistory(false)
      })
  }, [bot.id, historySteps, loadingHistory, message.processTurnId])

  const attachments = Array.isArray(message.attachments) ? message.attachments : []

  if (isUser) {
    return (
      <div className="flex flex-col items-end gap-1.5">
        <div className="max-w-[85%] rounded-2xl bg-[var(--office-primary)] px-4 py-2.5 text-[14px] leading-[1.6] text-[var(--office-primary-fg)]">
          <div className="whitespace-pre-wrap break-words">
            {formatOfficeUserMessageDisplay(message.content)}
          </div>
        </div>
        {attachments.length > 0 && (
          <div className="flex max-w-[85%] flex-wrap justify-end gap-1.5">
            {attachments.map((att: TaskBotAttachment) => {
              const ext = extractOfficeTaskBotFileExt(att.originalName)
              const meta = getFileChipMeta(ext)
              const Icon = meta.Icon
              return (
                <button
                  key={att.id}
                  type="button"
                  onClick={() =>
                    onOpenAttachment({
                      botId: bot.id,
                      scope: inferBotAttachmentScope(att.relativePath),
                      relativePath: att.relativePath ?? "",
                      displayName: att.originalName,
                      attachmentId: att.id,
                      sizeBytes: att.size,
                    })
                  }
                  className="inline-flex max-w-full items-center gap-2 rounded-xl bg-[var(--office-card)] px-2.5 py-1.5 text-xs text-[var(--office-fg)] shadow-2xs transition-colors hover:bg-[var(--office-card-warm)] max-sm:min-h-[44px]"
                >
                  <span
                    className={cn(
                      "inline-flex size-5 shrink-0 items-center justify-center rounded-md",
                      meta.toneClass
                    )}
                  >
                    <Icon className="size-3" />
                  </span>
                  <span className="max-w-[180px] truncate font-medium">{att.originalName}</span>
                </button>
              )
            })}
          </div>
        )}
      </div>
    )
  }

  const adaptedProcess = historySteps
    ? mapTaskBotStepsToOfficeProcess(historySteps, message.plan, "completed")
    : null
  const showPlanConfirm =
    message.officePlanMode === true &&
    !isRunning &&
    isLatestTurn &&
    message.content.trim().length > 0
  const showInlinePlanConfirm = showPlanConfirm || (message.officePlanMode === true && planConfirmed)

  return (
    <div className="flex flex-col items-start">
      {/* 严格 3 要素消息头：头像/徽章 + 员工名 + 简洁时间 */}
      <div className="mb-1.5 flex items-center gap-2">
        <OfficeEmployeeAvatar
          avatar={bot.avatar}
          seed={bot.id}
          badge={inferExpertBadge(`${bot.name} ${bot.description ?? ""}`)}
          small
        />
        <span className="text-xs font-semibold text-[var(--office-fg)]">{bot.name}</span>
        {message.createdAt && (
          <span className="text-[11px] text-[var(--office-fg-muted)] tabular-nums">
            {formatShortTime(message.createdAt)}
          </span>
        )}
      </div>

      {/* 按需折叠展开历史步骤摘要（零首屏 N+1 拉取） */}
      {message.processTurnId && !isRunning && (
        <div className="mb-2 w-full max-w-[94%]">
          {!historyExpanded ? (
            <button
              type="button"
              onClick={handleLoadHistoryProcess}
              className="inline-flex h-7 items-center gap-1.5 rounded-full bg-[var(--office-muted)] px-2.5 text-[11px] font-medium text-[var(--office-fg-secondary)] transition-colors hover:bg-[var(--office-hover)] hover:text-[var(--office-fg)] max-sm:min-h-[44px]"
            >
              <CheckIcon className="size-3 text-[var(--success)]" />
              <span>查看处理步骤</span>
            </button>
          ) : loadingHistory ? (
            <div className="text-[11px] text-[var(--office-fg-muted)]">正在加载步骤…</div>
          ) : adaptedProcess && adaptedProcess.steps.length > 0 ? (
            <OfficeProcessCard
              steps={adaptedProcess.steps.map((s) => ({
                id: s.id,
                kind: s.kind as "tool" | "reasoning" | "file" | "approval" | "error",
                title: s.title ?? "",
                detail: s.detail,
                status:
                  s.status === "error"
                    ? "error"
                    : s.status === "running"
                      ? "running"
                      : "done",
                timestamp: s.timestamp,
              }))}
              planSteps={adaptedProcess.planSteps.map((s) => ({
                step: s.step,
                status:
                  s.status === "completed"
                    ? "completed"
                    : s.status === "in_progress" || s.status === "running"
                      ? "inProgress"
                      : "pending",
              }))}
              isLiveTurn={false}
              sessionStatus="completed"
            />
          ) : (
            <button
              type="button"
              onClick={() => setHistoryExpanded(false)}
              className="text-[11px] text-[var(--office-fg-muted)] hover:underline"
            >
              收起步骤
            </button>
          )}
        </div>
      )}

      {/* 员工回复正文：去灰盒直排暖纸/暖炭 L1 画布，提升长文与表格通透度 */}
      <div className="w-full max-w-[96%] py-0.5 text-[14.5px] leading-[1.72] text-[var(--office-fg)] [&_a]:font-medium [&_a]:text-[var(--office-vermilion-text)] [&_a]:underline [&_a]:decoration-[var(--office-vermilion)]/40 [&_a]:underline-offset-2">
        <MarkdownContent
          imageBotId={bot.id}
          previewShell="office"
          messageId={message.id}
          threadId={threadId}
          content={message.content}
          onOpenFileLink={onOpenFileLink}
        />

        {/* 对话内权威结构化成品卡片（MessageDeliverableRef[]） */}
        {Array.isArray(message.deliverables) && message.deliverables.length > 0 && (
          <OfficeArtifactCardList
            items={message.deliverables}
            truncated={message.deliverablesTruncated}
            activeArtifactId={activeArtifactId}
            unreadIds={unreadArtifactIds}
            previewEnabled={previewEnabled}
            canSaveToFolder={canSaveArtifactToFolder}
            onPreview={(item) => {
              if (onPreviewArtifact) {
                onPreviewArtifact(item)
              } else {
                onOpenAttachment({
                  botId: bot.id,
                  scope: "workspace",
                  relativePath: item.fileName,
                  displayName: item.displayTitle,
                  sizeBytes: item.sizeBytes,
                })
              }
            }}
            onDownload={(item) => {
              if (onDownloadArtifact) {
                onDownloadArtifact(item)
              } else {
                onOpenAttachment({
                  botId: bot.id,
                  scope: "workspace",
                  relativePath: item.fileName,
                  displayName: item.displayTitle,
                  sizeBytes: item.sizeBytes,
                })
              }
            }}
            onSaveToFolder={onSaveArtifactToFolder}
          />
        )}

        {/* 消息内文件/附件直达芯片（点击在右侧舞台打开预览） */}
        {attachments.length > 0 && (
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {attachments.map((att: TaskBotAttachment) => {
              const ext = extractOfficeTaskBotFileExt(att.originalName)
              const meta = getFileChipMeta(ext)
              const Icon = meta.Icon
              const previewable = isOfficeTaskBotPreviewable(att.originalName)
              return (
                <button
                  key={att.id}
                  type="button"
                  onClick={() =>
                    onOpenAttachment({
                      botId: bot.id,
                      scope: inferBotAttachmentScope(att.relativePath),
                      relativePath: att.relativePath ?? "",
                      displayName: att.originalName,
                      attachmentId: att.id,
                      sizeBytes: att.size,
                    })
                  }
                  className="inline-flex max-w-full items-center gap-2 rounded-xl bg-[var(--office-card)] px-2.5 py-1.5 text-xs text-[var(--office-fg)] shadow-2xs transition-colors hover:bg-[var(--office-card-warm)] max-sm:min-h-[44px]"
                >
                  <span
                    className={cn(
                      "inline-flex size-6 shrink-0 items-center justify-center rounded-md",
                      meta.toneClass
                    )}
                  >
                    <Icon className="size-3.5" />
                  </span>
                  <span className="max-w-[200px] truncate font-medium">{att.originalName}</span>
                  <span className="shrink-0 text-[11px] text-[var(--office-fg-muted)]">
                    {previewable ? meta.label : "下载"}
                  </span>
                  <ArrowUpRightIcon className="size-3 shrink-0 text-[var(--office-fg-muted)]" />
                </button>
              )
            })}
          </div>
        )}

        {/* 计划确认内嵌栏（仅 officePlanMode === true && 正常完成 && 最新一轮） */}
        {showInlinePlanConfirm && (
          <OfficePlanConfirmBar
            confirmed={planConfirmed}
            confirming={confirmingPlan}
            onConfirm={() => onConfirmPlan(message.id)}
            onRevise={onRevisePlan}
          />
        )}
      </div>

      {/* 单条回复轻动作行：朗读 / 存为文件（无框透明轻钮，去药丸汤） */}
      {message.content.trim().length > 0 && (
        <OfficeBubbleActions
          content={message.content}
          messageId={message.id}
          saved={saved}
          onPlayBriefing={onPlayBriefing}
          onSaveDeliverable={onSaveDeliverable}
        />
      )}
    </div>
  )
}

function OfficeBubbleActions({
  content,
  messageId,
  saved,
  onPlayBriefing,
  onSaveDeliverable,
}: {
  content: string
  messageId: string
  saved: boolean
  onPlayBriefing?: (content: string) => void
  onSaveDeliverable: (msgId: string, content: string) => void
}) {
  const [copied, setCopied] = React.useState(false)
  React.useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 1800)
    return () => window.clearTimeout(timer)
  }, [copied])

  return (
    <div className="mt-1.5 flex flex-wrap items-center justify-end gap-1.5">
      <CopyMorphButton
        copied={copied}
        copyLabel="复制回复"
        copiedLabel="已复制"
        size="icon-xs"
        className="size-7 rounded-[10px] text-[var(--office-fg-secondary)] hover:bg-[var(--office-card)] hover:text-[var(--office-fg)] max-sm:min-h-[44px] max-sm:min-w-[44px]"
        onCopy={() => {
          copyTextToClipboard(content)
            .then(() => setCopied(true))
            .catch(() => {})
        }}
      />
      {onPlayBriefing && (
        <button
          type="button"
          onClick={() => onPlayBriefing(content)}
          className="inline-flex h-7 items-center gap-1 rounded-[10px] px-2 text-xs font-medium text-[var(--office-fg-secondary)] transition-colors hover:bg-[var(--office-card)] hover:text-[var(--office-fg)] max-sm:min-h-[44px] max-sm:px-3"
        >
          <HeadphonesIcon className="size-3.5" />
          <span>朗读</span>
        </button>
      )}
      <button
        type="button"
        onClick={() => onSaveDeliverable(messageId, content)}
        className={cn(
          "inline-flex h-7 items-center gap-1 rounded-[10px] px-2 text-xs font-medium transition-colors hover:bg-[var(--office-card)] max-sm:min-h-[44px] max-sm:px-3",
          saved
            ? "text-[var(--success)]"
            : "text-[var(--office-fg-secondary)] hover:text-[var(--office-fg)]"
        )}
      >
        {saved ? (
          <>
            <CheckIcon className="size-3.5" />
            <span>已保存</span>
          </>
        ) : (
          <>
            <BookmarkPlusIcon className="size-3.5" />
            <span>存为文件</span>
          </>
        )}
      </button>
    </div>
  )
}
