import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import test from "node:test"
import {
  buildDevHash,
  buildOfficeHash,
  isLegacyDevHash,
  normalizeDevInnerHash,
  parseShellRoute,
} from "../src/shells/shell-router.ts"
import {
  formatChineseFrequency,
  parseScheduleNlLocally,
  sanitizeOfficeText,
} from "../src/office/office-helpers.ts"

const SRC_ROOT = resolve(import.meta.dirname, "../src")
const readSrc = (rel: string) => readFileSync(resolve(SRC_ROOT, rel), "utf8")

test("顶层 Hash 双壳路由：兼容 #/office、#/dev 与老研发深链", () => {
  assert.deepEqual(parseShellRoute("#/office"), {
    shell: "office",
    officeView: "home",
    devInnerHash: "#sessions",
  })
  assert.deepEqual(parseShellRoute("#/office/settings"), {
    shell: "office",
    officeView: "settings",
    devInnerHash: "#sessions",
  })
  assert.deepEqual(parseShellRoute("#/office/briefings"), {
    shell: "office",
    officeView: "briefings",
    devInnerHash: "#sessions",
  })
  assert.deepEqual(parseShellRoute("#/office/unknown-tab"), {
    shell: "office",
    officeView: "home",
    devInnerHash: "#sessions",
  })

  assert.deepEqual(parseShellRoute("#/dev/system/nodes"), {
    shell: "dev",
    officeView: "home",
    devInnerHash: "#system/nodes",
  })
  assert.deepEqual(parseShellRoute("#system/nodes"), {
    shell: "dev",
    officeView: "home",
    devInnerHash: "#system/nodes",
  })
  assert.deepEqual(parseShellRoute("#taskbots/model-groups"), {
    shell: "dev",
    officeView: "home",
    devInnerHash: "#taskbots/model-groups",
  })
  assert.equal(isLegacyDevHash("#sessions"), true)
  assert.equal(isLegacyDevHash("#/office/settings"), false)
  assert.equal(normalizeDevInnerHash("#/dev/memory?tab=all"), "#memory?tab=all")
  assert.equal(buildOfficeHash("home"), "#/office")
  assert.equal(buildOfficeHash("settings"), "#/office/settings")
  assert.equal(buildDevHash("#system/runtime"), "#/dev/system/runtime")
})

test("空 hash 启动决策：显式偏好 > 历史研发用户无感直进 /dev > 欢迎页", () => {
  assert.equal(parseShellRoute("", { preferredShell: "office", hasDevHistory: true }).shell, "office")
  assert.equal(parseShellRoute("", { preferredShell: "dev", hasDevHistory: false }).shell, "dev")
  assert.equal(parseShellRoute("", { preferredShell: "unset", hasDevHistory: true }).shell, "dev")
  assert.equal(parseShellRoute("", { preferredShell: "unset", hasDevHistory: false }).shell, "welcome")
})

test("办公视角脱敏与纯中文频率解析：剥离路径、Git 与 Cron", () => {
  assert.doesNotMatch(sanitizeOfficeText("导出到 C:\\Users\\admin\\outputs\\report.xlsx"), /C:\\/)
  assert.doesNotMatch(sanitizeOfficeText("执行 /data/repo/services/gateway/a.ts 完成"), /\/data\/repo/)
  assert.doesNotMatch(sanitizeOfficeText("定时 0 9 * * * 运行"), /0 9 \* \* \*/)
  assert.equal(formatChineseFrequency("工作日", "09:00"), "工作日 09:00")

  const parsed = parseScheduleNlLocally("每个工作日早上9点整理待办给我发语音简报")
  assert.equal(parsed.frequencyPreset, "weekdays")
  assert.equal(parsed.time, "09:00")
  assert.equal(parsed.humanLabel, "每个工作日 09:00")
  assert.equal(parsed.deliver, "语音简报")

  const docParsed = parseScheduleNlLocally("每周五下午5点汇总周报文档")
  assert.equal(docParsed.frequencyPreset, "weekly")
  assert.equal(docParsed.time, "17:00")
  assert.equal(docParsed.humanLabel, "每周五 17:00")
  assert.equal(docParsed.deliver, "生成文档存为文件")
})

test("架构红线静态守卫：零 officePreset、暗色 #DC2626 Token、失焦停动画、零 dangerouslySetInnerHTML", () => {
  const routerSrc = readSrc("shells/shell-router.ts")
  const apiSrc = readSrc("office/office-api.ts")
  const cssSrc = readSrc("index.css")
  const appSrc = readSrc("App.tsx")
  const devShellSrc = readSrc("shells/dev-shell.tsx")

  assert.doesNotMatch(routerSrc, /officePreset/)
  assert.doesNotMatch(apiSrc, /officePreset/)
  assert.match(cssSrc, /--danger-solid:\s*#DC2626/)
  assert.match(cssSrc, /--danger-solid-fg:\s*#FFFFFF/)
  assert.match(cssSrc, /:root\[data-window-inactive="1"\]\s+\.rc-office-pulse/)
  assert.doesNotMatch(appSrc, /import\s+\{\s*SessionsView\s*\}/)
  assert.match(devShellSrc, /lazyWithRecovery\(\(\)\s*=>\s*import\("@\/views\/sessions-view"\)/)

  for (const rel of [
    "office/welcome-gate.tsx",
    "office/pack-wizard-dialog.tsx",
    "office/office-shell.tsx",
    "office/office-artwork.tsx",
    "office/views/office-settings-view.tsx",
    "office/views/office-settings-panels.tsx",
    "office/views/office-briefings-view.tsx",
  ]) {
    const content = readSrc(rel)
    assert.doesNotMatch(content, /dangerouslySetInnerHTML/, rel)
    assert.doesNotMatch(content, /backdrop-blur/, rel)
  }
})
