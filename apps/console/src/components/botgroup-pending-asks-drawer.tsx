import { CompactFilter } from "@/components/ui/compact-filter"
import { ConfirmAlertDialog } from "@/components/ui/alert-dialog"
import * as React from "react"
import {
  ArrowUpRightIcon,
  CheckIcon,
  InfoIcon,
  PlusIcon,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet"
import { Spinner } from "@/components/ui/spinner"
import { InitialLoadErrorCard } from "@/components/ui/stale-cache-banner"
import { MetaText } from "@/components/ui/tag-meta"
import { Textarea } from "@/components/ui/textarea"
import { TrailSegmented } from "@/components/ui/trail-segmented"
import { gatewayApi } from "@/lib/gateway-api"
import { useI18n } from "@/lib/i18n"
import { cn } from "@/lib/utils"

export interface CrossGroupPendingAskItem {
  groupId: string
  groupName: string
  review?: import("@/lib/botgroup-review-click").Review
  askId: string
  seq: number
  botId: string
  senderName: string
  question: string
  options: string[]
  createdAt: string
  waitingMs: number
}

function formatWaitDuration(ms: number, isEnglish: boolean): string {
  const mins = Math.max(0, Math.floor(ms / 60000))
  if (mins < 1) return isEnglish ? "just now" : "刚刚"
  if (mins < 60) return isEnglish ? `${mins}m ago` : `等待 ${mins} 分钟`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return isEnglish ? `${hours}h ago` : `等待 ${hours} 小时`
  const days = Math.floor(hours / 24)
  return isEnglish ? `${days}d ago` : `等待 ${days} 天`
}

export function BotGroupPendingAsksDrawer({
  open,
  onOpenChange,
  onJumpToAsk,
  onMutated,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onJumpToAsk: (groupId: string, seq: number) => void
  onMutated?: () => void
}) {
  const { isEnglish, t } = useI18n()
  const [confirmation, setConfirmation] = React.useState<{ dismiss: boolean; run: () => void } | null>(null)
  const [items, setItems] = React.useState<CrossGroupPendingAskItem[]>([])
  const [loading, setLoading] = React.useState(false)
  const [loadError, setLoadError] = React.useState<unknown>(null)
  const [activeIndex, setActiveIndex] = React.useState(0)
  const [selectedOption, setSelectedOption] = React.useState<number | null>(null)
  const [customMode, setCustomMode] = React.useState(false)
  const [customText, setCustomText] = React.useState("")
  const [submitting, setSubmitting] = React.useState(false)
  const [infoText, setInfoText] = React.useState("")
  const [errorText, setErrorText] = React.useState("")
  const [allCleared, setAllCleared] = React.useState(false)

  const infoTimerRef = React.useRef<number | null>(null)
  const closeTimerRef = React.useRef<number | null>(null)

  const clearTimers = () => {
    if (infoTimerRef.current) window.clearTimeout(infoTimerRef.current)
    if (closeTimerRef.current) window.clearTimeout(closeTimerRef.current)
    infoTimerRef.current = null
    closeTimerRef.current = null
  }

  const fetchAsks = React.useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    try {
      const res = await gatewayApi.listPendingBotGroupAsks("oldest")
      const nextItems = res.items ?? []
      setItems(nextItems)
      setActiveIndex(0)
      setAllCleared(nextItems.length === 0)
    } catch (error) {
      setLoadError(error)
    } finally {
      setLoading(false)
    }
  }, [])

  React.useEffect(() => {
    if (!open) {
      setConfirmation(null)
      clearTimers()
      return
    }
    setSelectedOption(null)
    setCustomMode(false)
    setCustomText("")
    setInfoText("")
    setErrorText("")
    setAllCleared(false)
    void fetchAsks()
    return clearTimers
  }, [fetchAsks, open])

  const groupBuckets = React.useMemo(() => {
    const map = new Map<string, { groupId: string; groupName: string; count: number; firstIdx: number }>()
    items.forEach((item, idx) => {
      const existing = map.get(item.groupId)
      if (existing) existing.count += 1
      else {
        map.set(item.groupId, {
          groupId: item.groupId,
          groupName: item.groupName,
          count: 1,
          firstIdx: idx,
        })
      }
    })
    return Array.from(map.values())
  }, [items])

  const safeIndex = items.length === 0 ? 0 : Math.min(activeIndex, items.length - 1)
  const current = items[safeIndex] ?? null

  const resetReplyInputs = () => {
    setSelectedOption(null)
    setCustomMode(false)
    setCustomText("")
    setErrorText("")
  }

  const removeCurrentAndAdvance = (key: string) => {
    setItems((prev) => {
      const next = prev.filter((item) => `${item.groupId}:${item.seq}` !== key)
      if (next.length === 0) {
        setAllCleared(true)
        const prefersReduced =
          typeof window !== "undefined" &&
          window.matchMedia("(prefers-reduced-motion: reduce)").matches
        if (!prefersReduced) {
          closeTimerRef.current = window.setTimeout(() => onOpenChange(false), 1800)
        }
      } else {
        setActiveIndex((idx) => Math.min(idx, next.length - 1))
      }
      return next
    })
    resetReplyInputs()
    onMutated?.()
  }

  const handleConfirm = async () => {
    if (!current || submitting) return
    const reply = customMode ? customText.trim() : (current.options[selectedOption ?? -1] ?? "").trim()
    if (!reply) return
    setSubmitting(true)
    setErrorText("")
    const key = `${current.groupId}:${current.seq}`
    try {
      const res = await gatewayApi.sendBotGroupMessage(
        current.groupId,
        reply,
        undefined,
        undefined,
        {
          replyToAskSeq: current.seq,
          selection: !customMode && current.review?.enabled && selectedOption !== null
            ? { review: current.review, index: selectedOption, labels: current.options }
            : undefined,
          replyToAskId: current.askId || undefined,
        },
      )
      if (res.alreadyResolved) {
        setInfoText(
          isEnglish
            ? "Already resolved elsewhere, synced"
            : "该项已在其他端处理，已自动同步",
        )
        if (infoTimerRef.current) window.clearTimeout(infoTimerRef.current)
        infoTimerRef.current = window.setTimeout(() => setInfoText(""), 2400)
      }
      removeCurrentAndAdvance(key)
    } catch {
      setErrorText(isEnglish ? "Failed to send. Please retry." : "提交未能送达，请重试")
    } finally {
      setSubmitting(false)
    }
  }

  const handleDismiss = async () => {
    if (!current || submitting) return
    setSubmitting(true)
    setErrorText("")
    const key = `${current.groupId}:${current.seq}`
    try {
      await gatewayApi.dismissBotGroupAsk(current.groupId, current.askId || current.seq)
      removeCurrentAndAdvance(key)
    } catch {
      setErrorText(isEnglish ? "Failed to dismiss. Please retry." : "操作未能完成，请重试")
    } finally {
      setSubmitting(false)
    }
  }

  const handleSkip = () => {
    if (items.length <= 1 || submitting) return
    resetReplyInputs()
    setActiveIndex((idx) => (idx + 1) % items.length)
  }

  const guard = (run: () => void, dismiss = false) => {
    if (submitting || confirmation) return
    if (dismiss || (customMode && customText.trim())) setConfirmation({ dismiss, run })
    else run()
  }
  const switchGroup = (id: string) => {
    const bucket = groupBuckets.find(group => group.groupId === id)
    if (!bucket || id === current?.groupId) return
    guard(() => {
      resetReplyInputs()
      setActiveIndex(bucket.firstIdx)
    })
  }

  const hasValidReply = customMode ? customText.trim().length > 0 : selectedOption !== null
  const isLast = items.length === 1

  return (
    <Sheet open={open} onOpenChange={(next) => { if (!next) guard(() => onOpenChange(false)) }}>
      <SheetContent
        side="right"
        className="flex w-[min(460px,92vw)] flex-col gap-0 border-0 bg-[var(--trail-drawer-bg)] p-0 shadow-[var(--trail-drawer-shadow)]"
      >
        {/* 顶栏 */}
        <div className="flex h-[52px] shrink-0 items-center justify-between gap-2 px-5 pr-14">
          <div className="flex min-w-0 items-center gap-2">
            <SheetTitle className="truncate text-[15px] font-semibold text-foreground">
              {isEnglish ? "Pending decisions" : "待拍板"}
            </SheetTitle>
            {items.length > 0 && (
              <MetaText className="shrink-0 font-mono text-[11px] tabular-nums">
                {safeIndex + 1} / {items.length}
              </MetaText>
            )}
          </div>
          {items.length > 1 && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={submitting}
              onClick={() => guard(handleSkip)}
            >
              {isEnglish ? "Skip" : "跳过"}
            </Button>
          )}
        </div>

        {/* 群队列切换条 */}
        {groupBuckets.length >= 2 && (
          <div className="flex flex-wrap gap-1.5 px-5 pb-3">
            {groupBuckets.length >= 3 ? (
              <CompactFilter label={t("协作群")} disabled={submitting} value={current?.groupId ?? null}
                options={groupBuckets.map(g => ({ value: g.groupId, label: g.groupName + " (" + g.count + ")" }))}
                onChange={switchGroup} />
            ) : (
              <TrailSegmented<string>
                aria-label={t("协作群")}
                layoutId="pending-asks-group-switch"
                size="xs"
                fullWidth
                disabled={submitting}
                value={current?.groupId ?? ""}
                onValueChange={switchGroup}
                options={groupBuckets.map((bucket) => ({
                  value: bucket.groupId,
                  label: (
                    <span className="truncate tabular-nums">
                      {bucket.groupName} ({bucket.count})
                    </span>
                  ),
                }))}
              />
            )}
          </div>
        )}

        {/* 条件提示槽 */}
        {(infoText || errorText) && (
          <div className="space-y-2 px-5 pb-2">
            {infoText && (
              <div
                role="status"
                className="flex items-center gap-2 rounded-xl bg-info-soft px-3 py-2 text-xs text-info-foreground"
              >
                <InfoIcon className="size-3.5 shrink-0" />
                <span>{infoText}</span>
              </div>
            )}
            {errorText && (
              <div
                role="alert"
                className="rounded-xl bg-destructive-soft px-3 py-2 text-xs text-destructive-foreground"
              >
                {errorText}
              </div>
            )}
          </div>
        )}

        {/* 主体区 */}
        <div className="flex-1 overflow-y-auto bg-[var(--surface-l0)] px-5 py-4">
          {loading && items.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
              <Spinner />
              <span>{isEnglish ? "Loading…" : "正在加载…"}</span>
            </div>
          ) : loadError && items.length === 0 ? (
            <InitialLoadErrorCard error={loadError} onRetry={() => void fetchAsks()} />
          ) : allCleared || !current ? (
            <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
              <div className="flex size-12 items-center justify-center rounded-full bg-success-soft text-success-foreground">
                <CheckIcon className="size-6" />
              </div>
              <p className="text-sm font-medium text-foreground">
                {isEnglish ? "All pending decisions resolved" : "全部待拍板已处理"}
              </p>
              <Button size="sm" variant="secondary" onClick={() => onOpenChange(false)}>
                {isEnglish ? "Done" : "返回"}
              </Button>
            </div>
          ) : (
            <div
              key={`${current.groupId}:${current.seq}`}
              className="space-y-4 transition-opacity motion-reduce:transition-none"
            >
              {/* 上下文定位条 */}
              <div className="flex items-center justify-between gap-2 rounded-[var(--radius-xl)] bg-[var(--surface-well)] px-3 py-2 shadow-[var(--rc-elev-well)]">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-medium text-foreground">
                    {current.groupName}
                  </div>
                  <div className="truncate text-xs text-muted-foreground tabular-nums">
                    {current.senderName} · {formatWaitDuration(current.waitingMs, isEnglish)}
                  </div>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  className="shrink-0"
                  onClick={() => guard(() => {
                    onJumpToAsk(current.groupId, current.seq)
                    onOpenChange(false)
                  })}
                >
                  {isEnglish ? "Source" : "原群上下文"}
                  <ArrowUpRightIcon data-icon="inline-end" className="size-3.5" />
                </Button>
              </div>

              {/* 问题正文 */}
              <p className="whitespace-pre-wrap text-sm font-medium leading-relaxed text-foreground">
                {current.question}
              </p>

              {/* 候选选项卡片（多行完整展示，严禁截断） */}
              <div className="space-y-2">
                {!customMode &&
                  current.options.map((opt, idx) => {
                    const active = selectedOption === idx
                    const recommended = /推荐|recommended/i.test(opt)
                    return (
                      <button
                        key={`${idx}-${opt}`}
                        type="button"
                        disabled={submitting}
                        onClick={() => setSelectedOption(idx)}
                        className={cn(
                          "flex min-h-[48px] w-full items-start gap-2.5 rounded-[var(--radius-xl)] px-3.5 py-3 text-left text-[13px] leading-relaxed transition-[background-color,box-shadow]",
                          active
                            ? "bg-[var(--surface-l3)] bg-[image:var(--surface-l3-bg)] text-foreground shadow-[var(--rc-elev-l3)] ring-1 ring-[var(--brand-dot)]/50"
                            : "bg-[var(--surface-l2)] text-foreground shadow-[var(--rc-elev-l2)] hover:shadow-[var(--rc-elev-l2-hover)]",
                        )}
                      >
                        <span
                          aria-hidden="true"
                          className={cn(
                            "mt-0.5 flex size-[18px] shrink-0 items-center justify-center rounded-full",
                            active
                              ? "bg-primary text-primary-foreground"
                              : "bg-[var(--trail-drawer-surface)]",
                          )}
                        >
                          {active && <CheckIcon className="size-3" />}
                        </span>
                        <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">
                          {opt}
                        </span>
                        {recommended && (
                          <span className="shrink-0 rounded-md bg-success-soft px-1.5 py-0.5 text-[11px] font-medium text-success-foreground">
                            {isEnglish ? "Best" : "推荐"}
                          </span>
                        )}
                      </button>
                    )
                  })}

                {!customMode ? (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => {
                      setCustomMode(true)
                      setSelectedOption(null)
                    }}
                    className="flex min-h-[48px] w-full items-center gap-2 rounded-[var(--radius-xl)] bg-[var(--surface-well)] px-3.5 py-3 text-left text-[13px] text-muted-foreground shadow-[var(--rc-elev-well)] transition-colors hover:text-foreground"
                  >
                    <PlusIcon className="size-4 shrink-0" />
                    <span>{isEnglish ? "Custom reply" : "自定义回复"}</span>
                  </button>
                ) : (
                  <div className="space-y-2 rounded-[var(--radius-xl)] bg-[var(--surface-well)] p-3 shadow-[var(--rc-elev-well)]">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-foreground">
                        {isEnglish ? "Custom reply" : "自定义回复"}
                      </span>
                      {current.options.length > 0 && (
                        <button
                          type="button"
                          className="text-muted-foreground hover:text-foreground"
                          onClick={() => guard(resetReplyInputs)}
                        >
                          {isEnglish ? "Back to options" : "返回选项"}
                        </button>
                      )}
                    </div>
                    <Textarea
                      autoFocus
                      value={customText}
                      disabled={submitting}
                      onChange={(e) => setCustomText(e.target.value)}
                      placeholder={isEnglish ? "Write your reply…" : "输入回复内容"}
                      className="min-h-[88px] rounded-[var(--radius-xl)] text-[13px]"
                    />
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* 底部操作栏 */}
        {current && !allCleared && (
          <div className="flex items-center justify-between gap-2 border-t border-[var(--trail-drawer-hairline)] bg-[var(--trail-drawer-bg)] px-5 py-3.5">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={submitting}
              onClick={() => guard(handleDismiss, true)}
            >
              {isEnglish ? "Dismiss" : "忽略此项"}
            </Button>
            <Button
              type="button"
              variant="default"
              size="sm"
              disabled={submitting || !hasValidReply}
              onClick={() => void handleConfirm()}
            >
              {submitting && <Spinner data-icon="inline-start" className="size-3.5" />}
              {submitting
                ? isEnglish
                  ? "Submitting…"
                  : "提交中…"
                : isLast
                  ? isEnglish
                    ? "Confirm & finish"
                    : "确认并完成"
                  : isEnglish
                    ? "Confirm & next"
                    : "确认并下一条"}
            </Button>
          </div>
        )}
        <ConfirmAlertDialog open={!!confirmation} onOpenChange={next => { if (!next) setConfirmation(null) }}
          title={confirmation?.dismiss ? t("忽略此项？") : t("放弃已输入的回复？")}
          description={confirmation?.dismiss ? t("此项将从待拍板列表移除。") : t("回复尚未发送。")}
          cancelLabel={t("继续编辑")} confirmLabel={confirmation?.dismiss ? t("忽略此项") : t("放弃")}
          onConfirm={() => {
            setConfirmation(null)
            confirmation?.run()
          }} />
      </SheetContent>
    </Sheet>
  )
}
