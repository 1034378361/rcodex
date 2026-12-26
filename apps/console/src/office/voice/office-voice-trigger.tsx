import * as React from "react"
import { createPortal } from "react-dom"
import {
  CheckIcon,
  ChevronDownIcon,
  MicIcon,
  PlayIcon,
  RotateCcwIcon,
  SettingsIcon,
  SparklesIcon,
  Trash2Icon,
  UploadIcon,
  XIcon,
} from "lucide-react"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { fileToBase64 } from "@/office/office-attachments"
import { autoSetupOfficeVoice } from "@/office/office-api"
import {
  dispatchOfficeVoice,
  transcribeOfficeVoice,
} from "@/office/voice/office-voice-api"
import {
  isVoiceMicSupported,
  startOfficeVoiceRecording,
  type OfficeAudioSessionHandle,
} from "@/office/voice/office-voice-recorder"
import {
  formatVoiceDuration,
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
}

const WAVE_WEIGHTS = [0.45, 0.78, 1, 0.82, 0.55, 0.9, 0.42] as const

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
  label = "点击说话",
  compact = false,
  onDraftSaved,
  onTranscriptReady,
  onOpenVoiceSettings,
  className,
}: OfficeVoiceTriggerProps) {
  const { config: voiceCfg } = useOfficeVoiceStatus()

  const [recording, setRecording] = React.useState(false)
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
  const portalRef = React.useRef<HTMLDivElement | null>(null)
  const fileInputRef = React.useRef<HTMLInputElement | null>(null)
  const [guidePos, setGuidePos] = React.useState<{
    mobile: boolean
    left: number
    top?: number
    bottom?: number
    width: number
  } | null>(null)
  const sessionRef = React.useRef<OfficeAudioSessionHandle | null>(null)
  const processAbortRef = React.useRef<AbortController | null>(null)
  const previewAudioRef = React.useRef<HTMLAudioElement | null>(null)
  const previewUrlRef = React.useRef<string | null>(null)
  const silenceSinceRef = React.useRef<number>(Date.now())
  const stoppingRef = React.useRef(false)

  const processing = phase !== "idle"
  const asrReady =
    voiceCfg?.voiceStatus?.asrReady ??
    Boolean(voiceCfg?.asrConfigured ?? voiceCfg?.configured)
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

  // 计算前置拦截浮层的视口防溢出定位（Portal 挂载至 document.body，彻底脱离外层 overflow 裁切）
  const recomputeGuidePosition = React.useCallback(() => {
    if (typeof window === "undefined") return
    const vw = window.innerWidth
    const vh = window.innerHeight
    if (vw < 640) {
      setGuidePos({ mobile: true, left: 12, bottom: 12, width: Math.max(260, vw - 24) })
      return
    }
    const anchor = triggerBtnRef.current ?? rootRef.current
    if (!anchor) return
    const rect = anchor.getBoundingClientRect()
    const panelW = Math.min(320, vw - 24)
    const left = Math.max(12, Math.min(vw - panelW - 12, rect.right - panelW))
    const spaceAbove = rect.top - 12
    const spaceBelow = vh - rect.bottom - 12
    if (spaceAbove >= 220 || spaceAbove >= spaceBelow) {
      setGuidePos({ mobile: false, left, bottom: Math.max(12, vh - rect.top + 8), width: panelW })
    } else {
      setGuidePos({ mobile: false, left, top: Math.min(vh - 120, rect.bottom + 8), width: panelW })
    }
  }, [])

  // 点击外部（兼容 Portal 节点）或按 Esc 关闭引导浮层，并监听视口变化重算位置
  React.useEffect(() => {
    if (!guideMode) {
      setGuidePos(null)
      return
    }
    recomputeGuidePosition()
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node
      if (
        !rootRef.current?.contains(target) &&
        !portalRef.current?.contains(target)
      ) {
        setGuideMode(null)
      }
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setGuideMode(null)
    }
    window.addEventListener("resize", recomputeGuidePosition)
    window.addEventListener("scroll", recomputeGuidePosition, true)
    document.addEventListener("mousedown", onDown)
    document.addEventListener("keydown", onKey)
    return () => {
      window.removeEventListener("resize", recomputeGuidePosition)
      window.removeEventListener("scroll", recomputeGuidePosition, true)
      document.removeEventListener("mousedown", onDown)
      document.removeEventListener("keydown", onKey)
    }
  }, [guideMode, recomputeGuidePosition])

  // 录音秒表与 3 秒静音检测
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
      if (now - silenceSinceRef.current >= 3200) {
        setSilenceWarn(true)
      }
    }, 250)
    return () => window.clearInterval(timer)
  }, [recording])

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
    const active = sessionRef.current
    sessionRef.current = null
    setRecording(false)
    if (active) await active.cancel()
  }, [])

  const cancelProcessing = React.useCallback(() => {
    processAbortRef.current?.abort()
    processAbortRef.current = null
    setPhase("idle")
  }, [])

  React.useEffect(() => {
    const onHidden = () => {
      if (document.hidden) void cancelActiveRecording()
    }
    document.addEventListener("visibilitychange", onHidden)
    return () => {
      document.removeEventListener("visibilitychange", onHidden)
      cleanupPreviewAudio()
      processAbortRef.current?.abort()
      void cancelActiveRecording()
    }
  }, [cancelActiveRecording, cleanupPreviewAudio])

  // 录音中支持按 Esc 立即取消
  React.useEffect(() => {
    if (!recording) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault()
        void cancelActiveRecording()
        toast.add({ title: "已取消录音", type: "info" })
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [recording, cancelActiveRecording])

  const runTranscribeAndDispatch = React.useCallback(
    async (draft: VoiceDraftRecord) => {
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
          const reason = tr.userMessage || "暂未能识别语音，录音已暂存本机可重试"
          setFailedDraft(draft)
          setFailedReason(reason)
          toast.add({ title: reason, type: "warning" })
          return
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
        setFailedDraft(null)
        setFailedReason("")
        cleanupPreviewAudio()
        if (finalText) {
          onTranscriptReady?.(finalText, { autoSend: directSend })
          toast.add({
            title:
              dispatched?.polishStatus === "degraded_raw"
                ? "已填入原始识别文字"
                : "语音已转写并填入",
            type: "success",
          })
        }
      } catch {
        if (ac.signal.aborted) return
        const reason = "语音识别异常，录音已暂存本机可重试"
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
    [cleanupPreviewAudio, compact, directSend, onTranscriptReady]
  )

  const finishRecording = React.useCallback(
    async (autoReachedLimit = false) => {
      if (stoppingRef.current || !sessionRef.current) return
      stoppingRef.current = true
      const handle = sessionRef.current
      sessionRef.current = null
      setRecording(false)
      try {
        const result = await handle.stop()
        if (!result) return
        if (result.durationMs < OFFICE_VOICE_MIN_DURATION_MS && !autoReachedLimit) {
          toast.add({ title: "说话时间太短，请再试一次", type: "info" })
          return
        }
        if (autoReachedLimit) {
          toast.add({ title: "已达单次 60 秒上限，正在自动转写…", type: "info" })
        }
        const draft: VoiceDraftRecord = {
          id: `vd-${Date.now().toString(36)}`,
          createdAtMs: Date.now(),
          durationSec: result.durationSec,
          mimeType: result.mimeType,
          blob: result.blob,
        }
        await saveVoiceDraft(draft)
        onDraftSaved?.(result.durationSec)
        await runTranscribeAndDispatch(draft)
      } finally {
        stoppingRef.current = false
      }
    },
    [onDraftSaved, runTranscribeAndDispatch]
  )

  const handleStartClick = async () => {
    if (processing) return
    if (recording) {
      await finishRecording(false)
      return
    }

    // 1. 未配置语音识别时先拦不录，绝不白录半分钟
    if (voiceCfg && !asrReady) {
      setGuideMode((prev) => (prev === "unconfigured" ? null : "unconfigured"))
      return
    }

    // 2. 局域网非安全上下文无法开麦，弹出「选择录音文件转写」轻浮层
    const micCheck = isVoiceMicSupported()
    if (!micCheck.supported) {
      setGuideMode((prev) => (prev === "lan_upload" ? null : "lan_upload"))
      return
    }

    setGuideMode(null)
    emitOfficeVoiceRecordingStarted()
    const started = await startOfficeVoiceRecording({
      maxDurationSec: OFFICE_VOICE_MAX_DURATION_SEC,
      onLevel: (lv) => {
        setMicLevel(lv)
        if (lv > 0.06) {
          silenceSinceRef.current = Date.now()
          setSilenceWarn(false)
        }
      },
      onMaxDuration: () => {
        void finishRecording(true)
      },
      onError: (reason) => {
        if (reason === "insecure_context" || reason === "unsupported") {
          setGuideMode("lan_upload")
        } else if (reason === "permission_denied") {
          toast.add({
            title: "未开启麦克风权限，您可在浏览器地址栏允许权限或改用上传录音转写",
            type: "warning",
          })
          setGuideMode("lan_upload")
        } else {
          toast.add({ title: "暂时无法启动麦克风，可尝试上传录音文件转写", type: "warning" })
          setGuideMode("lan_upload")
        }
      },
    })
    if (started) {
      sessionRef.current = started
      setRecording(true)
    }
  }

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

      {/* 态 1 / 态 2 / 态 3：原地丝滑切换，零布局跳动 */}
      {recording ? (
        <div
          role="status"
          aria-live="polite"
          className="inline-flex h-9 items-center gap-2.5 rounded-full bg-[var(--office-vermilion-tint)] pr-1.5 pl-3 ring-1 ring-[var(--office-vermilion)]/35 max-sm:min-h-[44px] max-sm:w-full max-sm:justify-between max-sm:rounded-2xl max-sm:px-3"
        >
          <div className="flex min-w-0 items-center gap-2">
            <span
              aria-hidden="true"
              className="size-1.5 shrink-0 rounded-full bg-[var(--office-vermilion)]"
            />
            <span
              className={cn(
                "shrink-0 font-mono text-xs font-semibold tabular-nums",
                warnNearLimit ? "text-[var(--warning-foreground)]" : "text-[var(--office-fg)]"
              )}
            >
              {warnNearLimit
                ? `${formatVoiceDuration(elapsedSec)} / 01:00`
                : formatVoiceDuration(elapsedSec)}
            </span>

            {/* 实时音量声波柱（仅 transform scaleY 驱动，兼容 prefers-reduced-motion） */}
            <span aria-hidden="true" className="inline-flex h-4 items-center gap-[3px]">
              {WAVE_WEIGHTS.map((w, i) => {
                const scale = Math.max(0.24, Math.min(1, 0.24 + micLevel * w * 0.95))
                return (
                  <span
                    key={i}
                    style={{ transform: `scaleY(${scale.toFixed(2)})` }}
                    className={cn(
                      "h-4 w-[2.5px] origin-center rounded-full bg-[var(--office-vermilion)] transition-transform duration-75 motion-reduce:scale-y-50 motion-reduce:transition-none",
                      i >= 5 && "max-sm:hidden"
                    )}
                  />
                )
              })}
            </span>

            {silenceWarn && (
              <span className="truncate text-[11.5px] text-[var(--warning-foreground)]">
                未检测到声音
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => {
                void cancelActiveRecording()
                toast.add({ title: "已取消录音", type: "info" })
              }}
              aria-label="取消录音"
              className="inline-flex h-7 items-center rounded-[10px] px-2.5 text-xs font-medium text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)] max-sm:min-h-[44px]"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => void finishRecording(false)}
              aria-label="完成录音并转写"
              className="inline-flex h-7 items-center gap-1 rounded-full bg-[var(--office-vermilion-solid)] px-3 text-xs font-semibold text-[var(--office-vermilion-on-solid)] hover:opacity-90 max-sm:min-h-[44px]"
            >
              <CheckIcon className="size-3" />
              <span>完成</span>
            </button>
          </div>
        </div>
      ) : processing ? (
        <div className="inline-flex h-9 items-center gap-2 rounded-full bg-[var(--office-muted)] pr-1.5 pl-3 text-xs text-[var(--office-fg-secondary)] max-sm:min-h-[44px]">
          <Spinner className="size-3.5 shrink-0" />
          <span>{phase === "polishing" ? "整理口语…" : "听写中…"}</span>
          <button
            type="button"
            aria-label="取消识别"
            onClick={() => {
              cancelProcessing()
              toast.add({ title: "已取消识别", type: "info" })
            }}
            className="inline-flex size-6 items-center justify-center rounded-[10px] text-[var(--office-fg-muted)] hover:bg-[var(--office-hover)] hover:text-[var(--office-fg)] max-sm:size-11"
          >
            <XIcon className="size-3.5" />
          </button>
        </div>
      ) : (
        <button
          ref={triggerBtnRef}
          type="button"
          onClick={() => void handleStartClick()}
          aria-expanded={Boolean(guideMode)}
          title="点击开始语音输入"
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full bg-[var(--office-vermilion-soft)] font-semibold text-[var(--office-vermilion-text)] transition-colors hover:bg-[var(--office-vermilion-solid)] hover:text-[var(--office-vermilion-on-solid)] max-sm:min-h-[44px]",
            compact ? "h-8 px-3 text-xs" : "h-9 px-3.5 text-xs"
          )}
        >
          <MicIcon className="size-3.5 shrink-0" />
          <span>{label}</span>
        </button>
      )}

      {/* 态 4：失败保音恢复条 */}
      {!recording && !processing && failedDraft && (
        <div className="flex flex-wrap items-center gap-1.5 rounded-[10px] bg-[var(--warning-soft)] px-2.5 py-1 text-xs text-[var(--warning-foreground)]">
          <span className="max-w-[200px] truncate tabular-nums" title={failedReason || undefined}>
            {failedReason || `暂存录音 ${failedDraft.durationSec} 秒`}
          </span>
          <button
            type="button"
            onClick={() => void runTranscribeAndDispatch(failedDraft)}
            className="inline-flex h-7 items-center gap-0.5 rounded-[10px] px-2 font-semibold hover:bg-black/10 max-sm:min-h-[44px]"
          >
            <RotateCcwIcon className="size-3" />
            <span>重试</span>
          </button>
          <button
            type="button"
            aria-label={previewPlaying ? "停止试听" : "试听录音"}
            onClick={handlePlayDraft}
            className="inline-flex h-7 items-center gap-0.5 rounded-[10px] px-2 hover:bg-black/10 max-sm:min-h-[44px]"
          >
            <PlayIcon className="size-3" />
            <span>{previewPlaying ? "停" : "试听"}</span>
          </button>
          {onOpenVoiceSettings && (
            <button
              type="button"
              onClick={onOpenVoiceSettings}
              className="inline-flex h-7 items-center gap-0.5 rounded-[10px] px-2 hover:bg-black/10 max-sm:min-h-[44px]"
            >
              <SettingsIcon className="size-3" />
              <span>设置</span>
            </button>
          )}
          <button
            type="button"
            aria-label="丢弃暂存录音"
            onClick={() => void handleDiscardDraft()}
            className="inline-flex size-7 items-center justify-center rounded-[10px] hover:bg-black/10 max-sm:size-11"
          >
            <Trash2Icon className="size-3" />
          </button>
        </div>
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
          <div className="flex items-start justify-between gap-2">
            <h4 className="text-[13.5px] font-semibold">
              {guideMode === "lan_upload" ? "上传录音转文字" : "尚未开启语音输入"}
            </h4>
            <button
              type="button"
              aria-label="关闭提示"
              onClick={() => setGuideMode(null)}
              className="inline-flex size-6 shrink-0 items-center justify-center rounded-[10px] text-[var(--office-fg-muted)] hover:bg-[var(--office-muted)] max-sm:size-11"
            >
              <XIcon className="size-3.5" />
            </button>
          </div>

          {guideMode === "lan_upload" ? (
            <div className="mt-2 flex flex-col gap-3">
              <p className="text-xs leading-relaxed text-[var(--office-fg-secondary)]">
                当前网络地址受浏览器安全限制无法直接开麦，可直接选择录音文件转写（支持常见音频，≤ 15 MB）。
              </p>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-full bg-[var(--office-primary)] px-4 text-xs font-semibold text-[var(--office-primary-fg)] hover:opacity-90 max-sm:min-h-[44px]"
              >
                <UploadIcon className="size-3.5" />
                <span>选择录音文件</span>
              </button>
              <button
                type="button"
                onClick={() => setMicHelpOpen((v) => !v)}
                className="inline-flex items-center gap-1 self-start text-[11.5px] text-[var(--office-fg-muted)] hover:text-[var(--office-fg)] max-sm:min-h-[44px]"
              >
                <span>如何直接开启麦克风</span>
                <ChevronDownIcon
                  className={cn("size-3 transition-transform", micHelpOpen && "rotate-180")}
                />
              </button>
              {micHelpOpen && (
                <p className="rounded-[10px] bg-[var(--office-muted)] p-2.5 text-[11.5px] leading-relaxed text-[var(--office-fg-secondary)]">
                  在本机打开页面，或通过加密域名访问，即可直接点击说话实时录音。
                </p>
              )}
            </div>
          ) : (
            <div className="mt-2 flex flex-col gap-3">
              <p className="text-xs leading-relaxed text-[var(--office-fg-secondary)]">
                {canAutoSetup
                  ? "已检测到可用的模型服务，可一键开启语音输入与播报。"
                  : "请先在「设置 → 模型与语音」中启用支持语音的模型服务。"}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                {canAutoSetup && (
                  <button
                    type="button"
                    disabled={autoSettingUp}
                    onClick={() => void handleQuickAutoSetup()}
                    className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-full bg-[var(--office-primary)] px-4 text-xs font-semibold text-[var(--office-primary-fg)] hover:opacity-90 disabled:opacity-50 max-sm:min-h-[44px]"
                  >
                    {autoSettingUp ? (
                      <Spinner className="size-3.5" />
                    ) : (
                      <SparklesIcon className="size-3.5" />
                    )}
                    <span>{autoSettingUp ? "配置中…" : "一键自动配置"}</span>
                  </button>
                )}
                {onOpenVoiceSettings && (
                  <button
                    type="button"
                    onClick={() => {
                      setGuideMode(null)
                      onOpenVoiceSettings()
                    }}
                    className={cn(
                      "inline-flex h-9 items-center justify-center gap-1.5 px-4 text-xs font-medium max-sm:min-h-[44px]",
                      canAutoSetup
                        ? "rounded-[10px] bg-[var(--office-secondary)] text-[var(--office-fg)] hover:bg-[var(--office-hover)]"
                        : "w-full rounded-full bg-[var(--office-primary)] font-semibold text-[var(--office-primary-fg)] hover:opacity-90"
                    )}
                  >
                    <SettingsIcon className="size-3.5" />
                    <span>去语音设置</span>
                  </button>
                )}
              </div>
            </div>
          )}
          </div>,
          document.body
        )}
    </div>
  )
}
