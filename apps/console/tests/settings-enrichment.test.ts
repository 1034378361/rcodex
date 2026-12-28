import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"

const readConsole = (rel: string) =>
  readFileSync(new URL(`../src/${rel}`, import.meta.url), "utf8")

const countLines = (rel: string) => readConsole(rel).split("\n").length

const NEW_FILES = [
  "components/settings/settings-mini-previews.tsx",
  "components/settings/settings-shell-search.tsx",
  "components/settings/settings-shell-mobile-nav.tsx",
]

const MODIFIED_FILES = [
  "components/settings/settings-shell-layout.tsx",
  "components/settings/settings-general-panel.tsx",
  "components/settings/settings-appearance-panel.tsx",
  "components/settings/settings-backup-card.tsx",
  "components/settings/settings-voice-panel.tsx",
  "components/settings/settings-runtime-panel.tsx",
  "office/views/office-settings-panels.tsx",
  "office/views/office-settings-view.tsx",
  "views/system-view.tsx",
]

test("PRD-35 文件体积红线：外壳净降 <800 行、微缩图 <=300 行、新增文件 <=500 行", () => {
  const shellLines = countLines("components/settings/settings-shell-layout.tsx")
  assert.ok(shellLines < 800, `settings-shell-layout.tsx 行数超标: ${shellLines}`)

  const miniLines = countLines("components/settings/settings-mini-previews.tsx")
  assert.ok(miniLines <= 300, `settings-mini-previews.tsx 行数超标: ${miniLines}`)

  for (const rel of NEW_FILES) {
    const lines = countLines(rel)
    assert.ok(lines <= 500, `${rel} 行数超标: ${lines}`)
  }
})

test("PRD-35 视觉与性能守卫：零毛玻璃、零全属性过渡、零外链资源、零危险注入", () => {
  const banned = [
    ["backdrop", "blur"].join("-"),
    ["backdrop", "filter"].join("-"),
    ["transition", "all"].join("-"),
    ["dangerously", "SetInnerHTML"].join(""),
    ["auto", "Play"].join(""),
    "http://",
    "https://",
  ]
  for (const rel of [...NEW_FILES, ...MODIFIED_FILES]) {
    const src = readConsole(rel)
    for (const token of banned) {
      if ((token === "http://" || token === "https://") && rel.includes("mini-previews")) {
        // SVG 命名空间常量除外
        const withoutSvgNs = src.replaceAll("http://www.w3.org/2000/svg", "")
        assert.ok(!withoutSvgNs.includes(token), `${rel} 含外链协议 ${token}`)
        continue
      }
      assert.ok(!src.includes(token), `${rel} 含禁用片段 ${token}`)
    }
  }
})

test("PRD-35 P0 四大核心二级页契约完整", () => {
  const general = readConsole("components/settings/settings-general-panel.tsx")
  assert.ok(general.includes('role="radiogroup"'))
  assert.ok(general.includes("SettingsModeMiniPreview"))
  assert.ok(general.includes("当前使用"))
  assert.ok(general.includes("disableBlur"))
  assert.ok(general.includes("发现新版本"))
  assert.ok(general.includes("已是最新"))
  assert.ok(general.includes("在主界面底部常驻显示各模型服务剩余额度与刷新倒计时"))

  const appearance = readConsole("components/settings/settings-appearance-panel.tsx")
  assert.ok(appearance.includes("SettingsThemeMiniPreview"))
  assert.ok(appearance.includes("data-accent-live-preview"))
  assert.ok(appearance.includes("bg-[var(--primary)]"))
  assert.ok(appearance.includes("text-[var(--primary-foreground)]"))
  assert.ok(appearance.includes("motion-reduce:animate-none"))
  assert.ok(appearance.includes("实时预览"))
  assert.ok(appearance.includes("开始任务"))
  assert.ok(appearance.includes("处理中"))

  const backup = readConsole("components/settings/settings-backup-card.tsx")
  assert.ok(backup.includes('role="radiogroup"'))
  assert.ok(backup.includes("分享给同事"))
  assert.ok(backup.includes("换机完整备份"))
  assert.ok(backup.includes("不含密钥"))
  assert.ok(backup.includes("口令加密"))
  assert.ok(backup.includes("fetchOfficeLocalFolders"))
  assert.ok(backup.includes("仅作为只读资料袋供参考，不会自动改写本机原件"))
  assert.ok(backup.includes("导出业务资产包"))
  assert.ok(backup.includes("加密并导出完整包"))
  assert.ok(backup.includes("显示口令"))
  assert.ok(backup.includes("max-sm:size-11"))

  const voice = readConsole("components/settings/settings-voice-panel.tsx")
  assert.ok(voice.includes("playConsoleSound"))
  assert.ok(voice.includes("任务开始"))
  assert.ok(voice.includes("任务完成"))
  assert.ok(voice.includes("需要确认"))
  assert.ok(voice.includes("试听效果 · 开启上方开关后生效"))
  assert.ok(voice.includes("语音助手已关闭"))
  assert.ok(voice.includes("fetchOfficeChannels"))
  assert.ok(voice.includes("OfficeVoiceSettingsPanel"))
})

test("PRD-35 P1 一致性增润契约完整（轻场景页眉、记忆示范胶囊、技能计数、运行策略默认标）", () => {
  const shell = readConsole("components/settings/settings-shell-layout.tsx")
  assert.ok(shell.includes("SettingsShellSearchBox"))
  assert.ok(shell.includes("SettingsShellMobileNav"))
  assert.ok(shell.includes("renderSummaryPill"))

  const panels = readConsole("office/views/office-settings-panels.tsx")
  assert.ok(panels.includes("还没记住任何工作习惯"))
  assert.ok(panels.includes("汇报结论尽量控制在 3 点以内"))
  assert.ok(panels.includes("涉及金额统一保留两位小数"))
  assert.ok(panels.includes("先列大纲确认后再写全文"))
  assert.ok(panels.includes("已启用 {enabledSkillsCount} / {skills.length}"))
  assert.ok(panels.includes("已安装 {plugins.length}"))

  const mini = readConsole("components/settings/settings-mini-previews.tsx")
  assert.ok(mini.includes("var(--office-vermilion)"))

  const runtime = readConsole("components/settings/settings-runtime-panel.tsx")
  assert.ok(runtime.includes("已自定义"))
})
