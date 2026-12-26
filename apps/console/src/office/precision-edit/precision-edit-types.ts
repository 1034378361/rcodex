/**
 * 办公模式「图片与 PPT 选中微调」共享类型与纯函数（零 React / 路径别名依赖，可供 Node 单测直引）。
 */

export const PRECISION_MAX_MARKERS = 8
export const PRECISION_MAX_INSTRUCTION_LEN = 200
export const PRECISION_COUNT_WARN_THRESHOLD = 160
export const PRECISION_MAX_MASK_BYTES = 512 * 1024 // P1-1：前端导出目标 <= 512 KB/张（服务端宽容上限 1 MB / 总包 16 MB）
export const PRECISION_CANVAS_MAX_EDGE = 1024
export const PRECISION_MIN_BOX_SIZE = 0.008
export const PRECISION_ZOOM_MIN = 50
export const PRECISION_ZOOM_MAX = 300
export const PRECISION_CIRCLE_NUMS = ["①", "②", "③", "④", "⑤", "⑥", "⑦", "⑧"] as const

export const PRECISION_BRUSH_PRESETS = [
  { id: "sm", label: "小", sizePx: 14 },
  { id: "md", label: "中", sizePx: 28 },
  { id: "lg", label: "大", sizePx: 46 },
] as const

export type PptElementKind =
  | "title"
  | "text"
  | "image"
  | "table"
  | "chart"
  | "shape"
  | "group"

export type PrecisionTargetKind = "ppt_element" | "region_box" | "image_mask"
export type PrecisionTargetScope = "taskbot" | "botgroup" | "handoff_draft"
export type PrecisionToolMode = "element" | "box" | "brush"
export type PrecisionImageEditMode = "inpaint_ready" | "agent_regen_fallback"

export interface PptSlideElementHotspot {
  shapeId: string
  kind: PptElementKind
  label: string
  summary: string
  bbox: [number, number, number, number]
  isBackground?: boolean
}

export interface PptSlideElementsResponse {
  ok: true
  artifactId: string
  versionHash: string
  page: number
  slideAspectRatio: number
  supportsElementHotspots: boolean
  fallbackMode: "element_and_box" | "region_box"
  elements: PptSlideElementHotspot[]
}

export interface PrecisionEditCapabilities {
  imageEditConfigured: boolean
  imageEditMode: PrecisionImageEditMode
  artifactId?: string
  category?: string
  supportsElementHotspots?: boolean
  fallbackMode?: "element_and_box" | "region_box"
}

export interface NormalizedStroke {
  /** 归一化画布点集（0..1，天然与任何缩放/DPI 无关） */
  pts: Array<{ x: number; y: number }>
  /** 相对画布长边的笔刷直径比例（0.005..0.18） */
  radiusRatio: number
}

export interface PrecisionDraftMarker {
  localId: string
  targetKind: PrecisionTargetKind
  page?: number
  shapeId?: string
  elementLabel: string
  elementSummary?: string
  bbox: [number, number, number, number]
  /** 仅 image_mask：轻量化矢量笔触（禁止在 state 中长期存 ImageData/Base64） */
  strokes?: NormalizedStroke[]
  instruction: string
}

export interface PrecisionMarkerSubmitItem {
  index: number
  targetKind: PrecisionTargetKind
  page?: number
  shapeId?: string
  elementLabel?: string
  elementSummary?: string
  bbox: [number, number, number, number]
  maskPngBase64?: string
  instruction: string
}

export interface PrecisionPrepareResponse {
  ok: true
  jobId: string
  baseArtifactId: string
  versionGroupId: string
  agentPrompt: string
  displaySummary: string
  maskSummaryCount: number
  imageEditMode: PrecisionImageEditMode
}

export interface PrecisionEditContext {
  scope: PrecisionTargetScope
  botId?: string
  botName?: string
  groupId?: string
  groupName?: string
  /** 执行提交：返回 true 表示成功并可关闭/清草稿；返回 false 或抛错则保留全部标号 */
  onSubmitPrepared?: (
    prepared: PrecisionPrepareResponse,
    target?: { scope: PrecisionTargetScope; botId?: string; groupId?: string }
  ) => Promise<boolean>
}

export function getCircleNum(indexZeroBased: number): string {
  return PRECISION_CIRCLE_NUMS[indexZeroBased] ?? String(indexZeroBased + 1)
}

export function clamp01(val: number): number {
  if (!Number.isFinite(val)) return 0
  return Math.max(0, Math.min(1, val))
}

export function round4(val: number): number {
  return Math.round(val * 10_000) / 10_000
}

/** 归一化矩形（支持任意方向拖拽起止点），过小返回 null。 */
export function normalizeBoxFromPoints(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  minSize = PRECISION_MIN_BOX_SIZE
): [number, number, number, number] | null {
  const left = clamp01(Math.min(x1, x2))
  const top = clamp01(Math.min(y1, y2))
  const right = clamp01(Math.max(x1, x2))
  const bottom = clamp01(Math.max(y1, y2))
  const w = right - left
  const h = bottom - top
  if (w < minSize || h < minSize) return null
  return [round4(left), round4(top), round4(w), round4(h)]
}

/** 计算多笔涂抹合并后的归一化外接框与中心锚点（P2-2：禁止取最后一笔起点）。 */
export function computeStrokesBounds(
  strokes: readonly NormalizedStroke[]
): { bbox: [number, number, number, number]; anchor: { x: number; y: number } } | null {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity

  for (const s of strokes) {
    const r = Math.max(0.004, Math.min(0.18, s.radiusRatio))
    for (const p of s.pts) {
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue
      minX = Math.min(minX, p.x - r)
      minY = Math.min(minY, p.y - r)
      maxX = Math.max(maxX, p.x + r)
      maxY = Math.max(maxY, p.y + r)
    }
  }

  if (!Number.isFinite(minX) || !Number.isFinite(minY)) return null
  const left = clamp01(minX)
  const top = clamp01(minY)
  const right = clamp01(maxX)
  const bottom = clamp01(maxY)
  const w = Math.max(0.01, right - left)
  const h = Math.max(0.01, bottom - top)
  const safeW = left + w > 1 ? 1 - left : w
  const safeH = top + h > 1 ? 1 - top : h
  const bbox: [number, number, number, number] = [
    round4(left),
    round4(top),
    round4(safeW),
    round4(safeH),
  ]
  return {
    bbox,
    anchor: {
      x: round4(clamp01(left + safeW / 2)),
      y: round4(clamp01(top + safeH / 2)),
    },
  }
}

/** 计算选区右上/中心圆标百分比锚点，留出边界安全边距防裁切。 */
export function getMarkerPinAnchor(
  marker: Pick<PrecisionDraftMarker, "targetKind" | "bbox">
): { leftPct: number; topPct: number } {
  const [x, y, w, h] = marker.bbox
  if (marker.targetKind === "image_mask") {
    return {
      leftPct: Math.max(4, Math.min(96, (x + w / 2) * 100)),
      topPct: Math.max(6, Math.min(94, (y + h / 2) * 100)),
    }
  }
  return {
    leftPct: Math.max(4, Math.min(96, (x + w) * 100)),
    topPct: Math.max(6, Math.min(94, y * 100)),
  }
}

/** 将 PPT 元素 kind 映射为纯中文办公标签。 */
export function getPptElementKindLabel(kind: PptElementKind): string {
  switch (kind) {
    case "title":
      return "标题"
    case "text":
      return "正文"
    case "image":
      return "配图"
    case "table":
      return "表格"
    case "chart":
      return "图表"
    case "group":
      return "组合"
    default:
      return "元素"
  }
}

/** 删除指定标号后自动连续重排（返回新数组与被删项索引，供 3s 撤销插回）。 */
export function removeMarkerAt<T>(
  list: readonly T[],
  index: number
): { next: T[]; removed?: T } {
  if (index < 0 || index >= list.length) return { next: [...list] }
  const next = list.slice()
  const [removed] = next.splice(index, 1)
  return { next, removed }
}

/** 找到首个空意见标号下标（无则 -1）。 */
export function findFirstEmptyInstructionIndex(
  markers: readonly Pick<PrecisionDraftMarker, "instruction">[]
): number {
  return markers.findIndex((m) => !m.instruction.trim())
}

/** 钳制画板缩放比（50%~300%）。 */
export function clampPrecisionZoom(pct: number): number {
  if (!Number.isFinite(pct)) return 100
  return Math.max(PRECISION_ZOOM_MIN, Math.min(PRECISION_ZOOM_MAX, Math.round(pct)))
}

/** 估算逻辑尺寸（保持宽高比且长边 <= maxEdge）。 */
export function computeBoundedCanvasSize(
  aspectRatio: number,
  maxEdge = PRECISION_CANVAS_MAX_EDGE
): { width: number; height: number } {
  const safeRatio = Number.isFinite(aspectRatio) && aspectRatio > 0.1 ? aspectRatio : 16 / 9
  const safeMax = Math.max(128, Math.round(maxEdge))
  if (safeRatio >= 1) {
    return { width: safeMax, height: Math.max(64, Math.round(safeMax / safeRatio)) }
  }
  return { width: Math.max(64, Math.round(safeMax * safeRatio)), height: safeMax }
}

/** 剥离报错文案中可能夹带的技术术语或路径，保持纯净产品人话。 */
export function sanitizePrecisionError(raw?: string): string {
  const clean = String(raw ?? "")
    .replace(/[A-Za-z]:\\(?:[^\s\\]+\\)+[^\s\\]*/g, "")
    .replace(/(?:\/[a-zA-Z0-9._-]+){3,}/g, "")
    .replace(/\b(?:shapeId|versionGroupId|bbox|manifest|inpaint|objecturl|base64)\b/gi, "")
    .replace(/\bMask\b/gi, "涂抹区域")
    .trim()
  return clean || "提交微调失败，已为您保留全部标注，请稍后重试。"
}

/**
 * 将「精准微调任务」结构化提示词净化为业务用户可读的人话气泡（P1-3）。
 * - 隐藏归一化坐标 bbox=[...]、shapeId、绝对路径与 .rcodex-edit-jobs 暂存目录约束；
 * - 普通用户对话原样返回，零副作用。
 */
export function formatOfficeUserMessageDisplay(raw: string): string {
  const text = String(raw ?? "")
  if (!text.includes("[精准微调任务")) return text

  const lines = text.replace(/\r\n/g, "\n").split("\n")
  const titleMatch = text.match(/请基于原成品「([^」]+)」/)
  const title = titleMatch?.[1] ?? "当前文件"

  const items: string[] = []
  let globalNote = ""
  for (const line of lines) {
    const trimmed = line.trim()
    const markerMatch = trimmed.match(/^([①②③④⑤⑥⑦⑧]|\d+\.)\s*(.+?)\s*->\s*修改要求：(.+)$/)
    if (markerMatch) {
      const badge = markerMatch[1]!
      const rawMeta = markerMatch[2]!
      const instruction = markerMatch[3]!.trim()
      const pageMatch = rawMeta.match(/第\s*\d+\s*页/)
      const labelMatch = rawMeta.match(/元素：([^|]+)/)
      const label = labelMatch?.[1]?.trim() || "选中区域"
      const scope = pageMatch ? `${pageMatch[0]} · ${label}` : label
      items.push(`${badge} ${scope}：${instruction}`)
      continue
    }
    const noteMatch = trimmed.match(/^整体补充说明：(.+)$/)
    if (noteMatch) {
      globalNote = noteMatch[1]!.trim()
    }
  }

  if (items.length === 0) {
    return `针对「${title}」提交了精准微调`
  }
  const out =
    items.length === 1
      ? [`针对「${title}」提交微调：`, items[0]!]
      : [`针对「${title}」提交 ${items.length} 处微调：`, ...items]
  if (globalNote) out.push(`补充说明：${globalNote}`)
  return out.join("\n")
}

/** 计算版本对比单侧页码状态（P1-4：明确区分缺页越界与正常显示）。 */
export function resolveComparePageState(
  pageNo: number,
  totalPages: number,
  manifestLoaded: boolean,
  isPpt: boolean
): { missingPage: boolean } {
  if (!isPpt || !manifestLoaded) return { missingPage: false }
  if (totalPages <= 0 || pageNo > totalPages) return { missingPage: true }
  return { missingPage: false }
}

/** 计算双向自适应无裁切舞台像素尺寸（P1-2：横图、方图、竖版长图 100% 完整显示）。 */
export function computeFittedStageSize(
  availWidth: number,
  availHeight: number,
  aspectRatio: number
): { width: number; height: number } {
  const safeW = Math.max(120, Number.isFinite(availWidth) ? availWidth : 640)
  const safeH = Math.max(120, Number.isFinite(availHeight) ? availHeight : 420)
  const ratio = Number.isFinite(aspectRatio) && aspectRatio > 0.1 ? aspectRatio : 16 / 9
  const byWidthH = safeW / ratio
  if (byWidthH <= safeH) {
    return { width: Math.floor(safeW), height: Math.floor(byWidthH) }
  }
  return { width: Math.floor(safeH * ratio), height: Math.floor(safeH) }
}

/** 计算原位微调气泡在容器内的安全定位（P1-1：严防靠右/靠下溢出裁切）。 */
export function computeClampedPopoverPosition(input: {
  containerWidth: number
  containerHeight: number
  anchorLeftPct: number
  anchorTopPct: number
  popoverHeight?: number
  margin?: number
}): { width: number; left: number; top: number } {
  const margin = input.margin ?? 8
  const cw = Math.max(240, input.containerWidth)
  const ch = Math.max(180, input.containerHeight)
  const popW = Math.min(312, Math.max(216, cw - margin * 2))
  const popH = input.popoverHeight ?? 156
  const anchorX = (input.anchorLeftPct / 100) * cw
  const anchorY = (input.anchorTopPct / 100) * ch

  const left = Math.max(margin, Math.min(cw - popW - margin, anchorX - popW / 2))
  const belowTop = anchorY + 18
  const aboveTop = anchorY - popH - 18
  const top =
    belowTop + popH + margin <= ch
      ? belowTop
      : aboveTop >= margin
        ? aboveTop
        : Math.max(margin, Math.min(ch - popH - margin, ch - popH - margin))

  return { width: Math.round(popW), left: Math.round(left), top: Math.round(top) }
}
