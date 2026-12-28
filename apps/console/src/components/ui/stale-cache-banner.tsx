import { CloudOffIcon, ClockAlertIcon, RefreshCwIcon, WifiOffIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { cn } from "@/lib/utils"

/** 将任意错误对象转换为面向用户的人话失败提示，过滤底层堆栈与协议术语。 */
export function isTimeoutError(error: unknown): boolean {
  const raw =
    error instanceof Error
      ? `${error.name} ${error.message}`
      : typeof error === "string"
        ? error
        : ""
  return /超时|timeout|aborted|504/i.test(raw)
}

export function formatSyncClock(atMs?: number): string {
  if (!atMs || !Number.isFinite(atMs)) return ""
  const dt = new Date(atMs)
  const hh = String(dt.getHours()).padStart(2, "0")
  const mm = String(dt.getMinutes()).padStart(2, "0")
  return `${hh}:${mm}`
}

export function formatStaleBannerMessage(
  error: unknown,
  lastSyncedAtMs?: number
): string {
  const timeout = isTimeoutError(error)
  const clock = formatSyncClock(lastSyncedAtMs)
  if (timeout) {
    return clock
      ? `连接繁忙，当前展示上次同步内容（${clock}）`
      : "连接繁忙，当前展示上次同步内容"
  }
  return clock
    ? `刷新失败，当前展示上次同步内容（${clock}）`
    : "刷新失败，当前展示上次同步内容"
}

export function formatInitialLoadErrorMessage(error: unknown): string {
  return isTimeoutError(error)
    ? "连接繁忙，未能获取内容"
    : "加载失败，请检查网关连接"
}

/**
 * 需求 D 统一有缓存保底顶条（StaleWithCache）：
 * 无边框 warning-soft 软底，保留旧列表与草稿，提供非阻塞「重试」按钮。
 */
export function StaleCacheBanner({
  error,
  message,
  lastSyncedAtMs,
  retrying = false,
  onRetry,
  className,
}: {
  error?: unknown
  message?: string
  lastSyncedAtMs?: number
  retrying?: boolean
  onRetry: () => void
  className?: string
}) {
  const timeout = isTimeoutError(error) || /连接繁忙|超时/.test(message ?? "")
  const displayText = message || formatStaleBannerMessage(error, lastSyncedAtMs)
  const Icon = timeout ? ClockAlertIcon : WifiOffIcon

  return (
    <div
      role="status"
      className={cn(
        "flex items-center justify-between gap-3 rounded-xl bg-warning-soft px-3.5 py-2 text-warning-foreground",
        className
      )}
    >
      <div className="flex min-w-0 items-center gap-2">
        <Icon className="size-3.5 shrink-0" />
        <span className="text-xs leading-snug tabular-nums">{displayText}</span>
      </div>
      <Button
        type="button"
        size="xs"
        variant="secondary"
        disabled={retrying}
        onClick={onRetry}
        className="shrink-0 border-0 bg-card/85 text-foreground shadow-none hover:bg-card"
      >
        {retrying ? (
          <>
            <Spinner className="size-3" />
            重新连接…
          </>
        ) : (
          <>
            <RefreshCwIcon data-icon="inline-start" className="size-3" />
            重试
          </>
        )}
      </Button>
    </div>
  )
}

/**
 * 需求 D 统一首屏无缓存错态卡（InitialError）：
 * 与业务空态严格互斥，无边框居中柔和错态圆标 + 人话标题 + 「重试」与可选「重置筛选」。
 */
export function InitialLoadErrorCard({
  error,
  message,
  retrying = false,
  onRetry,
  resetLabel,
  onReset,
  className,
}: {
  error?: unknown
  message?: string
  retrying?: boolean
  onRetry: () => void
  resetLabel?: string
  onReset?: () => void
  className?: string
}) {
  const displayText = message || formatInitialLoadErrorMessage(error)

  return (
    <div
      role="alert"
      className={cn(
        "flex flex-col items-center justify-center gap-3 px-6 py-14 text-center",
        className
      )}
    >
      <div className="flex size-11 items-center justify-center rounded-full bg-destructive-soft text-destructive-foreground">
        <CloudOffIcon className="size-5" />
      </div>
      <p className="max-w-[300px] text-sm font-medium text-foreground">
        {displayText}
      </p>
      <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
        <Button
          type="button"
          size="sm"
          variant="default"
          disabled={retrying}
          onClick={onRetry}
        >
          {retrying ? (
            <>
              <Spinner data-icon="inline-start" className="size-3.5" />
              重试中…
            </>
          ) : (
            <>
              <RefreshCwIcon data-icon="inline-start" className="size-3.5" />
              重试
            </>
          )}
        </Button>
        {onReset && (
          <Button type="button" size="sm" variant="ghost" onClick={onReset}>
            {resetLabel || "重置筛选"}
          </Button>
        )}
      </div>
    </div>
  )
}
