import { useEffect, useState } from "react"
import { AlertTriangleIcon, SnowflakeIcon } from "lucide-react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "./ui/dialog"
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover"
import { Button } from "./ui/button"
import { toast } from "./ui/toast"
import { Sculpture } from "./badges/v3/sculpture"
import { RankEmblemIcon } from "./badges/v3/rank-emblem-icon"
import { FlowingCrownIcon } from "./badges/v3/flowing-crown-icon"
import { LeaderboardAvatar } from "./leaderboard-avatar"
import {
  leaderboardApi,
  type CrownId,
  type RankRow,
  type CrownStripItem,
  type Period,
  type RankStatusSummary,
  type RankTierId,
  type Stats,
} from "@/lib/leaderboard-api"
import { cachePercent, numeral, remainingTime } from "@/lib/leaderboard"
import { formatCompactTokens as compact } from "@/lib/usage-tokens"
import { GatewayApiError } from "@/lib/gateway-api"
import { useI18n } from "@/lib/i18n"

const STANDARDS: Array<[RankTierId, string, string]> = [
  ["tier_origin", "启程", "初始段位"],
  ["tier_craftsman_ti", "精工", "≥ 1B"],
  ["tier_artisan_bronze", "匠师", "≥ 5B · 前 45%"],
  ["tier_chief_obsidian", "首席", "≥ 15B · 前 18%"],
  ["tier_grandmaster_vermilion", "宗师", "≥ 40B · 前 5%"],
  ["tier_singularity_gold", "奇点", "≥ 100B · 前 1% · 前 10 名"],
]

const CROWN_NAMES: Record<CrownId, string> = {
  crown_daily_sovereign: "当日算力王冠",
  crown_weekly_consul: "周榜执政官",
  crown_efficiency_apex: "效率之巅",
  crown_eternal_torch: "不熄火炬",
}

const PERIOD_LABELS: Record<Period, string> = {
  today: "今日用量",
  week: "本周用量",
  all: "累计用量",
}

export interface RankPanelMeSummary extends Stats {
  publicOptIn: boolean
  rank: number | null
  simulatedRank: number | null
  beatPercent: number | null
  gapToAbove: number | null
  rankStatus?: RankStatusSummary | null
}

/** 点击荣誉展台 / 主榜荣誉行 / +N 时展开的 56px 立体徽章检视浮层。 */
export function HonorInspectPopover({
  user,
  children,
}: {
  user: RankRow
  children: React.ReactElement
}) {
  const { t } = useI18n()
  const {
    displayName,
    rankTierId,
    rankTierName,
    rankWarning,
    heldCrownIds,
    equippedBadges,
  } = user
  return (
    <Popover>
      <PopoverTrigger render={children} />
      <PopoverContent
        align="start"
        side="top"
        className="max-h-[80dvh] w-80 max-w-[calc(100vw-24px)] overflow-auto rounded-2xl p-4"
      >
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2 border-b border-border/70 pb-2">
            <LeaderboardAvatar user={user} top={false} />
            <bdi
              data-i18n-ignore
              className="flex-1 truncate text-sm font-semibold text-foreground"
            >
              {displayName}
            </bdi>
            <span className="shrink-0 text-[11px] text-muted-foreground">
              {t("荣誉检视")}
            </span>
          </div>

          <div className="grid grid-cols-3 gap-x-2 gap-y-4 text-center text-xs wrap-anywhere">
            {rankTierId && (
              <div className="flex flex-col items-center gap-1">
                <RankEmblemIcon
                  id={rankTierId}
                  name={rankTierName}
                  warning={rankWarning}
                  size={56}
                />
                {t(rankTierName || "当前段位")}
                {rankWarning && (
                  <span className="text-warning-foreground">
                    {t("保级预警")}
                  </span>
                )}
              </div>
            )}
            {heldCrownIds.map((cid) => (
              <div key={cid} className="flex flex-col items-center gap-1">
                <FlowingCrownIcon id={cid} size={56} />
                {t(CROWN_NAMES[cid] || "持有流动王冠")}
              </div>
            ))}
            {equippedBadges.slice(0, 3).map((badge) => (
              <div key={badge.id} className="flex flex-col items-center gap-1">
                <Sculpture
                  id={badge.id}
                  name={badge.name}
                  stage={badge.stage}
                  size={56}
                />
                <span>
                  {t(badge.name)} {badge.stage ? numeral[badge.stage] : ""}
                </span>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap justify-between gap-1 text-xs text-muted-foreground tabular-nums">
            <span>
              {t("缓存命中")} {cachePercent(user.cacheHitRate)}
            </span>
            <span>
              {t("连胜")} {user.streakDays} {t("天")}
            </span>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}

/** 区块 1 · 个人荣耀 Hero 卡（L1 双栏浮面，72px 自由立体段位主角 + KPI + 48h 保级预警与休假冻结）。 */
export function RankPanel({
  rank,
  me,
  period,
  visible,
  disabled,
  received,
  refresh,
  onJoinPublic,
}: {
  rank: RankStatusSummary
  me?: RankPanelMeSummary | null
  period?: Period
  visible: boolean
  disabled: boolean
  received: number
  refresh: (next?: RankStatusSummary) => void
  onJoinPublic?: () => void
}) {
  const { t } = useI18n()
  const [mode, set] = useState<"rank" | "freeze" | null>(null)
  const [busy, saving] = useState(false)
  const [now, tick] = useState(Date.now)
  const { freeze, warning } = rank
  const duration = freeze.active
    ? freeze.remainingMs
    : warning?.active
      ? warning.remainingMs
      : 0

  useEffect(() => {
    if (duration <= 0) return
    const timer = setInterval(
      () => {
        tick(Date.now())
        if (Date.now() >= received + duration) {
          clearInterval(timer)
          refresh()
        }
      },
      Math.min(30000, duration)
    )
    return () => clearInterval(timer)
  }, [received, duration, refresh])

  const left = remainingTime(duration - Math.max(0, now - received))
  const progressRatio =
    rank.nextTierGapTokens != null
      ? Math.max(
          0,
          Math.min(
            1,
            rank.rolling7dTokens /
              Math.max(1, rank.rolling7dTokens + rank.nextTierGapTokens)
          )
        )
      : 1

  async function confirmFreeze() {
    if (busy || disabled || freeze.active || !freeze.quotaRemaining) return
    saving(true)
    try {
      const res = await leaderboardApi.freeze()
      refresh(res.rank)
      set(null)
    } catch (e) {
      toast.add({
        type: "error",
        title:
          e instanceof GatewayApiError && e.status === 409
            ? "冻结状态已变化，请查看剩余额度"
            : "未能确认冻结结果，请刷新查看",
      })
      set(null)
      refresh()
    } finally {
      saving(false)
    }
  }

  const periodMetricLabel = PERIOD_LABELS[period ?? "today"]
  const myRankText = visible
    ? me?.rank
      ? `#${me.rank}`
      : "--"
    : me?.simulatedRank
      ? `${t("模拟")} #${me.simulatedRank}`
      : "--"

  return (
    <section className="overflow-hidden rounded-[var(--radius-2xl)] bg-[var(--surface-l2)] shadow-[var(--rc-elev-l2)]">
      <div className="grid grid-cols-1 gap-5 px-5 py-5 sm:px-6 sm:py-[22px] lg:grid-cols-[minmax(0,1.08fr)_minmax(0,1fr)] lg:gap-0">
        {/* 左区：72px 自由立体段位主角台 */}
        <button
          type="button"
          onClick={() => set("rank")}
          className="group flex min-w-0 cursor-pointer items-center gap-4 rounded-xl text-left transition-colors hover:bg-accent/45 lg:pr-6"
        >
          <div className="shrink-0">
            <RankEmblemIcon
              id={rank.tierId}
              name={rank.tierName}
              warning={warning?.active}
              size={72}
            />
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <div className="flex flex-wrap items-baseline gap-2">
              <strong className="text-[20px] leading-tight font-semibold text-foreground">
                {rank.tierName}
              </strong>
              {!visible && (
                <span className="rounded-md bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                  {t("模拟段位")}
                </span>
              )}
              {rank.percentileTop != null && (
                <span className="font-mono text-xs text-muted-foreground tabular-nums">
                  {t("全网前")} {Number(rank.percentileTop.toFixed(1))}%
                </span>
              )}
            </div>

            {/* 4px 细进度条（仅 transform 过渡） */}
            <div className="h-1 w-full overflow-hidden rounded-full bg-muted">
              <div
                className="h-full w-full origin-left rounded-full bg-primary transition-transform duration-300 motion-reduce:transition-none"
                style={{ transform: `scaleX(${progressRatio})` }}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 font-mono text-xs text-muted-foreground tabular-nums">
              <span>
                {t("近 7 天")} {compact(rank.rolling7dTokens)}
              </span>
              <span>
                {rank.nextTierName && rank.nextTierGapTokens != null
                  ? t(
                      `距${rank.nextTierName}还差 ${compact(rank.nextTierGapTokens)}`
                    )
                  : t("已达最高段位")}
              </span>
            </div>
          </div>
        </button>

        {/* 右区：3 栏等宽 KPI + 个人 32px 佩戴预览 + 冻结/公开按钮 */}
        <div className="flex min-w-0 flex-col justify-between gap-4 border-t border-border/70 pt-4 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-6">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <div className="min-w-0">
              <div className="text-xs text-muted-foreground">
                {t("我的排名")}
              </div>
              <div className="mt-1 font-mono text-2xl leading-none font-semibold text-foreground tabular-nums">
                {myRankText}
              </div>
            </div>

            <div className="min-w-0">
              <div className="text-xs text-muted-foreground">
                {t(periodMetricLabel)}
              </div>
              <div className="mt-1 font-mono text-2xl leading-none font-semibold text-foreground tabular-nums">
                {me ? compact(me.totalTokens) : "--"}
              </div>
              {me?.beatPercent != null && (
                <div className="mt-1 font-mono text-[11.5px] text-muted-foreground tabular-nums">
                  {t("超越")} {me.beatPercent}%
                </div>
              )}
            </div>

            {visible && me && me.rank !== 1 && me.gapToAbove != null && (
              <div className="min-w-0">
                <div className="text-xs text-muted-foreground">
                  {t("距前一名")}
                </div>
                <div className="mt-1 font-mono text-2xl leading-none font-semibold text-foreground tabular-nums">
                  {compact(me.gapToAbove)}
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            {/* 个人 32px 流动王冠与佩戴勋章陈列 */}
            <div className="flex min-h-8 flex-wrap items-center gap-2">
              {me?.heldCrownIds?.slice(0, 4).map((cid) => (
                <FlowingCrownIcon key={cid} id={cid} size={32} />
              ))}
              {me?.equippedBadges?.slice(0, 3).map((badge) => (
                <Sculpture
                  key={badge.id}
                  id={badge.id}
                  name={badge.name}
                  stage={badge.stage}
                  size={32}
                />
              ))}
            </div>

            <div className="ml-auto shrink-0">
              {visible ? (
                freeze.active ? (
                  <span className="inline-flex items-center gap-1.5 rounded-lg bg-info-soft px-2.5 py-1.5 font-mono text-xs font-medium text-info-foreground tabular-nums">
                    <SnowflakeIcon className="size-3.5" />
                    <span>
                      {t("休假冻结中")} · {t("剩余")} {left}
                    </span>
                  </span>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={disabled || busy || !freeze.quotaRemaining}
                    onClick={() => set("freeze")}
                    className="tabular-nums"
                  >
                    <SnowflakeIcon
                      data-icon="inline-start"
                      className="size-3.5"
                    />
                    {t(`休假冻结 (剩余 ${freeze.quotaRemaining} 次)`)}
                  </Button>
                )
              ) : (
                onJoinPublic && (
                  <Button
                    type="button"
                    size="sm"
                    disabled={disabled}
                    onClick={onJoinPublic}
                  >
                    {t("加入公开榜")}
                  </Button>
                )
              )}
            </div>
          </div>
        </div>
      </div>

      {/* 条件底栏：48h 保级预警软底横幅 */}
      {warning?.active && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 border-t border-warning-border/50 bg-warning-soft px-5 py-3 text-xs text-warning-foreground sm:px-6"
        >
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <AlertTriangleIcon className="size-4 shrink-0" />
            <span className="min-w-0 leading-relaxed tabular-nums">
              <strong>
                {rank.tierName}
                {t("保级预警")} ·{" "}
                {freeze.active ? t("倒计时已暂停") : `${t("剩余")} ${left}`}
              </strong>
              {" · "}
              {warning.reason}
              {warning.gapTokens > 0 &&
                " " + t(`· 还差 ${compact(warning.gapTokens)}`)}
            </span>
          </div>
          {visible && !freeze.active && freeze.quotaRemaining > 0 && (
            <Button
              type="button"
              size="xs"
              variant="secondary"
              disabled={disabled || busy}
              onClick={() => set("freeze")}
              className="shrink-0"
            >
              {t("开启休假冻结")}
            </Button>
          )}
        </div>
      )}

      {/* 段位标准与赛季履历 / 休假冻结确认弹窗 */}
      <Dialog
        open={Boolean(mode)}
        onOpenChange={(v) => {
          if (!v && !busy) set(null)
        }}
      >
        <DialogContent className="max-h-[85dvh] overflow-auto border-0 bg-card ring-0 sm:max-w-md">
          {mode === "freeze" ? (
            <div className="space-y-4">
              <DialogTitle>{t("开启休假冻结？")}</DialogTitle>
              <DialogDescription className="tabular-nums">
                {t(
                  `本月剩余 ${freeze.quotaRemaining} / ${freeze.quotaTotal} 天`
                )}
              </DialogDescription>
              <p className="text-sm text-muted-foreground">
                {t(
                  "暂停保级倒计时和降段 24 小时。确认后立即扣除一天，不可撤回。"
                )}
              </p>
              <div className="flex justify-end gap-2">
                <Button
                  variant="ghost"
                  disabled={busy}
                  onClick={() => set(null)}
                >
                  {t("取消")}
                </Button>
                <Button
                  disabled={
                    busy || disabled || freeze.active || !freeze.quotaRemaining
                  }
                  onClick={() => void confirmFreeze()}
                >
                  {t("确认冻结")}
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex items-center gap-4">
                <RankEmblemIcon
                  id={rank.tierId}
                  name={rank.tierName}
                  warning={warning?.active}
                  size={64}
                />
                <div>
                  <DialogTitle>{rank.tierName}</DialogTitle>
                  <DialogDescription className="mt-1 tabular-nums">
                    {t("近 7 天")} {compact(rank.rolling7dTokens)}
                    {rank.percentileTop != null
                      ? ` · ${t("全网前")} ${Number(rank.percentileTop.toFixed(1))}%`
                      : ""}
                  </DialogDescription>
                </div>
              </div>

              <div className="space-y-1.5 rounded-xl bg-muted/55 p-3">
                {STANDARDS.map(([id, name, rule]) => (
                  <div
                    key={id}
                    className="flex items-center gap-3 py-1 text-sm"
                  >
                    <RankEmblemIcon id={id} name={name} size={40} />
                    <strong className="font-medium text-foreground">
                      {name}
                    </strong>
                    <span className="ml-auto text-right font-mono text-xs text-muted-foreground tabular-nums">
                      {rule}
                    </span>
                  </div>
                ))}
              </div>

              <div className="space-y-2">
                <h3 className="text-xs font-semibold text-muted-foreground">
                  {t("赛季履历")}
                </h3>
                {rank.seasonHistory.length > 0 ? (
                  <div className="space-y-1.5">
                    {rank.seasonHistory.map((s) => (
                      <div
                        className="flex items-center gap-2.5 rounded-xl bg-muted/45 px-3 py-2 text-sm tabular-nums"
                        key={s.month}
                      >
                        <span className="font-mono text-xs text-muted-foreground">
                          {s.month}
                        </span>
                        <RankEmblemIcon
                          id={s.peakTierId}
                          name={s.peakTierName}
                          size={32}
                        />
                        <span className="font-medium text-foreground">
                          {s.peakTierName}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    {t("暂无赛季记录")}
                  </p>
                )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </section>
  )
}

/** 区块 2 · 全服流动王冠区（4 列荣誉陈列卡，68px 立体雕塑主角，详情弹窗 112px）。 */
export function Crowns({ items }: { items: CrownStripItem[] }) {
  const { t } = useI18n()
  const [id, pick] = useState("")
  const detail = items.find((c) => c.id === id)
  if (!items.length) return null

  return (
    <section className="space-y-2.5">
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4 lg:gap-3.5">
        {items.map((c) => {
          const first = c.holders.find((h) => h.isMe) ?? c.holders[0]
          const isHolding = Boolean(c.myHistory?.holding || first?.isMe)
          return (
            <button
              key={c.id}
              type="button"
              onClick={() => pick(c.id)}
              className="group flex min-w-0 cursor-pointer flex-col rounded-[var(--radius-2xl)] bg-[var(--surface-l2)] p-4 text-left shadow-[var(--rc-elev-l2)] transition-[background-color,box-shadow] duration-[var(--rc-motion-micro)] motion-reduce:transition-none hover:bg-accent/55"
            >
              {/* 顶部居中 76px 自由立体流动王冠本体 */}
              <div className="flex h-[84px] items-center justify-center">
                <FlowingCrownIcon id={c.id} size={76} />
              </div>

              {/* 标题行 + 3 席轻标 */}
              <div className="mt-2 flex items-center justify-between gap-2">
                <strong className="text-[13px] font-semibold text-foreground">
                  {t(c.name)}
                </strong>
                {c.seats > 1 && (
                  <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">
                    {c.seats} {t("席")}
                  </span>
                )}
              </div>

              {/* 持有者行：24px 头像 + <bdi> 截断昵称 + 右对齐等宽指标 */}
              <div className="mt-2 flex min-h-6 items-center justify-between gap-2">
                {first ? (
                  <>
                    <div className="flex min-w-0 items-center gap-1.5">
                      <LeaderboardAvatar
                        top={false}
                        user={{ ...first, avatarUrl: first.avatarUrl ?? null }}
                        className="size-6"
                      />
                      <bdi
                        data-i18n-ignore
                        title={first.displayName}
                        className="truncate text-xs font-medium text-foreground"
                      >
                        {first.displayName}
                      </bdi>
                    </div>
                    <span className="shrink-0 font-mono text-xs text-muted-foreground tabular-nums">
                      {first.metricLabel}
                    </span>
                  </>
                ) : (
                  <span className="text-xs text-muted-foreground">
                    {t("虚位以待")}
                  </span>
                )}
              </div>

              {/* 争夺底条 */}
              <div className="mt-2.5 flex items-center gap-1.5 text-xs tabular-nums">
                {isHolding ? (
                  <>
                    <span className="size-1.5 shrink-0 rounded-full bg-success" />
                    <span className="rounded-full bg-success-soft px-2 py-0.5 font-medium text-success-foreground">
                      {t("持有中")}
                    </span>
                  </>
                ) : c.myHistory?.gapToSeatLabel ? (
                  <span className="truncate font-mono text-muted-foreground">
                    {t(`距入席还差 ${c.myHistory.gapToSeatLabel}`)}
                  </span>
                ) : (
                  <span className="text-muted-foreground">
                    {first ? t("点击查看详情") : t("虚位以待")}
                  </span>
                )}
              </div>
            </button>
          )
        })}
      </div>

      {detail && (
        <Dialog
          open
          onOpenChange={(v) => {
            if (!v) pick("")
          }}
        >
          <DialogContent className="max-h-[85dvh] overflow-auto border-0 bg-card ring-0 sm:max-w-md">
            <div className="flex flex-col items-center gap-2 pt-1 text-center">
              <FlowingCrownIcon id={detail.id} size={120} />
              <DialogTitle className="mt-1">{detail.name}</DialogTitle>
              <DialogDescription>{detail.ruleText}</DialogDescription>
            </div>

            <div className="mt-2 space-y-2">
              {!detail.holders.length && (
                <p className="py-4 text-center text-xs text-muted-foreground">
                  {t("虚位以待")}
                </p>
              )}
              {detail.holders.map((h) => (
                <div
                  className="flex items-center gap-2.5 rounded-xl bg-muted/55 px-3 py-2 text-sm tabular-nums"
                  key={h.slot}
                >
                  <span className="w-6 font-mono text-xs text-muted-foreground">
                    #{h.slot}
                  </span>
                  <LeaderboardAvatar
                    top={false}
                    user={{ ...h, avatarUrl: h.avatarUrl ?? null }}
                    className="size-7"
                  />
                  <bdi
                    data-i18n-ignore
                    className="min-w-0 flex-1 truncate font-medium text-foreground"
                  >
                    {h.displayName}
                  </bdi>
                  {h.isMe && (
                    <span className="shrink-0 rounded bg-accent px-1.5 py-0.5 text-[11px] font-medium">
                      {t("我")}
                    </span>
                  )}
                  <span className="shrink-0 font-mono text-xs text-muted-foreground">
                    {h.metricLabel}
                  </span>
                </div>
              ))}
            </div>

            {detail.myHistory && (
              <div className="mt-2 grid gap-1.5 rounded-xl bg-muted p-4 text-sm tabular-nums">
                <div className="flex items-center justify-between">
                  <strong className="text-xs font-semibold text-foreground">
                    {t("永久碑文")}
                  </strong>
                  {detail.myHistory.holding ? (
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-success-foreground">
                      <span className="size-1.5 rounded-full bg-success" />
                      {t("持有中")}
                    </span>
                  ) : detail.myHistory.gapToSeatLabel ? (
                    <span className="font-mono text-xs text-muted-foreground">
                      {t(`距入席还差 ${detail.myHistory.gapToSeatLabel}`)}
                    </span>
                  ) : null}
                </div>
                <span className="font-mono text-xs text-muted-foreground">
                  {t(
                    `曾持有 ${detail.myHistory.heldCount} 次 · 最长 ${detail.myHistory.bestDays} 天`
                  )}
                </span>
              </div>
            )}
          </DialogContent>
        </Dialog>
      )}
    </section>
  )
}
