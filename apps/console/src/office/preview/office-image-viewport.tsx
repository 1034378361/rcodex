import * as React from "react"
import { ExpandIcon } from "lucide-react"
import { Spinner } from "@/components/ui/spinner"
import type { ImagePanZoomController } from "@/office/preview/use-image-pan-zoom"
import { cn } from "@/lib/utils"

interface OfficeImageViewportProps {
  mediaUrl: string
  mediaLoading: boolean
  alt: string
  panZoom: ImagePanZoomController
  onOpenLightbox: () => void
}

const CHECKER_BG_STYLE = {
  backgroundImage:
    "linear-gradient(45deg, rgba(128,128,128,0.06) 25%, transparent 25%), linear-gradient(-45deg, rgba(128,128,128,0.06) 25%, transparent 25%), linear-gradient(45deg, transparent 75%, rgba(128,128,128,0.06) 75%), linear-gradient(-45deg, transparent 75%, rgba(128,128,128,0.06) 75%)",
  backgroundSize: "16px 16px",
  backgroundPosition: "0 0, 0 8px, 8px -8px, -8px 0px",
} as const

/**
 * 原位自适应图片交互画布（彻底替代原 max-h-[460px] 矮盒子）：
 * 单一 transform: translate3d/scale/rotate 合成层渲染，零 width/height 回流。
 */
export function OfficeImageViewport({
  mediaUrl,
  mediaLoading,
  alt,
  panZoom,
  onOpenLightbox,
}: OfficeImageViewportProps) {
  const { setViewportEl } = panZoom
  const [viewportNode, setViewportNode] = React.useState<HTMLDivElement | null>(null)

  React.useEffect(() => {
    setViewportEl(viewportNode)
    return () => setViewportEl(null)
  }, [setViewportEl, viewportNode])

  if (mediaLoading && !mediaUrl) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center bg-[var(--office-bg)]">
        <Spinner className="size-5 text-[var(--office-fg-muted)]" />
      </div>
    )
  }

  if (!mediaUrl) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center bg-[var(--office-bg)] p-6 text-center text-xs text-[var(--office-fg-muted)]">
        图片预览暂不可用，请点击上方下载原件查看。
      </div>
    )
  }

  const cursorCls = panZoom.isOverflowing
    ? panZoom.isInteracting
      ? "cursor-grabbing"
      : "cursor-grab"
    : "cursor-zoom-in"

  return (
    <div
      ref={setViewportNode}
      onDoubleClick={panZoom.handleDoubleClick}
      onPointerDown={panZoom.handlePointerDown}
      onPointerMove={panZoom.handlePointerMove}
      onPointerUp={panZoom.handlePointerUp}
      onPointerCancel={panZoom.handlePointerUp}
      className={cn(
        "group/img relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-[var(--office-bg)] p-3 select-none",
        panZoom.isOverflowing && "touch-none",
        cursorCls
      )}
    >
      <img
        src={mediaUrl}
        alt={alt}
        draggable={false}
        onLoad={(e) => {
          const img = e.currentTarget
          if (img.naturalWidth > 0 && img.naturalHeight > 0) {
            panZoom.setNaturalSize(img.naturalWidth, img.naturalHeight)
          }
        }}
        style={{
          ...CHECKER_BG_STYLE,
          transform: `translate3d(${panZoom.pan.x}px, ${panZoom.pan.y}px, 0) scale(${panZoom.scale}) rotate(${panZoom.rotation}deg)`,
          transformOrigin: "center center",
        }}
        className={cn(
          "max-w-none rounded-lg will-change-transform",
          panZoom.isInteracting
            ? "transition-none"
            : "transition-transform duration-150 ease-out motion-reduce:transition-none"
        )}
      />

      {/* 右上悬停轻量全屏微钮（实底无模糊） */}
      <button
        type="button"
        aria-label="全屏查看"
        title="全屏查看"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation()
          onOpenLightbox()
        }}
        className="office-card-surface absolute top-3 right-3 inline-flex size-8 items-center justify-center rounded-lg text-[var(--office-fg-secondary)] opacity-0 shadow-[var(--office-shadow-lift)] transition-opacity hover:text-[var(--office-fg)] focus-visible:opacity-100 group-hover/img:opacity-100 max-sm:size-11 max-sm:opacity-100"
      >
        <ExpandIcon className="size-4" />
      </button>

      {mediaLoading && (
        <span className="office-card-surface absolute right-3 bottom-3 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] text-[var(--office-fg-muted)] shadow-xs">
          <Spinner className="size-3" />
          <span>切换中…</span>
        </span>
      )}
    </div>
  )
}
