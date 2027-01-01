import assert from "node:assert/strict"
import test from "node:test"
import {
  cachedAttachment,
  captureAttachmentCacheEpoch,
  clearAttachmentCache,
  getAttachmentCacheUsage,
  readCachedBlobWithMeta,
  writeCachedBlobWithMeta,
} from "../src/lib/attachment-cache.ts"
import { gatewayApi, saveStoredToken } from "../src/lib/gateway-api.ts"
import { selectRemoteNode } from "../src/lib/remote-node-selection.ts"

test("群附件并发、预览转下载、切换节点与登出", async (t) => {
  let requests = 0
  t.mock.method(globalThis, "fetch", async () => {
    requests++
    return new Response("body")
  })
  const open = () => gatewayApi.downloadBotGroupAttachment("g", "att_test")
  await Promise.all([open(), open()])
  await open()
  assert.equal(requests, 1)
  selectRemoteNode("other")
  await open()
  assert.equal(requests, 2)
  saveStoredToken("")
  await open()
  assert.equal(requests, 3)
  selectRemoteNode("local")
})

test("文本预览转下载复验、变更替换与拒绝访问", async (t) => {
  const tags: (string | null)[] = []
  let version = '"a"'
  t.mock.method(globalThis, "fetch", async (_: string, init: RequestInit) => {
    const tag = new Headers(init.headers).get("if-none-match")
    tags.push(tag)
    if (!version) return new Response(null, { status: 403 })
    if (tag === version) return new Response(null, { status: 304 })
    return new Response(version, { headers: { etag: version } })
  })
  const open = () =>
    gatewayApi.readTaskBotFileContent("b", "workspace", "a.txt")
  const download = () =>
    gatewayApi.downloadTaskBotFile("b", "workspace", "a.txt")
  assert.equal(await open(), version)
  assert.equal(await (await download()).text(), version)
  version = '"b"'
  assert.equal(await open(), version)
  assert.equal(await open(), version)
  assert.deepEqual(tags, [null, '"a"', '"a"', '"b"'])
  version = ""
  await assert.rejects(open(), { status: 403 })
})

test("无 IndexedDB 时内存条数、凭据隔离和单文件限制", async () => {
  clearAttachmentCache()
  let requests = 0
  const load = (path: string, token = "x", size = 1) =>
    cachedAttachment(path, token, true, async () => {
      requests++
      return { blob: new Blob([new Uint8Array(size)]), etag: "" }
    })
  for (let i = 0; i < 49; i++) await load(String(i))
  await load("0")
  await load("0", "y")
  await load("0", "y")
  assert.equal(requests, 51)
  await load("big", "x", 25 * 1024 * 1024 + 1)
  await load("big")
  assert.equal(requests, 53)
})

test("原图元数据缓存、统计占用、手动清理与 epoch 防回填", async () => {
  clearAttachmentCache()
  const ep = captureAttachmentCacheEpoch()
  const blob = new Blob([new Uint8Array(1024)], { type: "image/png" })
  await writeCachedBlobWithMeta(
    ["node-a", "tok-1", "inline-image", "orig"],
    { blob, etag: '"v1"', meta: { size: 1024, thumb: false, gif: false, ratio: 1.5 } },
    ep
  )
  const hit = await readCachedBlobWithMeta<{ size: number; thumb: boolean; ratio?: number }>(
    ["node-a", "tok-1", "inline-image", "orig"],
    ep
  )
  assert.equal(hit?.etag, '"v1"')
  assert.equal(hit?.meta?.thumb, false)
  assert.equal(hit?.meta?.ratio, 1.5)

  const usage = await getAttachmentCacheUsage()
  assert.equal(usage.itemCount, 1)
  assert.equal(usage.totalBytes, 1024)

  // 清理后，旧 epoch 的在途写入严禁回填
  await clearAttachmentCache(true, { recordClearedAt: true })
  await writeCachedBlobWithMeta(
    ["node-a", "tok-1", "inline-image", "stale"],
    { blob, etag: '"stale"' },
    ep
  )
  const afterClear = await getAttachmentCacheUsage()
  assert.equal(afterClear.itemCount, 0)
  assert.equal(afterClear.totalBytes, 0)
})
