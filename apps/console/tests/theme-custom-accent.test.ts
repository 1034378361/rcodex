import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import {
  DEFAULT_CUSTOM_ACCENT,
  deriveCustomAccentTokens,
  getRelativeLuminance,
  normalizeCustomAccentHex,
} from "../src/lib/theme-color-utils.ts"

const CONSOLE_ROOT = path.resolve(import.meta.dirname, "..")

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.slice(1)
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16),
  ]
}

test("normalizeCustomAccentHex 支持大小写、省略井号与 3 位简写", () => {
  assert.equal(normalizeCustomAccentHex("b04e35"), "#B04E35")
  assert.equal(normalizeCustomAccentHex("#abc"), "#AABBCC")
  assert.equal(normalizeCustomAccentHex("  #0f172a "), "#0F172A")
  assert.equal(normalizeCustomAccentHex("not-a-color"), null)
  assert.equal(DEFAULT_CUSTOM_ACCENT, "#B04E35")
})

test("默认主题色 SSOT 为降饱和山径朱砂，极简石墨下沉为可选预设且零 dark-graphite 残留", () => {
  const css = fs.readFileSync(path.join(CONSOLE_ROOT, "src/index.css"), "utf8")
  const html = fs.readFileSync(path.join(CONSOLE_ROOT, "index.html"), "utf8")
  const themeSrc = fs.readFileSync(path.join(CONSOLE_ROOT, "src/lib/theme.tsx"), "utf8")

  // 默认 :root / .dark 主强调色与前景色对齐定稿
  assert.match(css, /:root\s*\{[\s\S]*?--primary:\s*#B04E35;[\s\S]*?--primary-foreground:\s*#FFFDFB;/)
  assert.match(css, /\.dark\s*\{[\s\S]*?--primary:\s*#DC785A;[\s\S]*?--primary-foreground:\s*#171210;/)
  assert.match(css, /:root\[data-accent="graphite"\][\s\S]*?--primary:\s*#201F1C;[\s\S]*?--brand-dot:\s*#B04E35;/)
  assert.match(css, /\.dark\[data-accent="graphite"\][\s\S]*?--primary:\s*#ECEAE4;[\s\S]*?--brand-dot:\s*#DC785A;/)
  assert.doesNotMatch(css, /dark-graphite/)
  assert.doesNotMatch(css, /rgba\(217,\s*78,\s*42/)
  assert.doesNotMatch(css, /rgba\(240,\s*100,\s*64/)

  // 默认 accent 为 vermilion，graphite 移至预设末尾
  assert.match(themeSrc, /return "vermilion"/)
  assert.ok(themeSrc.indexOf('id: "vermilion"') < themeSrc.indexOf('id: "graphite"'))
  assert.match(html, /a !== "vermilion"/)
  assert.match(html, /h = "B04E35"/)
})

test("deriveCustomAccentTokens 在暗色/浅色下自动做可见度护栏与 WCAG 前景反色", () => {
  // 暗色模式下过暗颜色自动提亮，避免按钮在深色背景不可见
  const darkFromBlack = deriveCustomAccentTokens("#000000", "dark")
  const [dr, dg, db] = parseHexRgb(darkFromBlack.primary)
  assert.ok(getRelativeLuminance(dr, dg, db) >= 0.23)
  assert.equal(darkFromBlack.primaryForeground, "#141413")
  assert.equal(darkFromBlack.brandDot, darkFromBlack.primary)

  // 浅色模式下纯白自动压深，确保白底卡片上仍具足够对比度
  const lightFromWhite = deriveCustomAccentTokens("#FFFFFF", "light")
  const [lr, lg, lb] = parseHexRgb(lightFromWhite.primary)
  assert.ok(getRelativeLuminance(lr, lg, lb) <= 0.3)
  assert.equal(lightFromWhite.brandDot, lightFromWhite.primary)

  // 深蓝在浅色模式下保持原色并使用纯白前景色
  const lightBlue = deriveCustomAccentTokens("#2563EB", "light")
  assert.equal(lightBlue.primary, "#2563EB")
  assert.equal(lightBlue.primaryForeground, "#FFFFFF")
  assert.equal(lightBlue.sidebarPrimary, "#2563EB")
  assert.equal(lightBlue.sidebarPrimaryForeground, "#FFFFFF")
})
