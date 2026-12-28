import { encodePcm16ToWav, OFFICE_VOICE_TARGET_SAMPLE_RATE as rate } from "./office-voice-wav.ts"

const capacity = rate * 15

export interface PreviewWav {
  wavBytes: Uint8Array<ArrayBuffer>
  totalSamples16k: number
  windowStartSample16k: number
  rms: number
}

/** 跨音频块保留插值相位，避免 44.1kHz 设备逐块取整累积错位。 */
export function createPreviewBuffer(inputRate: number) {
  const ring = new Int16Array(capacity)
  let total = 0
  let previous = 0
  let phase = 0
  let energy = 0
  let measured = 0

  function push(input: Float32Array) {
    for (const current of input) {
      while (phase <= 0) {
        const value = Math.max(-1, Math.min(1, current + (current - previous) * phase / rate))
        ring[total++ % capacity] = Math.round(value * (value < 0 ? 32768 : 32767))
        energy += value * value
        measured++
        phase += inputRate
      }
      previous = current
      phase -= rate
    }
  }

  function capturePreviewWav(fromSample16k: number): PreviewWav | null {
    if (total < 19200 || measured < 8000) return null
    const rms = Math.sqrt(energy / measured)
    measured = energy = 0
    // 静音不分配 WAV，也不稀释下一次说话的音量。
    if (rms < 0.03) return null
    const start = Math.max(0, total - capacity, Math.floor(fromSample16k))
    if (start >= total) return null
    const pcm = new Int16Array(total - start)
    const offset = start % capacity
    const first = Math.min(pcm.length, capacity - offset)
    pcm.set(ring.subarray(offset, offset + first))
    pcm.set(ring.subarray(0, pcm.length - first), first)
    return { wavBytes: encodePcm16ToWav(pcm), totalSamples16k: total, windowStartSample16k: start, rms }
  }
  return { push, capturePreviewWav, get ready() { return total >= 19200 } }
}

// 批量传输，避免每 128 帧跨线程发消息。输出始终为静音。
const processorSource = `
class PreviewProcessor extends AudioWorkletProcessor {
  buffer = new Float32Array(2048)
  offset = 0
  process(inputs) {
    const input = inputs[0]?.[0]
    if (input) for (const sample of input) {
      this.buffer[this.offset++] = sample
      if (this.offset === this.buffer.length) {
        this.port.postMessage(this.buffer, [this.buffer.buffer])
        this.buffer = new Float32Array(2048)
        this.offset = 0
      }
    }
    return true
  }
}
registerProcessor("office-voice-preview", PreviewProcessor)`

/** 旁路失败只关闭预览。即便 addModule 还在加载，调用方也能立即释放资源。 */
export function attachPreviewPcm(ctx: AudioContext, source: MediaStreamAudioSourceNode) {
  const buffer = createPreviewBuffer(ctx.sampleRate)
  const mute = ctx.createGain()
  mute.gain.value = 0
  mute.connect(ctx.destination)
  let node: AudioWorkletNode | ScriptProcessorNode | undefined
  let url: string | undefined
  let closed = false
  function revoke() {
    if (url) URL.revokeObjectURL(url)
    url = undefined
  }
  function disconnect() {
    if (!node) return
    if ("port" in node) {
      node.port.onmessage = null
      node.port.close()
    } else node.onaudioprocess = null
    node.disconnect()
    try { source.disconnect(node) } catch { /* 连接可能未建立 */ }
    node = undefined
  }
  async function connect() {
    if (ctx.audioWorklet && typeof AudioWorkletNode !== "undefined") {
      try {
        url = URL.createObjectURL(new Blob([processorSource], { type: "text/javascript" }))
        await ctx.audioWorklet.addModule(url)
        if (closed) return
        node = new AudioWorkletNode(ctx, "office-voice-preview", { channelCount: 1, channelCountMode: "explicit" })
        node.port.onmessage = (event: MessageEvent<Float32Array>) => buffer.push(event.data)
        source.connect(node).connect(mute)
        return
      } catch {
        disconnect()
      } finally {
        revoke()
      }
    }
    if (closed) return
    node = ctx.createScriptProcessor(4096, 1, 1)
    node.onaudioprocess = (event) => buffer.push(event.inputBuffer.getChannelData(0))
    source.connect(node).connect(mute)
  }
  function dispose() {
    if (closed) return
    closed = true
    revoke()
    disconnect()
    mute.disconnect()
  }
  void connect().catch(dispose)
  return { buffer, dispose }
}
