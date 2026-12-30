import type { TaskBot } from "./gateway-api"

export type BotPin = Pick<TaskBot, "pinned" | "pinnedAt">

export function isBotPinned(bot: BotPin) {
  return bot.pinned === true || Boolean(bot.pinnedAt?.trim())
}

const timestamp = (value?: string) => Math.max(0, Date.parse(value ?? "") || 0)

export function resolveTaskBotPrivateChatAt(bot: Pick<TaskBot, "lastMessageAt">) {
  return timestamp(bot.lastMessageAt) ? bot.lastMessageAt : undefined
}

// 标签写入也会刷新 updatedAt，只有缺失动作与创建记录的旧数据才用它兜底。
export function taskBotActivityMs(bot: TaskBot) {
  return Math.max(
    timestamp(bot.lastMessageAt),
    timestamp(bot.lastActiveAt || bot.activitySummary?.lastActiveAt),
    timestamp(bot.heartbeatState?.lastRunAt),
  ) || (timestamp(bot.createdAt) ? 0 : timestamp(bot.updatedAt))
}

export function sortPinnedBots(bots: TaskBot[], optimistic: ReadonlyMap<string, BotPin>) {
  // 预先解析时间，避免在比较器内反复解析 ISO 日期。
  return bots.map(original => {
    const bot = optimistic.has(original.id) ? { ...original, ...optimistic.get(original.id) } : original
    return {
      bot, pinned: Number(isBotPinned(bot)), activity: taskBotActivityMs(bot),
      pinTime: timestamp(bot.pinnedAt), created: timestamp(bot.createdAt),
    }
  }).sort((a, b) =>
    b.pinned - a.pinned || b.activity - a.activity || b.pinTime - a.pinTime || b.created - a.created
  ).map(entry => entry.bot)
}

// 在排序和筛选之后拆分，平铺与分组共用同一置顶区。
export function splitSidebarBots(bots: TaskBot[]) {
  const firstRegular = bots.findIndex(bot => !isBotPinned(bot))
  const boundary = firstRegular < 0 ? bots.length : firstRegular
  return {
    pinnedBots: bots.slice(0, boundary),
    regularBots: bots.slice(boundary),
  }
}
