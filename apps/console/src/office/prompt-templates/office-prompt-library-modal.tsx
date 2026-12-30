import * as React from "react"
import { createPortal } from "react-dom"
import { ArrowRightIcon, CheckIcon, CopyIcon, SearchIcon, XIcon } from "lucide-react"
import { toast } from "@/components/ui/toast"
import {
  filterPromptCatalog,
  getPromptDefaultValues,
  OFFICE_PROMPT_CATEGORIES,
  OFFICE_PROMPT_CATALOG,
  type OfficePromptCategory,
  type OfficePromptTemplate,
} from "@/office/prompt-templates/office-prompt-catalog"
import { buildPromptText, copyTextWithFallback } from "@/office/prompt-templates/office-prompt-helpers"
import { PromptCategoryBadge } from "@/office/prompt-templates/office-home-prompt-row"
import { OfficePromptEditorPane } from "@/office/prompt-templates/office-prompt-editor-pane"
import { OfficePromptMobileSheet } from "@/office/prompt-templates/office-prompt-mobile-sheet"
import { cn } from "@/lib/utils"

interface OfficePromptLibraryModalProps {
  open: boolean
  initialTemplateId?: string
  hasExistingDraft: boolean
  onOpenChange: (open: boolean) => void
  onInsertPrompt: (text: string, mode: "replace" | "append", template: OfficePromptTemplate) => void
}

/**
 * 全局「制作提示词库」弹窗（纯前端零重资产）：
 * - 桌面 >=960px：主从双栏工作台（左 292px 清单 + 右参数填空/实时安全高亮预览）；
 * - 移动 <960px：两步钻取 Bottom Sheet；
 * - createPortal + 纯色半透明暗幕（严禁使用任何毛玻璃遮罩）。
 */
export function OfficePromptLibraryModal({
  open,
  initialTemplateId,
  hasExistingDraft,
  onOpenChange,
  onInsertPrompt,
}: OfficePromptLibraryModalProps) {
  const [category, setCategory] = React.useState<"all" | OfficePromptCategory>("all")
  const [query, setQuery] = React.useState("")
  const [selectedId, setSelectedId] = React.useState(OFFICE_PROMPT_CATALOG[0]!.id)
  const [draftValuesById, setDraftValuesById] = React.useState<Record<string, Record<string, string>>>({})
  const [guardOpen, setGuardOpen] = React.useState(false)
  const [copied, setCopied] = React.useState(false)
  const copyTimerRef = React.useRef<number | null>(null)
  const [isCompact, setIsCompact] = React.useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(max-width: 959px)").matches
      : false
  )

  React.useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return
    const mq = window.matchMedia("(max-width: 959px)")
    const sync = () => setIsCompact(mq.matches)
    sync()
    mq.addEventListener?.("change", sync)
    return () => mq.removeEventListener?.("change", sync)
  }, [])

  React.useEffect(() => {
    if (!open) return
    setCategory("all")
    setQuery("")
    setDraftValuesById({})
    setGuardOpen(false)
    setCopied(false)
    setSelectedId(
      initialTemplateId && OFFICE_PROMPT_CATALOG.some((t) => t.id === initialTemplateId)
        ? initialTemplateId
        : OFFICE_PROMPT_CATALOG[0]!.id
    )
  }, [initialTemplateId, open])

  React.useEffect(() => {
    return () => {
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current)
    }
  }, [])

  const filtered = React.useMemo(
    () => filterPromptCatalog(OFFICE_PROMPT_CATALOG, category, query),
    [category, query]
  )

  // 严格主从同步：切换分类/搜索后若旧选中项不在过滤列表内，立即落位新列表首项
  const activeTemplate = filtered.find((i) => i.id === selectedId) ?? filtered[0] ?? null

  const activeValues = React.useMemo(() => {
    if (!activeTemplate) return {}
    return draftValuesById[activeTemplate.id] ?? getPromptDefaultValues(activeTemplate)
  }, [activeTemplate, draftValuesById])

  const isDirty = React.useMemo(() => {
    if (!activeTemplate) return false
    const defaults = getPromptDefaultValues(activeTemplate)
    return activeTemplate.variables.some((v) => (activeValues[v.key] ?? "") !== (defaults[v.key] ?? ""))
  }, [activeTemplate, activeValues])

  const handleChangeValue = (key: string, val: string) => {
    if (!activeTemplate) return
    setDraftValuesById((prev) => ({
      ...prev,
      [activeTemplate.id]: {
        ...(prev[activeTemplate.id] ?? getPromptDefaultValues(activeTemplate)),
        [key]: val,
      },
    }))
  }

  const handleResetValues = () => {
    if (!activeTemplate) return
    setDraftValuesById((prev) => {
      const next = { ...prev }
      delete next[activeTemplate.id]
      return next
    })
  }

  const handleCopy = async () => {
    if (!activeTemplate) return
    const text = buildPromptText(activeTemplate, activeValues)
    const ok = await copyTextWithFallback(text)
    if (!ok) {
      toast.add({ title: "复制失败，请先填入输入框后手动复制", type: "warning" })
      return
    }
    setCopied(true)
    if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current)
    copyTimerRef.current = window.setTimeout(() => setCopied(false), 1500)
  }

  const doInsert = (mode: "replace" | "append") => {
    if (!activeTemplate) return
    const text = buildPromptText(activeTemplate, activeValues)
    setGuardOpen(false)
    onInsertPrompt(text, mode, activeTemplate)
    onOpenChange(false)
  }

  const handleRequestInsert = () => {
    if (!activeTemplate) return
    if (hasExistingDraft) {
      setGuardOpen(true)
      return
    }
    doInsert("replace")
  }

  // Esc 逐层退出（先退草稿保护条再关窗）+ 桌面非输入焦点 ↑/↓ 切配方
  React.useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault()
        if (guardOpen) setGuardOpen(false)
        else onOpenChange(false)
        return
      }
      if (isCompact || filtered.length === 0) return
      if (e.target instanceof HTMLElement && ["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName)) return
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault()
        setGuardOpen(false)
        const idx = Math.max(0, filtered.findIndex((i) => i.id === activeTemplate?.id))
        const nextIdx = e.key === "ArrowDown" ? Math.min(filtered.length - 1, idx + 1) : Math.max(0, idx - 1)
        if (filtered[nextIdx]) setSelectedId(filtered[nextIdx]!.id)
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [activeTemplate?.id, filtered, guardOpen, isCompact, onOpenChange, open])

  if (!open || typeof document === "undefined") return null

  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-center justify-center">
      {/* 纯色半透明暗幕（严禁毛玻璃） */}
      <div
        aria-hidden="true"
        onClick={() => onOpenChange(false)}
        className="fixed inset-0 bg-[var(--office-scrim)]"
      />

      {isCompact ? (
        <OfficePromptMobileSheet
          filtered={filtered}
          category={category}
          onCategoryChange={(c) => { setGuardOpen(false); setCategory(c) }}
          query={query}
          onQueryChange={(q) => { setGuardOpen(false); setQuery(q) }}
          onResetFilters={() => { setCategory("all"); setQuery("") }}
          activeTemplate={activeTemplate}
          onSelectTemplate={(tpl) => { setGuardOpen(false); setSelectedId(tpl.id) }}
          openDirectPreview={Boolean(initialTemplateId)}
          values={activeValues}
          dirty={isDirty}
          onChangeValue={handleChangeValue}
          onResetValues={handleResetValues}
          copied={copied}
          onCopy={() => void handleCopy()}
          guardOpen={guardOpen}
          onCancelGuard={() => setGuardOpen(false)}
          onRequestInsert={handleRequestInsert}
          onConfirmInsert={doInsert}
          onClose={() => onOpenChange(false)}
        />
      ) : (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="制作提示词库"
          className="relative z-[71] flex h-[min(700px,86vh)] w-[min(1040px,94vw)] flex-col overflow-hidden rounded-[var(--radius-2xl)] bg-[var(--office-card)] text-[var(--office-fg)] shadow-[var(--office-shadow-lift)]"
        >
          {/* 顶栏 56px */}
          <div className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-[var(--office-hairline)] px-4">
            <div className="flex min-w-0 items-center gap-3">
              <h2 className="shrink-0 text-[15px] font-semibold tracking-[-0.01em]">制作提示词库</h2>
              <div role="tablist" aria-label="提示词分类" className="inline-flex h-8 shrink-0 items-center rounded-[10px] bg-[var(--office-secondary)] p-[3px]">
                <button
                  type="button"
                  role="tab"
                  aria-selected={category === "all"}
                  onClick={() => { setGuardOpen(false); setCategory("all") }}
                  className={cn(
                    "inline-flex h-[26px] items-center gap-1 rounded-md px-2 text-xs whitespace-nowrap transition-colors",
                    category === "all" ? "bg-[var(--office-card)] font-semibold text-[var(--office-fg)] shadow-2xs" : "font-medium text-[var(--office-fg-secondary)] hover:text-[var(--office-fg)]"
                  )}
                >
                  <span>全部</span>
                  <span className="font-mono text-[11px] opacity-65 tabular-nums">{OFFICE_PROMPT_CATALOG.length}</span>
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
                      onClick={() => { setGuardOpen(false); setCategory(cat.id) }}
                      className={cn(
                        "inline-flex h-[26px] items-center gap-1 rounded-md px-2 text-xs whitespace-nowrap transition-colors",
                        active ? "bg-[var(--office-card)] font-semibold text-[var(--office-fg)] shadow-2xs" : "font-medium text-[var(--office-fg-secondary)] hover:text-[var(--office-fg)]"
                      )}
                    >
                      <span>{cat.shortLabel}</span>
                      <span className="font-mono text-[11px] opacity-65 tabular-nums">{count}</span>
                    </button>
                  )
                })}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <div className="flex h-8 w-[188px] items-center gap-1.5 rounded-[10px] bg-[var(--office-muted)] px-2.5">
                <SearchIcon className="size-3.5 shrink-0 text-[var(--office-fg-muted)]" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => { setGuardOpen(false); setQuery(e.target.value) }}
                  placeholder="搜索提示词…"
                  className="w-full bg-transparent text-xs text-[var(--office-fg)] outline-none placeholder:text-[var(--office-fg-muted)]"
                />
                {query && (
                  <button type="button" aria-label="清空搜索" onClick={() => setQuery("")} className="inline-flex size-5 items-center justify-center rounded-full text-[var(--office-fg-muted)] hover:bg-[var(--office-hover)]">
                    <XIcon className="size-3" />
                  </button>
                )}
              </div>
              <span aria-hidden="true" className="h-4 w-px bg-[var(--office-hairline-strong)]" />
              <button
                type="button"
                aria-label="关闭提示词库"
                onClick={() => onOpenChange(false)}
                className="inline-flex size-8 items-center justify-center rounded-lg text-[var(--office-fg-muted)] hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)]"
              >
                <XIcon className="size-4" />
              </button>
            </div>
          </div>

          <div className="flex min-h-0 flex-1 overflow-hidden">
            {/* 左栏 292px 清单 */}
            <div
              role="listbox"
              aria-label="制作提示词列表"
              className="office-thin-scroll flex w-[292px] shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-[var(--office-hairline)] bg-[var(--office-card-warm)] p-2"
            >
              {filtered.length === 0 ? (
                <div className="flex flex-1 flex-col items-center justify-center gap-2.5 px-4 text-center text-xs text-[var(--office-fg-muted)]">
                  <span>未找到匹配的提示词</span>
                  <button type="button" onClick={() => { setCategory("all"); setQuery("") }} className="rounded-full bg-[var(--office-secondary)] px-3.5 py-1.5 font-medium text-[var(--office-fg)] hover:bg-[var(--office-hover)]">
                    清空筛选
                  </button>
                </div>
              ) : (
                filtered.map((tpl) => {
                  const selected = tpl.id === activeTemplate?.id
                  return (
                    <button
                      key={tpl.id}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      onClick={() => { setGuardOpen(false); setSelectedId(tpl.id) }}
                      className={cn(
                        "relative flex flex-col gap-0.5 rounded-[10px] py-[9px] pr-2.5 pl-[13px] text-left transition-colors",
                        selected ? "bg-[var(--office-vermilion-tint)]" : "hover:bg-[var(--office-muted)]"
                      )}
                    >
                      {selected && (
                        <span aria-hidden="true" className="absolute top-2 bottom-2 left-0 w-[3px] rounded-r-full bg-[var(--office-vermilion)]" />
                      )}
                      <div className="flex items-center gap-2">
                        <PromptCategoryBadge category={tpl.category} size="md" />
                        <span className={cn("min-w-0 truncate text-[13px] text-[var(--office-fg)]", selected ? "font-semibold" : "font-medium")}>
                          {tpl.title}
                        </span>
                      </div>
                      <div className="truncate pl-[26px] text-[11.5px] text-[var(--office-fg-muted)]">{tpl.summary}</div>
                    </button>
                  )
                })
              )}
            </div>

            {/* 右栏：填空编辑 + 实时预览 + 底栏原地保护变形 */}
            <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-[var(--office-card)]">
              {activeTemplate ? (
                <>
                  <OfficePromptEditorPane
                    template={activeTemplate}
                    values={activeValues}
                    dirty={isDirty}
                    onChangeValue={handleChangeValue}
                    onReset={handleResetValues}
                    onSubmitShortcut={handleRequestInsert}
                  />
                  <div
                    className={cn(
                      "flex h-14 shrink-0 items-center justify-between gap-3 border-t border-[var(--office-hairline)] px-5 transition-colors duration-150 motion-reduce:transition-none",
                      guardOpen ? "bg-[var(--office-vermilion-tint)]" : "bg-[var(--office-card)]"
                    )}
                  >
                    {guardOpen ? (
                      <>
                        <span className="text-xs font-medium text-[var(--office-fg)]">输入框已有草稿</span>
                        <div className="flex items-center gap-2">
                          <button type="button" onClick={() => setGuardOpen(false)} className="inline-flex h-8 items-center rounded-full px-3 text-xs font-medium text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)]">
                            取消
                          </button>
                          <button type="button" onClick={() => doInsert("replace")} className="inline-flex h-8 items-center rounded-full bg-[var(--office-secondary)] px-3.5 text-xs font-medium text-[var(--office-fg)] hover:bg-[var(--office-hover)]">
                            替换原草稿
                          </button>
                          <button type="button" onClick={() => doInsert("append")} className="inline-flex h-8 items-center rounded-full bg-[var(--office-primary)] px-4 text-xs font-semibold text-[var(--office-primary-fg)] hover:opacity-90">
                            追加到末尾
                          </button>
                        </div>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleCopy()}
                          className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--office-muted)] px-3.5 text-xs font-medium text-[var(--office-fg)] transition-colors hover:bg-[var(--office-hover)]"
                        >
                          {copied ? <CheckIcon className="size-3.5 text-[var(--office-vermilion-text)]" /> : <CopyIcon className="size-3.5" />}
                          <span>{copied ? "已复制" : "复制指令"}</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleRequestInsert}
                          className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--office-primary)] px-4 text-xs font-semibold text-[var(--office-primary-fg)] transition-opacity hover:opacity-90"
                        >
                          <span>填入输入框</span>
                          <ArrowRightIcon className="size-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </>
              ) : (
                <div className="flex flex-1 items-center justify-center bg-[var(--office-bg)] text-xs text-[var(--office-fg-muted)]">
                  调整筛选条件以选择提示词配方
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>,
    document.body
  )
}
