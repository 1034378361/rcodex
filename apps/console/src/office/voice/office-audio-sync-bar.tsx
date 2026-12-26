import * as React from "react"
import { ListIcon, PauseIcon, PlayIcon, XIcon } from "lucide-react"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import {
  buildOfficeSummaryScript,
  fetchOfficeTtsSegmentBlobUrl,
  type OfficeVoiceSummarySegment,
} from "@/office/voice/office-voice-api"
import {
  sanitizeSpeechText,
  splitCleanSpeechPoints,
} from "@/office/voice/office-voice-wav"
import {
  OFFICE_VOICE_RECORDING_START_EVENT,
  useOfficeVoiceStatus,
} from "@/office/voice/use-office-voice-status"
import { cn } from "@/lib/utils"

export interface OfficeAudioBriefPayload {
  id?: string
  title: string
  points: string[]
  sourceText?: string
  audioUrl?: string
  audioHash?: string
  /** 用户主动点击「朗读」按钮时传 true，弹出即播；严禁页面静默加载自动外放 */
  autoStart?: boolean
}

const SPEEDS = [0.8, 1, 1.25, 1.5, 2] as const

function pickChineseBrowserVoice(): SpeechSynthesisVoice | null {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return null
  try {
    const voices = window.speechSynthesis.getVoices()
    if (!voices || voices.length === 0) return null
    return (
      voices.find((v) => /zh[-_]?CN/i.test(v.lang) && /xiaoxiao|tingting|huihui|natural|google/i.test(v.name)) ||
      voices.find((v) => /zh[-_]?CN/i.test(v.lang)) ||
      voices.find((v) => /^zh/i.test(v.lang)) ||
      null
    )
  } catch {
    return null
  }
}

function cancelBrowserSpeech(): void {
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    try {
      window.speechSynthesis.cancel()
    } catch {
      // 忽略浏览器取消异常
    }
  }
}

/**
 * 52px 轻量化声画同步播报胶囊（零毛玻璃，scaleX 2px 进度线）：
 * - 优先云端 TTS（已配置且可用），未配置或云端异常时自动无缝降级浏览器原生免费朗读；
 * - 默认收起要点列表不挡半屏；展开要点彻底清洗 Markdown 符号，leading-[1.6] 根治 375px 叠字；
 * - 监听开始录音事件自动暂停（播录互斥）；关闭/卸载立即取消朗读并全量 revokeObjectURL。
 */
export function OfficeAudioSyncBar({
  payload,
  onClose,
}: {
  payload: OfficeAudioBriefPayload | null
  onClose: () => void
}) {
  const { config: voiceCfg } = useOfficeVoiceStatus()
  const ttsReady = Boolean(voiceCfg?.voiceStatus?.ttsReady ?? voiceCfg?.ttsConfigured)

  const audioRef = React.useRef<HTMLAudioElement | null>(null)
  const blobCacheRef = React.useRef<Map<number, string>>(new Map())
  const segmentsRef = React.useRef<OfficeVoiceSummarySegment[]>([])
  const fetchAbortRef = React.useRef<AbortController | null>(null)
  const sessionSeqRef = React.useRef(0)
  const activePointBtnRef = React.useRef<HTMLButtonElement | null>(null)

  const initialCleanPoints = React.useMemo(() => {
    if (!payload) return []
    const cleaned = (payload.points ?? [])
      .map((p) => sanitizeSpeechText(p))
      .filter((p) => p.length > 0)
    if (cleaned.length > 0) return cleaned
    return payload.sourceText ? splitCleanSpeechPoints(payload.sourceText) : []
  }, [payload])

  const [points, setPoints] = React.useState<string[]>(initialCleanPoints)
  const [playing, setPlaying] = React.useState(false)
  const [loadingAudio, setLoadingAudio] = React.useState(false)
  const [expanded, setExpanded] = React.useState(false)
  const [speedIdx, setSpeedIdx] = React.useState(1) // 默认 1.0x
  const [activeIdx, setActiveIdx] = React.useState(0)
  const [engineMode, setEngineMode] = React.useState<"cloud" | "local">(
    ttsReady ? "cloud" : "local"
  )

  const speedValue = SPEEDS[speedIdx] ?? 1
  const pointsRef = React.useRef(points)
  pointsRef.current = points
  const speedRef = React.useRef(speedValue)
  speedRef.current = speedValue
  const ttsReadyRef = React.useRef(ttsReady)
  ttsReadyRef.current = ttsReady

  const revokeAllBlobs = React.useCallback(() => {
    for (const url of blobCacheRef.current.values()) {
      if (url.startsWith("blob:")) URL.revokeObjectURL(url)
    }
    blobCacheRef.current.clear()
  }, [])

  const stopAllPlayback = React.useCallback(() => {
    cancelBrowserSpeech()
    const el = audioRef.current
    if (el) {
      el.pause()
    }
    setPlaying(false)
  }, [])

  // 播录互斥：用户开始录音时立即暂停播报
  React.useEffect(() => {
    const onRecStart = () => {
      stopAllPlayback()
    }
    window.addEventListener(OFFICE_VOICE_RECORDING_START_EVENT, onRecStart)
    return () => window.removeEventListener(OFFICE_VOICE_RECORDING_START_EVENT, onRecStart)
  }, [stopAllPlayback])

  // 展开列表时当前朗读段自动跟随滚入视野
  React.useEffect(() => {
    if (expanded) {
      activePointBtnRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" })
    }
  }, [activeIdx, expanded])

  React.useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = speedValue
    }
  }, [speedValue])

  const speakWithBrowserFallback = React.useCallback(
    (pointIdx: number, seq: number): boolean => {
      if (typeof window === "undefined" || !("speechSynthesis" in window)) {
        return false
      }
      const text = sanitizeSpeechText(
        pointsRef.current[pointIdx] || payload?.sourceText || ""
      )
      if (!text) return false

      cancelBrowserSpeech()
      setEngineMode("local")
      try {
        const utter = new SpeechSynthesisUtterance(text)
        const zhVoice = pickChineseBrowserVoice()
        if (zhVoice) utter.voice = zhVoice
        utter.lang = zhVoice?.lang || "zh-CN"
        utter.rate = speedRef.current
        utter.onstart = () => {
          if (seq === sessionSeqRef.current) setPlaying(true)
        }
        utter.onend = () => {
          if (seq !== sessionSeqRef.current) return
          if (pointIdx + 1 < pointsRef.current.length) {
            void playSegmentRef.current(pointIdx + 1)
          } else {
            setPlaying(false)
          }
        }
        utter.onerror = () => {
          if (seq === sessionSeqRef.current) setPlaying(false)
        }
        window.speechSynthesis.speak(utter)
        setPlaying(true)
        return true
      } catch {
        return false
      }
    },
    [payload?.sourceText]
  )

  const ensureCloudSegmentAudio = React.useCallback(
    async (pointIdx: number, seq: number): Promise<string | null> => {
      if (!payload) return null
      if (payload.audioUrl && pointIdx === 0) return payload.audioUrl
      const cached = blobCacheRef.current.get(pointIdx)
      if (cached) return cached
      if (!ttsReadyRef.current && !payload.audioHash) return null

      fetchAbortRef.current?.abort()
      const ac = new AbortController()
      fetchAbortRef.current = ac

      setLoadingAudio(true)
      try {
        let seg = segmentsRef.current[pointIdx]
        const targetText =
          pointsRef.current[pointIdx] || sanitizeSpeechText(payload.sourceText || "")
        if (!seg) {
          const scriptText =
            payload.sourceText && segmentsRef.current.length === 0
              ? sanitizeSpeechText(payload.sourceText)
              : targetText
          const script = await buildOfficeSummaryScript({
            text: scriptText,
            speed: speedRef.current,
            signal: ac.signal,
          })
          if (seq !== sessionSeqRef.current || ac.signal.aborted) return null
          if (script?.points?.length && segmentsRef.current.length === 0) {
            const cleanPts = script.points
              .map((p) => sanitizeSpeechText(p))
              .filter(Boolean)
            if (cleanPts.length > 0) setPoints(cleanPts)
          }
          if (script?.segments?.length) {
            if (segmentsRef.current.length === 0) {
              segmentsRef.current = script.segments
            }
            seg = script.segments[pointIdx] ?? script.segments[0]
          }
        }

        const audioHash = seg?.audioHash || payload.audioHash
        if (!audioHash) return null
        const nextBlobUrl = await fetchOfficeTtsSegmentBlobUrl(
          audioHash,
          seg?.spokenText || targetText,
          ac.signal
        )
        if (!nextBlobUrl) return null
        if (seq !== sessionSeqRef.current || ac.signal.aborted) {
          if (nextBlobUrl.startsWith("blob:")) URL.revokeObjectURL(nextBlobUrl)
          return null
        }
        const prevCached = blobCacheRef.current.get(pointIdx)
        if (prevCached && prevCached !== nextBlobUrl && prevCached.startsWith("blob:")) {
          URL.revokeObjectURL(prevCached)
        }
        blobCacheRef.current.set(pointIdx, nextBlobUrl)
        return nextBlobUrl
      } finally {
        if (seq === sessionSeqRef.current && !ac.signal.aborted) {
          setLoadingAudio(false)
        }
      }
    },
    [payload]
  )

  const playSegment = React.useCallback(
    async (pointIdx: number) => {
      const seq = sessionSeqRef.current
      cancelBrowserSpeech()
      setActiveIdx(pointIdx)

      const url = await ensureCloudSegmentAudio(pointIdx, seq)
      if (seq !== sessionSeqRef.current) return

      const el = audioRef.current
      if (el && url) {
        setEngineMode("cloud")
        if (el.src !== url) el.src = url
        el.currentTime = 0
        el.playbackRate = speedRef.current
        try {
          await el.play()
          if (seq === sessionSeqRef.current) setPlaying(true)
          return
        } catch {
          // 云音频播放被阻断或失败时平滑降级本机朗读
        }
      }

      const okLocal = speakWithBrowserFallback(pointIdx, seq)
      if (!okLocal && seq === sessionSeqRef.current) {
        setPlaying(false)
        toast.add({
          title: "当前浏览器暂不支持本机朗读，请先在语音设置中开启云端播报",
          type: "warning",
        })
      }
    },
    [ensureCloudSegmentAudio, speakWithBrowserFallback]
  )

  const playSegmentRef = React.useRef(playSegment)
  playSegmentRef.current = playSegment

  // 切换播报条目或卸载：清理旧音频与 ObjectURL；用户显式点「朗读」(autoStart=true) 一点即播
  React.useEffect(() => {
    sessionSeqRef.current += 1
    fetchAbortRef.current?.abort()
    fetchAbortRef.current = null
    cancelBrowserSpeech()
    setActiveIdx(0)
    setPlaying(false)
    setLoadingAudio(false)
    setExpanded(false)
    setPoints(initialCleanPoints)
    setEngineMode(ttsReadyRef.current ? "cloud" : "local")
    segmentsRef.current = []
    revokeAllBlobs()

    if (payload?.autoStart) {
      const timer = window.setTimeout(() => {
        void playSegmentRef.current(0)
      }, 20)
      return () => {
        window.clearTimeout(timer)
        sessionSeqRef.current += 1
        fetchAbortRef.current?.abort()
        fetchAbortRef.current = null
        cancelBrowserSpeech()
        const el = audioRef.current
        if (el) {
          el.pause()
          el.removeAttribute("src")
        }
        revokeAllBlobs()
        if (payload?.audioUrl?.startsWith("blob:")) {
          URL.revokeObjectURL(payload.audioUrl)
        }
      }
    }

    return () => {
      sessionSeqRef.current += 1
      fetchAbortRef.current?.abort()
      fetchAbortRef.current = null
      cancelBrowserSpeech()
      const el = audioRef.current
      if (el) {
        el.pause()
        el.removeAttribute("src")
      }
      revokeAllBlobs()
      if (payload?.audioUrl?.startsWith("blob:")) {
        URL.revokeObjectURL(payload.audioUrl)
      }
    }
  }, [payload, initialCleanPoints, revokeAllBlobs])

  if (!payload) return null

  const togglePlay = async () => {
    if (playing) {
      stopAllPlayback()
      return
    }
    await playSegment(activeIdx)
  }

  const totalCount = Math.max(1, points.length)
  const progressRatio = Math.min(1, (activeIdx + 1) / totalCount)

  return (
    <section
      aria-label="语音播报条"
      className="fixed right-5 bottom-5 z-40 w-[min(460px,calc(100vw-32px))] overflow-hidden rounded-[20px] border border-[var(--office-hairline-strong)] bg-[var(--office-card)] text-[var(--office-fg)] shadow-[var(--office-shadow-lift)] max-sm:right-3 max-sm:bottom-3 max-sm:left-3 max-sm:w-auto max-sm:rounded-2xl"
    >
      {/* 原生音频默认静音，仅用户显式点击才播放 */}
      <audio
        ref={audioRef}
        preload="none"
        onEnded={() => {
          if (activeIdx + 1 < points.length) {
            void playSegment(activeIdx + 1)
          } else {
            setPlaying(false)
          }
        }}
      />

      {/* 展开态洁净要点列表（位于 52px 主条上方，清洗全部 Markdown 符号，leading-[1.6] 根治 375px 叠字） */}
      {expanded && points.length > 0 && (
        <div className="flex max-h-[220px] flex-col gap-1 overflow-y-auto border-b border-[var(--office-hairline)] bg-[var(--office-card-warm)] p-2">
          {points.map((pt, idx) => {
            const isCurrent = idx === activeIdx
            return (
              <button
                key={idx}
                ref={isCurrent ? activePointBtnRef : undefined}
                type="button"
                onClick={() => void playSegment(idx)}
                className={cn(
                  "flex w-full items-start gap-2 rounded-[10px] px-2.5 py-2 text-left text-[13px] leading-[1.6] break-words transition-colors max-sm:min-h-[44px]",
                  isCurrent
                    ? "bg-[var(--office-vermilion-tint)] font-medium text-[var(--office-fg)] shadow-[inset_2.5px_0_0_var(--office-vermilion)]"
                    : "text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)]"
                )}
              >
                <span className="mt-[3px] shrink-0 font-mono text-[11.5px] text-[var(--office-fg-muted)] tabular-nums">
                  {idx + 1}.
                </span>
                <span className="min-w-0 flex-1">{pt}</span>
              </button>
            )
          })}
        </div>
      )}

      {/* 默认 52px 迷你单行实底轻胶囊 */}
      <div className="relative flex h-[52px] items-center justify-between gap-2.5 px-3 max-sm:min-h-[56px]">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <button
            type="button"
            disabled={loadingAudio}
            aria-label={playing ? "暂停播报" : "播放播报"}
            onClick={() => void togglePlay()}
            className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-[var(--office-primary)] text-[var(--office-primary-fg)] transition-opacity hover:opacity-90 disabled:opacity-50 max-sm:size-11"
          >
            {loadingAudio ? (
              <Spinner className="size-3.5" />
            ) : playing ? (
              <PauseIcon className="size-3.5" />
            ) : (
              <PlayIcon className="size-3.5" />
            )}
          </button>

          <div className="min-w-0 flex-1">
            <div className="truncate text-[13px] leading-tight font-semibold text-[var(--office-fg)]">
              {payload.title}
            </div>
            <div className="mt-0.5 flex items-center gap-1.5 truncate text-[11.5px] leading-tight text-[var(--office-fg-muted)] tabular-nums">
              <span>
                {activeIdx + 1} / {totalCount}
              </span>
              <span>·</span>
              <span>
                {loadingAudio
                  ? "正在准备语音…"
                  : engineMode === "cloud"
                    ? "云端语音"
                    : "本机免费语音"}
              </span>
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            aria-label="切换播报倍速"
            onClick={() => {
              const nextIdx = (speedIdx + 1) % SPEEDS.length
              setSpeedIdx(nextIdx)
              if (playing && engineMode === "local") {
                speedRef.current = SPEEDS[nextIdx] ?? 1
                void playSegment(activeIdx)
              }
            }}
            className="inline-flex h-7 items-center justify-center rounded-[10px] bg-[var(--office-muted)] px-2 font-mono text-[11.5px] font-medium text-[var(--office-fg-secondary)] hover:bg-[var(--office-hover)] tabular-nums max-sm:min-h-[44px] max-sm:min-w-[44px]"
          >
            {speedValue.toFixed(speedValue % 1 === 0 ? 1 : 2)}x
          </button>

          {points.length > 0 && (
            <button
              type="button"
              aria-expanded={expanded}
              aria-label={expanded ? "收起播报要点" : "展开播报要点"}
              onClick={() => setExpanded((v) => !v)}
              className={cn(
                "inline-flex size-8 items-center justify-center rounded-[10px] transition-colors max-sm:size-11",
                expanded
                  ? "bg-[var(--office-vermilion-soft)] text-[var(--office-vermilion-text)]"
                  : "text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)]"
              )}
            >
              <ListIcon className="size-4" />
            </button>
          )}

          <button
            type="button"
            aria-label="关闭播报"
            onClick={() => {
              stopAllPlayback()
              onClose()
            }}
            className="inline-flex size-8 items-center justify-center rounded-[10px] text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)] max-sm:size-11"
          >
            <XIcon className="size-4" />
          </button>
        </div>

        {/* 底部 2px scaleX 进度线（严禁过渡 width） */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute right-0 bottom-0 left-0 h-[2px] bg-[var(--office-hairline)]"
        >
          <div
            style={{ transform: `scaleX(${progressRatio.toFixed(3)})` }}
            className="h-full w-full origin-left bg-[var(--office-vermilion)] transition-transform duration-200 motion-reduce:transition-none"
          />
        </div>
      </div>
    </section>
  )
}
