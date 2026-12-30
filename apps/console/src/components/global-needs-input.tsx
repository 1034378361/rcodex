import { AlwaysApproval } from "./always-approval"
import { Button } from "./ui/button"
import { cn } from "@/lib/utils"
import * as React from "react"
import { LoaderCircle, Check, ChevronDown } from "lucide-react"
import { Sheet, SheetContent, SheetTitle } from "./ui/sheet"
import { useI18n } from "@/lib/i18n"
import { requestJson, GatewayApiError } from "@/lib/gateway-api"
import { consoleRealtime } from "@/lib/console-realtime"
import {
  action,
  isNeedsInputShortcut,
  inline,
  kinds,
  type Need,
  type Counts,
  type Inbox,
} from "@/lib/needs-input"
import {
  telemetryJumpEvent,
  type TelemetryTarget,
} from "@/lib/telemetry-navigation"
import { getActiveRemoteNode } from "@/lib/remote-node-selection"

import { Context, Age } from "./needs-entry"
export { NeedsEntry, useNeedsInbox } from "./needs-entry"
let pending: { node: string; detail: TelemetryTarget } | undefined
export function consumeNeedsJump() {
  const jump = pending
  pending = undefined
  if (jump?.node === getActiveRemoteNode().id && jump)
    window.dispatchEvent(
      new CustomEvent(telemetryJumpEvent, { detail: jump.detail })
    )
}
const stale = "已在其他设备处理或已失效"
const btn =
  "min-h-11 rounded-xl px-3 text-sm hover:bg-muted disabled:opacity-50"
export function GlobalNeedsInputDrawer({
  children,
  office,
}: {
  children: React.ReactNode
  office?: (item: Need) => boolean
}) {
  const { t } = useI18n()
  const [open, show] = React.useState(false),
    [data, set] = React.useState<Inbox>(),
    [counts, count] = React.useState<Counts>()
  const [filter, select] = React.useState(""),
    [focus, expand] = React.useState(""),
    [choice, choose] = React.useState(-1)
  const [info, notice] = React.useState(""),
    [error, fail] = React.useState(false),
    [offline, disconnect] = React.useState(false)
  const [busy, lock] = React.useState(""),
    [done, finish] = React.useState(false),
    [full, more] = React.useState(false)
  const serial = React.useRef(0),
    rev = React.useRef(-1),
    dirty = React.useRef(false),
    locked = React.useRef(false),
    visible = React.useRef(false)
  const items = data?.items ?? [],
    total = counts?.totalPendingCount ?? 0
  const active =
    total >= 4 && items.some((i) => i.kind === filter) ? filter : ""
  const list = items.filter((i) => !active || i.kind === active)
  const current = list.find((i) => i.id === focus) ?? list[0]
  const refresh = React.useCallback(async () => {
    const id = ++serial.current
    try {
      const next = await requestJson<Inbox>("/needs-input?limit=100", {
        cache: "no-store",
      })
      if (id !== serial.current) return
      rev.current = next.revision
      set(next)
      count(next)
      fail(false)
    } catch {
      if (id === serial.current) fail(true)
    }
  }, [])
  React.useEffect(() => {
    visible.current = open
    if (open) {
      set(undefined)
      void refresh()
    } else {
      notice("")
      select("")
      expand("")
      choose(-1)
    }
  }, [open, refresh])
  React.useEffect(() => {
    if (!open) return
    if (current && current.id !== focus) {
      expand(current.id)
      choose(-1)
      more(false)
    }
  }, [open, current, focus])
  React.useEffect(() => {
    const off = consoleRealtime.subscribe((msg) => {
      if (msg.type === "console-ready") void refresh()
      if (
        msg.type === "needs-input-updated" &&
        msg.payload.revision > rev.current
      ) {
        rev.current = msg.payload.revision
        count(msg.payload)
        if (visible.current && !locked.current) void refresh()
        else {
          dirty.current = true
          serial.current++
        }
      }
    })
    const status = consoleRealtime.subscribeStatus((s) =>
      disconnect(s === "reconnecting" || s === "disconnected")
    )
    function key(e: KeyboardEvent) {
      if (!e.defaultPrevented && isNeedsInputShortcut(e)) {
        e.preventDefault()
        if (!locked.current && !e.repeat) show((v) => !v)
      }
    }
    const resume = () => {
      if (!document.hidden) void refresh()
    }
    document.addEventListener("visibilitychange", resume)
    window.addEventListener("keydown", key)
    void refresh()
    return () => {
      serial.current++
      off()
      status()
      document.removeEventListener("visibilitychange", resume)
      window.removeEventListener("keydown", key)
    }
  }, [refresh])
  const previous = React.useRef<Inbox | undefined>(undefined)
  React.useEffect(() => {
    const old = previous.current
    previous.current = data
    if (!open || !old || !data || locked.current) return
    const ids = new Set(old.items.map((i) => i.id))
    if (old.items.some((i) => !data.items.some((n) => n.id === i.id)))
      notice(stale)
    else if (data.items.some((i) => !ids.has(i.id))) notice("有新的待处理事项")
  }, [data, open])
  function jump(n: Need) {
    const a = n.target,
      kind = n.domain,
      id =
        kind === "session"
          ? a.sessionId
          : kind === "taskbot"
            ? a.botId
            : a.groupId
    if (!id) return
    show(false)
    const detail = { kind, id, seq: a.seq }
    if (office) {
      if (!office(n)) pending = { node: getActiveRemoteNode().id, detail }
    } else window.dispatchEvent(new CustomEvent(telemetryJumpEvent, { detail }))
  }
  async function submit(n: Need, decision = "") {
    if (locked.current || offline || error || n.id !== focus) return
    locked.current = true
    lock(n.id)
    notice("")
    try {
      const q = n.inlinePayload?.questionId
      const { path, body } = action(n, choice, decision, q)
      const res = await requestJson<{ alreadyResolved?: boolean }>(path, {
        method: "POST",
        body: JSON.stringify(body),
      })
      set(
        (prev) =>
          prev && { ...prev, items: prev.items.filter((i) => i.id !== n.id) }
      )
      if (res.alreadyResolved) notice(stale)
      else {
        finish(true)
        await new Promise((r) => setTimeout(r, 350))
      }
    } catch (e) {
      if (!(
        e instanceof GatewayApiError && [404, 409, 410].includes(e.status)
      )) {
        notice("提交失败，请重试")
        return
      }
      set(
        (prev) =>
          prev && { ...prev, items: prev.items.filter((i) => i.id !== n.id) }
      )
      notice(stale)
    } finally {
      if (locked.current) {
        dirty.current = false
        await refresh()
        await new Promise((r) => setTimeout(r, 250))
        if (visible.current && dirty.current) void refresh()
        finish(false)
        lock("")
        locked.current = false
      }
    }
  }
  return (
    <Context.Provider
      value={{
        count: total,
        running: counts?.runningSummary.total ?? 0,
        open,
        show: () => show(true),
      }}
    >
      {children}
      <Sheet
        open={open}
        onOpenChange={(v) => {
          if (!locked.current) show(v)
        }}
      >
        <SheetContent
          side="right"
          className="gap-0 bg-[var(--office-bg,var(--background))] p-0 sm:max-w-[460px]"
          initialFocus={false}
        >
          <div className="flex items-center gap-3 px-5 py-4 pr-12 tabular-nums">
            <SheetTitle>
              {t("待我处理")} {total}
            </SheetTitle>
            <small className="text-muted-foreground">
              <span className="text-success">●</span> {t("运行中")} {counts?.runningSummary.total ?? 0}
            </small>
          </div>
          {total >= 4 && (
            <div
              role="radiogroup"
              aria-label={t("待处理筛选")}
              className="flex max-w-full shrink-0 flex-wrap gap-1.5 px-4 py-2"
            >
              {Object.entries({ "": "全部", ...kinds }).map(([key, label]) => {
                const size = key
                  ? items.filter((i) => i.kind === key).length
                  : total
                const isSelected = key === active
                return (
                  size > 0 && (
                    <button
                      type="button"
                      role="radio"
                      key={key}
                      disabled={!!busy}
                      aria-checked={isSelected}
                      onClick={() => select(key)}
                      className={cn(
                        "shrink-0 cursor-pointer rounded-full px-3 py-1.5 text-xs font-medium tabular-nums transition-[background-color,color,box-shadow,transform] duration-[var(--rc-motion-micro)] active:scale-[0.975] motion-reduce:transition-none motion-reduce:active:scale-100 max-md:min-h-11",
                        isSelected
                          ? "bg-[var(--surface-l3)] bg-[image:var(--surface-l3-bg)] font-semibold text-foreground shadow-[var(--rc-elev-l3)]"
                          : "bg-[var(--surface-well)] text-muted-foreground hover:text-foreground"
                      )}
                    >
                      {t(label)} {size}
                    </button>
                  )
                )
              })}
            </div>
          )}
          {(offline || error || info || data?.truncated) && (
            <button
              role="status"
              className="mx-4 mb-2 rounded-[var(--rc-radius-card-inner)] bg-muted px-3.5 py-2.5 text-xs"
              onClick={() => {
                notice("")
                void refresh()
              }}
            >
              {t(
                offline
                  ? "连接中断，正在重连"
                  : error
                    ? "加载失败，点击重试"
                    : info || "仅显示前 100 项"
              )}
            </button>
          )}
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-muted/40 px-4 pt-3 pb-5 dark:bg-sidebar/55">
            {!data && !error ? (
              <div className="flex flex-1 items-center justify-center">
                <LoaderCircle className="animate-spin text-muted-foreground" />
              </div>
            ) : data && !items.length ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-3 pb-12 text-center">
                <Check className="size-7 text-muted-meta" />
                <span className="text-sm font-medium text-foreground">{t("全部处理完毕")}</span>
                {!office && (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      show(false)
                      window.location.hash = "#/dev/task-board"
                    }}
                  >
                    {(counts?.runningSummary.total ?? 0) > 0
                      ? `${t("查看运行中任务")}（${counts?.runningSummary.total}）`
                      : t("查看任务看板")}
                  </Button>
                )}
              </div>
            ) : null}
            {list.map((n) => {
              const a = current === n,
                p = n.inlinePayload,
                r = p?.review,
                o = r?.options?.find((v) => v.optionIndex === choice)
              const urgent =
                n.riskLevel === "L3" || n.kind === "computer_use_takeover"
              return (
                <article
                  key={n.id}
                  className={
                    "mb-2 rounded-[var(--rc-radius-card)] bg-card px-4 text-sm transition-opacity motion-reduce:transition-none " +
                    (busy === n.id && done ? "opacity-60" : "")
                  }
                >
                  <button
                    className="w-full py-4 text-left"
                    disabled={!!busy}
                    aria-expanded={a}
                    onClick={() => {
                      expand(n.id)
                      choose(-1)
                      more(false)
                    }}
                  >
                    <span className="flex items-center gap-2 text-xs text-muted-foreground">
                      <span
                        className={
                          "shrink-0 rounded-md px-2 py-1 " +
                          (urgent
                            ? "bg-warning-soft text-warning-foreground"
                            : "bg-muted")
                        }
                      >
                        {t(
                          n.riskLevel === "L3" ? "高危操作确认" : kinds[n.kind]
                        )}
                      </span>
                      <span className="truncate">{n.sourceTitle}</span>
                      <Age item={n} />
                      <ChevronDown
                        className={"size-4 shrink-0 " + (a ? "rotate-180" : "")}
                      />
                    </span>
                    <strong
                      className={
                        "mt-2 block font-medium break-all " +
                        (a ? "" : "truncate")
                      }
                    >
                      {n.title}
                    </strong>
                  </button>
                  {a && (
                    <fieldset
                      disabled={!!busy}
                      className="min-w-0 space-y-3 pb-4"
                    >
                      {n.summary && (
                        <div className="rounded-[var(--rc-radius-card-inner)] bg-muted/70 p-3">
                          <pre
                            className={
                              "text-xs break-all whitespace-pre-wrap " +
                              (full ? "" : "line-clamp-4")
                            }
                          >
                            {n.summary}
                          </pre>
                          <button
                            className="mt-2 text-xs"
                            onClick={() => more(!full)}
                          >
                            {t(full ? "收起" : "展开全部")}
                          </button>
                          <button
                            className="ml-4 text-xs"
                            onClick={() =>
                              void navigator.clipboard?.writeText(n.summary!)
                            }
                          >
                            {t("复制")}
                          </button>
                        </div>
                      )}
                      {busy === n.id ? (
                        done ? (
                          <span>✓ {t("已处理")}</span>
                        ) : (
                          <LoaderCircle className="animate-spin" />
                        )
                      ) : inline(n) ? (
                        <>
                          {n.kind === "approval" ? (
                            <>
                              <div className="flex gap-3">
                                <button
                                  disabled={offline || error}
                                  className={
                                    btn +
                                    " flex-1 bg-primary text-primary-foreground hover:bg-primary/90"
                                  }
                                  onClick={() => submit(n, "approved")}
                                >
                                  {t("允许一次")}
                                </button>
                                <button
                                  disabled={offline || error}
                                  className={
                                    btn +
                                    " bg-destructive-soft text-destructive-foreground"
                                  }
                                  onClick={() => submit(n, "rejected")}
                                >
                                  {t("拒绝")}
                                </button>
                              </div>
                              {p?.allowAlways && (
                                <AlwaysApproval
                                  key={n.target.approvalId}
                                  disabled={offline || error}
                                  source={n.sourceTitle}
                                  title={n.title}
                                  onConfirm={() => submit(n, "always")}
                                />
                              )}
                            </>
                          ) : (
                            <>
                              {p?.options?.map((label, i) => (
                                <button
                                  key={i}
                                  aria-pressed={choice === i}
                                  className={
                                    btn +
                                    " block w-full bg-muted/60 text-left break-all aria-pressed:bg-primary/10"
                                  }
                                  onClick={() => choose(i)}
                                >
                                  {choice === i ? "◉ " : "○ "}
                                  {label}
                                </button>
                              ))}
                              {r &&
                                o?.optionId === r.optionId &&
                                choice >= 0 && (
                                  <p className="break-all">
                                    → {o?.nextTargetName || r.nextTargetName} ·{" "}
                                    {o?.nextTaskPreview || r.nextTaskPreview}
                                  </p>
                                )}
                              <button
                                disabled={choice < 0 || offline || error}
                                className={
                                  btn +
                                  " w-full bg-primary text-primary-foreground hover:bg-primary/90"
                                }
                                onClick={() => submit(n)}
                              >
                                {t("确认提交")}
                              </button>
                            </>
                          )}
                          <button
                            className="text-xs text-muted-foreground"
                            onClick={() => jump(n)}
                          >
                            {t(
                              n.domain === "botgroup" ? "查看群聊" : "查看会话"
                            )}{" "}
                            ↗
                          </button>
                        </>
                      ) : (
                        <button
                          className={btn + " w-full bg-secondary"}
                          onClick={() => jump(n)}
                        >
                          {t(
                            n.kind === "computer_use_takeover"
                              ? "前往接管"
                              : n.domain === "botgroup"
                                ? "查看群聊"
                                : "查看会话"
                          )}{" "}
                          ↗
                        </button>
                      )}
                    </fieldset>
                  )}
                </article>
              )
            })}
          </div>
        </SheetContent>
      </Sheet>
    </Context.Provider>
  )
}
