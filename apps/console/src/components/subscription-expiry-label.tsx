import { formatSubscriptionExpiry } from "@/lib/subscription-expiry"
import { cn } from "@/lib/utils"

/**
 * 严格对齐亮暗双主题极简三态视觉规范的 GPT 会员到期时间渲染组件：
 * - 常规（>7天）：无框柔字 text-muted-foreground font-normal tabular-nums
 * - 临期（≤7天含今日）：bg-warning-soft text-warning-foreground font-medium rounded-md px-1.5 py-0.5
 * - 已过期：bg-destructive-soft text-destructive-foreground font-semibold rounded-md px-1.5 py-0.5
 * 缺失/非法/API Key/AGY 时返回 null，彻底不渲染不占位。
 */
export function SubscriptionExpiryLabel({
  iso,
  isEnglish = false,
  valueOnly = false,
  className,
}: {
  iso?: string | null
  isEnglish?: boolean
  valueOnly?: boolean
  className?: string
}) {
  const display = formatSubscriptionExpiry(iso, { isEnglish, valueOnly })
  if (!display) return null

  if (display.tone === "normal") {
    return (
      <span
        data-testid="subscription-expiry-normal"
        className={cn("font-normal text-muted-foreground tabular-nums", className)}
      >
        {display.label}
      </span>
    )
  }

  return (
    <span
      data-testid={
        display.tone === "expired"
          ? "subscription-expiry-expired"
          : "subscription-expiry-expiring"
      }
      className={cn(
        "shrink-0 rounded-md px-1.5 py-0.5 tabular-nums",
        display.tone === "expired"
          ? "bg-destructive-soft font-semibold text-destructive-foreground"
          : "bg-warning-soft font-medium text-warning-foreground",
        className,
      )}
    >
      {display.label}
    </span>
  )
}
