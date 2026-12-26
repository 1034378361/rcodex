import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { formatVersionLabel } from "../src/lib/version-label.ts"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const CONSOLE_SRC = path.resolve(__dirname, "../src")

test("formatVersionLabel 剥离前导 v/V 并统一补单前缀 v", () => {
  assert.equal(formatVersionLabel("0.5.9"), "v0.5.9")
  assert.equal(formatVersionLabel("v0.5.9"), "v0.5.9")
  assert.equal(formatVersionLabel("V0.5.9"), "v0.5.9")
  assert.equal(formatVersionLabel("vv0.5.9"), "v0.5.9")
  assert.equal(formatVersionLabel("  v 1.2.3-beta.1  "), "v1.2.3-beta.1")
  assert.equal(formatVersionLabel(""), "")
  assert.equal(formatVersionLabel("   "), "")
  assert.equal(formatVersionLabel("vv"), "")
  assert.equal(formatVersionLabel(null), "")
  assert.equal(formatVersionLabel(undefined), "")
})

test("PATROL-49 目标组件均已使用 formatVersionLabel 避免 vv 重复前缀", () => {
  const files = [
    "components/system-components-panel.tsx",
    "components/provider-account-panels.tsx",
    "components/deveco-account-panel.tsx",
    "components/cli-runtime-center.tsx",
    "components/remote-nodes-panel.tsx",
    "components/system-about-panel.tsx",
  ]
  for (const rel of files) {
    const content = fs.readFileSync(path.join(CONSOLE_SRC, rel), "utf8")
    assert.match(content, /formatVersionLabel/, `${rel} 应使用 formatVersionLabel`)
    assert.ok(!/v\$\{[^}]*version/i.test(content), `${rel} 不应再裸拼 v\${...version}`)
  }
})
