import { useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Sculpture } from "./badges/v3/sculpture"
import { RankEmblemIcon } from "./badges/v3/rank-emblem-icon"
import { FlowingCrownIcon } from "./badges/v3/flowing-crown-icon"
import { LeaderboardAvatar } from "./leaderboard-avatar"
import { HonorInspectPopover } from "./leaderboard-honors"
import { cn } from "@/lib/utils"
import type { Board, RankRow, Stats } from "@/lib/leaderboard-api"
import { cachePercent, pageCount } from "@/lib/leaderboard"
import { formatCompactTokens as compact } from "@/lib/usage-tokens"
import { useI18n } from "@/lib/i18n"

const RANK_METALS = [
  "text-[#9A6B16] dark:text-[#E8C168]",
  "text-[#5F6670] dark:text-[#C4CBD4]",
  "text-[#9A552E] dark:text-[#D6986E]",
]

/** 兼容导出：供外部引用或测试复用的开发者身份徽章行（突破 size <= 24）。 */
export function Developer({
  user,
  top = false,
}: {
  top?: boolean
  user: Stats | RankRow
}) {
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <LeaderboardAvatar
        user={user}
        top={top}
        className={top ? "size-10" : "size-9"}
      />
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <bdi
          data-i18n-ignore="true"
          className="truncate font-medium text-foreground"
          title={user.displayName}
        >
          {user.displayName}
        </bdi>
        {"rankTierId" in user && (
          <RankEmblemIcon
            id={user.rankTierId}
            name={user.rankTierName}
            warning={user.rankWarning}
            size={32}
          />
        )}
        {user.heldCrownIds?.slice(0, 4).map((id) => (
          <FlowingCrownIcon id={id} key={id} size={28} />
        ))}
        {user.equippedBadges.slice(0, 3).map((m) => (
          <Sculpture
            size={28}
            stage={m.stage}
            key={m.id}
            id={m.id}
            name={m.name}
          />
        ))}
      </div>
    </div>
  )
}

function TopPodiumCard({
  row,
  totalTopCount,
  isFocused,
  myRef,
}: {
  row: RankRow
  totalTopCount: number
  isFocused: boolean
  myRef?: React.Ref<HTMLElement>
}) {
  const { t } = useI18n()
  const isFirst = row.rank === 1
  const emblemSize = isFirst ? 72 : 56
  const icons = [
    ...row.heldCrownIds.map((id) => (
      <FlowingCrownIcon key={id} id={id} size={32} />
    )),
    ...row.equippedBadges.map((m) => (
      <Sculpture key={m.id} id={m.id} name={m.name} stage={m.stage} size={32} />
    )),
  ]
  // 只调整视觉顺序，读屏与键盘仍按名次遍历。
  return (
    <article
      ref={row.isMe ? myRef : undefined}
      className={cn(
        "relative min-w-0 rounded-2xl bg-card shadow-xs",
        totalTopCount === 3 &&
          (isFirst ? "order-2" : row.rank === 2 ? "order-1" : "order-3"),
        !isFirst && "mt-3",
        isFocused && "ring-2 ring-primary/45"
      )}
    >
      <span
        aria-hidden
        className={cn(
          "absolute top-0 left-[32%] h-[2.5px] w-[36%] rounded-full bg-current",
          RANK_METALS[row.rank - 1]
        )}
      />
      <HonorInspectPopover user={row}>
        <button
          type="button"
          className="flex h-full w-full flex-col items-center gap-2 rounded-2xl px-1 py-4 hover:bg-accent/45 sm:px-4"
        >
          <span
            className={cn(
              "grid place-items-center",
              isFirst ? "h-[72px]" : "h-[60px]"
            )}
          >
            <RankEmblemIcon
              id={row.rankTierId}
              warning={row.rankWarning}
              name={row.rankTierName}
              size={emblemSize}
            />
          </span>
          <span className="flex w-full items-center justify-center gap-1 text-xs font-semibold sm:text-sm">
            <span className={cn("tabular-nums", RANK_METALS[row.rank - 1])}>
              #{row.rank}
            </span>
            <bdi
              data-i18n-ignore="true"
              title={row.displayName}
              className="truncate"
            >
              {row.displayName}
            </bdi>
            {row.isMe && (
              <span className="shrink-0 text-xs text-primary">{t("我")}</span>
            )}
          </span>
          <strong
            className="max-w-full truncate font-mono text-sm tabular-nums sm:text-lg"
            title={row.totalTokens.toLocaleString()}
          >
            {compact(row.totalTokens)}
          </strong>
          <span className="mt-auto flex h-8 w-full items-center justify-center gap-1">
            {icons.slice(0, 3).map((icon, i) => (
              <span
                key={icon.key}
                className={cn("min-w-0", i === 2 && "hidden sm:block")}
              >
                {icon}
              </span>
            ))}
            {icons.length > 2 && (
              <span className="text-xs tabular-nums sm:hidden">
                +{icons.length - 2}
              </span>
            )}
            {icons.length > 3 && (
              <span className="hidden text-xs tabular-nums sm:inline">
                +{icons.length - 3}
              </span>
            )}
          </span>
        </button>
      </HonorInspectPopover>
    </article>
  )
}

function MainBoardRow({
  row,
  maxTokens,
  isFocused,
  myRef,
}: {
  row: RankRow
  maxTokens: number
  isFocused: boolean
  myRef?: React.Ref<HTMLDivElement>
}) {
  const { t } = useI18n()
  const rate = row.cacheHitRate
  const ratio = Math.min(1, row.totalTokens / Math.max(1, maxTokens))
  const crowns = row.heldCrownIds.slice(0, 4)
  const badges = row.equippedBadges.slice(0, 3)

  // 组装下行荣誉列表，窄屏最多直显 2 枚，超出折叠为 +N（点击弹全量 56px 检视浮层）
  const honorItems: Array<
    | { kind: "crown"; id: RankRow["heldCrownIds"][number] }
    | { kind: "badge"; id: string; name: string; stage?: number }
  > = [
    ...crowns.map((id) => ({ kind: "crown" as const, id })),
    ...badges.map((b) => ({
      kind: "badge" as const,
      id: b.id,
      name: b.name,
      stage: b.stage,
    })),
  ]
  const mobileOverflow = Math.max(0, honorItems.length - 2)

  return (
    <div
      ref={row.isMe ? myRef : undefined}
      className={cn(
        "relative flex min-h-[74px] items-center gap-2 border-b border-border/70 px-3 py-3 transition-colors last:border-b-0 sm:gap-3 sm:px-4",
        row.isMe
          ? "bg-[color-mix(in_srgb,var(--brand-dot)_6%,var(--card))] shadow-[inset_3px_0_0_var(--brand-dot)] dark:bg-[color-mix(in_srgb,var(--brand-dot)_10%,var(--card))]"
          : "hover:bg-accent/45",
        isFocused &&
          "ring-2 ring-primary/45 ring-inset motion-reduce:transition-none"
      )}
    >
      {/* 排名列：固定 28px 等宽 */}
      <div className="w-7 shrink-0 text-center font-mono text-sm font-medium text-muted-foreground tabular-nums">
        {String(row.rank).padStart(2, "0")}
      </div>

      {/* 身份与双行荣誉列 */}
      <HonorInspectPopover user={row}>
        <button
          type="button"
          className="flex min-h-11 min-w-0 flex-1 flex-col justify-center gap-1.5 rounded-lg text-left"
        >
          <span className="flex w-full min-w-0 items-center gap-2.5">
            <LeaderboardAvatar user={row} top={false} className="size-8" />
            <bdi
              data-i18n-ignore="true"
              title={row.displayName}
              className="min-w-0 truncate text-sm font-medium text-foreground"
            >
              {row.displayName}
            </bdi>
            {row.isMe && (
              <span className="shrink-0 rounded-md bg-accent px-1.5 py-0.5 text-[11px] font-medium text-foreground">
                {t("我")}
              </span>
            )}
            <span className="shrink-0">
              <RankEmblemIcon
                id={row.rankTierId}
                name={row.rankTierName}
                warning={row.rankWarning}
                size={32}
              />
            </span>
          </span>

          {honorItems.length > 0 && (
            <span className="inline-flex max-w-full flex-wrap items-center gap-1.5 sm:ml-[42px] sm:max-w-[calc(100%-42px)]">
              {honorItems.map((item, idx) => {
                const hideOnMobile = idx >= 2
                return (
                  <span
                    key={`${item.kind}:${item.id}`}
                    className={cn(
                      "inline-flex items-center",
                      hideOnMobile && "hidden sm:inline-flex"
                    )}
                  >
                    {idx === crowns.length && crowns.length > 0 && (
                      <span
                        aria-hidden="true"
                        className="mr-1.5 size-1 rounded-full bg-border"
                      />
                    )}
                    {item.kind === "crown" ? (
                      <FlowingCrownIcon id={item.id} size={28} />
                    ) : (
                      <Sculpture
                        id={item.id}
                        name={item.name}
                        stage={item.stage}
                        size={28}
                      />
                    )}
                  </span>
                )
              })}
              {mobileOverflow > 0 && (
                <span className="inline-flex h-6 items-center rounded-md bg-muted px-1.5 font-mono text-[11px] text-muted-foreground tabular-nums sm:hidden">
                  +{mobileOverflow}
                </span>
              )}
            </span>
          )}
        </button>
      </HonorInspectPopover>

      <div aria-hidden className="absolute inset-x-4 bottom-0 h-0.5">
        <div
          className={cn(
            "h-full origin-left rounded-full",
            row.isMe ? "bg-primary/45" : "bg-foreground/10"
          )}
          style={{ transform: `scaleX(${ratio})` }}
        />
      </div>
      {/* 右对齐固定数值列 */}
      <div className="flex shrink-0 items-center gap-3 text-right tabular-nums sm:gap-5">
        <div
          className="w-[86px] sm:w-[118px]"
          title={row.totalTokens.toLocaleString()}
        >
          <div className="font-mono text-sm font-semibold text-foreground">
            {compact(row.totalTokens)}
          </div>
        </div>

        <div
          className={cn(
            "hidden w-[76px] font-mono text-xs sm:block",
            rate != null && rate >= 0.7
              ? "text-success-foreground"
              : rate != null && rate < 0.4
                ? "text-warning-foreground"
                : "text-muted-foreground"
          )}
        >
          {cachePercent(rate)}
        </div>

        <div className="hidden w-[68px] font-mono text-xs text-muted-foreground md:block">
          {row.streakDays ? `${row.streakDays} ${t("天")}` : "--"}
        </div>
      </div>
    </div>
  )
}

export function LeaderboardTable({
  board,
  go,
  locate,
  locateTick = 0,
  children,
}: {
  children: React.ReactNode
  board: Board
  go: (page: number) => void
  locate: boolean
  locateTick?: number
}) {
  const { t } = useI18n()
  const myElementRef = useRef<HTMLElement | null>(null)
  const [focusedMe, setFocusedMe] = useState(false)

  useEffect(() => {
    if (!locate) return
    const target = myElementRef.current
    if (!target) return
    target.scrollIntoView({
      block: "center",
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
    })
    setFocusedMe(true)
    const timer = window.setTimeout(() => setFocusedMe(false), 1200)
    return () => window.clearTimeout(timer)
  }, [board, locate, locateTick])

  const pages = pageCount(board.publicCount)
  const isFirstPage = board.page === 1
  const topRows = isFirstPage ? board.items.filter((row) => row.rank <= 3) : []
  const mainRows = isFirstPage
    ? board.items.filter((row) => row.rank > 3)
    : board.items

  const empty = !board.items.length && (
    <div className="rounded-[var(--radius-2xl)] bg-[var(--surface-l2)] px-6 py-12 text-center text-sm text-muted-foreground shadow-[var(--rc-elev-l2)]">
      {t("暂无公开排名")}
    </div>
  )

  return (
    <div className="flex flex-col gap-6">
      {/* 首屏领奖台，翻页后仅保留常规榜单。 */}
      {topRows.length > 0 && (
        <section
          aria-label={t("前三名席位")}
          className={cn(
            "grid gap-2 sm:gap-4",
            topRows.length === 1 && "mx-auto w-full max-w-md grid-cols-1",
            topRows.length === 2 && "mx-auto w-full max-w-3xl grid-cols-2",
            topRows.length >= 3 && "grid-cols-3"
          )}
        >
          {topRows.map((row) => (
            <TopPodiumCard
              key={row.rank}
              row={row}
              totalTopCount={topRows.length}
              isFocused={focusedMe && row.isMe}
              myRef={(el) => {
                if (row.isMe) myElementRef.current = el
              }}
            />
          ))}
        </section>
      )}

      {children}
      {empty}
      {mainRows.length > 0 && (
        <section className="overflow-hidden rounded-[var(--radius-2xl)] bg-[var(--surface-l2)] shadow-[var(--rc-elev-l2)]">
          <div className="flex h-10 items-center gap-2 border-b border-border/70 px-3 text-xs text-muted-foreground sm:gap-3 sm:px-4">
            <div className="w-7 shrink-0 text-center">{t("排名")}</div>
            <div className="min-w-0 flex-1">{t("开发者")}</div>
            <div className="flex shrink-0 items-center gap-3 text-right sm:gap-5">
              <div className="w-[86px] sm:w-[118px]">{t("总 Token")}</div>
              <div className="hidden w-[76px] sm:block">{t("缓存命中")}</div>
              <div className="hidden w-[68px] md:block">{t("连胜")}</div>
            </div>
          </div>

          <div>
            {mainRows.map((row) => (
              <MainBoardRow
                key={row.rank}
                row={row}
                maxTokens={board.maxTokensInBoard}
                isFocused={focusedMe && row.isMe}
                myRef={(el) => {
                  if (row.isMe) myElementRef.current = el
                }}
              />
            ))}
          </div>
        </section>
      )}

      {/* 分页条 */}
      {pages > 1 && (
        <div className="flex items-center justify-center gap-4 text-sm tabular-nums">
          <Button
            variant="secondary"
            size="sm"
            disabled={board.page <= 1}
            onClick={() => go(board.page - 1)}
          >
            {t("上一页")}
          </Button>
          <span className="font-mono text-xs text-muted-foreground">
            {board.page} / {pages}
          </span>
          <Button
            variant="secondary"
            size="sm"
            disabled={board.page >= pages}
            onClick={() => go(board.page + 1)}
          >
            {t("下一页")}
          </Button>
        </div>
      )}
    </div>
  )
}
