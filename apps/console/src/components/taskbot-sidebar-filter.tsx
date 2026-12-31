import * as React from "react"
import { LayersIcon, ListFilterIcon, ListIcon, SearchIcon, XIcon } from "lucide-react"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useI18n } from "@/lib/i18n"
import {
  TASKBOT_UNGROUPED_KEY,
  type TaskBotSidebarViewMode,
  type TaskBotTagPoolItem,
} from "@/lib/taskbot-tags"
import { cn } from "@/lib/utils"

interface TagFilterButtonProps {
  active: string
  onSelect: (tag: string) => void
  tags: readonly TaskBotTagPoolItem[]
  total: number
  ungrouped: number
  viewMode?: TaskBotSidebarViewMode
  onToggleViewMode?: () => void
  triggerRef?: React.RefObject<HTMLButtonElement | null>
}

/** 顶栏紧凑标签筛选与排序/分组切换 Popover 触发钮（仅存在标签时显示）。 */
export function TaskBotSidebarTagFilterButton({
  active,
  onSelect,
  tags,
  total,
  ungrouped,
  viewMode,
  onToggleViewMode,
  triggerRef,
}: TagFilterButtonProps) {
  const { t } = useI18n()
  const [open, setOpen] = React.useState(false)
  const fallbackRef = React.useRef<HTMLButtonElement | null>(null)
  const trigger = triggerRef ?? fallbackRef
  const title = t("按标签筛选")
  const ungroupedLabel = t("未分类")
  const hasIndicator = Boolean(active || viewMode === "grouped")

  if (tags.length === 0) return null

  function select(value: string) {
    onSelect(value)
    setOpen(false)
  }

  function option(value: string, name: string, count: number) {
    const selected = value.toLowerCase() === active.toLowerCase()
    return (
      <button
        type="button"
        key={value}
        aria-pressed={selected}
        title={name}
        data-i18n-ignore="true"
        onClick={() => select(selected ? "" : value)}
        className={cn(
          "inline-flex min-w-0 max-w-full items-center gap-1 rounded-full px-[9px] py-1 text-[11.5px] font-medium whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring max-md:min-h-11",
          selected
            ? "bg-primary font-semibold text-primary-foreground"
            : "bg-muted/75 text-foreground/80 hover:bg-muted hover:text-foreground"
        )}
      >
        <span className="max-w-40 truncate">{name}</span>
        <span className="shrink-0 tabular-nums opacity-80">{count}</span>
      </button>
    )
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger render={<span className="inline-flex shrink-0" />}>
          <PopoverTrigger
            ref={trigger}
            aria-label={title}
            className={cn(
              "relative inline-flex size-8 shrink-0 items-center justify-center rounded-[var(--radius-lg)] transition-colors focus-visible:ring-2 focus-visible:ring-ring max-sm:size-11",
              open || hasIndicator
                ? "bg-foreground/[0.06] text-foreground dark:bg-white/[0.07]"
                : "text-muted-foreground hover:bg-muted hover:text-foreground"
            )}
          >
            <ListFilterIcon className="size-4" />
            {hasIndicator && (
              <span
                aria-hidden
                className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-[var(--brand-dot)]"
              />
            )}
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={6}>
          {title}
        </TooltipContent>
      </Tooltip>
      <PopoverContent align="end" sideOffset={8} className="max-h-(--available-height) w-[236px] gap-2">
        {onToggleViewMode && viewMode && (
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/60 pb-2">
            <span className="text-[11.5px] font-medium text-muted-foreground">
              {t(viewMode === "grouped" ? "按分组显示" : "按活跃排序")}
            </span>
            <button
              type="button"
              onClick={onToggleViewMode}
              className="inline-flex h-7 items-center gap-1 rounded-[var(--radius-md)] bg-muted/75 px-2 text-[11.5px] font-medium text-foreground transition-colors hover:bg-muted max-md:min-h-11"
            >
              {viewMode === "grouped" ? (
                <>
                  <ListIcon className="size-3.5" />
                  <span>{t("切换为按活跃")}</span>
                </>
              ) : (
                <>
                  <LayersIcon className="size-3.5" />
                  <span>{t("切换为按分组")}</span>
                </>
              )}
            </button>
          </div>
        )}
        <div className="flex shrink-0 items-center justify-between px-0.5">
          <PopoverTitle className="text-[11.5px] font-semibold text-muted-foreground">{title}</PopoverTitle>
          {active && (
            <button type="button" className="text-xs font-medium hover:underline max-md:min-h-11" onClick={() => select("")}>
              {t("清除")}
            </button>
          )}
        </div>
        <div
          className="flex min-h-0 max-h-44 flex-wrap gap-1.5 overflow-x-hidden overflow-y-auto overscroll-contain"
          onKeyDown={(event) => {
            if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return
            event.preventDefault()
            const buttons = Array.from(event.currentTarget.querySelectorAll("button"))
            const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
            const step = event.key === "ArrowDown" ? 1 : -1
            buttons[(index + step + buttons.length) % buttons.length]?.focus()
          }}
        >
          {open && (
            <>
              {option("", t("全部"), total)}
              {tags.map(({ tag, count }) => option(tag, tag, count))}
              {ungrouped > 0 && option(TASKBOT_UNGROUPED_KEY, ungroupedLabel, ungrouped)}
            </>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}

interface SidebarFilterProps {
  query: string
  onQueryChange: (query: string) => void
  active: string
  onSelect: (tag: string) => void
  tags: readonly TaskBotTagPoolItem[]
  searchOpen?: boolean
  onSearchClose?: () => void
  searchInputRef?: React.RefObject<HTMLInputElement | null>
  searchButtonRef?: React.RefObject<HTMLButtonElement | null>
  filterButtonRef?: React.RefObject<HTMLButtonElement | null>
}

/** 顶栏按需展开的智能体搜索输入框与已选标签提示条；默认收起不占纵向高度。 */
export function TaskBotSidebarFilter({
  query,
  onQueryChange,
  active,
  onSelect,
  tags,
  searchOpen = false,
  onSearchClose,
  searchInputRef,
  searchButtonRef,
  filterButtonRef,
}: SidebarFilterProps) {
  const { t } = useI18n()
  const clear = t("清除标签筛选")
  const ungroupedLabel = t("未分类")
  const label = active === TASKBOT_UNGROUPED_KEY ? ungroupedLabel : active
  const hasTags = tags.length > 0
  const searchVisible = searchOpen || query.trim().length > 0
  const showActiveTag = hasTags && Boolean(active)

  if (!searchVisible && !showActiveTag) {
    return null
  }

  return (
    <div className="flex min-w-0 shrink-0 flex-col gap-1.5 px-3 pb-2">
      {searchVisible && (
        <div
          onBlur={(event) => {
            const next = event.relatedTarget as Node | null
            if (
              !event.currentTarget.contains(next) &&
              next !== searchButtonRef?.current &&
              query.trim() === ""
            ) {
              onSearchClose?.()
            }
          }}
        >
          <InputGroup className="h-8 w-full min-w-0 rounded-[var(--radius-lg)] border-0 bg-[var(--input-bg)] shadow-[var(--rc-elev-input)] max-md:h-11 has-[[data-slot=input-group-control]:focus-visible]:shadow-[var(--rc-elev-input-focus)]">
            <InputGroupAddon align="inline-start">
              <SearchIcon className="size-3.5 text-muted-foreground" />
            </InputGroupAddon>
            <InputGroupInput
              ref={searchInputRef}
              value={query}
              onChange={(event) => onQueryChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Escape") return
                event.preventDefault()
                onQueryChange("")
                onSearchClose?.()
                searchButtonRef?.current?.focus()
              }}
              placeholder={t("搜索名称、简介或标签")}
              aria-label={t("搜索智能体")}
              className="min-w-0 text-xs"
            />
            {query && (
              <InputGroupAddon align="inline-end">
                <button
                  type="button"
                  onClick={() => {
                    onQueryChange("")
                    searchInputRef?.current?.focus()
                  }}
                  aria-label={t("清空搜索")}
                  className="grid size-6 place-items-center rounded text-muted-foreground hover:text-foreground max-md:size-11"
                >
                  <XIcon className="size-3" />
                </button>
              </InputGroupAddon>
            )}
          </InputGroup>
        </div>
      )}
      {showActiveTag && (
        <div className="flex min-w-0 items-center gap-1.5 rounded-lg bg-primary/10 px-2 text-[11.5px] font-semibold whitespace-nowrap">
          <span className="min-w-0 flex-1 truncate">
            {t("标签：")}<span data-i18n-ignore="true" title={label}>{label}</span>
          </span>
          <button
            type="button"
            aria-label={clear}
            onClick={() => {
              onSelect("")
              filterButtonRef?.current?.focus()
            }}
            className="inline-flex h-7 shrink-0 items-center gap-1 rounded px-1 hover:bg-foreground/5 max-md:min-h-11"
          >
            {t("清除")}<XIcon className="size-3" />
          </button>
        </div>
      )}
    </div>
  )
}
