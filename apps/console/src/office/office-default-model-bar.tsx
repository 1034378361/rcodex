import * as React from "react"
import { CheckIcon, ChevronDownIcon } from "lucide-react"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { toast } from "@/components/ui/toast"
import { useModelCatalogState } from "@/lib/provider-catalog-store"
import {
  buildOfficeModelGroups,
  getOfficeModelSnapshot,
  resolveOfficeModelDisplay,
  setOfficeDefaultModelSelection,
  subscribeOfficeModelStore,
  type OfficeModelSelection,
} from "@/office/office-model-store"
import { cn } from "@/lib/utils"

interface FlatDefaultModelRow {
  optionKey: string
  selection: OfficeModelSelection
  label: string
  providerLabel: string
  selected: boolean
}

/**
 * 设置页「模型服务」顶部单行「通用助手默认模型」选择器。
 * 仅在已启用 ≥ 1 个模型服务时按需显现；0 个时彻底隐藏不占位。
 */
export function OfficeDefaultModelBar() {
  const catalogState = useModelCatalogState()
  const snap = React.useSyncExternalStore(
    subscribeOfficeModelStore,
    getOfficeModelSnapshot,
    getOfficeModelSnapshot
  )
  const groups = React.useMemo(
    () => buildOfficeModelGroups(catalogState.catalog),
    [catalogState.catalog]
  )
  const display = React.useMemo(
    () => resolveOfficeModelDisplay(snap, catalogState.catalog, "home", catalogState.loaded),
    [snap, catalogState.catalog, catalogState.loaded]
  )

  const [open, setOpen] = React.useState(false)
  const [isMobile, setIsMobile] = React.useState(false)
  const [activeIndex, setActiveIndex] = React.useState(0)
  const rootRef = React.useRef<HTMLDivElement | null>(null)
  const triggerRef = React.useRef<HTMLButtonElement | null>(null)

  React.useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return
    const mq = window.matchMedia("(max-width: 639px)")
    const sync = () => setIsMobile(mq.matches)
    sync()
    mq.addEventListener?.("change", sync)
    return () => mq.removeEventListener?.("change", sync)
  }, [])

  const flatRows = React.useMemo<FlatDefaultModelRow[]>(() => {
    const out: FlatDefaultModelRow[] = []
    for (const g of groups) {
      for (const m of g.models) {
        out.push({
          optionKey: m.optionKey,
          selection: m.selection,
          label: m.label,
          providerLabel: g.providerLabel,
          selected: display.optionKey === m.optionKey,
        })
      }
    }
    return out
  }, [groups, display.optionKey])

  const rowIndexByKey = React.useMemo(() => {
    const map = new Map<string, number>()
    flatRows.forEach((r, idx) => map.set(r.optionKey, idx))
    return map
  }, [flatRows])

  React.useEffect(() => {
    if (!open) return
    const idx = flatRows.findIndex((r) => r.selected)
    setActiveIndex(idx >= 0 ? idx : 0)
  }, [open, flatRows])

  React.useEffect(() => {
    if (!open || isMobile) return
    const onDocDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener("mousedown", onDocDown)
    return () => document.removeEventListener("mousedown", onDocDown)
  }, [open, isMobile])

  if (groups.length === 0) return null

  const choose = (row: FlatDefaultModelRow) => {
    setOfficeDefaultModelSelection(row.selection)
    setOpen(false)
    triggerRef.current?.focus()
    toast.add({ title: "默认模型已更新", type: "success" })
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!open) {
      if (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ") {
        e.preventDefault()
        setOpen(true)
      }
      return
    }
    if (e.key === "Escape") {
      e.preventDefault()
      setOpen(false)
      triggerRef.current?.focus()
      return
    }
    const maxIdx = Math.max(0, flatRows.length - 1)
    if (e.key === "ArrowDown") {
      e.preventDefault()
      setActiveIndex((prev) => (prev >= maxIdx ? 0 : prev + 1))
      return
    }
    if (e.key === "ArrowUp") {
      e.preventDefault()
      setActiveIndex((prev) => (prev <= 0 ? maxIdx : prev - 1))
      return
    }
    if (e.key === "Enter") {
      e.preventDefault()
      const target = flatRows[activeIndex]
      if (target) choose(target)
    }
  }

  const renderList = () => (
    <div
      role="listbox"
      aria-label="默认助手模型"
      className="flex max-h-[300px] flex-col gap-1.5 overflow-y-auto pr-0.5 max-sm:max-h-[55vh]"
    >
      {groups.map((group) => (
        <div key={group.providerKey} className="flex flex-col gap-0.5">
          <div className="px-3 pt-1.5 pb-0.5 text-[11px] font-medium text-[var(--office-fg-muted)]">
            {group.providerLabel}
          </div>
          {group.models.map((model) => {
            const idx = rowIndexByKey.get(model.optionKey) ?? 0
            const selected = display.optionKey === model.optionKey
            return (
              <button
                key={model.optionKey}
                type="button"
                role="option"
                aria-selected={selected}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() =>
                  choose({
                    optionKey: model.optionKey,
                    selection: model.selection,
                    label: model.label,
                    providerLabel: group.providerLabel,
                    selected,
                  })
                }
                className={cn(
                  "flex w-full items-center justify-between gap-2 rounded-[10px] px-3 py-2 text-left transition-colors max-sm:min-h-[44px]",
                  idx === activeIndex ? "bg-[var(--office-muted)]" : "hover:bg-[var(--office-muted)]"
                )}
              >
                <span className="truncate text-[13px] font-medium text-[var(--office-fg)]">
                  {model.label}
                </span>
                {selected && (
                  <CheckIcon className="size-4 shrink-0 text-[var(--office-vermilion)]" />
                )}
              </button>
            )
          })}
        </div>
      ))}
    </div>
  )

  return (
    <div className="office-card-surface mb-4 flex min-h-[52px] flex-col gap-2.5 rounded-2xl px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between">
      <span className="text-[13px] font-semibold text-[var(--office-fg)]">
        默认助手模型
      </span>

      <div ref={rootRef} className="relative w-full sm:w-[280px]" onKeyDown={handleKeyDown}>
        <button
          ref={triggerRef}
          type="button"
          aria-haspopup="listbox"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className="inline-flex h-9 w-full items-center justify-between gap-2 rounded-xl bg-[var(--office-muted)] px-3 text-[13px] font-medium text-[var(--office-fg)] transition-colors hover:bg-[var(--office-hover)] focus-visible:outline-2 focus-visible:outline-[var(--ring)] max-sm:min-h-[44px]"
        >
          <span className="truncate">{display.label}</span>
          <ChevronDownIcon className="size-4 shrink-0 opacity-70" />
        </button>

        {open && !isMobile && (
          <div className="office-card-surface absolute top-[calc(100%+8px)] right-0 z-50 w-full min-w-[260px] rounded-2xl p-2 shadow-[var(--office-shadow-lift)]">
            {renderList()}
          </div>
        )}

        <Sheet open={open && isMobile} onOpenChange={setOpen}>
          <SheetContent
            side="bottom"
            className="rounded-t-[var(--radius-2xl)] bg-[var(--office-card)] px-4 pt-4 pb-6 text-[var(--office-fg)]"
          >
            <SheetHeader className="pb-2 text-left">
              <SheetTitle className="text-sm font-semibold">默认助手模型</SheetTitle>
              <SheetDescription className="sr-only">选择默认使用的对话模型</SheetDescription>
            </SheetHeader>
            {renderList()}
          </SheetContent>
        </Sheet>
      </div>
    </div>
  )
}
