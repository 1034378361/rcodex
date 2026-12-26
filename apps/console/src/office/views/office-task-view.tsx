import * as React from "react"
import {
  ArrowDownIcon,
  AtSignIcon,
  PanelLeftIcon,
  PanelRightIcon,
  RotateCcwIcon,
  SendIcon,
  SquareIcon,
  UserRoundCogIcon,
} from "lucide-react"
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
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { consoleRealtime } from "@/lib/console-realtime"
import { subscribeRemoteNodeSelection } from "@/lib/remote-node-selection"
import {
  gatewayApi,
  type TaskBot,
  type TaskBotChatMessage,
  type TaskBotChatResponse,
  type TaskBotLiveActivity,
} from "@/lib/gateway-api"
import {
  isOfficeTaskBotPreviewable,
  OFFICE_TASKBOT_PREVIEW_MAX_BYTES,
  sanitizeOfficePreviewErrorMessage,
  type OfficeTaskBotFilePreviewRequest,
} from "@/lib/office-taskbot-preview-helpers"
import { useModelCatalogState } from "@/components/model-picker-popover"
import type { OfficeTagCount } from "@/office/office-api"
import {
  readOfficeLeftRailPreference,
  readOfficePreviewPreference,
  resolveOfficeLeftRailVisible,
  shouldAutoExpandOfficePreview,
  writeOfficeLeftRailPreference,
  writeOfficePreviewPreference,
} from "@/office/lib/office-layout-state"
import {
  fileToBase64,
  isIngestableOfficeFile,
  OfficeAttachButton,
  OfficeAttachmentTray,
  useOfficeAttachments,
} from "@/office/office-attachments"
import { OfficeEmptyState } from "@/office/office-empty-state"
import { OfficeDeliverableMentionPanel } from "@/office/office-deliverable-mention-panel"
import {
  isSameDeliverableSnapshot,
  type OfficeBriefingQuote,
  type OfficeDeliverableHandoffPayload,
} from "@/office/office-handoff-types"
import {
  OfficeQuoteBanner,
  OfficeSaveDeliverableDialog,
} from "@/office/office-handoff-widgets"
import { extractActiveMentionQuery } from "@/office/office-group-helpers"
import { removeMentionToken } from "@/office/office-mention-helpers"
import { hasEnabledOfficeModels } from "@/office/office-model-store"
import {
  OfficePlanModeToggle,
  OfficePlanRevisingBanner,
} from "@/office/office-plan-widgets"
import { OfficeProcessCard } from "@/office/office-process-card"
import { mapTaskBotStepsToOfficeProcess } from "@/office/office-process-mapper"
import {
  resolveDefaultOfficeBotId,
  saveLastOfficeBotId,
} from "@/office/office-quick-hire"
import {
  fetchOfficeDeliverables,
  importTaskBotFileToOfficeDeliverable,
  ingestOfficeDeliverable,
  updateOfficeDeliverableTags,
  type OfficeDeliverableItem,
} from "@/office/office-sprint2-api"
import {
  mapDeliverableToPreviewTab,
  OfficeDeliverablePreviewStage,
  type OfficePreviewTabItem,
} from "@/office/preview/office-deliverable-preview-stage"
import {
  OfficeSplitResizer,
  useOfficeSplitRatio,
} from "@/office/preview/office-split-resizer"
import {
  attachMentionedDeliverable,
  invalidateOfficeMentionCache,
  useOfficeDeliverableMention,
} from "@/office/use-office-deliverable-mention"
import { useBuiltinCapabilityEnabled } from "@/components/plugins/builtin-tool-slots"
import { OfficeVoiceTrigger } from "@/office/voice/office-voice-trigger"
import { useOfficeChatScroll } from "@/office/use-office-chat-scroll"
import { OfficeEmployeeChatBubble } from "@/office/views/office-employee-chat-bubble"
import { OfficeChatColdStartStage } from "@/office/views/office-employee-cold-start"
import { OfficeEmployeeSwitcher } from "@/office/views/office-employee-switcher"
import { cn } from "@/lib/utils"

export interface OfficeAudioBriefPayload {
  title: string
  points: string[]
  sourceText?: string
}

import {
  focusAndSelectFirstPlaceholder,
  resolveDraftInjection,
} from "@/office/prompt-templates/office-prompt-helpers"
import type { PendingPromptInjection } from "@/office/prompt-templates/use-office-prompt-library"

import {
  LocalAttachBatchError,
  resolvePendingAttachmentsForSend,
} from "@/office/local-folders/office-local-folders-api"
import type { OfficeLocalFileRef } from "@/office/office-handoff-types"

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
  modelConfigured?: boolean
  libreOfficeAvailable?: boolean
}

function splitBriefPoints(text: string): string[] {
  const parts = text
    .split(/\n+/)
    .map((line) => line.replace(/^[-*•\d.)、]+\s*/, "").trim())
    .filter(Boolean)
  if (parts.length > 0) return parts.slice(0, 5)
  return [text.trim().slice(0, 120)]
}

function isThreadRunning(status?: string): boolean {
  const s = String(status ?? "").toLowerCase()
  return s === "running" || s === "starting" || s === "queued"
}

function extractFileNameFromHref(href: string, label: string): string {
  const cleaned = String(href || label || "")
    .trim()
    .replace(/^file:\/\//i, "")
    .replace(/[?#].*$/, "")
    .replace(/:\d+(?::\d+)?$/, "")
  return cleaned.split(/[/\\]/).pop() || label || ""
}

/**
 * 纯净办公版「对话」主工作台（方案 A）：
 * - 彻底告别裸聊模型，采用「顶栏员工切换器 + 40% 纯净 1v1 对话 + 60% 常驻 16:9 实时预览舞台」；
 * - 完整集成过程可视化、先出计划确认、@ 引用文件、附件上传、语音输入、朗读与存为文件；
 * - 零模型名 / tok/s / Shell / 模型选择器 / 代码项目选择器。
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
  modelConfigured = true,
}: OfficeTaskViewProps) {
  const catalogState = useModelCatalogState()
  const effectiveModelConfigured = catalogState.loaded
    ? hasEnabledOfficeModels(catalogState.catalog)
    : modelConfigured

  const attachments = useOfficeAttachments(10)
  const previewUploadRef = React.useRef<HTMLInputElement | null>(null)
  const textareaRef = React.useRef<HTMLTextAreaElement | null>(null)
  const splitContainerRef = React.useRef<HTMLDivElement | null>(null)
  const split = useOfficeSplitRatio()
  const chatReqSeqRef = React.useRef(0)
  const chatAbortRef = React.useRef<AbortController | null>(null)
  const draftsByBotRef = React.useRef<Map<string, string>>(new Map())
  const activeBotIdRef = React.useRef("")
  const sendingRef = React.useRef(false)
  const prevRunningRef = React.useRef(false)
  const seenDeliverableIdsRef = React.useRef<Set<string>>(new Set())
  const lastDeliverablePollAtRef = React.useRef(0)
  const deliverablePollTimerRef = React.useRef<number | null>(null)

  const [bots, setBots] = React.useState<TaskBot[]>([])
  const [botsLoaded, setBotsLoaded] = React.useState(false)
  const [activeBotId, setActiveBotId] = React.useState("")
  const [thread, setThread] = React.useState<TaskBotChatResponse["thread"] | null>(null)
  const [liveActivity, setLiveActivity] = React.useState<TaskBotLiveActivity | null>(null)
  const [chatLoading, setChatLoading] = React.useState(false)
  const [messages, setMessages] = React.useState<TaskBotChatMessage[]>([])

  const [deliverables, setDeliverables] = React.useState<OfficeDeliverableItem[]>([])
  const [availableTags, setAvailableTags] = React.useState<OfficeTagCount[]>([])
  const [deliverablesLoading, setDeliverablesLoading] = React.useState(false)
  const [activePreviewId, setActivePreviewId] = React.useState("")
  const [unreadIds, setUnreadIds] = React.useState<Set<string>>(() => new Set())
  const [newCollectedCount, setNewCollectedCount] = React.useState(0)
  // PATROL-81：办公模式右侧预览默认收起（false），避免无产物时压缩主对话区
  const [previewExpanded, setPreviewExpanded] = React.useState(false)
  const manuallyCollapsedRef = React.useRef(readOfficePreviewPreference() === "collapsed")
  const [leftRailPreferred, setLeftRailPreferred] = React.useState(() =>
    readOfficeLeftRailPreference()
  )
  const [viewportWidth, setViewportWidth] = React.useState(() =>
    typeof window !== "undefined" ? window.innerWidth : 1440
  )
  const [containerWidth, setContainerWidth] = React.useState(0)
  const [mobileTab, setMobileTab] = React.useState<"chat" | "files">("chat")

  const expandPreview = React.useCallback((persist = true) => {
    manuallyCollapsedRef.current = false
    setPreviewExpanded(true)
    setNewCollectedCount(0)
    if (persist) writeOfficePreviewPreference("expanded")
  }, [])

  const collapsePreview = React.useCallback((persist = true) => {
    manuallyCollapsedRef.current = true
    setPreviewExpanded(false)
    if (persist) writeOfficePreviewPreference("collapsed")
  }, [])

  React.useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth)
    window.addEventListener("resize", onResize)
    return () => window.removeEventListener("resize", onResize)
  }, [])

  React.useEffect(() => {
    const el = splitContainerRef.current
    if (!el || typeof ResizeObserver === "undefined") return
    const update = () => setContainerWidth(el.clientWidth)
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const [draft, setDraft] = React.useState("")
  const [cursorPos, setCursorPos] = React.useState(0)
  const [mentionForced, setMentionForced] = React.useState(false)
  const [mentionDismissedDraft, setMentionDismissedDraft] = React.useState<string | null>(null)
  const mentionTriggerRef = React.useRef<HTMLButtonElement | null>(null)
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

  activeBotIdRef.current = activeBotId

  const activeBot = React.useMemo(
    () => bots.find((b) => b.id === activeBotId) ?? null,
    [bots, activeBotId]
  )
  const running = isThreadRunning(thread?.status)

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

  const loadDeliverables = React.useCallback(
    async (botId: string, opts?: { silent?: boolean; signal?: AbortSignal }) => {
      if (!botId) {
        setDeliverables([])
        setActivePreviewId("")
        return []
      }
      if (!opts?.silent) setDeliverablesLoading(true)
      try {
        const page = await fetchOfficeDeliverables({ botId, page: 1, pageSize: 20 })
        if (opts?.signal?.aborted || activeBotIdRef.current !== botId) return []
        const items = page?.items ?? []
        if (page?.availableTags) setAvailableTags(page.availableTags)

        // 平静技术：首次为空直接点亮最新；阅读旧稿时仅标记未读角标与顶栏提示条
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
        if (freshIds.length > 0 && opts?.silent) {
          if (
            shouldAutoExpandOfficePreview({
              freshDeliverableCount: freshIds.length,
              manuallyCollapsed: manuallyCollapsedRef.current,
            })
          ) {
            setActivePreviewId(freshIds[0]!)
            setPreviewExpanded(true)
            setNewCollectedCount(0)
          } else {
            setUnreadIds((prev) => {
              const next = new Set(prev)
              for (const id of freshIds) next.add(id)
              return next
            })
            setNewCollectedCount((c) => c + freshIds.length)
          }
        } else if (
          isInitialLoad &&
          items.length > 0 &&
          !manuallyCollapsedRef.current &&
          readOfficePreviewPreference() === "expanded"
        ) {
          setPreviewExpanded(true)
        }
        setActivePreviewId((prev) => {
          if (prev && items.some((i) => i.artifactId === prev)) return prev
          return items[0]?.artifactId ?? ""
        })
        return items
      } catch {
        return []
      } finally {
        if (!opts?.silent && !opts?.signal?.aborted) {
          setDeliverablesLoading(false)
        }
      }
    },
    []
  )

  const loadChat = React.useCallback(
    async (botId: string, opts?: { silent?: boolean; signal?: AbortSignal }) => {
      if (!botId) {
        setThread(null)
        setMessages([])
        setLiveActivity(null)
        return
      }
      if (!opts?.silent) setChatLoading(true)
      try {
        const resp = await gatewayApi.getTaskBotChat(botId, {
          limit: 60,
          signal: opts?.signal,
        })
        if (opts?.signal?.aborted || activeBotIdRef.current !== botId) return
        setThread(resp.thread ?? null)
        setMessages(Array.isArray(resp.thread?.messages) ? resp.thread.messages : [])
        setLiveActivity(resp.liveActivity ?? null)
      } catch (err) {
        if ((err as { name?: string })?.name === "AbortError") return
        if (!opts?.silent && activeBotIdRef.current === botId) {
          setThread(null)
          setMessages([])
        }
      } finally {
        if (!opts?.silent && !opts?.signal?.aborted && activeBotIdRef.current === botId) {
          setChatLoading(false)
        }
      }
    },
    []
  )

  const loadBots = React.useCallback(
    async (preferredId?: string) => {
      try {
        const resp = await gatewayApi.listTaskBots()
        const enabled = Array.isArray(resp.bots)
          ? resp.bots.filter((b) => b.enabled !== false)
          : []
        setBots(enabled)
        const current = activeBotIdRef.current
        const nextId =
          preferredId && enabled.some((b) => b.id === preferredId)
            ? preferredId
            : current && enabled.some((b) => b.id === current)
              ? current
              : resolveDefaultOfficeBotId(enabled)
        if (nextId !== current) {
          setActiveBotId(nextId)
          if (nextId) {
            saveLastOfficeBotId(nextId)
            onBotChange?.(nextId)
          }
        }
      } catch {
        // 保留既有列表
      } finally {
        setBotsLoaded(true)
      }
    },
    [onBotChange]
  )

  React.useEffect(() => {
    void loadBots(initialBotId)
  }, [initialBotId, loadBots])

  // 切换员工：取消在途请求、按 botId 重置已读与预览、加载新员工聊天与专属文件
  React.useEffect(() => {
    chatAbortRef.current?.abort()
    const ac = new AbortController()
    chatAbortRef.current = ac
    const seq = ++chatReqSeqRef.current
    seenDeliverableIdsRef.current = new Set()
    setUnreadIds(new Set())
    setNewCollectedCount(0)
    setActivePreviewId("")
    setPlanRevising(false)
    setDraft(draftsByBotRef.current.get(activeBotId) ?? "")

    if (!activeBotId) {
      setThread(null)
      setMessages([])
      setLiveActivity(null)
      setDeliverables([])
      return () => ac.abort()
    }

    void Promise.all([
      loadChat(activeBotId, { signal: ac.signal }),
      loadDeliverables(activeBotId, { signal: ac.signal }),
    ]).then(() => {
      if (seq !== chatReqSeqRef.current) return
    })

    return () => {
      ac.abort()
      if (deliverablePollTimerRef.current !== null) {
        window.clearTimeout(deliverablePollTimerRef.current)
        deliverablePollTimerRef.current = null
      }
      lastDeliverablePollAtRef.current = 0
    }
  }, [activeBotId, loadChat, loadDeliverables])

  // 承接转发附件与定时任务引用条（追加挂载、不覆盖草稿、不自动发送）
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
          title: `发送栏最多携带 10 份文件，已加入前 ${stat.addedCount} 份，其余 ${stat.skippedCount} 份未加入`,
          type: "warning",
        })
      }
    }
    onConsumePendingHandoff?.()
  }, [pendingQuote, pendingFiles, pendingLocalFileRefs, attachments, onConsumePendingHandoff])

  // 实时订阅员工状态推送：过滤非当前员工事件，节流静默刷文件列表，避免流式输出期间风暴式重绘预览
  React.useEffect(() => {
    const THROTTLE_MS = 3500
    const scheduleDeliverablesRefresh = (botId: string) => {
      const elapsed = Date.now() - lastDeliverablePollAtRef.current
      if (elapsed >= THROTTLE_MS) {
        lastDeliverablePollAtRef.current = Date.now()
        void loadDeliverables(botId, { silent: true })
        return
      }
      if (deliverablePollTimerRef.current !== null) return
      deliverablePollTimerRef.current = window.setTimeout(() => {
        deliverablePollTimerRef.current = null
        if (activeBotIdRef.current !== botId) return
        lastDeliverablePollAtRef.current = Date.now()
        void loadDeliverables(botId, { silent: true })
      }, THROTTLE_MS - elapsed)
    }

    const unsub = consoleRealtime.subscribe((msg) => {
      if (msg.type === "taskbot-update") {
        void loadBots()
        const targetId = activeBotIdRef.current
        if (!targetId) return
        if (msg.payload.botId && msg.payload.botId !== targetId) return
        void loadChat(targetId, { silent: true })
        scheduleDeliverablesRefresh(targetId)
      }
    })
    // 切换远程节点/工作空间或页面切回可见时，立即强制拉取权威智能体运行态快照，防状态滞后。
    const unsubNode = subscribeRemoteNodeSelection(() => {
      chatAbortRef.current?.abort()
      void loadBots()
      const targetId = activeBotIdRef.current
      if (targetId) {
        void loadChat(targetId, { silent: true })
      }
    })
    const onVisibility = () => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") {
        void loadBots()
        const targetId = activeBotIdRef.current
        if (targetId) {
          void loadChat(targetId, { silent: true })
        }
      }
    }
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibility)
    }
    return () => {
      unsub()
      unsubNode()
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibility)
      }
      if (deliverablePollTimerRef.current !== null) {
        window.clearTimeout(deliverablePollTimerRef.current)
        deliverablePollTimerRef.current = null
      }
    }
  }, [loadBots, loadChat, loadDeliverables])

  React.useEffect(() => {
    const wasRunning = prevRunningRef.current
    prevRunningRef.current = running
    if (wasRunning && !running && activeBotId) {
      void loadDeliverables(activeBotId, { silent: true })
    }
  }, [running, activeBotId, loadDeliverables])

  // 运行中且页面可见时的轻量兜底刷新（失焦暂停、结束即销毁）
  React.useEffect(() => {
    if (!running || !activeBotId) return
    const tick = () => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return
      void loadChat(activeBotId, { silent: true })
    }
    const timer = window.setInterval(tick, 2500)
    return () => window.clearInterval(timer)
  }, [running, activeBotId, loadChat])

  const chatScroll = useOfficeChatScroll({
    scopeKey: activeBotId,
    itemCount: messages.length,
    loading: chatLoading,
    streaming: running,
  })

  const updateDraft = (value: string) => {
    setDraft(value)
    if (activeBotId) {
      draftsByBotRef.current.set(activeBotId, value)
    }
  }

  const handleSelectBot = (botId: string) => {
    if (botId === activeBotId) return
    if (activeBotId) draftsByBotRef.current.set(activeBotId, draft)
    saveLastOfficeBotId(botId)
    // 切换对话时立即清空旧对话产物与未读并收起旧预览，避免残留前一个员工的预览稿。
    seenDeliverableIdsRef.current = new Set()
    setDeliverables([])
    setActivePreviewId("")
    setUnreadIds(new Set())
    setNewCollectedCount(0)
    setPreviewExpanded(false)
    setActiveBotId(botId)
    onBotChange?.(botId)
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

  const handleSend = async (overrideText?: string, opts?: { officePlanMode?: boolean }) => {
    if (sendingRef.current || !activeBotId) return
    if (!effectiveModelConfigured) {
      toast.add({ title: "请先配置模型服务后开始对话", type: "info" })
      onOpenModelSettings()
      return
    }
    const baseText = (overrideText ?? draft).trim()
    const pendingItems = attachments.items
    if (!baseText && pendingItems.length === 0) return

    const finalText = activeQuote
      ? `【引用：《${activeQuote.title}》】\n${activeQuote.content.slice(0, 1800)}\n\n${baseText || "请基于以上内容继续帮我分析。"}`
      : baseText || "请查看并处理我上传的附件"

    const effectivePlanMode = opts?.officePlanMode ?? planMode

    sendingRef.current = true
    setSending(true)
    try {
      const { uploaded, filesToIngest } = await resolvePendingAttachmentsForSend({
        items: pendingItems,
        targetScope: "taskbot",
        botId: activeBotId,
        uploadFiles: (files) => gatewayApi.uploadTaskBotAttachments(activeBotId, files),
      })
      await gatewayApi.sendTaskBotChat(
        activeBotId,
        finalText,
        undefined,
        uploaded,
        effectivePlanMode ? { officePlanMode: true } : undefined
      )

      if (filesToIngest.length > 0) {
        const botName = activeBot?.name || "数字员工"
        for (const file of filesToIngest) {
          if (!isIngestableOfficeFile(file)) continue
          void fileToBase64(file)
            .then((contentBase64) =>
              ingestOfficeDeliverable({
                fileName: file.name,
                contentBase64,
                sessionId: `taskbot:${activeBotId}`,
                sourceBotName: botName,
              })
            )
            .then(() => {
              invalidateOfficeMentionCache()
              void loadDeliverables(activeBotId, { silent: true })
            })
            .catch(() => {})
        }
      }

      if (!overrideText) {
        updateDraft("")
        setCursorPos(0)
        setMentionForced(false)
        setPlanRevising(false)
        setActiveQuote(null)
        attachments.clearAll()
      }
      await loadChat(activeBotId, { silent: true })
    } catch (err) {
      if (err instanceof LocalAttachBatchError) {
        if (err.failedItems.length > 0) {
          attachments.setLocalFileErrors(err.failedItems)
        }
        toast.add({
          title: `${err.message}，已为您保留草稿与其余附件`,
          type: "warning",
        })
      } else {
        toast.add({
          title: sanitizeOfficePreviewErrorMessage(err, "发送失败，请稍后重试"),
          type: "error",
        })
      }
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
    if (!activeBotId) return
    if (running) {
      toast.add({ title: "请先停止当前回复再新开话题", type: "info" })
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
      await handleSend("请按以上计划正式开始执行，并交付对应文件。", {
        officePlanMode: false,
      })
      setConfirmedPlanIds((prev) => new Set(prev).add(msgId))
    } finally {
      setConfirmingPlanId(null)
    }
  }

  const handleRevisePlan = () => {
    setPlanMode(true)
    setPlanRevising(true)
    window.requestAnimationFrame(() => textareaRef.current?.focus())
  }

  // 点击正文文件链接或附件芯片：优先命中已有预览，否则幂等导入后直接点亮右侧 16:9 舞台
  const handleOpenPreviewRequest = React.useCallback(
    async (req: OfficeTaskBotFilePreviewRequest) => {
      if (req.sizeBytes && req.sizeBytes > OFFICE_TASKBOT_PREVIEW_MAX_BYTES) {
        toast.add({ title: "文件超出 20 MB 在线预览上限，请直接下载查看", type: "warning" })
        return
      }
      const targetName = (req.displayName || req.relativePath || "").toLowerCase()
      const matchedLocal = deliverables.find(
        (d) => targetName && d.displayTitle.toLowerCase() === targetName
      )
      if (matchedLocal) {
        setActivePreviewId(matchedLocal.artifactId)
        expandPreview(true)
        setMobileTab("files")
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
            sourceBotName: activeBot?.name || "数字员工",
            originLabel: activeBot?.name || "数字员工",
          })
        }
        if (!imported) throw new Error("未获取到文件预览信息")
        seenDeliverableIdsRef.current.add(imported.artifactId)
        setDeliverables((prev) =>
          prev.some((i) => i.artifactId === imported!.artifactId)
            ? prev
            : [imported!, ...prev]
        )
        invalidateOfficeMentionCache()
        setActivePreviewId(imported.artifactId)
        expandPreview(true)
        setMobileTab("files")
      } catch (err) {
        toast.add({
          title: sanitizeOfficePreviewErrorMessage(err, "暂时无法在线预览该文件，请稍后重试"),
          type: "error",
        })
      }
    },
    [activeBot?.name, deliverables]
  )

  const handleOpenFileLink = React.useCallback(
    (href: string, label: string) => {
      if (!activeBotId) return
      const cleanName = extractFileNameFromHref(href, label)
      if (!isOfficeTaskBotPreviewable(cleanName)) {
        toast.add({ title: "该文件格式暂不支持在线预览", type: "info" })
        return
      }
      void (async () => {
        try {
          const resolved = await gatewayApi.resolveTaskBotFileLink(activeBotId, href)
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

  const handleUploadToPreview = async (files: File[]) => {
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
          sourceBotName: activeBot?.name || "用户上传",
        })
        if (item?.artifactId) lastId = item.artifactId
      }
      invalidateOfficeMentionCache()
      await loadDeliverables(activeBotId, { silent: true })
      if (lastId) {
        setActivePreviewId(lastId)
        expandPreview(true)
      }
      toast.add({ title: "文件已上传并可预览", type: "success" })
    } catch {
      toast.add({ title: "上传失败，请稍后重试", type: "error" })
    }
  }

  const handleUpdateTags = async (artifactId: string, nextTags: string[]) => {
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
  }

  const handleResolveApproval = async (decision: "approved" | "rejected") => {
    const approval = thread?.pendingApproval
    if (!approval || !activeBotId || resolvingApproval) return
    setResolvingApproval(true)
    try {
      await gatewayApi.resolveTaskBotChatApproval(activeBotId, approval.approvalId, decision)
      toast.add({
        title: decision === "approved" ? "已确认继续执行" : "已拒绝该操作",
        type: "info",
      })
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
    () => deliverables.map(mapDeliverableToPreviewTab),
    [deliverables]
  )

  const liveProcess = React.useMemo(
    () =>
      mapTaskBotStepsToOfficeProcess(
        liveActivity?.steps,
        liveActivity?.plan,
        thread?.status
      ),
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

  // 0 员工温柔冷启动舞台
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

  const voicePluginEnabled = useBuiltinCapabilityEnabled("builtin.office-voice", "office")
  const previewPluginEnabled = useBuiltinCapabilityEnabled("builtin.office-preview", "office")
  const showPreviewPanel = previewPluginEnabled && previewExpanded
  const showLeftRail = resolveOfficeLeftRailVisible({
    viewportWidth,
    containerWidth,
    leftRailPreferred,
    previewVisible: showPreviewPanel,
    chatSplitRatioPercent: split.ratio,
  })

  const handleToggleLeftRail = () => {
    const next = !showLeftRail
    setLeftRailPreferred(next)
    writeOfficeLeftRailPreference(next)
    // 用户主动展开左栏时，若三栏共存会挤窄主区至 < 480px，则自动互斥收起右侧预览。
    if (
      next &&
      showPreviewPanel &&
      !resolveOfficeLeftRailVisible({
        viewportWidth,
        containerWidth,
        leftRailPreferred: true,
        previewVisible: true,
        chatSplitRatioPercent: split.ratio,
      })
    ) {
      collapsePreview(false)
    }
  }

  return (
    <div className="mx-auto flex min-h-0 w-full max-w-[1280px] flex-1 flex-col gap-3 overflow-hidden">
      <input
        ref={previewUploadRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? [])
          e.target.value = ""
          void handleUploadToPreview(files)
        }}
      />

      {/* 顶栏员工切换器（与「协作群」顶栏 100% 视觉对称） */}
      <header className="office-card-surface flex min-h-[48px] shrink-0 flex-wrap items-center justify-between gap-2.5 rounded-2xl px-3.5 py-2">
        <OfficeEmployeeSwitcher
          bots={bots}
          activeBot={activeBot}
          activeBotRunning={running}
          onSelectBot={handleSelectBot}
          onOpenMarket={() => onOpenMarket?.()}
        />

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            disabled={!activeBot || messages.length === 0}
            onClick={() => {
              if (running) {
                toast.add({ title: "请先停止当前回复再新开话题", type: "info" })
                return
              }
              setNewTopicConfirmOpen(true)
            }}
            aria-label="新开话题"
            className="inline-flex h-8 items-center justify-center gap-1.5 rounded-[10px] px-2.5 text-xs font-medium text-[var(--office-fg-secondary)] transition-colors hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] disabled:opacity-45 max-sm:min-h-[44px] max-sm:min-w-[44px]"
          >
            <RotateCcwIcon className="size-3.5" />
            <span className="hidden sm:inline">新开话题</span>
          </button>

          {activeBot && onOpenTeam && (
            <button
              type="button"
              aria-label="员工档案"
              onClick={() => onOpenTeam(activeBot.id)}
              className="inline-flex h-8 items-center justify-center gap-1.5 rounded-[10px] px-2.5 text-xs font-medium text-[var(--office-fg-secondary)] transition-colors hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] max-sm:min-h-[44px] max-sm:min-w-[44px]"
            >
              <UserRoundCogIcon className="size-3.5" />
              <span className="hidden sm:inline">员工档案</span>
            </button>
          )}

          {bots.length > 1 && (
            <button
              type="button"
              aria-label={showLeftRail ? "收起对话栏" : "展开对话栏"}
              aria-pressed={showLeftRail}
              onClick={handleToggleLeftRail}
              className={cn(
                "hidden h-8 items-center justify-center gap-1.5 rounded-[10px] px-2.5 text-xs font-medium transition-colors xl:inline-flex",
                showLeftRail
                  ? "bg-muted/70 text-foreground"
                  : "text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)]"
              )}
            >
              <PanelLeftIcon className="size-3.5" />
              <span>对话栏</span>
            </button>
          )}

          {previewPluginEnabled && (
            <button
              type="button"
              aria-label={previewExpanded ? "收起预览" : "展开预览"}
              aria-pressed={previewExpanded}
              onClick={() => {
                if (previewExpanded) {
                  collapsePreview(true)
                } else {
                  expandPreview(true)
                }
              }}
              className={cn(
                "relative hidden h-8 items-center gap-1.5 rounded-[10px] px-2.5 text-xs font-medium transition-colors lg:inline-flex",
                previewExpanded
                  ? "bg-muted/70 text-foreground"
                  : "text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)]"
              )}
            >
              <PanelRightIcon className="size-3.5" />
              <span>{previewExpanded ? "收起预览" : "预览"}</span>
              {!previewExpanded && newCollectedCount > 0 && (
                <>
                  <span
                    aria-hidden="true"
                    className="absolute top-1 right-1 size-1.5 rounded-full bg-[var(--office-vermilion)]"
                  />
                  <span className="text-[11.5px] font-semibold text-[var(--office-vermilion)] tabular-nums">
                    +{newCollectedCount}
                  </span>
                </>
              )}
            </button>
          )}
        </div>
      </header>

      {/* 375px 窄屏双标签切换：对话 | 文件 (N) */}
      <div
        role="tablist"
        aria-label="视图切换"
        className="flex shrink-0 border-b border-[var(--office-hairline)] lg:hidden"
      >
        {(
          [
            { id: "chat", label: "对话" },
            { id: "files", label: `文件 (${deliverables.length})` },
          ] as const
        ).map((t) => {
          const active = mobileTab === t.id
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                setMobileTab(t.id)
                if (t.id === "files") setNewCollectedCount(0)
              }}
              className={cn(
                "relative flex min-h-[44px] flex-1 items-center justify-center gap-1.5 text-xs font-medium transition-colors",
                active ? "font-semibold text-[var(--office-fg)]" : "text-[var(--office-fg-muted)]"
              )}
            >
              <span>{t.label}</span>
              {t.id === "files" && newCollectedCount > 0 && (
                <span
                  aria-label="有新文件"
                  className="size-1.5 rounded-full bg-[var(--office-vermilion)]"
                />
              )}
              {active && (
                <span
                  aria-hidden="true"
                  className="absolute right-6 bottom-0 left-6 h-[2px] rounded-sm bg-[var(--office-vermilion)]"
                />
              )}
            </button>
          )
        })}
      </div>

      {/* 主工作区：宽屏可选左侧精简切对话栏 + 对话流（收起态居中 760px）+ 右侧按需预览舞台 */}
      <div
        ref={splitContainerRef}
        className={cn(
          "flex min-h-0 flex-1 flex-col gap-3 overflow-hidden",
          (showPreviewPanel || showLeftRail) && "lg:flex-row lg:gap-0",
          split.dragging && "select-none"
        )}
      >
        {/* 方案 3：宽屏左侧精简切对话栏（单边柔分割线，主区 <480px 时自动与右侧预览互斥折叠） */}
        {showLeftRail && bots.length > 0 && (
          <aside
            aria-label="数字员工对话列表"
            className="hidden shrink-0 flex-col overflow-hidden border-r border-[var(--office-hairline)] bg-sidebar/45 xl:flex xl:w-[228px]"
          >
            <div className="flex-1 overflow-y-auto px-2 py-2.5">
              <div className="flex flex-col gap-1">
                {bots.map((bot) => {
                  const selected = bot.id === activeBotId
                  const botRunning = selected && running
                  return (
                    <button
                      key={bot.id}
                      type="button"
                      onClick={() => handleSelectBot(bot.id)}
                      className={cn(
                        "flex h-[38px] w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs transition-colors",
                        selected
                          ? "bg-accent/70 font-medium text-foreground"
                          : "text-muted-foreground hover:bg-[var(--office-muted)] hover:text-foreground"
                      )}
                    >
                      <span
                        aria-hidden="true"
                        className={cn(
                          "size-1.5 shrink-0 rounded-full",
                          botRunning ? "bg-[var(--office-vermilion)]" : "bg-muted-foreground/35"
                        )}
                      />
                      <span className="min-w-0 flex-1 truncate">{bot.name}</span>
                    </button>
                  )
                })}
              </div>
            </div>
          </aside>
        )}

        {/* 中央/左侧：纯净 1v1 员工对话流 */}
        <section
          style={
            showPreviewPanel && split.isDesktop ? { width: `${split.ratio}%` } : undefined
          }
          className={cn(
            "office-card-surface flex min-h-0 min-w-0 flex-col overflow-hidden rounded-[20px]",
            showPreviewPanel
              ? "lg:min-w-[340px] lg:shrink-0"
              : "mx-auto w-full max-w-[760px] flex-1",
            mobileTab !== "chat" && "hidden lg:flex"
          )}
        >
          <div className="relative flex min-h-0 flex-1 flex-col">
          <div
            ref={chatScroll.containerRef}
            onScroll={chatScroll.handleScroll}
            className="min-h-0 flex-1 overflow-y-auto px-4 py-4"
          >
            <div ref={chatScroll.contentRef} className="space-y-4">
            {!effectiveModelConfigured && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--warning-soft)] px-3.5 py-2.5 text-xs text-[var(--warning-foreground)]">
                <span>请先配置模型服务后开始对话</span>
                <button
                  type="button"
                  onClick={onOpenModelSettings}
                  className="font-semibold underline underline-offset-2 max-sm:min-h-[44px]"
                >
                  去配置
                </button>
              </div>
            )}

            {chatLoading ? (
              <div className="flex items-center justify-center gap-2 py-16 text-xs text-[var(--office-fg-muted)]">
                <Spinner className="size-4" />
                <span>正在加载对话…</span>
              </div>
            ) : messages.length === 0 && !running ? (
              <div className="flex flex-col items-center justify-center py-12">
                <OfficeEmptyState
                  glyph="tasks"
                  title={activeBot ? `和「${activeBot.name}」开始对话` : "开始新对话"}
                  description="说明你的需求、拖入文档或图片，或按住说话，生成的演示稿、表格与文档会自动出现在右侧。"
                  compact
                  className="w-full max-w-[400px] bg-transparent shadow-none"
                />
              </div>
            ) : (
              messages.map((msg) => (
                <OfficeEmployeeChatBubble
                  key={msg.id}
                  bot={activeBot!}
                  message={msg}
                  isLatestTurn={msg.id === lastAssistantId && !lastUserAfterAssistant}
                  isRunning={running}
                  saved={savedMsgIds.has(msg.id)}
                  planConfirmed={confirmedPlanIds.has(msg.id)}
                  confirmingPlan={confirmingPlanId === msg.id}
                  onOpenFileLink={handleOpenFileLink}
                  onOpenAttachment={(req) => void handleOpenPreviewRequest(req)}
                  onPlayBriefing={
                    onPlayBriefing
                      ? (content) =>
                          onPlayBriefing({
                            title: activeBot?.name || "对话回复",
                            points: splitBriefPoints(content),
                            sourceText: content,
                          })
                      : undefined
                  }
                  onSaveDeliverable={(messageId, content) =>
                    setSaveDialogTarget({ messageId, content })
                  }
                  onConfirmPlan={(messageId) => void handleConfirmPlan(messageId)}
                  onRevisePlan={handleRevisePlan}
                />
              ))
            )}

            {/* 运行中中文过程可视化卡（零 Shell / 零路径 / 零 tok/s） */}
            {running && (
              <OfficeProcessCard
                steps={liveProcess.steps.map((s) => ({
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
                planSteps={liveProcess.planSteps.map((s) => ({
                  step: s.step,
                  status:
                    s.status === "completed"
                      ? "completed"
                      : s.status === "in_progress" || s.status === "running"
                        ? "inProgress"
                        : "pending",
                }))}
                startedAt={liveActivity?.updatedAt}
                isLiveTurn
                sessionStatus={thread?.pendingApproval ? "waiting-approval" : thread?.status}
                hasPendingApproval={Boolean(thread?.pendingApproval)}
                traceFailed={liveProcess.hasError}
              />
            )}

            {/* 待确认操作（人工点击确认，防语音绕过） */}
            {thread?.pendingApproval && (
              <div className="rounded-2xl bg-[var(--warning-soft)] px-4 py-3 text-xs text-[var(--warning-foreground)]">
                <div className="font-semibold">等待您确认一项操作</div>
                <p className="mt-1 leading-relaxed opacity-90">
                  请确认是否允许「{activeBot?.name || "数字员工"}」继续执行当前步骤。
                </p>
                <div className="mt-2.5 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={resolvingApproval}
                    onClick={() => void handleResolveApproval("approved")}
                    className="inline-flex h-8 items-center rounded-full bg-[var(--office-primary)] px-4 text-xs font-semibold text-[var(--office-primary-fg)] disabled:opacity-50 max-sm:min-h-[44px]"
                  >
                    确认继续
                  </button>
                  <button
                    type="button"
                    disabled={resolvingApproval}
                    onClick={() => void handleResolveApproval("rejected")}
                    className="inline-flex h-8 items-center rounded-full bg-[var(--office-card)] px-4 text-xs font-medium text-[var(--office-fg)] disabled:opacity-50 max-sm:min-h-[44px]"
                  >
                    暂不执行
                  </button>
                </div>
              </div>
            )}

            {thread?.pendingInput && (
              <div className="rounded-2xl bg-[var(--info-soft)] px-4 py-3 text-xs text-[var(--info-foreground)]">
                <div className="font-semibold">员工需要你补充信息</div>
                <p className="mt-1 leading-relaxed opacity-90">
                  请直接在下方输入框回复补充细节即可继续。
                </p>
                <div className="mt-2">
                  <button
                    type="button"
                    disabled={resolvingInput}
                    onClick={() => void handleResolveInputCancel()}
                    className="inline-flex h-7 items-center rounded-full bg-[var(--office-card)] px-3 text-[11px] font-medium text-[var(--office-fg)] max-sm:min-h-[44px]"
                  >
                    跳过此问题
                  </button>
                </div>
              </div>
            )}

            </div>
          </div>
          {chatScroll.showJumpBottom && (
            <button
              type="button"
              aria-label="回到底部"
              onClick={() => chatScroll.scrollToBottom("smooth")}
              className="absolute right-4 bottom-3 z-10 inline-flex h-8 items-center gap-1 rounded-full border border-[var(--office-hairline-strong)] bg-[var(--office-card)] px-3 text-xs font-medium text-[var(--office-fg)] shadow-[var(--office-shadow-lift)] transition-colors hover:bg-[var(--office-muted)] max-sm:min-h-[44px]"
            >
              <ArrowDownIcon className="size-3.5" />
              <span>回到底部</span>
            </button>
          )}
          </div>

          {/* 底栏极简输入台（去灰药丸汤 · 零模型选择器 / 零项目选择器） */}
          <div className="relative shrink-0 px-3.5 pt-1 pb-3.5">
            {mentionOpen && (
              <OfficeDeliverableMentionPanel
                items={mentionSearch.items}
                loading={mentionSearch.loading}
                activeIndex={mentionActiveIdx}
                attachedArtifactIds={attachments.attachedArtifactIds}
                onHoverIndex={setMentionActiveIdx}
                onSelect={handleSelectDeliverableMention}
                triggerRef={mentionTriggerRef}
                onClose={() => {
                  setMentionForced(false)
                  if (mentionQueryObj) setMentionDismissedDraft(draft)
                }}
              />
            )}

            <div
              className={cn(
                "rounded-2xl bg-[var(--office-muted)] px-3.5 pt-2.5 pb-2 transition-colors",
                attachments.dragging && "ring-2 ring-[var(--office-vermilion)]"
              )}
              {...attachments.dropProps}
            >
              {activeQuote && (
                <OfficeQuoteBanner
                  quote={activeQuote}
                  onRemove={() => setActiveQuote(null)}
                />
              )}
              <OfficePlanRevisingBanner
                visible={planRevising}
                onDismiss={() => setPlanRevising(false)}
              />
              <input {...attachments.inputProps} />
              {attachments.items.some((it) => Boolean(it.errorMessage)) && (
                <div
                  role="alert"
                  className="mb-2 rounded-lg bg-[var(--destructive-soft)] px-2.5 py-1.5 text-xs text-[var(--destructive-foreground)]"
                >
                  {attachments.items
                    .filter((it) => Boolean(it.errorMessage))
                    .map((it) => it.localFileRef?.name || it.file?.name || "附件")
                    .join("、")}
                  无法读取，移除后可继续发送。
                </div>
              )}
              <OfficeAttachmentTray
                items={attachments.items}
                loadingItems={attachments.loadingItems}
                onRemove={attachments.removeItem}
                onCancelLoading={attachments.cancelLoadingItem}
              />

              <textarea
                ref={textareaRef}
                rows={2}
                value={draft}
                onPaste={attachments.handlePaste}
                onChange={(e) => {
                  updateDraft(e.target.value)
                  setCursorPos(e.target.selectionStart ?? e.target.value.length)
                }}
                onClick={(e) =>
                  setCursorPos(
                    (e.target as HTMLTextAreaElement).selectionStart ?? draft.length
                  )
                }
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return
                  if (mentionOpen && mentionSearch.items.length > 0) {
                    if (e.key === "ArrowDown") {
                      e.preventDefault()
                      setMentionActiveIdx((i) =>
                        i >= mentionSearch.items.length - 1 ? 0 : i + 1
                      )
                      return
                    }
                    if (e.key === "ArrowUp") {
                      e.preventDefault()
                      setMentionActiveIdx((i) =>
                        i <= 0 ? mentionSearch.items.length - 1 : i - 1
                      )
                      return
                    }
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault()
                      const picked = mentionSearch.items[mentionActiveIdx]
                      if (picked) handleSelectDeliverableMention(picked)
                      return
                    }
                    if (e.key === "Escape") {
                      e.preventDefault()
                      setMentionForced(false)
                      return
                    }
                  } else if (mentionOpen && e.key === "Escape") {
                    e.preventDefault()
                    setMentionForced(false)
                    return
                  }
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault()
                    void handleSend()
                  }
                }}
                placeholder={
                  planMode
                    ? "先让员工列出执行计划与步骤，确认后再正式执行…"
                    : activeBot
                      ? `给「${activeBot.name}」发消息，输入 @ 可引用文件…`
                      : "输入需求，输入 @ 可引用文件…"
                }
                className="w-full resize-none bg-transparent text-[14px] leading-[1.6] text-[var(--office-fg)] outline-none placeholder:text-[var(--office-fg-muted)]"
              />

              <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-0.5">
                  <OfficeAttachButton onClick={attachments.openPicker} compact />
                  <button
                    ref={mentionTriggerRef}
                    type="button"
                    aria-label="引用文件"
                    title="输入 @ 引用文件"
                    onClick={() => {
                      if (mentionOpen) {
                        setMentionForced(false)
                        if (mentionQueryObj) setMentionDismissedDraft(draft)
                      } else {
                        setMentionDismissedDraft(null)
                        setMentionForced(true)
                      }
                    }}
                    className="inline-flex h-8 shrink-0 items-center justify-center rounded-[10px] px-2 text-xs font-medium text-[var(--office-fg-secondary)] transition-colors hover:bg-[var(--office-card)] hover:text-[var(--office-fg)] max-sm:min-h-[44px] max-sm:min-w-[44px]"
                  >
                    <AtSignIcon className="size-3.5" />
                  </button>
                  <OfficePlanModeToggle
                    active={planMode}
                    onToggle={() => {
                      setPlanMode((v) => {
                        if (v) setPlanRevising(false)
                        return !v
                      })
                    }}
                  />
                </div>

                <div className="ml-auto flex shrink-0 items-center gap-1.5">
                  {voicePluginEnabled && (
                    <OfficeVoiceTrigger
                      label="说话"
                      compact
                      onOpenVoiceSettings={onOpenModelSettings}
                      onTranscriptReady={(text, opts) => {
                        const next = draft.trim() ? `${draft.trim()} ${text}` : text
                        updateDraft(next)
                        if (opts?.autoSend) {
                          void handleSend(text)
                        }
                      }}
                    />
                  )}
                  {running ? (
                    <button
                      type="button"
                      onClick={() => void handleInterrupt()}
                      className="inline-flex h-8 items-center gap-1 rounded-full bg-[var(--office-secondary)] px-3.5 text-xs font-semibold text-[var(--office-fg)] max-sm:min-h-[44px]"
                    >
                      <SquareIcon className="size-3 fill-current" />
                      <span>停止</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={sending || (!draft.trim() && attachments.items.length === 0)}
                      onClick={() => void handleSend()}
                      className="inline-flex h-8 items-center gap-1 rounded-full bg-[var(--office-primary)] px-4 text-xs font-semibold text-[var(--office-primary-fg)] transition-opacity hover:opacity-90 disabled:opacity-40 max-sm:min-h-[44px]"
                    >
                      <SendIcon className="size-3" />
                      <span>{sending ? "发送中…" : "发送"}</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 可调左右分割条（折叠预览或 < 1024px 自动隐藏） */}
        {showPreviewPanel && (
          <OfficeSplitResizer
            containerRef={splitContainerRef}
            ratio={split.ratio}
            dragging={split.dragging}
            onRatioChange={split.setRatio}
            onDraggingChange={split.setDragging}
            onReset={split.resetRatio}
          />
        )}

        {/* 右侧：常驻 16:9 高清实时预览舞台 */}
        {showPreviewPanel && (
          <aside
            className={cn(
              "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden lg:min-w-[360px]",
              mobileTab !== "files" && "hidden lg:flex"
            )}
          >
            <OfficeDeliverablePreviewStage
              items={previewTabs}
              activeId={activePreviewId}
              onSelectId={(id) => {
                setActivePreviewId(id)
                setUnreadIds((prev) => {
                  if (!prev.has(id)) return prev
                  const next = new Set(prev)
                  next.delete(id)
                  return next
                })
              }}
              onLockAnchor={(item, detail) => {
                const refText = detail ? `关于「${item.title}」${detail}：` : `关于「${item.title}」：`
                updateDraft(draft.trim() ? `${draft.trim()}\n${refText}` : refText)
                setMobileTab("chat")
                window.requestAnimationFrame(() => textareaRef.current?.focus())
              }}
              onUploadFile={() => previewUploadRef.current?.click()}
              onOpenPrompts={onOpenPrompts}
              onCollapse={() => collapsePreview(true)}
              availableTags={availableTags}
              onUpdateTags={handleUpdateTags}
              onHandoff={onHandoff}
              onOpenChannelSettings={onOpenChannelSettings}
              unreadIds={unreadIds}
              newBannerCount={newCollectedCount}
              onViewLatestNew={() => {
                if (deliverables[0]) setActivePreviewId(deliverables[0].artifactId)
                setNewCollectedCount(0)
                setUnreadIds(new Set())
              }}
              onDismissNewBanner={() => setNewCollectedCount(0)}
              loading={deliverablesLoading}
              onOpenMarket={onOpenMarket}
              precisionContext={
                activeBotId
                  ? {
                      scope: "taskbot",
                      botId: activeBotId,
                      botName: activeBot?.name || "数字员工",
                      onSubmitPrepared: async (prepared) => {
                        try {
                          await gatewayApi.sendTaskBotChat(activeBotId, prepared.agentPrompt)
                          await loadChat(activeBotId, { silent: true })
                          setMobileTab("chat")
                          return true
                        } catch {
                          return false
                        }
                      },
                    }
                  : undefined
              }
              className="min-h-0 flex-1"
            />
          </aside>
        )}
      </div>

      {/* 新开话题二次轻确认（防误清长对话） */}
      <AlertDialog open={newTopicConfirmOpen} onOpenChange={setNewTopicConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>开始新话题？</AlertDialogTitle>
            <AlertDialogDescription>
              将清空当前对话上下文重新开始；已生成的文件完好保留在「文件」页中。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction onClick={() => void handleNewTopic()}>
              新开话题
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* 单条回复「存为文件」四格式直出弹窗 */}
      <OfficeSaveDeliverableDialog
        open={Boolean(saveDialogTarget)}
        onOpenChange={(open) => !open && setSaveDialogTarget(null)}
        contentText={saveDialogTarget?.content ?? ""}
        sessionId={activeBotId ? `taskbot:${activeBotId}` : undefined}
        sourceBotName={activeBot?.name || "数字员工"}
        originLabel={activeBot?.name || "对话回复"}
        availableTags={availableTags}
        onSaved={(item) => {
          if (saveDialogTarget) {
            setSavedMsgIds((prev) => new Set(prev).add(saveDialogTarget.messageId))
          }
          setDeliverables((prev) =>
            prev.some((i) => i.artifactId === item.artifactId) ? prev : [item, ...prev]
          )
          setActivePreviewId(item.artifactId)
          expandPreview(true)
          invalidateOfficeMentionCache()
        }}
      />
    </div>
  )
}
