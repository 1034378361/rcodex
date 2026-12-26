import * as React from "react"

export type ImageZoomMode = "fit" | "actual" | "custom"

export const IMAGE_ZOOM_PRESETS = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4] as const
export const IMAGE_ZOOM_MAX = 4
export const IMAGE_PAN_OVERSCROLL_PX = 40
export const IMAGE_PADDING_PX = 16

export function getEffectiveImageSize(
  naturalW: number,
  naturalH: number,
  rotationDeg: number
): { width: number; height: number } {
  const norm = ((rotationDeg % 360) + 360) % 360
  if (norm === 90 || norm === 270) {
    return { width: naturalH, height: naturalW }
  }
  return { width: naturalW, height: naturalH }
}

/** 智能适配缩放比：扣除留白后完整贴合容器，且超小图上限 <= 1 绝不拉糊。 */
export function computeImageFitScale(
  containerW: number,
  containerH: number,
  naturalW: number,
  naturalH: number,
  rotationDeg = 0,
  paddingPx = IMAGE_PADDING_PX
): number {
  if (containerW <= 0 || containerH <= 0 || naturalW <= 0 || naturalH <= 0) return 1
  const availW = Math.max(1, containerW - paddingPx * 2)
  const availH = Math.max(1, containerH - paddingPx * 2)
  const eff = getEffectiveImageSize(naturalW, naturalH, rotationDeg)
  return Math.min(availW / eff.width, availH / eff.height, 1)
}

/** 温和防拖飞边界：未超出可视区强制回中 0；超出时允许 +40px 呼吸余量。 */
export function clampImagePan(
  panX: number,
  panY: number,
  naturalW: number,
  naturalH: number,
  scale: number,
  containerW: number,
  containerH: number,
  rotationDeg = 0
): { x: number; y: number } {
  if (containerW <= 0 || containerH <= 0 || naturalW <= 0 || naturalH <= 0) {
    return { x: 0, y: 0 }
  }
  const eff = getEffectiveImageSize(naturalW, naturalH, rotationDeg)
  const renderedW = eff.width * scale
  const renderedH = eff.height * scale
  const maxX = renderedW > containerW ? (renderedW - containerW) / 2 + IMAGE_PAN_OVERSCROLL_PX : 0
  const maxY = renderedH > containerH ? (renderedH - containerH) / 2 + IMAGE_PAN_OVERSCROLL_PX : 0
  return {
    x: maxX === 0 ? 0 : Math.max(-maxX, Math.min(maxX, panX)),
    y: maxY === 0 ? 0 : Math.max(-maxY, Math.min(maxY, panY)),
  }
}

/** 几何步进并优先吸附清晰档位（25%~400% 与适配比例）。 */
export function stepImageZoomScale(
  current: number,
  fitScale: number,
  direction: "in" | "out"
): number {
  const minScale = Math.min(fitScale, 0.25)
  const stops = Array.from(new Set([...IMAGE_ZOOM_PRESETS, fitScale]))
    .filter((v) => v >= minScale - 1e-4 && v <= IMAGE_ZOOM_MAX + 1e-4)
    .sort((a, b) => a - b)

  if (direction === "in") {
    const nextStop = stops.find((s) => s > current + 0.02)
    return Math.min(IMAGE_ZOOM_MAX, nextStop ?? current * 1.25)
  }
  for (let i = stops.length - 1; i >= 0; i -= 1) {
    if (stops[i]! < current - 0.02) return Math.max(minScale, stops[i]!)
  }
  return Math.max(minScale, current / 1.25)
}

export interface ImagePanZoomController {
  setViewportEl: (el: HTMLDivElement | null) => void
  naturalSize: { w: number; h: number }
  setNaturalSize: (w: number, h: number) => void
  containerSize: { w: number; h: number }
  fitScale: number
  minScale: number
  scale: number
  scalePercent: number
  pan: { x: number; y: number }
  rotation: number
  mode: ImageZoomMode
  isOverflowing: boolean
  isInteracting: boolean
  zoomIn: () => void
  zoomOut: () => void
  zoomToFit: () => void
  zoomToActual: () => void
  toggleFitActual: () => void
  rotateClockwise: () => void
  reset: () => void
  handleDoubleClick: (e: React.MouseEvent<HTMLElement>) => void
  handlePointerDown: (e: React.PointerEvent<HTMLElement>) => void
  handlePointerMove: (e: React.PointerEvent<HTMLElement>) => void
  handlePointerUp: (e: React.PointerEvent<HTMLElement>) => void
}

/**
 * 图片缩放/平移/双击/滚轮(passive:false)/双指 Pinch/90° 旋转纯前端控制 Hook。
 * 全程仅变更单一 transform 合成层参数，无 width/height 布局回流。
 */
export function useImagePanZoom(options?: {
  enabled?: boolean
  paddingPx?: number
}): ImagePanZoomController {
  const enabled = options?.enabled ?? true
  const paddingPx = options?.paddingPx ?? IMAGE_PADDING_PX
  const [viewportNode, setViewportNode] = React.useState<HTMLDivElement | null>(null)
  const setViewportEl = setViewportNode
  const [naturalSize, setNaturalSizeState] = React.useState({ w: 0, h: 0 })
  const [containerSize, setContainerSize] = React.useState({ w: 0, h: 0 })
  const [scale, setScale] = React.useState(1)
  const [pan, setPan] = React.useState({ x: 0, y: 0 })
  const [rotation, setRotation] = React.useState(0)
  const [mode, setMode] = React.useState<ImageZoomMode>("fit")
  const [isInteracting, setIsInteracting] = React.useState(false)

  const stateRef = React.useRef({ scale: 1, pan: { x: 0, y: 0 }, rotation: 0, naturalSize: { w: 0, h: 0 }, containerSize: { w: 0, h: 0 } })
  const pointersRef = React.useRef<Map<number, { x: number; y: number }>>(new Map())
  const dragOriginRef = React.useRef<{ x: number; y: number; panX: number; panY: number } | null>(null)
  const pinchOriginRef = React.useRef<{ dist: number; scale: number } | null>(null)
  const wheelIdleRef = React.useRef<number | null>(null)

  const fitScale = React.useMemo(
    () => computeImageFitScale(containerSize.w, containerSize.h, naturalSize.w, naturalSize.h, rotation, paddingPx),
    [containerSize.h, containerSize.w, naturalSize.h, naturalSize.w, paddingPx, rotation]
  )
  const minScale = Math.min(fitScale, 0.25)

  React.useEffect(() => {
    stateRef.current = { scale, pan, rotation, naturalSize, containerSize }
  }, [containerSize, naturalSize, pan, rotation, scale])

  // 跟踪容器像素尺寸
  React.useEffect(() => {
    const el = viewportNode
    if (!el) return
    const measure = () => {
      const r = el.getBoundingClientRect()
      if (r.width > 0 && r.height > 0) {
        setContainerSize((prev) => (prev.w === r.width && prev.h === r.height ? prev : { w: r.width, h: r.height }))
      }
    }
    measure()
    if (typeof ResizeObserver === "undefined") return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [enabled, viewportNode])

  // fit 模式下跟随容器或旋转变化自动重新贴合居中
  React.useEffect(() => {
    if (mode !== "fit" || naturalSize.w <= 0 || containerSize.w <= 0) return
    setScale(fitScale)
    setPan({ x: 0, y: 0 })
  }, [containerSize.h, containerSize.w, fitScale, mode, naturalSize.w])

  const setNaturalSize = React.useCallback((w: number, h: number) => {
    if (w <= 0 || h <= 0) return
    setNaturalSizeState((prev) => (prev.w === w && prev.h === h ? prev : { w, h }))
  }, [])

  const applyZoomAtClientPoint = React.useCallback(
    (rawNext: number, clientX?: number, clientY?: number, nextMode: ImageZoomMode = "custom") => {
      const cur = stateRef.current
      const f = computeImageFitScale(cur.containerSize.w, cur.containerSize.h, cur.naturalSize.w, cur.naturalSize.h, cur.rotation, paddingPx)
      const clampedScale = Math.max(Math.min(f, 0.25), Math.min(IMAGE_ZOOM_MAX, rawNext))
      const el = viewportNode
      let nextPan = { x: 0, y: 0 }
      if (el && typeof clientX === "number" && typeof clientY === "number" && cur.scale > 0) {
        const rect = el.getBoundingClientRect()
        const ox = clientX - (rect.left + rect.width / 2)
        const oy = clientY - (rect.top + rect.height / 2)
        const ratio = clampedScale / cur.scale
        nextPan = {
          x: ox - (ox - cur.pan.x) * ratio,
          y: oy - (oy - cur.pan.y) * ratio,
        }
      } else if (nextMode === "actual") {
        // 超长竖图切 1:1 时顶部安全对齐，方便从头往下阅览
        const eff = getEffectiveImageSize(cur.naturalSize.w, cur.naturalSize.h, cur.rotation)
        if (eff.height * clampedScale > cur.containerSize.h * 1.4) {
          nextPan = { x: 0, y: (eff.height * clampedScale - cur.containerSize.h) / 2 - paddingPx }
        }
      }
      setMode(nextMode)
      setScale(clampedScale)
      setPan(clampImagePan(nextPan.x, nextPan.y, cur.naturalSize.w, cur.naturalSize.h, clampedScale, cur.containerSize.w, cur.containerSize.h, cur.rotation))
    },
    [paddingPx, viewportNode]
  )

  // 原生 wheel 监听（passive: false + deltaY 限幅 ±120）
  React.useEffect(() => {
    const el = viewportNode
    if (!el || !enabled) return
    const onWheel = (e: WheelEvent) => {
      if (stateRef.current.naturalSize.w <= 0) return
      e.preventDefault()
      e.stopPropagation()
      const delta = Math.max(-120, Math.min(120, e.deltaY))
      const factor = Math.exp(-delta * 0.0028)
      setIsInteracting(true)
      applyZoomAtClientPoint(stateRef.current.scale * factor, e.clientX, e.clientY, "custom")
      if (wheelIdleRef.current) window.clearTimeout(wheelIdleRef.current)
      wheelIdleRef.current = window.setTimeout(() => setIsInteracting(false), 120)
    }
    el.addEventListener("wheel", onWheel, { passive: false })
    return () => {
      el.removeEventListener("wheel", onWheel)
      if (wheelIdleRef.current) window.clearTimeout(wheelIdleRef.current)
    }
  }, [applyZoomAtClientPoint, enabled, viewportNode])

  const reset = React.useCallback(() => {
    setRotation(0)
    setMode("fit")
    setPan({ x: 0, y: 0 })
    setIsInteracting(false)
    const cur = stateRef.current
    const f = computeImageFitScale(cur.containerSize.w, cur.containerSize.h, cur.naturalSize.w, cur.naturalSize.h, 0, paddingPx)
    setScale(f)
  }, [paddingPx])

  const zoomToFit = React.useCallback(() => {
    setMode("fit")
    setPan({ x: 0, y: 0 })
    setScale(fitScale)
  }, [fitScale])

  const zoomToActual = React.useCallback(() => {
    applyZoomAtClientPoint(1, undefined, undefined, "actual")
  }, [applyZoomAtClientPoint])

  const toggleFitActual = React.useCallback(() => {
    if (Math.abs(scale - 1) < 0.02) zoomToFit()
    else zoomToActual()
  }, [scale, zoomToActual, zoomToFit])

  const zoomIn = React.useCallback(() => {
    applyZoomAtClientPoint(stepImageZoomScale(stateRef.current.scale, fitScale, "in"), undefined, undefined, "custom")
  }, [applyZoomAtClientPoint, fitScale])

  const zoomOut = React.useCallback(() => {
    applyZoomAtClientPoint(stepImageZoomScale(stateRef.current.scale, fitScale, "out"), undefined, undefined, "custom")
  }, [applyZoomAtClientPoint, fitScale])

  const rotateClockwise = React.useCallback(() => {
    setRotation((prev) => (prev + 90) % 360)
    setMode("fit")
    setPan({ x: 0, y: 0 })
  }, [])

  const handleDoubleClick = React.useCallback(
    (e: React.MouseEvent<HTMLElement>) => {
      if (!enabled || naturalSize.w <= 0) return
      e.preventDefault()
      if (scale > fitScale * 1.15) zoomToFit()
      else applyZoomAtClientPoint(Math.max(1, fitScale * 2), e.clientX, e.clientY, "custom")
    },
    [applyZoomAtClientPoint, enabled, fitScale, naturalSize.w, scale, zoomToFit]
  )

  const handlePointerDown = React.useCallback((e: React.PointerEvent<HTMLElement>) => {
    if (!enabled || (e.pointerType === "mouse" && e.button !== 0)) return
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pointersRef.current.size === 1) {
      dragOriginRef.current = { x: e.clientX, y: e.clientY, panX: stateRef.current.pan.x, panY: stateRef.current.pan.y }
      e.currentTarget.setPointerCapture?.(e.pointerId)
    } else if (pointersRef.current.size === 2) {
      const pts = Array.from(pointersRef.current.values())
      const dist = Math.hypot(pts[1]!.x - pts[0]!.x, pts[1]!.y - pts[0]!.y)
      pinchOriginRef.current = { dist: Math.max(1, dist), scale: stateRef.current.scale }
      dragOriginRef.current = null
      setIsInteracting(true)
    }
  }, [enabled])

  const handlePointerMove = React.useCallback((e: React.PointerEvent<HTMLElement>) => {
    if (!pointersRef.current.has(e.pointerId)) return
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pointersRef.current.size === 2 && pinchOriginRef.current) {
      const pts = Array.from(pointersRef.current.values())
      const dist = Math.hypot(pts[1]!.x - pts[0]!.x, pts[1]!.y - pts[0]!.y)
      const cx = (pts[0]!.x + pts[1]!.x) / 2
      const cy = (pts[0]!.y + pts[1]!.y) / 2
      applyZoomAtClientPoint((dist / pinchOriginRef.current.dist) * pinchOriginRef.current.scale, cx, cy, "custom")
      return
    }
    const origin = dragOriginRef.current
    if (!origin) return
    const dx = e.clientX - origin.x
    const dy = e.clientY - origin.y
    const cur = stateRef.current
    const eff = getEffectiveImageSize(cur.naturalSize.w, cur.naturalSize.h, cur.rotation)
    if (eff.width * cur.scale <= cur.containerSize.w + 1 && eff.height * cur.scale <= cur.containerSize.h + 1) return
    setIsInteracting(true)
    setPan(clampImagePan(origin.panX + dx, origin.panY + dy, cur.naturalSize.w, cur.naturalSize.h, cur.scale, cur.containerSize.w, cur.containerSize.h, cur.rotation))
  }, [applyZoomAtClientPoint])

  const handlePointerUp = React.useCallback((e: React.PointerEvent<HTMLElement>) => {
    pointersRef.current.delete(e.pointerId)
    if (pointersRef.current.size < 2) pinchOriginRef.current = null
    if (pointersRef.current.size === 0) {
      dragOriginRef.current = null
      setIsInteracting(false)
    }
  }, [])

  const eff = getEffectiveImageSize(naturalSize.w, naturalSize.h, rotation)
  const isOverflowing =
    naturalSize.w > 0 &&
    containerSize.w > 0 &&
    (eff.width * scale > containerSize.w + 1 || eff.height * scale > containerSize.h + 1)

  return {
    setViewportEl,
    naturalSize,
    setNaturalSize,
    containerSize,
    fitScale,
    minScale,
    scale,
    scalePercent: Math.round(scale * 100),
    pan,
    rotation,
    mode,
    isOverflowing,
    isInteracting,
    zoomIn,
    zoomOut,
    zoomToFit,
    zoomToActual,
    toggleFitActual,
    rotateClockwise,
    reset,
    handleDoubleClick,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
  }
}
