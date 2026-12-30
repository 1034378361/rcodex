import assert from "node:assert/strict"
import test from "node:test"
import type { BotGroup, TaskBot } from "../src/lib/gateway-api.ts"
import {
  applySentTargetToLauncherDraft,
  createSubmitGuard,
  extractBotGroupMentionHandles,
  getBotGroupBusyCount,
  isBotGroupBusy,
  isTaskBotBusy,
  pushRecentId,
  rankLauncherBotGroups,
  rankLauncherTaskBots,
  resolveLauncherModeFallback,
} from "../src/lib/unified-launcher.ts"

const makeBot = (overrides: Partial<TaskBot> & Pick<TaskBot, "id" | "name">): TaskBot => ({
  enabled: true,
  provider: "openai",
  ...overrides,
})

const makeGroup = (overrides: Partial<BotGroup> & Pick<BotGroup, "id" | "name">): BotGroup => ({
  enabled: true,
  members: [],
  ...overrides,
})

test("pushRecentId deduplicates, moves to front, and caps length", () => {
  assert.deepEqual(pushRecentId(["a", "b", "c"], "b", 3), ["b", "a", "c"])
  assert.deepEqual(pushRecentId(["a", "b", "c"], "d", 3), ["d", "a", "b"])
  assert.deepEqual(pushRecentId(["a"], "  ", 3), ["a"])
})

test("resolveLauncherModeFallback falls back to direct when remembered target is missing", () => {
  const bots = [makeBot({ id: "b1", name: "Frontend" })]
  const groups = [makeGroup({ id: "g1", name: "Core Team" })]

  assert.equal(
    resolveLauncherModeFallback(
      { mode: "taskbot", lastBotId: "b1", recentBotIds: [], recentGroupIds: [], recentWorkspaces: [] },
      bots,
      groups
    ),
    "taskbot"
  )
  assert.equal(
    resolveLauncherModeFallback(
      { mode: "taskbot", lastBotId: "deleted", recentBotIds: [], recentGroupIds: [], recentWorkspaces: [] },
      bots,
      groups
    ),
    "direct"
  )
  assert.equal(
    resolveLauncherModeFallback(
      { mode: "botgroup", lastGroupId: "deleted", recentBotIds: [], recentGroupIds: [], recentWorkspaces: [] },
      bots,
      groups
    ),
    "direct"
  )
  assert.equal(
    resolveLauncherModeFallback(
      { mode: "botgroup", recentBotIds: [], recentGroupIds: [], recentWorkspaces: [] },
      bots,
      []
    ),
    "direct"
  )
})

test("rankLauncherTaskBots prioritizes recent, pinned, then activity and filters by role/model", () => {
  const bots = [
    makeBot({ id: "b1", name: "Alpha", description: "UI design", model: "gpt-5", lastActiveAt: "2026-12-30T10:00:00Z" }),
    makeBot({ id: "b2", name: "Beta", pinned: true, description: "Backend API", model: "claude-4", lastActiveAt: "2026-12-30T08:00:00Z" }),
    makeBot({ id: "b3", name: "Gamma", description: "QA review", model: "gemini-3", lastActiveAt: "2026-12-30T12:00:00Z" }),
    makeBot({ id: "b4", name: "Disabled", enabled: false, model: "gpt-5" }),
  ]

  assert.deepEqual(
    rankLauncherTaskBots(bots, "", ["b3"]).map((b) => b.id),
    ["b3", "b2", "b1"]
  )
  assert.deepEqual(
    rankLauncherTaskBots(bots, "claude", []).map((b) => b.id),
    ["b2"]
  )
  assert.deepEqual(
    rankLauncherTaskBots(bots, "qa", []).map((b) => b.id),
    ["b3"]
  )
})

test("rankLauncherBotGroups prioritizes recent chat, searches members, and computes busy state", () => {
  const groups = [
    makeGroup({
      id: "g1",
      name: "Core",
      members: [{ botId: "b1", name: "Frontend", handle: "rd-dev", focus: "FE" }],
      stats: { activeWorkerCount: 2, taskStatus: "running", lastMessageAt: "2026-12-30T10:00:00Z" },
    }),
    makeGroup({
      id: "g2",
      name: "Ops",
      members: [{ botId: "b2", name: "OpsBot", handle: "rd-ops", focus: "SRE" }],
      stats: { lastMessageAt: "2026-12-30T11:00:00Z" },
    }),
  ]

  assert.deepEqual(
    rankLauncherBotGroups(groups, "", ["g2"]).map((g) => g.id),
    ["g2", "g1"]
  )
  assert.deepEqual(
    rankLauncherBotGroups(groups, "rd-ops", []).map((g) => g.id),
    ["g2"]
  )
  assert.equal(getBotGroupBusyCount(groups[0]!), 2)
  assert.equal(isBotGroupBusy(groups[0]!), true)
  assert.equal(isBotGroupBusy(groups[1]!), false)
})

test("isTaskBotBusy and extractBotGroupMentionHandles work accurately", () => {
  assert.equal(isTaskBotBusy(makeBot({ id: "b1", name: "A", stats: { runningChatCount: 1 } })), true)
  assert.equal(isTaskBotBusy(makeBot({ id: "b2", name: "B", heartbeatState: { running: true, consecutiveFailures: 0, recentRuns: [] } })), true)
  assert.equal(isTaskBotBusy(makeBot({ id: "b3", name: "C" })), false)

  const group = makeGroup({
    id: "g1",
    name: "Team",
    members: [
      { botId: "b1", name: "Alice", handle: "alice" },
      { botId: "b2", name: "Bob", handle: "bob" },
      { botId: "b3", name: "Off", handle: "off", available: false },
    ],
  })
  assert.deepEqual(
    extractBotGroupMentionHandles("请 @Alice 和 @all 一起看下，忽略 foo@bob.com 与 @Off", group),
    ["alice", "all"]
  )
})

test("createSubmitGuard prevents synchronous double-submit and releases on leave", () => {
  const guard = createSubmitGuard()
  assert.equal(guard.isLocked(), false)
  assert.equal(guard.tryEnter(), true)
  assert.equal(guard.isLocked(), true)
  // 模拟 React 尚未 commit setProgress 前的连续 Enter / 连点
  assert.equal(guard.tryEnter(), false)
  guard.leave()
  assert.equal(guard.isLocked(), false)
  assert.equal(guard.tryEnter(), true)
  guard.leave()
})

test("applySentTargetToLauncherDraft preserves launcher draft when sending from another view", () => {
  const file = new File(["hello"], "spec.md", { type: "text/markdown" })
  const draft = {
    prompt: "独立起手台尚未发送的正文",
    files: [file],
    selectedBotId: "b1",
    selectedGroupId: "g1",
  }

  // 从 SessionsView 发送：绝不能清空独立 + 起手台的草稿与附件
  const preserved = applySentTargetToLauncherDraft(draft, {
    clearDraft: false,
    targetKind: "taskbot",
    targetId: "b2",
  })
  assert.equal(preserved, draft)
  assert.equal(preserved.prompt, "独立起手台尚未发送的正文")
  assert.equal(preserved.files.length, 1)

  // 从 UnifiedLauncherView 发送成功：清空正文与附件并更新选中目标
  const clearedBot = applySentTargetToLauncherDraft(draft, {
    clearDraft: true,
    targetKind: "taskbot",
    targetId: "b2",
  })
  assert.equal(clearedBot.prompt, "")
  assert.deepEqual(clearedBot.files, [])
  assert.equal(clearedBot.selectedBotId, "b2")
  assert.equal(clearedBot.selectedGroupId, "g1")

  const clearedGroup = applySentTargetToLauncherDraft(draft, {
    clearDraft: true,
    targetKind: "botgroup",
    targetId: "g2",
  })
  assert.equal(clearedGroup.prompt, "")
  assert.deepEqual(clearedGroup.files, [])
  assert.equal(clearedGroup.selectedBotId, "b1")
  assert.equal(clearedGroup.selectedGroupId, "g2")
})
