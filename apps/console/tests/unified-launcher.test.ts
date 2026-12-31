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

test("rCodex 原生发起页：极简裸浮 r-Branch 徽标、统一执行对象触发器与按需舱顶栏", async (ctx) => {
  const { readFileSync } = await import("node:fs")
  const path = await import("node:path")
  const { fileURLToPath } = await import("node:url")
  const { createServer } = await import("vite")
  const { createElement } = await import("react")
  const { renderToStaticMarkup } = await import("react-dom/server")
  const consoleRoot = fileURLToPath(new URL("../", import.meta.url))

  // 静态 Token 纯度守卫：零硬编码 hex、零壁纸位图、零毛玻璃
  for (const rel of [
    "src/components/unified-launcher-hero.tsx",
    "src/components/unified-launcher-workspace-popover.tsx",
    "src/components/unified-launcher-executor-popover.tsx",
    "src/components/unified-demand-launcher.tsx",
  ]) {
    const src = readFileSync(path.join(consoleRoot, rel), "utf8")
    assert.doesNotMatch(src, /#[0-9a-fA-F]{3,8}\b/, `${rel} 严禁硬编码 hex`)
    assert.doesNotMatch(src, /backdrop-blur/, `${rel} 严禁包含 backdrop-blur`)
  }

  const server = await createServer({
    configFile: false,
    root: consoleRoot,
    resolve: { alias: { "@": path.join(consoleRoot, "src") } },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  ctx.after(() => server.close())

  const { UnifiedLauncherHero } = await server.ssrLoadModule("/src/components/unified-launcher-hero.tsx")
  const heroWithName = renderToStaticMarkup(createElement(UnifiedLauncherHero, { greetingName: "Liu" }))
  assert.match(heroWithName, /Liu，欢迎回来。你想推进什么？/)
  assert.match(heroWithName, /M 20 49 V 28 A 12 12 0 0 1 32 16 H 44/)
  assert.doesNotMatch(heroWithName, /RCODEX · TRAIL WORKSPACE/)
  const heroFallback = renderToStaticMarkup(createElement(UnifiedLauncherHero, {}))
  assert.match(heroFallback, /你想推进什么？/)

  const { extractWorkspaceLabel } = await server.ssrLoadModule(
    "/src/components/unified-launcher-workspace-popover.tsx"
  )
  assert.equal(extractWorkspaceLabel("/data/remote_vibecoding_app/"), "remote_vibecoding_app")
  assert.equal(extractWorkspaceLabel(""), "")

  const { UnifiedDemandLauncher } = await server.ssrLoadModule("/src/components/unified-demand-launcher.tsx")
  const { TooltipProvider } = await server.ssrLoadModule("/src/components/ui/tooltip.tsx")
  const baseProps = {
    onModeChange() {},
    catalog: [{ provider: "openai", label: "OpenAI", enabled: true, defaultModel: "gpt-5", models: [{ id: "gpt-5", label: "GPT-5" }] }],
    sessionType: "development" as const,
    onSessionTypeChange() {},
    workspace: "/data/demo",
    onWorkspaceChange() {},
    recentWorkspaces: ["/data/demo"],
    modelSelection: { provider: "openai", model: "gpt-5" },
    onModelSelectionChange() {},
    onPermissionChange() {},
    permissionOptions: [],
    prompt: "",
    onPromptChange() {},
    files: [],
    onFilesChange() {},
    onPreviewImage() {},
    focusToken: 0,
    onCreated() {},
  }

  const directHtml = renderToStaticMarkup(
    createElement(TooltipProvider, null, createElement(UnifiedDemandLauncher, { ...baseProps, mode: "direct" }))
  )
  assert.match(directHtml, /max-w-\[720px\]/)
  assert.match(directHtml, /launcher-executor-trigger/)
  assert.match(directHtml, /aria-label="浏览目录"/)
  assert.match(directHtml, /GPT-5/)

  const botHtml = renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement(UnifiedDemandLauncher, {
        ...baseProps,
        mode: "taskbot",
        bots: [makeBot({ id: "b1", name: "前端小助手", model: "opus-5" })],
        selectedBotId: "b1",
      })
    )
  )
  assert.match(botHtml, /前端小助手/)
  assert.doesNotMatch(botHtml, /aria-label="浏览目录"/)

  const busyGroupHtml = renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement(UnifiedDemandLauncher, {
        ...baseProps,
        mode: "botgroup",
        groups: [
          makeGroup({
            id: "g1",
            name: "主线研发群",
            members: [{ botId: "b1", name: "A", handle: "a" }],
            stats: { activeWorkerCount: 2, taskStatus: "running" },
          }),
        ],
        selectedGroupId: "g1",
      })
    )
  )
  assert.match(busyGroupHtml, /主线研发群/)
  assert.match(busyGroupHtml, /2 位成员执勤中 · 自动排队/)
  assert.doesNotMatch(busyGroupHtml, /aria-label="浏览目录"/)

  const executorSrc = readFileSync(
    path.join(consoleRoot, "src/components/unified-launcher-executor-popover.tsx"),
    "utf8"
  )
  assert.match(executorSrc, /<ReasoningEffortSlider/)
  assert.doesNotMatch(executorSrc, /aria-pressed=\{selected\}[\s\S]{0,160}handleChooseEffort/)
})
