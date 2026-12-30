import {
  AlertCircleIcon,
  AtSignIcon,
  CheckCircle2Icon,
  CheckIcon,
  Loader2Icon,
  PauseCircleIcon,
  PlayIcon,
  RotateCcwIcon,
  XIcon,
} from "lucide-react"
import type { BotGroupPauseReason, BotGroupPauseState } from "@/lib/gateway-api"
import { cn } from "@/lib/utils"

export interface BotGroupPauseCopy {
  tone: "warning" | "neutral"
  icon: "pause" | "confirm" | "recover" | "mention"
  title: string
  description: string
  actionKind: "resume" | "mention"
  actionLabel: string
}

/**
 * 协作群底部引导插槽三级互斥判定：
 * 1. 有活跃成员运行中 -> 隐藏停摆卡
 * 2. 存在未决待拍板卡 -> 仅展示 BotGroupPendingAskBar，绝不双卡叠加
 * 3. 无活跃、无待拍板且未被本次视图收起 -> 展示停摆状态卡
 */
export function resolveVisibleBotGroupPauseState(input: {
  pauseState?: BotGroupPauseState | null
  liveActivityCount: number
  pendingAskCount: number
  dismissedPauseId?: string | null
}): BotGroupPauseState | null {
  if (input.liveActivityCount > 0) return null
  if (input.pendingAskCount > 0) return null
  const state = input.pauseState ?? null
  if (!state || !state.id) return null
  if (input.dismissedPauseId && input.dismissedPauseId === state.id) return null
  return state
}

/**
 * 将服务端结构化停摆态映射为面向用户的纯中文人话文案（零研发调度词）。
 */
export function resolveBotGroupPauseCopy(state: BotGroupPauseState): BotGroupPauseCopy {
  const reason: BotGroupPauseReason = state.reason
  if (reason === "all_passed" || !state.canContinue) {
    if (reason === "all_passed") {
      return {
        tone: "neutral",
        icon: "mention",
        title: "当前暂无成员直接接手，等待你的指示",
        description: "可在下方 @对应成员 或补充需求后发送",
        actionKind: "mention",
        actionLabel: "@指定成员",
      }
    }
    return {
      tone: "neutral",
      icon: "mention",
      title:
        reason === "pingpong_limit"
          ? "成员来回讨论已达本轮上限，暂已停驻"
          : "本轮自动协作已达步数上限，暂已停驻",
      description: "请补充需求或 @对应成员 指定下一步",
      actionKind: "mention",
      actionLabel: "@指定成员",
    }
  }

  switch (reason) {
    case "hop_limit":
      return {
        tone: "warning",
        icon: "pause",
        title: "本轮自动协作已达步数上限，暂已停驻",
        description: "点击继续可顺延本轮配额，按当前上下文接着推进",
        actionKind: "resume",
        actionLabel: "继续推进",
      }
    case "pingpong_limit":
      return {
        tone: "warning",
        icon: "pause",
        title: "成员来回讨论已达本轮上限，暂已停驻",
        description: "点击继续可顺延本轮配额，按当前上下文接着推进",
        actionKind: "resume",
        actionLabel: "继续推进",
      }
    case "awaiting_confirmation":
      return {
        tone: "warning",
        icon: "confirm",
        title: "方案已就绪，等待你确认后继续",
        description: "如需调整请直接回复，或一键确认放行推进",
        actionKind: "resume",
        actionLabel: "确认并继续",
      }
    case "interrupted_recovery":
      return {
        tone: "warning",
        icon: "recover",
        title: "服务重连后任务已暂停，待你恢复",
        description: "核对上方进度后，点击继续将自动安全接续",
        actionKind: "resume",
        actionLabel: "继续推进",
      }
  }
}

export interface BotGroupPauseStatusBarProps {
  pauseState: BotGroupPauseState | null
  submitting: boolean
  resumedSuccess?: boolean
  errorMessage?: string
  onResume: () => void
  onMentionMember: () => void
  onDismiss: (pauseId: string) => void
  className?: string
}

/**
 * 协作群输入栏正上方的停摆显式状态卡与「一键继续推进」入口：
 * - 纯实底无边框柔底（零毛玻璃、无边框套框）；
 * - 桌面端紧凑单条，≤480px 自动上下两段折行且按钮/关闭热区 ≥44px；
 * - 根节点 role="status" 不抢占群输入框键盘焦点。
 */
export function BotGroupPauseStatusBar({
  pauseState,
  submitting,
  resumedSuccess = false,
  errorMessage = "",
  onResume,
  onMentionMember,
  onDismiss,
  className,
}: BotGroupPauseStatusBarProps) {
  if (!pauseState) return null
  const copy = resolveBotGroupPauseCopy(pauseState)
  const isWarning = copy.tone === "warning"
  const locked = submitting || resumedSuccess

  const LeadingIcon =
    copy.icon === "confirm"
      ? CheckCircle2Icon
      : copy.icon === "recover"
        ? RotateCcwIcon
        : copy.icon === "mention"
          ? AtSignIcon
          : PauseCircleIcon

  const ActionIcon =
    copy.actionKind === "mention"
      ? AtSignIcon
      : copy.icon === "confirm"
        ? CheckIcon
        : PlayIcon

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="botgroup-pause-status-bar"
      data-pause-reason={pauseState.reason}
      className={cn(
        "relative mb-2 rounded-xl px-3.5 py-2.5 animate-in fade-in-0 slide-in-from-bottom-1 duration-150 motion-reduce:animate-none",
        isWarning ? "bg-[var(--warning-soft)]" : "bg-muted/75",
        className
      )}
    >
      <div className="flex flex-col gap-2.5 min-[481px]:flex-row min-[481px]:items-center min-[481px]:justify-between min-[481px]:gap-3">
        <div className="flex min-w-0 flex-1 items-start gap-2.5 max-[480px]:pr-8">
          <LeadingIcon
            aria-hidden="true"
            className={cn(
              "mt-0.5 size-4 shrink-0",
              isWarning ? "text-[var(--warning-foreground)]" : "text-muted-foreground"
            )}
          />
          <div className="min-w-0 flex-1">
            <p
              className={cn(
                "text-[13px] font-semibold leading-snug",
                isWarning ? "text-[var(--warning-foreground)]" : "text-foreground"
              )}
            >
              {copy.title}
            </p>
            <p
              className={cn(
                "mt-0.5 text-xs leading-relaxed",
                isWarning ? "text-foreground/80" : "text-muted-foreground"
              )}
            >
              {copy.description}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 max-[480px]:w-full">
          <button
            type="button"
            data-testid="botgroup-pause-primary-action"
            disabled={copy.actionKind === "resume" ? locked : false}
            aria-busy={copy.actionKind === "resume" ? submitting : undefined}
            onClick={copy.actionKind === "resume" ? onResume : onMentionMember}
            className="inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-full bg-primary px-3.5 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-55 max-[480px]:min-h-[44px] max-[480px]:flex-1"
          >
            {copy.actionKind === "resume" && submitting ? (
              <>
                <Loader2Icon aria-hidden="true" className="size-3.5 motion-safe:animate-spin" />
                <span>正在恢复…</span>
              </>
            ) : copy.actionKind === "resume" && resumedSuccess ? (
              <>
                <CheckIcon aria-hidden="true" className="size-3.5" />
                <span>已恢复推进</span>
              </>
            ) : (
              <>
                <ActionIcon aria-hidden="true" className="size-3.5" />
                <span>{copy.actionLabel}</span>
              </>
            )}
          </button>

          <button
            type="button"
            data-testid="botgroup-pause-dismiss"
            aria-label="暂不处理"
            title="暂不处理"
            disabled={submitting}
            onClick={() => onDismiss(pauseState.id)}
            className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg text-foreground/55 transition-colors hover:bg-foreground/8 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40 max-[480px]:absolute max-[480px]:top-0.5 max-[480px]:right-0.5 max-[480px]:size-11"
          >
            <XIcon aria-hidden="true" className="size-3.5" />
          </button>
        </div>
      </div>

      {errorMessage && (
        <div
          role="alert"
          data-testid="botgroup-pause-error"
          className={cn(
            "mt-2 flex flex-wrap items-center justify-between gap-2 border-t pt-2 text-xs",
            isWarning ? "border-[var(--warning-foreground)]/15" : "border-border/85"
          )}
        >
          <span className="inline-flex min-w-0 items-center gap-1.5 text-[var(--destructive-foreground)]">
            <AlertCircleIcon aria-hidden="true" className="size-3.5 shrink-0" />
            <span className="min-w-0 wrap-anywhere">{errorMessage}</span>
          </span>
          <button
            type="button"
            data-testid="botgroup-pause-retry"
            disabled={submitting}
            onClick={onResume}
            className="inline-flex h-7 shrink-0 items-center justify-center rounded-md px-2 text-xs font-semibold text-[var(--destructive-foreground)] transition-colors hover:bg-[var(--destructive-soft)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-[480px]:min-h-[44px]"
          >
            重试
          </button>
        </div>
      )}
    </div>
  )
}
