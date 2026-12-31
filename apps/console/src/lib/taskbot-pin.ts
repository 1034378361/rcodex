import type { TaskBot } from "./gateway-api"

export type BotPin = Pick<TaskBot, "pinned" | "pinnedAt">

export function isBotPinned(bot: BotPin) {
  return bot.pinned === true || Boolean(bot.pinnedAt?.trim())
}

const timestamp = (value?: string) => Math.max(0, Date.parse(value ?? "") || 0)

export type TaskBotDisplayActivitySource =
  | "chat"
  | "group"
  | "task"
  | "heartbeat"
  | "activity"
  | "updated"

export interface TaskBotDisplayActivity {
  at: string
  ms: number
  source: TaskBotDisplayActivitySource
}

export function resolveTaskBotPrivateChatAt(bot: Pick<TaskBot, "lastMessageAt">) {
  return timestamp(bot.lastMessageAt) ? bot.lastMessageAt : undefined
}

/** 侧栏展示与排序共用的最近活跃时间解析；仅统计私聊、任务与巡检，协作群活动不刷新列表时间与排序。 */
export function resolveTaskBotDisplayActivity(bot: TaskBot): TaskBotDisplayActivity | undefined {
  const summary = bot.activitySummary
  const summaryDirectAt = summary?.lastDirectActiveAt
    ? summary.lastDirectActiveAt
    : summary?.lastSource && summary.lastSource !== "group"
      ? summary.lastActiveAt
      : undefined
  const directActiveAt = summary?.lastDirectActiveAt
    ? summary.lastDirectActiveAt
    : summary?.lastSource === "group"
      ? undefined
      : (bot.lastActiveAt || summaryDirectAt)
  const directActiveSource: TaskBotDisplayActivitySource =
    summary?.lastDirectSource
    ?? (summary?.lastSource && summary.lastSource !== "group" ? summary.lastSource : "activity")
  const candidates: Array<{ at?: string; ms: number; source: TaskBotDisplayActivitySource }> = [
    { at: bot.lastMessageAt, ms: timestamp(bot.lastMessageAt), source: "chat" },
    {
      at: directActiveAt,
      ms: timestamp(directActiveAt),
      source: directActiveSource,
    },
    {
      at: bot.heartbeatState?.lastRunAt,
      ms: timestamp(bot.heartbeatState?.lastRunAt),
      source: "heartbeat",
    },
  ]
  let best: TaskBotDisplayActivity | undefined
  for (const item of candidates) {
    if (item.ms > 0 && item.at && (!best || item.ms > best.ms)) {
      best = { at: item.at, ms: item.ms, source: item.source }
    }
  }
  if (best) return best
  if (!timestamp(bot.createdAt)) {
    const updatedMs = timestamp(bot.updatedAt)
    if (updatedMs > 0 && bot.updatedAt) {
      return { at: bot.updatedAt, ms: updatedMs, source: "updated" }
    }
  }
  return undefined
}

export function formatTaskBotActivitySourceLabel(
  source: TaskBotDisplayActivitySource,
  isEnglish: boolean,
) {
  switch (source) {
    case "chat":
      return isEnglish ? "Last chat: " : "上次私聊："
    case "group":
      return isEnglish ? "Last group activity: " : "最近群协作："
    case "task":
      return isEnglish ? "Last task: " : "最近任务："
    case "heartbeat":
      return isEnglish ? "Last patrol: " : "最近巡检："
    case "updated":
      return isEnglish ? "Last updated: " : "最近更新："
    default:
      return isEnglish ? "Last active: " : "最近活跃："
  }
}

export function taskBotActivityMs(bot: TaskBot) {
  return resolveTaskBotDisplayActivity(bot)?.ms ?? 0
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
