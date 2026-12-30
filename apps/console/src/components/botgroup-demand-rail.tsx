import * as React from "react"
import { ChevronUp, Paperclip } from "lucide-react"
import { useRequestEpoch } from "@/hooks/use-request-epoch"
import {
  gatewayApi,
  type BotGroupDemandAnchorItem,
  type BotGroupMessage,
} from "@/lib/gateway-api"
import { demandFromMessage, mergeDemands } from "@/lib/botgroup-demand"
import { useI18n } from "@/lib/i18n"
import { toast } from "@/components/ui/toast"

type Props = {
  groupId: string
  viewport: HTMLElement | null
  messages: BotGroupMessage[]
  live: boolean
  hidden: boolean
  jump: (seq: number) => void
}

function useDemands({ groupId, live, messages }: Props) {
  const epoch = useRequestEpoch()
  const [items, setItems] = React.useState<BotGroupDemandAnchorItem[]>([])
  const [cursor, setCursor] = React.useState<number | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [tip, setTip] = React.useState<{ groupId: string; seq: number }>()
  const load = React.useCallback(
    async (beforeSeq?: number) => {
      const request = epoch.begin()
      setBusy(true)
      try {
        const page = await gatewayApi.getBotGroupDemandAnchors(groupId, {
          beforeSeq,
          signal: request.signal,
        })
        if (!request.isCurrent() || page.groupId !== groupId) return
        setItems((prev) => mergeDemands(beforeSeq ? prev : [], page.items))
        setCursor(page.hasMore ? page.nextBeforeSeq : null)
        if (!beforeSeq) setTip({ groupId, seq: page.latestSeq })
      } catch {
        if (request.isCurrent())
          toast.add({ type: "warning", title: "未能加载需求清单" })
      } finally {
        if (request.isCurrent()) setBusy(false)
      }
    },
    [epoch, groupId]
  )
  React.useLayoutEffect(() => {
    setItems([])
    setCursor(null)
    setTip(undefined)
    void load()
    return epoch.cancel
  }, [epoch, load])

  React.useEffect(() => {
    if (!live || tip?.groupId !== groupId || !messages.length) return
    const tail = messages.at(-1)!.seq
    if (tail <= tip.seq) return
    // 全量恢复若跨过了索引尾部，重取首页，保留旧游标之前的可达性。
    if (messages[0]!.seq > tip.seq + 1) {
      setTip(undefined)
      void load()
      return
    }
    const added: BotGroupDemandAnchorItem[] = []
    for (let i = messages.length - 1; i >= 0 && messages[i]!.seq > tip.seq; i--) {
      const item = demandFromMessage(messages[i]!)
      if (item) added.push(item)
    }
    if (added.length) setItems((prev) => mergeDemands(prev, added))
    setTip({ groupId, seq: tail })
  }, [groupId, messages, live, tip, load])
  return { items, cursor, busy, load }
}

function useReadingPosition(
  viewport: HTMLElement | null,
  messages: BotGroupMessage[]
) {
  const [seq, setSeq] = React.useState(0)
  const [height, setHeight] = React.useState(0)
  React.useEffect(() => {
    if (!viewport) return
    let timer = 0
    const read = () => {
      timer = 0
      const top = viewport.getBoundingClientRect().top
      for (const row of viewport.querySelectorAll<HTMLElement>(
        "[data-bg-msg-seq]"
      )) {
        if (row.getBoundingClientRect().bottom > top + 4) {
          setSeq(Number(row.dataset.bgMsgSeq))
          break
        }
      }
    }
    const schedule = () => {
      if (!timer) timer = window.setTimeout(read, 120)
    }
    const resize = new ResizeObserver(() => {
      setHeight(viewport.clientWidth >= 720 ? viewport.clientHeight : 0)
      schedule()
    })
    resize.observe(viewport)
    viewport.addEventListener("scroll", schedule, { passive: true })
    schedule()
    return () => {
      resize.disconnect()
      viewport.removeEventListener("scroll", schedule)
      window.clearTimeout(timer)
    }
  }, [viewport, messages])
  return { seq, height }
}

export const BotGroupDemandRail = React.memo(function BotGroupDemandRail(
  props: Props
) {
  const { t, isEnglish } = useI18n()
  const { items, cursor, busy, load } = useDemands(props)
  const { seq, height } = useReadingPosition(props.viewport, props.messages)
  const wide = height > 0
  const rail = React.useRef<HTMLDivElement>(null)
  const timer = React.useRef(0)
  const [bubble, setBubble] = React.useState<{
    item: BotGroupDemandAnchorItem
    top: number
  }>()
  const close = React.useCallback(() => {
    window.clearTimeout(timer.current)
    setBubble(undefined)
  }, [])
  React.useEffect(() => () => window.clearTimeout(timer.current), [])
  React.useLayoutEffect(close, [props.groupId, props.hidden, wide, close])
  const active = items.findLast((item) => item.seq <= seq)?.seq
  React.useLayoutEffect(() => {
    const el = rail.current
    if (!el || el.matches(":hover, :focus-within")) return
    const current = el.querySelector<HTMLElement>('[aria-current="true"]')
    if (current) el.scrollTop = current.offsetTop - el.clientHeight / 2 + 12
    else el.scrollTop = seq ? 0 : el.scrollHeight
  }, [active, items, wide, props.hidden])

  if (!wide || props.hidden || (!items.length && !cursor)) return null
  function show(
    el: HTMLElement,
    item: BotGroupDemandAnchorItem,
    delay: number
  ) {
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => {
      if (!el.isConnected || !rail.current) return
      setBubble({
        item,
        top:
          el.getBoundingClientRect().top -
          rail.current.getBoundingClientRect().top +
          12,
      })
    }, delay)
  }
  function leave() {
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(close, 240)
  }
  function preview(item: BotGroupDemandAnchorItem) {
    return isEnglish
      ? item.preview
          .replace(/^\[图片\]/, "[Image]")
          .replace(/^\[附件\]/, "[File]")
          .replaceAll("[已隐藏路径]", "[Hidden path]")
          .replace(/ 等 (\d+) 个附件$/, " · $1 files")
      : item.preview
  }
  return (
    <nav
      aria-label={t("需求清单")}
      className="absolute top-1/2 left-0 z-10 hidden -translate-y-1/2 min-[1024px]:block"
      onMouseLeave={leave}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          close()
          e.stopPropagation()
          return
        }
        if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return
        e.preventDefault()
        const el = e.target as HTMLElement
        const next =
          e.key === "ArrowUp"
            ? el.previousElementSibling
            : el.nextElementSibling
        if (next instanceof HTMLElement) next.focus()
      }}
    >
      <div
        ref={rail}
        onScroll={() => {
          const focused = document.activeElement
          if (
            focused instanceof HTMLElement &&
            rail.current?.contains(focused) &&
            focused.matches(":focus-visible")
          ) {
            const item = items.find(
              (it) => String(it.seq) === focused.dataset.seq
            )
            if (item) return show(focused, item, 0)
          }
          close()
        }}
        className="relative w-5 [scrollbar-width:none] overflow-y-auto overscroll-contain motion-safe:scroll-smooth"
        style={{
          maxHeight: `min(55vh, 320px, ${Math.max(24, height - 192)}px)`,
        }}
      >
        {cursor && (
          <button
            type="button"
            title={t("加载更早需求")}
            aria-label={t("加载更早需求")}
            disabled={busy}
            className="grid h-6 w-full place-items-center text-muted-foreground hover:text-foreground"
            onClick={() => void load(cursor)}
          >
            <ChevronUp size={14} />
          </button>
        )}
        {items.map((item) => (
          <button
            type="button"
            key={item.seq}
            data-seq={item.seq}
            tabIndex={item.seq === (active ?? items[0]?.seq) ? 0 : -1}
            aria-label={preview(item)}
            aria-current={item.seq === active}
            className="group grid h-6 w-full place-items-center focus-visible:-outline-offset-2"
            onMouseEnter={(e) => show(e.currentTarget, item, 160)}
            onMouseLeave={leave}
            onFocus={(e) => show(e.currentTarget, item, 0)}
            onBlur={close}
            onClick={() => {
              close()
              props.jump(item.seq)
            }}
          >
            <span
              className={
                item.seq === active
                  ? "size-2 rounded-full bg-(--brand-dot) ring-3 ring-(--brand-dot)/15"
                  : "size-[7px] rounded-full bg-muted-foreground/55 group-hover:bg-foreground group-focus-visible:bg-foreground"
              }
            />
          </button>
        ))}
      </div>
      {bubble && (
        <div
          key={bubble.item.seq}
          role="tooltip"
          onMouseEnter={() => window.clearTimeout(timer.current)}
          style={{ top: bubble.top }}
          className="absolute left-full ml-2.5 flex w-72 -translate-y-1/2 flex-col gap-2 rounded-(--rc-radius-popover) bg-[var(--surface-l4)] px-[13px] py-[11px] text-popover-foreground shadow-[var(--rc-elev-l4)] motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-left-1"
        >
          <span className="line-clamp-2 text-[13px] leading-5 wrap-anywhere">
            {preview(bubble.item)}
          </span>
          <span className="flex items-center gap-1 text-xs text-muted-foreground tabular-nums">
            <span className="mr-auto">
              {items.findIndex((it) => it.seq === bubble.item.seq) + 1}/
              {items.length}
            </span>
            {!!bubble.item.attachmentCount && (
              <>
                <Paperclip size={12} />
                {bubble.item.attachmentCount}
              </>
            )}
            {bubble.item.createdAt &&
              new Date(bubble.item.createdAt).toLocaleString(
                isEnglish ? "en" : "zh-CN",
                { dateStyle: "short", timeStyle: "short" }
              )}
          </span>
        </div>
      )}
    </nav>
  )
})

export function HistoryButtons({
  unread,
  busy,
  onReturn,
}: {
  unread: number
  busy: boolean
  onReturn: () => void
}) {
  const { t } = useI18n()
  const base =
    "absolute z-10 rounded-full bg-[var(--surface-l4)] px-3 py-2 text-xs text-popover-foreground shadow-[var(--rc-elev-l4)] tabular-nums hover:bg-muted"
  return (
    <>
      <button
        className={base + " top-2 left-1/2 -translate-x-1/2 whitespace-nowrap"}
        onClick={onReturn}
        disabled={busy}
      >
        {t("正在查看历史上下文")} · {t("回到最新")}
      </button>
      <button
        className={base + " right-3 bottom-3"}
        onClick={onReturn}
        disabled={busy}
      >
        {t("回到最新")}
        {unread > 0 && ` · +${unread} ${t("新消息")}`} ↓
      </button>
    </>
  )
}
