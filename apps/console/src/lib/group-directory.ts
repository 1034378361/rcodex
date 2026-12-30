import type { BotGroup } from "./gateway-api"

// 目录只查已加载的摘要和成员，不额外拉取消息历史。
export function matchesGroup(group: BotGroup, term: string, preview?: string) {
  const hit = (value?: string) => value?.toLowerCase().includes(term)
  return !term || hit(group.name) || hit(group.description) || hit(preview) ||
    hit(group.stats?.lastMessagePreview) || hit(group.stats?.pendingAskQuestion) ||
    hit(group.stats?.activeWorkerSummary) ||
    group.members?.some(member => hit(member.name) || hit(member.handle))
}

export function pendingCount(group: BotGroup, live?: number) {
  const stats = group.stats
  return live ?? stats?.pendingAskCount ?? stats?.pendingAsks?.length ?? (stats?.pendingAsk ? 1 : 0)
}
