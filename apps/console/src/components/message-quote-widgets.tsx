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
  if (!quote) return null
  const sender = resolveQuoteSenderLabel(quote)
  return (
    <div
      role="status"
      aria-label={`回复 ${sender}`}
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
    </div>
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
  /** solid: 用户实底气泡内同色系软底；surface: 助手/协作群浅底气泡 */
  variant?: "solid" | "surface"
  onPrimaryBubble?: boolean
  deleted?: boolean
  loading?: boolean
  onJump?: (quote: MessageQuoteRef) => void
  onClick?: (quote: MessageQuoteRef) => void
}) {
  const sender = resolveQuoteSenderLabel(quote)
  const isSolid = onPrimaryBubble ?? variant === "solid"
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
            <span className="ml-1 font-normal opacity-75 tabular-nums">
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
