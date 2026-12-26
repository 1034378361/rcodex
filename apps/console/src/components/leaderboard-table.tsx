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
      <LeaderboardAvatar user={user} top={top} className={top ? "size-10" : "size-9"} />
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
          <Sculpture size={28} stage={m.stage} key={m.id} id={m.id} name={m.name} />
        ))}
      </div>
    </div>
  )
}

function TopPodiumCard({
  row,
  maxTokens,
  totalTopCount,
  isFocused,
  myRef,
}: {
  row: RankRow
  maxTokens: number
  totalTopCount: number
  isFocused: boolean
  myRef?: React.Ref<HTMLElement>
}) {
  const { t } = useI18n()
  const isFirst = row.rank === 1
  const emblemSize = isFirst ? 56 : 48
  const shelfBadgeSize = isFirst ? 34 : 32
  const rate = row.cacheHitRate
  const ratio = Math.min(1, row.totalTokens / Math.max(1, maxTokens))
  const hasShelfHonors = row.heldCrownIds.length > 0 || row.equippedBadges.length > 0

  // 3 人时桌面端采用 CSS order 实现 2-1-3 中轴排布，DOM 与键盘 Tab 保持 1 → 2 → 3
  const orderClass =
    totalTopCount === 3
      ? row.rank === 1
        ? "lg:order-2 lg:-mt-3"
        : row.rank === 2
          ? "lg:order-1 lg:mt-3"
          : "lg:order-3 lg:mt-3"
      : ""

  return (
    <article
      ref={row.isMe ? myRef : undefined}
      className={cn(
        "relative flex min-w-0 flex-col justify-between gap-4 overflow-hidden rounded-2xl bg-card p-5 transition-colors",
        orderClass,
        row.isMe &&
          "bg-[color-mix(in_srgb,var(--brand-dot)_6%,var(--card))] shadow-[inset_3px_0_0_var(--brand-dot)] dark:bg-[color-mix(in_srgb,var(--brand-dot)_10%,var(--card))]",
        isFocused && "ring-2 ring-primary/45 motion-reduce:transition-none"
      )}
    >
      {/* Top 1 极细 2px 暖金顶眉线 */}
      {isFirst && (
        <span
          aria-hidden="true"
          className="absolute inset-x-0 top-0 h-[2px] bg-[#9A6B16]/75 dark:bg-[#E8C168]/80"
        />
      )}

      {/* 眉标：大号等宽金属序号 + 我 + 56px/48px 自由立体段位纹章 */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          <span
            className={cn(
              "font-mono text-2xl leading-none font-semibold tabular-nums",
              RANK_METALS[row.rank - 1]
            )}
          >
            {String(row.rank).padStart(2, "0")}
          </span>
          {row.isMe && (
            <span className="rounded-md bg-accent px-1.5 py-0.5 text-[11px] font-medium text-foreground">
              {t("我")}
            </span>
          )}
        </div>
        <div className="shrink-0">
          <RankEmblemIcon
            id={row.rankTierId}
            name={row.rankTierName}
            warning={row.rankWarning}
            size={emblemSize}
          />
        </div>
      </div>

      {/* 身份行：42px 头像 + <bdi> 截断昵称 */}
      <div className="flex min-w-0 items-center gap-3">
        <LeaderboardAvatar user={row} top className="size-[42px]" />
        <div className="min-w-0 flex-1">
          <bdi
            data-i18n-ignore="true"
            title={row.displayName}
            className="block truncate text-[15px] font-semibold text-foreground"
          >
            {row.displayName}
          </bdi>
          <span className="text-xs text-muted-foreground">{row.rankTierName}</span>
        </div>
      </div>

      {/* 独立荣誉展台：34px/32px 流动王冠 + 佩戴勋章，点击弹 44px 检视浮层 */}
      {hasShelfHonors ? (
        <HonorInspectPopover
          displayName={row.displayName}
          rankTierId={row.rankTierId}
          rankTierName={row.rankTierName}
          rankWarning={row.rankWarning}
          heldCrownIds={row.heldCrownIds}
          equippedBadges={row.equippedBadges}
        >
          <button
            type="button"
            className="flex min-h-[50px] w-full cursor-pointer flex-wrap items-center gap-2 rounded-xl bg-muted/60 px-3 py-2 text-left transition-colors hover:bg-accent/65"
          >
            {row.heldCrownIds.slice(0, 4).map((cid) => (
              <span
                key={cid}
                className="inline-flex transition-transform duration-150 hover:scale-110 motion-reduce:transition-none motion-reduce:hover:scale-100"
              >
                <FlowingCrownIcon id={cid} size={shelfBadgeSize} />
              </span>
            ))}
            {row.heldCrownIds.length > 0 && row.equippedBadges.length > 0 && (
              <span aria-hidden="true" className="mx-0.5 size-1 rounded-full bg-border" />
            )}
            {row.equippedBadges.slice(0, 3).map((badge) => (
              <span
                key={badge.id}
                className="inline-flex transition-transform duration-150 hover:scale-110 motion-reduce:transition-none motion-reduce:hover:scale-100"
              >
                <Sculpture
                  id={badge.id}
                  name={badge.name}
                  stage={badge.stage}
                  size={shelfBadgeSize}
                />
              </span>
            ))}
          </button>
        </HonorInspectPopover>
      ) : (
        <div className="min-h-[50px] rounded-xl bg-muted/35" aria-hidden="true" />
      )}

      {/* 底部指标带：22px 总 Token + 3px 相对体量对比条 + 缓存命中 / 连胜 */}
      <div className="space-y-2 border-t border-border/50 pt-3 tabular-nums">
        <div
          className="font-mono text-[22px] leading-none font-semibold text-foreground"
          title={row.totalTokens.toLocaleString()}
        >
          {compact(row.totalTokens)}
        </div>
        <div className="h-[3px] w-full overflow-hidden rounded-full bg-muted">
          <div
            className="h-full w-full origin-left rounded-full bg-foreground/45"
            style={{ transform: `scaleX(${ratio})` }}
          />
        </div>
        <div className="flex items-center justify-between gap-2 font-mono text-xs text-muted-foreground">
          <span
            className={cn(
              rate != null && rate >= 0.7 && "text-success-foreground",
              rate != null && rate < 0.4 && "text-warning-foreground"
            )}
          >
            {t("缓存命中")} {cachePercent(rate)}
          </span>
          <span>{row.streakDays ? `${t("连胜")} ${row.streakDays} ${t("天")}` : "--"}</span>
        </div>
      </div>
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

  // 组装下行荣誉列表，窄屏最多直显 4 枚，超出折叠为 +N（点击弹全量 44px 检视浮层）
  const honorItems: Array<
    | { kind: "crown"; id: RankRow["heldCrownIds"][number] }
    | { kind: "badge"; id: string; name: string; stage?: number }
  > = [
    ...crowns.map((id) => ({ kind: "crown" as const, id })),
    ...badges.map((b) => ({ kind: "badge" as const, id: b.id, name: b.name, stage: b.stage })),
  ]
  const mobileOverflow = Math.max(0, honorItems.length - 4)

  return (
    <div
      ref={row.isMe ? myRef : undefined}
      className={cn(
        "flex min-h-[74px] items-center gap-2 border-b border-border/50 px-3 py-3 transition-colors last:border-b-0 sm:gap-3 sm:px-4",
        row.isMe
          ? "bg-[color-mix(in_srgb,var(--brand-dot)_6%,var(--card))] shadow-[inset_3px_0_0_var(--brand-dot)] dark:bg-[color-mix(in_srgb,var(--brand-dot)_10%,var(--card))]"
          : "hover:bg-accent/45",
        isFocused && "ring-2 ring-inset ring-primary/45 motion-reduce:transition-none"
      )}
    >
      {/* 排名列：固定 54px 等宽 */}
      <div className="w-[42px] shrink-0 text-center font-mono text-sm font-medium text-muted-foreground tabular-nums sm:w-[54px]">
        {String(row.rank).padStart(2, "0")}
      </div>

      {/* 身份与双行荣誉列 */}
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <LeaderboardAvatar user={row} top={false} className="size-9" />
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
          <div className="shrink-0">
            <RankEmblemIcon
              id={row.rankTierId}
              name={row.rankTierName}
              warning={row.rankWarning}
              size={32}
            />
          </div>
        </div>

        {/* 独立荣誉下行：28px 流动王冠 + 28px 佩戴勋章，点击弹 44px 检视浮层 */}
        {honorItems.length > 0 && (
          <HonorInspectPopover
            displayName={row.displayName}
            rankTierId={row.rankTierId}
            rankTierName={row.rankTierName}
            rankWarning={row.rankWarning}
            heldCrownIds={row.heldCrownIds}
            equippedBadges={row.equippedBadges}
          >
            <button
              type="button"
              className="ml-[46px] inline-flex w-fit max-w-[calc(100%-46px)] cursor-pointer flex-wrap items-center gap-1.5 rounded-lg py-0.5 text-left transition-colors hover:bg-accent/60"
            >
              {honorItems.map((item, idx) => {
                const hideOnMobile = idx >= 4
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
            </button>
          </HonorInspectPopover>
        )}
      </div>

      {/* 右对齐固定数值列 */}
      <div className="flex shrink-0 items-center gap-3 text-right tabular-nums sm:gap-5">
        <div className="w-[86px] sm:w-[118px]" title={row.totalTokens.toLocaleString()}>
          <div className="font-mono text-sm font-semibold text-foreground">
            {compact(row.totalTokens)}
          </div>
          <div className="mt-1.5 ml-auto h-[3px] w-4/5 overflow-hidden rounded-full bg-muted">
            <div
              className="h-full w-full origin-left rounded-full bg-foreground/40"
              style={{ transform: `scaleX(${ratio})` }}
            />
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
}: {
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
    target.scrollIntoView({ block: "center", behavior: "smooth" })
    setFocusedMe(true)
    const timer = window.setTimeout(() => setFocusedMe(false), 1200)
    return () => window.clearTimeout(timer)
  }, [board, locate, locateTick])

  const pages = pageCount(board.publicCount)
  const isFirstPage = board.page === 1
  const topRows = isFirstPage ? board.items.filter((row) => row.rank <= 3) : []
  const mainRows = isFirstPage ? board.items.filter((row) => row.rank > 3) : board.items

  if (!board.items.length) {
    return (
      <div className="rounded-2xl bg-card px-6 py-12 text-center text-sm text-muted-foreground">
        {t("暂无公开排名")}
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-6">
      {/* 区块 3：Top 席位焦点区（仅第 1 页显示，第 2 页起自动隐藏；1~2 人居中无空占位） */}
      {topRows.length > 0 && (
        <section
          aria-label={t("前三名席位")}
          className={cn(
            "grid gap-4",
            topRows.length === 1 && "mx-auto w-full max-w-md grid-cols-1",
            topRows.length === 2 && "mx-auto w-full max-w-3xl grid-cols-1 md:grid-cols-2",
            topRows.length >= 3 && "grid-cols-1 lg:grid-cols-3 lg:items-start"
          )}
        >
          {topRows.map((row) => (
            <TopPodiumCard
              key={row.rank}
              row={row}
              maxTokens={board.maxTokensInBoard}
              totalTopCount={topRows.length}
              isFocused={focusedMe && row.isMe}
              myRef={(el) => {
                if (row.isMe) myElementRef.current = el
              }}
            />
          ))}
        </section>
      )}

      {/* 区块 4：主榜列表区 */}
      {mainRows.length > 0 && (
        <section className="overflow-hidden rounded-2xl bg-card">
          <div className="flex h-10 items-center gap-2 border-b border-border/50 px-3 text-xs text-muted-foreground sm:gap-3 sm:px-4">
            <div className="w-[42px] shrink-0 text-center sm:w-[54px]">{t("排名")}</div>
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
