import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import {
  AuthenticatedPetImageStore,
  isDirectPreviewUrl,
  normalizePetAssetApiPath,
} from "../src/lib/authenticated-pet-image-loader.ts"
import {
  CUSTOM_PET_MAX_FILE_BYTES,
  CUSTOM_PET_MAX_ZIP_BYTES,
  PET_JSON_EXAMPLE,
  inferAspectRatioFromDimensions,
  stripFileExtension,
  validateCustomPetImageFile,
  validateCustomPetZipFile,
} from "../src/lib/custom-pets-api.ts"
import { petDimensions } from "../src/lib/plugin-pet-preferences.ts"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SRC_ROOT = path.resolve(__dirname, "../src")

test("自定义宠物前端校验：拒 SVG、超 2MB 图片、超 10MB ZIP 与自动画幅识别", () => {
  assert.match(
    validateCustomPetImageFile({ name: "evil.svg", type: "image/svg+xml", size: 1024 }) || "",
    /暂不支持该格式/
  )
  assert.match(
    validateCustomPetImageFile({
      name: "big.webp",
      type: "image/webp",
      size: CUSTOM_PET_MAX_FILE_BYTES + 1,
    }) || "",
    /超过 2 MB/
  )
  assert.equal(
    validateCustomPetImageFile({ name: "ok.png", type: "image/png", size: 2048 }),
    null
  )

  assert.match(
    validateCustomPetZipFile({ name: "bad.rar", size: 1024 }) || "",
    /\.zip/
  )
  assert.match(
    validateCustomPetZipFile({ name: "huge.zip", size: CUSTOM_PET_MAX_ZIP_BYTES + 1 }) || "",
    /超过 10 MB/
  )
  assert.equal(validateCustomPetZipFile({ name: "pet.zip", size: 4096 }), null)

  assert.equal(inferAspectRatioFromDimensions(256, 256), "square")
  assert.equal(inferAspectRatioFromDimensions(256, 144), "landscape")
  assert.equal(inferAspectRatioFromDimensions(288, 384), "portrait")
  assert.equal(stripFileExtension("orange_cat-idle.webp"), "orange cat idle")

  const parsedExample = JSON.parse(PET_JSON_EXAMPLE)
  assert.equal(parsedExample.schemaVersion, 1)
})

test("Console 页内桌宠支持 square/landscape/portrait 三画幅尺寸矩阵", () => {
  assert.deepEqual(petDimensions("sm", "square"), { width: 120, height: 120 })
  assert.deepEqual(petDimensions("md", "square"), { width: 160, height: 160 })
  assert.deepEqual(petDimensions("lg", "square"), { width: 200, height: 200 })
  assert.deepEqual(petDimensions("md", "landscape"), { width: 192, height: 108 })
  assert.deepEqual(petDimensions("md", "portrait"), { width: 168, height: 224 })
})

test("Console 自定义宠物三区管理、双棋盘预览、删除对比度与防双影契约", () => {
  const managerSource = fs.readFileSync(
    path.join(SRC_ROOT, "components/plugins/custom-pet-character-manager.tsx"),
    "utf8"
  )
  const editorSource = fs.readFileSync(
    path.join(SRC_ROOT, "components/plugins/custom-pet-editor-dialog.tsx"),
    "utf8"
  )
  const hostSource = fs.readFileSync(
    path.join(SRC_ROOT, "components/plugins/plugin-floating-pet-host.tsx"),
    "utf8"
  )

  assert.match(managerSource, /官方 · Q版/)
  assert.match(managerSource, /官方 · 立绘/)
  assert.match(managerSource, /我的自定义/)
  assert.match(managerSource, /bg-destructive text-white/)
  assert.match(managerSource, /当前正在使用该角色，删除后将自动切回经典小牛娘/)

  assert.match(editorSource, /创作规约/)
  assert.match(editorSource, /复制 pet\.json 示例/)
  assert.match(editorSource, /浅底/)
  assert.match(editorSource, /深底/)
  assert.match(editorSource, /导入 ZIP 包/)

  assert.match(hostSource, /useDesktopPetActive/)
  assert.match(hostSource, /if \(desktopPetActive\)/)
  assert.match(hostSource, /onDesktopOpenTarget/)

  // 4 处桌宠设置与编辑器预览均改走 AuthenticatedPetImage，禁止残留裸 <img> 直连网关资产
  assert.equal(/<img\b/.test(managerSource), false)
  assert.equal(/<img\b/.test(editorSource), false)
  assert.match(managerSource, /<AuthenticatedPetImage/)
  assert.match(editorSource, /<AuthenticatedPetImage/)

  const imageCompSource = fs.readFileSync(
    path.join(SRC_ROOT, "components/plugins/authenticated-pet-image.tsx"),
    "utf8"
  )
  assert.match(imageCompSource, /data-pet-image-state="loading"/)
  assert.match(imageCompSource, /data-pet-image-state="error"/)
  assert.match(imageCompSource, /ImageOffIcon/)
})

test("AuthenticatedPetImageStore：直通本地预览、剥离中继前缀、并发去重、中止与严格 revokeObjectURL、失败不缓存", async () => {
  assert.equal(isDirectPreviewUrl("blob:https://relay.rcodex.org/abc"), true)
  assert.equal(isDirectPreviewUrl("data:image/png;base64,AAAA"), true)
  assert.equal(isDirectPreviewUrl("/user-plugins/rcodex.cowgirl-pet/assets/idle.webp"), false)

  assert.equal(
    normalizePetAssetApiPath("/gw-1234567890abcdef/user-plugins/rcodex.cowgirl-pet/assets/idle.webp?v=1"),
    "/user-plugins/rcodex.cowgirl-pet/assets/idle.webp?v=1"
  )
  assert.equal(
    normalizePetAssetApiPath("https://relay.rcodex.org/gw-1234567890abcdef/custom-pets/p1/assets/idle.webp"),
    "/custom-pets/p1/assets/idle.webp"
  )

  const fetchedPaths: string[] = []
  const revokedUrls: string[] = []
  let seq = 0
  let failOnce = true
  let scope = "local:0"

  const store = new AuthenticatedPetImageStore({
    maxEntries: 2,
    getScopeKey: () => scope,
    createObjectURL: () => `blob:pet-${++seq}`,
    revokeObjectURL: (url) => revokedUrls.push(url),
    fetchBlob: async (apiPath, signal) => {
      fetchedPaths.push(apiPath)
      if (apiPath.includes("fail-once") && failOnce) {
        failOnce = false
        throw new Error("HTTP 403")
      }
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, 10)
        signal?.addEventListener(
          "abort",
          () => {
            clearTimeout(timer)
            reject(new DOMException("Aborted", "AbortError"))
          },
          { once: true }
        )
      })
      return new Blob(["img"], { type: "image/webp" })
    },
  })

  // 1. 并发去重：同一路径并发 acquire 仅触发 1 次 fetchBlob
  const [lease1, lease2] = await Promise.all([
    store.acquire("/user-plugins/rcodex.cowgirl-pet/assets/classic/idle.webp"),
    store.acquire("/gw-1234567890abcdef/user-plugins/rcodex.cowgirl-pet/assets/classic/idle.webp"),
  ])
  assert.equal(lease1.objectUrl, "blob:pet-1")
  assert.equal(lease2.objectUrl, "blob:pet-1")
  assert.deepEqual(fetchedPaths, ["/user-plugins/rcodex.cowgirl-pet/assets/classic/idle.webp"])

  // 2. 失败不写缓存，重试可成功
  await assert.rejects(store.acquire("/custom-pets/fail-once/assets/idle.webp"), /HTTP 403/)
  const recovered = await store.acquire("/custom-pets/fail-once/assets/idle.webp")
  assert.equal(recovered.objectUrl, "blob:pet-2")

  // 3. 中止请求：卸载时触发 AbortSignal，不泄漏缓存
  const ac = new AbortController()
  const abortedPromise = store.acquire("/custom-pets/aborted/assets/idle.webp", ac.signal)
  ac.abort()
  await assert.rejects(abortedPromise, { name: "AbortError" })

  // 4. LRU 淘汰：释放 lease1/lease2 后再写入新图，最旧闲置条目自动 revokeObjectURL
  lease1.release()
  lease2.release()
  scope = "node-remote:0"
  const remoteLease = await store.acquire("/custom-pets/p3/assets/idle.webp")
  assert.equal(remoteLease.objectUrl, "blob:pet-3")
  assert.deepEqual(revokedUrls, ["blob:pet-1"])

  // 5. clear() 释放未引用项，仍在使用的条目在 release 后回收
  store.clear()
  recovered.release()
  remoteLease.release()
  assert.deepEqual(revokedUrls, ["blob:pet-1", "blob:pet-2", "blob:pet-3"])
})

test("AuthenticatedPetImageStore 并发竞态回归：abort 后同步重连成功 & 取消者不误杀同批活跃订阅者", async () => {
  const revoked: string[] = []
  let seq = 0
  let fetchCount = 0

  // 场景 1（StrictMode unmount->remount）：A abort 后同 tick B 立即重连同一 src，绝不复用已 abort 的 inflight
  const strictStore = new AuthenticatedPetImageStore({
    createObjectURL: () => `blob:strict-${++seq}`,
    revokeObjectURL: (url) => revoked.push(url),
    fetchBlob: async (_apiPath, signal) => {
      fetchCount += 1
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, 15)
        signal?.addEventListener(
          "abort",
          () => {
            clearTimeout(timer)
            // 故意延迟一帧 reject，模拟真实 fetch abort 异步 settle 窗口
            setTimeout(() => reject(new DOMException("Aborted", "AbortError")), 5)
          },
          { once: true }
        )
      })
      return new Blob(["ok"], { type: "image/webp" })
    },
  })

  const acA = new AbortController()
  const reqA = strictStore.acquire("/user-plugins/rcodex.cowgirl-pet/assets/classic/idle.webp", acA.signal)
  acA.abort()
  // 同 tick 立即发起新订阅 B
  const acB = new AbortController()
  const reqB = strictStore.acquire("/user-plugins/rcodex.cowgirl-pet/assets/classic/idle.webp", acB.signal)

  await assert.rejects(reqA, { name: "AbortError" })
  const leaseB = await reqB
  assert.equal(leaseB.objectUrl, "blob:strict-1")
  assert.equal(fetchCount, 2)
  assert.deepEqual(revoked, [])
  leaseB.release()

  // 场景 2（A 取消 + B 活跃共享 inflight）：A 先于 B 从 await 醒来，绝不提前 revokeObjectURL 误杀 B
  let resolveShared!: () => void
  const sharedStore = new AuthenticatedPetImageStore({
    createObjectURL: () => `blob:shared-${++seq}`,
    revokeObjectURL: (url) => revoked.push(url),
    fetchBlob: async () => {
      await new Promise<void>((resolve) => {
        resolveShared = resolve
      })
      return new Blob(["shared"], { type: "image/webp" })
    },
  })

  const acSharedA = new AbortController()
  const acSharedB = new AbortController()
  const sharedA = sharedStore.acquire("/custom-pets/p1/assets/idle.webp", acSharedA.signal)
  const sharedB = sharedStore.acquire("/custom-pets/p1/assets/idle.webp", acSharedB.signal)

  acSharedA.abort()
  resolveShared()

  await assert.rejects(sharedA, { name: "AbortError" })
  const sharedLeaseB = await sharedB
  assert.equal(sharedLeaseB.objectUrl, "blob:shared-2")
  assert.deepEqual(revoked, [])
  sharedStore.clear()
  // B 持有期间不回收，B release 后才回收
  assert.deepEqual(revoked, [])
  sharedLeaseB.release()
  assert.deepEqual(revoked, ["blob:shared-2"])
})
