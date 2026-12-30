import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import { createPreviewBuffer } from "../src/office/voice/office-voice-preview-pcm.ts"
import { mergeLivePreviewOverlap, startVoiceLivePreview } from "../src/office/voice/office-voice-live-preview.ts"
import {
  cleanLocalVoiceDisplay,
  filterAndSortChineseVoices,
  formatLocalVoiceStatusLabel,
  mapSpeedToNearestIndex,
  resolveLocalTtsVoice,
} from "../src/office/voice/office-local-voices.ts"
import {
  ASR_CIRCUIT_COOLDOWN_MS,
  buildVoiceConfigFingerprint,
  clearAsrCircuit,
  consumeAsrDegradeNotice,
  isAsrCircuitOpen,
  resolveVoiceCaptureRoute,
  shouldTripAsrCircuit,
  tripAsrCircuit,
} from "../src/office/voice/office-voice-circuit-breaker.ts"
import {
  collectBrowserSpeechTranscript,
  formatLiveSpeechTail,
  getBrowserSpeechFallbackHint,
  isBrowserSpeechSupported,
  mapBrowserSpeechError,
  resolveBrowserSpeechLang,
  startBrowserSpeechSession,
} from "../src/office/voice/office-browser-speech.ts"
import {
  encodePcm16ToWav,
  formatVoiceDuration,
  OFFICE_VOICE_MAX_FILE_BYTES,
  sanitizeSpeechText,
  splitCleanSpeechPoints,
  validateVoiceUploadFile,
} from "../src/office/voice/office-voice-wav.ts"
import {
  buildVoiceProviderEntries,
  getVoiceProviderHealthReason,
  partitionVoiceModels,
  resolveSelectedVoiceProvider,
  resolveSyncedTtsModel,
  resolveVoiceProtocolForEntry,
} from "../src/office/voice/voice-provider-model-helpers.ts"

const readOffice = (rel: string) =>
  readFileSync(new URL(`../src/office/${rel}`, import.meta.url), "utf8")

test("encodePcm16ToWav 输出合法 44 字节 RIFF/WAVE 头与 16kHz 单声道 PCM16 负载", () => {
  const samples = new Float32Array([0, 0.5, -0.5, 1, -1])
  const wav = encodePcm16ToWav(samples, 16000)
  assert.equal(wav.byteLength, 44 + samples.length * 2)

  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength)
  const riff = String.fromCharCode(wav[0]!, wav[1]!, wav[2]!, wav[3]!)
  const wave = String.fromCharCode(wav[8]!, wav[9]!, wav[10]!, wav[11]!)
  const fmt = String.fromCharCode(wav[12]!, wav[13]!, wav[14]!, wav[15]!)
  const data = String.fromCharCode(wav[36]!, wav[37]!, wav[38]!, wav[39]!)

  assert.equal(riff, "RIFF")
  assert.equal(wave, "WAVE")
  assert.equal(fmt, "fmt ")
  assert.equal(data, "data")
  assert.equal(view.getUint16(20, true), 1) // PCM
  assert.equal(view.getUint16(22, true), 1) // mono
  assert.equal(view.getUint32(24, true), 16000) // 16kHz
  assert.equal(view.getUint16(34, true), 16) // 16-bit
  assert.equal(view.getUint32(40, true), samples.length * 2)
  assert.equal(formatVoiceDuration(52), "00:52")
})

test("sanitizeSpeechText 与 splitCleanSpeechPoints 彻底清洗 Markdown 符号并拆出洁净要点", () => {
  const md = "## 本周结论\n- **核心营收** 同比增长 `18%`。\n- 查看 [季度报告](https://example.com) 了解详情。"
  const clean = sanitizeSpeechText(md)
  assert.ok(!clean.includes("##"))
  assert.ok(!clean.includes("**"))
  assert.ok(!clean.includes("`"))
  assert.ok(!clean.includes("https://"))
  assert.ok(clean.includes("核心营收"))
  assert.ok(clean.includes("季度报告"))

  const points = splitCleanSpeechPoints(md)
  assert.equal(points.length, 3)
  assert.equal(points[0], "本周结论")

  // 长文本朗读不再被硬截断到 5/8 段，单段保持 <=160 字防浏览器中断且不丢字
  const twelveLines = Array.from({ length: 12 }, (_, i) => `第${i + 1}条结论，内容完整保留。`).join("\n")
  const fullPoints = splitCleanSpeechPoints(twelveLines)
  assert.equal(fullPoints.length, 12)
  assert.equal(fullPoints[11], "第12条结论，内容完整保留。")

  const longSingleParagraph = "这是一段很长的连续汇报文字，".repeat(30)
  const chunked = splitCleanSpeechPoints(longSingleParagraph)
  assert.ok(chunked.length >= 3)
  for (const c of chunked) {
    assert.ok(c.length <= 160, `单段长度 ${c.length} 超过 160`)
  }
  assert.equal(chunked.join(""), longSingleParagraph)
})

test("validateVoiceUploadFile 严格拦截超 15MB 音频与非法格式", () => {
  assert.equal(validateVoiceUploadFile({ name: "meeting.m4a", size: 1024, type: "audio/mp4" }), null)
  assert.equal(validateVoiceUploadFile({ name: "clip.wav", size: 2048 }), null)
  assert.ok(
    validateVoiceUploadFile({ name: "too-big.mp3", size: OFFICE_VOICE_MAX_FILE_BYTES + 1 })?.includes(
      "15 MB"
    )
  )
  assert.ok(validateVoiceUploadFile({ name: "report.pdf", size: 1024, type: "application/pdf" }))
})

test("语音模块全链路工程与 UI 红线静态守卫（零毛玻璃、WAV/声波、局域网选文件、本机兜底、去 Provider 词）", () => {
  const voiceFiles = [
    "voice/office-voice-wav.ts",
    "voice/office-voice-recorder.ts",
    "voice/office-voice-live-preview.ts",
    "voice/office-voice-preview-pcm.ts",
    "voice/office-browser-speech.ts",
    "voice/office-voice-circuit-breaker.ts",
    "voice/use-voice-ptt-gesture.ts",
    "voice/office-voice-draft-bar.tsx",
    "voice/office-local-voices.ts",
    "voice/office-local-voice-section.tsx",
    "voice/office-voice-api.ts",
    "voice/use-office-voice-status.ts",
    "voice/office-voice-trigger.tsx",
    "voice/office-audio-sync-bar.tsx",
    "voice/office-voice-settings-panel.tsx",
    "voice/voice-provider-model-helpers.ts",
    "voice/voice-provider-model-picker.tsx",
  ]
  for (const rel of voiceFiles) {
    const src = readOffice(rel)
    assert.ok(!src.includes("backdrop-blur"), `${rel} 严禁 backdrop-blur`)
    assert.ok(!src.includes("backdrop-filter"), `${rel} 严禁 backdrop-filter`)
    assert.ok(!src.includes("dangerouslySetInnerHTML"), `${rel} 严禁 dangerouslySetInnerHTML`)
  }

  const recorder = readOffice("voice/office-voice-recorder.ts")
  const trigger = readOffice("voice/office-voice-trigger.tsx")
  const bar = readOffice("voice/office-audio-sync-bar.tsx")
  const settings = readOffice("voice/office-voice-settings-panel.tsx")
  const groups = ["views/office-groups-view.tsx", "views/office-groups-message-list.tsx", "views/office-groups-composer.tsx"].map(readOffice).join("\n")

  // 录音器：格式协商 + AnalyserNode + WAV 转码
  assert.ok(recorder.includes("isTypeSupported"))
  assert.ok(recorder.includes("createAnalyser"))
  assert.ok(recorder.includes("transcodeAudioBlobToWav16k"))

  // 触发器：未配置前置拦阻 + 局域网上传转写旁路 + 声波减动效 + 播录互斥 + 可取消识别
  assert.ok(trigger.includes("asrReady"))
  assert.ok(trigger.includes("选择录音文件"))
  assert.ok(trigger.includes("emitOfficeVoiceRecordingStarted"))
  assert.ok(trigger.includes("motion-reduce:"))
  assert.ok(trigger.includes("cancelProcessing"))

  // 播报条：52px 轻胶囊 + 本机音色真实解析/本机暂代 + scaleX 进度线 + 375px 零叠字与截断防呆
  assert.ok(bar.includes("h-[52px]"))
  assert.ok(bar.includes("speechSynthesis"))
  assert.ok(bar.includes("本机暂代"))
  assert.ok(bar.includes("resolveLocalTtsVoice"))
  assert.ok(bar.includes("min-w-0 flex-1 truncate"))
  assert.ok(bar.includes("setLoadingAudio(false)"))
  assert.ok(bar.includes("scaleX("))
  assert.ok(bar.includes("leading-[1.6]"))

  // 设置页：一键自动配置 + 鉴权试听 + 零 Provider 研发词 + 即时自动保存
  assert.ok(settings.includes("autoSetupOfficeVoice"))
  assert.ok(settings.includes("previewOfficeTtsBlobUrl"))
  assert.ok(settings.includes("已自动保存"))
  assert.ok(!settings.includes("请先添加 Provider"))

  // 协作群补齐朗读入口
  assert.ok(groups.includes("onPlayBriefing"))
  assert.ok(groups.includes("HeadphonesIcon"))

  // 第 1 轮 UX 回归定向守卫：summary-script 兼容 segments 派生 points、Portal 防裁切、兼容 message 字段
  const voiceApi = readOffice("voice/office-voice-api.ts")
  const voiceHelpers = readOffice("voice/voice-provider-model-helpers.ts")
  const voicePicker = readOffice("voice/voice-provider-model-picker.tsx")
  assert.ok(voiceApi.includes("s.displayPoint || s.spokenText"))
  assert.ok(trigger.includes("createPortal("))
  assert.ok(trigger.includes("portalRef"))
  assert.ok(settings.includes("testResult.asr.userMessage || testResult.asr.message"))
  assert.ok(settings.includes("testResult.tts.userMessage || testResult.tts.message"))

  // 高级模型选择器红线：取消平台代判黑名单与「暂不可用」禁选区，合并双数据源、双端零溢出、零硬编码 hex
  assert.ok(!voiceHelpers.includes("UNSUPPORTED_VOICE_RE"))
  assert.ok(!voiceHelpers.includes("unsupported_voice"))
  assert.ok(!voicePicker.includes("暂不可用"))
  assert.ok(settings.includes("useModelCatalogState"))
  assert.ok(settings.includes("useProviderListState"))
  assert.ok(settings.includes("VoiceProviderModelPicker"))
  assert.doesNotMatch(voicePicker, /scroll-fade-x/)
  assert.ok(voicePicker.includes("--surface-l2") && voicePicker.includes("--rc-elev-l2"))
  assert.ok(voicePicker.includes("rc-office-skel"))
  assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(voicePicker), "voice-provider-model-picker 严禁硬编码 hex 色值")
})

test("语音服务商数据合并取消平台代判禁用：火山引擎与任意兼容源全部可选，状态排序清晰", () => {
  const entries = buildVoiceProviderEntries(
    [
      {
        provider: "openai",
        providerConfigId: "p-ready",
        providerType: "openai-compatible",
        label: "TokenZ",
        enabled: true,
        models: [
          { id: "gpt-4o", label: "gpt-4o" },
          { id: "whisper-1", label: "whisper-1" },
        ],
      },
      {
        provider: "dashscope",
        providerConfigId: "p-bailian-only-catalog",
        providerType: "dashscope",
        label: "百炼直连",
        enabled: true,
        models: [{ id: "cosyvoice-v2", label: "cosyvoice-v2" }],
      },
    ],
    [
      {
        id: "p-disabled",
        type: "dashscope",
        displayName: "旧百炼",
        enabled: false,
        hasApiKey: true,
      },
      {
        id: "p-nokey",
        type: "openai-compatible",
        displayName: "OpenClaw",
        enabled: true,
        hasApiKey: false,
        models: ["tts-1"],
      },
      {
        id: "p-ready",
        type: "openai-compatible",
        displayName: "TokenZ",
        enabled: true,
        hasApiKey: true,
        models: ["whisper-1", "tts-1"],
      },
      {
        id: "p-volc-claude",
        type: "claude-code",
        displayName: "火山引擎",
        enabled: true,
        hasApiKey: true,
        models: ["ep-202501-doubao-speech", "ep-202501-pro"],
      },
    ]
  )

  // 可用服务商（含火山引擎 / claude-code）排前且均为 ready，未配密钥与已停用排后但保留在可选列表中
  assert.deepEqual(
    entries.map((e) => e.key),
    ["p-ready", "p-volc-claude", "p-bailian-only-catalog", "p-nokey", "p-disabled"]
  )
  const byKey = new Map(entries.map((item) => [item.key, item]))
  assert.equal(byKey.get("p-ready")?.health, "ready")
  assert.deepEqual(byKey.get("p-ready")?.models, ["gpt-4o", "whisper-1", "tts-1"])
  assert.equal(byKey.get("p-volc-claude")?.health, "ready")
  assert.equal(byKey.get("p-nokey")?.health, "missing_credentials")
  assert.equal(byKey.get("p-disabled")?.health, "disabled")
  assert.equal(byKey.get("p-bailian-only-catalog")?.health, "ready")
  assert.equal(byKey.get("p-bailian-only-catalog")?.isDashScope, true)

  const missing = resolveSelectedVoiceProvider("p-deleted", entries, "已删服务")
  assert.equal(missing?.health, "missing")
  assert.equal(missing?.label, "已删服务")
  assert.equal(getVoiceProviderHealthReason("missing"), "已移除")
  assert.equal(getVoiceProviderHealthReason("missing_credentials"), "未配密钥")
  assert.equal(getVoiceProviderHealthReason("disabled"), "已停用")
})

test("语音模型列表直接平铺全部真实模型（不折叠隐藏火山 ep-* 模型）并保留自定义 ID 与同源同步", () => {
  const entries = buildVoiceProviderEntries(
    [],
    [
      {
        id: "p-volc",
        type: "openai-compatible",
        displayName: "火山引擎",
        enabled: true,
        hasApiKey: true,
        models: ["ep-202501-doubao-pro", "whisper-1", "doubao-realtime-v2"],
      },
      {
        id: "p-bailian",
        type: "dashscope",
        displayName: "阿里百炼",
        enabled: true,
        hasApiKey: true,
        models: [],
      },
    ]
  )
  const volcEntry = entries[0]!
  const bailianEntry = entries[1]!

  const asrPart = partitionVoiceModels({
    kind: "asr",
    provider: volcEntry,
    query: "",
    selectedModel: "my-private-asr-v3",
    isSelectedProvider: true,
  })
  assert.equal(asrPart.savedCustomModel, "my-private-asr-v3")
  // 命中语音关键词的 whisper-1 排首位，火山 ep-* / doubao-* 等真实模型全部默认直接可见不折叠
  assert.deepEqual(asrPart.providerModels, [
    "whisper-1",
    "ep-202501-doubao-pro",
    "doubao-realtime-v2",
  ])
  assert.ok(!asrPart.recommendedModels.includes("whisper-1"))
  assert.equal(asrPart.recommendedModels[0], "gpt-4o-transcribe")
  assert.equal(asrPart.customQueryCandidate, null)

  const customQueryPart = partitionVoiceModels({
    kind: "asr",
    provider: bailianEntry,
    query: "sensevoice-small-v2",
    selectedModel: "",
    isSelectedProvider: false,
  })
  assert.equal(customQueryPart.hasNoProviderModels, true)
  assert.equal(customQueryPart.customQueryCandidate, "sensevoice-small-v2")

  // 同语音识别服务同步：空模型或协议冲突时自动填充协议推荐，否则保留原模型
  assert.equal(resolveSyncedTtsModel(bailianEntry, ""), "qwen3-tts-flash")
  assert.equal(resolveSyncedTtsModel(bailianEntry, "tts-1"), "qwen3-tts-flash")
  assert.equal(resolveSyncedTtsModel(volcEntry, "cosyvoice-v2"), "tts-1")
  assert.equal(resolveSyncedTtsModel(volcEntry, "gpt-4o-mini-tts"), "gpt-4o-mini-tts")
})

test("专属语音服务在选择器中置顶排序且正确识别火山/百炼协议与推荐模型", () => {
  const entries = buildVoiceProviderEntries(
    [],
    [
      {
        id: "p-llm",
        type: "openai-compatible",
        displayName: "通用中转",
        enabled: true,
        hasApiKey: true,
        models: ["gpt-4o"],
      },
      {
        id: "p-volc-voice",
        type: "voice-service",
        serviceCategory: "voice",
        voiceProtocol: "volcengine",
        displayName: "火山豆包语音",
        enabled: true,
        hasApiKey: true,
        hasVoiceSecret: true,
        models: [],
      },
      {
        id: "p-bailian-voice",
        type: "voice-service",
        serviceCategory: "voice",
        voiceProtocol: "bailian",
        displayName: "阿里云百炼语音",
        enabled: true,
        hasApiKey: true,
        models: [],
      },
    ]
  )

  // 专属语音服务置顶排在普通模型服务之前
  assert.deepEqual(
    entries.map((e) => e.key),
    ["p-volc-voice", "p-bailian-voice", "p-llm"]
  )
  assert.equal(entries[0]?.isVoiceService, true)
  assert.equal(entries[2]?.isVoiceService, false)
  assert.equal(resolveVoiceProtocolForEntry(entries[0]), "volcengine")
  assert.equal(resolveVoiceProtocolForEntry(entries[1]), "bailian")
  assert.equal(resolveVoiceProtocolForEntry(entries[2]), "openai-compatible")

  const volcTtsPart = partitionVoiceModels({
    kind: "tts",
    provider: entries[0]!,
    query: "",
    selectedModel: "",
    isSelectedProvider: false,
  })
  assert.equal(volcTtsPart.recommendedModels[0], "doubao-seed-tts-2.0")
  assert.equal(resolveSyncedTtsModel(entries[0]!, ""), "doubao-seed-tts-2.0")
})

test("浏览器原生听写：能力探测、语言映射、错误提示、CJK 拼接与尾部截断", () => {
  assert.equal(resolveBrowserSpeechLang("en-US"), "en-US")
  assert.equal(resolveBrowserSpeechLang("zh-CN"), "zh-CN")
  assert.equal(resolveBrowserSpeechLang("auto"), "zh-CN")
  assert.equal(resolveBrowserSpeechLang(undefined), "zh-CN")

  // 拼接相邻中文不插入多余空格，中英之间保留空格
  const makeResults = (texts: string[]) => {
    const items = texts.map((t) => ({ length: 1, 0: { transcript: t } }))
    return Object.assign(items, { length: items.length })
  }
  assert.equal(collectBrowserSpeechTranscript(makeResults(["你好", "世界"])), "你好世界")
  assert.equal(collectBrowserSpeechTranscript(makeResults(["打开", "React", "项目"])), "打开 React 项目")
  assert.equal(formatLiveSpeechTail("短句"), "短句")
  assert.equal(formatLiveSpeechTail("这是一段非常非常长的实时语音识别结果文字", 8), "…语音识别结果文字")

  // 错误映射覆盖核心错误码，主动取消保持静默，network 引导开启本地识别
  assert.equal(mapBrowserSpeechError("not-allowed").reason, "permission_denied")
  assert.equal(mapBrowserSpeechError("service-not-allowed").reason, "permission_denied")
  const netErr = mapBrowserSpeechError("network")
  assert.equal(netErr.reason, "network")
  assert.equal(netErr.shouldSuggestAsr, true)
  assert.ok(netErr.message.includes("Safari"))
  assert.equal(mapBrowserSpeechError("no-speech").reason, "no_speech")
  assert.equal(mapBrowserSpeechError("audio-capture").reason, "audio_capture")
  assert.equal(mapBrowserSpeechError("aborted").silent, true)
  assert.ok(getBrowserSpeechFallbackHint("insecure_context").includes("加密地址"))
  assert.ok(getBrowserSpeechFallbackHint("unsupported").includes("Safari"))
})

test("浏览器原生听写会话：支持实时反馈、stop 拿终稿、cancel 释放监听与启动异常兜底", async () => {
  const prevWindow = (globalThis as { window?: unknown }).window
  const restore = () => {
    if (prevWindow === undefined) delete (globalThis as { window?: unknown }).window
    else (globalThis as { window?: unknown }).window = prevWindow
  }

  try {
    // 1. 非安全上下文拒绝启动
    ;(globalThis as { window?: unknown }).window = {
      isSecureContext: false,
      SpeechRecognition: class {},
      setTimeout,
      clearTimeout,
    }
    assert.deepEqual(isBrowserSpeechSupported(), { supported: false, reason: "insecure_context" })

    // 2. 缺少构造器
    ;(globalThis as { window?: unknown }).window = {
      isSecureContext: true,
      setTimeout,
      clearTimeout,
    }
    assert.deepEqual(isBrowserSpeechSupported(), { supported: false, reason: "unsupported" })

    // 3. 完整生命周期：start -> onresult -> stop -> onend
    const instances: FakeSpeechRecognition[] = []
    class FakeSpeechRecognition {
      lang = ""
      continuous = false
      interimResults = false
      maxAlternatives = 0
      onresult: ((e: unknown) => void) | null = null
      onerror: ((e: unknown) => void) | null = null
      onend: (() => void) | null = null
      stopped = false
      aborted = false
      constructor() {
        instances.push(this)
      }
      start() {}
      stop() {
        this.stopped = true
        queueMicrotask(() => this.onend?.())
      }
      abort() {
        this.aborted = true
      }
    }

    ;(globalThis as { window?: unknown }).window = {
      isSecureContext: true,
      webkitSpeechRecognition: FakeSpeechRecognition,
      setTimeout,
      clearTimeout,
    }
    assert.deepEqual(isBrowserSpeechSupported(), { supported: true })

    const previews: string[] = []
    let endCalls = 0
    const session = startBrowserSpeechSession({
      lang: "en-US",
      onTranscript: (t) => previews.push(t),
      onEnd: () => {
        endCalls += 1
      },
    })
    const activeInst = instances[0]
    assert.ok(session && activeInst)
    assert.equal(activeInst!.lang, "en-US")
    assert.equal(activeInst!.continuous, true)
    assert.equal(activeInst!.interimResults, true)
    assert.equal(activeInst!.maxAlternatives, 1)

    activeInst!.onresult?.({
      results: Object.assign([{ length: 1, 0: { transcript: "Hello" } }], { length: 1 }),
    })
    activeInst!.onresult?.({
      results: Object.assign(
        [
          { length: 1, 0: { transcript: "Hello" } },
          { length: 1, 0: { transcript: "world" } },
        ],
        { length: 2 }
      ),
    })
    assert.deepEqual(previews, ["Hello", "Hello world"])

    const finalText = await session!.stop()
    assert.equal(finalText, "Hello world")
    assert.equal(activeInst!.stopped, true)
    assert.equal(endCalls, 0)
    assert.equal(activeInst!.onresult, null)
    assert.equal(activeInst!.onerror, null)
    assert.equal(activeInst!.onend, null)

    // 4. cancel 立即 abort 并清空事件监听、不触发 onError
    let errCalls = 0
    const session2 = startBrowserSpeechSession({
      onError: () => {
        errCalls += 1
      },
    })
    const activeInst2 = instances[1]
    assert.ok(session2 && activeInst2)
    session2!.cancel()
    session2!.cancel()
    assert.equal(activeInst2!.aborted, true)
    assert.equal(activeInst2!.onresult, null)
    assert.equal(errCalls, 0)

    // 5. stop() 等待期间触发 onerror（如 network 且未派发 onend）：保留终稿并立即 resolve、不触发 onError
    class DeferredStopRecognition extends FakeSpeechRecognition {
      override stop() {
        this.stopped = true
      }
    }
    ;(globalThis as { window?: unknown }).window = {
      isSecureContext: true,
      SpeechRecognition: DeferredStopRecognition,
      setTimeout,
      clearTimeout,
    }
    let stopRaceErrCalls = 0
    const session3 = startBrowserSpeechSession({
      onError: () => {
        stopRaceErrCalls += 1
      },
    })
    const activeInst3 = instances[2]
    assert.ok(session3 && activeInst3)
    activeInst3!.onresult?.({
      results: Object.assign([{ length: 1, 0: { transcript: "明天上午十点开会" } }], { length: 1 }),
    })
    const stopPromise = session3!.stop()
    activeInst3!.onerror?.({ error: "network" })
    const raceFinalText = await stopPromise
    assert.equal(raceFinalText, "明天上午十点开会")
    assert.equal(stopRaceErrCalls, 0)
    assert.equal(activeInst3!.onresult, null)
    assert.equal(activeInst3!.onerror, null)
    assert.equal(activeInst3!.onend, null)

    // 6. start() 同步抛错时返回 null 并回调 onError
    class ThrowingRecognition extends FakeSpeechRecognition {
      override start() {
        throw new Error("boom")
      }
    }
    ;(globalThis as { window?: unknown }).window = {
      isSecureContext: true,
      SpeechRecognition: ThrowingRecognition,
      setTimeout,
      clearTimeout,
    }
    let caughtReason = ""
    const failedSession = startBrowserSpeechSession({
      onError: (e) => {
        caughtReason = e.reason
      },
    })
    assert.equal(failedSession, null)
    assert.equal(caughtReason, "failed")
  } finally {
    restore()
  }
})

test("ASR 短期熔断冷却与四级自动路由：单次命中冷却、静音/取消不熔断、指纹变更与清零即恢复", () => {
  clearAsrCircuit()
  const fpA = buildVoiceConfigFingerprint({
    asrProviderConfigId: "p-local",
    asrModel: "sensevoice-small",
    asrProviderLabel: "本地 SenseVoice",
  })
  const fpB = buildVoiceConfigFingerprint({
    asrProviderConfigId: "p-cloud",
    asrModel: "qwen3-asr-flash",
    asrProviderLabel: "百炼",
  })
  assert.notEqual(fpA, fpB)
  assert.equal(buildVoiceConfigFingerprint({}), "default")

  // 触发/不触发矩阵
  assert.equal(shouldTripAsrCircuit({ ok: true }), false)
  assert.equal(shouldTripAsrCircuit({ ok: false, errorCode: "ABORTED" }), false)
  assert.equal(shouldTripAsrCircuit({ ok: false, errorCode: "VOICE_AUDIO_EMPTY", httpStatus: 400 }), false)
  assert.equal(shouldTripAsrCircuit({ ok: false, errorCode: "VOICE_AUDIO_TOO_LARGE", httpStatus: 413 }), false)
  assert.equal(shouldTripAsrCircuit({ ok: false, errorCode: "VOICE_NOT_CONFIGURED", httpStatus: 400 }), true)
  assert.equal(shouldTripAsrCircuit({ ok: false, errorCode: "INVALID_VOICE_ENDPOINT", httpStatus: 400 }), true)
  assert.equal(shouldTripAsrCircuit({ ok: false, errorCode: "VOICE_ENDPOINT_REDIRECT_BLOCKED", httpStatus: 400 }), true)
  assert.equal(shouldTripAsrCircuit({ ok: false, errorCode: "NETWORK_ERROR" }), true)
  assert.equal(shouldTripAsrCircuit({ ok: false, httpStatus: 0 }), true)
  assert.equal(shouldTripAsrCircuit({ ok: false, httpStatus: 502 }), true)
  assert.equal(shouldTripAsrCircuit({ ok: false, httpStatus: 401 }), true)
  assert.equal(shouldTripAsrCircuit({ ok: false, httpStatus: 429 }), true)
  assert.equal(shouldTripAsrCircuit({ ok: false, errorCode: "VOICE_PROVIDER_TIMEOUT" }), true)
  assert.equal(shouldTripAsrCircuit({ ok: false, errorCode: "VOICE_ENDPOINT_REDIRECT_BLOCKED" }), true)

  const t0 = 1_000_000
  // 正常未熔断：优先 server_asr
  assert.deepEqual(
    resolveVoiceCaptureRoute({ asrReady: true, fingerprint: fpA, micSupported: true, browserSpeechSupported: true, now: t0 }),
    { route: "server_asr", degradedFromAsr: false }
  )
  // 熔断打开：同指纹降级 browser_speech，且一次性提示仅消费一次
  tripAsrCircuit(fpA, t0)
  assert.equal(isAsrCircuitOpen(fpA, t0 + 1000), true)
  assert.deepEqual(
    resolveVoiceCaptureRoute({ asrReady: true, fingerprint: fpA, micSupported: true, browserSpeechSupported: true, now: t0 + 1000 }),
    { route: "browser_speech", degradedFromAsr: true }
  )
  assert.equal(consumeAsrDegradeNotice(fpA, t0 + 1000), true)
  assert.equal(consumeAsrDegradeNotice(fpA, t0 + 2000), false)

  // 指纹变更即刻不受旧熔断影响，同时清空旧状态
  assert.equal(isAsrCircuitOpen(fpB, t0 + 2000), false)
  assert.equal(isAsrCircuitOpen(fpA, t0 + 2000), false)

  // 冷却满 5 分钟自动恢复
  tripAsrCircuit(fpA, t0)
  assert.equal(isAsrCircuitOpen(fpA, t0 + ASR_CIRCUIT_COOLDOWN_MS), false)

  // 非安全上下文兜底路径：lan_upload / unconfigured_guide
  tripAsrCircuit(fpA, t0)
  assert.deepEqual(
    resolveVoiceCaptureRoute({ asrReady: true, fingerprint: fpA, micSupported: false, browserSpeechSupported: false, now: t0 + 1000 }),
    { route: "lan_upload", degradedFromAsr: false }
  )
  assert.deepEqual(
    resolveVoiceCaptureRoute({ asrReady: false, fingerprint: "default", micSupported: false, browserSpeechSupported: false, now: t0 + 1000 }),
    { route: "unconfigured_guide", degradedFromAsr: false }
  )
  clearAsrCircuit()
})

test("本机中文系统音色解析：过滤去重、自然音色置顶、长名清洗、SSOT 选择与语速档位对齐", () => {
  const sampleVoices = [
    { voiceURI: "en-us-1", name: "Samantha", lang: "en-US" },
    { voiceURI: "tw-1", name: "Meijia", lang: "zh-TW" },
    { voiceURI: "cn-basic", name: "Microsoft Huihui - Chinese (Mainland)", lang: "zh-CN" },
    { voiceURI: "cn-nat", name: "Microsoft Xiaoxiao Online (Natural) - Chinese (Mainland)", lang: "zh-CN" },
    { voiceURI: "cn-nat", name: "Microsoft Xiaoxiao Online (Natural) - Chinese (Mainland)", lang: "zh-CN" },
    { voiceURI: "hk-1", name: "Sinji", lang: "zh-HK" },
  ]
  const sorted = filterAndSortChineseVoices(sampleVoices)
  assert.equal(sorted.length, 4)
  assert.equal(sorted[0]?.voiceURI, "cn-nat")
  assert.equal(sorted[0]?.shortName, "晓晓")
  assert.equal(sorted[0]?.regionLabel, "普通话")
  assert.equal(sorted.find((v) => v.voiceURI === "hk-1")?.regionLabel, "粤语")
  assert.equal(sorted.find((v) => v.voiceURI === "tw-1")?.regionLabel, "台湾普通话")
  assert.equal(
    cleanLocalVoiceDisplay({ name: "Microsoft Yunxi Online (Natural) - Chinese (Mainland)", lang: "zh-CN" }).shortName,
    "云希"
  )

  // SSOT：偏好有效时命中偏好，失效时回退排序首位
  assert.equal(resolveLocalTtsVoice(sampleVoices, "tw-1")?.shortName, "美佳")
  assert.equal(resolveLocalTtsVoice(sampleVoices, "removed-uri")?.shortName, "晓晓")
  assert.equal(resolveLocalTtsVoice([], "tw-1"), null)
  assert.equal(formatLocalVoiceStatusLabel({ shortName: "晓晓" }), "本机 · 晓晓")
  assert.equal(formatLocalVoiceStatusLabel(null), "本机语音")

  // 语速档位对齐 [0.8, 1, 1.25, 1.5, 2]
  assert.equal(mapSpeedToNearestIndex(0.75), 0)
  assert.equal(mapSpeedToNearestIndex(1.0), 1)
  assert.equal(mapSpeedToNearestIndex(1.2), 2)
  assert.equal(mapSpeedToNearestIndex(1.45), 3)
  assert.equal(mapSpeedToNearestIndex(undefined), 1)
})

test("PCM 旁路：44.1/48k 跨块重采样，安静不发，环形窗最多 15 秒", () => {
  for (const rate of [44100, 48000]) {
    const buffer = createPreviewBuffer(rate)
    buffer.push(new Float32Array(rate * 2))
    assert.equal(buffer.capturePreviewWav(0), null)
    const audio = new Float32Array(rate * 16).fill(0.5)
    for (let i = 0; i < audio.length; i += 2048) buffer.push(audio.subarray(i, i + 2048))
    const slice = buffer.capturePreviewWav(0)!
    assert.equal(slice.totalSamples16k, 18 * 16000)
    assert.equal(slice.windowStartSample16k, 3 * 16000)
    assert.equal(slice.wavBytes.length, 480044)
    const view = new DataView(slice.wavBytes.buffer)
    assert.equal(view.getUint32(24, true), 16000)
    assert.equal(view.getInt16(44, true), 16384)
    assert.equal(view.getInt16(480042, true), 16384)
  }
})

test("预览首包、静音、单飞、5 秒超时与取消后的迟到响应均隔离", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] })
  const buffer = createPreviewBuffer(16000)
  const signals: AbortSignal[] = []
  const resolve: Array<(text: string) => void> = []
  const shown: string[] = []
  const stop = startVoiceLivePreview(buffer.capturePreviewWav, () => buffer.ready, {
    request: (_, signal) => new Promise((done) => { signals.push(signal); resolve.push(done) }),
    publish: (text) => shown.push(text),
  })
  function advance(ms: number, value = 0.3) {
    buffer.push(new Float32Array(ms * 16).fill(value))
    t.mock.timers.tick(ms)
  }
  advance(1199)
  assert.equal(signals.length, 0)
  advance(1)
  assert.equal(signals.length, 1)
  advance(1800)
  advance(1800)
  assert.equal(signals.length, 1)
  advance(1399)
  assert.equal(signals[0].aborted, false)
  advance(1)
  assert.equal(signals[0].aborted, true)
  advance(400)
  resolve[0]("过时")
  resolve[1]("可见")
  await Promise.resolve()
  advance(1800, 0)
  assert.equal(signals.length, 2)
  advance(1800)
  stop()
  assert.equal(signals[2].aborted, true)
  resolve[2]("已取消")
  await Promise.resolve()
  assert.deepEqual(shown, ["可见"])
})

test("预览冻结保留一秒重叠，断网不改上一帧且可恢复", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] })
  assert.equal(mergeLivePreviewOverlap("开始abcdefgh", "abcdefgh结束"), "开始abcdefgh结束")
  assert.equal(mergeLivePreviewOverlap("开始🎙", "🎙继续"), "开始🎙继续")
  const buffer = createPreviewBuffer(16000)
  const shown: string[] = []
  const sizes: number[] = []
  const stop = startVoiceLivePreview(buffer.capturePreviewWav, () => buffer.ready, {
    request: async (wav) => {
      sizes.push(wav.length)
      if (sizes.length === 2) throw new Error("offline")
      return sizes.length === 1 ? "第一句" : "一句接下一句"
    },
    publish: (text) => shown.push(text),
  })
  for (const seconds of [12, 1.8, 1.8]) {
    buffer.push(new Float32Array(seconds * 16000).fill(0.4))
    t.mock.timers.tick(seconds === 12 ? 1200 : 1800)
    await Promise.resolve()
  }
  stop()
  assert.deepEqual(sizes, [384044, 89644, 147244])
  assert.deepEqual(shown, ["第一句", "第一句接下一句"])
})

test("预览仅调转写，严禁润色、熔断和提交半成品", () => {
  const trigger = readOffice("voice/office-voice-trigger.tsx")
  assert.ok(trigger.trimEnd().split("\n").length <= 795)
  const adapter = trigger.slice(trigger.indexOf("preview: {"), trigger.indexOf("onLevel:"))
  assert.match(adapter, /transcribeOfficeVoice\(/)
  assert.doesNotMatch(adapter + readOffice("voice/office-voice-live-preview.ts"), /tripAsrCircuit|dispatchOfficeVoice|deliver\.current|onTranscriptReady/)
})

test("运行中语音直发按输入框草稿提交，停止独立，计划确认保留原草稿", () => {
  const composer = readOffice("components/office-composer.tsx")
  const view = readOffice("views/office-task-view.tsx")
  const send = readOffice("views/office-task-send.ts")
  const voice = composer.slice(composer.indexOf("<OfficeVoiceTrigger"), composer.indexOf("{running && onStop"))
  assert.match(voice, /if \(opts\?\.autoSend\) \{\s+onSubmit\(next\)/)
  assert.doesNotMatch(voice, /onStop|interrupt/i)
  assert.match(view, /onSubmit=\{\(composerDraft\) => void handleSend\(undefined, \{ composerDraft \}\)/)
  assert.ok(view.includes("draft: opts?.composerDraft ?? draft"))
  assert.ok(send.includes("if (!opts.overrideText) opts.onAfterSendClear()"))
  assert.ok(send.includes("gatewayApi.sendTaskBotChat("))
  assert.doesNotMatch(send, /interruptTaskBotChat/)
})
