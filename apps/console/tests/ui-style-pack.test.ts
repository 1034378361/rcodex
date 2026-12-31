import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import {
  buildOfficialStylePackTemplate,
  computeHexContrastRatio,
  isOfficialStylePackId,
  OFFICIAL_UI_STYLE_PACK_IDS,
  OFFICIAL_UI_STYLE_PACKS,
  UI_STYLE_PACK_MAX_BYTES,
  validateUiStylePackClient,
  type UiStylePackPaletteV2,
} from "../src/lib/ui-style-pack-schema.ts"
import {
  BUILTIN_CAPABILITY_PLUGINS,
  isCapabilityPluginEnabled,
  sanitizeBuiltinPluginsMap,
} from "../src/shells/builtin-plugin-registry.ts"

const readConsole = (rel: string) =>
  readFileSync(new URL(`../src/${rel}`, import.meta.url), "utf8")

test("builtin-plugin-registry 正确管理办公四件套默认态与显式覆写、防未知键污染", () => {
  assert.equal(BUILTIN_CAPABILITY_PLUGINS.length, 4)
  for (const p of BUILTIN_CAPABILITY_PLUGINS) {
    assert.equal(isCapabilityPluginEnabled(p.id, "office", {}), true)
    assert.equal(isCapabilityPluginEnabled(p.id, "dev", {}), false)
  }

  const sanitized = sanitizeBuiltinPluginsMap({
    "builtin.office-voice": { office: false, dev: true },
    "unknown.evil": { office: true },
    __proto__: { polluted: true },
  })
  assert.deepEqual(sanitized, { "builtin.office-voice": { office: false, dev: true } })
  assert.equal(isCapabilityPluginEnabled("builtin.office-voice", "office", sanitized), false)
  assert.equal(isCapabilityPluginEnabled("builtin.office-voice", "dev", sanitized), true)
})

test("5 套官方风格预设亮/暗全组对比度达标，ID 与后端白名单对齐并兼容 warm-paper", () => {
  assert.deepEqual(
    OFFICIAL_UI_STYLE_PACKS.map((p) => p.id),
    [...OFFICIAL_UI_STYLE_PACK_IDS]
  )
  assert.deepEqual(
    [...OFFICIAL_UI_STYLE_PACK_IDS],
    ["default", "geek-deep-space", "high-contrast", "kyoto-split", "amber-midnight"]
  )
  assert.equal(isOfficialStylePackId("warm-paper"), true)
  for (const pack of OFFICIAL_UI_STYLE_PACKS) {
    for (const mode of ["light", "dark"] as const) {
      const p: UiStylePackPaletteV2 = pack.tokens[mode]
      assert.ok(
        computeHexContrastRatio(p.foreground, p.background) >= 4.5,
        `${pack.id}.${mode} fg/bg AA`
      )
      assert.ok(
        computeHexContrastRatio(p.foreground, p.surface) >= 4.5,
        `${pack.id}.${mode} fg/surface AA`
      )
      assert.ok(
        computeHexContrastRatio(p.primaryForeground, p.primary) >= 4.5,
        `${pack.id}.${mode} primaryFg/primary AA`
      )
      assert.ok(
        computeHexContrastRatio(p.foregroundMuted, p.background) >= 3.0,
        `${pack.id}.${mode} muted/bg >= 3.0`
      )
      if (p.sidebar && p.sidebarForeground) {
        assert.ok(
          computeHexContrastRatio(p.sidebarForeground, p.sidebar) >= 4.5,
          `${pack.id}.${mode} sidebarFg/sidebar AA`
        )
      }
      if (p.accent && p.accentForeground) {
        assert.ok(
          computeHexContrastRatio(p.accentForeground, p.accent) >= 4.5,
          `${pack.id}.${mode} accentFg/accent AA`
        )
      }
      if (p.userBubble && p.userBubbleForeground) {
        assert.ok(
          computeHexContrastRatio(p.userBubbleForeground, p.userBubble) >= 4.5,
          `${pack.id}.${mode} userBubbleFg/userBubble AA`
        )
      }
    }
  }
})

test("validateUiStylePackClient 兼容 v1、校验 v2 氛围与 3 组 AA 纠偏并输出防拍扁软提示", () => {
  const tpl = buildOfficialStylePackTemplate()
  const parsedTpl = JSON.parse(tpl)
  assert.equal(parsedTpl.schemaVersion, 2)
  const okRes = validateUiStylePackClient(tpl)
  assert.equal(okRes.ok, true)
  assert.equal(okRes.severeContrast, false)
  assert.equal(okRes.pack?.schemaVersion, 2)

  // v1 向后兼容：仅保留 8 色，不透传 v2 字段
  const v1Pack = {
    schemaVersion: 1,
    id: "legacy-v1-theme",
    name: "旧版风格",
    density: "default",
    radius: "default",
    fontPreset: "system-cn",
    tokens: {
      light: OFFICIAL_UI_STYLE_PACKS[0]!.tokens.light,
      dark: OFFICIAL_UI_STYLE_PACKS[0]!.tokens.dark,
    },
  }
  const v1Res = validateUiStylePackClient(v1Pack)
  assert.equal(v1Res.ok, true)
  assert.equal(v1Res.pack?.schemaVersion, 1)

  // v2 氛围透明度夹逼 0~0.18
  const glowObj = structuredClone(parsedTpl)
  glowObj.atmosphere.ambientGlowOpacity = 0.8
  const glowRes = validateUiStylePackClient(glowObj)
  assert.equal(glowRes.ok, true)
  assert.equal(glowRes.pack?.schemaVersion, 2)
  if (glowRes.pack?.schemaVersion === 2) {
    assert.equal(glowRes.pack.atmosphere?.ambientGlowOpacity, 0.18)
  }

  // 非法 elevationStyle / ambientGlow 拒绝
  const badElev = structuredClone(parsedTpl)
  badElev.atmosphere.elevationStyle = "glass"
  assert.equal(validateUiStylePackClient(badElev).ok, false)

  // 3 组 v2 AA 对比度自动纠偏（sidebarForeground / accentForeground / userBubbleForeground）
  const badV2 = structuredClone(parsedTpl)
  badV2.tokens.light.sidebar = "#101828"
  badV2.tokens.light.sidebarForeground = "#1E293B"
  badV2.tokens.light.accent = "#D94E2A"
  badV2.tokens.light.accentForeground = "#C2410C"
  badV2.tokens.light.userBubble = "#1E3A8A"
  badV2.tokens.light.userBubbleForeground = "#1D4ED8"
  const badV2Res = validateUiStylePackClient(badV2)
  assert.equal(badV2Res.ok, true)
  assert.ok(badV2Res.warnings.length >= 3)
  assert.ok(badV2Res.autoFixedPack?.schemaVersion === 2)
  if (badV2Res.autoFixedPack?.schemaVersion === 2) {
    const lt = badV2Res.autoFixedPack.tokens.light
    assert.ok(computeHexContrastRatio(lt.sidebarForeground!, lt.sidebar!) >= 4.5)
    assert.ok(computeHexContrastRatio(lt.accentForeground!, lt.accent!) >= 4.5)
    assert.ok(computeHexContrastRatio(lt.userBubbleForeground!, lt.userBubble!) >= 4.5)
  }

  // 防拍扁软提示（background ≈ surface 且无独立 sidebar/rail）
  const flatObj = structuredClone(v1Pack)
  flatObj.id = "flat-warn-test"
  flatObj.tokens.light = {
    ...flatObj.tokens.light,
    background: "#FFFFFF",
    surface: "#FDFDFD",
  }
  const flatRes = validateUiStylePackClient(flatObj)
  assert.equal(flatRes.ok, true)
  assert.equal(flatRes.severeContrast, false)
  assert.ok(flatRes.warnings.some((w) => w.includes("背景与卡片底色过于接近")))

  // 拦截 url() / backdrop-filter / <script
  const evilUrl = tpl.replace("#F5F3EC", "url(https://evil.test/x.png)")
  assert.equal(validateUiStylePackClient(evilUrl).ok, false)

  const evilFilter = tpl.replace("我的专属风格", "backdrop-filter:blur(10px)")
  assert.equal(validateUiStylePackClient(evilFilter).ok, false)

  // 拦截超 16 KB
  const oversized = JSON.stringify({
    ...parsedTpl,
    description: "x".repeat(UI_STYLE_PACK_MAX_BYTES + 100),
  })
  assert.equal(validateUiStylePackClient(oversized).ok, false)

  // 严重低对比度检测 + 自动纠偏
  const blindObj = structuredClone(parsedTpl)
  blindObj.tokens.light.background = "#111111"
  blindObj.tokens.light.foreground = "#181818"
  const blindRes = validateUiStylePackClient(blindObj)
  assert.equal(blindRes.ok, true)
  assert.equal(blindRes.severeContrast, true)
  assert.ok(blindRes.autoFixedPack)
  assert.ok(
    computeHexContrastRatio(
      blindRes.autoFixedPack!.tokens.light.foreground,
      blindRes.autoFixedPack!.tokens.light.background
    ) >= 4.5
  )
})

test("MANAGED_STYLE_VARS 完整覆盖运行时写入变量，切回 default 清理全量 dataset 与样式", () => {
  const runtimeSrc = readConsole("lib/ui-style-pack-runtime.ts")
  const listMatch = runtimeSrc.match(/export const MANAGED_STYLE_VARS = \[([\s\S]*?)\] as const/)
  assert.ok(listMatch, "必须导出 MANAGED_STYLE_VARS")
  const managed = new Set(
    [...listMatch![1]!.matchAll(/"(--[a-z0-9-]+)"/g)].map((m) => m[1]!)
  )
  const writtenVars = [...runtimeSrc.matchAll(/root\.style\.setProperty\("(--[a-z0-9-]+)"/g)].map(
    (m) => m[1]!
  )
  assert.ok(writtenVars.length > 40)
  for (const key of writtenVars) {
    assert.ok(managed.has(key), `CSS 变量 ${key} 必须登记到 MANAGED_STYLE_VARS`)
  }
  for (const token of ["info", "success", "warning", "destructive"]) {
    for (const suffix of ["", "-soft", "-foreground", "-border"]) {
      const key = `--${token}${suffix}`
      assert.ok(managed.has(key), `语义变量 ${key} 必须登记到 MANAGED_STYLE_VARS`)
    }
  }
  for (const ds of ["uiStylePack", "uiStyleDensity", "uiStyleElevation", "uiStyleContour"]) {
    assert.ok(runtimeSrc.includes(`delete root.dataset.${ds}`), `切回 default 必须清理 dataset.${ds}`)
  }

  const trailCss = readConsole("trail-shell.css")
  assert.ok(!trailCss.includes("backdrop-filter"), "trail-shell.css 风格包严禁 backdrop-filter")
  assert.ok(trailCss.includes("var(--trail-sidebar-glow"))
  assert.ok(trailCss.includes("var(--trail-stage-bg-image"))
  assert.match(trailCss, /:is\(\.trail-groups,\s*\.trail-chat-list\)\s*\{\s*background-color:\s*var\(--surface-l1-rail\);/)
  assert.match(trailCss, /:is\(\.trail-group-header,\s*\.trail-header\)[\s\S]*?background-color:\s*var\(--surface-l1-rail\);/)
})

test("PRD-30 静态安全守卫：15s 硬编码高对比回退条、零毛玻璃、0 KB 插槽与统一 3 分组", () => {
  const trialBar = readConsole("components/plugins/ui-style-pack-trial-bar.tsx")
  assert.ok(!trialBar.includes("var(--"), "15 秒安全回退条严禁引用任何 CSS 变量")
  assert.ok(trialBar.includes("bg-[#161618]"))
  assert.ok(trialBar.includes("恢复默认"))
  assert.ok(trialBar.includes("保留使用"))

  const toolSlots = readConsole("components/plugins/builtin-tool-slots.tsx")
  assert.ok(toolSlots.includes("if (!enabled) return null"))
  assert.ok(toolSlots.includes("lazyWithRecovery"))

  const devPlugins = readConsole("components/system-plugins-panel.tsx")
  const officePanels = readConsole("office/views/office-settings-panels.tsx")
  assert.ok(devPlugins.includes("扩展与通道"))
  assert.ok(officePanels.includes("扩展与通道"))
  assert.ok(devPlugins.includes("<BuiltinCapabilityPluginsSection"))
  assert.ok(officePanels.includes("<BuiltinCapabilityPluginsSection"))

  const importDlg = readConsole("components/plugins/ui-style-pack-import-dialog.tsx")
  const styleSec = readConsole("components/plugins/ui-style-pack-section.tsx")
  const miniPreview = readConsole("components/plugins/ui-style-pack-mini-preview.tsx")
  for (const [name, src] of [
    ["trialBar", trialBar],
    ["toolSlots", toolSlots],
    ["importDlg", importDlg],
    ["styleSec", styleSec],
    ["miniPreview", miniPreview],
  ] as const) {
    assert.ok(!src.includes("backdrop-blur"), `${name} 严禁包含 backdrop-blur`)
  }
})

test("研发态会话 / 智能体 / 协作群三处均已接通文档高清预览与标记精修懒加载抽屉", () => {
  const toolSlots = readConsole("components/plugins/builtin-tool-slots.tsx")
  const previewDrawer = readConsole("components/plugins/dev-office-preview-drawer.tsx")
  const sessionsView = readConsole("views/sessions-view.tsx")
  const taskbotsView = readConsole("views/taskbots-view.tsx")
  const botgroupsView = readConsole("views/botgroups-view.tsx")
  const inlineGallery = readConsole("components/inline-image-gallery.tsx")
  const appEntry = readConsole("App.tsx")

  assert.ok(!toolSlots.includes("window.open"), "builtin-tool-slots 不得残留 window.open 占位")
  assert.ok(toolSlots.includes("DevOfficePreviewHost"))
  assert.ok(toolSlots.includes("dispatchDevOfficePreview"))
  assert.ok(inlineGallery.includes("dispatchDevOfficePreview"))
  assert.ok(inlineGallery.includes("预览 / 标记"))
  assert.ok(appEntry.includes("Object.keys(info.builtinPlugins).length > 0"))
  assert.ok(previewDrawer.includes("OfficeDeliverablePreviewStage"))
  assert.ok(previewDrawer.includes("disableBlur"))
  assert.ok(!previewDrawer.includes("backdrop-blur"))

  // P0 防死循环卡死守卫：handleClose 稳定引用、useEffect 不依赖 onClose、具备超时与可恢复错态
  assert.ok(
    toolSlots.includes("const handleClose = React.useCallback("),
    "DevOfficePreviewHost 的 handleClose 必须使用 useCallback 稳定引用"
  )
  assert.ok(
    toolSlots.includes("setDispatchedRequest(null)\n  }, [sourceKind, sourceId])"),
    "切换 sourceKind/sourceId 时必须清空旧 dispatchedRequest"
  )
  assert.ok(
    !previewDrawer.includes("}, [request, onClose])"),
    "DevOfficePreviewDrawer 的加载 effect 严禁依赖 onClose，防止父组件重渲染导致无限重载"
  )
  assert.ok(
    previewDrawer.includes("}, [request, retryNonce])"),
    "DevOfficePreviewDrawer 加载 effect 应仅依赖 [request, retryNonce]"
  )
  assert.ok(previewDrawer.includes("DEV_OFFICE_PREVIEW_TIMEOUT_MS"))
  assert.ok(previewDrawer.includes("setRetryNonce"))

  for (const [name, src] of [
    ["sessions-view.tsx", sessionsView],
    ["taskbots-view.tsx", taskbotsView],
    ["botgroups-view.tsx", botgroupsView],
  ] as const) {
    assert.ok(src.includes("<DevOfficePreviewHost"), `${name} 必须挂载 DevOfficePreviewHost`)
    assert.ok(
      src.includes('useBuiltinCapabilityEnabled("builtin.office-preview", "dev")'),
      `${name} 必须受 builtin.office-preview 研发开关控制`
    )
  }
})
