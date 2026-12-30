import * as React from "react"
import { BotAvatar } from "@/components/bot-avatar"
import { ModelBrandIcon } from "@/components/model-brand-icon"
import { MarkdownContent } from "@/components/markdown-content"
import { Badge } from "@/components/ui/badge"
import { Bubble, BubbleContent } from "@/components/ui/bubble"
import {
  Message,
  MessageAvatar,
  MessageContent,
  MessageHeader,
} from "@/components/ui/message"
import { MessageScrollerItem } from "@/components/ui/message-scroller"
import { AiShimmerStatus } from "@/components/ui/motion"
import { useSmoothStreamText } from "@/hooks/use-smooth-stream-text"
import type { BotGroupMember } from "@/lib/gateway-api"
import type { BotGroupLiveStreamItem } from "@/lib/botgroup-live-stream"
import type { BotGroupMentionMatcher } from "@/lib/botgroup-mention-matcher"
import {
  closeUnclosedCodeFenceForRender,
  splitStreamingMarkdownBlocks,
} from "@/lib/stream-pacing"
import { formatReasoningEffortLabel } from "@/components/model-picker-popover"
import type { FileLinkContext } from "@/lib/session-returned-attachments"
import { cn } from "@/lib/utils"

interface MemoStreamingBlockProps {
  content: string
  imageGroupId: string
  mentionMatcher?: BotGroupMentionMatcher
  onOpenFileLink: (href: string, label: string, context?: FileLinkContext) => void
  renderFileLink: (params: {
    context?: FileLinkContext
    href: string
    label: string
    button: React.ReactElement
  }) => React.ReactNode
  renderMentionToken: (token: string, key: string) => React.ReactNode
}

/** 已定稿的流式前序块通过 React.memo 冻结，后续吐字零重绘零重排。 */
const MemoStreamingBlock = React.memo(function MemoStreamingBlock({
  content,
  imageGroupId,
  mentionMatcher,
  onOpenFileLink,
  renderFileLink,
  renderMentionToken,
}: MemoStreamingBlockProps) {
  return (
    <div className="rc-stream-block-reveal min-w-0">
      <MarkdownContent
        content={content}
        streaming
        imageGroupId={imageGroupId}
        onOpenFileLink={onOpenFileLink}
        renderFileLink={renderFileLink}
        renderMentionToken={renderMentionToken}
        mentionMatcher={mentionMatcher}
      />
    </div>
  )
})

/**
 * 协作群主消息流内联流式消息行：
 * - DOM 骨架、头像、抬头行高（18px）、720px 阅读走廊与 14px/1.62 Markdown 与正式 BotGroupMessageRow 100% 同源，保证同帧定格 CLS = 0；
 * - 接入自适应 rAF 吐字节拍器（useSmoothStreamText）与安全块级冻结渲染（未闭合围栏临时补全防跳高）；
 * - 视觉降噪：正文吐字期移除头像额外描边与扫光文字，AiShimmerStatus 仅保留给工具阶段 activeToolLabel；并发 >=3 自动降载。
 */
export const BotGroupStreamingMessageRow = React.memo(function BotGroupStreamingMessageRow({
  item,
  groupId,
  members,
  dense = false,
  activeToolLabel,
  mentionMatcher,
  onOpenGroupFileLink,
  renderGroupFileLink,
  renderGroupMentionToken,
}: {
  item: BotGroupLiveStreamItem
  groupId: string
  members: BotGroupMember[]
  /** 同群 >=3 位成员并发流式时降载装饰动画与节拍器（60fps 帧率护栏）。 */
  dense?: boolean
  /** 若正文与工具交错暂停吐字，传入当前工具阶段说明。 */
  activeToolLabel?: string
  mentionMatcher?: BotGroupMentionMatcher
  onOpenGroupFileLink: (href: string, label: string, context?: FileLinkContext) => void
  renderGroupFileLink: (params: {
    context?: FileLinkContext
    href: string
    label: string
    button: React.ReactElement
  }) => React.ReactNode
  renderGroupMentionToken: (token: string, key: string) => React.ReactNode
}) {
  const senderMember = members.find(
    (m) => m.botId === item.botId || m.name === item.botName
  )
  const resolvedModel = item.model || senderMember?.model
  const resolvedProvider = senderMember?.provider
  const resolvedEffortLabel = formatReasoningEffortLabel(senderMember?.reasoningEffort)
  const showCursor = !activeToolLabel && !item.truncated

  const smoothedText = useSmoothStreamText({
    text: item.text,
    active: true,
    bypass: dense,
  })
  const { stableBlocks, activeTail } = React.useMemo(
    () => splitStreamingMarkdownBlocks(smoothedText),
    [smoothedText]
  )
  const tailForRender = React.useMemo(
    () => closeUnclosedCodeFenceForRender(activeTail),
    [activeTail]
  )

  return (
    <MessageScrollerItem messageId={`stream:${item.turnId}`}>
      <div
        data-bg-stream-turn={item.turnId}
        aria-live="polite"
        aria-busy="true"
        className="rounded-2xl"
      >
        <Message align="start">
          <MessageAvatar className="self-start rounded-lg bg-transparent">
            <BotAvatar
              avatar={item.botAvatar ?? senderMember?.avatar}
              seed={item.botId || item.botName}
              size="md"
              preferStatic
            />
          </MessageAvatar>
          <MessageContent className="gap-1.5">
            <MessageHeader className="flex-wrap gap-x-2 gap-y-0.5 px-0">
              <span className="font-medium text-foreground">
                {item.botName}
              </span>
              {item.isLead === true && (
                <Badge variant="default" className="h-4.5 px-1.5 text-[10px] font-medium">
                  负责人
                </Badge>
              )}
              {(resolvedModel || resolvedProvider) && (
                <span className="inline-flex items-center gap-1 text-muted-foreground">
                  <ModelBrandIcon provider={resolvedProvider} modelId={resolvedModel} size={12} />
                  <span data-i18n-ignore="true" className="font-mono text-[11px]">
                    {resolvedModel || resolvedProvider}
                    {resolvedEffortLabel ? ` · ${resolvedEffortLabel}` : ""}
                  </span>
                </span>
              )}
              <span className="inline-flex h-[18px] items-center gap-1.5 text-[11.5px] leading-none text-muted-foreground">
                <span
                  aria-hidden="true"
                  className={cn(
                    "size-[5px] shrink-0 rounded-full",
                    dense
                      ? "bg-[var(--brand-dot)]/75"
                      : "bg-[var(--brand-dot)] rc-stream-dot-pulse"
                  )}
                />
                <span>回复中</span>
              </span>
            </MessageHeader>

            <Bubble variant="ghost" align="start" className="max-w-full">
              <BubbleContent className="flex w-full min-w-0 flex-col gap-2">
                <div className="flex min-w-0 flex-col gap-2">
                  {stableBlocks.map((block, index) => (
                    <MemoStreamingBlock
                      key={index}
                      content={block}
                      imageGroupId={groupId}
                      mentionMatcher={mentionMatcher}
                      onOpenFileLink={onOpenGroupFileLink}
                      renderFileLink={renderGroupFileLink}
                      renderMentionToken={renderGroupMentionToken}
                    />
                  ))}
                  {(tailForRender || showCursor) && (
                    <div className="min-w-0">
                      {tailForRender && (
                        <MarkdownContent
                          content={tailForRender}
                          streaming
                          imageGroupId={groupId}
                          onOpenFileLink={onOpenGroupFileLink}
                          renderFileLink={renderGroupFileLink}
                          renderMentionToken={renderGroupMentionToken}
                          mentionMatcher={mentionMatcher}
                        />
                      )}
                      {showCursor && (
                        <span aria-hidden="true" className="rc-stream-cursor" />
                      )}
                    </div>
                  )}
                </div>
                {activeToolLabel && (
                  <div className="mt-1 inline-flex w-fit max-w-full items-center gap-1.5 rounded-[var(--radius-sm)] bg-foreground/[0.05] px-2.5 py-1 text-[12px] text-foreground/80 dark:bg-white/[0.07] dark:text-foreground/85">
                    {dense ? (
                      <span className="truncate">{activeToolLabel}</span>
                    ) : (
                      <AiShimmerStatus
                        running
                        stageKey={activeToolLabel}
                        label={activeToolLabel}
                        className="truncate text-[12px]"
                      />
                    )}
                  </div>
                )}
                {item.truncated && (
                  <p className="mt-1 text-[11.5px] text-muted-foreground">
                    内容较长，完成后将自动展示全文
                  </p>
                )}
              </BubbleContent>
            </Bubble>
          </MessageContent>
        </Message>
      </div>
    </MessageScrollerItem>
  )
})
