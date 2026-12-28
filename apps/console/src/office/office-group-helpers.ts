/**
 * 办公协作群纯函数辅助模块（无 React / 路径别名依赖，可直接被 Node 单测导入）。
 */

export type OfficeBadgeKind = "finance" | "slides" | "legal" | "visual" | "briefing"

export interface OfficeMentionCandidateAvatar {
  mascot?: string
  palette?: string
  accessory?: string
  mediaKind?: "image" | "video" | null
  mediaUrl?: string | null
  posterUrl?: string | null
}

export interface OfficeMentionCandidate {
  id: string
  handle: string
  name: string
  role: string
  badge: OfficeBadgeKind
  avatar?: OfficeMentionCandidateAvatar | null
  isAll?: boolean
}

export function inferExpertBadge(roleText?: string): OfficeBadgeKind {
  const s = String(roleText ?? "")
  if (/财|表|税|报销|库存|经营|分析|毛利/.test(s)) return "finance"
  if (/合|法|招聘|风控|协议|条款/.test(s)) return "legal"
  if (/图|视|宣|海报|电商|小红书|视觉/.test(s)) return "visual"
  if (/简报|纪要|早报|秘书|行政/.test(s)) return "briefing"
  return "slides"
}

/** 剥离可能夹带的绝对路径 / Git / 分支 / worktree 术语，保证办公视角干净人话 */
export function sanitizeOfficeGroupCopy(raw?: string): string {
  return String(raw ?? "")
    .replace(/[A-Za-z]:\\(?:[^\s\\]+\\)+[^\s\\]*/g, "")
    .replace(/(?:\/[a-zA-Z0-9._-]+){3,}/g, "")
    .replace(/\b(?:git|worktree|branch|commit|push|pull|ssh)\b/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim()
}

export function extractActiveMentionQuery(
  text: string,
  cursorPos: number
): { start: number; query: string } | null {
  const safePos = Math.max(0, Math.min(text.length, cursorPos))
  const before = text.slice(0, safePos)
  const atIdx = before.lastIndexOf("@")
  if (atIdx < 0) return null
  if (atIdx > 0 && /[A-Za-z0-9_]/.test(before[atIdx - 1] ?? "")) return null
  const query = before.slice(atIdx + 1)
  if (/[\s\n]/.test(query)) return null
  return { start: atIdx, query }
}

/** 将群成员英文角色代号转成中文职称，优先展示员工真实中文职责描述。 */
export function formatOfficeExpertRoleLabel(role?: string, description?: string): string {
  const cleanDesc = sanitizeOfficeGroupCopy(description)
  const cleanRole = sanitizeOfficeGroupCopy(role)
  const roleMap: Record<string, string> = {
    lead: "负责人",
    specialist: "领域专家",
    dev: "研发专家",
    qa: "质检专家",
    ops: "运维专家",
    member: "协作成员",
    coordinator: "总控协调",
  }
  const lower = cleanRole.toLowerCase()
  if (lower && roleMap[lower]) {
    return cleanDesc || roleMap[lower]!
  }
  return cleanRole || cleanDesc || "办公专家"
}

export function filterMentionCandidates(
  members: Array<{
    botId?: string
    id?: string
    handle?: string
    name: string
    role?: string
    description?: string
    avatar?: OfficeMentionCandidateAvatar | null
  }>,
  query: string
): OfficeMentionCandidate[] {
  const q = query.trim().toLowerCase()
  const allOption: OfficeMentionCandidate = {
    id: "__all__",
    handle: "全部专家",
    name: "全部专家",
    role: "同时通知本群所有成员",
    badge: "briefing",
    isAll: true,
  }
  const normalized: OfficeMentionCandidate[] = members.map((m, idx) => ({
    id: m.botId || m.id || `member-${idx}`,
    handle: (m.handle || m.name).replace(/^@+/, ""),
    name: m.name,
    role: formatOfficeExpertRoleLabel(m.role, m.description),
    badge: inferExpertBadge(`${m.name} ${m.role ?? ""} ${m.description ?? ""}`),
    avatar: m.avatar ?? null,
  }))
  const full = normalized.length > 0 ? [allOption, ...normalized] : []
  if (!q) return full
  return full.filter(
    (c) =>
      c.name.toLowerCase().includes(q) ||
      c.handle.toLowerCase().includes(q) ||
      c.role.toLowerCase().includes(q)
  )
}

export function insertMentionToken(
  text: string,
  cursorPos: number,
  handle: string
): { nextText: string; nextCursor: number } {
  const active = extractActiveMentionQuery(text, cursorPos)
  const cleanHandle = handle.replace(/^@+/, "").trim()
  const token = `@${cleanHandle} `
  if (!active) {
    const safePos = Math.max(0, Math.min(text.length, cursorPos))
    const prefix = text.slice(0, safePos)
    const suffix = text.slice(safePos)
    const spacer = prefix.length > 0 && !/\s$/.test(prefix) ? " " : ""
    const nextText = `${prefix}${spacer}${token}${suffix}`
    return { nextText, nextCursor: prefix.length + spacer.length + token.length }
  }
  const nextText = `${text.slice(0, active.start)}${token}${text.slice(cursorPos)}`
  return { nextText, nextCursor: active.start + token.length }
}

export interface OfficeGroupMemberPayload {
  botId: string
  isLead: boolean
  handle?: string
  focus?: string
}

/**
 * 构造符合后端 BotGroup 契约的办公群成员载荷：
 * - 不传已退役的 legacy role（避免中文描述或 "member" 触发 botgroup_invalid_role）；
 * - 严格保证有且仅有 1 名群负责人（优先保留 preferredLeadBotId，否则取首位成员）。
 */
export function buildOfficeGroupMemberPayloads(
  memberBotIds: readonly string[],
  bots: ReadonlyArray<{ id: string; name: string; description?: string }>,
  preferredLeadBotId?: string
): OfficeGroupMemberPayload[] {
  const uniqueIds = Array.from(
    new Set(memberBotIds.map((id) => id.trim()).filter(Boolean))
  )
  if (uniqueIds.length === 0) return []
  const byId = new Map(bots.map((b) => [b.id, b]))
  const leadId =
    preferredLeadBotId && uniqueIds.includes(preferredLeadBotId)
      ? preferredLeadBotId
      : uniqueIds[0]!
  return uniqueIds.map((botId) => {
    const bot = byId.get(botId)
    const focus = sanitizeOfficeGroupCopy(bot?.description).slice(0, 300)
    return {
      botId,
      isLead: botId === leadId,
      ...(bot?.name ? { handle: bot.name } : {}),
      ...(focus ? { focus } : {}),
    }
  })
}
