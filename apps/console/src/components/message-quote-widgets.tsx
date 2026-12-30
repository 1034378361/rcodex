import { AnimatePresence, m, useReducedMotion } from "motion/react"
import { XIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { MessageQuoteRef } from "@/lib/message-quote"
import { cn } from "@/lib/utils"

function resolveQuoteSenderLabel(quote: MessageQuoteRef): string {
  if (quote.senderName?.trim()) return quote.senderName.trim()
  return quote.senderRole === "user" ? "我" : "助手"
}

/**
 * 输入区顶部内嵌无框软底引用预览条（PATROL-60，与 PATROL-78 排队条分层共存）。
 */
export function MessageQuoteDraftBar({
  quote,
  onCancel,
  className,
}: {
  quote: MessageQuoteRef | null | undefined
  onCancel: () => void
  className?: string
}) {
  const shouldReduceMotion = useReducedMotion()
  const sender = quote ? resolveQuoteSenderLabel(quote) : ""
  return (
    <AnimatePresence initial={false}>
      {quote && (
        <m.div
          key={quote.messageId || quote.seq || "active-quote"}
          role="status"
          aria-label={`回复 ${sender}`}
          initial={shouldReduceMotion ? false : { opacity: 0, scale: 0.96, y: 4 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={
            shouldReduceMotion
              ? { opacity: 0, transition: { duration: 0 } }
              : { opacity: 0, scale: 0.96, y: 2, transition: { duration: 0.12, ease: [0.4, 0, 1, 1] } }
          }
          transition={
            shouldReduceMotion
              ? { duration: 0 }
              : { duration: 0.16, ease: [0.22, 1, 0.36, 1] }
          }
          className={cn(
            "mb-2 flex items-center gap-2.5 rounded-lg bg-muted/55 px-3 py-2",
            className
          )}
        >
          <span
            aria-hidden="true"
            className="h-7 w-[2.5px] shrink-0 rounded-full bg-primary/65"
          />
          <div className="min-w-0 flex-1">
            <div className="truncate text-xs font-semibold text-foreground">
              回复 {sender}
              {quote.seq ? (
                <span className="ml-1 font-normal text-muted-foreground tabular-nums">
                  #{quote.seq}
                </span>
              ) : null}
            </div>
            <div className="truncate text-[12.5px] text-muted-foreground">
              {quote.excerpt}
            </div>
          </div>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label="取消引用"
            title="取消引用 (Esc)"
            onClick={onCancel}
            className="shrink-0 text-muted-foreground hover:text-foreground"
          >
            <XIcon className="size-3.5" />
          </Button>
        </m.div>
      )}
    </AnimatePresence>
  )
}

/**
 * 消息气泡顶部轻量引用块（点击平滑滚动定位并短暂高亮原消息；已删消息静态降级）。
 */
export function MessageQuoteBubbleBlock({
  quote,
  variant = "surface",
  onPrimaryBubble,
  deleted = false,
  loading = false,
  onJump,
  onClick,
}: {
  quote: MessageQuoteRef
  /** solid: 主色实底气泡；user-bubble: 用户语义软底气泡（bg-user-bubble）；surface: 助手/协作群浅底气泡 */
  variant?: "solid" | "surface" | "user-bubble"
  onPrimaryBubble?: boolean
  deleted?: boolean
  loading?: boolean
  onJump?: (quote: MessageQuoteRef) => void
  onClick?: (quote: MessageQuoteRef) => void
}) {
  const sender = resolveQuoteSenderLabel(quote)
  const resolvedVariant = onPrimaryBubble ? "solid" : variant
  const isSolid = resolvedVariant === "solid"
  const isUserBubble = resolvedVariant === "user-bubble"
  const handleJump = onJump ?? onClick

  return (
    <button
      type="button"
      disabled={loading || !handleJump}
      onClick={() => handleJump?.(quote)}
      className={cn(
        "mb-2 flex w-full items-start gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors",
        isSolid
          ? "bg-primary-foreground/12 hover:bg-primary-foreground/18"
          : isUserBubble
            ? "bg-foreground/[0.06] hover:bg-foreground/[0.10]"
            : "bg-muted/60 hover:bg-muted/85",
        handleJump && !loading ? "cursor-pointer" : "cursor-default"
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "mt-0.5 h-6 w-0.5 shrink-0 rounded-full",
          isSolid ? "bg-primary-foreground/55" : "bg-primary/55"
        )}
      />
      <div className="min-w-0 flex-1">
        <div
          className={cn(
            "truncate text-[11.5px] font-semibold",
            isSolid ? "text-primary-foreground/90" : "text-foreground"
          )}
        >
          {sender}
          {quote.seq ? (
            <span
              className={cn(
                "ml-1 font-normal tabular-nums",
                isSolid ? "opacity-75" : "text-muted-foreground"
              )}
            >
              #{quote.seq}
            </span>
          ) : null}
        </div>
        <div
          className={cn(
            "line-clamp-2 text-xs",
            isSolid ? "text-primary-foreground/85" : "text-muted-foreground",
            deleted && "italic"
          )}
        >
          {deleted ? "原消息已删除" : quote.excerpt}
        </div>
      </div>
    </button>
  )
}
