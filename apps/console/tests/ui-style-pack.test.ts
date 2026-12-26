import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import {
  buildOfficialStylePackTemplate,
  computeHexContrastRatio,
  OFFICIAL_UI_STYLE_PACKS,
  UI_STYLE_PACK_MAX_BYTES,
  validateUiStylePackClient,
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

test("3 套官方风格预设亮/暗全组对比度达标，ID 与后端白名单对齐", () => {
  assert.deepEqual(
    OFFICIAL_UI_STYLE_PACKS.map((p) => p.id),
    ["default", "geek-deep-space", "high-contrast"]
  )
  for (const pack of OFFICIAL_UI_STYLE_PACKS) {
    for (const mode of ["light", "dark"] as const) {
      const p = pack.tokens[mode]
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
    }
  }
})

test("validateUiStylePackClient 严格拦截危险注入、超限体积并自动纠偏低对比度色板", () => {
  const tpl = buildOfficialStylePackTemplate()
  const okRes = validateUiStylePackClient(tpl)
  assert.equal(okRes.ok, true)
  assert.equal(okRes.severeContrast, false)

  // 拦截 url() / backdrop-filter / <script
  const evilUrl = tpl.replace("#F2F6F1", "url(https://evil.test/x.png)")
  assert.equal(validateUiStylePackClient(evilUrl).ok, false)

  const evilFilter = tpl.replace("我的专属风格", "backdrop-filter:blur(10px)")
  assert.equal(validateUiStylePackClient(evilFilter).ok, false)

  // 拦截超 16 KB
  const oversized = JSON.stringify({
    ...JSON.parse(tpl),
    description: "x".repeat(UI_STYLE_PACK_MAX_BYTES + 100),
  })
  assert.equal(validateUiStylePackClient(oversized).ok, false)

  // 低对比度检测 + 自动纠偏
  const blindObj = JSON.parse(tpl)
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
  for (const [name, src] of [
    ["trialBar", trialBar],
    ["toolSlots", toolSlots],
    ["importDlg", importDlg],
    ["styleSec", styleSec],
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
