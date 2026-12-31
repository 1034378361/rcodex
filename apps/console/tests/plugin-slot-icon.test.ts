import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { createServer } from "vite"
import { isMonochromeCurrentColorSvgDataUri as monochrome } from "../src/lib/plugin-monochrome-icon.ts"

const base64 = (svg: string) =>
  "data:image/svg+xml;base64," + Buffer.from(svg).toString("base64")
const cloner = readFileSync(
  new URL("../../../plugins/rcodex.botgroup-cloner/icon.svg", import.meta.url),
  "utf8"
)
const gradient = base64(
  '<svg stroke="currentColor"><linearGradient id="g"/><path fill="url(#g)"/></svg>'
)

test("只将明确使用 currentColor 的简单单色 SVG 作为蒙版", () => {
  assert.ok(monochrome(base64(cloner)))
  assert.ok(
    monochrome(
      "data:image/svg+xml;charset=utf-8," +
        encodeURIComponent(
          "<svg fill='CURRENTCOLOR'><path stroke='none'/></svg>"
        )
    )
  )
  for (const paint of [
    "red",
    "#fff",
    "rgb(1 2 3)",
    "hsl(0 50% 80%)",
    "oklch(1 0 0)",
    "url(#g)",
  ]) {
    assert.equal(
      monochrome(
        base64(`<svg stroke="currentColor"><path fill="${paint}"/></svg>`)
      ),
      false
    )
  }
  for (const source of [
    gradient,
    "data:image/svg+xml;base64,!",
    "data:image/svg+xml;charset=utf-8,%zz",
    base64('<svg fill="none"><path/></svg>'),
    base64('<svg stroke="currentColor"><image/></svg>'),
    base64('<svg stroke="currentColor"><radialGradient/></svg>'),
    base64('<svg fill="currentColor" style="color:red"></svg>'),
    base64('<svg fill="currentColor" color="red"></svg>'),
    base64('<svg fill="currentColor"><path stop-color="blue"/></svg>'),
  ])
    assert.equal(monochrome(source), false)
})

test("PluginSlotIcon 单色继承文字色，彩色和位图保留 img，缺失或不安全地址回退 Copy", async (t) => {
  const server = await createServer({
    configFile: false,
    resolve: {
      alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) },
    },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => server.close())
  const { PluginSlotIcon } = await server.ssrLoadModule(
    "/src/components/plugins/plugin-slot-icon.tsx"
  )
  const render = (logo?: string) =>
    renderToStaticMarkup(
      createElement(PluginSlotIcon, { logo, icon: "copy", className: "size-4" })
    )
  const mask = render(base64(cloner))
  assert.match(mask, /data-slot="plugin-slot-icon-mask"/)
  assert.match(mask, /background-color:currentColor/)
  assert.match(mask, /mask-image:url/)
  assert.match(mask, /size-4/)
  assert.doesNotMatch(mask, /<img/)
  for (const src of [
    gradient,
    "data:image/png;base64,AAAA",
    "data:image/webp;base64,AAAA",
    "/user-plugins/example/assets/logo.svg",
  ]) {
    const html = render(src)
    assert.match(html, /<img /)
    assert.ok(html.includes(`src="${src}"`))
    assert.doesNotMatch(html, /mask-image/)
  }
  assert.match(render(), /lucide-copy/)
  assert.match(render("javascript:void(0)"), /lucide-copy/)
})
