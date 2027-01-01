import { XIcon, ZapIcon } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import {
  getActiveInputStatusMeta,
  type BotGroupActiveInputLocalEntry,
} from "@/lib/botgroup-active-inputs"
import { cn } from "@/lib/utils"

export interface BotGroupActiveInputStripProps {
  entries: ReadonlyArray<BotGroupActiveInputLocalEntry>
  onDismiss?: (inputId: string) => void
}

/**
 * 协作群运行中原生追加只读状态条（Trail UI / Zero-Hairline / 无侧杠 / 无模糊层）：
 * - 仅展示后端推送与对账得到的底层推进态微胶囊（绝不把 `recorded` 渲染成“已生效”）；
 * - 不再提供客户端手动「改为排队发送」重发按钮，避免与后端自动 `steerFallbackBotIds` 排队产生重复发送。
 */
export function BotGroupActiveInputStrip({
  entries,
  onDismiss,
}: BotGroupActiveInputStripProps) {
  const visibleEntries = entries.slice(0, 3)
  if (visibleEntries.length === 0) return null

  return (
    <div className="mb-1.5 flex flex-col gap-1">
      {visibleEntries.map((entry) => {
        const meta = getActiveInputStatusMeta(entry.status)
        const targetLabel = entry.botName ? `@${entry.botName}` : "当前任务"
        return (
          <div
            key={entry.inputId || entry.clientInputId}
            className={cn(
              "flex items-center justify-between gap-2 rounded-xl bg-[var(--surface-l2)] px-3 py-1.5 text-xs shadow-[var(--rc-elev-l2)]"
            )}
          >
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <ZapIcon
                className={cn(
                  "size-3.5 shrink-0",
                  entry.status === "accepted"
                    ? "text-success-foreground"
                    : entry.status === "recorded" || entry.status === "sending"
                      ? "text-primary"
                      : "text-muted-foreground"
                )}
              />
              <span className="shrink-0 font-medium text-foreground">
                {targetLabel}
              </span>
              {entry.textPreview && (
                <span className="min-w-0 flex-1 truncate text-muted-foreground">
                  {entry.textPreview}
                </span>
              )}
              <Badge variant={meta.variant} className="h-5 shrink-0 px-2 text-[11px]">
                {meta.label}
              </Badge>
            </div>
            {meta.isTerminal && onDismiss && (
              <button
                type="button"
                aria-label="收起记录"
                onClick={() => onDismiss(entry.inputId || entry.clientInputId)}
                className="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground"
              >
                <XIcon className="size-3" />
              </button>
            )}
          </div>
        )
      })}
    </div>
  )
}
