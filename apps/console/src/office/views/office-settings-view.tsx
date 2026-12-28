import * as React from "react"
import { AccountProfileCard } from "@/components/account-profile-card"
import { ConsoleViewBoundary } from "@/components/console-error-boundary"
import { SettingsAppearancePanel } from "@/components/settings/settings-appearance-panel"
import { SettingsPackBackupCard } from "@/components/settings/settings-backup-card"
import { SettingsGeneralPanel } from "@/components/settings/settings-general-panel"
import {
  resolveOfficeSettingsSection,
  type LegacyOfficeSettingsSection,
  type SettingsModelsSubTab,
  type SettingsSearchItem,
  type SettingsSectionId,
  type SettingsStatusSubTab,
} from "@/components/settings/settings-registry"
import { SettingsShellLayout } from "@/components/settings/settings-shell-layout"
import { SettingsVoicePanel } from "@/components/settings/settings-voice-panel"
import { Spinner } from "@/components/ui/spinner"
import { lazyWithRecovery } from "@/lib/console-recovery"
import {
  deriveGatewayUpdatePresentation,
  refreshGatewayUpdateState,
  useGatewayUpdateState,
} from "@/lib/gateway-update-state"
import { THEME_ACCENT_OPTIONS, useTheme } from "@/lib/theme"
import {
  OfficeMemoryPanel,
  OfficeModelsUsagePanel,
  OfficeSkillsPanel,
} from "@/office/views/office-settings-panels"

// 办公态第三组「系统与连接 ▸」全量按需懒加载，不增加首屏与办公态入口包体积
const LazyConnectionPanel = lazyWithRecovery(() =>
  import("@/components/settings/settings-connection-panel").then((m) => ({
    default: m.SettingsConnectionPanel,
  }))
)
const LazyStatusPanel = lazyWithRecovery(() =>
  import("@/components/settings/settings-status-panel").then((m) => ({
    default: m.SettingsStatusPanel,
  }))
)
const LazyNetworkProxyPanel = lazyWithRecovery(() =>
  import("@/components/network-proxy-panel").then((m) => ({
    default: m.NetworkProxyPanel,
  }))
)
const LazyRemoteNodesPanel = lazyWithRecovery(() =>
  import("@/components/remote-nodes-panel").then((m) => ({
    default: m.RemoteNodesPanel,
  }))
)
const LazyStorageCard = lazyWithRecovery(() =>
  import("@/components/storage-management-card").then((m) => ({
    default: m.StorageManagementCard,
  }))
)
const LazySystemAboutPanel = lazyWithRecovery(() =>
  import("@/components/system-about-panel").then((m) => ({
    default: m.SystemAboutPanel,
  }))
)
const LazySandboxBrowserSettingsCard = lazyWithRecovery(() =>
  import("@/components/sandbox-browser-settings-card").then((m) => ({
    default: m.SandboxBrowserSettingsCard,
  }))
)

export type OfficeSettingsSection = LegacyOfficeSettingsSection

function PanelFallback() {
  return (
    <div className="flex min-h-[240px] items-center justify-center">
      <Spinner className="size-5 text-muted-foreground" />
    </div>
  )
}

/**
 * 办公态统一设置中心：
 * - 首屏直达「常规」（双 UI 模式大卡 + 语言 + 版本），0 阻塞秒开；
 * - 顶部搜索 + 偏好设置 + 底部关于/账号名片与研发态 100% 同位；
 * - 第三组「系统与连接 ▸」默认折叠，按需懒加载连接/代理/远程主机/运行/存储。
 */
export function OfficeSettingsView({
  initialSection = "general",
  onSwitchToDev,
  onLogout,
  onOpenLocalFolders,
}: {
  initialSection?: OfficeSettingsSection
  onSwitchToDev: () => void
  onLogout?: () => void
  onOpenLocalFolders?: () => void
}) {
  const { mode, accent, customAccent } = useTheme()
  const [panelSummaries, setPanelSummaries] = React.useState<
    Partial<Record<SettingsSectionId, string>>
  >({})
  const updatePanelSummary = React.useCallback((id: SettingsSectionId, value: string) => {
    setPanelSummaries((prev) => (prev[id] === value ? prev : { ...prev, [id]: value }))
  }, [])
  const handleVoiceSummary = React.useCallback(
    (v: string) => updatePanelSummary("voice", v),
    [updatePanelSummary]
  )
  const handleSkillsSummary = React.useCallback(
    (v: string) => updatePanelSummary("skills", v),
    [updatePanelSummary]
  )
  const handleMemorySummary = React.useCallback(
    (v: string) => updatePanelSummary("memory", v),
    [updatePanelSummary]
  )
  const handleBackupSummary = React.useCallback(
    (v: string) => updatePanelSummary("backup", v),
    [updatePanelSummary]
  )
  const resolvedInit = React.useMemo(
    () => resolveOfficeSettingsSection(initialSection),
    [initialSection]
  )

  const [section, setSection] = React.useState<SettingsSectionId>(resolvedInit.section)
  const [modelsSubTab, setModelsSubTab] = React.useState<SettingsModelsSubTab>(
    resolvedInit.modelsSubTab ?? "providers"
  )
  const [modelsProviderFilter, setModelsProviderFilter] = React.useState<
    "all" | "voice" | "enabled" | undefined
  >(undefined)
  const [statusSubTab, setStatusSubTab] = React.useState<SettingsStatusSubTab>("overview")
  const [highlightTarget, setHighlightTarget] = React.useState<{
    anchorId: string
    nonce: number
  } | null>(
    resolvedInit.anchorId ? { anchorId: resolvedInit.anchorId, nonce: 1 } : null
  )

  const gatewayUpdateState = useGatewayUpdateState()
  const updatePresentation = React.useMemo(
    () =>
      deriveGatewayUpdatePresentation({
        diagnostics: gatewayUpdateState.diagnostics,
        runtimeStatus: gatewayUpdateState.runtimeStatus,
        checkError: gatewayUpdateState.checkError,
      }),
    [
      gatewayUpdateState.diagnostics,
      gatewayUpdateState.runtimeStatus,
      gatewayUpdateState.checkError,
    ]
  )

  React.useEffect(() => {
    void refreshGatewayUpdateState({ silent: true })
  }, [])

  React.useEffect(() => {
    const next = resolveOfficeSettingsSection(initialSection)
    setSection(next.section)
    if (next.modelsSubTab) {
      setModelsSubTab(next.modelsSubTab)
    }
    if (next.anchorId) {
      setHighlightTarget({ anchorId: next.anchorId, nonce: Date.now() })
    }
  }, [initialSection])

  const handleSearchSelect = React.useCallback((item: SettingsSearchItem) => {
    if (!item.section) return
    setSection(item.section)
    if (item.subTab === "providers" || item.subTab === "usage") {
      setModelsSubTab(item.subTab)
    }
    if (item.subTab === "overview" || item.subTab === "resources") {
      setStatusSubTab(item.subTab)
    }
    if (item.anchorId) {
      setHighlightTarget({ anchorId: item.anchorId, nonce: Date.now() })
    }
  }, [])

  const sectionSummaries = React.useMemo(() => {
    const modeLabel = mode === "dark" ? "暗色" : mode === "light" ? "浅色" : "跟随系统"
    const accentLabel =
      accent === "custom"
        ? `自定义 ${customAccent.toUpperCase()}`
        : THEME_ACCENT_OPTIONS.find((opt) => opt.id === accent)?.label ?? "极简石墨"
    const ver = updatePresentation.currentVersion
      ? `v${updatePresentation.currentVersion.replace(/^v/, "")}`
      : ""
    return {
      ...panelSummaries,
      general: ver ? `办公模式 · ${ver}` : "办公模式",
      appearance: `${modeLabel} · ${accentLabel}`,
      about: updatePresentation.hasUpdateIndicator
        ? "有更新"
        : ver
          ? `已是最新 · ${ver}`
          : undefined,
    }
  }, [
    accent,
    customAccent,
    mode,
    panelSummaries,
    updatePresentation.currentVersion,
    updatePresentation.hasUpdateIndicator,
  ])

  return (
    <div className="flex h-[calc(100dvh-96px)] min-h-[540px] w-full flex-col overflow-hidden">
      <SettingsShellLayout
        variant="office"
        activeSection={section}
        onSelectSection={(next) => {
          setModelsProviderFilter(undefined)
          setSection(next)
        }}
        onSearchSelect={(item) => {
          setModelsProviderFilter(undefined)
          handleSearchSelect(item)
        }}
        hasGatewayUpdate={updatePresentation.hasUpdateIndicator}
        sectionSummaries={sectionSummaries}
        initialMobileDetailOpen={resolvedInit.isExplicitDeepLink}
        highlightTarget={highlightTarget}
      >
        {section === "general" && (
          <div className="flex flex-col gap-5">
            <SettingsGeneralPanel
              variant="office"
              currentVersion={updatePresentation.currentVersion}
              hasGatewayUpdate={updatePresentation.hasUpdateIndicator}
              onOpenAbout={() => setSection("about")}
              onSwitchToDev={onSwitchToDev}
            />
            <ConsoleViewBoundary fallback={null}>
              <React.Suspense fallback={null}>
                <LazySandboxBrowserSettingsCard surface="office" />
              </React.Suspense>
            </ConsoleViewBoundary>
          </div>
        )}

        {section === "appearance" && <SettingsAppearancePanel variant="office" />}

        {section === "voice" && (
          <SettingsVoicePanel
            variant="office"
            onOpenProviders={() => {
              setModelsProviderFilter("voice")
              setModelsSubTab("providers")
              setSection("models")
            }}
            onOpenSkills={() => setSection("skills")}
            onSummaryChange={handleVoiceSummary}
          />
        )}

        {section === "models" && (
          <OfficeModelsUsagePanel
            subTab={modelsSubTab}
            onSubTabChange={setModelsSubTab}
            initialProviderFilter={modelsProviderFilter}
            onOpenVoiceSettings={() => setSection("voice")}
          />
        )}

        {section === "skills" && (
          <OfficeSkillsPanel
            onOpenVoiceSettings={() => {
              setSection("voice")
              setHighlightTarget({ anchorId: "cloud-voice", nonce: Date.now() })
            }}
            onOpenLocalFolders={onOpenLocalFolders}
            onSummaryChange={handleSkillsSummary}
          />
        )}

        {section === "memory" && <OfficeMemoryPanel onSummaryChange={handleMemorySummary} />}

        {section === "backup" && (
          <SettingsPackBackupCard
            variant="office"
            onOpenLocalFolders={onOpenLocalFolders}
            onSummaryChange={handleBackupSummary}
          />
        )}

        {section === "connection" && (
          <ConsoleViewBoundary fallback={<PanelFallback />}>
            <LazyConnectionPanel />
          </ConsoleViewBoundary>
        )}

        {section === "proxy" && (
          <div data-settings-anchor="proxy-main" className="rounded-2xl">
            <ConsoleViewBoundary fallback={<PanelFallback />}>
              <LazyNetworkProxyPanel embedded />
            </ConsoleViewBoundary>
          </div>
        )}

        {section === "nodes" && (
          <div data-settings-anchor="nodes-main" className="rounded-2xl">
            <ConsoleViewBoundary fallback={<PanelFallback />}>
              <LazyRemoteNodesPanel embedded />
            </ConsoleViewBoundary>
          </div>
        )}

        {section === "status" && (
          <ConsoleViewBoundary fallback={<PanelFallback />}>
            <LazyStatusPanel
              subTab={statusSubTab}
              onSubTabChange={setStatusSubTab}
            />
          </ConsoleViewBoundary>
        )}

        {section === "storage" && (
          <div data-settings-anchor="storage-main" className="flex flex-col gap-6 rounded-2xl">
            <ConsoleViewBoundary fallback={<PanelFallback />}>
              <LazyStorageCard embedded />
            </ConsoleViewBoundary>
            <SettingsPackBackupCard
              variant="office"
              onOpenLocalFolders={onOpenLocalFolders}
            />
          </div>
        )}

        {section === "about" && (
          <div data-settings-anchor="about-version" className="rounded-2xl">
            <ConsoleViewBoundary fallback={<PanelFallback />}>
              <LazySystemAboutPanel />
            </ConsoleViewBoundary>
          </div>
        )}

        {section === "account" && (
          <div data-settings-anchor="account-profile" className="rounded-2xl">
            <AccountProfileCard
              onLogout={onLogout}
              hideSectionTitle
              cardClassName="office-card-surface rounded-2xl border-0 shadow-none"
            />
          </div>
        )}
      </SettingsShellLayout>
    </div>
  )
}
