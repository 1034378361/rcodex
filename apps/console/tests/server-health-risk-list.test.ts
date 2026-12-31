import assert from "node:assert/strict"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { createElement, type ComponentType } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { createServer } from "vite"

async function loadServerHealthRiskList(t: test.TestContext) {
  const server = await createServer({
    configFile: false,
    resolve: { alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) } },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => server.close())
  const mod = await server.ssrLoadModule("/src/components/server-health-risk-list.tsx")
  return mod.ServerHealthRiskList as ComponentType<{
    risks?: Array<Record<string, unknown>>
  }>
}

test("health risk list separates label and detail so long paths do not break headings", async (t) => {
  const ServerHealthRiskList = await loadServerHealthRiskList(t)
  const markup = renderToStaticMarkup(createElement(ServerHealthRiskList, {
    risks: [
      { id: "disk-critical", label: "磁盘空间不足", detail: "剩余 4%。", tone: "risk", message: "历史文案" },
      { id: "disk-low", label: "磁盘空间偏低", detail: "/data/remote_vibecoding_app 剩余约 9.2%。", tone: "attention" },
    ],
  }))

  assert.match(markup, /<li class="[^"]*bg-destructive-soft[^"]*">[\s\S]*?<div class="font-medium leading-tight">磁盘空间不足<\/div><div class="[^"]*\[overflow-wrap:anywhere\][^"]*">剩余 4%。<\/div>/)
  assert.match(markup, /<li class="[^"]*bg-warning-soft[^"]*">[\s\S]*?<div class="font-medium leading-tight">磁盘空间偏低<\/div><div class="[^"]*\[overflow-wrap:anywhere\][^"]*">\/data\/remote_vibecoding_app 剩余约 9\.2%。<\/div>/)
  assert.doesNotMatch(markup, /历史文案/)
})

test("health risk list retains partial and legacy text without rendering blank rows", async (t) => {
  const ServerHealthRiskList = await loadServerHealthRiskList(t)
  const markup = renderToStaticMarkup(createElement(ServerHealthRiskList, {
    risks: [
      { label: " 磁盘探针不可用 " },
      { detail: " 负载持续偏高。 " },
      { code: "legacy", level: "risk", message: "旧版 Gateway 告警" },
      { label: " ", detail: "", message: " " },
    ],
  }))

  assert.match(markup, />磁盘探针不可用<\/span><\/li>/)
  assert.match(markup, />负载持续偏高。<\/span><\/li>/)
  assert.match(markup, /<li class="[^"]*bg-destructive-soft[^"]*"><span class="\[overflow-wrap:anywhere\]">旧版 Gateway 告警<\/span><\/li>/)
  assert.equal([...markup.matchAll(/<li /g)].length, 3)
})

test("health risk list does not render an empty warning container", async (t) => {
  const ServerHealthRiskList = await loadServerHealthRiskList(t)
  for (const risks of [undefined, [], [{ id: "missing-text" }]]) {
    assert.equal(renderToStaticMarkup(createElement(ServerHealthRiskList, { risks })), "")
  }
})
