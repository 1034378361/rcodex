import type { BotGroup, BotGroupMember, TaskBot } from "@/lib/gateway-api"

export interface ModelSwitchNotice {
  scope: "taskbot" | "botgroup"
  /** 涉及模型待生效的成员列表（单智能体场景仅 1 项） */
  members: Array<{
    botId: string
    name: string
    configuredModel: string
    activeSessionModel?: string
  }>
  /** 稳定指纹：用户点击「×」仅忽略当前指纹；切换其他模型或重置后自动刷新 */
  fingerprint: string
}

function normalizeLabel(value?: string | null): string {
  return typeof value === "string" ? value.trim() : ""
}

function resolveDisplayModel(
  model?: string | null,
  provider?: string | null,
): string {
  return normalizeLabel(model) || normalizeLabel(provider) || "新模型"
}

/**
 * 从单智能体快照推导「活跃对话中途改模型」待生效提示。
 * 仅当服务端明确标记 `modelPendingNewSession === true` 时触发，零噪音。
 */
export function deriveTaskBotModelSwitchNotice(
  bot?: Pick<
    TaskBot,
    "id" | "name" | "provider" | "model" | "activeSessionModel" | "activeSessionProvider" | "modelPendingNewSession"
  > | null,
): ModelSwitchNotice | null {
  if (!bot || bot.modelPendingNewSession !== true) return null
  const configuredModel = resolveDisplayModel(bot.model, bot.provider)
  const activeSessionModel =
    normalizeLabel(bot.activeSessionModel) || normalizeLabel(bot.activeSessionProvider)
  return {
    scope: "taskbot",
    members: [
      {
        botId: bot.id,
        name: bot.name,
        configuredModel,
        ...(activeSessionModel ? { activeSessionModel } : {}),
      },
    ],
    fingerprint: `${bot.id}:${activeSessionModel}->${configuredModel}`,
  }
}

/**
 * 从协作群成员快照推导「活跃对话中途改模型」待生效提示。
 * 仅收集服务端标记 `modelMismatch === true` 的成员；无差异时返回 null 自动收起。
 */
export function deriveBotGroupModelSwitchNotice(
  group?: Pick<BotGroup, "id" | "members"> | null,
): ModelSwitchNotice | null {
  if (!group || !Array.isArray(group.members)) return null
  const mismatched = group.members
    .filter((m: BotGroupMember) => m.modelMismatch === true)
    .map((m) => {
      const configuredModel = resolveDisplayModel(
        m.configuredModel ?? m.model,
        m.configuredProvider ?? m.provider,
      )
      const activeSessionModel =
        normalizeLabel(m.activeSessionModel) || normalizeLabel(m.activeSessionProvider)
      return {
        botId: m.botId,
        name: m.name || m.handle || m.botId,
        configuredModel,
        ...(activeSessionModel ? { activeSessionModel } : {}),
      }
    })
  if (mismatched.length === 0) return null
  const fingerprint = mismatched
    .map((m) => `${m.botId}:${m.activeSessionModel ?? ""}->${m.configuredModel}`)
    .sort()
    .join("|")
  return {
    scope: "botgroup",
    members: mismatched,
    fingerprint,
  }
}

/** 构造顶部轻提示条主文案（1 句人话，零研发术语） */
export function formatModelSwitchBannerText(notice: ModelSwitchNotice): string {
  if (notice.scope === "taskbot") {
    const target = notice.members[0]
    return `模型已改为「${target?.configuredModel || "新模型"}」，当前对话仍沿用原模型，新开对话后生效`
  }
  if (notice.members.length === 1) {
    const target = notice.members[0]
    return `「${target.name}」已改用「${target.configuredModel}」，当前对话仍沿用原模型，新开对话后生效`
  }
  return `${notice.members.length} 位成员已切换模型，当前对话仍沿用原模型，新开对话后生效`
}

/** 构造二次确认弹窗正文（明确安抚历史消息会保留） */
export function formatModelSwitchConfirmDescription(notice: ModelSwitchNotice): string {
  if (notice.scope === "taskbot") {
    const target = notice.members[0]
    return `历史消息会保留，后续将使用「${target?.configuredModel || "新模型"}」继续对话。`
  }
  return "历史消息会保留，后续将开启新话题并启用新模型。"
}

/** 构造模型保存成功 Toast 标题 */
export function formatModelSavedToastTitle(options: {
  scope: "taskbot" | "botgroup"
  memberName?: string
  pendingNewSession: boolean
  defaultTitle: string
}): string {
  if (!options.pendingNewSession) return options.defaultTitle
  if (options.scope === "botgroup" && options.memberName?.trim()) {
    return `已更新「${options.memberName.trim()}」模型，新开对话后生效`
  }
  return "模型已保存，新开对话后生效"
}
