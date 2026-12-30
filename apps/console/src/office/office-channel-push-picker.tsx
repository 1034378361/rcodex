import * as React from "react"
import { MessageCircleIcon, MessageSquareIcon, SendIcon, UsersIcon } from "lucide-react"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import {
  fetchOfficeChannels,
  pushToOfficeChannel,
  type OfficeChannelKind,
  type OfficeChannelPublicItem,
} from "@/office/office-channels-api"
import { extractChannelErrorMessage } from "@/office/office-channels-helpers"
import { cn } from "@/lib/utils"

function MiniChannelIcon({ kind }: { kind: OfficeChannelKind }) {
  const toneClass =
    kind === "wechat"
      ? "bg-[var(--office-badge-finance-bg)] text-[var(--office-badge-finance-ink)]"
      : kind === "feishu"
        ? "bg-[var(--office-badge-legal-bg)] text-[var(--office-badge-legal-ink)]"
        : "bg-[var(--office-badge-visual-bg)] text-[var(--office-badge-visual-ink)]"
  const Icon =
    kind === "wechat"
      ? MessageCircleIcon
      : kind === "feishu"
        ? MessageSquareIcon
        : UsersIcon
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex size-6 shrink-0 items-center justify-center rounded-md",
        toneClass
      )}
    >
      <Icon className="size-3.5" />
    </span>
  )
}

/**
 * 定时汇报阅读抽屉底栏 `[推送]` 轻次按钮与通道选择浮层（375px 自动切贴底 Sheet）。
 */
export function OfficeChannelPushPicker({
  scheduleId,
  runId,
  onOpenChannelSettings,
  className,
}: {
  scheduleId: string
  runId: string
  onOpenChannelSettings?: () => void
  className?: string
}) {
  const [open, setOpen] = React.useState(false)
  const [isMobile, setIsMobile] = React.useState(false)
  const [channels, setChannels] = React.useState<OfficeChannelPublicItem[]>([])
  const [loading, setLoading] = React.useState(false)
  const [pushingId, setPushingId] = React.useState<string | null>(null)
  const rootRef = React.useRef<HTMLDivElement | null>(null)

  React.useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return
    const mq = window.matchMedia("(max-width: 639px)")
    const sync = () => setIsMobile(mq.matches)
    sync()
    mq.addEventListener?.("change", sync)
    return () => mq.removeEventListener?.("change", sync)
  }, [])

  React.useEffect(() => {
    if (!open) return
    let alive = true
    setLoading(true)
    void fetchOfficeChannels()
      .then((dir) => {
        if (!alive) return
        setChannels(dir.channels.filter((c) => c.enabled))
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [open])

  React.useEffect(() => {
    if (!open || isMobile) return
    const onDocDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener("mousedown", onDocDown)
    return () => document.removeEventListener("mousedown", onDocDown)
  }, [open, isMobile])

  const handlePush = async (channel: OfficeChannelPublicItem) => {
    if (pushingId) return
    setPushingId(channel.id)
    try {
      const res = await pushToOfficeChannel({
        channelId: channel.id,
        sourceType: "schedule_run",
        scheduleId,
        runId,
      })
      setOpen(false)
      toast.add({
        title: `已推送至「${res.channelName || channel.name}」`,
        type: "success",
      })
    } catch (err) {
      toast.add({
        title: extractChannelErrorMessage(err, "推送失败，请稍后重试"),
        type: "warning",
      })
    } finally {
      setPushingId(null)
    }
  }

  const renderContent = () => (
    <div className="flex flex-col gap-1">
      <div className="px-3 pt-1 pb-1 text-[11px] font-medium text-[var(--office-fg-muted)]">
        推送到微信 / 飞书 / 企微
      </div>
      {loading ? (
        <div className="flex items-center gap-2 px-3 py-3 text-xs text-[var(--office-fg-muted)]">
          <Spinner className="size-3.5" />
          <span>读取已连接通道…</span>
        </div>
      ) : channels.length === 0 ? (
        <div className="flex flex-col items-start gap-2 rounded-xl bg-[var(--office-muted)] px-3 py-2.5 text-xs text-[var(--office-fg-secondary)]">
          <span>还没有连接微信、飞书或企业微信群</span>
          {onOpenChannelSettings && (
            <button
              type="button"
              onClick={() => {
                setOpen(false)
                onOpenChannelSettings()
              }}
              className="font-medium text-[var(--office-vermilion)] hover:underline max-sm:min-h-[44px]"
            >
              去连接通道 →
            </button>
          )}
        </div>
      ) : (
        channels.map((ch) => (
          <button
            key={ch.id}
            type="button"
            disabled={Boolean(pushingId)}
            onClick={() => void handlePush(ch)}
            className="flex w-full items-center justify-between gap-2 rounded-[10px] px-3 py-2 text-left text-[13px] hover:bg-[var(--office-muted)] disabled:opacity-50 max-sm:min-h-[44px]"
          >
            <span className="flex min-w-0 items-center gap-2">
              <MiniChannelIcon kind={ch.kind} />
              <span className="truncate font-medium">{ch.name}</span>
            </span>
            {pushingId === ch.id ? (
              <span className="inline-flex shrink-0 items-center gap-1 text-[11px] text-[var(--office-fg-muted)]">
                <Spinner className="size-3" />
                <span>推送中…</span>
              </span>
            ) : ch.kind === "wechat" && ch.needsActivationMessage ? (
              <span className="shrink-0 text-[11px] text-[var(--warning-foreground)]">待激活</span>
            ) : null}
          </button>
        ))
      )}
    </div>
  )

  return (
    <div ref={rootRef} className={cn("relative inline-flex", className)}>
      <button
        type="button"
        disabled={Boolean(pushingId)}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--office-secondary)] px-3 text-xs font-medium text-[var(--office-fg)] hover:bg-[var(--office-hover)] disabled:opacity-50 max-sm:min-h-[44px]"
      >
        {pushingId ? <Spinner className="size-3.5" /> : <SendIcon className="size-3" />}
        <span>推送</span>
      </button>

      {open && !isMobile && (
        <div className="office-card-surface absolute bottom-[calc(100%+6px)] left-0 z-50 w-[280px] rounded-2xl p-2 shadow-[var(--office-shadow-lift)]">
          {renderContent()}
        </div>
      )}

      <Sheet open={open && isMobile} onOpenChange={setOpen}>
        <SheetContent
          side="bottom"
          className="rounded-t-[var(--radius-2xl)] bg-[var(--office-card)] px-4 pt-4 pb-6 text-[var(--office-fg)]"
        >
          <SheetHeader className="pb-2 text-left">
            <SheetTitle className="text-sm font-semibold">推送汇报</SheetTitle>
            <SheetDescription className="sr-only">选择接收该汇报的微信、飞书或企业微信群</SheetDescription>
          </SheetHeader>
          {renderContent()}
        </SheetContent>
      </Sheet>
    </div>
  )
}
