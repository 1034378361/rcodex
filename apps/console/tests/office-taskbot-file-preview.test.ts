import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import {
  extractOfficeTaskBotFileExt,
  inferBotAttachmentScope,
  isOfficeTaskBotPreviewable,
  OFFICE_TASKBOT_PREVIEW_MAX_BYTES,
  sanitizeOfficePreviewErrorMessage,
} from "../src/lib/office-taskbot-preview-helpers.ts"

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url))
const CONSOLE_ROOT = path.resolve(TEST_DIR, "..")
const read = (rel: string) => fs.readFileSync(path.join(CONSOLE_ROOT, rel), "utf8")

test("extractOfficeTaskBotFileExt 与 isOfficeTaskBotPreviewable 覆盖 14 种办公格式并排除代码文件", () => {
  assert.equal(OFFICE_TASKBOT_PREVIEW_MAX_BYTES, 20 * 1024 * 1024)
  for (const ext of ["docx", "doc", "xlsx", "xls", "csv", "pptx", "ppt", "pdf", "png", "jpg", "jpeg", "webp", "md", "txt"]) {
    assert.equal(extractOfficeTaskBotFileExt(`report.${ext}`), ext)
    assert.equal(isOfficeTaskBotPreviewable(`file:///tmp/out/report.${ext}?v=1#L2`), true, ext)
  }
  assert.equal(extractOfficeTaskBotFileExt("file:///tmp/report.PPTX:12:3"), "pptx")
  assert.equal(extractOfficeTaskBotFileExt("sandbox:/tmp/roles.PNG?v=1#L2"), "png")
  assert.equal(extractOfficeTaskBotFileExt("sandbox://localhost/tmp/spec.MD"), "md")
  for (const ext of ["ts", "tsx", "py", "sh", "zip", "exe", "json"]) {
    assert.equal(isOfficeTaskBotPreviewable(`script.${ext}`), false, ext)
  }
  assert.equal(isOfficeTaskBotPreviewable("README"), false)
})

test("inferBotAttachmentScope 与 sanitizeOfficePreviewErrorMessage 安全守卫", () => {
  assert.equal(inferBotAttachmentScope("attachments/brief.pdf"), "home")
  assert.equal(inferBotAttachmentScope("/attachments\\deck.pptx"), "home")
  assert.equal(inferBotAttachmentScope("outputs/q4.pptx"), "workspace")
  assert.equal(inferBotAttachmentScope(undefined), "workspace")

  assert.equal(
    sanitizeOfficePreviewErrorMessage(new Error("read /data/secret/bot/a.pptx failed"), "无法预览"),
    "无法预览"
  )
  assert.equal(
    sanitizeOfficePreviewErrorMessage(new Error("C:\\Users\\admin\\doc.docx missing"), "无法预览"),
    "无法预览"
  )
  assert.equal(
    sanitizeOfficePreviewErrorMessage(new Error("暂不支持在线预览该文件格式。"), "无法预览"),
    "暂不支持在线预览该文件格式。"
  )
})

test("数字员工办公文件拦截接线与研发模式零破坏守卫", () => {
  const api = read("src/office/office-sprint2-api.ts")
  const team = read("src/office/views/office-team-view.tsx")
  const shell = read("src/office/office-shell.tsx")
  const taskbots = read("src/views/taskbots-view.tsx")
  const atts = read("src/components/bot-message-attachments.tsx")

  assert.ok(api.includes("/office/deliverables/import-taskbot-file"))
  assert.ok(api.includes("importTaskBotFileToOfficeDeliverable"))

  assert.ok(team.includes("onOpenOfficeFilePreview={handleOpenOfficeFilePreview}"))
  assert.ok(team.includes("importTaskBotFileToOfficeDeliverable"))
  assert.ok(team.includes("<OfficeDeliverablePreviewStage"))
  assert.ok(team.includes("onHandoff"))
  assert.ok(shell.includes("onHandoff={handleOfficeHandoff}"))

  assert.ok(taskbots.includes("onOpenOfficeFilePreview?:"))
  assert.ok(taskbots.includes("onOpenOfficeFilePreviewRef"))
  assert.ok(taskbots.includes("isOfficeTaskBotPreviewable(resolvedName)"))
  assert.ok(taskbots.includes("onOpenOfficeAttachment={"))

  assert.ok(atts.includes("onOpenOfficeAttachment?:"))
  assert.ok(atts.includes("isOfficeTaskBotPreviewable(att.originalName)"))

  // 严禁 Dev 入口 dev-shell 向 TaskBotsView 传入办公预览回调
  const devShell = read("src/shells/dev-shell.tsx")
  assert.ok(!devShell.includes("onOpenOfficeFilePreview"))

  for (const [name, src] of [
    ["office-team-view.tsx", team],
    ["office-taskbot-preview-helpers.ts", read("src/lib/office-taskbot-preview-helpers.ts")],
  ] as const) {
    assert.ok(!src.includes(["backdrop", "blur"].join("-")), `${name} 禁毛玻璃`)
    assert.ok(!src.includes(["dangerously", "SetInnerHTML"].join("")), `${name} 禁 HTML 注入`)
    assert.ok(!src.includes(["auto", "Play"].join("")), `${name} 禁自动播放`)
  }
})
