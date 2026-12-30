import * as React from "react"
import { SaveIcon } from "lucide-react"
import {
  ModelPickerPopover,
  useModelCatalog,
  type ModelPickerValue,
} from "@/components/model-picker-popover"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { gatewayApi, type BotGroupGlobalSettings } from "@/lib/gateway-api"
import { useI18n } from "@/lib/i18n"
import { platformApi, type SystemRuntimeSettings } from "@/lib/platform-api"
import { fetchProviderList, useProviderList } from "@/lib/provider-catalog-store"
import { cn } from "@/lib/utils"

const ACP_CONCURRENCY_PRESETS = [8, 16, 24, 32] as const
const BOTGROUP_DEFAULT_PER_BOT_CONCURRENCY = 3
const BOTGROUP_DEFAULT_GLOBAL_CONCURRENCY = 4
const BOTGROUP_MIN_PER_BOT_CONCURRENCY = 1
const BOTGROUP_MAX_PER_BOT_CONCURRENCY = 32
const BOTGROUP_MIN_GLOBAL_CONCURRENCY = 1
const BOTGROUP_MAX_GLOBAL_CONCURRENCY = 64
const BOTGROUP_CONCURRENCY_PRESETS = [1, 3, 4, 8] as const

/**
 * 研发态「运行策略」面板（按需加载，不阻塞首屏）：
 * 并发控制（CLI 并发上限 / 部署验收接力步数上限 / 群聊执行并发）+ 协作策略（群聊默认智能认领模型）。
 */
export function SettingsRuntimePanel({
  refreshSignal = 0,
  onDirtyChange,
}: {
  refreshSignal?: number
  onDirtyChange?: (dirty: boolean) => void
}) {
  const { isEnglish, t } = useI18n()
  const modelCatalog = useModelCatalog()
  const providers = useProviderList()

  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)
  const runtimeReadVersion = React.useRef(0)

  const [autoRouteVal, setAutoRouteVal] = React.useState<ModelPickerValue>({
    provider: "",
    providerConfigId: "",
    model: "",
  })
  const [savedAutoRoute, setSavedAutoRoute] = React.useState<ModelPickerValue>({
    provider: "",
    providerConfigId: "",
    model: "",
  })
  const [savingAutoRoute, setSavingAutoRoute] = React.useState(false)

  const [botGroupSettings, setBotGroupSettings] = React.useState<BotGroupGlobalSettings>({
    maxPerBotConcurrency: BOTGROUP_DEFAULT_PER_BOT_CONCURRENCY,
    maxGlobalConcurrency: BOTGROUP_DEFAULT_GLOBAL_CONCURRENCY,
  })
  const [perBotConcurrencyInput, setPerBotConcurrencyInput] = React.useState(
    String(BOTGROUP_DEFAULT_PER_BOT_CONCURRENCY)
  )
  const [globalConcurrencyInput, setGlobalConcurrencyInput] = React.useState(
    String(BOTGROUP_DEFAULT_GLOBAL_CONCURRENCY)
  )
  const [savingBotGroupConcurrency, setSavingBotGroupConcurrency] = React.useState(false)

  const [runtimeSettings, setRuntimeSettings] = React.useState<SystemRuntimeSettings>({
    acpMaxProcesses: 16,
    defaultAcpMaxProcesses: 16,
    minAcpMaxProcesses: 4,
    maxAcpMaxProcesses: 64,
    source: "default",
  })
  const [acpDraft, setAcpDraft] = React.useState<string | null>(null)
  const [hopsDraft, setHopsDraft] = React.useState<string | null>(null)
  const [savingRuntimeSettings, setSavingRuntimeSettings] = React.useState(false)
  const [savingHops, setSavingHops] = React.useState(false)
  const hopsHintId = React.useId()

  const loadRuntime = React.useCallback(async () => {
    const readVersion = ++runtimeReadVersion.current
    setLoading(true)
    setError(null)
    try {
      const [providerList, bgSettingsResp, rtSettingsResp] = await Promise.all([
        fetchProviderList(false).catch(() => []),
        gatewayApi.getBotGroupSettings().catch(() => null),
        platformApi.getSystemRuntimeSettings().catch(() => null),
      ])
      if (readVersion !== runtimeReadVersion.current) return
      if (bgSettingsResp?.settings) {
        const nextSettings = bgSettingsResp.settings
        setBotGroupSettings(nextSettings)
        setPerBotConcurrencyInput(
          String(nextSettings.maxPerBotConcurrency ?? BOTGROUP_DEFAULT_PER_BOT_CONCURRENCY)
        )
        setGlobalConcurrencyInput(
          String(nextSettings.maxGlobalConcurrency ?? BOTGROUP_DEFAULT_GLOBAL_CONCURRENCY)
        )
      }
      if (rtSettingsResp) {
        setRuntimeSettings(rtSettingsResp)
      }
      const savedProviderId = bgSettingsResp?.settings?.autoRouteProviderConfigId || ""
      const savedProvider = providerList.find((p) => p.id === savedProviderId)
      const nextAuto: ModelPickerValue = {
        provider: savedProvider?.sessionProvider || savedProvider?.type || "",
        providerConfigId: savedProviderId,
        model: bgSettingsResp?.settings?.autoRouteModel || "",
        reasoningEffort: bgSettingsResp?.settings?.autoRouteReasoningEffort || "",
      }
      setAutoRouteVal(nextAuto)
      setSavedAutoRoute(nextAuto)
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载运行策略失败，请稍后重试")
    } finally {
      setLoading(false)
    }
  }, [])

  React.useEffect(() => {
    void loadRuntime()
  }, [loadRuntime, refreshSignal])

  const acpMaxInput = acpDraft ?? String(runtimeSettings.acpMaxProcesses)
  const minAcp = runtimeSettings.minAcpMaxProcesses
  const maxAcp = runtimeSettings.maxAcpMaxProcesses
  const parsedAcpMax = Number(acpMaxInput.trim())
  const acpMaxValid =
    Number.isInteger(parsedAcpMax) && parsedAcpMax >= minAcp && parsedAcpMax <= maxAcp
  const acpMaxDirty = acpDraft !== null && parsedAcpMax !== runtimeSettings.acpMaxProcesses

  const supportsHops = typeof runtimeSettings.deployVerificationMaxHops === "number"
  const currentHops = runtimeSettings.deployVerificationMaxHops ?? 10
  const defaultHops = runtimeSettings.defaultDeployVerificationMaxHops ?? 10
  const minHops = runtimeSettings.minDeployVerificationMaxHops ?? 1
  const maxHops = runtimeSettings.maxDeployVerificationMaxHops ?? 50
  const hopsInput = hopsDraft ?? String(currentHops)
  const parsedHops = Number(hopsInput.trim())
  const hopsValid =
    Number.isInteger(parsedHops) && parsedHops >= minHops && parsedHops <= maxHops
  const hopsDirty = hopsDraft !== null && parsedHops !== currentHops

  const currentPerBotConcurrency =
    botGroupSettings.maxPerBotConcurrency ?? BOTGROUP_DEFAULT_PER_BOT_CONCURRENCY
  const currentGlobalConcurrency =
    botGroupSettings.maxGlobalConcurrency ?? BOTGROUP_DEFAULT_GLOBAL_CONCURRENCY
  const parsedPerBotConcurrency = Number(perBotConcurrencyInput.trim())
  const parsedGlobalConcurrency = Number(globalConcurrencyInput.trim())
  const perBotConcurrencyValid =
    Number.isInteger(parsedPerBotConcurrency) &&
    parsedPerBotConcurrency >= BOTGROUP_MIN_PER_BOT_CONCURRENCY &&
    parsedPerBotConcurrency <= BOTGROUP_MAX_PER_BOT_CONCURRENCY
  const globalConcurrencyValid =
    Number.isInteger(parsedGlobalConcurrency) &&
    parsedGlobalConcurrency >= BOTGROUP_MIN_GLOBAL_CONCURRENCY &&
    parsedGlobalConcurrency <= BOTGROUP_MAX_GLOBAL_CONCURRENCY
  const botGroupConcurrencyDirty =
    parsedPerBotConcurrency !== currentPerBotConcurrency ||
    parsedGlobalConcurrency !== currentGlobalConcurrency

  const autoRouteDirty =
    autoRouteVal.providerConfigId !== savedAutoRoute.providerConfigId ||
    (autoRouteVal.model || "") !== (savedAutoRoute.model || "") ||
    (autoRouteVal.reasoningEffort || "") !== (savedAutoRoute.reasoningEffort || "")

  const hasAnyDirty = acpMaxDirty || hopsDirty || botGroupConcurrencyDirty || autoRouteDirty

  React.useEffect(() => {
    onDirtyChange?.(hasAnyDirty)
  }, [hasAnyDirty, onDirtyChange])

  React.useEffect(() => {
    return () => {
      onDirtyChange?.(false)
    }
  }, [onDirtyChange])

  const editAcp = (value: string) => {
    setAcpDraft(value === String(runtimeSettings.acpMaxProcesses) ? null : value)
  }

  const handleSaveRuntimeSettings = async () => {
    if (savingRuntimeSettings) return
    if (!acpMaxValid) {
      toast.add({
        title: `请输入 ${minAcp} 至 ${maxAcp} 之间的整数`,
        type: "warning",
      })
      return
    }
    setSavingRuntimeSettings(true)
    try {
      const updated = await platformApi.updateSystemRuntimeSettings({
        acpMaxProcesses: parsedAcpMax,
      })
      runtimeReadVersion.current += 1
      setRuntimeSettings(updated)
      setAcpDraft(null)
      toast.add({ title: "CLI 并发上限已保存并生效", type: "success" })
    } catch (err) {
      toast.add({
        title: "保存失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setSavingRuntimeSettings(false)
    }
  }

  const handleSaveHops = async () => {
    if (savingHops || !supportsHops) return
    if (!hopsValid) {
      toast.add({
        title: t(`请输入 ${minHops} 至 ${maxHops} 之间的整数`),
        type: "warning",
      })
      return
    }
    setSavingHops(true)
    try {
      const updated = await platformApi.updateSystemRuntimeSettings({
        deployVerificationMaxHops: parsedHops,
      })
      runtimeReadVersion.current += 1
      setRuntimeSettings(updated)
      setHopsDraft(null)
      toast.add({ title: "部署验收接力步数上限已保存", type: "success" })
    } catch (err) {
      toast.add({
        title: "保存失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setSavingHops(false)
    }
  }

  const handleSaveBotGroupConcurrency = async () => {
    if (savingBotGroupConcurrency) return
    if (!perBotConcurrencyValid || !globalConcurrencyValid) {
      toast.add({ title: "请输入合法的群聊并发上限", type: "warning" })
      return
    }
    setSavingBotGroupConcurrency(true)
    try {
      const resp = await gatewayApi.updateBotGroupSettings({
        maxPerBotConcurrency: parsedPerBotConcurrency,
        maxGlobalConcurrency: parsedGlobalConcurrency,
      })
      setBotGroupSettings(resp.settings)
      setPerBotConcurrencyInput(
        String(resp.settings.maxPerBotConcurrency ?? BOTGROUP_DEFAULT_PER_BOT_CONCURRENCY)
      )
      setGlobalConcurrencyInput(
        String(resp.settings.maxGlobalConcurrency ?? BOTGROUP_DEFAULT_GLOBAL_CONCURRENCY)
      )
      toast.add({ title: "群聊执行并发已保存并生效", type: "success" })
    } catch (err) {
      toast.add({
        title: "保存失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setSavingBotGroupConcurrency(false)
    }
  }

  const handleSaveAutoRoute = async () => {
    if (savingAutoRoute) return
    setSavingAutoRoute(true)
    try {
      const resp = await gatewayApi.updateBotGroupSettings({
        autoRouteProviderConfigId: autoRouteVal.providerConfigId || null,
        autoRouteModel: autoRouteVal.providerConfigId ? autoRouteVal.model.trim() || null : null,
        autoRouteReasoningEffort: autoRouteVal.providerConfigId
          ? autoRouteVal.reasoningEffort || null
          : null,
      })
      const nextProviderId = resp.settings.autoRouteProviderConfigId || ""
      const nextProvider = providers.find((p) => p.id === nextProviderId)
      const nextAuto: ModelPickerValue = {
        provider: nextProvider?.sessionProvider || nextProvider?.type || "",
        providerConfigId: nextProviderId,
        model: resp.settings.autoRouteModel || "",
        reasoningEffort: resp.settings.autoRouteReasoningEffort || "",
      }
      setAutoRouteVal(nextAuto)
      setSavedAutoRoute(nextAuto)
      setBotGroupSettings(resp.settings)
      toast.add({ title: "群聊智能认领模型已保存", type: "success" })
    } catch (err) {
      toast.add({
        title: "保存失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setSavingAutoRoute(false)
    }
  }

  if (loading) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-32 w-full rounded-2xl" />
        <Skeleton className="h-44 w-full rounded-2xl" />
        <Skeleton className="h-36 w-full rounded-2xl" />
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-6">
      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--warning-soft)] px-4 py-2.5 text-xs text-[var(--warning-foreground)]"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadRuntime()}
            className="font-semibold underline underline-offset-2 max-sm:min-h-[44px]"
          >
            重试
          </button>
        </div>
      )}

      {/* 并发控制 */}
      <div data-settings-anchor="runtime-concurrency" className="flex flex-col gap-3 rounded-2xl">
        <h3 className="px-1 text-xs font-medium text-muted-foreground">并发控制</h3>

        {/* CLI 并发上限 */}
        <div className="flex flex-col gap-3 rounded-2xl tonal-surface p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="flex flex-col gap-0.5">
              <span className="text-sm font-semibold">CLI 并发上限</span>
              <span className="text-xs text-muted-foreground">
                限制 Antigravity / DevEco Code 同时运行数，调低不影响进行中的对话
              </span>
            </div>
            <span className="flex shrink-0 items-center gap-2">
              <span
                className={cn(
                  "inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium",
                  runtimeSettings.source === "default"
                    ? "bg-muted text-muted-foreground"
                    : "bg-[var(--success-soft)] text-[var(--success-foreground)]"
                )}
              >
                {runtimeSettings.source === "default" ? "默认" : "已自定义"}
              </span>
              <span className="font-mono text-xs text-muted-foreground tabular-nums">
                当前 {runtimeSettings.acpMaxProcesses} 路
              </span>
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5">
                <Input
                  type="number"
                  min={minAcp}
                  max={maxAcp}
                  step={1}
                  value={acpMaxInput}
                  disabled={savingRuntimeSettings}
                  onChange={(e) => editAcp(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && acpMaxDirty && !savingRuntimeSettings) {
                      e.preventDefault()
                      void handleSaveRuntimeSettings()
                    }
                  }}
                  aria-label="CLI 并发上限"
                  className="h-8 w-20 bg-background font-mono text-xs tabular-nums"
                />
                <span data-i18n-ignore="true" className="text-xs text-muted-foreground">
                  {isEnglish ? "slots" : "路"}
                </span>
              </div>

              <div className="flex items-center gap-1">
                {ACP_CONCURRENCY_PRESETS.map((preset) => {
                  const selected = parsedAcpMax === preset
                  return (
                    <Button
                      key={preset}
                      type="button"
                      size="xs"
                      variant={selected ? "secondary" : "ghost"}
                      disabled={savingRuntimeSettings}
                      onClick={() => editAcp(String(preset))}
                      className="tabular-nums"
                    >
                      {preset}
                    </Button>
                  )
                })}
              </div>
            </div>

            <Button
              type="button"
              size="sm"
              disabled={savingRuntimeSettings || !acpMaxDirty}
              onClick={() => void handleSaveRuntimeSettings()}
            >
              {savingRuntimeSettings ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <SaveIcon data-icon="inline-start" />
              )}
              保存配置
            </Button>
          </div>

          {!acpMaxValid ? (
            <p className="text-[11px] text-destructive">
              请输入 {minAcp} 至 {maxAcp} 之间的整数。
            </p>
          ) : (
            <p className="text-[11px] text-muted-foreground">
              可调范围 {minAcp} ~ {maxAcp}（默认 {runtimeSettings.defaultAcpMaxProcesses}{" "}
              路）；单路 CLI 进程约占 150~350 MB 内存，请结合宿主机内存按需设置。
            </p>
          )}
        </div>

        {/* 部署验收接力步数上限 */}
        {supportsHops && (
          <form
            className="flex min-w-0 flex-col gap-3 rounded-2xl tonal-surface p-4"
            noValidate
            onSubmit={(event) => {
              event.preventDefault()
              void handleSaveHops()
            }}
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex min-w-0 flex-col gap-0.5">
                <label htmlFor="deploy-verification-hops" className="text-sm font-semibold">
                  部署验收接力步数上限
                </label>
                <span className="text-xs text-muted-foreground">
                  仅影响部署重启后的自动验收，不改变普通群聊的接力上限。
                </span>
              </div>
              <span
                className="shrink-0 font-mono text-xs text-muted-foreground tabular-nums"
                aria-live="polite"
              >
                {t(`当前 ${currentHops} 步`)}
              </span>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1.5">
                <Input
                  id="deploy-verification-hops"
                  type="number"
                  inputMode="numeric"
                  min={minHops}
                  max={maxHops}
                  step={1}
                  value={hopsInput}
                  disabled={savingHops}
                  onChange={(e) =>
                    setHopsDraft(e.target.value === String(currentHops) ? null : e.target.value)
                  }
                  aria-invalid={!hopsValid}
                  aria-describedby={hopsHintId}
                  className="h-8 w-20 bg-background font-mono text-xs tabular-nums"
                />
                <span data-i18n-ignore="true" className="text-xs text-muted-foreground">
                  {isEnglish ? (parsedHops === 1 ? "step" : "steps") : "步"}
                </span>
              </div>
              <Button type="submit" size="sm" disabled={savingHops || !hopsDirty}>
                {savingHops ? (
                  <Spinner data-icon="inline-start" />
                ) : (
                  <SaveIcon data-icon="inline-start" />
                )}
                保存配置
              </Button>
            </div>
            <p
              id={hopsHintId}
              aria-live="polite"
              className={cn(
                "text-[11px]",
                hopsValid ? "text-muted-foreground" : "text-destructive"
              )}
            >
              {hopsValid
                ? t(`可调范围 ${minHops} ~ ${maxHops}（默认 ${defaultHops} 步）。`)
                : t(`请输入 ${minHops} 至 ${maxHops} 之间的整数。`)}
            </p>
          </form>
        )}

        {/* 群聊执行并发 */}
        <div className="flex flex-col gap-4 rounded-2xl tonal-surface p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="flex flex-col gap-0.5">
              <span className="text-sm font-semibold">群聊执行并发</span>
              <span className="text-xs text-muted-foreground">
                控制同一智能体跨群以及所有群聊合计的同时执行数，保存后立即生效
              </span>
            </div>
            <span
              data-i18n-ignore="true"
              className="shrink-0 font-mono text-xs text-muted-foreground tabular-nums"
            >
              {isEnglish
                ? `Current ${currentPerBotConcurrency} / ${currentGlobalConcurrency} slots`
                : `当前 ${currentPerBotConcurrency} / ${currentGlobalConcurrency} 路`}
            </span>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-2">
              <Label htmlFor="botgroup-per-bot-concurrency">单智能体跨群最大并发</Label>
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  id="botgroup-per-bot-concurrency"
                  type="number"
                  min={BOTGROUP_MIN_PER_BOT_CONCURRENCY}
                  max={BOTGROUP_MAX_PER_BOT_CONCURRENCY}
                  step={1}
                  value={perBotConcurrencyInput}
                  disabled={savingBotGroupConcurrency}
                  onChange={(e) => setPerBotConcurrencyInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (
                      e.key === "Enter" &&
                      botGroupConcurrencyDirty &&
                      !savingBotGroupConcurrency
                    ) {
                      e.preventDefault()
                      void handleSaveBotGroupConcurrency()
                    }
                  }}
                  aria-label="单智能体跨群最大并发"
                  className="h-8 w-20 bg-background font-mono text-xs tabular-nums"
                />
                <span data-i18n-ignore="true" className="text-xs text-muted-foreground">
                  {isEnglish ? "slots" : "路"}
                </span>
              </div>
              {!perBotConcurrencyValid && (
                <p className="text-[11px] text-destructive">
                  请输入 {BOTGROUP_MIN_PER_BOT_CONCURRENCY} 至 {BOTGROUP_MAX_PER_BOT_CONCURRENCY}{" "}
                  之间的整数。
                </p>
              )}
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor="botgroup-global-concurrency">全局群聊最大并发</Label>
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  id="botgroup-global-concurrency"
                  type="number"
                  min={BOTGROUP_MIN_GLOBAL_CONCURRENCY}
                  max={BOTGROUP_MAX_GLOBAL_CONCURRENCY}
                  step={1}
                  value={globalConcurrencyInput}
                  disabled={savingBotGroupConcurrency}
                  onChange={(e) => setGlobalConcurrencyInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (
                      e.key === "Enter" &&
                      botGroupConcurrencyDirty &&
                      !savingBotGroupConcurrency
                    ) {
                      e.preventDefault()
                      void handleSaveBotGroupConcurrency()
                    }
                  }}
                  aria-label="全局群聊最大并发"
                  className="h-8 w-20 bg-background font-mono text-xs tabular-nums"
                />
                <span data-i18n-ignore="true" className="text-xs text-muted-foreground">
                  {isEnglish ? "slots" : "路"}
                </span>
              </div>
              {!globalConcurrencyValid && (
                <p className="text-[11px] text-destructive">
                  请输入 {BOTGROUP_MIN_GLOBAL_CONCURRENCY} 至 {BOTGROUP_MAX_GLOBAL_CONCURRENCY}{" "}
                  之间的整数。
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/70 pt-3">
            <div className="flex items-center gap-1">
              {BOTGROUP_CONCURRENCY_PRESETS.map((preset) => {
                const selected =
                  parsedPerBotConcurrency === preset && parsedGlobalConcurrency === preset
                return (
                  <Button
                    key={preset}
                    type="button"
                    size="xs"
                    variant={selected ? "secondary" : "ghost"}
                    disabled={savingBotGroupConcurrency}
                    onClick={() => {
                      setPerBotConcurrencyInput(String(preset))
                      setGlobalConcurrencyInput(String(preset))
                    }}
                    className="tabular-nums"
                  >
                    {preset}
                  </Button>
                )
              })}
            </div>
            <Button
              type="button"
              size="sm"
              disabled={savingBotGroupConcurrency || !botGroupConcurrencyDirty}
              onClick={() => void handleSaveBotGroupConcurrency()}
            >
              {savingBotGroupConcurrency ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <SaveIcon data-icon="inline-start" />
              )}
              保存配置
            </Button>
          </div>
        </div>
      </div>

      {/* 协作策略 */}
      <div data-settings-anchor="runtime-autoroute" className="flex flex-col gap-3 rounded-2xl">
        <h3 className="px-1 text-xs font-medium text-muted-foreground">协作策略</h3>
        <div className="flex flex-col gap-4 rounded-2xl tonal-surface p-4">
          <div className="flex flex-col gap-1">
            <h4 className="text-sm font-semibold">群聊默认智能认领模型</h4>
            <p className="text-xs text-muted-foreground">
              未 @ 成员时的默认接活模型（单个群可在「编辑群」覆盖）
            </p>
          </div>

          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <ModelPickerPopover
                catalog={modelCatalog}
                value={autoRouteVal}
                onChange={setAutoRouteVal}
                placeholder="不启用轻量模型（默认由群 Lead 接手）"
                showRuntimeControls
                triggerVariant="outline"
              />
              {Boolean(autoRouteVal.providerConfigId || autoRouteVal.model) && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    setAutoRouteVal({ provider: "", providerConfigId: "", model: "" })
                  }
                >
                  清除设置
                </Button>
              )}
            </div>
            {(() => {
              const selected = providers.find((p) => p.id === autoRouteVal.providerConfigId)
              if (selected && !selected.baseUrl) {
                return (
                  <p className="text-[11px] text-warning-foreground">
                    「{selected.displayName || selected.id}
                    」为本地引擎模型源，建议优先选择带 API 地址的模型源以获得秒级认领响应。
                  </p>
                )
              }
              return null
            })()}
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-border/70 pt-3">
            <Button
              type="button"
              size="sm"
              disabled={savingAutoRoute}
              onClick={() => void handleSaveAutoRoute()}
            >
              {savingAutoRoute ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <SaveIcon data-icon="inline-start" />
              )}
              保存设置
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
