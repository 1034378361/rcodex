import type { PreviewWav } from "./office-voice-preview-pcm.ts"

export function mergeLivePreviewOverlap(prefix: string, tail: string): string {
  const chars = Array.from(tail).slice(0, 8)
  for (let n = chars.length; n > 0; n--) {
    const overlap = chars.slice(0, n).join("")
    if (prefix.endsWith(overlap)) return prefix + tail.slice(overlap.length)
  }
  return prefix + tail
}

export interface PreviewCallbacks {
  request: (wav: Uint8Array<ArrayBuffer>, signal: AbortSignal) => Promise<string>
  publish: (text: string) => void
}

/** 一次录音独占一个调度器。未结束的请求不排队，终稿链路不依赖预览。 */
export function startVoiceLivePreview(
  capture: (from: number) => PreviewWav | null,
  ready: () => boolean,
  { request, publish }: PreviewCallbacks
) {
  let closed = false
  let attemptSeq = 0
  let inFlight: AbortController | null = null
  let deadline: ReturnType<typeof setTimeout> | undefined
  let lastSent = 0
  let from = 0
  let committed = ""
  let lastText = ""
  let lastEnd = 0

  async function tick() {
    if (closed || inFlight) return
    const id = ++attemptSeq
    try {
      const slice = capture(from)
      if (!slice || slice.totalSamples16k < 19200 || slice.totalSamples16k - lastSent < 8000 || slice.rms < 0.03) return
      lastSent = slice.totalSamples16k
      const ac = new AbortController()
      inFlight = ac
      deadline = setTimeout(() => {
        ++attemptSeq
        inFlight = null
        ac.abort()
      }, 5000)
      const tail = (await request(slice.wavBytes, ac.signal)).trim()
      if (closed || id !== attemptSeq || !tail) return
      // 长静音或断网跨过整个滑窗时保留上次已识别的前文。
      if (slice.windowStartSample16k >= lastEnd) committed = lastText
      lastEnd = slice.totalSamples16k
      lastText = mergeLivePreviewOverlap(committed, tail)
      if (lastEnd - slice.windowStartSample16k >= 12 * 16000) {
        committed = lastText
        from = lastEnd - 16000
      }
      publish(lastText)
    } catch {
      // 弱网、取消和编码失败均静默保留上一帧。
    } finally {
      if (id === attemptSeq) {
        clearTimeout(deadline)
        inFlight = null
      }
    }
  }

  function begin() {
    if (closed) return
    if (!ready()) {
      timer = setTimeout(begin, 100)
      return
    }
    timer = setInterval(() => void tick(), 1800)
    void tick()
  }
  let timer = setTimeout(begin, 1200)
  return () => {
    closed = true
    ++attemptSeq
    clearTimeout(timer)
    clearInterval(timer)
    clearTimeout(deadline)
    inFlight?.abort()
    inFlight = null
  }
}
