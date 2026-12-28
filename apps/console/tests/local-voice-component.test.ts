import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import {
  defaultAddress,
  initialVoiceForm,
  installation,
  legacyPatch,
  validAddress,
  voicePayload,
  voiceState,
  type VoiceSnapshot,
} from "../src/lib/local-voice-component.ts"

const hostMemory = { availableMb: 850 }
const full = {
  ok: true,
  asrReady: true,
  ttsReady: true,
  latencyMs: 18,
  hostMemory,
}
const snapshot: VoiceSnapshot = {
  config: {
    enabled: true,
    autoBindOfficeVoice: true,
    baseUrl: defaultAddress,
    managedProviderId: "local",
    asrModel: "a",
    ttsModel: "t",
  },
  status: full,
  hostMemory,
  binding: {
    asrBound: false,
    ttsBound: false,
    asrBoundToOtherCloud: false,
    ttsBoundToOtherCloud: false,
    asrProviderName: null,
    ttsProviderName: null,
  },
}

test("四态区分两种部分可用与未启用时发现服务", () => {
  assert.equal(voiceState(false, full), "未启用")
  assert.equal(voiceState(true, full), "已连接")
  assert.equal(voiceState(true, { ...full, asrReady: false }), "部分可用")
  assert.equal(voiceState(true, { ...full, ttsReady: false }), "部分可用")
  assert.equal(
    voiceState(true, { ...full, ok: false, asrReady: false, ttsReady: false }),
    "未连接"
  )
})

test("默认保护云端，仅用户打开对应项时允许覆盖，停用不覆盖", () => {
  for (const a of [true, false])
    for (const b of [true, false]) {
      const saved = {
        ...snapshot,
        binding: {
          ...snapshot.binding,
          asrBoundToOtherCloud: a,
          ttsBoundToOtherCloud: b,
        },
      }
      const form = initialVoiceForm(saved)
      assert.equal(form.bindAsr, !a)
      assert.equal(form.bindTts, !b)
      const auto = voicePayload(form, saved)
      assert.equal(auto.overwriteExistingCloudAsr, false)
      assert.equal(auto.overwriteExistingCloudTts, false)
      const switchInput = voicePayload({ ...form, bindAsr: true }, saved)
      assert.equal(switchInput.overwriteExistingCloudAsr, a)
      assert.equal(switchInput.overwriteExistingCloudTts, false)
      assert.equal(
        voicePayload({ ...form, enabled: false, bindAsr: true }, saved)
          .overwriteExistingCloudAsr,
        false
      )
    }
})

test("旧版关闭总接入后只写目标空位，只解绑仍指向本机的项目，新版只提交一次", () => {
  const form = { ...initialVoiceForm(snapshot), bindTts: false }
  assert.equal(voicePayload(form, snapshot).autoBindOfficeVoice, false)
  const saved = {
    ...snapshot,
    binding: { ...snapshot.binding, ttsBound: true },
  }
  assert.deepEqual(legacyPatch(form, saved, { ttsProviderConfigId: "local" }), {
    asrProviderConfigId: "local",
    asrModel: "a",
    ttsProviderConfigId: "",
  })
  assert.deepEqual(
    legacyPatch(form, saved, {
      asrProviderConfigId: "cloud",
      ttsProviderConfigId: "changed",
    }),
    {}
  )
  assert.deepEqual(
    legacyPatch(form, { ...saved, status: { ...full, asrReady: false } }, {}),
    {}
  )
  const next = {
    ...snapshot,
    config: { ...snapshot.config, bindAsr: true, bindTts: false },
  }
  assert.equal(initialVoiceForm(next).bindTts, false)
  assert.equal(voicePayload(form, next).autoBindOfficeVoice, true)
  assert.deepEqual(legacyPatch(form, next, {}), {})
})

test("安装与管理命令复用脚本，限制端口、独立目录及服务地址", () => {
  const path = "/home/it's me/install-local-voice.sh"
  const guide = installation(path, "mac", "1024", "~/voice")
  assert.equal(
    guide.command,
    "bash '/home/it'\\''s me/install-local-voice.sh' --dir ~/voice --port 1024 --service launchd"
  )
  assert.equal(guide.address, "http://127.0.0.1:1024")
  assert.deepEqual(
    guide.actions?.map((item) => item.command.split(" ").at(-1)),
    ["--start", "--stop", "--status", "--uninstall"]
  )
  assert.ok(
    installation(path, "linux", "65535", "/srv/voice").command?.endsWith(
      "--service auto"
    )
  )
  for (const port of ["1023", "65536", "1234;id", "9e3", "08789"])
    assert.ok(installation(path, "linux", port, "~/voice").error)
  for (const dir of [
    "/",
    "~/",
    "/../app",
    "/tmp/$(id)",
    "/tmp/x;echo",
    "abc",
    "~/a b",
    "/a\nb",
  ])
    assert.ok(installation(path, "linux", "8789", dir).error)
  for (const url of [
    "http://a:b@host",
    "file:///tmp",
    "http://a#b",
    "x",
    "https://a?b",
  ])
    assert.equal(validAddress(url), false)
  assert.ok(validAddress(defaultAddress))
})

test("组件无套框、无毛玻璃、无实现术语", () => {
  for (const file of ["local-voice-panel", "local-voice-install-drawer"]) {
    const source = readFileSync(
      new URL("../src/components/" + file + ".tsx", import.meta.url),
      "utf8"
    )
    assert.doesNotMatch(
      source,
      /variant="outline"|backdrop-blur|dangerouslySetInnerHTML|window.confirm/
    )
    assert.doesNotMatch(
      source,
      /"[^"\n]*(?:sidecar|venv|cgroup|ssrf|provider|edge-tts|python|sensevoice)[^"\n]*"/i
    )
  }
})

test("分项接入兼容模式不会覆盖切换期间新增的云端服务", () => {
  const cloud = {
    ...snapshot,
    binding: {
      ...snapshot.binding,
      asrBoundToOtherCloud: true,
      asrProviderName: "A",
    },
  }
  const form = { ...initialVoiceForm(cloud), bindAsr: true, bindTts: false }
  const current = { asrProviderConfigId: "a", asrProviderLabel: "A" }
  assert.deepEqual(legacyPatch(form, cloud, current, cloud), {
    asrProviderConfigId: "local",
    asrModel: "a",
  })
  assert.deepEqual(legacyPatch(form, cloud, current, snapshot), {})
  assert.deepEqual(
    legacyPatch(form, cloud, { ...current, asrProviderLabel: "B" }, cloud),
    {}
  )
})
