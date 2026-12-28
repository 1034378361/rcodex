import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import test from "node:test"
import {
  VOICE_DRAFT_TTL_MS,
  VOICE_MAX_DRAFT_COUNT,
  pruneVoiceDrafts,
} from "../src/office/voice/voice-draft-store.ts"
import {
  detectDesktopOfficeCapabilities,
  resolveOfficeActionPresentation,
} from "../src/lib/desktop-office-bridge.ts"

const SRC_ROOT = resolve(import.meta.dirname, "../src")
const readSrc = (rel: string) => readFileSync(resolve(SRC_ROOT, rel), "utf8")

test("语音防丢暂存严格封顶 5 条 / 10 分钟 TTL", () => {
  assert.equal(VOICE_MAX_DRAFT_COUNT, 5)
  assert.equal(VOICE_DRAFT_TTL_MS, 10 * 60 * 1000)

  const now = 1_000_000
  const items = Array.from({ length: 8 }, (_, idx) => ({
    id: `d-${idx}`,
    createdAtMs: now - idx * 60_000,
    durationSec: 10,
    mimeType: "audio/webm",
  }))
  const expired = {
    id: "d-old",
    createdAtMs: now - VOICE_DRAFT_TTL_MS - 1000,
    durationSec: 5,
    mimeType: "audio/webm",
  }
  const pruned = pruneVoiceDrafts([...items, expired], now)
  assert.equal(pruned.length, 5)
  assert.equal(pruned[0]?.id, "d-0")
  assert.equal(pruned.some((x) => x.id === "d-old"), false)
})

test("Desktop 与纯 Web 办公能力探测及诚实降级文案", () => {
  const webCaps = detectDesktopOfficeCapabilities(null)
  assert.equal(webCaps.isDesktopShell, false)
  assert.equal(webCaps.canCopyFileToClipboard, false)
  const webLabels = resolveOfficeActionPresentation(webCaps)
  assert.equal(webLabels.wechatPrimaryLabel, "保存到电脑")
  assert.equal(webLabels.saveLabel, "下载原件")
  assert.equal(webLabels.wpsEditLabel, "下载修改后拖回更新")

  const desktopCaps = detectDesktopOfficeCapabilities({
    copyFileToClipboard: async () => ({ ok: true }),
    saveCopyToDesktop: async () => ({ ok: true }),
    watchLocalOfficeEdit: async () => ({ ok: true }),
    officeCapabilities: {
      copyFileToClipboard: true,
      saveCopyToDesktop: true,
      watchLocalOfficeEdit: true,
      globalVoiceHotkey: true,
      headsetOutputDetect: true,
    },
  })
  const desktopLabels = resolveOfficeActionPresentation(desktopCaps)
  assert.equal(desktopLabels.wechatPrimaryLabel, "复制发微信")
  assert.equal(desktopLabels.saveLabel, "存到桌面")
  assert.equal(desktopLabels.wpsEditLabel, "用 WPS 精修")
})

test("FE-3 音频生命周期与安全红线：禁复用 sound.ts 常驻 AudioContext、零 autoplay、零原生注入", () => {
  const recorderSrc = readSrc("office/voice/office-voice-recorder.ts")
  const syncBarSrc = readSrc("office/voice/office-audio-sync-bar.tsx")
  const triggerSrc = readSrc("office/voice/office-voice-trigger.tsx")
  const bridgeSrc = readSrc("lib/desktop-office-bridge.ts")

  assert.doesNotMatch(recorderSrc, /lib\/sound|sharedAudioCtx/)
  assert.match(recorderSrc, /track\.stop\(\)/)
  assert.match(recorderSrc, /audioCtx\.close\(\)/)

  assert.doesNotMatch(syncBarSrc, /autoPlay|autoplay/i)
  assert.match(syncBarSrc, /URL\.revokeObjectURL/)

  const voiceApiSrc = readSrc("office/voice/office-voice-api.ts")
  assert.match(voiceApiSrc, /\/office\/voice\/dispatch/)
  assert.match(voiceApiSrc, /\/office\/voice\/summary-script/)
  assert.match(voiceApiSrc, /\/office\/voice\/tts-segment\//)
  assert.match(voiceApiSrc, /requestBlob/)
  assert.match(triggerSrc, /dispatchOfficeVoice/)
  assert.match(syncBarSrc, /fetchOfficeTtsSegmentBlobUrl/)
  assert.match(syncBarSrc, /buildOfficeSummaryScript/)

  for (const [name, src] of [
    ["office-voice-api.ts", voiceApiSrc],
    ["office-voice-recorder.ts", recorderSrc],
    ["office-audio-sync-bar.tsx", syncBarSrc],
    ["office-voice-trigger.tsx", triggerSrc],
    ["desktop-office-bridge.ts", bridgeSrc],
  ] as const) {
    assert.doesNotMatch(src, /dangerouslySetInnerHTML/, name)
  }

  // Wave A P0-1 ~ P0-6 回归守卫
  assert.match(voiceApiSrc, /\/office\/voice\/transcribe/)
  assert.match(triggerSrc, /transcribeOfficeVoice/)
  assert.match(triggerSrc, /onTranscriptReady/)
  assert.match(triggerSrc, /Escape/)
  assert.match(syncBarSrc, /playSegment\(idx\)/)
  assert.doesNotMatch(syncBarSrc, /onClick=\{\(\) => \{\s*setActiveIdx\(idx\)\s*void togglePlay\(\)/)

  const shellSrc = ["office/office-shell.tsx", "office/components/office-home-view.tsx", "office/components/office-composer.tsx"].map(readSrc).join("\n")
  const taskSrc = ["office/views/office-task-view.tsx", "office/views/office-employee-chat-bubble.tsx", "office/components/office-composer.tsx"].map(readSrc).join("\n")
  const groupSrc = ["office/views/office-groups-view.tsx", "office/views/office-groups-composer.tsx"].map(readSrc).join("\n")
  const assetsSrc = readSrc("office/views/office-assets-view.tsx")
  const settingsViewSrc = readSrc("office/views/office-settings-view.tsx")
  const voiceSettingsSrc = readSrc("office/voice/office-voice-settings-panel.tsx")
  const briefingsSrc = readSrc("office/views/office-briefings-view.tsx")

  assert.match(shellSrc, /onTranscriptReady=/)
  assert.match(taskSrc, /onTranscriptReady=/)
  assert.match(groupSrc, /onTranscriptReady=/)
  assert.match(taskSrc, /朗读/)
  assert.doesNotMatch(taskSrc, /updateRuntimeConfig/)
  assert.match(briefingsSrc, /朗读/)
  assert.match(groupSrc, /ownerBotId/)
  assert.match(groupSrc, /sendingRef/)
  assert.match(assetsSrc, /AssetThumbImage/)
  assert.match(assetsSrc, /OfficeDeliverablePreviewStage/)
  assert.match(settingsViewSrc, /<SettingsShellLayout/)
  assert.match(readSrc("components/settings/settings-shell-layout.tsx"), /max-w-\[780px\]/)
  assert.doesNotMatch(voiceSettingsSrc, /max-w-\[760px\]/)
  assert.match(voiceSettingsSrc, /directSendVoice/)
  assert.match(voiceSettingsSrc, /defaultMuteVoice/)
})
