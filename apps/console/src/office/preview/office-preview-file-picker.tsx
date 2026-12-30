import * as React from "react"
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  FileUpIcon,
  ImageIcon,
  PresentationIcon,
  SearchIcon,
} from "lucide-react"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { shouldShowDeliverableOwner } from "@/office/office-handoff-types"
import type { OfficePreviewTabItem } from "@/office/preview/office-deliverable-preview-stage"
import { cn } from "@/lib/utils"

interface OfficePreviewFilePickerProps {
  items: OfficePreviewTabItem[]
  active: OfficePreviewTabItem
  unreadIds?: ReadonlySet<string>
  isMobile: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
  onRequestSelectId: (id: string) => void
  onViewLatestNew?: () => void
  onUploadFile?: () => void
}

const focusRingCls =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--office-vermilion)]/55 focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--office-card)]"

function formatShortVersionLabel(version: string, versionNum?: number): string {
  if (typeof versionNum === "number" && versionNum > 0) return `v${versionNum}`
  const head = version.split("·")[0]?.trim()
  return head || version
}

function FileTypeBadge({ type }: { type: OfficePreviewTabItem["type"] }) {
  const style =
    type === "ppt"
      ? "bg-[var(--office-badge-slides-bg)] text-[var(--office-badge-slides-ink)]"
      : type === "sheet"
        ? "bg-[var(--office-badge-finance-bg)] text-[var(--office-badge-finance-ink)]"
        : type === "doc"
          ? "bg-[var(--office-badge-legal-bg)] text-[var(--office-badge-legal-ink)]"
          : type === "image"
            ? "bg-[var(--office-badge-visual-bg)] text-[var(--office-badge-visual-ink)]"
            : "bg-[var(--office-muted)] text-[var(--office-fg-secondary)]"
  const Icon =
    type === "ppt"
      ? PresentationIcon
      : type === "sheet"
        ? FileSpreadsheetIcon
        : type === "image"
          ? ImageIcon
          : FileTextIcon
  return (
    <span aria-hidden="true" className={cn("inline-flex size-[18px] shrink-0 items-center justify-center rounded-md", style)}>
      <Icon className="size-3" />
    </span>
  )
}

/**
 * L1 左侧对象识别与多文件组合切换器（单文件静态只读，多文件支持 Popover / Bottom Sheet + >=8 份本地搜索）。
 */
export function OfficePreviewFilePicker({
  items,
  active,
  unreadIds,
  isMobile,
  open,
  onOpenChange,
  onRequestSelectId,
  onViewLatestNew,
  onUploadFile,
}: OfficePreviewFilePickerProps) {
  const [searchQuery, setSearchQuery] = React.useState("")
  const [highlightIdx, setHighlightIdx] = React.useState(0)
  const rootRef = React.useRef<HTMLDivElement | null>(null)

  const activeIdx = Math.max(0, items.findIndex((i) => i.id === active.id))
  const isMulti = items.length > 1
  const unreadCount = React.useMemo(() => {
    if (!unreadIds) return 0
    return items.reduce((n, it) => n + (unreadIds.has(it.id) ? 1 : 0), 0)
  }, [items, unreadIds])

  const filteredItems = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return items
    return items.filter((it) =>
      [it.title, it.ext, it.ownerName, ...(it.projectTags ?? [])].filter(Boolean).join(" ").toLowerCase().includes(q)
    )
  }, [items, searchQuery])

  React.useEffect(() => {
    setHighlightIdx(0)
  }, [searchQuery, open])

  React.useEffect(() => {
    if (!open || isMobile) return
    const onDocDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) onOpenChange(false)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return
      if (e.key === "Escape") {
        onOpenChange(false)
      } else if (e.key === "ArrowDown" && filteredItems.length > 0) {
        e.preventDefault()
        setHighlightIdx((i) => Math.min(filteredItems.length - 1, i + 1))
      } else if (e.key === "ArrowUp" && filteredItems.length > 0) {
        e.preventDefault()
        setHighlightIdx((i) => Math.max(0, i - 1))
      } else if (e.key === "Enter" && filteredItems[highlightIdx]) {
        e.preventDefault()
        onOpenChange(false)
        onRequestSelectId(filteredItems[highlightIdx]!.id)
      }
    }
    document.addEventListener("mousedown", onDocDown)
    document.addEventListener("keydown", onKeyDown)
    return () => {
      document.removeEventListener("mousedown", onDocDown)
      document.removeEventListener("keydown", onKeyDown)
    }
  }, [filteredItems, highlightIdx, isMobile, onOpenChange, onRequestSelectId, open])

  const shortVersion = formatShortVersionLabel(active.version, active.versionNum)
  const identityInner = (
    <>
      <FileTypeBadge type={active.type} />
      <strong className="min-w-0 truncate text-[13.5px] font-semibold tracking-[-0.01em] text-[var(--office-fg)]">
        {active.title}
      </strong>
      {shortVersion && (
        <span className="shrink-0 font-mono text-[11.5px] font-medium text-[var(--office-fg-muted)] tabular-nums">
          {shortVersion}
        </span>
      )}
      {shouldShowDeliverableOwner(active.version, active.ownerName) && (
        <span className="hidden shrink-0 items-center gap-1 text-xs text-[var(--office-fg-secondary)] @[600px]/office-stage:inline-flex">
          <span className="opacity-50">·</span>
          <span className="max-w-[88px] truncate">{active.ownerName}</span>
        </span>
      )}
    </>
  )

  const tooltip = [active.title, active.version, active.ownerName].filter(Boolean).join(" · ")

  const renderList = () => (
    <div className="flex flex-col">
      <div className="flex items-center justify-between gap-2 px-2.5 pt-1 pb-2 text-[11px] text-[var(--office-fg-muted)]">
        <span className="tabular-nums">
          共 {items.length} 份文件{unreadCount > 0 ? ` · ${unreadCount} 份未读` : ""}
        </span>
        {unreadCount > 0 && onViewLatestNew && (
          <button
            type="button"
            onClick={() => {
              onOpenChange(false)
              onViewLatestNew()
            }}
            className="font-semibold text-[var(--office-vermilion)] hover:underline"
          >
            看最新
          </button>
        )}
      </div>

      {items.length >= 8 && (
        <div className="px-2 pb-2">
          <div className="flex h-8 items-center gap-1.5 rounded-[10px] bg-[var(--office-muted)] px-2.5 max-sm:min-h-[44px]">
            <SearchIcon className="size-3.5 shrink-0 text-[var(--office-fg-muted)]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="搜索文件名…"
              className="w-full bg-transparent text-xs text-[var(--office-fg)] outline-none placeholder:text-[var(--office-fg-muted)]"
            />
          </div>
        </div>
      )}

      <div
        role="listbox"
        aria-label="共享文件列表"
        className="office-thin-scroll flex max-h-[min(320px,calc(100cqb-140px))] flex-col gap-0.5 overflow-y-auto px-1"
      >
        {filteredItems.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-6 text-center text-xs text-[var(--office-fg-muted)]">
            <span>未找到匹配文件</span>
            <button type="button" onClick={() => setSearchQuery("")} className="font-medium text-[var(--office-vermilion)] hover:underline">
              清空过滤
            </button>
          </div>
        ) : (
          filteredItems.map((it, idx) => {
            const selected = it.id === active.id
            const unread = Boolean(unreadIds?.has(it.id))
            const meta = [
              it.version,
              shouldShowDeliverableOwner(it.version, it.ownerName) ? it.ownerName : "",
              it.projectTags?.[0] ? `#${it.projectTags[0]}` : "",
            ]
              .filter(Boolean)
              .join(" · ")
            return (
              <button
                key={it.id}
                type="button"
                role="option"
                aria-selected={selected}
                onMouseEnter={() => setHighlightIdx(idx)}
                onClick={() => {
                  onOpenChange(false)
                  onRequestSelectId(it.id)
                }}
                className={cn(
                  "flex min-h-[52px] w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors",
                  selected ? "bg-[var(--office-vermilion-tint)]" : idx === highlightIdx ? "bg-[var(--office-muted)]" : "hover:bg-[var(--office-muted)]"
                )}
              >
                <div className="relative flex shrink-0 items-center">
                  <FileTypeBadge type={it.type} />
                  {unread && !selected && (
                    <span aria-hidden="true" className="absolute -top-0.5 -right-0.5 size-1.5 rounded-full bg-[var(--office-vermilion)] ring-2 ring-[var(--office-card)]" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div title={it.title} className={cn("line-clamp-2 text-xs leading-[1.35] text-[var(--office-fg)]", selected ? "font-semibold" : "font-medium")}>
                    {it.title}
                  </div>
                  <div className="mt-0.5 truncate font-mono text-[10.5px] text-[var(--office-fg-muted)] tabular-nums">{meta}</div>
                </div>
                {selected && <CheckIcon className="size-3.5 shrink-0 text-[var(--office-vermilion)]" />}
              </button>
            )
          })
        )}
      </div>

      {onUploadFile && (
        <div className="mt-1 border-t border-[var(--office-hairline)] px-1 pt-1.5">
          <button
            type="button"
            onClick={() => {
              onOpenChange(false)
              onUploadFile()
            }}
            className="flex h-8 w-full items-center gap-2 rounded-lg px-2.5 text-xs font-medium text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] max-sm:min-h-[44px]"
          >
            <FileUpIcon className="size-3.5" />
            <span>上传本地文件预览</span>
          </button>
        </div>
      )}
    </div>
  )

  return (
    <div ref={rootRef} className="relative flex min-w-0 flex-1 items-center gap-1">
      {isMulti ? (
        <button
          type="button"
          aria-haspopup="listbox"
          aria-expanded={open}
          title={tooltip}
          onClick={() => onOpenChange(!open)}
          className={cn(
            "inline-flex h-8 max-w-full min-w-0 items-center gap-1.5 overflow-hidden rounded-[10px] px-1.5 text-left transition-colors hover:bg-[var(--office-muted)] max-sm:min-h-[44px]",
            open && "bg-[var(--office-muted)]",
            focusRingCls
          )}
        >
          {identityInner}
          <span className="ml-0.5 inline-flex shrink-0 items-center gap-0.5 font-mono text-[11.5px] font-medium text-[var(--office-fg-muted)] tabular-nums">
            <span>{activeIdx + 1}/{items.length}</span>
            {unreadCount > 0 && <span aria-label={`${unreadCount} 份未读`} className="ml-0.5 size-1.5 rounded-full bg-[var(--office-vermilion)]" />}
            <ChevronDownIcon className={cn("size-3 opacity-75 transition-transform", open && "rotate-180")} />
          </span>
        </button>
      ) : (
        <div title={tooltip} className="inline-flex max-w-full min-w-0 items-center gap-1.5 overflow-hidden pl-0.5">
          {identityInner}
        </div>
      )}

      {isMulti && (
        <div className="hidden shrink-0 items-center @[520px]/office-stage:inline-flex">
          <button
            type="button"
            aria-label="上一份文件"
            disabled={activeIdx <= 0}
            onClick={() => items[activeIdx - 1] && onRequestSelectId(items[activeIdx - 1]!.id)}
            className={cn("inline-flex size-6 items-center justify-center rounded-md text-[var(--office-fg-muted)] hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] disabled:opacity-30", focusRingCls)}
          >
            <ChevronLeftIcon className="size-3.5" />
          </button>
          <button
            type="button"
            aria-label="下一份文件"
            disabled={activeIdx >= items.length - 1}
            onClick={() => items[activeIdx + 1] && onRequestSelectId(items[activeIdx + 1]!.id)}
            className={cn("inline-flex size-6 items-center justify-center rounded-md text-[var(--office-fg-muted)] hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] disabled:opacity-30", focusRingCls)}
          >
            <ChevronRightIcon className="size-3.5" />
          </button>
        </div>
      )}

      {open && !isMobile && (
        <div onClick={(e) => e.stopPropagation()} className="office-card-surface absolute top-[calc(100%+6px)] left-0 z-50 w-[min(340px,calc(100cqi-16px))] rounded-2xl p-1.5 shadow-[var(--office-shadow-lift)]">
          {renderList()}
        </div>
      )}

      <Sheet open={open && isMobile} onOpenChange={onOpenChange}>
        <SheetContent side="bottom" className="rounded-t-[var(--radius-2xl)] bg-[var(--office-card)] px-3 pt-2 pb-6 text-[var(--office-fg)]">
          <div className="mx-auto mb-2 h-1 w-9 rounded-full bg-[var(--office-hairline-strong)]" />
          <SheetHeader className="sr-only">
            <SheetTitle>切换文件</SheetTitle>
            <SheetDescription>选择要预览的文件</SheetDescription>
          </SheetHeader>
          {renderList()}
        </SheetContent>
      </Sheet>
    </div>
  )
}
