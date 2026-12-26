import {
  ChevronRightIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  ImageIcon,
  PresentationIcon,
  SparklesIcon,
} from "lucide-react"
import {
  OFFICE_HOME_FEATURED_PROMPTS,
  OFFICE_PROMPT_CATALOG,
  type OfficePromptCategory,
} from "@/office/prompt-templates/office-prompt-catalog"
import { cn } from "@/lib/utils"

export function PromptCategoryBadge({
  category,
  size = "md",
}: {
  category: OfficePromptCategory
  size?: "sm" | "md" | "lg"
}) {
  const style =
    category === "ppt"
      ? "bg-[var(--office-badge-slides-bg)] text-[var(--office-badge-slides-ink)]"
      : category === "excel"
        ? "bg-[var(--office-badge-finance-bg)] text-[var(--office-badge-finance-ink)]"
        : category === "word"
          ? "bg-[var(--office-badge-legal-bg)] text-[var(--office-badge-legal-ink)]"
          : category === "visual"
            ? "bg-[var(--office-badge-visual-bg)] text-[var(--office-badge-visual-ink)]"
            : "bg-[var(--office-badge-briefing-bg)] text-[var(--office-badge-briefing-ink)]"
  const Icon =
    category === "ppt"
      ? PresentationIcon
      : category === "excel"
        ? FileSpreadsheetIcon
        : category === "word"
          ? FileTextIcon
          : category === "visual"
            ? ImageIcon
            : SparklesIcon
  const boxCls = size === "sm" ? "size-4 rounded-md" : size === "lg" ? "size-6 rounded-md" : "size-[18px] rounded-md"
  const iconCls = size === "sm" ? "size-2.5" : size === "lg" ? "size-3.5" : "size-3"
  return (
    <span aria-hidden="true" className={cn("inline-flex shrink-0 items-center justify-center", boxCls, style)}>
      <Icon className={iconCls} />
    </span>
  )
}

/** 首页输入台下方单行克制提示词入口（4 枚代表胶囊 + 提示词库 18 ›；窄屏单行横滑不挤出最近文件）。 */
export function OfficeHomePromptRow({
  onOpenLibrary,
  className,
}: {
  onOpenLibrary: (templateId?: string) => void
  className?: string
}) {
  return (
    <div
      className={cn(
        "mt-3 flex items-center justify-between gap-2 sm:flex-wrap max-sm:flex-nowrap max-sm:overflow-x-auto max-sm:pb-0.5 max-sm:[scrollbar-width:none]",
        className
      )}
    >
      <div className="flex items-center gap-1.5 sm:flex-wrap max-sm:shrink-0 max-sm:flex-nowrap">
        {OFFICE_HOME_FEATURED_PROMPTS.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => onOpenLibrary(item.id)}
            className="inline-flex h-[30px] shrink-0 items-center gap-1.5 rounded-full bg-[var(--office-muted)] pr-2.5 pl-2 text-xs font-medium whitespace-nowrap text-[var(--office-fg-secondary)] transition-colors hover:bg-[var(--office-hover)] hover:text-[var(--office-fg)] max-sm:min-h-[44px]"
          >
            <PromptCategoryBadge category={item.category} size="sm" />
            <span>{item.shortLabel}</span>
          </button>
        ))}
      </div>

      <button
        type="button"
        onClick={() => onOpenLibrary(undefined)}
        className="inline-flex h-[30px] shrink-0 items-center gap-1 rounded-full px-2.5 text-xs font-medium whitespace-nowrap text-[var(--office-fg-muted)] transition-colors hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] max-sm:min-h-[44px]"
      >
        <span>提示词库</span>
        <span className="font-mono text-[11px] opacity-75 tabular-nums">{OFFICE_PROMPT_CATALOG.length}</span>
        <ChevronRightIcon className="size-3.5 opacity-70" />
      </button>
    </div>
  )
}
