import * as React from "react"
import { DownloadIcon, FileQuestionIcon, MapPinIcon, SendIcon } from "lucide-react"
import { Spinner } from "@/components/ui/spinner"
import type {
  OfficeExcelCell,
  OfficeExcelSliceResponse,
  OfficePreviewManifest,
} from "@/office/office-sprint2-api"
import type { OfficePreviewTabItem } from "@/office/preview/office-deliverable-preview-stage"
import { OfficeImageViewport } from "@/office/preview/office-image-viewport"
import { OfficePreviewPager } from "@/office/preview/office-preview-pager"
import type { ImagePanZoomController } from "@/office/preview/use-image-pan-zoom"
import type {
  NormalizedStroke,
  PrecisionDraftMarker,
  PrecisionEditContext,
  PrecisionToolMode,
} from "@/office/precision-edit/precision-edit-types"
import { PrecisionInlineOverlay } from "@/office/precision-edit/precision-inline-overlay"
import { cn } from "@/lib/utils"

interface OfficePreviewBodyProps {
  active: OfficePreviewTabItem
  manifest: OfficePreviewManifest | null
  manifestLoading: boolean
  excelSlice: OfficeExcelSliceResponse | null
  excelRows: Array<Array<OfficeExcelCell | string | number | null>>
  excelColCount: number
  selectedCell: { r: number; c: number }
  onSelectCell: (cell: { r: number; c: number }) => void
  excelColName: (index: number) => string
  normalizeCell: (raw: OfficeExcelCell | string | number | null | undefined) => OfficeExcelCell
  showMultiPageControls: boolean
  effectivePageMode: "continuous" | "single" | "outline"
  hasOutline: boolean
  currentPage: number
  totalSlidePages: number
  getSlideTitle: (pageNo: number) => string | undefined
  onGoToPage: (pageNo: number) => void
  onJumpOutlinePage: (pageNo: number) => void
  onLockAnchor?: (item: OfficePreviewTabItem, detail?: string) => void
  mediaUrl: string
  mediaLoading: boolean
  canPrecisionEdit: boolean
  precisionInline: boolean
  precisionTool: PrecisionToolMode
  onPrecisionToolChange: (mode: PrecisionToolMode) => void
  precisionBrushPx: number
  precisionStrokes: NormalizedStroke[]
  onPrecisionStrokesChange: (next: NormalizedStroke[]) => void
  onFallbackReason: (msg: string) => void
  precisionContext?: PrecisionEditContext
  onPrecisionDirtyChange: (dirty: boolean) => void
  onExpandToFocus: (mk?: PrecisionDraftMarker | null) => void
  onExitPrecisionInline: () => void
  imagePanZoom: ImagePanZoomController
  onOpenImageLightbox: () => void
  onDownloadFallback?: () => void
  onSendFallback?: (item: OfficePreviewTabItem) => void
}

/**
 * 预览舞台 L3 内容体渲染器（大纲 / Excel 表格 / 图片 / PPT 渲染态与结构化兜底 / 纯文本）。
 */
export function OfficePreviewBody({
  active,
  manifest,
  manifestLoading,
  excelSlice,
  excelRows,
  excelColCount,
  selectedCell,
  onSelectCell,
  excelColName,
  normalizeCell,
  showMultiPageControls,
  effectivePageMode,
  hasOutline,
  currentPage,
  totalSlidePages,
  getSlideTitle,
  onGoToPage,
  onJumpOutlinePage,
  onLockAnchor,
  mediaUrl,
  mediaLoading,
  canPrecisionEdit,
  precisionInline,
  precisionTool,
  onPrecisionToolChange,
  precisionBrushPx,
  precisionStrokes,
  onPrecisionStrokesChange,
  onFallbackReason,
  precisionContext,
  onPrecisionDirtyChange,
  onExpandToFocus,
  onExitPrecisionInline,
  imagePanZoom,
  onOpenImageLightbox,
  onDownloadFallback,
  onSendFallback,
}: OfficePreviewBodyProps) {
  const onArrowKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowLeft") {
      e.preventDefault()
      onGoToPage(currentPage - 1)
    } else if (e.key === "ArrowRight") {
      e.preventDefault()
      onGoToPage(currentPage + 1)
    }
  }

  if (manifestLoading) {
    return (
      <div className="flex flex-1 items-center justify-center gap-2 text-xs text-[var(--office-fg-muted)]">
        <Spinner className="size-4" />
        <span>正在生成预览…</span>
      </div>
    )
  }

  if (manifest?.renderStatus === "unsupported") {
    return (
      <div className="office-card-surface flex flex-1 flex-col items-center justify-center gap-3 rounded-2xl px-6 py-12 text-center">
        <span className="inline-flex size-11 items-center justify-center rounded-2xl bg-[var(--office-muted)] text-[var(--office-fg-secondary)]">
          <FileQuestionIcon className="size-5" />
        </span>
        <div className="text-sm font-semibold text-[var(--office-fg)]">暂不支持在线预览</div>
        <p className="max-w-[340px] text-xs leading-relaxed text-[var(--office-fg-muted)]">
          {manifest.degradeHint || "当前文件格式暂不支持在线预览，可下载原件查看或直接发给员工处理。"}
        </p>
        {(onSendFallback || onDownloadFallback) && (
          <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
            {onSendFallback && (
              <button
                type="button"
                onClick={() => onSendFallback(active)}
                className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--office-primary)] px-4 text-xs font-semibold text-[var(--office-primary-fg)] hover:opacity-90 max-sm:min-h-[44px]"
              >
                <SendIcon className="size-3.5" />
                <span>发给员工处理</span>
              </button>
            )}
            {onDownloadFallback && (
              <button
                type="button"
                onClick={onDownloadFallback}
                className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--office-secondary)] px-4 text-xs font-medium text-[var(--office-fg)] hover:bg-[var(--office-hover)] max-sm:min-h-[44px]"
              >
                <DownloadIcon className="size-3.5" />
                <span>下载原件</span>
              </button>
            )}
          </div>
        )}
      </div>
    )
  }

  if (showMultiPageControls && effectivePageMode === "outline" && hasOutline) {
    return (
      <div className="flex flex-col gap-2.5">
        {(manifest?.structuredSlides ?? []).map((slide) => (
          <article key={slide.page} className="office-card-surface flex flex-col gap-2 rounded-2xl p-4">
            <div className="flex items-center justify-between gap-2">
              <button type="button" onClick={() => onJumpOutlinePage(slide.page)} className="inline-flex min-w-0 items-center gap-2 text-left hover:underline max-sm:min-h-[44px]">
                <span className="shrink-0 font-mono text-xs font-semibold text-[var(--office-vermilion)] tabular-nums">
                  {String(slide.page).padStart(2, "0")}
                </span>
                <span className="truncate text-[14px] font-semibold text-[var(--office-fg)]">{slide.title}</span>
              </button>
              {onLockAnchor && (
                <button
                  type="button"
                  onClick={() => onLockAnchor(active, `第 ${slide.page} 页「${slide.title}」`)}
                  className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg px-2 text-[11px] font-medium text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)] max-sm:min-h-[44px]"
                >
                  <MapPinIcon className="size-3" />
                  <span>引用此页</span>
                </button>
              )}
            </div>
            {slide.bullets.length > 0 && (
              <ul className="space-y-1 text-xs leading-[1.6] text-[var(--office-fg-secondary)]">
                {slide.bullets.map((b, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <span className="mt-2 size-1 shrink-0 rounded-full bg-[var(--office-fg-muted)]" />
                    <span>{b}</span>
                  </li>
                ))}
              </ul>
            )}
            {slide.speakerNotes && (
              <div className="rounded-xl bg-[var(--office-muted)] px-3 py-2 text-xs leading-relaxed whitespace-pre-wrap text-[var(--office-fg-secondary)]">
                {slide.speakerNotes}
              </div>
            )}
          </article>
        ))}
      </div>
    )
  }

  if (active.type === "sheet") {
    if (excelRows.length > 0) {
      return (
        <div className="office-card-surface office-thin-scroll overflow-x-auto rounded-xl">
          <table className="w-full border-collapse text-xs tabular-nums">
            <thead>
              <tr className="bg-[var(--office-muted)] text-left text-[var(--office-fg-secondary)]">
                <th className="w-10 px-2 py-2 text-center font-mono text-[11px]">#</th>
                {Array.from({ length: excelColCount }).map((_, cIdx) => (
                  <th key={cIdx} className="px-3 py-2 font-semibold whitespace-nowrap">
                    {excelSlice?.headers?.[cIdx] || excelColName(cIdx)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--office-hairline)]">
              {excelRows.map((row, rIdx) => (
                <tr key={rIdx} className="h-8">
                  <td className="bg-[var(--office-muted)]/60 px-2 text-center font-mono text-[11px] text-[var(--office-fg-muted)]">
                    {rIdx + 1}
                  </td>
                  {Array.from({ length: excelColCount }).map((_, cIdx) => {
                    const cell = normalizeCell(row[cIdx])
                    const selected = selectedCell.r === rIdx && selectedCell.c === cIdx
                    return (
                      <td
                        key={cIdx}
                        onClick={() => onSelectCell({ r: rIdx, c: cIdx })}
                        className={cn("cursor-pointer px-3 py-1.5 whitespace-nowrap", selected && "bg-[var(--info-soft)] font-medium")}
                      >
                        {cell.v == null ? "" : String(cell.v)}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )
    }
    return manifest?.structuredText ? (
      <div className="office-card-surface rounded-xl p-4 text-[13px] leading-[1.7] whitespace-pre-wrap text-[var(--office-fg)]">
        {manifest.structuredText}
      </div>
    ) : (
      <div className="office-card-surface flex flex-1 items-center justify-center rounded-xl p-8 text-xs text-[var(--office-fg-muted)]">
        该表格暂无可展示内容，可点击上方下载原件查看。
      </div>
    )
  }

  if (active.type === "image") {
    if (canPrecisionEdit && precisionInline && mediaUrl) {
      return (
        <PrecisionInlineOverlay
          artifactId={active.id}
          isPpt={false}
          page={1}
          toolMode={precisionTool}
          onToolModeChange={onPrecisionToolChange}
          brushSizePx={precisionBrushPx}
          strokes={precisionStrokes}
          onStrokesChange={onPrecisionStrokesChange}
          mediaUrl={mediaUrl}
          mediaAlt={active.title}
          context={precisionContext}
          onDirtyChange={onPrecisionDirtyChange}
          onExpandToFocus={onExpandToFocus}
          onRequestExit={onExitPrecisionInline}
        />
      )
    }
    return (
      <OfficeImageViewport
        mediaUrl={mediaUrl}
        mediaLoading={mediaLoading}
        alt={active.title}
        panZoom={imagePanZoom}
        onOpenLightbox={onOpenImageLightbox}
      />
    )
  }

  if (mediaUrl || (active.type === "ppt" && mediaLoading)) {
    return (
      <div tabIndex={0} onKeyDown={onArrowKey} className="flex flex-col gap-3 outline-none">
        {canPrecisionEdit && precisionInline && active.type === "ppt" && mediaUrl ? (
          <PrecisionInlineOverlay
            artifactId={active.id}
            isPpt
            page={currentPage}
            toolMode={precisionTool}
            onToolModeChange={onPrecisionToolChange}
            brushSizePx={precisionBrushPx}
            strokes={precisionStrokes}
            onStrokesChange={onPrecisionStrokesChange}
            mediaUrl={mediaUrl}
            mediaAlt={`${active.title} 第 ${currentPage} 页`}
            onFallbackReason={onFallbackReason}
            context={precisionContext}
            onDirtyChange={onPrecisionDirtyChange}
            onExpandToFocus={onExpandToFocus}
            onRequestExit={onExitPrecisionInline}
          />
        ) : (
          <div className={cn("office-card-surface relative flex items-center justify-center overflow-hidden rounded-2xl p-2", active.type === "ppt" && "aspect-[16/9] w-full bg-[var(--office-card-warm)]")}>
            {mediaLoading && !mediaUrl ? (
              <div className="flex flex-col items-center gap-2 text-xs text-[var(--office-fg-muted)]">
                <Spinner className="size-5" />
                <span>正在渲染第 {currentPage} 页幻灯片…</span>
              </div>
            ) : (
              <img src={mediaUrl} alt={`${active.title} 第 ${currentPage} 页`} className={cn("rounded-lg object-contain transition-opacity", active.type === "ppt" ? "h-full w-full" : "max-h-[520px] w-auto max-w-full")} />
            )}
            {mediaLoading && mediaUrl && (
              <span className="absolute right-3 bottom-3 inline-flex items-center gap-1 rounded-full bg-[var(--office-card)] px-2.5 py-1 text-[11px] text-[var(--office-fg-muted)] shadow-xs">
                <Spinner className="size-3" />
                <span>切换中…</span>
              </span>
            )}
          </div>
        )}
        <OfficePreviewPager currentPage={currentPage} totalPages={totalSlidePages} getSlideTitle={getSlideTitle} onGoToPage={onGoToPage} />
      </div>
    )
  }

  if (manifest?.structuredSlides && manifest.structuredSlides.length > 0) {
    const slides = manifest.structuredSlides
    const slide = slides[Math.max(0, Math.min(slides.length - 1, currentPage - 1))]!
  return (
    <div tabIndex={0} onKeyDown={onArrowKey} className="flex flex-col gap-3 outline-none">
      <div className="office-card-surface relative flex aspect-[16/9] w-full flex-col justify-between overflow-hidden rounded-2xl bg-[var(--office-card)] p-6 sm:p-8">
        <span aria-hidden="true" className="absolute top-0 right-0 left-0 h-1 bg-[var(--office-vermilion)]/85" />
        {slide.page === 1 ? (
          <div className="flex flex-1 flex-col items-start justify-center gap-3">
            <span className="rounded-full bg-[var(--office-vermilion-soft)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--office-vermilion)]">演示文稿 · 共 {slides.length} 页</span>
            <h3 className="office-serif text-xl leading-[1.3] font-semibold text-[var(--office-fg)] sm:text-2xl">{slide.title}</h3>
            {slide.bullets.length > 0 && <div className="space-y-1 text-xs text-[var(--office-fg-secondary)] sm:text-sm">{slide.bullets.slice(0, 3).map((b, i) => <p key={i}>{b}</p>)}</div>}
          </div>
        ) : (
          <div className="flex flex-1 flex-col gap-3 overflow-y-auto pt-1">
            <div className="border-b border-[var(--office-hairline)] pb-2"><h3 className="office-serif text-base font-semibold text-[var(--office-fg)] sm:text-lg">{slide.title}</h3></div>
            {slide.bullets.length > 0 && (
              <ul className="space-y-2 text-xs leading-[1.65] text-[var(--office-fg-secondary)] sm:text-[13px]">
                {slide.bullets.map((b, i) => <li key={i} className="flex items-start gap-2"><span aria-hidden="true" className="mt-2 size-1.5 shrink-0 rounded-full bg-[var(--office-vermilion)]/75" /><span>{b}</span></li>)}
              </ul>
            )}
          </div>
        )}
        <div className="flex items-center justify-between pt-2 text-[10px] text-[var(--office-fg-muted)] tabular-nums">
          <span className="truncate">{active.title}</span>
          <span className="shrink-0 font-mono">{slide.page} / {slides.length}</span>
        </div>
      </div>
      <OfficePreviewPager currentPage={currentPage} totalPages={slides.length} getSlideTitle={(no) => slides[no - 1]?.title} onGoToPage={onGoToPage} />
      {slide.speakerNotes && <details className="office-card-surface rounded-xl px-3.5 py-2 text-xs text-[var(--office-fg-secondary)]"><summary className="cursor-pointer font-medium select-none">演讲者备注</summary><p className="mt-1.5 leading-relaxed whitespace-pre-wrap">{slide.speakerNotes}</p></details>}
    </div>
  )
  }

  return manifest?.structuredText ? (
    <div className="office-card-surface rounded-xl p-5 text-[13px] leading-[1.75] whitespace-pre-wrap text-[var(--office-fg)]">
      {manifest.structuredText}
    </div>
  ) : (
    <div className="office-card-surface flex flex-1 items-center justify-center rounded-xl p-8 text-xs text-[var(--office-fg-muted)]">
      {mediaLoading ? <Spinner className="size-4" /> : "暂未生成可视化预览，可点击上方下载原件查看。"}
    </div>
  )
}
