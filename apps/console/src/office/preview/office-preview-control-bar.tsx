import * as React from "react"
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CrosshairIcon,
  ExpandIcon,
  Maximize2Icon,
  MinusIcon,
  PlusIcon,
} from "lucide-react"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { OfficePreviewExcelBar } from "@/office/preview/office-preview-excel-bar"
import type { ImageZoomMode } from "@/office/preview/use-image-pan-zoom"
import type { OfficePreviewPageMode } from "@/office/preview/office-vertical-pages"
import { PrecisionBrushControls } from "@/office/precision-edit/precision-brush-bar"
import type { NormalizedStroke, PrecisionToolMode } from "@/office/precision-edit/precision-edit-types"
import { cn } from "@/lib/utils"

interface OfficePreviewControlBarProps {
  activeType: string
  showMultiPageControls: boolean
  hasOutline: boolean
  effectivePageMode: OfficePreviewPageMode
  currentPage: number
  totalSlidePages: number
  getSlideTitle: (pageNo: number) => string | undefined
  onSelectPageMode: (mode: OfficePreviewPageMode) => void
  onJumpToPage: (pageNo: number) => void
  canPrecisionEdit: boolean
  precisionInline: boolean
  onTogglePrecisionInline: () => void
  onExitPrecisionInline: () => void
  onOpenFocus: () => void
  precisionTool: PrecisionToolMode
  onPrecisionToolChange: (mode: PrecisionToolMode) => void
  precisionBrushPx: number
  onPrecisionBrushChange: (sizePx: number) => void
  precisionStrokes: NormalizedStroke[]
  onUndoStroke: () => void
  onClearStrokes: () => void
  precisionFallback?: string
  excelMode: boolean
  activeCellRef: string
  activeCellText: string
  sheetNames: string[]
  activeSheet: string
  onSelectSheet: (sheet: string) => void
  showImageZoomControls?: boolean
  imageZoomPercent?: number
  imageZoomMode?: ImageZoomMode
  imageCanZoomIn?: boolean
  imageCanZoomOut?: boolean
  imageZoomDisabled?: boolean
  onImageZoomIn?: () => void
  onImageZoomOut?: () => void
  onImageZoomFit?: () => void
  onImageToggleActual?: () => void
  onOpenImageLightbox?: () => void
}

const focusRingCls =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--office-vermilion)]/55 focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--office-card)]"

function useIsMobileViewport(): boolean {
  const [isMobile, setIsMobile] = React.useState(false)
  React.useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return
    const mq = window.matchMedia("(max-width: 639px)")
    const sync = () => setIsMobile(mq.matches)
    sync()
    mq.addEventListener?.("change", sync)
    return () => mq.removeEventListener?.("change", sync)
  }, [])
  return isMobile
}

/**
 * 预览舞台 L2 控制栏（固定 40px / 移动 48px，置于滚动容器外）：
 * 多页分段与跳页 / 原位微调暖橘原地变形（0 增高）/ Excel 公式与 Sheet 合并栏。
 */
export function OfficePreviewControlBar({
  activeType,
  showMultiPageControls,
  hasOutline,
  effectivePageMode,
  currentPage,
  totalSlidePages,
  getSlideTitle,
  onSelectPageMode,
  onJumpToPage,
  canPrecisionEdit,
  precisionInline,
  onTogglePrecisionInline,
  onExitPrecisionInline,
  onOpenFocus,
  precisionTool,
  onPrecisionToolChange,
  precisionBrushPx,
  onPrecisionBrushChange,
  precisionStrokes,
  onUndoStroke,
  onClearStrokes,
  precisionFallback,
  excelMode,
  activeCellRef,
  activeCellText,
  sheetNames,
  activeSheet,
  onSelectSheet,
  showImageZoomControls = false,
  imageZoomPercent = 100,
  imageZoomMode = "fit",
  imageCanZoomIn = true,
  imageCanZoomOut = true,
  imageZoomDisabled = false,
  onImageZoomIn,
  onImageZoomOut,
  onImageZoomFit,
  onImageToggleActual,
  onOpenImageLightbox,
}: OfficePreviewControlBarProps) {
  const isMobile = useIsMobileViewport()
  const [jumpOpen, setJumpOpen] = React.useState(false)
  const jumpRef = React.useRef<HTMLDivElement | null>(null)

  React.useEffect(() => {
    if (!jumpOpen || isMobile) return
    const onDocDown = (e: MouseEvent) => {
      if (!jumpRef.current?.contains(e.target as Node)) setJumpOpen(false)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setJumpOpen(false)
    }
    document.addEventListener("mousedown", onDocDown)
    document.addEventListener("keydown", onKeyDown)
    return () => {
      document.removeEventListener("mousedown", onDocDown)
      document.removeEventListener("keydown", onKeyDown)
    }
  }, [isMobile, jumpOpen])

  if (!showMultiPageControls && !canPrecisionEdit && !excelMode && !showImageZoomControls) return null

  if (canPrecisionEdit && precisionInline) {
    const isPpt = activeType === "ppt"
    const modes = isPpt
      ? [
          { id: "element" as const, label: "点选元素", shortLabel: "点选" },
          { id: "box" as const, label: "框选区域", shortLabel: "框选" },
        ]
      : [
          { id: "box" as const, label: "框选区域", shortLabel: "框选" },
          { id: "brush" as const, label: "涂抹修改", shortLabel: "涂抹" },
        ]
    return (
      <div className="flex h-10 shrink-0 flex-nowrap items-center justify-between gap-2 border-b border-[var(--office-vermilion-border)] bg-[var(--office-vermilion-tint)] px-3 transition-colors duration-150 motion-reduce:transition-none @max-[519px]/office-stage:gap-1 @max-[519px]/office-stage:px-2">
        <div className="flex min-w-0 items-center gap-2 @max-[519px]/office-stage:gap-1">
          <div className="inline-flex shrink-0 rounded-[10px] bg-[var(--office-secondary)] p-[2px]">
            {modes.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => onPrecisionToolChange(opt.id)}
                className={cn(
                  "h-6 rounded-md px-2 text-xs whitespace-nowrap transition-colors @max-[519px]/office-stage:px-1.5",
                  precisionTool === opt.id ? "bg-[var(--office-card)] font-semibold text-[var(--office-fg)] shadow-2xs" : "font-medium text-[var(--office-fg-secondary)] hover:text-[var(--office-fg)]",
                  focusRingCls
                )}
              >
                <span className="hidden @[520px]/office-stage:inline">{opt.label}</span>
                <span className="inline @[520px]/office-stage:hidden">{opt.shortLabel}</span>
              </button>
            ))}
          </div>
          {!isPpt && precisionTool === "brush" && (
            <PrecisionBrushControls brushSizePx={precisionBrushPx} onBrushSizeChange={onPrecisionBrushChange} strokeCount={precisionStrokes.length} onUndo={onUndoStroke} onClear={onClearStrokes} />
          )}
          {isPpt && totalSlidePages > 1 && (
            <div className="hidden shrink-0 items-center gap-0.5 font-mono text-[11.5px] text-[var(--office-fg-secondary)] tabular-nums @[520px]/office-stage:inline-flex">
              <button type="button" aria-label="上一页" disabled={currentPage <= 1} onClick={() => onJumpToPage(currentPage - 1)} className="inline-flex size-6 items-center justify-center rounded-md hover:bg-[var(--office-muted)] disabled:opacity-30">
                <ChevronLeftIcon className="size-3.5" />
              </button>
              <span className="px-0.5">P{currentPage}/{totalSlidePages}</span>
              <button type="button" aria-label="下一页" disabled={currentPage >= totalSlidePages} onClick={() => onJumpToPage(currentPage + 1)} className="inline-flex size-6 items-center justify-center rounded-md hover:bg-[var(--office-muted)] disabled:opacity-30">
                <ChevronRightIcon className="size-3.5" />
              </button>
            </div>
          )}
          {precisionFallback && (
            <span className="hidden truncate text-[11px] text-[var(--office-vermilion-solid)] @[600px]/office-stage:inline dark:text-[var(--office-badge-slides-ink)]">
              {precisionFallback}
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1.5 @max-[519px]/office-stage:gap-1">
          <button type="button" title="全屏精修" aria-label="全屏精修" onClick={onOpenFocus} className={cn("inline-flex h-7 items-center gap-1 rounded-[10px] px-2 text-xs font-medium whitespace-nowrap text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] @max-[519px]/office-stage:size-6 @max-[519px]/office-stage:justify-center @max-[519px]/office-stage:px-0", focusRingCls)}>
            <Maximize2Icon className="size-3.5 shrink-0" />
            <span className="hidden @[520px]/office-stage:inline">全屏精修</span>
          </button>
          <button type="button" onClick={onExitPrecisionInline} className={cn("inline-flex h-7 items-center gap-1 rounded-full bg-[var(--office-vermilion-solid)] px-2.5 text-xs font-semibold whitespace-nowrap text-white transition-opacity hover:opacity-90 @max-[519px]/office-stage:px-2", focusRingCls)}>
            <CheckIcon className="size-3.5 shrink-0" />
            <span className="hidden @[520px]/office-stage:inline">完成微调</span>
            <span className="inline @[520px]/office-stage:hidden">完成</span>
          </button>
        </div>
      </div>
    )
  }

  if (excelMode) {
    return (
      <OfficePreviewExcelBar
        activeCellRef={activeCellRef}
        activeCellText={activeCellText}
        sheetNames={sheetNames}
        activeSheet={activeSheet}
        onSelectSheet={onSelectSheet}
      />
    )
  }

  if (showImageZoomControls) {
    const isActual = imageZoomMode === "actual"
    const isFit = imageZoomMode === "fit"
    return (
      <div className="flex h-10 shrink-0 flex-nowrap items-center justify-between gap-2 border-b border-[var(--office-hairline)] bg-[var(--office-card)] px-3 max-sm:h-[52px] max-sm:px-2 @max-[519px]/office-stage:gap-1 @max-[519px]/office-stage:px-2">
        <div className="flex min-w-0 items-center gap-1 max-sm:gap-0.5 @max-[519px]/office-stage:gap-0.5">
          <div className="inline-flex h-7 shrink-0 items-center rounded-[10px] bg-[var(--office-secondary)] p-[2px] max-sm:h-11 max-sm:p-0">
            <button
              type="button"
              disabled={imageZoomDisabled || !imageCanZoomOut}
              aria-label="缩小图片"
              title="缩小"
              onClick={onImageZoomOut}
              className={cn("inline-flex size-6 items-center justify-center rounded-md text-[var(--office-fg-secondary)] hover:bg-[var(--office-card)] hover:text-[var(--office-fg)] disabled:opacity-35 max-sm:size-11", focusRingCls)}
            >
              <MinusIcon className="size-3.5" />
            </button>
            <button
              type="button"
              disabled={imageZoomDisabled}
              title="点击切换适配 / 1:1 实际大小"
              onClick={onImageToggleActual}
              className={cn("inline-flex h-6 min-w-[42px] items-center justify-center rounded-md px-1 font-mono text-xs font-medium whitespace-nowrap text-[var(--office-fg)] tabular-nums hover:bg-[var(--office-card)] disabled:opacity-40 max-sm:min-h-[44px] max-sm:min-w-[44px] @max-[519px]/office-stage:min-w-[38px]", focusRingCls)}
            >
              {imageZoomPercent}%
            </button>
            <button
              type="button"
              disabled={imageZoomDisabled || !imageCanZoomIn}
              aria-label="放大图片"
              title="放大"
              onClick={onImageZoomIn}
              className={cn("inline-flex size-6 items-center justify-center rounded-md text-[var(--office-fg-secondary)] hover:bg-[var(--office-card)] hover:text-[var(--office-fg)] disabled:opacity-35 max-sm:size-11", focusRingCls)}
            >
              <PlusIcon className="size-3.5" />
            </button>
          </div>

          <span aria-hidden="true" className="mx-1 hidden h-4 w-px bg-[var(--office-hairline)] @[520px]/office-stage:block" />

          <button
            type="button"
            disabled={imageZoomDisabled}
            onClick={onImageZoomFit}
            className={cn(
              "hidden h-7 items-center rounded-[10px] px-2 text-xs font-medium whitespace-nowrap transition-colors disabled:opacity-40 @[520px]/office-stage:inline-flex",
              isFit ? "bg-[var(--office-secondary)] font-semibold text-[var(--office-fg)]" : "text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)]",
              focusRingCls
            )}
          >
            适配
          </button>
          <button
            type="button"
            disabled={imageZoomDisabled}
            onClick={onImageToggleActual}
            className={cn(
              "h-7 items-center justify-center rounded-[10px] px-2 font-mono text-xs font-medium whitespace-nowrap transition-colors disabled:opacity-40 max-sm:min-h-[44px] max-sm:min-w-[44px]",
              isMobile ? "inline-flex" : "hidden @[520px]/office-stage:inline-flex",
              isActual ? "bg-[var(--office-secondary)] font-semibold text-[var(--office-fg)]" : "text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)]",
              focusRingCls
            )}
          >
            1:1
          </button>
          {!isMobile && (
            <button
              type="button"
              disabled={imageZoomDisabled}
              aria-label="全屏查看"
              title="全屏查看"
              onClick={onOpenImageLightbox}
              className={cn("inline-flex h-7 items-center gap-1 rounded-[10px] px-2 text-xs font-medium whitespace-nowrap text-[var(--office-fg-secondary)] transition-colors hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] disabled:opacity-40 @max-[519px]/office-stage:size-7 @max-[519px]/office-stage:justify-center @max-[519px]/office-stage:px-0", focusRingCls)}
            >
              <ExpandIcon className="size-3.5 shrink-0" />
              <span className="hidden @[520px]/office-stage:inline">全屏</span>
            </button>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1 @max-[519px]/office-stage:gap-0.5">
          {isMobile && (
            <button
              type="button"
              disabled={imageZoomDisabled}
              aria-label="全屏查看"
              onClick={onOpenImageLightbox}
              className={cn("inline-flex min-h-[44px] items-center gap-1 rounded-[10px] px-2.5 text-xs font-medium whitespace-nowrap text-[var(--office-fg-secondary)] transition-colors hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] disabled:opacity-40", focusRingCls)}
            >
              <ExpandIcon className="size-4 shrink-0" />
              <span>全屏</span>
            </button>
          )}
          {canPrecisionEdit && (
            <>
              <button type="button" aria-pressed={precisionInline} onClick={onTogglePrecisionInline} className={cn("inline-flex h-7 items-center gap-1 rounded-[10px] px-2 text-xs font-medium whitespace-nowrap text-[var(--office-fg-secondary)] transition-colors hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] @max-[519px]/office-stage:px-1.5", focusRingCls)}>
                <CrosshairIcon className="size-3.5 shrink-0" />
                <span className="hidden @[520px]/office-stage:inline">选中微调</span>
                <span className="inline @[520px]/office-stage:hidden">微调</span>
              </button>
              <button type="button" onClick={onOpenFocus} className={cn("inline-flex h-7 items-center gap-1 rounded-[10px] px-2 text-xs font-medium whitespace-nowrap text-[var(--office-fg-secondary)] transition-colors hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] @max-[519px]/office-stage:px-1.5", focusRingCls)}>
                <Maximize2Icon className="size-3.5 shrink-0" />
                <span className="hidden @[520px]/office-stage:inline">精修画板</span>
                <span className="inline @[520px]/office-stage:hidden">精修</span>
              </button>
            </>
          )}
        </div>
      </div>
    )
  }

  const pageModes: Array<{ id: OfficePreviewPageMode; label: string }> = [
    { id: "continuous", label: "连看" },
    { id: "single", label: "单页" },
    ...(hasOutline ? [{ id: "outline" as const, label: "大纲" }] : []),
  ]

  const renderJumpList = () => (
    <div role="listbox" aria-label="跳转到指定页" className="office-thin-scroll flex max-h-[280px] flex-col gap-0.5 overflow-y-auto">
      {Array.from({ length: totalSlidePages }).map((_, idx) => {
        const no = idx + 1
        const isCurrent = no === currentPage
        return (
          <button
            key={no}
            type="button"
            role="option"
            aria-selected={isCurrent}
            onClick={() => {
              setJumpOpen(false)
              onJumpToPage(no)
            }}
            className={cn(
              "flex w-full items-center gap-2 rounded-[10px] px-2.5 py-1.5 text-left text-xs transition-colors max-sm:min-h-[44px]",
              isCurrent ? "bg-[var(--office-vermilion-soft)] font-semibold text-[var(--office-vermilion-solid)] dark:text-[var(--office-badge-slides-ink)]" : "text-[var(--office-fg)] hover:bg-[var(--office-muted)]"
            )}
          >
            <span className="w-7 shrink-0 font-mono text-[11px] tabular-nums">{String(no).padStart(2, "0")}</span>
            <span className="min-w-0 flex-1 truncate">{getSlideTitle(no) || `第 ${no} 页`}</span>
          </button>
        )
      })}
    </div>
  )

  return (
    <div className="flex h-10 shrink-0 flex-nowrap items-center justify-between gap-2 border-b border-[var(--office-hairline)] bg-[var(--office-card)] px-3 max-sm:h-[52px]">
      <div className="flex min-w-0 items-center gap-2">
        {showMultiPageControls && (
          <div role="tablist" aria-label="预览模式" className="inline-flex h-7 shrink-0 items-center rounded-[10px] bg-[var(--office-secondary)] p-[2px] max-sm:h-11 max-sm:p-0">
            {pageModes.map((opt) => (
              <button
                key={opt.id}
                type="button"
                role="tab"
                aria-selected={effectivePageMode === opt.id}
                onClick={() => onSelectPageMode(opt.id)}
                className={cn(
                  "inline-flex h-6 items-center rounded-md px-2 text-xs whitespace-nowrap transition-colors max-sm:min-h-[44px] max-sm:px-3",
                  effectivePageMode === opt.id ? "bg-[var(--office-card)] font-semibold text-[var(--office-fg)] shadow-2xs" : "font-medium text-[var(--office-fg-secondary)] hover:text-[var(--office-fg)]",
                  focusRingCls
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
        )}
        {showMultiPageControls && (
          <div ref={jumpRef} className="relative hidden sm:block">
            <button type="button" aria-haspopup="listbox" aria-expanded={jumpOpen} onClick={() => setJumpOpen((v) => !v)} className={cn("inline-flex h-7 items-center gap-1 rounded-[10px] px-2 font-mono text-xs font-medium whitespace-nowrap text-[var(--office-fg-secondary)] tabular-nums transition-colors hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)]", focusRingCls)}>
              <span>P{currentPage} / {totalSlidePages}</span>
              <ChevronDownIcon className="size-3.5 opacity-75" />
            </button>
            {jumpOpen && !isMobile && (
              <div className="office-card-surface absolute top-[calc(100%+6px)] left-0 z-40 w-[240px] max-w-[calc(100cqi-16px)] rounded-2xl p-1.5 shadow-[var(--office-shadow-lift)]">
                {renderJumpList()}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-1">
        {canPrecisionEdit && (
          <>
            <button type="button" aria-pressed={precisionInline} onClick={onTogglePrecisionInline} className={cn("inline-flex h-7 items-center gap-1 rounded-[10px] px-2 text-xs font-medium whitespace-nowrap text-[var(--office-fg-secondary)] transition-colors hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)]", focusRingCls)}>
              <CrosshairIcon className="size-3.5 shrink-0" />
              <span className="hidden @[520px]/office-stage:inline">选中微调</span>
              <span className="inline @[520px]/office-stage:hidden">微调</span>
            </button>
            <button type="button" onClick={onOpenFocus} className={cn("inline-flex h-7 items-center gap-1 rounded-[10px] px-2 text-xs font-medium whitespace-nowrap text-[var(--office-fg-secondary)] transition-colors hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)]", focusRingCls)}>
              <Maximize2Icon className="size-3.5 shrink-0" />
              <span className="hidden @[520px]/office-stage:inline">精修画板</span>
              <span className="inline @[520px]/office-stage:hidden">精修</span>
            </button>
          </>
        )}
        {showMultiPageControls && isMobile && (
          <button type="button" aria-haspopup="listbox" aria-expanded={jumpOpen} onClick={() => setJumpOpen(true)} className="inline-flex min-h-[44px] items-center gap-1 rounded-[10px] px-2.5 font-mono text-xs font-medium whitespace-nowrap text-[var(--office-fg-secondary)] tabular-nums hover:bg-[var(--office-muted)]">
            <span>P{currentPage}/{totalSlidePages}</span>
            <ChevronDownIcon className="size-3.5 opacity-75" />
          </button>
        )}
      </div>

      <Sheet open={jumpOpen && isMobile} onOpenChange={setJumpOpen}>
        <SheetContent side="bottom" className="rounded-t-[var(--radius-2xl)] bg-[var(--office-card)] px-3 pt-2 pb-6 text-[var(--office-fg)]">
          <div className="mx-auto mb-2 h-1 w-9 rounded-full bg-[var(--office-hairline-strong)]" />
          <SheetHeader className="pb-2 text-left">
            <SheetTitle className="text-sm font-semibold">跳转到指定页</SheetTitle>
            <SheetDescription className="sr-only">选择要跳转查看的页面</SheetDescription>
          </SheetHeader>
          {renderJumpList()}
        </SheetContent>
      </Sheet>
    </div>
  )
}
