import * as React from "react"
import {
  ArrowRightIcon,
  ChevronRightIcon,
  ExternalLinkIcon,
  EyeIcon,
  EyeOffIcon,
  PlugZapIcon,
} from "lucide-react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import {
  platformApi,
  type ProviderConfigItem,
  type ProviderTestResult,
  type VoiceServiceProtocol,
} from "@/lib/platform-api"
import { cn } from "@/lib/utils"
import {
  BAILIAN_VOICE_REGIONS,
  buildInitialVoiceDraft,
  buildVoiceProviderPayload,
  sanitizePastedSecret,
  SILICONFLOW_VOICE_QUICK_FILL,
  WAVE1_VOICE_SERVICE_PRESETS,
  type VoiceDraftState,
  type VoicePresetCardMeta,
} from "@/components/voice-providers/voice-provider-presets"

export interface VoiceProviderConfigModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** 新建时传入预设；编辑时传入 existingProvider */
  preset: VoicePresetCardMeta | null
  existingProvider?: ProviderConfigItem | null
  onSaved: (saved: ProviderConfigItem) => void
  onOpenVoiceSettings?: () => void
}

/**
 * 统一语音服务动态凭据配置表单：
 * - 新建态：480px 实底 Dialog（零毛玻璃）
 * - 编辑态：720px 实底 Sheet（仅「连接凭据 / 语音测试」2 Tab，彻底隐藏对话模型与扩展）
 * - 支持保存前草稿双项诚实探针、编辑态脱敏占位、未保存离开实底确认框、保存后跳转云语音设置。
 */
export function VoiceProviderConfigModal({
  open,
  onOpenChange,
  preset,
  existingProvider = null,
  onSaved,
  onOpenVoiceSettings,
}: VoiceProviderConfigModalProps) {
  const effectivePreset = React.useMemo<VoicePresetCardMeta>(() => {
    if (preset) return preset
    const proto: VoiceServiceProtocol = existingProvider?.voiceProtocol ?? "bailian"
    return (
      WAVE1_VOICE_SERVICE_PRESETS.find((p) => p.voiceProtocol === proto) ??
      WAVE1_VOICE_SERVICE_PRESETS[1]!
    )
  }, [existingProvider?.voiceProtocol, preset])

  const isEdit = Boolean(existingProvider)
  const protocol = effectivePreset.voiceProtocol

  const [editTab, setEditTab] = React.useState<"credentials" | "test">("credentials")
  const [draft, setDraft] = React.useState<VoiceDraftState>(() =>
    buildInitialVoiceDraft(effectivePreset, existingProvider)
  )
  const [initialSnapshot, setInitialSnapshot] = React.useState<string>("")
  const [showSecret, setShowSecret] = React.useState(false)
  const [advancedOpen, setAdvancedOpen] = React.useState(false)
  const [testing, setTesting] = React.useState(false)
  const [saving, setSaving] = React.useState(false)
  const [probeResult, setProbeResult] = React.useState<ProviderTestResult | null>(null)
  const [leaveConfirmOpen, setLeaveConfirmOpen] = React.useState(false)

  React.useEffect(() => {
    if (!open) return
    const next = buildInitialVoiceDraft(effectivePreset, existingProvider)
    setDraft(next)
    setInitialSnapshot(JSON.stringify(next))
    setEditTab("credentials")
    setShowSecret(false)
    setAdvancedOpen(false)
    setProbeResult(null)
    setLeaveConfirmOpen(false)
  }, [effectivePreset, existingProvider, open])

  const isDirty = open && JSON.stringify(draft) !== initialSnapshot
  const busy = testing || saving

  const requestClose = () => {
    if (busy) return
    if (isDirty) {
      setLeaveConfirmOpen(true)
      return
    }
    onOpenChange(false)
  }

  const buildPayload = (): Record<string, unknown> =>
    buildVoiceProviderPayload({
      draft,
      preset: effectivePreset,
      existingProvider,
    })

  const validateBeforeAction = (): string | null => {
    const cleanKey = sanitizePastedSecret(draft.apiKey)
    const hasSavedKey = Boolean(existingProvider?.hasApiKey || existingProvider?.hasAuthToken)
    if (!cleanKey && !hasSavedKey) {
      return protocol === "volcengine"
        ? "请先填写 Access Key / API Key"
        : "请先填写 API Key"
    }
    if (protocol === "openai-compatible" && !draft.baseUrl.trim()) {
      return "请先填写服务地址"
    }
    return null
  }

  const handleTest = async () => {
    if (busy) return
    const validationErr = validateBeforeAction()
    if (validationErr) {
      toast.add({ title: validationErr, type: "warning" })
      return
    }
    setTesting(true)
    setProbeResult(null)
    try {
      const payload = buildPayload()
      const res = existingProvider
        ? await platformApi.testProvider(existingProvider.id, payload)
        : await platformApi.testProviderDraft(payload)
      setProbeResult(res)
    } catch (err) {
      setProbeResult({
        ok: false,
        message:
          err instanceof Error && err.message
            ? err.message
            : "连接语音服务超时，请检查网络或凭据后重试",
      })
    } finally {
      setTesting(false)
    }
  }

  const handleSave = async () => {
    if (busy) return
    const validationErr = validateBeforeAction()
    if (validationErr) {
      toast.add({ title: validationErr, type: "warning" })
      return
    }
    setSaving(true)
    try {
      const payload = buildPayload()
      const resp = existingProvider
        ? await platformApi.updateProvider(existingProvider.id, payload)
        : await platformApi.createProvider(payload)
      const saved = resp.config
      if (!saved) {
        throw new Error("保存语音服务未返回配置详情，请刷新列表核对")
      }
      const savedLabel = saved.displayName || draft.displayName.trim() || "语音服务"
      onSaved(saved)
      onOpenChange(false)
      if (!existingProvider) {
        toast.add({
          title: `已启用「${savedLabel}」`,
          type: "success",
          ...(onOpenVoiceSettings
            ? {
                actionProps: {
                  children: "去语音设置选用 →",
                  onClick: onOpenVoiceSettings,
                },
              }
            : {}),
        })
      } else {
        toast.add({ title: `已保存「${savedLabel}」`, type: "success" })
      }
    } catch (err) {
      toast.add({
        title: err instanceof Error ? err.message : "保存语音服务失败，请稍后重试",
        type: "warning",
      })
    } finally {
      setSaving(false)
    }
  }

  const updateField = <K extends keyof VoiceDraftState>(key: K, val: VoiceDraftState[K]) => {
    setDraft((prev) => ({ ...prev, [key]: val }))
    setProbeResult(null)
  }

  const inputCls =
    "h-9 w-full rounded-[10px] bg-muted px-3 font-mono text-[12.5px] text-foreground outline-none transition-colors placeholder:font-sans placeholder:text-muted-foreground focus-visible:bg-card focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 max-sm:min-h-[44px]"

  const renderProbeBlock = () => {
    if (!probeResult) return null
    const asr = probeResult.details?.asr
    const tts = probeResult.details?.tts
    const partialOk = Boolean(asr?.ok || tts?.ok) && !(asr?.ok && tts?.ok)

    return (
      <div
        role={probeResult.ok ? "status" : "alert"}
        aria-live="polite"
        className="flex flex-col gap-2 rounded-[10px] bg-muted p-3 text-xs"
      >
        {asr || tts ? (
          <>
            {asr && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-foreground">语音识别</span>
                <span className="inline-flex items-center gap-1.5 tabular-nums">
                  <span
                    aria-hidden="true"
                    className={cn(
                      "size-1.5 rounded-full",
                      asr.ok
                        ? "bg-[var(--success)]"
                        : partialOk
                          ? "bg-[var(--warning-foreground)]"
                          : "bg-destructive"
                    )}
                  />
                  <span
                    className={
                      asr.ok
                        ? "text-[var(--success-foreground)]"
                        : partialOk
                          ? "text-[var(--warning-foreground)]"
                          : "text-[var(--destructive-foreground)]"
                    }
                  >
                    {asr.ok
                      ? `正常${asr.latencyMs ? ` · ${asr.latencyMs} ms` : ""}`
                      : asr.userMessage || asr.message || "检测未通过"}
                  </span>
                </span>
              </div>
            )}
            {tts && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-foreground">语音播报</span>
                <span className="inline-flex items-center gap-1.5 tabular-nums">
                  <span
                    aria-hidden="true"
                    className={cn(
                      "size-1.5 rounded-full",
                      tts.ok
                        ? "bg-[var(--success)]"
                        : partialOk
                          ? "bg-[var(--warning-foreground)]"
                          : "bg-destructive"
                    )}
                  />
                  <span
                    className={
                      tts.ok
                        ? "text-[var(--success-foreground)]"
                        : partialOk
                          ? "text-[var(--warning-foreground)]"
                          : "text-[var(--destructive-foreground)]"
                    }
                  >
                    {tts.ok
                      ? `正常${tts.latencyMs ? ` · ${tts.latencyMs} ms` : ""}`
                      : tts.userMessage || tts.message || "检测未通过"}
                  </span>
                </span>
              </div>
            )}
          </>
        ) : (
          <span
            className={
              probeResult.ok
                ? "text-[var(--success-foreground)]"
                : "text-[var(--destructive-foreground)]"
            }
          >
            {probeResult.message || (probeResult.ok ? "语音服务连通正常" : "检测未通过")}
          </span>
        )}
      </div>
    )
  }

  const renderCredentialsForm = () => (
    <div className="flex flex-col gap-3.5">
      {/* 兼容语音快捷填充芯片 */}
      {protocol === "openai-compatible" && (
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setDraft((prev) => ({
                ...prev,
                displayName: SILICONFLOW_VOICE_QUICK_FILL.displayName,
                baseUrl: SILICONFLOW_VOICE_QUICK_FILL.baseUrl,
                defaultAsrModel: SILICONFLOW_VOICE_QUICK_FILL.defaultAsrModel,
                defaultTtsModel: SILICONFLOW_VOICE_QUICK_FILL.defaultTtsModel,
                defaultVoiceId: SILICONFLOW_VOICE_QUICK_FILL.defaultVoiceId,
              }))
              setProbeResult(null)
            }}
            className="inline-flex h-8 items-center rounded-full bg-secondary px-3 text-xs font-medium text-foreground transition-colors hover:bg-accent max-sm:min-h-[44px]"
          >
            硅基流动
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setDraft((prev) => ({
                ...prev,
                displayName: "兼容语音服务",
                baseUrl: "",
                defaultAsrModel: "whisper-1",
                defaultTtsModel: "tts-1",
                defaultVoiceId: "alloy",
              }))
              setProbeResult(null)
            }}
            className="inline-flex h-8 items-center rounded-full bg-muted px-3 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground max-sm:min-h-[44px]"
          >
            自定义兼容接口
          </button>
        </div>
      )}

      {/* 兼容语音：服务地址置顶必填 */}
      {protocol === "openai-compatible" && (
        <label className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-foreground">服务地址</span>
          <input
            type="url"
            value={draft.baseUrl}
            disabled={busy}
            onChange={(e) => updateField("baseUrl", e.target.value)}
            placeholder="https://api.siliconflow.cn/v1"
            className={inputCls}
          />
        </label>
      )}

      {/* 主凭据密钥框（全厂商共用，编辑态脱敏占位） */}
      <label className="flex flex-col gap-1.5">
        <span className="text-xs font-medium text-foreground">
          {protocol === "volcengine" ? "Access Key / API Key" : "API Key"}
        </span>
        <div className="relative flex items-center">
          <input
            type={showSecret ? "text" : "password"}
            value={draft.apiKey}
            disabled={busy}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => updateField("apiKey", e.target.value)}
            onPaste={(e) => {
              const pasted = e.clipboardData.getData("text")
              if (pasted) {
                e.preventDefault()
                updateField("apiKey", sanitizePastedSecret(pasted))
              }
            }}
            placeholder={
              existingProvider?.hasApiKey
                ? "已保存凭据（留空保持不变）"
                : protocol === "volcengine"
                  ? "填写火山语音 Access Key 或 API Key"
                  : "sk-..."
            }
            className={cn(inputCls, "pr-10")}
          />
          <button
            type="button"
            aria-label={showSecret ? "隐藏凭据" : "显示凭据"}
            onClick={() => setShowSecret((v) => !v)}
            className="absolute right-1.5 inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:text-foreground max-sm:size-10"
          >
            {showSecret ? <EyeOffIcon className="size-3.5" /> : <EyeIcon className="size-3.5" />}
          </button>
        </div>
      </label>

      {/* 火山豆包：可选 AppID + 预填双列 Resource ID */}
      {protocol === "volcengine" && (
        <>
          <label className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-foreground">AppID（可选）</span>
            <input
              type="text"
              value={draft.appId}
              disabled={busy}
              onChange={(e) => updateField("appId", e.target.value)}
              placeholder="经典凭据模式填 AppID，新版单 Key 可留空"
              className={inputCls}
            />
          </label>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <label className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-foreground">播报 Resource ID</span>
              <input
                type="text"
                value={draft.ttsResourceId}
                disabled={busy}
                onChange={(e) => updateField("ttsResourceId", e.target.value)}
                placeholder="seed-tts-2.0"
                className={inputCls}
              />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-foreground">识别 Resource ID</span>
              <input
                type="text"
                value={draft.asrResourceId}
                disabled={busy}
                onChange={(e) => updateField("asrResourceId", e.target.value)}
                placeholder="volc.bigasr.auc_turbo"
                className={inputCls}
              />
            </label>
          </div>
        </>
      )}

      {/* 折叠区：高级选项 */}
      <div className="pt-0.5">
        <button
          type="button"
          aria-expanded={advancedOpen}
          onClick={() => setAdvancedOpen((v) => !v)}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground max-sm:min-h-[44px]"
        >
          <ChevronRightIcon
            className={cn("size-3.5 transition-transform duration-150", advancedOpen && "rotate-90")}
          />
          <span>高级选项</span>
        </button>

        {advancedOpen && (
          <div className="mt-3 flex flex-col gap-3 rounded-xl bg-muted/45 p-3.5">
            <label className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-foreground">显示名称</span>
              <input
                type="text"
                value={draft.displayName}
                disabled={busy}
                onChange={(e) => updateField("displayName", e.target.value)}
                placeholder={effectivePreset.defaultDisplayName}
                className={inputCls}
              />
            </label>

            {protocol !== "openai-compatible" && (
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-foreground">自定义服务地址</span>
                  {protocol === "bailian" ? (
                    <div className="flex items-center gap-1">
                      {BAILIAN_VOICE_REGIONS.map((reg) => (
                        <button
                          key={reg.id}
                          type="button"
                          onClick={() => updateField("baseUrl", reg.baseUrl)}
                          className="rounded-md bg-secondary px-2 py-0.5 text-[11px] font-medium text-foreground hover:bg-accent"
                        >
                          {reg.label}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => updateField("baseUrl", effectivePreset.defaultBaseUrl)}
                      className="text-[11px] text-muted-foreground hover:text-foreground"
                    >
                      恢复默认
                    </button>
                  )}
                </div>
                <input
                  type="url"
                  value={draft.baseUrl}
                  disabled={busy}
                  onChange={(e) => updateField("baseUrl", e.target.value)}
                  placeholder={effectivePreset.defaultBaseUrl}
                  className={inputCls}
                />
              </div>
            )}

            {protocol !== "volcengine" && (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <label className="flex flex-col gap-1.5">
                  <span className="text-xs font-medium text-foreground">默认识别模型</span>
                  <input
                    type="text"
                    value={draft.defaultAsrModel}
                    disabled={busy}
                    onChange={(e) => updateField("defaultAsrModel", e.target.value)}
                    placeholder={effectivePreset.defaults.defaultAsrModel || ""}
                    className={inputCls}
                  />
                </label>
                <label className="flex flex-col gap-1.5">
                  <span className="text-xs font-medium text-foreground">默认播报模型</span>
                  <input
                    type="text"
                    value={draft.defaultTtsModel}
                    disabled={busy}
                    onChange={(e) => updateField("defaultTtsModel", e.target.value)}
                    placeholder={effectivePreset.defaults.defaultTtsModel || ""}
                    className={inputCls}
                  />
                </label>
              </div>
            )}

            <label className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-foreground">默认音色 ID</span>
              <input
                type="text"
                value={draft.defaultVoiceId}
                disabled={busy}
                onChange={(e) => updateField("defaultVoiceId", e.target.value)}
                placeholder={effectivePreset.defaults.defaultVoiceId || "可选：官方或复刻音色 ID"}
                className={inputCls}
              />
            </label>
          </div>
        )}
      </div>

      {renderProbeBlock()}
    </div>
  )

  const footerActions = (
    <div className="flex items-center justify-end gap-2 border-t border-border/50 pt-3">
      <button
        type="button"
        disabled={busy}
        onClick={() => void handleTest()}
        className="inline-flex h-9 items-center gap-1.5 rounded-[10px] bg-secondary px-3.5 text-xs font-medium text-foreground transition-colors hover:bg-accent disabled:opacity-45 max-sm:min-h-[44px]"
      >
        {testing ? <Spinner className="size-3.5" /> : <PlugZapIcon className="size-3.5" />}
        <span>{testing ? "检测中…" : "测试连通性"}</span>
      </button>
      <button
        type="button"
        disabled={busy}
        onClick={() => void handleSave()}
        className="inline-flex h-9 items-center gap-1.5 rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-45 max-sm:min-h-[44px]"
      >
        {saving && <Spinner className="size-3.5" />}
        <span>{isEdit ? "保存更改" : "保存并启用"}</span>
      </button>
    </div>
  )

  return (
    <>
      {isEdit ? (
        <Sheet
          open={open}
          onOpenChange={(next) => {
            if (!next) requestClose()
          }}
        >
          <SheetContent
            disableBlur
            side="right"
            className="flex w-full flex-col gap-4 overflow-y-auto bg-background p-5 sm:max-w-[720px]"
          >
            <SheetHeader className="gap-2 border-b border-border/50 pb-3">
              <div className="flex items-center justify-between gap-2 pr-8">
                <SheetTitle className="text-base font-semibold">
                  {existingProvider?.displayName || effectivePreset.title}
                </SheetTitle>
                <a
                  href={effectivePreset.consoleUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
                >
                  <span>获取凭据</span>
                  <ExternalLinkIcon className="size-3" />
                </a>
              </div>
              <SheetDescription className="sr-only">编辑语音服务连接凭据与连通性测试</SheetDescription>

              <div className="inline-flex w-fit items-center rounded-[10px] bg-muted p-0.5">
                <button
                  type="button"
                  onClick={() => setEditTab("credentials")}
                  className={cn(
                    "inline-flex h-7 items-center rounded-[8px] px-3 text-xs font-medium max-sm:min-h-[40px]",
                    editTab === "credentials"
                      ? "bg-card font-semibold text-foreground shadow-2xs"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  连接凭据
                </button>
                <button
                  type="button"
                  onClick={() => setEditTab("test")}
                  className={cn(
                    "inline-flex h-7 items-center rounded-[8px] px-3 text-xs font-medium max-sm:min-h-[40px]",
                    editTab === "test"
                      ? "bg-card font-semibold text-foreground shadow-2xs"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  语音测试
                </button>
              </div>
            </SheetHeader>

            <div className="flex flex-1 flex-col gap-4">
              {editTab === "credentials" ? (
                <div className="rounded-2xl bg-card p-5 shadow-(shadow:--surface-shadow)">
                  {renderCredentialsForm()}
                </div>
              ) : (
                <div className="flex flex-col gap-4 rounded-2xl bg-card p-5 shadow-(shadow:--surface-shadow)">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-semibold">语音识别与播报探针</span>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleTest()}
                      className="inline-flex h-8 items-center gap-1.5 rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-45 max-sm:min-h-[44px]"
                    >
                      {testing ? <Spinner className="size-3.5" /> : <PlugZapIcon className="size-3.5" />}
                      <span>{testing ? "检测中…" : "开始检测"}</span>
                    </button>
                  </div>
                  {renderProbeBlock()}
                  {onOpenVoiceSettings && (
                    <button
                      type="button"
                      onClick={() => {
                        onOpenChange(false)
                        onOpenVoiceSettings()
                      }}
                      className="inline-flex h-8 w-fit items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground max-sm:min-h-[44px]"
                    >
                      <span>前往云语音设置</span>
                      <ArrowRightIcon className="size-3.5" />
                    </button>
                  )}
                </div>
              )}
            </div>

            {footerActions}
          </SheetContent>
        </Sheet>
      ) : (
        <Dialog
          open={open}
          onOpenChange={(next) => {
            if (!next) requestClose()
          }}
        >
          <DialogContent
            disableBlur
            className="w-[min(480px,calc(100vw-2rem))] rounded-2xl border-0 bg-card p-5 text-foreground shadow-xl ring-1 ring-border/70"
          >
            <DialogHeader className="gap-1">
              <div className="flex items-center justify-between gap-2 pr-6">
                <DialogTitle className="text-[15px] font-semibold">
                  {effectivePreset.title}
                </DialogTitle>
                <a
                  href={effectivePreset.consoleUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
                >
                  <span>获取凭据</span>
                  <ExternalLinkIcon className="size-3" />
                </a>
              </div>
              <DialogDescription className="sr-only">
                填写国内语音服务凭据并测试连通性
              </DialogDescription>
            </DialogHeader>

            <div className="max-h-[65dvh] overflow-y-auto py-1">{renderCredentialsForm()}</div>

            {footerActions}
          </DialogContent>
        </Dialog>
      )}

      {/* 未保存离开实底确认框（零毛玻璃） */}
      <Dialog open={leaveConfirmOpen} onOpenChange={setLeaveConfirmOpen}>
        <DialogContent
          disableBlur
          showCloseButton={false}
          className="w-[min(380px,calc(100vw-2rem))] rounded-2xl border-0 bg-card p-5 text-foreground shadow-xl ring-1 ring-border/70"
        >
          <DialogHeader className="gap-0">
            <DialogTitle className="text-[15px] font-semibold">放弃未保存的配置？</DialogTitle>
            <DialogDescription className="mt-2 text-[13px] text-muted-foreground">
              已填写的凭据与参数尚未保存，离开后将不会保留。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="mt-5 flex-row items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setLeaveConfirmOpen(false)}
              className="inline-flex h-9 items-center justify-center rounded-[10px] bg-secondary px-4 text-xs font-medium text-foreground hover:bg-accent max-sm:min-h-[44px]"
            >
              继续编辑
            </button>
            <button
              type="button"
              onClick={() => {
                setLeaveConfirmOpen(false)
                onOpenChange(false)
              }}
              className="office-danger-solid inline-flex h-9 items-center justify-center rounded-full px-4 text-xs font-semibold hover:opacity-90 max-sm:min-h-[44px]"
            >
              放弃
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
