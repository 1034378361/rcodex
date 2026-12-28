import * as React from "react"
import { ChevronDownIcon, PlayIcon, SquareIcon } from "lucide-react"
import { Spinner } from "@/components/ui/spinner"
import type { OfficeVoicePresetOption } from "@/office/office-api"
import {
  filterAndSortChineseVoices,
  isLocalTtsSupported,
  type SortedLocalVoiceEntry,
} from "@/office/voice/office-local-voices"
import { cn } from "@/lib/utils"

const LOCAL_VOICES_LOADING_TIMEOUT_MS = 800
const LOCAL_VOICES_FOLD_LIMIT = 6

/** 异步安全读取设备中文系统音色（监听 voiceschanged + 800ms 兜底定时器防永久骨架）。 */
export function useLocalChineseVoices(): {
  supported: boolean
  loading: boolean
  entries: SortedLocalVoiceEntry<SpeechSynthesisVoice>[]
} {
  const supported = isLocalTtsSupported()
  const [rawVoices, setRawVoices] = React.useState<SpeechSynthesisVoice[]>(() => {
    if (!supported) return []
    try {
      return window.speechSynthesis.getVoices() ?? []
    } catch {
      return []
    }
  })
  const [timedOut, setTimedOut] = React.useState(false)

  React.useEffect(() => {
    if (!supported) return
    const sync = () => {
      try {
        const list = window.speechSynthesis.getVoices() ?? []
        if (list.length > 0) setRawVoices(list)
      } catch {
        // 忽略个别浏览器读取异常
      }
    }
    sync()
    const synth = window.speechSynthesis
    const onChanged = () => sync()
    if (typeof synth.addEventListener === "function") {
      synth.addEventListener("voiceschanged", onChanged)
    }
    const timer = window.setTimeout(() => setTimedOut(true), LOCAL_VOICES_LOADING_TIMEOUT_MS)
    return () => {
      window.clearTimeout(timer)
      if (typeof synth.removeEventListener === "function") {
        synth.removeEventListener("voiceschanged", onChanged)
      }
    }
  }, [supported])

  const entries = React.useMemo(() => filterAndSortChineseVoices(rawVoices), [rawVoices])
  const loading = supported && rawVoices.length === 0 && !timedOut
  return { supported, loading, entries }
}

/**
 * 「播报音色与语速」双态区块（严格对齐 UX 定稿与亮暗双主题 Token 规范）：
 * - 已配拟真服务：展示预设音色卡 + 自定义音色 ID；
 * - 未配服务：隐藏无效云端卡与自定义 ID，真实呈现本机中文系统音色（B1 骨架 / B2 折叠多选 / B3 单卡引导 / B4 紧凑空态）。
 */
export function OfficeVoicePresetSection({
  ttsReady,
  presets,
  voiceIdDraft,
  customVoiceIdDraft,
  onCustomVoiceIdChange,
  onCommitCustomVoiceId,
  onSelectPresetVoice,
  onPreviewPresetVoice,
  localSupported,
  localLoading,
  localEntries,
  selectedLocalVoiceUri,
  onSelectLocalVoice,
  onPreviewLocalVoice,
  previewState,
  onGoConfigure,
  voiceSpeedDraft,
  onSpeedChange,
  onSpeedCommit,
  voiceLangDraft,
  onLangChange,
}: {
  ttsReady: boolean
  presets: OfficeVoicePresetOption[]
  voiceIdDraft: string
  customVoiceIdDraft: string
  onCustomVoiceIdChange: (next: string) => void
  onCommitCustomVoiceId: () => void
  onSelectPresetVoice: (presetId: string) => void
  onPreviewPresetVoice: (preset: OfficeVoicePresetOption) => void
  localSupported: boolean
  localLoading: boolean
  localEntries: SortedLocalVoiceEntry<SpeechSynthesisVoice>[]
  selectedLocalVoiceUri: string
  onSelectLocalVoice: (entry: SortedLocalVoiceEntry<SpeechSynthesisVoice>) => void
  onPreviewLocalVoice: (entry: SortedLocalVoiceEntry<SpeechSynthesisVoice>) => void
  previewState: { voiceId: string; status: "loading" | "playing" } | null
  onGoConfigure: () => void
  voiceSpeedDraft: number
  onSpeedChange: (speed: number) => void
  onSpeedCommit: (speed: number) => void
  voiceLangDraft: "zh-CN" | "en-US" | "auto"
  onLangChange: (lang: "zh-CN" | "en-US" | "auto") => void
}) {
  const [expandedAll, setExpandedAll] = React.useState(false)

  const hasLocalVoices = !ttsReady && localSupported && !localLoading && localEntries.length > 0
  const showFoldToggle = !ttsReady && localEntries.length > LOCAL_VOICES_FOLD_LIMIT
  const effectiveSelectedLocalUri =
    localEntries.find((e) => e.voiceURI === selectedLocalVoiceUri)?.voiceURI ??
    localEntries[0]?.voiceURI ??
    ""

  const visibleLocalEntries = React.useMemo(() => {
    if (expandedAll || localEntries.length <= LOCAL_VOICES_FOLD_LIMIT) return localEntries
    const selectedIdx = localEntries.findIndex((e) => e.voiceURI === effectiveSelectedLocalUri)
    const slice = localEntries.slice(0, LOCAL_VOICES_FOLD_LIMIT)
    if (selectedIdx >= LOCAL_VOICES_FOLD_LIMIT) {
      const selectedItem = localEntries[selectedIdx]!
      return [selectedItem, ...slice.slice(0, LOCAL_VOICES_FOLD_LIMIT - 1)]
    }
    return slice
  }, [effectiveSelectedLocalUri, expandedAll, localEntries])

  const renderPreviewButton = (
    keyId: string,
    label: string,
    onClick: () => void
  ) => {
    const isLoading = previewState?.voiceId === keyId && previewState.status === "loading"
    const isPlaying = previewState?.voiceId === keyId && previewState.status === "playing"
    return (
      <button
        type="button"
        disabled={isLoading}
        aria-label={isPlaying ? `停止试听${label}` : `试听${label}`}
        title={isPlaying ? "停止试听" : "试听音色"}
        onClick={onClick}
        className={cn(
          "inline-flex size-8 shrink-0 items-center justify-center rounded-[10px] transition-colors disabled:opacity-50 max-sm:size-11",
          isPlaying
            ? "bg-[var(--office-vermilion-soft)] text-[var(--office-vermilion-text)]"
            : "bg-[var(--office-card)] text-[var(--office-fg-secondary)] hover:bg-[var(--office-secondary)] hover:text-[var(--office-fg)]"
        )}
      >
        {isLoading ? (
          <Spinner className="size-3.5" />
        ) : isPlaying ? (
          <SquareIcon className="size-3 fill-current" />
        ) : (
          <PlayIcon className="size-3.5" />
        )}
      </button>
    )
  }

  return (
    <section className="office-card-surface flex flex-col gap-4 rounded-2xl p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-[var(--office-fg)]">播报音色与语速</h3>
        {hasLocalVoices && (
          <span className="inline-flex shrink-0 items-center gap-1.5 text-xs leading-4 font-medium text-[var(--office-fg-secondary)]">
            <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-[var(--info)]" />
            <span>本机语音</span>
          </span>
        )}
      </div>

      {ttsReady ? (
        <>
          <div role="radiogroup" aria-label="拟真播报音色" className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            {presets.map((preset) => {
              const selected = voiceIdDraft === preset.id && !customVoiceIdDraft.trim()
              return (
                <div
                  key={preset.id}
                  className={cn(
                    "flex min-h-[54px] items-center justify-between gap-2 rounded-[10px] px-3 py-2 transition-colors",
                    selected
                      ? "bg-[var(--office-vermilion-tint)] ring-1 ring-[var(--office-vermilion)]/45"
                      : "bg-[var(--office-muted)] hover:bg-[var(--office-hover)]"
                  )}
                >
                  <button
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => onSelectPresetVoice(preset.id)}
                    className="flex min-w-0 flex-1 flex-col items-start text-left max-sm:min-h-[44px] max-sm:justify-center"
                  >
                    <span className="truncate text-[13px] font-semibold text-[var(--office-fg)]">
                      {preset.label}
                    </span>
                    <span className="truncate text-[11.5px] text-[var(--office-fg-secondary)]">
                      {preset.desc}
                    </span>
                  </button>
                  {renderPreviewButton(preset.id, preset.label, () => onPreviewPresetVoice(preset))}
                </div>
              )
            })}
          </div>

          <label className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-[var(--office-fg-secondary)]">自定义音色 ID</span>
            <input
              type="text"
              value={customVoiceIdDraft}
              onChange={(e) => onCustomVoiceIdChange(e.target.value)}
              onBlur={onCommitCustomVoiceId}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault()
                  onCommitCustomVoiceId()
                }
              }}
              placeholder="可选：输入官方或复刻音色 ID"
              className="h-9 rounded-[10px] bg-[var(--office-muted)] px-3 font-mono text-xs text-[var(--office-fg)] outline-none placeholder:font-sans placeholder:text-[var(--office-fg-secondary)] focus-visible:ring-2 focus-visible:ring-[var(--ring)] max-sm:min-h-[44px]"
            />
          </label>
        </>
      ) : localLoading ? (
        <div
          role="status"
          aria-label="正在读取本机音色"
          className="grid grid-cols-1 gap-2.5 sm:grid-cols-3"
        >
          {[0, 1].map((idx) => (
            <div
              key={idx}
              aria-hidden="true"
              className="flex min-h-[54px] animate-pulse items-center justify-between gap-2 rounded-[10px] bg-[var(--office-muted)] px-3 py-2 motion-reduce:animate-none"
            >
              <div className="flex flex-1 flex-col gap-1.5">
                <span className="h-3.5 w-16 rounded bg-[var(--office-secondary)]" />
                <span className="h-3 w-10 rounded bg-[var(--office-secondary)]" />
              </div>
              <span className="size-8 rounded-[10px] bg-[var(--office-secondary)]" />
            </div>
          ))}
        </div>
      ) : !localSupported || localEntries.length === 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-[10px] bg-[var(--office-muted)] px-3.5 py-2.5">
          <span className="text-xs leading-5 text-[var(--office-fg-secondary)]">
            {!localSupported
              ? "当前浏览器暂不支持本机朗读，请配置语音服务。"
              : "当前设备未检测到中文系统音色，可配置语音服务获得拟真播报。"}
          </span>
          <button
            type="button"
            onClick={onGoConfigure}
            className="shrink-0 rounded-[8px] bg-[var(--office-card)] px-2.5 py-1 text-xs font-medium text-[var(--office-vermilion-text)] transition-colors hover:bg-[var(--office-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] max-sm:min-h-[44px] max-sm:px-3"
          >
            去配置
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <div role="radiogroup" aria-label="本机中文音色" className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            {visibleLocalEntries.map((entry) => {
              const selected = entry.voiceURI === effectiveSelectedLocalUri
              const previewKey = `local:${entry.voiceURI}`
              return (
                <div
                  key={entry.voiceURI}
                  className={cn(
                    "flex min-h-[54px] items-center justify-between gap-2 rounded-[10px] px-3 py-2 transition-colors",
                    selected
                      ? "bg-[var(--office-vermilion-tint)] ring-1 ring-[var(--office-vermilion)]/45"
                      : "bg-[var(--office-muted)] hover:bg-[var(--office-hover)]"
                  )}
                >
                  <button
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    title={entry.fullName}
                    onClick={() => onSelectLocalVoice(entry)}
                    className="flex min-w-0 flex-1 flex-col items-start text-left max-sm:min-h-[44px] max-sm:justify-center"
                  >
                    <span className="max-w-full truncate text-[13px] font-semibold text-[var(--office-fg)]">
                      {entry.shortName}
                    </span>
                    <span className="truncate text-[11.5px] text-[var(--office-fg-secondary)]">
                      {entry.regionLabel}
                    </span>
                  </button>
                  {renderPreviewButton(previewKey, entry.shortName, () => onPreviewLocalVoice(entry))}
                </div>
              )
            })}
          </div>

          {localEntries.length === 1 && (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs leading-5 text-[var(--office-fg-secondary)]">
              <span>当前设备仅内置 1 种中文音色，如需更多拟真音色可配置语音服务。</span>
              <button
                type="button"
                onClick={onGoConfigure}
                className="font-medium text-[var(--office-vermilion-text)] underline-offset-4 hover:underline max-sm:min-h-[44px] max-sm:px-1"
              >
                去配置
              </button>
            </div>
          )}

          {showFoldToggle && (
            <button
              type="button"
              onClick={() => setExpandedAll((v) => !v)}
              className="inline-flex items-center gap-1 self-start rounded-[8px] px-1 py-1 text-xs font-medium text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] max-sm:min-h-[44px] max-sm:px-2"
            >
              <span>
                {expandedAll ? "收起部分音色" : `展开全部 ${localEntries.length} 个本机音色`}
              </span>
              <ChevronDownIcon className={cn("size-3.5 transition-transform", expandedAll && "rotate-180")} />
            </button>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-[var(--office-fg-secondary)]">默认语速</span>
            <span className="font-mono text-[var(--office-fg)] tabular-nums">
              {voiceSpeedDraft.toFixed(2)}x
            </span>
          </div>
          <input
            type="range"
            min={0.75}
            max={1.5}
            step={0.05}
            value={voiceSpeedDraft}
            onChange={(e) => onSpeedChange(Number(e.target.value))}
            onMouseUp={() => onSpeedCommit(voiceSpeedDraft)}
            onTouchEnd={() => onSpeedCommit(voiceSpeedDraft)}
            onKeyUp={() => onSpeedCommit(voiceSpeedDraft)}
            className="w-full cursor-pointer accent-[var(--office-primary)] max-sm:min-h-[44px]"
          />
        </label>

        <label className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-[var(--office-fg-secondary)]">识别语言</span>
          <select
            value={voiceLangDraft}
            onChange={(e) => onLangChange(e.target.value as "zh-CN" | "en-US" | "auto")}
            className="h-9 rounded-[10px] bg-[var(--office-muted)] px-3 text-[13px] text-[var(--office-fg)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] max-sm:min-h-[44px]"
          >
            <option value="zh-CN">中文</option>
            <option value="en-US">英文</option>
            <option value="auto">自动识别</option>
          </select>
        </label>
      </div>
    </section>
  )
}
