import { ListChecksIcon, CheckIcon, XIcon } from "lucide-react"
import { Spinner } from "@/components/ui/spinner"
import { cn } from "@/lib/utils"

/**
 * 办公模式底栏「先出方案」轻双态切换胶囊（默认关闭，不占用主按钮炭墨黑底）。
 */
export function OfficePlanModeToggle({
  active,
  onToggle,
  disabled = false,
  className,
}: {
  active: boolean
  onToggle: () => void
  disabled?: boolean
  className?: string
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      disabled={disabled}
      onClick={onToggle}
      className={cn(
        "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full text-xs transition-colors disabled:opacity-45 max-sm:min-h-[44px]",
        active
          ? "bg-[var(--office-vermilion-soft)] px-3 font-semibold text-[var(--office-vermilion)] hover:bg-[var(--office-vermilion-soft)]/85"
          : "px-2.5 font-medium text-[var(--office-fg-secondary)] hover:bg-[var(--office-hover)] hover:text-[var(--office-fg)]",
        className
      )}
    >
      <ListChecksIcon className="size-3.5 shrink-0" />
      <span>先出计划</span>
    </button>
  )
}

/**
 * 点击「修改方案」后挂载于输入区顶部的轻状态条。
 */
export function OfficePlanRevisingBanner({
  visible,
  onDismiss,
  className,
}: {
  visible: boolean
  onDismiss: () => void
  className?: string
}) {
  if (!visible) return null
  return (
    <div
      className={cn(
        "mb-2 flex items-center justify-between gap-2 rounded-xl bg-[var(--office-vermilion-tint)] px-3 py-1.5 text-xs text-[var(--office-vermilion)]",
        className
      )}
    >
      <span className="inline-flex min-w-0 items-center gap-1.5 font-medium">
        <ListChecksIcon className="size-3.5 shrink-0" />
        <span className="truncate">正在修改上方计划</span>
      </span>
      <button
        type="button"
        aria-label="退出计划修改"
        onClick={onDismiss}
        className="inline-flex size-6 shrink-0 items-center justify-center rounded-md hover:bg-[var(--office-vermilion-soft)] max-sm:min-h-[44px] max-sm:min-w-[44px]"
      >
        <XIcon className="size-3.5" />
      </button>
    </div>
  )
}

/**
 * 方案消息气泡底部内嵌确认栏（仅在方案轮正常完成且有非空正文时显现）。
 */
export function OfficePlanConfirmBar({
  confirmed,
  confirming = false,
  onConfirm,
  onRevise,
  className,
}: {
  confirmed: boolean
  confirming?: boolean
  onConfirm: () => void
  onRevise: () => void
  className?: string
}) {
  return (
    <div
      className={cn(
        "mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--office-hairline)] pt-2.5",
        className
      )}
    >
      {confirmed ? (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--success-foreground)]">
          <CheckIcon className="size-3.5 shrink-0 text-[var(--success)]" />
          <span>已确认并执行</span>
        </span>
      ) : (
        <>
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--office-fg-secondary)]">
            <ListChecksIcon className="size-3.5 shrink-0 text-[var(--office-vermilion)]" />
            <span>计划已就绪</span>
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={confirming}
              onClick={onRevise}
              className="inline-flex h-8 items-center rounded-full bg-[var(--office-card)] px-3.5 text-xs font-medium text-[var(--office-fg)] transition-colors hover:bg-[var(--office-hover)] disabled:opacity-50 max-sm:min-h-[44px]"
            >
              修改计划
            </button>
            <button
              type="button"
              disabled={confirming}
              onClick={onConfirm}
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--office-primary)] px-4 text-xs font-semibold text-[var(--office-primary-fg)] transition-opacity hover:opacity-90 disabled:opacity-50 max-sm:min-h-[44px]"
            >
              {confirming && <Spinner className="size-3" />}
              <span>{confirming ? "正在启动…" : "确认并执行"}</span>
            </button>
          </div>
        </>
      )}
    </div>
  )
}
