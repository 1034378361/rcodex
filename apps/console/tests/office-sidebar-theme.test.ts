import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"

const CONSOLE_ROOT = path.resolve(import.meta.dirname, "..")
const read = (rel: string) => fs.readFileSync(path.join(CONSOLE_ROOT, rel), "utf8")

test("办公模式左侧栏与强调色令牌完整联动 data-accent（浅/暗双态）", () => {
  const css = read("src/index.css")
  assert.match(css, /:root\[data-accent\]\s*\{[\s\S]*?--office-vermilion:\s*var\(--primary\)/)
  assert.match(css, /:root\[data-accent\]\s*\{[\s\S]*?--office-vermilion-text:\s*var\(--primary\)/)
  assert.match(css, /:root\[data-accent\]\s*\{[\s\S]*?--office-vermilion-solid:\s*var\(--primary\)/)
  assert.match(css, /:root\[data-accent\]\s*\{[\s\S]*?--office-vermilion-on-solid:\s*var\(--primary-foreground\)/)
  assert.match(css, /:root\[data-accent\]\s*\{[\s\S]*?--office-vermilion-soft:\s*color-mix\(/)
  assert.match(css, /\.dark\[data-accent\]\s*\{[\s\S]*?--office-vermilion-soft:\s*color-mix\(/)
})

test("风格包运行时保持办公左栏与激活卡片分层并全量注册受管变量", () => {
  const runtime = read("src/lib/ui-style-pack-runtime.ts")
  // 不得将 --office-sidebar 与 --office-card 同时设死为同一表面色
  assert.doesNotMatch(
    runtime,
    /setProperty\("--office-sidebar",\s*p\.surface\)\s*\n\s*root\.style\.setProperty\("--office-card",\s*p\.surface\)/
  )
  for (const token of [
    "--office-bg-radial",
    "--office-stage-well",
    "--office-card-warm",
    "--office-hover",
    "--office-shadow-card",
    "--office-shadow-lift",
    "--office-vermilion",
    "--office-vermilion-text",
    "--office-vermilion-solid",
    "--office-vermilion-on-solid",
    "--office-vermilion-soft",
    "--office-vermilion-tint",
    "--office-vermilion-border",
  ]) {
    assert.ok(runtime.includes(`"${token}"`), `missing managed var or setter: ${token}`)
  }
  assert.match(runtime, /preserveCustomAccent\s*=\s*root\.dataset\.accent === "custom"/)
  assert.match(runtime, /PRESERVED_CUSTOM_ACCENT_VARS/)
})

test("办公模式左侧栏组件零硬编码 hex 颜色", () => {
  for (const rel of [
    "src/office/components/office-sidebar-ledger.tsx",
    "src/office/components/office-sidebar-collapsed.tsx",
  ]) {
    const src = read(rel)
    assert.doesNotMatch(src, /#[0-9a-fA-F]{3,8}/, `hardcoded hex found in ${rel}`)
  }
})
