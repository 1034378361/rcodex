import { CheckSquareIcon, RefreshCwIcon, SearchIcon, XIcon } from "lucide-react"
import { cn } from "@/lib/utils"

export type LocalSearchScope = "current" | "subtree"

/**
 * 本地文件夹搜索与多选顶栏（桌面单行内嵌 / 375px 双行防挤，全热区 >=44px）。
 */
export function OfficeLocalSearchBar({
  query,
  scope,
  sortBy,
  order,
  selectMode,
  onQueryChange,
  onScopeChange,
  onSortChange,
  onRefresh,
  onToggleSelectMode,
}: {
  query: string
  scope: LocalSearchScope
  sortBy: "mtime" | "name" | "size"
  order: "desc" | "asc"
  selectMode: boolean
  onQueryChange: (q: string) => void
  onScopeChange: (next: LocalSearchScope) => void
  onSortChange: (sort: "mtime" | "name" | "size", order: "desc" | "asc") => void
  onRefresh: () => void
  onToggleSelectMode: () => void
}) {
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <div className="office-card-surface flex min-w-0 flex-1 items-center gap-2 rounded-2xl px-3 py-1.5 max-sm:min-h-[44px]">
          <SearchIcon className="size-4 shrink-0 text-[var(--office-fg-muted)]" />
          <input
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder={
              scope === "subtree" ? "搜索当前及子目录文件名…" : "筛选或搜索文件名…"
            }
            className="w-full min-w-0 bg-transparent text-xs outline-none placeholder:text-[var(--office-fg-muted)] sm:text-[13px] max-sm:text-[14px]"
          />
          {query && (
            <button
              type="button"
              aria-label="清空搜索"
              onClick={() => onQueryChange("")}
              className="inline-flex size-6 shrink-0 items-center justify-center rounded-full text-[var(--office-fg-muted)] hover:bg-[var(--office-muted)] max-sm:size-11"
            >
              <XIcon className="size-3.5" />
            </button>
          )}
          {/* 桌面内嵌范围切换 */}
          <div
            role="tablist"
            aria-label="搜索范围"
            className="hidden shrink-0 rounded-[10px] bg-[var(--office-secondary)] p-[2px] sm:inline-flex"
          >
            {(
              [
                { id: "current", label: "当前目录" },
                { id: "subtree", label: "含子目录" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                role="tab"
                aria-selected={scope === opt.id}
                onClick={() => onScopeChange(opt.id)}
                className={cn(
                  "h-7 rounded-md px-2.5 text-[11.5px] font-medium whitespace-nowrap transition-colors",
                  scope === opt.id
                    ? "bg-[var(--office-card)] text-[var(--office-fg)] shadow-2xs"
                    : "text-[var(--office-fg-muted)] hover:text-[var(--office-fg)]"
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <button
          type="button"
          aria-label="刷新目录"
          onClick={onRefresh}
          className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-[var(--office-secondary)] text-[var(--office-fg-secondary)] hover:bg-[var(--office-hover)] max-sm:size-11"
        >
          <RefreshCwIcon className="size-3.5" />
        </button>
      </div>

      {/* 移动端次行：独立范围切换 + 排序 + 多选 */}
      <div className="flex items-center justify-between gap-2 sm:shrink-0">
        <div
          role="tablist"
          aria-label="搜索范围"
          className="inline-flex shrink-0 rounded-[10px] bg-[var(--office-secondary)] p-[3px] sm:hidden"
        >
          {(
            [
              { id: "current", label: "当前目录" },
              { id: "subtree", label: "含子目录" },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              role="tab"
              aria-selected={scope === opt.id}
              onClick={() => onScopeChange(opt.id)}
              className={cn(
                "min-h-[44px] rounded-[10px] px-2.5 text-xs font-medium whitespace-nowrap transition-colors",
                scope === opt.id
                  ? "bg-[var(--office-card)] text-[var(--office-fg)] shadow-2xs"
                  : "text-[var(--office-fg-muted)]"
              )}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5">
          {scope === "current" && (
            <select
              aria-label="排序方式"
              value={`${sortBy}:${order}`}
              onChange={(e) => {
                const [s, o] = e.target.value.split(":") as [
                  "mtime" | "name" | "size",
                  "desc" | "asc",
                ]
                onSortChange(s, o)
              }}
              className="h-9 shrink-0 rounded-xl border border-[var(--office-hairline)] bg-[var(--office-card)] px-2.5 text-xs text-[var(--office-fg)] outline-none max-sm:min-h-[44px]"
            >
              <option value="mtime:desc">最新修改</option>
              <option value="name:asc">名称正序</option>
              <option value="size:desc">文件最大</option>
            </select>
          )}
          <button
            type="button"
            aria-pressed={selectMode}
            onClick={onToggleSelectMode}
            className={cn(
              "inline-flex h-9 shrink-0 items-center gap-1 rounded-xl px-3 text-xs font-medium whitespace-nowrap transition-colors max-sm:min-h-[44px]",
              selectMode
                ? "bg-[var(--office-vermilion-soft)] text-[var(--office-vermilion)]"
                : "bg-[var(--office-secondary)] text-[var(--office-fg-secondary)] hover:bg-[var(--office-hover)] hover:text-[var(--office-fg)]"
            )}
          >
            <CheckSquareIcon className="size-3.5 shrink-0" />
            <span>{selectMode ? "完成" : "多选"}</span>
          </button>
        </div>
      </div>
    </div>
  )
}
