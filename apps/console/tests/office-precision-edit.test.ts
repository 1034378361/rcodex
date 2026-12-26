import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import {
  clampPrecisionZoom,
  computeBoundedCanvasSize,
  computeClampedPopoverPosition,
  computeFittedStageSize,
  computeStrokesBounds,
  findFirstEmptyInstructionIndex,
  formatOfficeUserMessageDisplay,
  getCircleNum,
  getMarkerPinAnchor,
  getPptElementKindLabel,
  normalizeBoxFromPoints,
  PRECISION_MAX_MASK_BYTES,
  removeMarkerAt,
  resolveComparePageState,
  sanitizePrecisionError,
} from "../src/office/precision-edit/precision-edit-types.ts"
import { formatOfficeTimeGroup } from "../src/office/office-handoff-types.ts"

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url))
const CONSOLE_ROOT = path.resolve(TEST_DIR, "..")
const read = (rel: string) => fs.readFileSync(path.join(CONSOLE_ROOT, rel), "utf8")

test("选区坐标归一化、多笔涂抹合并包围盒中心锚点与删除重排纯函数", () => {
  // 任意反向拖拽均正确归一；过小返回 null
  assert.deepEqual(normalizeBoxFromPoints(0.8, 0.7, 0.2, 0.3), [0.2, 0.3, 0.6, 0.4])
  assert.equal(normalizeBoxFromPoints(0.2, 0.2, 0.203, 0.204), null)

  // P2-2：多笔涂抹取合并包围盒中心，而非最后一笔起点
  const bounds = computeStrokesBounds([
    { pts: [{ x: 0.2, y: 0.2 }, { x: 0.3, y: 0.2 }], radiusRatio: 0.02 },
    { pts: [{ x: 0.6, y: 0.6 }, { x: 0.7, y: 0.7 }], radiusRatio: 0.02 },
  ])
  assert.ok(bounds)
  assert.ok(bounds.bbox[0] <= 0.2 && bounds.bbox[1] <= 0.2)
  assert.ok(bounds.anchor.x > 0.35 && bounds.anchor.x < 0.55)
  assert.ok(bounds.anchor.y > 0.35 && bounds.anchor.y < 0.55)

  // 锚点安全边界夹紧
  const pin = getMarkerPinAnchor({ targetKind: "ppt_element", bbox: [0.95, 0.01, 0.04, 0.05] })
  assert.equal(pin.leftPct, 96)
  assert.equal(pin.topPct, 6)

  // 序号重排与空意见定位
  assert.equal(getCircleNum(0), "①")
  assert.equal(getCircleNum(7), "⑧")
  const { next, removed } = removeMarkerAt(["a", "b", "c"], 1)
  assert.deepEqual(next, ["a", "c"])
  assert.equal(removed, "b")
  assert.equal(findFirstEmptyInstructionIndex([{ instruction: "改字" }, { instruction: "  " }]), 1)
  assert.equal(findFirstEmptyInstructionIndex([{ instruction: "改字" }]), -1)

  // 缩放与画布边界
  assert.equal(clampPrecisionZoom(10), 50)
  assert.equal(clampPrecisionZoom(999), 300)
  assert.equal(PRECISION_MAX_MASK_BYTES, 512 * 1024)
  assert.deepEqual(computeBoundedCanvasSize(16 / 9), { width: 1024, height: 576 })
  assert.deepEqual(computeBoundedCanvasSize(9 / 16), { width: 576, height: 1024 })

  // 文案脱敏
  assert.equal(getPptElementKindLabel("chart"), "图表")
  const sanitized = sanitizePrecisionError("bbox shapeId /a/b/c/d failed Mask")
  assert.ok(!/shapeId|bbox|\/a\/b\/c\/d/i.test(sanitized))
})

test("精修画板 P1/P2 工程红线、零毛玻璃、Portal 与拆包守卫", () => {
  const dir = path.join(CONSOLE_ROOT, "src/office/precision-edit")
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".ts") || f.endsWith(".tsx"))
  assert.ok(files.length >= 8)

  for (const file of files) {
    const src = read(`src/office/precision-edit/${file}`)
    const lines = src.split("\n").length
    assert.ok(lines <= 800, `${file} 超出 800 行硬上限 (${lines})`)
    assert.ok(!src.includes(["backdrop", "blur"].join("-")), `${file} 严禁毛玻璃`)
    assert.ok(!src.includes(["dangerously", "SetInnerHTML"].join("")), `${file} 严禁 HTML 注入`)
  }

  const stage = read("src/office/preview/office-deliverable-preview-stage.tsx")
  const modal = read("src/office/precision-edit/precision-focus-modal.tsx")
  const compare = read("src/office/precision-edit/precision-compare-view.tsx")
  const overlay = read("src/office/precision-edit/precision-inline-overlay.tsx")
  const maskCanvas = read("src/office/precision-edit/precision-mask-canvas.ts")
  const assets = read("src/office/views/office-assets-view.tsx")
  const controls = read("src/office/precision-edit/precision-inline-controls.tsx")

  // P1-1 / P1-2 / P1-3 / P2-1 / P2-4
  assert.ok(maskCanvas.includes("[1024, 768, 512]"))
  assert.ok(maskCanvas.includes("canvas.width = 0"))
  assert.ok(overlay.includes("aspectRatio") && overlay.includes("object-fill"))
  assert.ok(stage.includes("versionGroupId: item.versionGroupId"))
  assert.ok(stage.includes("versionCount: item.versionCount"))
  assert.ok(assets.includes("versionCount: it.versionCount"))
  assert.ok(stage.includes("React.lazy(") && stage.includes("precision-focus-modal"))
  assert.ok(modal.includes("createPortal(") && modal.includes("document.body"))
  assert.ok(controls.includes("min-width: 1024px"))
  assert.ok(compare.includes("clipPath") && compare.includes("URL.revokeObjectURL"))
  assert.ok(compare.includes("touch-none") && compare.includes("onPointerCancel"))
  assert.ok(modal.includes("URL.revokeObjectURL") && read("src/office/precision-edit/precision-focus-canvas.tsx").includes("releaseCanvasMemory"))
})

test("UX 回归 6 项修复（P1-1~P1-4 / P2-1~P2-2）纯函数与静态守卫", () => {
  // P1-1：原位气泡右边缘与下边缘防溢出
  const rightPos = computeClampedPopoverPosition({
    containerWidth: 520,
    containerHeight: 360,
    anchorLeftPct: 92,
    anchorTopPct: 86,
  })
  assert.ok(rightPos.left >= 8 && rightPos.left + rightPos.width <= 512)
  assert.ok(rightPos.top >= 8 && rightPos.top + 156 <= 352)

  // P1-2：竖版海报双向自适应不裁切 + 底部工具岛单行
  const portrait = computeFittedStageSize(900, 600, 2 / 3)
  assert.ok(portrait.height <= 600 && portrait.width === 400)
  const landscape = computeFittedStageSize(640, 600, 16 / 9)
  assert.ok(landscape.width <= 640 && landscape.height === 360)
  assert.ok(read("src/office/precision-edit/precision-focus-canvas.tsx").includes("flex-nowrap"))

  // P1-3：用户气泡彻底隐藏 bbox / shapeId / .rcodex-edit-jobs
  const rawPrompt = [
    "[精准微调任务 ped_abc123]",
    "请基于原成品「Q4汇报.pptx」（类型：演示文稿 PPT，原件副本：/tmp/.rcodex-edit-jobs/ped_abc123/source.pptx）执行局部精准修改。",
    "修改清单：",
    "① 第 3 页 | 元素：主标题 | shapeId=s3-sp-2 | 归一化坐标 bbox=[0.7435, 0.5241, 0.1961, 0.1044] -> 修改要求：字体放大一号",
    "② 第 3 页 | 元素：框选区域 | 归一化坐标 bbox=[0.1, 0.2, 0.3, 0.4] -> 修改要求：删除水印",
    "整体补充说明：整体保持简洁",
    "完成后请直接将新成品保存在当前工作目录（勿修改 .rcodex-edit-jobs 暂存目录），并简要说明已完成哪些改动。",
  ].join("\n")
  const display = formatOfficeUserMessageDisplay(rawPrompt)
  assert.ok(display.includes("Q4汇报.pptx"))
  assert.ok(display.includes("字体放大一号") && display.includes("删除水印") && display.includes("整体保持简洁"))
  assert.ok(!/bbox|shapeId|rcodex-edit-jobs|归一化坐标|source\.pptx/i.test(display))
  assert.equal(formatOfficeUserMessageDisplay("普通对话消息"), "普通对话消息")

  // P1-4：PPT 对比页数不等时精准判定缺页
  assert.deepEqual(resolveComparePageState(2, 1, true, true), { missingPage: true })
  assert.deepEqual(resolveComparePageState(4, 3, true, true), { missingPage: true })
  assert.deepEqual(resolveComparePageState(2, 9, true, true), { missingPage: false })
  assert.deepEqual(resolveComparePageState(1, 0, true, true), { missingPage: true })
  assert.deepEqual(resolveComparePageState(1, 1, true, false), { missingPage: false })

  // P2-1：英文时间分组键全中文化
  assert.equal(formatOfficeTimeGroup("today"), "今天")
  assert.equal(formatOfficeTimeGroup("yesterday"), "昨天")
  assert.equal(formatOfficeTimeGroup("last7d"), "近 7 天")
  assert.equal(formatOfficeTimeGroup("earlier"), "更早")
  assert.equal(formatOfficeTimeGroup("2026-12-20"), "2026-12-20")

  // P2-2：375px 窄屏 + 标签按钮与文件缩略图热区 >= 44px
  assert.ok(read("src/office/office-handoff-widgets.tsx").includes("max-sm:min-h-[44px] max-sm:px-3"))
  assert.ok(
    (
      read("src/office/views/office-assets-view.tsx") +
      "\n" +
      read("src/office/views/office-assets-items.tsx")
    ).includes("max-sm:min-h-[44px] max-sm:min-w-[44px]")
  )
})
