import * as React from "react"
import {
  AlertCircleIcon,
  ArrowUpRightIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  FolderIcon,
  InboxIcon,
  MinusIcon,
  RotateCcwIcon,
} from "lucide-react"
import { ModelBrandIcon } from "@/components/model-brand-icon"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import {
  formatAgyAccountBadge,
  formatExactThreadTime,
  formatRelativeThreadTime,
  getProviderDisplayName,
  getThreadDisplayPreview,
  getThreadDisplayTitle,
  getVisibleGroupItems,
  type NormalizedImportableThreadGroup,
  type NormalizedImportableThreadItem,
} from "@/lib/importable-threads"
import type { SessionImportJobStatus, SessionSummaryItem } from "@/lib/sessions-api"
import { cn } from "@/lib/utils"

export interface ThreadImportRuntimeState {
  status: SessionImportJobStatus
  progress: number
  jobId?: string
  session?: SessionSummaryItem
  error?: string
  authorizeWorkspace?: boolean
}

function TriStateCheckbox({
  checked,
  indeterminate,
  disabled,
  ariaLabel,
  onClick,
}: {
  checked: boolean
  indeterminate?: boolean
  disabled?: boolean
  ariaLabel: string
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void
}) {
  const active = checked || indeterminate
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={indeterminate ? "mixed" : checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "grid size-4 shrink-0 place-items-center rounded-[4px] border transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
        disabled
          ? "cursor-not-allowed border-border/85 bg-muted/60 opacity-45"
          : active
            ? "cursor-pointer border-primary bg-primary text-primary-foreground"
            : "cursor-pointer border-muted-foreground/40 bg-card hover:border-foreground/55"
      )}
    >
      {indeterminate ? (
        <MinusIcon className="size-3 stroke-[2.5]" />
      ) : checked ? (
        <CheckIcon className="size-3 stroke-[2.5]" />
      ) : null}
    </button>
  )
}

export function ImportThreadRow({
  item,
  selected,
  runtime,
  onToggleSelect,
  onImportSingle,
  onRetrySingle,
  onOpenSession,
}: {
  item: NormalizedImportableThreadItem
  selected: boolean
  runtime?: ThreadImportRuntimeState
  onToggleSelect: (item: NormalizedImportableThreadItem, shiftKey: boolean) => void
  onImportSingle: (item: NormalizedImportableThreadItem) => void
  onRetrySingle: (item: NormalizedImportableThreadItem) => void
  onOpenSession: (sessionId: string, session?: SessionSummaryItem) => void
}) {
  const isCompleted = runtime?.status === "completed"
  const isImported = item.alreadyImported || isCompleted
  const isInFlight =
    runtime?.status === "queued" ||
    runtime?.status === "reading" ||
    runtime?.status === "persisting"
  const isFailed = runtime?.status === "failed"

  const resolvedSessionId = runtime?.session?.id || item.existingSessionId || ""
  const title = getThreadDisplayTitle(item)
  const preview = getThreadDisplayPreview(item)
  const agyAccount = formatAgyAccountBadge(item)
  const relTime = formatRelativeThreadTime(item.updatedAt || item.createdAt)
  const exactTime = formatExactThreadTime(item.updatedAt || item.createdAt)
  const clampedProgress = Math.max(0, Math.min(100, Math.round(runtime?.progress ?? 0)))
  const progressRatio = Math.max(0.06, Math.min(1, clampedProgress / 100))

  return (
    <div
      className={cn(
        "flex flex-col border-b border-border/70 px-3 py-2.5 transition-colors last:border-b-0",
        selected && !isImported ? "bg-accent/55" : "hover:bg-accent/35"
      )}
    >
      <div className="flex min-h-[38px] items-center gap-2.5">
        {/* 列 1：选择位 */}
        <div className="flex w-5 shrink-0 items-center justify-center">
          {isImported ? (
            <span
              aria-label="已导入"
              className="size-1.5 rounded-full bg-success"
            />
          ) : (
            <TriStateCheckbox
              checked={selected}
              disabled={isInFlight}
              ariaLabel={`选择 ${title}`}
              onClick={(e) => {
                e.stopPropagation()
                onToggleSelect(item, e.shiftKey)
              }}
            />
          )}
        </div>

        {/* 列 2：独立 CLI 品牌托底 */}
        <div
          title={getProviderDisplayName(item.provider)}
          className="grid size-7 shrink-0 place-items-center rounded-lg bg-muted"
        >
          <ModelBrandIcon
            provider={item.provider}
            providerLabel={getProviderDisplayName(item.provider)}
            size={15}
          />
        </div>

        {/* 列 3：双行核心信息 */}
        <div
          className={cn(
            "min-w-0 flex-1",
            !isImported && !isInFlight && "cursor-pointer"
          )}
          onClick={(e) => {
            if (!isImported && !isInFlight) {
              onToggleSelect(item, e.shiftKey)
            }
          }}
        >
          <div className="flex items-center gap-1.5">
            <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground">
              {title}
            </span>
            {agyAccount && (
              <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                {agyAccount}
              </span>
            )}
            {relTime && (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <span className="shrink-0 font-mono text-[11.5px] text-muted-foreground tabular-nums" />
                  }
                >
                  {relTime}
                </TooltipTrigger>
                <TooltipContent side="top">{exactTime}</TooltipContent>
              </Tooltip>
            )}
          </div>

          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
            {preview && (
              <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                {preview}
              </span>
            )}
            <div className="flex shrink-0 items-center gap-1.5">
              {!item.canResume && (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <span className="rounded-md bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground" />
                    }
                  >
                    仅历史
                  </TooltipTrigger>
                  <TooltipContent side="top">仅可查看历史，不支持继续对话</TooltipContent>
                </Tooltip>
              )}
              {item.workspacePath && !item.workspaceAuthorized && !isImported && (
                <span className="rounded-md bg-warning-soft px-1.5 py-0.5 text-[11px] text-warning-foreground">
                  未授权目录
                </span>
              )}
              {isImported && (
                <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                  <span className="size-1.5 rounded-full bg-success" />
                  <span>已导入</span>
                </span>
              )}
            </div>
          </div>
        </div>

        {/* 列 4：固定槽宽右对齐动作 / 原位异步进度 */}
        <div className="flex w-[98px] shrink-0 items-center justify-end sm:w-[112px]">
          {runtime?.status === "queued" ? (
            <span className="inline-flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
              <span className="size-1.5 animate-pulse rounded-full bg-primary/70 motion-reduce:animate-none" />
              <span>排队中</span>
            </span>
          ) : runtime?.status === "reading" || runtime?.status === "persisting" ? (
            <div className="flex w-[88px] flex-col items-end gap-1">
              <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                {runtime.status === "persisting"
                  ? `保存中 ${clampedProgress}%`
                  : `读取中 ${clampedProgress}%`}
              </span>
              <div className="h-1 w-[84px] overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full w-full origin-left rounded-full bg-primary transition-transform duration-200 motion-reduce:transition-none"
                  style={{ transform: `scaleX(${progressRatio})` }}
                />
              </div>
            </div>
          ) : isImported ? (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={!resolvedSessionId}
              onClick={() => {
                if (resolvedSessionId) {
                  onOpenSession(resolvedSessionId, runtime?.session)
                }
              }}
              className="h-7 gap-1 px-2.5 text-xs"
            >
              <span>打开</span>
              <ArrowUpRightIcon className="size-3.5" />
            </Button>
          ) : isFailed ? (
            <Button
              type="button"
              size="xs"
              variant="secondary"
              onClick={() => onRetrySingle(item)}
              className="h-7 gap-1 px-2.5 text-xs"
            >
              <RotateCcwIcon className="size-3" />
              <span>重试</span>
            </Button>
          ) : (
            <Button
              type="button"
              size="xs"
              variant="secondary"
              onClick={() => onImportSingle(item)}
              className="h-7 px-3 text-xs"
            >
              导入
            </Button>
          )}
        </div>
      </div>

      {/* 失败原位错因条 */}
      {isFailed && runtime?.error && (
        <div className="mt-2 ml-7 flex items-center gap-1.5 rounded-lg bg-destructive-soft px-2.5 py-1.5 text-xs text-destructive-foreground">
          <AlertCircleIcon className="size-3.5 shrink-0" />
          <span className="min-w-0 flex-1 break-words">{runtime.error}</span>
        </div>
      )}
    </div>
  )
}

export function ImportThreadGroupSection({
  group,
  collapsed,
  expanded,
  isSearching,
  selectedKeys,
  runtimeByKey,
  onToggleCollapse,
  onExpandGroup,
  onToggleGroupSelect,
  onToggleSelect,
  onImportSingle,
  onRetrySingle,
  onOpenSession,
}: {
  group: NormalizedImportableThreadGroup
  collapsed: boolean
  expanded: boolean
  isSearching: boolean
  selectedKeys: ReadonlySet<string>
  runtimeByKey: Readonly<Record<string, ThreadImportRuntimeState>>
  onToggleCollapse: (groupKey: string) => void
  onExpandGroup: (groupKey: string) => void
  onToggleGroupSelect: (selectableItems: NormalizedImportableThreadItem[], shouldSelectAll: boolean) => void
  onToggleSelect: (item: NormalizedImportableThreadItem, shiftKey: boolean) => void
  onImportSingle: (item: NormalizedImportableThreadItem) => void
  onRetrySingle: (item: NormalizedImportableThreadItem) => void
  onOpenSession: (sessionId: string, session?: SessionSummaryItem) => void
}) {
  const { visibleItems, remainingCount } = getVisibleGroupItems(
    group.items,
    expanded,
    isSearching
  )

  const selectableItems = React.useMemo(
    () =>
      group.items.filter((item) => {
        const rt = runtimeByKey[item.key]
        const imported = item.alreadyImported || rt?.status === "completed"
        const inFlight =
          rt?.status === "queued" || rt?.status === "reading" || rt?.status === "persisting"
        return !imported && !inFlight
      }),
    [group.items, runtimeByKey]
  )

  const selectedInGroupCount = React.useMemo(
    () => selectableItems.filter((item) => selectedKeys.has(item.key)).length,
    [selectableItems, selectedKeys]
  )

  const allSelected = selectableItems.length > 0 && selectedInGroupCount === selectableItems.length
  const someSelected = selectedInGroupCount > 0 && selectedInGroupCount < selectableItems.length
  const hasUnauthorizedInGroup = Boolean(
    group.workspacePath &&
      group.items.some(
        (item) =>
          !item.workspaceAuthorized &&
          !item.alreadyImported &&
          runtimeByKey[item.key]?.status !== "completed"
      )
  )

  return (
    <section className="overflow-hidden rounded-[var(--radius-xl)] bg-[var(--surface-l2)] shadow-[var(--rc-elev-l2)]">
      {/* 分组头：固定中性文件夹图标，严禁拿首条 provider 图标代表整组 */}
      <div className="flex h-10 items-center gap-2 border-b border-border/70 px-3">
        <button
          type="button"
          onClick={() => onToggleCollapse(group.key)}
          className="flex min-w-0 flex-1 items-center gap-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
        >
          {collapsed ? (
            <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground" />
          ) : (
            <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
          )}
          {group.isUnbound ? (
            <InboxIcon className="size-[15px] shrink-0 text-muted-foreground" />
          ) : (
            <FolderIcon className="size-[15px] shrink-0 text-muted-foreground" />
          )}
          <span className="shrink-0 text-[13px] font-semibold text-foreground">
            {group.label}
          </span>
          {group.workspacePath && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <span className="hidden min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground sm:inline" />
                }
              >
                {group.workspacePath}
              </TooltipTrigger>
              <TooltipContent side="top" className="max-w-md break-all font-mono text-xs">
                {group.workspacePath}
              </TooltipContent>
            </Tooltip>
          )}
        </button>

        <div className="flex shrink-0 items-center gap-2">
          {hasUnauthorizedInGroup && (
            <span className="hidden rounded-md bg-warning-soft px-1.5 py-0.5 text-[11px] text-warning-foreground sm:inline">
              未授权目录
            </span>
          )}
          <span className="font-mono text-[11.5px] text-muted-foreground tabular-nums">
            {group.items.length}
          </span>
          <TriStateCheckbox
            checked={allSelected}
            indeterminate={someSelected}
            disabled={selectableItems.length === 0}
            ariaLabel={`全选本组 ${group.label}`}
            onClick={(e) => {
              e.stopPropagation()
              onToggleGroupSelect(selectableItems, !allSelected)
            }}
          />
        </div>
      </div>

      {/* 条目列表 */}
      {!collapsed && (
        <div>
          {visibleItems.map((item) => (
            <ImportThreadRow
              key={item.key}
              item={item}
              selected={selectedKeys.has(item.key)}
              runtime={runtimeByKey[item.key]}
              onToggleSelect={onToggleSelect}
              onImportSingle={onImportSingle}
              onRetrySingle={onRetrySingle}
              onOpenSession={onOpenSession}
            />
          ))}

          {remainingCount > 0 && (
            <button
              type="button"
              onClick={() => onExpandGroup(group.key)}
              className="flex h-9 w-full cursor-pointer items-center justify-center gap-1.5 border-t border-border/70 text-xs text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground"
            >
              <ChevronDownIcon className="size-3.5" />
              <span>展开剩余 {remainingCount} 条</span>
            </button>
          )}
        </div>
      )}
    </section>
  )
}
