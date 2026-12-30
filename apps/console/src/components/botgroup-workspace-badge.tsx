import * as React from "react"
import { FolderGit2Icon } from "lucide-react"
import { CopyMorphButton } from "@/components/ui/motion"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { toast } from "@/components/ui/toast"
import type { BotGroup } from "@/lib/gateway-api"
import { useI18n } from "@/lib/i18n"
import { cn } from "@/lib/utils"

/** 协作群顶栏单行低调分支微标：悬停看路径提示，点击展开完整路径与一键复制。 */
export function BotGroupWorkspaceBadge({
  groupId,
  workspacePath,
  worktree,
  worktreeMode,
}: {
  groupId: string
  workspacePath: string
  worktree?: BotGroup["worktree"]
  worktreeMode?: BotGroup["worktreeMode"]
}) {
  const { t } = useI18n()
  const isIsolated = (worktree?.mode ?? worktreeMode ?? "isolated") === "isolated"
  const branchName = worktree?.branch || `botgroup/${groupId}`
  const label = isIsolated ? branchName : "直改主目录"
  const [copiedKey, setCopiedKey] = React.useState<"workspace" | "worktree" | null>(null)
  const timerRef = React.useRef<number | null>(null)

  React.useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    }
  }, [])

  const copyPath = (key: "workspace" | "worktree", value: string) => {
    if (!navigator.clipboard?.writeText) {
      toast.add({ title: "当前环境不支持一键复制", type: "error" })
      return
    }
    void navigator.clipboard.writeText(value).then(
      () => {
        setCopiedKey(key)
        if (timerRef.current !== null) window.clearTimeout(timerRef.current)
        timerRef.current = window.setTimeout(() => {
          setCopiedKey(null)
          timerRef.current = null
        }, 1600)
      },
      () => {
        toast.add({ title: "复制失败，请手动选中复制", type: "error" })
      }
    )
  }

  const hoverTitle = isIsolated
    ? worktree?.path
      ? `${workspacePath}\n${t(`隔离 worktree：${worktree.path}（${branchName}）`)}`
      : `${workspacePath}\n${t(`首次研发协作时将自动创建隔离 Git worktree（${branchName}）`)}`
    : `${workspacePath}\n${t("直改主目录")}`

  return (
    <Popover>
      <PopoverTrigger
        type="button"
        title={hoverTitle}
        aria-label={isIsolated ? `工作区分支 ${branchName}` : "直改主目录"}
        className={cn(
          "trail-workspace trail-workspace-branch-trigger inline-flex h-6 min-w-0 max-w-[180px] shrink items-center gap-1.5 rounded-[var(--radius-sm)] bg-foreground/[0.045] px-2 font-mono text-[11.5px] text-muted-foreground transition-colors hover:bg-foreground/[0.08] hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring dark:bg-white/[0.055] dark:hover:bg-white/[0.09]"
        )}
      >
        {isIsolated && (
          <span
            aria-hidden="true"
            className="size-1.5 shrink-0 rounded-full bg-success"
          />
        )}
        <FolderGit2Icon className="size-3.5 shrink-0" />
        <span className="trail-workspace-branch-label truncate" data-i18n-ignore="true">
          {label}
        </span>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 gap-2.5 p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground">
            <span
              aria-hidden="true"
              className={cn(
                "size-1.5 rounded-full",
                isIsolated ? "bg-success" : "bg-muted-foreground"
              )}
            />
            {isIsolated ? "隔离 Git worktree" : "直改主目录"}
          </span>
          {isIsolated && (
            <span
              data-i18n-ignore="true"
              className="max-w-[160px] truncate font-mono text-[11px] text-muted-foreground"
              title={branchName}
            >
              {branchName}
            </span>
          )}
        </div>

        <div className="flex flex-col gap-1">
          <span className="text-[11px] text-muted-foreground">主工作区路径</span>
          <div className="flex items-start justify-between gap-2 rounded-[var(--radius-lg)] bg-foreground/[0.04] px-2.5 py-1.5 dark:bg-white/[0.05]">
            <span
              data-i18n-ignore="true"
              className="min-w-0 flex-1 break-all font-mono text-[11.5px] leading-snug text-foreground"
            >
              {workspacePath}
            </span>
            <CopyMorphButton
              copied={copiedKey === "workspace"}
              onCopy={() => copyPath("workspace", workspacePath)}
              copyLabel="复制工作区路径"
              copiedLabel="已复制工作区路径"
              className="size-6 shrink-0"
            />
          </div>
        </div>

        {isIsolated && (
          <div className="flex flex-col gap-1">
            <span className="text-[11px] text-muted-foreground">隔离 worktree</span>
            {worktree?.path ? (
              <div className="flex items-start justify-between gap-2 rounded-[var(--radius-lg)] bg-foreground/[0.04] px-2.5 py-1.5 dark:bg-white/[0.05]">
                <span
                  data-i18n-ignore="true"
                  className="min-w-0 flex-1 break-all font-mono text-[11.5px] leading-snug text-foreground"
                >
                  {worktree.path}
                </span>
                <CopyMorphButton
                  copied={copiedKey === "worktree"}
                  onCopy={() => copyPath("worktree", worktree.path!)}
                  copyLabel="复制 worktree 路径"
                  copiedLabel="已复制 worktree 路径"
                  className="size-6 shrink-0"
                />
              </div>
            ) : (
              <p className="text-[11.5px] leading-snug text-muted-foreground">
                首次研发协作时将自动创建群共享隔离 Git worktree，不污染主仓库。
              </p>
            )}
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}
