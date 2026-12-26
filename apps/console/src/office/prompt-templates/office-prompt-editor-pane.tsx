import * as React from "react"
import { RotateCcwIcon } from "lucide-react"
import {
  buildPromptParts,
  type OfficePromptCategory,
  type OfficePromptTemplate,
} from "@/office/prompt-templates/office-prompt-catalog"
import { cn } from "@/lib/utils"

function outputBadgeCls(category: OfficePromptCategory): string {
  if (category === "ppt") return "bg-[var(--office-badge-slides-bg)] text-[var(--office-badge-slides-ink)]"
  if (category === "excel") return "bg-[var(--office-badge-finance-bg)] text-[var(--office-badge-finance-ink)]"
  if (category === "word") return "bg-[var(--office-badge-legal-bg)] text-[var(--office-badge-legal-ink)]"
  if (category === "visual") return "bg-[var(--office-badge-visual-bg)] text-[var(--office-badge-visual-ink)]"
  return "bg-[var(--office-badge-briefing-bg)] text-[var(--office-badge-briefing-ink)]"
}

interface OfficePromptEditorPaneProps {
  template: OfficePromptTemplate
  values: Record<string, string>
  dirty: boolean
  compact?: boolean
  onChangeValue: (key: string, val: string) => void
  onReset: () => void
  onSubmitShortcut?: () => void
}

/**
 * 提示词配方编辑与实时安全高亮预览体（桌面右栏与移动端 Step 2 共用）：
 * 仅用 React JSX 分段渲染高亮与可点击占位符，严禁原生 HTML 字符串注入。
 */
export function OfficePromptEditorPane({
  template,
  values,
  dirty,
  compact = false,
  onChangeValue,
  onReset,
  onSubmitShortcut,
}: OfficePromptEditorPaneProps) {
  const inputRefs = React.useRef<Map<string, HTMLInputElement>>(new Map())
  const [flashKey, setFlashKey] = React.useState("")
  const flashTimerRef = React.useRef<number | null>(null)

  React.useEffect(() => {
    return () => {
      if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current)
    }
  }, [])

  const focusField = (key: string) => {
    const el = inputRefs.current.get(key)
    if (!el) return
    el.focus()
    el.scrollIntoView({ block: "nearest", behavior: "smooth" })
    setFlashKey(key)
    if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current)
    flashTimerRef.current = window.setTimeout(() => setFlashKey(""), 900)
  }

  const textVars = template.variables.filter((v) => !v.presets?.length)
  const presetVars = template.variables.filter((v) => v.presets && v.presets.length > 0)
  const parts = React.useMemo(() => buildPromptParts(template, values), [template, values])

  return (
    <div className={cn("flex min-h-0 flex-1 flex-col", compact && "overflow-y-auto")}>
      {/* 配方头部（移动端标题已在 Sheet 顶栏，隐藏重复主标题） */}
      {!compact && (
        <div className="shrink-0 px-5 pt-4 pb-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <h3 className="truncate text-[16px] font-semibold tracking-[-0.015em] text-[var(--office-fg)]">
                {template.title}
              </h3>
              <span className={cn("inline-flex h-[22px] shrink-0 items-center rounded-full px-2 text-[11px] font-medium", outputBadgeCls(template.category))}>
                {template.outputBadge}
              </span>
            </div>
            {dirty && (
              <button
                type="button"
                onClick={onReset}
                className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg px-2 text-xs font-medium text-[var(--office-fg-muted)] hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)]"
              >
                <RotateCcwIcon className="size-3" />
                <span>重置</span>
              </button>
            )}
          </div>
          <p className="mt-0.5 text-[12.5px] text-[var(--office-fg-muted)]">{template.summary}</p>
        </div>
      )}

      {/* 轻量参数区（2~4 项，选填不强制） */}
      <div className={cn("flex shrink-0 flex-col gap-2.5 border-b border-[var(--office-hairline)]", compact ? "px-4 py-3" : "px-5 pb-3.5")}>
        {textVars.length > 0 && (
          <div className={cn("grid gap-x-3 gap-y-2.5", compact ? "grid-cols-1" : "grid-cols-2")}>
            {textVars.map((v) => (
              <label key={v.key} className="flex min-w-0 flex-col gap-1">
                <span className="text-[11.5px] font-medium text-[var(--office-fg-secondary)]">{v.label}</span>
                <input
                  ref={(el) => {
                    if (el) inputRefs.current.set(v.key, el)
                    else inputRefs.current.delete(v.key)
                  }}
                  type="text"
                  value={values[v.key] ?? ""}
                  onChange={(e) => onChangeValue(v.key, e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && onSubmitShortcut) {
                      e.preventDefault()
                      onSubmitShortcut()
                    }
                  }}
                  placeholder={v.placeholder}
                  className={cn(
                    "w-full rounded-[10px] bg-[var(--office-muted)] px-2.5 text-[var(--office-fg)] outline-none placeholder:text-[var(--office-fg-muted)]/75 focus:ring-[1.5px] focus:ring-[var(--office-vermilion)]",
                    compact ? "h-11 text-[14px]" : "h-8 text-[12.5px]",
                    flashKey === v.key && "ring-[1.5px] ring-[var(--office-vermilion)]"
                  )}
                />
              </label>
            ))}
          </div>
        )}

        {presetVars.length > 0 && (
          <div className="flex flex-col gap-2">
            {presetVars.map((v) => {
              const current = values[v.key] || v.presets![0]!
              return (
                <div key={v.key} className={cn("flex items-center gap-2", compact ? "flex-wrap" : "flex-nowrap")}>
                  <span className="w-[56px] shrink-0 text-[11.5px] font-medium text-[var(--office-fg-secondary)]">
                    {v.label}
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {v.presets!.map((opt) => {
                      const active = current === opt
                      return (
                        <button
                          key={opt}
                          type="button"
                          aria-pressed={active}
                          onClick={() => onChangeValue(v.key, opt)}
                          className={cn(
                            "inline-flex items-center rounded-full px-2.5 text-xs transition-colors",
                            compact ? "min-h-[44px] px-3.5" : "h-[26px]",
                            active
                              ? "bg-[var(--office-vermilion-soft)] font-semibold text-[var(--office-vermilion-solid)] dark:text-[var(--office-badge-slides-ink)]"
                              : "bg-[var(--office-muted)] font-medium text-[var(--office-fg-secondary)] hover:bg-[var(--office-hover)] hover:text-[var(--office-fg)]"
                          )}
                        >
                          {opt}
                        </button>
                      )
                    })}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* 实时高亮指令预览区 */}
      <div className={cn("bg-[var(--office-bg)]", compact ? "px-4 py-3 pb-5" : "office-thin-scroll min-h-0 flex-1 overflow-y-auto px-5 py-3.5")}>
        <div className="mb-1.5 flex items-center justify-between text-[11.5px] text-[var(--office-fg-muted)]">
          <span>指令预览</span>
          {compact && (
            <span className={cn("inline-flex h-5 items-center rounded-full px-2 text-[10.5px] font-medium", outputBadgeCls(template.category))}>
              {template.outputBadge}
            </span>
          )}
        </div>
        <div className="rounded-[10px] bg-[var(--office-card)] p-4 text-[13px] leading-[1.75] whitespace-pre-wrap text-[var(--office-fg)]">
          {parts.map((seg, i) => {
            if (seg.kind === "filled") {
              return (
                <span
                  key={i}
                  className="mx-[1px] rounded-md bg-[var(--office-vermilion-soft)] px-1 py-[1px] font-semibold text-[var(--office-vermilion-solid)] dark:text-[var(--office-badge-slides-ink)]"
                >
                  {seg.text}
                </span>
              )
            }
            if (seg.kind === "placeholder" && seg.varKey) {
              return (
                <button
                  key={i}
                  type="button"
                  onClick={() => focusField(seg.varKey!)}
                  className="mx-[1px] inline rounded-md border-b border-dashed border-[var(--office-fg-muted)]/50 bg-[var(--office-muted)] px-1 py-[1px] text-left text-[var(--office-fg-secondary)] transition-colors hover:bg-[var(--office-hover)] hover:text-[var(--office-fg)]"
                >
                  {seg.text}
                </button>
              )
            }
            return <React.Fragment key={i}>{seg.text}</React.Fragment>
          })}
        </div>
      </div>
    </div>
  )
}
