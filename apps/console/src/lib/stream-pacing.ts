// 协作群流式阅读节拍器与块级 Markdown 切分纯逻辑（零 DOM / React 依赖，可确定性单测）。

export const STREAM_PACER_BASE_RATE = 68
export const STREAM_PACER_CATCHUP_WINDOW_S = 0.22
export const STREAM_PACER_MAX_STEP_PER_FRAME = 18
export const STREAM_PACER_MAX_FRAME_DT_MS = 50
export const STREAM_PACER_INSTANT_BACKLOG = 600

export function isPureStreamAppend(prev: string, next: string): boolean {
  return next.length >= prev.length && next.startsWith(prev)
}

function isLowSurrogateAt(text: string, index: number): boolean {
  if (index <= 0 || index >= text.length) return false
  const prev = text.charCodeAt(index - 1)
  const curr = text.charCodeAt(index)
  return prev >= 0xd800 && prev <= 0xdbff && curr >= 0xdc00 && curr <= 0xdfff
}

/** 将 UTF-16 索引对齐到完整字符边界，避免截断 Emoji 等代理对产生乱码。 */
export function clampToCodePointBoundary(text: string, index: number): number {
  const clamped = Math.max(0, Math.min(text.length, Math.floor(index)))
  if (clamped >= text.length) return text.length
  return isLowSurrogateAt(text, clamped) ? clamped + 1 : clamped
}

/**
 * 按真实帧间隔（clamp <= 50ms）计算下一帧应展示到的字符索引：
 * - 基线 68 字符/秒，弹性追赶窗口 0.22s，单帧封顶 18 字符；
 * - 积压 > 600 字符时 0ms 瞬时追平，确保不会产生长时间拖尾。
 */
export function advanceStreamCharIndex(
  text: string,
  currentLen: number,
  dtMs: number
): number {
  const total = text.length
  if (currentLen >= total) return total
  const safeCurrent = Math.max(0, currentLen)
  const backlog = total - safeCurrent
  if (backlog > STREAM_PACER_INSTANT_BACKLOG) return total

  const clampedDtMs = Math.max(1, Math.min(STREAM_PACER_MAX_FRAME_DT_MS, Number.isFinite(dtMs) ? dtMs : 16.67))
  const rate = Math.max(
    STREAM_PACER_BASE_RATE,
    Math.ceil(backlog / STREAM_PACER_CATCHUP_WINDOW_S)
  )
  const rawStep = Math.ceil((rate * clampedDtMs) / 1000)
  const step = Math.min(STREAM_PACER_MAX_STEP_PER_FRAME, Math.max(1, rawStep))
  return clampToCodePointBoundary(text, safeCurrent + step)
}

export function shouldBypassStreamPacer(input: {
  active: boolean
  bypass: boolean
  prevText: string
  nextText: string
  currentLen: number
}): boolean {
  if (!input.active || input.bypass) return true
  if (!isPureStreamAppend(input.prevText, input.nextText)) return true
  return input.nextText.length - input.currentLen > STREAM_PACER_INSTANT_BACKLOG
}

interface FenceState {
  char: "`" | "~"
  len: number
}

function updateFenceState(line: string, current: FenceState | null): FenceState | null {
  const match = line.match(/^[ \t]{0,3}(`{3,}|~{3,})(.*)$/)
  if (!match) return current
  const marker = match[1]!
  const rest = match[2] ?? ""
  const char = marker[0] as "`" | "~"
  if (!current) {
    // 围栏信息串中若包含同类反引号则属于行内代码（按 CommonMark 规则不开启反引号围栏）
    if (char === "`" && rest.includes("`")) return null
    return { char, len: marker.length }
  }
  if (char === current.char && marker.length >= current.len && rest.trim() === "") {
    return null
  }
  return current
}

export interface StreamingMarkdownSplit {
  stableBlocks: string[]
  activeTail: string
}

/**
 * 仅在流式期按安全顶层空行（且不在未闭合围栏代码块内）切分为：
 * - `stableBlocks`：已完成的前序块（可通过 React.memo 冻结，后续吐字零重绘）；
 * - `activeTail`：当前仍在生长的末尾块。
 */
export function splitStreamingMarkdownBlocks(text: string): StreamingMarkdownSplit {
  if (!text) return { stableBlocks: [], activeTail: "" }
  const normalized = text.replace(/\r\n/g, "\n")
  const lines = normalized.split("\n")
  const blocks: string[] = []
  let fence: FenceState | null = null
  let blockStart = 0
  let i = 0

  while (i < lines.length) {
    const line = lines[i]!
    const prevFence = fence
    fence = updateFenceState(line, fence)

    if (!prevFence && !fence && line.trim() === "") {
      const candidate = lines.slice(blockStart, i).join("\n")
      // 仅当空行后仍有内容时才将前序块视为已稳定提交
      const hasMoreContent = i + 1 < lines.length
      if (candidate.trim().length > 0 && hasMoreContent) {
        blocks.push(candidate)
        while (i < lines.length && lines[i]!.trim() === "") i += 1
        blockStart = i
        continue
      }
    }
    i += 1
  }

  const tail = lines.slice(blockStart).join("\n")
  return {
    stableBlocks: blocks,
    activeTail: tail,
  }
}

/**
 * 若流式末尾块包含未闭合围栏代码块，仅对渲染副本临时补全对应闭合围栏，
 * 防止流式前半段按普通段落渲染、闭合瞬间突变为 <pre> 导致剧烈高度跳变。
 */
export function closeUnclosedCodeFenceForRender(tail: string): string {
  if (!tail) return tail
  const lines = tail.replace(/\r\n/g, "\n").split("\n")
  let fence: FenceState | null = null
  for (const line of lines) {
    fence = updateFenceState(line, fence)
  }
  if (!fence) return tail
  return `${tail}\n${fence.char.repeat(fence.len)}`
}
