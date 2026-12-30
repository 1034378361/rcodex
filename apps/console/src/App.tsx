import * as React from "react"
import { LazyMotion, MotionConfig } from "motion/react"
import { ConsoleViewBoundary } from "@/components/console-error-boundary"
import { LoginScreen } from "@/components/login-screen"
import { Spinner } from "@/components/ui/spinner"
import { Toaster } from "@/components/ui/toast"
import { TooltipProvider } from "@/components/ui/tooltip"
import { UiStylePackTrialBar } from "@/components/plugins/ui-style-pack-trial-bar"
import { refreshUiStylePacksFromServer } from "@/lib/ui-style-pack-runtime"
import { resetGlobalAccountProfile, setGlobalAccountProfile } from "@/lib/account-profile-state"
import { consoleRealtime } from "@/lib/console-realtime"
import { lazyWithRecovery, markConsoleReady } from "@/lib/console-recovery"
import { installDesktopPowerBridge } from "@/lib/desktop-power-bridge"
import {
  clearAvatarBlobCache,
  GatewayApiError,
  gatewayApi,
  getStoredToken,
  saveStoredToken,
  setUnauthorizedHandler,
  type GatewayHealth,
} from "@/lib/gateway-api"
import { resetGatewayUpdateState } from "@/lib/gateway-update-state"
import { I18nProvider } from "@/lib/i18n"
import { LOCAL_NODE_ID, selectRemoteNode } from "@/lib/remote-node-selection"
import { ThemeProvider } from "@/lib/theme"
import { consumeBootHashToken } from "@/lib/token-input"
import { installWindowActivityTracker } from "@/lib/window-activity"
import {
  fetchOfficeBootstrap,
  updateOfficePreferences,
  type OfficeBootstrapInfo,
} from "@/office/office-api"
import {
  buildDevHash,
  buildOfficeHash,
  parseShellRoute,
  readPreferredShell,
  savePreferredShell,
  type ActiveShell,
  type OfficeView,
  type PreferredShell,
} from "@/shells/shell-router"
import {
  syncBuiltinPluginsFromServer,
  WORKSPACE_PLUGIN_CHANGE_EVENT,
  type WorkspacePluginChangeDetail,
} from "@/shells/builtin-plugin-registry"

// 双壳与欢迎页全部懒加载：首屏入口零 SessionsView / Shiki / noVNC / 研发视图依赖
const WelcomeGate = lazyWithRecovery(() =>
  import("@/office/welcome-gate").then((m) => ({ default: m.WelcomeGate }))
)
const OfficeShell = lazyWithRecovery(() =>
  import("@/office/office-shell").then((m) => ({ default: m.OfficeShell }))
)
const DevShell = lazyWithRecovery(() =>
  import("@/shells/dev-shell").then((m) => ({ default: m.DevShell }))
)

function ShellFallback({ message }: { message?: string }) {
  return (
    <div className="flex h-full min-h-0 flex-1 flex-col items-center justify-center gap-2.5 bg-background">
      <Spinner className="size-5 text-muted-foreground" />
      {message && <span className="text-xs text-muted-foreground">{message}</span>}
    </div>
  )
}

function DualShellRoot() {
  // 启动时必须先同步捕获并抹除地址栏 #token=（早于路由解析），防止泄漏历史记录或误判壳路径
  const [bootHashToken, setBootHashToken] = React.useState<string>(() =>
    consumeBootHashToken()
  )
  const [authState, setAuthState] = React.useState<"verifying-hash" | "authed" | "login">(() =>
    bootHashToken ? "verifying-hash" : getStoredToken() ? "authed" : "login"
  )
  const [bootAuthError, setBootAuthError] = React.useState("")
  const [bootCooldownSec, setBootCooldownSec] = React.useState(0)
  const [health, setHealth] = React.useState<GatewayHealth | null>(null)
  const [bootstrap, setBootstrap] = React.useState<OfficeBootstrapInfo | null>(null)
  const [preferredShell, setPreferredShell] = React.useState<PreferredShell>(readPreferredShell)

  const initialRoute = React.useMemo(
    () =>
      parseShellRoute(window.location.hash, {
        preferredShell,
        hasDevHistory: bootstrap?.hasLegacyDevHistory ?? false,
      }),
    // 仅作为首帧默认值，后续由 hashchange 与显式切换驱动
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  )
  const [activeShell, setActiveShell] = React.useState<ActiveShell>(initialRoute.shell)
  const [officeView, setOfficeView] = React.useState<OfficeView>(initialRoute.officeView)

  React.useEffect(() => {
    const stopWindowTracker = installWindowActivityTracker()
    const stopPowerBridge = installDesktopPowerBridge({
      onClearCaches: clearAvatarBlobCache,
    })
    return () => {
      stopPowerBridge()
      stopWindowTracker()
    }
  }, [])

  React.useEffect(() => {
    gatewayApi
      .health()
      .then((info) => setHealth(info))
      .catch(() => {})
  }, [])

  const handleLogout = React.useCallback(() => {
    consoleRealtime.disconnect()
    saveStoredToken("")
    selectRemoteNode(LOCAL_NODE_ID)
    clearAvatarBlobCache()
    resetGlobalAccountProfile()
    resetGatewayUpdateState()
    setBootstrap(null)
    setAuthState("login")
  }, [])

  React.useEffect(() => {
    setUnauthorizedHandler(() => {
      handleLogout()
    })
    return () => setUnauthorizedHandler(null)
  }, [handleLogout])

  // 登录后拉取 /office/bootstrap 与平台风格包（若无显式 hash 且服务端识别出老研发用户，则无感直进 /dev）
  React.useEffect(() => {
    if (authState !== "authed") return
    const controller = new AbortController()
    void refreshUiStylePacksFromServer()
    void fetchOfficeBootstrap(controller.signal).then((info) => {
      if (!info || controller.signal.aborted) return
      setBootstrap(info)
      if (info.builtinPlugins && Object.keys(info.builtinPlugins).length > 0) {
        syncBuiltinPluginsFromServer(info.builtinPlugins)
      }
      const effectivePref = preferredShell !== "unset" ? preferredShell : info.preferredShell
      const resolved = parseShellRoute(window.location.hash, {
        preferredShell: effectivePref,
        hasDevHistory: info.hasLegacyDevHistory,
      })
      setActiveShell(resolved.shell)
      setOfficeView(resolved.officeView)
    })
    return () => controller.abort()
  }, [authState, preferredShell])

  // 监听顶层 Hash 变化，支持 #/office/...、#/dev/... 与老研发 Hash 互通切换
  React.useEffect(() => {
    const onHash = () => {
      const parsed = parseShellRoute(window.location.hash, {
        preferredShell: preferredShell !== "unset" ? preferredShell : bootstrap?.preferredShell,
        hasDevHistory: bootstrap?.hasLegacyDevHistory ?? false,
      })
      setActiveShell(parsed.shell)
      setOfficeView(parsed.officeView)
    }
    window.addEventListener("hashchange", onHash)
    const onWorkspacePluginChange = (event: Event) => {
      const detail = (event as CustomEvent<WorkspacePluginChangeDetail>).detail
      if (!detail) return
      setPreferredShell(detail.preferredShell)
      const nextShell: ActiveShell = detail.preferredShell === "office" ? "office" : "dev"
      setActiveShell(nextShell)
      if (nextShell === "office") {
        setOfficeView("home")
      }
      if (detail.targetHash) {
        window.history.replaceState(null, "", detail.targetHash)
        window.dispatchEvent(new HashChangeEvent("hashchange"))
      }
    }
    window.addEventListener(WORKSPACE_PLUGIN_CHANGE_EVENT, onWorkspacePluginChange)
    return () => {
      window.removeEventListener("hashchange", onHash)
      window.removeEventListener(WORKSPACE_PLUGIN_CHANGE_EVENT, onWorkspacePluginChange)
    }
  }, [preferredShell, bootstrap?.preferredShell, bootstrap?.hasLegacyDevHistory])

  React.useEffect(() => {
    if (!bootHashToken || authState !== "verifying-hash") return
    let cancelled = false
    void (async () => {
      try {
        const resp = await gatewayApi.tokenLogin(bootHashToken)
        if (cancelled) return
        saveStoredToken(resp.token)
        if (resp.profile) setGlobalAccountProfile(resp.profile)
        setBootHashToken("")
        setBootAuthError("")
        setBootCooldownSec(0)
        setAuthState("authed")
      } catch (err) {
        if (cancelled) return
        setBootHashToken("")
        if (err instanceof GatewayApiError && err.status === 429) {
          const raw = err.details?.retryAfterSec
          const sec =
            typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? Math.ceil(raw) : 60
          setBootCooldownSec(sec)
          setBootAuthError("")
        } else if (err instanceof TypeError || /network|fetch|timeout|无法连接/i.test(String(err))) {
          setBootAuthError("无法连接网关，请检查网络或服务状态")
        } else {
          setBootAuthError("登录链接已失效，请重新获取访问令牌")
        }
        setAuthState("login")
      }
    })()
    return () => {
      cancelled = true
    }
  }, [bootHashToken, authState])

  const enterOffice = React.useCallback((view: OfficeView = "home") => {
    savePreferredShell("office")
    setPreferredShell("office")
    setOfficeView(view)
    setActiveShell("office")
    window.history.replaceState(null, "", buildOfficeHash(view))
    void updateOfficePreferences({ preferredShell: "office" }).catch(() => {})
  }, [])

  const enterDev = React.useCallback(() => {
    savePreferredShell("dev")
    setPreferredShell("dev")
    setActiveShell("dev")
    window.history.replaceState(null, "", buildDevHash("sessions"))
    void updateOfficePreferences({ preferredShell: "dev" }).catch(() => {})
  }, [])

  const handleSelectOfficeView = React.useCallback((view: OfficeView) => {
    setOfficeView(view)
    window.history.replaceState(null, "", buildOfficeHash(view))
  }, [])

  if (authState === "login" || authState === "verifying-hash") {
    return (
      <LoginScreen
        verifyingHash={authState === "verifying-hash"}
        initialError={bootAuthError}
        initialCooldownSec={bootCooldownSec}
        onSuccess={() => {
          setBootAuthError("")
          setBootCooldownSec(0)
          setAuthState("authed")
        }}
      />
    )
  }

  if (activeShell === "welcome") {
    return (
      <ConsoleViewBoundary fallback={<ShellFallback />}>
        <WelcomeGate onSelectOffice={() => enterOffice("home")} onSelectDev={enterDev} />
      </ConsoleViewBoundary>
    )
  }

  if (activeShell === "office") {
    return (
      <ConsoleViewBoundary fallback={<ShellFallback message="正在进入办公工作台…" />}>
        <React.Suspense fallback={<ShellFallback message="正在进入办公工作台…" />}>
          <OfficeShell
            activeView={officeView}
            onSelectView={handleSelectOfficeView}
            onSwitchToDev={enterDev}
            gatewayVersion={health?.gatewayVersion}
            onLogout={handleLogout}
            modelConfigured={bootstrap?.hasConfiguredModel ?? true}
            libreOfficeAvailable={bootstrap?.hostCapabilities.libreOfficeAvailable ?? true}
            pendingApprovalsCount={bootstrap?.pendingL3Count ?? 0}
          />
        </React.Suspense>
      </ConsoleViewBoundary>
    )
  }

  return (
    <ConsoleViewBoundary fallback={<ShellFallback />}>
      <DevShell health={health} onLogout={handleLogout} />
    </ConsoleViewBoundary>
  )
}

const loadMotionFeatures = () =>
  import("@/lib/motion-features").then((mod) => mod.default)

export function App() {
  React.useEffect(markConsoleReady, [])
  return (
    <MotionConfig reducedMotion="user">
      <LazyMotion features={loadMotionFeatures}>
        <I18nProvider>
          <ThemeProvider>
            <TooltipProvider>
              <Toaster>
                <DualShellRoot />
                <UiStylePackTrialBar />
              </Toaster>
            </TooltipProvider>
          </ThemeProvider>
        </I18nProvider>
      </LazyMotion>
    </MotionConfig>
  )
}

export default App
