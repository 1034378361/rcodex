import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { honorAsset } from "../src/components/badges/v3/honor-asset.ts"
import { shapes } from "../src/components/badges/v3/catalog.ts"
import { translateConsoleText } from "../src/lib/i18n-en.ts"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SRC_ROOT = path.resolve(__dirname, "../src")

function readSrc(rel: string): string {
  return fs.readFileSync(path.join(SRC_ROOT, rel), "utf8")
}

test("排行榜 V3 立体徽章尺度全量突破 size <= 24 阈值且无外圆环裁切", () => {
  const honors = readSrc("components/leaderboard-honors.tsx")
  const table = readSrc("components/leaderboard-table.tsx")

  // 个人荣耀 72px 段位 + 32px 佩戴；王冠卡 76px + 详情弹窗 120px；检视浮层 56px
  assert.match(honors, /<RankEmblemIcon[^>]*size=\{72\}/)
  assert.match(honors, /<FlowingCrownIcon[^>]*size=\{76\}/)
  assert.match(honors, /<FlowingCrownIcon[^>]*size=\{120\}/)
  assert.match(honors, /<RankEmblemIcon[^>]*size=\{64\}/)
  assert.match(honors, /<RankEmblemIcon[^>]*size=\{40\}/)
  assert.match(honors, /<RankEmblemIcon[^>]*size=\{56\}/)
  assert.match(honors, /<FlowingCrownIcon[^>]*size=\{56\}/)
  assert.match(honors, /<Sculpture[^>]*size=\{56\}/)
  assert.match(honors, /<FlowingCrownIcon[^>]*size=\{32\}/)
  assert.match(honors, /<Sculpture[^>]*size=\{32\}/)

  // Top 1 72px/32px，Top 2~3 56px/32px；主榜行 32px 段位 + 28px 王冠/勋章
  assert.match(table, /const emblemSize = isFirst \? 72 : 56/)
  assert.match(table, /<Sculpture[^>]*size=\{32\}/)
  assert.match(table, /<RankEmblemIcon[^>]*size=\{32\}/)
  assert.match(table, /<FlowingCrownIcon[^>]*size=\{28\}/)
  assert.match(table, /<Sculpture[^>]*size=\{28\}/)

  // 不再存在 <= 24 的主视图缩略尺寸退化
  assert.ok(
    !/size=\{(?:16|18|20|24)\}/.test(honors),
    "honors 不应残留 <= 24 的徽章尺寸"
  )
  assert.ok(
    !/size=\{(?:16|18|20|24)\}/.test(table),
    "table 不应残留 <= 24 的徽章尺寸"
  )
})

test("排行榜 2-1-3 中轴焦点排布、第 2 页隐藏 Top 区、窄屏 +N 折叠与 <bdi> 防误译", () => {
  const table = readSrc("components/leaderboard-table.tsx")
  const honors = readSrc("components/leaderboard-honors.tsx")
  const panel = readSrc("components/leaderboard-panel.tsx")

  // 第 1 页才展示 Top 区，桌面端 CSS order 2-1-3
  assert.match(table, /const isFirstPage = board\.page === 1/)
  assert.match(table, /order-2/)
  assert.match(table, /order-1/)
  assert.match(table, /order-3/)

  // 窄屏超出 2 枚折叠 +N 并打开检视浮层
  assert.match(
    table,
    /const mobileOverflow = Math\.max\(0, honorItems\.length - 2\)/
  )
  assert.match(table, /\+\{mobileOverflow\}/)
  assert.match(table, /<HonorInspectPopover/)

  // 昵称保护与等宽数字
  assert.match(table, /<bdi[\s\S]*?data-i18n-ignore/)
  assert.match(honors, /<bdi[\s\S]*?data-i18n-ignore/)
  assert.match(panel, /tabular-nums/)

  // 严禁装备品质词与闪烁装饰
  for (const src of [honors, table, panel]) {
    assert.ok(
      !/\bSSR\b|传说品质|史诗装备|animate-bounce|animate-ping/.test(src)
    )
  }

  // 保留 409 冻结容错与王冠易主 Toast
  assert.match(honors, /e\.status === 409/)
  assert.match(panel, /易主/)
})

test("排行榜重构新增中英文双语翻译完整", () => {
  assert.equal(translateConsoleText("模拟段位", "en"), "Simulated tier")
  assert.equal(
    translateConsoleText("已达最高段位", "en"),
    "Highest tier reached"
  )
  assert.equal(translateConsoleText("虚位以待", "en"), "Open seat")
  assert.equal(translateConsoleText("定位到我", "en"), "Locate me")
  assert.equal(translateConsoleText("成就陈列馆", "en"), "Achievements")
  assert.equal(translateConsoleText("展示设置", "en"), "Display settings")
  assert.equal(translateConsoleText("2 分钟前同步", "en"), "Synced 2m ago")
})

test("94 份荣誉图与 App 逐字节一致，双尺寸、预警和阶段均可达", () => {
  const files = new Set<string>()
  for (const [id, shape] of Object.entries(shapes)) {
    for (const size of [32, 33]) {
      for (let i = 0; i < shape.frames.length; i++) {
        const frame = id.startsWith("mastery_")
          ? "-" + (i + 1)
          : i === 1
            ? "-warning"
            : ""
        const expected = id + frame + (size === 32 ? "-sm" : "") + ".svg"
        assert.equal(
          honorAsset(id, size, i + 1, i === 1),
          "./honors/" + expected
        )
        const icon = fs.readFileSync(
          path.join(SRC_ROOT, "components/badges/v3/honors", expected)
        )
        assert.deepEqual(
          icon,
          fs.readFileSync(
            path.join(
              SRC_ROOT,
              "../../mobile/assets/leaderboard/honors",
              expected
            )
          )
        )
        files.add(expected)
      }
    }
  }
  assert.equal(files.size, 94)
  for (const stage of [0, -1, 6, 1.5])
    assert.equal(
      honorAsset("mastery_forge", 84, stage),
      "./honors/mastery_forge-1.svg"
    )
  assert.equal(honorAsset("../mastery_forge", 84), null)
  assert.equal(honorAsset("__proto__", 84), null)
  assert.equal(translateConsoleText("即将解锁", "en"), "Almost there")
  assert.equal(
    translateConsoleText("选择要替换的徽章", "en"),
    "Choose a badge to replace"
  )
})

test("换头像刷新时保留名片草稿和最初的统计授权范围", () => {
  const panel = readSrc("components/leaderboard-panel.tsx")
  const messages = readSrc("lib/i18n-en.ts")
  assert.match(panel, /void repairMissingAvatar\(result\)\.catch/)
  assert.match(panel, /setJoining\("disabled"\)/)
  assert.match(panel, /onJoinPublic=\{\(\) => setJoining\("private"\)\}/)
  assert.match(panel, /joining && \(!current \|\| state === joining\)/)
  assert.match(panel, /enableTelemetry=\{joining === "disabled"\}/)
  assert.match(panel, /setJoining\(undefined\)/)
  for (const label of ["调整裁剪", "请手动裁剪榜单头像"]) {
    assert.ok(messages.includes(label))
    assert.doesNotMatch(translateConsoleText(label, "en"), /[\u4e00-\u9fff]/)
  }
})
