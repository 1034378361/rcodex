import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { translateConsoleText } from "../src/lib/i18n-en.ts"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SRC_ROOT = path.resolve(__dirname, "../src")

function readSrc(rel: string): string {
  return fs.readFileSync(path.join(SRC_ROOT, rel), "utf8")
}

test("排行榜 V3 立体徽章尺度全量突破 size <= 24 阈值且无外圆环裁切", () => {
  const honors = readSrc("components/leaderboard-honors.tsx")
  const table = readSrc("components/leaderboard-table.tsx")

  // 个人荣耀 72px 段位 + 32px 佩戴；王冠卡 68px + 详情弹窗 112px；检视浮层 48px/44px
  assert.match(honors, /<RankEmblemIcon[^>]*size=\{72\}/)
  assert.match(honors, /<FlowingCrownIcon[^>]*size=\{68\}/)
  assert.match(honors, /<FlowingCrownIcon[^>]*size=\{112\}/)
  assert.match(honors, /<RankEmblemIcon[^>]*size=\{64\}/)
  assert.match(honors, /<RankEmblemIcon[^>]*size=\{40\}/)
  assert.match(honors, /<RankEmblemIcon[^>]*size=\{48\}/)
  assert.match(honors, /<FlowingCrownIcon[^>]*size=\{44\}/)
  assert.match(honors, /<Sculpture[^>]*size=\{44\}/)
  assert.match(honors, /<FlowingCrownIcon[^>]*size=\{32\}/)
  assert.match(honors, /<Sculpture[^>]*size=\{32\}/)

  // Top 1 56px/34px，Top 2~3 48px/32px；主榜行 32px 段位 + 28px 王冠/勋章
  assert.match(table, /const emblemSize = isFirst \? 56 : 48/)
  assert.match(table, /const shelfBadgeSize = isFirst \? 34 : 32/)
  assert.match(table, /<RankEmblemIcon[^>]*size=\{32\}/)
  assert.match(table, /<FlowingCrownIcon[^>]*size=\{28\}/)
  assert.match(table, /<Sculpture[^>]*size=\{28\}/)

  // 不再存在 <= 24 的主视图缩略尺寸退化
  assert.ok(!/size=\{(?:16|18|20|24)\}/.test(honors), "honors 不应残留 <= 24 的徽章尺寸")
  assert.ok(!/size=\{(?:16|18|20|24)\}/.test(table), "table 不应残留 <= 24 的徽章尺寸")
})

test("排行榜 2-1-3 中轴焦点排布、第 2 页隐藏 Top 区、窄屏 +N 折叠与 <bdi> 防误译", () => {
  const table = readSrc("components/leaderboard-table.tsx")
  const honors = readSrc("components/leaderboard-honors.tsx")
  const panel = readSrc("components/leaderboard-panel.tsx")

  // 第 1 页才展示 Top 区，桌面端 CSS order 2-1-3
  assert.match(table, /const isFirstPage = board\.page === 1/)
  assert.match(table, /lg:order-2/)
  assert.match(table, /lg:order-1/)
  assert.match(table, /lg:order-3/)

  // 窄屏超出 4 枚折叠 +N 并打开检视浮层
  assert.match(table, /const mobileOverflow = Math\.max\(0, honorItems\.length - 4\)/)
  assert.match(table, /\+\{mobileOverflow\}/)
  assert.match(table, /<HonorInspectPopover/)

  // 昵称保护与等宽数字
  assert.match(table, /<bdi[\s\S]*?data-i18n-ignore/)
  assert.match(honors, /<bdi[\s\S]*?data-i18n-ignore/)
  assert.match(panel, /tabular-nums/)

  // 严禁装备品质词与闪烁装饰
  for (const src of [honors, table, panel]) {
    assert.ok(!/\bSSR\b|传说品质|史诗装备|animate-bounce|animate-ping/.test(src))
  }

  // 保留 409 冻结容错与王冠易主 Toast
  assert.match(honors, /e\.status === 409/)
  assert.match(panel, /易主/)
})

test("排行榜重构新增中英文双语翻译完整", () => {
  assert.equal(translateConsoleText("模拟段位", "en"), "Simulated tier")
  assert.equal(translateConsoleText("已达最高段位", "en"), "Highest tier reached")
  assert.equal(translateConsoleText("虚位以待", "en"), "Open seat")
  assert.equal(translateConsoleText("定位到我", "en"), "Locate me")
  assert.equal(translateConsoleText("成就陈列馆", "en"), "Achievements")
  assert.equal(translateConsoleText("展示设置", "en"), "Display settings")
  assert.equal(translateConsoleText("2 分钟前同步", "en"), "Synced 2m ago")
})
