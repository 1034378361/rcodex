import * as React from "react"
import {
  ArrowLeftIcon,
  ArrowUpIcon,
  AtSignIcon,
  BotIcon,
  CheckIcon,
  FolderGit2Icon,
  FolderIcon,
  FolderOpenIcon,
  MessageSquareIcon,
  PaperclipIcon,
  ShieldCheckIcon,
  SparklesIcon,
  UsersIcon,
  XIcon,
} from "lucide-react"
import {
  ModelPickerPopover,
  type ModelCatalogProvider,
  type ModelPickerValue,
} from "@/components/model-picker-popover"
import {
  extractClipboardFiles,
  PendingAttachmentsStrip,
  shouldPreventDefaultOnFilePaste,
  type PendingImagePreviewPayload,
} from "@/components/pending-attachments-strip"
import { SessionColdStartGuide } from "@/components/session-cold-start-guide"
import { TrailEmptyWatermark } from "@/components/trail-empty-scenery"
import {
  buildLauncherMentionCandidates,
  LauncherMentionPopover,
  type LauncherMentionCandidate,
} from "@/components/unified-launcher-mention-popover"
import {
  LauncherBotGroupPicker,
  LauncherTaskBotPicker,
} from "@/components/unified-launcher-target-picker"
import { Button } from "@/components/ui/button"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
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
import { WorkspaceDirectoryPicker } from "@/components/workspace-directory-picker"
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
  getTaskBotDisplayModel,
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

const MAX_RECENT_WORKSPACES = 6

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
 * 统一需求起手台（Unified Demand Launcher）：
 * 同时服务独立 `+` 发起需求视图与「会话」未选中右侧舞台；
 * 采用「互斥三态 → 专属上下文承接槽 → 渐进式工具栏」与四重零丢草稿保护。
 */
export function UnifiedDemandLauncher({
  mode,
  onModeChange,
  layoutIdPrefix,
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
  const { t, isEnglish } = useI18n()
  const recentChat = useRecentChatTarget()
  const promptRef = React.useRef<HTMLTextAreaElement | null>(null)
  const pickerRef = React.useRef<HTMLInputElement | null>(null)
  const draftRef = React.useRef<FirstTurnDraft | null>(null)
  const targetSubmitGuardRef = React.useRef(createSubmitGuard())

  const [permOpen, setPermOpen] = React.useState(false)
  const [browserOpen, setBrowserOpen] = React.useState(false)
  const [authorizing, setAuthorizing] = React.useState(false)
  const [formError, setFormError] = React.useState("")
  const [progress, setProgress] = React.useState("")
  const [dragging, setDragging] = React.useState(false)
  const [botQuery, setBotQuery] = React.useState("")
  const [groupQuery, setGroupQuery] = React.useState("")
  const [mentionQuery, setMentionQuery] = React.useState<string | null>(null)
  const [mentionActiveIdx, setMentionActiveIdx] = React.useState(0)
  const [caretPos, setCaretPos] = React.useState<number>(prompt.length)

  const submitting = Boolean(progress)
  const modeLayoutId = layoutIdPrefix ? `${layoutIdPrefix}-mode` : "unified-launcher-mode"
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
  const selectedBotModel = selectedBot ? getTaskBotDisplayModel(selectedBot) : ""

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
  const quickWorkspaces = React.useMemo(
    () => recentWorkspaces.slice(0, MAX_RECENT_WORKSPACES),
    [recentWorkspaces]
  )
  const hasAnyEnabledProvider = React.useMemo(
    () => catalog.some((p) => p.enabled),
    [catalog]
  )
  const hasEnabledProviderForType = React.useMemo(
    () => filterProvidersForSessionType(catalog, sessionType).length > 0,
    [catalog, sessionType]
  )

  const samplePrompts =
    mode === "taskbot"
      ? TASKBOT_SAMPLE_PROMPTS
      : mode === "botgroup"
        ? BOTGROUP_SAMPLE_PROMPTS
        : sessionType === "development"
          ? DEV_SAMPLE_PROMPTS
          : ASSISTANT_SAMPLE_PROMPTS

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
      <TrailEmptyWatermark />
      <div className="relative z-10 flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-4 md:px-8 md:py-6">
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

        <div className="min-h-4 flex-[2_1_0]" aria-hidden="true" />

        <form
          onSubmit={handleFormSubmit}
          aria-busy={submitting}
          noValidate
          className="mx-auto flex w-full max-w-[740px] flex-col gap-3.5"
        >
          <fieldset disabled={submitting} className="contents">
            <h2 className="mb-0.5 text-[24px] leading-[1.3] font-semibold tracking-[-0.022em] text-foreground sm:text-[26px]">
              {t("你想推进什么？")}
            </h2>

            {/* 第一级：互斥三态承接切换（独立一行确保坐标 0px 漂移） */}
            {allowTargetModes && (
              <div>
                <TrailSegmented
                  size="sm"
                  layoutId={modeLayoutId}
                  aria-label={t("需求承接方式")}
                  value={mode}
                  onValueChange={(next) => {
                    onModeChange(next)
                    setFormError("")
                    window.requestAnimationFrame(() => promptRef.current?.focus())
                  }}
                  options={[
                    {
                      value: "direct",
                      label: isEnglish ? "Direct" : "直接对话",
                      ariaLabel: isEnglish ? "Direct" : "直接对话",
                      i18nIgnore: true,
                      icon: <MessageSquareIcon className="size-3.5 shrink-0" />,
                    },
                    {
                      value: "taskbot",
                      label: isEnglish ? "Agent" : "智能体",
                      ariaLabel: isEnglish ? "Agent" : "智能体",
                      i18nIgnore: true,
                      icon: <BotIcon className="size-3.5 shrink-0" />,
                    },
                    {
                      value: "botgroup",
                      label: isEnglish ? "Group" : "协作群",
                      ariaLabel: isEnglish ? "Group" : "协作群",
                      i18nIgnore: true,
                      icon: <UsersIcon className="size-3.5 shrink-0" />,
                    },
                  ]}
                />
              </div>
            )}

            {mode === "direct" &&
              catalogLoaded &&
              !hasAnyEnabledProvider &&
              onOpenProviders && (
                <SessionColdStartGuide compact onGoProviders={onOpenProviders} />
              )}

            {/* 第二级：上下文专属承接槽（仅渲染当前模式所需控件） */}
            <div className="flex min-h-[36px] flex-wrap items-center gap-2 transition-opacity duration-[var(--rc-motion-fast)] ease-[var(--rc-ease-out)] motion-reduce:transition-none">
              {mode === "direct" && (
                <>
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
                    <div className="min-w-56 flex-1">
                      <InputGroup>
                        <InputGroupAddon align="inline-start">
                          <FolderIcon />
                        </InputGroupAddon>
                        <InputGroupInput
                          value={workspace}
                          onChange={(e) => onWorkspaceChange(e.target.value)}
                          placeholder={t("输入或选择项目工作区目录")}
                          aria-label={t("工作区目录")}
                          aria-invalid={Boolean(formError) || undefined}
                          data-i18n-ignore="true"
                          spellCheck={false}
                          autoComplete="off"
                          className="font-mono text-xs"
                        />
                        <InputGroupAddon align="inline-end" className="gap-1">
                          {workspace.trim() && (
                            <InputGroupButton
                              size="icon-xs"
                              aria-label={t("清空工作区路径")}
                              onClick={() => onWorkspaceChange("")}
                            >
                              <XIcon />
                            </InputGroupButton>
                          )}
                          <Popover
                            open={browserOpen}
                            onOpenChange={(open) => {
                              if (!authorizing) setBrowserOpen(open)
                            }}
                          >
                            <PopoverTrigger
                              render={
                                <InputGroupButton
                                  size="xs"
                                  variant="ghost"
                                  aria-label={t("浏览目录")}
                                  disabled={authorizing}
                                />
                              }
                            >
                              <FolderOpenIcon data-icon="inline-start" />
                              {t("浏览")}
                            </PopoverTrigger>
                            <PopoverContent
                              aria-label={t("浏览目录")}
                              align="end"
                              className="flex w-[min(28rem,calc(100vw-2rem))] flex-col gap-2.5 p-3"
                            >
                              {browserOpen && (
                                <WorkspaceDirectoryPicker
                                  initialPath={workspace}
                                  onAuthorizingChange={setAuthorizing}
                                  onSelect={(p) => {
                                    onWorkspaceChange(p)
                                    setBrowserOpen(false)
                                    promptRef.current?.focus()
                                  }}
                                />
                              )}
                            </PopoverContent>
                          </Popover>
                        </InputGroupAddon>
                      </InputGroup>
                    </div>
                  )}
                </>
              )}

              {mode === "taskbot" &&
                (allEnabledBots.length > 0 || loadingBots || botsError ? (
                  <LauncherTaskBotPicker
                    items={rankedBots}
                    selectedBot={selectedBot}
                    onSelect={(id) => onSelectedBotIdChange?.(id)}
                    query={botQuery}
                    onQueryChange={setBotQuery}
                    disabled={submitting}
                    loading={loadingBots}
                    error={botsError}
                    onRetry={onRefreshBots}
                    onSelectDone={() => promptRef.current?.focus()}
                  />
                ) : (
                  <div className="flex w-full flex-wrap items-center justify-between gap-2 rounded-[var(--radius-xl)] bg-[var(--surface-well)] px-3.5 py-2.5 text-xs text-muted-foreground">
                    <span>{t("还没有可用智能体，可立即创建或前往人才市场挑选。")}</span>
                    <div className="flex items-center gap-1.5">
                      {onOpenTaskBots && (
                        <Button type="button" size="xs" variant="secondary" onClick={onOpenTaskBots}>
                          {t("创建智能体")}
                        </Button>
                      )}
                      {onOpenTemplates && (
                        <Button type="button" size="xs" variant="secondary" onClick={onOpenTemplates}>
                          {t("逛人才市场")}
                        </Button>
                      )}
                    </div>
                  </div>
                ))}

              {mode === "botgroup" &&
                (allEnabledGroups.length > 0 || loadingGroups || groupsError ? (
                  <LauncherBotGroupPicker
                    items={rankedGroups}
                    selectedGroup={selectedGroup}
                    onSelect={(id) => onSelectedGroupIdChange?.(id)}
                    query={groupQuery}
                    onQueryChange={setGroupQuery}
                    disabled={submitting}
                    loading={loadingGroups}
                    error={groupsError}
                    onRetry={onRefreshGroups}
                    onSelectDone={() => promptRef.current?.focus()}
                  />
                ) : (
                  <div className="flex w-full flex-wrap items-center justify-between gap-2 rounded-[var(--radius-xl)] bg-[var(--surface-well)] px-3.5 py-2.5 text-xs text-muted-foreground">
                    <span>{t("还没有可用协作群，可先组建团队再发布协作需求。")}</span>
                    {onOpenBotGroups && (
                      <Button type="button" size="xs" variant="secondary" onClick={onOpenBotGroups}>
                        {t("组建协作群")}
                      </Button>
                    )}
                  </div>
                ))}
            </div>

            {/* 协作群忙态非阻塞排队提示条 */}
            {mode === "botgroup" && selectedGroupBusy && (
              <div
                role="status"
                className="mb-0.5 flex items-center gap-2 rounded-[var(--radius-xl)] bg-warning-soft px-3.5 py-2 text-xs font-medium text-warning-foreground"
              >
                <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-warning-foreground" />
                <span className="tabular-nums">
                  {selectedGroupBusyCount > 0
                    ? t(`当前有 ${selectedGroupBusyCount} 位成员执勤中，发送将自动排队，不打断在途任务`)
                    : t("当前群有任务执勤中，发送将自动排队，不打断在途任务")}
                </span>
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

            {/* 主输入舱（L3 Composer Card） */}
            <div className="relative">
              {mode === "botgroup" && mentionQuery !== null && mentionCandidates.length > 0 && (
                <LauncherMentionPopover
                  candidates={mentionCandidates}
                  activeIndex={mentionActiveIdx}
                  onHoverIndex={setMentionActiveIdx}
                  onSelect={handleSelectMention}
                />
              )}
              <InputGroup
                className={cn(
                  "h-auto flex-col items-stretch rounded-[var(--radius-2xl)] bg-[var(--surface-l3)] bg-[image:var(--surface-l3-bg)] shadow-[var(--rc-elev-l3)] has-[[data-slot=input-group-control]:focus-visible]:ring-1 has-[[data-slot=input-group-control]:focus-visible]:ring-[var(--brand-dot)]/35 has-[[data-slot=input-group-control]:focus-visible]:shadow-[var(--rc-elev-l3)]",
                  dragging &&
                    "bg-primary/[0.03] ring-2 ring-primary/35 dark:bg-primary/[0.08]"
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
                  rows={4}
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
                  className="max-h-64 min-h-28 resize-none px-4 pt-3.5 pb-1 text-sm"
                />
                <InputGroupAddon align="block-end" className="justify-between px-3 pb-2.5">
                  <div className="flex flex-wrap items-center gap-1">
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
                          />
                        }
                      >
                        <PaperclipIcon />
                      </TooltipTrigger>
                      <TooltipContent>{t("添加图片或文件（最多 20 个）")}</TooltipContent>
                    </Tooltip>

                    {mode === "direct" && (
                      <>
                        <ModelPickerPopover
                          catalog={catalog}
                          sessionType={sessionType}
                          disabled={submitting}
                          value={modelSelection}
                          onChange={onModelSelectionChange}
                        />
                        {permissionOptions.length > 0 && (
                          <Popover open={permOpen} onOpenChange={setPermOpen}>
                            <PopoverTrigger
                              render={
                                <Button
                                  type="button"
                                  size="xs"
                                  variant="ghost"
                                  disabled={submitting}
                                  className="text-muted-foreground hover:text-foreground"
                                />
                              }
                            >
                              <ShieldCheckIcon data-icon="inline-start" />
                              <span>{t(currentPermLabel)}</span>
                            </PopoverTrigger>
                            <PopoverContent align="start" className="w-60 p-1.5">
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
                      </>
                    )}

                    {mode === "taskbot" && selectedBotModel && (
                      <span
                        data-i18n-ignore="true"
                        className="truncate px-1.5 font-mono text-[11.5px] text-muted-foreground"
                      >
                        {selectedBotModel}
                      </span>
                    )}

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

                  <div className="flex items-center gap-2">
                    {progress && (
                      <span
                        role="status"
                        className="text-xs text-muted-foreground tabular-nums"
                      >
                        {progress}
                      </span>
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

            {formError && (
              <p role="alert" className="px-1 text-xs text-destructive">
                {formError}
              </p>
            )}

            {/* 无近期目录时引导一键切「日常助手」，无框柔和凹槽 */}
            {mode === "direct" &&
              sessionType === "development" &&
              quickWorkspaces.length === 0 &&
              !workspace.trim() && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-xl)] bg-[var(--surface-well)] px-3.5 py-2.5 text-xs text-muted-foreground">
                  <span>
                    {t("暂无近期项目目录，可点击上方「浏览」选择目录，或先用日常助手免目录对话。")}
                  </span>
                  <Button
                    type="button"
                    size="xs"
                    variant="secondary"
                    onClick={() => {
                      onSessionTypeChange("assistant")
                      promptRef.current?.focus()
                    }}
                  >
                    <MessageSquareIcon data-icon="inline-start" />
                    {t("切换为日常助手")}
                  </Button>
                </div>
              )}

            {/* 近期项目快捷选择（仅直接对话 · 研发会话显示） */}
            {mode === "direct" &&
              sessionType === "development" &&
              quickWorkspaces.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 px-0.5">
                  {quickWorkspaces.map((ws) => {
                    const name = ws.replace(/\/+$/, "").split("/").pop() || ws
                    const active =
                      workspace.trim().replace(/\/+$/, "") === ws.replace(/\/+$/, "")
                    return (
                      <Button
                        key={ws}
                        type="button"
                        size="xs"
                        variant={active ? "secondary" : "ghost"}
                        title={ws}
                        onClick={() => {
                          onWorkspaceChange(ws)
                          promptRef.current?.focus()
                        }}
                        className={cn(!active && "text-muted-foreground")}
                      >
                        <FolderIcon data-icon="inline-start" />
                        <span data-i18n-ignore="true" className="max-w-44 truncate">
                          {name}
                        </span>
                      </Button>
                    )
                  })}
                </div>
              )}

            {/* 快捷示例提示词芯片：桌面端单行齐平（3 枚短句零 2+1 锯齿），窄屏自然换行 */}
            {!prompt.trim() && files.length === 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-1 sm:flex-nowrap sm:gap-2">
                <span className="inline-flex shrink-0 items-center gap-1 text-[11.5px] text-muted-foreground">
                  <SparklesIcon className="size-3" />
                  {t("试试：")}
                </span>
                {samplePrompts.slice(0, 3).map((sample) => (
                  <button
                    key={sample}
                    type="button"
                    onClick={() => {
                      onPromptChange(t(sample))
                      promptRef.current?.focus()
                    }}
                    className="inline-flex h-7 min-w-0 cursor-pointer items-center truncate rounded-full border-0 bg-[var(--surface-l2)] px-3 text-[12px] font-medium text-muted-foreground shadow-[var(--rc-elev-l2)] transition-[color,box-shadow,transform] duration-[var(--rc-motion-micro)] ease-[var(--rc-ease-out)] hover:text-foreground hover:shadow-[var(--rc-elev-l2-hover)] active:scale-[0.975] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
                  >
                    <span className="truncate">{t(sample)}</span>
                  </button>
                ))}
              </div>
            )}
          </fieldset>
        </form>

        <div className="min-h-6 flex-[3_1_0]" aria-hidden="true" />
      </div>
    </div>
  )
}
