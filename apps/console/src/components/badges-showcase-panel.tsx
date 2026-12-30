import { useRef, useState } from "react"
import { PinIcon } from "lucide-react"

import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogHeader,
  DialogDescription,
} from "@/components/ui/dialog"
import { TrailSegmented } from "@/components/ui/trail-segmented"
import { Switch } from "@/components/ui/switch"
import { useI18n } from "@/lib/i18n"
import { InspectionStage } from "./badges/v3/inspection-stage"
import { MasteryBadgeIcon } from "./badges/v3/mastery-badge-icon"
import { ChallengeBadgeIcon } from "./badges/v3/challenge-badge-icon"
import { numeral } from "@/lib/leaderboard"
import { type Showcase, type Medal } from "@/lib/leaderboard-api"
import { togglePin } from "@/lib/leaderboard"
import { cn } from "@/lib/utils"

function earned(m: Medal) {
  return "stages" in m ? m.stage > 0 : m.unlocked
}
function art(m: Medal, size: number, preview?: number) {
  return "stages" in m ? (
    <MasteryBadgeIcon
      id={m.id}
      name={m.name}
      stage={preview ?? m.stage}
      size={size}
    />
  ) : (
    <ChallengeBadgeIcon
      id={m.id}
      name={m.name}
      locked={!m.unlocked && !preview}
      size={size}
    />
  )
}
function ratioOf(m: Medal) {
  return Math.max(
    0,
    Math.min(1, "stages" in m ? m.progressRatio : m.progress.ratio)
  )
}
function progress(m: Medal, t: (source: string) => string) {
  const ratio = ratioOf(m)
  return (
    <div className="grid w-full gap-2 text-center text-xs text-muted-foreground tabular-nums">
      <span>
        {"stages" in m
          ? m.progressLabel
          : m.unlocked
            ? t(`${m.unlockRate}% 达成`)
            : m.progress.label}
      </span>
      <div className="h-0.5 bg-muted">
        <div
          className="h-full bg-primary"
          style={{ width: 100 * ratio + "%" }}
        />
      </div>
    </div>
  )
}
const filters = { all: "全部", earned: "已解锁", locked: "未解锁" }
export function BadgesShowcasePanel({
  data,
  readOnly,
  update,
  selected,
  select,
}: {
  data: Showcase
  readOnly: boolean
  update: (ids: string[]) => void
  selected: string | null
  select: (id: string | null) => void
}) {
  const [filter, setFilter] = useState("all")
  const { t } = useI18n()
  const gallery = useRef<HTMLDivElement>(null)
  const [preview, setPreview] = useState<number>()
  const [replacement, setReplacement] = useState<{
    medal: Medal
    data: Showcase
  }>()
  const ids = data.equippedIds
  const medals = [...data.masteryBadges, ...data.challengeBadges]
  const detail = medals.find((m) => m.id === selected)
  const currentStage =
    detail && "stages" in detail
      ? detail.stages.find((s) => s.stage === (preview ?? (detail.stage || 1)))
      : undefined
  const next = medals.reduce<Medal | undefined>((best, m) => {
    const pending = "stages" in m ? m.stage < 5 : !m.unlocked
    return pending && ratioOf(m) >= 0.7 && (!best || ratioOf(m) > ratioOf(best))
      ? m
      : best
  }, undefined)
  function open(id: string | null) {
    setPreview(undefined)
    select(id)
  }
  function pin(m: Medal) {
    if (readOnly || !earned(m)) return
    const nextIds = togglePin(ids, m.id)
    if (nextIds) update(nextIds)
    else if (ids.length === 3) setReplacement({ medal: m, data })
  }

  // 首个佩戴 ID 是中间主槽，替换时仅改选中的位置。
  function slots(incoming?: Medal) {
    return (
      <div className="mx-auto grid w-full max-w-2xl grid-cols-3 items-end gap-1 sm:gap-4">
        {[1, 0, 2].map((i) => {
          const m = medals.find((item) => item.id === ids[i])
          const size = incoming ? 56 : i === 0 ? 92 : 70
          return (
            <button
              type="button"
              key={i}
              disabled={!!incoming && readOnly}
              className="flex min-w-0 flex-col items-center gap-2 rounded-xl px-1 py-3 hover:bg-accent/60"
              onClick={() => {
                if (incoming) {
                  if (readOnly || ids.includes(incoming.id)) return
                  setReplacement(undefined)
                  update(
                    ids.map((id, index) => (index === i ? incoming.id : id))
                  )
                } else if (m) open(m.id)
                else {
                  setFilter("earned")
                  gallery.current?.focus()
                  gallery.current?.scrollIntoView({ block: "start" })
                }
              }}
            >
              {m ? (
                art(m, size)
              ) : (
                <span
                  aria-hidden
                  className="grid aspect-square max-w-full place-items-center rounded-full border border-dashed border-muted-foreground/50 text-lg text-muted-foreground"
                  style={{ width: size }}
                >
                  +
                </span>
              )}
              <span className="line-clamp-2 max-w-full text-xs font-medium text-balance wrap-anywhere">
                {m ? t(m.name) : t("待陈列")}{" "}
                {m && "stages" in m && numeral[m.stage]}
              </span>
            </button>
          )
        })}
      </div>
    )
  }
  function grid(items: Medal[], mastery: boolean) {
    const visible = items.filter(
      (m) => filter === "all" || earned(m) === (filter === "earned")
    )
    if (!visible.length) return null
    return (
      <section>
        <h2 className="mb-2 px-1 text-xs text-muted-foreground">
          {t(mastery ? "进化主章" : "复合挑战")}
        </h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 xl:grid-cols-4">
          {visible.map((m) => {
            const pinned = ids.includes(m.id)
            return (
              <div
                key={m.id}
                className="group relative flex min-w-0 rounded-[var(--radius-2xl)] bg-[var(--surface-l2)] shadow-[var(--rc-elev-l2)]"
              >
                <button
                  className="flex w-full flex-col items-center gap-2 rounded-2xl px-2 pt-7 pb-4 hover:bg-muted/30"
                  onClick={() => open(m.id)}
                >
                  {art(m, 96)}
                  <strong className="mb-auto text-sm">
                    {t(m.name)}{" "}
                    {"stages" in m && (
                      <span className="font-serif">{numeral[m.stage]}</span>
                    )}
                  </strong>
                  {progress(m, t)}
                </button>
                {earned(m) && (
                  <button
                    type="button"
                    aria-label={
                      t(pinned ? "取消展示" : "在榜单展示") + " · " + t(m.name)
                    }
                    aria-pressed={pinned}
                    disabled={readOnly}
                    onClick={() => pin(m)}
                    className={cn(
                      "absolute top-0 right-0 grid size-11 place-items-center rounded-lg hover:bg-muted",
                      pinned ? "text-primary" : "text-muted-foreground"
                    )}
                  >
                    <PinIcon
                      className={cn("size-4", pinned && "fill-current")}
                    />
                  </button>
                )}
              </div>
            )
          })}
        </div>
      </section>
    )
  }
  const masters = grid(data.masteryBadges, true)
  const challenges = grid(data.challengeBadges, false)
  return (
    <>
      <section
        aria-label={t("荣誉展台")}
        className="rounded-[var(--radius-2xl)] bg-[var(--surface-l2)] p-2 shadow-[var(--rc-elev-l2)] sm:p-4"
      >
        {slots()}
      </section>
      {next && (
        <button
          type="button"
          onClick={() => open(next.id)}
          className="flex items-center gap-3 rounded-2xl bg-muted px-4 py-3 text-left hover:bg-accent"
        >
          {art(next, 60, "stages" in next ? next.stage + 1 : 1)}
          <span className="grid min-w-0 flex-1 gap-1">
            <span className="text-xs text-muted-foreground">
              {t("即将解锁")}
            </span>
            <strong className="text-sm">
              {t(next.name)} {"stages" in next && numeral[next.stage + 1]}
            </strong>
            <span className="h-1 overflow-hidden rounded-full bg-background">
              <span
                className="block h-full rounded-full bg-primary"
                style={{ width: ratioOf(next) * 100 + "%" }}
              />
            </span>
            <span className="text-xs text-muted-foreground tabular-nums">
              {"stages" in next ? next.progressLabel : next.progress.label}
            </span>
          </span>
          <strong className="text-sm tabular-nums">
            {Math.floor(ratioOf(next) * 100)}%
          </strong>
        </button>
      )}
      <div
        ref={gallery}
        tabIndex={-1}
        className="flex scroll-mt-4 flex-wrap items-center justify-between gap-2 text-sm tabular-nums"
      >
        <div>
          {t("进化主章")} {data.masteryUnlockedStages} /{" "}
          {data.masteryTotalStages} {t("阶 · 复合挑战")}{" "}
          {data.challengeUnlocked} / {data.challengeTotal} {t("· 榜单展示")}{" "}
          {ids.length} / 3
        </div>
        <TrailSegmented<string>
          aria-label={t("徽章筛选")}
          layoutId="badges-showcase-filter"
          value={filter}
          onValueChange={setFilter}
          options={Object.entries(filters).map(([key, label]) => ({
            value: key,
            label: t(label),
          }))}
        />
      </div>
      {masters}
      {challenges}
      {!masters && !challenges && (
        <p className="p-8 text-center text-muted-foreground">
          {t("暂无符合条件的徽章")}
        </p>
      )}
      {detail && (
        <Dialog
          open
          onOpenChange={(v) => {
            if (!v) open(null)
          }}
        >
          <DialogContent className="max-h-[90dvh] overflow-auto border-0 bg-card ring-0 sm:max-w-md">
            <DialogHeader className="items-center">
              <InspectionStage>{art(detail, 124, preview)}</InspectionStage>
              <DialogTitle>
                {t(detail.name)} {currentStage?.numeral}
              </DialogTitle>
              <DialogDescription>{t(detail.description)}</DialogDescription>
            </DialogHeader>
            {progress(detail, t)}
            {"stages" in detail && (
              <div className="grid gap-2">
                <div className="grid grid-cols-5 gap-1 rounded-xl bg-muted p-1">
                  {detail.stages.map((s) => (
                    <button
                      key={s.stage}
                      type="button"
                      aria-pressed={
                        s.stage === preview ||
                        (preview === undefined && s.stage === detail.stage)
                      }
                      aria-label={
                        s.numeral +
                        " · " +
                        t(s.reached ? "已解锁" : "未解锁") +
                        " · " +
                        s.targetLabel
                      }
                      onClick={() => setPreview(s.stage)}
                      className="flex min-h-11 items-center justify-center gap-1 rounded-lg font-serif text-sm text-muted-foreground hover:bg-accent aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-xs"
                    >
                      {s.reached && (
                        <span className="size-1.5 rounded-full bg-primary" />
                      )}
                      {s.numeral}
                    </button>
                  ))}
                </div>
                {currentStage && (
                  <p
                    aria-live="polite"
                    className="text-center text-sm tabular-nums"
                  >
                    {t(currentStage.materialName)} · {currentStage.targetLabel}{" "}
                    · {t(currentStage.reached ? "已解锁" : "未解锁")}
                  </p>
                )}
              </div>
            )}
            {detail.ruleHint !== detail.description && (
              <p className="text-sm">{t(detail.ruleHint)}</p>
            )}
            <div className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
              <span>{t(`${detail.unlockRate}% 达成`)}</span>
              {detail.unlockedAt && (
                <span>
                  {t(
                    `解锁于 ${new Date(detail.unlockedAt).toLocaleDateString()}`
                  )}
                </span>
              )}
            </div>
            {earned(detail) && (
              <label className="flex items-center justify-between gap-2 text-sm">
                {t("在榜单展示")}
                <Switch
                  disabled={readOnly}
                  checked={ids.includes(detail.id)}
                  onCheckedChange={() => pin(detail)}
                />
              </label>
            )}
          </DialogContent>
        </Dialog>
      )}
      {replacement?.data === data && (
        <Dialog
          open
          onOpenChange={(v) => {
            if (!v) setReplacement(undefined)
          }}
        >
          <DialogContent className="max-h-[90dvh] overflow-auto rounded-2xl border-0 bg-card ring-0 sm:max-w-md">
            <DialogHeader>
              <DialogTitle>{t("选择要替换的徽章")}</DialogTitle>
              <DialogDescription className="flex items-center justify-center gap-2">
                {art(replacement.medal, 36)}
                {t(replacement.medal.name)}
              </DialogDescription>
            </DialogHeader>
            {slots(replacement.medal)}
          </DialogContent>
        </Dialog>
      )}
    </>
  )
}
