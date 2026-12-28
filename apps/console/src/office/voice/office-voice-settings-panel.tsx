import * as React from "react"
import {
  ChevronRightIcon,
  PlusIcon,
  SparklesIcon,
  XIcon,
  ArrowRightIcon,
} from "lucide-react"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { toast } from "@/components/ui/toast"
import { useModelCatalogState, useProviderListState } from "@/lib/provider-catalog-store"
import {
  addOfficeHotword,
  autoSetupOfficeVoice,
  fetchOfficeVoicePresets,
  removeOfficeHotword,
  saveOfficeVoiceConfig,
  testOfficeVoiceConnection,
  type OfficeVoiceConfig,
  type OfficeVoicePresetOption,
  type OfficeVoiceTestResult,
} from "@/office/office-api"
import { resolveVoicePresetsForProtocol } from "@/components/voice-providers/voice-provider-presets"
import { previewOfficeTtsBlobUrl } from "@/office/voice/office-voice-api"
import {
  emitOfficeVoicePreviewStarted,
  getSavedLocalTtsVoiceUri,
  saveLocalTtsVoiceUri,
  type SortedLocalVoiceEntry,
} from "@/office/voice/office-local-voices"
import {
  OfficeVoicePresetSection,
  useLocalChineseVoices,
} from "@/office/voice/office-local-voice-section"
import {
  OFFICE_VOICE_RECORDING_START_EVENT,
  publishOfficeVoiceConfig,
  useOfficeVoiceStatus,
} from "@/office/voice/use-office-voice-status"
import {
  buildVoiceProviderEntries,
  getVoiceProviderHealthReason,
  resolveSelectedVoiceProvider,
  resolveSyncedTtsModel,
  resolveVoiceProtocolForEntry,
} from "@/office/voice/voice-provider-model-helpers"
import { VoiceProviderModelPicker } from "@/office/voice/voice-provider-model-picker"
import { cn } from "@/lib/utils"

const FALLBACK_VOICE_PRESETS: OfficeVoicePresetOption[] = [
  { id: "longxiaochun", label: "知性女声", desc: "清晰自然", protocol: "bailian" },
  { id: "longwan", label: "温和女声", desc: "亲和从容", protocol: "bailian" },
  { id: "longcheng", label: "沉稳男声", desc: "专业干练", protocol: "bailian" },
]

/**
 * 极简化「云语音与热词」独立设置面板（遵循 UI-26d 规范）：
 * - 顶部语音就绪状态卡 + 唯一主钮「一键自动配置」；
 * - 中文音色卡片 + 独立「试听」三态钮（鉴权 Blob 请求 preview-tts，未配云 TTS 自动兜底本机试听）；
 * - 音色/语速/语言/3 项习惯开关/热词全部即时自动保存并轻提示「已自动保存」；
 * - 英文模型名与双项连通检测默认折叠进「高级模型设置」。
 */
export function OfficeVoiceSettingsPanel({
  embedded,
  onOpenProviders,
}: {
  embedded?: "dev" | "office"
  onOpenProviders: () => void
}) {
  const cardSurface = embedded
    ? embedded === "office" ? "bg-[var(--office-card)]" : "bg-card"
    : "office-card-surface"
  const catalogState = useModelCatalogState()
  const providerListState = useProviderListState()
  const { config: sharedConfig, refresh: refreshVoice } = useOfficeVoiceStatus()

  const providersLoaded = catalogState.loaded && providerListState.loaded

  const voiceProviderEntries = React.useMemo(
    () => buildVoiceProviderEntries(catalogState.catalog, providerListState.providers),
    [catalogState.catalog, providerListState.providers]
  )

  const [voiceConfig, setVoiceConfig] = React.useState<OfficeVoiceConfig>(
    sharedConfig ?? {
      configured: false,
      asrModel: "",
      ttsModel: "",
      voiceId: "",
      speed: 1,
      autoPolish: true,
      asrLanguage: "zh-CN",
      hotwords: [],
    }
  )

  const [asrProviderDraft, setAsrProviderDraft] = React.useState("")
  const [asrModelDraft, setAsrModelDraft] = React.useState("")
  const [ttsProviderDraft, setTtsProviderDraft] = React.useState("")
  const [ttsModelDraft, setTtsModelDraft] = React.useState("")
  const [voiceIdDraft, setVoiceIdDraft] = React.useState("")
  const [voiceSpeedDraft, setVoiceSpeedDraft] = React.useState(1)
  const [voiceLangDraft, setVoiceLangDraft] = React.useState<"zh-CN" | "en-US" | "auto">("zh-CN")
  const [voiceAutoPolishDraft, setVoiceAutoPolishDraft] = React.useState(true)
  const [directSendVoiceDraft, setDirectSendVoiceDraft] = React.useState(false)
  const [defaultMuteVoiceDraft, setDefaultMuteVoiceDraft] = React.useState(true)
  const [newHotword, setNewHotword] = React.useState("")

  const [autoSettingUp, setAutoSettingUp] = React.useState(false)
  const [savingAdvanced, setSavingAdvanced] = React.useState(false)
  const [testingVoice, setTestingVoice] = React.useState(false)
  const [testResult, setTestResult] = React.useState<OfficeVoiceTestResult | null>(null)
  const [advancedOpen, setAdvancedOpen] = React.useState(false)
  const [savedToastVisible, setSavedToastVisible] = React.useState(false)
  const [asrFieldError, setAsrFieldError] = React.useState<string | null>(null)
  const [ttsFieldError, setTtsFieldError] = React.useState<string | null>(null)
  const [serverVoicePresets, setServerVoicePresets] = React.useState<OfficeVoicePresetOption[]>([])
  const [customVoiceIdDraft, setCustomVoiceIdDraft] = React.useState("")

  React.useEffect(() => {
    let active = true
    void fetchOfficeVoicePresets().then((res) => {
      if (active && res.voicePresets.length > 0) {
        setServerVoicePresets(res.voicePresets)
      }
    })
    return () => {
      active = false
    }
  }, [])

  const asrTriggerRef = React.useRef<HTMLButtonElement | null>(null)
  const ttsTriggerRef = React.useRef<HTMLButtonElement | null>(null)
  const advancedSectionRef = React.useRef<HTMLElement | null>(null)
  const localVoices = useLocalChineseVoices()
  const [localVoiceUriDraft, setLocalVoiceUriDraft] = React.useState<string>(() =>
    getSavedLocalTtsVoiceUri()
  )

  // 音色试听状态（三态：idle / loading / playing）
  const [previewState, setPreviewState] = React.useState<{
    voiceId: string
    status: "loading" | "playing"
  } | null>(null)
  const previewAbortRef = React.useRef<AbortController | null>(null)
  const previewAudioRef = React.useRef<HTMLAudioElement | null>(null)
  const previewUrlRef = React.useRef<string | null>(null)
  const previewSeqRef = React.useRef(0)
  const savedTimerRef = React.useRef<number | null>(null)

  const syncFromConfig = React.useCallback((data: OfficeVoiceConfig) => {
    setVoiceConfig(data)
    setAsrProviderDraft(data.asrProviderConfigId || "")
    setAsrModelDraft(data.asrModel || "")
    setTtsProviderDraft(data.ttsProviderConfigId || "")
    setTtsModelDraft(data.ttsModel || "")
    setVoiceIdDraft(data.voiceId || "")
    setVoiceSpeedDraft(
      typeof data.speed === "number" ? Math.max(0.75, Math.min(1.5, data.speed)) : 1
    )
    setVoiceLangDraft(data.asrLanguage || "zh-CN")
    setVoiceAutoPolishDraft(Boolean(data.autoPolish))
    setDirectSendVoiceDraft(Boolean(data.directSendVoice))
    setDefaultMuteVoiceDraft(data.defaultMuteVoice !== false)
  }, [])

  React.useEffect(() => {
    if (sharedConfig) syncFromConfig(sharedConfig)
  }, [sharedConfig, syncFromConfig])

  React.useEffect(() => {
    void refreshVoice().then((latest) => {
      if (latest) syncFromConfig(latest)
    })
  }, [refreshVoice, syncFromConfig])

  const stopPreview = React.useCallback(() => {
    previewSeqRef.current += 1
    previewAbortRef.current?.abort()
    previewAbortRef.current = null
    if (previewAudioRef.current) {
      previewAudioRef.current.pause()
      previewAudioRef.current = null
    }
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current)
      previewUrlRef.current = null
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel()
      } catch {
        // 忽略
      }
    }
    setPreviewState(null)
  }, [])

  // 播录互斥：用户开始录音时立即停止音色试听
  React.useEffect(() => {
    const onRecStart = () => stopPreview()
    window.addEventListener(OFFICE_VOICE_RECORDING_START_EVENT, onRecStart)
    return () => {
      window.removeEventListener(OFFICE_VOICE_RECORDING_START_EVENT, onRecStart)
      stopPreview()
      if (savedTimerRef.current !== null) {
        window.clearTimeout(savedTimerRef.current)
      }
    }
  }, [stopPreview])

  const flashAutoSaved = React.useCallback(() => {
    setSavedToastVisible(true)
    if (savedTimerRef.current !== null) {
      window.clearTimeout(savedTimerRef.current)
    }
    savedTimerRef.current = window.setTimeout(() => {
      setSavedToastVisible(false)
      savedTimerRef.current = null
    }, 1800)
  }, [])

  const persistPatchImmediately = React.useCallback(
    async (patch: Parameters<typeof saveOfficeVoiceConfig>[0]) => {
      try {
        const updated = await saveOfficeVoiceConfig(patch)
        if (updated) {
          syncFromConfig(updated)
          publishOfficeVoiceConfig(updated)
          flashAutoSaved()
        }
      } catch {
        toast.add({ title: "保存偏好失败，请稍后重试", type: "warning" })
      }
    },
    [flashAutoSaved, syncFromConfig]
  )

  const handleAutoSetup = async () => {
    if (autoSettingUp) return
    setAutoSettingUp(true)
    try {
      const res = await autoSetupOfficeVoice()
      if (res?.config) {
        syncFromConfig(res.config)
        publishOfficeVoiceConfig(res.config)
        toast.add({
          title: res.appliedProviderLabel
            ? `已自动配好语音服务（${res.appliedProviderLabel}）`
            : "语音服务已自动配好",
          type: "success",
        })
      } else {
        toast.add({ title: "未能自动匹配语音服务，请展开高级设置确认", type: "warning" })
      }
    } catch {
      toast.add({ title: "自动配置未成功，请确认已启用支持语音的模型服务", type: "warning" })
    } finally {
      setAutoSettingUp(false)
    }
  }

  const asrSelectedProvider = React.useMemo(
    () =>
      resolveSelectedVoiceProvider(
        asrProviderDraft,
        voiceProviderEntries,
        voiceConfig.asrProviderLabel
      ),
    [asrProviderDraft, voiceConfig.asrProviderLabel, voiceProviderEntries]
  )

  const ttsSelectedProvider = React.useMemo(
    () =>
      resolveSelectedVoiceProvider(
        ttsProviderDraft,
        voiceProviderEntries,
        voiceConfig.ttsProviderLabel
      ),
    [ttsProviderDraft, voiceConfig.ttsProviderLabel, voiceProviderEntries]
  )

  const hasVoiceAttention = Boolean(
    providersLoaded &&
      (asrSelectedProvider?.health === "missing" || ttsSelectedProvider?.health === "missing")
  )

  const canSyncTtsFromAsr = Boolean(
    providersLoaded &&
      asrSelectedProvider?.entry &&
      ttsProviderDraft.trim() !== asrSelectedProvider.key
  )

  const handleAsrPickerChange = React.useCallback(
    (next: { providerConfigId: string; model: string }) => {
      setAsrProviderDraft(next.providerConfigId)
      setAsrModelDraft(next.model)
      setAsrFieldError(null)
      setTestResult(null)
    },
    []
  )

  const handleTtsPickerChange = React.useCallback(
    (next: { providerConfigId: string; model: string }) => {
      setTtsProviderDraft(next.providerConfigId)
      setTtsModelDraft(next.model)
      setTtsFieldError(null)
      setTestResult(null)
    },
    []
  )

  const handleSyncTtsFromAsr = React.useCallback(() => {
    if (!asrSelectedProvider?.entry) return
    const nextModel = resolveSyncedTtsModel(asrSelectedProvider.entry, ttsModelDraft)
    setTtsProviderDraft(asrSelectedProvider.key)
    setTtsModelDraft(nextModel)
    setTtsFieldError(null)
    setTestResult(null)
  }, [asrSelectedProvider, ttsModelDraft])

  const validateAdvancedDraft = React.useCallback(
    (requireAtLeastOne: boolean): boolean => {
      setAsrFieldError(null)
      setTtsFieldError(null)

      const cleanAsrProv = asrProviderDraft.trim()
      const cleanAsrModel = asrModelDraft.trim()
      const cleanTtsProv = ttsProviderDraft.trim()
      const cleanTtsModel = ttsModelDraft.trim()

      if (cleanAsrProv) {
        if (providersLoaded && asrSelectedProvider?.health === "missing") {
          setAsrFieldError("语音识别原服务已被移除，请重新选择")
          if (!advancedOpen) setAdvancedOpen(true)
          requestAnimationFrame(() => asrTriggerRef.current?.focus())
          return false
        }
        if (!cleanAsrModel) {
          setAsrFieldError("请先选择或输入语音识别模型")
          if (!advancedOpen) setAdvancedOpen(true)
          requestAnimationFrame(() => asrTriggerRef.current?.focus())
          return false
        }
      } else if (cleanAsrModel) {
        setAsrFieldError("请先选择语音识别模型服务")
        if (!advancedOpen) setAdvancedOpen(true)
        requestAnimationFrame(() => asrTriggerRef.current?.focus())
        return false
      }

      if (cleanTtsProv) {
        if (providersLoaded && ttsSelectedProvider?.health === "missing") {
          setTtsFieldError("语音播报原服务已被移除，请重新选择")
          if (!advancedOpen) setAdvancedOpen(true)
          requestAnimationFrame(() => ttsTriggerRef.current?.focus())
          return false
        }
        if (!cleanTtsModel) {
          setTtsFieldError("请先选择或输入语音播报模型")
          if (!advancedOpen) setAdvancedOpen(true)
          requestAnimationFrame(() => ttsTriggerRef.current?.focus())
          return false
        }
      } else if (cleanTtsModel) {
        setTtsFieldError("请先选择语音播报模型服务")
        if (!advancedOpen) setAdvancedOpen(true)
        requestAnimationFrame(() => ttsTriggerRef.current?.focus())
        return false
      }

      if (requireAtLeastOne && !cleanAsrProv && !cleanTtsProv) {
        setAsrFieldError("请至少配置一项语音模型后再检测")
        if (!advancedOpen) setAdvancedOpen(true)
        requestAnimationFrame(() => asrTriggerRef.current?.focus())
        return false
      }

      return true
    },
    [
      advancedOpen,
      asrModelDraft,
      asrProviderDraft,
      asrSelectedProvider,
      providersLoaded,
      ttsModelDraft,
      ttsProviderDraft,
      ttsSelectedProvider,
    ]
  )

  const handleSaveAdvanced = async () => {
    if (savingAdvanced || testingVoice) return
    if (!validateAdvancedDraft(false)) return
    setSavingAdvanced(true)
    try {
      const updated = await saveOfficeVoiceConfig({
        asrProviderConfigId: asrProviderDraft.trim(),
        asrModel: asrModelDraft.trim(),
        ttsProviderConfigId: ttsProviderDraft.trim(),
        ttsModel: ttsModelDraft.trim(),
      })
      if (updated) {
        syncFromConfig(updated)
        publishOfficeVoiceConfig(updated)
        setAsrFieldError(null)
        setTtsFieldError(null)
        toast.add({ title: "高级语音设置已保存", type: "success" })
      }
    } catch {
      toast.add({ title: "保存失败，请核对所选模型服务与模型名称", type: "warning" })
    } finally {
      setSavingAdvanced(false)
    }
  }

  const handleRunDualTest = async () => {
    if (testingVoice || savingAdvanced) return
    if (!validateAdvancedDraft(true)) return
    setTestingVoice(true)
    try {
      const res = await testOfficeVoiceConnection({
        scope: "all",
        asrProviderConfigId: asrProviderDraft.trim() || undefined,
        asrModel: asrModelDraft.trim() || undefined,
        ttsProviderConfigId: ttsProviderDraft.trim() || undefined,
        ttsModel: ttsModelDraft.trim() || undefined,
        voiceId: voiceIdDraft.trim() || undefined,
      })
      setTestResult(res)
      if (!advancedOpen) setAdvancedOpen(true)
    } catch (err) {
      const msg = err instanceof Error ? err.message : ""
      setTestResult({
        ok: false,
        userMessage:
          msg && !/HTTP\s*[45]\d{2}/i.test(msg)
            ? msg
            : "连接检测未通过，请核对所选模型服务。",
      })
      if (!advancedOpen) setAdvancedOpen(true)
    } finally {
      setTestingVoice(false)
    }
  }

  // 拟真音色试听：诚实播放服务真实音频，失败绝不偷换本机机械声顶替
  const handlePreviewVoice = async (preset: OfficeVoicePresetOption) => {
    if (previewState?.voiceId === preset.id) {
      stopPreview()
      return
    }
    stopPreview()
    emitOfficeVoicePreviewStarted()
    const seq = previewSeqRef.current
    const ac = new AbortController()
    previewAbortRef.current = ac
    setPreviewState({ voiceId: preset.id, status: "loading" })

    const sampleText = `您好，我是${preset.label}，很高兴为您播报工作简报。`
    const blobUrl = await previewOfficeTtsBlobUrl(
      {
        text: sampleText,
        voiceId: preset.id,
        speed: voiceSpeedDraft,
        ttsProviderConfigId: ttsProviderDraft.trim() || undefined,
        ttsModel: ttsModelDraft.trim() || undefined,
      },
      ac.signal
    )
    if (seq !== previewSeqRef.current || ac.signal.aborted) {
      if (blobUrl) URL.revokeObjectURL(blobUrl)
      return
    }
    if (!blobUrl) {
      setPreviewState(null)
      toast.add({ title: "该音色试听失败，请检查语音服务连接", type: "warning" })
      return
    }
    previewUrlRef.current = blobUrl
    const audio = new Audio(blobUrl)
    audio.playbackRate = voiceSpeedDraft
    previewAudioRef.current = audio
    audio.onended = () => {
      if (seq === previewSeqRef.current) stopPreview()
    }
    audio.onerror = () => {
      if (seq === previewSeqRef.current) {
        stopPreview()
        toast.add({ title: "该音色试听失败，请检查语音服务连接", type: "warning" })
      }
    }
    setPreviewState({ voiceId: preset.id, status: "playing" })
    try {
      await audio.play()
    } catch {
      if (seq === previewSeqRef.current) {
        stopPreview()
        toast.add({ title: "该音色试听失败，请检查语音服务连接", type: "warning" })
      }
    }
  }

  // 本机音色试听：同步调用栈直接 speak，确保 iPadOS Safari 手势授权不中断
  const handlePreviewLocalVoice = (entry: SortedLocalVoiceEntry<SpeechSynthesisVoice>) => {
    const previewKey = `local:${entry.voiceURI}`
    if (previewState?.voiceId === previewKey) {
      stopPreview()
      return
    }
    stopPreview()
    emitOfficeVoicePreviewStarted()
    const seq = previewSeqRef.current
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      toast.add({ title: "当前暂无法试听本机音色，可配置语音服务", type: "warning" })
      return
    }
    try {
      const utter = new SpeechSynthesisUtterance(
        `您好，我是${entry.shortName}，很高兴为您播报工作简报。`
      )
      utter.voice = entry.voice
      utter.lang = entry.voice.lang || "zh-CN"
      utter.rate = voiceSpeedDraft
      utter.onend = () => {
        if (seq === previewSeqRef.current) setPreviewState(null)
      }
      utter.onerror = () => {
        if (seq === previewSeqRef.current) {
          setPreviewState(null)
          toast.add({ title: "当前暂无法试听本机音色，可配置语音服务", type: "warning" })
        }
      }
      setPreviewState({ voiceId: previewKey, status: "playing" })
      window.speechSynthesis.speak(utter)
    } catch {
      setPreviewState(null)
      toast.add({ title: "当前暂无法试听本机音色，可配置语音服务", type: "warning" })
    }
  }

  const handleSelectLocalVoice = (entry: SortedLocalVoiceEntry<SpeechSynthesisVoice>) => {
    setLocalVoiceUriDraft(entry.voiceURI)
    saveLocalTtsVoiceUri(entry.voiceURI)
    flashAutoSaved()
  }

  const handleGoConfigure = () => {
    setAdvancedOpen(true)
    requestAnimationFrame(() => {
      advancedSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" })
      ttsTriggerRef.current?.focus()
    })
  }

  const handleAddHotword = async () => {
    const clean = newHotword.trim()
    if (!clean) return
    if (voiceConfig.hotwords.includes(clean)) {
      setNewHotword("")
      return
    }
    setNewHotword("")
    setVoiceConfig((prev) => ({ ...prev, hotwords: [...prev.hotwords, clean] }))
    try {
      const updated = await addOfficeHotword(clean)
      if (updated.length > 0) {
        setVoiceConfig((prev) => ({ ...prev, hotwords: updated }))
        flashAutoSaved()
      }
    } catch {
      // 忽略网络异常
    }
  }

  const handleRemoveHotword = async (word: string) => {
    setVoiceConfig((prev) => ({ ...prev, hotwords: prev.hotwords.filter((w) => w !== word) }))
    try {
      const updated = await removeOfficeHotword(word)
      setVoiceConfig((prev) => ({ ...prev, hotwords: updated }))
      flashAutoSaved()
    } catch {
      // 忽略网络异常
    }
  }

  const status = voiceConfig.voiceStatus
  const asrReady = Boolean(status?.asrReady ?? voiceConfig.asrConfigured ?? voiceConfig.configured)
  const ttsReady = Boolean(status?.ttsReady ?? voiceConfig.ttsConfigured)
  const canAutoSetup = Boolean(status?.canAutoSetup)
  const activeTtsProtocol = resolveVoiceProtocolForEntry(ttsSelectedProvider?.entry)
  const allKnownPresets =
    serverVoicePresets.length > 0
      ? serverVoicePresets
      : voiceConfig.voicePresets && voiceConfig.voicePresets.length > 0
        ? voiceConfig.voicePresets
        : FALLBACK_VOICE_PRESETS
  const presets = React.useMemo(
    () => resolveVoicePresetsForProtocol(activeTtsProtocol, allKnownPresets),
    [activeTtsProtocol, allKnownPresets]
  )

  React.useEffect(() => {
    const isPreset = presets.some((p) => p.id === voiceIdDraft)
    setCustomVoiceIdDraft(isPreset ? "" : voiceIdDraft)
  }, [presets, voiceIdDraft])

  const commitCustomVoiceId = () => {
    const clean = customVoiceIdDraft.trim()
    if (!clean || clean === voiceIdDraft) return
    setVoiceIdDraft(clean)
    void persistPatchImmediately({ voiceId: clean })
  }

  return (
    <div className="flex w-full min-w-0 flex-col gap-6">
      {/* 1. 顶部语音就绪状态卡（无框语义圆点 + 唯一主按钮） */}
      <section className={cn("flex flex-col gap-3 rounded-2xl p-5", cardSurface)}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <h3 className="text-sm font-semibold text-[var(--office-fg)]">语音状态</h3>
            {savedToastVisible && (
              <span className="text-[11.5px] font-medium text-[var(--success-foreground)]">
                已自动保存
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            {canAutoSetup && (!asrReady || !ttsReady) ? (
              <button
                type="button"
                disabled={autoSettingUp}
                onClick={() => void handleAutoSetup()}
                className="inline-flex h-8 items-center justify-center gap-1.5 rounded-full bg-[var(--office-primary)] px-4 text-xs font-semibold text-[var(--office-primary-fg)] transition-opacity hover:opacity-90 disabled:opacity-45 max-sm:min-h-[44px]"
              >
                {autoSettingUp ? (
                  <Spinner className="size-3.5" />
                ) : (
                  <SparklesIcon className="size-3.5" />
                )}
                <span>{autoSettingUp ? "配置中…" : "一键自动配置"}</span>
              </button>
            ) : !canAutoSetup && !asrReady ? (
              <button
                type="button"
                onClick={onOpenProviders}
                className="inline-flex h-8 items-center justify-center gap-1 rounded-[10px] bg-[var(--office-secondary)] px-3.5 text-xs font-medium text-[var(--office-fg)] hover:bg-[var(--office-hover)] max-sm:min-h-[44px]"
              >
                <span>去添加语音服务</span>
                <ArrowRightIcon className="size-3.5" />
              </button>
            ) : (
              <button
                type="button"
                disabled={testingVoice}
                onClick={() => void handleRunDualTest()}
                className="inline-flex h-8 items-center justify-center gap-1.5 rounded-[10px] bg-[var(--office-secondary)] px-3.5 text-xs font-medium text-[var(--office-fg)] hover:bg-[var(--office-hover)] disabled:opacity-45 max-sm:min-h-[44px]"
              >
                {testingVoice && <Spinner className="size-3.5" />}
                <span>{testingVoice ? "检测中…" : "检测连接"}</span>
              </button>
            )}
          </div>
        </div>

        <div className="divide-y divide-[var(--office-hairline)] border-t border-[var(--office-hairline)]">
          <div className="flex flex-wrap items-center justify-between gap-2 py-2.5">
            <span className="text-[13px] text-[var(--office-fg)]">语音输入（说话转文字）</span>
            <span className="inline-flex items-center gap-1.5 text-xs">
              <span
                aria-hidden="true"
                className={cn(
                  "size-1.5 rounded-full",
                  asrReady ? "bg-[var(--success)]" : "bg-[var(--office-fg-muted)]/50"
                )}
              />
              <span
                className={
                  asrReady
                    ? "font-medium text-[var(--success-foreground)]"
                    : "text-[var(--office-fg-muted)]"
                }
              >
                {asrReady
                  ? `已就绪${voiceConfig.asrProviderLabel ? ` · ${voiceConfig.asrProviderLabel}` : ""}`
                  : "未开启"}
              </span>
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5">
            <span className="text-[13px] text-[var(--office-fg)]">语音播报（朗读与简报）</span>
            <span className="inline-flex items-center gap-1.5 text-xs">
              <span
                aria-hidden="true"
                className={cn(
                  "size-1.5 rounded-full",
                  ttsReady
                    ? "bg-[var(--success)]"
                    : localVoices.supported
                      ? "bg-[var(--info)]"
                      : "bg-[var(--office-fg-muted)]/50"
                )}
              />
              <span
                className={
                  ttsReady
                    ? "font-medium text-[var(--success-foreground)]"
                    : localVoices.supported
                      ? "font-medium text-[var(--info-foreground)]"
                      : "text-[var(--office-fg-muted)]"
                }
              >
                {ttsReady
                  ? voiceConfig.ttsProviderLabel
                    ? `拟真音色 · ${voiceConfig.ttsProviderLabel}`
                    : "拟真音色（已就绪）"
                  : localVoices.supported
                    ? "本机免费语音（已就绪）"
                    : "本机暂不支持朗读"}
              </span>
            </span>
          </div>
        </div>
      </section>

      {/* 2. 播报音色与语速（双态：拟真音色 / 真实本机中文音色） */}
      <OfficeVoicePresetSection
        ttsReady={ttsReady}
        presets={presets}
        voiceIdDraft={voiceIdDraft}
        customVoiceIdDraft={customVoiceIdDraft}
        onCustomVoiceIdChange={setCustomVoiceIdDraft}
        onCommitCustomVoiceId={commitCustomVoiceId}
        onSelectPresetVoice={(id) => {
          setCustomVoiceIdDraft("")
          setVoiceIdDraft(id)
          void persistPatchImmediately({ voiceId: id })
        }}
        onPreviewPresetVoice={(preset) => void handlePreviewVoice(preset)}
        localSupported={localVoices.supported}
        localLoading={localVoices.loading}
        localEntries={localVoices.entries}
        selectedLocalVoiceUri={localVoiceUriDraft}
        onSelectLocalVoice={handleSelectLocalVoice}
        onPreviewLocalVoice={handlePreviewLocalVoice}
        previewState={previewState}
        onGoConfigure={handleGoConfigure}
        voiceSpeedDraft={voiceSpeedDraft}
        onSpeedChange={setVoiceSpeedDraft}
        onSpeedCommit={(speed) => void persistPatchImmediately({ speed })}
        voiceLangDraft={voiceLangDraft}
        onLangChange={(next) => {
          setVoiceLangDraft(next)
          void persistPatchImmediately({ asrLanguage: next })
        }}
      />

      {/* 3. 语音习惯偏好（3 开关统一即时自动保存） */}
      <section className={cn("divide-y divide-[var(--office-hairline)] rounded-2xl px-5 py-1", cardSurface)}>
        <div className="flex min-h-[52px] items-center justify-between gap-4 py-3.5">
          <span className="text-[13px] font-medium text-[var(--office-fg)]">
            识别后自动整理口语
          </span>
          <Switch
            checked={voiceAutoPolishDraft}
            onCheckedChange={(v) => {
              const checked = Boolean(v)
              setVoiceAutoPolishDraft(checked)
              void persistPatchImmediately({ autoPolish: checked })
            }}
            aria-label="识别后自动整理口语"
          />
        </div>
        <div className="flex min-h-[52px] items-center justify-between gap-4 py-3.5">
          <span className="text-[13px] font-medium text-[var(--office-fg)]">
            识别完成后直接发送
          </span>
          <Switch
            checked={directSendVoiceDraft}
            onCheckedChange={(v) => {
              const checked = Boolean(v)
              setDirectSendVoiceDraft(checked)
              void persistPatchImmediately({ directSendVoice: checked })
            }}
            aria-label="识别完成后直接发送"
          />
        </div>
        <div className="flex min-h-[52px] items-center justify-between gap-4 py-3.5">
          <span className="text-[13px] font-medium text-[var(--office-fg)]">
            收到新回复时保持静音
          </span>
          <Switch
            checked={defaultMuteVoiceDraft}
            onCheckedChange={(v) => {
              const checked = Boolean(v)
              setDefaultMuteVoiceDraft(checked)
              void persistPatchImmediately({ defaultMuteVoice: checked })
            }}
            aria-label="收到新回复时保持静音"
          />
        </div>
      </section>

      {/* 4. 专属热词 */}
      <section className={cn("flex flex-col gap-3 rounded-2xl p-5", cardSurface)}>
        <h3 className="text-sm font-semibold text-[var(--office-fg)]">专属热词</h3>
        {voiceConfig.hotwords.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {voiceConfig.hotwords.map((word) => (
              <span
                key={word}
                className="inline-flex items-center gap-1 rounded-full bg-[var(--office-muted)] px-2.5 py-1 text-xs text-[var(--office-fg)]"
              >
                <span>{word}</span>
                <button
                  type="button"
                  aria-label={`移除热词 ${word}`}
                  onClick={() => void handleRemoveHotword(word)}
                  className="inline-flex size-4 items-center justify-center rounded-full text-[var(--office-fg-muted)] hover:text-[var(--destructive-foreground)] max-sm:min-h-[44px] max-sm:min-w-[44px]"
                >
                  <XIcon className="size-3" />
                </button>
              </span>
            ))}
          </div>
        )}
        <div className="flex items-center gap-2">
          <input
            value={newHotword}
            onChange={(e) => setNewHotword(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void handleAddHotword()
            }}
            placeholder="输入公司名、人名或业务词后回车"
            className="h-9 min-w-0 flex-1 rounded-[10px] bg-[var(--office-muted)] px-3 text-[13px] text-[var(--office-fg)] outline-none placeholder:text-[var(--office-fg-muted)] focus-visible:ring-2 focus-visible:ring-[var(--ring)] max-sm:min-h-[44px]"
          />
          <button
            type="button"
            onClick={() => void handleAddHotword()}
            className="inline-flex h-9 items-center justify-center gap-1 rounded-[10px] bg-[var(--office-secondary)] px-3.5 text-xs font-medium text-[var(--office-fg)] hover:bg-[var(--office-hover)] max-sm:min-h-[44px]"
          >
            <PlusIcon className="size-3.5" />
            <span>添加</span>
          </button>
        </div>
      </section>

      {/* 5. 默认折叠「高级模型设置」+ 双项诚实测试结果条 */}
      <section ref={advancedSectionRef} className={cn("overflow-hidden rounded-2xl", cardSurface)}>
        <button
          type="button"
          aria-expanded={advancedOpen}
          onClick={() => setAdvancedOpen((v) => !v)}
          className="flex min-h-[48px] w-full items-center justify-between gap-3 px-5 py-3.5 text-left text-[13px] font-medium text-[var(--office-fg-secondary)] transition-colors hover:text-[var(--office-fg)] max-sm:min-h-[44px]"
        >
          <span className="inline-flex items-center gap-2">
            <ChevronRightIcon
              className={cn(
                "size-4 transition-transform duration-150",
                advancedOpen && "rotate-90"
              )}
            />
            <span>高级模型设置</span>
          </span>
          {hasVoiceAttention && (
            <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium text-[var(--warning-foreground)]">
              <span
                aria-hidden="true"
                className="size-1.5 shrink-0 rounded-full bg-[var(--warning-foreground)]"
              />
              <span>需要重新选择</span>
            </span>
          )}
        </button>

        {advancedOpen && (
          <div className="flex flex-col gap-4 border-t border-[var(--office-hairline)] p-5">
            {providersLoaded && voiceProviderEntries.length === 0 ? (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-2.5 rounded-[10px] bg-[var(--warning-soft)] px-3.5 py-2.5 text-xs text-[var(--warning-foreground)]"
              >
                <span>还没有已配置的语音或模型服务，添加后即可开启云语音。</span>
                <button
                  type="button"
                  onClick={onOpenProviders}
                  className="inline-flex items-center gap-1 font-semibold text-[var(--warning-foreground)] underline underline-offset-2 hover:opacity-80 max-sm:min-h-[44px]"
                >
                  <span>去添加语音服务</span>
                  <ArrowRightIcon className="size-3.5" />
                </button>
              </div>
            ) : (
              <>
                <div className="flex flex-col gap-1.5">
                  <div className="flex min-h-[20px] items-center justify-between gap-2">
                    <span className="text-xs font-medium text-[var(--office-fg-secondary)]">
                      语音识别
                    </span>
                  </div>
                  <VoiceProviderModelPicker
                    variant={embedded}
                    kind="asr"
                    entries={voiceProviderEntries}
                    providerConfigId={asrProviderDraft}
                    fallbackProviderLabel={voiceConfig.asrProviderLabel}
                    model={asrModelDraft}
                    loading={!providersLoaded}
                    disabled={testingVoice || savingAdvanced}
                    onChange={handleAsrPickerChange}
                    onOpenProviders={onOpenProviders}
                    triggerRef={asrTriggerRef}
                  />
                  {asrFieldError ? (
                    <div
                      role="alert"
                      className="flex flex-wrap items-center gap-x-2 gap-y-1 px-1 text-xs text-[var(--warning-foreground)]"
                    >
                      <span>{asrFieldError}</span>
                    </div>
                  ) : (
                    providersLoaded &&
                    asrSelectedProvider?.health === "missing" && (
                      <div
                        role="alert"
                        className="flex flex-wrap items-center gap-x-1.5 gap-y-1 px-1 text-xs text-[var(--warning-foreground)]"
                      >
                        <span>
                          原服务「{asrSelectedProvider.label}」
                          {getVoiceProviderHealthReason(asrSelectedProvider.health)}，请重新选择
                        </span>
                      </div>
                    )
                  )}
                </div>

                <div className="flex flex-col gap-1.5">
                  <div className="flex min-h-[20px] items-center justify-between gap-2">
                    <span className="text-xs font-medium text-[var(--office-fg-secondary)]">
                      语音播报
                    </span>
                    {canSyncTtsFromAsr && (
                      <button
                        type="button"
                        disabled={testingVoice || savingAdvanced}
                        onClick={handleSyncTtsFromAsr}
                        className="inline-flex items-center rounded-md px-1.5 py-0.5 text-xs font-medium text-[var(--office-fg-secondary)] transition-colors hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] disabled:cursor-not-allowed disabled:opacity-45 max-sm:min-h-[44px] max-sm:px-2.5"
                      >
                        同语音识别服务
                      </button>
                    )}
                  </div>
                  <VoiceProviderModelPicker
                    variant={embedded}
                    kind="tts"
                    entries={voiceProviderEntries}
                    providerConfigId={ttsProviderDraft}
                    fallbackProviderLabel={voiceConfig.ttsProviderLabel}
                    model={ttsModelDraft}
                    loading={!providersLoaded}
                    disabled={testingVoice || savingAdvanced}
                    onChange={handleTtsPickerChange}
                    onOpenProviders={onOpenProviders}
                    triggerRef={ttsTriggerRef}
                  />
                  {ttsFieldError ? (
                    <div
                      role="alert"
                      className="flex flex-wrap items-center gap-x-2 gap-y-1 px-1 text-xs text-[var(--warning-foreground)]"
                    >
                      <span>{ttsFieldError}</span>
                    </div>
                  ) : (
                    providersLoaded &&
                    ttsSelectedProvider?.health === "missing" && (
                      <div
                        role="alert"
                        className="flex flex-wrap items-center gap-x-1.5 gap-y-1 px-1 text-xs text-[var(--warning-foreground)]"
                      >
                        <span>
                          原服务「{ttsSelectedProvider.label}」
                          {getVoiceProviderHealthReason(ttsSelectedProvider.health)}，请重新选择
                        </span>
                      </div>
                    )
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={!providersLoaded || testingVoice || savingAdvanced}
                    onClick={() => void handleRunDualTest()}
                    className="inline-flex h-8 items-center justify-center gap-1.5 rounded-[10px] bg-[var(--office-secondary)] px-3.5 text-xs font-medium text-[var(--office-fg)] hover:bg-[var(--office-hover)] disabled:opacity-45 max-sm:min-h-[44px]"
                  >
                    {testingVoice && <Spinner className="size-3.5" />}
                    <span>{testingVoice ? "检测中…" : "测试识别与播报"}</span>
                  </button>
                  <button
                    type="button"
                    disabled={!providersLoaded || testingVoice || savingAdvanced}
                    onClick={() => void handleSaveAdvanced()}
                    className="inline-flex h-8 items-center justify-center rounded-full bg-[var(--office-primary)] px-4 text-xs font-semibold text-[var(--office-primary-fg)] hover:opacity-90 disabled:opacity-45 max-sm:min-h-[44px]"
                  >
                    {savingAdvanced ? "保存中…" : "保存高级设置"}
                  </button>
                </div>
              </>
            )}

            {/* 双项诚实测试结果条 */}
            {testResult && (
              <div
                aria-live="polite"
                className="flex flex-col gap-2 rounded-[10px] bg-[var(--office-muted)] p-3 text-xs"
              >
                {testResult.asr || testResult.tts ? (
                  <>
                    {testResult.asr && (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium text-[var(--office-fg)]">语音识别</span>
                        <span className="inline-flex items-center gap-1.5 tabular-nums">
                          <span
                            aria-hidden="true"
                            className={cn(
                              "size-1.5 rounded-full",
                              testResult.asr.ok ? "bg-[var(--success)]" : "bg-[var(--destructive)]"
                            )}
                          />
                          <span
                            className={
                              testResult.asr.ok
                                ? "text-[var(--success-foreground)]"
                                : "text-[var(--destructive-foreground)]"
                            }
                          >
                            {testResult.asr.ok
                              ? `正常${testResult.asr.latencyMs ? ` · ${testResult.asr.latencyMs} ms` : ""}`
                              : `未通过${testResult.asr.userMessage || testResult.asr.message ? ` · ${testResult.asr.userMessage || testResult.asr.message}` : ""}`}
                          </span>
                        </span>
                      </div>
                    )}
                    {testResult.tts && (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium text-[var(--office-fg)]">语音播报</span>
                        <span className="inline-flex items-center gap-1.5 tabular-nums">
                          <span
                            aria-hidden="true"
                            className={cn(
                              "size-1.5 rounded-full",
                              testResult.tts.ok ? "bg-[var(--success)]" : "bg-[var(--destructive)]"
                            )}
                          />
                          <span
                            className={
                              testResult.tts.ok
                                ? "text-[var(--success-foreground)]"
                                : "text-[var(--destructive-foreground)]"
                            }
                          >
                            {testResult.tts.ok
                              ? `正常${testResult.tts.latencyMs ? ` · ${testResult.tts.latencyMs} ms` : ""}`
                              : `未通过${testResult.tts.userMessage || testResult.tts.message ? ` · ${testResult.tts.userMessage || testResult.tts.message}` : ""}`}
                          </span>
                        </span>
                      </div>
                    )}
                  </>
                ) : (
                  <div
                    className={
                      testResult.ok
                        ? "text-[var(--success-foreground)]"
                        : "text-[var(--destructive-foreground)]"
                    }
                  >
                    {testResult.userMessage ||
                      testResult.message ||
                      (testResult.ok ? "语音连接正常" : "连接检测未通过")}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  )
}
