import * as React from "react"
import {
  ArrowDownIcon,
  AtSignIcon,
  BookmarkPlusIcon,
  CheckIcon,
  ChevronDownIcon,
  HeadphonesIcon,
  MapPinIcon,
  PlusIcon,
  SendIcon,
  SettingsIcon,
  XIcon,
} from "lucide-react"
import { toast } from "@/components/ui/toast"
import {
  BotGroupMentionComposerInput,
  type MentionEditor,
} from "@/components/botgroup-mention-composer-input"
import { BotGroupMemberMentionPill } from "@/components/botgroup-member-mention-pill"
import { resolveGroupMemberByToken } from "@/lib/botgroup-delegation"
import {
  applyMentionSelectionAtCaret,
  buildBotGroupMentionMatcher,
  findMentionMatchesInText,
  isAllMentionToken,
  type BotGroupMentionMatcher,
} from "@/lib/botgroup-mention-matcher"
import { consoleRealtime } from "@/lib/console-realtime"
import {
  gatewayApi,
  type BotGroup,
  type BotGroupMember,
  type BotGroupMessage,
  type TaskBot,
} from "@/lib/gateway-api"
import {
  createOfficeBotGroup,
  fetchOfficeBotGroups,
  type OfficeBotGroupPublicItem,
  type OfficeTagCount,
} from "@/office/office-api"
import { OfficeEmployeeAvatar } from "@/office/office-employee-avatar"
import {
  extractActiveMentionQuery,
  filterMentionCandidates,
  inferExpertBadge,
  sanitizeOfficeGroupCopy,
  type OfficeMentionCandidate,
} from "@/office/office-group-helpers"
import {
  isSameDeliverableSnapshot,
  type OfficeBriefingQuote,
  type OfficeDeliverableHandoffPayload,
} from "@/office/office-handoff-types"
import {
  OfficeDeliverableChip,
  OfficeQuoteBanner,
  OfficeSaveDeliverableDialog,
} from "@/office/office-handoff-widgets"
import { OfficeL3ApprovalCard } from "@/office/office-l3-approval-card"
import { OfficeSafeMarkdown } from "@/office/office-markdown"
import {
  OfficeSplitResizer,
  useOfficeSplitRatio,
} from "@/office/preview/office-split-resizer"
import { useBuiltinCapabilityEnabled } from "@/components/plugins/builtin-tool-slots"
import { OfficeVoiceTrigger } from "@/office/voice/office-voice-trigger"
import { useOfficeChatScroll } from "@/office/use-office-chat-scroll"
import type { OfficeAudioBriefPayload } from "@/office/voice/office-audio-sync-bar"
import { splitCleanSpeechPoints } from "@/office/voice/office-voice-wav"
import {
  fileToBase64,
  isIngestableOfficeFile,
  OfficeAttachButton,
  OfficeAttachmentTray,
  useOfficeAttachments,
} from "@/office/office-attachments"
import {
  OfficeUnifiedMentionPanel,
  type OfficeGroupMentionFilter,
} from "@/office/office-deliverable-mention-panel"
import { removeMentionToken } from "@/office/office-mention-helpers"
import {
  attachMentionedDeliverable,
  invalidateOfficeMentionCache,
  useOfficeDeliverableMention,
} from "@/office/use-office-deliverable-mention"
import {
  fetchOfficeDeliverables,
  ingestOfficeDeliverable,
  updateOfficeDeliverableTags,
  type OfficeDeliverableItem,
} from "@/office/office-sprint2-api"
import {
  mapDeliverableToPreviewTab,
  OfficeDeliverablePreviewStage,
} from "@/office/preview/office-deliverable-preview-stage"
import { formatOfficeUserMessageDisplay } from "@/office/precision-edit/precision-edit-types"
import {
  CreateOfficeGroupDialog,
  OfficeGroupSettingsSheet,
} from "@/office/views/office-group-dialogs"
import { cn } from "@/lib/utils"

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

interface OfficeGroupsViewProps {
  onOpenModelSettings?: () => void
  initialGroupId?: string
  pendingQuote?: OfficeBriefingQuote | null
  pendingFiles?: File[]
  pendingLocalFileRefs?: OfficeLocalFileRef[]
  pendingPromptInjection?: PendingPromptInjection | null
  onConsumePendingHandoff?: () => void
  onConsumePromptInjection?: () => void
  onDraftChange?: (draft: string) => void
  onOpenPrompts?: () => void
  onHandoff?: (payload: OfficeDeliverableHandoffPayload) => void
  onOpenChannelSettings?: () => void
  onPlayBriefing?: (payload: OfficeAudioBriefPayload) => void
}

function toSettingsGroupAdapter(item: OfficeBotGroupPublicItem): BotGroup {
  return {
    id: item.id,
    name: item.name,
    description: item.description,
    enabled: item.enabled,
    workspaceMode: "office_doc_only",
    members: item.members.map((m) => ({
      botId: m.botId,
      name: m.name,
      isLead: m.isLead === true,
      canWriteFiles: m.canWriteFiles === true,
      ...(m.capabilities ? { capabilities: m.capabilities } : {}),
      handle: m.handle,
      focus: m.focus,
    })),
  }
}

/**
 * 视图 H：真实办公协作群工作台（左侧一级导航「协作群」直达）。
 * - 列表与创建走已脱敏 `GET/POST /office/botgroups`（强制无 Git 仓 office_doc_only）；
 * - 接入 `consoleRealtime` 订阅 `botgroup-update` 实时刷新专家异步回复；
 * - 右侧共享单激活 `<OfficeDeliverablePreviewStage />`，支持反向智能 @专家 锚定。
 */
const OFFICE_USER_MENTION_PILL_CLASS =
  "bg-[color-mix(in_srgb,currentColor_16%,transparent)] text-[var(--office-primary-fg)] ring-[color-mix(in_srgb,currentColor_24%,transparent)]"

/** 将用户已发消息中的 @成员 / @handle / @全部专家 统一渲染为柔和内联胶囊（与输入框所见即所得一致）。 */
function renderOfficeUserMessageWithMentions(
  text: string,
  members: BotGroupMember[],
  matcher: BotGroupMentionMatcher
): React.ReactNode {
  const matches = findMentionMatchesInText(text, matcher)
  if (matches.length === 0) return text
  const parts: React.ReactNode[] = []
  let cursor = 0
  for (let i = 0; i < matches.length; i += 1) {
    const match = matches[i]!
    const all = isAllMentionToken(match.token)
    const member = all ? undefined : resolveGroupMemberByToken(match.token, members)
    if (!all && !member) continue
    if (match.start > cursor) {
      parts.push(text.slice(cursor, match.start))
    }
    parts.push(
      <BotGroupMemberMentionPill
        key={`m-${i}-${match.start}`}
        member={member}
        isAll={all}
        allLabel="全部专家"
        className={OFFICE_USER_MENTION_PILL_CLASS}
      />
    )
    cursor = match.end
  }
  if (parts.length === 0) return text
  if (cursor < text.length) parts.push(text.slice(cursor))
  return parts
}

export function OfficeGroupsView({
  initialGroupId,
  pendingQuote,
  pendingFiles,
  pendingLocalFileRefs,
  pendingPromptInjection,
  onConsumePendingHandoff,
  onConsumePromptInjection,
  onDraftChange,
  onOpenPrompts,
  onHandoff,
  onOpenModelSettings,
  onOpenChannelSettings,
  onPlayBriefing,
}: OfficeGroupsViewProps) {
  const [groups, setGroups] = React.useState<OfficeBotGroupPublicItem[]>([])
  const [bots, setBots] = React.useState<TaskBot[]>([])
  const [activeGroupId, setActiveGroupId] = React.useState(initialGroupId ?? "")
  const [messages, setMessages] = React.useState<BotGroupMessage[]>([])
  const [timelineLoading, setTimelineLoading] = React.useState(false)
  const [loading, setLoading] = React.useState(true)
  const [switcherOpen, setSwitcherOpen] = React.useState(false)
  const [createOpen, setCreateOpen] = React.useState(false)
  const [settingsOpen, setSettingsOpen] = React.useState(false)
  const [submitting, setSubmitting] = React.useState(false)
  const [mobilePane, setMobilePane] = React.useState<"chat" | "docs">("chat")

  const [draft, setDraft] = React.useState("")
  const [cursorPos, setCursorPos] = React.useState(0)
  const [mentionForcedOpen, setMentionForcedOpen] = React.useState(false)
  const [mentionDismissedDraft, setMentionDismissedDraft] = React.useState<string | null>(null)
  const mentionTriggerRef = React.useRef<HTMLButtonElement | null>(null)
  const [groupMentionFilter, setGroupMentionFilter] =
    React.useState<OfficeGroupMentionFilter>("all")
  const [mentionActiveIdx, setMentionActiveIdx] = React.useState(0)
  const [activeDocId, setActiveDocId] = React.useState("")
  const [groupDeliverables, setGroupDeliverables] = React.useState<OfficeDeliverableItem[]>([])
  const [unreadDocIds, setUnreadDocIds] = React.useState<Set<string>>(() => new Set())
  const [newCollectedCount, setNewCollectedCount] = React.useState(0)
  const seenGroupDocsRef = React.useRef<Map<string, Set<string>>>(new Map())
  const [availableTags, setAvailableTags] = React.useState<OfficeTagCount[]>([])
  const [deliverablesLoading, setDeliverablesLoading] = React.useState(false)
  const [activeQuote, setActiveQuote] = React.useState<OfficeBriefingQuote | null>(null)
  const [saveDialogTarget, setSaveDialogTarget] = React.useState<{
    messageKey: string
    content: string
    senderName: string
  } | null>(null)
  const [savedMessageKeys, setSavedMessageKeys] = React.useState<Set<string>>(() => new Set())
  const [anchorLock, setAnchorLock] = React.useState<{
    docTitle: string
    hint: string
    ownerName: string
    ownerBotId?: string
  } | null>(null)
  const voicePluginEnabled = useBuiltinCapabilityEnabled("builtin.office-voice", "office")
  const previewPluginEnabled = useBuiltinCapabilityEnabled("builtin.office-preview", "office")
  const [sending, setSending] = React.useState(false)
  const sendingRef = React.useRef(false)

  const groupAttachments = useOfficeAttachments(10)
  const previewUploadRef = React.useRef<HTMLInputElement | null>(null)
  const inputRef = React.useRef<MentionEditor | null>(null)
  const switcherRef = React.useRef<HTMLDivElement | null>(null)
  const splitContainerRef = React.useRef<HTMLDivElement | null>(null)
  const split = useOfficeSplitRatio()

  React.useEffect(() => {
    if (initialGroupId) setActiveGroupId(initialGroupId)
  }, [initialGroupId])

  // 承接汇报「继续追问」与成果库「发到协作群讨论」，追加挂载、不自动发送
  React.useEffect(() => {
    const hasFiles = Boolean(pendingFiles && pendingFiles.length > 0)
    const hasLocalRefs = Boolean(pendingLocalFileRefs && pendingLocalFileRefs.length > 0)
    const hasQuote = Boolean(pendingQuote)
    if (!hasFiles && !hasLocalRefs && !hasQuote) return
    if (hasQuote && pendingQuote) setActiveQuote(pendingQuote)
    if (hasFiles && pendingFiles) groupAttachments.addFiles(pendingFiles)
    if (hasLocalRefs && pendingLocalFileRefs) {
      const stat = groupAttachments.addLocalFileRefs(pendingLocalFileRefs)
      if (stat.skippedCount > 0) {
        toast.add({
          title: `发送栏最多携带 10 份文件，已加入前 ${stat.addedCount} 份，其余 ${stat.skippedCount} 份未加入`,
          type: "warning",
        })
      }
    }
    setMobilePane("chat")
    onConsumePendingHandoff?.()
  }, [pendingQuote, pendingFiles, pendingLocalFileRefs, groupAttachments, onConsumePendingHandoff])

  const activeGroup = React.useMemo(
    () => groups.find((g) => g.id === activeGroupId) ?? groups[0] ?? null,
    [groups, activeGroupId]
  )
  const activeGroupIdRef = React.useRef("")
  activeGroupIdRef.current = activeGroup?.id ?? ""
  const groupScroll = useOfficeChatScroll({
    scopeKey: activeGroup?.id ?? "",
    itemCount: messages.length,
    loading: timelineLoading,
    streaming: sending,
  })
  const groupAbortRef = React.useRef<AbortController | null>(null)
  const groupReqSeqRef = React.useRef(0)

  const loadDirectory = React.useCallback(async () => {
    setLoading(true)
    try {
      const [officeGroups, bRes] = await Promise.all([
        fetchOfficeBotGroups(),
        gatewayApi.listTaskBots().catch(() => ({ bots: [] as TaskBot[] })),
      ])
      const nextGroups = officeGroups ?? []
      setGroups(nextGroups)
      setBots(Array.isArray(bRes.bots) ? bRes.bots : [])
      setActiveGroupId((prev) =>
        prev && nextGroups.some((g) => g.id === prev) ? prev : (nextGroups[0]?.id ?? "")
      )
    } finally {
      setLoading(false)
    }
  }, [])

  const loadTimeline = React.useCallback(
    async (groupId: string, opts?: { seq?: number; silent?: boolean }) => {
      if (!groupId) {
        setMessages([])
        setTimelineLoading(false)
        return
      }
      if (!opts?.silent) setTimelineLoading(true)
      try {
        const res = await gatewayApi.getBotGroupTimeline(groupId, { limit: 40 })
        if (activeGroupIdRef.current !== groupId) return
        if (opts?.seq !== undefined && opts.seq !== groupReqSeqRef.current) return
        setMessages((res.messages ?? []).filter((m) => m.kind === "chat"))
      } catch {
        if (activeGroupIdRef.current !== groupId) return
        if (opts?.seq !== undefined && opts.seq !== groupReqSeqRef.current) return
        setMessages([])
      } finally {
        if (
          !opts?.silent &&
          activeGroupIdRef.current === groupId &&
          (opts?.seq === undefined || opts.seq === groupReqSeqRef.current)
        ) {
          setTimelineLoading(false)
        }
      }
    },
    []
  )

  React.useEffect(() => {
    void loadDirectory()
  }, [loadDirectory])

  const loadGroupDeliverables = React.useCallback(
    async (
      groupId: string,
      opts?: { silent?: boolean; signal?: AbortSignal; seq?: number }
    ) => {
      if (!groupId) {
        setGroupDeliverables([])
        return
      }
      if (!opts?.silent) setDeliverablesLoading(true)
      try {
        const page = await fetchOfficeDeliverables({
          groupId,
          page: 1,
          pageSize: 20,
          signal: opts?.signal,
        })
        if (opts?.signal?.aborted) return
        if (activeGroupIdRef.current !== groupId) return
        if (opts?.seq !== undefined && opts.seq !== groupReqSeqRef.current) return
        const items = page?.items ?? []
        setGroupDeliverables((prev) => (isSameDeliverableSnapshot(prev, items) ? prev : items))
        if (page?.availableTags) setAvailableTags(page.availableTags)

        const prevSeen = seenGroupDocsRef.current.get(groupId)
        const nextSeen = new Set(items.map((i) => i.artifactId))
        seenGroupDocsRef.current.set(groupId, nextSeen)

        if (!prevSeen || prevSeen.size === 0) {
          setActiveDocId(items[0]?.artifactId ?? "")
          setUnreadDocIds(new Set())
          setNewCollectedCount(0)
        } else {
          const newlyAdded = items.filter((i) => !prevSeen.has(i.artifactId))
          if (newlyAdded.length > 0) {
            setUnreadDocIds((prev) => {
              const next = new Set(prev)
              for (const n of newlyAdded) next.add(n.artifactId)
              return next
            })
            setNewCollectedCount((c) => c + newlyAdded.length)
          }
          setActiveDocId((prev) =>
            prev && items.some((i) => i.artifactId === prev) ? prev : (items[0]?.artifactId ?? "")
          )
        }
      } finally {
        if (
          !opts?.silent &&
          !opts?.signal?.aborted &&
          activeGroupIdRef.current === groupId &&
          (opts?.seq === undefined || opts.seq === groupReqSeqRef.current)
        ) {
          setDeliverablesLoading(false)
        }
      }
    },
    []
  )

  // 切群取消在途请求并用递增序号拦截乱序响应
  React.useEffect(() => {
    groupAbortRef.current?.abort()
    const ac = new AbortController()
    groupAbortRef.current = ac
    const seq = ++groupReqSeqRef.current
    if (!activeGroup?.id) {
      setMessages([])
      setGroupDeliverables([])
      return () => ac.abort()
    }
    void loadTimeline(activeGroup.id, { seq })
    void loadGroupDeliverables(activeGroup.id, { signal: ac.signal, seq })
    return () => {
      ac.abort()
    }
  }, [activeGroup?.id, loadTimeline, loadGroupDeliverables])

  // 订阅标签页唯一实时连接，静默同步群内专家异步回复与新产出
  React.useEffect(() => {
    if (!activeGroup?.id) return
    const targetId = activeGroup.id
    return consoleRealtime.subscribe((msg) => {
      if (msg.type !== "botgroup-update") return
      const updatedId = typeof msg.payload.groupId === "string" ? msg.payload.groupId : ""
      if (!updatedId || updatedId === targetId) {
        void loadTimeline(targetId, { silent: true })
        void loadGroupDeliverables(targetId, { silent: true })
      }
    })
  }, [activeGroup?.id, loadTimeline, loadGroupDeliverables])

  React.useEffect(() => {
    if (!switcherOpen) return
    const onDocDown = (e: MouseEvent) => {
      if (!switcherRef.current?.contains(e.target as Node)) setSwitcherOpen(false)
    }
    document.addEventListener("mousedown", onDocDown)
    return () => document.removeEventListener("mousedown", onDocDown)
  }, [switcherOpen])

  const botLookup = React.useMemo(() => {
    const byId = new Map<string, TaskBot>()
    const byName = new Map<string, TaskBot>()
    for (const b of bots) {
      if (b.id) byId.set(b.id, b)
      if (b.name) byName.set(b.name, b)
    }
    return { byId, byName }
  }, [bots])

  const memberDisplayList = activeGroup?.members ?? []
  const enrichedMembers = React.useMemo<BotGroupMember[]>(
    () =>
      memberDisplayList.map((m) => {
        const matchedBot =
          botLookup.byId.get(m.botId) ??
          botLookup.byName.get(m.name) ??
          (m.handle ? botLookup.byName.get(m.handle) : undefined)
        return {
          ...m,
          name: matchedBot?.name || m.name,
          avatar: matchedBot?.avatar,
        }
      }),
    [memberDisplayList, botLookup]
  )
  const mentionMatcher = React.useMemo(
    () => buildBotGroupMentionMatcher(enrichedMembers),
    [enrichedMembers]
  )
  const mentionQueryObj = extractActiveMentionQuery(draft, cursorPos)
  const mentionOpen =
    mentionForcedOpen || (Boolean(mentionQueryObj) && mentionDismissedDraft !== draft)
  const mentionCandidates = React.useMemo<OfficeMentionCandidate[]>(
    () =>
      filterMentionCandidates(
        enrichedMembers.map((m) => {
          const matchedBot =
            botLookup.byId.get(m.botId) ??
            botLookup.byName.get(m.name) ??
            (m.handle ? botLookup.byName.get(m.handle) : undefined)
          return {
            ...m,
            description: matchedBot?.description,
            avatar: m.avatar ?? matchedBot?.avatar ?? null,
          }
        }),
        mentionQueryObj?.query ?? ""
      ),
    [enrichedMembers, botLookup, mentionQueryObj?.query]
  )
  const deliverableMention = useOfficeDeliverableMention({
    enabled: mentionOpen && groupMentionFilter !== "experts",
    query: mentionQueryObj?.query ?? "",
    pageSize: 6,
  })

  const visibleExperts =
    groupMentionFilter === "deliverables" ? [] : mentionCandidates
  const visibleDeliverables =
    groupMentionFilter === "experts" ? [] : deliverableMention.items
  const flatMentionCount = visibleExperts.length + visibleDeliverables.length

  // 仅当查询词/开关/筛选变化时重置高亮到首项；异步成果到达绝不挤跳上方专家高亮！
  React.useEffect(() => {
    setMentionActiveIdx(0)
  }, [mentionQueryObj?.query, mentionOpen, groupMentionFilter])

  React.useEffect(() => {
    if (flatMentionCount > 0 && mentionActiveIdx >= flatMentionCount) {
      setMentionActiveIdx(0)
    }
  }, [flatMentionCount, mentionActiveIdx])

  const applyMention = (candidate: OfficeMentionCandidate) => {
    const editor = inputRef.current
    const caret = editor?.selectionStart ?? cursorPos
    const source = draft.slice(0, caret) + draft.slice(editor?.selectionEnd ?? caret)
    const displayLabel = candidate.isAll ? "全部专家" : candidate.name
    const { nextDraft, nextCaret } = applyMentionSelectionAtCaret(source, caret, displayLabel)
    setDraft(nextDraft)
    setCursorPos(nextCaret)
    setMentionForcedOpen(false)
    setMentionDismissedDraft(null)
    window.requestAnimationFrame(() => {
      inputRef.current?.focus({ preventScroll: true })
      inputRef.current?.setSelectionRange(nextCaret, nextCaret)
    })
  }

  const handleSelectGroupDeliverable = React.useCallback(
    (item: OfficeDeliverableItem) => {
      if (mentionQueryObj) {
        const { nextText, nextCursor } = removeMentionToken(draft, cursorPos)
        setDraft(nextText)
        setCursorPos(nextCursor)
      }
      setMentionForcedOpen(false)
      setGroupMentionFilter("all")
      window.requestAnimationFrame(() => inputRef.current?.focus())
      void attachMentionedDeliverable({
        item,
        attachedArtifactIds: groupAttachments.attachedArtifactIds,
        currentCount: groupAttachments.items.length,
        maxCount: 10,
        addLoadingItem: groupAttachments.addLoadingItem,
        removeLoadingItem: groupAttachments.removeLoadingItem,
        onFileReady: (file, artifactId) => groupAttachments.addFiles([file], artifactId),
      })
    },
    [cursorPos, draft, groupAttachments, mentionQueryObj]
  )

  const handleCreateGroup = async (payload: {
    name: string
    goal: string
    memberBotIds: string[]
  }) => {
    setSubmitting(true)
    try {
      const members = payload.memberBotIds.map((botId) => {
        const bot = bots.find((b) => b.id === botId)
        return {
          botId,
          role: sanitizeOfficeGroupCopy(bot?.description) || "办公专家",
          handle: bot?.name,
        }
      })
      const created = await createOfficeBotGroup({
        name: payload.name,
        description: payload.goal,
        members,
      })
      if (created) {
        setGroups((prev) => [created, ...prev])
        setActiveGroupId(created.id)
        setCreateOpen(false)
        toast.add({ title: `已创建协作群「${created.name}」`, type: "success" })
      }
    } catch {
      toast.add({ title: "创建协作群失败，请确认服务连接后重试", type: "warning" })
    } finally {
      setSubmitting(false)
    }
  }

  const handleSaveGroupSettings = async (patch: {
    name: string
    goal: string
    memberBotIds: string[]
  }) => {
    if (!activeGroup) return
    setSubmitting(true)
    try {
      const members = patch.memberBotIds.map((botId) => {
        const bot = bots.find((b) => b.id === botId)
        return {
          botId,
          role: sanitizeOfficeGroupCopy(bot?.description) || "办公专家",
          handle: bot?.name,
        }
      })
      await gatewayApi.updateBotGroup(activeGroup.id, {
        name: patch.name,
        description: patch.goal,
        workspaceMode: "office_doc_only",
        members,
      })
      await loadDirectory()
      setSettingsOpen(false)
      toast.add({ title: "群设置已保存", type: "success" })
    } catch {
      toast.add({ title: "保存设置失败，请稍后重试", type: "warning" })
    } finally {
      setSubmitting(false)
    }
  }

  const handleDeleteGroup = async () => {
    if (!activeGroup) return
    const targetId = activeGroup.id
    try {
      await gatewayApi.deleteBotGroup(targetId)
      const next = groups.filter((g) => g.id !== targetId)
      setGroups(next)
      setActiveGroupId(next[0]?.id ?? "")
      setSettingsOpen(false)
      toast.add({ title: "已解散该协作群", type: "info" })
    } catch {
      toast.add({ title: "解散失败，请稍后重试", type: "warning" })
    }
  }

  React.useEffect(() => {
    onDraftChange?.(draft)
  }, [draft, onDraftChange])

  React.useEffect(() => {
    if (!pendingPromptInjection?.text) return
    const next = resolveDraftInjection(draft, pendingPromptInjection.text, pendingPromptInjection.mode)
    setDraft(next)
    onConsumePromptInjection?.()
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => focusAndSelectFirstPlaceholder(inputRef.current, next))
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingPromptInjection?.seq])

  const handleSend = async (overrideText?: string) => {
    if (sendingRef.current) return
    const serialized = overrideText === undefined ? inputRef.current?.serialize() : undefined
    const clean = (overrideText ?? serialized?.content ?? draft).trim()
    const pendingItems = groupAttachments.items
    if ((!clean && pendingItems.length === 0 && !activeQuote) || !activeGroup) return
    const messageBody =
      clean || (activeQuote ? "请各位专家结合以上汇报讨论" : "请各位专家查看并协作处理上传的附件")
    const mentionSet = new Set<string>()
    const addMentionByToken = (token: string) => {
      if (isAllMentionToken(token)) {
        for (const m of enrichedMembers) mentionSet.add(m.botId)
        return
      }
      const matched = resolveGroupMemberByToken(token, enrichedMembers)
      if (matched) mentionSet.add(matched.botId)
    }
    if (serialized?.handles) {
      for (const h of serialized.handles) addMentionByToken(h)
    }
    for (const match of findMentionMatchesInText(messageBody, mentionMatcher)) {
      addMentionByToken(match.token)
    }
    // 锚定修改自动将负责人 botId 加入 mentions；不附加模型覆写，尊重每位数字员工专属模型
    if (anchorLock?.ownerBotId) mentionSet.add(anchorLock.ownerBotId)
    const mentions = Array.from(mentionSet)

    const quotePrefix = activeQuote
      ? `【引用：《${activeQuote.title}》】\n${activeQuote.content.slice(0, 1800)}\n\n`
      : ""
    const composedContent = anchorLock
      ? `${quotePrefix}【针对 ${anchorLock.docTitle} · ${anchorLock.hint}】${messageBody}`
      : `${quotePrefix}${messageBody}`

    const optimisticSeq = Date.now()
    const optimistic: BotGroupMessage = {
      seq: optimisticSeq,
      kind: "chat",
      senderType: "user",
      senderName: "我",
      content: composedContent,
      createdAt: new Date().toISOString(),
    }
    const prevDraft = draft
    const prevAnchor = anchorLock
    const prevQuote = activeQuote
    sendingRef.current = true
    setSending(true)
    setMessages((prev) => [...prev, optimistic])

    try {
      let uploadedAttachments: Awaited<ReturnType<typeof gatewayApi.uploadBotGroupAttachments>> | undefined
      if (pendingItems.length > 0) {
        const resolved = await resolvePendingAttachmentsForSend({
          items: pendingItems,
          targetScope: "botgroup",
          groupId: activeGroup.id,
          uploadFiles: (files) => gatewayApi.uploadBotGroupAttachments(activeGroup.id, files),
        })
        uploadedAttachments = resolved.uploaded
        for (const file of resolved.filesToIngest) {
          if (!isIngestableOfficeFile(file)) continue
          void fileToBase64(file)
            .then((contentBase64) =>
              ingestOfficeDeliverable({
                fileName: file.name,
                contentBase64,
                groupId: activeGroup.id,
                sourceBotName: "用户上传",
              })
            )
            .then(() => {
              invalidateOfficeMentionCache()
              return loadGroupDeliverables(activeGroup.id)
            })
            .catch(() => {})
        }
      }
      const res = await gatewayApi.sendBotGroupMessage(
        activeGroup.id,
        composedContent,
        uploadedAttachments,
        mentions.length > 0 ? mentions : undefined
      )
      setDraft("")
      setCursorPos(0)
      setAnchorLock(null)
      setActiveQuote(null)
      setMentionForcedOpen(false)
      groupAttachments.clearAll()
      if (res.userMessage) {
        setMessages((prev) =>
          prev.map((m) => (m.seq === optimisticSeq ? res.userMessage! : m))
        )
      }
    } catch (err) {
      // 发送失败回滚乐观气泡，完整保留草稿、引用条、锚点与待发附件
      setMessages((prev) => prev.filter((m) => m.seq !== optimisticSeq))
      setDraft(prevDraft)
      setAnchorLock(prevAnchor)
      setActiveQuote(prevQuote)
      if (err instanceof LocalAttachBatchError && err.failedItems.length > 0) {
        groupAttachments.setLocalFileErrors(err.failedItems)
      }
      const msg =
        err instanceof LocalAttachBatchError
          ? `${err.message}，已为您保留草稿与其余附件`
          : err instanceof Error && err.message.startsWith("「")
            ? `${err.message}，已为您保留草稿与其余附件`
            : "消息发送失败，已为您保留草稿与附件"
      toast.add({ title: msg, type: "warning" })
    } finally {
      sendingRef.current = false
      setSending(false)
    }
  }

  const handleUploadGroupDeliverable = async (files: File[]) => {
    if (!activeGroup || files.length === 0) return
    let count = 0
    for (const file of files) {
      if (!isIngestableOfficeFile(file)) continue
      try {
        const contentBase64 = await fileToBase64(file)
        const item = await ingestOfficeDeliverable({
          fileName: file.name,
          contentBase64,
          groupId: activeGroup.id,
          sourceBotName: "本地上传",
        })
        if (item) count += 1
      } catch {
        toast.add({ title: `「${file.name}」上传预览失败`, type: "warning" })
      }
    }
    if (count > 0) {
      toast.add({ title: "已上传至本群共享文件", type: "success" })
      await loadGroupDeliverables(activeGroup.id)
    }
  }

  const sharedPreviewItems = React.useMemo(
    () => groupDeliverables.map(mapDeliverableToPreviewTab),
    [groupDeliverables]
  )

  const handleComposerKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.nativeEvent.isComposing) return
    if (mentionOpen && flatMentionCount > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault()
        setMentionActiveIdx((i) => (i >= flatMentionCount - 1 ? 0 : i + 1))
        return
      }
      if (e.key === "ArrowUp") {
        e.preventDefault()
        setMentionActiveIdx((i) => (i <= 0 ? flatMentionCount - 1 : i - 1))
        return
      }
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault()
        if (mentionActiveIdx < visibleExperts.length) {
          const target = visibleExperts[mentionActiveIdx]
          if (target) applyMention(target)
        } else {
          const doc = visibleDeliverables[mentionActiveIdx - visibleExperts.length]
          if (doc) handleSelectGroupDeliverable(doc)
        }
        return
      }
      if (e.key === "Escape") {
        e.preventDefault()
        setMentionForcedOpen(false)
        return
      }
    } else if (mentionOpen && e.key === "Escape") {
      e.preventDefault()
      setMentionForcedOpen(false)
      return
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault()
      void handleSend()
    }
  }

  return (
    <div
      data-office-slot="office-groups"
      className="mx-auto flex min-h-0 w-full max-w-[1280px] flex-1 flex-col gap-3 overflow-hidden"
    >
      <div className="office-card-surface flex min-h-[48px] flex-wrap items-center justify-between gap-2.5 rounded-2xl px-3.5 py-2">
        <div className="flex min-w-0 items-center gap-3">
          <div ref={switcherRef} className="relative">
            <button
              type="button"
              onClick={() => setSwitcherOpen((v) => !v)}
              className="inline-flex h-8 max-w-[260px] items-center gap-1.5 rounded-lg px-2 text-sm font-semibold text-[var(--office-fg)] hover:bg-[var(--office-muted)] max-sm:min-h-[44px]"
            >
              <span className="truncate">
                {activeGroup?.name || (loading ? "加载协作群…" : "暂无办公协作群")}
              </span>
              <ChevronDownIcon className="size-4 shrink-0 text-[var(--office-fg-muted)]" />
            </button>
            {switcherOpen && (
              <div className="office-card-surface absolute top-[calc(100%+6px)] left-0 z-50 w-[264px] rounded-2xl p-1.5 shadow-[var(--office-shadow-lift)]">
                {groups.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => {
                      setActiveGroupId(g.id)
                      setSwitcherOpen(false)
                    }}
                    className={cn(
                      "flex w-full items-center justify-between rounded-[10px] px-3 py-2 text-left text-[13px] max-sm:min-h-[44px]",
                      g.id === activeGroup?.id
                        ? "bg-[var(--office-muted)] font-semibold"
                        : "hover:bg-[var(--office-muted)]"
                    )}
                  >
                    <span className="truncate">{g.name}</span>
                    <span className="ml-2 text-[11px] text-[var(--office-fg-muted)] tabular-nums">
                      {g.memberCount} 位
                    </span>
                  </button>
                ))}
                <div className="mt-1 border-t border-[var(--office-hairline)] pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setSwitcherOpen(false)
                      setCreateOpen(true)
                    }}
                    className="flex w-full items-center gap-1.5 rounded-[10px] px-3 py-2 text-xs font-medium text-[var(--office-vermilion)] hover:bg-[var(--office-muted)] max-sm:min-h-[44px]"
                  >
                    <PlusIcon className="size-3.5" />
                    <span>新建协作群</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {memberDisplayList.length > 0 && (
            <div className="hidden items-center gap-2 sm:flex">
              <div className="flex items-center">
                {memberDisplayList.slice(0, 4).map((m, idx) => {
                  const matchedBot =
                    botLookup.byId.get(m.botId) ??
                    botLookup.byName.get(m.name) ??
                    (m.handle ? botLookup.byName.get(m.handle) : undefined)
                  const displayName = matchedBot?.name || m.name
                  return (
                    <span key={m.botId} title={displayName} className={cn(idx > 0 && "-ml-2")}>
                      <OfficeEmployeeAvatar
                        avatar={matchedBot?.avatar}
                        seed={m.botId}
                        badge={inferExpertBadge(`${displayName} ${m.focus ?? ""}`)}
                        small
                        className="border-2 border-[var(--office-card)]"
                      />
                    </span>
                  )
                })}
              </div>
              <span className="text-xs text-[var(--office-fg-muted)] tabular-nums">
                {memberDisplayList.length} 位专家
              </span>
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {activeGroup && (
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="inline-flex h-8 items-center gap-1.5 rounded-[10px] bg-[var(--office-secondary)] px-3 text-xs font-medium text-[var(--office-fg)] hover:bg-[var(--office-hover)] max-sm:min-h-[44px]"
            >
              <SettingsIcon className="size-3.5" />
              <span>群设置</span>
            </button>
          )}
        </div>
      </div>

      <div
        role="tablist"
        aria-label="协作群视图切换"
        className="flex border-b border-[var(--office-hairline)] lg:hidden"
      >
        {(
          [
            { id: "chat", label: "群聊协作" },
            { id: "docs", label: `本群文件 (${sharedPreviewItems.length})` },
          ] as const
        ).map((tab) => {
          const active = mobilePane === tab.id
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setMobilePane(tab.id)}
              className={cn(
                "relative min-h-[44px] flex-1 text-xs font-medium",
                active ? "font-semibold text-[var(--office-fg)]" : "text-[var(--office-fg-muted)]"
              )}
            >
              {tab.label}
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

      <div
        ref={splitContainerRef}
        className={cn(
          "flex min-h-0 flex-1 flex-col gap-3 lg:flex-row lg:gap-0",
          split.dragging && "select-none"
        )}
      >
        <section
          style={split.isDesktop ? { width: `${split.ratio}%` } : undefined}
          className={cn(
            "office-card-surface flex min-h-[440px] min-w-0 flex-col overflow-hidden rounded-2xl lg:min-w-[340px] lg:shrink-0",
            mobilePane !== "chat" && "hidden lg:flex"
          )}
        >
          <div className="relative flex min-h-0 flex-1 flex-col">
          <div
            ref={groupScroll.containerRef}
            onScroll={groupScroll.handleScroll}
            className="flex min-h-0 flex-1 flex-col overflow-y-auto p-4"
          >
            <div ref={groupScroll.contentRef} className="flex flex-1 flex-col gap-3">
            {messages.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-3 py-8 text-center">
                <div className="text-sm font-semibold text-[var(--office-fg)]">
                  {activeGroup ? `欢迎来到「${activeGroup.name}」` : "创建你的第一个办公协作群"}
                </div>
                <p className="max-w-xs text-xs leading-relaxed text-[var(--office-fg-muted)]">
                  {activeGroup
                    ? "输入 @ 点名专家协作，生成的文件将自动汇总到本群文件。"
                    : "把财务、演示、法务与视觉专家拉到一起，一次交代即可接力交付。"}
                </p>
                {activeGroup ? (
                  <div className="mt-1 flex flex-wrap justify-center gap-2">
                    {[
                      "@全部专家 核查本季度经营数据并更新演示方案",
                      "@全部专家 汇总本周重点进展并输出一页纸摘要",
                    ].map((starter) => (
                      <button
                        key={starter}
                        type="button"
                        onClick={() => {
                          setDraft(starter)
                          setCursorPos(starter.length)
                          inputRef.current?.focus()
                        }}
                        className="rounded-full border border-[var(--office-hairline)] bg-[var(--office-card-warm)] px-3 py-1.5 text-xs text-[var(--office-fg-secondary)] hover:border-[var(--office-hairline-strong)] hover:text-[var(--office-fg)] max-sm:min-h-[44px]"
                      >
                        {starter}
                      </button>
                    ))}
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setCreateOpen(true)}
                    className="mt-1 inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--office-primary)] px-5 text-xs font-semibold text-[var(--office-primary-fg)] max-sm:min-h-[44px]"
                  >
                    <PlusIcon className="size-3.5" />
                    <span>新建协作群</span>
                  </button>
                )}
              </div>
            ) : (
              messages.map((msg) => {
                const isUser = msg.senderType === "user"
                const badge = inferExpertBadge(`${msg.senderName} ${msg.senderIsLead ? "负责人" : ""}`)
                const senderBot = !isUser
                  ? (msg.senderBotId ? botLookup.byId.get(msg.senderBotId) : undefined) ??
                    (msg.senderName ? botLookup.byName.get(msg.senderName) : undefined)
                  : undefined
                return (
                  <div
                    key={msg.id || msg.seq}
                    className={cn("flex gap-2.5", isUser ? "justify-end" : "items-start")}
                  >
                    {!isUser && (
                      <OfficeEmployeeAvatar
                        avatar={msg.senderAvatar ?? senderBot?.avatar}
                        seed={senderBot?.id || msg.senderBotId || msg.senderName}
                        badge={badge}
                        small
                      />
                    )}
                    <div
                      className={cn(
                        "max-w-[86%] rounded-2xl px-3.5 py-2.5 text-[13px] leading-[1.65]",
                        isUser
                          ? "bg-[var(--office-primary)] text-[var(--office-primary-fg)]"
                          : "relative border-l-2 border-[var(--office-vermilion)]/60 bg-[var(--office-muted)] text-[var(--office-fg)]"
                      )}
                    >
                      {!isUser && (
                        <div className="mb-1 flex items-center gap-1.5 text-[11px] font-medium text-[var(--office-fg-secondary)]">
                          <span>{msg.senderName}</span>
                          {msg.senderIsLead && (
                            <span className="text-[var(--office-fg-muted)]">
                              · 负责人
                            </span>
                          )}
                        </div>
                      )}
                      {isUser ? (
                        <div className="whitespace-pre-wrap">
                          {renderOfficeUserMessageWithMentions(
                            sanitizeOfficeGroupCopy(formatOfficeUserMessageDisplay(msg.content)),
                            enrichedMembers,
                            mentionMatcher
                          )}
                        </div>
                      ) : (
                        <>
                          <OfficeSafeMarkdown content={sanitizeOfficeGroupCopy(msg.content)} />
                          {groupDeliverables.length > 0 &&
                            messages.reduce(
                              (last, cur, cIdx) => (cur.senderType !== "user" ? cIdx : last),
                              -1
                            ) === messages.indexOf(msg) && (
                              <div className="mt-2 flex flex-wrap gap-1.5">
                                {groupDeliverables.slice(0, 4).map((doc) => (
                                  <OfficeDeliverableChip
                                    key={doc.artifactId}
                                    item={doc}
                                    onClick={() => {
                                      setActiveDocId(doc.artifactId)
                                      setMobilePane("docs")
                                      setUnreadDocIds((prev) => {
                                        if (!prev.has(doc.artifactId)) return prev
                                        const next = new Set(prev)
                                        next.delete(doc.artifactId)
                                        return next
                                      })
                                      setNewCollectedCount(0)
                                    }}
                                  />
                                ))}
                              </div>
                            )}
                          {msg.content.trim().length > 0 && (
                            <div className="mt-1.5 flex flex-wrap items-center justify-end gap-1.5">
                              {onPlayBriefing && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const clean = sanitizeOfficeGroupCopy(msg.content)
                                    onPlayBriefing({
                                      id: String(msg.id || msg.seq),
                                      title: msg.senderName || "协作群专家",
                                      points: splitCleanSpeechPoints(clean),
                                      sourceText: clean,
                                      autoStart: true,
                                    })
                                  }}
                                  className="inline-flex h-7 items-center gap-1 rounded-[10px] px-2 text-xs font-medium text-[var(--office-fg-secondary)] transition-colors hover:bg-[var(--office-card)] hover:text-[var(--office-fg)] max-sm:min-h-[44px]"
                                >
                                  <HeadphonesIcon className="size-3.5" />
                                  <span>朗读</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  setSaveDialogTarget({
                                    messageKey: String(msg.id || msg.seq),
                                    content: sanitizeOfficeGroupCopy(msg.content),
                                    senderName: msg.senderName || "协作群专家",
                                  })
                                }
                                className={cn(
                                  "inline-flex h-7 items-center gap-1 rounded-[10px] px-2 text-xs font-medium transition-colors hover:bg-[var(--office-card)] hover:text-[var(--office-fg)] max-sm:min-h-[44px]",
                                  savedMessageKeys.has(String(msg.id || msg.seq))
                                    ? "text-[var(--success)]"
                                    : "text-[var(--office-fg-secondary)]"
                                )}
                              >
                                {savedMessageKeys.has(String(msg.id || msg.seq)) ? (
                                  <>
                                    <CheckIcon className="size-3" />
                                    <span>已保存</span>
                                  </>
                                ) : (
                                  <>
                                    <BookmarkPlusIcon className="size-3" />
                                    <span>存为文件</span>
                                  </>
                                )}
                              </button>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                )
              })
            )}
            <OfficeL3ApprovalCard />
            {sending && (
              <div className="self-start rounded-2xl bg-[var(--office-muted)] px-3.5 py-2 text-xs text-[var(--office-fg-secondary)]">
                专家们正在接力处理…
              </div>
            )}
            </div>
          </div>
          {groupScroll.showJumpBottom && (
            <button
              type="button"
              aria-label="回到底部"
              onClick={() => groupScroll.scrollToBottom("smooth")}
              className="absolute right-4 bottom-3 z-10 inline-flex h-8 items-center gap-1 rounded-full border border-[var(--office-hairline-strong)] bg-[var(--office-card)] px-3 text-xs font-medium text-[var(--office-fg)] shadow-[var(--office-shadow-lift)] transition-colors hover:bg-[var(--office-muted)] max-sm:min-h-[44px]"
            >
              <ArrowDownIcon className="size-3.5" />
              <span>回到底部</span>
            </button>
          )}
          </div>

          {activeGroup && (
          <div className="relative border-t border-[var(--office-hairline)] p-3">
            {mentionOpen && (
              <OfficeUnifiedMentionPanel
                filter={groupMentionFilter}
                onChangeFilter={setGroupMentionFilter}
                experts={visibleExperts}
                deliverables={visibleDeliverables}
                deliverablesLoading={deliverableMention.loading}
                activeFlatIndex={mentionActiveIdx}
                attachedArtifactIds={groupAttachments.attachedArtifactIds}
                onHoverFlatIndex={setMentionActiveIdx}
                onSelectExpert={applyMention}
                onSelectDeliverable={handleSelectGroupDeliverable}
                triggerRef={mentionTriggerRef}
                onClose={() => {
                  setMentionForcedOpen(false)
                  if (mentionQueryObj) setMentionDismissedDraft(draft)
                }}
              />
            )}

            <div
              className={cn(
                "rounded-2xl bg-[var(--office-muted)] px-3.5 pt-2.5 pb-2 transition-colors",
                groupAttachments.dragging && "ring-2 ring-[var(--office-vermilion)]"
              )}
              {...groupAttachments.dropProps}
            >
              <input {...groupAttachments.inputProps} />
              <OfficeQuoteBanner quote={activeQuote} onRemove={() => setActiveQuote(null)} />
              {groupAttachments.items.some((it) => Boolean(it.errorMessage)) && (
                <div
                  role="alert"
                  className="mb-2 rounded-lg bg-[var(--destructive-soft)] px-2.5 py-1.5 text-xs text-[var(--destructive-foreground)]"
                >
                  {groupAttachments.items
                    .filter((it) => Boolean(it.errorMessage))
                    .map((it) => it.localFileRef?.name || it.file?.name || "附件")
                    .join("、")}
                  无法读取，移除后可继续发送。
                </div>
              )}
              <OfficeAttachmentTray
                items={groupAttachments.items}
                loadingItems={groupAttachments.loadingItems}
                onRemove={groupAttachments.removeItem}
                onCancelLoading={groupAttachments.cancelLoadingItem}
              />
              {anchorLock && (
                <div className="mb-2 flex items-center justify-between gap-2 rounded-lg bg-[var(--info-soft)] px-2.5 py-1.5 text-xs text-[var(--info-foreground)]">
                  <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
                    <MapPinIcon className="size-3.5 shrink-0" />
                    <span className="truncate">
                      已锁定 {anchorLock.hint} · 自动通知 @{anchorLock.ownerName}
                    </span>
                  </span>
                  <button
                    type="button"
                    aria-label="取消锚点"
                    onClick={() => setAnchorLock(null)}
                    className="inline-flex size-6 shrink-0 items-center justify-center rounded hover:bg-black/10 max-sm:min-h-[44px] max-sm:min-w-[44px]"
                  >
                    <XIcon className="size-3.5" />
                  </button>
                </div>
              )}

              <BotGroupMentionComposerInput
                ref={inputRef}
                members={enrichedMembers}
                value={draft}
                querying={mentionOpen}
                allLabel="全部专家"
                placeholder="输入 @ 点名专家协作，或拖入文档/粘贴图片…"
                className="min-h-[42px] max-h-[120px] w-full bg-transparent text-[13px] leading-[1.6] text-[var(--office-fg)]"
                onPaste={groupAttachments.handlePaste}
                onChange={(text, caret, query) => {
                  setDraft(text)
                  setCursorPos(caret)
                  if (query) {
                    setMentionDismissedDraft(null)
                  } else if (!extractActiveMentionQuery(text, caret)) {
                    setMentionForcedOpen(false)
                  }
                }}
                onDismiss={() => {
                  if (mentionOpen) {
                    setMentionForcedOpen(false)
                    if (mentionQueryObj) setMentionDismissedDraft(draft)
                  }
                }}
                onKeyDown={handleComposerKeyDown}
              />

              <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1">
                  <OfficeAttachButton onClick={groupAttachments.openPicker} compact />
                  <button
                    ref={mentionTriggerRef}
                    type="button"
                    aria-label="点名专家或引用文件"
                    onClick={() => {
                      if (mentionOpen) {
                        setMentionForcedOpen(false)
                        if (mentionQueryObj) setMentionDismissedDraft(draft)
                      } else {
                        setGroupMentionFilter("all")
                        setMentionDismissedDraft(null)
                        setMentionForcedOpen(true)
                      }
                    }}
                    className="inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-xs font-medium text-[var(--office-fg-secondary)] hover:bg-[var(--office-hover)] hover:text-[var(--office-fg)] max-sm:min-h-[44px]"
                  >
                    <AtSignIcon className="size-3.5" />
                    <span>点名</span>
                  </button>
                </div>

                <div className="ml-auto flex shrink-0 items-center gap-1.5">
                  {voicePluginEnabled && (
                    <OfficeVoiceTrigger
                      label="说话"
                      compact
                      onOpenVoiceSettings={onOpenModelSettings}
                      onTranscriptReady={(text, opts) => {
                        const merged = draft.trim() ? `${draft.trim()} ${text}` : text
                        setDraft(merged)
                        if (opts?.autoSend) {
                          void handleSend(merged)
                        }
                      }}
                    />
                  )}
                  <button
                    type="button"
                    disabled={
                      sending ||
                      !activeGroup ||
                      (!draft.trim() && groupAttachments.items.length === 0 && !activeQuote)
                    }
                    onClick={() => void handleSend()}
                    className="inline-flex h-8 items-center gap-1 rounded-full bg-[var(--office-primary)] px-3.5 text-xs font-semibold text-[var(--office-primary-fg)] disabled:opacity-45 max-sm:min-h-[44px]"
                  >
                    <SendIcon className="size-3" />
                    <span>{sending ? "发送中…" : "发送"}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
          )}
        </section>

        {previewPluginEnabled && (
          <OfficeSplitResizer
            containerRef={splitContainerRef}
            ratio={split.ratio}
            dragging={split.dragging}
            onRatioChange={split.setRatio}
            onDraggingChange={split.setDragging}
            onReset={split.resetRatio}
          />
        )}

        <input
          ref={previewUploadRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            const files = Array.from(e.target.files ?? [])
            e.target.value = ""
            void handleUploadGroupDeliverable(files)
          }}
        />
        {previewPluginEnabled && (
          <OfficeDeliverablePreviewStage
            items={sharedPreviewItems}
          activeId={activeDocId}
          onSelectId={(id) => {
            setActiveDocId(id)
            setUnreadDocIds((prev) => {
              if (!prev.has(id)) return prev
              const next = new Set(prev)
              next.delete(id)
              return next
            })
          }}
          unreadIds={unreadDocIds}
          newBannerCount={newCollectedCount}
          onViewLatestNew={() => {
            const latest = groupDeliverables[0]
            if (latest) setActiveDocId(latest.artifactId)
            setUnreadDocIds(new Set())
            setNewCollectedCount(0)
          }}
          onDismissNewBanner={() => setNewCollectedCount(0)}
          loading={deliverablesLoading}
          availableTags={availableTags}
          onHandoff={onHandoff}
          onOpenChannelSettings={onOpenChannelSettings}
          onUpdateTags={async (artifactId, nextTags) => {
            const prevItems = groupDeliverables
            setGroupDeliverables((prev) =>
              prev.map((d) => (d.artifactId === artifactId ? { ...d, projectTags: nextTags } : d))
            )
            try {
              const res = await updateOfficeDeliverableTags(artifactId, nextTags)
              if (res?.availableTags) setAvailableTags(res.availableTags)
            } catch {
              setGroupDeliverables(prevItems)
              toast.add({ title: "更新标签失败，已恢复", type: "warning" })
            }
          }}
          onUploadFile={activeGroup ? () => previewUploadRef.current?.click() : undefined}
          onOpenPrompts={onOpenPrompts}
          precisionContext={
            activeGroup
              ? {
                  scope: "botgroup",
                  groupId: activeGroup.id,
                  groupName: activeGroup.name,
                  onSubmitPrepared: async (prepared) => {
                    try {
                      const res = await gatewayApi.sendBotGroupMessage(
                        activeGroup.id,
                        prepared.agentPrompt
                      )
                      if (res.userMessage) {
                        const msg = { ...res.userMessage, content: prepared.displaySummary }
                        setMessages((prev) => [...prev, msg])
                      }
                      setMobilePane("chat")
                      return true
                    } catch {
                      return false
                    }
                  },
                }
              : undefined
          }
          className={cn(
            "min-w-0 flex-1 lg:min-w-[360px]",
            mobilePane !== "docs" && "hidden lg:flex"
          )}
          onLockAnchor={(doc, detail) => {
            const owner = doc.ownerName || "专家"
            const matchedMember = memberDisplayList.find(
              (m) => m.name === owner || m.handle === owner
            )
            setAnchorLock({
              docTitle: doc.title,
              hint: detail || doc.anchorHint || doc.title,
              ownerName: owner,
              ownerBotId: matchedMember?.botId,
            })
            setMobilePane("chat")
            toast.add({
              title: `已锁定「${detail || doc.title}」，发送时将通知 @${owner}`,
              type: "info",
            })
            window.requestAnimationFrame(() => inputRef.current?.focus())
          }}
        />
        )}
      </div>

      <OfficeSaveDeliverableDialog
        open={Boolean(saveDialogTarget)}
        onOpenChange={(o) => !o && setSaveDialogTarget(null)}
        contentText={saveDialogTarget?.content ?? ""}
        groupId={activeGroup?.id}
        sourceBotName={saveDialogTarget?.senderName || "协作群专家"}
        originLabel="协作群回复"
        availableTags={availableTags}
        onSaved={(saved) => {
          if (saveDialogTarget) {
            const msgKey = saveDialogTarget.messageKey
            setSavedMessageKeys((prev) => new Set(prev).add(msgKey))
          }
          if (activeGroup?.id) {
            void loadGroupDeliverables(activeGroup.id).then(() =>
              setActiveDocId(saved.artifactId)
            )
          }
        }}
      />

      <CreateOfficeGroupDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        availableBots={bots}
        submitting={submitting}
        onCreate={(payload) => void handleCreateGroup(payload)}
      />

      <OfficeGroupSettingsSheet
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        group={activeGroup ? toSettingsGroupAdapter(activeGroup) : null}
        availableBots={bots}
        saving={submitting}
        onSave={(patch) => void handleSaveGroupSettings(patch)}
        onDelete={() => void handleDeleteGroup()}
      />
    </div>
  )
}
