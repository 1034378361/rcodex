import * as React from "react"
import { Inbox as Tray } from "lucide-react"
import { useI18n } from "@/lib/i18n"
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
}: {
  compact?: boolean
  icon?: boolean
}) {
  const { count, running, show, open } = React.useContext(Context),
    { t } = useI18n()
  return (
    <button
      type="button"
      title={t("待我处理") + " · Alt+I"}
      aria-expanded={open}
      onClick={show}
      className={
        "relative flex shrink-0 items-center justify-center gap-2 px-2 text-sm font-medium tabular-nums hover:bg-muted " +
        (compact
          ? "min-h-11 rounded-full text-xs bg-muted/60"
          : "mx-1 min-h-10 rounded-xl ") +
        (open ? " bg-card" : "")
      }
    >
      <Tray className="size-4" />
      {!icon && (
        <span className="group-data-[collapsible=icon]:hidden">
          {t(compact ? "待处理" : "待我处理")}
        </span>
      )}
      {count > 0 && (
        <span
          className={
            "rounded-full bg-warning-soft px-1.5 text-xs text-warning-foreground group-data-[collapsible=icon]:absolute group-data-[collapsible=icon]:top-0 group-data-[collapsible=icon]:right-0 " +
            (icon ? "absolute top-0 -right-1" : "")
          }
        >
          {count > 99 ? "99+" : count}
        </span>
      )}
      {!compact && !icon && (
        <small className="ml-auto text-muted-foreground group-data-[collapsible=icon]:hidden">
          <span className="text-success">●</span> {t("运行中")} {running}
        </small>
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
