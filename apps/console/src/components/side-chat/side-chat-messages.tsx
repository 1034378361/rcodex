import * as React from "react"
import {
  CheckIcon,
  CopyIcon,
  CornerUpLeftIcon,
  ExternalLinkIcon,
  FileTextIcon,
  RotateCcwIcon,
} from "lucide-react"
import { MarkdownContent } from "@/components/markdown-content"
import { toast } from "@/components/ui/toast"
import { isSafeSideChatFileHref } from "@/lib/side-chat-api"
import type { SideChatDraftFile, SideChatTurnView } from "@/lib/side-chat-types"
import { useI18n } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import { SideChatThinkingBlock } from "./side-chat-thinking-block"

function formatFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return ""
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function DraftFileCard({
  file,
  scopeType,
}: {
  file: SideChatDraftFile
  scopeType: "taskbot" | "botgroup"
}) {
  const { t } = useI18n()
  const safeHref = isSafeSideChatFileHref(file.href) ? file.href : undefined
  const sizeText = formatFileSize(file.sizeBytes)
  const visNote =
    file.visibility === "group_members" || scopeType === "botgroup"
      ? t("群成员可见 · 未混入主线交付物")
      : t("仅当前绑定项目可见 · 未混入主线交付物")

  return (
    <div className="mt-2 flex items-center justify-between gap-2 rounded-[var(--radius-xl)] bg-[var(--surface-l2)] px-3 py-2 text-xs shadow-[var(--rc-elev-l2)]">
      <div className="flex min-w-0 items-center gap-2">
        <FileTextIcon className="size-3.5 shrink-0 text-[var(--brand-dot)]" />
        <div className="min-w-0">
          <div className="truncate font-medium text-foreground">{file.name}</div>
          <div className="truncate text-[11px] text-muted-foreground">
            {visNote}
            {sizeText ? ` · ${sizeText}` : ""}
          </div>
        </div>
      </div>
      {safeHref ? (
        <a
          href={safeHref}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-[var(--radius-md)] bg-foreground/[0.06] px-2 text-[11.5px] font-medium text-foreground transition-colors hover:bg-foreground/[0.1]"
        >
          {t("预览")}
          <ExternalLinkIcon className="size-3" />
        </a>
      ) : null}
    </div>
  )
}

export interface SideChatTurnItemProps {
  turn: SideChatTurnView
  scopeType: "taskbot" | "botgroup"
  onInsertReply: (text: string) => void
  onRetryTurn: (turn: SideChatTurnView) => void
}

/**
 * 旁聊 v2.0 单轮问答视图：
 * - 集成四阶段实时思考卡（SideChatThinkingBlock）；
 * - 移除正则误伤 guardrail 拦截横幅与 2,048/32 KiB 截断横幅；
 * - 回复文本经 MarkdownContent 纯文本渲染，严守无侧杠、零硬边框、无模糊层。
 */
export function SideChatTurnItem({
  turn,
  scopeType,
  onInsertReply,
  onRetryTurn,
}: SideChatTurnItemProps) {
  const { t } = useI18n()
  const [copied, setCopied] = React.useState(false)
  const isStreaming = turn.status === "running" && Boolean(turn.text)
  const isAborted = turn.status === "aborted"
  const isError = turn.status === "error"
  const isEmptyResponse = isError && turn.error?.errorCode === "side_chat_empty_response"
  const isTimeout = isError && turn.error?.errorCode === "side_chat_timeout"
  const isDisconnect =
    isError &&
    (turn.error?.errorCode === "network_error" ||
      turn.error?.errorCode === "stream_disconnected")

  const handleCopy = React.useCallback(async () => {
    if (!turn.text.trim()) return
    try {
      await navigator.clipboard.writeText(turn.text)
      setCopied(true)
      toast.add({ type: "success", title: t("已复制内容") })
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      toast.add({ type: "error", title: t("复制失败，请手动选择") })
    }
  }, [t, turn.text])

  const errorMessage = isTimeout
    ? t("等待响应超时（300s），已保留当前内容")
    : isDisconnect
      ? t("连接已断开，未完整生成")
      : turn.error?.userMessage || ""

  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      {/* 用户提问气泡 */}
      <div className="flex justify-end">
        <div className="max-w-[88%] rounded-2xl bg-[var(--user-bubble)] px-3.5 py-2 text-[13.5px] leading-[1.58] text-foreground">
          {turn.quote && (
            <div className="mb-1.5 truncate rounded-lg bg-foreground/[0.045] px-2 py-1 text-[11.5px] text-muted-foreground">
              {turn.quote.senderName ? `${turn.quote.senderName}：` : ""}
              {turn.quote.excerpt}
            </div>
          )}
          <div className="whitespace-pre-wrap [overflow-wrap:anywhere]">{turn.prompt}</div>
        </div>
      </div>

      {/* AI 旁聊回复（思考块 + 无外框纯文本流） */}
      <div className="min-w-0 pl-0.5">
        <SideChatThinkingBlock turn={turn} />

        {turn.text ? (
          <div className="min-w-0 text-[13.5px] leading-[1.64] text-foreground">
            <MarkdownContent content={turn.text} />
            {isStreaming && (
              <span
                aria-hidden="true"
                className="ml-0.5 inline-block h-[14px] w-[2px] animate-pulse rounded-full bg-[var(--brand-dot)] align-text-bottom motion-reduce:animate-none"
              />
            )}
          </div>
        ) : null}

        {(turn.hitOutputLimit || turn.truncated) && (
          <p className="mt-1 text-[11.5px] text-muted-foreground">
            {t("已达模型单次输出上限，可继续追问“接着说”")}
          </p>
        )}

        {Array.isArray(turn.draftFiles) && turn.draftFiles.length > 0 && (
          <div className="mt-1.5 flex flex-col gap-1.5">
            {turn.draftFiles.map((file) => (
              <DraftFileCard key={`${turn.turnId}-${file.path}`} file={file} scopeType={scopeType} />
            ))}
          </div>
        )}

        {isAborted && (
          <div className="mt-1.5 flex items-center gap-2 text-[12px] text-muted-foreground">
            <span>{t("已停止生成")}</span>
            <button
              type="button"
              onClick={() => onRetryTurn(turn)}
              className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-1.5 text-[11.5px] font-medium text-foreground/80 transition-colors hover:bg-foreground/[0.06] hover:text-foreground"
            >
              <RotateCcwIcon className="size-3" />
              {t("重试")}
            </button>
          </div>
        )}

        {isError && turn.error && (
          <div
            className={cn(
              "mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2 text-[12px]",
              isEmptyResponse ||
                isTimeout ||
                isDisconnect ||
                turn.error.errorCode === "side_chat_concurrency_limit"
                ? "bg-warning-soft text-warning-foreground"
                : "bg-destructive-soft text-destructive-foreground"
            )}
          >
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
              {errorMessage}
            </span>
            {turn.error.retryable && (
              <button
                type="button"
                onClick={() => onRetryTurn(turn)}
                className="shrink-0 cursor-pointer rounded-md bg-foreground/[0.08] px-2 py-0.5 text-[11.5px] font-medium transition-colors hover:bg-foreground/[0.14]"
              >
                {t("重新生成")}
              </button>
            )}
          </div>
        )}

        {/* 常规底栏轻操作 */}
        {!isStreaming && turn.text.trim().length > 0 && (
          <div className="mt-1.5 flex items-center gap-1">
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg px-2 text-[11.5px] text-muted-foreground transition-colors hover:bg-foreground/[0.05] hover:text-foreground"
            >
              {copied ? (
                <CheckIcon className="size-3 text-success" />
              ) : (
                <CopyIcon className="size-3" />
              )}
              {t("复制")}
            </button>
            <button
              type="button"
              onClick={() => onInsertReply(turn.text)}
              className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg px-2 text-[11.5px] text-muted-foreground transition-colors hover:bg-foreground/[0.05] hover:text-foreground"
            >
              <CornerUpLeftIcon className="size-3" />
              {t("带入主输入框")}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
