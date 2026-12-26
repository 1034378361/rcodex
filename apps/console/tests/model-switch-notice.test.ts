import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { translateConsoleText } from "../src/lib/i18n-en.ts"
import {
  deriveBotGroupModelSwitchNotice,
  deriveTaskBotModelSwitchNotice,
  formatModelSavedToastTitle,
  formatModelSwitchBannerText,
  formatModelSwitchConfirmDescription,
} from "../src/lib/model-switch-notice.ts"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const CONSOLE_SRC = path.resolve(__dirname, "../src")

test("deriveTaskBotModelSwitchNotice 仅在 modelPendingNewSession=true 时触发且生成稳定指纹", () => {
  assert.equal(
    deriveTaskBotModelSwitchNotice({
      id: "bot-1",
      name: "小研",
      provider: "codex",
      model: "gpt-5.4",
      modelPendingNewSession: false,
    }),
    null
  )

  const notice = deriveTaskBotModelSwitchNotice({
    id: "bot-1",
    name: "小研",
    provider: "codex",
    model: "gpt-5.4",
    activeSessionModel: "gpt-5.2",
    modelPendingNewSession: true,
  })
  assert.ok(notice)
  assert.equal(notice.scope, "taskbot")
  assert.equal(notice.members.length, 1)
  assert.equal(notice.members[0]?.configuredModel, "gpt-5.4")
  assert.equal(notice.fingerprint, "bot-1:gpt-5.2->gpt-5.4")
  assert.equal(
    formatModelSwitchBannerText(notice),
    "模型已改为「gpt-5.4」，当前对话仍沿用原模型，新开对话后生效"
  )
  assert.equal(
    formatModelSwitchConfirmDescription(notice),
    "历史消息会保留，后续将使用「gpt-5.4」继续对话。"
  )
})

test("deriveBotGroupModelSwitchNotice 准确区分单成员、多成员与无差异自动收起", () => {
  assert.equal(
    deriveBotGroupModelSwitchNotice({
      id: "g-1",
      members: [{ botId: "b1", name: "架构师", role: "lead", modelMismatch: false }],
    }),
    null
  )

  const single = deriveBotGroupModelSwitchNotice({
    id: "g-1",
    members: [
      {
        botId: "b1",
        name: "架构师",
        role: "lead",
        configuredModel: "claude-opus-4-6",
        activeSessionModel: "gpt-5.4",
        modelMismatch: true,
      },
      { botId: "b2", name: "前端", role: "dev", modelMismatch: false },
    ],
  })
  assert.ok(single)
  assert.equal(
    formatModelSwitchBannerText(single),
    "「架构师」已改用「claude-opus-4-6」，当前对话仍沿用原模型，新开对话后生效"
  )
  assert.equal(
    formatModelSwitchConfirmDescription(single),
    "历史消息会保留，后续将开启新话题并启用新模型。"
  )

  const multi = deriveBotGroupModelSwitchNotice({
    id: "g-1",
    members: [
      { botId: "b1", name: "架构师", role: "lead", configuredModel: "m1", modelMismatch: true },
      { botId: "b2", name: "前端", role: "dev", configuredModel: "m2", modelMismatch: true },
    ],
  })
  assert.ok(multi)
  assert.equal(
    formatModelSwitchBannerText(multi),
    "2 位成员已切换模型，当前对话仍沿用原模型，新开对话后生效"
  )
})

test("PATROL-58 中英文双语映射与保存 Toast 完整准确", () => {
  assert.equal(
    formatModelSavedToastTitle({
      scope: "taskbot",
      pendingNewSession: true,
      defaultTitle: "配置已保存",
    }),
    "模型已保存，新开对话后生效"
  )
  assert.equal(
    formatModelSavedToastTitle({
      scope: "botgroup",
      memberName: "架构师",
      pendingNewSession: true,
      defaultTitle: "已保存",
    }),
    "已更新「架构师」模型，新开对话后生效"
  )
  assert.equal(
    translateConsoleText("模型已保存，新开对话后生效", "en"),
    "Model saved. Start a new chat to apply."
  )
  assert.equal(
    translateConsoleText("已更新「架构师」模型，新开对话后生效", "en"),
    "Updated 架构师's model. Start a new chat to apply."
  )
  assert.equal(
    translateConsoleText("模型已改为「gpt-5.4」，当前对话仍沿用原模型，新开对话后生效", "en"),
    "Model changed to gpt-5.4. Current chat keeps the previous model until you start a new chat."
  )
  assert.equal(
    translateConsoleText("「架构师」已改用「claude-opus-4-6」，当前对话仍沿用原模型，新开对话后生效", "en"),
    "架构师 switched to claude-opus-4-6. Current chat keeps the previous model until you start a new chat."
  )
  assert.equal(
    translateConsoleText("2 位成员已切换模型，当前对话仍沿用原模型，新开对话后生效", "en"),
    "2 members switched models. Current chat keeps previous models until you start a new chat."
  )
  assert.equal(
    translateConsoleText("历史消息会保留，后续将使用「gpt-5.4」继续对话。", "en"),
    "Previous messages stay in history. New messages will use gpt-5.4."
  )
  assert.equal(
    translateConsoleText("已开启新对话，新模型已生效", "en"),
    "New chat started with the updated model."
  )
})

test("ModelSwitchBanner 组件遵循琥珀软底、非破坏确认按钮与零研发术语约束", () => {
  const banner = fs.readFileSync(path.join(CONSOLE_SRC, "components/model-switch-banner.tsx"), "utf8")
  assert.match(banner, /bg-warning-soft/)
  assert.match(banner, /text-warning-foreground/)
  assert.match(banner, /destructive=\{false\}/)
  assert.match(banner, /任务运行中，完成后可新开/)
  assert.ok(!/session|runtime|粘性|契约|thread/i.test(banner.replace(/ConfirmReset|model-switch-notice|ModelSwitchNotice/g, "")))
})
