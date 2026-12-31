import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { createServer } from "vite"

const CONSOLE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")

test("rebuildReasonMeta 覆盖 turn_limit_exceeded、更新 max_turns 文案并兼容旧值", async (t) => {
  const server = await createServer({
    configFile: false,
    resolve: { alias: { "@": path.join(CONSOLE_ROOT, "src") } },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => server.close())

  const { rebuildReasonMeta } = await server.ssrLoadModule(
    "/src/components/botgroup-sessions-sheet.tsx"
  )

  assert.deepEqual(rebuildReasonMeta("turn_limit_exceeded"), {
    label: "会话轮次超限重建",
    tone: "warning",
  })
  assert.deepEqual(rebuildReasonMeta("max_turns"), {
    label: "达轮次上限轮换",
    tone: "info",
  })
  assert.deepEqual(rebuildReasonMeta("continue_failed"), {
    label: "续聊失败降级",
    tone: "warning",
  })
  assert.deepEqual(rebuildReasonMeta("session_missing"), {
    label: "原会话缺失",
    tone: "warning",
  })
  assert.deepEqual(rebuildReasonMeta("custom_future_reason"), {
    label: "custom_future_reason",
    tone: "neutral",
  })
  assert.equal(rebuildReasonMeta(undefined), null)
})

test("委派卡失败文案区分单成员失败、全失败与部分失败，且英文词条完整", () => {
  const mentionUi = readFileSync(
    path.join(CONSOLE_ROOT, "src/components/botgroup-mention-ui.tsx"),
    "utf8"
  )

  assert.match(
    mentionUi,
    /const allFailed =\s*resolvedHandoffs\.length > 0 &&\s*resolvedHandoffs\.every\(\s*\(item\) => item\.branchState === "failed" \|\| item\.branchState === "interrupted"\s*\)/
  )
  assert.match(
    mentionUi,
    /resolvedHandoffs\.length <= 1 \|\| allFailed \? "执行失败" : "部分失败"/
  )

  // 等价执行校验：单成员失败 / 多成员全失败 / 混合失败+中断 / 部分成功部分失败
  const pickLabel = (states: string[]) => {
    const hasFailed = states.some((s) => s === "failed" || s === "interrupted")
    const allFailed =
      states.length > 0 && states.every((s) => s === "failed" || s === "interrupted")
    if (!hasFailed) return null
    return states.length <= 1 || allFailed ? "执行失败" : "部分失败"
  }
  assert.equal(pickLabel(["failed"]), "执行失败")
  assert.equal(pickLabel(["interrupted"]), "执行失败")
  assert.equal(pickLabel(["failed", "failed"]), "执行失败")
  assert.equal(pickLabel(["failed", "interrupted"]), "执行失败")
  assert.equal(pickLabel(["completed", "failed"]), "部分失败")
  assert.equal(pickLabel(["skipped", "interrupted"]), "部分失败")
  assert.equal(pickLabel(["completed", "completed"]), null)

  const i18nEn = readFileSync(path.join(CONSOLE_ROOT, "src/lib/i18n-en.ts"), "utf8")
  assert.match(i18nEn, /"执行失败":\s*"Execution failed"/)
  assert.match(i18nEn, /"会话轮次超限重建":\s*"Rebuilt after turn limit exceeded"/)
  assert.match(i18nEn, /"达轮次上限轮换":\s*"Rotated at turn limit"/)
})
