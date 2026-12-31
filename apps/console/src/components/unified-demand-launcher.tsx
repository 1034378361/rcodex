import * as React from "react"
import {
  ArrowLeftIcon,
  ArrowUpIcon,
  AtSignIcon,
  CheckIcon,
  FolderGit2Icon,
  MessageSquareIcon,
  PaperclipIcon,
  ShieldCheckIcon,
} from "lucide-react"
import type {
  ModelCatalogProvider,
  ModelPickerValue,
} from "@/components/model-picker-popover"
import {
  extractClipboardFiles,
  PendingAttachmentsStrip,
  shouldPreventDefaultOnFilePaste,
  type PendingImagePreviewPayload,
} from "@/components/pending-attachments-strip"
import { SessionColdStartGuide } from "@/components/session-cold-start-guide"
import { UnifiedLauncherExecutorPopover } from "@/components/unified-launcher-executor-popover"
import {
  UnifiedLauncherBackdrop,
  UnifiedLauncherHero,
} from "@/components/unified-launcher-hero"
import {
  buildLauncherMentionCandidates,
  LauncherMentionPopover,
  type LauncherMentionCandidate,
} from "@/components/unified-launcher-mention-popover"
import { UnifiedLauncherWorkspacePopover } from "@/components/unified-launcher-workspace-popover"
import { Button } from "@/components/ui/button"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupTextarea,
} from "@/components/ui/input-group"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { TrailSegmented } from "@/components/ui/trail-segmented"
import {
  applyMentionSelectionAtCaret,
  extractMentionTriggerAtCaret,
} from "@/lib/botgroup-mention-matcher"
import { resolveDropPayload } from "@/lib/desktop-folder-drop"
import { gatewayApi, type BotGroup, type TaskBot } from "@/lib/gateway-api"
import { useI18n } from "@/lib/i18n"
import { useRecentChatTarget } from "@/lib/pending-chat-quote"
import { appendSessionPendingFiles, MAX_SESSION_ATTACHMENTS } from "@/lib/session-attachment-input"
import { FirstTurnDraft, type DraftStage } from "@/lib/session-first-turn"
import { filterProvidersForSessionType } from "@/lib/session-model-selection"
import { sessionsApi } from "@/lib/sessions-api"
import {
  createSubmitGuard,
  extractBotGroupMentionHandles,
  getBotGroupBusyCount,
  isBotGroupBusy,
  rankLauncherBotGroups,
  rankLauncherTaskBots,
  type LauncherMode,
} from "@/lib/unified-launcher"
import { cn } from "@/lib/utils"

export interface SessionCreatePermissionOption {
  value: string
  label: string
  desc: string
}

const DEV_SAMPLE_PROMPTS = [
  "梳理目录结构与入口",
  "排查最近构建失败",
  "审阅未提交改动风险",
] as const

const ASSISTANT_SAMPLE_PROMPTS = [
  "拆解今日优先级",
  "解读这段报错日志",
  "起草方案评审提纲",
] as const

const TASKBOT_SAMPLE_PROMPTS = [
  "汇总待办与下一步",
  "复盘最近执行结果",
  "按职责给出执行方案",
] as const

const BOTGROUP_SAMPLE_PROMPTS = [
  "同步进度与阻塞点",
  "拆解新需求并出方案",
  "并行分析问题并汇总",
] as const

const ALL_MEMBERS_LABEL = "全体成员"

function isVisionUnsupportedError(error: unknown): boolean {
  const raw = String((error as { code?: string })?.code ?? "") + String(error ?? "")
  return /(image|vision|图片).*(unsupported|not support|不支持)|(unsupported|not support|不支持).*(image|vision|图片)/i.test(
    raw
  )
}

export interface UnifiedDemandLauncherProps {
  mode: LauncherMode
  onModeChange: (next: LauncherMode) => void
  layoutIdPrefix?: string
  greetingName?: string
  catalog: ModelCatalogProvider[]
  catalogLoaded?: boolean
  onOpenProviders?: () => void
  sessionType: "development" | "assistant"
  onSessionTypeChange: (next: "development" | "assistant") => void
  workspace: string
  onWorkspaceChange: (next: string) => void
  recentWorkspaces: string[]
  modelSelection: ModelPickerValue
  onModelSelectionChange: (next: ModelPickerValue) => void
  permission?: string
  onPermissionChange: (next: string) => void
  permissionOptions: SessionCreatePermissionOption[]
  prompt: string
  onPromptChange: (next: string) => void
  files: File[]
  onFilesChange: (next: File[]) => void
  bots?: readonly TaskBot[]
  groups?: readonly BotGroup[]
  selectedBotId?: string
  onSelectedBotIdChange?: (botId: string) => void
  selectedGroupId?: string
  onSelectedGroupIdChange?: (groupId: string) => void
  recentBotIds?: readonly string[]
  recentGroupIds?: readonly string[]
  loadingBots?: boolean
  botsError?: string | null
  onRefreshBots?: () => void
  loadingGroups?: boolean
  groupsError?: string | null
  onRefreshGroups?: () => void
  onOpenTaskBots?: () => void
  onOpenTemplates?: () => void
  onOpenBotGroups?: () => void
  onPreviewImage: (payload: PendingImagePreviewPayload) => void
  focusToken: number
  onCreated: (sessionId: string) => void
  onSentToTaskBot?: (botId: string) => void
  onSentToBotGroup?: (groupId: string) => void
  onBackMobile?: () => void
  allowTargetModes?: boolean
}

/**
 * 统一需求起手台（rCodex 原生极简双锚点构图）：
 * - 上半区：裸浮官方 r-Branch 徽标 + 单行问候语（冷启动时让位于引导卡）；
 * - 底部固定锚定 max-w-[720px] pb-[18px] 一体化输入舱，左下角统一执行对象选择器（模型/智能体/协作群）。
 */
export function UnifiedDemandLauncher({
  mode,
  onModeChange,
  layoutIdPrefix,
  greetingName,
  catalog,
  catalogLoaded = true,
  onOpenProviders,
  sessionType,
  onSessionTypeChange,
  workspace,
  onWorkspaceChange,
  recentWorkspaces,
  modelSelection,
  onModelSelectionChange,
  permission,
  onPermissionChange,
  permissionOptions,
  prompt,
  onPromptChange,
  files,
  onFilesChange,
  bots = [],
  groups = [],
  selectedBotId = "",
  onSelectedBotIdChange,
  selectedGroupId = "",
  onSelectedGroupIdChange,
  recentBotIds = [],
  recentGroupIds = [],
  loadingBots = false,
  botsError = null,
  onRefreshBots,
  loadingGroups = false,
  groupsError = null,
  onRefreshGroups,
  onOpenTaskBots,
  onOpenTemplates,
  onOpenBotGroups,
  onPreviewImage,
  focusToken,
  onCreated,
  onSentToTaskBot,
  onSentToBotGroup,
  onBackMobile,
  allowTargetModes = true,
}: UnifiedDemandLauncherProps) {
  const { t } = useI18n()
  const recentChat = useRecentChatTarget()
  const promptRef = React.useRef<HTMLTextAreaElement | null>(null)
  const pickerRef = React.useRef<HTMLInputElement | null>(null)
  const draftRef = React.useRef<FirstTurnDraft | null>(null)
  const targetSubmitGuardRef = React.useRef(createSubmitGuard())

  const [permOpen, setPermOpen] = React.useState(false)
  const [workspacePopoverOpen, setWorkspacePopoverOpen] = React.useState(false)
  const [formError, setFormError] = React.useState("")
  const [progress, setProgress] = React.useState("")
  const [dragging, setDragging] = React.useState(false)
  const [botQuery, setBotQuery] = React.useState("")
  const [groupQuery, setGroupQuery] = React.useState("")
  const [mentionQuery, setMentionQuery] = React.useState<string | null>(null)
  const [mentionActiveIdx, setMentionActiveIdx] = React.useState(0)
  const [caretPos, setCaretPos] = React.useState<number>(prompt.length)

  const submitting = Boolean(progress)
  const sessionTypeLayoutId = layoutIdPrefix
    ? `${layoutIdPrefix}-session-type`
    : "unified-launcher-session-type"

  React.useEffect(() => {
    const id = window.requestAnimationFrame(() => promptRef.current?.focus())
    return () => window.cancelAnimationFrame(id)
  }, [focusToken])

  React.useEffect(() => {
    if (mode !== "direct" || sessionType === "assistant" || workspace.trim()) {
      setFormError("")
    }
  }, [mode, sessionType, workspace])

  React.useEffect(() => {
    if (mode !== "botgroup") setMentionQuery(null)
  }, [mode])

  // 切群时立即收起旧群 @ 补全，防止跨群误插原群成员
  React.useEffect(() => {
    setMentionQuery(null)
  }, [selectedGroupId])

  const resetDirectDraft = React.useCallback(() => {
    draftRef.current?.abandon(sessionsApi)
    draftRef.current = null
  }, [])
  React.useEffect(() => resetDirectDraft, [sessionType, workspace, resetDirectDraft])

  const rankedBots = React.useMemo(
    () => rankLauncherTaskBots(bots, botQuery, recentBotIds, recentChat),
    [bots, botQuery, recentBotIds, recentChat]
  )
  const rankedGroups = React.useMemo(
    () => rankLauncherBotGroups(groups, groupQuery, recentGroupIds, recentChat),
    [groups, groupQuery, recentGroupIds, recentChat]
  )
  const allEnabledBots = React.useMemo(
    () => rankLauncherTaskBots(bots, "", recentBotIds, recentChat),
    [bots, recentBotIds, recentChat]
  )
  const allEnabledGroups = React.useMemo(
    () => rankLauncherBotGroups(groups, "", recentGroupIds, recentChat),
    [groups, recentGroupIds, recentChat]
  )

  const selectedBot = React.useMemo(() => {
    if (selectedBotId) {
      const exact = allEnabledBots.find((b) => b.id === selectedBotId)
      if (exact) return exact
    }
    return allEnabledBots[0] ?? null
  }, [allEnabledBots, selectedBotId])

  const selectedGroup = React.useMemo(() => {
    if (selectedGroupId) {
      const exact = allEnabledGroups.find((g) => g.id === selectedGroupId)
      if (exact) return exact
    }
    return allEnabledGroups[0] ?? null
  }, [allEnabledGroups, selectedGroupId])

  const selectedGroupBusy = selectedGroup ? isBotGroupBusy(selectedGroup) : false
  const selectedGroupBusyCount = selectedGroup ? getBotGroupBusyCount(selectedGroup) : 0

  const mentionCandidates = React.useMemo(() => {
    if (mode !== "botgroup" || mentionQuery === null || !selectedGroup) return []
    return buildLauncherMentionCandidates(
      selectedGroup.members || [],
      mentionQuery,
      t(ALL_MEMBERS_LABEL)
    )
  }, [mode, mentionQuery, selectedGroup, t])

  React.useEffect(() => {
    setMentionActiveIdx(0)
  }, [mentionQuery, selectedGroup?.id])

  const currentPermLabel =
    permissionOptions.find((o) => o.value === permission)?.label || permission || "权限"
  const hasAnyEnabledProvider = React.useMemo(
    () => catalog.some((p) => p.enabled),
    [catalog]
  )
  const hasEnabledProviderForType = React.useMemo(
    () => filterProvidersForSessionType(catalog, sessionType).length > 0,
    [catalog, sessionType]
  )
  const isColdStart =
    mode === "direct" && catalogLoaded && !hasAnyEnabledProvider && Boolean(onOpenProviders)

  const samplePrompts =
    mode === "taskbot"
      ? TASKBOT_SAMPLE_PROMPTS
      : mode === "botgroup"
        ? BOTGROUP_SAMPLE_PROMPTS
        : sessionType === "development"
          ? DEV_SAMPLE_PROMPTS
          : ASSISTANT_SAMPLE_PROMPTS

  const showPrompts = !isColdStart && !prompt.trim() && files.length === 0
  const showCockpitHeader =
    mode === "direct" || (mode === "botgroup" && selectedGroupBusy)
  const missingWorkspaceError =
    mode === "direct" && sessionType === "development" && !workspace.trim() && Boolean(formError)

  const placeholderText =
    mode === "taskbot"
      ? t("给该智能体下达任务或粘贴附件，Enter 发送…")
      : mode === "botgroup"
        ? t("向协作群发布需求，输入 @ 可指定成员，Enter 发送…")
        : sessionType === "development"
          ? t("描述任务或粘贴图片，Enter 启动会话…")
          : t("输入问题或粘贴附件，Enter 开始对话…")

  const canSubmit = (() => {
    if (submitting || (!prompt.trim() && files.length === 0)) return false
    if (mode === "direct") return true
    if (mode === "taskbot") return Boolean(selectedBot)
    return Boolean(selectedGroup)
  })()

  const appendFiles = (items: FileList | File[]) => {
    if (submitting) return
    const result = appendSessionPendingFiles(files, items)
    setFormError(
      result.oversizedCount
        ? t("部分附件超过 20 MB，已跳过")
        : result.truncatedCount
          ? t(`每条消息最多添加 ${MAX_SESSION_ATTACHMENTS} 个附件`)
          : ""
    )
    onFilesChange(result.nextFiles)
  }

  const syncMentionState = (value: string, caret: number) => {
    setCaretPos(caret)
    if (mode !== "botgroup" || !selectedGroup) {
      setMentionQuery(null)
      return
    }
    const trigger = extractMentionTriggerAtCaret(value, caret)
    setMentionQuery(trigger ? trigger.query : null)
  }

  const handleSelectMention = (candidate: LauncherMentionCandidate) => {
    const { nextDraft, nextCaret } = applyMentionSelectionAtCaret(
      prompt,
      caretPos,
      candidate.label,
      mentionQuery !== null
    )
    onPromptChange(nextDraft)
    setMentionQuery(null)
    window.requestAnimationFrame(() => {
      const el = promptRef.current
      if (!el) return
      el.focus()
      el.setSelectionRange(nextCaret, nextCaret)
      setCaretPos(nextCaret)
    })
  }

  const handleInsertAtSign = () => {
    if (!selectedGroup || submitting) return
    const el = promptRef.current
    const start = el?.selectionStart ?? prompt.length
    const end = el?.selectionEnd ?? start
    const next = `${prompt.slice(0, start)}@${prompt.slice(end)}`
    const nextCaret = start + 1
    onPromptChange(next)
    setCaretPos(nextCaret)
    setMentionQuery("")
    window.requestAnimationFrame(() => {
      const target = promptRef.current
      if (!target) return
      target.focus()
      target.setSelectionRange(nextCaret, nextCaret)
    })
  }

  const submitDirect = async () => {
    if (catalogLoaded && !hasAnyEnabledProvider) {
      setFormError(t("请先启用至少一个模型源，再启动会话。"))
      return
    }
    if (catalogLoaded && !hasEnabledProviderForType) {
      setFormError(t("当前会话类型暂无可用模型源，请先在模型配置中启用。"))
      return
    }
    if (sessionType === "development" && !workspace.trim()) {
      setFormError(t("研发会话需要选择工作区目录，或切换为「日常助手」。"))
      return
    }
    setFormError("")
    const attempt = (draftRef.current ??= new FirstTurnDraft())
    if (attempt.submitting) return
    let phase: DraftStage = "create"
    try {
      const id = await attempt.submit(
        sessionsApi,
        {
          prompt: prompt.trim(),
          provider: modelSelection.provider || undefined,
          providerConfigId: modelSelection.providerConfigId,
          model: modelSelection.model || undefined,
          reasoningEffort: modelSelection.reasoningEffort || undefined,
          serviceTier: modelSelection.serviceTier || undefined,
          permissionMode: permission,
          workspacePath: sessionType === "development" ? workspace.trim() : undefined,
          sessionType,
        },
        files,
        (stage, index) => {
          phase = stage
          setProgress(
            stage === "create"
              ? t("正在启动会话…")
              : stage === "send"
                ? t("正在发送首条消息…")
                : files.length === 1
                  ? t("正在上传附件…")
                  : t(`正在上传附件 ${index}/${files.length}…`)
          )
        }
      )
      if (id && draftRef.current === attempt) {
        draftRef.current = null
        onCreated(id)
      }
    } catch (error) {
      if (draftRef.current !== attempt) return
      const phaseLabel =
        phase === "create"
          ? t("创建会话失败")
          : phase === "upload"
            ? t("附件上传失败")
            : t("首条消息发送失败")
      const msg = isVisionUnsupportedError(error)
        ? t("当前模型不支持图片，请切换模型或移除图片后再试")
        : `${phaseLabel}${t("，草稿已保留，请重试")}`
      setFormError(msg)
      toast.add({ title: msg, type: "error" })
      window.requestAnimationFrame(() => promptRef.current?.focus())
    } finally {
      if (draftRef.current === attempt) setProgress("")
    }
  }

  const submitTaskBot = async () => {
    if (!selectedBot) {
      setFormError(t("请先选择一个智能体"))
      return
    }
    if (!targetSubmitGuardRef.current.tryEnter()) return
    setFormError("")
    try {
      let uploaded = undefined
      if (files.length > 0) {
        setProgress(t(`正在上传附件 1/${files.length}…`))
        uploaded = await gatewayApi.uploadTaskBotAttachments(selectedBot.id, files)
      }
      setProgress(t("正在发送至智能体…"))
      await gatewayApi.sendTaskBotChat(selectedBot.id, prompt.trim(), undefined, uploaded)
      onSentToTaskBot?.(selectedBot.id)
    } catch (error) {
      const msg = isVisionUnsupportedError(error)
        ? t("当前模型不支持图片，请切换模型或移除图片后再试")
        : `${t("发送至智能体失败")}${t("，草稿已保留，请重试")}`
      setFormError(msg)
      toast.add({ title: msg, type: "error" })
      window.requestAnimationFrame(() => promptRef.current?.focus())
    } finally {
      targetSubmitGuardRef.current.leave()
      setProgress("")
    }
  }

  const submitBotGroup = async () => {
    if (!selectedGroup) {
      setFormError(t("请先选择一个协作群"))
      return
    }
    if (!targetSubmitGuardRef.current.tryEnter()) return
    setFormError("")
    try {
      let uploaded = undefined
      if (files.length > 0) {
        setProgress(t(`正在上传附件 1/${files.length}…`))
        uploaded = await gatewayApi.uploadBotGroupAttachments(selectedGroup.id, files)
      }
      setProgress(t("正在发送至协作群…"))
      const mentions = extractBotGroupMentionHandles(prompt, selectedGroup)
      await gatewayApi.sendBotGroupMessage(
        selectedGroup.id,
        prompt.trim(),
        uploaded,
        mentions.length > 0 ? mentions : undefined,
        selectedGroupBusy ? { deliveryMode: "queue" } : undefined
      )
      onSentToBotGroup?.(selectedGroup.id)
    } catch (error) {
      const msg = isVisionUnsupportedError(error)
        ? t("当前模型不支持图片，请切换模型或移除图片后再试")
        : `${t("发送至协作群失败")}${t("，草稿已保留，请重试")}`
      setFormError(msg)
      toast.add({ title: msg, type: "error" })
      window.requestAnimationFrame(() => promptRef.current?.focus())
    } finally {
      targetSubmitGuardRef.current.leave()
      setProgress("")
    }
  }

  const handleFormSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault()
    if (!canSubmit || targetSubmitGuardRef.current.isLocked()) return
    if (mode === "direct") await submitDirect()
    else if (mode === "taskbot") await submitTaskBot()
    else await submitBotGroup()
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--surface-l0)]">
      <UnifiedLauncherBackdrop />

      {/* 弹性中上区：纯净裸浮 r-Branch 徽标 + 单行问候（冷启动让位于引导卡） */}
      <div className="relative z-10 flex min-h-0 flex-1 flex-col overflow-y-auto px-5 pt-4 md:px-8">
        {onBackMobile && (
          <div className="mb-2 flex items-center gap-2 md:hidden">
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label={t("返回会话列表")}
              disabled={submitting}
              onClick={() => {
                resetDirectDraft()
                onBackMobile()
              }}
            >
              <ArrowLeftIcon />
            </Button>
            <span className="text-sm font-semibold">{t("发起需求")}</span>
          </div>
        )}

        <div className="flex flex-1 flex-col items-center">
          <div className="min-h-7 flex-[2.2]" aria-hidden="true" />
          {isColdStart && onOpenProviders ? (
            <div className="w-full max-w-[540px]">
              <SessionColdStartGuide compact onGoProviders={onOpenProviders} />
            </div>
          ) : (
            <UnifiedLauncherHero greetingName={greetingName} />
          )}
          <div className="min-h-5 flex-[2.7]" aria-hidden="true" />
        </div>
      </div>

      {/* 底部固定锚定区（严格对齐对话页 max-w-[720px] pb-[18px]，发消息 0px 跳变） */}
      <form
        onSubmit={handleFormSubmit}
        aria-busy={submitting}
        noValidate
        className="relative z-20 mx-auto w-[calc(100%-40px)] max-w-[720px] shrink-0 pb-[18px] max-md:w-full max-md:px-3 max-md:pb-3"
      >
        <fieldset disabled={submitting} className="contents">
          {/* 无框 3 行示例流（输入/附件/冷启动平滑隐去，0px 跳变输入舱） */}
          <div
            aria-hidden={!showPrompts}
            className={cn(
              "flex flex-col gap-0.5 overflow-hidden transition-[opacity,max-height,margin-bottom] duration-[var(--rc-motion-fast)] ease-[var(--rc-ease-out)] motion-reduce:transition-none",
              showPrompts
                ? "mb-3 max-h-[132px] opacity-100"
                : "pointer-events-none mb-0 max-h-0 opacity-0"
            )}
          >
            {samplePrompts.slice(0, 3).map((sample) => (
              <button
                key={sample}
                type="button"
                tabIndex={showPrompts ? 0 : -1}
                onClick={() => {
                  onPromptChange(t(sample))
                  promptRef.current?.focus()
                }}
                className="group flex h-[34px] cursor-pointer items-center gap-2.5 rounded-[var(--radius-lg)] bg-transparent px-2.5 text-left text-[13.5px] text-muted-foreground transition-colors duration-[var(--rc-motion-micro)] ease-[var(--rc-ease-out)] hover:bg-foreground/[0.04] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none dark:hover:bg-white/[0.045]"
              >
                <span
                  aria-hidden="true"
                  className="size-[5px] shrink-0 rounded-full bg-[var(--brand-dot)] opacity-55 transition-[opacity,transform] duration-[var(--rc-motion-micro)] group-hover:scale-125 group-hover:opacity-100 motion-reduce:transition-none"
                />
                <span className="min-w-0 flex-1 truncate">{t(sample)}</span>
                <span
                  aria-hidden="true"
                  className="shrink-0 text-xs opacity-0 transition-[opacity,transform] duration-[var(--rc-motion-micro)] group-hover:translate-x-0.5 group-hover:opacity-75 motion-reduce:transition-none"
                >
                  →
                </span>
              </button>
            ))}
          </div>

          {formError && (
            <div
              role="alert"
              className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-xl)] bg-destructive-soft px-3 py-2 text-xs text-destructive-foreground"
            >
              <span className="min-w-0 flex-1">{formError}</span>
              {missingWorkspaceError && (
                <div className="flex shrink-0 items-center gap-1.5">
                  <Button
                    type="button"
                    size="xs"
                    variant="secondary"
                    onClick={() => setWorkspacePopoverOpen(true)}
                  >
                    {t("选择目录")}
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="secondary"
                    onClick={() => {
                      onSessionTypeChange("assistant")
                      setFormError("")
                      promptRef.current?.focus()
                    }}
                  >
                    {t("改用日常助手")}
                  </Button>
                </div>
              )}
            </div>
          )}

          <PendingAttachmentsStrip
            files={files}
            onPreviewImage={onPreviewImage}
            onRemove={(index) => {
              if (submitting) return
              if (files.length === 1) resetDirectDraft()
              onFilesChange(files.filter((_, i) => i !== index))
              setFormError("")
            }}
          />
          <input
            hidden
            multiple
            type="file"
            ref={pickerRef}
            disabled={submitting}
            onChange={(e) => {
              if (e.target.files) appendFiles(e.target.files)
              e.target.value = ""
            }}
          />

          {/* 极简一体化输入舱 */}
          <div
            className="relative flex flex-col gap-1 rounded-[var(--radius-2xl)] bg-[var(--surface-l1-rail)] p-1.5 shadow-[var(--rc-elev-l3)]"
            style={{
              backgroundImage:
                "radial-gradient(ellipse 46% 68% at 10% 0%, color-mix(in srgb, var(--brand-dot) 11%, transparent), transparent 72%)",
            }}
          >
            {mode === "botgroup" && mentionQuery !== null && mentionCandidates.length > 0 && (
              <LauncherMentionPopover
                candidates={mentionCandidates}
                activeIndex={mentionActiveIdx}
                onHoverIndex={setMentionActiveIdx}
                onSelect={handleSelectMention}
              />
            )}

            {/* 极简按需舱顶栏：智能体与空闲协作群自动收净 0px */}
            {showCockpitHeader && (
              <div className="flex min-h-[30px] flex-wrap items-center justify-between gap-2 px-1.5 pb-0.5">
                {mode === "direct" && (
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <TrailSegmented
                      size="xs"
                      layoutId={sessionTypeLayoutId}
                      aria-label={t("会话类型")}
                      value={sessionType}
                      onValueChange={onSessionTypeChange}
                      options={[
                        {
                          value: "development",
                          label: t("研发会话"),
                          ariaLabel: t("研发会话"),
                          icon: <FolderGit2Icon className="size-3 shrink-0" />,
                        },
                        {
                          value: "assistant",
                          label: t("日常助手"),
                          ariaLabel: t("日常助手"),
                          icon: <MessageSquareIcon className="size-3 shrink-0" />,
                        },
                      ]}
                    />
                    {sessionType === "development" && (
                      <UnifiedLauncherWorkspacePopover
                        open={workspacePopoverOpen}
                        onOpenChange={setWorkspacePopoverOpen}
                        workspace={workspace}
                        recentWorkspaces={recentWorkspaces}
                        disabled={submitting}
                        invalid={missingWorkspaceError}
                        onWorkspaceChange={onWorkspaceChange}
                        onSwitchAssistant={() => {
                          onSessionTypeChange("assistant")
                          promptRef.current?.focus()
                        }}
                        onSelectDone={() => promptRef.current?.focus()}
                      />
                    )}
                  </div>
                )}

                {mode === "botgroup" && selectedGroupBusy && (
                  <div
                    role="status"
                    className="inline-flex h-[22px] items-center gap-1.5 rounded-full bg-warning-soft px-2.5 text-[11px] font-medium text-warning-foreground tabular-nums"
                  >
                    <span
                      aria-hidden="true"
                      className="size-1.5 shrink-0 rounded-full bg-warning-foreground"
                    />
                    <span>
                      {selectedGroupBusyCount > 0
                        ? t(`${selectedGroupBusyCount} 位成员执勤中 · 自动排队`)
                        : t("执勤中 · 自动排队")}
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* 内层书写台 */}
            <InputGroup
              className={cn(
                "h-auto flex-col items-stretch rounded-[calc(var(--radius-2xl)-6px)] border-0 bg-[var(--surface-l2)] shadow-[var(--rc-elev-l2)] has-[[data-slot=input-group-control]:focus-visible]:shadow-[var(--rc-elev-input-focus)]",
                dragging && "ring-2 ring-primary/40"
              )}
              onDragOver={(e) => {
                e.preventDefault()
                if (!submitting) setDragging(true)
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                  setDragging(false)
                }
              }}
              onDrop={(e) => {
                e.preventDefault()
                setDragging(false)
                appendFiles(resolveDropPayload(e.dataTransfer).attachmentFiles)
              }}
            >
              <InputGroupTextarea
                ref={promptRef}
                data-i18n-ignore="true"
                translate="no"
                onPaste={(e) => {
                  const items = extractClipboardFiles(e.clipboardData)
                  if (!items.length) return
                  if (shouldPreventDefaultOnFilePaste(e.clipboardData, items)) {
                    e.preventDefault()
                  }
                  appendFiles(items)
                }}
                rows={3}
                value={prompt}
                onChange={(e) => {
                  const nextVal = e.target.value
                  onPromptChange(nextVal)
                  syncMentionState(nextVal, e.target.selectionStart ?? nextVal.length)
                }}
                onClick={(e) => {
                  const target = e.currentTarget
                  syncMentionState(target.value, target.selectionStart ?? target.value.length)
                }}
                onKeyUp={(e) => {
                  if (
                    e.key === "ArrowDown" ||
                    e.key === "ArrowUp" ||
                    e.key === "Enter" ||
                    e.key === "Escape"
                  ) {
                    return
                  }
                  const target = e.currentTarget
                  syncMentionState(target.value, target.selectionStart ?? target.value.length)
                }}
                onKeyDown={(e) => {
                  if (mode === "botgroup" && mentionQuery !== null && mentionCandidates.length > 0) {
                    if (e.key === "ArrowDown") {
                      e.preventDefault()
                      setMentionActiveIdx((i) => (i + 1) % mentionCandidates.length)
                      return
                    }
                    if (e.key === "ArrowUp") {
                      e.preventDefault()
                      setMentionActiveIdx(
                        (i) => (i - 1 + mentionCandidates.length) % mentionCandidates.length
                      )
                      return
                    }
                    if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                      e.preventDefault()
                      handleSelectMention(mentionCandidates[mentionActiveIdx]!)
                      return
                    }
                    if (e.key === "Escape") {
                      e.preventDefault()
                      setMentionQuery(null)
                      return
                    }
                  }
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault()
                    void handleFormSubmit()
                  }
                }}
                placeholder={placeholderText}
                disabled={submitting}
                className="max-h-[210px] min-h-[78px] resize-none px-[15px] pt-[13px] pb-1.5 text-sm leading-[1.56]"
              />

              <InputGroupAddon align="block-end" className="justify-between gap-2 px-2.5 pb-2.5 pt-1">
                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <Button
                          type="button"
                          size="icon-xs"
                          variant="ghost"
                          disabled={submitting}
                          onClick={() => pickerRef.current?.click()}
                          aria-label={t("添加附件")}
                          className="rounded-full text-muted-foreground hover:text-foreground"
                        />
                      }
                    >
                      <PaperclipIcon />
                    </TooltipTrigger>
                    <TooltipContent>{t("添加图片或文件（最多 20 个）")}</TooltipContent>
                  </Tooltip>

                  <UnifiedLauncherExecutorPopover
                    mode={mode}
                    onModeChange={(next) => {
                      onModeChange(next)
                      setFormError("")
                    }}
                    allowTargetModes={allowTargetModes}
                    catalog={catalog}
                    sessionType={sessionType}
                    modelSelection={modelSelection}
                    onModelSelectionChange={onModelSelectionChange}
                    bots={rankedBots}
                    selectedBot={selectedBot}
                    onSelectBot={(id) => onSelectedBotIdChange?.(id)}
                    botQuery={botQuery}
                    onBotQueryChange={setBotQuery}
                    loadingBots={loadingBots}
                    botsError={botsError}
                    onRefreshBots={onRefreshBots}
                    onOpenTaskBots={onOpenTaskBots}
                    onOpenTemplates={onOpenTemplates}
                    groups={rankedGroups}
                    selectedGroup={selectedGroup}
                    onSelectGroup={(id) => onSelectedGroupIdChange?.(id)}
                    groupQuery={groupQuery}
                    onGroupQueryChange={setGroupQuery}
                    loadingGroups={loadingGroups}
                    groupsError={groupsError}
                    onRefreshGroups={onRefreshGroups}
                    onOpenBotGroups={onOpenBotGroups}
                    disabled={submitting}
                    onSelectDone={() => promptRef.current?.focus()}
                  />

                  {mode === "botgroup" && selectedGroup && (
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      disabled={submitting}
                      onClick={handleInsertAtSign}
                      className="text-muted-foreground hover:text-foreground"
                    >
                      <AtSignIcon data-icon="inline-start" className="size-3.5" />
                      <span>{t("提及成员")}</span>
                    </Button>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {progress && (
                    <span
                      role="status"
                      className="text-xs text-muted-foreground tabular-nums"
                    >
                      {progress}
                    </span>
                  )}

                  {mode === "direct" && permissionOptions.length > 0 && (
                    <Popover open={permOpen} onOpenChange={setPermOpen}>
                      <PopoverTrigger
                        render={
                          <Button
                            type="button"
                            size="xs"
                            variant="ghost"
                            disabled={submitting}
                            aria-label={t(currentPermLabel)}
                            className="text-muted-foreground hover:text-foreground"
                          />
                        }
                      >
                        <ShieldCheckIcon data-icon="inline-start" className="size-3.5" />
                        <span className="hidden sm:inline">{t(currentPermLabel)}</span>
                      </PopoverTrigger>
                      <PopoverContent
                        side="top"
                        align="end"
                        sideOffset={10}
                        className="w-60 rounded-[var(--radius-xl)] bg-[var(--surface-l4)] p-1.5 shadow-[var(--rc-elev-l4)]"
                      >
                        <div className="flex flex-col gap-0.5">
                          {permissionOptions.map((opt) => {
                            const selected = permission === opt.value
                            return (
                              <button
                                key={opt.value}
                                type="button"
                                onClick={() => {
                                  onPermissionChange(opt.value)
                                  setPermOpen(false)
                                }}
                                className={cn(
                                  "flex flex-col gap-0.5 rounded-[calc(var(--radius-xl)-4px)] px-2.5 py-2 text-left transition-colors duration-[var(--rc-motion-micro)] motion-reduce:transition-none",
                                  selected ? "bg-accent" : "hover:bg-accent/60"
                                )}
                              >
                                <div className="flex items-center justify-between text-xs font-medium">
                                  <span>{t(opt.label)}</span>
                                  {selected && <CheckIcon className="size-3.5" />}
                                </div>
                                <span className="text-[11px] text-muted-foreground">
                                  {t(opt.desc)}
                                </span>
                              </button>
                            )
                          })}
                        </div>
                      </PopoverContent>
                    </Popover>
                  )}

                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <Button
                          type="submit"
                          size="icon-sm"
                          disabled={!canSubmit}
                          aria-label={
                            mode === "direct"
                              ? t("启动会话")
                              : mode === "taskbot"
                                ? t("发送给智能体")
                                : t("发送至协作群")
                          }
                          className="rounded-full"
                        />
                      }
                    >
                      {submitting ? <Spinner /> : <ArrowUpIcon />}
                    </TooltipTrigger>
                    {!canSubmit && mode === "taskbot" && !selectedBot && (
                      <TooltipContent>{t("请先创建或选择智能体")}</TooltipContent>
                    )}
                    {!canSubmit && mode === "botgroup" && !selectedGroup && (
                      <TooltipContent>{t("请先组建或选择协作群")}</TooltipContent>
                    )}
                  </Tooltip>
                </div>
              </InputGroupAddon>
            </InputGroup>
          </div>
        </fieldset>
      </form>
    </div>
  )
}
