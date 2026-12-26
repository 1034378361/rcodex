import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import {
  clampImagePan,
  computeImageFitScale,
  getEffectiveImageSize,
  IMAGE_PAN_OVERSCROLL_PX,
  IMAGE_ZOOM_MAX,
  stepImageZoomScale,
} from "../src/office/preview/use-image-pan-zoom.ts"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const previewDir = path.resolve(__dirname, "../src/office/preview")
const readPreview = (name: string) => fs.readFileSync(path.join(previewDir, name), "utf8")

test("图片适配比例：大图完整贴合留白，超小图不放大拉糊，90°/270° 旋转对调宽高", () => {
  // 1600×1200 放入 832×432 容器（padding 16 → 净空 800×400）→ 取 400/1200 = 1/3
  const fitLandscape = computeImageFitScale(832, 432, 1600, 1200, 0, 16)
  assert.ok(Math.abs(fitLandscape - 400 / 1200) < 1e-6)

  // 超小图 120×80 放入大容器 → 上限 <= 1，绝不强行放大拉糊
  assert.equal(computeImageFitScale(1000, 800, 120, 80, 0, 16), 1)

  // 旋转 90° 与 270° 对调有效宽高
  assert.deepEqual(getEffectiveImageSize(1600, 900, 90), { width: 900, height: 1600 })
  assert.deepEqual(getEffectiveImageSize(1600, 900, 270), { width: 900, height: 1600 })
  assert.deepEqual(getEffectiveImageSize(1600, 900, 180), { width: 1600, height: 900 })
  const fitRotated = computeImageFitScale(832, 432, 1600, 1200, 90, 16)
  assert.ok(Math.abs(fitRotated - 400 / 1600) < 1e-6)
})

test("拖拽边界钳制：未超出容器强回中 0，超出允许 +40px 呼吸余量", () => {
  // 图片小于容器 → pan 强制归 0
  assert.deepEqual(clampImagePan(120, -80, 400, 300, 1, 800, 600, 0), { x: 0, y: 0 })

  // 图片放大至 1600×1200 放入 800×600 → maxX = 400 + 40 = 440, maxY = 300 + 40 = 340
  const clamped = clampImagePan(999, -999, 800, 600, 2, 800, 600, 0)
  assert.deepEqual(clamped, {
    x: 400 + IMAGE_PAN_OVERSCROLL_PX,
    y: -(300 + IMAGE_PAN_OVERSCROLL_PX),
  })
})

test("几何缩放步进：优先吸附清晰档位且严守 [minScale, 400%] 边界", () => {
  assert.equal(stepImageZoomScale(0.5, 0.5, "in"), 0.75)
  assert.equal(stepImageZoomScale(1, 0.5, "in"), 1.5)
  assert.equal(stepImageZoomScale(1, 0.5, "out"), 0.75)
  assert.equal(stepImageZoomScale(IMAGE_ZOOM_MAX, 0.5, "in"), IMAGE_ZOOM_MAX)
  assert.equal(stepImageZoomScale(0.25, 0.5, "out"), 0.25)
  // 超小适配比例（如 0.18）允许退回到 fitScale
  assert.ok(Math.abs(stepImageZoomScale(0.25, 0.18, "out") - 0.18) < 1e-6)
})

test("源码级工程防护：移除矮盒子、passive:false 滚轮、Esc capture 隔离、零模糊与懒加载", () => {
  const hook = readPreview("use-image-pan-zoom.ts")
  const viewport = readPreview("office-image-viewport.tsx")
  const lightbox = readPreview("office-image-lightbox.tsx")
  const controlBar = readPreview("office-preview-control-bar.tsx")
  const body = readPreview("office-preview-body.tsx")
  const stage = readPreview("office-deliverable-preview-stage.tsx")

  // 1) 移除 max-h-[460px] 硬编码矮盒子并接入交互画布
  assert.equal(body.includes("max-h-[460px]"), false)
  assert.ok(body.includes("OfficeImageViewport"))

  // 2) 原生滚轮 passive: false + deltaY 限幅 + 单一 transform 合成层
  assert.ok(hook.includes("passive: false"))
  assert.ok(hook.includes("Math.max(-120, Math.min(120, e.deltaY))"))
  assert.ok(viewport.includes("translate3d("))
  assert.ok(lightbox.includes("translate3d("))

  // 3) 移动端 L2 门禁放行与双图标语义区隔
  assert.ok(controlBar.includes("showImageZoomControls"))
  assert.ok(controlBar.includes("ExpandIcon"))
  assert.ok(controlBar.includes("Maximize2Icon"))

  // 4) 全屏灯箱：createPortal、window capture Esc 隔离、位移 <=4px 防误关、懒加载
  assert.ok(lightbox.includes("createPortal("))
  assert.ok(lightbox.includes("capture: true"))
  assert.ok(lightbox.includes("stopImmediatePropagation"))
  assert.ok(lightbox.includes("<= 4"))
  assert.ok(stage.includes('React.lazy(() => import("@/office/preview/office-image-lightbox"))'))
  assert.ok(stage.includes("isImageViewportMode"))

  // 5) 保持 manifest 副作用稳定依赖数组不被改动
  assert.ok(stage.includes("}, [activeKey, activeType])"))

  // 6) 严禁引入模糊滤镜、dangerouslySetInnerHTML 或 autoPlay
  const combined = [hook, viewport, lightbox, controlBar, body, stage].join("\n")
  const forbidden = [
    ["backdrop", "blur"].join("-"),
    ["backdrop", "filter"].join("-"),
    ["dangerously", "SetInnerHTML"].join(""),
    ["auto", "Play"].join(""),
  ]
  for (const token of forbidden) {
    assert.equal(combined.includes(token), false, `检测到禁用标识: ${token}`)
  }
})
