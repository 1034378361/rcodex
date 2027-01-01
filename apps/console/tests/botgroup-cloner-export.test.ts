import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import { setImmediate as settle } from "node:timers/promises"
import { GlobalRegistrator } from "@happy-dom/global-registrator"

const panel = (file: string) =>
  readFileSync(
    new URL(
      "../../../plugins/rcodex.botgroup-cloner/panel/" + file,
      import.meta.url
    ),
    "utf8"
  )
const groups = ["g0", "g1", "g2"].map((id) => ({
  id,
  name: id,
  memberCount: 1,
}))
const payload = (name: string) => ({
  template: { group: { name }, members: [] },
  markdownText: "# " + name,
})
const button = (id: string) => document.getElementById(id) as HTMLButtonElement
const banner = () => button("global-banner").textContent
const preview = () => button("export-preview").textContent
const actions = ["btn-copy-export", "btn-download-export", "btn-use-for-clone"]

async function setup(t: test.TestContext) {
  GlobalRegistrator.register()
  t.after(async () => {
    await GlobalRegistrator.unregister()
  })
  document.body.innerHTML = panel("index.html")
    .split("<body>")[1]
    .split("<script")[0]

  const requests: Array<
    PromiseWithResolvers<ReturnType<typeof payload>> & { id: string }
  > = []
  const lists: Array<PromiseWithResolvers<typeof groups>> = []
  const copies: string[] = []
  const downloads: { filename: string; content: string }[] = []
  const bridge = {
    events: { on() {} },
    ui: {
      getContext: async () => ({ locale: "en" }),
      copyText: async (text: string) => copies.push(text),
      downloadFile: async (file: { filename: string; content: string }) =>
        downloads.push(file),
      notify: async () => {},
    },
    botgroups: {
      list() {
        const request = Promise.withResolvers<typeof groups>()
        lists.push(request)
        return request.promise
      },
      getCloneResources: async () => ({
        existingBots: [],
        providers: [],
        existingGroupNames: [],
        limits: { maxGroups: 50, maxBots: 100 },
      }),
      exportTemplate(id: string) {
        const request = {
          id,
          ...Promise.withResolvers<ReturnType<typeof payload>>(),
        }
        requests.push(request)
        return request.promise
      },
      previewImport: async () => ({ valid: true, memberResolutions: [] }),
    },
  }
  // 运行插件实际入口，只替换宿主 RPC。显式结算每个请求，不依赖定时器顺序。
  Object.assign(window, { rcodex: bridge })
  new Function(panel("combobox.js") + "\n" + panel("panel.js"))()
  await settle()
  lists[0].resolve(groups)
  await settle()
  requests[0].resolve(payload("g0"))
  await settle()
  assert.equal(preview(), "# g0")

  const source = button("export-group-select")
  function select(index: number) {
    source.click()
    document.querySelectorAll<HTMLElement>('[role="option"]')[index].click()
    assert.equal(source.value, "g" + index)
    const request = requests.at(-1)!
    assert.equal(request.id, source.value)
    return request
  }
  function blocked() {
    assert.equal(preview(), "")
    for (const id of actions) {
      assert.equal(button(id).disabled, true, id)
      // 即使外部派发事件绕过按钮禁用，也不能消费旧模板。
      button(id).dispatchEvent(new Event("click"))
    }
    assert.equal(copies.length, 0)
    assert.equal(downloads.length, 0)
    assert.equal(button("target-group-name").value, "")
  }
  function verify(name: string, json = false) {
    const content = json
      ? JSON.stringify(payload(name).template, null, 2)
      : "# " + name
    assert.equal(preview(), content)
    for (const id of actions) {
      assert.equal(button(id).disabled, false)
      button(id).click()
    }
    assert.deepEqual(copies, [content])
    assert.equal(downloads[0].content, content)
    assert.equal(
      downloads[0].filename,
      name + "-template." + (json ? "json" : "md")
    )
    assert.equal(button("target-group-name").value, name)
  }
  const refresh = () => {
    button("btn-refresh").click()
    return lists.at(-1)!
  }
  return { requests, select, refresh, blocked, verify, source }
}

test("快速切群时迟到的成功和失败都不改变最新群的三个导出操作", async (t) => {
  const { select, verify, source } = await setup(t)
  button("fmt-json").click()
  const first = select(1)
  const second = select(0)
  const current = select(2)
  current.resolve(payload("g2"))
  await settle()
  first.resolve(payload("g1"))
  second.reject(new Error("obsolete"))
  await settle()
  assert.equal(source.value, "g2")
  assert.equal(banner(), "")
  verify("g2", true)
})

test("切群加载和失败时清空旧模板，刷新重试后仅能操作当前群", async (t) => {
  const { select, refresh, blocked, requests, verify } = await setup(t)
  const pending = select(1)
  blocked()
  pending.reject(new Error("failed"))
  await settle()
  assert.equal(banner(), "failed")
  blocked()
  refresh().resolve(groups)
  await settle()
  assert.equal(requests[2].id, "g1")
  requests[2].resolve(payload("g1"))
  await settle()
  assert.equal(banner(), "")
  verify("g1")
})

test("同群多次刷新从列表请求开始失效，忽略旧列表和同群旧模板", async (t) => {
  const { blocked, refresh, requests, verify } = await setup(t)
  const stale = refresh()
  blocked()
  refresh().resolve(groups)
  await settle()
  refresh().resolve(groups)
  await settle()
  requests[2].resolve(payload("new"))
  await settle()
  requests[1].resolve(payload("old"))
  stale.resolve([])
  await settle()
  verify("new")
})

test("刷新后群列表为空，迟到的导出不能恢复预览或操作", async (t) => {
  const { select, refresh, source, blocked } = await setup(t)
  const pending = select(1)
  refresh().resolve([])
  await settle()
  pending.resolve(payload("g1"))
  await settle()
  assert.equal(source.value, "")
  assert.ok(source.disabled)
  blocked()
})

test("刷新中切换群时忽略过期列表错误，最新刷新失败时禁用导出", async (t) => {
  const { select, refresh, blocked } = await setup(t)
  const stale = refresh()
  select(2).resolve(payload("g2"))
  await settle()
  stale.reject(new Error("obsolete"))
  await settle()
  assert.equal(banner(), "")
  assert.equal(preview(), "# g2")
  refresh().reject(new Error("unavailable"))
  await settle()
  assert.equal(banner(), "unavailable")
  blocked()
})

test("切回同一群后最新请求失败，早期成功不能恢复旧稿或清除当前错误", async (t) => {
  const { select, blocked } = await setup(t)
  const first = select(1)
  const second = select(2)
  select(1).reject(new Error("latest failure"))
  await settle()
  first.resolve(payload("stale"))
  second.reject(new Error("other failure"))
  await settle()
  assert.equal(banner(), "latest failure")
  blocked()
})

test("刷新移除原群后只能导出回退群，旧本机加载不能覆盖克隆草稿", async (t) => {
  const { select, refresh, requests, source, blocked, verify } = await setup(t)
  const stale = select(1)
  refresh().resolve([groups[2]])
  await settle()
  assert.equal(source.value, "g2")
  assert.equal(requests[2].id, "g2")
  stale.resolve(payload("old"))
  await settle()
  blocked()
  requests[2].resolve(payload("g2"))
  await settle()
  button("tab-import").click()
  button("btn-load-source").click()
  button("tab-export").click()
  verify("g2")
  requests[3].resolve(payload("stale local draft"))
  await settle()
  assert.equal(button("target-group-name").value, "g2")
})
