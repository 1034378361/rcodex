import * as React from "react"
import {
  AlertCircleIcon,
  ArrowRightIcon,
  CheckIcon,
  CopyIcon,
  RefreshCwIcon,
  TerminalIcon,
  XIcon,
} from "lucide-react"
import { ModelBrandIcon, resolveModelBrandKey } from "@/components/model-brand-icon"
import { Button } from "@/components/ui/button"
import { ScrollArea } from "@/components/ui/scroll-area"
import { SheetTitle } from "@/components/ui/sheet"
import { Spinner } from "@/components/ui/spinner"
import { formatVersionLabel } from "@/lib/version-label"
import { toast } from "@/components/ui/toast"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { copyTextToClipboard } from "@/lib/clipboard-files"
import {
  isRuntimeInstalling,
  isRuntimeReady,
  resolveRuntimePathDisplay,
  resolveRuntimeReadiness,
  resolveRuntimeSourceDisplay,
  resolveRuntimeStatusDisplay,
  summarizeRuntimeCounts,
} from "@/lib/cli-runtime-discovery"
import { useI18n } from "@/lib/i18n"
import type { ProviderConfigItem, RuntimeStatusInfo } from "@/lib/platform-api"
import { cn } from "@/lib/utils"

export const RUNTIME_SOURCE_LABELS: Record<string, string> = {
  managed: "托管组件",
  bundled: "内置组件",
  system: "本机已安装",
  env: "自定义路径",
  none: "未发现",
}

export function hasRuntimeUpdate(rt: RuntimeStatusInfo): boolean {
  return Boolean(
    rt.installed &&
      rt.canUpdate &&
      rt.latestVersion &&
      rt.version &&
      rt.latestVersion !== rt.version
  )
}

function findLinkedProvider(
  rt: RuntimeStatusInfo,
  providers: ProviderConfigItem[]
): ProviderConfigItem | undefined {
  if (rt.linkedProviderId) {
    const exact = providers.find((p) => p.id === rt.linkedProviderId)
    if (exact) return exact
  }
  if (rt.id === "codex") {
    return (
      providers.find((p) => p.type === "codex") ??
      providers.find((p) => p.type === "openai-compatible")
    )
  }
  return providers.find((p) => p.type === rt.id)
}

function RuntimeBrandIcon({ runtime }: { runtime: RuntimeStatusInfo }) {
  const brandKey = resolveModelBrandKey(undefined, runtime.id, runtime.label)
  if (brandKey) {
    return <ModelBrandIcon provider={runtime.id} providerLabel={runtime.label} size={18} />
  }
  return <TerminalIcon className="size-4.5 text-muted-foreground" />
}

export interface CliRuntimeCenterProps {
  runtimes: RuntimeStatusInfo[]
  providers: ProviderConfigItem[]
  loading?: boolean
  rescanning: boolean
  checkingAll: boolean
  busyIds: Record<string, boolean>
  provisioningIds: Record<string, boolean>
  errorsById: Record<string, string>
  batchProgress: {
    currentIndex: number
    total: number
    currentLabel: string
    cancelling: boolean
  } | null
  onRescan: () => void
  onCheckAll: () => void
  onCheckSingle: (runtimeId: string) => void
  onInstallOrUpdate: (runtime: RuntimeStatusInfo) => void
  onProvisionProvider: (runtime: RuntimeStatusInfo) => void
  onUpdateAll: () => void
  onCancelBatch: () => void
  onJumpProvider: (providerId: string) => void
  onClose?: () => void
}

/**
 * 「CLI 运行时」抽屉主体（1:1 对齐双主题无边线分层与 5 类来源口径）：
 * - 单头顶栏：标题 + 一行就绪摘要 + 重新扫描 / 检查更新 / 更新全部 / 关闭；
 * - L1 浮面清单：34x34 品牌方托 + 5 类来源与状态 + 桌面等宽路径一键复制 / 375px 折叠「查看路径」；
 * - 完整支持 Claude 一键异步补齐、失败单行重试与已删禁项显式「接入模型源」。
 */
export function CliRuntimeCenter({
  runtimes,
  providers,
  loading = false,
  rescanning,
  checkingAll,
  busyIds,
  provisioningIds,
  errorsById,
  batchProgress,
  onRescan,
  onCheckAll,
  onCheckSingle,
  onInstallOrUpdate,
  onProvisionProvider,
  onUpdateAll,
  onCancelBatch,
  onJumpProvider,
  onClose,
}: CliRuntimeCenterProps) {
  const { t } = useI18n()
  const [expandedPaths, setExpandedPaths] = React.useState<Record<string, boolean>>({})
  const [copiedId, setCopiedId] = React.useState("")

  const summary = React.useMemo(() => summarizeRuntimeCounts(runtimes), [runtimes])
  const updatable = React.useMemo(() => runtimes.filter(hasRuntimeUpdate), [runtimes])
  const anyGlobalBusy = rescanning || checkingAll || Boolean(batchProgress)

  const handleCopyPath = async (runtimeId: string, cliPath: string) => {
    try {
      await copyTextToClipboard(cliPath)
      setCopiedId(runtimeId)
      toast.add({ title: t("已复制路径"), type: "success" })
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === runtimeId ? "" : prev))
      }, 1600)
    } catch {
      toast.add({ title: t("复制失败"), type: "error" })
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      {/* 单头顶栏（高 54px，零多余说明条） */}
      <header className="flex min-h-[54px] shrink-0 flex-wrap items-center justify-between gap-2.5 border-b border-border/70 bg-card px-4 py-2.5 sm:px-5">
        <div className="flex min-w-0 items-baseline gap-2.5">
          <SheetTitle className="truncate text-[15px] font-semibold text-foreground">
            {t("CLI 运行时")}
          </SheetTitle>
          {runtimes.length > 0 && (
            <span className="truncate font-mono text-xs text-muted-foreground tabular-nums">
              {summary.readyCount}/{summary.totalCount} {t("已就绪")}
              {summary.needsSdkCount > 0 && (
                <span className="text-warning-foreground">
                  {" · "}
                  {summary.needsSdkCount} {t("项待补齐")}
                </span>
              )}
              {summary.installingCount > 0 && (
                <span className="text-info-foreground">
                  {" · "}
                  {t("补齐中…")}
                </span>
              )}
            </span>
          )}
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <Button
            type="button"
            size="xs"
            variant="secondary"
            disabled={loading || rescanning}
            onClick={onRescan}
            className="h-7 gap-1 px-2.5 text-xs"
          >
            <RefreshCwIcon className={cn("size-3.5", rescanning && "animate-spin")} />
            <span>{rescanning ? t("扫描中…") : t("重新扫描")}</span>
          </Button>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={loading || anyGlobalBusy}
            onClick={onCheckAll}
            className="h-7 px-2 text-xs"
          >
            {checkingAll && <Spinner className="size-3" />}
            <span>{checkingAll ? t("检查中") : t("检查更新")}</span>
          </Button>
          {updatable.length > 0 && (
            <Button
              type="button"
              size="xs"
              disabled={loading || anyGlobalBusy}
              onClick={onUpdateAll}
              className="h-7 px-2.5 text-xs"
            >
              {batchProgress && <Spinner className="size-3" />}
              <span>
                {batchProgress
                  ? `${t("更新中")} (${batchProgress.currentIndex + 1}/${batchProgress.total})`
                  : `${t("更新全部")} (${updatable.length})`}
              </span>
            </Button>
          )}
          {onClose && (
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label={t("关闭")}
              onClick={onClose}
              className="size-7"
            >
              <XIcon className="size-4" />
            </Button>
          )}
        </div>
      </header>

      <ScrollArea className="min-h-0 flex-1 px-4 py-4 sm:px-5 sm:py-5">
        <div className="mx-auto flex w-full flex-col gap-4 pb-8">
          {/* 串行更新队列进度条 */}
          {batchProgress && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-xl)] bg-[var(--surface-l2)] px-3.5 py-2.5 text-xs shadow-[var(--rc-elev-l2)]">
              <div className="flex items-center gap-2 text-foreground">
                <Spinner className="size-3.5" />
                <span className="tabular-nums">
                  {t("正在更新")} {batchProgress.currentIndex + 1}/{batchProgress.total}：
                  {batchProgress.currentLabel}
                  {batchProgress.cancelling ? t("（将在当前项完成后停止）") : "…"}
                </span>
              </div>
              {!batchProgress.cancelling && (
                <Button type="button" size="xs" variant="ghost" onClick={onCancelBatch}>
                  {t("取消剩余")}
                </Button>
              )}
            </div>
          )}

          {loading && runtimes.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-16 text-xs text-muted-foreground">
              <Spinner />
              <span>{t("正在读取本地 CLI 运行时状态…")}</span>
            </div>
          ) : (
            <div className="overflow-hidden rounded-[var(--radius-2xl)] bg-[var(--surface-l2)] shadow-[var(--rc-elev-l2)]">
              {runtimes.map((rt) => {
                const readiness = resolveRuntimeReadiness(rt)
                const ready = isRuntimeReady(rt)
                const installing = isRuntimeInstalling(rt)
                const isRowBusy = Boolean(busyIds[rt.id] || installing)
                const isProvisioning = Boolean(provisioningIds[rt.id])
                const hasUp = hasRuntimeUpdate(rt)
                const statusInfo = resolveRuntimeStatusDisplay(rt)
                const sourceLabel = resolveRuntimeSourceDisplay(rt)
                const cliPath = resolveRuntimePathDisplay(rt)
                const linked = findLinkedProvider(rt, providers)
                const managedUnsupported = rt.canInstall === false && rt.canUpdate === false
                const isFailed = rt.installJob?.phase === "failed"
                const rowError = errorsById[rt.id] || (isFailed ? rt.installJob?.errorMessage : "")
                const isPathExpanded = Boolean(expandedPaths[rt.id])

                return (
                  <div
                    key={rt.id}
                    className="flex flex-col gap-2.5 border-b border-border/70 px-4 py-3.5 transition-colors last:border-b-0 hover:bg-accent/35"
                  >
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      {/* 左区：34x34 品牌方托 + 信息双行 */}
                      <div className="flex min-w-0 flex-1 items-start gap-3">
                        <span className="grid size-[34px] shrink-0 place-items-center rounded-xl bg-muted">
                          <RuntimeBrandIcon runtime={rt} />
                        </span>

                        <div className="flex min-w-0 flex-1 flex-col gap-1">
                          {/* 第 1 行：名称 + 状态圆点/明文 + 来源标注 + 等宽版本号 */}
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <span className="text-sm font-semibold text-foreground">
                              {rt.label}
                            </span>

                            <span
                              className={cn(
                                "inline-flex items-center gap-1.5 text-xs font-medium",
                                statusInfo.tone === "success" && "text-foreground/90",
                                statusInfo.tone === "warning" && "text-warning-foreground",
                                statusInfo.tone === "info" && "text-info-foreground",
                                statusInfo.tone === "muted" && "text-muted-foreground"
                              )}
                            >
                              {statusInfo.installing ? (
                                <Spinner className="size-3" />
                              ) : (
                                <span
                                  className={cn(
                                    "size-1.5 rounded-full",
                                    statusInfo.tone === "success" && "bg-success",
                                    statusInfo.tone === "warning" && "bg-warning",
                                    statusInfo.tone === "muted" && "bg-muted-foreground/50"
                                  )}
                                />
                              )}
                              <span>{t(statusInfo.label)}</span>
                            </span>

                            {sourceLabel && (
                              <span className="text-xs text-muted-foreground">
                                {t(sourceLabel)}
                              </span>
                            )}

                            {rt.version && (
                              <span className="font-mono text-[11.5px] text-muted-foreground tabular-nums">
                                {hasUp ? (
                                  <>
                                    {formatVersionLabel(rt.version)} →{" "}
                                    <strong className="font-semibold text-foreground">
                                      {formatVersionLabel(rt.latestVersion)}
                                    </strong>
                                  </>
                                ) : (
                                  formatVersionLabel(rt.version)
                                )}
                              </span>
                            )}
                          </div>

                          {/* 第 2 行：命中路径（桌面等宽截断+复制；375px 折叠为「查看路径」） */}
                          {cliPath && (
                            <div className="flex min-w-0 items-center gap-1.5">
                              {/* 桌面端路径 + 一键复制 */}
                              <div className="hidden min-w-0 flex-1 items-center gap-1.5 sm:flex">
                                <Tooltip>
                                  <TooltipTrigger
                                    render={
                                      <span className="min-w-0 truncate font-mono text-[11.5px] text-muted-foreground" />
                                    }
                                  >
                                    {cliPath}
                                  </TooltipTrigger>
                                  <TooltipContent side="bottom" className="max-w-md break-all font-mono text-xs">
                                    {cliPath}
                                  </TooltipContent>
                                </Tooltip>
                                <button
                                  type="button"
                                  aria-label={t("复制路径")}
                                  onClick={() => void handleCopyPath(rt.id, cliPath)}
                                  className="grid size-5 shrink-0 cursor-pointer place-items-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
                                >
                                  {copiedId === rt.id ? (
                                    <CheckIcon className="size-3 text-success-foreground" />
                                  ) : (
                                    <CopyIcon className="size-3" />
                                  )}
                                </button>
                              </div>

                              {/* 窄屏折叠切换 */}
                              <div className="flex min-w-0 flex-1 flex-col gap-1 sm:hidden">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedPaths((prev) => ({
                                      ...prev,
                                      [rt.id]: !prev[rt.id],
                                    }))
                                  }
                                  className="w-fit cursor-pointer text-[11.5px] font-medium text-muted-foreground hover:text-foreground"
                                >
                                  {isPathExpanded ? t("收起路径") : t("查看路径")}
                                </button>
                                {isPathExpanded && (
                                  <div className="flex items-start justify-between gap-2 rounded-lg bg-muted/70 px-2.5 py-1.5">
                                    <span className="min-w-0 break-all font-mono text-[11px] text-muted-foreground">
                                      {cliPath}
                                    </span>
                                    <button
                                      type="button"
                                      aria-label={t("复制路径")}
                                      onClick={() => void handleCopyPath(rt.id, cliPath)}
                                      className="mt-0.5 grid size-5 shrink-0 cursor-pointer place-items-center rounded text-muted-foreground hover:text-foreground"
                                    >
                                      {copiedId === rt.id ? (
                                        <CheckIcon className="size-3 text-success-foreground" />
                                      ) : (
                                        <CopyIcon className="size-3" />
                                      )}
                                    </button>
                                  </div>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* 右区：唯一清晰主动作槽 */}
                      <div className="flex shrink-0 items-center justify-end gap-2">
                        {installing || isRowBusy ? (
                          <Button type="button" size="xs" variant="secondary" disabled className="h-7 gap-1.5 px-2.5 text-xs">
                            <Spinner className="size-3" />
                            <span>{t("补齐中…")}</span>
                          </Button>
                        ) : isFailed ? (
                          <Button
                            type="button"
                            size="xs"
                            variant="secondary"
                            onClick={() => onInstallOrUpdate(rt)}
                            className="h-7 px-3 text-xs"
                          >
                            {t("重试")}
                          </Button>
                        ) : readiness === "needs_sdk" ? (
                          <Button
                            type="button"
                            size="xs"
                            onClick={() => onInstallOrUpdate(rt)}
                            className="h-7 px-3 text-xs"
                          >
                            {t("一键补齐")}
                          </Button>
                        ) : ready ? (
                          <>
                            {hasUp && (
                              <Button
                                type="button"
                                size="xs"
                                variant="secondary"
                                disabled={anyGlobalBusy}
                                onClick={() => onInstallOrUpdate(rt)}
                                className="h-7 px-2.5 text-xs"
                              >
                                {t("更新")}
                              </Button>
                            )}
                            {rt.canProvisionProvider ? (
                              <Button
                                type="button"
                                size="xs"
                                variant="secondary"
                                disabled={isProvisioning || anyGlobalBusy}
                                onClick={() => onProvisionProvider(rt)}
                                className="h-7 px-2.5 text-xs"
                              >
                                {isProvisioning && <Spinner className="size-3" />}
                                <span>{t("接入模型源")}</span>
                              </Button>
                            ) : linked ? (
                              <Button
                                type="button"
                                size="xs"
                                variant="ghost"
                                onClick={() => onJumpProvider(linked.id)}
                                className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
                              >
                                <span>{t("配置模型源")}</span>
                                <ArrowRightIcon className="size-3" />
                              </Button>
                            ) : rt.canUpdate ? (
                              <Button
                                type="button"
                                size="xs"
                                variant="ghost"
                                disabled={anyGlobalBusy}
                                onClick={() => onCheckSingle(rt.id)}
                                className="h-7 px-2 text-xs"
                              >
                                {t("检查")}
                              </Button>
                            ) : null}
                          </>
                        ) : managedUnsupported ? (
                          <span className="text-xs text-muted-foreground">{t("需本机安装")}</span>
                        ) : (
                          <Button
                            type="button"
                            size="xs"
                            variant="secondary"
                            disabled={anyGlobalBusy}
                            onClick={() => onInstallOrUpdate(rt)}
                            className="h-7 px-3 text-xs"
                          >
                            {t("一键安装")}
                          </Button>
                        )}
                      </div>
                    </div>

                    {/* 条件第 3 行：失败或 409 脱敏错因条 */}
                    {rowError && (
                      <div
                        role="alert"
                        className="flex items-center gap-2 rounded-lg bg-destructive-soft px-2.5 py-1.5 text-xs text-destructive-foreground"
                      >
                        <AlertCircleIcon className="size-3.5 shrink-0" />
                        <span className="min-w-0 flex-1 break-words">{rowError}</span>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}

          {/* 全未发现温和引导 */}
          {summary.allNotFound && (
            <p className="px-1 text-center text-xs text-muted-foreground">
              {t("暂未在本机发现可用的 CLI 工具，安装后点击「重新扫描」即可识别")}
            </p>
          )}
        </div>
      </ScrollArea>
    </div>
  )
}
