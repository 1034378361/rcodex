import { readResolvedAskSeqs, resolveBotGroupAskCardState } from "./botgroup-ask-user-decision.ts"
import type { BotGroupPendingAskItem } from "./gateway-api.ts"

export const BOTGROUP_LIST_COLLAPSED_STORAGE_KEY = "rcodexConsoleBotGroupListCollapsed"

export function resolveNextBotGroupIdAfterDelete(
  groups: readonly { id: string }[],
  deletedGroupId: string
): string {
  return groups.find((group) => group.id !== deletedGroupId)?.id ?? ""
}

export interface BotGroupRailBadge {
  kind: "attention" | "running" | "queued" | "idle"
  count: number
  label: string
}

export interface BotGroupAskUserSummary {
  count: number
  latestQuestion: string
}

interface BotGroupActivity {
  id: string
  stats?: { lastMessageAt?: string }
  updatedAt?: string
  createdAt?: string
}

function parseIsoTimestampMs(iso?: string): number {
  if (!iso) return 0
  const timestamp = Date.parse(iso)
  return Number.isFinite(timestamp) ? timestamp : 0
}

export function sortBotGroupsByActivity<Group extends BotGroupActivity>(
  groups: readonly Group[]
): Group[] {
  return groups
    .map((group) => ({
      group,
      activityMs: Math.max(
        parseIsoTimestampMs(group.stats?.lastMessageAt),
        parseIsoTimestampMs(group.updatedAt),
        parseIsoTimestampMs(group.createdAt)
      ),
    }))
    .sort(
      (left, right) => right.activityMs - left.activityMs || left.group.id.localeCompare(right.group.id)
    )
    .map(({ group }) => group)
}

/** 安全读取桌面端协作群列表窄轨折叠偏好，异常或 SSR 环境默认展开。 */
export function readBotGroupListCollapsed(
  storage?: Pick<Storage, "getItem"> | null
): boolean {
  try {
    const target =
      storage !== undefined
        ? storage
        : typeof window !== "undefined"
          ? window.localStorage
          : null
    return target?.getItem(BOTGROUP_LIST_COLLAPSED_STORAGE_KEY) === "true"
  } catch {
    return false
  }
}

/** 持久化桌面端协作群列表窄轨折叠偏好，忽略隐私模式存储受限异常。 */
export function writeBotGroupListCollapsed(
  collapsed: boolean,
  storage?: Pick<Storage, "setItem"> | null
): void {
  try {
    const target =
      storage !== undefined
        ? storage
        : typeof window !== "undefined"
          ? window.localStorage
          : null
    target?.setItem(BOTGROUP_LIST_COLLAPSED_STORAGE_KEY, collapsed ? "true" : "false")
  } catch {
    // 忽略隐私模式或配额导致的存储异常
  }
}

/** 计算桌面端实际是否渲染为窄轨：移动端保持全宽切换，无群空态临时展开不覆写偏好。 */
export function resolveEffectiveBotGroupRailCollapsed(params: {
  isMobile: boolean
  collapsedPreference: boolean
  loadingGroups: boolean
  groupCount: number
}): boolean {
  if (params.isMobile) return false
  const isEmpty = !params.loadingGroups && params.groupCount === 0
  if (isEmpty) return false
  return params.collapsedPreference
}

/**
 * 窄轨单群互斥角标优先级：
 * 1. 待拍板 / 待审批 / 待回答（ask_user、waitingApprovalCount 或 waitingInputCount > 0）→ 警示色计数（>9 显 9+）；
 * 2. 运行中（协作执行或定时任务运行）→ 主色脉动点；
 * 3. 排队中 → 静态灰点；4. 静默 → 无角标。
 */
export function resolveBotGroupRailBadge(params: {
  askUserCount?: number
  waitingApprovalCount?: number
  waitingInputCount?: number
  liveCount?: number
  runningCount?: number
  queuedCount?: number
  schedRunning?: boolean
}): BotGroupRailBadge {
  const askUserCount = Math.max(0, Math.floor(params.askUserCount ?? 0))
  const waitingApprovalCount = Math.max(0, Math.floor(params.waitingApprovalCount ?? 0))
  const waitingInputCount = Math.max(0, Math.floor(params.waitingInputCount ?? 0))
  const attentionCount = askUserCount + waitingApprovalCount + waitingInputCount
  if (attentionCount > 0) {
    return {
      kind: "attention",
      count: attentionCount,
      label: attentionCount > 9 ? "9+" : String(attentionCount),
    }
  }
  const queuedCount = Math.max(0, Math.floor(params.queuedCount ?? 0))
  const runningCount = params.runningCount ?? (params.queuedCount === undefined ? params.liveCount ?? 0 : 0)
  const kind = runningCount > 0 || params.schedRunning ? "running" : queuedCount > 0 ? "queued" : "idle"
  return { kind, count: kind === "queued" ? queuedCount : 0, label: kind === "queued" ? "排队中" : "" }
}

function isRenderableAskUserMessage(msg: {
  senderType?: string
  meta?: Record<string, unknown>
}): boolean {
  if (msg.senderType === "user" || msg.meta?.askUser !== true) return false
  const question =
    typeof msg.meta?.askUserQuestion === "string" ? msg.meta.askUserQuestion.trim() : ""
  const options = Array.isArray(msg.meta?.askUserOptions) ? msg.meta.askUserOptions : []
  return question.length > 0 || options.length > 0
}

function compactSingleLineAskQuestion(raw: string, maxLen = 120): string {
  const normalized = raw.replace(/\s+/g, " ").trim()
  if (!normalized) return ""
  if (normalized.length <= maxLen) return normalized
  return `${normalized.slice(0, maxLen - 1).trimEnd()}…`
}

/**
 * 从当前选中群消息中统计尚未结束（pending）的 ask_user 请求：
 * - 显式携带 askUserStatus 时只认显式状态（pending 保留、resolved/dismissed 剔除）；
 * - 历史老卡缺省 askUserStatus 时沿用 lastUserMessageSeq 与 resolvedAskSeqs 防复活规则。
 */
export function countPendingAskUserMessages(
  messages: ReadonlyArray<{
    seq: number
    id?: string
    senderType?: string
    content?: string
    meta?: Record<string, unknown>
  }>,
  lastUserMessageSeq: number
): BotGroupAskUserSummary {
  let count = 0
  let latestQuestion = ""
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i]
    if (!msg) continue
    if (!isRenderableAskUserMessage(msg)) continue
    const cardState = resolveBotGroupAskCardState({
      msg,
      messages,
      lastUserMessageSeq,
    })
    if (cardState.status !== "pending") continue
    const question =
      typeof msg.meta?.askUserQuestion === "string" ? msg.meta.askUserQuestion.trim() : ""
    count += 1
    if (!latestQuestion && question) {
      latestQuestion = question
    }
  }
  return { count, latestQuestion }
}

/**
 * 合并服务端 `stats.pendingAsks` 与当前已加载消息中的 `pending` 卡片，按 `seq` 升序去重：
 * - 本地已加载消息若判定为 `resolved` / `dismissed`，优先剔除陈旧统计项；
 * - 未在当前分页内的老待拍板条目保留来自服务端的条目，支持定位条直达。
 */
export function mergeBotGroupPendingAsks(params: {
  statsLatestSeq?: number
  statsPendingAsks?: ReadonlyArray<BotGroupPendingAskItem>
  messages: ReadonlyArray<{
    seq: number
    id?: string
    senderType?: string
    senderBotId?: string
    senderName?: string
    content?: string
    createdAt?: string
    meta?: Record<string, unknown>
  }>
  lastUserMessageSeq: number
}): BotGroupPendingAskItem[] {
  const bySeq = new Map<number, BotGroupPendingAskItem>()
  if (Array.isArray(params.statsPendingAsks)) {
    for (const item of params.statsPendingAsks) {
      if (!item || typeof item.seq !== "number" || !Number.isFinite(item.seq)) continue
      bySeq.set(item.seq, item)
    }
  }
  // 未截断的快照覆盖历史页，只有高于快照序号的新卡可以补入。
  const complete = Array.isArray(params.statsPendingAsks) && params.statsPendingAsks.length < 20
  const settled = new Set<number>()
  for (const reply of params.messages) {
    if (reply.senderType !== "user") continue
    for (const seq of readResolvedAskSeqs(reply.meta)) {
      if (seq >= reply.seq) continue
      settled.add(seq)
      bySeq.delete(seq)
    }
  }
  for (const msg of params.messages) {
    if (!msg || !isRenderableAskUserMessage(msg)) continue
    // 回执已一次性索引，显式 pending 卡无需逐条扫描消息。
    if (settled.has(msg.seq)) continue
    if (msg.meta?.askUserStatus !== "pending" && resolveBotGroupAskCardState({
      msg,
      messages: params.messages,
      lastUserMessageSeq: params.lastUserMessageSeq,
    }).status !== "pending") {
      bySeq.delete(msg.seq)
      continue
    }
    if (!bySeq.has(msg.seq)) {
      if (complete && (!params.statsLatestSeq || msg.seq <= params.statsLatestSeq)) continue
      const rawQuestion =
        typeof msg.meta?.askUserQuestion === "string" ? msg.meta.askUserQuestion.trim() : ""
      const rawOptions = Array.isArray(msg.meta?.askUserOptions)
        ? msg.meta.askUserOptions
            .map((entry) => String(entry ?? "").replace(/\s+/g, " ").trim())
            .filter(Boolean)
            .slice(0, 6)
        : undefined
      bySeq.set(msg.seq, {
        messageId: msg.id ?? "",
        seq: msg.seq,
        botId: msg.senderBotId ?? "",
        senderName: msg.senderName ?? "",
        question: compactSingleLineAskQuestion(rawQuestion),
        ...(rawOptions && rawOptions.length > 0 ? { options: rawOptions } : {}),
        createdAt: msg.createdAt ?? "",
      })
    }
  }
  return Array.from(bySeq.values()).sort((left, right) => left.seq - right.seq)
}

/** 拍板或忽略当前聚焦项后，自动顺延聚焦下一条未决卡（优先后续 seq，无则回绕首条）。 */
export function resolveNextFocusedPendingAskSeq(params: {
  items: ReadonlyArray<Pick<BotGroupPendingAskItem, "seq">>
  currentFocusedSeq: number | null
}): number | null {
  if (params.items.length === 0) return null
  const current = params.currentFocusedSeq
  if (current !== null && params.items.some((item) => item.seq === current)) {
    return current
  }
  if (current !== null) {
    const nextAfter = params.items.find((item) => item.seq > current)
    if (nextAfter) return nextAfter.seq
  }
  return params.items[0]?.seq ?? null
}

export function summarizeBotGroupPreview(content?: string): string {
  return String(content ?? "")
    .replace(/```[\s\S]*?```/g, " [代码] ")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/^[#>\-*+\s]+/gm, "")
    .replace(/[*_~]+/g, "")
    .replace(/\s+/g, " ")
    .trim()
}

export interface BotGroupLiveSummaryItem {
  botId?: string
  botName: string
  status?: string
  label?: string
  queuedCount?: number
  pendingInput?: { id?: string; status?: string; summary?: string }
}

export interface BotGroupMessagePreviewInput {
  seq?: number
  content?: string
  senderName?: string
  createdAt?: string
  attachments?: ReadonlyArray<{ originalName?: string }>
}

export interface BotGroupStatsSnapshot {
  messageCount?: number
  latestSeq?: number
  lastMessagePreview?: string
  lastMessageSenderName?: string
  lastMessageAt?: string
  activeWorkerCount?: number
  activeWorkerSummary?: string
  runningWorkerCount?: number
  queuedWorkerCount?: number
  pendingApprovalCount?: number
  pendingInputCount?: number
  pendingAsk?: boolean
  pendingAskCount?: number
  pendingAskQuestion?: string
  pendingAsks?: BotGroupPendingAskItem[]
}

/** 从消息正文或首份附件提炼列表副标题预览。 */
export function extractBotGroupMessagePreview(
  msg?: BotGroupMessagePreviewInput
): string {
  if (!msg) return ""
  const text = summarizeBotGroupPreview(msg.content)
  if (text) return text
  const firstAttachment = msg.attachments?.[0]?.originalName?.trim()
  return firstAttachment ? `[附件] ${firstAttachment}` : ""
}

/** 一次计算实时队列计数和副标题，选中群和切群缓存使用相同语义。 */
export function summarizeBotGroupLiveWorkers(
  activities: readonly BotGroupLiveSummaryItem[],
  members?: ReadonlyArray<{ botId: string; name: string }>
) {
  const running = activities.filter((item) => item.status !== "queued")
  const waiting = running.filter((item) => item.status === "waiting_approval")
  const waitingInput = running.filter(
    (item) => item.status === "waiting_input" || item.pendingInput?.status === "pending"
  )
  const queuedWorkerCount = activities.reduce(
    (total, item) => total + (item.status === "queued" ? 1 : 0) + (item.queuedCount ?? 0),
    0
  )
  const displayName = (item: BotGroupLiveSummaryItem) =>
    (item.botName === item.botId ? members?.find((member) => member.botId === item.botId)?.name : undefined) ||
    item.botName || "成员"
  const active = running.length > 0 ? running : activities
  const names = active.slice(0, 2).map(displayName).join("、")
  const suffix = queuedWorkerCount > 0 ? `（另有 ${queuedWorkerCount} 项排队）` : ""
  let activeWorkerSummary: string | undefined
  if (waiting.length > 0) {
    activeWorkerSummary = `待你审批：${displayName(waiting[0]!)} 请求执行敏感操作`
  } else if (waitingInput.length > 0) {
    const qSummary = waitingInput[0]!.pendingInput?.summary?.trim()
    activeWorkerSummary = qSummary
      ? `等待你回答：${qSummary}`
      : `等待你回答：${displayName(waitingInput[0]!)}`
  } else if (running.length === 1) {
    const label = running[0]!.label
    activeWorkerSummary = `${names}${label ? ` · ${label}` : " 正在处理…"}` + suffix
  } else if (running.length > 1) {
    activeWorkerSummary = `${names} 等 ${running.length} 位成员协作中…` + suffix
  } else if (active.length > 0) {
    activeWorkerSummary = active.length === 1
      ? `${names} · 排队等待执行…`
      : `${names} 等 ${active.length} 位排队中…`
  }
  return {
    activeWorkerCount: activities.length,
    activeWorkerSummary,
    pendingApprovalCount: waiting.length,
    pendingInputCount: waitingInput.length,
    runningWorkerCount: running.length,
    queuedWorkerCount,
  }
}

/**
 * 将当前激活群的实时流水与状态回写为群列表 `stats` 快照，
 * 避免切去其他群或收起恢复时回退为页面初载时的陈旧历史快照。
 */
export function buildActiveGroupStatsPatch(params: {
  liveActivities: ReadonlyArray<BotGroupLiveSummaryItem>
  activeLatestMsg?: BotGroupMessagePreviewInput
  askUserSummary: BotGroupAskUserSummary
  pendingAsks?: BotGroupPendingAskItem[]
  latestSeq?: number
  existingStats?: BotGroupStatsSnapshot
  members?: ReadonlyArray<{ botId: string; name: string }>
}): BotGroupStatsSnapshot {
  const existingLatestSeq = params.existingStats?.latestSeq ?? 0
  const msgSeq = params.activeLatestMsg?.seq ?? 0
  const nextLatestSeq = Math.max(existingLatestSeq, params.latestSeq ?? 0, msgSeq)
  const hasPendingAsks = Array.isArray(params.pendingAsks)
  const askCount = hasPendingAsks
    ? params.pendingAsks!.length
    : params.askUserSummary.count
  const latestAskQuestion = hasPendingAsks
    ? params.pendingAsks![params.pendingAsks!.length - 1]?.question?.trim() || ""
    : params.askUserSummary.latestQuestion

  const patch: BotGroupStatsSnapshot = {
    latestSeq: nextLatestSeq,
    ...summarizeBotGroupLiveWorkers(params.liveActivities, params.members),
    pendingAsk: askCount > 0,
    pendingAskCount: askCount,
    pendingAskQuestion: latestAskQuestion || undefined,
    ...(hasPendingAsks ? { pendingAsks: params.pendingAsks } : {}),
  }

  // 仅当本地消息不少于现有服务端序号时刷新最后发言快照，防止被半截旧缓存覆盖。
  if (params.activeLatestMsg && msgSeq >= existingLatestSeq) {
    const preview = extractBotGroupMessagePreview(params.activeLatestMsg)
    patch.lastMessagePreview = preview
    patch.lastMessageSenderName = params.activeLatestMsg.senderName || ""
    patch.lastMessageAt =
      params.activeLatestMsg.createdAt || params.existingStats?.lastMessageAt
  }

  return patch
}

const COMMON_GROUP_PREFIX_RE = /^(?:rcodex[-_\s]+|team[-_\s]+|group[-_\s]+)/i

/** 剥离公共前缀（如 rCodex-）并提取两字简称，供折叠态顶栏与快切浮窗使用。 */
export function extractBotGroupShortLabel(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) return "群"
  const stripped = trimmed.replace(COMMON_GROUP_PREFIX_RE, "").trim()
  const base = stripped || trimmed
  const chars = Array.from(base)
  return chars.slice(0, 2).join("") || "群"
}

/** 基于群 ID 计算稳定的低饱和色板索引（0..5）。 */
export function getBotGroupBadgeToneIndex(groupId: string): number {
  let hash = 2166136261
  for (let i = 0; i < groupId.length; i += 1) {
    hash ^= groupId.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return Math.abs(hash) % 6
}

export interface BotGroupSwitcherEntry<Group> {
  group: Group
  shortLabel: string
  toneIndex: number
  kind: BotGroupRailBadge["kind"]
  attentionCount: number
  busyCount: number
  subtitle: string
  lastAt?: string
}

export interface BotGroupSwitcherPartition<Group> {
  attention: BotGroupSwitcherEntry<Group>[]
  running: BotGroupSwitcherEntry<Group>[]
  others: BotGroupSwitcherEntry<Group>[]
  ordered: BotGroupSwitcherEntry<Group>[]
  otherAttentionCount: number
  otherHasRunning: boolean
}

/** 顶栏快切浮窗筛选与三段优先级分组（待我处理 → 执勤中 → 全部协作群）。 */
export function partitionBotGroupsForSwitcher<
  Group extends {
    id: string
    name: string
    description?: string
    members?: ReadonlyArray<{ name?: string; handle?: string }>
    scheduleSummary?: { runningCount?: number }
    stats?: {
      pendingAsk?: boolean
      pendingAskCount?: number
      pendingAskQuestion?: string
      pendingApprovalCount?: number
      pendingInputCount?: number
      activeWorkerCount?: number
      runningWorkerCount?: number
      queuedWorkerCount?: number
      activeWorkerSummary?: string
      lastMessageSenderName?: string
      lastMessagePreview?: string
      lastMessageAt?: string
    }
  },
>(params: {
  groups: readonly Group[]
  query: string
  selectedGroupId: string | null
  activePendingAskCount?: number
  activeAskQuestion?: string
  activeHasLive?: boolean
  activeRunningCount?: number
  activeWaitingCount?: number
  activeWaitingInputCount?: number
  activeQueuedCount?: number
  activeLiveSummary?: string
  activeLatestPreview?: string
  activeLatestSenderName?: string
  activeLatestAt?: string
}): BotGroupSwitcherPartition<Group> {
  const q = params.query.trim().toLowerCase()
  const attention: BotGroupSwitcherEntry<Group>[] = []
  const running: BotGroupSwitcherEntry<Group>[] = []
  const others: BotGroupSwitcherEntry<Group>[] = []
  let otherAttentionCount = 0
  let otherHasRunning = false

  for (const group of params.groups) {
    const isActive = Boolean(params.selectedGroupId && group.id === params.selectedGroupId)
    const useLive = isActive && Boolean(params.activeHasLive)
    const stats = group.stats
    const rawAsk =
      useLive && params.activePendingAskCount !== undefined
        ? params.activePendingAskCount
        : typeof stats?.pendingAskCount === "number"
          ? Math.max(0, stats.pendingAskCount)
          : stats?.pendingAsk
            ? 1
            : 0
    const waitingApproval = useLive
      ? Math.max(0, params.activeWaitingCount ?? 0)
      : Math.max(0, stats?.pendingApprovalCount ?? 0)
    const waitingInput = useLive
      ? Math.max(0, params.activeWaitingInputCount ?? 0)
      : Math.max(0, stats?.pendingInputCount ?? 0)
    const runningCount = useLive
      ? Math.max(0, params.activeRunningCount ?? 0)
      : Math.max(0, stats?.runningWorkerCount ?? stats?.activeWorkerCount ?? 0)
    const queuedCount = useLive
      ? Math.max(0, params.activeQueuedCount ?? 0)
      : Math.max(0, stats?.queuedWorkerCount ?? 0)
    const schedRunning = (group.scheduleSummary?.runningCount ?? 0) > 0
    const badge = resolveBotGroupRailBadge({
      askUserCount: rawAsk,
      waitingApprovalCount: waitingApproval,
      waitingInputCount: waitingInput,
      runningCount,
      queuedCount,
      schedRunning,
    })

    if (!isActive) {
      if (badge.kind === "attention") {
        otherAttentionCount += badge.count
      } else if (badge.kind === "running") {
        otherHasRunning = true
      }
    }

    const shortLabel = extractBotGroupShortLabel(group.name)
    const askQuestion =
      (useLive ? params.activeAskQuestion : undefined) || stats?.pendingAskQuestion || ""
    const preview =
      (useLive ? params.activeLatestPreview : undefined) || stats?.lastMessagePreview || ""
    const sender =
      (useLive ? params.activeLatestSenderName : undefined) || stats?.lastMessageSenderName || ""
    const liveSummary =
      (useLive ? params.activeLiveSummary : undefined) || stats?.activeWorkerSummary || ""
    const lastAt =
      (useLive ? params.activeLatestAt : undefined) || stats?.lastMessageAt

    if (q) {
      const haystacks = [
        group.name,
        shortLabel,
        group.description ?? "",
        askQuestion,
        preview,
        ...(group.members ?? []).flatMap((m) => [m.name ?? "", m.handle ?? ""]),
      ]
      if (!haystacks.some((h) => h.toLowerCase().includes(q))) {
        continue
      }
    }

    const subtitle =
      rawAsk > 0
        ? askQuestion
          ? `待拍板：${askQuestion}`
          : "待你拍板"
        : waitingApproval > 0
          ? `待审批（${waitingApproval} 项）`
          : waitingInput > 0
            ? `待回答（${waitingInput} 项）`
            : badge.kind === "running"
              ? liveSummary || (runningCount > 0 ? `${runningCount} 人执勤中` : "运行中")
              : badge.kind === "queued"
                ? liveSummary || "排队中"
                : preview
                  ? `${sender ? `${sender}：` : ""}${preview}`
                  : group.description?.trim() || `${group.members?.length ?? 0} 位成员待命`

    const entry: BotGroupSwitcherEntry<Group> = {
      group,
      shortLabel,
      toneIndex: getBotGroupBadgeToneIndex(group.id),
      kind: badge.kind,
      attentionCount: badge.kind === "attention" ? badge.count : 0,
      busyCount: badge.kind === "running" ? runningCount : 0,
      subtitle,
      lastAt,
    }

    if (badge.kind === "attention") {
      attention.push(entry)
    } else if (badge.kind === "running") {
      running.push(entry)
    } else {
      others.push(entry)
    }
  }

  return {
    attention,
    running,
    others,
    ordered: [...attention, ...running, ...others],
    otherAttentionCount,
    otherHasRunning,
  }
}
