import * as React from "react"
import { CheckIcon, ChevronDownIcon } from "lucide-react"
import { cn } from "@/lib/utils"

interface OfficePreviewExcelBarProps {
  activeCellRef: string
  activeCellText: string
  sheetNames: string[]
  activeSheet: string
  onSelectSheet: (sheet: string) => void
}

const focusRingCls =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--office-vermilion)]/55 focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--office-card)]"

/**
 * 复用 L2 槽位的 Excel 公式条与多 Sheet 切换栏（<=3 平铺，>3 下拉，零横向滚动条）。
 */
export function OfficePreviewExcelBar({
  activeCellRef,
  activeCellText,
  sheetNames,
  activeSheet,
  onSelectSheet,
}: OfficePreviewExcelBarProps) {
  const [menuOpen, setMenuOpen] = React.useState(false)
  const menuRef = React.useRef<HTMLDivElement | null>(null)

  React.useEffect(() => {
    if (!menuOpen) return
    const onDocDown = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false)
    }
    document.addEventListener("mousedown", onDocDown)
    document.addEventListener("keydown", onKeyDown)
    return () => {
      document.removeEventListener("mousedown", onDocDown)
      document.removeEventListener("keydown", onKeyDown)
    }
  }, [menuOpen])

  const compactSheets = sheetNames.length > 3

  return (
    <div className="flex h-10 shrink-0 flex-nowrap items-center justify-between gap-2 border-b border-[var(--office-hairline)] bg-[var(--office-card)] px-3 text-xs max-sm:h-[52px]">
      <div title={activeCellText} className="flex min-w-0 flex-1 items-center gap-1.5">
        <span className="inline-flex h-6 shrink-0 items-center rounded-md bg-[var(--office-muted)] px-1.5 font-mono text-[11.5px] font-semibold text-[var(--office-fg)] tabular-nums">
          {activeCellRef}
        </span>
        <span className="truncate font-mono text-[11.5px] text-[var(--office-fg-secondary)]">
          {activeCellText}
        </span>
      </div>

      {sheetNames.length > 1 && (
        <div ref={menuRef} className="relative flex shrink-0 items-center gap-1">
          {compactSheets ? (
            <>
              <button
                type="button"
                aria-haspopup="listbox"
                aria-expanded={menuOpen}
                onClick={() => setMenuOpen((v) => !v)}
                className={cn(
                  "inline-flex h-7 max-w-[140px] items-center gap-1 rounded-[10px] bg-[var(--office-muted)] px-2 text-[11.5px] font-medium text-[var(--office-fg)] hover:bg-[var(--office-hover)] max-sm:min-h-[44px]",
                  focusRingCls
                )}
              >
                <span className="truncate">{activeSheet || sheetNames[0]}</span>
                <ChevronDownIcon className="size-3 shrink-0 opacity-75" />
              </button>
              {menuOpen && (
                <div
                  role="listbox"
                  aria-label="切换工作表"
                  className="office-card-surface office-thin-scroll absolute top-[calc(100%+6px)] right-0 z-40 max-h-[240px] w-[196px] overflow-y-auto rounded-xl p-1 shadow-[var(--office-shadow-lift)]"
                >
                  {sheetNames.map((name) => (
                    <button
                      key={name}
                      type="button"
                      role="option"
                      aria-selected={name === activeSheet}
                      onClick={() => {
                        setMenuOpen(false)
                        onSelectSheet(name)
                      }}
                      className={cn(
                        "flex h-8 w-full items-center justify-between gap-2 rounded-lg px-2.5 text-left text-xs",
                        name === activeSheet
                          ? "bg-[var(--office-vermilion-tint)] font-semibold text-[var(--office-vermilion-solid)] dark:text-[var(--office-badge-slides-ink)]"
                          : "text-[var(--office-fg)] hover:bg-[var(--office-muted)]"
                      )}
                    >
                      <span className="truncate">{name}</span>
                      {name === activeSheet && <CheckIcon className="size-3.5 shrink-0" />}
                    </button>
                  ))}
                </div>
              )}
            </>
          ) : (
            sheetNames.map((name) => (
              <button
                key={name}
                type="button"
                onClick={() => onSelectSheet(name)}
                className={cn(
                  "h-7 rounded-md px-2 text-[11.5px] font-medium whitespace-nowrap transition-colors max-sm:min-h-[44px]",
                  name === activeSheet
                    ? "bg-[var(--office-secondary)] font-semibold text-[var(--office-fg)]"
                    : "text-[var(--office-fg-muted)] hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)]",
                  focusRingCls
                )}
              >
                {name}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  )
}
