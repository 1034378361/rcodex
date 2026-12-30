import { LeaderboardOptInBanner } from "@/components/leaderboard-opt-in-banner"
import { readUsageTab, type UsageTab } from "@/lib/leaderboard"
import * as React from "react"
import {
  AlertCircleIcon,
  CoinsIcon,
  InfoIcon,
} from "lucide-react"
import {
  UsageActivityHeatmap,
  UsageModelDonutChart,
  UsageTrendChart,
  UsageWeekdayChart,
} from "@/components/usage-charts"
import { usageProviderLabel } from "@/lib/usage-labels"
import { formatCompactTokens } from "@/lib/usage-tokens"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { AnimatedRefreshIcon, NumberFlowMetric } from "@/components/ui/motion"
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Progress } from "@/components/ui/progress"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { SegmentedControl } from "@/components/ui/segmented-control"
import { useRequestEpoch } from "@/hooks/use-request-epoch"
import { isAbortError } from "@/lib/gateway-api"
import { useI18n } from "@/lib/i18n"
import {
  platformApi,
  type UsageAnalytics,
  type UsageDailyActivityPoint,
  type UsagePeriod,
  type UsageRankingRow,
  type UsageTrendPoint,
} from "@/lib/platform-api"
import { cn } from "@/lib/utils"
import {
  DEFAULT_USAGE_PERIOD,
  formatUsageTrendKey,
  isUsageCacheFresh,
  PERIOD_OPTIONS,
  usageDayKey,
} from "@/lib/usage-periods"

const MAX_PROVIDER_ROWS = 12
const MAX_RANKING_ROWS = 15
const MAX_PRESSURE_ROWS = 20

function formatUsd(amount?: number): string {
  if (typeof amount !== "number" || !Number.isFinite(amount)) return "$0.00"
  return `$${amount.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`
}

function formatUnitRate(rate: number): string {
  if (rate >= 10) return `$${Number(rate.toFixed(1))}`
  if (rate >= 1) return `$${Number(rate.toFixed(2))}`
  return `$${Number(rate.toFixed(3))}`
}

function RankingTable({
  rows,
  isProvider = false,
  nameLabel,
  emptyTitle,
}: {
  isProvider?: boolean
  rows: UsageRankingRow[]
  nameLabel: string
  emptyTitle: string
}) {
  const { isEnglish, t } = useI18n()
  const visible = rows.slice(0, MAX_RANKING_ROWS)
  if (visible.length === 0) {
    return (
      <Empty className="border-0 py-10">
        <EmptyHeader>
          <EmptyTitle className="text-sm">{emptyTitle}</EmptyTitle>
          <EmptyDescription>当前周期暂无对应排行记录。</EmptyDescription>
        </EmptyHeader>
      </Empty>
    )
  }
  const maxRaw = Math.max(1, ...visible.map((r) => Math.max(0, r.rawTokens || 0)))
  const showCacheCol = visible.some(
    (r) => typeof r.cacheHitRate === "number" && Number.isFinite(r.cacheHitRate),
  )
  const showCostCol = visible.some((r) => typeof r.estimatedCostUsd === "number")

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="w-10 text-center">#</TableHead>
          <TableHead>{nameLabel}</TableHead>
          <TableHead className="w-20 text-right">会话</TableHead>
          <TableHead className="w-28 text-right">原始 Token</TableHead>
          <TableHead className="w-28 text-right">有效 Token</TableHead>
          {showCacheCol && <TableHead className="w-24 text-right">缓存命中</TableHead>}
          {showCostCol && <TableHead className="w-24 text-right">估算费用</TableHead>}
          <TableHead className="hidden w-32 md:table-cell">占比</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {visible.map((row, idx) => {
          const ratio = Math.min(100, Math.max(0, ((row.rawTokens || 0) / maxRaw) * 100))
          const pricingHint = row.unitPricing
            ? isEnglish
              ? `In ${formatUnitRate(row.unitPricing.input)}${
                  row.unitPricing.cacheRead !== undefined
                    ? ` / Cache ${formatUnitRate(row.unitPricing.cacheRead)}`
                    : ""
                } / Out ${formatUnitRate(row.unitPricing.output)} /1M`
              : `入 ${formatUnitRate(row.unitPricing.input)}${
                  row.unitPricing.cacheRead !== undefined
                    ? ` / 缓 ${formatUnitRate(row.unitPricing.cacheRead)}`
                    : ""
                } / 出 ${formatUnitRate(row.unitPricing.output)} /1M`
            : ""
          return (
            <TableRow key={`${row.id}-${idx}`}>
              <TableCell className="text-center font-mono text-xs text-muted-foreground tabular-nums">
                {idx + 1}
              </TableCell>
              <TableCell className="max-w-xs">
                <div className="flex min-w-0 flex-col">
                  <span data-i18n-ignore="true" className="truncate font-medium">
                    {isProvider ? usageProviderLabel(row, t) : row.label || row.id}
                  </span>
                  {(row.sublabel && row.sublabel !== row.label) || pricingHint ? (
                    <span
                      data-i18n-ignore="true"
                      className="truncate font-mono text-[11px] text-muted-foreground"
                    >
                      {[
                        row.sublabel && row.sublabel !== row.label ? row.sublabel : "",
                        pricingHint,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  ) : null}
                </div>
              </TableCell>
              <TableCell className="text-right font-mono text-xs text-muted-foreground tabular-nums">
                {row.count}
              </TableCell>
              <TableCell
                data-i18n-ignore="true"
                className="text-right font-mono text-xs font-medium tabular-nums"
              >
                {formatCompactTokens(row.rawTokens)}
              </TableCell>
              <TableCell
                data-i18n-ignore="true"
                className="text-right font-mono text-xs text-muted-foreground tabular-nums"
              >
                {formatCompactTokens(row.effectiveTokens)}
              </TableCell>
              {showCacheCol && (
                <TableCell
                  data-i18n-ignore="true"
                  title={
                    typeof row.cachedInputTokens === "number" &&
                    typeof row.inputTokens === "number" &&
                    row.inputTokens > 0
                      ? `${formatCompactTokens(row.cachedInputTokens)} / ${formatCompactTokens(row.inputTokens)}`
                      : undefined
                  }
                  className={cn(
                    "text-right font-mono text-xs tabular-nums",
                    typeof row.cacheHitRate === "number" && Number.isFinite(row.cacheHitRate)
                      ? row.cacheHitRate >= 70
                        ? "text-success-foreground"
                        : row.cacheHitRate < 40
                          ? "text-warning-foreground"
                          : "text-foreground"
                      : "text-muted-foreground",
                  )}
                >
                  {typeof row.cacheHitRate === "number" && Number.isFinite(row.cacheHitRate)
                    ? `${row.cacheHitRate.toFixed(1)}%`
                    : "—"}
                </TableCell>
              )}
              {showCostCol && (
                <TableCell
                  data-i18n-ignore="true"
                  className="text-right font-mono text-xs font-medium tabular-nums"
                >
                  {formatUsd(row.estimatedCostUsd)}
                </TableCell>
              )}
              <TableCell className="hidden md:table-cell">
                <Progress value={ratio} />
              </TableCell>
            </TableRow>
          )
        })}
      </TableBody>
    </Table>
  )
}

const LeaderboardPanel = React.lazy(() =>
  import("@/components/leaderboard-panel").then(m => ({ default: m.LeaderboardPanel }))
)

export function UsageView() {
  const [tab, setTab] = React.useState(() => readUsageTab(window.location.search))
  const personal = tab === "personal"
  function changeTab(next: UsageTab) {
    const url = new URL(window.location.href)
    url.searchParams.set("tab", next)
    window.history.replaceState(window.history.state, "", url)
    setTab(next)
  }
  const { t, isEnglish } = useI18n()
  const [period, setPeriod] = React.useState<UsagePeriod>(DEFAULT_USAGE_PERIOD)
  const [analytics, setAnalytics] = React.useState<UsageAnalytics | null>(null)
  const [loading, setLoading] = React.useState(false)
  const [refreshingPricing, setRefreshingPricing] = React.useState(false)
  const [error, setError] = React.useState("")
  const [hoveredTrend, setHoveredTrend] = React.useState<UsageTrendPoint | null>(null)
  const [hoveredDay, setHoveredDay] = React.useState<UsageDailyActivityPoint | null>(null)
  const [showRawSeries, setShowRawSeries] = React.useState(true)
  const [showEffectiveSeries, setShowEffectiveSeries] = React.useState(true)

  const cacheRef = React.useRef<Map<UsagePeriod, { data: UsageAnalytics; at: number; dayKey: string }>>(new Map())
  const loadEpoch = useRequestEpoch()

  const loadAnalytics = React.useCallback(
    async (targetPeriod: UsagePeriod, force = false) => {
      // 即使命中缓存，也要取消上一周期仍在途的请求。
      const req = loadEpoch.begin()
      const now = new Date()
      const dayKey = usageDayKey(now)
      const cached = cacheRef.current.get(targetPeriod)
      if (!force && cached && isUsageCacheFresh(cached, now)) {
        setAnalytics(cached.data)
        setError("")
        setLoading(false)
        return
      }
      setAnalytics(cached?.dayKey === dayKey ? cached.data : null)
      setLoading(true)
      setError("")
      try {
        const data = await platformApi.getUsageAnalytics(targetPeriod, req.signal)
        if (!req.isCurrent()) return
        cacheRef.current.set(targetPeriod, { data, at: Date.now(), dayKey })
        setAnalytics(data)
      } catch (err) {
        if (isAbortError(err) || !req.isCurrent()) return
        setError(err instanceof Error ? err.message : "读取用量统计失败")
      } finally {
        if (req.isCurrent()) setLoading(false)
      }
    },
    [loadEpoch]
  )

  React.useEffect(() => {
    if (!personal) return
    setHoveredTrend(null)
    void loadAnalytics(period, false)
  }, [period, loadAnalytics, personal])

  async function handleRefreshPricing() {
    if (refreshingPricing) return
    setRefreshingPricing(true)
    try {
      const resp = await platformApi.refreshUsagePricing()
      cacheRef.current.clear()
      await loadAnalytics(period, true)
      toast.add({
        title: "已同步 models.dev 最新价格表",
        description: `共收录 ${resp.modelCount} 个模型官方单价`,
        type: "success",
      })
    } catch (err) {
      toast.add({
        title: "更新模型价格失败",
        description: err instanceof Error ? err.message : "请检查网络后重试",
        type: "error",
      })
    } finally {
      setRefreshingPricing(false)
    }
  }

  const trend = React.useMemo(() => analytics?.trend ?? [], [analytics])
  const dailyActivity = React.useMemo(() => analytics?.dailyActivity ?? [], [analytics])
  const providerBreakdown = React.useMemo(
    () => (analytics?.providerBreakdown ?? []).slice(0, MAX_PROVIDER_ROWS),
    [analytics]
  )
  const sourceBreakdown = React.useMemo(
    () => analytics?.sourceBreakdown ?? [],
    [analytics]
  )
  const periodRawTokens = React.useMemo(
    () => trend.reduce((sum, p) => sum + Math.max(0, p.rawTokens || 0), 0),
    [trend]
  )
  const periodEffectiveTokens = React.useMemo(
    () => trend.reduce((sum, p) => sum + Math.max(0, p.effectiveTokens || 0), 0),
    [trend]
  )
  const periodSessions = React.useMemo(() => {
    if (sourceBreakdown.length > 0) {
      return sourceBreakdown.reduce((sum, r) => sum + Math.max(0, r.sessionCount || 0), 0)
    }
    return (analytics?.providerBreakdown ?? []).reduce(
      (sum, r) => sum + Math.max(0, r.sessionCount || 0),
      0
    )
  }, [analytics, sourceBreakdown])
  const activeDaysCount = React.useMemo(
    () => dailyActivity.filter((d) => (d.rawTokens || d.effectiveTokens || 0) > 0).length,
    [dailyActivity]
  )

  // Token 构成拆解（基于 tokenBreakdown：未命中输入 / 缓存命中 / 普通输出 / 思考输出）
  const breakdownSegments = React.useMemo(() => {
    const tb = analytics?.tokenBreakdown
    if (!tb) return []
    const input = Math.max(0, tb.inputTokens || 0)
    const cached = Math.min(input, Math.max(0, tb.cachedInputTokens || 0))
    const uncachedInput = Math.max(0, input - cached)
    const output = Math.max(0, tb.outputTokens || 0)
    const reasoning = Math.min(output, Math.max(0, tb.reasoningOutputTokens || 0))
    const regularOutput = Math.max(0, output - reasoning)
    const total = Math.max(1, uncachedInput + cached + regularOutput + reasoning)
    return [
      { key: "cached", label: "缓存命中", value: cached, pct: (cached / total) * 100, color: "bg-chart-2" },
      { key: "input", label: "新增输入", value: uncachedInput, pct: (uncachedInput / total) * 100, color: "bg-chart-1" },
      { key: "output", label: "回复输出", value: regularOutput, pct: (regularOutput / total) * 100, color: "bg-chart-3" },
      { key: "reasoning", label: "思考输出", value: reasoning, pct: (reasoning / total) * 100, color: "bg-chart-4" },
    ]
  }, [analytics])

  const contextPressureRows = React.useMemo(
    () => (analytics?.contextPressure ?? []).slice(0, MAX_PRESSURE_ROWS),
    [analytics]
  )

  const initialSkeleton = loading && !analytics

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-background">
      {/* 顶栏（与下方 max-w-6xl 卡片网格左右轴线对齐） */}
      <header className="shrink-0 px-6 py-2 md:px-8">
        <div className="mx-auto flex min-h-[36px] w-full max-w-6xl flex-wrap items-center gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <h1 className="truncate text-base font-semibold leading-[1.35] tracking-[-0.01em] text-foreground">用量看板</h1>
        </div>

        <SegmentedControl<UsageTab>
          aria-label={t("用量看板")}
          value={tab as UsageTab}
          onValueChange={(next) => changeTab(next)}
          className="max-sm:h-auto"
          itemClassName="max-sm:h-9"
          options={[
            { value: "personal", label: "个人统计" },
            { value: "leaderboard", label: "排行榜" },
            { value: "badges", label: "成就" },
          ]}
        />
        {personal && <div className="ml-auto flex min-w-0 max-w-full flex-wrap items-center gap-2">
          <SegmentedControl
            aria-label={t("时间范围")}
            value={period}
            onValueChange={setPeriod}
            className="max-sm:h-auto max-sm:flex-wrap"
            itemClassName="tabular-nums max-sm:h-9"
            options={PERIOD_OPTIONS.map((opt) => ({
              value: opt.value,
              label: t(opt.label),
            }))}
          />
          <Button
            size="sm"
            variant="ghost"
            disabled={refreshingPricing || loading}
            onClick={() => void handleRefreshPricing()}
            title="从 models.dev 拉取最新模型单价表"
          >
            {refreshingPricing ? (
              <Spinner data-icon="inline-start" />
            ) : (
              <CoinsIcon data-icon="inline-start" />
            )}
            同步价格
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={loading}
            onClick={() => void loadAnalytics(period, true)}
          >
            {loading ? <Spinner data-icon="inline-start" /> : <AnimatedRefreshIcon data-icon="inline-start" />}
            刷新
          </Button>
        </div>}
        </div>
      </header>

      {!personal ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <React.Suspense fallback={<Skeleton className="m-4 h-44" />}>
            <LeaderboardPanel gallery={tab === "badges"} openGallery={() => changeTab("badges")} />
          </React.Suspense>
        </div>
      ) : <ScrollArea className="min-h-0 flex-1">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-6 py-7 md:px-8">
          {error && (
            <Alert variant="destructive">
              <AlertCircleIcon />
              <AlertTitle>读取用量数据失败</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          {/* 第 1 层：4 张等高无框大数字 KPI 指标卡 */}
          {initialSkeleton ? (
            <div className="grid grid-cols-2 gap-4 md:gap-5 lg:grid-cols-4">
              {Array.from({ length: 4 }).map((_, i) => (
                <Card
                  key={i}
                  size="sm"
                  className="h-full min-h-[132px] justify-between rounded-[var(--radius-2xl)] bg-[var(--surface-l2)] p-5 shadow-[var(--rc-elev-l2)] [--card-spacing:0px]"
                >
                  <Skeleton className="h-4 w-20" />
                  <div className="flex flex-col gap-2">
                    <Skeleton className="h-9 w-28" />
                    <Skeleton className="h-3.5 w-24" />
                  </div>
                </Card>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-4 md:gap-5 lg:grid-cols-4">
              <Card
                size="sm"
                className="h-full min-h-[132px] justify-between gap-3 rounded-[var(--radius-2xl)] bg-[var(--surface-l2)] p-5 shadow-[var(--rc-elev-l2)] [--card-spacing:0px]"
              >
                <div className="text-xs font-medium text-muted-foreground">当前周期用量</div>
                <div className="flex flex-col gap-1.5">
                  <div
                    data-i18n-ignore="true"
                    className="font-sans text-[34px] leading-[1.1] font-semibold tracking-[-0.035em] text-foreground tabular-nums"
                  >
                    <NumberFlowMetric value={formatCompactTokens(periodRawTokens)} />
                  </div>
                  <p className="truncate text-xs text-muted-foreground">
                    {isEnglish ? "Effective" : "有效"}{" "}
                    <span data-i18n-ignore="true" className="font-mono tabular-nums">
                      {formatCompactTokens(periodEffectiveTokens)}
                    </span>
                  </p>
                </div>
              </Card>

              <Card
                size="sm"
                className="h-full min-h-[132px] justify-between gap-3 rounded-[var(--radius-2xl)] bg-[var(--surface-l2)] p-5 shadow-[var(--rc-elev-l2)] [--card-spacing:0px]"
              >
                <div className="text-xs font-medium text-muted-foreground">历史累计用量</div>
                <div className="flex flex-col gap-1.5">
                  <div
                    data-i18n-ignore="true"
                    className="font-sans text-[34px] leading-[1.1] font-semibold tracking-[-0.035em] text-foreground tabular-nums"
                  >
                    <NumberFlowMetric value={formatCompactTokens(analytics?.lifetimeRawTotalTokens ?? analytics?.tokenBreakdown?.rawTotalTokens)} />
                  </div>
                  <p className="truncate text-xs text-muted-foreground">
                    跨所有历史会话累计
                  </p>
                </div>
              </Card>

              <Card
                size="sm"
                className="h-full min-h-[132px] justify-between gap-3 rounded-[var(--radius-2xl)] bg-[var(--surface-l2)] p-5 shadow-[var(--rc-elev-l2)] [--card-spacing:0px]"
              >
                {(() => {
                  const tb = analytics?.tokenBreakdown
                  const hasPrimary =
                    typeof tb?.primaryCacheHitRate === "number" &&
                    Number.isFinite(tb.primaryCacheHitRate)
                  const headlineRate = hasPrimary ? tb.primaryCacheHitRate! : (tb?.cacheHitRate ?? 0)
                  const displayCached =
                    hasPrimary && typeof tb?.primaryCachedInputTokens === "number"
                      ? tb.primaryCachedInputTokens
                      : tb?.cachedInputTokens
                  const showSystemSummary =
                    typeof tb?.systemInputTokens === "number" &&
                    tb.systemInputTokens > 0 &&
                    typeof tb?.cacheHitRate === "number" &&
                    Number.isFinite(tb.cacheHitRate)
                  const hasRecent24h =
                    typeof tb?.recent24hCacheHitRate === "number" &&
                    Number.isFinite(tb.recent24hCacheHitRate)
                  const hasDetail = showSystemSummary || hasRecent24h
                  return (
                    <>
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs font-medium text-muted-foreground">缓存命中率</span>
                        {hasDetail && (
                          <Popover>
                            <PopoverTrigger
                              render={
                                <button
                                  type="button"
                                  aria-label="查看缓存命中明细"
                                  className="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-meta outline-hidden transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                                >
                                  <InfoIcon className="size-3.5" />
                                </button>
                              }
                            />
                            <PopoverContent side="top" align="end" className="w-60 p-3 text-xs">
                              <div className="flex flex-col gap-1.5 tabular-nums">
                                <div className="flex items-center justify-between">
                                  <span className="text-muted-foreground">命中 Token</span>
                                  <span data-i18n-ignore="true" className="font-mono font-medium">
                                    {formatCompactTokens(displayCached)}
                                  </span>
                                </div>
                                {showSystemSummary && (
                                  <div className="flex items-center justify-between">
                                    <span className="text-muted-foreground">含系统调度</span>
                                    <span data-i18n-ignore="true" className="font-mono font-medium">
                                      {tb.cacheHitRate!.toFixed(1)}%
                                    </span>
                                  </div>
                                )}
                                {hasRecent24h && (
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-muted-foreground">近 24h</span>
                                    <span data-i18n-ignore="true" className="font-mono font-medium">
                                      {tb.recent24hCacheHitRate!.toFixed(1)}%
                                      {typeof tb.recent24hInputTokens === "number" &&
                                        tb.recent24hInputTokens > 0 &&
                                        typeof tb.recent24hCachedInputTokens === "number"
                                        ? ` (${formatCompactTokens(tb.recent24hCachedInputTokens)}/${formatCompactTokens(tb.recent24hInputTokens)})`
                                        : ""}
                                    </span>
                                  </div>
                                )}
                              </div>
                            </PopoverContent>
                          </Popover>
                        )}
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <div
                          data-i18n-ignore="true"
                          className="font-sans text-[34px] leading-[1.1] font-semibold tracking-[-0.035em] text-foreground tabular-nums"
                        >
                          {headlineRate.toFixed(1)}%
                        </div>
                        <p className="truncate text-xs text-muted-foreground">
                          {isEnglish ? "Cache hits" : "命中"}{" "}
                          <span data-i18n-ignore="true" className="font-mono tabular-nums">
                            {formatCompactTokens(displayCached)}
                          </span>
                        </p>
                      </div>
                    </>
                  )
                })()}
              </Card>

              <Card
                size="sm"
                className="h-full min-h-[132px] justify-between gap-3 rounded-[var(--radius-2xl)] bg-[var(--surface-l2)] p-5 shadow-[var(--rc-elev-l2)] [--card-spacing:0px]"
              >
                {(() => {
                  const est = analytics?.estimatedCost
                  const isTiered = est?.tokenBasis === "tiered_model"
                  const saved = typeof est?.cacheSavedAmount === "number" && est.cacheSavedAmount > 0 ? est.cacheSavedAmount : 0
                  return (
                    <>
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs font-medium text-muted-foreground">估算费用</span>
                        {isTiered && (
                          <Popover>
                            <PopoverTrigger
                              render={
                                <button
                                  type="button"
                                  aria-label="查看费用估算明细"
                                  className="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-meta outline-hidden transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                                >
                                  <InfoIcon className="size-3.5" />
                                </button>
                              }
                            />
                            <PopoverContent side="top" align="end" className="w-60 p-3 text-xs">
                              <div className="flex flex-col gap-1.5 tabular-nums">
                                <div className="flex items-center justify-between">
                                  <span className="text-muted-foreground">单价来源</span>
                                  <span data-i18n-ignore="true" className="font-medium">
                                    {est.pricingSource === "models.dev" ? "models.dev" : t("内置单价")}
                                  </span>
                                </div>
                                {typeof est.matchedTokenPercent === "number" && (
                                  <div className="flex items-center justify-between">
                                    <span className="text-muted-foreground">匹配覆盖</span>
                                    <span data-i18n-ignore="true" className="font-mono font-medium">
                                      {est.matchedTokenPercent.toFixed(0)}%
                                    </span>
                                  </div>
                                )}
                                <div className="flex items-center justify-between">
                                  <span className="text-muted-foreground">会话数</span>
                                  <span data-i18n-ignore="true" className="font-mono font-medium">
                                    {periodSessions}
                                  </span>
                                </div>
                              </div>
                            </PopoverContent>
                          </Popover>
                        )}
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <div
                          data-i18n-ignore="true"
                          className="font-sans text-[34px] leading-[1.1] font-semibold tracking-[-0.035em] text-foreground tabular-nums"
                        >
                          {formatUsd(est?.amount)}
                        </div>
                        <p className="truncate text-xs text-muted-foreground">
                          {isTiered && saved > 0 ? (
                            <>
                              {isEnglish ? "Cache saved" : "缓存省"}{" "}
                              <span data-i18n-ignore="true" className="font-mono tabular-nums">
                                {formatUsd(saved)}
                              </span>
                            </>
                          ) : isEnglish ? (
                            <span data-i18n-ignore="true">
                              <span className="font-mono tabular-nums">{periodSessions}</span>{" "}
                              {periodSessions === 1 ? "session" : "sessions"}
                            </span>
                          ) : (
                            <>
                              <span data-i18n-ignore="true" className="font-mono tabular-nums">
                                {periodSessions}
                              </span>{" "}
                              个会话
                            </>
                          )}
                        </p>
                      </div>
                    </>
                  )
                })()}
              </Card>
            </div>
          )}

          <LeaderboardOptInBanner viewBoard={() => changeTab("leaderboard")} />

          {/* 第 2 层：左侧（双层合并趋势图 + 模型环图/周内节奏）2/3 + 右侧构成与分布 1/3 */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
            <div className="flex min-w-0 flex-col gap-5 lg:col-span-2">
              <Card className="gap-4 rounded-[var(--radius-2xl)] bg-[var(--surface-l2)] p-6 shadow-[var(--rc-elev-l2)] [--card-spacing:0px]">
                <CardHeader>
                  <CardTitle>用量趋势</CardTitle>
                  <CardDescription>
                    {hoveredTrend ? (
                      <span data-i18n-ignore="true" className="font-mono text-xs text-foreground tabular-nums">
                        {formatUsageTrendKey(hoveredTrend.key)} · {t("原始")} {formatCompactTokens(hoveredTrend.rawTokens)} ·{" "}
                        {t("有效")} {formatCompactTokens(hoveredTrend.effectiveTokens)}
                        {typeof hoveredTrend.cacheHitRate === "number" &&
                          Number.isFinite(hoveredTrend.cacheHitRate) &&
                          ` · ${t("命中率")} ${hoveredTrend.cacheHitRate.toFixed(1)}%`}
                      </span>
                    ) : isEnglish ? (
                      <span data-i18n-ignore="true">
                        Period raw{" "}
                        <span className="font-mono tabular-nums">
                          <NumberFlowMetric value={formatCompactTokens(periodRawTokens)} />
                        </span>{" "}
                        · effective{" "}
                        <span className="font-mono tabular-nums">
                          {formatCompactTokens(periodEffectiveTokens)}
                        </span>{" "}
                        tokens
                      </span>
                    ) : (
                      <span>
                        本周期原始{" "}
                        <span data-i18n-ignore="true" className="font-mono tabular-nums">
                          <NumberFlowMetric value={formatCompactTokens(periodRawTokens)} />
                        </span>{" "}
                        · 有效{" "}
                        <span data-i18n-ignore="true" className="font-mono tabular-nums">
                          {formatCompactTokens(periodEffectiveTokens)}
                        </span>{" "}
                        Token
                      </span>
                    )}
                  </CardDescription>
                  <CardAction>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        aria-pressed={showRawSeries}
                        onClick={() =>
                          setShowRawSeries((prev) => (prev && !showEffectiveSeries ? true : !prev))
                        }
                        className={cn(
                          "inline-flex items-center gap-1.5 rounded-[10px] px-2 py-1 text-[11px] focus-visible:ring-2 focus-visible:ring-ring font-medium transition-colors",
                          showRawSeries
                            ? "bg-muted text-foreground"
                            : "bg-muted/40 text-muted-foreground hover:text-foreground"
                        )}
                      >
                        <span
                          aria-hidden="true"
                          className={cn(
                            "size-2 shrink-0 rounded-full",
                            showRawSeries ? "bg-chart-1" : "border border-chart-1"
                          )}
                        />
                        原始
                      </button>
                      <button
                        type="button"
                        aria-pressed={showEffectiveSeries}
                        onClick={() =>
                          setShowEffectiveSeries((prev) => (prev && !showRawSeries ? true : !prev))
                        }
                        className={cn(
                          "inline-flex items-center gap-1.5 rounded-[10px] px-2 py-1 text-[11px] focus-visible:ring-2 focus-visible:ring-ring font-medium transition-colors",
                          showEffectiveSeries
                            ? "bg-muted text-foreground"
                            : "bg-muted/40 text-muted-foreground hover:text-foreground"
                        )}
                      >
                        <span
                          aria-hidden="true"
                          className={cn(
                            "size-2 shrink-0 rounded-full",
                            showEffectiveSeries ? "bg-chart-2" : "border border-chart-2"
                          )}
                        />
                        有效
                      </button>
                    </div>
                  </CardAction>
                </CardHeader>
                <CardContent>
                  {initialSkeleton ? (
                    <Skeleton className="h-56 w-full" />
                  ) : (
                    <UsageTrendChart
                      points={trend}
                      showRaw={showRawSeries}
                      showEffective={showEffectiveSeries}
                      onHoverPoint={setHoveredTrend}
                    />
                  )}
                </CardContent>
              </Card>

              {/* 左侧下半排：模型消耗环形图 + 周内活跃节奏 */}
              <div className="grid flex-1 grid-cols-1 gap-5 sm:grid-cols-2">
                <Card className="flex flex-col gap-4 rounded-[var(--radius-2xl)] bg-[var(--surface-l2)] p-6 shadow-[var(--rc-elev-l2)] [--card-spacing:0px]">
                  <CardHeader>
                    <CardTitle className="text-sm">模型消耗占比</CardTitle>
                    <CardDescription className="text-xs">按本周期原始 Token 占比</CardDescription>
                  </CardHeader>
                  <CardContent className="flex flex-1 items-center">
                    {initialSkeleton ? (
                      <Skeleton className="h-28 w-full" />
                    ) : (
                      <div className="w-full">
                        <UsageModelDonutChart models={analytics?.rankings?.models ?? []} />
                      </div>
                    )}
                  </CardContent>
                </Card>

                <Card className="flex flex-col gap-4 rounded-[var(--radius-2xl)] bg-[var(--surface-l2)] p-6 shadow-[var(--rc-elev-l2)] [--card-spacing:0px]">
                  <CardHeader>
                    <CardTitle className="text-sm">周内活跃节奏</CardTitle>
                    <CardDescription className="text-xs">近一年周一至周日累计分布</CardDescription>
                  </CardHeader>
                  <CardContent className="flex-1">
                    {initialSkeleton ? (
                      <Skeleton className="h-28 w-full" />
                    ) : (
                      <UsageWeekdayChart days={dailyActivity} />
                    )}
                  </CardContent>
                </Card>
              </div>
            </div>

            <Card className="flex h-full flex-col gap-5 rounded-[var(--radius-2xl)] bg-[var(--surface-l2)] p-6 shadow-[var(--rc-elev-l2)] [--card-spacing:0px]">
              <CardHeader>
                <CardTitle>构成与分布</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-1 flex-col gap-5">
                {initialSkeleton ? (
                  <div className="flex flex-col gap-3">
                    <Skeleton className="h-3 w-full" />
                    <Skeleton className="h-16 w-full" />
                    <Skeleton className="h-20 w-full" />
                  </div>
                ) : (
                  <>
                    {/* Token 构成堆叠条 */}
                    {breakdownSegments.length > 0 && (
                      <div className="flex flex-col gap-2.5">
                        <div className="flex h-2 w-full overflow-hidden rounded-full bg-muted">
                          {breakdownSegments.map((seg) =>
                            seg.pct > 0 ? (
                              <span
                                key={seg.key}
                                className={cn("h-full", seg.color)}
                                style={{ width: `${Math.max(seg.pct, 0.8)}%` }}
                              />
                            ) : null
                          )}
                        </div>
                        <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
                          {breakdownSegments.map((seg) => (
                            <div key={seg.key} className="flex items-center justify-between gap-1.5">
                              <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
                                <span className={cn("size-2 shrink-0 rounded-full", seg.color)} />
                                <span className="truncate">{seg.label}</span>
                              </span>
                              <span
                                data-i18n-ignore="true"
                                className="shrink-0 font-mono text-[11px] font-medium tabular-nums"
                              >
                                {formatCompactTokens(seg.value)}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* 来源分布（普通会话 / 群协作 / 小助手 / 已删除历史会话） */}
                    {sourceBreakdown.length > 0 && (
                      <div className="flex flex-col gap-2.5">
                        <div className="flex items-center justify-between text-xs text-muted-foreground">
                          <span>来源分布</span>
                          <span data-i18n-ignore="true" className="font-mono tabular-nums">
                            {periodSessions}
                          </span>
                        </div>
                        <div className="flex flex-col gap-2.5">
                          {sourceBreakdown.map((row) => (
                            <div key={row.id} className="flex flex-col gap-1">
                              <div className="flex items-center justify-between gap-2 text-xs">
                                <span className="flex min-w-0 items-center gap-1.5 font-medium">
                                  <span className="truncate">{t(row.label)}</span>
                                  <span
                                    data-i18n-ignore="true"
                                    className="shrink-0 font-mono text-[11px] font-normal text-muted-foreground tabular-nums"
                                  >
                                    {row.sessionCount}
                                  </span>
                                </span>
                                <span
                                  data-i18n-ignore="true"
                                  className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums"
                                >
                                  {formatCompactTokens(row.rawTokens)} · {row.sharePercent.toFixed(1)}%
                                </span>
                              </div>
                              <Progress value={Math.min(100, Math.max(0, row.sharePercent || 0))} />
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Provider 占比 */}
                    <div className="flex flex-col gap-2.5">
                      <div className="flex items-center justify-between text-xs text-muted-foreground">
                        <span>模型源分布</span>
                        <span data-i18n-ignore="true" className="font-mono tabular-nums">
                          {providerBreakdown.length}
                        </span>
                      </div>
                      {providerBreakdown.length === 0 ? (
                        <p className="text-xs text-muted-foreground">当前周期暂无模型源用量明细。</p>
                      ) : (
                        <div className="flex flex-col gap-2.5">
                          {providerBreakdown.map((row) => (
                            <div key={row.id} className="flex flex-col gap-1">
                              <div className="flex items-center justify-between gap-2 text-xs">
                                <span data-i18n-ignore="true" className="truncate font-medium">
                                  {usageProviderLabel(row, t)}
                                </span>
                                <span
                                  data-i18n-ignore="true"
                                  className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums"
                                >
                                  {formatCompactTokens(row.rawTokens)} · {row.sharePercent.toFixed(1)}%
                                </span>
                              </div>
                              <Progress value={Math.min(100, Math.max(0, row.sharePercent || 0))} />
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </>
                )}
              </CardContent>
            </Card>
          </div>

          {/* 第 3 层：年度活跃热力图 */}
          <Card className="gap-4 rounded-[var(--radius-2xl)] bg-[var(--surface-l2)] p-6 shadow-[var(--rc-elev-l2)] [--card-spacing:0px]">
            <CardHeader>
              <CardTitle>年度活跃分布</CardTitle>
              <CardDescription>
                {hoveredDay ? (
                  <span data-i18n-ignore="true" className="font-mono text-xs text-foreground tabular-nums">
                    {hoveredDay.date} · {t("原始")} {formatCompactTokens(hoveredDay.rawTokens)} ·{" "}
                    {t("有效")} {formatCompactTokens(hoveredDay.effectiveTokens)} ·{" "}
                    {isEnglish ? `${hoveredDay.sessionCount} sessions` : `${hoveredDay.sessionCount} 会话`}
                  </span>
                ) : isEnglish ? (
                  <span data-i18n-ignore="true">
                    <span className="font-mono tabular-nums">{activeDaysCount}</span> active{" "}
                    {activeDaysCount === 1 ? "day" : "days"} in the past year · hover any day for
                    details
                  </span>
                ) : (
                  <span>
                    近一年共{" "}
                    <span data-i18n-ignore="true" className="font-mono tabular-nums">
                      {activeDaysCount}
                    </span>{" "}
                    个活跃日，悬停任意日期查看当日详情
                  </span>
                )}
              </CardDescription>
            </CardHeader>
            <CardContent>
              {initialSkeleton ? (
                <Skeleton className="h-28 w-full" />
              ) : (
                <UsageActivityHeatmap days={dailyActivity} onHoverDay={setHoveredDay} />
              )}
            </CardContent>
          </Card>

          {/* 第 4 层：多维排行榜与上下文压力 */}
          <Card className="rounded-[var(--radius-2xl)] bg-[var(--surface-l2)] p-6 shadow-[var(--rc-elev-l2)] [--card-spacing:0px]">
            <Tabs defaultValue="models" className="gap-4">
              <CardHeader className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle>消耗排行与上下文压力</CardTitle>
                <CardAction className="min-w-0 max-w-full overflow-x-auto">
                  <TabsList>
                    <TabsTrigger value="models">模型</TabsTrigger>
                    <TabsTrigger value="workspaces">工作区</TabsTrigger>
                    <TabsTrigger value="providers">模型源</TabsTrigger>
                    <TabsTrigger value="sessions">高耗会话</TabsTrigger>
                    <TabsTrigger value="pressure">上下文压力</TabsTrigger>
                  </TabsList>
                </CardAction>
              </CardHeader>
              <CardContent>
                {initialSkeleton ? (
                  <Skeleton className="h-44 w-full" />
                ) : (
                  <>
                    <TabsContent value="models">
                      <RankingTable
                        rows={analytics?.rankings?.models ?? []}
                        nameLabel="模型"
                        emptyTitle="暂无模型消耗记录"
                      />
                    </TabsContent>
                    <TabsContent value="workspaces">
                      <RankingTable
                        rows={analytics?.rankings?.workspaces ?? []}
                        nameLabel="工作区"
                        emptyTitle="暂无工作区消耗记录"
                      />
                    </TabsContent>
                    <TabsContent value="providers">
                      <RankingTable
                        isProvider
                        rows={analytics?.rankings?.providers ?? []}
                        nameLabel="模型源"
                        emptyTitle="暂无模型源消耗记录"
                      />
                    </TabsContent>
                    <TabsContent value="sessions">
                      <RankingTable
                        rows={analytics?.rankings?.sessions ?? []}
                        nameLabel="会话"
                        emptyTitle="暂无会话消耗记录"
                      />
                    </TabsContent>
                    <TabsContent value="pressure">
                      {contextPressureRows.length === 0 ? (
                        <Empty className="border-0 py-10">
                          <EmptyHeader>
                            <EmptyTitle className="text-sm">暂无上下文压力记录</EmptyTitle>
                            <EmptyDescription>活跃会话触发上下文占用统计后会在此呈现。</EmptyDescription>
                          </EmptyHeader>
                        </Empty>
                      ) : (
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>会话</TableHead>
                              <TableHead className="w-36">模型</TableHead>
                              <TableHead className="w-36 text-right">已用 / 窗口</TableHead>
                              <TableHead className="w-24 text-right">占用率</TableHead>
                              <TableHead className="hidden w-32 md:table-cell">水位</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {contextPressureRows.map((row) => (
                              <TableRow key={row.sessionId}>
                                <TableCell className="max-w-xs">
                                  <div className="flex min-w-0 flex-col">
                                    <span data-i18n-ignore="true" className="truncate font-medium">
                                      {row.title || row.sessionId}
                                    </span>
                                    {row.workspacePath && (
                                      <span
                                        data-i18n-ignore="true"
                                        className="truncate font-mono text-[11px] text-muted-foreground"
                                      >
                                        {row.workspacePath}
                                      </span>
                                    )}
                                  </div>
                                </TableCell>
                                <TableCell
                                  data-i18n-ignore="true"
                                  className="truncate font-mono text-xs text-muted-foreground"
                                >
                                  {row.modelLabel || "--"}
                                </TableCell>
                                <TableCell
                                  data-i18n-ignore="true"
                                  className="text-right font-mono text-xs tabular-nums"
                                >
                                  {formatCompactTokens(row.totalTokens)} /{" "}
                                  {formatCompactTokens(row.modelContextWindow)}
                                </TableCell>
                                <TableCell className="text-right">
                                  {row.tone === "risk" || row.tone === "attention" ? (
                                    <Badge
                                      variant={row.tone === "risk" ? "danger" : "warning"}
                                      data-i18n-ignore="true"
                                      className="font-mono tabular-nums"
                                    >
                                      {row.usedPercent.toFixed(0)}%
                                    </Badge>
                                  ) : (
                                    <span
                                      data-i18n-ignore="true"
                                      className="font-mono text-xs text-muted-foreground tabular-nums"
                                    >
                                      {row.usedPercent.toFixed(0)}%
                                    </span>
                                  )}
                                </TableCell>
                                <TableCell className="hidden md:table-cell">
                                  <Progress value={Math.min(100, Math.max(0, row.usedPercent))} />
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      )}
                    </TabsContent>
                  </>
                )}
              </CardContent>
            </Tabs>
          </Card>
        </div>
      </ScrollArea>}
    </div>
  )
}
