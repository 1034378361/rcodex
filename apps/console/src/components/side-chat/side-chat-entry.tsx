import { MessageCircleDashedIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { useI18n } from "@/lib/i18n"
import { cn } from "@/lib/utils"

export interface SideChatTriggerButtonProps {
  open: boolean
  hasHistory: boolean
  generating: boolean
  onToggle: () => void
  className?: string
}

/**
 * 主顶栏常驻「旁聊」入口按钮（四态：空闲 / 展开 / 静默微点 / 主题呼吸点）。
 * 严格遵循 Trail UI 规范：零硬边框、无模糊层、精准属性过渡。
 */
export function SideChatTriggerButton({
  open,
  hasHistory,
  generating,
  onToggle,
  className,
}: SideChatTriggerButtonProps) {
  const { t } = useI18n()
  const label = t("旁聊")
  const hint = t("只读旁聊 · ⌘/Ctrl+Shift+/")

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            data-testid="side-chat-trigger"
            aria-label={label}
            aria-expanded={open}
            onClick={onToggle}
            className={cn(
              "relative inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-lg)] transition-[background-color,color] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
              open
                ? "bg-[color-mix(in_srgb,var(--primary)_11%,transparent)] text-foreground"
                : "text-muted-foreground hover:bg-foreground/[0.05] hover:text-foreground",
              className
            )}
          >
            <span className="relative inline-flex size-4 shrink-0 items-center justify-center">
              <MessageCircleDashedIcon
                className={cn("size-4", open && "text-[var(--brand-dot)]")}
              />
              {!open && generating ? (
                <span
                  aria-hidden="true"
                  className="absolute -top-0.5 -right-0.5 size-1.5 animate-pulse rounded-full bg-[var(--brand-dot)] ring-2 ring-[var(--background)] motion-reduce:animate-none"
                />
              ) : !open && hasHistory ? (
                <span
                  aria-hidden="true"
                  className="absolute -top-0.5 -right-0.5 size-1.5 rounded-full bg-muted-foreground/65 ring-2 ring-[var(--background)]"
                />
              ) : null}
            </span>
          </button>
        }
      />
      <TooltipContent>{hint}</TooltipContent>
    </Tooltip>
  )
}

/**
 * 消息操作条「旁聊追问」极轻图标按钮。
 */
export function SideChatHoverQuoteButton({
  onClick,
}: {
  onClick: () => void
}) {
  const { t } = useI18n()
  return (
    <Button
      type="button"
      size="xs"
      variant="ghost"
      aria-label={t("旁聊追问")}
      title={t("在旁聊中针对此消息追问")}
      className="text-muted-foreground hover:text-foreground"
      onClick={onClick}
    >
      <MessageCircleDashedIcon className="size-3" />
      <span className="sr-only">{t("旁聊追问")}</span>
    </Button>
  )
}
