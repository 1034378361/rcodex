export type SubscriptionExpiryTone = "normal" | "expiring" | "expired"

export interface SubscriptionExpiryDisplay {
  tone: SubscriptionExpiryTone
  date: string
  label: string
  daysRemaining: number
}

function pad2(n: number): string {
  return String(n).padStart(2, "0")
}

function formatLocalDate(dt: Date): string {
  return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`
}

/**
 * 解析受管 Codex（ChatGPT）会员到期时间 ISO 字符串并生成本地日期与三态语义。
 * - 缺失、空串或非法时间返回 null（调用方必须彻底不渲染，绝不拿 resetsAt 伪装）。
 * - 仅按本地日历日差值计算剩余天数，避免跨时区造成“少/多一天”。
 */
export function formatSubscriptionExpiry(
  iso?: string | null,
  options?: {
    isEnglish?: boolean
    valueOnly?: boolean
    now?: Date
  },
): SubscriptionExpiryDisplay | null {
  const raw = typeof iso === "string" ? iso.trim() : ""
  if (!raw) return null
  const target = new Date(raw)
  if (Number.isNaN(target.getTime())) return null

  const now = options?.now ?? new Date()
  const targetDay = Date.UTC(target.getFullYear(), target.getMonth(), target.getDate())
  const nowDay = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
  const daysRemaining = Math.round((targetDay - nowDay) / 86_400_000)

  const date = formatLocalDate(target)
  const en = options?.isEnglish === true
  const valueOnly = options?.valueOnly === true

  if (daysRemaining < 0) {
    return {
      tone: "expired",
      date,
      daysRemaining,
      label: valueOnly
        ? en
          ? `Expired ${date}`
          : `已过期 ${date}`
        : en
          ? `Expired ${date}`
          : `会员已过期 ${date}`,
    }
  }

  if (daysRemaining === 0) {
    return {
      tone: "expiring",
      date,
      daysRemaining,
      label: en ? "Expires today" : "今日到期",
    }
  }

  if (daysRemaining <= 7) {
    return {
      tone: "expiring",
      date,
      daysRemaining,
      label: en
        ? `Expires ${date} · ${daysRemaining}d left`
        : `到期 ${date} · 剩 ${daysRemaining} 天`,
    }
  }

  return {
    tone: "normal",
    date,
    daysRemaining,
    label: valueOnly
      ? date
      : en
        ? `Expires ${date}`
        : `会员到期 ${date}`,
  }
}
