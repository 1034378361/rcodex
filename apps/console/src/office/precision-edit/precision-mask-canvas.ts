import {
  computeBoundedCanvasSize,
  PRECISION_MAX_MASK_BYTES,
  type NormalizedStroke,
} from "@/office/precision-edit/precision-edit-types"

/**
 * 涂抹蒙版离屏栅格化与显存归零工具。
 * - 编辑态仅保存轻量矢量 strokes[]；仅在提交瞬间按需栅格化为黑白二值 PNG；
 * - P1-1：按 1024 -> 768 -> 512 阶梯自动降采样，确保解码体积 <= 512 KB/张；
 * - 导出或销毁时立即将 canvas.width / height 归零，向 Chromium 释放 GPU 纹理内存。
 */

export function releaseCanvasMemory(canvas: HTMLCanvasElement | null | undefined): void {
  if (!canvas) return
  try {
    const ctx = canvas.getContext("2d")
    if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height)
    canvas.width = 0
    canvas.height = 0
  } catch {
    // 忽略无上下文环境
  }
}

export function drawStrokesOnOverlayCanvas(
  canvas: HTMLCanvasElement,
  strokes: readonly NormalizedStroke[],
  strokeColor: string,
  activeStroke?: NormalizedStroke | null
): void {
  const ctx = canvas.getContext("2d")
  if (!ctx) return
  const w = canvas.width
  const h = canvas.height
  ctx.clearRect(0, 0, w, h)
  const maxEdge = Math.max(w, h)
  const list = activeStroke ? [...strokes, activeStroke] : strokes
  if (list.length === 0) return

  ctx.save()
  ctx.strokeStyle = strokeColor
  ctx.fillStyle = strokeColor
  ctx.lineCap = "round"
  ctx.lineJoin = "round"

  for (const s of list) {
    if (s.pts.length === 0) continue
    const lineW = Math.max(4, s.radiusRatio * 2 * maxEdge)
    ctx.lineWidth = lineW
    if (s.pts.length === 1) {
      const p = s.pts[0]!
      ctx.beginPath()
      ctx.arc(p.x * w, p.y * h, lineW / 2, 0, Math.PI * 2)
      ctx.fill()
      continue
    }
    ctx.beginPath()
    ctx.moveTo(s.pts[0]!.x * w, s.pts[0]!.y * h)
    for (let i = 1; i < s.pts.length; i++) {
      ctx.lineTo(s.pts[i]!.x * w, s.pts[i]!.y * h)
    }
    ctx.stroke()
  }
  ctx.restore()
}

function estimateBase64Bytes(dataUrl: string): number {
  const idx = dataUrl.indexOf(",")
  const b64 = idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl
  const pad = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0
  return Math.max(0, Math.floor((b64.length * 3) / 4) - pad)
}

/** 将矢量笔触导出为黑白二值 PNG Base64（黑底保留、白笔修改）。 */
export function exportStrokesToMaskPngBase64(
  strokes: readonly NormalizedStroke[],
  aspectRatio: number
): string {
  if (strokes.length === 0 || typeof document === "undefined") {
    throw new Error("请先在图片上涂抹需要修改的区域")
  }

  const ladder = [1024, 768, 512]
  const canvas = document.createElement("canvas")
  try {
    for (const maxEdge of ladder) {
      const { width, height } = computeBoundedCanvasSize(aspectRatio, maxEdge)
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext("2d")
      if (!ctx) throw new Error("当前浏览器暂不支持绘制选区，请改用框选区域")

      ctx.fillStyle = "#000000"
      ctx.fillRect(0, 0, width, height)
      ctx.strokeStyle = "#FFFFFF"
      ctx.fillStyle = "#FFFFFF"
      ctx.lineCap = "round"
      ctx.lineJoin = "round"

      for (const s of strokes) {
        if (s.pts.length === 0) continue
        const lineW = Math.max(4, s.radiusRatio * 2 * maxEdge)
        ctx.lineWidth = lineW
        if (s.pts.length === 1) {
          const p = s.pts[0]!
          ctx.beginPath()
          ctx.arc(p.x * width, p.y * height, lineW / 2, 0, Math.PI * 2)
          ctx.fill()
          continue
        }
        ctx.beginPath()
        ctx.moveTo(s.pts[0]!.x * width, s.pts[0]!.y * height)
        for (let i = 1; i < s.pts.length; i++) {
          ctx.lineTo(s.pts[i]!.x * width, s.pts[i]!.y * height)
        }
        ctx.stroke()
      }

      const dataUrl = canvas.toDataURL("image/png")
      if (estimateBase64Bytes(dataUrl) <= PRECISION_MAX_MASK_BYTES || maxEdge === 512) {
        return dataUrl
      }
    }
    throw new Error("涂抹区域过大，请缩小涂抹范围后重试")
  } finally {
    releaseCanvasMemory(canvas)
  }
}
