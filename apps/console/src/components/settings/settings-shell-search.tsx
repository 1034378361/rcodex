import * as React from "react"
import { ArrowUpRightIcon, SearchIcon, XIcon } from "lucide-react"
import { Keycap } from "@/components/ui/motion/keycap"
import { cn } from "@/lib/utils"
import {
  SETTINGS_SEARCH_SUGGESTIONS,
  type SettingsSearchItem,
  type SettingsShellVariant,
} from "@/components/settings/settings-registry"

export interface SettingsShellSearchBoxProps {
  variant: SettingsShellVariant
  inputRef: React.RefObject<HTMLInputElement | null>
  containerRef: React.RefObject<HTMLDivElement | null>
  query: string
  searchOpen: boolean
  highlightedIdx: number
  searchResults: SettingsSearchItem[]
  mobile?: boolean
  onQueryChange: (value: string) => void
  onFocus: () => void
  onClear: () => void
  onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => void
  onPickItem: (item: SettingsSearchItem) => void
  onHoverIndex: (idx: number) => void
  onPickSuggestion: (word: string) => void
  onClose: () => void
}

/**
 * 设置中心统一搜索框 + 结果浮层（桌面左栏与移动端目录页共享）。
 */
export function SettingsShellSearchBox({
  variant,
  inputRef,
  containerRef,
  query,
  searchOpen,
  highlightedIdx,
  searchResults,
  mobile = false,
  onQueryChange,
  onFocus,
  onClear,
  onKeyDown,
  onPickItem,
  onHoverIndex,
  onPickSuggestion,
  onClose,
}: SettingsShellSearchBoxProps) {
  const isOffice = variant === "office"

  return (
    <div ref={containerRef} className="relative">
      <div
        className={cn(
          "flex w-full items-center gap-2 rounded-[10px] transition-colors focus-within:ring-2 focus-within:ring-ring",
          mobile ? "min-h-[44px] px-3" : "h-9 px-2.5",
          isOffice
            ? "bg-[var(--office-muted)] focus-within:bg-[var(--office-card)]"
            : "bg-muted/85 focus-within:bg-card"
        )}
      >
        <SearchIcon
          className={cn(
            "shrink-0",
            mobile ? "size-4" : "size-3.5",
            isOffice ? "text-[var(--office-fg-muted)]" : "text-muted-foreground"
          )}
        />
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded={searchOpen && Boolean(query.trim())}
          aria-label="搜索设置"
          value={query}
          onFocus={onFocus}
          onChange={(e) => onQueryChange(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder="搜索设置…"
          className={cn(
            "min-w-0 flex-1 bg-transparent outline-none",
            mobile ? "text-[13px]" : "text-xs",
            isOffice
              ? "text-[var(--office-fg)] placeholder:text-[var(--office-fg-secondary)]"
              : "text-foreground placeholder:text-muted-foreground"
          )}
        />
        {query ? (
          <button
            type="button"
            aria-label="清空搜索"
            onClick={onClear}
            className={cn(
              "inline-flex shrink-0 items-center justify-center rounded-full",
              mobile ? "size-8" : "size-5",
              isOffice
                ? "text-[var(--office-fg-secondary)] hover:bg-[var(--office-hover)]"
                : "text-muted-foreground hover:bg-accent"
            )}
          >
            <XIcon className={mobile ? "size-3.5" : "size-3"} />
          </button>
        ) : (
          !mobile && (
            <Keycap
              listenKey="/"
              className={cn(
                "size-5 text-[10.5px]",
                isOffice
                  ? "bg-[var(--office-card)] text-[var(--office-fg-muted)]"
                  : "text-muted-foreground"
              )}
            >
              /
            </Keycap>
          )
        )}
      </div>

      {searchOpen && query.trim() && (
        <div
          role="listbox"
          aria-label="设置搜索结果"
          className={cn(
            "absolute top-full right-0 left-0 z-40 mt-1.5 max-h-[360px] overflow-y-auto rounded-[var(--radius-xl)] bg-[var(--surface-l4)] p-1.5 shadow-[var(--rc-elev-l4)]",
            isOffice
              ? "text-[var(--office-fg)]"
              : "text-foreground"
          )}
        >
          {searchResults.length === 0 ? (
            <div className="flex flex-col items-center gap-3 px-3 py-5 text-center">
              <p
                className={cn(
                  "text-xs",
                  isOffice ? "text-[var(--office-fg-secondary)]" : "text-muted-foreground"
                )}
              >
                未找到「{query.trim()}」相关设置
              </p>
              <div className="flex flex-wrap items-center justify-center gap-1.5">
                {SETTINGS_SEARCH_SUGGESTIONS.map((word) => (
                  <button
                    key={word}
                    type="button"
                    onClick={() => onPickSuggestion(word)}
                    className={cn(
                      "rounded-full px-3 py-1.5 text-xs font-medium transition-colors max-sm:min-h-[44px]",
                      isOffice
                        ? "bg-[var(--office-muted)] text-[var(--office-fg)] hover:bg-[var(--office-hover)]"
                        : "bg-muted text-foreground hover:bg-accent"
                    )}
                  >
                    {word}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={onClose}
                className={cn(
                  "text-xs font-medium underline underline-offset-2",
                  isOffice
                    ? "text-[var(--office-fg-secondary)] hover:text-[var(--office-fg)]"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                清空搜索
              </button>
            </div>
          ) : (
            <div className="flex flex-col gap-0.5">
              {searchResults.map((item, idx) => {
                const active = idx === highlightedIdx
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={active}
                    onMouseEnter={() => onHoverIndex(idx)}
                    onClick={() => onPickItem(item)}
                    className={cn(
                      "flex min-h-[42px] w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition-colors max-sm:min-h-[44px]",
                      active
                        ? isOffice
                          ? "bg-[var(--office-muted)] text-[var(--office-fg)]"
                          : "bg-accent text-foreground"
                        : isOffice
                          ? "text-[var(--office-fg)] hover:bg-[var(--office-muted)]"
                          : "text-foreground hover:bg-accent/70"
                    )}
                  >
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-[13px] font-medium">{item.title}</span>
                      <span
                        className={cn(
                          "truncate text-[11px]",
                          isOffice
                            ? "text-[var(--office-fg-muted)]"
                            : "text-muted-foreground"
                        )}
                      >
                        {item.pathLabel}
                      </span>
                    </span>
                    {item.externalView && (
                      <span
                        className={cn(
                          "inline-flex shrink-0 items-center gap-0.5 text-[11px] font-medium",
                          isOffice
                            ? "text-[var(--office-fg-secondary)]"
                            : "text-muted-foreground"
                        )}
                      >
                        <span>前往主页面</span>
                        <ArrowUpRightIcon className="size-3.5" />
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
