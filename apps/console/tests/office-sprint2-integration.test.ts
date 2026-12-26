import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import test from "node:test"

const SRC_ROOT = resolve(import.meta.dirname, "../src")
const readSrc = (rel: string) => readFileSync(resolve(SRC_ROOT, rel), "utf8")

test("Sprint 2 前端 BE-3/BE-4 契约对齐与安全守卫", () => {
  const apiSrc = readSrc("office/office-sprint2-api.ts")
  const approvalSrc = readSrc("office/office-l3-approval-card.tsx")
  const assetsSrc = readSrc("office/views/office-assets-view.tsx")
  const previewSrc = readSrc("office/preview/office-deliverable-preview-stage.tsx")
  const appSrc = readSrc("App.tsx")

  // preferredShell 真实持久化到服务端
  assert.match(appSrc, /updateOfficePreferences\(\{\s*preferredShell:\s*"office"\s*\}\)/)
  assert.match(appSrc, /updateOfficePreferences\(\{\s*preferredShell:\s*"dev"\s*\}\)/)

  // BE-3 零文件夹成果库、版本折叠与 409 冲突保护弹窗（严格对齐 deliverables-index.ts / preview-render-engine.ts）
  assert.match(apiSrc, /\/office\/deliverables/)
  assert.match(apiSrc, /versionGroupId/)
  assert.match(apiSrc, /versionNum/)
  assert.match(apiSrc, /snippetPreview/)
  assert.match(apiSrc, /renderStatus === "degraded"/)
  assert.match(apiSrc, /degraded_structured/)
  assert.match(apiSrc, /\/versions/)
  assert.match(apiSrc, /\/star/)
  assert.match(apiSrc, /\/preview\/manifest/)
  assert.match(assetsSrc, /fetchOfficeDeliverables/)
  assert.match(assetsSrc, /fetchOfficeDeliverableVersions/)
  assert.match(assetsSrc, /份文件刚才已有新版本/)

  // BE-4 L3 审批：一次性 confirmChallenge + 严格对齐 human_ui_click 人工点击（严禁语音代签）
  assert.match(apiSrc, /\/office\/approvals/)
  assert.match(apiSrc, /\/decision/)
  assert.match(apiSrc, /interactionOrigin:\s*"human_ui_click"/)
  assert.match(approvalSrc, /confirmChallenge:\s*item\.confirmChallenge/)

  // 预览降级提示、真实动态 API（经 OfficePreviewAdapter 统一委托）、Blob ObjectURL 回收与无危险注入
  const adapterSrc = readFileSync(
    new URL("../src/office/preview/office-preview-source.ts", import.meta.url),
    "utf8"
  )
  assert.match(previewSrc, /简洁阅读模式/)
  assert.match(adapterSrc, /fetchOfficePreviewManifest/)
  assert.match(adapterSrc, /fetchOfficeExcelSlice/)
  assert.match(adapterSrc, /fetchOfficePreviewImageBlob/)
  assert.match(previewSrc, /adapterRef\.current\.fetchManifest/)
  assert.match(previewSrc, /revokeObjectURL/)
  assert.doesNotMatch(previewSrc, /EXCEL_ROWS/)
  for (const [name, src] of [
    ["office-sprint2-api.ts", apiSrc],
    ["office-l3-approval-card.tsx", approvalSrc],
    ["office-assets-view.tsx", assetsSrc],
    ["office-deliverable-preview-stage.tsx", previewSrc],
  ] as const) {
    assert.doesNotMatch(src, /dangerouslySetInnerHTML/, name)
  }
})
