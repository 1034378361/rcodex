import assert from "node:assert/strict"
import test from "node:test"
import {
  computeAboveViewportDriftCompensation,
  computeDampedFollowStep,
  isScrollViewportLaidOut,
  isViewportNearBottom,
  resolveActivationScrollAction,
  resolveNearBottomOnScroll,
  resolveScrollAnchorModeOnScroll,
  shouldAnchorLongStreamReply,
} from "../src/lib/tail-message-scroll.ts"

test("display:none 零宽高容器判定为未布局，正常容器按阈值判定贴底", () => {
  assert.equal(isScrollViewportLaidOut({ clientHeight: 0, scrollHeight: 0 }), false)
  assert.equal(isScrollViewportLaidOut({ clientHeight: 0, scrollHeight: 1200 }), false)
  assert.equal(isScrollViewportLaidOut({ clientHeight: 600, scrollHeight: 0 }), false)
  assert.equal(isScrollViewportLaidOut({ clientHeight: 600, scrollHeight: 1200 }), true)

  assert.equal(
    isViewportNearBottom({ scrollTop: 560, scrollHeight: 1200, clientHeight: 600 }, 48),
    true
  )
  assert.equal(
    isViewportNearBottom({ scrollTop: 500, scrollHeight: 1200, clientHeight: 600 }, 48),
    false
  )
})

test("切回可见态时，贴底或有待滚底意图均直达底部（即使浏览器重置了 scrollTop）", () => {
  assert.deepEqual(
    resolveActivationScrollAction({
      suppressInitialBottom: false,
      pendingInitialBottom: false,
      pendingForceBottom: false,
      wasNearBottom: true,
      savedScrollTop: 1800,
      currentScrollTop: 0,
      maxScrollTop: 2200,
    }),
    { type: "scroll-to-bottom" }
  )

  assert.deepEqual(
    resolveActivationScrollAction({
      suppressInitialBottom: false,
      pendingInitialBottom: false,
      pendingForceBottom: true,
      wasNearBottom: false,
      savedScrollTop: 400,
      currentScrollTop: 400,
      maxScrollTop: 2200,
    }),
    { type: "scroll-to-bottom" }
  )
})

test("切回可见态时，正在翻历史且浏览器归零则恢复原位置，未偏移则保持不变", () => {
  assert.deepEqual(
    resolveActivationScrollAction({
      suppressInitialBottom: false,
      pendingInitialBottom: false,
      pendingForceBottom: false,
      wasNearBottom: false,
      savedScrollTop: 840,
      currentScrollTop: 0,
      maxScrollTop: 2200,
    }),
    { type: "restore-position", scrollTop: 840 }
  )

  // 原阅读位置超出新 maxScrollTop 时钳制在合法范围
  assert.deepEqual(
    resolveActivationScrollAction({
      suppressInitialBottom: false,
      pendingInitialBottom: false,
      pendingForceBottom: false,
      wasNearBottom: false,
      savedScrollTop: 3000,
      currentScrollTop: 0,
      maxScrollTop: 2200,
    }),
    { type: "restore-position", scrollTop: 2200 }
  )

  assert.deepEqual(
    resolveActivationScrollAction({
      suppressInitialBottom: false,
      pendingInitialBottom: false,
      pendingForceBottom: false,
      wasNearBottom: false,
      savedScrollTop: 840,
      currentScrollTop: 840,
      maxScrollTop: 2200,
    }),
    { type: "none" }
  )
})

test("存在外部跳转或首屏滚底未完成时，切回恢复不抢占控制权", () => {
  assert.deepEqual(
    resolveActivationScrollAction({
      suppressInitialBottom: true,
      pendingInitialBottom: false,
      pendingForceBottom: true,
      wasNearBottom: true,
      savedScrollTop: 1800,
      currentScrollTop: 0,
      maxScrollTop: 2200,
    }),
    { type: "none" }
  )

  assert.deepEqual(
    resolveActivationScrollAction({
      suppressInitialBottom: false,
      pendingInitialBottom: true,
      pendingForceBottom: false,
      wasNearBottom: true,
      savedScrollTop: null,
      currentScrollTop: 0,
      maxScrollTop: 2200,
    }),
    { type: "none" }
  )
})

test("内容异步撑高（scrollHeight 增长且用户未上翻）时保持贴底，用户主动上翻则解除贴底", () => {
  // 图片解码/代码高亮/虚拟行高实测撑高 300px，用户未动 scrollTop -> 仍保持贴底
  assert.equal(
    resolveNearBottomOnScroll({
      previousNearBottom: true,
      previousScrollTop: 1400,
      previousScrollHeight: 2000,
      current: { scrollTop: 1400, scrollHeight: 2300, clientHeight: 600 },
      thresholdPx: 48,
    }),
    true
  )

  // 用户主动上翻（scrollTop 变小）-> 立即解除贴底
  assert.equal(
    resolveNearBottomOnScroll({
      previousNearBottom: true,
      previousScrollTop: 1400,
      previousScrollHeight: 2000,
      current: { scrollTop: 1200, scrollHeight: 2000, clientHeight: 600 },
      thresholdPx: 48,
    }),
    false
  )

  // 即使同时发生轻微撑高，只要用户明显上翻仍以用户意图为准
  assert.equal(
    resolveNearBottomOnScroll({
      previousNearBottom: true,
      previousScrollTop: 1400,
      previousScrollHeight: 2000,
      current: { scrollTop: 1100, scrollHeight: 2120, clientHeight: 600 },
      thresholdPx: 48,
    }),
    false
  )

  // 原本就在翻历史时内容撑高不会误恢复贴底
  assert.equal(
    resolveNearBottomOnScroll({
      previousNearBottom: false,
      previousScrollTop: 600,
      previousScrollHeight: 2000,
      current: { scrollTop: 600, scrollHeight: 2400, clientHeight: 600 },
      thresholdPx: 48,
    }),
    false
  )
})

test("computeDampedFollowStep 支持轻量阻尼、<=2px 吸附、>240px 瞬达与 instant 强制直达", () => {
  assert.equal(computeDampedFollowStep(0), 0)
  assert.equal(computeDampedFollowStep(-10), 0)
  assert.equal(computeDampedFollowStep(2), 2)
  assert.equal(computeDampedFollowStep(1.5), 1.5)
  assert.equal(computeDampedFollowStep(100), 28)
  assert.equal(computeDampedFollowStep(240), 68)
  assert.equal(computeDampedFollowStep(241), 241)
  assert.equal(computeDampedFollowStep(100, true), 100)
})

test("shouldAnchorLongStreamReply 严格遵循 78% 视口高、<=20px 顶距与 dismissedTurnIds 防复锁", () => {
  const empty = new Set<string>()
  assert.equal(
    shouldAnchorLongStreamReply({
      mode: "FOLLOWING",
      hasActiveStream: true,
      primaryTurnId: "t1",
      dismissedTurnIds: empty,
      streamTopRelViewport: 18,
      streamBlockHeight: 780,
      clientHeight: 1000,
    }),
    true
  )
  // 未达 78% 视口高 -> 继续追随底部
  assert.equal(
    shouldAnchorLongStreamReply({
      mode: "FOLLOWING",
      hasActiveStream: true,
      primaryTurnId: "t1",
      dismissedTurnIds: empty,
      streamTopRelViewport: 10,
      streamBlockHeight: 779,
      clientHeight: 1000,
    }),
    false
  )
  // 开头仍在视口中部（>20px）-> 尚未触顶，继续追随
  assert.equal(
    shouldAnchorLongStreamReply({
      mode: "FOLLOWING",
      hasActiveStream: true,
      primaryTurnId: "t1",
      dismissedTurnIds: empty,
      streamTopRelViewport: 21,
      streamBlockHeight: 900,
      clientHeight: 1000,
    }),
    false
  )
  // 用户已点击回底解除稳锚 -> 同一 turnId 绝不复锁
  assert.equal(
    shouldAnchorLongStreamReply({
      mode: "FOLLOWING",
      hasActiveStream: true,
      primaryTurnId: "t1",
      dismissedTurnIds: new Set(["t1"]),
      streamTopRelViewport: 8,
      streamBlockHeight: 950,
      clientHeight: 1000,
    }),
    false
  )
  // 边界 [-20px, 20px] 正常触发；顶部大幅滚出视口上方（<-20px）不误判为首屏稳锚
  assert.equal(
    shouldAnchorLongStreamReply({
      mode: "FOLLOWING",
      hasActiveStream: true,
      primaryTurnId: "t1",
      dismissedTurnIds: empty,
      streamTopRelViewport: -20,
      streamBlockHeight: 950,
      clientHeight: 1000,
    }),
    true
  )
  assert.equal(
    shouldAnchorLongStreamReply({
      mode: "FOLLOWING",
      hasActiveStream: true,
      primaryTurnId: "t1",
      dismissedTurnIds: empty,
      streamTopRelViewport: -21,
      streamBlockHeight: 950,
      clientHeight: 1000,
    }),
    false
  )
  assert.equal(
    shouldAnchorLongStreamReply({
      mode: "FOLLOWING",
      hasActiveStream: true,
      primaryTurnId: "t1",
      dismissedTurnIds: empty,
      streamTopRelViewport: -240,
      streamBlockHeight: 1200,
      clientHeight: 1000,
    }),
    false
  )
})

test("回归 P1：USER_READING 手动滑回底部回到 FOLLOWING 后，即使长回复顶距已为负也不复锁", () => {
  const modeAfterReturn = resolveScrollAnchorModeOnScroll({
    previousMode: "USER_READING",
    previousScrollTop: 120,
    previousScrollHeight: 1400,
    current: { scrollTop: 390, scrollHeight: 1400, clientHeight: 1000 },
  })
  assert.equal(modeAfterReturn, "FOLLOWING")
  // 若回到 FOLLOWING 时已写入 dismissedTurnIds，下一帧即便顶距落在 [0, 20] 内也不复锁
  assert.equal(
    shouldAnchorLongStreamReply({
      mode: modeAfterReturn,
      hasActiveStream: true,
      primaryTurnId: "t-long",
      dismissedTurnIds: new Set(["t-long"]),
      streamTopRelViewport: 12,
      streamBlockHeight: 1100,
      clientHeight: 1000,
    }),
    false
  )
  // 即使极端情况下未记 dismissedTurnIds，大幅负偏移同样不会被误判为首屏稳锚
  assert.equal(
    shouldAnchorLongStreamReply({
      mode: modeAfterReturn,
      hasActiveStream: true,
      primaryTurnId: "t-long",
      dismissedTurnIds: new Set(),
      streamTopRelViewport: -180,
      streamBlockHeight: 1100,
      clientHeight: 1000,
    }),
    false
  )
})

test("resolveScrollAnchorModeOnScroll 覆盖四态转移与 20px/24px 滞回防抖区间", () => {
  // 历史分片隔离优先级最高
  assert.equal(
    resolveScrollAnchorModeOnScroll({
      previousMode: "FOLLOWING",
      detachedHistory: true,
      previousScrollTop: 500,
      previousScrollHeight: 1000,
      current: { scrollTop: 500, scrollHeight: 1000, clientHeight: 500 },
    }),
    "DETACHED_HISTORY"
  )
  // 距底 22px 处于滞回区间（>20 且 <24）：FOLLOWING 维持 FOLLOWING，USER_READING 维持 USER_READING
  assert.equal(
    resolveScrollAnchorModeOnScroll({
      previousMode: "FOLLOWING",
      previousScrollTop: 480,
      previousScrollHeight: 1000,
      current: { scrollTop: 478, scrollHeight: 1000, clientHeight: 500 },
    }),
    "FOLLOWING"
  )
  assert.equal(
    resolveScrollAnchorModeOnScroll({
      previousMode: "USER_READING",
      previousScrollTop: 400,
      previousScrollHeight: 1000,
      current: { scrollTop: 478, scrollHeight: 1000, clientHeight: 500 },
    }),
    "USER_READING"
  )
  // 距底 >=24px 脱锁为 USER_READING
  assert.equal(
    resolveScrollAnchorModeOnScroll({
      previousMode: "FOLLOWING",
      previousScrollTop: 500,
      previousScrollHeight: 1000,
      current: { scrollTop: 476, scrollHeight: 1000, clientHeight: 500 },
    }),
    "USER_READING"
  )
  // 滚回距底 <=20px 重锁为 FOLLOWING
  assert.equal(
    resolveScrollAnchorModeOnScroll({
      previousMode: "ANCHORED_LONG_REPLY",
      previousScrollTop: 200,
      previousScrollHeight: 1000,
      current: { scrollTop: 480, scrollHeight: 1000, clientHeight: 500 },
    }),
    "FOLLOWING"
  )
  // 稳锚态下用户主动滚动离开锚点 -> 转 USER_READING
  assert.equal(
    resolveScrollAnchorModeOnScroll({
      previousMode: "ANCHORED_LONG_REPLY",
      previousScrollTop: 300,
      previousScrollHeight: 1200,
      current: { scrollTop: 260, scrollHeight: 1200, clientHeight: 500 },
      userScrollGesture: true,
    }),
    "USER_READING"
  )
})

test("computeAboveViewportDriftCompensation 忽略 <=0.5px 亚像素抖动并精确补偿漂移", () => {
  assert.equal(computeAboveViewportDriftCompensation(100, 100.4), 0)
  assert.equal(computeAboveViewportDriftCompensation(100, 100.5), 0)
  assert.equal(computeAboveViewportDriftCompensation(100, 132), 32)
  assert.equal(computeAboveViewportDriftCompensation(100, 84), -16)
})
