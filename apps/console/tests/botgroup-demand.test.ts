import assert from "node:assert/strict"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { GlobalRegistrator } from "@happy-dom/global-registrator"
import { act, createElement, useRef, useState } from "react"
import { createServer } from "vite"
import {
  demandFromMessage,
  joinedWindows,
  mergeDemands,
} from "../src/lib/botgroup-demand.ts"
import { gatewayApi, type BotGroupMessage } from "../src/lib/gateway-api.ts"

const row = (seq: number) =>
  ({
    seq,
    senderType: "user",
    content: "# 需求\n> /home/me/private",
  }) as BotGroupMessage
test("主需求排除拍板、空白和强制中断，过滤路径并保留附件", () => {
  for (const meta of [
    { forcedInterrupt: true },
    { replyToAskId: "a" },
    { replyToAskSeq: 1 },
    { resolvedAskSeqs: [1] },
  ]) {
    assert.equal(demandFromMessage({ ...row(1), meta }), null)
  }
  assert.equal(demandFromMessage({ ...row(1), content: " " }), null)
  const a = demandFromMessage(row(2))!
  assert.equal(a.preview, "需求 …")
  const b = demandFromMessage({
    ...row(1),
    content: "",
    attachments: [{ kind: "image", originalName: "/data/user/a.jpg" }],
  } as BotGroupMessage)!
  assert.equal(b.preview, "a.jpg")
  assert.deepEqual(
    mergeDemands([a], [a, b]).map((i) => i.seq),
    [1, 2]
  )
  assert.equal(joinedWindows([row(2)], [row(3)]), true)
  assert.equal(joinedWindows([row(2)], [row(4)]), false)
})

test("需求索引分页传递独立游标并转义群 ID", async (t) => {
  t.mock.method(globalThis, "fetch", async (url: string) => {
    assert.match(String(url), /g%2Fa\/demand-anchors\?limit=50&beforeSeq=81$/)
    return Response.json({ ok: true })
  })
  await gatewayApi.getBotGroupDemandAnchors("g/a", { beforeSeq: 81 })
})

test("相邻合并，断层替换，历史追平后自动恢复，切群取消迟到翻页", async (t) => {
  GlobalRegistrator.register()
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true)
  const server = await createServer({
    configFile: false,
    resolve: {
      alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) },
    },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  const { createRoot } = await import("react-dom/client")
  const root = createRoot(document.createElement("div"))
  t.after(async () => {
    await act(() => root.unmount())
    await server.close()
    Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT")
    await GlobalRegistrator.unregister()
  })
  const { useBotGroupHistory } = await server.ssrLoadModule(
    "/src/hooks/use-botgroup-history.ts"
  )
  const { gatewayApi: api } = await server.ssrLoadModule(
    "/src/lib/gateway-api.ts"
  )
  let state: ReturnType<typeof useBotGroupHistory>
  let rows: BotGroupMessage[] = []
  let syncs = 0
  function Harness({ groupId }: { groupId: string }) {
    const [items, setRows] = useState([row(5), row(6)])
    rows = items
    state = useBotGroupHistory({
      groupId,
      rows: { current: items },
      latest: useRef(6),
      setRows,
      setMore: () => {},
      resetOlder: () => {},
      suspend: () => {},
      sync: () => syncs++,
      older: { cancel() {} },
      silent: { cancel() {} },
      merge: (a: BotGroupMessage[], b: BotGroupMessage[]) =>
        a.concat(b).sort((x, y) => x.seq - y.seq),
    })
    return null
  }
  await act(async () => root.render(createElement(Harness, { groupId: "a" })))
  await act(async () => state.mergePage([row(4)], true, true, 6))
  assert.equal(state.detached, false)
  assert.deepEqual(
    rows.map((r) => r.seq),
    [4, 5, 6]
  )
  await act(async () => state.mergePage([row(1)], false, true, 6))
  assert.equal(state.detached, true)
  assert.deepEqual(
    rows.map((r) => r.seq),
    [1]
  )
  api.getBotGroupTimeline = async (_: string, opts: { afterSeq: number }) => {
    assert.equal(opts.afterSeq, 1)
    return {
      messages: [2, 3, 4, 5, 6].map(row),
      hasMoreNewer: false,
      latestSeq: 6,
    }
  }
  await act(async () => state.loadNewer())
  assert.equal(state.detached, false)
  assert.equal(syncs, 2)
  await act(async () => state.mergePage([row(20)], true, true, 30))
  let resolve!: (page: unknown) => void
  api.getBotGroupTimeline = () =>
    new Promise((done) => {
      resolve = done
    })
  await act(async () => {
    void state.loadNewer()
    state.setUnread(3)
  })
  await act(async () => root.render(createElement(Harness, { groupId: "b" })))
  await act(async () => resolve({ messages: [row(21)] }))
  assert.equal(state.detached, false)
  assert.equal(state.unread, 0)
  assert.deepEqual(
    rows.map((r) => r.seq),
    [20]
  )
})

test("LRU 切群不卸载需求轨时，立即隐藏旧锚点并丢弃迟到的分页", async (t) => {
  GlobalRegistrator.register()
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true)
  const server = await createServer({
    configFile: false,
    resolve: {
      alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) },
    },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  const { createRoot } = await import("react-dom/client")
  const host = document.createElement("div")
  const root = createRoot(host)
  const viewport = document.createElement("div")
  Object.defineProperties(viewport, {
    clientWidth: { value: 900 },
    clientHeight: { value: 640 },
  })
  const original = globalThis.ResizeObserver
  Reflect.set(
    globalThis,
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        callback()
      }
      observe() {}
      disconnect() {}
    }
  )
  t.after(async () => {
    await act(() => root.unmount())
    await server.close()
    Reflect.set(globalThis, "ResizeObserver", original)
    Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT")
    await GlobalRegistrator.unregister()
  })
  const { BotGroupDemandRail } = await server.ssrLoadModule(
    "/src/components/botgroup-demand-rail.tsx"
  )
  const { gatewayApi: api } = await server.ssrLoadModule(
    "/src/lib/gateway-api.ts"
  )
  const pending: {
    groupId: string
    signal: AbortSignal
    finish: (seq: number) => void
  }[] = []
  api.getBotGroupDemandAnchors = (
    groupId: string,
    { signal }: { signal: AbortSignal }
  ) =>
    new Promise((resolve) =>
      pending.push({
        groupId,
        signal,
        finish: (seq) =>
          resolve({
            groupId,
            latestSeq: seq,
            items: [{ seq, preview: groupId }],
            hasMore: groupId === "a",
            nextBeforeSeq: seq,
          }),
      })
    )
  const render = (groupId: string, seq: number) =>
    act(async () => {
      root.render(
        createElement(BotGroupDemandRail, {
          groupId,
          viewport,
          messages: [row(seq)],
          live: true,
          hidden: false,
          jump: () => {},
        })
      )
    })
  await render("a", 10)
  await act(async () => pending[0]!.finish(10))
  assert.equal(
    host.querySelector("[data-seq]")?.getAttribute("aria-label"),
    "a"
  )
  await act(async () => host.querySelector("button")!.click())
  assert.equal(pending.length, 2)
  await render("b", 40)
  assert.equal(pending[1]!.signal.aborted, true)
  assert.equal(host.querySelector("button"), null)
  assert.deepEqual(
    pending.map((r) => r.groupId),
    ["a", "a", "b"]
  )
  await act(async () => pending[2]!.finish(40))
  await act(async () => pending[1]!.finish(1))
  assert.equal(host.querySelectorAll("button").length, 1)
  assert.equal(
    host.querySelector("[data-seq]")?.getAttribute("aria-label"),
    "b"
  )
})
