import * as React from "react"
import {
  AlertCircleIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  GitMergeIcon,
} from "lucide-react"

import { BotAvatar } from "@/components/bot-avatar"
import { Spinner } from "@/components/ui/spinner"
import {
  type BoardTaskColumnStatus,
  type BoardTaskStep,
  type BotGroupBoardMergeGroup,
  type BotGroupBoardTask,
} from "@/lib/gateway-api"
import {
  boardSteps,
  boardProgress,
  buildTaskBoardLaneUnits,
  formatShortBotLabel,
  formatTaskBoardRelativeTime,
  formatTaskBoardStepDuration,
  getAttentionReasonLabel,
  getTaskLastExecutedAt,
  packBoardTaskSteps,
  shouldShedFlowGpuLoad,
  splitFlowVisibilityLanes,
  type FlowTaskLaneUnit,
  type FlowTrackColumnItem,
  type MergedFlowLaneUnit,
} from "@/lib/task-board-model"
import { cn } from "@/lib/utils"
import type { TaskBoardPopoverTarget } from "./task-board-popover"

interface SvgEdgeSegment {
  key: string
  d: string
  tone: "done" | "running" | "waiting" | "error" | "merge" | "pending"
}

function getEdgeStrokeColor(tone: SvgEdgeSegment["tone"]): string {
  switch (tone) {
    case "done":
      return "var(--muted-foreground)"
    case "running":
      return "var(--brand-dot)"
    case "waiting":
      return "var(--info)"
    case "error":
      return "var(--destructive)"
    case "merge":
      return "var(--muted-foreground)"
    default:
      return "var(--muted-foreground)"
  }
}

function stepStateToTone(
  state: BoardTaskStep["state"]
): SvgEdgeSegment["tone"] {
  switch (state) {
    case "done":
      return "done"
    case "running":
      return "running"
    case "waiting":
    case "unclaimed":
      return "waiting"
    case "error":
      return "error"
    default:
      return "pending"
  }
}

function laneTerminalMeta(
  status: BoardTaskColumnStatus,
  reason?: BotGroupBoardTask["attentionReason"]
): {
  label: string
  dotClass: string
  textClass?: string
} {
  if (status === "attention") {
    const isErr = reason === "error_interrupted"
    return {
      label: getAttentionReasonLabel(reason),
      dotClass: isErr ? "bg-destructive" : "bg-[var(--brand-dot)]",
      textClass: isErr ? "text-destructive-foreground" : undefined,
    }
  }
  if (status === "running") {
    return {
      label: "进行中",
      dotClass: "bg-[var(--brand-dot)]",
    }
  }
  return {
    label: "已完成",
    dotClass: "bg-success",
  }
}

function StepPillButton({
  task,
  step,
  focusedBotId,
  nodeKey,
  onSelectStep,
}: {
  task: BotGroupBoardTask
  step: BoardTaskStep
  focusedBotId: string | null
  lowPowerFlow: boolean
  nodeKey: string
  onSelectStep: (
    anchorEl: HTMLElement,
    task: BotGroupBoardTask,
    step: BoardTaskStep
  ) => void
}) {
  const isMemberMatch = Boolean(focusedBotId && step.botId === focusedBotId)
  const duration = formatTaskBoardStepDuration(step.durationMs)
  const rawName = step.name || step.roleLabel
  const shortName = formatShortBotLabel(rawName)
  return (
    <button
      type="button"
      data-state={step.state}
      data-flow-node={nodeKey}
      title={rawName}
      onClick={(e) => onSelectStep(e.currentTarget, task, step)}
      className={cn(
        "tb-node inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-2 text-xs",
        isMemberMatch &&
          "border-foreground/45 bg-accent/60 ring-1 ring-foreground/40"
      )}
    >
      {step.botId ? (
        <BotAvatar
          avatar={step.avatar}
          seed={step.botId || rawName}
          size="sm"
          preferStatic
          className="size-[26px]"
        />
      ) : (
        <span className="size-1.5 rounded-full bg-[var(--brand-dot)]" />
      )}
      <span
        data-i18n-ignore="true"
        className="max-w-[88px] truncate font-medium"
      >
        {shortName}
      </span>
      {step.state === "running" ? (
        <Spinner className="size-3 text-[var(--brand-dot)] motion-reduce:animate-none" />
      ) : step.state === "done" ? (
        <CheckCircle2Icon className="size-3 text-success" />
      ) : step.state === "error" ? (
        <AlertCircleIcon className="size-3 text-destructive" />
      ) : step.state === "waiting" || step.state === "unclaimed" ? (
        <AlertCircleIcon className="size-3 text-warning-foreground" />
      ) : null}
      {duration && (
        <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
          {duration}
        </span>
      )}
    </button>
  )
}

function StepColumnsStrip({
  task,
  columns,
  trackPrefix,
  focusedBotId,
  lowPowerFlow,
  onExpandChain,
  onSelectStep,
}: {
  task: BotGroupBoardTask
  columns: readonly FlowTrackColumnItem[]
  trackPrefix: string
  focusedBotId: string | null
  lowPowerFlow: boolean
  onExpandChain: (trackId: string) => void
  onSelectStep: (
    anchorEl: HTMLElement,
    task: BotGroupBoardTask,
    step: BoardTaskStep
  ) => void
}) {
  if (columns.length === 0) return null

  return (
    <div className="tb-strip relative z-10 flex">
      {columns.map((item) => {
        if (item.kind === "collapsed") {
          return (
            <button
              key={item.id}
              type="button"
              data-flow-node={`${trackPrefix}:collapsed`}
              onClick={() => onExpandChain(trackPrefix)}
              className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md bg-muted/60 px-2 text-[11px] font-medium text-muted-foreground tabular-nums transition-colors hover:bg-muted hover:text-foreground"
            >
              <span>+{item.steps.length}步</span>
            </button>
          )
        }
        return (
          <div key={item.col} className="flex flex-col items-center gap-1.5">
            {item.visibleSteps.map((step) => (
              <StepPillButton
                key={step.id}
                task={task}
                step={step}
                focusedBotId={focusedBotId}
                lowPowerFlow={lowPowerFlow}
                nodeKey={`${trackPrefix}:step:${step.id}`}
                onSelectStep={onSelectStep}
              />
            ))}
            {item.overflowSteps.length > 0 && (
              <button
                type="button"
                data-flow-node={`${trackPrefix}:overflow:${item.col}`}
                onClick={(e) =>
                  onSelectStep(e.currentTarget, task, item.overflowSteps[0]!)
                }
                className="inline-flex h-6 items-center rounded-md bg-muted/50 px-2 text-[11px] text-muted-foreground tabular-nums hover:text-foreground"
              >
                +{item.overflowSteps.length}并行
              </button>
            )}
          </div>
        )
      })}
    </div>
  )
}

function FlowLaneRow({
  lane,
  renderActions,
  hideGroupBadge,
  focusedBotId,
  lowPowerFlow,
  expandedTrackIds,
  onToggleExpandTrack,
  onSelectTarget,
}: {
  lane: FlowTaskLaneUnit
  renderActions: (task: BotGroupBoardTask) => React.ReactNode
  hideGroupBadge: boolean
  focusedBotId: string | null
  lowPowerFlow: boolean
  expandedTrackIds: ReadonlySet<string>
  onToggleExpandTrack: (trackId: string) => void
  onSelectTarget: (target: TaskBoardPopoverTarget) => void
}) {
  const innerRef = React.useRef<HTMLDivElement | null>(null)
  const [svgEdges, setSvgEdges] = React.useState<SvgEdgeSegment[]>([])

  const isDimmed = Boolean(
    focusedBotId && !lane.participantBotIds.includes(focusedBotId)
  )
  const isHighlighted = Boolean(
    focusedBotId && lane.participantBotIds.includes(focusedBotId)
  )
  const meta = laneTerminalMeta(lane.effectiveStatus, lane.attentionReason)

  const targetTask =
    lane.kind === "single"
      ? lane.task
      : (lane.allTasks.find(
          (task) =>
            task.effectiveStatus === lane.effectiveStatus &&
            task.attentionReason === lane.attentionReason
        ) ?? lane.primaryTask)
  const elapsed = formatTaskBoardStepDuration(
    (lane.kind === "single" ? [lane.task] : lane.allTasks).reduce(
      (sum, task) => sum + boardProgress(task).duration,
      0
    )
  )
  const measureEdges = React.useCallback(() => {
    const root = innerRef.current
    if (
      !root ||
      root.offsetWidth === 0 ||
      getComputedStyle(root).flexDirection === "column"
    ) {
      setSvgEdges([])
      return
    }
    const rootRect = root.getBoundingClientRect()
    const getAnchorBox = (key: string) => {
      const el = root.querySelector<HTMLElement>(`[data-flow-node="${key}"]`)
      if (!el) return null
      const rect = el.getBoundingClientRect()
      return {
        left: rect.left - rootRect.left,
        right: rect.right - rootRect.left,
        cy: rect.top - rootRect.top + rect.height / 2,
      }
    }

    const segments: SvgEdgeSegment[] = []
    const connect = (
      fromKey: string,
      toKey: string,
      tone: SvgEdgeSegment["tone"],
      key: string
    ) => {
      const a = getAnchorBox(fromKey)
      const b = getAnchorBox(toKey)
      if (!a || !b) return
      const x1 = a.right
      const y1 = a.cy
      const x2 = b.left
      const y2 = b.cy
      const dx = Math.max(14, Math.min(36, Math.abs(x2 - x1) * 0.45))
      segments.push({
        key,
        d: `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`,
        tone,
      })
    }

    const connectColumns = (
      startKey: string,
      cols: FlowTrackColumnItem[],
      trackPrefix: string,
      endKey?: string,
      fallbackTone: SvgEdgeSegment["tone"] = "done"
    ) => {
      if (cols.length === 0) {
        if (endKey) connect(startKey, endKey, fallbackTone, `${trackPrefix}:direct`)
        return
      }
      let prevKeys = [startKey]
      for (const col of cols) {
        const curKeys =
          col.kind === "collapsed"
            ? [`${trackPrefix}:collapsed`]
            : col.visibleSteps.map((s) => `${trackPrefix}:step:${s.id}`)
        const colTone =
          col.kind === "collapsed"
            ? "done"
            : stepStateToTone(col.visibleSteps[0]?.state ?? "done")
        if (prevKeys.length === 1) {
          for (const ck of curKeys) {
            connect(prevKeys[0]!, ck, colTone, `${prevKeys[0]}->${ck}`)
          }
        } else if (curKeys.length === 1) {
          for (const pk of prevKeys) {
            connect(pk, curKeys[0]!, colTone, `${pk}->${curKeys[0]}`)
          }
        } else {
          curKeys.forEach((ck, idx) => {
            const pk = prevKeys[Math.min(idx, prevKeys.length - 1)]!
            connect(pk, ck, colTone, `${pk}->${ck}`)
          })
        }
        prevKeys = curKeys
      }
      // 仅在存在真实下游汇聚节点（如 merge）时绘末尾连线，不再向最右侧 .tb-end 汇总胶囊画跨屏长线。
      if (endKey) {
        for (const pk of prevKeys) {
          connect(pk, endKey, fallbackTone, `${pk}->${endKey}`)
        }
      }
    }

    if (lane.kind === "single") {
      const cols = packBoardTaskSteps(lane.task.steps, {
        expanded: expandedTrackIds.has(lane.id),
      })
      connectColumns(`origin:${lane.task.id}`, cols, lane.id)
    } else {
      const mergeKey = `merge:${lane.mergeGroup.id}`
      lane.branches.forEach((branch) => {
        const trackId = `${lane.id}:branch:${branch.task.id}`
        const cols = packBoardTaskSteps(branch.preSteps, {
          expanded: expandedTrackIds.has(trackId),
        })
        connectColumns(
          `origin:${branch.task.id}`,
          cols,
          trackId,
          mergeKey,
          "merge"
        )
      })
      const postTrackId = `${lane.id}:post`
      const postCols = packBoardTaskSteps(lane.postSteps, {
        expanded: expandedTrackIds.has(postTrackId),
      })
      connectColumns(mergeKey, postCols, postTrackId)
    }

    setSvgEdges(segments)
  }, [lane, expandedTrackIds])

  React.useLayoutEffect(() => {
    measureEdges()
    const el = innerRef.current
    if (!el || typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(() => measureEdges())
    observer.observe(el)
    return () => observer.disconnect()
  }, [measureEdges])

  const renderOriginCard = (task: BotGroupBoardTask, isPrimary = true) => (
    <button
      key={task.id}
      type="button"
      data-flow-node={`origin:${task.id}`}
      onClick={(e) =>
        onSelectTarget({ kind: "task", anchorEl: e.currentTarget, task })
      }
      className={cn(
        "tb-origin relative z-10 flex shrink-0 flex-col gap-1 py-2 text-left",
        !isPrimary && "opacity-80"
      )}
    >
      <span
        data-i18n-ignore="true"
        className="truncate text-[13px] font-semibold text-foreground"
      >
        <span
          className={cn(
            "mr-1.5 inline-block size-1.5 rounded-full",
            laneTerminalMeta(task.effectiveStatus, task.attentionReason)
              .dotClass
          )}
        />
        {task.title}
      </span>
      <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
        {!hideGroupBadge ? (
          <span data-i18n-ignore="true" className="truncate">
            {task.groupName}
          </span>
        ) : (
          <span className="truncate">#{task.rootSeq}</span>
        )}
        <span className="shrink-0 tabular-nums">
          {formatTaskBoardRelativeTime(getTaskLastExecutedAt(task))}
        </span>
      </div>
    </button>
  )

  return (
    <div
      className={cn(
        "tb-row group/card relative overflow-x-auto",
        isDimmed && "opacity-30",
        isHighlighted && "tb-focused"
      )}
    >
      <div ref={innerRef} className="tb-lane relative flex">
        {/* 桌面端 SVG 贝塞尔过程连线层 */}
        {svgEdges.length > 0 && (
          <svg
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-0 h-full w-full overflow-visible"
          >
            {svgEdges.map((edge) => {
              const dashed = edge.tone === "waiting" || edge.tone === "error"
              return (
                <path
                  key={edge.key}
                  d={edge.d}
                  fill="none"
                  stroke={getEdgeStrokeColor(edge.tone)}
                  strokeWidth={1}
                  strokeLinecap="round"
                  strokeDasharray={dashed ? "3 5" : undefined}
                  opacity={dashed ? 0.55 : 0.7}
                />
              )
            })}
          </svg>
        )}

        {lane.kind === "single" ? (
          <>
            {renderOriginCard(lane.task)}
            {lane.task.steps.length > 0 && (
              <div className="min-w-0 shrink-0 py-0.5">
                <StepColumnsStrip
                  task={lane.task}
                  columns={packBoardTaskSteps(lane.task.steps, {
                    expanded: expandedTrackIds.has(lane.id),
                  })}
                  trackPrefix={lane.id}
                  focusedBotId={focusedBotId}
                  lowPowerFlow={lowPowerFlow}
                  onExpandChain={onToggleExpandTrack}
                  onSelectStep={(anchorEl, task, step) =>
                    onSelectTarget({ kind: "step", anchorEl, task, step })
                  }
                />
              </div>
            )}
          </>
        ) : (
          <MergedLaneInner
            lane={lane}
            renderOriginCard={renderOriginCard}
            focusedBotId={focusedBotId}
            lowPowerFlow={lowPowerFlow}
            expandedTrackIds={expandedTrackIds}
            onToggleExpandTrack={onToggleExpandTrack}
            onSelectTarget={onSelectTarget}
          />
        )}

        <div className="tb-end relative z-10 flex shrink-0 items-center">
          <button
            type="button"
            data-flow-node={`terminal:${lane.id}`}
            onClick={(e) => {
              onSelectTarget({
                kind: "task",
                anchorEl: e.currentTarget,
                task: targetTask,
              })
            }}
            className="inline-flex h-6 items-center gap-1.5 rounded-md bg-background px-2 text-[11px] font-medium text-foreground transition-colors hover:bg-muted/60"
          >
            <span
              aria-hidden="true"
              className={cn("size-1.5 shrink-0 rounded-full", meta.dotClass)}
            />
            {elapsed && (
              <span className="font-mono tabular-nums">{elapsed}</span>
            )}
            {(lane.effectiveStatus === "attention" || !elapsed) && (
              <span className={meta.textClass}>{meta.label}</span>
            )}
          </button>
          {renderActions(targetTask)}
        </div>
      </div>
    </div>
  )
}

function MergedLaneInner({
  lane,
  renderOriginCard,
  focusedBotId,
  lowPowerFlow,
  expandedTrackIds,
  onToggleExpandTrack,
  onSelectTarget,
}: {
  lane: MergedFlowLaneUnit
  renderOriginCard: (
    task: BotGroupBoardTask,
    isPrimary?: boolean
  ) => React.ReactNode
  focusedBotId: string | null
  lowPowerFlow: boolean
  expandedTrackIds: ReadonlySet<string>
  onToggleExpandTrack: (trackId: string) => void
  onSelectTarget: (target: TaskBoardPopoverTarget) => void
}) {
  const postTrackId = `${lane.id}:post`
  const postCols = packBoardTaskSteps(lane.postSteps, {
    expanded: expandedTrackIds.has(postTrackId),
  })

  return (
    <div className="tb-branch relative z-10 flex shrink-0">
      <div className="flex flex-col gap-2">
        {lane.branches.map((branch) => {
          const trackId = `${lane.id}:branch:${branch.task.id}`
          const preCols = packBoardTaskSteps(branch.preSteps, {
            expanded: expandedTrackIds.has(trackId),
          })
          return (
            <div key={branch.task.id} className="tb-branch flex">
              {renderOriginCard(branch.task, branch.isPrimary)}
              {preCols.length > 0 && (
                <div className="shrink-0 py-0.5">
                  <StepColumnsStrip
                    task={branch.task}
                    columns={preCols}
                    trackPrefix={trackId}
                    focusedBotId={focusedBotId}
                    lowPowerFlow={lowPowerFlow}
                    onExpandChain={onToggleExpandTrack}
                    onSelectStep={(anchorEl, task, step) =>
                      onSelectTarget({ kind: "step", anchorEl, task, step })
                    }
                  />
                </div>
              )}
            </div>
          )
        })}
      </div>

      <button
        type="button"
        data-flow-node={`merge:${lane.mergeGroup.id}`}
        onClick={(e) =>
          onSelectTarget({
            kind: "merge",
            anchorEl: e.currentTarget,
            mergeGroup: lane.mergeGroup,
            allTasks: lane.allTasks,
          })
        }
        className="inline-flex h-7 w-fit shrink-0 items-center gap-1.5 rounded-md bg-secondary px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-secondary"
      >
        <GitMergeIcon className="size-3.5 text-muted-foreground" />
        <span data-i18n-ignore={lane.mergeGroup.label ? "true" : undefined}>
          {lane.mergeGroup.label || "合并推进"}
        </span>
      </button>

      {postCols.length > 0 && (
        <div className="min-w-0 shrink-0 py-0.5">
          <StepColumnsStrip
            task={lane.primaryTask}
            columns={postCols}
            trackPrefix={postTrackId}
            focusedBotId={focusedBotId}
            lowPowerFlow={lowPowerFlow}
            onExpandChain={onToggleExpandTrack}
            onSelectStep={(anchorEl, task, step) =>
              onSelectTarget({ kind: "step", anchorEl, task, step })
            }
          />
        </div>
      )}
    </div>
  )
}

/** 需求维度横向过程流向图（纵轴=需求轨道，横轴=接力过程链，支持合并分支与成员反选高亮）。 */
export function TaskBoardFlowView({
  tasks,
  renderActions,
  mergeGroups,
  focusedBotId,
  hideGroupBadge = false,
  onSelectTarget,
}: {
  renderActions: (task: BotGroupBoardTask) => React.ReactNode
  tasks: readonly BotGroupBoardTask[]
  mergeGroups: readonly BotGroupBoardMergeGroup[]
  focusedBotId: string | null
  hideGroupBadge?: boolean
  onSelectTarget: (target: TaskBoardPopoverTarget) => void
}) {
  const [showAllLanes, setShowAllLanes] = React.useState(false)
  const [expandedTrackIds, setExpandedTrackIds] = React.useState<Set<string>>(
    () => new Set()
  )

  const lanes = React.useMemo(
    () =>
      buildTaskBoardLaneUnits(
        tasks.map((task) => ({ ...task, steps: boardSteps(task) })),
        mergeGroups
      ),
    [tasks, mergeGroups]
  )
  const { visibleLanes, collapsedLanes } = React.useMemo(
    () => splitFlowVisibilityLanes(lanes, { focusedBotId, showAllLanes }),
    [lanes, focusedBotId, showAllLanes]
  )
  const lowPowerFlow = React.useMemo(
    () => shouldShedFlowGpuLoad(visibleLanes),
    [visibleLanes]
  )

  const handleToggleExpandTrack = React.useCallback((trackId: string) => {
    setExpandedTrackIds((prev) => {
      const next = new Set(prev)
      if (next.has(trackId)) next.delete(trackId)
      else next.add(trackId)
      return next
    })
  }, [])

  return (
    <div className="tb-flow" data-low={lowPowerFlow}>
      <div className="flex flex-col gap-1.5">
        {visibleLanes.map((lane) => (
          <FlowLaneRow
            renderActions={renderActions}
            key={lane.id}
            lane={lane}
            hideGroupBadge={hideGroupBadge}
            focusedBotId={focusedBotId}
            lowPowerFlow={lowPowerFlow}
            expandedTrackIds={expandedTrackIds}
            onToggleExpandTrack={handleToggleExpandTrack}
            onSelectTarget={onSelectTarget}
          />
        ))}
      </div>

      {collapsedLanes.length > 0 && (
        <button
          type="button"
          onClick={() => setShowAllLanes((prev) => !prev)}
          className="flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs text-muted-foreground tabular-nums transition-colors hover:bg-muted/50 hover:text-foreground"
        >
          <span>已折叠 {collapsedLanes.length} 条更早需求</span>
          <ChevronDownIcon className="size-3.5" />
        </button>
      )}
    </div>
  )
}
