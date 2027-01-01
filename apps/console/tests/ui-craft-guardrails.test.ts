import assert from "node:assert/strict"
import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"

const CONSOLE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const read = (rel: string) => readFileSync(path.join(CONSOLE_ROOT, rel), "utf8")

function walkTsxFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walkTsxFiles(full))
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full)
  }
  return out
}

test("SSOT 光学海拔 Token 与 LazyMotion 底座守卫", () => {
  const css = read("src/index.css")
  for (const token of [
    "--surface-l0:",
    "--surface-l1:",
    "--surface-l1-rail:",
    "--surface-l2:",
    "--surface-l3:",
    "--surface-l3-bg:",
    "--surface-l4:",
    "--surface-well:",
    "--input-bg:",
    "--rc-elev-l2:",
    "--rc-elev-l3:",
    "--rc-elev-l4:",
    "--rc-elev-well:",
    "--rc-elev-input:",
    "--rc-elev-input-focus:",
  ]) {
    const matches = css.match(new RegExp(token.replace(/[-/\\^$*+?.()|[\]{}]/g, "\\$&"), "g")) ?? []
    assert.ok(matches.length >= 2, `${token} 必须在浅色 :root 与暗色 .dark 两处同时定义`)
  }

  const app = read("src/App.tsx")
  const motionFeatures = read("src/lib/motion-features.ts")
  assert.match(app, /<MotionConfig\s+reducedMotion="user">/)
  assert.match(app, /<LazyMotion\s+features=\{loadMotionFeatures\}>/)
  assert.doesNotMatch(app, /\bdomAnimation\b/, "App.tsx 严禁回退 domAnimation（不含 layout/layoutId）")
  assert.match(motionFeatures, /\b(?:domLayout|domMax)\b/, "motion-features.ts 必须导出 domLayout 或 domMax 以支撑 layoutId")

  // 防回归：如果任意源码使用 layoutId，禁止 LazyMotion 仅加载 domAnimation
  const allSrcFiles = walkTsxFiles(path.join(CONSOLE_ROOT, "src"))
  const usesLayoutId = allSrcFiles.some((f) => /\blayoutId=/.test(readFileSync(f, "utf8")))
  if (usesLayoutId) {
    assert.ok(
      /\b(?:domLayout|domMax)\b/.test(motionFeatures),
      "仓库使用了 layoutId，但 LazyMotion 特性包未包含 layout（domLayout / domMax）"
    )
  }

  // 防回归：--surface-l3-bg 用于 background-image，严禁赋纯色 hex 值
  assert.doesNotMatch(css, /--surface-l3-bg:\s*#/, "index.css 中 --surface-l3-bg 严禁赋纯色 hex")
  assert.doesNotMatch(
    read("src/lib/ui-style-pack-runtime.ts"),
    /setProperty\("--surface-l3-bg",\s*p\./,
    "ui-style-pack-runtime.ts 中 --surface-l3-bg 严禁赋纯色值，纯色请使用 none"
  )
})

test("核心 UI 原语防漂移：禁 transition-all / scale-0 / dark:shadow-none / border-dashed / 硬编码 hex", () => {
  const primitives = [
    "src/components/ui/surface.tsx",
    "src/components/ui/button.tsx",
    "src/components/ui/input.tsx",
    "src/components/ui/textarea.tsx",
    "src/components/ui/select.tsx",
    "src/components/ui/switch.tsx",
    "src/components/ui/card.tsx",
    "src/components/ui/empty.tsx",
    "src/components/ui/dialog.tsx",
    "src/components/ui/alert-dialog.tsx",
    "src/components/ui/hover-card.tsx",
    "src/components/ui/context-menu.tsx",
    "src/components/ui/toast.tsx",
    "src/components/ui/sheet.tsx",
    "src/components/ui/popover.tsx",
    "src/components/ui/dropdown-menu.tsx",
    "src/components/ui/alert.tsx",
    "src/components/ui/badge.tsx",
    "src/components/ui/tabs.tsx",
    "src/components/ui/trail-segmented.tsx",
    "src/components/ui/segmented-control.tsx",
    "src/components/ui/item.tsx",
    "src/lib/sidebar-item-style.ts",
  ]
  for (const rel of primitives) {
    const src = read(rel)
    assert.doesNotMatch(src, /\btransition-all\b/, `${rel} 禁用 transition-all`)
    assert.doesNotMatch(src, /\bscale-0\b/, `${rel} 禁用 scale-0 弹层炸出`)
  }

  assert.doesNotMatch(read("src/components/ui/empty.tsx"), /\bborder-dashed\b/)
  assert.doesNotMatch(read("src/components/ui/card.tsx"), /border-t bg-muted\/50/)
  assert.doesNotMatch(read("src/components/ui/dialog.tsx"), /border-t bg-muted\/50/)
  assert.doesNotMatch(read("src/components/ui/alert-dialog.tsx"), /border-t bg-muted\/50/, "alert-dialog.tsx 禁用旧灰底页脚")
  assert.doesNotMatch(read("src/components/ui/alert-dialog.tsx"), /backdrop-blur/, "alert-dialog.tsx 默认暗幕禁用 backdrop-blur")
  assert.doesNotMatch(read("src/components/ui/alert-dialog.tsx"), /\bduration-100\b/)
  assert.doesNotMatch(read("src/components/ui/hover-card.tsx"), /\bduration-100\b/, "hover-card.tsx 禁用旧 100ms 动效")
  assert.doesNotMatch(read("src/components/ui/context-menu.tsx"), /\bduration-100\b/, "context-menu.tsx 禁用旧 100ms 动效")
  const toastSrc = read("src/components/ui/toast.tsx")
  assert.doesNotMatch(toastSrc, /\bshadow-lg\b/, "toast.tsx 禁用旧 shadow-lg，必须消费 --rc-elev-l4")
  assert.doesNotMatch(toastSrc, /\bborder\s+bg-popover\b/, "toast.tsx 禁用旧 border bg-popover 裸框")
  assert.doesNotMatch(toastSrc, /\bbg-clip-padding\b/, "toast.tsx 禁用 bg-clip-padding")
  assert.doesNotMatch(toastSrc, /#[0-9a-fA-F]{3,8}\b/, "toast.tsx 禁用硬编码 hex")
  assert.match(toastSrc, /--rc-elev-l4/, "toast.tsx 必须消费 --rc-elev-l4")
  assert.match(toastSrc, /limit\s*=\s*3/, "toast.tsx 必须显式默认 limit=3")
  assert.match(toastSrc, /top-\[60px\]/, "toast.tsx 桌面端必须避让 52px 顶栏（top-[60px]）")
  assert.match(toastSrc, /z-\[90\]/, "toast.tsx 必须高于模态框与试穿条（z-[90]）")
  assert.match(toastSrc, /origin-top/, "toast.tsx 必须以顶部为缩放原点（origin-top）")
  assert.match(toastSrc, /swipeDirection\s*=\s*\["up",\s*"left",\s*"right"\]/, "toast.tsx 必须显式禁用下滑关闭")
  assert.doesNotMatch(toastSrc, /swipe-direction=down/, "toast.tsx 禁止保留向下滑动退场分支")
  assert.match(toastSrc, /data-ending-style:pointer-events-none/, "toast.tsx 退场态必须禁用指针事件")
  assert.match(toastSrc, /data-limited:pointer-events-none/, "toast.tsx 超限隐藏态必须禁用指针事件")
  assert.match(toastSrc, /data-expanded:after:top-full/, "toast.tsx 悬停桥接仅限展开态启用")
  assert.doesNotMatch(toastSrc, /(?<!data-expanded:)after:top-full/, "toast.tsx 折叠态禁止向下外延悬停桥接")
  assert.match(toastSrc, /aria-label="关闭提示"/, "toast.tsx 关闭按钮必须提供中文无障碍标签")
  assert.doesNotMatch(toastSrc, /after:-inset-2/, "toast.tsx 关闭按钮扩展热区不得侵入左侧 Action")
  // Toast 垂直对齐守卫：单层默认同轴居中，双层切换顶对齐与首行图标微调（禁止双 group-has 嵌套死选择器），过滤空/纯空白文案
  assert.match(toastSrc, /flex h-full items-center/, "toast.tsx ToastContent 必须默认 items-center")
  assert.match(
    toastSrc,
    /has-data-\[slot=toast-title\]:has-data-\[slot=toast-description\]:items-start/,
    "toast.tsx ToastContent 必须仅在标题+副标题双层态切换 items-start"
  )
  assert.match(
    toastSrc,
    /has-data-\[slot=toast-title\]:has-data-\[slot=toast-description\]:\[&>\[data-slot=toast-icon\]\]:mt-0\.5/,
    "toast.tsx 必须在 ToastContent 上用同层 :has():has() 下推直接子级 toast-icon mt-0.5"
  )
  assert.doesNotMatch(
    toastSrc,
    /group-has-data-\[slot=toast-title\][^"'\s]*:group-has-data-\[slot=toast-description\]/,
    "toast.tsx 严禁链式书写双 group-has（Tailwind v4 会编译为双层嵌套死选择器）"
  )
  assert.doesNotMatch(toastSrc, /flex h-full items-start/, "toast.tsx ToastContent 禁止回退无条件 items-start")
  assert.doesNotMatch(toastSrc, /className="mt-0\.5 shrink-0/, "toast.tsx ToastIcon 禁止无条件 mt-0.5")
  assert.match(
    toastSrc,
    /data-slot="toast-icon"\s+className="flex shrink-0 items-center justify-center \[&_svg\]/,
    "toast.tsx ToastIcon 必须默认居中且不含无条件或死选择器 mt-0.5"
  )
  assert.match(toastSrc, /function hasVisibleToastText/, "toast.tsx 必须提供空/纯空白文案守卫函数")
  assert.match(toastSrc, /value\.trim\(\)\.length > 0/, "toast.tsx hasVisibleToastText 必须拦截纯空白字符串")
  assert.match(toastSrc, /Array\.isArray\(value\)/, "toast.tsx hasVisibleToastText 必须递归数组")
  assert.match(toastSrc, /hasTitle \? <ToastTitle \/> : null/, "toast.tsx ToastList 必须按可见性渲染 ToastTitle")
  assert.match(toastSrc, /hasDescription \? <ToastDescription \/> : null/, "toast.tsx ToastList 必须按可见性渲染 ToastDescription")
  assert.match(
    toastSrc,
    /flex shrink-0 items-center gap-2 self-center/,
    "toast.tsx 右侧操作包裹容器必须保持 self-center 水平配对"
  )
  for (const iconToken of [
    "text-success-foreground",
    "text-info-foreground",
    "text-warning-foreground",
    "text-destructive-foreground",
    "motion-reduce:animate-none",
  ]) {
    assert.ok(toastSrc.includes(iconToken), `toast.tsx 必须包含语义/无障碍 token: ${iconToken}`)
  }
  assert.doesNotMatch(read("src/components/ui/switch.tsx"), /#[0-9a-fA-F]{3,8}\b/, "switch.tsx 禁用硬编码 hex")
  assert.doesNotMatch(read("src/lib/sidebar-item-style.ts"), /dark:shadow-none/, "侧栏选中态禁用 dark:shadow-none")
  assert.doesNotMatch(read("src/components/ui/tabs.tsx"), /dark:data-active:shadow-none/, "tabs.tsx 禁用暗色 shadow-none")
})

test("Badge 收敛为 5 语义软底变体且全站零 Badge outline / destructive / rounded-4xl", () => {
  const badgeSrc = read("src/components/ui/badge.tsx")
  assert.doesNotMatch(badgeSrc, /\boutline:/)
  assert.doesNotMatch(badgeSrc, /\bdestructive:/)
  assert.doesNotMatch(badgeSrc, /\bsecondary:/)
  assert.doesNotMatch(badgeSrc, /\brounded-4xl\b/)
  for (const v of ["default:", "info:", "success:", "warning:", "danger:"]) {
    assert.ok(badgeSrc.includes(v), `badge.tsx 缺少标准变体 ${v}`)
  }

  const allFiles = walkTsxFiles(path.join(CONSOLE_ROOT, "src"))
  const violations: string[] = []
  for (const file of allFiles) {
    const rel = path.relative(CONSOLE_ROOT, file)
    const src = readFileSync(file, "utf8")
    if (/<Badge\b[^>]*\bvariant="(outline|destructive|secondary)"/.test(src)) {
      violations.push(rel)
    }
  }
  assert.deepEqual(violations, [], `以下文件仍存在已废弃 Badge 变体: ${violations.join(", ")}`)
})

test("业务代码硬编码 bg-[#...] 拦截棘轮（组件底座零新增）", () => {
  const coreDirs = [
    path.join(CONSOLE_ROOT, "src/components/ui"),
    path.join(CONSOLE_ROOT, "src/lib/sidebar-item-style.ts"),
  ]
  const hits: string[] = []
  for (const target of coreDirs) {
    const files = target.endsWith(".ts") ? [target] : walkTsxFiles(target)
    for (const f of files) {
      const src = readFileSync(f, "utf8")
      if (/\bbg-\[#[0-9a-fA-F]{3,8}\]/.test(src)) {
        hits.push(path.relative(CONSOLE_ROOT, f))
      }
    }
  }
  assert.deepEqual(hits, [], `核心原语禁止硬编码 bg-[#...]: ${hits.join(", ")}`)
})

test("Wave 1 棘轮守卫：核心对话工作区 + 壳体/登录 + P2 微交互零回归", () => {
  const wave1Files = [
    "src/components/ui/motion/attention-list.tsx",
    "src/components/ui/motion/morph-button.tsx",
    "src/components/ui/motion/ai-shimmer-status.tsx",
    "src/components/ui/motion/dynamic-height-box.tsx",
    "src/components/ui/motion/scroll-mask-area.tsx",
    "src/components/ui/motion/keycap.tsx",
    "src/components/ui/sidebar.tsx",
    "src/components/ui/progress.tsx",
    "src/components/ui/toggle.tsx",
    "src/components/ui/compact-filter.tsx",
    "src/components/ui/stale-cache-banner.tsx",
    "src/components/login-screen.tsx",
    "src/components/login-qr-panel.tsx",
    "src/views/sessions-view.tsx",
    "src/components/session-create-draft.tsx",
    "src/components/global-needs-input.tsx",
    "src/components/health-quota-popover.tsx",
    "src/views/botgroups-view.tsx",
    "src/views/trail-groups.css",
    "src/components/botgroup-list-sidebar.tsx",
    "src/components/botgroup-ask-user-card.tsx",
    "src/components/botgroup-pending-asks-drawer.tsx",
    "src/components/botgroup-settings-drawer.tsx",
    "src/components/botgroup-sessions-sheet.tsx",
    "src/components/botgroup-todo-drawer.tsx",
    "src/components/botgroup-transfer-dialog.tsx",
    "src/views/taskbots-view.tsx",
    "src/components/taskbot-sidebar-filter.tsx",
    "src/components/taskbot-worklog-panel.tsx",
    "src/components/taskbot-create-drawer.tsx",
    "src/components/taskbot-preset-avatar-picker.tsx",
    "src/components/task-board/settle-interrupted-dialog.tsx",
    "src/components/task-board/task-board-popover.tsx",
  ]
  const violations: string[] = []
  for (const rel of wave1Files) {
    const src = read(rel)
    if (/dark:[^"'\s]*shadow-none/.test(src)) violations.push(`${rel}: dark:*shadow-none`)
    if (/\btransition-all\b/.test(src)) violations.push(`${rel}: transition-all`)
    if (/\btrail-filter\b/.test(src)) violations.push(`${rel}: .trail-filter`)
    if (/<ToggleGroup\b/.test(src)) violations.push(`${rel}: <ToggleGroup>`)
    if (/border-0 bg-card(?:[^"\n]*)shadow-none|bg-card(?:[^"\n]*)border-0(?:[^"\n]*)shadow-none/.test(src)) {
      violations.push(`${rel}: bg-card+border-0+shadow-none`)
    }
    if (/\bvariant="outline"/.test(src)) violations.push(`${rel}: variant="outline"`)
  }
  assert.deepEqual(violations, [], `Wave 1 零回归守卫命中:\n${violations.join("\n")}`)
})

test("Wave 3 全仓零回归棘轮（含 src/office/**）：光学同源 + 六类违规归零 + layoutId 唯一", () => {
  // 1) --office-shadow-card/desk/lift 在明暗双主题必须同源映射至 --rc-elev-l2/l3/l4
  const css = read("src/index.css")
  for (const mapping of [
    "--office-shadow-card: var(--rc-elev-l2);",
    "--office-shadow-desk: var(--rc-elev-l3);",
    "--office-shadow-lift: var(--rc-elev-l4);",
  ]) {
    const matches = css.match(new RegExp(mapping.replace(/[-/\\^$*+?.()|[\]{}]/g, "\\$&"), "g")) ?? []
    assert.ok(matches.length >= 2, `${mapping} 必须在亮色 :root 与暗色 .dark 两处同源映射`)
  }

  // 2) 扫描整个 apps/console/src/（不再豁免 src/office/**）
  const allSrc = walkTsxFiles(path.join(CONSOLE_ROOT, "src"))
  const violations: string[] = []
  const layoutIdSites = new Map<string, string[]>()

  for (const full of allSrc) {
    const rel = path.relative(CONSOLE_ROOT, full).replace(/\\/g, "/")
    const src = readFileSync(full, "utf8")
    if (/dark:[^"'\s]*shadow-none/.test(src)) violations.push(`${rel}: dark:*shadow-none`)
    if (/\btransition-all\b/.test(src)) violations.push(`${rel}: transition-all`)
    if (/\btrail-filter\b/.test(src)) violations.push(`${rel}: .trail-filter`)
    if (/<ToggleGroup\b/.test(src)) violations.push(`${rel}: <ToggleGroup>`)
    if (/\bvariant="outline"/.test(src)) violations.push(`${rel}: variant="outline"`)
    if (
      rel !== "src/components/ui/surface.tsx" &&
      /(?:bg-card|office-card-surface)(?:[^"\n]*)border-0(?:[^"\n]*)shadow-none|border-0(?:[^"\n]*)(?:bg-card|office-card-surface)(?:[^"\n]*)shadow-none/.test(
        src
      )
    ) {
      violations.push(`${rel}: bg-card/office-card-surface + border-0 + shadow-none`)
    }
    for (const match of src.matchAll(/\blayoutId="([^"]+)"/g)) {
      const id = match[1]!
      const list = layoutIdSites.get(id) ?? []
      list.push(rel)
      layoutIdSites.set(id, list)
    }
  }

  assert.deepEqual(violations, [], `全仓零回归守卫命中:\n${violations.join("\n")}`)

  // 3) 静态 layoutId 字面量全仓零重复
  const duplicates = [...layoutIdSites.entries()]
    .filter(([, files]) => files.length > 1)
    .map(([id, files]) => `${id} -> [${files.join(", ")}]`)
  assert.deepEqual(duplicates, [], `全仓存在重复 layoutId:\n${duplicates.join("\n")}`)
})

test("Check Round 1 双主题深度守卫：禁 rounded-4xl / 泥灰输入框 / 裸 rounded-2xl bg-card 无光学阴影", () => {
  const allSrc = walkTsxFiles(path.join(CONSOLE_ROOT, "src"))
  const violations: string[] = []
  for (const full of allSrc) {
    const rel = path.relative(CONSOLE_ROOT, full).replace(/\\/g, "/")
    const src = readFileSync(full, "utf8")
    const lines = src.split("\n")
    if (/\brounded-4xl\b/.test(src)) {
      violations.push(`${rel}: rounded-4xl`)
    }
    if (/<(?:InputGroup|SelectTrigger|Input|Textarea)\b[^>]*\bbg-muted\b/.test(src)) {
      violations.push(`${rel}: input/select 覆写 bg-muted（破坏明暗不对称输入底）`)
    }
    if (/<Empty\b[^>]*\bborder-dashed\b/.test(src)) {
      violations.push(`${rel}: <Empty> 禁止附带 border-dashed`)
    }
    lines.forEach((line, idx) => {
      if (
        /\brounded-2xl\b/.test(line) &&
        /\bbg-card\b/.test(line) &&
        !/\bshadow-/.test(line) &&
        !/<(?:Card|Surface|DialogContent|SheetContent)\b/.test(line)
      ) {
        violations.push(`${rel}:${idx + 1}: 裸 rounded-2xl bg-card 缺失光学阴影`)
      }
    })
  }
  assert.deepEqual(violations, [], `Check Round 1 双主题深度守卫命中:\n${violations.join("\n")}`)
})

test("Check Round 3 终审守卫：message-scroller L4 / Popover&DialogContent 禁覆写旧阴影 / 风格包海拔阶梯", () => {
  const scroller = read("src/components/ui/message-scroller.tsx")
  assert.match(scroller, /--rc-elev-l4/, "message-scroller.tsx 必须消费 --rc-elev-l4")
  assert.doesNotMatch(scroller, /\bshadow-md\b/, "message-scroller.tsx 禁用旧 shadow-md")

  const runtime = read("src/lib/ui-style-pack-runtime.ts")
  assert.match(runtime, /setProperty\(\s*"--surface-l1",\s*`color-mix\(/, "风格包运行时 --surface-l1 必须衍生阶梯色")
  assert.match(runtime, /setProperty\(\s*"--surface-l4",\s*isDark\s*\?\s*`color-mix\(/, "风格包运行时暗色 --surface-l4 必须衍生提亮")
  assert.doesNotMatch(
    runtime,
    /setProperty\("--surface-l1",\s*p\.surface\)/,
    "风格包运行时严禁将 --surface-l1 与 --surface-l2 硬写为同一 p.surface"
  )

  const allSrc = walkTsxFiles(path.join(CONSOLE_ROOT, "src"))
  const overrides: string[] = []
  for (const full of allSrc) {
    const rel = path.relative(CONSOLE_ROOT, full).replace(/\\/g, "/")
    const src = readFileSync(full, "utf8")
    if (/<(?:PopoverContent|DialogContent)\b[^>]*\bshadow-(?:md|lg|xl|2xl)\b/.test(src)) {
      overrides.push(rel)
    }
  }
  assert.deepEqual(overrides, [], `PopoverContent/DialogContent 禁止覆写旧阴影: ${overrides.join(", ")}`)
})

test("新 Check 1 守卫：DialogFooter/CardFooter/SheetFooter 禁 bg-muted/ 与 border-t border-border 异色断层", () => {
  const allSrc = walkTsxFiles(path.join(CONSOLE_ROOT, "src"))
  const footerViolations: string[] = []
  for (const full of allSrc) {
    const rel = path.relative(CONSOLE_ROOT, full).replace(/\\/g, "/")
    const src = readFileSync(full, "utf8")
    for (const m of src.matchAll(/<(?:DialogFooter|CardFooter|SheetFooter)\b[^>]*>/g)) {
      const tag = m[0]
      if (/\bbg-muted\//.test(tag) || /\bborder-t\b.*\bborder-border\b/.test(tag)) {
        footerViolations.push(`${rel}: ${tag.replace(/\s+/g, " ").slice(0, 120)}`)
      }
    }
  }
  assert.deepEqual(footerViolations, [], `Footer 异色断层/硬底线回流:\n${footerViolations.join("\n")}`)

  const trailGroupsCss = read("src/views/trail-groups.css")
  assert.doesNotMatch(
    trailGroupsCss,
    /box-shadow:\s*0\s+0\s+0\s+2px\s+var\(--sidebar\)/,
    "trail-groups.css 头像叠环必须对齐群顶栏底色 --surface-l1-rail"
  )

  const headerViolations: string[] = []
  for (const full of allSrc) {
    const rel = path.relative(CONSOLE_ROOT, full).replace(/\\/g, "/")
    const src = readFileSync(full, "utf8")
    for (const m of src.matchAll(/<DialogHeader\b[^>]*>/g)) {
      const tag = m[0]
      if (/\bborder-b\b.*\bborder-border\b/.test(tag)) {
        headerViolations.push(`${rel}: ${tag.replace(/\s+/g, " ").slice(0, 120)}`)
      }
    }
  }
  assert.deepEqual(headerViolations, [], `DialogHeader 硬底线回流:\n${headerViolations.join("\n")}`)
})

test("边框圆角渲染守卫：禁 border-transparent/bg-clip-padding + --rc-elev-* 与 TrailSegmented 内联圆角", () => {
  const primitives = [
    "src/components/ui/button.tsx",
    "src/components/ui/input.tsx",
    "src/components/ui/textarea.tsx",
    "src/components/ui/input-group.tsx",
    "src/components/ui/select.tsx",
    "src/components/ui/card.tsx",
    "src/components/ui/surface.tsx",
    "src/components/ui/dialog.tsx",
    "src/components/ui/alert-dialog.tsx",
    "src/components/ui/sheet.tsx",
    "src/components/ui/popover.tsx",
    "src/components/ui/dropdown-menu.tsx",
    "src/components/ui/context-menu.tsx",
    "src/components/ui/hover-card.tsx",
    "src/components/ui/motion/attention-list.tsx",
  ]
  for (const rel of primitives) {
    const src = read(rel)
    assert.doesNotMatch(src, /\bbg-clip-padding\b/, `${rel} 禁用 bg-clip-padding（防 1px 透明裂缝与双弧圆角）`)
    if (src.includes("--rc-elev-")) {
      assert.doesNotMatch(src, /\bborder-transparent\b/, `${rel} 禁用 border-transparent 叠 --rc-elev-*`)
    }
  }

  const segmented = read("src/components/ui/trail-segmented.tsx")
  assert.match(segmented, /style=\{\{\s*borderRadius:/, "trail-segmented.tsx layoutId 滑块必须显式声明 inline borderRadius")

  const css = read("src/index.css")
  assert.doesNotMatch(css, /padding:\s*1\.5px;/, "rc-composer-shell 禁用 1.5px 亚像素 padding")
  assert.doesNotMatch(css, /border-radius:\s*18\.5px;/, "rc-composer-surface 禁用 18.5px 亚像素圆角")
  assert.doesNotMatch(css, /\.dark \.rc-composer-surface\s*\{\s*background:\s*#1E1D1B;/, "暗色输入台禁止硬编码 #1E1D1B")

  const trailShellCss = read("src/trail-shell.css")
  assert.doesNotMatch(
    trailShellCss,
    /\.trail-composer\s+\[data-slot="input-group"\][\s\S]*?--rc-elev-l3/,
    "trail-shell.css 禁止在 ComposerShell 内层 InputGroup 叠绘第二层 --rc-elev-l3 阴影与异形圆角"
  )
  assert.match(
    trailShellCss,
    /\.rc-composer-surface\s*>\s*\[data-slot="input-group"\][\s\S]*?border-radius:\s*inherit;/,
    "trail-shell.css 中 ComposerShell 内层 InputGroup 必须 border-radius: inherit 严格同心"
  )

  const inputGroupSrc = read("src/components/ui/input-group.tsx")
  const shadowCancelMatches = inputGroupSrc.match(/hover:not-disabled:not-focus-visible:shadow-none focus-visible:shadow-none/g) ?? []
  assert.equal(shadowCancelMatches.length, 2, "InputGroupInput 与 InputGroupTextarea 必须同时消除 hover/focus 内框阴影")

  // 全站内外同心圆角系统守卫
  assert.match(read("src/components/ui/card.tsx"), /rounded-t-\[inherit\]/, "CardHeader 必须使用 rounded-t-[inherit]")
  assert.doesNotMatch(read("src/components/ui/card.tsx"), /\brounded-t-xl\b/, "CardHeader 禁用写死 rounded-t-xl")

  const selectSrc = read("src/components/ui/select.tsx")
  assert.doesNotMatch(selectSrc, /"scroll-my-1 p-1"/, "SelectGroup 禁用与 SelectContent 叠加双层 p-1")
  assert.match(selectSrc, /rounded-\[calc\(var\(--radius-xl\)-4px\)\]/, "SelectItem 必须严格同心 calc(var(--radius-xl)-4px)")
  assert.match(read("src/components/ui/dropdown-menu.tsx"), /rounded-\[calc\(var\(--radius-xl\)-4px\)\]/, "DropdownMenu 项必须严格同心")
  assert.match(read("src/components/ui/context-menu.tsx"), /rounded-\[calc\(var\(--radius-xl\)-4px\)\]/, "ContextMenu 项必须严格同心")

  assert.doesNotMatch(segmented, /rounded-\[(12|9|6)px\]/, "trail-segmented.tsx 禁用写死固定 px 圆角")
  assert.doesNotMatch(
    segmented,
    /style=\{\{\s*borderRadius:\s*[^}]*calc\(/,
    "trail-segmented.tsx 禁止将 calc(...) 字符串传给 Motion style.borderRadius（会导致 correctBorderRadius 失灵）"
  )
  assert.match(segmented, /style=\{\{\s*borderRadius:\s*thumbRadiusPx/, "trail-segmented.tsx 必须传真实 px 数值给 Motion layoutId 滑块")
  assert.match(segmented, /calc\(var\(--radius-xl\)-3px\)/, "trail-segmented.tsx sm 档必须使用动态同心公式")
  assert.match(segmented, /calc\(var\(--radius-lg\)-2px\)/, "trail-segmented.tsx xs 档必须使用动态同心公式")

  const fixed20Hits: string[] = []
  for (const full of walkTsxFiles(path.join(CONSOLE_ROOT, "src"))) {
    const rel = path.relative(CONSOLE_ROOT, full).replace(/\\/g, "/")
    if (/rounded(?:-t)?-\[20px\]/.test(readFileSync(full, "utf8"))) fixed20Hits.push(rel)
  }
  assert.deepEqual(fixed20Hits, [], `全仓禁用写死 rounded-[20px]/rounded-t-[20px]: ${fixed20Hits.join(", ")}`)

  // 群列表/侧栏选中浮卡防裁剪与暗色层叠守卫
  assert.doesNotMatch(
    read("src/index.css"),
    /\.dark\s+\.trail-directory\s+\.trail-current::before\s*\{\s*background:\s*var\(--secondary\)/,
    "index.css 暗色 .trail-current::before 禁用扁平 var(--secondary)，必须消费 var(--surface-l2) + var(--rc-elev-l2)"
  )
  assert.match(
    read("src/components/botgroup-list-sidebar.tsx"),
    /viewportClassName=\{[^}]*SIDEBAR_LIST_VIEWPORT_CLASS/,
    "群列表 ScrollArea 必须把内边距放入 viewportClassName，防止 Viewport overflow 裁掉选中卡片左右描边与阴影"
  )
})

test("精工动效原语防“造完吃灰”守卫：全套 motion 原语在业务代码中均有真实导入与使用", () => {
  const allSrc = walkTsxFiles(path.join(CONSOLE_ROOT, "src")).filter(
    (full) => !path.relative(CONSOLE_ROOT, full).replace(/\\/g, "/").startsWith("src/components/ui/motion/")
  )
  const combined = allSrc.map((f) => readFileSync(f, "utf8")).join("\n")

  for (const symbol of [
    "AttentionListItem",
    "MorphButton",
    "CopyMorphButton",
    "AiShimmerStatus",
    "DynamicHeightBox",
    "ScrollMaskArea",
    "Keycap",
    "NumberFlowMetric",
    "HoldConfirmButton",
    "MercuryMenuHighlight",
  ]) {
    const count = (combined.match(new RegExp(`<${symbol}\\b`, "g")) ?? []).length
    assert.ok(count >= 1, `动效原语 ${symbol} 必须在业务源码中有真实挂载（当前 ${count} 处）`)
  }

  // 主导航水银悬停与激活滑块必须使用 numeric inline borderRadius + 浅色放行 data-nav-motion + 禁 shadow-none${ 模板拼接漏编译
  const appShell = read("src/components/app-shell.tsx")
  const navMotionPills = read("src/components/nav-motion-pills.tsx")
  assert.match(navMotionPills, /layoutId="app-sidebar-mercury-hover"/)
  assert.match(navMotionPills, /layoutId="app-sidebar-active-pill"/)
  assert.match(navMotionPills, /style=\{\{\s*borderRadius:\s*10\s*\}\}/)
  assert.match(appShell, /<NavMotionPills\b/)
  assert.match(appShell, /data-nav-motion="true"/)
  assert.doesNotMatch(appShell, /shadow-none\$\{/, "禁止 shadow-none${ 紧贴模板插值导致 Tailwind v4 漏编译 .data-active\\:shadow-none")
  assert.match(read("src/trail-shell.css"), /:not\(\[data-nav-motion="true"\]\)/)

  // 对话阅读走廊滚动动态渐隐（观察内容节点）& 240ms 流式柔焦样式
  const scroller = read("src/components/ui/message-scroller.tsx")
  assert.match(scroller, /maskImage/, "message-scroller.tsx 必须整合滚动边缘动态渐隐")
  assert.match(scroller, /firstElementChild/, "message-scroller.tsx 必须同时观察内容节点响应新消息撑高")
  assert.match(read("src/index.css"), /\.rc-stream-arrive\s*\{/, "index.css 必须定义 .rc-stream-arrive 240ms 流式柔焦")

  // Iteration 2 守卫：代码块柔焦复制（保留冒泡顺序）、协作群 AiShimmerStatus 与流式柔焦、三工作区发送形变、附件/引用入退场、DynamicHeightBox 静止态 overflow-visible
  const codeBlock = read("src/components/ui/code-block.tsx")
  assert.match(codeBlock, /<CopyMorphButton\b/)
  assert.doesNotMatch(codeBlock, /onClickCapture/, "CodeBlockCopyButton 禁止误用 onClickCapture 提前触发")
  assert.match(read("src/components/ui/motion/morph-button.tsx"), /event\.defaultPrevented/, "CopyMorphButton 必须尊重 defaultPrevented 拦截复制")
  assert.match(read("src/views/botgroups-view.tsx"), /<AiShimmerStatus\b/)
  assert.match(read("src/components/botgroup-message-row.tsx"), /rc-stream-arrive/)
  assert.match(read("src/components/session-timeline-row.tsx"), /rc-stream-arrive/)
  assert.match(read("src/components/ui/motion/dynamic-height-box.tsx"), /overflow-visible/)
  assert.match(read("src/components/pending-attachments-strip.tsx"), /<AnimatePresence\b/)
  assert.match(read("src/components/message-quote-widgets.tsx"), /<AnimatePresence\b/)
  for (const view of ["src/views/botgroups-view.tsx", "src/views/sessions-view.tsx", "src/views/taskbots-view.tsx"]) {
    assert.match(read(view), /<MorphButton\b/, `${view} 必须接入 MorphButton 实现发送/停止原地柔焦形变`)
  }

  // Iteration 3 守卫：7 颗物理微动效图标禁无限循环、响应减弱动效、全部真实挂载（剔除 import 行）；NumberFlowMetric 放宽防切字
  const animatedIcons = read("src/components/ui/motion/animated-icons.tsx")
  assert.match(animatedIcons, /useReducedMotion/, "animated-icons.tsx 必须响应 prefers-reduced-motion")
  assert.doesNotMatch(animatedIcons, /repeat:\s*Infinity/, "animated-icons.tsx 严禁使用 repeat: Infinity 常驻循环")
  const appShellNoImports = appShell.replace(/^import[\s\S]*?from\s+["'][^"']+["']\s*$/gm, "")
  for (const icon of [
    "AnimatedSettingsIcon",
    "AnimatedBellIcon",
    "AnimatedRefreshIcon",
    "AnimatedFolderOpenIcon",
    "AnimatedTrashIcon",
    "AnimatedSlidersIcon",
    "AnimatedSparklesIcon",
  ]) {
    const mounted =
      (combined.match(new RegExp(`<${icon}\\b`, "g")) ?? []).length +
      (appShellNoImports.match(new RegExp(`\\b${icon}\\b`, "g")) ?? []).length
    assert.ok(mounted >= 1, `微动效图标 ${icon} 必须在业务代码中真实挂载或引用（当前 ${mounted} 处）`)
  }
  assert.match(read("src/components/ui/motion/number-flow-metric.tsx"), /h-\[1\.2em\]/)

  // Iteration 4 守卫：HoldConfirmButton 键盘可达、响应减弱动效、280ms pathLength 描边 + 全站 4 处真实高危接入
  const holdConfirm = read("src/components/ui/motion/hold-confirm-button.tsx")
  assert.match(holdConfirm, /useReducedMotion/, "HoldConfirmButton 必须响应 prefers-reduced-motion")
  assert.match(holdConfirm, /onKeyDown/, "HoldConfirmButton 必须支持键盘按住触发")
  assert.match(holdConfirm, /onKeyUp/, "HoldConfirmButton 必须支持键盘松手取消")
  assert.match(holdConfirm, /pathLength/, "HoldConfirmButton 必须包含 SVG 勾号描边动效")
  assert.match(read("src/components/ui/alert-dialog.tsx"), /requireHold/, "ConfirmAlertDialog 必须支持 requireHold")
  assert.match(read("src/components/sandbox-browser-settings-parts.tsx"), /<HoldConfirmButton\b/)
  assert.match(read("src/components/memory-governance/memory-hygiene-panel.tsx"), /<HoldConfirmButton\b/)
  assert.match(read("src/views/providers-view.tsx"), /requireHold/)
  assert.match(read("src/views/taskbots-view.tsx"), /requireHold/)

  // Iteration 5 守卫：Tabs 共享底线滑移 + 短菜单水银高亮 + 多步弹窗动态高度
  assert.match(read("src/components/ui/tabs.tsx"), /TabsPrimitive\.Indicator/, "ui/tabs.tsx 必须接入 TabsPrimitive.Indicator 共享底线滑移")
  assert.doesNotMatch(
    read("src/components/skills/skill-editor-drawer.tsx"),
    /<TabsList[^>]*bg-muted/,
    "skill-editor-drawer.tsx 禁止遗留盒状 TabsList bg-muted"
  )
  assert.match(read("src/components/ui/motion/mercury-menu-highlight.tsx"), /useReducedMotion/, "MercuryMenuHighlight 必须响应 prefers-reduced-motion")
  for (const menuFile of [
    "src/components/ui/dropdown-menu.tsx",
    "src/components/ui/context-menu.tsx",
    "src/components/ui/select.tsx",
  ]) {
    assert.match(read(menuFile), /<MercuryMenuHighlight\b/, `${menuFile} 必须接入 MercuryMenuHighlight`)
  }
  for (const dialogFile of [
    "src/components/provider-add-dialogs.tsx",
    "src/components/templates/blueprint-apply-dialog.tsx",
    "src/components/templates/publish-market-dialog.tsx",
  ]) {
    assert.match(read(dialogFile), /<DynamicHeightBox\b/, `${dialogFile} 必须接入 DynamicHeightBox 消除切步高度瞬跳`)
  }

  // Iteration 6 守卫：水银菜单缩放还原 + 资源卡 L2-hover 光学微抬影 + 9 大二级视图均非静态空白页
  const mercury = read("src/components/ui/motion/mercury-menu-highlight.tsx")
  assert.match(mercury, /offsetWidth/, "mercury-menu-highlight.tsx 必须还原入场 scaleX 缩放")
  assert.match(mercury, /offsetHeight/, "mercury-menu-highlight.tsx 必须还原入场 scaleY 缩放")
  for (const cardFile of [
    "src/components/provider-card.tsx",
    "src/components/templates/template-cards.tsx",
    "src/components/plugins/plugin-marketplace-panel.tsx",
    "src/views/skills-view.tsx",
  ]) {
    assert.match(read(cardFile), /--rc-elev-l2-hover/, `${cardFile} 必须接入 L2->L2-hover 光学微抬影`)
  }
  const viewExpectations: Array<[string, RegExp]> = [
    ["src/views/skills-view.tsx", /AnimatedRefreshIcon|AnimatedSlidersIcon|AnimatedTrashIcon/],
    ["src/views/plugins-view.tsx", /AnimatedRefreshIcon|NumberFlowMetric/],
    ["src/views/providers-view.tsx", /AnimatedRefreshIcon/],
    ["src/views/templates-view.tsx", /AnimatedRefreshIcon|AnimatedTrashIcon/],
    ["src/views/automation-view.tsx", /AnimatedRefreshIcon|AiShimmerStatus|NumberFlowMetric/],
    ["src/views/memory-view.tsx", /AnimatedRefreshIcon|AnimatedSettingsIcon|NumberFlowMetric/],
    ["src/views/local-files-view.tsx", /AnimatedRefreshIcon/],
    ["src/views/usage-view.tsx", /AnimatedRefreshIcon|NumberFlowMetric/],
    ["src/components/system-about-panel.tsx", /AnimatedRefreshIcon/],
  ]
  for (const [rel, pattern] of viewExpectations) {
    assert.match(read(rel), pattern, `${rel} 必须真实接入精工动效原语（零空白页）`)
  }

  // Iteration 7 守卫：Office 全视图动效同源 + mercury 除零保护
  assert.match(mercury, />\s*0\.01\s*\?/, "mercury-menu-highlight.tsx 必须具备 > 0.01 除零保护")
  const officeNavPills = read("src/office/components/office-nav-motion-pills.tsx")
  assert.match(officeNavPills, /layoutId="office-sidebar-mercury-hover"/)
  assert.match(officeNavPills, /layoutId="office-sidebar-active-pill"/)
  assert.match(officeNavPills, /style=\{\{\s*borderRadius:\s*10\s*\}\}/)
  assert.match(read("src/office/components/office-sidebar-ledger.tsx"), /<OfficeNavMotionPills\b/)
  assert.match(read("src/office/views/office-groups-message-list.tsx"), /<AiShimmerStatus\b/)
  assert.match(read("src/office/views/office-briefings-view.tsx"), /<AiShimmerStatus\b/)
  assert.match(read("src/office/views/office-task-stream.tsx"), /rc-stream-arrive/)
  assert.match(read("src/office/views/office-employee-chat-bubble.tsx"), /<CopyMorphButton\b/)
  assert.match(read("src/office/views/office-groups-composer.tsx"), /<MorphButton\b/)
  assert.match(read("src/office/office-l3-approval-card.tsx"), /<DynamicHeightBox\b/)
  assert.match(read("src/office/views/office-assets-items.tsx"), /--rc-elev-l2-hover/)
  assert.match(read("src/office/views/office-assets-view.tsx"), /<NumberFlowMetric\b/)
  assert.match(read("src/office/views/office-team-view.tsx"), /<NumberFlowMetric\b/)

  // Iteration 8 守卫：GPU 合成层瘦身 + 减弱动效全覆盖 + 切后台防误触 + 帧合并与内容监听 cleanup
  assert.doesNotMatch(
    read("src/components/ui/motion/number-flow-metric.tsx"),
    /will-change-transform/,
    "NumberFlowMetric 禁止常驻 will-change-transform 浪费 GPU 合成层显存"
  )
  const sidebarSrc = read("src/components/ui/sidebar.tsx")
  const sidebarTransitionLines = sidebarSrc
    .split(/\r?\n/)
    .filter((line) => line.includes("transition-["))
  assert.ok(sidebarTransitionLines.length >= 4, "sidebar.tsx 应检出全部 transition-[ 声明")
  for (const line of sidebarTransitionLines) {
    assert.match(
      line,
      /motion-reduce:transition-none/,
      `sidebar.tsx 过渡类必须配套 motion-reduce:transition-none: ${line.trim()}`
    )
  }
  const holdSrc = read("src/components/ui/motion/hold-confirm-button.tsx")
  assert.match(holdSrc, /addEventListener\("visibilitychange"/)
  assert.match(holdSrc, /removeEventListener\("visibilitychange"/)
  const dhSrc = read("src/components/ui/motion/dynamic-height-box.tsx")
  assert.match(dhSrc, /requestAnimationFrame/)
  assert.match(dhSrc, /cancelAnimationFrame/)
  assert.match(dhSrc, /observer\.disconnect\(\)/)
  const scrollMaskSrc = read("src/components/ui/motion/scroll-mask-area.tsx")
  assert.match(scrollMaskSrc, /firstElementChild/)
  assert.match(scrollMaskSrc, /mo\?\.disconnect\(\)/)
  assert.match(scrollMaskSrc, /ro\.disconnect\(\)/)
  assert.match(read("src/office/views/office-task-stream.tsx"), /seeded/)
  assert.match(read("src/office/views/office-groups-message-list.tsx"), /seeded/)

  // Iteration 9 收官总守卫：ScrollMaskArea 真实接入双长滚动区 + Keycap 扩展
  assert.match(read("src/office/views/office-groups-view.tsx"), /<ScrollMaskArea\b/)
  assert.match(read("src/components/botgroup-todo-drawer.tsx"), /<ScrollMaskArea\b/)
  assert.match(read("src/components/settings/settings-shell-search.tsx"), /<Keycap\b/)
  assert.match(read("src/components/memory-governance/memory-approval-inbox.tsx"), /<Keycap\b/)
})

test("全站空态舞台重整守卫：零像素山景位图、纯 CSS Token 矢量徽标、默认起手台与窄屏零重复", () => {
  const scenery = read("src/components/trail-empty-scenery.tsx")
  const css = read("src/index.css")
  const draft = read("src/components/session-create-draft.tsx")
  const sessions = read("src/views/sessions-view.tsx")
  const groups = read("src/views/botgroups-view.tsx")
  const sidebar = read("src/components/botgroup-list-sidebar.tsx")
  const taskbots = read("src/views/taskbots-view.tsx")
  const guides = read("src/components/templates/template-empty-guides.tsx")

  assert.doesNotMatch(scenery, /morning\.png|dusk\.png|pixelated|#[0-9a-fA-F]{3,8}\b/)
  assert.match(scenery, /bg-\[var\(--surface-l2\)\]/)
  assert.match(scenery, /var\(--brand-dot\)/)
  assert.match(scenery, /export function TrailEmptyWatermark/)
  assert.doesNotMatch(css, /--trail-empty-scenery-/)

  assert.match(draft, /<TrailEmptyWatermark\s*\/>/)
  assert.match(draft, /max-w-\[740px\]/)
  assert.doesNotMatch(draft, /<h2 className="sr-only">新建会话<\/h2>/)
  assert.match(sessions, /<TrailEmptyScenery route="sessions" compact className="mb-1 md:hidden"/)
  assert.match(sidebar, /<TrailEmptyScenery route="groups" compact className="mb-1 md:hidden"|<TrailEmptyScenery route="groups" compact className="mb-3 md:hidden"/)
  assert.doesNotMatch(sidebar, /variant="outline"|variant=\{[^}]*"outline"/)
  assert.match(taskbots, /<TrailEmptyScenery route="taskbots" compact className="mb-1 md:hidden"/)
  assert.match(groups, /选择一个协作群，或组建新团队/)
  assert.match(taskbots, /选择一个智能体，或创建新角色/)
  assert.match(guides, /<TrailEmptyScenery route="groups" compact \/>/)
  assert.match(guides, /<TrailEmptyScenery route="taskbots" compact \/>/)
})

test("全站左侧目录顶部心智统一守卫：唯一收起图标、三栏顺序与标尺、禁用旧 tablist 与野生 34px 搜索框", () => {
  const groupSidebar = read("src/components/botgroup-list-sidebar.tsx")
  const groupSwitcher = read("src/components/botgroup-header-switcher.tsx")
  const boardAgents = read("src/components/task-board/task-board-agents.tsx")
  const taskbots = read("src/views/taskbots-view.tsx")
  const sessions = read("src/views/sessions-view.tsx")
  const taskbotFilter = read("src/components/taskbot-sidebar-filter.tsx")
  const importDialog = read("src/components/import-threads-dialog.tsx")

  // 唯一收起/展开图标（消灭 « vs PanelLeft 双套分裂；协作群折叠为 0px 后展开图标位于顶栏快切组件）
  assert.match(groupSidebar, /PanelLeftCloseIcon/)
  assert.match(groupSwitcher, /PanelLeftOpenIcon/)
  assert.doesNotMatch(groupSidebar, /Chevrons(?:Left|Right)Icon/)
  assert.doesNotMatch(groupSwitcher, /Chevrons(?:Left|Right)Icon/)
  assert.match(boardAgents, /PanelLeftCloseIcon/)
  assert.match(boardAgents, /PanelLeftOpenIcon/)
  assert.doesNotMatch(boardAgents, /Chevrons(?:Left|Right)Icon/)

  // 三栏 .trail-sky 统一 px-3 与 15px 标题字阶
  assert.match(groupSidebar, /className="trail-sky flex shrink-0 items-center justify-between px-3"/)
  assert.match(taskbots, /className="trail-sky flex shrink-0 items-center justify-between px-3"/)
  assert.match(sessions, /className="trail-sky flex shrink-0 items-center justify-between px-3"/)
  for (const [name, src] of [
    ["botgroup-list-sidebar.tsx", groupSidebar],
    ["taskbots-view.tsx", taskbots],
    ["sessions-view.tsx", sessions],
  ] as const) {
    assert.match(
      src,
      /<h1 className="text-\[15px\] font-semibold leading-tight tracking-\[-0\.01em\] text-foreground">/,
      `${name} 顶栏标题必须统一 text-[15px] font-semibold leading-tight tracking-[-0.01em] text-foreground`
    )
  }

  // 智能体禁用旧手写 bg-muted/55 role="tablist"，改用 TrailSegmented 且搜索在分段器之前
  assert.doesNotMatch(taskbots, /role="tablist"[\s\S]{0,120}bg-muted\/55/)
  assert.match(taskbots, /layoutId="taskbots-workspace-mode-header"/)
  assert.match(taskbots, /layoutId="taskbots-workspace-mode-sidebar"/)
  const taskbotsFilterIdx = taskbots.indexOf("<TaskBotSidebarFilter")
  const taskbotsSegIdx = taskbots.indexOf('layoutId="taskbots-workspace-mode-sidebar"')
  assert.ok(
    taskbotsFilterIdx > 0 && taskbotsSegIdx > taskbotsFilterIdx,
    "taskbots-view.tsx 侧栏必须遵循「标题 → 搜索框 → 分段切换」黄金顺序"
  )

  // 协作群与智能体搜索框均收缩为顶栏放大镜按钮按需展开（Escape 收起、清空按钮齐全）
  assert.match(groupSidebar, /aria-expanded=\{searchVisible\}/)
  assert.match(groupSidebar, /event\.key !== "Escape"/)
  assert.match(groupSidebar, /<InputGroup[\s\S]*?aria-label="搜索协作群"[\s\S]*?aria-label="清空搜索"/)
  assert.match(taskbots, /aria-expanded=\{sidebarSearchVisible\}/)
  assert.match(taskbots, /<TaskBotSidebarTagFilterButton/)
  assert.match(taskbotFilter, /if \(!searchVisible && !showActiveTag\)[\s\S]*?return null/)
  assert.match(taskbotFilter, /event\.key !== "Escape"/)

  // 消除野生 h-[34px] / size-[34px] 搜索框与筛选钮
  assert.doesNotMatch(taskbotFilter, /h-\[34px\]|size-\[34px\]/)
  assert.match(taskbotFilter, /px-3 pb-2/)
  assert.doesNotMatch(importDialog, /(?<!-)h-\[34px\]|bg-muted pr-8 pl-8/)
})

test("AI 扫光文字对比度守卫：禁 currentColor 配 background-clip:text 递归塌陷透明与父子合成层冲突", () => {
  const css = read("src/index.css")
  const shimmerMatch = css.match(/\.rc-ai-shimmer-text\s*\{[\s\S]*?\}/)
  assert.ok(shimmerMatch, "index.css 必须定义 .rc-ai-shimmer-text")
  assert.doesNotMatch(
    shimmerMatch[0],
    /currentColor/,
    ".rc-ai-shimmer-text 严禁在 color: transparent 下使用 currentColor（会导致文字全隐身）"
  )
  assert.match(shimmerMatch[0], /--foreground/)

  const shimmerComp = read("src/components/ui/motion/ai-shimmer-status.tsx")
  assert.match(
    shimmerComp,
    /<m\.span[\s\S]*?running && "rc-ai-shimmer-text"/,
    "AiShimmerStatus 必须将 rc-ai-shimmer-text 直接挂在文本承载节点 m.span 上"
  )
  assert.doesNotMatch(shimmerComp, /filter:\s*"blur\(/, "AiShimmerStatus 禁用 blur 触发独立合成层破坏文字裁剪")
})

test("全站零左侧装饰侧杠守卫：禁止 inset 左边条（含双参简写）、border-l-[2.5/3px] 与 left-0 竖条", () => {
  const insetSideBarPattern = /inset[_ ]+(?:2(?:\.\d+)?|3(?:\.\d+)?)px[_ ]+0(?:[_ ]|$)/
  const navMotion = read("src/components/nav-motion-pills.tsx")
  const trailCss = read("src/trail-shell.css")
  assert.doesNotMatch(navMotion, insetSideBarPattern, "主导航滑块禁止左侧竖杠边条")
  assert.doesNotMatch(trailCss, insetSideBarPattern, "Trail 导航选中态禁止左侧竖杠边条")

  const sideBarViolations: string[] = []
  for (const full of walkTsxFiles(path.join(CONSOLE_ROOT, "src"))) {
    const rel = path.relative(CONSOLE_ROOT, full).replace(/\\/g, "/")
    const src = readFileSync(full, "utf8")
    if (insetSideBarPattern.test(src)) {
      sideBarViolations.push(`${rel}: inset left side bar`)
    }
    if (/\bborder-l-\[(?:2\.5|3)px\]/.test(src)) {
      sideBarViolations.push(`${rel}: border-l side bar`)
    }
    if (/left-0\s+w-\[(?:2\.5|3)px\]/.test(src)) {
      sideBarViolations.push(`${rel}: absolute left-0 side bar`)
    }
  }
  assert.deepEqual(sideBarViolations, [], `全站禁止出现左侧装饰侧杠:\n${sideBarViolations.join("\n")}`)
})

test("全站 Zero-Hairline 棘轮守卫：白名单外零 divide-y、零顶栏 border-b、零非白名单 <Separator>", () => {
  const css = read("src/index.css")
  assert.match(css, /@layer components\s*\{[\s\S]*?\.rc-header-fade\s*\{[\s\S]*?\.rc-footer-fade\s*\{/, ".rc-header-fade / .rc-footer-fade 必须置于 @layer components 防止覆盖 sticky/z-20")
  assert.match(read("src/trail-shell.css"), /--rc-fade-surface:\s*var\(--surface-l1-rail\)/)
  assert.doesNotMatch(read("src/trail-shell.css"), /rail-foot\s*\{[^}]*border-top:/)
  assert.doesNotMatch(read("src/components/task-board/task-board.css"), /\.tb-root header[\s\S]{0,120}border-bottom:/)
  assert.match(read("src/components/ui/table.tsx"), /border-border\/35/)

  const hairlineWhitelist = new Set([
    "src/components/ui/table.tsx",
    "src/components/ui/separator.tsx",
    "src/components/ui/dropdown-menu.tsx",
    "src/components/ui/context-menu.tsx",
    "src/components/ui/select.tsx",
    "src/components/ui/sidebar.tsx",
    "src/components/ui/item.tsx",
    "src/components/ui/field.tsx",
    "src/components/ui/card.tsx",
    "src/components/ui/input-group.tsx",
    "src/components/ui/toggle-group.tsx",
    "src/components/ui/scroll-area.tsx",
    "src/components/ui/accordion.tsx",
    "src/components/ui/marker.tsx",
    "src/components/usage-charts.tsx",
    "src/components/markdown-content.tsx",
    "src/office/office-markdown.tsx",
    "src/office/preview/office-preview-body.tsx",
  ])
  const violations: string[] = []
  for (const full of walkTsxFiles(path.join(CONSOLE_ROOT, "src"))) {
    const rel = path.relative(CONSOLE_ROOT, full).replace(/\\/g, "/")
    if (hairlineWhitelist.has(rel) || rel.toLowerCase().includes("diff")) continue
    const src = readFileSync(full, "utf8")
    if (/\bdivide-y\b/.test(src)) violations.push(`${rel}: divide-y`)
    if (/<Separator\b/.test(src)) violations.push(`${rel}: <Separator>`)
    if (/<header\b[^>]*className="[^"]*\bborder-b\b/.test(src)) {
      violations.push(`${rel}: <header> border-b`)
    }
  }
  assert.deepEqual(violations, [], `Zero-Hairline 棘轮守卫命中:\n${violations.join("\n")}`)
})

test("协作委派无框表面守卫（方案 3）：去硬线框与左竖条，启用顶缘 1.5px 呼吸细光", () => {
  const mentionUi = read("src/components/botgroup-mention-ui.tsx")
  const msgRow = read("src/components/botgroup-message-row.tsx")
  const css = read("src/index.css")

  assert.match(mentionUi, /group\/relay flex min-h-\[30px\] w-full items-center justify-between gap-2 rounded-lg bg-transparent/)
  assert.doesNotMatch(mentionUi, /group\/relay[\s\S]{0,180}border-border\/85/)
  assert.match(mentionUi, /rc-bg-handoff-card relative flex min-w-0 flex-col gap-1\.5 overflow-hidden rounded-\[var\(--radius-xl\)\] bg-\[var\(--surface-l2\)\] px-3\.5 py-2\.5 shadow-\[var\(--rc-elev-l2\)\]/)
  assert.doesNotMatch(mentionUi, /rc-bg-handoff-card[\s\S]{0,180}border-border\/85/)
  assert.match(msgRow, /isProgress &&[\s\S]{0,120}bg-\[var\(--surface-l1\)\]/)
  assert.doesNotMatch(msgRow, /isProgress &&[\s\S]{0,120}border-border\/85/)
  assert.doesNotMatch(css, /\.rc-bg-handoff-card(?:\[data-state="[^"]+"\])?::before/)
  assert.doesNotMatch(css, /\.rc-bg-handoff-card\[data-state="[^"]+"\]\s*\{[^}]*border-color:/)
  assert.match(css, /\.rc-bg-handoff-card::after\s*\{[\s\S]*?height:\s*1\.5px;/)
  assert.match(css, /@keyframes rc-bg-top-glow-breathe/)
  assert.match(css, /\.rc-bg-handoff-card\[data-state="running"\]::after\s*\{[\s\S]*?rc-bg-top-glow-breathe/)
})

test("顶栏零常驻磁盘预警守卫：不在 app-shell 挂载全局 DiskWarning，保留存储管理页内提示", () => {
  const appShell = read("src/components/app-shell.tsx")
  const storageCard = read("src/components/storage-management-card.tsx")
  assert.doesNotMatch(appShell, /<DiskWarning\b|<DiskStatusProvider\b/)
  assert.match(storageCard, /<DiskWarning\s+snapshot=\{data\?\.disk\}\s*\/>/)
})

test("群设置抽屉「会话与风险操作」守卫：禁 tonal-surface ItemGroup 内套 L2 卡片，保持 16px 基线与高危实底确认", () => {
  const drawer = read("src/components/botgroup-settings-drawer.tsx")
  const start = drawer.indexOf("Section 5: 会话与风险操作")
  const end = drawer.indexOf("{commitErrorMessage && (", start)
  assert.ok(start > 0 && end > start, "应定位到 Section 5: 会话与风险操作 区块")
  const section = drawer.slice(start, end)

  assert.match(section, /<ItemGroup className="tonal-surface gap-0 overflow-hidden rounded-xl">/)
  assert.doesNotMatch(section, /tonal-surface gap-0 rounded-xl px-3/)
  const listItemTags = [...section.matchAll(/<div role="listitem"[^>]*>/g)].map((m) => m[0])
  assert.equal(listItemTags.length, 2, "Section 5 应包含 2 个 listitem 操作行")
  for (const tag of listItemTags) {
    assert.doesNotMatch(tag, /rounded-lg|bg-\[var\(--surface-l2\)\]|shadow-\[var\(--rc-elev-l2\)\]/, `Section 5 listitem 禁止套 L2 卡片: ${tag}`)
  }
  assert.match(section, /inlineConfirm === "topic" \? "bg-\[var\(--warning-soft\)\]" : "bg-transparent"/)
  assert.match(section, /inlineConfirm === "delete"\s*\?\s*"bg-\[var\(--destructive-soft\)\]"\s*:\s*"bg-transparent"/)
  assert.match(section, /className=\{inlineConfirm \? "px-0" : "px-4"\}/)
  assert.match(section, /variant=\{inlineConfirm === "topic" \? "secondary" : "ghost"\}/)
  assert.match(section, /variant=\{inlineConfirm === "delete" \? "secondary" : "danger-soft"\}/)
  assert.match(section, /variant="danger"[\s\S]{0,360}确认永久删除/)
})

test("群设置抽屉「群成员方阵」选中态守卫：禁 BotAvatar 白-黑-白双层套圈与负责人压头贴纸", () => {
  const drawer = read("src/components/botgroup-settings-drawer.tsx")
  const start = drawer.indexOf('<div className="grid grid-cols-4 gap-x-1.5 gap-y-2.5">')
  const end = drawer.indexOf("{/* 末尾 '+' 格 */}", start)
  assert.ok(start > 0 && end > start, "应定位到群成员 4 列方阵区块")
  const grid = drawer.slice(start, end)

  assert.doesNotMatch(
    grid,
    /ring-2 ring-foreground ring-offset-2/,
    "群成员选中态严禁对 BotAvatar 施加 ring-2 ring-foreground ring-offset-2 双层白框"
  )
  assert.doesNotMatch(grid, /absolute -top-1 -right-1/, "负责人标识禁止压在头像右上角")
  assert.doesNotMatch(grid, /shadow-\[var\(--rc-elev-l3\)\]/, "群成员选中格禁止叠绘生硬 --rc-elev-l3 灰框")
  assert.match(grid, /bg-\[color-mix\(in_srgb,var\(--brand-dot\)_10%,transparent\)\]/)
  assert.match(grid, /shadow-\[inset_0_0_0_1px_color-mix\(in_srgb,var\(--brand-dot\)_28%,transparent\)\]/)
  assert.match(grid, /title="群负责人（默认统筹）"/)
})

test("协作群实时胶囊防抖动守卫：满宽固定轨道、双胶囊同构、定宽时钟与折叠隔离", () => {
  const mentionUi = read("src/components/botgroup-mention-ui.tsx")
  const liveStart = mentionUi.indexOf("export function BotGroupLiveWorkCards(")
  const liveEnd = mentionUi.indexOf("export function BotGroupDispatchStatusCapsule(", liveStart)
  const dispatchEnd = mentionUi.indexOf("export interface BotGroupPendingOutboundItem", liveEnd)
  assert.ok(liveStart > 0 && liveEnd > liveStart && dispatchEnd > liveEnd, "应定位到双胶囊组件区块")
  const liveSrc = mentionUi.slice(liveStart, liveEnd)
  const dispatchSrc = mentionUi.slice(liveEnd, dispatchEnd)

  // BotGroupLiveWorkCards：禁 w-fit / max-width 过渡 / 孤立 text-[11.5px] / ring-card
  assert.doesNotMatch(liveSrc, /\bw-fit\b/, "BotGroupLiveWorkCards 严禁使用 w-fit 动态伸缩")
  assert.doesNotMatch(liveSrc, /transition-\[max-width/, "BotGroupLiveWorkCards 禁止残留 max-width 过渡")
  assert.match(liveSrc, /h-11 w-\[calc\(100%-40px\)\] max-w-\[720px\] shrink-0/)
  assert.match(liveSrc, /bg-\[var\(--surface-l4\)\]/)
  assert.match(liveSrc, /bg-\[var\(--warning-soft\)\]/)
  assert.match(liveSrc, /transition-\[background-color,box-shadow,border-radius\]/)
  assert.match(liveSrc, /format="clock"/)
  assert.match(liveSrc, /min-w-\[42px\] shrink-0 text-right font-mono/)
  assert.match(liveSrc, /w-\[44px\] shrink-0 cursor-pointer items-center justify-end/)
  assert.match(liveSrc, /rounded-\[var\(--radius-xl\)\] bg-\[var\(--surface-l2\)\]/)
  assert.doesNotMatch(liveSrc, /ring-1 ring-card/, "叠放小头像应使用 box-shadow 而非 ring-card")
  assert.doesNotMatch(liveSrc, /truncate text-\[11\.5px\] text-muted-foreground/, "正在回复文案必须统一 text-xs leading-5")

  // BotGroupDispatchStatusCapsule：像素级同构
  assert.match(dispatchSrc, /h-11 w-\[calc\(100%-40px\)\] max-w-\[720px\] shrink-0/)
  assert.match(dispatchSrc, /flex h-9 w-full items-center justify-between gap-2\.5 rounded-\[var\(--radius-xl\)\] border-0/)
  assert.match(dispatchSrc, /bg-\[var\(--surface-l4\)\]/)
  assert.match(dispatchSrc, /bg-\[var\(--warning-soft\)\]/)
  assert.doesNotMatch(dispatchSrc, /border-border\/85|bg-card\/96/, "过渡胶囊禁止回退旧硬框样式")

  // .rc-bg-collapse 折叠隔离
  const css = read("src/index.css")
  assert.match(css, /\.rc-bg-collapse\s*\{[\s\S]*?visibility:\s*hidden;/)
  assert.match(css, /\.rc-bg-collapse\[data-open="true"\]\s*\{[\s\S]*?visibility:\s*visible;/)
  assert.match(css, /\.rc-bg-collapse-inner\s*\{[\s\S]*?min-width:\s*0;[\s\S]*?width:\s*100%;[\s\S]*?contain:\s*layout style;/)
})
