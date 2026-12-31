import * as React from "react"
import { AccountProfileCard } from "@/components/account-profile-card"
import { NetworkProxyPanel } from "@/components/network-proxy-panel"
import { RemoteNodesPanel } from "@/components/remote-nodes-panel"
import { SettingsAppearancePanel } from "@/components/settings/settings-appearance-panel"
import { SettingsPackBackupCard } from "@/components/settings/settings-backup-card"
import { SettingsConnectionPanel } from "@/components/settings/settings-connection-panel"
import { SettingsGeneralPanel } from "@/components/settings/settings-general-panel"
import {
  buildDevSettingsHash,
  resolveDevSettingsHash,
  type DevExternalViewId,
  type SettingsSearchItem,
  type SettingsSectionId,
  type SettingsStatusSubTab,
} from "@/components/settings/settings-registry"
import { SettingsRuntimePanel } from "@/components/settings/settings-runtime-panel"
import { SettingsShellLayout } from "@/components/settings/settings-shell-layout"
import { SettingsStatusPanel } from "@/components/settings/settings-status-panel"
import { SettingsVoicePanel } from "@/components/settings/settings-voice-panel"
import { StorageManagementCard } from "@/components/storage-management-card"
import { SystemAboutPanel } from "@/components/system-about-panel"
import { SystemComponentsPanel } from "@/components/system-components-panel"
import { SandboxBrowserSettingsCard } from "@/components/sandbox-browser-settings-card"
import { SystemSecurityPanel } from "@/components/system-security-panel"
import { TelemetrySettingsCard } from "@/components/telemetry-settings-card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  deriveGatewayUpdatePresentation,
  refreshGatewayUpdateState,
  useGatewayUpdateState,
} from "@/lib/gateway-update-state"
import { THEME_ACCENT_OPTIONS, useTheme } from "@/lib/theme"

const QUOTA_BAR_STORAGE_KEY = "rcodexConsoleQuotaBar"
export const QUOTA_BAR_CHANGE_EVENT = "rcodex:quota-bar-change"

function readQuotaBarVisible(): boolean {
  try {
    return window.localStorage.getItem(QUOTA_BAR_STORAGE_KEY) !== "0"
  } catch {
    return true
  }
}

export function SystemView({
  onLogout,
  openNodesRequest = 0,
  openAccountRequest = 0,
  onSelectView,
}: {
  onLogout?: () => void
  openNodesRequest?: number
  openAccountRequest?: number
  onSelectView?: (view: DevExternalViewId) => void
}) {
  const { mode, accent, customAccent } = useTheme()
  const [voiceSummary, setVoiceSummary] = React.useState<string | undefined>(undefined)
  const initialHash = React.useMemo(
    () => resolveDevSettingsHash(typeof window !== "undefined" ? window.location.hash : ""),
    []
  )

  const [section, setSection] = React.useState<SettingsSectionId>(initialHash.section)
  const [statusSubTab, setStatusSubTab] = React.useState<SettingsStatusSubTab>(
    initialHash.statusSubTab ?? "overview"
  )
  const [initialMobileDetail, setInitialMobileDetail] = React.useState<boolean>(() => {
    if (typeof window === "undefined") return false
    const raw = window.location.hash.toLowerCase()
    return raw.startsWith("#system/") && raw !== "#system/general"
  })
  const [highlightTarget, setHighlightTarget] = React.useState<{
    anchorId: string
    nonce: number
  } | null>(null)
  const [fallbackVersion, setFallbackVersion] = React.useState<string | undefined>(undefined)
  const [runtimeDirty, setRuntimeDirty] = React.useState(false)
  const [pendingLeaveTarget, setPendingLeaveTarget] = React.useState<
    | { type: "section"; section: SettingsSectionId; subTab?: SettingsStatusSubTab; anchorId?: string }
    | { type: "external"; view: DevExternalViewId }
    | null
  >(null)

  const [showQuotaBar, setShowQuotaBar] = React.useState<boolean>(() => readQuotaBarVisible())

  const prevNodesReqRef = React.useRef(openNodesRequest)
  const prevAccountReqRef = React.useRef(openAccountRequest)

  const gatewayUpdateState = useGatewayUpdateState()
  const updatePresentation = React.useMemo(
    () =>
      deriveGatewayUpdatePresentation({
        diagnostics: gatewayUpdateState.diagnostics,
        runtimeStatus: gatewayUpdateState.runtimeStatus,
        fallbackVersion,
        checkError: gatewayUpdateState.checkError,
      }),
    [
      gatewayUpdateState.diagnostics,
      gatewayUpdateState.runtimeStatus,
      gatewayUpdateState.checkError,
      fallbackVersion,
    ]
  )

  // 仅静默刷新版本更新状态（用于更新橙点与摘要），不阻塞首屏渲染
  React.useEffect(() => {
    void refreshGatewayUpdateState({ silent: true })
  }, [])

  // 同步外部 QuotaBar 开关变化（例如从侧栏快捷浮层切换）
  React.useEffect(() => {
    const sync = () => setShowQuotaBar(readQuotaBarVisible())
    window.addEventListener(QUOTA_BAR_CHANGE_EVENT, sync)
    window.addEventListener("storage", sync)
    return () => {
      window.removeEventListener(QUOTA_BAR_CHANGE_EVENT, sync)
      window.removeEventListener("storage", sync)
    }
  }, [])

  const handleToggleQuotaBar = React.useCallback(() => {
    const next = !readQuotaBarVisible()
    setShowQuotaBar(next)
    try {
      window.localStorage.setItem(QUOTA_BAR_STORAGE_KEY, next ? "1" : "0")
    } catch {
      // 忽略本地存储异常
    }
    window.dispatchEvent(new CustomEvent(QUOTA_BAR_CHANGE_EVENT, { detail: { visible: next } }))
  }, [])

  // 响应外部 openNodesRequest / openAccountRequest 请求
  React.useEffect(() => {
    if (openNodesRequest !== prevNodesReqRef.current) {
      prevNodesReqRef.current = openNodesRequest
      setSection("nodes")
      setInitialMobileDetail(true)
    }
  }, [openNodesRequest])

  React.useEffect(() => {
    if (openAccountRequest !== prevAccountReqRef.current) {
      prevAccountReqRef.current = openAccountRequest
      setSection("account")
      setInitialMobileDetail(true)
    }
  }, [openAccountRequest])

  // 监听 Hash 变化（完全兼容旧 #system/* 深链）
  React.useEffect(() => {
    const onHash = () => {
      const hash = window.location.hash
      if (!hash.toLowerCase().startsWith("#system")) return
      const resolved = resolveDevSettingsHash(hash)
      setSection(resolved.section)
      if (resolved.statusSubTab) {
        setStatusSubTab(resolved.statusSubTab)
      }
      if (resolved.section !== "general") {
        setInitialMobileDetail(true)
      }
    }
    window.addEventListener("hashchange", onHash)
    return () => window.removeEventListener("hashchange", onHash)
  }, [])

  const commitNavigation = React.useCallback(
    (nextSection: SettingsSectionId, nextSubTab?: SettingsStatusSubTab, anchorId?: string) => {
      setSection(nextSection)
      if (nextSubTab) {
        setStatusSubTab(nextSubTab)
      }
      if (anchorId) {
        setHighlightTarget({ anchorId, nonce: Date.now() })
      }
      const nextHash = buildDevSettingsHash(
        nextSection,
        nextSubTab ?? (nextSection === "status" ? statusSubTab : undefined)
      )
      if (typeof window !== "undefined" && window.location.hash !== nextHash) {
        window.history.replaceState(null, "", nextHash)
      }
    },
    [statusSubTab]
  )

  const handleSelectSection = React.useCallback(
    (nextSection: SettingsSectionId) => {
      if (nextSection === section) return
      if (section === "runtime" && runtimeDirty) {
        setPendingLeaveTarget({ type: "section", section: nextSection })
        return
      }
      commitNavigation(nextSection)
    },
    [commitNavigation, runtimeDirty, section]
  )

  const handleSearchSelect = React.useCallback(
    (item: SettingsSearchItem) => {
      if (item.externalView) {
        if (section === "runtime" && runtimeDirty) {
          setPendingLeaveTarget({ type: "external", view: item.externalView })
          return
        }
        onSelectView?.(item.externalView)
        return
      }
      if (!item.section) return
      const subTab =
        item.subTab === "overview" || item.subTab === "resources"
          ? item.subTab
          : undefined
      if (section === "runtime" && runtimeDirty && item.section !== "runtime") {
        setPendingLeaveTarget({
          type: "section",
          section: item.section,
          subTab,
          anchorId: item.anchorId,
        })
        return
      }
      commitNavigation(item.section, subTab, item.anchorId)
    },
    [commitNavigation, onSelectView, runtimeDirty, section]
  )

  const handleConfirmLeaveDirty = () => {
    const target = pendingLeaveTarget
    setPendingLeaveTarget(null)
    setRuntimeDirty(false)
    if (!target) return
    if (target.type === "external") {
      onSelectView?.(target.view)
    } else {
      commitNavigation(target.section, target.subTab, target.anchorId)
    }
  }

  const sectionSummaries = React.useMemo(() => {
    const modeLabel = mode === "dark" ? "暗色" : mode === "light" ? "浅色" : "跟随系统"
    const accentLabel =
      accent === "custom"
        ? `自定义 ${customAccent.toUpperCase()}`
        : THEME_ACCENT_OPTIONS.find((opt) => opt.id === accent)?.label ?? "山径朱砂"
    const rawVer = updatePresentation.currentVersion || fallbackVersion
    const ver = rawVer ? `v${rawVer.replace(/^v/, "")}` : ""
    return {
      general: ver ? `研发模式 · ${ver}` : "研发模式",
      appearance: `${modeLabel} · ${accentLabel}`,
      ...(voiceSummary ? { voice: voiceSummary } : {}),
      about: updatePresentation.hasUpdateIndicator
        ? "有更新"
        : ver
          ? `已是最新 · ${ver}`
          : undefined,
    }
  }, [
    accent,
    customAccent,
    fallbackVersion,
    mode,
    updatePresentation.currentVersion,
    updatePresentation.hasUpdateIndicator,
    voiceSummary,
  ])

  return (
    <>
      <SettingsShellLayout
        variant="dev"
        activeSection={section}
        onSelectSection={handleSelectSection}
        onSearchSelect={handleSearchSelect}
        hasGatewayUpdate={updatePresentation.hasUpdateIndicator}
        sectionSummaries={sectionSummaries}
        showMobileSidebarTrigger={false}
        initialMobileDetailOpen={initialMobileDetail}
        highlightTarget={highlightTarget}
      >
        {section === "general" && (
          <div className="flex flex-col gap-6">
            <div data-settings-anchor="account-profile" className="rounded-2xl">
              <h3 className="mb-2 px-1 text-xs font-medium text-muted-foreground">我的账号</h3>
              <AccountProfileCard onLogout={onLogout} hideSectionTitle />
            </div>
            <SettingsGeneralPanel
              variant="dev"
              showQuotaBar={showQuotaBar}
              onToggleQuotaBar={handleToggleQuotaBar}
              currentVersion={updatePresentation.currentVersion || fallbackVersion}
              hasGatewayUpdate={updatePresentation.hasUpdateIndicator}
              onOpenAbout={() => commitNavigation("about")}
              hasUnsavedDraft={runtimeDirty}
            />
          </div>
        )}

        {section === "appearance" && <SettingsAppearancePanel variant="dev" />}

        {section === "voice" && (
          <SettingsVoicePanel
            variant="dev"
            onOpenProviders={() => {
              onSelectView?.("providers")
              window.location.hash = "#providers?tab=voice"
            }}
            onOpenSkills={() => onSelectView?.("plugins")}
            onSummaryChange={setVoiceSummary}
          />
        )}

        {section === "runtime" && (
          <SettingsRuntimePanel onDirtyChange={setRuntimeDirty} />
        )}

        {section === "security" && (
          <div className="flex flex-col gap-6">
            <div data-settings-anchor="security-main" className="rounded-2xl">
              <SystemSecurityPanel embedded />
            </div>
            <div data-settings-anchor="telemetry" className="rounded-2xl">
              <TelemetrySettingsCard editAccount={() => commitNavigation("account")} />
            </div>
          </div>
        )}

        {section === "components" && (
          <div data-settings-anchor="components-main" className="flex flex-col gap-5 rounded-2xl">
            <SandboxBrowserSettingsCard surface="dev" />
            <SystemComponentsPanel embedded onOpenVoice={() => handleSelectSection("voice")} />
          </div>
        )}

        {section === "connection" && (
          <SettingsConnectionPanel onVersionLoaded={setFallbackVersion} />
        )}

        {section === "proxy" && (
          <div data-settings-anchor="proxy-main" className="rounded-2xl">
            <NetworkProxyPanel embedded />
          </div>
        )}

        {section === "nodes" && (
          <div data-settings-anchor="nodes-main" className="rounded-2xl">
            <RemoteNodesPanel embedded />
          </div>
        )}

        {section === "status" && (
          <SettingsStatusPanel
            subTab={statusSubTab}
            onSubTabChange={(nextTab) => {
              setStatusSubTab(nextTab)
              const nextHash = buildDevSettingsHash("status", nextTab)
              if (typeof window !== "undefined" && window.location.hash !== nextHash) {
                window.history.replaceState(null, "", nextHash)
              }
            }}
            onVersionLoaded={setFallbackVersion}
          />
        )}

        {section === "storage" && (
          <div data-settings-anchor="storage-main" className="flex flex-col gap-6 rounded-2xl">
            <StorageManagementCard embedded />
            <SettingsPackBackupCard variant="dev" />
          </div>
        )}

        {section === "about" && (
          <div data-settings-anchor="about-version" className="rounded-2xl">
            <SystemAboutPanel fallbackVersion={fallbackVersion} />
          </div>
        )}

        {section === "account" && (
          <div data-settings-anchor="account-profile" className="rounded-2xl">
            <AccountProfileCard onLogout={onLogout} />
          </div>
        )}
      </SettingsShellLayout>

      {/* 未保存草稿离开提醒（实底零毛玻璃） */}
      <Dialog
        open={pendingLeaveTarget !== null}
        onOpenChange={(o) => !o && setPendingLeaveTarget(null)}
      >
        <DialogContent
          disableBlur
          showCloseButton={false}
          className="w-[min(380px,calc(100vw-2rem))] rounded-[var(--radius-2xl)] border-0 p-5 text-foreground"
        >
          <DialogHeader className="gap-0">
            <DialogTitle className="text-[15px] font-semibold">放弃未保存的更改？</DialogTitle>
            <DialogDescription className="mt-2 text-[13px] leading-relaxed text-muted-foreground">
              当前「运行策略」有尚未保存的修改，离开后将不会保留。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="mt-5 flex-row items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setPendingLeaveTarget(null)}
              className="inline-flex h-9 items-center justify-center rounded-[10px] bg-secondary px-4 text-xs font-medium text-secondary-foreground hover:bg-accent max-sm:min-h-[44px]"
            >
              继续编辑
            </button>
            <button
              type="button"
              onClick={handleConfirmLeaveDirty}
              className="inline-flex h-9 items-center justify-center rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-90 max-sm:min-h-[44px]"
            >
              放弃并离开
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
