import * as React from "react"
import { Maximize2Icon, SendIcon, XIcon } from "lucide-react"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import {
  PrecisionBrushCommitPill,
} from "@/office/precision-edit/precision-brush-bar"
import {
  fetchPptSlideElements,
  fetchPrecisionEditCapabilities,
  preparePrecisionEdit,
} from "@/office/precision-edit/precision-edit-api"
import {
  computeBoundedCanvasSize,
  computeClampedPopoverPosition,
  computeStrokesBounds,
  getMarkerPinAnchor,
  normalizeBoxFromPoints,
  PRECISION_MAX_INSTRUCTION_LEN,
  sanitizePrecisionError,
  type NormalizedStroke,
  type PptSlideElementHotspot,
  type PrecisionDraftMarker,
  type PrecisionEditContext,
  type PrecisionImageEditMode,
  type PrecisionToolMode,
} from "@/office/precision-edit/precision-edit-types"
import {
  drawStrokesOnOverlayCanvas,
  exportStrokesToMaskPngBase64,
  releaseCanvasMemory,
} from "@/office/precision-edit/precision-mask-canvas"
import { resolveOfficeBrushStrokeColor } from "@/office/precision-edit/precision-brush-stroke"
import { cn } from "@/lib/utils"

interface PrecisionInlineOverlayProps {
  artifactId: string
  isPpt: boolean
  page: number
  toolMode: PrecisionToolMode
  onToolModeChange: (mode: PrecisionToolMode) => void
  brushSizePx: number
  strokes: NormalizedStroke[]
  onStrokesChange: (next: NormalizedStroke[]) => void
  mediaUrl: string
  mediaAlt: string
  aspectRatioHint?: number
  onAspectRatioChange?: (ratio: number) => void
  onFallbackReason?: (msg: string) => void
  context?: PrecisionEditContext
  onExpandToFocus: (initialMarker?: PrecisionDraftMarker | null) => void
  onRequestExit: () => void
  onSubmittedSuccess?: () => void
  /** 向父舞台上报是否存在未发送的笔迹、选区或文字草稿，供切文件/收起防误触拦截。 */
  onDirtyChange?: (dirty: boolean) => void
}

/**
 * 预览舞台原位「选中微调」交互层（严格仅在桌面端 >=1024px 且用户显式开启微调态时挂载）。
 * - P1-2：以真实 slideAspectRatio / naturalWidth:naturalHeight 锁定无留白内容矩形，杜绝 object-contain 漂移；
 * - 滚轮事件透传给外层竖向连看容器，绝不干扰正常浏览。
 */
export function PrecisionInlineOverlay({
  artifactId,
  isPpt,
  page,
  toolMode,
  onToolModeChange,
  brushSizePx,
  strokes,
  onStrokesChange,
  mediaUrl,
  mediaAlt,
  aspectRatioHint,
  onAspectRatioChange,
  onFallbackReason,
  context,
  onExpandToFocus,
  onRequestExit,
  onSubmittedSuccess,
  onDirtyChange,
}: PrecisionInlineOverlayProps) {
  const stageRef = React.useRef<HTMLDivElement | null>(null)
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null)
  const activeStrokeRef = React.useRef<NormalizedStroke | null>(null)
  const dragStartRef = React.useRef<{ x: number; y: number } | null>(null)

  const [elements, setElements] = React.useState<PptSlideElementHotspot[]>([])
  const [elementsLoaded, setElementsLoaded] = React.useState(!isPpt)
  const [hoveredShapeId, setHoveredShapeId] = React.useState("")
  const [naturalRatio, setNaturalRatio] = React.useState(aspectRatioHint || (isPpt ? 16 / 9 : 4 / 3))
  const [stageSize, setStageSize] = React.useState({ width: 640, height: 360 })
  const [draftBox, setDraftBox] = React.useState<[number, number, number, number] | null>(null)
  const [selectedMarker, setSelectedMarker] = React.useState<PrecisionDraftMarker | null>(null)
  const [quickText, setQuickText] = React.useState("")
  const [submitting, setSubmitting] = React.useState(false)
  const [imageEditMode, setImageEditMode] = React.useState<PrecisionImageEditMode>("inpaint_ready")
  const [confirmFallbackOpen, setConfirmFallbackOpen] = React.useState(false)

  // 上报未发送标注/草稿脏态，防止切文件、收起或关闭时静默丢稿
  const isDirty = Boolean(selectedMarker || quickText.trim() || strokes.length > 0)
  React.useEffect(() => {
    onDirtyChange?.(isDirty)
  }, [isDirty, onDirtyChange])
  React.useEffect(() => {
    return () => {
      onDirtyChange?.(false)
    }
  }, [onDirtyChange])

  // 拉取 PPT 热区与修图能力
  React.useEffect(() => {
    if (!isPpt) {
      setElements([])
      setElementsLoaded(true)
      return
    }
    const ac = new AbortController()
    setElementsLoaded(false)
    void fetchPptSlideElements(artifactId, page, ac.signal).then((resp) => {
      if (ac.signal.aborted) return
      if (resp && resp.supportsElementHotspots && resp.elements.length > 0) {
        setElements(resp.elements)
        if (resp.slideAspectRatio > 0.1) {
          setNaturalRatio(resp.slideAspectRatio)
          onAspectRatioChange?.(resp.slideAspectRatio)
        }
        onFallbackReason?.("")
      } else {
        setElements([])
        onToolModeChange("box")
        onFallbackReason?.("拖框圈出要修改的区域")
      }
      setElementsLoaded(true)
    })
    return () => ac.abort()
  }, [artifactId, isPpt, page, onAspectRatioChange, onFallbackReason, onToolModeChange])

  React.useEffect(() => {
    if (isPpt) return
    const ac = new AbortController()
    void fetchPrecisionEditCapabilities(artifactId, ac.signal).then((caps) => {
      if (!ac.signal.aborted) setImageEditMode(caps.imageEditMode)
    })
    return () => ac.abort()
  }, [artifactId, isPpt])

  // 涂抹 Canvas 逻辑尺寸固定 <= 1024px，卸载归零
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

  // 实时跟踪舞台容器像素宽高，供气泡边界防碰撞定位（P1-1）
  React.useEffect(() => {
    const el = stageRef.current
    if (!el) return
    const measure = () => {
      const r = el.getBoundingClientRect()
      if (r.width > 0 && r.height > 0) {
        setStageSize({ width: r.width, height: r.height })
      }
    }
    measure()
    if (typeof ResizeObserver === "undefined") return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [naturalRatio])

  // Esc 优先撤未发选区，无选区则退出微调
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return
      if (selectedMarker || strokes.length > 0) {
        setSelectedMarker(null)
        setQuickText("")
        onStrokesChange([])
      } else {
        onRequestExit()
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onRequestExit, onStrokesChange, selectedMarker, strokes.length])

  const getNormalizedPoint = (clientX: number, clientY: number) => {
    const rect = stageRef.current?.getBoundingClientRect()
    if (!rect || rect.width <= 0 || rect.height <= 0) return null
    return {
      x: Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (clientY - rect.top) / rect.height)),
    }
  }

  const commitBrushStrokes = () => {
    const bounds = computeStrokesBounds(strokes)
    if (!bounds) return
    setSelectedMarker({
      localId: `mk_${Date.now()}`,
      targetKind: "image_mask",
      elementLabel: "涂抹修改区域",
      bbox: bounds.bbox,
      strokes: strokes.slice(),
      instruction: "",
    })
    setQuickText("")
  }

  const doSubmitQuickEdit = async () => {
    if (!selectedMarker || submitting) return
    const clean = quickText.trim()
    if (!clean) {
      toast.add({ title: "请先输入修改意见", type: "warning" })
      return
    }
    if (!isPpt && imageEditMode === "agent_regen_fallback" && !confirmFallbackOpen) {
      setConfirmFallbackOpen(true)
      return
    }
    setConfirmFallbackOpen(false)
    if (!context?.onSubmitPrepared) {
      onExpandToFocus({ ...selectedMarker, instruction: clean })
      return
    }
    setSubmitting(true)
    try {
      const maskPngBase64 =
        selectedMarker.targetKind === "image_mask" && selectedMarker.strokes?.length
          ? exportStrokesToMaskPngBase64(selectedMarker.strokes, naturalRatio)
          : undefined
      const prepared = await preparePrecisionEdit(artifactId, {
        targetScope: context.scope,
        botId: context.botId,
        groupId: context.groupId,
        markers: [
          {
            index: 1,
            targetKind: selectedMarker.targetKind,
            ...(isPpt ? { page } : {}),
            ...(selectedMarker.shapeId ? { shapeId: selectedMarker.shapeId } : {}),
            elementLabel: selectedMarker.elementLabel,
            ...(selectedMarker.elementSummary
              ? { elementSummary: selectedMarker.elementSummary }
              : {}),
            bbox: selectedMarker.bbox,
            ...(maskPngBase64 ? { maskPngBase64 } : {}),
            instruction: clean,
          },
        ],
      })
      const ok = await context.onSubmitPrepared(prepared, {
        scope: context.scope,
        botId: context.botId,
        groupId: context.groupId,
      })
      if (ok) {
        setSelectedMarker(null)
        setQuickText("")
        onStrokesChange([])
        onSubmittedSuccess?.()
        onRequestExit()
      }
    } catch (err) {
      toast.add({
        title: sanitizePrecisionError(err instanceof Error ? err.message : ""),
        type: "warning",
      })
    } finally {
      setSubmitting(false)
    }
  }

  const pinAnchor = selectedMarker ? getMarkerPinAnchor(selectedMarker) : null
  const popPos = pinAnchor
    ? computeClampedPopoverPosition({
        containerWidth: stageSize.width,
        containerHeight: stageSize.height,
        anchorLeftPct: pinAnchor.leftPct,
        anchorTopPct: pinAnchor.topPct,
        popoverHeight: confirmFallbackOpen ? 204 : 156,
      })
    : null

  return (
    <div className="relative flex w-full flex-col items-center">
      {/* P1-2：严格无留白等比内容容器，保证所有叠加层与图片像素 1:1 对齐 */}
      <div
        ref={stageRef}
        style={{ aspectRatio: String(naturalRatio) }}
        onPointerDown={(e) => {
          if (e.button !== 0 || (e.target as HTMLElement).closest("[data-precision-ui]")) return
          if (toolMode === "box") {
            const p = getNormalizedPoint(e.clientX, e.clientY)
            if (!p) return
            dragStartRef.current = p
            setDraftBox([p.x, p.y, 0, 0])
            e.currentTarget.setPointerCapture(e.pointerId)
          } else if (toolMode === "brush" && !isPpt) {
            const p = getNormalizedPoint(e.clientX, e.clientY)
            if (!p) return
            const rect = stageRef.current?.getBoundingClientRect()
            const maxDim = Math.max(rect?.width ?? 640, rect?.height ?? 360)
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
          if (toolMode === "box" && dragStartRef.current) {
            const p = getNormalizedPoint(e.clientX, e.clientY)
            if (!p) return
            const s = dragStartRef.current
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
          if (toolMode === "box" && dragStartRef.current && draftBox) {
            const normalized = normalizeBoxFromPoints(
              draftBox[0],
              draftBox[1],
              draftBox[0] + draftBox[2],
              draftBox[1] + draftBox[3]
            )
            dragStartRef.current = null
            setDraftBox(null)
            if (normalized) {
              setSelectedMarker({
                localId: `mk_${Date.now()}`,
                targetKind: "region_box",
                ...(isPpt ? { page } : {}),
                elementLabel: "框选区域",
                bbox: normalized,
                instruction: "",
              })
              setQuickText("")
            }
          } else if (toolMode === "brush" && activeStrokeRef.current) {
            const done = activeStrokeRef.current
            activeStrokeRef.current = null
            onStrokesChange([...strokes, done])
          }
        }}
        onPointerCancel={() => {
          dragStartRef.current = null
          setDraftBox(null)
          activeStrokeRef.current = null
        }}
        className={cn(
          "office-card-surface relative w-full overflow-visible rounded-2xl bg-[var(--office-card)] select-none",
          toolMode === "box" && "cursor-crosshair touch-none",
          toolMode === "brush" && "cursor-cell touch-none"
        )}
      >
        {mediaUrl ? (
          <img
            src={mediaUrl}
            alt={mediaAlt}
            draggable={false}
            onLoad={(e) => {
              const img = e.currentTarget
              if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                const ratio = img.naturalWidth / img.naturalHeight
                setNaturalRatio(ratio)
                onAspectRatioChange?.(ratio)
              }
            }}
            className="h-full w-full rounded-2xl object-fill"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center rounded-2xl bg-[var(--office-card-warm)] text-xs text-[var(--office-fg-muted)]">
            正在准备当前画面…
          </div>
        )}

        {/* PPT 结构化元素热区层 */}
        {isPpt && toolMode === "element" && elementsLoaded && (
          <div className="absolute inset-0 overflow-hidden rounded-2xl">
            {elements
              .filter((el) => !el.isBackground)
              .map((el) => {
                const isSelected = selectedMarker?.shapeId === el.shapeId
                const isHovered = hoveredShapeId === el.shapeId
                return (
                  <button
                    key={el.shapeId}
                    type="button"
                    data-precision-ui
                    onMouseEnter={() => setHoveredShapeId(el.shapeId)}
                    onMouseLeave={() => setHoveredShapeId((prev) => (prev === el.shapeId ? "" : prev))}
                    onClick={() => {
                      setSelectedMarker({
                        localId: `mk_${Date.now()}`,
                        targetKind: "ppt_element",
                        page,
                        shapeId: el.shapeId,
                        elementLabel: el.label,
                        elementSummary: el.summary,
                        bbox: el.bbox,
                        instruction: "",
                      })
                      setQuickText("")
                    }}
                    style={{
                      left: `${el.bbox[0] * 100}%`,
                      top: `${el.bbox[1] * 100}%`,
                      width: `${el.bbox[2] * 100}%`,
                      height: `${el.bbox[3] * 100}%`,
                    }}
                    className={cn(
                      "absolute rounded-md transition-colors focus:outline-none",
                      isSelected
                        ? "border-2 border-solid border-[var(--office-vermilion)] bg-[var(--office-hotspot-fill)]"
                        : isHovered
                          ? "border-[1.5px] border-dashed border-[var(--office-hotspot-stroke)] bg-[var(--office-hotspot-fill)]"
                          : "border border-transparent hover:border-[var(--office-hotspot-stroke)]"
                    )}
                  >
                    {(isHovered || isSelected) && (
                      <span className="pointer-events-none absolute -top-5 left-0 rounded-md bg-[var(--office-primary)] px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap text-[var(--office-primary-fg)]">
                        {el.label}
                      </span>
                    )}
                  </button>
                )
              })}
          </div>
        )}

        {/* 图片涂抹层 */}
        {!isPpt && (toolMode === "brush" || strokes.length > 0) && (
          <canvas
            ref={canvasRef}
            className="pointer-events-none absolute inset-0 h-full w-full rounded-2xl"
          />
        )}

        {/* 临时框选虚线框 */}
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

        {/* 已锁定选区高亮与朱砂圆标 ① */}
        {selectedMarker && pinAnchor && (
          <>
            {selectedMarker.targetKind === "region_box" && (
              <div
                style={{
                  left: `${selectedMarker.bbox[0] * 100}%`,
                  top: `${selectedMarker.bbox[1] * 100}%`,
                  width: `${selectedMarker.bbox[2] * 100}%`,
                  height: `${selectedMarker.bbox[3] * 100}%`,
                }}
                className="pointer-events-none absolute rounded-md border-2 border-solid border-[var(--office-vermilion)] bg-[var(--office-hotspot-fill)]"
              />
            )}
            <span
              style={{ left: `${pinAnchor.leftPct}%`, top: `${pinAnchor.topPct}%` }}
              className="pointer-events-none absolute z-10 inline-flex size-[22px] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-[var(--office-vermilion-solid)] font-mono text-[11px] font-bold text-white ring-2 ring-white shadow-[0_2px_8px_rgba(0,0,0,0.28)]"
            >
              ①
            </span>
          </>
        )}

        {/* 图片涂抹多笔聚合浮胶囊 */}
        {!isPpt && toolMode === "brush" && strokes.length > 0 && !selectedMarker && (
          <div data-precision-ui className="absolute top-3 right-3 z-20">
            <PrecisionBrushCommitPill
              nextIndexLabel="①"
              onCancel={() => onStrokesChange([])}
              onCommit={commitBrushStrokes}
            />
          </div>
        )}

        {/* 原位微调气泡（P1-1：像素级边界防碰撞，永不右溢出或被裁切；唯一实底主按钮） */}
        {selectedMarker && pinAnchor && popPos && (
          <div
            data-precision-ui
            style={{
              width: `${popPos.width}px`,
              left: `${popPos.left}px`,
              top: `${popPos.top}px`,
            }}
            className="office-card-surface absolute z-30 rounded-2xl p-3 shadow-[var(--office-shadow-lift)]"
          >
            <div className="mb-2 flex items-center justify-between gap-2 text-xs">
              <span className="truncate font-semibold text-[var(--office-fg)]">
                已选：{selectedMarker.elementLabel}
              </span>
              <button
                type="button"
                aria-label="取消选中"
                onClick={() => {
                  setSelectedMarker(null)
                  setQuickText("")
                  onStrokesChange([])
                }}
                className="inline-flex size-5 items-center justify-center rounded-md text-[var(--office-fg-muted)] hover:bg-[var(--office-muted)]"
              >
                <XIcon className="size-3.5" />
              </button>
            </div>

            {confirmFallbackOpen ? (
              <div className="space-y-2.5">
                <p className="rounded-xl bg-[var(--warning-soft)] px-2.5 py-2 text-[11px] leading-relaxed text-[var(--warning-foreground)]">
                  当前将把选区位置交给数字员工重新生成，可能轻微影响周边细节，原图会完好保留为历史版本。
                </p>
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmFallbackOpen(false)}
                    className="rounded-full bg-[var(--office-secondary)] px-3 py-1.5 text-xs font-medium text-[var(--office-fg)]"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void doSubmitQuickEdit()}
                    className="rounded-full bg-[var(--office-primary)] px-3.5 py-1.5 text-xs font-semibold text-[var(--office-primary-fg)]"
                  >
                    继续生成
                  </button>
                </div>
              </div>
            ) : (
              <>
                <textarea
                  rows={2}
                  autoFocus
                  maxLength={PRECISION_MAX_INSTRUCTION_LEN}
                  value={quickText}
                  onChange={(e) => setQuickText(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                      e.preventDefault()
                      void doSubmitQuickEdit()
                    }
                  }}
                  placeholder="输入想怎么改，如：字号放大、结论先行…"
                  className="w-full resize-none rounded-xl bg-[var(--office-muted)] px-3 py-2 text-[13px] leading-[1.5] text-[var(--office-fg)] placeholder:text-[var(--office-fg-muted)] focus:ring-1 focus:ring-[var(--office-vermilion)]/60 focus:outline-none"
                />
                <div className="mt-2.5 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      onExpandToFocus({ ...selectedMarker, instruction: quickText })
                    }
                    className="inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-xs font-medium text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)]"
                  >
                    <Maximize2Icon className="size-3.5" />
                    <span>展开画板打多标</span>
                  </button>
                  <button
                    type="button"
                    disabled={submitting || !quickText.trim()}
                    onClick={() => void doSubmitQuickEdit()}
                    className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--office-primary)] px-3.5 text-xs font-semibold text-[var(--office-primary-fg)] hover:opacity-90 disabled:opacity-45"
                  >
                    {submitting ? <Spinner className="size-3.5" /> : <SendIcon className="size-3" />}
                    <span>发送修改</span>
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
