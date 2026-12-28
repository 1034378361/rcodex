import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"

const CONSOLE_ROOT = path.resolve(import.meta.dirname, "..")
const read = (rel: string) => fs.readFileSync(path.join(CONSOLE_ROOT, rel), "utf8")

test("平板/移动浏览器动态视口锁高：使用 100dvh 与内部滚动，零外层 min-h-screen 撑破", () => {
  const css = read("src/index.css")
  assert.match(css, /html,\s*body,\s*#root\s*\{[\s\S]*?height:\s*100%;[\s\S]*?height:\s*100dvh;/)

  const officeShell = read("src/office/office-shell.tsx")
  assert.match(
    officeShell,
    /office-shell-root flex h-full min-h-0 w-full overflow-hidden/
  )
  assert.match(
    officeShell,
    /office-atelier-canvas relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden/
  )
  assert.doesNotMatch(officeShell, /min-h-screen/)
  assert.match(officeShell, /"relative min-h-0 flex-1 overflow-x-clip"/)

  const app = read("src/App.tsx")
  assert.doesNotMatch(app, /min-h-screen/)

  const pluginDialog = read("src/components/file-viewer/plugin-file-viewer-dialog.tsx")
  assert.doesNotMatch(pluginDialog, /\bh-screen\b/)
  assert.match(pluginDialog, /\bh-dvh\b/)

  const compareView = read("src/office/precision-edit/precision-compare-view.tsx")
  assert.doesNotMatch(compareView, /100vh/)
  assert.match(compareView, /100dvh/)
})
