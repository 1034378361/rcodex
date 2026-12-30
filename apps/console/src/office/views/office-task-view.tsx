import * as React from "react"
import { ArrowDownIcon } from "lucide-react"
import { useBuiltinCapabilityEnabled } from "@/components/plugins/builtin-tool-slots"
import { useModelCatalogState } from "@/components/model-picker-popover"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { toast } from "@/components/ui/toast"
import { gatewayApi } from "@/lib/gateway-api"
import { cn } from "@/lib/utils"
import { OfficeComposer } from "@/office/components/office-composer"
import { OfficeHtmlPreview } from "@/office/preview/office-html-preview"
import { OfficeOnDemandPreviewPane } from "@/office/components/office-on-demand-preview-pane"
import { OfficeSaveToFolderDialog } from "@/office/components/office-save-to-folder-dialog"
import { fetchOfficeLocalFolders } from "@/office/local-folders/office-local-folders-api"
import { useOfficeAttachments } from "@/office/office-attachments"
import { extractActiveMentionQuery } from "@/office/office-group-helpers"
import type {
  OfficeBriefingQuote,
  OfficeDeliverableHandoffPayload,
  OfficeLocalFileRef,
} from "@/office/office-handoff-types"
import { OfficeSaveDeliverableDialog } from "@/office/office-handoff-widgets"
import { removeMentionToken } from "@/office/office-mention-helpers"
import { hasEnabledOfficeModels } from "@/office/office-model-store"
import {
  bindTaskBotLocalFolder,
  type MessageDeliverableRef,
  type OfficeLocalFolderBindingStatus,
  type OfficeTaskEmployeeLedgerItem,
} from "@/office/office-p1-api"
import { mapTaskBotStepsToOfficeProcess } from "@/office/office-process-mapper"
import { saveLastOfficeBotId } from "@/office/office-quick-hire"
import { type OfficeDeliverableItem } from "@/office/office-sprint2-api"
import {
  mapDeliverableToPreviewTab,
  type OfficePreviewTabItem,
} from "@/office/preview/office-deliverable-preview-stage"
import { useOfficeSplitRatio } from "@/office/preview/office-split-resizer"
import {
  focusAndSelectFirstPlaceholder,
  resolveDraftInjection,
} from "@/office/prompt-templates/office-prompt-helpers"
import type { PendingPromptInjection } from "@/office/prompt-templates/use-office-prompt-library"
import { useOfficeChatScroll } from "@/office/use-office-chat-scroll"
import {
  attachMentionedDeliverable,
  invalidateOfficeMentionCache,
  useOfficeDeliverableMention,
} from "@/office/use-office-deliverable-mention"
import { OfficeChatColdStartStage } from "@/office/views/office-employee-cold-start"
import { OfficeTaskHeader } from "@/office/views/office-task-header"
import { sendOfficeTaskMessage } from "@/office/views/office-task-send"
import { OfficeTaskStream } from "@/office/views/office-task-stream"
import { useOfficeTaskChat } from "@/office/views/use-office-task-chat"
import { useOfficeTaskPreview } from "@/office/views/use-office-task-preview"

const LazyLocalFolderDialog = React.lazy(() =>
  import("@/office/local-folders/office-local-folder-dialog").then((m) => ({
    default: m.OfficeLocalFolderDialog,
  }))
)

export interface OfficeAudioBriefPayload {
  id?: string
  title: string
  points: string[]
  sourceText: string
  autoStart?: boolean
}

export interface OfficeTaskViewProps {
  initialBotId?: string
  initialSessionId?: string
  pendingQuote?: OfficeBriefingQuote | null
  pendingFiles?: File[]
  pendingLocalFileRefs?: OfficeLocalFileRef[]
  pendingPromptInjection?: PendingPromptInjection | null
  onConsumePendingHandoff?: () => void
  onConsumePromptInjection?: () => void
  onDraftChange?: (draft: string) => void
  onOpenPrompts?: () => void
  onBotChange?: (botId: string) => void
  onSessionChange?: (sessionId: string) => void
  onOpenTeam?: (botId?: string) => void
  onOpenMarket?: () => void
  onOpenModelSettings: () => void
  onOpenAssets?: () => void
  onOpenChannelSettings?: () => void
  onHandoff?: (payload: OfficeDeliverableHandoffPayload) => void
  onPlayBriefing?: (payload: OfficeAudioBriefPayload) => void
  onPreviewOpenChange?: (open: boolean) => void
  onOpenMobileNav?: () => void
  onLedgerDirty?: () => void
  ledgerEmployees?: OfficeTaskEmployeeLedgerItem[]
  modelConfigured?: boolean
  libreOfficeAvailable?: boolean
}



/**
 * 纯净办公版 1v1 对话工作台（PRD-34 Phase 1）：
 * - 通栏 L1 画布无五层套娃 + 单层 48px 轻顶栏；
 * - 彻底移除内层 228px 左栏与顶栏下拉切员工；
 * - AI 正文去灰盒直排 + 结构化成品卡 × Click-to-Open 按需预览（1024px 联动收左栏、375px 全屏 Sheet）。
 */
export function OfficeTaskView({
  initialBotId,
  pendingQuote,
  pendingFiles,
  pendingLocalFileRefs,
  pendingPromptInjection,
  onConsumePendingHandoff,
  onConsumePromptInjection,
  onDraftChange,
  onOpenPrompts,
  onBotChange,
  onOpenTeam,
  onOpenMarket,
  onOpenModelSettings,
  onOpenChannelSettings,
  onHandoff,
  onPlayBriefing,
  onPreviewOpenChange,
  onOpenMobileNav,
  onLedgerDirty,
  ledgerEmployees,
  modelConfigured = true,
}: OfficeTaskViewProps) {
  const voicePluginEnabled = useBuiltinCapabilityEnabled("builtin.office-voice", "office")
  const previewPluginEnabled = useBuiltinCapabilityEnabled("builtin.office-preview", "office")
  const catalogState = useModelCatalogState()
  const effectiveModelConfigured = catalogState.loaded
    ? hasEnabledOfficeModels(catalogState.catalog)
    : modelConfigured

  const attachments = useOfficeAttachments(10)
  const previewUploadRef = React.useRef<HTMLInputElement | null>(null)
  const textareaRef = React.useRef<HTMLTextAreaElement | null>(null)
  const mentionTriggerRef = React.useRef<HTMLButtonElement | null>(null)
  const splitContainerRef = React.useRef<HTMLDivElement | null>(null)
  const split = useOfficeSplitRatio()

  const draftsByBotRef = React.useRef<Map<string, string>>(new Map())
  const sendingRef = React.useRef(false)
  const previewResetRef = React.useRef<() => void>(() => {})
  const previewLoadRef = React.useRef<
    (botId: string, loadOpts?: { silent?: boolean; signal?: AbortSignal }) => Promise<unknown>
  >(async () => [])

  const [saveFolderTarget, setSaveFolderTarget] = React.useState<MessageDeliverableRef | null>(null)
  const [localFolder, setLocalFolder] = React.useState<{
    folderId?: string; alias?: string; status: OfficeLocalFolderBindingStatus
  }>({ status: "unbound" })
  const [folderDialogOpen, setFolderDialogOpen] = React.useState(false)
  const [folderMeta, setFolderMeta] = React.useState({ maxFolders: 24, currentCount: 0 })

  const [draft, setDraft] = React.useState("")
  const [cursorPos, setCursorPos] = React.useState(0)
  const [mentionForced, setMentionForced] = React.useState(false)
  const [mentionDismissedDraft, setMentionDismissedDraft] = React.useState<string | null>(null)
  const [mentionActiveIdx, setMentionActiveIdx] = React.useState(0)
  const [planMode, setPlanMode] = React.useState(false)
  const [planRevising, setPlanRevising] = React.useState(false)
  const [confirmedPlanIds, setConfirmedPlanIds] = React.useState<Set<string>>(() => new Set())
  const [confirmingPlanId, setConfirmingPlanId] = React.useState<string | null>(null)
  const [savedMsgIds, setSavedMsgIds] = React.useState<Set<string>>(() => new Set())
  const [activeQuote, setActiveQuote] = React.useState<OfficeBriefingQuote | null>(null)
  const [saveDialogTarget, setSaveDialogTarget] = React.useState<{
    messageId: string
    content: string
  } | null>(null)
  const [sending, setSending] = React.useState(false)
  const [newTopicConfirmOpen, setNewTopicConfirmOpen] = React.useState(false)
  const [resolvingApproval, setResolvingApproval] = React.useState(false)
  const [resolvingInput, setResolvingInput] = React.useState(false)

  const handleBotSwitchReset = React.useCallback(() => {
    previewResetRef.current()
    setPlanRevising(false)
    setLocalFolder({ status: "unbound" })
  }, [])

  const chat = useOfficeTaskChat({
    initialBotId,
    onBotChange,
    onResetForBotSwitch: handleBotSwitchReset,
    onLoadDeliverables: (botId, loadOpts) => previewLoadRef.current(botId, loadOpts),
    onLedgerDirty,
  })
  const {
    bots,
    setBots,
    botsLoaded,
    activeBotId,
    setActiveBotId,
    activeBotIdRef,
    thread,
    setThread,
    liveActivity,
    setLiveActivity,
    chatLoading,
    messages,
    setMessages,
    running,
    loadChat,
  } = chat

  const activeBot = React.useMemo(
    () => bots.find((b) => b.id === activeBotId) ?? null,
    [bots, activeBotId]
  )

  const preview = useOfficeTaskPreview({
    activeBotId,
    activeBotName: activeBot?.name,
    activeBotIdRef,
    onPreviewOpenChange,
  })
  React.useLayoutEffect(() => {
    previewResetRef.current = preview.resetForBotSwitch
    previewLoadRef.current = preview.loadDeliverables
  }, [preview.resetForBotSwitch, preview.loadDeliverables])

  React.useEffect(() => { setDraft(draftsByBotRef.current.get(activeBotId) ?? "") }, [activeBotId])
  // P0-1：从统一台账同步当前员工已绑只读本地目录（含 available/unavailable 状态回显）
  React.useEffect(() => {
    const entry = ledgerEmployees?.find((e) => e.botId === activeBotId)
    if (!entry) return
    setLocalFolder({ folderId: entry.boundLocalFolderId, alias: entry.boundLocalFolderAlias, status: entry.boundLocalFolderStatus })
  }, [activeBotId, ledgerEmployees])

  const mentionQueryObj = extractActiveMentionQuery(draft, cursorPos)
  const mentionOpen =
    mentionForced || (Boolean(mentionQueryObj) && mentionDismissedDraft !== draft)
  const mentionSearch = useOfficeDeliverableMention({
    enabled: mentionOpen,
    query: mentionQueryObj?.query ?? "",
    pageSize: 12,
  })

  React.useEffect(() => {
    setMentionActiveIdx(0)
  }, [mentionQueryObj?.query, mentionOpen])

  React.useEffect(() => {
    const hasFiles = Boolean(pendingFiles && pendingFiles.length > 0)
    const hasLocalRefs = Boolean(pendingLocalFileRefs && pendingLocalFileRefs.length > 0)
    const hasQuote = Boolean(pendingQuote)
    if (!hasFiles && !hasLocalRefs && !hasQuote) return
    if (hasQuote && pendingQuote) setActiveQuote(pendingQuote)
    if (hasFiles && pendingFiles) attachments.addFiles(pendingFiles)
    if (hasLocalRefs && pendingLocalFileRefs) {
      const stat = attachments.addLocalFileRefs(pendingLocalFileRefs)
      if (stat.skippedCount > 0) {
        toast.add({
          title: `发送栏最多携带 10 份文件，已加入前 ${stat.addedCount} 份`,
          type: "warning",
        })
      }
    }
    onConsumePendingHandoff?.()
  }, [pendingQuote, pendingFiles, pendingLocalFileRefs, attachments, onConsumePendingHandoff])

  const { containerRef, contentRef, handleScroll, showJumpBottom, scrollToBottom } = useOfficeChatScroll({
    scopeKey: activeBotId,
    itemCount: messages.length,
    loading: chatLoading,
    streaming: running,
  })

  const updateDraft = (value: string) => {
    setDraft(value)
    if (activeBotId) draftsByBotRef.current.set(activeBotId, value)
  }

  React.useEffect(() => {
    onDraftChange?.(draft)
  }, [draft, onDraftChange])

  React.useEffect(() => {
    if (!pendingPromptInjection?.text) return
    const next = resolveDraftInjection(draft, pendingPromptInjection.text, pendingPromptInjection.mode)
    updateDraft(next)
    onConsumePromptInjection?.()
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => focusAndSelectFirstPlaceholder(textareaRef.current, next))
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingPromptInjection?.seq])

  const handleBindLocalFolder = async (folderId: string | null) => {
    if (!activeBotId) return
    try {
      const res = await bindTaskBotLocalFolder(activeBotId, folderId, "primary")
      setLocalFolder({
        folderId: res.boundLocalFolderId,
        alias: res.boundLocalFolderAlias,
        status: res.boundLocalFolderStatus,
      })
      onLedgerDirty?.()
    } catch {
      toast.add({ title: "更新目录关联失败，请稍后重试", type: "warning" })
    }
  }

  const handleOpenAddFolder = () => {
    void fetchOfficeLocalFolders()
      .then((res) => setFolderMeta({ maxFolders: res.maxFolders, currentCount: res.folders.length }))
      .catch(() => {})
    setFolderDialogOpen(true)
  }

  const handleSelectDeliverableMention = React.useCallback(
    (item: OfficeDeliverableItem) => {
      if (mentionQueryObj) {
        const { nextText, nextCursor } = removeMentionToken(draft, cursorPos)
        updateDraft(nextText)
        setCursorPos(nextCursor)
      }
      setMentionForced(false)
      window.requestAnimationFrame(() => textareaRef.current?.focus())
      void attachMentionedDeliverable({
        item,
        attachedArtifactIds: attachments.attachedArtifactIds,
        currentCount: attachments.items.length,
        maxCount: 10,
        addLoadingItem: attachments.addLoadingItem,
        removeLoadingItem: attachments.removeLoadingItem,
        onFileReady: (file, artifactId) => attachments.addFiles([file], artifactId),
      })
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [attachments, cursorPos, draft, mentionQueryObj]
  )

  const handleSend = async (overrideText?: string, opts?: { officePlanMode?: boolean; composerDraft?: string }) => {
    if (sendingRef.current) return
    sendingRef.current = true
    setSending(true)
    try {
      await sendOfficeTaskMessage({
        activeBotId,
        activeBotName: activeBot?.name,
        effectiveModelConfigured,
        overrideText,
        // 语音直发携带刚合并的草稿，成功后与键盘提交一样清空；计划指令才用 overrideText。
        draft: opts?.composerDraft ?? draft,
        activeQuote,
        effectivePlanMode: opts?.officePlanMode ?? planMode,
        attachments,
        onOpenModelSettings,
        onAfterSendClear: () => {
          updateDraft("")
          setCursorPos(0)
          setMentionForced(false)
          setPlanRevising(false)
          setActiveQuote(null)
          attachments.clearAll()
        },
        onRefreshChat: () => loadChat(activeBotId, { silent: true }),
        onRefreshDeliverables: () => void preview.loadDeliverables(activeBotId, { silent: true }),
        onLedgerDirty,
      })
    } finally {
      sendingRef.current = false
      setSending(false)
    }
  }

  const handleInterrupt = async () => {
    if (!activeBotId) return
    try {
      await gatewayApi.interruptTaskBotChat(activeBotId)
      await loadChat(activeBotId, { silent: true })
    } catch {
      toast.add({ title: "停止失败，请稍后重试", type: "error" })
    }
  }

  const handleNewTopic = async () => {
    if (!activeBotId || running) {
      if (running) toast.add({ title: "请先停止当前回复再新开话题", type: "info" })
      return
    }
    try {
      await gatewayApi.clearTaskBotChat(activeBotId)
      setNewTopicConfirmOpen(false)
      setMessages([])
      setThread(null)
      setLiveActivity(null)
      setConfirmedPlanIds(new Set())
      setSavedMsgIds(new Set())
      toast.add({ title: "已开启新话题", type: "success" })
      await loadChat(activeBotId, { silent: true })
      onLedgerDirty?.()
    } catch {
      toast.add({ title: "新开话题失败，请稍后重试", type: "error" })
    }
  }

  const handleConfirmPlan = async (msgId: string) => {
    if (confirmingPlanId || running || !activeBotId) return
    setConfirmingPlanId(msgId)
    try {
      setPlanMode(false)
      setPlanRevising(false)
      await handleSend("请按以上计划正式开始执行，并交付对应文件。", { officePlanMode: false })
      setConfirmedPlanIds((prev) => new Set(prev).add(msgId))
    } finally {
      setConfirmingPlanId(null)
    }
  }

  const handleResolveApproval = async (decision: "approved" | "rejected") => {
    const approval = thread?.pendingApproval
    if (!approval || !activeBotId || resolvingApproval) return
    setResolvingApproval(true)
    try {
      await gatewayApi.resolveTaskBotChatApproval(activeBotId, approval.approvalId, decision)
      toast.add({ title: decision === "approved" ? "已确认继续执行" : "已拒绝该操作", type: "info" })
      await loadChat(activeBotId, { silent: true })
    } catch {
      toast.add({ title: "提交确认失败，请稍后重试", type: "error" })
    } finally {
      setResolvingApproval(false)
    }
  }

  const handleResolveInputCancel = async () => {
    const req = thread?.pendingInput
    if (!req || !activeBotId || resolvingInput) return
    setResolvingInput(true)
    try {
      await gatewayApi.resolveTaskBotChatInput(activeBotId, req.id, {}, { cancel: true })
      await loadChat(activeBotId, { silent: true })
    } catch {
      toast.add({ title: "操作失败，请稍后重试", type: "error" })
    } finally {
      setResolvingInput(false)
    }
  }

  const previewTabs: OfficePreviewTabItem[] = React.useMemo(
    () => preview.deliverables.map(mapDeliverableToPreviewTab),
    [preview.deliverables]
  )

  const liveProcess = React.useMemo(
    () => mapTaskBotStepsToOfficeProcess(liveActivity?.steps, liveActivity?.plan, thread?.status),
    [liveActivity?.steps, liveActivity?.plan, thread?.status]
  )

  const lastAssistantId = React.useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i]?.role === "assistant") return messages[i]!.id
    }
    return ""
  }, [messages])

  const lastUserAfterAssistant = React.useMemo(() => {
    if (!lastAssistantId) return false
    const idx = messages.findIndex((m) => m.id === lastAssistantId)
    return idx >= 0 && messages.slice(idx + 1).some((m) => m.role === "user")
  }, [messages, lastAssistantId])

  if (botsLoaded && bots.length === 0) {
    return (
      <OfficeChatColdStartStage
        onHired={(bot) => {
          setBots([bot])
          saveLastOfficeBotId(bot.id)
          setActiveBotId(bot.id)
          onBotChange?.(bot.id)
        }}
        onOpenMarket={() => onOpenMarket?.()}
      />
    )
  }

  const showPreviewPanel = previewPluginEnabled && preview.previewExpanded
  const isMobileViewport = () => typeof window !== "undefined" && window.innerWidth < 1024

  return (
    <div className="flex min-h-0 w-full flex-1 flex-col overflow-hidden">
      {preview.htmlSource && "botId" in preview.htmlSource && preview.htmlSource.botId === activeBotId && (
        <OfficeHtmlPreview source={preview.htmlSource} onClose={() => preview.setHtmlSource(null)} />
      )}
      <input
        ref={previewUploadRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? [])
          e.target.value = ""
          void preview.handleUploadToPreview(files)
        }}
      />

      <OfficeTaskHeader
        activeBot={activeBot}
        running={running}
        deliverableCount={preview.deliverables.length}
        unreadCount={preview.newCollectedCount}
        previewEnabled={previewPluginEnabled}
        previewExpanded={preview.previewExpanded}
        localFolderId={localFolder.folderId}
        localFolderAlias={localFolder.alias}
        localFolderStatus={localFolder.status}
        onTogglePreview={() => {
          if (isMobileViewport()) {
            preview.setMobilePreviewOpen(true)
            return
          }
          if (preview.previewExpanded) preview.collapsePreview(true)
          else preview.expandPreview(true)
        }}
        onSelectLocalFolder={(folderId) => void handleBindLocalFolder(folderId)}
        onRequestAddLocalFolder={handleOpenAddFolder}
        onOpenMobileNav={onOpenMobileNav}
        onOpenTeam={onOpenTeam}
        onRequestNewTopic={() => setNewTopicConfirmOpen(true)}
      />

      <div
        ref={splitContainerRef}
        className={cn(
          "flex min-h-0 flex-1 overflow-hidden",
          split.dragging && "select-none"
        )}
      >
        <section
          style={showPreviewPanel && split.isDesktop ? { width: `${split.ratio}%` } : undefined}
          className={cn(
            "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden",
            showPreviewPanel && "lg:min-w-[360px] lg:flex-none lg:shrink-0"
          )}
        >
          <div className="relative flex min-h-0 flex-1 flex-col">
            <div
              ref={containerRef}
              onScroll={handleScroll}
              className={cn(
                "min-h-0 flex-1 overflow-y-auto px-3 py-4",
                !showPreviewPanel && "sm:px-6"
              )}
            >
              <div
                ref={contentRef}
                className={cn(
                  "mx-auto flex w-full flex-col gap-5",
                  showPreviewPanel ? "max-w-full" : "max-w-[780px]"
                )}
              >
                <OfficeTaskStream
                  activeBot={activeBot}
                  messages={messages}
                  thread={thread}
                  liveActivity={liveActivity}
                  liveProcess={liveProcess}
                  chatLoading={chatLoading}
                  running={running}
                  lastAssistantId={lastAssistantId}
                  lastUserAfterAssistant={lastUserAfterAssistant}
                  savedMsgIds={savedMsgIds}
                  confirmedPlanIds={confirmedPlanIds}
                  confirmingPlanId={confirmingPlanId}
                  localFolderStatus={localFolder.status}
                  modelConfigured={effectiveModelConfigured}
                  previewExpanded={preview.previewExpanded}
                  newCollectedCount={preview.newCollectedCount}
                  previewEnabled={previewPluginEnabled}
                  activeArtifactId={showPreviewPanel ? preview.activePreviewId : undefined}
                  unreadArtifactIds={preview.unreadIds}
                  canSaveToFolder={localFolder.status === "available"}
                  resolvingApproval={resolvingApproval}
                  resolvingInput={resolvingInput}
                  onUnbindFolder={() => void handleBindLocalFolder(null)}
                  onOpenModelSettings={onOpenModelSettings}
                  onOpenFileLink={preview.handleOpenFileLink}
                  onOpenAttachment={(req) => void preview.handleOpenPreviewRequest(req)}
                  onPlayBriefing={onPlayBriefing}
                  onSaveDeliverable={(messageId, content) => setSaveDialogTarget({ messageId, content })}
                  onConfirmPlan={(messageId) => void handleConfirmPlan(messageId)}
                  onRevisePlan={() => { setPlanMode(true); setPlanRevising(true); window.requestAnimationFrame(() => textareaRef.current?.focus()) }}
                  onPreviewArtifact={(ref) => preview.openArtifactCard(ref, isMobileViewport())}
                  onDownloadArtifact={(ref) => void preview.downloadArtifactCard(ref)}
                  onSaveArtifactToFolder={setSaveFolderTarget}
                  onResolveApproval={(decision) => void handleResolveApproval(decision)}
                  onResolveInputCancel={() => void handleResolveInputCancel()}
                />
              </div>
            </div>

            {showJumpBottom && (
              <button
                type="button"
                aria-label="回到底部"
                onClick={() => scrollToBottom("smooth")}
                className="office-card-surface absolute right-5 bottom-3 z-20 inline-flex size-9 items-center justify-center rounded-full text-[var(--office-fg)] shadow-[var(--office-shadow-lift)] max-sm:size-11"
              >
                <ArrowDownIcon className="size-4" />
              </button>
            )}
          </div>

          <div
            className={cn(
              "mx-auto w-full shrink-0 px-3 pt-2 pb-3 sm:pb-4",
              showPreviewPanel ? "max-w-full" : "max-w-[780px] sm:px-6"
            )}
          >
            <OfficeComposer
              variant="dock"
              value={draft}
              onChange={(val, pos) => {
                updateDraft(val)
                setCursorPos(pos)
              }}
              onCursorChange={setCursorPos}
              onSubmit={(composerDraft) => void handleSend(undefined, { composerDraft })}
              onStop={() => void handleInterrupt()}
              inputRef={textareaRef}
              placeholder={
                planMode
                  ? "描述目标，先列执行步骤与大纲，确认后再动手…"
                  : `交代给「${activeBot?.name || "数字员工"}」，输入 @ 可引用文件…`
              }
              sending={sending}
              running={running}
              attachments={attachments}
              mentionOpen={mentionOpen}
              mentionItems={mentionSearch.items}
              mentionLoading={mentionSearch.loading}
              mentionActiveIdx={mentionActiveIdx}
              onMentionHoverIdx={setMentionActiveIdx}
              onMentionSelect={handleSelectDeliverableMention}
              onMentionToggle={() => {
                if (mentionOpen) {
                  setMentionForced(false)
                  if (mentionQueryObj) setMentionDismissedDraft(draft)
                } else {
                  setMentionDismissedDraft(null)
                  setMentionForced(true)
                }
              }}
              onMentionClose={() => {
                setMentionForced(false)
                if (mentionQueryObj) setMentionDismissedDraft(draft)
              }}
              mentionTriggerRef={mentionTriggerRef}
              planMode={planMode}
              onPlanModeChange={setPlanMode}
              planRevising={planRevising}
              onCancelPlanRevise={() => setPlanRevising(false)}
              quote={activeQuote}
              onClearQuote={() => setActiveQuote(null)}
              showLocalFolder
              localFolderClassName="md:hidden"
              localFolderId={localFolder.folderId}
              localFolderAlias={localFolder.alias}
              localFolderStatus={localFolder.status}
              onSelectLocalFolder={(folderId) => void handleBindLocalFolder(folderId)}
              onRequestAddLocalFolder={handleOpenAddFolder}
              voiceEnabled={voicePluginEnabled}
              onOpenVoiceSettings={onOpenModelSettings}
            />
          </div>
        </section>

        <OfficeOnDemandPreviewPane
          containerRef={splitContainerRef}
          split={split}
          previewEnabled={previewPluginEnabled}
          showDesktopPanel={showPreviewPanel}
          mobileOpen={preview.mobilePreviewOpen}
          onMobileOpenChange={preview.setMobilePreviewOpen}
          items={previewTabs}
          rawDeliverables={preview.deliverables}
          activeId={preview.activePreviewId}
          unreadIds={preview.unreadIds}
          newBannerCount={preview.newCollectedCount}
          loading={preview.deliverablesLoading}
          availableTags={preview.availableTags}
          sheetDescription="查看与精修当前对话生成的文件"
          onSelectId={(id) => {
            preview.setActivePreviewId(id)
            preview.setUnreadIds((prev) => {
              if (!prev.has(id)) return prev
              const next = new Set(prev)
              next.delete(id)
              return next
            })
            if (preview.newCollectedCount > 0) preview.setNewCollectedCount(0)
          }}
          onViewLatestNew={() => {
            if (preview.deliverables[0]) preview.setActivePreviewId(preview.deliverables[0].artifactId)
            preview.setUnreadIds(new Set())
            preview.setNewCollectedCount(0)
          }}
          onDismissNewBanner={() => preview.setNewCollectedCount(0)}
          onCollapseDesktop={() => preview.collapsePreview(true)}
          onUploadFile={() => previewUploadRef.current?.click()}
          onOpenPrompts={onOpenPrompts}
          onUpdateTags={preview.handleUpdateTags}
          onHandoff={onHandoff}
          onOpenChannelSettings={onOpenChannelSettings}
          precisionContext={activeBotId ? {
            scope: "taskbot", botId: activeBotId, botName: activeBot?.name,
            onSubmitPrepared: async (prepared) => {
              try {
                await gatewayApi.sendTaskBotChat(activeBotId, prepared.agentPrompt)
                preview.setMobilePreviewOpen(false); await loadChat(activeBotId, { silent: true }); return true
              } catch { return false }
            },
          } : undefined}
          onLockAnchor={(doc, detail) => {
            const hint = detail || doc.anchorHint || doc.title
            updateDraft((draft.trim() ? `${draft.trim()}\n` : "") + `【针对 ${doc.title} · ${hint}】`)
            preview.setMobilePreviewOpen(false)
            window.requestAnimationFrame(() => textareaRef.current?.focus())
          }}
        />
      </div>
      <OfficeSaveToFolderDialog target={saveFolderTarget} folderId={localFolder.folderId} folderAlias={localFolder.alias} onClose={() => setSaveFolderTarget(null)} />

      <React.Suspense fallback={null}>
        {folderDialogOpen && (
          <LazyLocalFolderDialog
            open={folderDialogOpen}
            onOpenChange={setFolderDialogOpen}
            maxFolders={folderMeta.maxFolders}
            currentCount={folderMeta.currentCount}
            onBound={(folder) => {
              setFolderDialogOpen(false)
              void handleBindLocalFolder(folder.folderId)
            }}
          />
        )}
      </React.Suspense>

      <OfficeSaveDeliverableDialog
        open={Boolean(saveDialogTarget)}
        onOpenChange={(open) => !open && setSaveDialogTarget(null)}
        contentText={saveDialogTarget?.content || ""}
        sessionId={activeBotId ? `taskbot:${activeBotId}` : undefined}
        sourceBotName={activeBot?.name}
        originLabel="对话回复"
        availableTags={preview.availableTags}
        onSaved={(item) => {
          if (saveDialogTarget) {
            setSavedMsgIds((prev) => new Set(prev).add(saveDialogTarget.messageId))
          }
          preview.seenDeliverableIdsRef.current.add(item.artifactId)
          preview.setDeliverables((prev) =>
            prev.some((i) => i.artifactId === item.artifactId) ? prev : [item, ...prev]
          )
          preview.setActivePreviewId(item.artifactId)
          if (isMobileViewport()) preview.setMobilePreviewOpen(true)
          else preview.expandPreview(true)
          invalidateOfficeMentionCache()
        }}
      />

      <AlertDialog open={newTopicConfirmOpen} onOpenChange={setNewTopicConfirmOpen}>
        <AlertDialogContent className="rounded-[var(--radius-2xl)] bg-[var(--office-card)] text-[var(--office-fg)]">
          <AlertDialogHeader>
            <AlertDialogTitle>开启新话题？</AlertDialogTitle>
            <AlertDialogDescription>
              当前对话记录将被清空，已生成的文件仍保留在「文件与目录」中。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="max-sm:min-h-[44px]">取消</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => void handleNewTopic()}
              className="bg-[var(--office-primary)] text-[var(--office-primary-fg)] max-sm:min-h-[44px]"
            >
              确认清空
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
