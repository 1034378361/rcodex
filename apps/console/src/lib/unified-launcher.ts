import { resolveGroupMemberByToken } from "./botgroup-delegation.ts"
import { sortBotGroupsByActivity } from "./botgroup-list-rail.ts"
import {
  buildBotGroupMentionMatcher,
  findMentionMatchesInText,
  isAllMentionToken,
} from "./botgroup-mention-matcher.ts"
import type { BotGroup, TaskBot } from "./gateway-api.ts"
import type { RecentChatTarget } from "./pending-chat-quote.ts"

export type LauncherMode = "direct" | "taskbot" | "botgroup"

export interface LauncherSubmitGuard {
  tryEnter: () => boolean
  leave: () => void
  isLocked: () => boolean
}

/** 创建同步防重入提交锁，避免 React 异步 setState 提交前连按 Enter / 连点导致并发双发。 */
export function createSubmitGuard(): LauncherSubmitGuard {
  let locked = false
  return {
    tryEnter: () => {
      if (locked) return false
      locked = true
      return true
    },
    leave: () => {
      locked = false
    },
    isLocked: () => locked,
  }
}

/** 统一处理跨视图发送成功后的外壳草稿更新；从非起手台视图发送时严禁清空独立起手台草稿。 */
export function applySentTargetToLauncherDraft<
  T extends { prompt: string; files: File[]; selectedBotId: string; selectedGroupId: string },
>(
  prev: T,
  opts: {
    clearDraft: boolean
    targetKind: "taskbot" | "botgroup"
    targetId: string
  }
): T {
  if (!opts.clearDraft) return prev
  return {
    ...prev,
    prompt: "",
    files: [],
    ...(opts.targetKind === "taskbot"
      ? { selectedBotId: opts.targetId }
      : { selectedGroupId: opts.targetId }),
  }
}

export interface UnifiedLauncherPrefs {
  mode: LauncherMode
  lastBotId?: string
  lastGroupId?: string
  recentBotIds: string[]
  recentGroupIds: string[]
  recentWorkspaces: string[]
}

export const MAX_QUICK_TARGETS = 3
export const MAX_RECENT_ITEMS = 8

const PREFS_STORAGE_PREFIX = "rcodexConsoleLauncherPrefs"

const DEFAULT_PREFS: UnifiedLauncherPrefs = {
  mode: "direct",
  recentBotIds: [],
  recentGroupIds: [],
  recentWorkspaces: [],
}

function getPrefsStorageKey(): string {
  const origin =
    typeof window !== "undefined" ? String(window.location?.origin || "").trim() : ""
  return `${PREFS_STORAGE_PREFIX}:${origin && origin !== "null" ? origin : "default"}`
}

function normalizeIdList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of raw) {
    if (typeof item !== "string") continue
    const val = item.trim()
    if (!val || seen.has(val)) continue
    seen.add(val)
    out.push(val)
    if (out.length >= MAX_RECENT_ITEMS) break
  }
  return out
}

export function loadLauncherPrefs(): UnifiedLauncherPrefs {
  if (typeof window === "undefined") return { ...DEFAULT_PREFS }
  try {
    const raw = window.localStorage.getItem(getPrefsStorageKey())
    if (!raw) return { ...DEFAULT_PREFS }
    const parsed = JSON.parse(raw) as Record<string, unknown>
    const mode: LauncherMode =
      parsed.mode === "taskbot" || parsed.mode === "botgroup" ? parsed.mode : "direct"
    return {
      mode,
      lastBotId: typeof parsed.lastBotId === "string" ? parsed.lastBotId.trim() || undefined : undefined,
      lastGroupId:
        typeof parsed.lastGroupId === "string" ? parsed.lastGroupId.trim() || undefined : undefined,
      recentBotIds: normalizeIdList(parsed.recentBotIds),
      recentGroupIds: normalizeIdList(parsed.recentGroupIds),
      recentWorkspaces: normalizeIdList(parsed.recentWorkspaces),
    }
  } catch {
    return { ...DEFAULT_PREFS }
  }
}

export function saveLauncherPrefs(next: UnifiedLauncherPrefs): void {
  if (typeof window === "undefined") return
  try {
    window.localStorage.setItem(getPrefsStorageKey(), JSON.stringify(next))
  } catch {
    // 忽略浏览器隐私模式或配额限制
  }
}

export function pushRecentId(list: readonly string[], id: string, limit = MAX_RECENT_ITEMS): string[] {
  const clean = id.trim()
  if (!clean) return [...list]
  return [clean, ...list.filter((item) => item !== clean)].slice(0, limit)
}

export function resolveLauncherModeFallback(
  prefs: UnifiedLauncherPrefs,
  bots: readonly TaskBot[],
  groups: readonly BotGroup[]
): LauncherMode {
  if (prefs.mode === "taskbot") {
    const stillExists = prefs.lastBotId
      ? bots.some((b) => b.id === prefs.lastBotId && b.enabled !== false)
      : bots.some((b) => b.enabled !== false)
    return stillExists ? "taskbot" : "direct"
  }
  if (prefs.mode === "botgroup") {
    const stillExists = prefs.lastGroupId
      ? groups.some((g) => g.id === prefs.lastGroupId && g.enabled !== false)
      : groups.some((g) => g.enabled !== false)
    return stillExists ? "botgroup" : "direct"
  }
  return "direct"
}

export function isTaskBotBusy(bot: TaskBot): boolean {
  return Boolean(
    bot.heartbeatState?.running ||
      (bot.stats?.runningChatCount ?? 0) > 0 ||
      (bot.stats?.activeTasks ?? 0) > 0
  )
}

export function getTaskBotDisplayModel(bot: TaskBot): string {
  return (bot.activeSessionModel || bot.model || "").trim()
}

export function getBotGroupBusyCount(group: BotGroup): number {
  const active = group.stats?.activeWorkerCount ?? 0
  const runningQueued =
    (group.stats?.runningWorkerCount ?? 0) + (group.stats?.queuedWorkerCount ?? 0)
  return Math.max(active, runningQueued)
}

export function isBotGroupBusy(group: BotGroup): boolean {
  return getBotGroupBusyCount(group) > 0 || group.stats?.taskStatus === "running"
}

export function hasBotGroupPendingAsk(group: BotGroup): boolean {
  return Boolean(
    group.stats?.pendingAsk ||
      (group.stats?.pendingAskCount ?? 0) > 0 ||
      (group.stats?.pendingApprovalCount ?? 0) > 0
  )
}

function toTimestamp(value?: string): number {
  if (!value) return 0
  const ms = Date.parse(value)
  return Number.isFinite(ms) ? ms : 0
}

function recentRank(id: string, recentIds: readonly string[], recentChat: RecentChatTarget | null, kind: "taskbot" | "botgroup"): number {
  if (recentChat && recentChat.kind === kind && recentChat.id === id) return -1
  const idx = recentIds.indexOf(id)
  return idx >= 0 ? idx : Number.POSITIVE_INFINITY
}

/**
 * 智能体搜索与排序：最近使用 / 置顶优先 → 名称前缀/包含匹配 → 最近活跃倒序。
 */
export function rankLauncherTaskBots(
  bots: readonly TaskBot[],
  query: string,
  recentIds: readonly string[],
  recentChat: RecentChatTarget | null = null
): TaskBot[] {
  const q = query.trim().toLowerCase()
  const filtered = bots.filter((bot) => {
    if (bot.enabled === false) return false
    if (!q) return true
    const haystack = [
      bot.name,
      bot.id,
      bot.description || "",
      getTaskBotDisplayModel(bot),
      ...(bot.tags || []),
    ]
      .join(" ")
      .toLowerCase()
    return haystack.includes(q)
  })

  return filtered.sort((a, b) => {
    const ra = recentRank(a.id, recentIds, recentChat, "taskbot")
    const rb = recentRank(b.id, recentIds, recentChat, "taskbot")
    if (ra !== rb) return ra - rb

    const pa = a.pinned ? 1 : 0
    const pb = b.pinned ? 1 : 0
    if (pa !== pb) return pb - pa

    if (q) {
      const aPrefix = a.name.toLowerCase().startsWith(q) ? 1 : 0
      const bPrefix = b.name.toLowerCase().startsWith(q) ? 1 : 0
      if (aPrefix !== bPrefix) return bPrefix - aPrefix
    }

    const ta = Math.max(toTimestamp(a.lastActiveAt), toTimestamp(a.lastMessageAt), toTimestamp(a.updatedAt))
    const tb = Math.max(toTimestamp(b.lastActiveAt), toTimestamp(b.lastMessageAt), toTimestamp(b.updatedAt))
    if (ta !== tb) return tb - ta
    return a.name.localeCompare(b.name)
  })
}

/**
 * 协作群搜索与排序：最近使用优先 → 复用 sortBotGroupsByActivity（活跃/待拍板/最近消息倒序）。
 */
export function rankLauncherBotGroups(
  groups: readonly BotGroup[],
  query: string,
  recentIds: readonly string[],
  recentChat: RecentChatTarget | null = null
): BotGroup[] {
  const q = query.trim().toLowerCase()
  const activitySorted = sortBotGroupsByActivity(groups.filter((g) => g.enabled !== false))
  const filtered = activitySorted.filter((group) => {
    if (!q) return true
    const memberText = (group.members || [])
      .map((m) => `${m.name || ""} ${m.handle || ""} ${m.focus || ""}`)
      .join(" ")
    const haystack = `${group.name} ${group.id} ${group.description || ""} ${memberText}`.toLowerCase()
    return haystack.includes(q)
  })

  return filtered.sort((a, b) => {
    const ra = recentRank(a.id, recentIds, recentChat, "botgroup")
    const rb = recentRank(b.id, recentIds, recentChat, "botgroup")
    if (ra !== rb) return ra - rb

    if (q) {
      const aPrefix = a.name.toLowerCase().startsWith(q) ? 1 : 0
      const bPrefix = b.name.toLowerCase().startsWith(q) ? 1 : 0
      if (aPrefix !== bPrefix) return bPrefix - aPrefix
    }
    return 0
  })
}

/** 提取正文中合法 `@成员` 对应的 handle / botId 数组（供 sendBotGroupMessage 使用）。 */
export function extractBotGroupMentionHandles(text: string, group?: BotGroup | null): string[] {
  if (!group || !text.includes("@")) return []
  const members = group.members || []
  const matcher = buildBotGroupMentionMatcher(members)
  const matches = findMentionMatchesInText(text, matcher)
  const handles = new Set<string>()
  for (const m of matches) {
    if (isAllMentionToken(m.token)) {
      handles.add("all")
      continue
    }
    const resolved = resolveGroupMemberByToken(m.token, members)
    if (resolved && resolved.available !== false) {
      handles.add(resolved.handle?.trim() || resolved.botId)
    }
  }
  return Array.from(handles)
}
