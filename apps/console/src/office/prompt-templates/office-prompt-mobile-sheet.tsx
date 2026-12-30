import * as React from "react"
import { ArrowLeftIcon, CheckIcon, ChevronRightIcon, CopyIcon, RotateCcwIcon, SearchIcon, XIcon } from "lucide-react"
import {
  OFFICE_PROMPT_CATEGORIES,
  OFFICE_PROMPT_CATALOG,
  type OfficePromptCategory,
  type OfficePromptTemplate,
} from "@/office/prompt-templates/office-prompt-catalog"
import { PromptCategoryBadge } from "@/office/prompt-templates/office-home-prompt-row"
import { OfficePromptEditorPane } from "@/office/prompt-templates/office-prompt-editor-pane"
import { cn } from "@/lib/utils"

interface OfficePromptMobileSheetProps {
  filtered: OfficePromptTemplate[]
  category: "all" | OfficePromptCategory
  onCategoryChange: (cat: "all" | OfficePromptCategory) => void
  query: string
  onQueryChange: (q: string) => void
  onResetFilters: () => void
  activeTemplate: OfficePromptTemplate | null
  onSelectTemplate: (tpl: OfficePromptTemplate) => void
  openDirectPreview: boolean
  values: Record<string, string>
  dirty: boolean
  onChangeValue: (key: string, val: string) => void
  onResetValues: () => void
  copied: boolean
  onCopy: () => void
  guardOpen: boolean
  onCancelGuard: () => void
  onRequestInsert: () => void
  onConfirmInsert: (mode: "replace" | "append") => void
  onClose: () => void
}

/**
 * 移动端（<960px / 375px）贴底两步钻取 Sheet：
 * 严格单顶栏 + 单底栏 + 全热区 >=44px，零毛玻璃，底栏支持草稿保护原地变形。
 */
export function OfficePromptMobileSheet({
  filtered,
  category,
  onCategoryChange,
  query,
  onQueryChange,
  onResetFilters,
  activeTemplate,
  onSelectTemplate,
  openDirectPreview,
  values,
  dirty,
  onChangeValue,
  onResetValues,
  copied,
  onCopy,
  guardOpen,
  onCancelGuard,
  onRequestInsert,
  onConfirmInsert,
  onClose,
}: OfficePromptMobileSheetProps) {
  const [step, setStep] = React.useState<"list" | "edit">(
    openDirectPreview && activeTemplate ? "edit" : "list"
  )

  const showEdit = step === "edit" && Boolean(activeTemplate)

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="制作提示词库"
      className="fixed inset-x-0 bottom-0 z-[71] flex max-h-[90vh] flex-col overflow-hidden rounded-t-[var(--radius-2xl)] bg-[var(--office-card)] text-[var(--office-fg)] shadow-[var(--office-shadow-lift)]"
    >
      <div className="mx-auto mt-2 mb-1 h-1 w-9 shrink-0 rounded-full bg-[var(--office-hairline-strong)]" />

      {!showEdit ? (
        <>
          <div className="flex h-12 shrink-0 items-center justify-between px-4">
            <h2 className="text-[15px] font-semibold">制作提示词库</h2>
            <button type="button" aria-label="关闭提示词库" onClick={onClose} className="inline-flex size-11 items-center justify-center rounded-full text-[var(--office-fg-muted)] hover:bg-[var(--office-muted)]">
              <XIcon className="size-4" />
            </button>
          </div>

          <div className="shrink-0 px-3 pb-2">
            <div className="flex h-11 items-center gap-2 rounded-[10px] bg-[var(--office-muted)] px-3">
              <SearchIcon className="size-4 shrink-0 text-[var(--office-fg-muted)]" />
              <input
                type="text"
                value={query}
                onChange={(e) => onQueryChange(e.target.value)}
                placeholder="搜索提示词或场景…"
                className="w-full bg-transparent text-[14px] text-[var(--office-fg)] outline-none placeholder:text-[var(--office-fg-muted)]"
              />
              {query && (
                <button type="button" aria-label="清空搜索" onClick={() => onQueryChange("")} className="inline-flex size-8 items-center justify-center rounded-full text-[var(--office-fg-muted)]">
                  <XIcon className="size-3.5" />
                </button>
              )}
            </div>
          </div>

          <div role="tablist" aria-label="提示词分类" className="office-no-scrollbar flex shrink-0 gap-1.5 overflow-x-auto border-b border-[var(--office-hairline)] px-3 pb-2.5">
            <button
              type="button"
              role="tab"
              aria-selected={category === "all"}
              onClick={() => onCategoryChange("all")}
              className={cn(
                "inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-full px-3.5 text-xs whitespace-nowrap transition-colors",
                category === "all" ? "bg-[var(--office-primary)] font-semibold text-[var(--office-primary-fg)]" : "bg-[var(--office-muted)] font-medium text-[var(--office-fg-secondary)]"
              )}
            >
              <span>全部</span>
              <span className="font-mono text-[11px] opacity-75 tabular-nums">{OFFICE_PROMPT_CATALOG.length}</span>
            </button>
            {OFFICE_PROMPT_CATEGORIES.map((cat) => {
              const count = OFFICE_PROMPT_CATALOG.filter((t) => t.category === cat.id).length
              const active = category === cat.id
              return (
                <button
                  key={cat.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => onCategoryChange(cat.id)}
                  className={cn(
                    "inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-full px-3.5 text-xs whitespace-nowrap transition-colors",
                    active ? "bg-[var(--office-primary)] font-semibold text-[var(--office-primary-fg)]" : "bg-[var(--office-muted)] font-medium text-[var(--office-fg-secondary)]"
                  )}
                >
                  <span>{cat.shortLabel}</span>
                  <span className="font-mono text-[11px] opacity-75 tabular-nums">{count}</span>
                </button>
              )
            })}
          </div>

          <div className="office-thin-scroll flex-1 overflow-y-auto px-3 py-2 pb-[calc(16px+env(safe-area-inset-bottom))]">
            {filtered.length === 0 ? (
              <div className="flex flex-col items-center gap-3 py-12 text-center text-xs text-[var(--office-fg-muted)]">
                <span>未找到匹配的提示词</span>
                <button type="button" onClick={onResetFilters} className="min-h-[44px] rounded-full bg-[var(--office-secondary)] px-5 font-medium text-[var(--office-fg)]">
                  清空筛选
                </button>
              </div>
            ) : (
              <div className="flex flex-col gap-1">
                {filtered.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => {
                      onSelectTemplate(tpl)
                      setStep("edit")
                    }}
                    className="flex min-h-[68px] w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left hover:bg-[var(--office-muted)]"
                  >
                    <PromptCategoryBadge category={tpl.category} size="lg" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13.5px] font-semibold text-[var(--office-fg)]">{tpl.title}</div>
                      <div className="mt-0.5 truncate text-[11.5px] text-[var(--office-fg-muted)]">{tpl.summary}</div>
                    </div>
                    <ChevronRightIcon className="size-4 shrink-0 text-[var(--office-fg-muted)]" />
                  </button>
                ))}
              </div>
            )}
          </div>
        </>
      ) : (
        <>
          {/* 单顶栏 52px */}
          <div className="flex h-[52px] shrink-0 items-center gap-1 border-b border-[var(--office-hairline)] px-2">
            <button
              type="button"
              aria-label="返回提示词列表"
              onClick={() => {
                onCancelGuard()
                setStep("list")
              }}
              className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)]"
            >
              <ArrowLeftIcon className="size-4" />
            </button>
            <PromptCategoryBadge category={activeTemplate!.category} size="md" />
            <strong className="min-w-0 flex-1 truncate px-1 text-[13.5px] font-semibold">{activeTemplate!.title}</strong>
            {dirty && (
              <button type="button" aria-label="重置参数" onClick={onResetValues} className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-[var(--office-fg-muted)] hover:bg-[var(--office-muted)]">
                <RotateCcwIcon className="size-4" />
              </button>
            )}
            <button type="button" aria-label="关闭提示词库" onClick={onClose} className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-[var(--office-fg-muted)] hover:bg-[var(--office-muted)]">
              <XIcon className="size-4" />
            </button>
          </div>

          <OfficePromptEditorPane
            template={activeTemplate!}
            values={values}
            dirty={dirty}
            compact
            onChangeValue={onChangeValue}
            onReset={onResetValues}
          />

          {/* 单底栏 56px + 安全区，支持草稿保护原地变形 */}
          <div
            className={cn(
              "flex shrink-0 items-center gap-2 border-t border-[var(--office-hairline)] px-3 pt-2 pb-[calc(10px+env(safe-area-inset-bottom))] transition-colors duration-150 motion-reduce:transition-none",
              guardOpen ? "bg-[var(--office-vermilion-tint)]" : "bg-[var(--office-card)]"
            )}
          >
            {guardOpen ? (
              <>
                <button type="button" onClick={onCancelGuard} className="inline-flex h-11 shrink-0 items-center justify-center rounded-full px-3 text-xs font-medium text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)]">
                  取消
                </button>
                <button type="button" onClick={() => onConfirmInsert("replace")} className="inline-flex h-11 flex-1 items-center justify-center rounded-full bg-[var(--office-secondary)] text-xs font-medium text-[var(--office-fg)]">
                  替换
                </button>
                <button type="button" onClick={() => onConfirmInsert("append")} className="inline-flex h-11 flex-[1.3] items-center justify-center rounded-full bg-[var(--office-primary)] text-xs font-semibold text-[var(--office-primary-fg)]">
                  追加到末尾
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={onCopy}
                  className="inline-flex h-11 basis-[34%] items-center justify-center gap-1.5 rounded-full bg-[var(--office-muted)] text-xs font-medium text-[var(--office-fg)]"
                >
                  {copied ? <CheckIcon className="size-3.5 text-[var(--office-vermilion)]" /> : <CopyIcon className="size-3.5" />}
                  <span>{copied ? "已复制" : "复制"}</span>
                </button>
                <button
                  type="button"
                  onClick={onRequestInsert}
                  className="inline-flex h-11 flex-1 items-center justify-center rounded-full bg-[var(--office-primary)] text-xs font-semibold text-[var(--office-primary-fg)]"
                >
                  填入输入框
                </button>
              </>
            )}
          </div>
        </>
      )}
    </div>
  )
}
