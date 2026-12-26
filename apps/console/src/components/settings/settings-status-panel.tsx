import * as React from "react"
import { RefreshCwIcon } from "lucide-react"
import { AgentResourceMonitorCard } from "@/components/agent-resource-monitor-card"
import { Card } from "@/components/ui/card"
import { ItemSeparator } from "@/components/ui/item"
import { Progress } from "@/components/ui/progress"
import { Skeleton } from "@/components/ui/skeleton"
import {
  platformApi,
  type ConnectionSnapshot,
  type ConsoleOverview,
  type ServerHealthSnapshot,
} from "@/lib/platform-api"
import { cn } from "@/lib/utils"
import type { SettingsStatusSubTab } from "@/components/settings/settings-registry"

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return "0 B"
  const units = ["B", "KB", "MB", "GB", "TB"]
  let val = bytes
  let i = 0
  while (val >= 1024 && i < units.length - 1) {
    val /= 1024
    i++
  }
  return `${val.toFixed(val >= 10 ? 1 : 2)} ${units[i]}`
}

function formatUptime(seconds?: number): string {
  if (!seconds || seconds <= 0) return "0m"
  const days = Math.floor(seconds / 86400)
  const hours = Math.floor((seconds % 86400) / 3600)
  const mins = Math.floor((seconds % 3600) / 60)
  if (days > 0) return `${days}天 ${hours}小时`
  if (hours > 0) return `${hours}小时 ${mins}分`
  return `${mins}分钟`
}

function formatTokens(n?: number): string {
  if (!n || n <= 0) return "0"
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}B`
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`
  return String(n)
}

/**
 * 统一「运行与资源」面板（按需加载，不阻塞设置首屏）：
 * 顶部 2 枚分段胶囊：运行概览 / 智能体资源。
 */
export function SettingsStatusPanel({
  subTab,
  onSubTabChange,
  refreshSignal = 0,
  onVersionLoaded,
}: {
  subTab: SettingsStatusSubTab
  onSubTabChange: (tab: SettingsStatusSubTab) => void
  refreshSignal?: number
  onVersionLoaded?: (version?: string) => void
}) {
  const [overview, setOverview] = React.useState<ConsoleOverview | null>(null)
  const [health, setHealth] = React.useState<ServerHealthSnapshot | null>(null)
  const [connection, setConnection] = React.useState<ConnectionSnapshot | null>(null)
  const [loading, setLoading] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)

  const loadOverview = React.useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [ov, sh, conn] = await Promise.all([
        platformApi.getOverview(),
        platformApi.getServerHealth(),
        platformApi.getConnection().catch(() => null),
      ])
      setOverview(ov)
      setHealth(sh)
      setConnection(conn)
      if (conn?.gateway?.version) {
        onVersionLoaded?.(conn.gateway.version)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载运行状态失败，请稍后重试")
    } finally {
      setLoading(false)
    }
  }, [onVersionLoaded])

  React.useEffect(() => {
    if (subTab === "overview") {
      void loadOverview()
    }
  }, [subTab, refreshSignal, loadOverview])

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="tablist"
          aria-label="运行与资源分段"
          className="inline-flex w-fit items-center gap-1 rounded-[10px] bg-muted p-1"
        >
          {(
            [
              { id: "overview", label: "运行概览" },
              { id: "resources", label: "智能体资源" },
            ] as const
          ).map((tab) => {
            const active = subTab === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onSubTabChange(tab.id)}
                className={cn(
                  "inline-flex h-8 items-center justify-center rounded-lg px-3.5 text-xs font-medium transition-colors max-sm:min-h-[44px]",
                  active
                    ? "bg-card font-semibold text-foreground shadow-2xs"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {tab.label}
              </button>
            )
          })}
        </div>

        {subTab === "overview" && (
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadOverview()}
            className="inline-flex h-8 items-center gap-1.5 rounded-[10px] bg-secondary px-3 text-xs font-medium text-secondary-foreground transition-colors hover:bg-accent disabled:opacity-45 max-sm:min-h-[44px]"
          >
            <RefreshCwIcon className={cn("size-3.5", loading && "animate-spin")} />
            <span>刷新</span>
          </button>
        )}
      </div>

      {subTab === "resources" ? (
        <div data-settings-anchor="status-resources" className="rounded-2xl">
          <AgentResourceMonitorCard />
        </div>
      ) : (
        <div data-settings-anchor="status-overview" className="flex flex-col gap-5 rounded-2xl">
          {error && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--warning-soft)] px-4 py-2.5 text-xs text-[var(--warning-foreground)]"
            >
              <span>{error}</span>
              <button
                type="button"
                onClick={() => void loadOverview()}
                className="font-semibold underline underline-offset-2 max-sm:min-h-[44px]"
              >
                重试
              </button>
            </div>
          )}

          {loading && !overview && !health ? (
            <div className="flex flex-col gap-4">
              <Skeleton className="h-28 w-full rounded-2xl" />
              <Skeleton className="h-44 w-full rounded-2xl" />
            </div>
          ) : (
            <>
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between px-1">
                  <h3 className="text-xs font-medium text-muted-foreground">运行概览</h3>
                  {health?.status && (
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium">
                      <span
                        aria-hidden="true"
                        className={cn(
                          "size-1.5 rounded-full",
                          health.degraded ? "bg-destructive" : "bg-[var(--success)]"
                        )}
                      />
                      <span
                        className={
                          health.degraded
                            ? "text-destructive"
                            : "text-[var(--success-foreground)]"
                        }
                      >
                        {health.degraded ? "性能降级" : "运行健康"}
                      </span>
                    </span>
                  )}
                </div>

                <Card className="gap-4 rounded-2xl border-0 px-4 shadow-none">
                  <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                    <div className="flex min-w-0 flex-col gap-1 break-words">
                      <span className="text-xs text-muted-foreground">总会话数</span>
                      <span className="text-xl font-semibold tabular-nums">
                        {overview?.counts?.sessions ?? 0}
                      </span>
                    </div>
                    <div className="flex min-w-0 flex-col gap-1 break-words">
                      <span className="text-xs text-muted-foreground">运行中</span>
                      <span className="text-xl font-semibold tabular-nums">
                        {overview?.counts?.running ?? 0}
                      </span>
                    </div>
                    <div className="flex min-w-0 flex-col gap-1 break-words">
                      <span className="text-xs text-muted-foreground">近 7 天 Token</span>
                      <span className="text-xl font-semibold tabular-nums">
                        {formatTokens(overview?.usageLite?.sevenDayTokens)}
                      </span>
                    </div>
                    <div className="flex min-w-0 flex-col gap-1 break-words">
                      <span className="text-xs text-muted-foreground">累计 Token</span>
                      <span className="text-xl font-semibold tabular-nums">
                        {formatTokens(overview?.usageLite?.totalTokens)}
                      </span>
                    </div>
                  </div>

                  {health && (
                    <div className="flex flex-col gap-4">
                      <ItemSeparator className="my-0 bg-border/45" />
                      <div className="flex items-center justify-between gap-2">
                        <h4 className="text-sm font-semibold">主机资源</h4>
                        <span className="truncate text-xs text-muted-foreground">
                          {health.cpu?.model || ""}
                          {health.cpu?.coreCount ? ` · ${health.cpu.coreCount} 核` : ""}
                        </span>
                      </div>

                      <div className="flex flex-col gap-4">
                        <div className="flex flex-col gap-1.5">
                          <div className="flex items-center justify-between text-xs">
                            <span>CPU 使用率</span>
                            <span className="font-mono text-muted-foreground tabular-nums">
                              {(health.cpu?.usagePercent ?? 0).toFixed(1)}%
                              {health.cpu?.loadAverage
                                ? `（负载 ${health.cpu.loadAverage.oneMinute.toFixed(2)}）`
                                : ""}
                            </span>
                          </div>
                          <Progress value={Math.min(100, health.cpu?.usagePercent ?? 0)} />
                        </div>

                        {health.memory && (
                          <div className="flex flex-col gap-1.5">
                            <div className="flex items-center justify-between text-xs">
                              <span>系统内存</span>
                              <span className="font-mono text-muted-foreground tabular-nums">
                                {formatBytes(health.memory.usedBytes)} /{" "}
                                {formatBytes(health.memory.totalBytes)}（
                                {health.memory.usedPercent.toFixed(1)}%）
                              </span>
                            </div>
                            <Progress value={Math.min(100, health.memory.usedPercent)} />
                          </div>
                        )}

                        {health.disks?.slice(0, 2).map((disk) => (
                          <div key={disk.path} className="flex flex-col gap-1.5">
                            <div className="flex items-center justify-between text-xs">
                              <span className="truncate">磁盘（{disk.label || disk.path}）</span>
                              <span className="shrink-0 font-mono text-muted-foreground tabular-nums">
                                {formatBytes(disk.usedBytes)} / {formatBytes(disk.totalBytes)}（
                                {disk.usedPercent.toFixed(1)}%）
                              </span>
                            </div>
                            <Progress value={Math.min(100, disk.usedPercent)} />
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </Card>
              </div>

              <div className="flex flex-col gap-2">
                <h3 className="px-1 text-xs font-medium text-muted-foreground">服务环境</h3>
                <Card className="grid gap-4 rounded-2xl border-0 px-4 shadow-none sm:grid-cols-2">
                  <div className="flex min-w-0 flex-col gap-1 break-words">
                    <span className="text-xs text-muted-foreground">Gateway 名称与版本</span>
                    <span className="text-sm font-semibold">
                      {connection?.gateway?.name || "rCodex Gateway"} · v
                      {connection?.gateway?.version || "—"}
                    </span>
                  </div>
                  <div className="flex min-w-0 flex-col gap-1 break-words">
                    <span className="text-xs text-muted-foreground">Node.js 与平台</span>
                    <span className="font-mono text-sm font-medium">
                      {health?.runtime?.nodeVersion || "—"} · {health?.runtime?.platform || "—"}/
                      {health?.runtime?.arch || "—"}
                    </span>
                  </div>
                  <div className="flex min-w-0 flex-col gap-1 break-words">
                    <span className="text-xs text-muted-foreground">服务进程 PID / 运行时长</span>
                    <span className="font-mono text-sm font-medium tabular-nums">
                      PID {health?.runtime?.pid ?? "—"} ·{" "}
                      {formatUptime(health?.runtime?.processUptimeSeconds)}
                    </span>
                  </div>
                  <div className="flex min-w-0 flex-col gap-1 break-words">
                    <span className="text-xs text-muted-foreground">进程内存占用</span>
                    <span className="font-mono text-sm font-medium tabular-nums">
                      RSS {formatBytes(health?.memory?.process?.rssBytes)} · Heap{" "}
                      {formatBytes(health?.memory?.process?.heapUsedBytes)}
                    </span>
                  </div>
                </Card>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}
