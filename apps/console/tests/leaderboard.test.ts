import {
  avatarThumbnail,
  avatarProxyPath,
  isRaster,
  publicProfilePatch,
  reportIntervals,
  validPublicName,
} from "../src/lib/leaderboard-settings.ts"

import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import {
  readUsageTab,
  canSuggestJoin,
  leaderboardVisibility,
  pageCount,
  cachePercent,
  togglePin,
  validNickname,
  secondsLeft,
} from "../src/lib/leaderboard.ts"
import { formatCompactTokens } from "../src/lib/usage-tokens.ts"

test("支持榜单和成就直达，未知参数保留个人统计", () => {
  assert.equal(readUsageTab("?a=b&tab=badges"), "badges")
  assert.equal(readUsageTab("?tab=leaderboard"), "leaderboard")
  for (const query of ["", "?tab=other", "?tab=personal"])
    assert.equal(readUsageTab(query), "personal")
})
test("公开人数每页 20，最多 100 人，空榜保留第一页", () => {
  assert.deepEqual(
    [0, 1, 20, 21, 80, 99, 100, 3000].map(pageCount),
    [1, 1, 1, 2, 4, 5, 5, 5]
  )
})
test("无缓存样本与实际零命中分开显示", () => {
  assert.deepEqual([null, 0, 0.704, 1].map(cachePercent), [
    "--",
    "0%",
    "70%",
    "100%",
  ])
})
test("高用量水位使用紧凑刻度", () => {
  assert.deepEqual(
    [100e6, 700e6, 1e9, 2e9, 10e9, 100e9].map(formatCompactTokens),
    ["100M", "700M", "1B", "2B", "10B", "100B"]
  )
})
test("图钉仅能选择三枚，移除保序，保留已确认快照", () => {
  const ids = ["a", "b", "c"]
  assert.equal(togglePin(ids, "d"), null)
  const next = togglePin(ids, "b")
  assert.deepEqual(next, ["a", "c"])
  assert.deepEqual(togglePin(next!, "d"), ["a", "c", "d"])
  assert.deepEqual(ids, ["a", "b", "c"])
})
test("昵称与服务端统一按规范化字符计数并拦截链接和控制符", () => {
  for (const name of ["小林", "星际松鼠#4821", "😀".repeat(24)])
    assert.ok(validNickname(name))
  for (const name of [
    " ",
    "李",
    "a".repeat(25),
    "a\u200bb",
    "a\nb",
    "https://example.org",
    "ｗｗｗ．example.com",
    "加微信",
    "foo。com",
  ])
    assert.ok(!validNickname(name))
})
test("同步冷却按截止时间计算，后台休眠不延长倒计时", () => {
  assert.deepEqual(
    [0, 999, 1000, 59999, 60000, 70000].map((now) => secondsLeft(60000, now)),
    [60, 60, 59, 1, 0, 0]
  )
})
test("五组雕刻图案 ID 唯一且不用滤镜", () => {
  const asset = (file: string) =>
    readFileSync(
      new URL("../src/components/badges/" + file + ".tsx", import.meta.url),
      "utf8"
    )
  const motifs = asset("cnc-motifs")
  const names = [
    ...motifs.matchAll(/\b((?:milestone|streak|efficiency|rhythm|rank)_\w+):/g),
  ].map((m) => m[1])
  assert.equal(new Set(names).size, 18)
  assert.deepEqual(
    ["milestone", "streak", "efficiency", "rhythm", "rank"].map(
      (prefix) => names.filter((n) => n.startsWith(prefix + "_")).length
    ),
    [5, 4, 3, 3, 3]
  )
  assert.doesNotMatch(
    motifs + asset("cnc-shell") + asset("cnc-badge-icon"),
    /<filter\b|filter=|dangerouslySetInnerHTML/
  )
})

test("系统设置仅提供四档低频上报间隔", () => {
  assert.deepEqual(reportIntervals, [60, 180, 360, 1440])
})

test("默认管理员不允许公开，复用名片时不冗余下发昵称", () => {
  for (const name of [
    "管理员",
    " 管理员 ",
    "",
    "A",
    "a".repeat(25),
    "https://foo.app",
  ]) {
    assert.equal(validPublicName(name), false)
    assert.equal(publicProfilePatch(name, "管理员"), null)
  }
  assert.deepEqual(publicProfilePatch("小林", "小林"), {
    publicOptIn: true,
    syncFromAccountProfile: true,
  })
  assert.deepEqual(publicProfilePatch(" 小林 ", "管理员"), {
    publicOptIn: true,
    syncFromAccountProfile: true,
    displayName: "小林",
  })
})

test("只允许同源且匹配内容哈希的头像代理路径", () => {
  const hash = "a".repeat(64)
  const path = "/console-api/leaderboard/avatars/" + hash
  assert.equal(avatarProxyPath(hash, path), path)
  for (const url of [
    "https://example.com" + path,
    path + "?x",
    path + "#",
    "data:image/png;base64,abc",
    path + "/../admin",
    null,
  ]) {
    assert.equal(avatarProxyPath(hash, url), "")
  }
  assert.equal(avatarProxyPath("b".repeat(64), path), "")
  assert.equal(
    avatarProxyPath("../admin", "/console-api/leaderboard/avatars/../admin"),
    ""
  )
})

test("缩略图输入拒绝 SVG、伪造 MIME、空文件及过大文件", async () => {
  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
  for (const blob of [
    new Blob(["<svg/>"], { type: "image/svg+xml" }),
    new Blob(["<svg/>"], { type: "image/webp" }),
    new Blob([png], { type: "image/jpeg" }),
    new Blob([], { type: "image/png" }),
    new Blob([png, new Uint8Array(2 * 1024 * 1024)], { type: "image/png" }),
  ])
    assert.equal(await isRaster(blob), false)
  assert.ok(await isRaster(new Blob([png], { type: "image/png" })))
  assert.ok(await isRaster(new Blob(["RIFF1234WEBP"], { type: "image/webp" })))
  assert.ok(
    await isRaster(
      new Blob([new Uint8Array([255, 216, 255])], { type: "image/jpeg" })
    )
  )
})

import { nodes, shapes } from "../src/components/badges/v3/catalog.ts"
import { remainingTime } from "../src/lib/leaderboard.ts"

test("保级与冻结剩余时间向上取整，过期不显示负数", () => {
  assert.equal(remainingTime(-10), "0h 00m")
  assert.equal(remainingTime(59999), "0h 01m")
  assert.equal(remainingTime(48 * 3600000), "48h 00m")
})

test("21 枚自由浮雕的 47 帧仅引用自身的渐变，段位和进化变体独立", () => {
  const groups = {
    tier: [6, 2],
    crown: [4, 1],
    mastery: [5, 5],
    challenge: [6, 1],
  }
  for (const [prefix, [count, variants]] of Object.entries(groups)) {
    const items = Object.entries(shapes).filter(([id]) =>
      id.startsWith(prefix + "_")
    )
    assert.equal(items.length, count)
    for (const [id, { frames }] of items) {
      assert.equal(
        new Set(frames.map((frame) => frame.join(","))).size,
        variants,
        id
      )
      for (const frame of frames) {
        const ids = new Set<string>()
        const refs: string[] = []
        function visit(n: number) {
          const [tag, attrs, children] = nodes[n]
          assert.ok(
            [
              "defs",
              "linearGradient",
              "stop",
              "polygon",
              "path",
              "rect",
              "circle",
              "ellipse",
            ].includes(tag)
          )
          if (attrs.id) {
            assert.ok(attrs.id.startsWith("@") && !ids.has(attrs.id))
            ids.add(attrs.id)
          }
          for (const v of Object.values(attrs))
            if (v.startsWith("url(#")) refs.push(v.slice(5, -1))
          children?.forEach(visit)
        }
        frame.forEach(visit)
        assert.ok(refs.length && refs.every((ref) => ids.has(ref)), id)
      }
    }
  }
})

test("榜单引导静默隐藏未知、环境锁定和已公开状态", () => {
  const visible = {
    lockedByEnv: false,
    telemetryEnabled: true,
    me: { publicOptIn: false },
  }
  assert.equal(canSuggestJoin(), false)
  assert.equal(canSuggestJoin(visible), true)
  assert.equal(leaderboardVisibility(visible), "private")
  const locked = { ...visible, lockedByEnv: true }
  assert.equal(leaderboardVisibility(locked), "locked")
  assert.equal(canSuggestJoin(locked), false)
  const joined = { ...visible, me: { publicOptIn: true } }
  assert.equal(leaderboardVisibility(joined), "public")
  assert.equal(canSuggestJoin(joined), false)
  const disabled = { ...visible, telemetryEnabled: false, me: null }
  assert.equal(leaderboardVisibility(disabled), "disabled")
  assert.equal(canSuggestJoin(disabled), true)
  assert.equal(canSuggestJoin({ ...joined, telemetryEnabled: false }), false)
})
test("仅明确联动授权时携带开启统计参数，非法昵称不产生请求", () => {
  for (const name of ["", "  ", "管理员", " 管理员 ", "a", "https://test.test"])
    assert.equal(publicProfilePatch(name, "管理员", true), null)
  assert.deepEqual(publicProfilePatch(" 小熊 ", "管理员", true), {
    displayName: "小熊",
    publicOptIn: true,
    syncFromAccountProfile: true,
    enableTelemetry: true,
  })
  assert.equal("enableTelemetry" in publicProfilePatch("小熊", "小熊")!, false)
})

import { setGlobalAccountProfile } from "../src/lib/account-profile-state.ts"
import { GatewayApiError } from "../src/lib/gateway-api.ts"
import { leaderboardApi } from "../src/lib/leaderboard-api.ts"
import {
  onLeaderboardChange,
  repairMissingAvatar,
  syncCustomAvatar,
} from "../src/lib/leaderboard-profile.ts"

const png = new Blob([Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10)], {
  type: "image/png",
})
const jpeg = new Blob([Uint8Array.of(255, 216, 255)], { type: "image/jpeg" })
const account = {
  username: "test",
  displayName: "test",
  avatarMode: "custom" as const,
  avatarVersion: 1,
}

function mockCanvas(
  t: import("node:test").TestContext,
  encode: (type: string, quality?: number) => Blob | null,
  height = 320
) {
  const ctx = {
    drawImage() {},
    globalCompositeOperation: "",
    fillStyle: "",
    fillRect() {
      assert.equal(this.globalCompositeOperation, "destination-over")
      assert.equal(this.fillStyle, "#fff")
    },
  }
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ctx,
    toBlob(done: BlobCallback, type: string, quality?: number) {
      assert.equal(canvas.width, 96)
      assert.equal(canvas.height, 96)
      if (type === "image/jpeg") assert.equal(ctx.fillStyle, "#fff")
      done(encode(type, quality))
    },
  }
  Object.assign(globalThis, {
    document: { createElement: () => canvas },
    createImageBitmap: async () => ({ width: 320, height, close() {} }),
  })
  t.after(() => {
    Reflect.deleteProperty(globalThis, "document")
    Reflect.deleteProperty(globalThis, "createImageBitmap")
  })
}

test("缩略图拒绝格式回落、伪魔数及超限输出，依次降质至 JPEG 或 PNG", async (t) => {
  const calls: string[] = []
  let acceptJpeg = true
  mockCanvas(t, (type, q) => {
    calls.push(type + " " + q)
    if (type === "image/webp") return png
    if (type === "image/jpeg") {
      if (q === 0.82) return new Blob([jpeg, new Uint8Array(32766)], { type })
      if (q === 0.5 && acceptJpeg) return jpeg
      return new Blob([png], { type })
    }
    return png
  })
  assert.equal(await avatarThumbnail(png), jpeg)
  const order = [
    "image/webp 0.82",
    "image/webp 0.65",
    "image/jpeg 0.82",
    "image/jpeg 0.65",
    "image/jpeg 0.5",
  ]
  assert.deepEqual(calls, order)
  calls.length = 0
  acceptJpeg = false
  assert.equal(await avatarThumbnail(png), png)
  assert.deepEqual(calls, [...order, "image/png undefined"])
})

test("预热不读公开资料，仅对 profile_busy 重试一次，成功刷新一次", async (t) => {
  mockCanvas(t, () => jpeg)
  setGlobalAccountProfile(account)
  t.after(() => setGlobalAccountProfile(null))
  let refresh = 0
  t.after(onLeaderboardChange(() => refresh++))
  let attempts = 0
  t.mock.method(leaderboardApi, "avatar", async (blob: Blob) => {
    assert.equal(blob, jpeg)
    attempts++
    if (attempts === 1) throw new GatewayApiError("busy", 429, "profile_busy")
    if (attempts > 2)
      throw new GatewayApiError("changed", 409, "avatar_changed")
  })
  await syncCustomAvatar(account, { source: png })
  await assert.rejects(syncCustomAvatar(account, { source: png }), /changed/)
  assert.equal(attempts, 3)
  assert.equal(refresh, 1)
})

test("仅公开且缺图时补传，同一账号版本即使失败也只尝试一次", async (t) => {
  setGlobalAccountProfile(account)
  t.after(() => setGlobalAccountProfile(null))
  const me = { publicOptIn: true, avatarMode: "custom", avatarHash: null }
  const board = { telemetryEnabled: true, me }
  await repairMissingAvatar({ ...board, telemetryEnabled: false })
  await repairMissingAvatar({ ...board, me: { ...me, publicOptIn: false } })
  await repairMissingAvatar({ ...board, me: { ...me, avatarHash: "existing" } })
  // 测试账号没有本地头像地址，只有真正发起补传时才会触发校验错误。
  await assert.rejects(repairMissingAvatar(board), /invalid_avatar/)
  await repairMissingAvatar(board)
  setGlobalAccountProfile({ ...account, avatarVersion: 2 })
  await assert.rejects(
    repairMissingAvatar({
      ...board,
      me: { ...me, avatarMode: "default", avatarHash: "old" },
    }),
    /invalid_avatar/
  )
  setGlobalAccountProfile({ ...account, username: "second" })
  await assert.rejects(repairMissingAvatar(board), /invalid_avatar/)
})

test("并发进榜仅获取一次本地头像，补传成功后刷新一次", async (t) => {
  mockCanvas(t, () => jpeg)
  setGlobalAccountProfile({
    ...account,
    avatarVersion: 3,
    avatarUrl: "/account/avatar/test",
  })
  t.after(() => setGlobalAccountProfile(null))
  const read = t.mock.method(globalThis, "fetch", async () => new Response(png))
  const put = t.mock.method(leaderboardApi, "avatar", async () => ({}))
  let refresh = 0
  t.after(onLeaderboardChange(() => refresh++))
  const board = {
    telemetryEnabled: true,
    me: { publicOptIn: true, avatarMode: "custom", avatarHash: null },
  }
  await Promise.all([repairMissingAvatar(board), repairMissingAvatar(board)])
  await repairMissingAvatar(board)
  assert.equal(read.mock.callCount(), 1)
  assert.equal(put.mock.callCount(), 1)
  assert.equal(refresh, 1)
})

test("方形存量图可直接缩放", async (t) => {
  mockCanvas(t, () => jpeg)
  assert.equal(await avatarThumbnail(png, { requireSquare: true }), jpeg)
})

test("存量长图要求手裁，进榜静默跳过且同版本只检查一次", async (t) => {
  mockCanvas(t, () => assert.fail("不应编码长图"), 240)
  await assert.rejects(avatarThumbnail(png, { requireSquare: true }), /crop_required/)
  setGlobalAccountProfile({
    ...account,
    avatarVersion: 4,
    avatarUrl: "/account/avatar/test",
  })
  t.after(() => setGlobalAccountProfile(null))
  const read = t.mock.method(globalThis, "fetch", async () => new Response(png))
  const put = t.mock.method(leaderboardApi, "avatar", async () => ({}))
  const board = {
    telemetryEnabled: true,
    me: { publicOptIn: true, avatarMode: "default", avatarHash: null },
  }
  await repairMissingAvatar(board)
  await repairMissingAvatar(board)
  assert.equal(read.mock.callCount(), 1)
  assert.equal(put.mock.callCount(), 0)
})
