import * as React from "react"
import { ListFilterIcon, SearchIcon, XIcon } from "lucide-react"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover"
import { useI18n } from "@/lib/i18n"
import { TASKBOT_UNGROUPED_KEY, type TaskBotTagPoolItem } from "@/lib/taskbot-tags"
import { cn } from "@/lib/utils"

interface SidebarFilterProps {
  query: string
  onQueryChange: (query: string) => void
  active: string
  onSelect: (tag: string) => void
  tags: readonly TaskBotTagPoolItem[]
  total: number
  ungrouped: number
  trailing?: React.ReactNode
}

export function TaskBotSidebarFilter({
  query, onQueryChange, active, onSelect, tags, total, ungrouped, trailing,
}: SidebarFilterProps) {
  const { t } = useI18n()
  const [open, setOpen] = React.useState(false)
  const trigger = React.useRef<HTMLButtonElement>(null)
  const title = t("按标签筛选")
  const clear = t("清除标签筛选")
  const ungroupedLabel = t("未分类")
  const label = active === TASKBOT_UNGROUPED_KEY ? ungroupedLabel : active
  const hasTags = tags.length > 0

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
    <div className="flex min-w-0 shrink-0 flex-col gap-1.5 px-3 pb-2">
      <div className="flex min-w-0 items-center gap-1.5">
        <InputGroup className="h-8 flex-1 rounded-[var(--radius-lg)] border-0 bg-[var(--input-bg)] shadow-[var(--rc-elev-input)] max-md:h-11 has-[[data-slot=input-group-control]:focus-visible]:shadow-[var(--rc-elev-input-focus)]">
          <InputGroupAddon align="inline-start">
            <SearchIcon className="size-3.5 text-muted-foreground" />
          </InputGroupAddon>
          <InputGroupInput
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            placeholder={t("搜索名称、简介或标签")}
            aria-label={t("搜索智能体")}
            className="min-w-0 text-xs"
          />
          {query && (
            <InputGroupAddon align="inline-end">
              <button
                type="button"
                onClick={() => onQueryChange("")}
                aria-label={t("清空搜索")}
                className="grid size-6 place-items-center rounded text-muted-foreground hover:text-foreground max-md:size-11"
              >
                <XIcon className="size-3" />
              </button>
            </InputGroupAddon>
          )}
        </InputGroup>
        {hasTags && (
          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger
              ref={trigger}
              aria-label={title}
              title={title}
              className={cn(
                "relative grid size-8 shrink-0 place-items-center rounded-[var(--radius-lg)] focus-visible:ring-2 focus-visible:ring-ring max-md:size-11",
                active ? "bg-primary/10 text-foreground" : "bg-foreground/5 text-muted-foreground hover:bg-foreground/[0.08] hover:text-foreground"
              )}
            >
              <ListFilterIcon className="size-4" />
              {active && <span aria-hidden className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-[var(--brand-dot)]" />}
            </PopoverTrigger>
            <PopoverContent align="end" sideOffset={8} className="max-h-(--available-height) w-[236px] gap-2">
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
        )}
        {trailing}
      </div>
      {hasTags && active && (
        <div className="flex min-w-0 items-center gap-1.5 rounded-lg bg-primary/10 px-2 text-[11.5px] font-semibold whitespace-nowrap">
          <span className="min-w-0 flex-1 truncate">
            {t("标签：")}<span data-i18n-ignore="true" title={label}>{label}</span>
          </span>
          <button
            type="button"
            aria-label={clear}
            onClick={() => { onSelect(""); trigger.current?.focus() }}
            className="inline-flex h-7 shrink-0 items-center gap-1 rounded px-1 hover:bg-foreground/5 max-md:min-h-11"
          >
            {t("清除")}<XIcon className="size-3" />
          </button>
        </div>
      )}
    </div>
  )
}
