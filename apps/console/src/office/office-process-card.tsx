import * as React from "react"
import {
  CheckCircle2Icon,
  CheckIcon,
  ChevronDownIcon,
  SquareIcon,
  XCircleIcon,
} from "lucide-react"
import type { SessionPlanStep, TimelineTraceStep } from "@/lib/sessions-api"
import {
  collapseOfficeProcessSteps,
  deriveOfficeProcessCardStatus,
  formatOfficeElapsed,
  mapPlanStepToOfficeItem,
} from "@/office/office-process-mapper"
import { cn } from "@/lib/utils"
import { useI18n } from "@/lib/i18n"
import { AiShimmerStatus } from "@/components/ui/motion"

export interface OfficeProcessCardProps {
  steps: TimelineTraceStep[]
  planSteps?: SessionPlanStep[]
  startedAt?: string
  endedAt?: string
  isLiveTurn: boolean
  sessionStatus?: string
  hasPendingApproval?: boolean
  traceFailed?: boolean
  onJumpToApproval?: () => void
  className?: string
}

/**
 * 办公化过程可视化卡片（严格遵循静谧编辑室语义 Token 与零技术词脱敏规范）：
 * - 运行中：默认展开最新 5 步 + 左侧朱砂竖线 + 仅页面可见时每秒更新的等宽计时器；
 * - 完成后：自动温和收折为 1 行轻量摘要条（按需展开复查，封顶 12 步）；
 * - 完整覆盖等待确认、用户停止（灰标已中断，绝不伪造完成）与失败三态。
 */
export function OfficeProcessCard({
  steps,
  planSteps = [],
  startedAt,
  endedAt,
  isLiveTurn,
  sessionStatus,
  hasPendingApproval = false,
  traceFailed = false,
  onJumpToApproval,
  className,
}: OfficeProcessCardProps) {
  const { isEnglish, t } = useI18n()
  const hasErrorStep = steps.some((s) => s.status === "error" || s.kind === "error")
  const status = deriveOfficeProcessCardStatus({
    isLiveTurn,
    sessionStatus,
    hasPendingApproval,
    traceFailed,
    hasErrorStep,
  })

  const [collapsed, setCollapsed] = React.useState(status === "done")
  const [expandedAll, setExpandedAll] = React.useState(false)
  const [nowMs, setNowMs] = React.useState(() => Date.now())
  const prevStatusRef = React.useRef(status)

  // 运行结束转为正常完成时自动温和折叠，避免挤压最终正文阅读
  React.useEffect(() => {
    const prev = prevStatusRef.current
    prevStatusRef.current = status
    if (prev !== status) {
      if (status === "done") {
        setCollapsed(true)
        setExpandedAll(false)
      } else if (status === "running" || status === "approval" || status === "failed") {
        setCollapsed(false)
      }
    }
  }, [status])

  // 可见性感知 1s 计时器：仅运行中且页面可见时刷新，失焦暂停、结束/卸载即刻清除
  React.useEffect(() => {
    if (status !== "running") return
    const tick = () => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return
      setNowMs(Date.now())
    }
    const timer = window.setInterval(tick, 1000)
    const onVisibility = () => {
      if (document.visibilityState === "visible") setNowMs(Date.now())
    }
    document.addEventListener("visibilitychange", onVisibility)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener("visibilitychange", onVisibility)
    }
  }, [status])

  const collapsedResult = React.useMemo(
    () =>
      collapseOfficeProcessSteps(steps, {
        expandedAll,
        isInterrupted: status === "interrupted",
      }),
    [steps, expandedAll, status]
  )

  const planViews = React.useMemo(
    () => planSteps.map((s, idx) => mapPlanStepToOfficeItem(s, idx)),
    [planSteps]
  )

  const elapsed = formatOfficeElapsed(startedAt, endedAt, status === "running", nowMs)
  const latestStepLabel =
    collapsedResult.visibleSteps[collapsedResult.visibleSteps.length - 1]?.label ||
    "正在整理需求与素材"
  const stepCountForSummary = Math.max(collapsedResult.totalMergedCount, planViews.length, 1)

  const barToneClass =
    status === "running"
      ? "bg-[var(--office-vermilion)]"
      : status === "approval"
        ? "bg-[var(--warning)]"
        : status === "failed"
          ? "bg-[var(--destructive)]"
          : status === "interrupted"
            ? "bg-[var(--office-hairline-strong)]"
            : "bg-[var(--success)]"

  // 正常完成后的 1 行轻摘要折叠态
  if (status === "done" && collapsed) {
    return (
      <button
        type="button"
        onClick={() => setCollapsed(false)}
        className={cn(
          "inline-flex max-w-[92%] items-center gap-1.5 self-start rounded-full bg-[var(--office-card-warm)] px-3 py-1.5 text-xs text-[var(--office-fg-secondary)] transition-colors hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] tabular-nums max-sm:min-h-[44px]",
          className
        )}
      >
        <CheckCircle2Icon className="size-3.5 shrink-0 text-[var(--success)]" />
        <span className="truncate">
          已完成 {stepCountForSummary} 个步骤
          {elapsed.label ? ` · 耗时 ${elapsed.label}` : ""}
        </span>
        <ChevronDownIcon className="size-3.5 shrink-0 opacity-70" />
      </button>
    )
  }

  return (
    <div
      className={cn(
        "office-card-surface relative w-full max-w-[92%] self-start overflow-hidden rounded-2xl py-2.5 pr-3.5 pl-4 text-xs",
        className
      )}
    >
      <span
        aria-hidden="true"
        className={cn("absolute top-2.5 bottom-2.5 left-0 w-[2.5px] rounded-r-full", barToneClass)}
      />

      {/* 顶行状态与计时 */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          {status === "running" && (
            <>
              <span
                aria-hidden="true"
                className="rc-office-pulse size-2 shrink-0 rounded-full bg-[var(--office-vermilion)]"
              />
              <AiShimmerStatus
                running
                stageKey={latestStepLabel}
                label={isEnglish ? `${t(latestStepLabel)}…` : `正在${latestStepLabel}…`}
                className="truncate font-medium text-[var(--office-fg)]"
              />
            </>
          )}
          {status === "approval" && (
            <>
              <span
                aria-hidden="true"
                className="size-2 shrink-0 rounded-full bg-[var(--warning)]"
              />
              <span className="truncate font-medium text-[var(--warning-foreground)]">
                等待您确认一项操作
              </span>
            </>
          )}
          {status === "done" && (
            <>
              <CheckCircle2Icon className="size-3.5 shrink-0 text-[var(--success)]" />
              <span className="truncate font-medium text-[var(--office-fg)] tabular-nums">
                已完成 {stepCountForSummary} 个步骤
                {elapsed.label ? ` · 耗时 ${elapsed.label}` : ""}
              </span>
            </>
          )}
          {status === "interrupted" && (
            <>
              <SquareIcon className="size-2.5 shrink-0 fill-current text-[var(--office-fg-muted)]" />
              <span className="truncate font-medium text-[var(--office-fg-secondary)] tabular-nums">
                已停止 · 完成 {collapsedResult.totalMergedCount} 步
                {elapsed.label ? ` · 耗时 ${elapsed.label}` : ""}
              </span>
            </>
          )}
          {status === "failed" && (
            <>
              <XCircleIcon className="size-3.5 shrink-0 text-[var(--destructive)]" />
              <span className="truncate font-medium text-[var(--destructive-foreground)] tabular-nums">
                执行未完成{elapsed.label ? ` · 耗时 ${elapsed.label}` : ""}
              </span>
            </>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {status === "running" && startedAt && (
            <span className="text-[11px] text-[var(--office-fg-muted)] tabular-nums">
              {elapsed.clock}
            </span>
          )}
          {status === "approval" && onJumpToApproval && (
            <button
              type="button"
              onClick={onJumpToApproval}
              className="text-[11px] font-medium text-[var(--warning-foreground)] underline-offset-2 hover:underline max-sm:min-h-[44px]"
            >
              去确认 ↓
            </button>
          )}
          {(status === "done" || status === "interrupted" || status === "failed") && (
            <button
              type="button"
              aria-label={collapsed ? "展开步骤" : "收起步骤"}
              onClick={() => setCollapsed((v) => !v)}
              className="inline-flex size-6 items-center justify-center rounded-md text-[var(--office-fg-muted)] hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] max-sm:min-h-[44px] max-sm:min-w-[44px]"
            >
              <ChevronDownIcon
                className={cn("size-3.5 transition-transform", !collapsed && "rotate-180")}
              />
            </button>
          )}
        </div>
      </div>

      {/* 展开主体 */}
      {!collapsed && (
        <>
          {planViews.length > 0 && (
            <div className="mt-2 space-y-1.5 border-t border-[var(--office-hairline)] pt-2">
              {planViews.slice(0, 12).map((item) => (
                <div key={item.index} className="flex items-start gap-2 text-xs leading-[1.5]">
                  {item.status === "completed" ? (
                    <CheckIcon className="mt-0.5 size-3.5 shrink-0 text-[var(--success)]" />
                  ) : item.status === "running" ? (
                    <span
                      aria-hidden="true"
                      className="rc-office-pulse mt-1.5 size-1.5 shrink-0 rounded-full bg-[var(--office-vermilion)]"
                    />
                  ) : (
                    <span
                      aria-hidden="true"
                      className="mt-1.5 size-1.5 shrink-0 rounded-full border border-[var(--office-hairline-strong)]"
                    />
                  )}
                  <span
                    className={cn(
                      "min-w-0 flex-1 break-words",
                      item.status === "completed"
                        ? "text-[var(--office-fg-muted)]"
                        : item.status === "running"
                          ? "font-medium text-[var(--office-fg)]"
                          : "text-[var(--office-fg-secondary)]"
                    )}
                  >
                    {item.text}
                  </span>
                </div>
              ))}
            </div>
          )}

          {collapsedResult.visibleSteps.length > 0 && (
            <div className="mt-2 space-y-1.5 border-t border-[var(--office-hairline)] pt-2">
              {!expandedAll && collapsedResult.hiddenBeforeExpandCount > 0 && (
                <button
                  type="button"
                  onClick={() => setExpandedAll(true)}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--office-fg-muted)] hover:text-[var(--office-fg)] tabular-nums max-sm:min-h-[44px]"
                >
                  已收起较早的 {collapsedResult.hiddenBeforeExpandCount} 步 · 展开全部
                </button>
              )}
              {expandedAll && collapsedResult.omittedBeyondCapCount > 0 && (
                <div className="text-[11px] text-[var(--office-fg-muted)] tabular-nums">
                  已省略更早的 {collapsedResult.omittedBeyondCapCount} 步
                </div>
              )}

              {collapsedResult.visibleSteps.map((step, idx) => {
                const isLast = idx === collapsedResult.visibleSteps.length - 1
                const showRunning = step.status === "running" && status === "running" && isLast
                if (step.status === "error") {
                  return (
                    <div
                      key={step.id}
                      className="flex items-center gap-2 rounded-lg bg-[var(--destructive-soft)] px-2 py-1 text-[12px] leading-[1.5] text-[var(--destructive-foreground)]"
                    >
                      <XCircleIcon className="size-3 shrink-0" />
                      <span className="min-w-0 truncate tabular-nums">{step.displayLabel}</span>
                    </div>
                  )
                }
                return (
                  <div
                    key={step.id}
                    className="flex items-center gap-2 text-[12px] leading-[1.5]"
                  >
                    {showRunning ? (
                      <span
                        aria-hidden="true"
                        className="rc-office-pulse size-1.5 shrink-0 rounded-full bg-[var(--office-vermilion)]"
                      />
                    ) : step.status === "interrupted" ? (
                      <SquareIcon className="size-2 shrink-0 fill-current text-[var(--office-fg-muted)]" />
                    ) : (
                      <CheckIcon className="size-3 shrink-0 text-[var(--success)]" />
                    )}
                    <span
                      className={cn(
                        "min-w-0 truncate tabular-nums",
                        showRunning
                          ? "font-medium text-[var(--office-fg)]"
                          : "text-[var(--office-fg-secondary)]"
                      )}
                    >
                      {step.displayLabel}
                    </span>
                    {step.status === "interrupted" && (
                      <span className="shrink-0 rounded-full bg-[var(--office-muted)] px-2 py-0.5 text-[10px] text-[var(--office-fg-muted)]">
                        已中断
                      </span>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </>
      )}
    </div>
  )
}
