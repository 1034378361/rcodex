import * as React from "react"
import {
  ArrowRightIcon,
  ClockIcon,
  EyeOffIcon,
  GlobeIcon,
  KeyRoundIcon,
  Loader2Icon,
  LockIcon,
  RefreshCwIcon,
  XIcon,
} from "lucide-react"
import { ClearBrowserStateControl } from "@/components/computer-use-control-bar"
import { Button } from "@/components/ui/button"
import {
  formatSharedLeaseBusySummary,
  parseComputerUseInitialUrl,
  type ComputerUseSharedLeaseBusy,
  type CreateComputerUseRequest,
} from "@/lib/computer-use-api"
import { cn } from "@/lib/utils"

export interface ComputerUseCreateFormProps {
  targetKey?: string
  pending: boolean
  isTaskBot?: boolean
  persistentProfileSupported?: boolean
  sharedLeaseBusy?: ComputerUseSharedLeaseBusy | null
  onDismissSharedLeaseBusy?: () => void
  resolveTaskBotName?: (taskBotId: string) => string | undefined
  onSubmit(
    input: Pick<CreateComputerUseRequest, "mode" | "initialUrl" | "incognito">
  ): void
  onClearBrowserState?: () => Promise<void>
}

/** 现代浏览器起始页：居中胶囊地址栏（自动补全协议）+ 共享占用原位引导 + 智能体登录态切换与清空。 */
export function ComputerUseCreateForm({
  targetKey,
  pending,
  isTaskBot = false,
  persistentProfileSupported = true,
  sharedLeaseBusy = null,
  onDismissSharedLeaseBusy,
  resolveTaskBotName,
  onSubmit,
  onClearBrowserState,
}: ComputerUseCreateFormProps) {
  const [initialUrl, setInitialUrl] = React.useState("")
  const [urlError, setUrlError] = React.useState("")
  const [incognito, setIncognito] = React.useState(false)
  const [pendingAction, setPendingAction] = React.useState<
    "incognito" | "retry" | null
  >(null)

  React.useEffect(() => {
    setInitialUrl("")
    setUrlError("")
    setIncognito(false)
    setPendingAction(null)
    onDismissSharedLeaseBusy?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetKey])

  React.useEffect(() => {
    if (!pending) setPendingAction(null)
  }, [pending])

  const submitWithOptions = React.useCallback(
    (forceIncognito?: boolean, action?: "incognito" | "retry") => {
      if (pending) return
      const parsed = parseComputerUseInitialUrl(initialUrl)
      if (!parsed.valid) {
        setUrlError("请输入有效的网址，例如 github.com")
        return
      }
      setUrlError("")
      setPendingAction(action ?? null)
      const useIncognito =
        forceIncognito !== undefined ? forceIncognito : isTaskBot && incognito
      onSubmit({
        mode: "manual",
        ...(parsed.initialUrl ? { initialUrl: parsed.initialUrl } : {}),
        ...(useIncognito ? { incognito: true } : {}),
      })
    },
    [incognito, initialUrl, isTaskBot, onSubmit, pending]
  )

  const trimmedUrl = initialUrl.trim()
  const previewParsed = React.useMemo(
    () => (trimmedUrl ? parseComputerUseInitialUrl(trimmedUrl) : null),
    [trimmedUrl]
  )
  const isSecureUrl = Boolean(
    previewParsed?.valid && previewParsed.initialUrl?.startsWith("https://")
  )

  return (
    <form
      noValidate
      className="flex min-h-full flex-1 flex-col items-center justify-center px-6 pt-8 pb-[10vh]"
      aria-busy={pending}
      onSubmit={(event) => {
        event.preventDefault()
        submitWithOptions()
      }}
    >
      <div className="flex w-full max-w-[392px] flex-col items-center">
        <div className="mb-6 flex flex-col items-center gap-3">
          <div className="flex size-11 items-center justify-center rounded-[var(--radius-2xl)] bg-[var(--surface-l2)] shadow-[var(--rc-elev-l2)]">
            <GlobeIcon className="size-5 text-foreground/80" />
          </div>
          <h3 className="text-[15px] font-semibold tracking-tight text-foreground">
            打开浏览器
          </h3>
        </div>

        <div
          className={cn(
            "group flex h-11 w-full items-center gap-2 rounded-full border border-border bg-card pr-1.5 pl-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-[border-color,box-shadow] focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/20 dark:border-input dark:bg-card/90",
            urlError &&
              "border-destructive focus-within:border-destructive focus-within:ring-destructive/20"
          )}
        >
          {isSecureUrl ? (
            <LockIcon
              aria-hidden="true"
              className="size-4 shrink-0 text-foreground/70"
            />
          ) : (
            <GlobeIcon
              aria-hidden="true"
              className="size-4 shrink-0 text-muted-foreground"
            />
          )}
          <input
            type="text"
            inputMode="url"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={2048}
            disabled={pending}
            value={initialUrl}
            aria-label="起始网址"
            aria-invalid={Boolean(urlError)}
            onChange={(event) => {
              setInitialUrl(event.target.value)
              if (urlError) setUrlError("")
              if (sharedLeaseBusy) onDismissSharedLeaseBusy?.()
            }}
            placeholder="输入网址，如 github.com"
            className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-meta disabled:opacity-50"
          />
          {initialUrl.length > 0 && !pending && (
            <button
              type="button"
              aria-label="清空网址"
              onClick={() => {
                setInitialUrl("")
                if (urlError) setUrlError("")
                if (sharedLeaseBusy) onDismissSharedLeaseBusy?.()
              }}
              className="inline-flex size-6 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <XIcon className="size-3.5" />
            </button>
          )}
          <Button
            type="submit"
            disabled={pending}
            className="h-8 shrink-0 gap-1 rounded-full px-3.5 text-xs font-medium"
          >
            {pending ? (
              <>
                <Loader2Icon className="size-3.5 motion-safe:animate-spin" />
                <span>启动中</span>
              </>
            ) : trimmedUrl.length > 0 ? (
              <>
                <span>前往</span>
                <ArrowRightIcon className="size-3.5" />
              </>
            ) : (
              <>
                <span>打开</span>
                <ArrowRightIcon className="size-3.5" />
              </>
            )}
          </Button>
        </div>

        {urlError && (
          <p role="alert" className="mt-2 text-center text-xs text-destructive">
            {urlError}
          </p>
        )}

        {sharedLeaseBusy && (
          <div
            role="alert"
            aria-live="polite"
            className="mt-3.5 w-full rounded-[14px] bg-[var(--warning-soft)] p-3.5 text-left animate-in fade-in-0 slide-in-from-top-1 duration-150 motion-reduce:animate-none"
          >
            <div className="flex items-start gap-2">
              <ClockIcon
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0 text-[var(--warning-foreground)]"
              />
              <p className="text-[13px] font-semibold leading-snug text-[var(--warning-foreground)] tabular-nums">
                {formatSharedLeaseBusySummary(sharedLeaseBusy, {
                  resolveTaskBotName,
                })}
              </p>
            </div>
            <p className="mt-1.5 pl-6 text-xs leading-relaxed text-foreground/80">
              无痕模式会开启独立临时浏览器，不共享登录状态，关闭后自动清理。
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2 pl-6 max-sm:pl-0">
              <button
                type="button"
                disabled={pending}
                onClick={() => submitWithOptions(true, "incognito")}
                className="inline-flex h-8 items-center justify-center gap-1.5 rounded-full bg-primary px-3.5 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-45 max-sm:min-h-[44px] max-sm:flex-1"
              >
                {pending && pendingAction === "incognito" ? (
                  <Loader2Icon className="size-3.5 motion-safe:animate-spin" />
                ) : (
                  <EyeOffIcon className="size-3.5" />
                )}
                <span>用无痕模式另开</span>
              </button>
              <button
                type="button"
                disabled={pending}
                onClick={() => submitWithOptions(false, "retry")}
                className="inline-flex h-8 items-center justify-center gap-1.5 rounded-full bg-card px-3.5 text-xs font-medium text-foreground shadow-2xs transition-colors hover:bg-accent disabled:opacity-45 max-sm:min-h-[44px] max-sm:flex-1"
              >
                <RefreshCwIcon
                  className={cn(
                    "size-3.5",
                    pending && pendingAction === "retry" && "motion-safe:animate-spin"
                  )}
                />
                <span>{pending && pendingAction === "retry" ? "重试中…" : "稍后重试"}</span>
              </button>
            </div>
          </div>
        )}

        {isTaskBot && persistentProfileSupported && (
          <div className="mt-5 flex flex-col items-center gap-3">
            <div
              role="radiogroup"
              aria-label="登录状态"
              className="inline-flex items-center rounded-full border border-border/70 bg-muted/65 p-0.5"
            >
              <button
                type="button"
                role="radio"
                aria-checked={!incognito}
                disabled={pending}
                onClick={() => setIncognito(false)}
                className={cn(
                  "flex h-7 items-center gap-1.5 rounded-full px-3 text-xs transition-[color,background-color,box-shadow] duration-[var(--rc-motion-micro)] motion-reduce:transition-none",
                  !incognito
                    ? "bg-card font-medium text-foreground shadow-2xs"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                <KeyRoundIcon className="size-3.5" />
                <span>保留登录态</span>
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={incognito}
                disabled={pending}
                onClick={() => {
                  setIncognito(true)
                  if (sharedLeaseBusy) onDismissSharedLeaseBusy?.()
                }}
                className={cn(
                  "flex h-7 items-center gap-1.5 rounded-full px-3 text-xs transition-[color,background-color,box-shadow] duration-[var(--rc-motion-micro)] motion-reduce:transition-none",
                  incognito
                    ? "bg-card font-medium text-foreground shadow-2xs"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                <EyeOffIcon className="size-3.5" />
                <span>无痕模式</span>
              </button>
            </div>

            {onClearBrowserState && (
              <ClearBrowserStateControl
                label="清空已保存登录态"
                disabled={pending}
                onClear={onClearBrowserState}
              />
            )}
          </div>
        )}
      </div>
    </form>
  )
}
