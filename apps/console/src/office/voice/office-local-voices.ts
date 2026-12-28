/**
 * 办公语音本机中文系统音色纯前端解析工具（零外部依赖，设置页试听与播报条共用 SSOT）：
 * - 本机音色 voiceURI 独立存前端本地存储，严禁写入后端 voiceId，避免后续接入拟真播报后参数污染；
 * - 统一完成过滤、去重、高质量排序、超长系统名清洗与默认语速档位映射。
 */

export const LOCAL_TTS_VOICE_URI_KEY = "rcodex:office:local-tts-voice-uri"
export const LOCAL_TTS_UPDATED_EVENT = "rcodex:office:local-tts-updated"
export const OFFICE_VOICE_PREVIEW_START_EVENT = "rcodex:office:voice-preview-start"
export const OFFICE_TTS_SPEEDS = [0.8, 1, 1.25, 1.5, 2] as const

export interface LocalVoiceLike {
  voiceURI: string
  name: string
  lang: string
  localService?: boolean
  default?: boolean
}

export interface CleanedLocalVoiceDisplay {
  shortName: string
  regionLabel: string
  fullName: string
}

export interface SortedLocalVoiceEntry<T extends LocalVoiceLike = LocalVoiceLike> {
  voice: T
  voiceURI: string
  shortName: string
  regionLabel: string
  fullName: string
  qualityRank: number
}

const KNOWN_VOICE_SHORT_NAMES: ReadonlyArray<[RegExp, string]> = [
  [/xiaoxiao/i, "晓晓"],
  [/xiaoyi/i, "晓伊"],
  [/xiaochen/i, "晓辰"],
  [/xiaohan/i, "晓涵"],
  [/xiaomeng/i, "晓梦"],
  [/xiaomo/i, "晓墨"],
  [/xiaorui/i, "晓睿"],
  [/xiaoshuang/i, "晓双"],
  [/xiaoxuan/i, "晓萱"],
  [/xiaoyan/i, "晓颜"],
  [/xiaoyu/i, "晓宇"],
  [/yunxi/i, "云希"],
  [/yunjian/i, "云健"],
  [/yunyang/i, "云扬"],
  [/yunxia/i, "云夏"],
  [/yunhao/i, "云皓"],
  [/yunfeng/i, "云枫"],
  [/tingting|ting-ting/i, "婷婷"],
  [/huihui/i, "慧慧"],
  [/yaoyao/i, "瑶瑶"],
  [/kangkang/i, "康康"],
  [/sinji|sin-ji/i, "善怡"],
  [/meijia|mei-jia/i, "美佳"],
  [/yating/i, "雅婷"],
  [/hsiaochen/i, "晓臻"],
  [/hsiaoyu/i, "晓雨"],
  [/yunjhe/i, "云哲"],
  [/hiumaan/i, "晓曼"],
  [/hiugaai/i, "晓佳"],
  [/wanlung/i, "云龙"],
]

const HIGH_QUALITY_RE =
  /natural|enhanced|premium|neural|xiaoxiao|yunxi|tingting|ting-ting|yunjian|xiaoyi|yunyang|google/i

/** 探测当前浏览器是否具备基础本机朗读能力。 */
export function isLocalTtsSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "speechSynthesis" in window &&
    typeof window.speechSynthesis?.speak === "function"
  )
}

/** 读取本地保存的系统音色 voiceURI（隐私模式安全兜底）。 */
export function getSavedLocalTtsVoiceUri(): string {
  if (typeof window === "undefined") return ""
  try {
    return (window.localStorage.getItem(LOCAL_TTS_VOICE_URI_KEY) ?? "").trim()
  } catch {
    return ""
  }
}

/** 保存本机系统音色 voiceURI 并广播更新事件（绝不触碰后端 voiceId）。 */
export function saveLocalTtsVoiceUri(voiceURI: string): void {
  const clean = voiceURI.trim()
  if (typeof window === "undefined") return
  try {
    if (clean) window.localStorage.setItem(LOCAL_TTS_VOICE_URI_KEY, clean)
    else window.localStorage.removeItem(LOCAL_TTS_VOICE_URI_KEY)
  } catch {
    // 隐私模式或存储受限时静默忽略
  }
  window.dispatchEvent(new CustomEvent(LOCAL_TTS_UPDATED_EVENT, { detail: { voiceURI: clean } }))
}

/** 广播设置页试听启动事件，通知底部播报条立即暂停（防双声混叠）。 */
export function emitOfficeVoicePreviewStarted(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(OFFICE_VOICE_PREVIEW_START_EVENT))
  }
}

/** 将设置页连续语速（0.75~1.5）映射到播报条最接近的倍速档位索引。 */
export function mapSpeedToNearestIndex(speed?: number | null): number {
  if (typeof speed !== "number" || !Number.isFinite(speed)) return 1 // 默认 1.0x
  let bestIdx = 1
  let bestDiff = Number.POSITIVE_INFINITY
  for (let i = 0; i < OFFICE_TTS_SPEEDS.length; i += 1) {
    const diff = Math.abs(OFFICE_TTS_SPEEDS[i]! - speed)
    if (diff < bestDiff) {
      bestDiff = diff
      bestIdx = i
    }
  }
  return bestIdx
}

/** 清洗超长系统音色名，产出短名称与清晰地区标签。 */
export function cleanLocalVoiceDisplay(voice: {
  name: string
  lang: string
}): CleanedLocalVoiceDisplay {
  const fullName = (voice.name || "").trim()
  const lang = (voice.lang || "").trim()

  const regionLabel = /zh[-_]?HK|yue/i.test(lang)
    ? "粤语"
    : /zh[-_]?TW/i.test(lang)
      ? "台湾普通话"
      : "普通话"

  for (const [pattern, mapped] of KNOWN_VOICE_SHORT_NAMES) {
    if (pattern.test(fullName)) {
      return { shortName: mapped, regionLabel, fullName }
    }
  }

  const stripped = fullName
    .replace(/^Microsoft\s+/i, "")
    .replace(/^Google\s+/i, "Google ")
    .replace(/\bOnline\b/gi, "")
    .replace(/\((Natural|Enhanced|Premium|Compact)\)/gi, "")
    .replace(/[-–]\s*(Chinese|Cantonese|Mandarin).*$/i, "")
    .replace(/\s+/g, " ")
    .trim()

  return {
    shortName: stripped || fullName || "系统中文",
    regionLabel,
    fullName: fullName || stripped || "系统中文",
  }
}

function getChineseVoiceRank(voice: LocalVoiceLike): number {
  const isZhCn = /zh[-_]?CN/i.test(voice.lang) || /^zh$/i.test(voice.lang)
  const isHigh = HIGH_QUALITY_RE.test(voice.name)
  if (isZhCn && isHigh) return 0
  if (isZhCn) return 1
  if (isHigh) return 2
  if (/zh[-_]?HK/i.test(voice.lang)) return 3
  return 4
}

/** 筛选全部可用中文系统音色、按 voiceURI 去重并按拟真度排序。 */
export function filterAndSortChineseVoices<T extends LocalVoiceLike>(
  voices: readonly T[]
): SortedLocalVoiceEntry<T>[] {
  const seen = new Set<string>()
  const list: SortedLocalVoiceEntry<T>[] = []
  for (const voice of voices) {
    if (!voice || !/^zh/i.test(voice.lang || "")) continue
    const uri = (voice.voiceURI || voice.name || "").trim()
    if (!uri || seen.has(uri)) continue
    seen.add(uri)
    const display = cleanLocalVoiceDisplay(voice)
    list.push({
      voice,
      voiceURI: uri,
      shortName: display.shortName,
      regionLabel: display.regionLabel,
      fullName: display.fullName,
      qualityRank: getChineseVoiceRank(voice),
    })
  }
  return list.sort((a, b) => {
    if (a.qualityRank !== b.qualityRank) return a.qualityRank - b.qualityRank
    return a.shortName.localeCompare(b.shortName, "zh-CN")
  })
}

/** 统一解析当前生效的本机中文音色（设置页试听与播报条共用 SSOT）。 */
export function resolveLocalTtsVoice<T extends LocalVoiceLike>(
  voices: readonly T[],
  savedVoiceUri?: string | null
): SortedLocalVoiceEntry<T> | null {
  const sorted = filterAndSortChineseVoices(voices)
  if (sorted.length === 0) return null
  const preferred = (savedVoiceUri ?? "").trim()
  if (preferred) {
    const matched = sorted.find((entry) => entry.voiceURI === preferred)
    if (matched) return matched
  }
  return sorted[0] ?? null
}

/** 格式化播报条本机态副行文案（短名过长时交由样式层 truncate + title）。 */
export function formatLocalVoiceStatusLabel(
  entry?: Pick<SortedLocalVoiceEntry, "shortName"> | null
): string {
  const name = entry?.shortName?.trim()
  return name ? `本机 · ${name}` : "本机语音"
}
