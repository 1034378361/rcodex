import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import {
  applyBotGroupLiveDelta,
  getOrderedVisibleLiveStreams,
  MAX_SETTLED_LIVE_TURN_IDS,
  mergeBotGroupMessagesBySeq,
  settleIncomingLiveTurns,
  settleLiveTurnId,
  stabilizeBotGroupMembers,
  type BotGroupLiveStreamItem,
} from "../src/lib/botgroup-live-stream.ts"
import type { BotGroupMember, BotGroupMessage } from "../src/lib/gateway-api.ts"

const CONSOLE_ROOT = path.resolve(import.meta.dirname, "..")
const readSrc = (rel: string) => fs.readFileSync(path.join(CONSOLE_ROOT, "src", rel), "utf8")

test("live_delta 状态机支持 append/replace/clear、防乱序、忽略已定格与首现序锁槽", () => {
  const settled = new Set<string>()
  let orderSeq = 0
  const nextOrder = () => ++orderSeq
  let map: Record<string, BotGroupLiveStreamItem> = {}

  // 纯空白流不分配可见槽位且不出现在展示列表
  map = applyBotGroupLiveDelta(
    map,
    { turnId: "t-empty", botId: "b1", botName: "A", seq: 1, mode: "append", delta: "   \n", updatedAt: "2026-12-30T10:00:00Z" },
    settled,
    nextOrder
  )
  assert.equal(getOrderedVisibleLiveStreams(map).length, 0)

  // A 先出现可见正文 → 槽位 1；B 后出现 → 槽位 2
  map = applyBotGroupLiveDelta(
    map,
    { turnId: "t-a", botId: "b1", botName: "A", seq: 1, mode: "append", delta: "你好", updatedAt: "2026-12-30T10:00:01Z" },
    settled,
    nextOrder
  )
  map = applyBotGroupLiveDelta(
    map,
    { turnId: "t-b", botId: "b2", botName: "B", seq: 1, mode: "append", delta: "收到", updatedAt: "2026-12-30T10:00:02Z" },
    settled,
    nextOrder
  )
  // A 续写后即便 B updatedAt 更新，顺序仍锁为 A -> B
  map = applyBotGroupLiveDelta(
    map,
    { turnId: "t-b", botId: "b2", botName: "B", seq: 2, mode: "append", delta: "，开始", updatedAt: "2026-12-30T10:00:09Z" },
    settled,
    nextOrder
  )
  assert.deepEqual(getOrderedVisibleLiveStreams(map).map((x) => x.turnId), ["t-a", "t-b"])
  assert.equal(map["t-b"]!.text, "收到，开始")

  // 重复或旧 seq 忽略
  const beforeDup = map
  map = applyBotGroupLiveDelta(
    map,
    { turnId: "t-b", botId: "b2", botName: "B", seq: 2, mode: "append", delta: "重复", updatedAt: "2026-12-30T10:00:10Z" },
    settled,
    nextOrder
  )
  assert.equal(map, beforeDup)

  // replace 全量覆盖（如动作围栏回退纠偏）
  map = applyBotGroupLiveDelta(
    map,
    { turnId: "t-a", botId: "b1", botName: "A", seq: 2, mode: "replace", text: "你好，世界", truncated: true, updatedAt: "2026-12-30T10:00:11Z" },
    settled,
    nextOrder
  )
  assert.equal(map["t-a"]!.text, "你好，世界")
  assert.equal(map["t-a"]!.truncated, true)

  // clear 立即移除
  map = applyBotGroupLiveDelta(
    map,
    { turnId: "t-a", botId: "b1", botName: "A", seq: 3, mode: "clear", updatedAt: "2026-12-30T10:00:12Z" },
    settled,
    nextOrder
  )
  assert.equal(map["t-a"], undefined)

  // 已定格 turnId 的迟到增量静默忽略
  settleLiveTurnId(settled, "t-late")
  const beforeLate = map
  map = applyBotGroupLiveDelta(
    map,
    { turnId: "t-late", botId: "b3", botName: "C", seq: 1, mode: "append", delta: "幽灵文本", updatedAt: "2026-12-30T10:00:13Z" },
    settled,
    nextOrder
  )
  assert.equal(map, beforeLate)
  assert.equal(map["t-late"], undefined)
})

test("settledTurnIds 有界集合按上限淘汰最旧 turnId 且增量合并按 seq 升序保历史", () => {
  const settled = new Set<string>()
  for (let i = 0; i < MAX_SETTLED_LIVE_TURN_IDS + 5; i += 1) {
    settleLiveTurnId(settled, `turn-${i}`)
  }
  assert.equal(settled.size, MAX_SETTLED_LIVE_TURN_IDS)
  assert.equal(settled.has("turn-0"), false)
  assert.equal(settled.has(`turn-${MAX_SETTLED_LIVE_TURN_IDS + 4}`), true)

  const m = (seq: number, content: string): BotGroupMessage => ({
    seq,
    kind: "chat",
    senderType: "bot",
    senderName: "A",
    content,
  })
  const merged = mergeBotGroupMessagesBySeq([m(1, "旧1"), m(2, "旧2")], [m(2, "新2"), m(3, "新3")])
  assert.deepEqual(
    merged.map((x) => `${x.seq}:${x.content}`),
    ["1:旧1", "2:新2", "3:新3"]
  )
})

test("stabilizeBotGroupMembers 内容未变时保留原引用，防止群摘要静默刷新击穿 React.memo", () => {
  const base: BotGroupMember[] = [
    { botId: "b1", name: "前端", isLead: false, model: "gpt-5", provider: "openai", canWriteFiles: true, available: true },
  ]
  const cloned = [{ ...base[0]! }]
  assert.equal(stabilizeBotGroupMembers(base, cloned), base)

  const changed = [{ ...base[0]!, model: "claude-opus" }]
  assert.equal(stabilizeBotGroupMembers(base, changed), changed)
})

test("流式动效、防闪动与办公增量合并源码契约完整", () => {
  const css = readSrc("index.css")
  const arriveBlock = css.slice(css.indexOf("@keyframes rc-stream-arrive"), css.indexOf(".rc-stream-arrive {"))
  assert.doesNotMatch(arriveBlock, /blur\(/, "rc-stream-arrive 严禁保留 filter: blur() 离屏重绘")
  assert.match(css, /\.rc-stream-cursor\s*\{/)
  assert.match(css, /\.rc-stream-dot-pulse\s*\{/)
  assert.match(css, /\.rc-stream-actions-reveal\s*\{/)
  assert.match(css, /\[data-stream-dense="true"\]/)
  assert.match(css, /:root\[data-window-inactive="1"\][\s\S]*?\.rc-stream-cursor/)
  assert.match(css, /:root\[data-window-inactive="1"\][\s\S]*?\.rc-stream-dot-pulse/)

  const md = readSrc("components/markdown-content.tsx")
  assert.match(md, /StreamingMarkdownContext/)
  assert.match(md, /const collapsible = !streaming && shouldCollapseCodeBlock\(rawText\)/)

  const row = readSrc("components/botgroup-message-row.tsx")
  assert.match(row, /export function areBotGroupMessageRowPropsEqual/)
  assert.match(row, /streamSettled && "rc-stream-actions-reveal"/)

  const streamRow = readSrc("components/botgroup-streaming-row.tsx")
  assert.match(streamRow, /streaming\s*\n/)
  assert.match(streamRow, /aria-live="polite"/)
  assert.match(streamRow, /rc-stream-cursor/)
  assert.match(streamRow, /内容较长，完成后将自动展示全文/)

  const view = readSrc("views/botgroups-view.tsx")
  assert.match(view, /es\.addEventListener\("live_delta"/)
  assert.match(view, /es\.addEventListener\("message", \(ev\) =>/)
  assert.match(view, /const settleIncoming = \(items: BotGroupMessage\[\]\) =>/)
  assert.equal((view.match(/settleIncoming\(incoming\)/g) ?? []).length, 2, "非静默与静默分支均须调用 settleIncoming(incoming)")
  assert.match(view, /latestSeqRef\.current \+ 1/)
  assert.match(view, /settledTurnIdsRef\.current/)
  assert.match(view, /streamSettledSeqsRef\.current/)
  assert.match(view, /!historyFeed\.detached && feedOwnedByActiveGroup && orderedVisibleStreams\.length > 0/)
  assert.match(view, /data-stream-dense=/)
  assert.match(view, /onQuoteMessage=\{handleQuoteMessageForRow\}/)
  assert.match(view, /members=\{stableActiveGroupMembers\}/)
  assert.match(view, /hasLiveStream=\{orderedVisibleStreams\.length > 0\}/)

  const office = readSrc("office/views/use-office-groups-data.ts")
  assert.match(office, /afterSeq:\s*latestMsgSeqRef\.current/)
  assert.match(office, /mergeBotGroupMessagesBySeq/)

  const capsule = readSrc("components/botgroup-mention-ui.tsx")
  assert.match(capsule, /streamingTurnIds\?:/)
  assert.match(capsule, /正在回复…/)
  assert.match(capsule, /data-testid="botgroup-interrupt-all-button"/)
})

test("areBotGroupMessageRowPropsEqual 在引用稳定时返回 true（历史行零重渲染）", async () => {
  const { createServer } = await import("vite")
  const server = await createServer({
    configFile: false,
    resolve: { alias: { "@": path.join(CONSOLE_ROOT, "src") } },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  try {
    const { areBotGroupMessageRowPropsEqual } = await server.ssrLoadModule(
      "/src/components/botgroup-message-row.tsx"
    )
    const members: BotGroupMember[] = [{ botId: "b1", name: "前端" }]
    const stableMembers = stabilizeBotGroupMembers(members, [{ ...members[0]! }])
    const onQuote = () => {}
    const noop = () => {}
    const base = {
      msg: { seq: 1, kind: "chat", senderType: "bot", senderName: "前端", content: "历史消息" },
      groupId: "g1",
      members,
      workspaceBound: true,
      accountDisplayName: "管理员",
      processExpanded: false,
      shouldAnimateEnter: false,
      highlighted: false,
      userPlugins: [],
      askCardState: null,
      sendingThisAsk: false,
      dismissingThisAsk: false,
      onOpenSessionsSheet: noop,
      onOpenGroupFileLink: noop,
      renderGroupFileLink: noop,
      renderGroupMentionToken: noop,
      onQuickReplyAskUser: noop,
      onPrefillAskUserReply: noop,
      onDismissAskUser: noop,
      onPreviewImage: noop,
      onOpenAttachmentViewer: noop,
      onLocateAttachment: noop,
      createGroupHrefSource: noop,
      onOpenGroupFile: noop,
      onPreviewHtmlAttachment: noop,
      onDownloadHtmlLink: noop,
      onSelectLiveBot: noop,
      onJumpToMessage: noop,
      onOpenGitSheet: noop,
      onRememberConclusion: noop,
      onQuoteMessage: onQuote,
    }
    const next = { ...base, members: stableMembers, onQuoteMessage: onQuote }
    assert.equal(areBotGroupMessageRowPropsEqual(base, next), true)
    const broken = { ...base, members: [{ ...members[0]! }], onQuoteMessage: () => {} }
    assert.equal(areBotGroupMessageRowPropsEqual(base, broken), false)
  } finally {
    await server.close()
  }
})

test("settleIncomingLiveTurns 同时结算活跃流并记入有界已定格集合与无入场动效集合（防非静默全量刷新双气泡）", () => {
  const activeStreams: Record<string, BotGroupLiveStreamItem> = {
    "turn-active": {
      turnId: "turn-active",
      botId: "b1",
      botName: "前端",
      seq: 3,
      text: "半截正文",
      updatedAt: "2026-12-30T10:50:00Z",
      firstVisibleOrder: 1,
    },
  }
  const settled = new Set<string>()
  const settledSeqs = new Set<number>()
  const incoming: BotGroupMessage[] = [
    {
      seq: 12,
      kind: "chat",
      senderType: "bot",
      senderName: "前端",
      content: "完整正文",
      meta: { liveTurnId: "turn-active" },
    },
    {
      seq: 13,
      kind: "chat",
      senderType: "bot",
      senderName: "后端",
      content: "无本地流式态的消息",
      meta: { liveTurnId: "turn-bg" },
    },
  ]
  const removed = settleIncomingLiveTurns(incoming, activeStreams, settled, settledSeqs)
  assert.deepEqual(removed, ["turn-active"])
  assert.equal(settled.has("turn-active"), true)
  assert.equal(settled.has("turn-bg"), true)
  assert.equal(settledSeqs.has(12), true)
  assert.equal(settledSeqs.has(13), false)
})
