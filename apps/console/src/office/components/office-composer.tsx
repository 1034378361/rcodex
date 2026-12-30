import * as React from "react"
import { AtSignIcon, SendIcon, SquareIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import {
  OfficeLocalFolderChip,
  OfficeModeSegmentPill,
} from "@/office/components/office-local-folder-chip"
import type { OfficeLocalFolderItem } from "@/office/local-folders/office-local-folders-api"
import {
  OfficeAttachButton,
  OfficeAttachmentTray,
  type useOfficeAttachments,
} from "@/office/office-attachments"
import { OfficeDeliverableMentionPanel } from "@/office/office-deliverable-mention-panel"
import type { OfficeBriefingQuote } from "@/office/office-handoff-types"
import { OfficeQuoteBanner } from "@/office/office-handoff-widgets"
import type { OfficeLocalFolderBindingStatus } from "@/office/office-p1-api"
import { OfficePlanRevisingBanner } from "@/office/office-plan-widgets"
import type { OfficeDeliverableItem } from "@/office/office-sprint2-api"
import { OfficeVoiceTrigger } from "@/office/voice/office-voice-trigger"

export interface OfficeComposerProps {
  value: string
  onChange: (next: string, cursorPos: number) => void
  onCursorChange: (cursorPos: number) => void
  onSubmit: (overrideText?: string) => void
  onStop?: () => void
  inputRef?: React.RefObject<HTMLTextAreaElement | null>
  placeholder: string
  disabled?: boolean
  sending?: boolean
  running?: boolean
  submitLabel?: string
  /** 键盘发送键：默认 Enter（Shift+Enter 换行），首页可按需设为 cmd-enter 或 enter */
  enterToSend?: boolean
  attachments: ReturnType<typeof useOfficeAttachments>
  mentionOpen: boolean
  mentionItems: OfficeDeliverableItem[]
  mentionLoading: boolean
  mentionActiveIdx: number
  onMentionHoverIdx: (idx: number) => void
  onMentionSelect: (item: OfficeDeliverableItem) => void
  onMentionToggle: () => void
  onMentionClose: () => void
  mentionTriggerRef?: React.RefObject<HTMLButtonElement | null>
  planMode: boolean
  onPlanModeChange: (next: boolean) => void
  planRevising?: boolean
  onCancelPlanRevise?: () => void
  quote?: OfficeBriefingQuote | null
  onClearQuote?: () => void
  showLocalFolder?: boolean
  /** 例如传 "md:hidden" 以避免在顶栏已常驻目录选择器的视图中重复占位。 */
  localFolderClassName?: string
  localFolderId?: string
  localFolderAlias?: string
  localFolderStatus?: OfficeLocalFolderBindingStatus
  onSelectLocalFolder?: (folderId: string | null, folder?: OfficeLocalFolderItem) => void
  onRequestAddLocalFolder?: () => void
  voiceEnabled?: boolean
  onOpenVoiceSettings?: () => void
  variant?: "hero" | "dock"
}

/**
 * 共享办公输入台（Home/新任务页 与 1v1 对话页单一来源，消除双份状态代码）。
 * - 集成附件上传/粘贴/拖拽、@ 引用成果、只读本地目录关联、直接做|先出计划分段切换、语音与 IME 守卫；
 * - 纯色无毛玻璃、零研发术语。
 */
export function OfficeComposer({
  value,
  onChange,
  onCursorChange,
  onSubmit,
  onStop,
  inputRef,
  placeholder,
  disabled = false,
  sending = false,
  running = false,
  submitLabel = "发送",
  enterToSend = true,
  attachments,
  mentionOpen,
  mentionItems,
  mentionLoading,
  mentionActiveIdx,
  onMentionHoverIdx,
  onMentionSelect,
  onMentionToggle,
  onMentionClose,
  mentionTriggerRef,
  planMode,
  onPlanModeChange,
  planRevising = false,
  onCancelPlanRevise,
  quote,
  onClearQuote,
  showLocalFolder = false,
  localFolderClassName,
  localFolderId,
  localFolderAlias,
  localFolderStatus = "unbound",
  onSelectLocalFolder,
  onRequestAddLocalFolder,
  voiceEnabled = false,
  onOpenVoiceSettings,
  variant = "dock",
}: OfficeComposerProps) {
  const internalRef = React.useRef<HTMLTextAreaElement | null>(null)
  const textareaRef = inputRef ?? internalRef
  const canSend =
    !disabled &&
    !sending &&
    (value.trim().length > 0 || attachments.items.length > 0)

  return (
    <div
      className={cn(
        "office-desk-surface @container/office-composer relative flex flex-col gap-2 rounded-[var(--radius-2xl)] transition-colors @[500px]/office-composer:gap-2.5",
        variant === "hero"
          ? "px-4 pt-4 pb-3 @[500px]/office-composer:px-5 @[500px]/office-composer:pt-5 @[500px]/office-composer:pb-3.5"
          : "px-3 pt-2.5 pb-2 @[500px]/office-composer:px-4 @[500px]/office-composer:pt-3.5 @[500px]/office-composer:pb-2.5",
        attachments.dragging && "ring-2 ring-[var(--office-vermilion)]"
      )}
      {...attachments.dropProps}
    >
      {mentionOpen && (
        <OfficeDeliverableMentionPanel
          items={mentionItems}
          loading={mentionLoading}
          activeIndex={mentionActiveIdx}
          attachedArtifactIds={attachments.attachedArtifactIds}
          onHoverIndex={onMentionHoverIdx}
          onSelect={onMentionSelect}
          triggerRef={mentionTriggerRef}
          onClose={onMentionClose}
        />
      )}

      {quote && onClearQuote && (
        <OfficeQuoteBanner quote={quote} onRemove={onClearQuote} />
      )}
      {planRevising && onCancelPlanRevise && (
        <OfficePlanRevisingBanner visible={planRevising} onDismiss={onCancelPlanRevise} />
      )}

      <input {...attachments.inputProps} />
      <OfficeAttachmentTray
        items={attachments.items}
        loadingItems={attachments.loadingItems}
        onRemove={attachments.removeItem}
        onCancelLoading={attachments.cancelLoadingItem}
      />

      <textarea
        ref={textareaRef}
        rows={variant === "hero" ? 2 : 1}
        value={value}
        disabled={disabled}
        onPaste={attachments.handlePaste}
        onChange={(e) => {
          onChange(e.target.value, e.target.selectionStart ?? e.target.value.length)
        }}
        onClick={(e) => {
          onCursorChange(
            (e.target as HTMLTextAreaElement).selectionStart ?? value.length
          )
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (mentionOpen && mentionItems.length > 0) {
            if (e.key === "ArrowDown") {
              e.preventDefault()
              onMentionHoverIdx(
                mentionActiveIdx >= mentionItems.length - 1 ? 0 : mentionActiveIdx + 1
              )
              return
            }
            if (e.key === "ArrowUp") {
              e.preventDefault()
              onMentionHoverIdx(
                mentionActiveIdx <= 0 ? mentionItems.length - 1 : mentionActiveIdx - 1
              )
              return
            }
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault()
              const picked = mentionItems[mentionActiveIdx]
              if (picked) onMentionSelect(picked)
              return
            }
            if (e.key === "Escape") {
              e.preventDefault()
              onMentionClose()
              return
            }
          } else if (mentionOpen && e.key === "Escape") {
            e.preventDefault()
            onMentionClose()
            return
          }
          if (enterToSend) {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault()
              if (canSend) onSubmit()
            }
          } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault()
            if (canSend) onSubmit()
          }
        }}
        placeholder={placeholder}
        className={cn(
          "w-full resize-none bg-transparent text-[14.5px] leading-[1.6] text-[var(--office-fg)] outline-none placeholder:text-[var(--office-fg-muted)] disabled:opacity-60",
          variant === "hero" ? "min-h-[58px]" : "max-h-[160px] min-h-[38px]"
        )}
      />

      <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-[var(--office-hairline)] pt-2 @[420px]/office-composer:flex-nowrap @[500px]/office-composer:gap-2 @[500px]/office-composer:pt-2.5">
        <div className="flex min-w-0 flex-wrap items-center gap-0.5 @[420px]/office-composer:flex-nowrap @[500px]/office-composer:gap-1">
          <OfficeAttachButton onClick={attachments.openPicker} compact />
          <button
            ref={mentionTriggerRef}
            type="button"
            aria-label="引用文件"
            title="引用文件"
            onClick={onMentionToggle}
            className="inline-flex h-8 shrink-0 items-center justify-center gap-1 rounded-[10px] px-2 text-xs font-medium text-[var(--office-fg-secondary)] transition-colors hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] max-sm:min-h-[44px] max-sm:min-w-[44px]"
          >
            <AtSignIcon className="size-3.5" />
            <span className="hidden @[500px]/office-composer:inline">引用</span>
          </button>
          {showLocalFolder && onSelectLocalFolder && onRequestAddLocalFolder && (
            <div className={cn("min-w-0 shrink-0", localFolderClassName)}>
              <OfficeLocalFolderChip
                folderId={localFolderId}
                folderAlias={localFolderAlias}
                status={localFolderStatus}
                compact={variant === "dock"}
                labelClassName="hidden @[500px]/office-composer:inline"
                onSelectFolder={onSelectLocalFolder}
                onRequestAddFolder={onRequestAddLocalFolder}
              />
            </div>
          )}
          <OfficeModeSegmentPill planMode={planMode} onChange={onPlanModeChange} />
        </div>

        <div className="ml-auto flex shrink-0 items-center gap-1 @[500px]/office-composer:gap-1.5">
          {voiceEnabled && onOpenVoiceSettings && (
            <OfficeVoiceTrigger
              label={variant === "hero" ? "按住说话" : "按住说"}
              triggerClassName="px-2 @[500px]/office-composer:px-3 max-sm:min-w-[44px]"
              labelClassName="hidden @[500px]/office-composer:inline"
              onOpenVoiceSettings={onOpenVoiceSettings}
              onTranscriptReady={(text, opts) => {
                const next = value.trim() ? `${value.trim()} ${text}` : text
                onChange(next, next.length)
                if (opts?.autoSend) {
                  onSubmit(next)
                }
              }}
            />
          )}
          {running && onStop ? (
            <button
              type="button"
              onClick={onStop}
              className="inline-flex h-8 items-center justify-center gap-1.5 rounded-full bg-[var(--office-secondary)] px-3 text-xs font-semibold whitespace-nowrap text-[var(--office-fg)] transition-colors hover:bg-[var(--office-hover)] @[500px]/office-composer:px-3.5 max-sm:min-h-[44px]"
            >
              <SquareIcon className="size-3 fill-current" />
              <span>停止</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={!canSend}
              onClick={() => onSubmit()}
              className="inline-flex h-8 items-center justify-center gap-1.5 rounded-full bg-[var(--office-primary)] px-3 text-xs font-semibold whitespace-nowrap text-[var(--office-primary-fg)] transition-opacity hover:opacity-90 disabled:opacity-45 @[500px]/office-composer:px-4 max-sm:min-h-[44px]"
            >
              <SendIcon className="size-3 shrink-0" />
              <span>{sending ? "发送中…" : submitLabel}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
