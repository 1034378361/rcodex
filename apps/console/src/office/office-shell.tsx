import { officeJump } from "@/components/needs-entry"
import { GlobalNeedsInputDrawer } from "@/components/global-needs-input"
import * as React from "react"
import { useBuiltinCapabilityEnabled } from "@/components/plugins/builtin-tool-slots"
import { RcLogoAvatar } from "@/components/rc-logo-avatar"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { toast } from "@/components/ui/toast"
import { useAccountProfile } from "@/lib/account-profile-state"
import { consoleRealtime } from "@/lib/console-realtime"
import { gatewayApi, type TaskBot } from "@/lib/gateway-api"
import { useModelCatalogState } from "@/lib/provider-catalog-store"
import { useConsoleSound } from "@/lib/sound"
import { cn } from "@/lib/utils"
import { type HomeAssigneeTarget } from "@/office/components/office-home-starter"
import { OfficeHomeView } from "@/office/components/office-home-view"
import { OfficeShellHeader } from "@/office/components/office-shell-header"
import { OfficeSidebarLedger } from "@/office/components/office-sidebar-ledger"
import { executeOfficeStartTask } from "@/office/components/office-start-task"
import { useOfficeTasksLedger } from "@/office/components/use-office-tasks-ledger"
import {
  readOfficeLeftRailPreference,
  resolveOfficeSidebarCollapsed,
  writeOfficeLeftRailPreference,
} from "@/office/lib/office-layout-state"
import { fetchOfficeLocalFolders } from "@/office/local-folders/office-local-folders-api"
import {
  createOfficeBotGroup,
  fetchOfficeMonthlyUsage,
  type OfficeMonthlyUsage,
} from "@/office/office-api"
import { useOfficeAttachments } from "@/office/office-attachments"
import {
  buildOfficeGroupMemberPayloads,
  extractActiveMentionQuery,
} from "@/office/office-group-helpers"
import type {
  OfficeBriefingQuote,
  OfficeDeliverableHandoffPayload,
  OfficeLocalFileRef,
} from "@/office/office-handoff-types"
import { OfficeL3ApprovalCard } from "@/office/office-l3-approval-card"
import { removeMentionToken } from "@/office/office-mention-helpers"
import { hasEnabledOfficeModels } from "@/office/office-model-store"
import { saveLastOfficeBotId } from "@/office/office-quick-hire"
import {
  fetchOfficeDeliverables,
  type OfficeDeliverableItem,
} from "@/office/office-sprint2-api"
import { useOfficePromptLibrary } from "@/office/prompt-templates/use-office-prompt-library"
import {
  attachMentionedDeliverable,
  useOfficeDeliverableMention,
} from "@/office/use-office-deliverable-mention"
import { CreateOfficeGroupDialog } from "@/office/views/office-group-dialogs"
import type { OfficeSettingsSection } from "@/office/views/office-settings-view"
import {
  OfficeAudioSyncBar,
  type OfficeAudioBriefPayload,
} from "@/office/voice/office-audio-sync-bar"
import { type OfficeView } from "@/shells/shell-router"

const LazyLocalFolderDialog = React.lazy(() =>
  import("@/office/local-folders/office-local-folder-dialog").then((m) => ({
    default: m.OfficeLocalFolderDialog,
  }))
)

const OfficeTaskView = React.lazy(() => import("@/office/views/office-task-view").then((m) => ({ default: m.OfficeTaskView })))
const OfficeGroupsView = React.lazy(() => import("@/office/views/office-groups-view").then((m) => ({ default: m.OfficeGroupsView })))
const OfficeTeamView = React.lazy(() => import("@/office/views/office-team-view").then((m) => ({ default: m.OfficeTeamView })))
const OfficeAssetsView = React.lazy(() => import("@/office/views/office-assets-view").then((m) => ({ default: m.OfficeAssetsView })))
const OfficeBriefingsView = React.lazy(() => import("@/office/views/office-briefings-view").then((m) => ({ default: m.OfficeBriefingsView })))
const OfficeSettingsView = React.lazy(() => import("@/office/views/office-settings-view").then((m) => ({ default: m.OfficeSettingsView })))
const OfficePromptLibraryModal = React.lazy(() => import("@/office/prompt-templates/office-prompt-library-modal").then((m) => ({ default: m.OfficePromptLibraryModal })))

function formatTodayDateLabel(): string {
  const now = new Date()
  const weekNames = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"]
  return `${now.getMonth() + 1}月${now.getDate()}日 · ${weekNames[now.getDay()]}`
}

export interface OfficeShellProps {
  activeView: OfficeView
  onSelectView: (view: OfficeView) => void
  onSwitchToDev: () => void
  gatewayVersion?: string
  onLogout?: () => void
  modelConfigured?: boolean
  libreOfficeAvailable?: boolean
  pendingApprovalsCount?: number
  displayDateLabel?: string
}

/**
 * `/office` 独立办公壳（PRD-34 Phase 1 · 现代案头工作台）：
 * - 唯一 248px/60px 单左侧栏（员工群 + 数字员工一等公民常驻直切，彻底消灭双层左栏）；
 * - 工作台与新任务合一，零下拉派活带 + 0 员工惰性自举办公总助；
 * - 对话与员工群自带单层 48px 轻顶栏，零双顶栏套娃。
 */
export function OfficeShell({
  activeView,
  onSelectView,
  onSwitchToDev,
  gatewayVersion,
  onLogout,
  modelConfigured = true,
  libreOfficeAvailable = true,
  pendingApprovalsCount = 0,
  displayDateLabel,
}: OfficeShellProps) {
  const { displayName: accountDisplayName } = useAccountProfile()
  const { enabled: soundEnabled, toggle: toggleSound } = useConsoleSound()
  const templatesPluginEnabled = useBuiltinCapabilityEnabled("builtin.office-templates", "office")
  const voicePluginEnabled = useBuiltinCapabilityEnabled("builtin.office-voice", "office")
  const ledger = useOfficeTasksLedger()

  const [userCollapsed, setUserCollapsed] = React.useState(() => !readOfficeLeftRailPreference())
  const [viewportWidth, setViewportWidth] = React.useState(() =>
    typeof window !== "undefined" ? window.innerWidth : 1440
  )
  const [childPreviewOpen, setChildPreviewOpen] = React.useState(false)
  const [mobileNavOpen, setMobileNavOpen] = React.useState(false)
  const [settingsInitialSection, setSettingsInitialSection] =
    React.useState<OfficeSettingsSection>("model")

  const [selectedGroupId, setSelectedGroupId] = React.useState<string | undefined>(undefined)
  const [selectedChatBotId, setSelectedChatBotId] = React.useState("")
  const [activeTaskSessionId, setActiveTaskSessionId] = React.useState("")
  const [homeAssignee, setHomeAssignee] = React.useState<HomeAssigneeTarget | null>(null)
  const [homeBots, setHomeBots] = React.useState<TaskBot[]>([])

  const [teamInitialTab, setTeamInitialTab] = React.useState<"mine" | "market">("mine")
  const [pendingTeamBotId, setPendingTeamBotId] = React.useState<string | undefined>(undefined)
  const [pendingTeamHandoff, setPendingTeamHandoff] = React.useState<{
    files?: File[]
    localFileRefs?: OfficeLocalFileRef[]
    quote?: OfficeBriefingQuote | null
  } | null>(null)
  const [pendingWorkspaceHandoff, setPendingWorkspaceHandoff] = React.useState<{
    files?: File[]
    localFileRefs?: OfficeLocalFileRef[]
    quote?: OfficeBriefingQuote | null
  } | null>(null)
  const [pendingGroupHandoff, setPendingGroupHandoff] = React.useState<{
    files?: File[]
    localFileRefs?: OfficeLocalFileRef[]
    quote?: OfficeBriefingQuote | null
  } | null>(null)

  const [audioBrief, setAudioBrief] = React.useState<OfficeAudioBriefPayload | null>(null)
  const [promptDraft, setPromptDraft] = React.useState("")
  const [homeCursorPos, setHomeCursorPos] = React.useState(0)
  const [homeMentionForced, setHomeMentionForced] = React.useState(false)
  const [homeMentionDismissedDraft, setHomeMentionDismissedDraft] = React.useState<string | null>(null)
  const [homeMentionActiveIdx, setHomeMentionActiveIdx] = React.useState(0)
  const [homePlanMode, setHomePlanMode] = React.useState(false)
  const [homeLocalFolder, setHomeLocalFolder] = React.useState<{
    folderId?: string
    alias?: string
    status: "available" | "unavailable" | "unbound"
  }>({ status: "unbound" })
  const [startingTask, setStartingTask] = React.useState(false)
  const [recentDeliverables, setRecentDeliverables] = React.useState<OfficeDeliverableItem[]>([])
  const [approvalsDrawerOpen, setApprovalsDrawerOpen] = React.useState(false)
  const [budgetInfo, setBudgetInfo] = React.useState<OfficeMonthlyUsage | null>(null)

  const [createGroupOpen, setCreateGroupOpen] = React.useState(false)
  const [creatingGroup, setCreatingGroup] = React.useState(false)
  const [folderDialogOpen, setFolderDialogOpen] = React.useState(false)
  const [folderMeta, setFolderMeta] = React.useState({ maxFolders: 24, currentCount: 0 })

  const homeAttachments = useOfficeAttachments(10)
  const homeInputRef = React.useRef<HTMLTextAreaElement | null>(null)
  const homeMentionTriggerRef = React.useRef<HTMLButtonElement | null>(null)
  const homeMentionQueryObj = extractActiveMentionQuery(promptDraft, homeCursorPos)
  const homeMentionOpen =
    homeMentionForced ||
    (Boolean(homeMentionQueryObj) && homeMentionDismissedDraft !== promptDraft)
  const homeMention = useOfficeDeliverableMention({
    enabled: activeView === "home" && homeMentionOpen,
    query: homeMentionQueryObj?.query ?? "",
    pageSize: 12,
  })

  const dateLabel = displayDateLabel || formatTodayDateLabel()
  const catalogState = useModelCatalogState()
  const effectiveModelConfigured = catalogState.loaded
    ? hasEnabledOfficeModels(catalogState.catalog)
    : modelConfigured

  const isChatStage = activeView === "workspace" || activeView === "groups"
  const effectiveSidebarCollapsed = resolveOfficeSidebarCollapsed({
    viewportWidth,
    userCollapsed,
    previewVisible: isChatStage && childPreviewOpen,
  })

  React.useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth)
    window.addEventListener("resize", onResize)
    return () => window.removeEventListener("resize", onResize)
  }, [])

  React.useEffect(() => {
    if (!isChatStage) setChildPreviewOpen(false)
  }, [isChatStage])

  // 全局 Cmd/Ctrl+N 快捷新建任务
  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "n" && !e.shiftKey && !e.altKey) {
        const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase()
        if (tag === "input" || tag === "textarea") return
        e.preventDefault()
        setMobileNavOpen(false)
        onSelectView("home")
        window.requestAnimationFrame(() => homeInputRef.current?.focus())
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [onSelectView])

  React.useEffect(() => {
    setHomeMentionActiveIdx(0)
  }, [homeMentionQueryObj?.query, homeMentionOpen])

  React.useEffect(() => {
    if (homeAssignee || (ledger.employees.length === 0 && ledger.groups.length === 0)) return
    if (ledger.employees.length > 0) {
      const first = ledger.employees[0]!
      setHomeAssignee({ kind: "employee", botId: first.botId, name: first.name })
    }
  }, [homeAssignee, ledger.employees, ledger.groups])

  React.useEffect(() => {
    if (activeView !== "home") return
    let alive = true
    const loadRecent = () => {
      void fetchOfficeDeliverables({ page: 1, pageSize: 4 }).then((page) => {
        if (alive) setRecentDeliverables(page?.items ?? [])
      })
    }
    loadRecent()
    void fetchOfficeMonthlyUsage().then((usage) => {
      if (alive) setBudgetInfo(usage)
    })
    void gatewayApi
      .listTaskBots()
      .then((res) => {
        if (alive) setHomeBots((res.bots ?? []).filter((b) => b.enabled !== false))
      })
      .catch(() => {})
    const unsub = consoleRealtime.subscribe((msg) => {
      if (msg.type === "console-sessions-update" || msg.type === "botgroup-update") {
        loadRecent()
      }
    })
    return () => {
      alive = false
      unsub()
    }
  }, [activeView])

  React.useEffect(() => {
    if (!createGroupOpen || homeBots.length > 0) return
    void gatewayApi
      .listTaskBots()
      .then((res) => setHomeBots((res.bots ?? []).filter((b) => b.enabled !== false)))
      .catch(() => {})
  }, [createGroupOpen, homeBots.length])

  const openAddLocalFolder = React.useCallback(() => {
    void fetchOfficeLocalFolders()
      .then((res) => setFolderMeta({ maxFolders: res.maxFolders, currentCount: res.folders.length }))
      .catch(() => {})
    setFolderDialogOpen(true)
  }, [])

  const navigate = React.useCallback(
    (view: OfficeView, section?: OfficeSettingsSection) => {
      if (section) setSettingsInitialSection(section)
      setMobileNavOpen(false)
      onSelectView(view)
    },
    [onSelectView]
  )

  const handleToggleCollapse = () => {
    setUserCollapsed((prev) => {
      const next = !prev
      writeOfficeLeftRailPreference(!next)
      return next
    })
  }

  const handleOfficeHandoff = React.useCallback(
    (payload: OfficeDeliverableHandoffPayload) => {
      const bundle = {
        files: payload.files,
        localFileRefs: payload.localFileRefs,
        quote: payload.quote ?? null,
      }
      if (payload.target.kind === "botgroup") {
        setSelectedGroupId(payload.target.groupId)
        setPendingGroupHandoff(bundle)
        setMobileNavOpen(false)
        onSelectView("groups")
        return
      }
      if (payload.target.kind === "taskbot") {
        setSelectedChatBotId(payload.target.botId)
        saveLastOfficeBotId(payload.target.botId)
      } else if (payload.target.kind === "workspace") {
        setPendingTeamHandoff(bundle)
      }
      setPendingWorkspaceHandoff(bundle)
      setMobileNavOpen(false)
      onSelectView("workspace")
    },
    [onSelectView]
  )

  const promptLib = useOfficePromptLibrary({
    activeView,
    promptDraft,
    setPromptDraft,
    homeEnabledBots: homeBots,
    navigate,
    homeInputRef,
  })

  const handleSelectHomeDeliverable = React.useCallback(
    (item: OfficeDeliverableItem) => {
      if (homeMentionQueryObj) {
        const { nextText, nextCursor } = removeMentionToken(promptDraft, homeCursorPos)
        setPromptDraft(nextText)
        setHomeCursorPos(nextCursor)
      }
      setHomeMentionForced(false)
      window.requestAnimationFrame(() => homeInputRef.current?.focus())
      void attachMentionedDeliverable({
        item,
        attachedArtifactIds: homeAttachments.attachedArtifactIds,
        currentCount: homeAttachments.items.length,
        maxCount: 10,
        addLoadingItem: homeAttachments.addLoadingItem,
        removeLoadingItem: homeAttachments.removeLoadingItem,
        onFileReady: (file, artifactId) => homeAttachments.addFiles([file], artifactId),
      })
    },
    [homeAttachments, homeCursorPos, homeMentionQueryObj, promptDraft]
  )

  const handleApplyStarter = (payload: {
    prompt: string
    target?: HomeAssigneeTarget
    append?: boolean
  }) => {
    const nextDraft =
      payload.append && promptDraft.trim()
        ? `${promptDraft.trim()}\n${payload.prompt}`
        : payload.prompt
    setPromptDraft(nextDraft)
    if (payload.target) setHomeAssignee(payload.target)
    window.requestAnimationFrame(() => {
      const el = homeInputRef.current
      if (!el) return
      el.focus()
      const start = nextDraft.indexOf("[")
      const end = start >= 0 ? nextDraft.indexOf("]", start) : -1
      if (start >= 0 && end > start) {
        el.setSelectionRange(start, end + 1)
      }
    })
  }

  const handleCreateGroupSubmit = async (payload: {
    name: string
    goal: string
    memberBotIds: string[]
  }) => {
    if (creatingGroup) return
    setCreatingGroup(true)
    try {
      const members = buildOfficeGroupMemberPayloads(payload.memberBotIds, homeBots)
      const created = await createOfficeBotGroup({
        name: payload.name,
        description: payload.goal,
        members,
      })
      if (!created) throw new Error("创建失败")
      setCreateGroupOpen(false)
      setSelectedGroupId(created.id)
      void ledger.refresh()
      navigate("groups")
    } catch {
      toast.add({ title: "创建员工群失败，请稍后重试", type: "error" })
    } finally {
      setCreatingGroup(false)
    }
  }

  const handleStartTask = async (overrideText?: string) => {
    if (startingTask) return
    setStartingTask(true)
    try {
      await executeOfficeStartTask({
        overrideText,
        promptDraft,
        homeAssignee,
        homePlanMode,
        homeLocalFolderId: homeLocalFolder.folderId,
        attachments: homeAttachments,
        onClearDraft: () => {
          setPromptDraft("")
          promptLib.clearLastAutoPrompt()
          setHomeCursorPos(0)
          setHomeMentionForced(false)
          setHomePlanMode(false)
          setHomeLocalFolder({ status: "unbound" })
          homeAttachments.clearAll()
        },
        onSelectGroup: setSelectedGroupId,
        onSelectBot: setSelectedChatBotId,
        onNavigate: navigate,
        onRefreshLedger: () => void ledger.refresh(),
      })
    } finally {
      setStartingTask(false)
    }
  }

  const sidebarProps = {
    activeView,
    activeBotId: selectedChatBotId,
    activeGroupId: selectedGroupId,
    groups: ledger.groups,
    employees: ledger.employees,
    accountDisplayName,
    soundEnabled,
    onToggleSound: toggleSound,
    onToggleCollapse: handleToggleCollapse,
    onNewTask: () => {
      setMobileNavOpen(false)
      onSelectView("home")
      window.requestAnimationFrame(() => homeInputRef.current?.focus())
    },
    onSelectGroup: (groupId: string) => {
      setSelectedGroupId(groupId)
      navigate("groups")
    },
    onSelectEmployee: (botId: string) => {
      setSelectedChatBotId(botId)
      saveLastOfficeBotId(botId)
      navigate("workspace")
    },
    onQuickTaskForEmployee: (botId: string) => {
      const emp = ledger.employees.find((e) => e.botId === botId)
      setHomeAssignee({ kind: "employee", botId, name: emp?.name || "数字员工" })
      navigate("home")
      window.requestAnimationFrame(() => homeInputRef.current?.focus())
    },
    onCreateGroup: () => {
      setMobileNavOpen(false)
      setCreateGroupOpen(true)
    },
    onHireEmployee: () => {
      setTeamInitialTab("market")
      navigate("team")
    },
    onNavigateShelf: (
      view: Exclude<OfficeView, "home" | "workspace" | "groups">,
      section?: "account" | "appearance"
    ) => navigate(view, section),
  }

  const homePlaceholder = homeAssignee?.kind === "group"
    ? `在「${homeAssignee.name}」发消息，输入 @ 点名专家…`
    : homePlanMode
      ? "描述目标，先列执行步骤与大纲，确认后再动手…"
      : `交代给「${homeAssignee?.name || "办公总助"}」，输入 @ 可引用文件…`

  return (
    <GlobalNeedsInputDrawer office={item=>{
      setMobileNavOpen(false)
      return officeJump(item, id => { setSelectedGroupId(id); navigate("groups") },
        id => { setSelectedChatBotId(id); navigate("workspace") },
        () => setApprovalsDrawerOpen(true), onSwitchToDev)
    }}>
    <div className="office-shell-root flex h-full min-h-0 w-full overflow-hidden bg-[var(--office-bg)] text-[var(--office-fg)]">
      <OfficeSidebarLedger {...sidebarProps} collapsed={effectiveSidebarCollapsed} />
      {/* 主舞台（L1 通栏画布，无外包套娃盒） */}
      <div className="office-atelier-canvas relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {!isChatStage && (
          <OfficeShellHeader
            activeView={activeView}
            dateLabel={dateLabel}
            pendingApprovalsCount={pendingApprovalsCount}
            gatewayVersion={gatewayVersion}
            onOpenMobileNav={() => setMobileNavOpen(true)}
            onOpenApprovals={() => setApprovalsDrawerOpen(true)}
          />
        )}

        <main
          className={cn(
            "relative min-h-0 flex-1 overflow-x-clip",
            activeView === "team" || isChatStage
              ? "flex flex-col overflow-hidden p-0"
              : "overflow-y-auto px-3 pt-4 pb-16 sm:px-7 sm:pt-5"
          )}
        >
          {activeView === "home" && (
            <OfficeHomeView
              budgetInfo={budgetInfo}
              modelConfigured={effectiveModelConfigured}
              employees={ledger.employees}
              groups={ledger.groups}
              homeAssignee={homeAssignee}
              onSelectAssignee={setHomeAssignee}
              onCreateGroup={() => setCreateGroupOpen(true)}
              promptDraft={promptDraft}
              onDraftChange={(val, pos) => {
                setPromptDraft(val)
                setHomeCursorPos(pos)
              }}
              onCursorChange={setHomeCursorPos}
              onStartTask={(override) => void handleStartTask(override)}
              inputRef={homeInputRef}
              mentionTriggerRef={homeMentionTriggerRef}
              placeholder={homePlaceholder}
              startingTask={startingTask}
              attachments={homeAttachments}
              mentionOpen={homeMentionOpen}
              mentionItems={homeMention.items}
              mentionLoading={homeMention.loading}
              mentionActiveIdx={homeMentionActiveIdx}
              onMentionHoverIdx={setHomeMentionActiveIdx}
              onMentionSelect={handleSelectHomeDeliverable}
              onMentionToggle={() => {
                if (homeMentionOpen) {
                  setHomeMentionForced(false)
                  if (homeMentionQueryObj) setHomeMentionDismissedDraft(promptDraft)
                } else {
                  setHomeMentionDismissedDraft(null)
                  setHomeMentionForced(true)
                }
              }}
              onMentionClose={() => {
                setHomeMentionForced(false)
                if (homeMentionQueryObj) setHomeMentionDismissedDraft(promptDraft)
              }}
              planMode={homePlanMode}
              onPlanModeChange={setHomePlanMode}
              localFolder={homeLocalFolder}
              onSelectLocalFolder={(folderId, folder) =>
                setHomeLocalFolder(
                  folderId
                    ? {
                        folderId,
                        alias: folder?.alias,
                        status: folder?.status ?? "available",
                      }
                    : { status: "unbound" }
                )
              }
              onRequestAddLocalFolder={openAddLocalFolder}
              voicePluginEnabled={voicePluginEnabled}
              templatesPluginEnabled={templatesPluginEnabled}
              onOpenPrompts={(id) => promptLib.openLibrary(id)}
              onApplyStarter={handleApplyStarter}
              recentDeliverables={recentDeliverables}
              onOpenRecentDeliverable={(item) => {
                if (item.sourceSessionId?.startsWith("taskbot:")) {
                  setSelectedChatBotId(item.sourceSessionId.slice("taskbot:".length))
                  navigate("workspace")
                } else if (item.sourceGroupId) {
                  setSelectedGroupId(item.sourceGroupId)
                  navigate("groups")
                } else {
                  navigate("assets")
                }
              }}
              onOpenAssets={() => navigate("assets")}
              onOpenModelSettings={() => navigate("settings", "model")}
              onOpenUsageSettings={() => navigate("settings", "usage")}
            />
          )}

          {activeView !== "home" && (
            <React.Suspense
              fallback={
                <div className="flex flex-1 items-center justify-center py-16 text-xs text-[var(--office-fg-muted)]">
                  正在加载页面…
                </div>
              }
            >
              {activeView === "workspace" && (
                <OfficeTaskView
                  initialBotId={selectedChatBotId || undefined}
                  initialSessionId={activeTaskSessionId || undefined}
                  pendingQuote={pendingWorkspaceHandoff?.quote}
                  pendingFiles={pendingWorkspaceHandoff?.files}
                  pendingLocalFileRefs={pendingWorkspaceHandoff?.localFileRefs}
                  onConsumePendingHandoff={() => setPendingWorkspaceHandoff(null)}
                  onBotChange={setSelectedChatBotId}
                  onSessionChange={setActiveTaskSessionId}
                  onOpenTeam={(botId) => {
                    setTeamInitialTab("mine")
                    if (botId) setPendingTeamBotId(botId)
                    navigate("team")
                  }}
                  onOpenMarket={() => {
                    setTeamInitialTab("market")
                    navigate("team")
                  }}
                  modelConfigured={effectiveModelConfigured}
                  libreOfficeAvailable={libreOfficeAvailable}
                  onOpenModelSettings={() => navigate("settings", "model")}
                  onOpenAssets={() => navigate("assets")}
                  onOpenChannelSettings={() => navigate("settings", "channels")}
                  onHandoff={handleOfficeHandoff}
                  onPlayBriefing={(payload) => setAudioBrief({ ...payload, autoStart: true })}
                  pendingPromptInjection={promptLib.pendingInjection}
                  onConsumePromptInjection={promptLib.consumeInjection}
                  onDraftChange={promptLib.reportWorkspaceDraft}
                  onOpenPrompts={() => promptLib.openLibrary(undefined)}
                  onPreviewOpenChange={setChildPreviewOpen}
                  onOpenMobileNav={() => setMobileNavOpen(true)}
                  onLedgerDirty={() => void ledger.refresh()}
                  ledgerEmployees={ledger.employees}
                />
              )}

              {activeView === "groups" && (
                <OfficeGroupsView
                  initialGroupId={selectedGroupId}
                  pendingQuote={pendingGroupHandoff?.quote}
                  pendingFiles={pendingGroupHandoff?.files}
                  pendingLocalFileRefs={pendingGroupHandoff?.localFileRefs}
                  onConsumePendingHandoff={() => setPendingGroupHandoff(null)}
                  pendingPromptInjection={promptLib.pendingInjection}
                  onConsumePromptInjection={promptLib.consumeInjection}
                  onDraftChange={promptLib.reportGroupDraft}
                  onOpenPrompts={() => promptLib.openLibrary(undefined)}
                  onHandoff={handleOfficeHandoff}
                  onOpenChannelSettings={() => navigate("settings", "channels")}
                  onOpenModelSettings={() => navigate("settings", "model")}
                  onPlayBriefing={(payload) => setAudioBrief({ ...payload, autoStart: true })}
                  onPreviewOpenChange={setChildPreviewOpen}
                  onOpenMobileNav={() => setMobileNavOpen(true)}
                  onRequestCreateGroup={() => setCreateGroupOpen(true)}
                  onLedgerDirty={() => void ledger.refresh()}
                  ledgerGroups={ledger.groups}
                />
              )}

              {activeView === "team" && (
                <OfficeTeamView
                  initialTab={teamInitialTab}
                  initialBotId={pendingTeamBotId}
                  initialFiles={pendingTeamHandoff?.files}
                  initialQuote={pendingTeamHandoff?.quote}
                  onConsumeInitialBotId={() => {
                    setPendingTeamBotId(undefined)
                    setPendingTeamHandoff(null)
                  }}
                  onOpenEmployeeChat={(botId) => {
                    setSelectedChatBotId(botId)
                    saveLastOfficeBotId(botId)
                    navigate("workspace")
                  }}
                  onOpenGroup={(groupId) => {
                    setSelectedGroupId(groupId)
                    navigate("groups")
                  }}
                  onOpenSettings={(section) => navigate("settings", section)}
                  onHandoff={handleOfficeHandoff}
                />
              )}

              {activeView === "assets" && (
                <OfficeAssetsView
                  onOpenWorkspace={() => navigate("workspace")}
                  onOpenPrompts={() => promptLib.openLibrary(undefined)}
                  onHandoff={handleOfficeHandoff}
                  onOpenChannelSettings={() => navigate("settings", "channels")}
                />
              )}

              {activeView === "briefings" && (
                <OfficeBriefingsView
                  pendingApprovalsCount={pendingApprovalsCount}
                  onOpenApprovals={() => navigate("workspace")}
                  dateLabel={dateLabel}
                  onPlayBriefing={(payload) => setAudioBrief({ ...payload, autoStart: true })}
                  onOpenTeamMarket={() => navigate("team")}
                  onOpenGroups={() => navigate("groups")}
                  onOpenAssets={() => navigate("assets")}
                  onOpenChannelSettings={() => navigate("settings", "channels")}
                  onHandoffFollowUp={handleOfficeHandoff}
                />
              )}

              {activeView === "settings" && (
                <OfficeSettingsView
                  initialSection={settingsInitialSection}
                  onSwitchToDev={onSwitchToDev}
                  onLogout={onLogout}
                  onOpenLocalFolders={() => navigate("assets")}
                />
              )}
            </React.Suspense>
          )}
        </main>
      </div>

      {/* 窄屏抽屉菜单（复用同一套直切台账） */}
      <Sheet open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
        <SheetContent
          side="left"
          className="w-[272px] bg-[var(--office-sidebar)] p-2.5 text-[var(--office-fg)]"
        >
          <SheetHeader className="border-b border-[var(--office-hairline)] pb-2.5 text-left">
            <SheetTitle className="flex items-center gap-2 text-sm">
              <RcLogoAvatar size="sm" title="rCodex 办公" />
              <span>rCodex 办公</span>
            </SheetTitle>
            <SheetDescription className="sr-only">办公任务与员工列表</SheetDescription>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-hidden">
            <OfficeSidebarLedger {...sidebarProps} collapsed={false} isMobileDrawer />
          </div>
        </SheetContent>
      </Sheet>

      <CreateOfficeGroupDialog
        open={createGroupOpen}
        onOpenChange={setCreateGroupOpen}
        availableBots={homeBots}
        submitting={creatingGroup}
        onCreate={(p) => void handleCreateGroupSubmit(p)}
      />

      <React.Suspense fallback={null}>
        {folderDialogOpen && (
          <LazyLocalFolderDialog
            open={folderDialogOpen}
            onOpenChange={setFolderDialogOpen}
            maxFolders={folderMeta.maxFolders}
            currentCount={folderMeta.currentCount}
            onBound={(f) => {
              setHomeLocalFolder({ folderId: f.folderId, alias: f.alias, status: f.status })
              setFolderDialogOpen(false)
            }}
          />
        )}
      </React.Suspense>

      {voicePluginEnabled && (
        <OfficeAudioSyncBar payload={audioBrief} onClose={() => setAudioBrief(null)} />
      )}

      {templatesPluginEnabled && promptLib.libraryOpen && (
        <React.Suspense fallback={null}>
          <OfficePromptLibraryModal
            open={promptLib.libraryOpen}
            initialTemplateId={promptLib.initialTemplateId}
            hasExistingDraft={promptLib.hasExistingDraft}
            onOpenChange={promptLib.setLibraryOpen}
            onInsertPrompt={promptLib.handleInsertPrompt}
          />
        </React.Suspense>
      )}

      <Sheet open={approvalsDrawerOpen} onOpenChange={setApprovalsDrawerOpen}>
        <SheetContent
          side="right"
          className="w-full bg-[var(--office-bg)] p-4 text-[var(--office-fg)] sm:max-w-[460px]"
        >
          <SheetHeader className="border-b border-[var(--office-hairline)] pb-3">
            <SheetTitle>待确认事项</SheetTitle>
            <SheetDescription>涉及外部发送或重要变更的操作需由您亲自确认</SheetDescription>
          </SheetHeader>
          <div className="mt-4 flex flex-1 flex-col gap-3 overflow-y-auto">
            <OfficeL3ApprovalCard />
          </div>
        </SheetContent>
      </Sheet>
    </div></GlobalNeedsInputDrawer>
  )
}
