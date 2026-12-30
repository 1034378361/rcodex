import * as React from "react"
import {
  ChevronDownIcon,
  ChevronRightIcon,
  FileDiffIcon,
  GitBranchIcon,
  GitCommitHorizontalIcon,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  BOTGROUP_GIT_CAPSULE_MAX_FILES,
  buildBotGroupGitInitialSelection,
  formatBotGroupGitAttributionBadge,
  formatBotGroupGitCommitStateBadge,
  formatBotGroupGitStatusBadge,
  normalizeBotGroupGitChanges,
  type BotGroupGitInitialSelection,
} from "@/lib/botgroup-git-changes"
import { cn } from "@/lib/utils"

/**
 * 群消息底部的「本轮修改」紧凑胶囊：
 * 默认折叠展示本轮变更规模与快捷「查看 Diff」入口，展开后支持按文件直达复用版 Git 抽屉。
 */
export function BotGroupGitChangesCapsule({
  gitChanges,
  workspaceBound,
  onInspectDiff,
}: {
  gitChanges: unknown
  workspaceBound: boolean
  onInspectDiff: (selection: BotGroupGitInitialSelection) => void
}) {
  const [expanded, setExpanded] = React.useState(false)
  const normalized = React.useMemo(
    () => normalizeBotGroupGitChanges(gitChanges),
    [gitChanges]
  )

  if (!normalized) return null

  const hasFiles = normalized.files.length > 0
  const hasStats =
    typeof normalized.insertions === "number" || typeof normalized.deletions === "number"
  const commitStateBadge = formatBotGroupGitCommitStateBadge(normalized)
  const attributionBadge = formatBotGroupGitAttributionBadge(normalized)
  const isUnverified = attributionBadge?.attribution === "unverified"
  const capsuleTitle = attributionBadge?.title ?? "本轮修改"

  return (
    <div
      data-slot="botgroup-git-changes-capsule"
      data-attribution={attributionBadge?.attribution}
      className={cn(
        "mt-1.5 flex w-full max-w-full flex-col rounded-xl border text-xs",
        isUnverified
          ? "border-warning-border bg-warning-soft/35"
          : "border-border/85 bg-muted/25"
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5">
        <button
          type="button"
          disabled={!hasFiles}
          aria-expanded={hasFiles ? expanded : undefined}
          title={attributionBadge?.detail}
          onClick={() => {
            if (hasFiles) setExpanded((prev) => !prev)
          }}
          className={cn(
            "flex min-w-0 flex-1 items-center gap-1.5 text-left transition-colors",
            hasFiles ? "cursor-pointer hover:text-foreground" : "cursor-default"
          )}
        >
          <FileDiffIcon
            className={cn(
              "size-3.5 shrink-0",
              isUnverified ? "text-warning-foreground" : "text-primary"
            )}
          />
          <span
            className={cn(
              "font-medium",
              isUnverified ? "text-warning-foreground" : "text-foreground"
            )}
          >
            {capsuleTitle}
          </span>
          {isUnverified && attributionBadge.reasonLabel && (
            <Badge variant="warning" className="h-4 px-1.5 text-[10px] font-medium">
              {attributionBadge.reasonLabel}
            </Badge>
          )}
          {normalized.totalFiles > 0 && (
            <Badge variant="default" className="h-4 px-1.5 text-[10px] tabular-nums">
              {normalized.totalFiles} 个文件
            </Badge>
          )}
          {commitStateBadge && (
            <span
              data-slot="botgroup-git-commit-state-badge"
              data-commit-state={commitStateBadge.state}
              className="inline-flex h-4 shrink-0 items-center gap-1 rounded-full border border-warning-border bg-warning-soft px-1.5 text-[10px] font-medium text-warning-foreground tabular-nums"
            >
              <span className="size-1.5 shrink-0 rounded-full bg-warning" aria-hidden="true" />
              {commitStateBadge.label}
            </span>
          )}
          {hasStats && (
            <span className="inline-flex items-center gap-1 font-mono text-[11px] tabular-nums">
              {typeof normalized.insertions === "number" && normalized.insertions > 0 && (
                <span className="text-success">+{normalized.insertions}</span>
              )}
              {typeof normalized.deletions === "number" && normalized.deletions > 0 && (
                <span className="text-destructive">-{normalized.deletions}</span>
              )}
            </span>
          )}
          {normalized.shortHash && (
            <span className="hidden items-center gap-0.5 font-mono text-[10px] text-muted-foreground sm:inline-flex">
              <GitCommitHorizontalIcon className="size-3" />
              {normalized.shortHash}
            </span>
          )}
          {!normalized.shortHash && normalized.branch && (
            <span className="hidden max-w-[140px] items-center gap-0.5 truncate font-mono text-[10px] text-muted-foreground sm:inline-flex">
              <GitBranchIcon className="size-3 shrink-0" />
              <span className="truncate">{normalized.branch}</span>
            </span>
          )}
          {hasFiles && (
            <span className="ml-0.5 inline-flex items-center text-muted-foreground">
              {expanded ? (
                <ChevronDownIcon className="size-3.5" />
              ) : (
                <ChevronRightIcon className="size-3.5" />
              )}
            </span>
          )}
        </button>

        {workspaceBound && (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            onClick={() => onInspectDiff(buildBotGroupGitInitialSelection(normalized))}
            className="h-6 shrink-0 px-2 text-[11px] font-medium text-primary hover:bg-primary/10 hover:text-primary"
          >
            查看 Diff
          </Button>
        )}
      </div>

      {expanded && hasFiles && (
        <div className="flex flex-col gap-0.5 border-t border-border/70 px-1.5 py-1.5">
          {isUnverified && (
            <p className="px-2 pb-1 text-[11px] text-warning-foreground">
              该变更与并行任务同期产生，仅作参考，请核对归属后再确认交付
            </p>
          )}
          {normalized.files.map((file) => {
            const badge = formatBotGroupGitStatusBadge(file.status)
            return (
              <button
                key={file.path}
                type="button"
                disabled={!workspaceBound}
                onClick={() =>
                  onInspectDiff(buildBotGroupGitInitialSelection(normalized, file.path))
                }
                className={cn(
                  "flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-[11.5px] transition-colors",
                  workspaceBound
                    ? "cursor-pointer hover:bg-accent/65"
                    : "cursor-default opacity-80"
                )}
              >
                <span
                  className={cn(
                    "inline-flex size-4 shrink-0 items-center justify-center rounded text-[10px] font-bold",
                    badge.className
                  )}
                >
                  {badge.label}
                </span>
                <span className="min-w-0 flex-1 truncate font-mono text-foreground/90">
                  {file.path}
                </span>
                {(typeof file.insertions === "number" || typeof file.deletions === "number") && (
                  <span className="shrink-0 font-mono text-[10px] tabular-nums">
                    {typeof file.insertions === "number" && file.insertions > 0 && (
                      <span className="mr-1 text-success">+{file.insertions}</span>
                    )}
                    {typeof file.deletions === "number" && file.deletions > 0 && (
                      <span className="text-destructive">-{file.deletions}</span>
                    )}
                  </span>
                )}
              </button>
            )
          })}

          {normalized.truncated && normalized.overflowCount > 0 && (
            <div className="flex items-center justify-between gap-2 px-2 pt-1 text-[11px] text-muted-foreground">
              <span>
                仅展示前 {BOTGROUP_GIT_CAPSULE_MAX_FILES} 个文件（共 {normalized.totalFiles} 个）
              </span>
              {workspaceBound && (
                <button
                  type="button"
                  onClick={() => onInspectDiff(buildBotGroupGitInitialSelection(normalized))}
                  className="font-medium text-primary hover:underline"
                >
                  查看全部
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
