import * as React from "react"
import { createPortal } from "react-dom"
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  DownloadIcon,
  MinusIcon,
  PlusIcon,
  RotateCwIcon,
  XIcon,
} from "lucide-react"
import { Spinner } from "@/components/ui/spinner"
import { IMAGE_ZOOM_MAX, useImagePanZoom } from "@/office/preview/use-image-pan-zoom"
import { cn } from "@/lib/utils"

export interface OfficeImageLightboxProps {
  title: string
  mediaUrl: string
  mediaLoading: boolean
  downloading: boolean
  imageIndex: number
  imageCount: number
  onPrevImage?: () => void
  onNextImage?: () => void
  onDownload: () => void
  onClose: () => void
}

/**
 * 全屏沉浸图片灯箱（React.lazy 独立异步块，createPortal 挂载至 document.body）：
 * - 纯色深炭暗幕 rgba(14,15,18,0.92) + 实底控制岛 #1B1D22（零模糊滤镜）；
 * - window capture 阶段拦截 Escape 并 stopImmediatePropagation，防止误关底层 Sheet 抽屉；
 * - 暗幕点击仅在拖拽位移 <=4px 时触发关闭。
 */
export default function OfficeImageLightbox({
  title,
  mediaUrl,
  mediaLoading,
  downloading,
  imageIndex,
  imageCount,
  onPrevImage,
  onNextImage,
  onDownload,
  onClose,
}: OfficeImageLightboxProps) {
  const panZoom = useImagePanZoom({ enabled: true, paddingPx: 24 })
  const {
    setViewportEl,
    reset,
    zoomIn,
    zoomOut,
    zoomToFit,
    zoomToActual,
    rotateClockwise,
  } = panZoom
  const [viewportNode, setViewportNode] = React.useState<HTMLDivElement | null>(null)
  const backdropDownRef = React.useRef<{ x: number; y: number } | null>(null)
  const canPrev = Boolean(onPrevImage && imageCount > 1 && imageIndex > 0)
  const canNext = Boolean(onNextImage && imageCount > 1 && imageIndex < imageCount - 1)

  React.useEffect(() => {
    setViewportEl(viewportNode)
    return () => setViewportEl(null)
  }, [setViewportEl, viewportNode])

  // 切图时立即复位缩放/平移/旋转
  React.useEffect(() => {
    reset()
  }, [mediaUrl, reset])

  // window capture 阶段独占键盘事件，确保抽屉内 Esc 只关灯箱
  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault()
        e.stopPropagation()
        e.stopImmediatePropagation?.()
        onClose()
        return
      }
      if (e.target instanceof HTMLElement && ["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName)) return
      if (e.key === "+" || e.key === "=") {
        e.preventDefault()
        zoomIn()
      } else if (e.key === "-") {
        e.preventDefault()
        zoomOut()
      } else if (e.key === "0") {
        e.preventDefault()
        zoomToFit()
      } else if (e.key === "1") {
        e.preventDefault()
        zoomToActual()
      } else if (e.key === "r" || e.key === "R") {
        e.preventDefault()
        rotateClockwise()
      } else if (e.key === "ArrowLeft" && canPrev) {
        e.preventDefault()
        onPrevImage?.()
      } else if (e.key === "ArrowRight" && canNext) {
        e.preventDefault()
        onNextImage?.()
      }
    }
    window.addEventListener("keydown", onKeyDown, { capture: true })
    return () => window.removeEventListener("keydown", onKeyDown, { capture: true })
  }, [canNext, canPrev, onClose, onNextImage, onPrevImage, rotateClockwise, zoomIn, zoomOut, zoomToActual, zoomToFit])

  const handleBackdropPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) {
      backdropDownRef.current = null
      return
    }
    backdropDownRef.current = { x: e.clientX, y: e.clientY }
  }

  const handleBackdropPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return
    const down = backdropDownRef.current
    backdropDownRef.current = null
    if (!down) return
    if (Math.hypot(e.clientX - down.x, e.clientY - down.y) <= 4) {
      onClose()
    }
  }

  const isActual = Math.abs(panZoom.scale - 1) < 0.02
  const isFit = panZoom.mode === "fit" || Math.abs(panZoom.scale - panZoom.fitScale) < 0.015

  if (typeof document === "undefined") return null

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="图片全屏查看"
      className="fixed inset-0 z-[80] flex flex-col bg-[rgba(14,15,18,0.92)] text-[#F3F2EE] select-none"
    >
      {/* 顶栏 52px */}
      <div className="flex h-[52px] shrink-0 items-center justify-between gap-3 px-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <strong title={title} className="truncate text-[13.5px] font-semibold">
            {title}
          </strong>
          {panZoom.naturalSize.w > 0 && (
            <span className="hidden shrink-0 font-mono text-xs text-[#A8A59C] tabular-nums sm:inline">
              {panZoom.naturalSize.w} × {panZoom.naturalSize.h}
            </span>
          )}
          {imageCount > 1 && (
            <span className="shrink-0 font-mono text-xs text-[#A8A59C] tabular-nums">
              {imageIndex + 1} / {imageCount}
            </span>
          )}
        </div>
        <button
          type="button"
          aria-label="关闭全屏预览"
          title="关闭 (Esc)"
          onClick={onClose}
          className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-[#F3F2EE] transition-colors hover:bg-[rgba(243,242,238,0.11)]"
        >
          <XIcon className="size-5" />
        </button>
      </div>

      {/* 中央高清画布 */}
      <div
        ref={setViewportNode}
        onDoubleClick={panZoom.handleDoubleClick}
        onPointerDown={(e) => {
          handleBackdropPointerDown(e)
          if (e.target !== e.currentTarget) panZoom.handlePointerDown(e)
        }}
        onPointerMove={panZoom.handlePointerMove}
        onPointerUp={(e) => {
          handleBackdropPointerUp(e)
          panZoom.handlePointerUp(e)
        }}
        onPointerCancel={panZoom.handlePointerUp}
        className={cn(
          "relative flex min-h-0 flex-1 items-center justify-center overflow-hidden p-6",
          panZoom.isOverflowing && "touch-none"
        )}
      >
        {mediaUrl ? (
          <img
            src={mediaUrl}
            alt={title}
            draggable={false}
            onLoad={(e) => {
              const img = e.currentTarget
              if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                panZoom.setNaturalSize(img.naturalWidth, img.naturalHeight)
              }
            }}
            style={{
              transform: `translate3d(${panZoom.pan.x}px, ${panZoom.pan.y}px, 0) scale(${panZoom.scale}) rotate(${panZoom.rotation}deg)`,
              transformOrigin: "center center",
            }}
            className={cn(
              "max-w-none rounded-md will-change-transform",
              panZoom.isOverflowing ? (panZoom.isInteracting ? "cursor-grabbing" : "cursor-grab") : "cursor-zoom-in",
              panZoom.isInteracting
                ? "transition-none"
                : "transition-transform duration-150 ease-out motion-reduce:transition-none"
            )}
          />
        ) : (
          <Spinner className="size-6 text-[#A8A59C]" />
        )}

        {mediaLoading && mediaUrl && (
          <span className="absolute top-3 left-1/2 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-[rgba(243,242,238,0.12)] bg-[#1B1D22] px-3 py-1 text-xs text-[#F3F2EE]">
            <Spinner className="size-3.5" />
            <span>加载中…</span>
          </span>
        )}

        {imageCount > 1 && (
          <>
            <button
              type="button"
              disabled={!canPrev}
              aria-label="上一张图片"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => { e.stopPropagation(); onPrevImage?.() }}
              className="absolute top-1/2 left-4 inline-flex size-11 -translate-y-1/2 items-center justify-center rounded-full border border-[rgba(243,242,238,0.12)] bg-[#1B1D22] text-[#F3F2EE] shadow-[0_18px_44px_rgba(0,0,0,0.55)] transition-colors hover:bg-[#272A32] disabled:opacity-35"
            >
              <ChevronLeftIcon className="size-5" />
            </button>
            <button
              type="button"
              disabled={!canNext}
              aria-label="下一张图片"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => { e.stopPropagation(); onNextImage?.() }}
              className="absolute top-1/2 right-4 inline-flex size-11 -translate-y-1/2 items-center justify-center rounded-full border border-[rgba(243,242,238,0.12)] bg-[#1B1D22] text-[#F3F2EE] shadow-[0_18px_44px_rgba(0,0,0,0.55)] transition-colors hover:bg-[#272A32] disabled:opacity-35"
            >
              <ChevronRightIcon className="size-5" />
            </button>
          </>
        )}
      </div>

      {/* 底部居中实底悬浮控制岛 44px */}
      <div className="flex shrink-0 justify-center px-3 pt-2 pb-[max(18px,env(safe-area-inset-bottom))]">
        <div className="flex h-11 flex-nowrap items-center gap-0.5 rounded-full border border-[rgba(243,242,238,0.12)] bg-[#1B1D22] px-1.5 shadow-[0_18px_44px_rgba(0,0,0,0.55)]">
          <button
            type="button"
            disabled={panZoom.scale <= panZoom.minScale + 0.01}
            aria-label="缩小"
            title="缩小 (-)"
            onClick={panZoom.zoomOut}
            className="inline-flex size-9 items-center justify-center rounded-full text-[#F3F2EE] hover:bg-[rgba(243,242,238,0.11)] disabled:opacity-35 max-sm:size-11"
          >
            <MinusIcon className="size-4" />
          </button>
          <button
            type="button"
            title="点击切换适配 / 1:1 实际大小"
            onClick={panZoom.toggleFitActual}
            className="inline-flex h-8 min-w-[48px] items-center justify-center rounded-full px-1.5 font-mono text-xs font-medium text-[#F3F2EE] tabular-nums hover:bg-[rgba(243,242,238,0.11)] max-sm:min-h-[44px]"
          >
            {panZoom.scalePercent}%
          </button>
          <button
            type="button"
            disabled={panZoom.scale >= IMAGE_ZOOM_MAX - 0.01}
            aria-label="放大"
            title="放大 (+)"
            onClick={panZoom.zoomIn}
            className="inline-flex size-9 items-center justify-center rounded-full text-[#F3F2EE] hover:bg-[rgba(243,242,238,0.11)] disabled:opacity-35 max-sm:size-11"
          >
            <PlusIcon className="size-4" />
          </button>

          <span aria-hidden="true" className="mx-1 hidden h-4 w-px bg-[rgba(243,242,238,0.14)] sm:block" />

          <button
            type="button"
            onClick={panZoom.zoomToFit}
            className={cn(
              "hidden h-8 items-center rounded-full px-2.5 text-xs font-medium whitespace-nowrap transition-colors sm:inline-flex",
              isFit ? "bg-[rgba(243,242,238,0.18)] text-white" : "text-[#F3F2EE] hover:bg-[rgba(243,242,238,0.11)]"
            )}
          >
            适配
          </button>
          <button
            type="button"
            onClick={panZoom.toggleFitActual}
            className={cn(
              "inline-flex h-8 items-center rounded-full px-2.5 font-mono text-xs font-medium whitespace-nowrap transition-colors max-sm:min-h-[44px] max-sm:min-w-[44px] max-sm:justify-center",
              isActual ? "bg-[rgba(243,242,238,0.18)] text-white" : "text-[#F3F2EE] hover:bg-[rgba(243,242,238,0.11)]"
            )}
          >
            1:1
          </button>

          <span aria-hidden="true" className="mx-1 hidden h-4 w-px bg-[rgba(243,242,238,0.14)] sm:block" />

          <button
            type="button"
            aria-label="顺时针旋转"
            title="顺时针旋转 90° (R)"
            onClick={panZoom.rotateClockwise}
            className="inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-xs font-medium whitespace-nowrap text-[#F3F2EE] hover:bg-[rgba(243,242,238,0.11)] max-sm:size-11 max-sm:justify-center max-sm:p-0"
          >
            <RotateCwIcon className="size-3.5" />
            <span className="hidden sm:inline">旋转</span>
          </button>

          <span aria-hidden="true" className="mx-1 hidden h-4 w-px bg-[rgba(243,242,238,0.14)] sm:block" />

          <button
            type="button"
            disabled={downloading}
            aria-label="下载原件"
            title="下载原件"
            onClick={onDownload}
            className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[#F3F2EE] px-3 text-xs font-semibold whitespace-nowrap text-[#141413] hover:opacity-90 disabled:opacity-50 max-sm:size-11 max-sm:justify-center max-sm:p-0"
          >
            {downloading ? <Spinner className="size-3.5" /> : <DownloadIcon className="size-3.5" />}
            <span className="hidden sm:inline">下载原件</span>
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}
