import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { shouldShowDeliverableOwner } from "../src/office/office-handoff-types.ts"

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url))
const CONSOLE_ROOT = path.resolve(TEST_DIR, "..")
const OFFICE_DIR = path.join(CONSOLE_ROOT, "src", "office")

function collectSourceFiles(dir: string): string[] {
  const result: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      result.push(...collectSourceFiles(full))
    } else if (/\.(ts|tsx|css)$/.test(entry.name)) {
      result.push(full)
    }
  }
  return result
}

function stripComments(source: string): string {
  return source
    .replace(/\{\s*\/\*[\s\S]*?\*\/\s*\}/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "")
}

test("index.html 与 index.css 根治 Windows 字体排印并保持零额外字体包", () => {
  const html = fs.readFileSync(path.join(CONSOLE_ROOT, "index.html"), "utf8")
  const css = fs.readFileSync(path.join(CONSOLE_ROOT, "src", "index.css"), "utf8")

  assert.ok(html.includes('data-platform'), "index.html 需写入 data-platform 平台标识")
  assert.ok(html.includes('"win"'), "index.html 需识别 Windows 平台")

  assert.ok(css.includes(':root[data-platform="win"]'), "index.css 需定义 Windows 排印覆写块")
  assert.ok(css.includes("Microsoft YaHei UI"), "Windows 中文主字体需优先使用 Microsoft YaHei UI")
  assert.ok(css.includes("Segoe UI Variable Text"), "Windows 西文字体需优先使用 Segoe UI Variable Text")
  assert.ok(css.includes("--rc-tracking-ui: 0em"), "Windows UI 字距需归零防笔画粘连")
  assert.ok(css.includes("font-synthesis-weight: none"), "Windows 需关闭伪加粗合成")

  const displayMatch = css.match(/--office-font-display:\s*([^;]+);/)
  const serifMatch = css.match(/--office-font-serif:\s*([^;]+);/)
  assert.ok(displayMatch && serifMatch, "需定义 --office-font-display 与 --office-font-serif")
  for (const val of [displayMatch[1], serifMatch[1]]) {
    assert.ok(!val.includes("SimSun"), `禁止回退 SimSun 点阵宋体: ${val}`)
    assert.ok(!val.includes("Songti SC"), `标题族已收敛为现代人文黑体: ${val}`)
  }

  assert.ok(css.toUpperCase().includes("#F7F6F2"), "浅色 L3 微渐变需保留暖宣纸色 #F7F6F2")
  assert.ok(css.toUpperCase().includes("#F5F4F0"), "浅色主画布需采用晨光宣纸底色 #F5F4F0")
  assert.ok(css.toUpperCase().includes("#111113"), "深色主画布需采用暮色山径暖炭底色 #111113")
})

test("办公模式清朗词表零残留且满足性能与安全红线", () => {
  const forbiddenTerms = [
    "私人办公案头",
    "继续流转",
    "我的成果库",
    "听结论",
    "通用办公助手",
    "默认办公助手",
    "消息与推送通道",
    "系统、存储与配置包",
    "模型与云语音",
    "技能与扩展",
    "记忆与偏好",
    "偏好与设置",
    "定时汇报",
    "引用汇报",
    "先出方案",
    "确认开始执行",
    "正在调整上方方案",
    "所见即成品",
    "完整开箱包",
    "存为成果",
    "已存成果",
    "生成并存入",
    "已自动归集",
    "上传第一份成品",
    "指派数字员工",
    "数字员工产物",
  ]

  const files = collectSourceFiles(OFFICE_DIR)
  assert.ok(files.length > 0, "应扫到办公模式源码文件")

  for (const file of files) {
    const rel = path.relative(CONSOLE_ROOT, file)
    const raw = fs.readFileSync(file, "utf8")
    const codeOnly = stripComments(raw)

    for (const term of forbiddenTerms) {
      assert.ok(!codeOnly.includes(term), `${rel} 仍残留旧文案词「${term}」`)
    }

    assert.ok(!raw.includes("backdrop-blur"), `${rel} 禁止使用毛玻璃滤镜`)
    assert.ok(!raw.includes("dangerouslySetInnerHTML"), `${rel} 禁止直接注入 HTML`)
    assert.ok(!raw.includes("autoPlay"), `${rel} 禁止音频自动播放`)
  }
})

test("办公空态统一组件存在且覆盖 files/schedule/tasks 图标", () => {
  const emptyPath = path.join(OFFICE_DIR, "office-empty-state.tsx")
  assert.ok(fs.existsSync(emptyPath), "应存在统一的 office-empty-state.tsx")
  const content = fs.readFileSync(emptyPath, "utf8")
  assert.ok(content.includes("OfficeEmptyState"))
  assert.ok(content.includes('"files"') && content.includes('"schedule"') && content.includes('"tasks"'))
  assert.ok(content.includes("--office-vermilion"), "空态微线插画需包含朱砂印点")
})

test("Dialog/AlertDialog 宽度与网格防溢出回归守卫", () => {
  const dialogSrc = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src", "components", "ui", "dialog.tsx"),
    "utf8"
  )
  const alertDialogSrc = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src", "components", "ui", "alert-dialog.tsx"),
    "utf8"
  )
  assert.ok(dialogSrc.includes("grid-cols-[minmax(0,1fr)]"), "DialogContent 需锁定 minmax(0,1fr) 防子项撑破")
  assert.ok(alertDialogSrc.includes("grid-cols-[minmax(0,1fr)]"), "AlertDialogContent 需锁定 minmax(0,1fr) 防子项撑破")

  const files = collectSourceFiles(OFFICE_DIR)
  for (const file of files) {
    const rel = path.relative(CONSOLE_ROOT, file)
    const raw = fs.readFileSync(file, "utf8")
    const matches = raw.matchAll(/<DialogContent[^>]*className="([^"]+)"/g)
    for (const m of matches) {
      const cls = m[1] ?? ""
      if (/(?:^|\s)max-w-\[/.test(cls)) {
        assert.fail(`${rel} 的 DialogContent 使用了未加 sm: 前缀的 max-w-[...]，会被 sm:max-w-sm 覆写: ${cls}`)
      }
    }
    if (rel.includes("office-group-dialogs")) {
      assert.ok(!raw.includes("专家团队"), "office-group-dialogs.tsx 不得残留「专家团队」旧文案")
    }
  }
})

test("成果来源员工名去重逻辑与历史版本预览透传守卫", () => {
  assert.equal(shouldShowDeliverableOwner("v1 · 行政与会议秘书", "行政与会议秘书"), false)
  assert.equal(shouldShowDeliverableOwner("v2", "行政与会议秘书"), true)
  assert.equal(shouldShowDeliverableOwner("v1", ""), false)
  assert.equal(shouldShowDeliverableOwner("", "行政与会议秘书"), true)

  const shellSrc = ["office-shell.tsx", "components/office-home-view.tsx"].map((f) => fs.readFileSync(path.join(OFFICE_DIR, f), "utf8")).join("\n")
  const stageSrc =
    fs.readFileSync(
      path.join(OFFICE_DIR, "preview", "office-deliverable-preview-stage.tsx"),
      "utf8"
    ) +
    "\n" +
    fs.readFileSync(
      path.join(OFFICE_DIR, "preview", "office-preview-file-picker.tsx"),
      "utf8"
    )
  const assetsSrc = fs.readFileSync(
    path.join(OFFICE_DIR, "views", "office-assets-view.tsx"),
    "utf8"
  )

  assert.ok(shellSrc.includes("shouldShowDeliverableOwner("), "首页最近文件须去重员工名")
  assert.ok(stageSrc.includes("shouldShowDeliverableOwner("), "预览顶栏须去重员工名")
  const pickerSrc = fs.readFileSync(
    path.join(OFFICE_DIR, "preview", "office-preview-file-picker.tsx"),
    "utf8"
  )
  const headerSrc = fs.readFileSync(
    path.join(OFFICE_DIR, "preview", "office-preview-header-bar.tsx"),
    "utf8"
  )
  const controlSrc = fs.readFileSync(
    path.join(OFFICE_DIR, "preview", "office-preview-control-bar.tsx"),
    "utf8"
  )
  assert.ok(pickerSrc.includes("formatShortVersionLabel"), "L1 触发器须使用短版本号防止挤没主标题")
  assert.ok(
    pickerSrc.includes("shouldShowDeliverableOwner(it.version, it.ownerName)"),
    "多文件下拉清单须去重员工名"
  )
  assert.ok(
    pickerSrc.includes('e.key === "ArrowDown"') && pickerSrc.includes("onKeyDown"),
    "<8 份文件 Popover 须支持方向键导航"
  )
  assert.ok(
    headerSrc.includes('!onClose && "max-sm:hidden"'),
    "移动端分栏须隐藏桌面收起钮，仅保留抽屉关闭钮"
  )
  assert.ok(
    headerSrc.includes("max-sm:size-[34px]"),
    "移动端下载主钮须保留 44px 触控热区并减重视觉实底"
  )
  assert.ok(
    controlSrc.includes("max-sm:min-h-[44px]") && controlSrc.includes("min-h-[44px]"),
    "移动端 L2 模式切换与跳页热区须 >= 44px"
  )
  assert.ok(
    controlSrc.includes("shortLabel") && controlSrc.includes("@max-[519px]/office-stage:px-2"),
    "360px 窄栏微调 L2 须收敛为短词防笔刷压盖完成按钮"
  )
  assert.ok(
    assetsSrc.includes("ownerName: normalizeOwnerName(ver.sourceBotName) ?? base.ownerName") ||
      assetsSrc.includes("ownerName: normalizeOwnerName(ver.sourceBotName) ?? item.ownerName"),
    "历史版本行点击预览须透传员工名"
  )
})
