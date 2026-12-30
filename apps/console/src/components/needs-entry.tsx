import * as React from "react"
import { useI18n } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import { AnimatedBellIcon, NumberFlowMetric } from "@/components/ui/motion"
import type { Need } from "@/lib/needs-input"
export const Context = React.createContext({
  count: 0,
  running: 0,
  open: false,
  show: () => {},
})
export function useNeedsInbox() {
  return React.useContext(Context).show
}
export function NeedsEntry({
  compact = false,
  icon = false,
  flush = false,
}: {
  compact?: boolean
  icon?: boolean
  flush?: boolean
}) {
  const { count, running, show, open } = React.useContext(Context),
    { t } = useI18n()
  const label = t(compact ? "待处理" : "待我处理")
  const description = [label, count > 0 && count, t("运行中") + " " + running, "Alt+I"]
    .filter(Boolean)
    .join(" · ")
  return (
    <button
      type="button"
      title={description}
      aria-label={description}
      aria-expanded={open}
      onClick={show}
      className={cn(
        "relative flex min-w-0 shrink-0 items-center justify-center gap-2 px-2 font-medium whitespace-nowrap hover:bg-muted",
        compact
          ? "min-h-11 max-w-full rounded-full bg-muted/60 text-xs"
          : "min-h-10 rounded-[var(--rc-radius-shell-item)] text-sm",
        !compact && !flush && !icon && "mx-2.5 group-data-[collapsible=icon]:mx-auto",
        icon ? "w-10" : "group-data-[collapsible=icon]:w-10",
        count > 0 && (icon ? "pt-4" : "group-data-[collapsible=icon]:pt-4"),
        open && "bg-card"
      )}
    >
      <AnimatedBellIcon animateKey={count} className="size-4 shrink-0" />
      {!icon && (
        <span className="min-w-0 flex-1 truncate text-left whitespace-nowrap group-data-[collapsible=icon]:hidden">
          {label}
        </span>
      )}
      {count > 0 && (
        <span
          className={cn(
            "ml-auto shrink-0 rounded-full bg-warning-soft px-1.5 text-xs whitespace-nowrap text-warning-foreground tabular-nums",
            icon
              ? "absolute top-0 right-0"
              : "group-data-[collapsible=icon]:absolute group-data-[collapsible=icon]:top-0 group-data-[collapsible=icon]:right-0"
          )}
        >
          <NumberFlowMetric value={count > 99 ? "99+" : count} />
        </span>
      )}
    </button>
  )
}
export function Age({ item }: { item: Need }) {
  const [now, set] = React.useState(Date.now)
  React.useEffect(() => {
    const timer = setInterval(
      () => set(Date.now()),
      item.expiresAt ? 1000 : 30000
    )
    return () => clearInterval(timer)
  }, [item.expiresAt])
  const seconds = Math.max(
    0,
    Math.floor(
      (item.expiresAt
        ? Date.parse(item.expiresAt) - now
        : now - Date.parse(item.createdAt)) / 1000
    )
  )
  return (
    <span className="ml-auto shrink-0 tabular-nums">
      {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
    </span>
  )
}

export function officeJump(
  item: Need,
  group: (id: string) => void,
  bot: (id: string) => void,
  approval: () => void,
  dev: () => void
) {
  if (item.riskLevel === "L3") approval()
  else if (item.target.groupId) group(item.target.groupId)
  else if (item.target.botId) bot(item.target.botId)
  else {
    dev()
    return false
  }
  return true
}
