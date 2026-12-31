import { ArrowLeftRightIcon, Clock3Icon } from "lucide-react"
import { cn } from "@/lib/utils"

/** 对话时间线内轻量无阻断系统提示条（用于账号自动切号与冷却提示）。 */
export function SessionSystemNoticeBar({
  message,
  tone = "info",
  compact = false,
}: {
  message: string
  tone?: "info" | "warning"
  compact?: boolean
}) {
  const isWarning = tone === "warning"
  const Icon = isWarning ? Clock3Icon : ArrowLeftRightIcon

  return (
    <div
      role="status"
      data-i18n-ignore="true"
      className={cn(
        "flex items-center gap-2 rounded-[var(--radius-md)] px-2.5 py-1.5",
        compact ? "text-[11px]" : "text-xs",
        isWarning
          ? "bg-[var(--warning-soft)] text-[var(--warning-foreground)]"
          : "bg-[var(--surface-well)] text-muted-foreground"
      )}
    >
      <Icon className="size-3.5 shrink-0 opacity-80" />
      <span className="min-w-0 leading-relaxed">{message}</span>
    </div>
  )
}
