import * as React from "react"
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  MinusIcon,
  PlusIcon,
} from "lucide-react"
import {
  PrecisionBrushCommitPill,
  PrecisionBrushControls,
} from "@/office/precision-edit/precision-brush-bar"
import {
  clampPrecisionZoom,
  computeBoundedCanvasSize,
  computeFittedStageSize,
  getCircleNum,
  getMarkerPinAnchor,
  normalizeBoxFromPoints,
  type NormalizedStroke,
  type PptSlideElementHotspot,
  type PrecisionDraftMarker,
  type PrecisionToolMode,
} from "@/office/precision-edit/precision-edit-types"
import {
  drawStrokesOnOverlayCanvas,
  releaseCanvasMemory,
} from "@/office/precision-edit/precision-mask-canvas"
import { resolveOfficeBrushStrokeColor } from "@/office/precision-edit/precision-brush-stroke"
import { cn } from "@/lib/utils"

interface PrecisionFocusCanvasProps {
  title: string
  workingVersionNum: number
  isPpt: boolean
  pageNo: number
  totalPages: number
  mediaUrl: string
  naturalRatio: number
  onNaturalRatioChange: (ratio: number) => void
  elements: PptSlideElementHotspot[]
  hotspotsSupported: boolean
  toolMode: PrecisionToolMode
  onToolModeChange: (mode: PrecisionToolMode) => void
  brushSizePx: number
  onBrushSizeChange: (sizePx: number) => void
  strokes: NormalizedStroke[]
  onStrokesChange: (next: NormalizedStroke[]) => void
  onCommitBrush: () => void
  markers: PrecisionDraftMarker[]
  activeMarkerId: string
  onSelectMarker: (localId: string) => void
  onAppendMarker: (marker: PrecisionDraftMarker) => void
  nextPinLabel: string
  zoomPct: number
  onZoomChange: (pct: number) => void
  pan: { x: number; y: number }
  onPanChange: (next: { x: number; y: number }) => void
  spaceDown: boolean
  onRequestPageSwitch: (nextPage: number) => void
}

/**
 * 全屏精修焦点画板左 ~72% 受控画布舞台与底部居中实底工具岛。
 * - translate3d/scale 合成层缩放平移（50%~300%）；
 * - P1-2：真实比例无留白舞台，零 object-contain 坐标漂移；
 * - 卸载归零 Canvas 显存。
 */
export function PrecisionFocusCanvas({
  title,
  workingVersionNum,
  isPpt,
  pageNo,
  totalPages,
  mediaUrl,
  naturalRatio,
  onNaturalRatioChange,
  elements,
  hotspotsSupported,
  toolMode,
  onToolModeChange,
  brushSizePx,
  onBrushSizeChange,
  strokes,
  onStrokesChange,
  onCommitBrush,
  markers,
  activeMarkerId,
  onSelectMarker,
  onAppendMarker,
  nextPinLabel,
  zoomPct,
  onZoomChange,
  pan,
  onPanChange,
  spaceDown,
  onRequestPageSwitch,
}: PrecisionFocusCanvasProps) {
  const viewportRef = React.useRef<HTMLDivElement | null>(null)
  const stageRef = React.useRef<HTMLDivElement | null>(null)
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null)
  const activeStrokeRef = React.useRef<NormalizedStroke | null>(null)
  const boxStartRef = React.useRef<{ x: number; y: number } | null>(null)
  const panStartRef = React.useRef<{ cx: number; cy: number; px: number; py: number } | null>(null)

  const [hoveredShapeId, setHoveredShapeId] = React.useState("")
  const [draftBox, setDraftBox] = React.useState<[number, number, number, number] | null>(null)
  const [isPanning, setIsPanning] = React.useState(false)
  const [availBox, setAvailBox] = React.useState({ width: 920, height: 600 })

  // P1-2：实时测量画布可视宽高，保证竖版长图/方图/横图默认 100% 均完整居中无裁切
  React.useEffect(() => {
    const el = viewportRef.current
    if (!el) return
    const measure = () => {
      const r = el.getBoundingClientRect()
      if (r.width > 0 && r.height > 0) {
        setAvailBox({
          width: Math.max(200, r.width - 56),
          height: Math.max(180, r.height - 108),
        })
      }
    }
    measure()
    if (typeof ResizeObserver === "undefined") return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const fittedStage = computeFittedStageSize(availBox.width, availBox.height, naturalRatio)

  React.useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const { width, height } = computeBoundedCanvasSize(naturalRatio)
    canvas.width = width
    canvas.height = height
    drawStrokesOnOverlayCanvas(
      canvas,
      strokes,
      resolveOfficeBrushStrokeColor(),
      activeStrokeRef.current
    )
  }, [naturalRatio, strokes])

  React.useEffect(() => {
    const canvas = canvasRef.current
    return () => releaseCanvasMemory(canvas)
  }, [])

  const getNormalizedPoint = (clientX: number, clientY: number) => {
    const rect = stageRef.current?.getBoundingClientRect()
    if (!rect || rect.width <= 0 || rect.height <= 0) return null
    return {
      x: Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (clientY - rect.top) / rect.height)),
    }
  }

  return (
    <div
      ref={viewportRef}
      onWheel={(e) => {
        if (!(e.ctrlKey || e.metaKey)) return
        e.preventDefault()
        onZoomChange(clampPrecisionZoom(zoomPct + (e.deltaY < 0 ? 15 : -15)))
      }}
      onPointerDown={(e) => {
        if ((spaceDown || e.button === 1) && zoomPct > 100) {
          e.preventDefault()
          setIsPanning(true)
          panStartRef.current = { cx: e.clientX, cy: e.clientY, px: pan.x, py: pan.y }
          e.currentTarget.setPointerCapture(e.pointerId)
        }
      }}
      onPointerMove={(e) => {
        if (isPanning && panStartRef.current) {
          const start = panStartRef.current
          onPanChange({ x: start.px + (e.clientX - start.cx), y: start.py + (e.clientY - start.cy) })
        }
      }}
      onPointerUp={() => {
        setIsPanning(false)
        panStartRef.current = null
      }}
      onPointerCancel={() => {
        setIsPanning(false)
        panStartRef.current = null
      }}
      className={cn(
        "relative flex min-w-0 flex-1 items-center justify-center overflow-hidden px-7 pt-5 pb-[76px]",
        spaceDown && zoomPct > 100 && (isPanning ? "cursor-grabbing" : "cursor-grab")
      )}
    >
      <div
        style={{
          transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoomPct / 100})`,
          willChange: isPanning ? "transform" : undefined,
        }}
        className="flex shrink-0 items-center justify-center"
      >
        <div
          ref={stageRef}
          style={{ width: `${fittedStage.width}px`, height: `${fittedStage.height}px` }}
          onPointerDown={(e) => {
            if (spaceDown || e.button !== 0 || (e.target as HTMLElement).closest("[data-pin-ui]")) {
              return
            }
            if (toolMode === "box") {
              const p = getNormalizedPoint(e.clientX, e.clientY)
              if (!p) return
              boxStartRef.current = p
              setDraftBox([p.x, p.y, 0, 0])
              e.currentTarget.setPointerCapture(e.pointerId)
            } else if (toolMode === "brush" && !isPpt) {
              const p = getNormalizedPoint(e.clientX, e.clientY)
              if (!p) return
              const rect = stageRef.current?.getBoundingClientRect()
              const maxDim = Math.max(rect?.width ?? 760, rect?.height ?? 480)
              activeStrokeRef.current = {
                pts: [p],
                radiusRatio: Math.max(0.008, Math.min(0.12, brushSizePx / 2 / maxDim)),
              }
              if (canvasRef.current) {
                drawStrokesOnOverlayCanvas(
                  canvasRef.current,
                  strokes,
                  resolveOfficeBrushStrokeColor(),
                  activeStrokeRef.current
                )
              }
              e.currentTarget.setPointerCapture(e.pointerId)
            }
          }}
          onPointerMove={(e) => {
            if (toolMode === "box" && boxStartRef.current) {
              const p = getNormalizedPoint(e.clientX, e.clientY)
              if (!p) return
              const s = boxStartRef.current
              setDraftBox([
                Math.min(s.x, p.x),
                Math.min(s.y, p.y),
                Math.abs(p.x - s.x),
                Math.abs(p.y - s.y),
              ])
            } else if (toolMode === "brush" && activeStrokeRef.current) {
              const p = getNormalizedPoint(e.clientX, e.clientY)
              if (!p) return
              activeStrokeRef.current.pts.push(p)
              if (canvasRef.current) {
                drawStrokesOnOverlayCanvas(
                  canvasRef.current,
                  strokes,
                  resolveOfficeBrushStrokeColor(),
                  activeStrokeRef.current
                )
              }
            }
          }}
          onPointerUp={() => {
            if (toolMode === "box" && boxStartRef.current && draftBox) {
              const normalized = normalizeBoxFromPoints(
                draftBox[0],
                draftBox[1],
                draftBox[0] + draftBox[2],
                draftBox[1] + draftBox[3]
              )
              boxStartRef.current = null
              setDraftBox(null)
              if (normalized) {
                onAppendMarker({
                  localId: `mk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                  targetKind: "region_box",
                  ...(isPpt ? { page: pageNo } : {}),
                  elementLabel: "框选区域",
                  bbox: normalized,
                  instruction: "",
                })
              }
            } else if (toolMode === "brush" && activeStrokeRef.current) {
              const done = activeStrokeRef.current
              activeStrokeRef.current = null
              onStrokesChange([...strokes, done])
            }
          }}
          onPointerCancel={() => {
            boxStartRef.current = null
            setDraftBox(null)
            activeStrokeRef.current = null
          }}
          className={cn(
            "office-card-surface relative w-full overflow-visible rounded-2xl bg-[var(--office-card)] select-none",
            !spaceDown && toolMode === "box" && "cursor-crosshair touch-none",
            !spaceDown && toolMode === "brush" && "cursor-cell touch-none"
          )}
        >
          {mediaUrl ? (
            <img
              src={mediaUrl}
              alt={`${title} v${workingVersionNum}`}
              draggable={false}
              onLoad={(e) => {
                const img = e.currentTarget
                if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                  onNaturalRatioChange(img.naturalWidth / img.naturalHeight)
                }
              }}
              className="h-full w-full rounded-2xl object-fill"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center rounded-2xl bg-[var(--office-card-warm)] text-xs text-[var(--office-fg-muted)]">
              正在加载高清画面…
            </div>
          )}

          {isPpt && toolMode === "element" && hotspotsSupported && (
            <div className="absolute inset-0 overflow-hidden rounded-2xl">
              {elements
                .filter((el) => !el.isBackground)
                .map((el) => {
                  const active = hoveredShapeId === el.shapeId
                  return (
                    <button
                      key={el.shapeId}
                      type="button"
                      data-pin-ui
                      onMouseEnter={() => setHoveredShapeId(el.shapeId)}
                      onMouseLeave={() =>
                        setHoveredShapeId((prev) => (prev === el.shapeId ? "" : prev))
                      }
                      onClick={() =>
                        onAppendMarker({
                          localId: `mk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                          targetKind: "ppt_element",
                          page: pageNo,
                          shapeId: el.shapeId,
                          elementLabel: el.label,
                          elementSummary: el.summary,
                          bbox: el.bbox,
                          instruction: "",
                        })
                      }
                      style={{
                        left: `${el.bbox[0] * 100}%`,
                        top: `${el.bbox[1] * 100}%`,
                        width: `${el.bbox[2] * 100}%`,
                        height: `${el.bbox[3] * 100}%`,
                      }}
                      className={cn(
                        "absolute rounded-md transition-colors focus:outline-none",
                        active
                          ? "border-[1.5px] border-dashed border-[var(--office-hotspot-stroke)] bg-[var(--office-hotspot-fill)]"
                          : "border border-transparent hover:border-[var(--office-hotspot-stroke)]"
                      )}
                    >
                      {active && (
                        <span className="pointer-events-none absolute -top-5 left-0 rounded-md bg-[var(--office-primary)] px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap text-[var(--office-primary-fg)]">
                          {el.label}
                        </span>
                      )}
                    </button>
                  )
                })}
            </div>
          )}

          {!isPpt && (
            <canvas
              ref={canvasRef}
              className="pointer-events-none absolute inset-0 h-full w-full rounded-2xl"
            />
          )}

          {draftBox && draftBox[2] > 0.005 && draftBox[3] > 0.005 && (
            <div
              style={{
                left: `${draftBox[0] * 100}%`,
                top: `${draftBox[1] * 100}%`,
                width: `${draftBox[2] * 100}%`,
                height: `${draftBox[3] * 100}%`,
              }}
              className="pointer-events-none absolute rounded-md border-[1.5px] border-dashed border-[var(--office-vermilion)] bg-[var(--office-hotspot-fill)]"
            />
          )}

          {markers.map((m, idx) => {
            const anchor = getMarkerPinAnchor(m)
            const isActive = m.localId === activeMarkerId
            return (
              <React.Fragment key={m.localId}>
                {m.targetKind !== "image_mask" && (
                  <div
                    style={{
                      left: `${m.bbox[0] * 100}%`,
                      top: `${m.bbox[1] * 100}%`,
                      width: `${m.bbox[2] * 100}%`,
                      height: `${m.bbox[3] * 100}%`,
                    }}
                    className={cn(
                      "pointer-events-none absolute rounded-md border-2 border-solid",
                      isActive
                        ? "border-[var(--office-vermilion)] bg-[var(--office-hotspot-fill)]"
                        : "border-[var(--office-hotspot-stroke)] bg-transparent"
                    )}
                  />
                )}
                <button
                  type="button"
                  data-pin-ui
                  aria-label={`定位到第 ${idx + 1} 处标注`}
                  onClick={() => onSelectMarker(m.localId)}
                  style={{ left: `${anchor.leftPct}%`, top: `${anchor.topPct}%` }}
                  className={cn(
                    "absolute z-20 inline-flex size-[22px] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-[var(--office-vermilion-solid)] font-mono text-[11px] font-bold text-white ring-2 ring-white tabular-nums transition-transform",
                    isActive
                      ? "scale-110 shadow-[0_0_0_5px_var(--office-vermilion-soft),0_2px_8px_rgba(0,0,0,0.3)]"
                      : "shadow-[0_2px_8px_rgba(0,0,0,0.28)]"
                  )}
                >
                  {getCircleNum(idx)}
                </button>
              </React.Fragment>
            )
          })}
        </div>
      </div>

      {!isPpt && toolMode === "brush" && strokes.length > 0 && (
        <div className="absolute top-4 right-4 z-30">
          <PrecisionBrushCommitPill
            nextIndexLabel={nextPinLabel}
            onCancel={() => onStrokesChange([])}
            onCommit={onCommitBrush}
          />
        </div>
      )}

      {/* 底部居中实底单行工具岛（P1-2：严格 flex-nowrap 不折两行遮挡画布，零毛玻璃） */}
      <div className="office-card-surface absolute bottom-4 left-1/2 z-30 inline-flex max-w-[calc(100%-24px)] -translate-x-1/2 flex-nowrap items-center gap-1.5 overflow-x-auto rounded-2xl px-2.5 py-1.5 whitespace-nowrap shadow-[var(--office-shadow-lift)]">
        <div className="inline-flex rounded-[10px] bg-[var(--office-secondary)] p-[3px]">
          {(isPpt
            ? [
                ...(hotspotsSupported ? [{ id: "element" as const, label: "点选元素" }] : []),
                { id: "box" as const, label: "框选区域" },
              ]
            : [
                { id: "box" as const, label: "框选区域" },
                { id: "brush" as const, label: "涂抹修改" },
              ]
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => onToolModeChange(opt.id)}
              className={cn(
                "rounded-md px-2.5 py-1 text-xs whitespace-nowrap transition-colors",
                toolMode === opt.id
                  ? "bg-[var(--office-card)] font-semibold text-[var(--office-fg)] shadow-2xs"
                  : "font-medium text-[var(--office-fg-secondary)] hover:text-[var(--office-fg)]"
              )}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {!isPpt && toolMode === "brush" && (
          <>
            <span className="h-4 w-px bg-[var(--office-hairline)]" />
            <PrecisionBrushControls
              brushSizePx={brushSizePx}
              onBrushSizeChange={onBrushSizeChange}
              strokeCount={strokes.length}
              onUndo={() => onStrokesChange(strokes.slice(0, -1))}
              onClear={() => onStrokesChange([])}
            />
          </>
        )}

        <span className="h-4 w-px bg-[var(--office-hairline)]" />

        <div className="inline-flex items-center gap-1 text-xs">
          <button
            type="button"
            aria-label="缩小"
            onClick={() => onZoomChange(clampPrecisionZoom(zoomPct - 20))}
            className="inline-flex size-7 items-center justify-center rounded-lg text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)]"
          >
            <MinusIcon className="size-3.5" />
          </button>
          <span className="w-11 text-center font-mono font-medium tabular-nums">
            {zoomPct}%
          </span>
          <button
            type="button"
            aria-label="放大"
            onClick={() => onZoomChange(clampPrecisionZoom(zoomPct + 20))}
            className="inline-flex size-7 items-center justify-center rounded-lg text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)]"
          >
            <PlusIcon className="size-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              onZoomChange(100)
              onPanChange({ x: 0, y: 0 })
            }}
            className="rounded-lg px-2 py-1 font-medium text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)]"
          >
            适配
          </button>
        </div>

        {isPpt && totalPages > 1 && (
          <>
            <span className="h-4 w-px bg-[var(--office-hairline)]" />
            <div className="inline-flex items-center gap-1 text-xs">
              <button
                type="button"
                disabled={pageNo <= 1}
                onClick={() => onRequestPageSwitch(pageNo - 1)}
                className="inline-flex h-7 items-center rounded-lg px-1.5 font-medium text-[var(--office-fg)] hover:bg-[var(--office-muted)] disabled:opacity-35"
              >
                <ChevronLeftIcon className="size-3.5" />
              </button>
              <span className="px-1 font-mono font-medium tabular-nums">
                P{pageNo} / {totalPages}
              </span>
              <button
                type="button"
                disabled={pageNo >= totalPages}
                onClick={() => onRequestPageSwitch(pageNo + 1)}
                className="inline-flex h-7 items-center rounded-lg px-1.5 font-medium text-[var(--office-fg)] hover:bg-[var(--office-muted)] disabled:opacity-35"
              >
                <ChevronRightIcon className="size-3.5" />
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
