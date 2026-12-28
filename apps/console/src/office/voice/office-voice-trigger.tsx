import * as React from "react"
import { createPortal } from "react-dom"
import { MicIcon } from "lucide-react"
import { toast } from "@/components/ui/toast"
import { fileToBase64 } from "@/office/office-attachments"
import { autoSetupOfficeVoice } from "@/office/office-api"
import {
  dispatchOfficeVoice,
  transcribeOfficeVoice,
} from "@/office/voice/office-voice-api"
import {
  isBrowserSpeechSupported,
  resolveBrowserSpeechLang,
  startBrowserSpeechSession,
  type BrowserSpeechSessionHandle,
  type BrowserSpeechSupportReason,
} from "@/office/voice/office-browser-speech"
import {
  isVoiceMicSupported,
  startOfficeVoiceRecording,
  type OfficeAudioSessionHandle,
} from "@/office/voice/office-voice-recorder"
import {
  OFFICE_VOICE_ACCEPT_ATTR,
  OFFICE_VOICE_MAX_DURATION_SEC,
  OFFICE_VOICE_MIN_DURATION_MS,
  OFFICE_VOICE_WARN_DURATION_SEC,
  transcodeAudioBlobToWav16k,
  validateVoiceUploadFile,
} from "@/office/voice/office-voice-wav"
import {
  emitOfficeVoiceRecordingStarted,
  publishOfficeVoiceConfig,
  useOfficeVoiceStatus,
} from "@/office/voice/use-office-voice-status"
import {
  buildVoiceConfigFingerprint,
  clearAsrCircuit,
  consumeAsrDegradeNotice,
  resolveVoiceCaptureRoute,
  shouldTripAsrCircuit,
  tripAsrCircuit,
} from "@/office/voice/office-voice-circuit-breaker"
import {
  useVoiceGuidePosition,
  VoiceDraftRecoveryBar,
  VoiceGuideDialogContent,
  VoiceHoldFloatingCapsule,
  VoiceLockedRecordingBar,
  VoiceProcessingBar,
  VoicePreviewPortal,
} from "@/office/voice/office-voice-draft-bar"
import {
  PTT_MIN_HOLD_MS,
  useVoicePttGesture,
} from "@/office/voice/use-voice-ptt-gesture"
import {
  deleteVoiceDraft,
  listVoiceDrafts,
  saveVoiceDraft,
  type VoiceDraftRecord,
} from "@/office/voice/voice-draft-store"
import { cn } from "@/lib/utils"

interface OfficeVoiceTriggerProps {
  label?: string
  compact?: boolean
  onDraftSaved?: (durationSec: number) => void
  onTranscriptReady?: (text: string, options?: { autoSend?: boolean }) => void
  onOpenVoiceSettings?: () => void
  className?: string
  triggerClassName?: string
  labelClassName?: string
}

async function blobToBase64(blob: Blob, fileName = "voice.wav"): Promise<string> {
  const file = new File([blob], fileName, { type: blob.type || "audio/wav" })
  return fileToBase64(file)
}

/**
 * 朱砂橘语音发令键（5 态闭环：空闲 / 实时声波录音 / 可取消识别 / 失败保音 / 局域网与未配置零死路引导）：
 * - 录音启动自动广播播录互斥事件；≤200ms 停轨关麦；16kHz PCM WAV 编码；
 * - 未配置语音识别先拦不录，提供「一键自动配置」或直达语音设置；
 * - 局域网非 HTTPS 环境无缝提供「选择录音文件转写」（≤15 MB），绝不死胡同。
 */
export function OfficeVoiceTrigger({
  label = "按住说话",
  compact = false,
  onDraftSaved,
  onTranscriptReady,
  onOpenVoiceSettings,
  className,
  triggerClassName,
  labelClassName,
}: OfficeVoiceTriggerProps) {
  const { config: voiceCfg } = useOfficeVoiceStatus()

  const [recording, setRecording] = React.useState(false)
  const [recordingMode, setRecordingMode] = React.useState<"asr" | "browser">("asr")
  const [liveTranscript, setLiveTranscript] = React.useState("")
  const [browserFallbackReason, setBrowserFallbackReason] = React.useState<BrowserSpeechSupportReason | null>(null)
  const [elapsedSec, setElapsedSec] = React.useState(0)
  const [micLevel, setMicLevel] = React.useState(0)
  const [silenceWarn, setSilenceWarn] = React.useState(false)
  const [phase, setPhase] = React.useState<"idle" | "transcribing" | "polishing">("idle")
  const [failedDraft, setFailedDraft] = React.useState<VoiceDraftRecord | null>(null)
  const [failedReason, setFailedReason] = React.useState("")
  const [previewPlaying, setPreviewPlaying] = React.useState(false)
  const [guideMode, setGuideMode] = React.useState<null | "unconfigured" | "lan_upload">(null)
  const [micHelpOpen, setMicHelpOpen] = React.useState(false)
  const [autoSettingUp, setAutoSettingUp] = React.useState(false)

  const rootRef = React.useRef<HTMLDivElement | null>(null)
  const triggerBtnRef = React.useRef<HTMLButtonElement | null>(null)
  const lockTargetRef = React.useRef<HTMLDivElement | null>(null)
  const portalRef = React.useRef<HTMLDivElement | null>(null)
  const fileInputRef = React.useRef<HTMLInputElement | null>(null)
  const closeGuide = React.useCallback(() => setGuideMode(null), [])
  const guidePos = useVoiceGuidePosition({
    open: Boolean(guideMode),
    rootRef,
    anchorRef: triggerBtnRef,
    portalRef,
    onClose: closeGuide,
  })
  const sessionRef = React.useRef<OfficeAudioSessionHandle | null>(null)
  const browserSessionRef = React.useRef<BrowserSpeechSessionHandle | null>(null)
  const processAbortRef = React.useRef<AbortController | null>(null)
  const previewAudioRef = React.useRef<HTMLAudioElement | null>(null)
  const previewUrlRef = React.useRef<string | null>(null)
  const silenceSinceRef = React.useRef(0)
  const stoppingRef = React.useRef(false)
  const attemptSeqRef = React.useRef(0)

  const [complete, setComplete] = React.useState(false)
  const deliver = React.useRef(onTranscriptReady)
  const processing = phase !== "idle"
  const asrReady =
    voiceCfg?.voiceStatus?.asrReady ??
    Boolean(voiceCfg?.asrConfigured ?? voiceCfg?.configured)
  const asrFingerprint = React.useMemo(() => buildVoiceConfigFingerprint(voiceCfg), [voiceCfg])
  const asrFingerprintRef = React.useRef(asrFingerprint)
  const canAutoSetup = Boolean(voiceCfg?.voiceStatus?.canAutoSetup)
  const directSend = Boolean(voiceCfg?.directSendVoice)

  // 挂载时检查是否有未识别的防丢暂存录音
  React.useEffect(() => {
    let alive = true
    void listVoiceDrafts().then((list) => {
      if (alive && list.length > 0 && list[0]?.blob) {
        setFailedDraft(list[0])
      }
    })
    return () => {
      alive = false
    }
  }, [])

  // 录音秒表与 3 秒静音检测（浏览器原生听写无音量采样，跳过静音误报）
  React.useEffect(() => {
    if (!recording) {
      setElapsedSec(0)
      setMicLevel(0)
      setSilenceWarn(false)
      return
    }
    const startedAt = Date.now()
    silenceSinceRef.current = startedAt
    const timer = window.setInterval(() => {
      const now = Date.now()
      setElapsedSec(Math.floor((now - startedAt) / 1000))
      if (recordingMode !== "browser" && now - silenceSinceRef.current >= 3200) {
        setSilenceWarn(true)
      }
    }, 250)
    return () => window.clearInterval(timer)
  }, [recording, recordingMode])

  const cleanupPreviewAudio = React.useCallback(() => {
    if (previewAudioRef.current) {
      previewAudioRef.current.pause()
      previewAudioRef.current = null
    }
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current)
      previewUrlRef.current = null
    }
    setPreviewPlaying(false)
  }, [])

  const cancelActiveRecording = React.useCallback(async () => {
    attemptSeqRef.current += 1
    const active = sessionRef.current
    const activeSpeech = browserSessionRef.current
    sessionRef.current = null
    browserSessionRef.current = null
    setRecording(false)
    setLiveTranscript("")
    activeSpeech?.cancel()
    if (active) await active.cancel()
  }, [])

  const cancelProcessing = React.useCallback(() => {
    attemptSeqRef.current += 1
    setLiveTranscript("")
    processAbortRef.current?.abort()
    processAbortRef.current = null
    setPhase("idle")
    toast.add({ title: "已取消识别", type: "info" })
  }, [])

  React.useEffect(() => {
    return () => {
      cleanupPreviewAudio()
      processAbortRef.current?.abort()
      void cancelActiveRecording()
    }
  }, [cancelActiveRecording, cleanupPreviewAudio])

  const runTranscribeAndDispatch = React.useCallback(
    async (draft: VoiceDraftRecord, opts?: { isRetry?: boolean }) => {
      if (!draft.blob || draft.blob.size === 0) {
        await deleteVoiceDraft(draft.id)
        setFailedDraft(null)
        return
      }
      processAbortRef.current?.abort()
      const ac = new AbortController()
      processAbortRef.current = ac

      setPhase("transcribing")
      setFailedReason("")
      try {
        const ext = draft.mimeType.includes("wav") ? "wav" : "webm"
        const audioBase64 = await blobToBase64(draft.blob, `voice.${ext}`)
        if (ac.signal.aborted) return
        const tr = await transcribeOfficeVoice({
          audioBase64,
          mimeType: draft.mimeType || draft.blob.type || "audio/wav",
          signal: ac.signal,
        })
        if (ac.signal.aborted) return
        const rawText = (tr.transcript || tr.rawTranscript || "").trim()
        if (!tr.ok || !rawText) {
          if (shouldTripAsrCircuit(tr)) {
            tripAsrCircuit(asrFingerprintRef.current)
          }
          const reason = tr.userMessage || "识别未成功，录音已暂存可重试"
          setFailedDraft(draft)
          setFailedReason(reason)
          toast.add({ title: reason, type: "warning" })
          return
        }
        if (opts?.isRetry) {
          clearAsrCircuit()
        }
        setPhase("polishing")
        const dispatched = await dispatchOfficeVoice({
          rawTranscript: rawText,
          contextMode: compact ? "chat_local" : "global_dispatch",
          signal: ac.signal,
        })
        if (ac.signal.aborted) return
        const finalText = (
          dispatched?.polishedText ||
          dispatched?.rawTranscript ||
          rawText
        ).trim()
        await deleteVoiceDraft(draft.id)
        if (ac.signal.aborted) return
        setFailedDraft(null)
        setFailedReason("")
        cleanupPreviewAudio()
        if (finalText) {
          setComplete(true)
          deliver.current?.(finalText, { autoSend: directSend })
          toast.add({
            title:
              dispatched?.polishStatus === "degraded_raw"
                ? "已填入识别文字"
                : "语音已填入",
            type: "success",
          })
        }
      } catch {
        if (ac.signal.aborted) return
        tripAsrCircuit(asrFingerprintRef.current)
        const reason = "识别未成功，录音已暂存可重试"
        setFailedDraft(draft)
        setFailedReason(reason)
        toast.add({ title: reason, type: "warning" })
      } finally {
        if (processAbortRef.current === ac) {
          processAbortRef.current = null
          setPhase("idle")
        }
      }
    },
    [cleanupPreviewAudio, compact, directSend]
  )

  const submitBrowserTranscript = React.useCallback(
    (raw: string) => {
      const finalText = raw.trim()
      if (!finalText) {
        toast.add({ title: "未听到说话内容，请再试一次", type: "info" })
        return
      }
      setComplete(true)
      deliver.current?.(finalText, { autoSend: directSend })
      toast.add({ title: "已填入听写文字", type: "success" })
    },
    [directSend]
  )

  const resetPttRef = React.useRef<() => void>(() => {})
  const markPttReadyRef = React.useRef<() => boolean>(() => false)

  const finishRecording = React.useCallback(
    async (autoReachedLimit = false) => {
      if (stoppingRef.current) return
      const speechHandle = browserSessionRef.current
      if (speechHandle) {
        stoppingRef.current = true
        const finishId = ++attemptSeqRef.current
        browserSessionRef.current = null
        resetPttRef.current()
        setRecording(false)
        setPhase("transcribing")
        try {
          if (autoReachedLimit) {
            toast.add({ title: "已达 60 秒上限，正在转文字…", type: "info" })
          }
          const raw = await speechHandle.stop()
          if (finishId === attemptSeqRef.current) submitBrowserTranscript(raw)
        } finally {
          setLiveTranscript("")
          setPhase("idle")
          stoppingRef.current = false
        }
        return
      }
      if (!sessionRef.current) {
        resetPttRef.current()
        setRecording(false)
        return
      }
      stoppingRef.current = true
      const finishId = ++attemptSeqRef.current
      const handle = sessionRef.current
      sessionRef.current = null
      resetPttRef.current()
      setRecording(false)
      try {
        setPhase("transcribing")
        const result = await handle.stop()
        if (!result || finishId !== attemptSeqRef.current) return
        if (
          result.durationMs < Math.max(OFFICE_VOICE_MIN_DURATION_MS, PTT_MIN_HOLD_MS) &&
          !autoReachedLimit
        ) {
          toast.add({ title: "按住说话，松手转文字", type: "info" })
          return
        }
        if (autoReachedLimit) {
          toast.add({ title: "已达 60 秒上限，正在转文字…", type: "info" })
        }
        const draft: VoiceDraftRecord = {
          id: `vd-${Date.now().toString(36)}`,
          createdAtMs: Date.now(),
          durationSec: result.durationSec,
          mimeType: result.mimeType,
          blob: result.blob,
        }
        await saveVoiceDraft(draft)
        if (finishId !== attemptSeqRef.current) return
        onDraftSaved?.(result.durationSec)
        await runTranscribeAndDispatch(draft)
      } finally {
        if (finishId === attemptSeqRef.current) {
          setLiveTranscript("")
          setPhase("idle")
        }
        stoppingRef.current = false
      }
    },
    [onDraftSaved, runTranscribeAndDispatch, submitBrowserTranscript]
  )

  const beginCapture = React.useCallback((): boolean => {
    if (processing || stoppingRef.current) return false
    const micCheck = isVoiceMicSupported()
    const speechCheck = isBrowserSpeechSupported()
    const decision = resolveVoiceCaptureRoute({
      asrReady,
      fingerprint: asrFingerprintRef.current,
      micSupported: micCheck.supported,
      browserSpeechSupported: speechCheck.supported,
    })

    if (decision.route === "unconfigured_guide") {
      setBrowserFallbackReason(speechCheck.reason ?? "unsupported")
      setGuideMode((prev) => (prev === "unconfigured" ? null : "unconfigured"))
      return false
    }
    if (decision.route === "lan_upload") {
      setGuideMode((prev) => (prev === "lan_upload" ? null : "lan_upload"))
      return false
    }

    setGuideMode(null)
    setBrowserFallbackReason(null)
    emitOfficeVoiceRecordingStarted()
    setComplete(false)
    const attemptId = ++attemptSeqRef.current

    if (decision.route === "browser_speech") {
      setLiveTranscript("")
      let created: BrowserSpeechSessionHandle | null = null
      const started = startBrowserSpeechSession({
        lang: resolveBrowserSpeechLang(voiceCfg?.asrLanguage),
        maxDurationSec: OFFICE_VOICE_MAX_DURATION_SEC,
        onTranscript: (text) => { if (attemptId === attemptSeqRef.current) setLiveTranscript(text) },
        onMaxDuration: () => void finishRecording(true),
        onError: (err) => {
          if (created && browserSessionRef.current !== created) return
          attemptSeqRef.current += 1
          browserSessionRef.current = null
          resetPttRef.current()
          setRecording(false)
          setLiveTranscript("")
          created?.cancel()
          if (!err.silent && err.message) toast.add({ title: err.message, type: "warning" })
          if (err.shouldSuggestAsr) {
            setBrowserFallbackReason(null)
            setGuideMode("unconfigured")
          }
        },
        onEnd: (finalText) => {
          if (!created || browserSessionRef.current !== created) return
          browserSessionRef.current = null
          resetPttRef.current()
          setRecording(false)
          setLiveTranscript("")
          submitBrowserTranscript(finalText)
        },
      })
      if (!started) return false
      if (decision.degradedFromAsr && consumeAsrDegradeNotice(asrFingerprintRef.current)) {
        toast.add({ title: "已自动切换实时听写", type: "info" })
      }
      created = started
      browserSessionRef.current = started
      setRecordingMode("browser")
      setRecording(true)
      queueMicrotask(() => {
        if (attemptId === attemptSeqRef.current) markPttReadyRef.current()
      })
      return true
    }

    // 优先通道：高质量录音 + 服务端/本地识别
    setRecordingMode("asr")
    void startOfficeVoiceRecording({
      preview: {
        request: async (wav, signal) => {
          const audioBase64 = await blobToBase64(new Blob([wav], { type: "audio/wav" }))
          if (signal.aborted || attemptId !== attemptSeqRef.current) return ""
          const tr = await transcribeOfficeVoice({ audioBase64, mimeType: "audio/wav", signal })
          return tr.ok ? tr.transcript || tr.rawTranscript || "" : ""
        },
        publish: (text) => { if (attemptId === attemptSeqRef.current) setLiveTranscript(text) },
      },
      maxDurationSec: OFFICE_VOICE_MAX_DURATION_SEC,
      onLevel: (lv) => {
        setMicLevel(lv)
        if (lv > 0.06) {
          silenceSinceRef.current = Date.now()
          setSilenceWarn(false)
        }
      },
      onMaxDuration: () => void finishRecording(true),
      onError: (reason) => {
        if (attemptId !== attemptSeqRef.current) return
        attemptSeqRef.current += 1
        resetPttRef.current()
        setRecording(false)
        if (reason === "permission_denied") {
          toast.add({
            title: "未开启麦克风权限，请在地址栏允许后重试，或上传录音转写",
            type: "warning",
          })
        } else if (reason !== "insecure_context" && reason !== "unsupported") {
          toast.add({ title: "暂时无法启动麦克风，可上传录音转写", type: "warning" })
        }
        setGuideMode("lan_upload")
      },
    }).then((started) => {
      if (!started) return
      if (attemptId !== attemptSeqRef.current) {
        void started.cancel()
        return
      }
      sessionRef.current = started
      setRecording(true)
      if (!markPttReadyRef.current()) {
        sessionRef.current = null
        setRecording(false)
        void started.cancel()
      }
    })
    return true
  }, [asrReady, finishRecording, processing, submitBrowserTranscript, voiceCfg?.asrLanguage])

  const handlePttCancel = React.useCallback(
    (reason: "drag_out" | "interrupted" | "manual") => {
      void cancelActiveRecording()
      if (reason === "drag_out") toast.add({ title: "已取消录音", type: "info" })
    },
    [cancelActiveRecording]
  )

  const handlePttTooShort = React.useCallback(() => {
    toast.add({ title: "按住说话，松手转文字", type: "info" })
  }, [])

  const handlePttFinish = React.useCallback(() => {
    void finishRecording(false)
  }, [finishRecording])

  const ptt = useVoicePttGesture({
    disabled: processing,
    buttonRef: triggerBtnRef,
    lockTargetRef,
    onStart: beginCapture,
    onFinish: handlePttFinish,
    onCancel: handlePttCancel,
    onTooShort: handlePttTooShort,
  })
  const { isActive: pttActive, phase: pttPhase, reset: pttReset, markReady: pttMarkReady } = ptt
  React.useLayoutEffect(() => {
    deliver.current = onTranscriptReady
    asrFingerprintRef.current = asrFingerprint
    resetPttRef.current = pttReset
    markPttReadyRef.current = pttMarkReady
  }, [onTranscriptReady, asrFingerprint, pttReset, pttMarkReady])

  // 全程支持 Esc 取消；免手持续态支持 Enter 完成
  React.useEffect(() => {
    if (!pttActive && !recording) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault()
        pttReset()
        void cancelActiveRecording()
        toast.add({ title: "已取消录音", type: "info" })
      } else if (e.key === "Enter" && pttPhase === "locked") {
        e.preventDefault()
        void finishRecording(false)
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [cancelActiveRecording, finishRecording, pttActive, pttPhase, pttReset, recording])

  const handleUploadAudioFile = async (file: File) => {
    const errMsg = validateVoiceUploadFile(file)
    if (errMsg) {
      toast.add({ title: errMsg, type: "warning" })
      return
    }
    setGuideMode(null)
    setPhase("transcribing")
    try {
      const transcoded = await transcodeAudioBlobToWav16k(file)
      const draft: VoiceDraftRecord = {
        id: `vd-${Date.now().toString(36)}`,
        createdAtMs: Date.now(),
        durationSec: Math.max(1, Math.round(file.size / 32000)),
        mimeType: transcoded.mimeType,
        blob: transcoded.blob,
      }
      await saveVoiceDraft(draft)
      await runTranscribeAndDispatch(draft)
    } catch {
      setPhase("idle")
      toast.add({ title: "读取录音文件失败，请重试", type: "warning" })
    }
  }

  const handleQuickAutoSetup = async () => {
    if (autoSettingUp) return
    setAutoSettingUp(true)
    try {
      const res = await autoSetupOfficeVoice()
      if (res?.config) {
        publishOfficeVoiceConfig(res.config)
        setGuideMode(null)
        toast.add({
          title: res.appliedProviderLabel
            ? `已自动配好语音服务（${res.appliedProviderLabel}）`
            : "语音服务已自动配好",
          type: "success",
        })
      } else {
        toast.add({ title: "未能自动配好，请前往语音设置手动确认", type: "warning" })
      }
    } catch {
      toast.add({ title: "自动配置未成功，请前往语音设置检查模型服务", type: "warning" })
    } finally {
      setAutoSettingUp(false)
    }
  }

  const handlePlayDraft = () => {
    if (!failedDraft?.blob) return
    if (previewPlaying) {
      cleanupPreviewAudio()
      return
    }
    cleanupPreviewAudio()
    const url = URL.createObjectURL(failedDraft.blob)
    previewUrlRef.current = url
    const audio = new Audio(url)
    previewAudioRef.current = audio
    audio.onended = () => cleanupPreviewAudio()
    audio.onerror = () => cleanupPreviewAudio()
    void audio
      .play()
      .then(() => setPreviewPlaying(true))
      .catch(() => cleanupPreviewAudio())
  }

  const handleDiscardDraft = async () => {
    if (!failedDraft) return
    const targetId = failedDraft.id
    cleanupPreviewAudio()
    setFailedDraft(null)
    setFailedReason("")
    await deleteVoiceDraft(targetId)
  }

  const warnNearLimit = elapsedSec >= OFFICE_VOICE_WARN_DURATION_SEC
  const isLocked = ptt.phase === "locked"
  const isHoldingFloating =
    ptt.phase === "arming" ||
    ptt.phase === "holding" ||
    ptt.phase === "cancel_preview" ||
    ptt.phase === "lock_hover"
  const isCancelPreview = ptt.phase === "cancel_preview"
  const activeLabel = isCancelPreview
    ? "松手取消"
    : isHoldingFloating
      ? "松手转文字"
      : label

  return (
    <div ref={rootRef} className={cn("relative inline-flex flex-wrap items-center gap-1.5", className)}>
      <input
        ref={fileInputRef}
        type="file"
        accept={OFFICE_VOICE_ACCEPT_ATTR}
        className="hidden"
        onChange={(e) => {
          const picked = e.target.files?.[0]
          e.target.value = ""
          if (picked) void handleUploadAudioFile(picked)
        }}
      />

      {/* S5 免手持续态 / S6 识别态 / S0~S4 触发按钮（按住期严禁卸载按钮，防 pointer 捕获中断） */}
      {isLocked ? (
        <VoiceLockedRecordingBar
          elapsedSec={elapsedSec}
          warnNearLimit={warnNearLimit}
          recordingMode={recordingMode}
          micLevel={micLevel}
          silenceWarn={silenceWarn}
          onCancel={() => {
            pttReset()
            void cancelActiveRecording()
            toast.add({ title: "已取消录音", type: "info" })
          }}
          onFinish={() => void finishRecording(false)}
        />
      ) : processing ? (
        <VoiceProcessingBar phase={phase} onCancel={cancelProcessing} />
      ) : (
        <button
          ref={triggerBtnRef}
          type="button"
          {...ptt.handlers}
          aria-expanded={Boolean(guideMode)}
          aria-label="按住说话，按回车或空格键可开启持续录音"
          title="按住说话，松手转文字"
          className={cn(
            "inline-flex touch-none select-none [-webkit-touch-callout:none] items-center justify-center gap-1.5 rounded-full font-semibold transition-colors max-sm:min-h-[44px]",
            isCancelPreview
              ? "bg-[var(--destructive-soft)] text-[var(--destructive-foreground)] ring-1 ring-[var(--destructive)]/40"
              : isHoldingFloating
                ? "scale-[0.98] bg-[var(--office-vermilion-solid)] text-[var(--office-vermilion-on-solid)] motion-reduce:scale-100"
                : "bg-[var(--office-vermilion-soft)] text-[var(--office-vermilion-text)] hover:bg-[var(--office-vermilion-solid)] hover:text-[var(--office-vermilion-on-solid)]",
            compact ? "h-8 px-3 text-xs" : "h-9 px-3.5 text-xs",
            triggerClassName
          )}
        >
          <MicIcon className="size-3.5 shrink-0" />
          <span className={labelClassName}>{activeLabel}</span>
        </button>
      )}

      <VoicePreviewPortal complete={complete} anchorRef={rootRef} locked={isLocked && recording} processing={processing} text={liveTranscript} />
      {isHoldingFloating && (
        <VoiceHoldFloatingCapsule
          phase={ptt.phase}
          anchorRef={triggerBtnRef}
          lockTargetRef={lockTargetRef}
          showLockTarget={ptt.showLockTarget}
          elapsedSec={elapsedSec}
          warnNearLimit={warnNearLimit}
          recordingMode={recordingMode}
          micLevel={micLevel}
          silenceWarn={silenceWarn}
          liveTranscript={liveTranscript}
        />
      )}

      {/* 态 4：失败保音恢复条（新录音期暂隐不删旧草稿） */}
      {!ptt.isActive && !recording && !processing && failedDraft && (
        <VoiceDraftRecoveryBar
          draft={failedDraft}
          reason={failedReason}
          playing={previewPlaying}
          onRetry={() => void runTranscribeAndDispatch(failedDraft, { isRetry: true })}
          onTogglePlay={handlePlayDraft}
          onOpenSettings={onOpenVoiceSettings}
          onDiscard={() => void handleDiscardDraft()}
        />
      )}

      {/* 态 5：前置拦截实底轻浮层（createPortal 挂载 document.body 彻底脱离 overflow 裁切，零毛玻璃） */}
      {guideMode &&
        !recording &&
        !processing &&
        guidePos &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={portalRef}
            role="dialog"
            aria-label={guideMode === "lan_upload" ? "上传录音转文字" : "尚未开启语音输入"}
            style={
              guidePos.mobile
                ? undefined
                : {
                    left: `${guidePos.left}px`,
                    width: `${guidePos.width}px`,
                    ...(guidePos.top !== undefined ? { top: `${guidePos.top}px` } : {}),
                    ...(guidePos.bottom !== undefined ? { bottom: `${guidePos.bottom}px` } : {}),
                  }
            }
            className={cn(
              "fixed z-50 rounded-2xl border border-[var(--office-hairline-strong)] bg-[var(--office-card)] p-4 text-[var(--office-fg)] shadow-[var(--office-shadow-lift)]",
              guidePos.mobile && "inset-x-3 bottom-[max(12px,env(safe-area-inset-bottom))]"
            )}
          >
            <VoiceGuideDialogContent
              guideMode={guideMode}
              uploadLabel="选择录音文件"
              micHelpOpen={micHelpOpen}
              onToggleMicHelp={() => setMicHelpOpen((v) => !v)}
              onPickFile={() => fileInputRef.current?.click()}
              canAutoSetup={canAutoSetup}
              autoSettingUp={autoSettingUp}
              browserFallbackReason={browserFallbackReason}
              onQuickAutoSetup={() => void handleQuickAutoSetup()}
              onOpenVoiceSettings={
                onOpenVoiceSettings
                  ? () => {
                      setGuideMode(null)
                      onOpenVoiceSettings()
                    }
                  : undefined
              }
              onClose={() => setGuideMode(null)}
            />
          </div>,
          document.body
        )}
    </div>
  )
}
