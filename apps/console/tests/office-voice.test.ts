import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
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
  const groups = readOffice("views/office-groups-view.tsx")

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

  // 播报条：52px 轻胶囊 + 本机免费朗读兜底 + scaleX 进度线 + 375px 零叠字行高
  assert.ok(bar.includes("h-[52px]"))
  assert.ok(bar.includes("speechSynthesis"))
  assert.ok(bar.includes("本机免费语音"))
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
  assert.ok(voicePicker.includes("office-scroll-fade-x"))
  assert.ok(voicePicker.includes("--office-seg-active"))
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
