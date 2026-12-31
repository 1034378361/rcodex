import * as React from "react"
import {
  AlertCircleIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  FolderIcon,
  FolderOpenIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import {
  MAX_VISUAL_TREE_DEPTH,
  type FlatLazyTreeRow,
  type LazyTreeEntry,
} from "@/lib/lazy-file-tree"
import { cn } from "@/lib/utils"
import {
  SIDEBAR_ITEM_ACTIVE_CLASS,
  SIDEBAR_ITEM_BASE_CLASS,
  SIDEBAR_ITEM_INACTIVE_CLASS,
} from "@/lib/sidebar-item-style"

function TreeIndentGuides({ depth }: { depth: number }) {
  const visualDepth = Math.min(depth, MAX_VISUAL_TREE_DEPTH)
  if (visualDepth <= 0) return null
  return (
    <span aria-hidden="true" className="flex shrink-0 items-stretch self-stretch">
      {Array.from({ length: visualDepth }, (_, idx) => (
        <span
          key={idx}
          className="ml-1.5 inline-block w-2 shrink-0 border-l border-[var(--trail-drawer-hairline)]"
        />
      ))}
    </span>
  )
}

export interface LazyFileTreeProps<T extends LazyTreeEntry> {
  rows: FlatLazyTreeRow<T>[]
  selectedPath?: string
  sidebar?: boolean
  uploadDir?: string
  hoverDir?: string
  highlight?: string
  onSelectDir?: (path: string) => void
  emptyUpload?: (path: string) => React.ReactNode
  onToggleDir: (dirPath: string) => void
  onSelectFile: (entry: T) => void
  onRetryDir: (dirPath: string) => void
  onLoadMoreDir?: (dirPath: string) => void
  renderFileIcon: (entry: T) => React.ReactNode
  renderFileMeta?: (entry: T) => React.ReactNode
  renderFileAction?: (entry: T) => React.ReactNode
  wrapFileRow?: (entry: T, rowNode: React.ReactNode) => React.ReactNode
}

/**
 * 原地展开目录树渲染组件：
 * - 带竖向层级引导线与最大视觉缩进封顶（MAX_VISUAL_TREE_DEPTH），避免深层路径把文件名挤没；
 * - 统一处理文件夹展开箭头、加载态、空目录态、局部报错重试与 500 条截断提示。
 */
export function LazyFileTree<T extends LazyTreeEntry>({
  rows,
  sidebar = false,
  selectedPath, uploadDir, hoverDir, highlight, onSelectDir, emptyUpload,
  onToggleDir,
  onSelectFile,
  onRetryDir,
  onLoadMoreDir,
  renderFileIcon,
  renderFileMeta,
  renderFileAction,
  wrapFileRow,
}: LazyFileTreeProps<T>) {
  return (
    <div role="tree" className="flex flex-col gap-0.5">
      {rows.map((row) => {
        if (row.kind === "loading") {
          return (
            <div
              key={row.key}
              className="flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] text-muted-foreground"
            >
              <TreeIndentGuides depth={row.depth} />
              <Spinner className="size-3 shrink-0" />
              <span>加载目录中…</span>
            </div>
          )
        }

        if (row.kind === "error") {
          return (
            <div
              key={row.key}
              className="flex items-center justify-between gap-2 rounded-lg px-2 py-1 text-[11px] text-destructive"
            >
              <div className="flex min-w-0 flex-1 items-center gap-1.5">
                <TreeIndentGuides depth={row.depth} />
                <AlertCircleIcon className="size-3.5 shrink-0" />
                <span className="truncate" title={row.message}>
                  {row.message}
                </span>
              </div>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                className="h-5 shrink-0 px-1.5 text-[11px]"
                onClick={() => onRetryDir(row.parentPath)}
              >
                重试
              </Button>
            </div>
          )
        }

        if (row.kind === "empty") {
          return (
            <div
              key={row.key}
              className="flex items-center gap-1.5 px-2 py-1 text-[11px] text-muted-foreground/80"
            >
              <TreeIndentGuides depth={row.depth} />
              <span className="pl-4">当前目录为空</span>
              {emptyUpload?.(row.parentPath)}
            </div>
          )
        }

        if (row.kind === "load-more") {
          return (
            <div
              key={row.key}
              className="flex items-center gap-1.5 px-2 py-1 text-[11px] text-muted-foreground"
            >
              <TreeIndentGuides depth={row.depth} />
              <Button
                type="button"
                size="xs"
                variant="ghost"
                disabled={row.loading}
                onClick={() => onLoadMoreDir?.(row.parentPath)}
                className="ml-4 h-6 gap-1.5 px-2 text-[11px] text-muted-foreground hover:text-foreground"
              >
                {row.loading && <Spinner className="size-3" />}
                {row.loading ? (
                  <span>加载中…</span>
                ) : (
                  <>
                    <span>加载更多</span>
                    <span className="tabular-nums">({row.loaded}/{row.total})</span>
                  </>
                )}
              </Button>
            </div>
          )
        }

        if (row.kind === "truncated") {
          return (
            <div
              key={row.key}
              className="flex items-center gap-1.5 px-2 py-1 text-[11px] text-muted-foreground/80"
            >
              <TreeIndentGuides depth={row.depth} />
              <span className="pl-4">仅展示前 500 项，可继续展开具体子目录</span>
            </div>
          )
        }

        const { entry, depth, isExpanded, isLoading } = row
        const isDir = entry.type === "directory"

        if (isDir) {
          const isHighlighted = highlight === entry.path
          return (
            <div
              key={row.key}
              data-upload-dir={entry.path}
              ref={isHighlighted ? (el) => { el?.scrollIntoView({ block: "nearest" }) } : undefined}
              aria-selected={uploadDir === entry.path || isHighlighted}
              role="treeitem"
              aria-expanded={isExpanded}
              aria-level={depth + 1}
              title={entry.path}
              className={cn(
                "flex w-full items-center rounded-[var(--radius-lg)] px-2 text-left text-xs transition-colors motion-reduce:transition-none hover:bg-foreground/[0.045] dark:hover:bg-white/[0.055]",
                isHighlighted
                  ? "bg-[color-mix(in_srgb,var(--brand-dot)_10%,transparent)] ring-1 ring-[var(--brand-dot)]/45"
                  : (hoverDir ?? uploadDir) === entry.path && "bg-[color-mix(in_srgb,var(--brand-dot)_10%,transparent)] ring-1 ring-[var(--brand-dot)]/45"
              )}
            >
              <TreeIndentGuides depth={depth} />
              <button type="button" aria-label={(isExpanded ? "折叠 " : "展开 ") + entry.name}
                onClick={() => onToggleDir(entry.path)}
                className="flex size-7 shrink-0 items-center justify-center text-muted-foreground">
                {isLoading ? (
                  <Spinner className="size-3" />
                ) : isExpanded ? (
                  <ChevronDownIcon className="size-3.5" />
                ) : (
                  <ChevronRightIcon className="size-3.5" />
                )}
              </button>
              <button type="button" className="flex min-w-0 flex-1 items-center gap-1.5 py-1.5 text-left"
                onClick={() => (onSelectDir ?? onToggleDir)(entry.path)}>
              {isExpanded ? (
                <FolderOpenIcon className="size-4 shrink-0 fill-primary/15 text-primary" />
              ) : (
                <FolderIcon className="size-4 shrink-0 fill-primary/15 text-primary" />
              )}
              <span className="min-w-0 flex-1 truncate font-medium text-foreground">
                {entry.displayName || entry.name}
              </span>
              {depth > MAX_VISUAL_TREE_DEPTH && (
                <span className="shrink-0 font-mono text-[10px] text-muted-meta tabular-nums">
                  L{depth + 1}
                </span>
              )}
              </button>
            </div>
          )
        }

        const isSelected = selectedPath === entry.path

        const rowNode = (
          <div
            key={row.key}
            role="treeitem"
            ref={highlight === entry.path ? el => { el?.scrollIntoView({block:"nearest"}) } : undefined}
            aria-selected={isSelected}
            aria-level={depth + 1}
            className={cn(
              "group flex items-center gap-1",
              sidebar ? SIDEBAR_ITEM_BASE_CLASS : "rounded-[var(--radius-lg)] transition-[background-color,box-shadow,color]",
              highlight === entry.path
                ? "bg-[color-mix(in_srgb,var(--brand-dot)_12%,transparent)] ring-1 ring-[var(--brand-dot)]/45"
                : sidebar
                  ? isSelected ? SIDEBAR_ITEM_ACTIVE_CLASS : SIDEBAR_ITEM_INACTIVE_CLASS
                  : isSelected
                    ? "bg-[var(--surface-l2)] font-medium text-foreground shadow-[var(--rc-elev-l2)]"
                    : "hover:bg-foreground/[0.045] dark:hover:bg-white/[0.055]"
            )}
          >
            <button
              type="button"
              title={entry.path}
              onClick={() => onSelectFile(entry)}
              className="flex min-w-0 flex-1 items-center gap-1.5 px-2 py-1.5 text-left text-xs"
            >
              <TreeIndentGuides depth={depth} />
              <span aria-hidden="true" className="w-3.5 shrink-0" />
              {renderFileIcon(entry)}
              <div className="flex min-w-0 flex-1 flex-col">
                <span
                  className={cn(
                    "truncate font-mono",
                    isSelected ? "font-medium" : "text-foreground/90"
                  )}
                >
                  {entry.displayName || entry.name}
                </span>
                {renderFileMeta ? renderFileMeta(entry) : null}
              </div>
              {depth > MAX_VISUAL_TREE_DEPTH && (
                <span className="shrink-0 font-mono text-[10px] text-muted-meta tabular-nums">
                  L{depth + 1}
                </span>
              )}
            </button>
            {renderFileAction ? renderFileAction(entry) : null}
          </div>
        )

        return wrapFileRow ? (
          <React.Fragment key={row.key}>{wrapFileRow(entry, rowNode)}</React.Fragment>
        ) : (
          rowNode
        )
      })}
    </div>
  )
}
