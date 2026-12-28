import * as React from "react"
import { createPortal } from "react-dom"
import {
  CheckIcon,
  ChevronDownIcon,
  LockIcon,
  PlayIcon,
  RotateCcwIcon,
  SettingsIcon,
  SparklesIcon,
  Trash2Icon,
  UploadIcon,
  XIcon,
} from "lucide-react"
import { Spinner } from "@/components/ui/spinner"
import {
  getBrowserSpeechFallbackHint,
  type BrowserSpeechSupportReason,
} from "@/office/voice/office-browser-speech"
import { formatVoiceDuration } from "@/office/voice/office-voice-wav"
import type { PttGesturePhase } from "@/office/voice/use-voice-ptt-gesture"
import type { VoiceDraftRecord } from "@/office/voice/voice-draft-store"
import { cn } from "@/lib/utils"

const FLOAT_WAVE_WEIGHTS = [0.45, 0.78, 1, 0.82, 0.55, 0.9, 0.42] as const

export interface VoiceGuidePosition {
  mobile: boolean
  left: number
  top?: number
  bottom?: number
  width: number
}

/** 计算前置引导浮层相对触发按钮的视口防溢出定位，并统一处理外部点击与 Esc 关闭。 */
export function useVoiceGuidePosition({
  open,
  rootRef,
  anchorRef,
  portalRef,
  onClose,
}: {
  open: boolean
  rootRef: React.RefObject<HTMLDivElement | null>
  anchorRef: React.RefObject<HTMLButtonElement | null>
  portalRef: React.RefObject<HTMLDivElement | null>
  onClose: () => void
}): VoiceGuidePosition | null {
  const [pos, setPos] = React.useState<VoiceGuidePosition | null>(null)

  const recompute = React.useCallback(() => {
    if (typeof window === "undefined") return
    const vw = window.innerWidth
    const vh = window.innerHeight
    if (vw < 640) {
      setPos({ mobile: true, left: 12, bottom: 12, width: Math.max(260, vw - 24) })
      return
    }
    const anchor = anchorRef.current ?? rootRef.current
    if (!anchor) return
    const rect = anchor.getBoundingClientRect()
    const panelW = Math.min(320, vw - 24)
    const left = Math.max(12, Math.min(vw - panelW - 12, rect.right - panelW))
    const spaceAbove = rect.top - 12
    const spaceBelow = vh - rect.bottom - 12
    if (spaceAbove >= 220 || spaceAbove >= spaceBelow) {
      setPos({ mobile: false, left, bottom: Math.max(12, vh - rect.top + 8), width: panelW })
    } else {
      setPos({ mobile: false, left, top: Math.min(vh - 120, rect.bottom + 8), width: panelW })
    }
  }, [anchorRef, rootRef])

  React.useEffect(() => {
    if (!open) {
      setPos(null)
      return
    }
    recompute()
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node
      if (!rootRef.current?.contains(target) && !portalRef.current?.contains(target)) {
        onClose()
      }
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose()
    }
    window.addEventListener("resize", recompute)
    window.addEventListener("scroll", recompute, true)
    document.addEventListener("mousedown", onDown)
    document.addEventListener("keydown", onKey)
    return () => {
      window.removeEventListener("resize", recompute)
      window.removeEventListener("scroll", recompute, true)
      document.removeEventListener("mousedown", onDown)
      document.removeEventListener("keydown", onKey)
    }
  }, [open, onClose, portalRef, recompute, rootRef])

  return pos
}

/** 失败保音恢复条：支持重试转写、本机试听（含 ObjectURL 安全释放）、直达语音设置与丢弃。 */
export function VoiceDraftRecoveryBar({
  draft,
  reason,
  playing,
  onRetry,
  onTogglePlay,
  onOpenSettings,
  onDiscard,
}: {
  draft: VoiceDraftRecord
  reason: string
  playing: boolean
  onRetry: () => void
  onTogglePlay: () => void
  onOpenSettings?: () => void
  onDiscard: () => void
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5 rounded-[10px] bg-[var(--warning-soft)] px-2.5 py-1 text-xs text-[var(--warning-foreground)]">
      <span className="max-w-[200px] truncate tabular-nums" title={reason || undefined}>
        {reason || `暂存录音 ${draft.durationSec} 秒`}
      </span>
      <button
        type="button"
        onClick={onRetry}
        className="inline-flex h-7 items-center gap-0.5 rounded-[10px] px-2 font-semibold hover:bg-black/10 max-sm:min-h-[44px]"
      >
        <RotateCcwIcon className="size-3" />
        <span>重试</span>
      </button>
      <button
        type="button"
        aria-label={playing ? "停止试听" : "试听录音"}
        onClick={onTogglePlay}
        className="inline-flex h-7 items-center gap-0.5 rounded-[10px] px-2 hover:bg-black/10 max-sm:min-h-[44px]"
      >
        <PlayIcon className="size-3" />
        <span>{playing ? "停" : "试听"}</span>
      </button>
      {onOpenSettings && (
        <button
          type="button"
          onClick={onOpenSettings}
          className="inline-flex h-7 items-center gap-0.5 rounded-[10px] px-2 hover:bg-black/10 max-sm:min-h-[44px]"
        >
          <SettingsIcon className="size-3" />
          <span>设置</span>
        </button>
      )}
      <button
        type="button"
        aria-label="丢弃暂存录音"
        onClick={onDiscard}
        className="inline-flex size-7 items-center justify-center rounded-[10px] hover:bg-black/10 max-sm:size-11"
      >
        <Trash2Icon className="size-3" />
      </button>
    </div>
  )
}

/** 按住说话期（S1~S4）上方 52px 实底浮层胶囊：无毛玻璃、禁假声波，含取消预警与精准免手锁扣靶区。 */
export function VoiceHoldFloatingCapsule({
  phase,
  anchorRef,
  lockTargetRef,
  showLockTarget,
  elapsedSec,
  warnNearLimit,
  recordingMode,
  micLevel,
  silenceWarn,
  liveTranscript,
}: {
  phase: PttGesturePhase
  anchorRef: React.RefObject<HTMLButtonElement | null>
  lockTargetRef: React.RefObject<HTMLDivElement | null>
  showLockTarget: boolean
  elapsedSec: number
  warnNearLimit: boolean
  recordingMode: "asr" | "browser"
  micLevel: number
  silenceWarn: boolean
  liveTranscript: string
}) {
  const [pos, setPos] = React.useState<{ mobile: boolean; left: number; bottom: number; width: number } | null>(null)

  React.useLayoutEffect(() => {
    if (typeof window === "undefined") return
    const update = () => {
      const vw = window.innerWidth
      const vh = window.innerHeight
      if (vw < 640) {
        setPos({ mobile: true, left: 12, bottom: 76, width: Math.max(260, vw - 24) })
        return
      }
      const rect = anchorRef.current?.getBoundingClientRect()
      const width = Math.min(360, vw - 24)
      if (!rect) {
        setPos({ mobile: false, left: Math.max(12, vw - width - 20), bottom: 84, width })
        return
      }
      const left = Math.max(12, Math.min(vw - width - 12, rect.right - width))
      const bottom = Math.max(12, Math.min(vh - 64, vh - rect.top + 10))
      setPos({ mobile: false, left, bottom, width })
    }
    update()
    window.addEventListener("resize", update)
    window.addEventListener("scroll", update, true)
    return () => {
      window.removeEventListener("resize", update)
      window.removeEventListener("scroll", update, true)
    }
  }, [anchorRef])

  if (!pos || typeof document === "undefined") return null
  const isCancel = phase === "cancel_preview"
  const isLockHover = phase === "lock_hover"

  return createPortal(
    <div
      role="status"
      aria-live="polite"
      style={
        pos.mobile
          ? undefined
          : { left: `${pos.left}px`, bottom: `${pos.bottom}px`, width: `${pos.width}px` }
      }
      className="pointer-events-none fixed z-50 flex flex-col gap-2 max-sm:inset-x-3 max-sm:bottom-[max(72px,calc(env(safe-area-inset-bottom)+64px))]"
    >
      {liveTranscript && <VoiceLivePreviewPanel text={liveTranscript} cancel={isCancel} pulse={phase === "holding"} />}
      <div
        className={cn(
          "flex h-[52px] items-center justify-between gap-2.5 rounded-full px-3.5 shadow-[var(--office-shadow-lift)] ring-1 transition-colors max-sm:rounded-2xl",
          isCancel
            ? "bg-[var(--destructive-soft)] text-[var(--destructive-foreground)] ring-[var(--destructive)]/55"
            : "bg-[var(--office-card)] text-[var(--office-fg)] ring-[var(--office-vermilion)]/45"
        )}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <span
            aria-hidden="true"
            className={cn(
              "size-2 shrink-0 rounded-full",
              isCancel ? "bg-[var(--destructive)]" : "bg-[var(--office-vermilion)] animate-pulse motion-reduce:animate-none"
            )}
          />
          <span
            className={cn(
              "shrink-0 font-mono text-xs font-semibold tabular-nums",
              isCancel
                ? "text-[var(--destructive-foreground)]"
                : warnNearLimit
                  ? "text-[var(--warning-foreground)]"
                  : "text-[var(--office-fg)]"
            )}
          >
            {warnNearLimit ? `${formatVoiceDuration(elapsedSec)} / 01:00` : formatVoiceDuration(elapsedSec)}
          </span>

          {isCancel ? (
            <span className="truncate text-xs font-semibold text-[var(--destructive-foreground)]">
              松手取消
            </span>
          ) : isLockHover ? (
            <span className="truncate text-xs font-semibold text-[var(--office-vermilion-text)]">
              松手持续录音
            </span>
          ) : recordingMode === "browser" ? (
            <span className="min-w-0 truncate text-xs text-[var(--office-fg-secondary)]">正在听写</span>
          ) : (
            <div className="flex min-w-0 items-center gap-2">
              <span aria-hidden="true" className="inline-flex h-4 items-center gap-[3px]">
                {FLOAT_WAVE_WEIGHTS.map((w, i) => {
                  const scale =
                    phase === "arming"
                      ? 0.32
                      : Math.max(0.24, Math.min(1, 0.24 + micLevel * w * 0.95))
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
              {silenceWarn && phase === "holding" && (
                <span className="truncate text-[11.5px] text-[var(--warning-foreground)]">
                  未检测到声音
                </span>
              )}
            </div>
          )}
        </div>

        {showLockTarget && (
          <div
            ref={lockTargetRef}
            aria-hidden="true"
            className={cn(
              "flex h-11 min-w-[44px] shrink-0 items-center justify-center gap-1 rounded-full px-2.5 text-[11.5px] font-medium transition-transform duration-100 motion-reduce:transition-none",
              isLockHover
                ? "scale-105 bg-[var(--office-vermilion-solid)] text-[var(--office-vermilion-on-solid)]"
                : "bg-[var(--office-muted)] text-[var(--office-fg-secondary)]"
            )}
          >
            <LockIcon className="size-3.5" />
            <span>免手</span>
          </div>
        )}
      </div>
    </div>,
    document.body
  )
}

/** S5 免手持续录音条：展示真实声波或听写状态，支持点击取消 / 完成。 */
export function VoiceLockedRecordingBar({
  elapsedSec,
  warnNearLimit,
  recordingMode,
  micLevel,
  silenceWarn,
  onCancel,
  onFinish,
}: {
  elapsedSec: number
  warnNearLimit: boolean
  recordingMode: "asr" | "browser"
  micLevel: number
  silenceWarn: boolean
  onCancel: () => void
  onFinish: () => void
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="inline-flex h-9 items-center gap-2.5 rounded-full bg-[var(--office-vermilion-tint)] pr-1.5 pl-3 ring-1 ring-[var(--office-vermilion)]/35 max-sm:min-h-[44px] max-sm:w-full max-sm:justify-between max-sm:rounded-2xl max-sm:px-3"
    >
      <div className="flex min-w-0 items-center gap-2">
        <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-[var(--office-vermilion)]" />
        <span
          className={cn(
            "shrink-0 font-mono text-xs font-semibold tabular-nums",
            warnNearLimit ? "text-[var(--warning-foreground)]" : "text-[var(--office-fg)]"
          )}
        >
          {warnNearLimit ? `${formatVoiceDuration(elapsedSec)} / 01:00` : formatVoiceDuration(elapsedSec)}
        </span>
        {recordingMode === "browser" ? (
          <span className="min-w-0 truncate text-xs text-[var(--office-fg-secondary)]">正在听写</span>
        ) : (
          <>
            <span aria-hidden="true" className="inline-flex h-4 items-center gap-[3px]">
              {FLOAT_WAVE_WEIGHTS.map((w, i) => (
                <span
                  key={i}
                  style={{ transform: `scaleY(${Math.max(0.24, Math.min(1, 0.24 + micLevel * w * 0.95)).toFixed(2)})` }}
                  className={cn(
                    "h-4 w-[2.5px] origin-center rounded-full bg-[var(--office-vermilion)] transition-transform duration-75 motion-reduce:scale-y-50 motion-reduce:transition-none",
                    i >= 5 && "max-sm:hidden"
                  )}
                />
              ))}
            </span>
            {silenceWarn && (
              <span className="truncate text-[11.5px] text-[var(--warning-foreground)]">未检测到声音</span>
            )}
          </>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          onClick={onCancel}
          aria-label="取消录音"
          className="inline-flex h-7 items-center rounded-[10px] px-2.5 text-xs font-medium text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)] max-sm:min-h-[44px]"
        >
          取消
        </button>
        <button
          type="button"
          onClick={onFinish}
          aria-label="完成录音并转写"
          className="inline-flex h-7 items-center gap-1 rounded-full bg-[var(--office-vermilion-solid)] px-3 text-xs font-semibold text-[var(--office-vermilion-on-solid)] hover:opacity-90 max-sm:min-h-[44px]"
        >
          <CheckIcon className="size-3" />
          <span>完成</span>
        </button>
      </div>
    </div>
  )
}

/** S8 前置引导浮层内层内容：严格零研发术语、零多余副标题。 */
export function VoiceGuideDialogContent({
  guideMode,
  uploadLabel,
  micHelpOpen,
  onToggleMicHelp,
  onPickFile,
  canAutoSetup,
  autoSettingUp,
  browserFallbackReason,
  onQuickAutoSetup,
  onOpenVoiceSettings,
  onClose,
}: {
  guideMode: "unconfigured" | "lan_upload"
  uploadLabel: string
  micHelpOpen: boolean
  onToggleMicHelp: () => void
  onPickFile: () => void
  canAutoSetup: boolean
  autoSettingUp: boolean
  browserFallbackReason: BrowserSpeechSupportReason | null
  onQuickAutoSetup: () => void
  onOpenVoiceSettings?: () => void
  onClose: () => void
}) {
  return (
    <>
      <div className="flex items-start justify-between gap-2">
        <h4 className="text-[13.5px] font-semibold">
          {guideMode === "lan_upload" ? "上传录音转文字" : "暂无法直接听写"}
        </h4>
        <button
          type="button"
          aria-label="关闭提示"
          onClick={onClose}
          className="inline-flex size-6 shrink-0 items-center justify-center rounded-[10px] text-[var(--office-fg-muted)] hover:bg-[var(--office-muted)] max-sm:size-11"
        >
          <XIcon className="size-3.5" />
        </button>
      </div>
      {guideMode === "lan_upload" ? (
        <div className="mt-2 flex flex-col gap-3">
          <p className="text-xs leading-relaxed text-[var(--office-fg-secondary)]">
            当前地址受浏览器限制无法直接开麦，可直接上传录音文件转写（≤ 15 MB）。
          </p>
          <button
            type="button"
            onClick={onPickFile}
            className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-full bg-[var(--office-primary)] px-4 text-xs font-semibold text-[var(--office-primary-fg)] hover:opacity-90 max-sm:min-h-[44px]"
          >
            <UploadIcon className="size-3.5" />
            <span>{uploadLabel}</span>
          </button>
          <button
            type="button"
            onClick={onToggleMicHelp}
            className="inline-flex items-center gap-1 self-start text-[11.5px] text-[var(--office-fg-muted)] hover:text-[var(--office-fg)] max-sm:min-h-[44px]"
          >
            <span>如何直接开启麦克风</span>
            <ChevronDownIcon className={cn("size-3 transition-transform", micHelpOpen && "rotate-180")} />
          </button>
          {micHelpOpen && (
            <p className="rounded-[10px] bg-[var(--office-muted)] p-2.5 text-[11.5px] leading-relaxed text-[var(--office-fg-secondary)]">
              在本机打开页面，或通过加密地址访问，即可按住直接说话。
            </p>
          )}
        </div>
      ) : (
        <div className="mt-2 flex flex-col gap-3">
          <p className="text-xs leading-relaxed text-[var(--office-fg-secondary)]">
            {canAutoSetup
              ? "已检测到可用的模型服务，可一键开启语音输入与播报。"
              : getBrowserSpeechFallbackHint(browserFallbackReason)}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {canAutoSetup && (
              <button
                type="button"
                disabled={autoSettingUp}
                onClick={onQuickAutoSetup}
                className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-full bg-[var(--office-primary)] px-4 text-xs font-semibold text-[var(--office-primary-fg)] hover:opacity-90 disabled:opacity-50 max-sm:min-h-[44px]"
              >
                {autoSettingUp ? <Spinner className="size-3.5" /> : <SparklesIcon className="size-3.5" />}
                <span>{autoSettingUp ? "配置中…" : "一键自动配置"}</span>
              </button>
            )}
            {onOpenVoiceSettings && (
              <button
                type="button"
                onClick={onOpenVoiceSettings}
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
    </>
  )
}

export function VoiceProcessingBar({ phase, onCancel }: {
  phase: "polishing" | "transcribing"
  onCancel: () => void
}) {
  return (
    <div className="inline-flex h-9 items-center gap-2 rounded-full bg-[var(--office-muted)] pr-1.5 pl-3 text-xs text-[var(--office-fg-secondary)] max-sm:min-h-[44px]">
      <Spinner className="size-3.5 shrink-0" />
      <span>{phase === "polishing" ? "整理口语…" : "听写中…"}</span>
      <button
        type="button"
        aria-label="取消识别"
        onClick={onCancel}
        className="inline-flex size-6 items-center justify-center rounded-[10px] text-[var(--office-fg-muted)] hover:bg-[var(--office-hover)] hover:text-[var(--office-fg)] max-sm:size-11"
      >
        <XIcon className="size-3.5" />
      </button>
    </div>
  )
}

export function VoiceLivePreviewPanel({ text, cancel, pulse, processing }: {
  text: string
  cancel?: boolean
  pulse?: boolean
  processing?: boolean
}) {
  const scroller = React.useRef<HTMLDivElement>(null)
  React.useLayoutEffect(() => {
    const el = scroller.current!
    const updateMask = () => {
      const mask = el.scrollHeight > el.clientHeight && el.scrollTop > 0
        ? "linear-gradient(to bottom, transparent, black 12px)" : ""
      el.style.maskImage = mask
      el.style.webkitMaskImage = mask
    }
    const follow = () => {
      el.scrollTop = el.scrollHeight
      updateMask()
    }
    follow()
    const observer = new ResizeObserver(follow)
    observer.observe(el)
    el.addEventListener("scroll", updateMask)
    return () => {
      el.removeEventListener("scroll", updateMask)
      observer.disconnect()
    }
  }, [text])

  return (
    <div className={cn(
      "rounded-2xl px-3.5 py-2.5 opacity-100 shadow-[var(--office-shadow-lift)] ring-1",
      !processing && "motion-safe:animate-in motion-safe:fade-in motion-safe:duration-[160ms]",
      cancel
        ? "bg-[color-mix(in_srgb,var(--destructive)_14%,var(--office-card))] ring-[var(--destructive)]/40"
        : "bg-[var(--office-card)] ring-[var(--office-hairline-strong)]"
    )}>
      <div ref={scroller} className={cn(
        "max-h-[64px] overflow-y-auto overscroll-contain text-[13.5px] leading-[1.55] whitespace-pre-wrap [overflow-wrap:anywhere] [@media(max-height:559px)]:max-h-[43px]",
        cancel ? "text-[var(--office-fg)]/55" : processing ? "text-[var(--office-fg)]/70" : "text-[var(--office-fg)]"
      )}>
        {text ? <span data-i18n-ignore="true">{text}</span> : <span className="text-[13px] text-[var(--office-fg-muted)]">正在聆听…</span>}
        {text && pulse && <span aria-hidden="true" className="ml-1 inline-block size-1.5 animate-pulse rounded-full bg-[var(--office-vermilion)] align-middle motion-reduce:animate-none motion-reduce:opacity-60" />}
      </div>
    </div>
  )
}

export function VoicePreviewPortal({ anchorRef, locked, processing, text, complete }: {
  anchorRef: React.RefObject<HTMLElement | null>
  locked: boolean
  processing: boolean
  text: string
  complete: boolean
}) {
  const [listening, setListening] = React.useState(false)
  const [retained, setRetained] = React.useState("")
  const [pos, setPos] = React.useState<React.CSSProperties>()
  const active = locked || processing
  const leaving = !active && complete && !!retained

  React.useEffect(() => {
    if (!locked || text) return
    const timer = window.setTimeout(() => setListening(true), 1500)
    return () => {
      window.clearTimeout(timer)
      setListening(false)
    }
  }, [locked, text])

  React.useLayoutEffect(() => {
    if (leaving) {
      const timer = window.setTimeout(() => setRetained(""), 150)
      return () => window.clearTimeout(timer)
    }
    setRetained(active ? text : "")
  }, [active, text, leaving])

  React.useLayoutEffect(() => {
    const anchor = anchorRef.current
    if (!active || !anchor) return
    const update = () => {
      const rect = anchor.getBoundingClientRect()
      const vw = window.innerWidth
      const bottom = window.innerHeight - rect.top + 10
      const width = Math.min(360, vw - 24)
      const left = Math.max(12, Math.min(vw - width - 12, rect.right - width))
      setPos(vw < 640 ? { bottom } : { bottom, left, width })
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(anchor)
    window.addEventListener("resize", update)
    window.addEventListener("scroll", update, true)
    return () => {
      observer.disconnect()
      window.removeEventListener("resize", update)
      window.removeEventListener("scroll", update, true)
    }
  }, [anchorRef, active, locked])

  if (!pos || (!leaving && !(active && text) && !(locked && listening))) return null
  return createPortal(
    <div style={pos} role="status" className={cn(
      "fixed z-50 max-sm:inset-x-3",
      locked ? "pointer-events-auto" : "pointer-events-none",
      leaving && "motion-safe:animate-out motion-safe:fade-out motion-safe:duration-150 motion-safe:fill-mode-forwards"
    )}>
      <VoiceLivePreviewPanel text={leaving ? retained : text} processing={!locked} pulse={locked} />
    </div>, document.body
  )
}
