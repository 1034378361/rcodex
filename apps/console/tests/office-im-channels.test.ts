import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import {
  buildSafeQrImageSrc,
  extractChannelErrorMessage,
  formatChannelDestinationSummary,
  getOfficeChannelMeta,
  isTextDeliverableExt,
  OFFICE_MAX_NOTIFICATION_CHANNELS,
  validateWeComWebhookUrlClient,
} from "../src/office/office-channels-helpers.ts"

const CONSOLE_ROOT = path.resolve(import.meta.dirname, "..")
const read = (rel: string) => fs.readFileSync(path.join(CONSOLE_ROOT, rel), "utf8")

test("validateWeComWebhookUrlClient 严格对齐服务端 SSRF 白名单", () => {
  assert.equal(
    validateWeComWebhookUrlClient(
      "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=693a91f6-7xxx-4bc4-97a0-0ec2sifa5aaa"
    ),
    null
  )
  assert.ok(validateWeComWebhookUrlClient(""))
  assert.ok(
    validateWeComWebhookUrlClient(
      "http://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=693a91f6-7xxx-4bc4-97a0-0ec2sifa5aaa"
    )
  )
  assert.ok(validateWeComWebhookUrlClient("https://127.0.0.1/cgi-bin/webhook/send?key=abcdefghijklmnop"))
  assert.ok(
    validateWeComWebhookUrlClient(
      "https://qyapi.weixin.qq.com.evil.com/cgi-bin/webhook/send?key=abcdefghijklmnop"
    )
  )
  assert.ok(validateWeComWebhookUrlClient("https://qyapi.weixin.qq.com/other?key=abcdefghijklmnop"))
  assert.ok(validateWeComWebhookUrlClient("https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=short"))
})

test("能力定位、文本格式判断、去向摘要与安全 SVG 编码", () => {
  assert.equal(OFFICE_MAX_NOTIFICATION_CHANNELS, 10)
  assert.equal(getOfficeChannelMeta("wechat").isBidirectional, true)
  assert.equal(getOfficeChannelMeta("feishu").isBidirectional, true)
  assert.equal(getOfficeChannelMeta("wecom").isBidirectional, false)
  assert.equal(getOfficeChannelMeta("wecom").capabilityLabel, "仅消息推送")

  assert.equal(isTextDeliverableExt("md"), true)
  assert.equal(isTextDeliverableExt(".TXT"), true)
  assert.equal(isTextDeliverableExt("csv"), true)
  assert.equal(isTextDeliverableExt("xlsx"), false)
  assert.equal(isTextDeliverableExt("pptx"), false)
  assert.equal(isTextDeliverableExt("png"), false)

  assert.equal(formatChannelDestinationSummary([]), "")
  assert.equal(formatChannelDestinationSummary([{ name: "个人微信" }]), "推送至 个人微信")
  assert.equal(
    formatChannelDestinationSummary([{ name: "个人微信" }, { name: "运营日报群" }]),
    "推送至 个人微信、运营日报群"
  )
  assert.equal(
    formatChannelDestinationSummary([
      { name: "个人微信" },
      { name: "飞书助手" },
      { name: "运营日报群" },
    ]),
    "推送至 个人微信 等 3 处"
  )

  const errMsg = extractChannelErrorMessage(
    { payload: { userMessage: "推送过于频繁，请 3 秒后再试。" }, message: "raw error" },
    "默认提示"
  )
  assert.equal(errMsg, "推送过于频繁，请 3 秒后再试。")

  assert.equal(
    extractChannelErrorMessage({ message: "fail at /data/secret/webhook" }, "操作失败"),
    "操作失败"
  )

  assert.ok(buildSafeQrImageSrc('<svg viewBox="0 0 10 10"></svg>').startsWith("data:image/svg+xml"))
  assert.equal(buildSafeQrImageSrc('<svg><script>alert(1)</script></svg>'), "")
})

test("消息通道三端接线、纯白扫码静区与安全性能护栏", () => {
  const settingsView = read("src/office/views/office-settings-view.tsx")
  const channelsPanel = read("src/office/views/office-channels-panel.tsx")
  const pushPicker = read("src/office/office-channel-push-picker.tsx")
  const flowMenu = read("src/office/office-handoff-widgets.tsx")
  const briefings = read("src/office/views/office-briefings-view.tsx")
  const shell = read("src/office/office-shell.tsx")

  const voicePanel = read("src/components/settings/settings-voice-panel.tsx")
  const registry = read("src/components/settings/settings-registry.ts")
  assert.ok(settingsView.includes("<SettingsVoicePanel"))
  assert.ok(registry.includes('section: "voice", anchorId: "channels"'))
  assert.ok(voicePanel.includes('data-settings-anchor="channels"') && voicePanel.includes("消息推送通道"))
  assert.ok(voicePanel.includes("<OfficeChannelsPanel embedded={variant}"))
  assert.match(channelsPanel, /!embedded && <h2[^>]*>\s*消息通知/)
  assert.ok(channelsPanel.includes("bg-white") && channelsPanel.includes("cancelWeChatQrSession"))
  assert.ok(channelsPanel.includes("visibilityState") && channelsPanel.includes("feishuPluginReady"))
  assert.ok(channelsPanel.includes("validateWeComWebhookUrlClient"))
  assert.ok(pushPicker.includes("pushToOfficeChannel") && pushPicker.includes("max-sm:min-h-[44px]"))
  assert.ok(flowMenu.includes("推送到微信 / 飞书 / 企微") && flowMenu.includes("将发送该文件的标题、摘要与关键信息"))
  assert.ok(briefings.includes("自动推送到（可选）") && briefings.includes("OfficeChannelPushPicker"))
  assert.ok(briefings.includes("hasUnavailableNotificationChannel") && briefings.includes("部分推送通道已停用"))
  assert.ok(shell.includes('navigate("settings", "channels")'))

  const files = [
    "src/office/office-channels-helpers.ts",
    "src/office/office-channels-api.ts",
    "src/office/office-channel-push-picker.tsx",
    "src/office/views/office-channels-panel.tsx",
    "src/office/views/office-settings-view.tsx",
    "src/office/office-handoff-widgets.tsx",
    "src/office/views/office-briefings-view.tsx",
  ]
  const forbiddenBlur = ["backdrop", "blur"].join("-")
  const forbiddenHtml = ["dangerously", "SetInnerHTML"].join("")
  const forbiddenAuto = ["auto", "Play"].join("")

  for (const file of files) {
    const src = read(file)
    assert.ok(!src.includes(forbiddenBlur), `${file} 严禁新增毛玻璃滤镜`)
    assert.ok(!src.includes(forbiddenHtml), `${file} 严禁原生 HTML 字符串注入`)
    assert.ok(!src.includes(forbiddenAuto), `${file} 严禁自动播放`)
  }
})
