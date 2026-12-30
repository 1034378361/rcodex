import {
  AlertTriangleIcon,
  ChevronRightIcon,
  KeyRoundIcon,
  LockKeyholeIcon,
  Trash2Icon,
} from "lucide-react"
import { Spinner } from "@/components/ui/spinner"
import type {
  DockerSandboxMode,
  SandboxResourceDraft,
  SandboxResourceErrors,
} from "@/lib/computer-use-sandbox-api"
import { cn } from "@/lib/utils"

const MODE_OPTIONS: Array<{
  value: DockerSandboxMode
  title: string
  badge?: string
  description: string
}> = [
  {
    value: "shared",
    title: "共享常驻",
    badge: "默认",
    description: "一次登录所有助手共用，切换更快、更省内存",
  },
  {
    value: "isolated",
    title: "独立隔离",
    description: "每次任务单独开启浏览器，登录状态互不互通",
  },
]

/** 「运行模式」2 选 1 无边线色阶双选卡组（研发态 / 办公态双主题严格 Token 化）。 */
export function SandboxModeSelector({
  isOffice,
  mode,
  switchingTo,
  disabled,
  onSelectMode,
}: {
  isOffice: boolean
  mode: DockerSandboxMode
  switchingTo: DockerSandboxMode | null
  disabled: boolean
  onSelectMode: (nextMode: DockerSandboxMode) => void
}) {
  const fgPrimary = isOffice ? "text-[var(--office-fg)]" : "text-foreground"
  const fgMuted = isOffice ? "text-[var(--office-fg-muted)]" : "text-muted-foreground"

  return (
    <div className="flex flex-col gap-2">
      <span className={cn("text-xs font-medium", fgMuted)}>运行模式</span>
      <div
        role="radiogroup"
        aria-label="运行模式"
        className="grid grid-cols-1 gap-2 sm:grid-cols-2"
      >
        {MODE_OPTIONS.map((opt) => {
          const selected = mode === opt.value
          const loadingThis = switchingTo === opt.value
          return (
            <button
              key={opt.value}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={disabled || switchingTo !== null}
              onClick={() => {
                if (!selected) onSelectMode(opt.value)
              }}
              className={cn(
                "flex min-h-[44px] flex-col rounded-[12px] px-3.5 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] disabled:cursor-not-allowed disabled:opacity-55",
                selected
                  ? isOffice
                    ? "bg-[var(--office-seg-active)] shadow-2xs ring-1 ring-inset ring-[var(--office-hairline-strong)]"
                    : "bg-background shadow-2xs ring-1 ring-inset ring-foreground/20 dark:bg-card dark:ring-foreground/25"
                  : isOffice
                    ? "bg-[var(--office-muted)]/60 hover:bg-[var(--office-hover)]/75"
                    : "bg-muted/55 hover:bg-muted/85"
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    aria-hidden="true"
                    className={cn(
                      "size-3.5 shrink-0 rounded-full",
                      selected
                        ? isOffice
                          ? "border-[4px] border-[var(--office-primary)] bg-[var(--office-seg-active)]"
                          : "border-[4px] border-primary bg-background"
                        : isOffice
                          ? "ring-[1.5px] ring-inset ring-[var(--office-fg-muted)]/45"
                          : "ring-[1.5px] ring-inset ring-muted-foreground/45"
                    )}
                  />
                  <span className={cn("truncate text-[13px] font-semibold", fgPrimary)}>
                    {opt.title}
                  </span>
                  {opt.badge && (
                    <span
                      className={cn(
                        "shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap",
                        selected
                          ? isOffice
                            ? "bg-[var(--office-vermilion-soft)] text-[var(--office-vermilion-text)]"
                            : "bg-primary/10 text-foreground"
                          : isOffice
                            ? "bg-[var(--office-secondary)] text-[var(--office-fg-secondary)]"
                            : "bg-muted text-muted-foreground"
                      )}
                    >
                      {opt.badge}
                    </span>
                  )}
                </div>
                {loadingThis && <Spinner className="size-3.5 shrink-0" />}
              </div>
              <span className={cn("mt-1 pl-[22px] text-xs leading-relaxed", fgMuted)}>
                {opt.description}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

/** 共享模式专属独立操作行：「共享登录状态 -> 清空登录态」及 409 原位阻断警示条。 */
export function SandboxSharedProfileRow({
  isOffice,
  clearing,
  busyWarning,
  onRequestClear,
}: {
  isOffice: boolean
  clearing: boolean
  busyWarning: boolean
  onRequestClear: () => void
}) {
  const fgPrimary = isOffice ? "text-[var(--office-fg)]" : "text-foreground"
  const fgSecondary = isOffice ? "text-[var(--office-fg-secondary)]" : "text-foreground/80"
  const fgMuted = isOffice ? "text-[var(--office-fg-muted)]" : "text-muted-foreground"

  return (
    <div className="flex flex-col">
      <div
        className={cn(
          "flex flex-wrap items-center justify-between gap-2 rounded-[10px] px-3.5 py-2.5",
          isOffice ? "bg-[var(--office-muted)]/55" : "bg-muted/55"
        )}
      >
        <span className={cn("inline-flex items-center gap-2 text-[13px] font-medium", fgPrimary)}>
          <KeyRoundIcon className={cn("size-3.5 shrink-0", fgMuted)} />
          <span>共享登录状态</span>
        </span>
        <button
          type="button"
          disabled={clearing}
          onClick={onRequestClear}
          className={cn(
            "inline-flex h-8 items-center gap-1.5 rounded-[10px] px-2.5 text-xs font-medium transition-colors hover:bg-[var(--destructive-soft)] hover:text-[var(--destructive-foreground)] disabled:opacity-45 max-sm:min-h-[44px]",
            fgSecondary
          )}
        >
          <Trash2Icon className="size-3.5" />
          <span>清空登录态</span>
        </button>
      </div>

      {busyWarning && (
        <div
          role="alert"
          className="mt-2 flex items-start gap-2 rounded-[10px] bg-[var(--warning-soft)] px-3 py-2 text-xs leading-relaxed text-[var(--warning-foreground)]"
        >
          <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0" />
          <span>
            当前有浏览器任务正在运行，请先结束正在使用浏览器的任务后再清空登录状态。
          </span>
        </div>
      )}
    </div>
  )
}

export interface SandboxSecretsEntryRowProps {
  isOffice: boolean
  count?: number | null
  onOpenManage: () => void
}

/**
 * 浏览器沙箱主设置卡单行轻量入口「网站登录凭据 → 管理」（约 48px，零废话副标题）。
 */
export function SandboxSecretsEntryRow({
  isOffice,
  count,
  onOpenManage,
}: SandboxSecretsEntryRowProps) {
  const fgPrimary = isOffice ? "text-[var(--office-fg)]" : "text-foreground"
  const fgMuted = isOffice ? "text-[var(--office-fg-muted)]" : "text-muted-foreground"
  const surface = isOffice ? "bg-[var(--office-muted)]/55" : "bg-muted/55"

  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-between gap-2 rounded-[10px] px-3.5 py-2.5",
        surface
      )}
    >
      <div className="flex min-w-0 items-center gap-2">
        <LockKeyholeIcon className={cn("size-3.5 shrink-0", fgMuted)} aria-hidden="true" />
        <span className={cn("text-[13px] font-medium", fgPrimary)}>网站登录凭据</span>
        {typeof count === "number" && count > 0 && (
          <span className={cn("text-xs tabular-nums", fgMuted)}>· 已存 {count} 项</span>
        )}
      </div>
      <button
        type="button"
        data-testid="sandbox-secrets-manage-btn"
        onClick={onOpenManage}
        className={cn(
          "inline-flex h-8 shrink-0 items-center gap-1 rounded-[10px] px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] max-sm:min-h-[44px]",
          isOffice
            ? "text-[var(--office-fg-secondary)] hover:bg-[var(--office-hover)] hover:text-[var(--office-fg)]"
            : "text-foreground/80 hover:bg-muted hover:text-foreground"
        )}
      >
        <span>管理</span>
        <ChevronRightIcon className="size-3.5" aria-hidden="true" />
      </button>
    </div>
  )
}

function NumericSuffixField({
  isOffice,
  label,
  value,
  unit,
  min,
  max,
  step,
  error,
  onChange,
  onBlur,
}: {
  isOffice: boolean
  label: string
  value: string
  unit: string
  min: number
  max: number
  step: number
  error?: string
  onChange: (next: string) => void
  onBlur: () => void
}) {
  const fgPrimary = isOffice ? "text-[var(--office-fg)]" : "text-foreground"
  const fgSecondary = isOffice ? "text-[var(--office-fg-secondary)]" : "text-foreground/80"
  const fgMuted = isOffice ? "text-[var(--office-fg-muted)]" : "text-muted-foreground"
  const hasError = Boolean(error)

  return (
    <label className="flex flex-col gap-1.5">
      <span className={cn("text-xs font-medium", fgSecondary)}>{label}</span>
      <div
        className={cn(
          "flex h-9 w-full items-center overflow-hidden rounded-[10px] transition-[box-shadow,border-color] max-sm:min-h-[44px]",
          hasError
            ? isOffice
              ? "bg-[var(--office-card)] shadow-[0_0_0_1px_var(--destructive)] focus-within:ring-2 focus-within:ring-[var(--destructive)]/35"
              : "border border-[var(--destructive)] bg-background ring-1 ring-[var(--destructive)]/25 focus-within:ring-[var(--destructive)]/40"
            : isOffice
              ? "bg-[var(--office-card)] shadow-[0_0_0_1px_var(--office-hairline)] focus-within:ring-2 focus-within:ring-[var(--ring)]"
              : "border border-border/85 bg-background focus-within:ring-2 focus-within:ring-[var(--ring)]"
        )}
      >
        <input
          type="number"
          inputMode="numeric"
          min={min}
          max={max}
          step={step}
          value={value}
          aria-invalid={hasError}
          onChange={(e) => onChange(e.target.value)}
          onBlur={onBlur}
          className={cn(
            "min-w-0 flex-1 bg-transparent px-3 font-mono text-xs tabular-nums outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none",
            fgPrimary
          )}
        />
        <span
          aria-hidden="true"
          className={cn("shrink-0 select-none pr-3 text-xs font-medium", fgMuted)}
        >
          {unit}
        </span>
      </div>
      {error && (
        <span role="alert" className="text-[11.5px] text-[var(--destructive-foreground)]">
          {error}
        </span>
      )}
    </label>
  )
}

/** 高级折叠区「资源与休眠」2 列数字输入表单（375px 自动单列）。 */
export function SandboxResourceFieldsGroup({
  isOffice,
  mode,
  draft,
  errors,
  onChange,
  onBlurValidate,
}: {
  isOffice: boolean
  mode: DockerSandboxMode
  draft: SandboxResourceDraft
  errors: SandboxResourceErrors
  onChange: (patch: Partial<SandboxResourceDraft>) => void
  onBlurValidate: () => void
}) {
  const fgMuted = isOffice ? "text-[var(--office-fg-muted)]" : "text-muted-foreground"

  return (
    <div className="flex flex-col gap-3">
      <span className={cn("text-[11.5px] font-medium", fgMuted)}>资源与休眠</span>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <NumericSuffixField
          isOffice={isOffice}
          label="内存上限"
          value={draft.memoryMiB}
          unit="MB"
          min={1024}
          max={8192}
          step={512}
          error={errors.memoryMiB}
          onChange={(memoryMiB) => onChange({ memoryMiB })}
          onBlur={onBlurValidate}
        />
        <NumericSuffixField
          isOffice={isOffice}
          label="CPU 核心数"
          value={draft.cpus}
          unit="核"
          min={1}
          max={8}
          step={1}
          error={errors.cpus}
          onChange={(cpus) => onChange({ cpus })}
          onBlur={onBlurValidate}
        />
        {mode === "shared" && (
          <>
            <NumericSuffixField
              isOffice={isOffice}
              label="空闲自动暂停"
              value={draft.idlePauseMin}
              unit="分钟"
              min={1}
              max={60}
              step={1}
              error={errors.idlePauseMin}
              onChange={(idlePauseMin) => onChange({ idlePauseMin })}
              onBlur={onBlurValidate}
            />
            <NumericSuffixField
              isOffice={isOffice}
              label="空闲自动停止"
              value={draft.idleStopMin}
              unit="分钟"
              min={5}
              max={1440}
              step={5}
              error={errors.idleStopMin}
              onChange={(idleStopMin) => onChange({ idleStopMin })}
              onBlur={onBlurValidate}
            />
          </>
        )}
      </div>
      {mode === "shared" && (
        <p className={cn("text-[11.5px] leading-relaxed", fgMuted)}>
          资源上限按需弹性占用，闲置超时自动暂停或停止。
        </p>
      )}
    </div>
  )
}
