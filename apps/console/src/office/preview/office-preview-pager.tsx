import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react"
import { cn } from "@/lib/utils"

interface OfficePreviewPagerProps {
  currentPage: number
  totalPages: number
  getSlideTitle?: (pageNo: number) => string | undefined
  onGoToPage: (pageNo: number) => void
}

/**
 * 单页预览底部翻页控制 + 无滚动条渐变羽化页卡滑轨（复用合并 PPT 渲染态与结构化降级态）。
 */
export function OfficePreviewPager({
  currentPage,
  totalPages,
  getSlideTitle,
  onGoToPage,
}: OfficePreviewPagerProps) {
  if (totalPages <= 1) return null

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          disabled={currentPage <= 1}
          onClick={() => onGoToPage(currentPage - 1)}
          className="inline-flex h-8 items-center gap-1 rounded-full bg-[var(--office-card)] px-3 text-xs font-medium text-[var(--office-fg)] shadow-2xs transition-colors hover:bg-[var(--office-hover)] disabled:opacity-40 max-sm:min-h-[44px]"
        >
          <ChevronLeftIcon className="size-3.5" />
          <span>上一页</span>
        </button>
        <span className="font-mono text-xs text-[var(--office-fg-secondary)] tabular-nums">
          {currentPage} / {totalPages}
        </span>
        <button
          type="button"
          disabled={currentPage >= totalPages}
          onClick={() => onGoToPage(currentPage + 1)}
          className="inline-flex h-8 items-center gap-1 rounded-full bg-[var(--office-card)] px-3 text-xs font-medium text-[var(--office-fg)] shadow-2xs transition-colors hover:bg-[var(--office-hover)] disabled:opacity-40 max-sm:min-h-[44px]"
        >
          <span>下一页</span>
          <ChevronRightIcon className="size-3.5" />
        </button>
      </div>

      <div className="office-no-scrollbar office-scroll-fade-x flex gap-1.5 overflow-x-auto px-1 pb-0.5">
        {Array.from({ length: totalPages }).map((_, idx) => {
          const no = idx + 1
          const slideTitle = getSlideTitle?.(no)
          const isCurrent = currentPage === no
          return (
            <button
              key={no}
              type="button"
              title={slideTitle || `第 ${no} 页`}
              onClick={() => onGoToPage(no)}
              className={cn(
                "flex min-w-[68px] shrink-0 flex-col items-start gap-0.5 rounded-xl px-2.5 py-1.5 text-left transition-colors max-sm:min-h-[44px]",
                isCurrent
                  ? "bg-[var(--office-vermilion-soft)] text-[var(--office-vermilion)] ring-1 ring-[var(--office-vermilion)]/50"
                  : "bg-[var(--office-card)] text-[var(--office-fg-secondary)] hover:bg-[var(--office-hover)]"
              )}
            >
              <span className="font-mono text-[10px] font-semibold tabular-nums">
                {String(no).padStart(2, "0")}
              </span>
              {slideTitle && (
                <span className="max-w-[96px] truncate text-[10px] opacity-80">{slideTitle}</span>
              )}
            </button>
          )
        })}
      </div>
    </div>
  )
}
