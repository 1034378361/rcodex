import { AwardIcon, CrosshairIcon, RefreshCwIcon, SettingsIcon } from "lucide-react"
import { StatusDot } from "./ui/tag-meta"
import { useI18n } from "@/lib/i18n"
import {
  LeaderboardProfileDialog,
  RankPreview,
} from "./leaderboard-profile-dialog"
import { Crowns, RankPanel } from "./leaderboard-honors"
import { numeral, leaderboardVisibility, secondsLeft } from "@/lib/leaderboard"
import { useCallback, useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { toast } from "@/components/ui/toast"
import {
  leaderboardApi,
  type Board,
  type LostCrownEvent,
  type Period,
  type RankStatusSummary,
  type Showcase,
} from "@/lib/leaderboard-api"
import { GatewayApiError } from "@/lib/gateway-api"
import { TelemetrySettingsDialog } from "./telemetry-settings-card"
import { onLeaderboardChange, repairMissingAvatar } from "@/lib/leaderboard-profile"
import { BadgesShowcasePanel } from "./badges-showcase-panel"
import { LeaderboardTable } from "./leaderboard-table"

const PERIODS: Record<Period, string> = {
  today: "今日榜",
  week: "本周榜",
  all: "总榜",
}

function formatSyncAgo(iso?: string): string {
  if (!iso) return ""
  const ts = Date.parse(iso)
  if (!Number.isFinite(ts)) return ""
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000))
  if (diffSec < 60) return "刚刚同步"
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `${diffMin} 分钟前同步`
  const diffHour = Math.floor(diffMin / 60)
  if (diffHour < 24) return `${diffHour} 小时前同步`
  return `${Math.floor(diffHour / 24)} 天前同步`
}

function SyncButton({
  until,
  disabled,
  busy,
  sync,
}: {
  until: number
  disabled: boolean
  busy: boolean
  sync: () => void
}) {
  const { t } = useI18n()
  const [now, tick] = useState(() => Date.now())
  const left = secondsLeft(until, now)
  const counting = left > 0
  useEffect(() => {
    if (!counting) return
    const timer = setInterval(() => tick(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [counting])
  return (
    <Button
      size="sm"
      variant="secondary"
      className="font-mono tabular-nums"
      disabled={disabled || busy || counting}
      onClick={sync}
    >
      {busy ? <Spinner data-icon="inline-start" /> : <RefreshCwIcon data-icon="inline-start" className="size-3.5" />}
      {counting ? `${left}s` : t("立即同步")}
    </Button>
  )
}

export function LeaderboardPanel({
  gallery,
  openGallery,
}: {
  gallery: boolean
  openGallery: () => void
}) {
  const [received, stamp] = useState(0)
  const [board, setBoard] = useState<Board>()
  const [revision, reload] = useState(0)
  const refresh = useCallback((rank?: RankStatusSummary) => {
    if (rank) {
      stamp(Date.now())
      setBoard((prev) =>
        prev?.me ? { ...prev, me: { ...prev.me, rankStatus: rank } } : prev
      )
    }
    reload((v) => v + 1)
  }, [])
  const seen = useRef(new Set<string>())
  function notify(events: LostCrownEvent[] = []) {
    for (const event of events) {
      const key = event.crownId + event.lostAt
      if (seen.current.has(key)) continue
      seen.current.add(key)
      toast.add({
        type: "info",
        title: (
          <>
            {event.crownName} 易主 ·{" "}
            {event.takenByName && (
              <bdi data-i18n-ignore>{event.takenByName} · </bdi>
            )}
            差额 {event.gapLabel}
          </>
        ),
      })
    }
  }
  const [period, setPeriod] = useState<Period>("today")
  const [page, setPage] = useState(1)
  const [locate, setLocate] = useState(false)
  const [locateTick, setLocateTick] = useState(0)
  const [collection, setCollection] = useState<Showcase>()
  const [selected, select] = useState<string | null>(null)
  const { t } = useI18n()
  const [joining, setJoining] = useState<"disabled" | "private">()
  const [profile, setProfile] = useState(false)
  const [offline, setOffline] = useState(false)
  const [loading, setLoading] = useState(true)
  const pendingPins = useRef<Promise<void> | null>(null)
  const [pinning, setPinning] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [until, setUntil] = useState(0)

  useEffect(
    () =>
      onLeaderboardChange(() => {
        setBoard(undefined)
        setCollection(undefined)
        reload((v) => v + 1)
      }),
    []
  )
  const alive = useRef(false)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    async function load() {
      setLoading(true)
      setOffline(false)
      try {
        if (pendingPins.current) await pendingPins.current
        if (signal.aborted) return
        const result = await leaderboardApi.board(period, page, signal)
        if (signal.aborted) return
        if (!Array.isArray(result.items)) throw new Error()
        stamp(Date.now())
        setBoard(result)
        void repairMissingAvatar(result).catch(() => {})
        notify(result.lostCrowns)
        const deadline = Date.now() + 1000 * result.syncCooldownRemainingSec
        if (result.syncCooldownRemainingSec > 0)
          setUntil((prev) => Math.max(prev, deadline))
        if (!result.telemetryEnabled) setCollection(undefined)
        else if (gallery) {
          const data = await leaderboardApi.badges(signal)
          if (signal.aborted) return
          if (
            data.version !== 3 ||
            !Array.isArray(data.masteryBadges) ||
            !Array.isArray(data.challengeBadges)
          )
            throw new Error()
          setCollection(data)
        }
      } catch {
        if (!signal.aborted) setOffline(true)
      } finally {
        if (!signal.aborted) setLoading(false)
      }
    }
    void load()
    return () => controller.abort()
  }, [period, page, revision, gallery])

  function savePins(ids: string[]) {
    if (!pendingPins.current) pendingPins.current = persistPins(ids)
  }
  async function persistPins(ids: string[]) {
    setPinning(true)
    try {
      const result = await leaderboardApi.profile({ equippedBadgeIds: ids })
      setCollection(
        (prev) =>
          prev && { ...prev, equippedIds: result.profile.equippedBadgeIds }
      )
    } catch {
      if (alive.current)
        toast.add({ type: "error", title: "展示设置未保存，请重试" })
    } finally {
      pendingPins.current = null
      setPinning(false)
    }
  }

  async function sync() {
    if (syncing || Date.now() < until) return
    setSyncing(true)
    try {
      const res = await leaderboardApi.sync()
      if (!alive.current) return
      setUntil(Date.now() + 60000)
      reload((v) => v + 1)
      notify(res.lostCrowns)
      for (const item of res.newlyUnlockedBadges) {
        toast.add({
          type: "success",
          title:
            item.stage && item.id.startsWith("mastery_") ? (
              <>
                {item.name} 晋升至 {numeral[item.stage]} 阶
              </>
            ) : (
              <>解锁新徽章：{item.name}</>
            ),
          timeout: 6000,
          actionProps: {
            children: "点击查看",
            onClick: () => {
              if (alive.current) {
                select(item.id)
                openGallery()
              }
            },
          },
        })
      }
      if (!res.newlyUnlockedBadges.length)
        toast.add({ type: "success", title: "已同步" })
    } catch (err) {
      if (!alive.current) return
      if (err instanceof GatewayApiError && err.status === 429) {
        setUntil(Date.now() + 1000 * (Number(err.details?.retryAfterSec) || 60))
      } else toast.add({ type: "error", title: "同步失败，请重试" })
    } finally {
      if (alive.current) setSyncing(false)
    }
  }

  const current =
    board?.period === period && board.page === page ? board : undefined
  const me = current?.telemetryEnabled ? current.me : null
  const disabled = offline || loading || syncing || pinning

  function go(next: number, mine = false) {
    setLocate(mine)
    if (mine) setLocateTick((v) => v + 1)
    setPage(next)
  }

  const state = current && leaderboardVisibility(current)
  const syncAgo = formatSyncAgo(current?.updatedAt)

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 p-4 md:p-6">
      {offline && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-2xl bg-destructive-soft px-4 py-3 text-sm text-destructive-foreground"
        >
          <span>{t("暂时无法连接榜单服务")}</span>
          <Button size="sm" variant="secondary" onClick={() => reload((v) => v + 1)}>
            {t("重试")}
          </Button>
        </div>
      )}

      {(state === "locked" || state === "disabled") && (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-card px-5 py-3.5 text-sm tabular-nums">
          {state === "locked" ? (
            <StatusDot tone="muted">{t("匿名统计已由环境变量关闭")}</StatusDot>
          ) : (
            <>
              <span>
                {t(
                  gallery
                    ? "开启匿名统计后自动结算成就"
                    : "匿名统计已关闭，仅浏览公开榜"
                )}
              </span>
              <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-2">
                <Button size="sm" disabled={disabled} onClick={() => setJoining("disabled")}>
                  {t("开启并加入公开榜")}
                </Button>
                <Button
                  disabled={disabled}
                  size="sm"
                  variant="secondary"
                  onClick={() => setProfile(true)}
                >
                  {t("展示设置")}
                </Button>
              </div>
            </>
          )}
        </div>
      )}

      {!gallery && (
        <>
          {/* 顶栏控制条：周期切换 + 无框等宽统计 + 操作按钮 */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <ToggleGroup
                spacing={0}
                className="rounded-xl bg-muted p-1"
                value={[period]}
                onValueChange={(v) => {
                  if (v[0]) {
                    setPeriod(v[0] as Period)
                    go(1)
                  }
                }}
              >
                {Object.entries(PERIODS).map(([key, label]) => (
                  <ToggleGroupItem
                    className="rounded-lg text-xs text-muted-foreground aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-xs dark:aria-pressed:bg-accent"
                    key={key}
                    value={key}
                  >
                    {t(label)}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>

              {current && (
                <span className="font-mono text-xs text-muted-foreground tabular-nums">
                  {current.publicCount} {t("人公开")}
                  {syncAgo ? ` · ${t(syncAgo)}` : ""}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {current?.telemetryEnabled && (
                <SyncButton
                  key={until}
                  until={until}
                  busy={syncing}
                  disabled={disabled}
                  sync={sync}
                />
              )}
              {me?.publicOptIn && me.rank && me.rank <= 100 && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={disabled}
                  onClick={() => go(Math.ceil(me.rank! / 20), true)}
                >
                  <CrosshairIcon data-icon="inline-start" className="size-3.5" />
                  {t("定位到我")}
                </Button>
              )}
              {current?.telemetryEnabled && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={disabled}
                  onClick={openGallery}
                >
                  <AwardIcon data-icon="inline-start" className="size-3.5" />
                  {t("成就陈列馆")}
                </Button>
              )}
              {state && state !== "locked" && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={disabled}
                  onClick={() => setProfile(true)}
                >
                  <SettingsIcon data-icon="inline-start" className="size-3.5" />
                  {t("展示设置")}
                </Button>
              )}
            </div>
          </div>

          {/* 区块 1 · 个人荣耀 Hero 卡 */}
          {(state === "private" || state === "public") && me?.rankStatus && (
            <RankPanel
              rank={me.rankStatus}
              me={me}
              period={period}
              received={received}
              visible={me.publicOptIn}
              disabled={disabled}
              refresh={refresh}
              onJoinPublic={() => setJoining("private")}
            />
          )}

          {/* 区块 2 · 全服流动王冠区 */}
          <Crowns items={current?.crowns ?? []} />

          {/* 区块 3 + 4 · Top 席位焦点区与主榜列表区 */}
          {current && (
            <LeaderboardTable
              board={current}
              go={go}
              locate={locate}
              locateTick={locateTick}
            />
          )}
        </>
      )}

      {loading && (!current || (gallery && !collection)) && (
        <div
          role="status"
          className={
            gallery ? "grid grid-cols-2 gap-3 sm:grid-cols-3" : "grid gap-3"
          }
        >
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className={gallery ? "h-44 rounded-2xl" : "h-16 rounded-2xl"} />
          ))}
        </div>
      )}

      {gallery && current?.telemetryEnabled && collection && (
        <BadgesShowcasePanel
          data={collection}
          readOnly={disabled}
          selected={selected}
          select={select}
          update={savePins}
        />
      )}

      {/* 换头像会短暂清空榜单，刷新期间保留名片草稿和开启统计的授权范围。 */}
      {joining && (!current || state === joining) && (
        <LeaderboardProfileDialog
          editing={false}
          enableTelemetry={joining === "disabled"}
          previewHint={
            me && (me.simulatedRank != null || me.beatPercent != null) ? (
              <RankPreview
                today={period === "today"}
                rank={me.simulatedRank}
                percent={me.beatPercent}
              />
            ) : null
          }
          close={(saved) => {
            setJoining(undefined)
            if (saved) toast.add({ type: "success", title: t("已加入公开榜") })
          }}
        />
      )}
      {profile && <TelemetrySettingsDialog close={() => setProfile(false)} />}
    </div>
  )
}
