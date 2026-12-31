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

test("index.html、index.css、trail-shell 与 fonts-cjk 实现 Windows 双态字体清晰度管线", () => {
  const html = fs.readFileSync(path.join(CONSOLE_ROOT, "index.html"), "utf8")
  const css = fs.readFileSync(path.join(CONSOLE_ROOT, "src", "index.css"), "utf8")
  const trailCss = fs.readFileSync(path.join(CONSOLE_ROOT, "src", "trail-shell.css"), "utf8")
  const cjkCss = fs.readFileSync(path.join(CONSOLE_ROOT, "src", "fonts-cjk.css"), "utf8")
  const runtimeSrc = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src", "lib", "ui-style-pack-runtime.ts"),
    "utf8"
  )
  const appearanceSrc = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src", "components", "settings", "settings-appearance-panel.tsx"),
    "utf8"
  )

  // index.html 同步写入 data-platform 并固化 data-font-mode="enhanced"，零中文分片 preload
  assert.ok(html.includes('data-platform'), "index.html 需写入 data-platform 平台标识")
  assert.ok(html.includes('"win"'), "index.html 需识别 Windows 平台")
  assert.ok(!html.includes("rcodexConsoleFontMode"), "index.html 不再读取历史 rcodexConsoleFontMode 缓存")
  assert.match(html, /documentElement\.dataset\.fontMode\s*=\s*"enhanced"/)
  assert.ok(!/rel=["']preload["'][^>]*\.woff2/i.test(html), "禁止对中文字体分片添加 preload")

  // index.css 平台渲染管线与双态字族/合成联动
  assert.ok(css.includes('@import "./fonts-cjk.css";'), "index.css 需引入精选 CJK 分片")
  assert.ok(css.includes(':root[data-platform="mac"] body'), "antialiased 需收敛至 macOS")
  assert.ok(!/@apply[^;]*\bantialiased\b/.test(css), "body 全局不得无条件施加 antialiased")
  assert.ok(css.includes(':root[data-platform="win"]'), "index.css 需定义 Windows 排印覆写块")
  assert.ok(css.includes("Microsoft YaHei UI"), "Windows 中文主字体需包含 Microsoft YaHei UI")
  assert.ok(css.includes("Segoe UI Variable Text"), "Windows 西文字体需优先使用 Segoe UI Variable Text")
  assert.ok(css.includes("--rc-tracking-ui: 0em"), "Windows UI 字距需归零防笔画粘连")
  assert.ok(css.includes("-webkit-font-smoothing: auto"), "Windows 需使用 DirectWrite 默认平滑")
  assert.ok(css.includes("text-rendering: auto"), "Windows 需关闭 optimizeLegibility 引发的粘连")
  assert.match(css, /:root\[data-platform="win"\]\[data-font-mode="enhanced"\][\s\S]*?rCodex Sans SC[\s\S]*?font-synthesis-weight:\s*none/)
  assert.match(css, /:root\[data-platform="win"\]\[data-font-mode="system"\][\s\S]*?font-synthesis-weight:\s*auto/)
  // macOS 默认栈绝不引用 rCodex Sans SC（零下载）
  const macBlock = css.split(':root[data-platform="mac"] {')[1]?.split("}")[0] ?? ""
  assert.ok(!macBlock.includes("rCodex Sans SC"), "macOS 默认字族不得引用 rCodex Sans SC")
  assert.ok(!macBlock.includes("--font-weight-normal"), "macOS 默认字族不得受到 Windows 字重补偿影响")

  // Windows 低 DPI 探测（防首屏闪烁）与浅色专属光学字重补偿/墨色微压实（零波及 .dark / macOS / system）
  assert.match(html, /devicePixelRatio\s*\|\|\s*1\)\s*<=\s*1\.25[\s\S]*?dataset\.winLowDpi\s*=\s*"1"/)
  assert.match(
    css,
    /:root:not\(\.dark\)\[data-platform="win"\]\[data-font-mode="enhanced"\]\s*\{[\s\S]*?--font-weight-normal:\s*440;[\s\S]*?--font-weight-medium:\s*525;[\s\S]*?--font-weight-semibold:\s*625;/
  )
  assert.match(
    css,
    /:root:not\(\.dark\)\[data-platform="win"\]\[data-font-mode="enhanced"\]\[data-win-low-dpi="1"\]\s*\{[\s\S]*?--font-weight-normal:\s*460;[\s\S]*?--font-weight-medium:\s*540;[\s\S]*?--font-weight-semibold:\s*640;/
  )
  assert.match(
    css,
    /:root:not\(\.dark\)\[data-platform="win"\]\[data-font-mode="enhanced"\]\s+body\s*\{\s*font-weight:\s*var\(--font-weight-normal\);/
  )
  assert.match(
    css,
    /:root:not\(\.dark\):not\(\[data-ui-style-pack\]\)\[data-platform="win"\]\[data-font-mode="enhanced"\]\s*\{[\s\S]*?--foreground:\s*#141311;[\s\S]*?--card-foreground:\s*#141311;[\s\S]*?--popover-foreground:\s*#141311;[\s\S]*?--muted-foreground:\s*#4A453F;[\s\S]*?--muted-meta:\s*#625C54;/
  )
  assert.match(
    trailCss,
    /:root:not\(\.dark\):not\(\[data-ui-style-pack\]\)\[data-platform="win"\]\[data-font-mode="enhanced"\]\s+\.trail-shell\s*\{[\s\S]*?--muted-foreground:\s*#4A453F;[\s\S]*?--muted-meta:\s*#625C54;/
  )
  const darkBlock = css.split("\n.dark {")[1]?.split("\n}")[0] ?? ""
  assert.ok(!darkBlock.includes("--font-weight-normal"), ".dark 块不得混入浅色字重补偿")

  // 字号整数化与暗色次级文字对比度
  assert.ok(css.includes("--rc-type-body: 0.875rem;"))
  assert.ok(css.includes("--rc-type-section: 0.9375rem;"))
  assert.ok(css.includes("--muted-meta: #A09C93;"))

  // trail-shell 去除局部覆写与非标字重
  assert.ok(!trailCss.includes("--rc-font-sans:"), "trail-shell.css 禁止局部覆写 --rc-font-sans")
  assert.ok(!trailCss.includes("letter-spacing: 0.01em"), "trail-shell.css 禁止 0.01em 亚像素字距")
  assert.ok(!/font-weight:\s*(460|425|660)\b/.test(trailCss), "trail-shell.css 禁止非标字重")

  // 风格包运行不覆写平台默认字族
  assert.ok(runtimeSrc.includes('"system-cn": "var(--rc-font-sans)"'))
  assert.ok(runtimeSrc.includes('var(--rc-font-cn-ui, "Microsoft YaHei UI")'))

  // 自托管 CJK 分片纯净性（排除 extra / latin / cyrillic / vietnamese，仅声明 rCodex Sans SC）
  assert.ok(cjkCss.includes('font-family: "rCodex Sans SC"'))
  assert.ok(!cjkCss.includes("-extra-wght-normal"), "禁止打包 4.49MB extra 扩展分片")
  assert.ok(!cjkCss.includes("-latin-wght-normal"), "西文由 Geist Variable 渲染，排除 latin 分片")
  assert.ok(cjkCss.includes("font-display: swap;"))

  // 外观设置面板与设置索引不再暴露「界面字体」切换器
  const registrySrc = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src", "components", "settings", "settings-registry.ts"),
    "utf8"
  )
  assert.ok(!appearanceSrc.includes('data-settings-anchor="font-mode"'))
  assert.ok(!appearanceSrc.includes("FONT_MODE_OPTIONS"))
  assert.ok(!appearanceSrc.includes("useConsoleFontMode"))
  assert.ok(!registrySrc.includes('id: "font-mode"'))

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

test("console-font-mode 固化为 enhanced 并自动归位历史 system 缓存", async () => {
  const {
    CONSOLE_FONT_MODE_STORAGE_KEY,
    applyConsoleFontMode,
    readConsoleFontMode,
    writeConsoleFontMode,
  } = await import("../src/lib/console-font-mode.ts")
  const store = new Map<string, string>()
  const dataset: Record<string, string> = {}
  const prevWin = (globalThis as { window?: unknown }).window
  const prevDoc = (globalThis as { document?: unknown }).document
  ;(globalThis as { window?: unknown }).window = {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v) },
    },
    dispatchEvent: () => true,
  }
  ;(globalThis as { document?: unknown }).document = {
    documentElement: { dataset },
  }
  try {
    assert.equal(readConsoleFontMode(), "enhanced")
    store.set(CONSOLE_FONT_MODE_STORAGE_KEY, "invalid-value")
    assert.equal(readConsoleFontMode(), "enhanced")
    store.set(CONSOLE_FONT_MODE_STORAGE_KEY, "system")
    assert.equal(readConsoleFontMode(), "enhanced")
    writeConsoleFontMode("system")
    assert.equal(readConsoleFontMode(), "enhanced")
    assert.equal(store.get(CONSOLE_FONT_MODE_STORAGE_KEY), "enhanced")
    assert.equal(dataset.fontMode, "enhanced")
    applyConsoleFontMode("system")
    assert.equal(dataset.fontMode, "enhanced")
  } finally {
    ;(globalThis as { window?: unknown }).window = prevWin
    ;(globalThis as { document?: unknown }).document = prevDoc
  }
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
