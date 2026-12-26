import * as React from "react"
import {
  ArrowRightIcon,
  AtSignIcon,
  ClockIcon,
  CoinsIcon,
  FolderOpenIcon,
  LayoutGridIcon,
  MenuIcon,
  MessageSquareIcon,
  MessagesSquareIcon,
  PanelLeftIcon,
  SettingsIcon,
  SlidersHorizontalIcon,
  UsersIcon,
} from "lucide-react"
import { AccountUserAvatar } from "@/components/account-user-avatar"
import { useBuiltinCapabilityEnabled } from "@/components/plugins/builtin-tool-slots"
import { PreferencesPopover } from "@/components/preferences-popover"
import { QuotaPopover } from "@/components/quota-popover"
import { RcLogoAvatar } from "@/components/rc-logo-avatar"
import { StatusPopover } from "@/components/status-popover"
import { useAccountProfile } from "@/lib/account-profile-state"
import { useConsoleSound } from "@/lib/sound"
import { OfficeHomePromptRow } from "@/office/prompt-templates/office-home-prompt-row"
import { useOfficePromptLibrary } from "@/office/prompt-templates/use-office-prompt-library"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { toast } from "@/components/ui/toast"
import { consoleRealtime } from "@/lib/console-realtime"
import { gatewayApi, type TaskBot } from "@/lib/gateway-api"
import { useModelCatalogState } from "@/lib/provider-catalog-store"
import { fetchOfficeMonthlyUsage, type OfficeMonthlyUsage } from "@/office/office-api"
import { OfficeBotPicker } from "@/office/office-bot-picker"
import { saveLastOfficeBotId } from "@/office/office-quick-hire"
import { OfficeHomeColdStartBar } from "@/office/views/office-employee-cold-start"
import {
  formatOfficeTimeGroup,
  shouldShowDeliverableOwner,
  type OfficeBriefingQuote,
  type OfficeDeliverableHandoffPayload,
  type OfficeLocalFileRef,
} from "@/office/office-handoff-types"
import {
  LocalAttachBatchError,
  resolvePendingAttachmentsForSend,
} from "@/office/local-folders/office-local-folders-api"
import { OfficeL3ApprovalCard } from "@/office/office-l3-approval-card"
import {
  fileToBase64,
  isIngestableOfficeFile,
  OfficeAttachButton,
  OfficeAttachmentTray,
  useOfficeAttachments,
} from "@/office/office-attachments"
import { OfficeDeliverableMentionPanel } from "@/office/office-deliverable-mention-panel"
import { OfficeEmptyState } from "@/office/office-empty-state"
import { extractActiveMentionQuery } from "@/office/office-group-helpers"
import { removeMentionToken } from "@/office/office-mention-helpers"
import { OfficePlanModeToggle } from "@/office/office-plan-widgets"
import {
  attachMentionedDeliverable,
  invalidateOfficeMentionCache,
  useOfficeDeliverableMention,
} from "@/office/use-office-deliverable-mention"
import {
  AtelierAstrolabeWatermark,
  DocThumbSvg,
  type OfficeDocThumbType,
} from "@/office/office-artwork"
import {
  hasEnabledOfficeModels,
} from "@/office/office-model-store"
import {
  fetchOfficeDeliverables,
  ingestOfficeDeliverable,
  type OfficeDeliverableItem,
} from "@/office/office-sprint2-api"
import type { OfficeSettingsSection } from "@/office/views/office-settings-view"
import {
  OfficeAudioSyncBar,
  type OfficeAudioBriefPayload,
} from "@/office/voice/office-audio-sync-bar"
import { OfficeVoiceTrigger } from "@/office/voice/office-voice-trigger"
import { type OfficeView } from "@/shells/shell-router"
import { cn } from "@/lib/utils"

// 6 个一级子视图与提示词库按需懒加载，显著压低办公工作台首屏主包体积
const OfficeTaskView = React.lazy(() =>
  import("@/office/views/office-task-view").then((m) => ({ default: m.OfficeTaskView }))
)
const OfficeGroupsView = React.lazy(() =>
  import("@/office/views/office-groups-view").then((m) => ({ default: m.OfficeGroupsView }))
)
const OfficeTeamView = React.lazy(() =>
  import("@/office/views/office-team-view").then((m) => ({ default: m.OfficeTeamView }))
)
const OfficeAssetsView = React.lazy(() =>
  import("@/office/views/office-assets-view").then((m) => ({ default: m.OfficeAssetsView }))
)
const OfficeBriefingsView = React.lazy(() =>
  import("@/office/views/office-briefings-view").then((m) => ({ default: m.OfficeBriefingsView }))
)
const OfficeSettingsView = React.lazy(() =>
  import("@/office/views/office-settings-view").then((m) => ({ default: m.OfficeSettingsView }))
)
const OfficePromptLibraryModal = React.lazy(() =>
  import("@/office/prompt-templates/office-prompt-library-modal").then((m) => ({
    default: m.OfficePromptLibraryModal,
  }))
)

function OfficeViewSuspenseFallback() {
  return (
    <div className="flex flex-1 items-center justify-center py-16 text-xs text-[var(--office-fg-muted)]">
      正在加载页面…
    </div>
  )
}

const NAV_ITEMS: Array<{
  id: Exclude<OfficeView, "settings">
  label: string
  icon: React.ComponentType<{ className?: string }>
}> = [
  { id: "home", label: "工作台", icon: LayoutGridIcon },
  { id: "workspace", label: "对话", icon: MessageSquareIcon },
  { id: "groups", label: "协作群", icon: MessagesSquareIcon },
  { id: "team", label: "数字员工", icon: UsersIcon },
  { id: "assets", label: "文件", icon: FolderOpenIcon },
  { id: "briefings", label: "定时任务", icon: ClockIcon },
]

const VIEW_TITLES: Record<OfficeView, string> = {
  home: "工作台",
  workspace: "对话",
  groups: "协作群",
  team: "数字员工",
  assets: "文件",
  briefings: "定时任务",
  settings: "设置",
}

function formatTodayDateLabel(): string {
  const now = new Date()
  const weekNames = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"]
  return `${now.getMonth() + 1}月${now.getDate()}日 · ${weekNames[now.getDay()]}`
}

function mapCategoryToThumb(category: OfficeDeliverableItem["category"]): OfficeDocThumbType {
  if (category === "sheet" || category === "ppt" || category === "image") return category
  return "doc"
}

const OFFICE_POPOVER_SURFACE_CLASS =
  "rounded-2xl border border-[var(--office-hairline-strong)] bg-[var(--office-card)] text-[var(--office-fg)] shadow-[var(--office-shadow-lift)]"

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
 * `/office` 独立办公壳（方案 A · 静谧编辑室）：
 * 全部列表与操作均对接真实 Gateway API，零假数据兜底；
 * 首页派活台支持真实附件（文件/图片/拖拽/Ctrl+V）与真实会话创建直达我的任务。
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
  const [collapsed, setCollapsed] = React.useState(false)
  const [mobileNavOpen, setMobileNavOpen] = React.useState(false)
  const [settingsInitialSection, setSettingsInitialSection] =
    React.useState<OfficeSettingsSection>("general")
  const [selectedGroupId, setSelectedGroupId] = React.useState<string | undefined>(undefined)
  const [selectedHomeBotId, setSelectedHomeBotId] = React.useState("")
  const [selectedChatBotId, setSelectedChatBotId] = React.useState("")
  const [homeEnabledBots, setHomeEnabledBots] = React.useState<TaskBot[]>([])
  const [homeBotsLoaded, setHomeBotsLoaded] = React.useState(false)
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
  const [activeTaskSessionId, setActiveTaskSessionId] = React.useState<string>("")
  const [audioBrief, setAudioBrief] = React.useState<OfficeAudioBriefPayload | null>(null)
  const [promptDraft, setPromptDraft] = React.useState("")
  const [homeCursorPos, setHomeCursorPos] = React.useState(0)
  const [homeMentionForced, setHomeMentionForced] = React.useState(false)
  const [homeMentionDismissedDraft, setHomeMentionDismissedDraft] = React.useState<string | null>(null)
  const homeMentionTriggerRef = React.useRef<HTMLButtonElement | null>(null)
  const [homeMentionActiveIdx, setHomeMentionActiveIdx] = React.useState(0)
  const [homePlanMode, setHomePlanMode] = React.useState(false)
  const [startingTask, setStartingTask] = React.useState(false)
  const [recentDeliverables, setRecentDeliverables] = React.useState<OfficeDeliverableItem[]>([])
  const [approvalsDrawerOpen, setApprovalsDrawerOpen] = React.useState(false)
  const [budgetInfo, setBudgetInfo] = React.useState<OfficeMonthlyUsage | null>(null)

  const homeAttachments = useOfficeAttachments(10)
  const homeInputRef = React.useRef<HTMLTextAreaElement | null>(null)
  const homeMentionQueryObj = extractActiveMentionQuery(promptDraft, homeCursorPos)
  const homeMentionOpen =
    homeMentionForced ||
    (Boolean(homeMentionQueryObj) && homeMentionDismissedDraft !== promptDraft)
  const homeMention = useOfficeDeliverableMention({
    enabled: activeView === "home" && homeMentionOpen,
    query: homeMentionQueryObj?.query ?? "",
    pageSize: 12,
  })

  React.useEffect(() => {
    setHomeMentionActiveIdx(0)
  }, [homeMentionQueryObj?.query, homeMentionOpen])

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
  const dateLabel = displayDateLabel || formatTodayDateLabel()
  const catalogState = useModelCatalogState()
  const effectiveModelConfigured = catalogState.loaded
    ? hasEnabledOfficeModels(catalogState.catalog)
    : modelConfigured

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

  const navigate = (view: OfficeView, section?: OfficeSettingsSection) => {
    if (view === "settings") {
      setSettingsInitialSection(section ?? "general")
    } else if (section) {
      setSettingsInitialSection(section)
    }
    setMobileNavOpen(false)
    onSelectView(view)
  }

  // 统一承接转发附件与引用条，全站员工化统一落入纯净办公版「对话」或「协作群」，严禁自动发送
  const handleOfficeHandoff = React.useCallback((payload: OfficeDeliverableHandoffPayload) => {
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
  }, [onSelectView])

  const promptLib = useOfficePromptLibrary({
    activeView,
    promptDraft,
    setPromptDraft,
    homeEnabledBots,
    navigate,
    homeInputRef,
  })

  const handleStartTask = async (overrideText?: string) => {
    if (startingTask) return
    const clean = (overrideText ?? promptDraft).trim()
    const pendingItems = homeAttachments.items
    if (!clean && pendingItems.length === 0) return

    const promptText = clean || "请查看并处理我上传的附件"
    if (!selectedHomeBotId) {
      toast.add({
        title: "请先选一位数字员工，已为您保留草稿与附件",
        type: "info",
      })
      return
    }
    setStartingTask(true)
    try {
      const targetBotId = selectedHomeBotId
      const targetBotName =
        homeEnabledBots.find((b) => b.id === targetBotId)?.name?.trim() || "数字员工"
      const { uploaded, filesToIngest } = await resolvePendingAttachmentsForSend({
        items: pendingItems,
        targetScope: "taskbot",
        botId: targetBotId,
        uploadFiles: (files) => gatewayApi.uploadTaskBotAttachments(targetBotId, files),
      })
      await gatewayApi.sendTaskBotChat(
        targetBotId,
        promptText,
        undefined,
        uploaded,
        homePlanMode ? { officePlanMode: true } : undefined
      )
      if (filesToIngest.length > 0) {
        for (const file of filesToIngest) {
          if (!isIngestableOfficeFile(file)) continue
          void fileToBase64(file)
            .then((contentBase64) =>
              ingestOfficeDeliverable({
                fileName: file.name,
                contentBase64,
                sessionId: `taskbot:${targetBotId}`,
                sourceBotName: targetBotName,
              })
            )
            .then(() => invalidateOfficeMentionCache())
            .catch(() => {})
        }
      }
      setPromptDraft("")
      promptLib.clearLastAutoPrompt()
      setHomeCursorPos(0)
      setHomeMentionForced(false)
      setHomePlanMode(false)
      homeAttachments.clearAll()
      saveLastOfficeBotId(targetBotId)
      setSelectedChatBotId(targetBotId)
      navigate("workspace")
    } catch (err) {
      if (err instanceof LocalAttachBatchError && err.failedItems.length > 0) {
        homeAttachments.setLocalFileErrors(err.failedItems)
      }
      const msg =
        err instanceof LocalAttachBatchError
          ? `${err.message}，已为您保留草稿与其余附件`
          : err instanceof Error && err.message.startsWith("「")
            ? `${err.message}，已为您保留草稿与其余附件`
            : "该数字员工的模型配置暂不可用，已为您保留草稿与附件"
      toast.add({
        title: msg,
        type: "warning",
      })
    } finally {
      setStartingTask(false)
    }
  }

  return (
    <div className="office-shell-root flex h-full min-h-screen w-full bg-[var(--office-bg)] text-[var(--office-fg)]">
      {/* 桌面端精装书脊侧栏（严禁 transition: width） */}
      <nav
        aria-label="办公导航"
        className={cn(
          "hidden shrink-0 flex-col border-r border-[var(--office-hairline)] bg-[var(--office-sidebar)] pt-4 pb-3.5 sm:flex",
          collapsed ? "w-[60px] px-2" : "w-[224px] px-3"
        )}
      >
        <div className="mb-1 flex items-center justify-between gap-2 px-1.5 pb-5">
          <div className="flex min-w-0 items-center gap-2">
            <RcLogoAvatar size="md" title="rCodex 办公" />
            {!collapsed && (
              <>
                <span className="truncate text-[15px] font-semibold tracking-[-0.02em]">
                  rCodex
                </span>
                <span className="shrink-0 rounded bg-[var(--office-muted)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--office-fg-muted)]">
                  办公
                </span>
              </>
            )}
          </div>
          {!collapsed && (
            <button
              type="button"
              aria-label="收折导航栏"
              onClick={() => setCollapsed(true)}
              className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg text-[var(--office-fg-secondary)] hover:bg-[var(--office-secondary)] hover:text-[var(--office-fg)]"
            >
              <PanelLeftIcon className="size-3.5" />
            </button>
          )}
        </div>

        {collapsed && (
          <button
            type="button"
            aria-label="展开导航栏"
            onClick={() => setCollapsed(false)}
            className="mx-auto mb-2 inline-flex size-9 items-center justify-center rounded-lg text-[var(--office-fg-secondary)] hover:bg-[var(--office-secondary)]"
          >
            <PanelLeftIcon className="size-4" />
          </button>
        )}

        <div className="flex flex-1 flex-col gap-[3px]">
          {NAV_ITEMS.map((item, idx) => {
            const Icon = item.icon
            const active = activeView === item.id
            return (
              <React.Fragment key={item.id}>
                {idx === 3 && (
                  <div
                    aria-hidden="true"
                    className="mx-2.5 my-2.5 h-px bg-[var(--office-hairline)]"
                  />
                )}
                <button
                  type="button"
                  title={collapsed ? item.label : undefined}
                  onClick={() => navigate(item.id)}
                  className={cn(
                    "relative flex h-[38px] w-full items-center gap-2.5 rounded-[10px] px-2.5 text-left text-[14px] transition-colors",
                    collapsed && "justify-center px-0",
                    active
                      ? "bg-[var(--office-card)] font-semibold text-[var(--office-fg)] shadow-[var(--office-shadow-card)]"
                      : "font-medium text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)]/80 hover:text-[var(--office-fg)]"
                  )}
                >
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute top-[10px] bottom-[10px] left-0 w-[2.5px] rounded-sm bg-[var(--office-vermilion)]"
                    />
                  )}
                  <Icon className="size-4 shrink-0" />
                  {!collapsed && <span className="truncate">{item.label}</span>}
                </button>
              </React.Fragment>
            )
          })}
        </div>

        <div className="mt-2 border-t border-[var(--office-hairline)] pt-2.5">
          <button
            type="button"
            title={collapsed ? "设置" : undefined}
            onClick={() => navigate("settings")}
            className={cn(
              "relative flex h-[38px] w-full items-center gap-2.5 rounded-[10px] px-2.5 text-left text-[14px] transition-colors",
              collapsed && "justify-center px-0",
              activeView === "settings"
                ? "bg-[var(--office-card)] font-semibold text-[var(--office-fg)] shadow-[var(--office-shadow-card)]"
                : "font-medium text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)]/80 hover:text-[var(--office-fg)]"
            )}
          >
            {activeView === "settings" && (
              <span
                aria-hidden="true"
                className="absolute top-[10px] bottom-[10px] left-0 w-[2.5px] rounded-sm bg-[var(--office-vermilion)]"
              />
            )}
            <SettingsIcon className="size-4 shrink-0" />
            {!collapsed && <span className="truncate">设置</span>}
          </button>

          <div
            className={cn(
              "mt-1.5 flex items-center gap-1",
              collapsed && "flex-col"
            )}
          >
            <button
              type="button"
              title={accountDisplayName}
              aria-label={`个人资料：${accountDisplayName}`}
              onClick={() => navigate("settings", "account")}
              className={cn(
                "flex h-[40px] min-w-0 flex-1 items-center gap-2 rounded-[10px] px-2 text-left transition-colors hover:bg-[var(--office-muted)]/80",
                collapsed && "size-9 flex-none justify-center px-0"
              )}
            >
              <AccountUserAvatar size="sm" />
              {!collapsed && (
                <span className="truncate text-[13px] font-medium text-[var(--office-fg)]">
                  {accountDisplayName}
                </span>
              )}
            </button>
            <PreferencesPopover
              soundEnabled={soundEnabled}
              onToggleSound={toggleSound}
              onOpenAppearance={() => navigate("settings", "appearance")}
              side="right"
              align="end"
              sideOffset={10}
              contentClassName={OFFICE_POPOVER_SURFACE_CLASS}
              trigger={
                <button
                  type="button"
                  aria-label="外观偏好"
                  title="外观偏好"
                  className="inline-flex size-9 shrink-0 items-center justify-center rounded-[10px] text-[var(--office-fg-secondary)] transition-colors hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] data-[popup-open]:bg-[var(--office-muted)] data-[popup-open]:text-[var(--office-fg)]"
                >
                  <SlidersHorizontalIcon className="size-4" />
                </button>
              }
            />
          </div>
        </div>
      </nav>

      {/* 主舞台 */}
      <div className="office-atelier-canvas relative flex min-w-0 flex-1 flex-col">
        <header
          className={cn(
            "relative z-10 flex h-[54px] shrink-0 items-center justify-between gap-3 px-3 sm:px-7",
            activeView !== "home" && "border-b border-[var(--office-hairline)]"
          )}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              aria-label="打开办公菜单"
              onClick={() => setMobileNavOpen(true)}
              className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-[var(--office-fg-secondary)] hover:bg-[var(--office-secondary)] sm:hidden"
            >
              <MenuIcon className="size-5" />
            </button>
            <h1 className="truncate text-[14px] font-semibold tracking-[-0.015em]">
              {VIEW_TITLES[activeView]}
            </h1>
            {activeView === "home" && (
              <span className="hidden items-center gap-2 border-l border-[var(--office-hairline-strong)] pl-2.5 text-xs text-[var(--office-fg-muted)] sm:inline-flex">
                <span
                  aria-hidden="true"
                  className="rc-office-pulse size-1.5 shrink-0 rounded-full bg-[var(--office-vermilion)]"
                />
                <span>{dateLabel}</span>
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
            {pendingApprovalsCount > 0 && (
              <button
                type="button"
                onClick={() => setApprovalsDrawerOpen(true)}
                className="inline-flex h-7 items-center gap-1.5 rounded-full bg-[var(--warning-soft)] px-2.5 text-xs font-medium text-[var(--warning-foreground)] tabular-nums transition-opacity hover:opacity-90 max-sm:min-h-[44px]"
              >
                <span>待确认 {pendingApprovalsCount}</span>
              </button>
            )}
            <QuotaPopover
              side="bottom"
              align="end"
              sideOffset={8}
              contentClassName={OFFICE_POPOVER_SURFACE_CLASS}
              trigger={
                <button
                  type="button"
                  aria-label="模型额度"
                  className="inline-flex h-8 items-center gap-1.5 rounded-[10px] px-2.5 text-xs font-medium text-[var(--office-fg-secondary)] transition-colors hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] data-[popup-open]:bg-[var(--office-muted)] data-[popup-open]:text-[var(--office-fg)] max-sm:size-11 max-sm:justify-center max-sm:px-0"
                >
                  <CoinsIcon className="size-3.5 shrink-0 max-sm:size-4" />
                  <span className="hidden sm:inline">额度</span>
                </button>
              }
            />
            <StatusPopover
              gatewayVersion={gatewayVersion}
              side="bottom"
              align="end"
              sideOffset={8}
              contentClassName={OFFICE_POPOVER_SURFACE_CLASS}
              trigger={
                <button
                  type="button"
                  aria-label="系统状态：已连接"
                  className="inline-flex h-8 items-center gap-1.5 rounded-[10px] px-2.5 text-xs font-medium text-[var(--office-fg-secondary)] transition-colors hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] data-[popup-open]:bg-[var(--office-muted)] data-[popup-open]:text-[var(--office-fg)] max-sm:size-11 max-sm:justify-center max-sm:px-0"
                >
                  <span className="size-1.5 rounded-full bg-[var(--success)] max-sm:size-2" />
                  <span className="hidden sm:inline">已连接</span>
                </button>
              }
            />
          </div>
        </header>

        <main
          className={cn(
            "relative flex-1 overflow-x-clip",
            activeView === "team"
              ? "flex min-h-0 flex-col overflow-hidden p-0"
              : activeView === "workspace" || activeView === "groups"
                ? "flex min-h-0 flex-col overflow-hidden px-3 pt-4 pb-3 sm:px-7 sm:pt-5 sm:pb-4"
                : "overflow-y-auto px-3 pt-4 pb-20 sm:px-7 sm:pt-5"
          )}
        >
          {activeView === "home" && (
            <div className="relative mx-auto flex w-full max-w-[740px] flex-col gap-7 pt-6 sm:pt-12">
              <AtelierAstrolabeWatermark className="absolute -top-[72px] -right-[72px] h-[260px] w-[260px] opacity-[0.22] sm:-top-[108px] sm:-right-[96px] sm:h-[450px] sm:w-[450px] sm:opacity-[0.28] dark:opacity-[0.22]" />

              {budgetInfo &&
                budgetInfo.softBudgetCny &&
                budgetInfo.softBudgetCny > 0 &&
                budgetInfo.totalCostCny / budgetInfo.softBudgetCny >= 0.8 && (
                  <div className="relative z-10 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--warning-soft)] px-3.5 py-2 text-xs text-[var(--warning-foreground)]">
                    <span className="tabular-nums">
                      本月已用 ¥{budgetInfo.totalCostCny.toFixed(2)} / 提醒线 ¥{budgetInfo.softBudgetCny.toFixed(0)}（不影响继续使用）
                    </span>
                    <button
                      type="button"
                      onClick={() => navigate("settings", "usage")}
                      className="font-semibold underline underline-offset-2 max-sm:min-h-[44px]"
                    >
                      查看用量
                    </button>
                  </div>
                )}

              <section className="relative z-10">
                <h2 className="office-serif mb-5 text-[26px] leading-[1.28] font-semibold tracking-[-0.022em] text-[var(--office-fg)] sm:text-[30px]">
                  今天想先处理什么？
                </h2>

                {!effectiveModelConfigured && (
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--warning-soft)] px-3.5 py-2.5 text-xs text-[var(--warning-foreground)]">
                    <span>使用前请先配置一个模型服务</span>
                    <button
                      type="button"
                      onClick={() => navigate("settings", "model")}
                      className="font-semibold underline underline-offset-2 max-sm:min-h-[44px]"
                    >
                      去配置
                    </button>
                  </div>
                )}

                {homeBotsLoaded && homeEnabledBots.length === 0 && (
                  <OfficeHomeColdStartBar
                    recommendedRoleId={promptLib.recommendedRoleId}
                    onHired={(bot) => {
                      setHomeEnabledBots([bot])
                      setSelectedHomeBotId(bot.id)
                      setSelectedChatBotId(bot.id)
                    }}
                    onOpenMarket={() => {
                      setTeamInitialTab("market")
                      navigate("team")
                    }}
                  />
                )}

                <div
                  className={cn(
                    "office-desk-surface relative flex flex-col gap-3 rounded-[20px] px-5 pt-5 pb-4 transition-colors",
                    homeAttachments.dragging && "ring-2 ring-[var(--office-vermilion)]"
                  )}
                  {...homeAttachments.dropProps}
                >
                  {homeMentionOpen && (
                    <OfficeDeliverableMentionPanel
                      items={homeMention.items}
                      loading={homeMention.loading}
                      activeIndex={homeMentionActiveIdx}
                      attachedArtifactIds={homeAttachments.attachedArtifactIds}
                      onHoverIndex={setHomeMentionActiveIdx}
                      onSelect={handleSelectHomeDeliverable}
                      triggerRef={homeMentionTriggerRef}
                      onClose={() => {
                        setHomeMentionForced(false)
                        if (homeMentionQueryObj) setHomeMentionDismissedDraft(promptDraft)
                      }}
                    />
                  )}
                  <input {...homeAttachments.inputProps} />
                  <OfficeAttachmentTray
                    items={homeAttachments.items}
                    loadingItems={homeAttachments.loadingItems}
                    onRemove={homeAttachments.removeItem}
                    onCancelLoading={homeAttachments.cancelLoadingItem}
                  />
                  <textarea
                    ref={homeInputRef}
                    rows={2}
                    value={promptDraft}
                    onPaste={homeAttachments.handlePaste}
                    onChange={(e) => {
                      setPromptDraft(e.target.value)
                      setHomeCursorPos(e.target.selectionStart ?? e.target.value.length)
                    }}
                    onClick={(e) =>
                      setHomeCursorPos(
                        (e.target as HTMLTextAreaElement).selectionStart ?? promptDraft.length
                      )
                    }
                    onKeyDown={(e) => {
                      if (e.nativeEvent.isComposing) return
                      if (homeMentionOpen && homeMention.items.length > 0) {
                        if (e.key === "ArrowDown") {
                          e.preventDefault()
                          setHomeMentionActiveIdx((i) =>
                            i >= homeMention.items.length - 1 ? 0 : i + 1
                          )
                          return
                        }
                        if (e.key === "ArrowUp") {
                          e.preventDefault()
                          setHomeMentionActiveIdx((i) =>
                            i <= 0 ? homeMention.items.length - 1 : i - 1
                          )
                          return
                        }
                        if (e.key === "Enter" && !e.shiftKey) {
                          e.preventDefault()
                          const picked = homeMention.items[homeMentionActiveIdx]
                          if (picked) handleSelectHomeDeliverable(picked)
                          return
                        }
                        if (e.key === "Escape") {
                          e.preventDefault()
                          setHomeMentionForced(false)
                          return
                        }
                      } else if (homeMentionOpen && e.key === "Escape") {
                        e.preventDefault()
                        setHomeMentionForced(false)
                        return
                      }
                      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                        e.preventDefault()
                        void handleStartTask()
                      }
                    }}
                    placeholder={
                      homePlanMode
                        ? "先让助手列出执行计划与步骤，确认后再正式执行…"
                        : "说说你要做的方案、表格、演示稿或修图需求，输入 @ 可引用文件…"
                    }
                    className="min-h-[54px] w-full resize-none bg-transparent text-[15px] leading-[1.65] text-[var(--office-fg)] outline-none placeholder:text-[var(--office-fg-muted)]"
                  />

                  <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-[var(--office-hairline)] pt-3">
                    <div className="flex min-w-0 flex-wrap items-center gap-0.5">
                      <OfficeAttachButton onClick={homeAttachments.openPicker} compact />
                      <button
                        ref={homeMentionTriggerRef}
                        type="button"
                        aria-label="引用文件"
                        title="引用文件"
                        onClick={() => {
                          if (homeMentionOpen) {
                            setHomeMentionForced(false)
                            if (homeMentionQueryObj) setHomeMentionDismissedDraft(promptDraft)
                          } else {
                            setHomeMentionDismissedDraft(null)
                            setHomeMentionForced(true)
                          }
                        }}
                        className="inline-flex h-8 shrink-0 items-center justify-center gap-1 rounded-[10px] px-2 text-xs font-medium text-[var(--office-fg-secondary)] transition-colors hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] max-sm:min-h-[44px] max-sm:min-w-[44px]"
                      >
                        <AtSignIcon className="size-3.5" />
                        <span className="hidden sm:inline">引用</span>
                      </button>
                      <OfficeBotPicker
                        selectedBotId={selectedHomeBotId}
                        onSelectBotId={setSelectedHomeBotId}
                        onBotsLoaded={(list) => {
                          setHomeEnabledBots(list)
                          setHomeBotsLoaded(true)
                        }}
                        onOpenTeam={() => {
                          setTeamInitialTab("mine")
                          navigate("team")
                        }}
                      />
                      <OfficePlanModeToggle
                        active={homePlanMode}
                        onToggle={() => setHomePlanMode((v) => !v)}
                      />
                    </div>

                    <div className="ml-auto flex shrink-0 items-center gap-2">
                      {voicePluginEnabled && (
                        <OfficeVoiceTrigger
                          label="点击说话"
                          onOpenVoiceSettings={() => navigate("settings", "voice")}
                          onTranscriptReady={(text, opts) => {
                            setPromptDraft((prev) => (prev.trim() ? `${prev.trim()} ${text}` : text))
                            if (opts?.autoSend) {
                              void handleStartTask(text)
                            }
                          }}
                        />
                      )}
                      <button
                        type="button"
                        disabled={startingTask}
                        onClick={() => void handleStartTask()}
                        className="inline-flex h-9 items-center justify-center gap-1.5 rounded-full bg-[var(--office-primary)] px-5 text-xs font-semibold text-[var(--office-primary-fg)] transition-opacity hover:opacity-90 disabled:opacity-50 max-sm:min-h-[44px]"
                      >
                        <span>{startingTask ? "启动中…" : "开始"}</span>
                        <ArrowRightIcon className="size-3.5" />
                      </button>
                    </div>
                  </div>
                </div>

                {templatesPluginEnabled && (
                  <OfficeHomePromptRow onOpenLibrary={promptLib.openLibrary} />
                )}
              </section>

              <section className="relative z-10 flex flex-col gap-2.5" aria-label="最近文件">
                <div className="flex items-center justify-between px-1 text-[12px] text-[var(--office-fg-muted)]">
                  <span className="font-medium">最近文件</span>
                  <button
                    type="button"
                    onClick={() => navigate("assets")}
                    className="rounded-[10px] px-2 py-1 transition-colors hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] max-sm:min-h-[44px]"
                  >
                    全部文件 →
                  </button>
                </div>
                {recentDeliverables.length === 0 ? (
                  <OfficeEmptyState
                    glyph="files"
                    compact
                    title="还没有文件"
                    description="上传文件或在上方发起对话后，最新文件会出现在这里。"
                    action={
                      <button
                        type="button"
                        onClick={() => promptLib.openLibrary(undefined)}
                        className="inline-flex h-8 items-center rounded-full bg-[var(--office-muted)] px-4 text-xs font-medium text-[var(--office-fg)] hover:bg-[var(--office-hover)] max-sm:min-h-[44px]"
                      >
                        从提示词开始
                      </button>
                    }
                  />
                ) : (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {recentDeliverables.map((item) => (
                      <button
                        key={item.artifactId}
                        type="button"
                        onClick={() => {
                          if (item.sourceSessionId?.startsWith("taskbot:")) {
                            setSelectedChatBotId(item.sourceSessionId.slice("taskbot:".length))
                            navigate("workspace")
                          } else if (item.sourceSessionId && item.sourceSessionId !== "office-upload") {
                            setActiveTaskSessionId(item.sourceSessionId)
                            navigate("workspace")
                          } else {
                            navigate("assets")
                          }
                        }}
                        className="office-card-surface flex items-center gap-3.5 rounded-2xl p-4 text-left transition-transform duration-150 hover:-translate-y-0.5 max-sm:min-h-[68px]"
                      >
                        <DocThumbSvg type={mapCategoryToThumb(item.category)} />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[14px] font-semibold text-[var(--office-fg)]">
                            {item.displayTitle}
                          </div>
                          <div className="mt-1 flex items-center gap-1.5 truncate text-[12px] text-[var(--office-fg-muted)] tabular-nums">
                            {(() => {
                              const vLabel = item.versionLabel || `v${item.versionNum}`
                              return (
                                <>
                                  <span className="shrink-0 font-mono">{vLabel}</span>
                                  {shouldShowDeliverableOwner(vLabel, item.sourceBotName) && (
                                    <>
                                      <span className="shrink-0">·</span>
                                      <span className="truncate font-medium text-[var(--office-fg-secondary)]">
                                        {item.sourceBotName}
                                      </span>
                                    </>
                                  )}
                                  <span className="shrink-0">·</span>
                                  <span className="shrink-0">{formatOfficeTimeGroup(item.timeGroup)}</span>
                                </>
                              )
                            })()}
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}

          {activeView !== "home" && (
            <React.Suspense fallback={<OfficeViewSuspenseFallback />}>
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

      {/* 窄屏抽屉菜单 */}
      <Sheet open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
        <SheetContent
          side="left"
          className="w-[260px] bg-[var(--office-sidebar)] p-3 text-[var(--office-fg)]"
        >
          <SheetHeader className="border-b border-[var(--office-hairline)] pb-3 text-left">
            <SheetTitle className="flex items-center gap-2 text-sm">
              <RcLogoAvatar size="sm" title="rCodex 办公" />
              <span>rCodex 办公</span>
            </SheetTitle>
            <SheetDescription className="sr-only">选择办公视角功能模块</SheetDescription>
          </SheetHeader>
          <div className="mt-3 flex flex-1 flex-col gap-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon
              const active = activeView === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigate(item.id)}
                  className={cn(
                    "relative flex min-h-[44px] w-full items-center gap-2.5 rounded-[10px] px-3 text-left text-[13px]",
                    active
                      ? "bg-[var(--office-card)] font-semibold text-[var(--office-fg)] shadow-2xs"
                      : "font-medium text-[var(--office-fg-secondary)]"
                  )}
                >
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute top-[10px] bottom-[10px] left-0 w-[2.5px] rounded-sm bg-[var(--office-vermilion)]"
                    />
                  )}
                  <Icon className="size-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              )
            })}
          </div>
          <div className="border-t border-[var(--office-hairline)] pt-2">
            <button
              type="button"
              onClick={() => navigate("settings")}
              className={cn(
                "flex min-h-[44px] w-full items-center gap-2.5 rounded-[10px] px-3 text-left text-[13px]",
                activeView === "settings"
                  ? "bg-[var(--office-card)] font-semibold text-[var(--office-fg)]"
                  : "font-medium text-[var(--office-fg-secondary)]"
              )}
            >
              <SettingsIcon className="size-4 shrink-0" />
              <span>设置</span>
            </button>
            <button
              type="button"
              onClick={() => navigate("settings", "account")}
              className="mt-1 flex min-h-[44px] w-full items-center gap-2.5 rounded-[10px] px-3 text-left text-[13px] font-medium text-[var(--office-fg)] hover:bg-[var(--office-muted)]"
            >
              <AccountUserAvatar size="sm" />
              <span className="truncate">{accountDisplayName}</span>
            </button>
            <PreferencesPopover
              soundEnabled={soundEnabled}
              onToggleSound={toggleSound}
              onOpenAppearance={() => navigate("settings", "appearance")}
              side="top"
              align="start"
              sideOffset={8}
              contentClassName={OFFICE_POPOVER_SURFACE_CLASS}
              trigger={
                <button
                  type="button"
                  className="flex min-h-[44px] w-full items-center gap-2.5 rounded-[10px] px-3 text-left text-[13px] font-medium text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)]"
                >
                  <SlidersHorizontalIcon className="size-4 shrink-0" />
                  <span>外观偏好</span>
                </button>
              }
            />
          </div>
        </SheetContent>
      </Sheet>
      {voicePluginEnabled && (
        <OfficeAudioSyncBar payload={audioBrief} onClose={() => setAudioBrief(null)} />
      )}

      {/* 全局制作提示词库（纯前端 18 套配方，按需懒加载，纯色暗幕零毛玻璃） */}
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

      {/* 按需打开待确认事项抽屉 */}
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
    </div>
  )
}
