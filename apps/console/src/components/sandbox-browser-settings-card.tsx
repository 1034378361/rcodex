import * as React from "react"
import { ChevronRightIcon, GlobeIcon, RefreshCwIcon, Trash2Icon } from "lucide-react"
import {
  SandboxConfirmDialogs,
  SandboxCopyableCommandRow,
  SandboxPullProgressPanel,
} from "@/components/sandbox-browser-settings-parts"
import {
  SandboxModeSelector,
  SandboxResourceFieldsGroup,
  SandboxSecretsEntryRow,
  SandboxSharedProfileRow,
} from "@/components/sandbox-browser-shared-sections"
import { SandboxBrowserSecretsDialog } from "@/components/sandbox-browser-secrets-dialog"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { toast } from "@/components/ui/toast"
import {
  computerUseSandboxApi,
  DEFAULT_SANDBOX_CPUS,
  DEFAULT_SANDBOX_IDLE_PAUSE_MIN,
  DEFAULT_SANDBOX_IDLE_STOP_MIN,
  DEFAULT_SANDBOX_IMAGE,
  DEFAULT_SANDBOX_MANIFEST_URL,
  DEFAULT_SANDBOX_MEMORY_MIB,
  extractBusyActiveSessionCount,
  isActivePullPhase,
  resolveSandboxMode,
  SANDBOX_DOCKER_START_COMMAND,
  SANDBOX_NET_INIT_COMMAND,
  sanitizeSandboxErrorMessage,
  validateSandboxManifestUrl,
  validateSandboxResourceDraft,
  type ComputerUseSettingsView,
  type DockerSandboxMode,
  type ImagePullSnapshot,
  type SandboxResourceDraft,
  type SandboxResourceErrors,
  type SandboxStatusView,
} from "@/lib/computer-use-sandbox-api"
import { cn } from "@/lib/utils"

/**
 * PRD-33 隔离浏览器沙箱统一设置卡片（研发态系统组件与办公态通用设置共享）。
 * 默认关闭态 0 环境探测请求、0 磁盘占用；开启后按需体检、下载导入与清理，全弹窗纯实底零毛玻璃。
 */
export function SandboxBrowserSettingsCard({
  surface = "dev",
}: {
  surface?: "dev" | "office"
}) {
  const isOffice = surface === "office"
  const [settings, setSettings] = React.useState<ComputerUseSettingsView | null>(null)
  const [initialLoading, setInitialLoading] = React.useState(true)
  const [toggling, setToggling] = React.useState(false)
  const [probing, setProbing] = React.useState(false)
  const [status, setStatus] = React.useState<SandboxStatusView | null>(null)
  const [pull, setPull] = React.useState<ImagePullSnapshot | null>(null)
  const [startingPull, setStartingPull] = React.useState(false)
  const [cancellingPull, setCancellingPull] = React.useState(false)
  const [deletingImage, setDeletingImage] = React.useState(false)

  const [advancedOpen, setAdvancedOpen] = React.useState(false)
  const [manifestDraft, setManifestDraft] = React.useState("")
  const [imageDraft, setImageDraft] = React.useState(DEFAULT_SANDBOX_IMAGE)
  const [resourceDraft, setResourceDraft] = React.useState<SandboxResourceDraft>({
    memoryMiB: String(DEFAULT_SANDBOX_MEMORY_MIB),
    cpus: String(DEFAULT_SANDBOX_CPUS),
    idlePauseMin: String(DEFAULT_SANDBOX_IDLE_PAUSE_MIN),
    idleStopMin: String(DEFAULT_SANDBOX_IDLE_STOP_MIN),
  })
  const [resourceErrors, setResourceErrors] = React.useState<SandboxResourceErrors>({})
  const [manifestError, setManifestError] = React.useState("")
  const [savingAdvanced, setSavingAdvanced] = React.useState(false)

  const [switchingToMode, setSwitchingToMode] = React.useState<DockerSandboxMode | null>(null)
  const [busyModeSwitch, setBusyModeSwitch] = React.useState<{
    targetMode: DockerSandboxMode
    count: number
  } | null>(null)
  const [busyAdvancedCount, setBusyAdvancedCount] = React.useState<number | null>(null)
  const [clearProfileOpen, setClearProfileOpen] = React.useState(false)
  const [clearingProfile, setClearingProfile] = React.useState(false)
  const [clearProfileBusyWarning, setClearProfileBusyWarning] = React.useState(false)
  const [secretsOpen, setSecretsOpen] = React.useState(false)
  const [secretsCount, setSecretsCount] = React.useState<number | null>(null)

  const [cleanDialogOpen, setCleanDialogOpen] = React.useState(false)
  const [busyCloseCount, setBusyCloseCount] = React.useState<number | null>(null)

  const syncDraftsFromSettings = React.useCallback((cfg: ComputerUseSettingsView) => {
    setManifestDraft(
      cfg.docker.manifestUrl === DEFAULT_SANDBOX_MANIFEST_URL ? "" : cfg.docker.manifestUrl
    )
    setImageDraft(cfg.docker.image || DEFAULT_SANDBOX_IMAGE)
    setResourceDraft({
      memoryMiB: String(cfg.docker.memoryMiB ?? DEFAULT_SANDBOX_MEMORY_MIB),
      cpus: String(cfg.docker.cpus ?? DEFAULT_SANDBOX_CPUS),
      idlePauseMin: String(
        cfg.docker.idlePauseSec
          ? Math.max(1, Math.round(cfg.docker.idlePauseSec / 60))
          : DEFAULT_SANDBOX_IDLE_PAUSE_MIN
      ),
      idleStopMin: String(
        cfg.docker.idleStopSec
          ? Math.max(5, Math.round(cfg.docker.idleStopSec / 60))
          : DEFAULT_SANDBOX_IDLE_STOP_MIN
      ),
    })
    setResourceErrors({})
    setManifestError("")
  }, [])

  const aliveRef = React.useRef(true)
  const prevPullPhaseRef = React.useRef<string>("idle")

  const probeEnvironment = React.useCallback(async (signal?: AbortSignal) => {
    setProbing(true)
    try {
      const snap = await computerUseSandboxApi.getStatus(signal)
      if (!aliveRef.current || signal?.aborted) return
      setStatus(snap)
      setPull(snap.pull)
      prevPullPhaseRef.current = snap.pull.phase
    } catch (err) {
      if (!aliveRef.current || signal?.aborted) return
      toast.add({
        title: sanitizeSandboxErrorMessage(err, "暂时无法检查运行环境，请稍后重试"),
        type: "warning",
      })
    } finally {
      if (aliveRef.current && !signal?.aborted) setProbing(false)
    }
  }, [])

  // 首屏仅读取轻量 settings；关闭态严禁主动调用 /sandbox/status
  React.useEffect(() => {
    aliveRef.current = true
    const ac = new AbortController()
    void (async () => {
      try {
        const cfg = await computerUseSandboxApi.getSettings(ac.signal)
        if (!aliveRef.current || ac.signal.aborted) return
        setSettings(cfg)
        syncDraftsFromSettings(cfg)
        if (cfg.enabled) {
          void probeEnvironment(ac.signal)
        }
      } catch {
        // 旧版网关或暂不可用时静默维持未开启态
      } finally {
        if (aliveRef.current && !ac.signal.aborted) setInitialLoading(false)
      }
    })()
    return () => {
      aliveRef.current = false
      ac.abort()
    }
  }, [probeEnvironment, syncDraftsFromSettings])

  const enabled = Boolean(settings?.enabled)
  const lockedByEnv = Boolean(settings?.lockedByEnv)
  const sandboxMode = resolveSandboxMode(settings?.docker)
  const activePull = isActivePullPhase(pull?.phase)

  // 下载/校验/导入进行中时每秒轮询 O(1) 纯内存进度接口，结束后自动刷新体检状态
  React.useEffect(() => {
    if (!enabled || !activePull) return
    const timer = window.setInterval(() => {
      void computerUseSandboxApi
        .getPullProgress()
        .then((snap) => {
          if (!aliveRef.current) return
          const prev = prevPullPhaseRef.current
          prevPullPhaseRef.current = snap.phase
          setPull(snap)
          if (prev !== snap.phase && (snap.phase === "ready" || snap.phase === "failed")) {
            void probeEnvironment()
            if (snap.phase === "ready") {
              toast.add({ title: "浏览器运行镜像已就绪", type: "success" })
            }
          }
        })
        .catch(() => {})
    }, 1000)
    return () => window.clearInterval(timer)
  }, [enabled, activePull, probeEnvironment])

  const handleToggleEnabled = async (nextEnabled: boolean, forceStopActive = false) => {
    if (toggling || lockedByEnv) return
    setToggling(true)
    try {
      const updated = await computerUseSandboxApi.patchSettings({
        enabled: nextEnabled,
        ...(forceStopActive ? { forceStopActive: true } : {}),
      })
      if (!aliveRef.current) return
      setSettings(updated)
      setBusyCloseCount(null)
      if (updated.enabled) {
        void probeEnvironment()
      } else {
        setStatus(null)
        setPull(null)
        setClearProfileBusyWarning(false)
        toast.add({ title: "已关闭浏览器沙箱", type: "info" })
      }
    } catch (err) {
      if (!aliveRef.current) return
      const busyCount = extractBusyActiveSessionCount(err)
      if (!nextEnabled && busyCount !== null) {
        setBusyCloseCount(busyCount)
      } else {
        toast.add({
          title: sanitizeSandboxErrorMessage(err, "更新沙箱开关失败，请稍后重试"),
          type: "warning",
        })
      }
    } finally {
      if (aliveRef.current) setToggling(false)
    }
  }

  const handleStartPull = async () => {
    if (startingPull || activePull) return
    setStartingPull(true)
    try {
      const snap = await computerUseSandboxApi.startPull()
      if (!aliveRef.current) return
      prevPullPhaseRef.current = snap.phase
      setPull(snap)
    } catch (err) {
      if (!aliveRef.current) return
      toast.add({
        title: sanitizeSandboxErrorMessage(err, "启动镜像下载失败，请稍后重试"),
        type: "warning",
      })
    } finally {
      if (aliveRef.current) setStartingPull(false)
    }
  }

  const handleCancelPull = async () => {
    if (cancellingPull) return
    setCancellingPull(true)
    try {
      const snap = await computerUseSandboxApi.cancelPull()
      if (!aliveRef.current) return
      prevPullPhaseRef.current = snap.phase
      setPull(snap)
      toast.add({ title: "已取消镜像下载", type: "info" })
    } catch (err) {
      if (!aliveRef.current) return
      toast.add({
        title: sanitizeSandboxErrorMessage(err, "取消下载失败，请稍后重试"),
        type: "warning",
      })
    } finally {
      if (aliveRef.current) setCancellingPull(false)
    }
  }

  const handleRequestCleanImage = () => {
    if (status && status.activeSessionCount > 0) {
      toast.add({
        title: "当前有浏览器沙箱任务运行中，请先停止任务后再清理镜像",
        type: "warning",
      })
      return
    }
    setCleanDialogOpen(true)
  }

  const handleConfirmCleanImage = async () => {
    if (deletingImage) return
    setDeletingImage(true)
    try {
      await computerUseSandboxApi.deleteImage()
      if (!aliveRef.current) return
      setCleanDialogOpen(false)
      toast.add({ title: "已清理本地沙箱镜像", type: "success" })
      void probeEnvironment()
    } catch (err) {
      if (!aliveRef.current) return
      setCleanDialogOpen(false)
      toast.add({
        title: sanitizeSandboxErrorMessage(err, "清理本地镜像失败，请稍后重试"),
        type: "warning",
      })
    } finally {
      if (aliveRef.current) setDeletingImage(false)
    }
  }

  const handleSwitchMode = async (
    nextMode: DockerSandboxMode,
    forceStopActive = false
  ) => {
    if (switchingToMode || toggling || lockedByEnv) return
    setSwitchingToMode(nextMode)
    setClearProfileBusyWarning(false)
    try {
      const updated = await computerUseSandboxApi.patchSettings({
        docker: { mode: nextMode },
        ...(forceStopActive ? { forceStopActive: true } : {}),
      })
      if (!aliveRef.current) return
      setSettings(updated)
      syncDraftsFromSettings(updated)
      setBusyModeSwitch(null)
      toast.add({
        title: forceStopActive ? "已停止活跃任务并切换模式" : "已切换浏览器运行模式",
        type: "success",
      })
      if (updated.enabled) void probeEnvironment()
    } catch (err) {
      if (!aliveRef.current) return
      const busyCount = extractBusyActiveSessionCount(err)
      if (!forceStopActive && busyCount !== null) {
        setBusyModeSwitch({ targetMode: nextMode, count: busyCount })
      } else {
        setBusyModeSwitch(null)
        toast.add({
          title: sanitizeSandboxErrorMessage(err, "切换运行模式失败，请稍后重试"),
          type: "warning",
        })
      }
    } finally {
      if (aliveRef.current) setSwitchingToMode(null)
    }
  }

  const handleConfirmClearProfile = async () => {
    if (clearingProfile) return
    setClearingProfile(true)
    try {
      await computerUseSandboxApi.clearSharedProfile()
      if (!aliveRef.current) return
      setClearProfileOpen(false)
      setClearProfileBusyWarning(false)
      toast.add({ title: "已清空共享登录状态", type: "success" })
    } catch (err) {
      if (!aliveRef.current) return
      setClearProfileOpen(false)
      const busyCount = extractBusyActiveSessionCount(err)
      if (busyCount !== null) {
        setClearProfileBusyWarning(true)
        toast.add({
          title: "当前有浏览器任务正在运行，请先结束正在使用浏览器的任务后再清空登录状态。",
          type: "warning",
        })
      } else {
        toast.add({
          title: sanitizeSandboxErrorMessage(err, "清空共享登录状态失败，请稍后重试"),
          type: "warning",
        })
      }
    } finally {
      if (aliveRef.current) setClearingProfile(false)
    }
  }

  const handleSaveAdvanced = async (forceStopActive = false) => {
    const check = validateSandboxManifestUrl(manifestDraft)
    const resCheck = validateSandboxResourceDraft(resourceDraft, sandboxMode)
    setManifestError(check.ok ? "" : check.message)
    setResourceErrors(resCheck.errors)
    if (!check.ok || !resCheck.ok) {
      return
    }
    const nextImage = imageDraft.trim() || DEFAULT_SANDBOX_IMAGE
    setSavingAdvanced(true)
    try {
      const updated = await computerUseSandboxApi.patchSettings({
        docker: {
          manifestUrl: check.value,
          image: nextImage,
          memoryMiB: resCheck.values.memoryMiB,
          cpus: resCheck.values.cpus,
          ...(sandboxMode === "shared"
            ? {
                idlePauseSec: resCheck.values.idlePauseSec,
                idleStopSec: resCheck.values.idleStopSec,
              }
            : {}),
        },
        ...(forceStopActive ? { forceStopActive: true } : {}),
      })
      if (!aliveRef.current) return
      setSettings(updated)
      syncDraftsFromSettings(updated)
      setBusyAdvancedCount(null)
      toast.add({ title: "高级设置已保存", type: "success" })
      if (updated.enabled) void probeEnvironment()
    } catch (err) {
      if (!aliveRef.current) return
      const busyCount = extractBusyActiveSessionCount(err)
      if (!forceStopActive && busyCount !== null) {
        setBusyAdvancedCount(busyCount)
      } else {
        setBusyAdvancedCount(null)
        toast.add({
          title: sanitizeSandboxErrorMessage(err, "保存高级设置失败，请检查填写内容"),
          type: "warning",
        })
      }
    } finally {
      if (aliveRef.current) setSavingAdvanced(false)
    }
  }

  const dockerOk = Boolean(status?.checks.dockerDaemon.ok)
  const networkOk = Boolean(status?.checks.network.ok)
  const imageOk = Boolean(status?.checks.image.ok)
  const guestBundleMissing = Boolean(status && !status.checks.guestBundle.ok)
  const showPullPanel = enabled && status !== null && (!imageOk || activePull || pull?.phase === "failed")

  const cardSurface = isOffice ? "office-card-surface" : "bg-card"
  const fgPrimary = isOffice ? "text-[var(--office-fg)]" : "text-foreground"
  const fgSecondary = isOffice ? "text-[var(--office-fg-secondary)]" : "text-foreground/80"
  const fgMuted = isOffice ? "text-[var(--office-fg-muted)]" : "text-muted-foreground"
  const hairlineBorder = isOffice ? "border-[var(--office-hairline)]" : "border-border/60"
  const mutedSurface = isOffice ? "bg-[var(--office-muted)]" : "bg-muted/60"
  const primaryBtn = isOffice
    ? "bg-[var(--office-primary)] text-[var(--office-primary-fg)]"
    : "bg-primary text-primary-foreground"

  const renderHeaderBadge = () => {
    if (initialLoading) {
      return (
        <span className={cn("inline-flex shrink-0 items-center gap-1.5 text-xs whitespace-nowrap", fgMuted)}>
          <Spinner className="size-3" />
          <span>读取中…</span>
        </span>
      )
    }
    if (!enabled) {
      return (
        <span className={cn("inline-flex shrink-0 items-center gap-1.5 text-xs whitespace-nowrap", fgMuted)}>
          <span className="size-1.5 rounded-full bg-current opacity-50" />
          <span>未开启</span>
        </span>
      )
    }
    if (probing && !status) {
      return (
        <span className={cn("inline-flex shrink-0 items-center gap-1.5 text-xs whitespace-nowrap", fgMuted)}>
          <Spinner className="size-3" />
          <span>检测中…</span>
        </span>
      )
    }
    if (status?.ready) {
      return (
        <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium whitespace-nowrap text-[var(--success-foreground)]">
          <span className="size-1.5 rounded-full bg-[var(--success)]" />
          <span>已就绪</span>
        </span>
      )
    }
    return (
      <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium whitespace-nowrap text-[var(--warning-foreground)]">
        <span className="size-1.5 rounded-full bg-[var(--warning)]" />
        <span>待初始化</span>
      </span>
    )
  }

  return (
    <section
      aria-label="浏览器沙箱"
      className={cn("flex flex-col gap-3 rounded-2xl p-5", cardSurface)}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2.5">
          <span
            aria-hidden="true"
            className={cn(
              "flex size-8 shrink-0 items-center justify-center rounded-[10px] transition-colors",
              enabled && status?.ready
                ? "bg-[var(--success-soft)] text-[var(--success-foreground)]"
                : cn(mutedSurface, fgSecondary)
            )}
          >
            <GlobeIcon className="size-4" />
          </span>
          <h3 className={cn("truncate text-sm font-semibold", fgPrimary)}>浏览器沙箱</h3>
          {renderHeaderBadge()}
          {lockedByEnv && (
            <span
              className={cn(
                "shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap",
                mutedSurface,
                fgMuted
              )}
            >
              由环境变量锁定
            </span>
          )}
        </div>

        <span className="inline-flex shrink-0 items-center justify-center max-sm:min-h-[44px] max-sm:min-w-[44px]">
          <Switch
            checked={enabled}
            disabled={initialLoading || lockedByEnv || toggling || switchingToMode !== null}
            onCheckedChange={(checked) => void handleToggleEnabled(Boolean(checked))}
            aria-label="开启浏览器沙箱"
          />
        </span>
      </div>

      <p className={cn("text-xs leading-relaxed", fgMuted)}>
        开启后供助手访问网页与操作页面，未开启不占用磁盘空间。
      </p>

      {enabled && (
        <div className={cn("mt-1 flex flex-col gap-3 border-t pt-4", hairlineBorder)}>
          <div className="flex items-center justify-between gap-2">
            <span className={cn("text-xs font-medium", fgMuted)}>运行环境检查</span>
            <button
              type="button"
              disabled={probing}
              onClick={() => void probeEnvironment()}
              className={cn(
                "inline-flex h-7 items-center gap-1 rounded-[10px] px-2 text-xs font-medium transition-colors disabled:opacity-50 max-sm:min-h-[44px]",
                fgSecondary,
                isOffice
                  ? "hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)]"
                  : "hover:bg-muted hover:text-foreground"
              )}
            >
              <RefreshCwIcon className={cn("size-3.5", probing && "animate-spin")} />
              <span>重新检测</span>
            </button>
          </div>

          {probing && !status ? (
            <div className={cn("flex items-center gap-2 py-3 text-xs", fgMuted)}>
              <Spinner className="size-3.5" />
              <span>正在检查本机运行环境…</span>
            </div>
          ) : status ? (
            <div
              className={cn(
                "divide-y rounded-[10px] px-3.5",
                isOffice
                  ? "divide-[var(--office-hairline)] bg-[var(--office-muted)]/55"
                  : "divide-border/60 bg-muted/55"
              )}
            >
              <div className="flex flex-col gap-2 py-3">
                <div className="flex items-center justify-between gap-3 text-[13px]">
                  <span className={cn("font-medium", fgPrimary)}>
                    {isOffice ? "本地运行环境" : "容器服务（Docker）"}
                  </span>
                  {dockerOk ? (
                    <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium whitespace-nowrap text-[var(--success-foreground)]">
                      <span className="size-1.5 rounded-full bg-[var(--success)]" />
                      <span>运行正常</span>
                    </span>
                  ) : (
                    <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium whitespace-nowrap text-[var(--destructive-foreground)]">
                      <span className="size-1.5 rounded-full bg-[var(--destructive)]" />
                      <span>未运行</span>
                    </span>
                  )}
                </div>
                {!dockerOk && (
                  <>
                    <p className={cn("text-xs leading-relaxed", fgSecondary)}>
                      请先启动本机容器服务，并确保当前服务账号具备调用权限。
                    </p>
                    <SandboxCopyableCommandRow command={SANDBOX_DOCKER_START_COMMAND} isOffice={isOffice} />
                  </>
                )}
              </div>

              <div className="flex flex-col gap-2 py-3">
                <div className="flex items-center justify-between gap-3 text-[13px]">
                  <span className={cn("font-medium", fgPrimary)}>网络隔离配置</span>
                  {networkOk ? (
                    <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium whitespace-nowrap text-[var(--success-foreground)]">
                      <span className="size-1.5 rounded-full bg-[var(--success)]" />
                      <span>已就绪</span>
                    </span>
                  ) : (
                    <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium whitespace-nowrap text-[var(--warning-foreground)]">
                      <span className="size-1.5 rounded-full bg-[var(--warning)]" />
                      <span>尚未初始化</span>
                    </span>
                  )}
                </div>
                {!networkOk && (
                  <>
                    <p className={cn("text-xs leading-relaxed", fgSecondary)}>
                      需在宿主机运行一次初始化命令以隔离内网访问。
                    </p>
                    <SandboxCopyableCommandRow command={SANDBOX_NET_INIT_COMMAND} isOffice={isOffice} />
                  </>
                )}
              </div>

              <div className="flex flex-col gap-2 py-3">
                <div className="flex items-center justify-between gap-3 text-[13px]">
                  <span className={cn("font-medium", fgPrimary)}>浏览器运行镜像</span>
                  {imageOk ? (
                    <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium whitespace-nowrap text-[var(--success-foreground)]">
                      <span className="size-1.5 rounded-full bg-[var(--success)]" />
                      <span>已就绪</span>
                    </span>
                  ) : (
                    <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium whitespace-nowrap tabular-nums text-[var(--warning-foreground)]">
                      <span className="size-1.5 rounded-full bg-[var(--warning)]" />
                      <span>尚未下载 · 约 455 MB</span>
                    </span>
                  )}
                </div>
              </div>
            </div>
          ) : null}

          {guestBundleMissing && (
            <div
              role="alert"
              className="rounded-[10px] bg-[var(--warning-soft)] px-3 py-2 text-xs text-[var(--warning-foreground)]"
            >
              缺少运行组件文件，请更新或重新安装服务程序后重试
            </div>
          )}

          {showPullPanel && (
            <SandboxPullProgressPanel
              isOffice={isOffice}
              dockerOk={dockerOk}
              pull={pull}
              activePull={activePull}
              startingPull={startingPull}
              cancellingPull={cancellingPull}
              probing={probing}
              onStartPull={() => void handleStartPull()}
              onCancelPull={() => void handleCancelPull()}
              onReprobe={() => void probeEnvironment()}
            />
          )}

          <SandboxModeSelector
            isOffice={isOffice}
            mode={sandboxMode}
            switchingTo={switchingToMode}
            disabled={lockedByEnv || toggling}
            onSelectMode={(next) => void handleSwitchMode(next)}
          />

          {sandboxMode === "shared" && (
            <SandboxSharedProfileRow
              isOffice={isOffice}
              clearing={clearingProfile}
              busyWarning={clearProfileBusyWarning}
              onRequestClear={() => {
                setClearProfileBusyWarning(false)
                setClearProfileOpen(true)
              }}
            />
          )}

          <SandboxSecretsEntryRow
            isOffice={isOffice}
            count={secretsCount}
            onOpenManage={() => setSecretsOpen(true)}
          />

          <div className={cn("flex flex-wrap items-center justify-between gap-2 border-t pt-3", hairlineBorder)}>
            <button
              type="button"
              aria-expanded={advancedOpen}
              onClick={() => setAdvancedOpen((v) => !v)}
              className={cn(
                "inline-flex h-8 items-center gap-1.5 rounded-[10px] px-2 text-xs font-medium transition-colors max-sm:min-h-[44px]",
                fgSecondary,
                isOffice
                  ? "hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)]"
                  : "hover:bg-muted hover:text-foreground"
              )}
            >
              <ChevronRightIcon
                className={cn("size-3.5 transition-transform", advancedOpen && "rotate-90")}
              />
              <span>高级设置</span>
            </button>

            {imageOk && !activePull && (
              <button
                type="button"
                onClick={handleRequestCleanImage}
                className={cn(
                  "inline-flex h-8 items-center gap-1.5 rounded-[10px] px-2.5 text-xs font-medium transition-colors hover:bg-[var(--destructive-soft)] hover:text-[var(--destructive-foreground)] max-sm:min-h-[44px]",
                  fgSecondary
                )}
              >
                <Trash2Icon className="size-3.5" />
                <span>清理本地镜像（约 1.6 GB）</span>
              </button>
            )}
          </div>

          {advancedOpen && (
            <div
              className={cn(
                "flex flex-col gap-4 rounded-[10px] p-3.5",
                isOffice ? "bg-[var(--office-muted)]/60" : "bg-muted/60"
              )}
            >
              <SandboxResourceFieldsGroup
                isOffice={isOffice}
                mode={sandboxMode}
                draft={resourceDraft}
                errors={resourceErrors}
                onChange={(patch) => {
                  const next = { ...resourceDraft, ...patch }
                  setResourceDraft(next)
                  if (Object.keys(resourceErrors).length > 0) {
                    setResourceErrors(validateSandboxResourceDraft(next, sandboxMode).errors)
                  }
                }}
                onBlurValidate={() => {
                  setResourceErrors(
                    validateSandboxResourceDraft(resourceDraft, sandboxMode).errors
                  )
                }}
              />

              <div className={cn("flex flex-col gap-3 border-t pt-3.5", hairlineBorder)}>
                <span className={cn("text-[11.5px] font-medium", fgMuted)}>镜像来源配置</span>
                <label className="flex flex-col gap-1.5">
                  <span className={cn("text-xs font-medium", fgSecondary)}>镜像包下载地址（选填）</span>
                  <input
                    type="url"
                    value={manifestDraft}
                    onChange={(e) => {
                      setManifestDraft(e.target.value)
                      if (manifestError) setManifestError("")
                    }}
                    onBlur={() => {
                      const check = validateSandboxManifestUrl(manifestDraft)
                      setManifestError(check.ok ? "" : check.message)
                    }}
                    placeholder="留空使用默认官方地址，仅支持 https://"
                    className={cn(
                      "h-9 w-full rounded-[10px] px-3 font-mono text-xs outline-none focus:ring-2 focus:ring-[var(--ring)] max-sm:min-h-[44px]",
                      isOffice
                        ? "bg-[var(--office-card)] text-[var(--office-fg)] shadow-[0_0_0_1px_var(--office-hairline)]"
                        : "border border-border/60 bg-background text-foreground"
                    )}
                  />
                  {manifestError && (
                    <span className="text-[11.5px] text-[var(--destructive-foreground)]">
                      {manifestError}
                    </span>
                  )}
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className={cn("text-xs font-medium", fgSecondary)}>本地镜像名称</span>
                  <input
                    type="text"
                    value={imageDraft}
                    onChange={(e) => setImageDraft(e.target.value)}
                    placeholder={DEFAULT_SANDBOX_IMAGE}
                    className={cn(
                      "h-9 w-full rounded-[10px] px-3 font-mono text-xs outline-none focus:ring-2 focus:ring-[var(--ring)] max-sm:min-h-[44px]",
                      isOffice
                        ? "bg-[var(--office-card)] text-[var(--office-fg)] shadow-[0_0_0_1px_var(--office-hairline)]"
                        : "border border-border/60 bg-background text-foreground"
                    )}
                  />
                </label>
              </div>

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setManifestDraft("")
                    setImageDraft(DEFAULT_SANDBOX_IMAGE)
                    setResourceDraft({
                      memoryMiB: String(DEFAULT_SANDBOX_MEMORY_MIB),
                      cpus: String(DEFAULT_SANDBOX_CPUS),
                      idlePauseMin: String(DEFAULT_SANDBOX_IDLE_PAUSE_MIN),
                      idleStopMin: String(DEFAULT_SANDBOX_IDLE_STOP_MIN),
                    })
                    setManifestError("")
                    setResourceErrors({})
                  }}
                  className={cn(
                    "inline-flex h-8 items-center justify-center rounded-[10px] px-3 text-xs font-medium transition-colors max-sm:min-h-[44px]",
                    isOffice
                      ? "bg-[var(--office-card)] text-[var(--office-fg)] hover:bg-[var(--office-hover)]"
                      : "bg-background text-foreground hover:bg-accent"
                  )}
                >
                  恢复默认
                </button>
                <button
                  type="button"
                  disabled={savingAdvanced}
                  onClick={() => void handleSaveAdvanced(false)}
                  className={cn(
                    "inline-flex h-8 items-center justify-center rounded-full px-4 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-45 max-sm:min-h-[44px]",
                    primaryBtn
                  )}
                >
                  {savingAdvanced ? "保存中…" : "保存高级设置"}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      <SandboxConfirmDialogs
        isOffice={isOffice}
        cleanDialogOpen={cleanDialogOpen}
        onCleanDialogOpenChange={setCleanDialogOpen}
        deletingImage={deletingImage}
        onConfirmCleanImage={() => void handleConfirmCleanImage()}
        busyCloseCount={busyCloseCount}
        onBusyCloseChange={setBusyCloseCount}
        toggling={toggling}
        onConfirmForceDisable={() => void handleToggleEnabled(false, true)}
        busyModeSwitch={busyModeSwitch}
        onBusyModeSwitchChange={setBusyModeSwitch}
        switchingMode={switchingToMode !== null}
        onConfirmForceModeSwitch={() => {
          if (busyModeSwitch) void handleSwitchMode(busyModeSwitch.targetMode, true)
        }}
        busyAdvancedCount={busyAdvancedCount}
        onBusyAdvancedChange={setBusyAdvancedCount}
        savingAdvanced={savingAdvanced}
        onConfirmForceAdvanced={() => void handleSaveAdvanced(true)}
        clearProfileOpen={clearProfileOpen}
        onClearProfileOpenChange={setClearProfileOpen}
        clearingProfile={clearingProfile}
        onConfirmClearProfile={() => void handleConfirmClearProfile()}
      />

      <SandboxBrowserSecretsDialog
        open={secretsOpen}
        isOffice={isOffice}
        onOpenChange={setSecretsOpen}
        onCountChange={setSecretsCount}
      />
    </section>
  )
}
