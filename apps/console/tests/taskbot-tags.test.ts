import {
  hasRunningAutomation,
  taskBotRunningStatusLabel,
  taskBotSubtitle,
} from "../src/lib/taskbot-subtitle.ts"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import type { TaskBot } from "../src/lib/gateway-api.ts"
import {
  readTaskBotSidebarViewMode,
  writeTaskBotSidebarViewMode,
  TASKBOT_MAX_TAGS,
  TASKBOT_PRESET_TAGS,
  TASKBOT_TAG_MAX_CHARS,
  TASKBOT_UNGROUPED_KEY,
  collectTaskBotTagPool,
  formatTaskBotTagError,
  groupTaskBotsByPrimaryTag,
  hasAnyTaskBotTags,
  matchesTaskBotSearchQuery,
  matchesTaskBotTagFilter,
  normalizeTaskBotTagsLenient,
  pinTaskBotTagAsPrimary,
  removeTaskBotTag,
  sanitizeTaskBotTag,
  toggleTaskBotTag,
  validateAndAddTaskBotTag,
} from "../src/lib/taskbot-tags.ts"

const CONSOLE_ROOT = path.resolve(import.meta.dirname, "..")

function makeBot(partial: Partial<TaskBot> & { id: string; name: string }): TaskBot {
  return {
    enabled: true,
    provider: "codex",
    ...partial,
  }
}

test("taskbot-tags 严格校验、去重保序、截断与置顶主标签规则与后端完全对齐", () => {
  assert.equal(sanitizeTaskBotTag("  前端\t  架构 \u0007 "), "前端 架构")

  const added1 = validateAndAddTaskBotTag(["研发"], "  rCodex  ")
  assert.deepEqual(added1, { ok: true, tags: ["研发", "rCodex"] })

  // 大小写不敏感去重
  assert.deepEqual(validateAndAddTaskBotTag(["rCodex"], "rcodex"), {
    ok: false,
    reason: "duplicate",
  })
  assert.deepEqual(validateAndAddTaskBotTag(["a"], "   "), {
    ok: false,
    reason: "empty",
  })
  assert.deepEqual(
    validateAndAddTaskBotTag([], "x".repeat(TASKBOT_TAG_MAX_CHARS + 1)),
    { ok: false, reason: "too_long" }
  )
  assert.deepEqual(
    validateAndAddTaskBotTag(["1", "2", "3", "4", "5"], "6"),
    { ok: false, reason: "limit_exceeded" }
  )
  assert.equal(TASKBOT_MAX_TAGS, 5)

  // 置顶设为主标签
  assert.deepEqual(pinTaskBotTagAsPrimary(["研发", "rCodex", "前端"], "rcodex"), [
    "rCodex",
    "研发",
    "前端",
  ])
  assert.deepEqual(removeTaskBotTag(["研发", "rCodex"], "RCODEX"), ["研发"])

  // 切换开关
  assert.deepEqual(toggleTaskBotTag(["研发"], "研发"), { ok: true, tags: [] })
  assert.deepEqual(toggleTaskBotTag(["研发"], "运维"), {
    ok: true,
    tags: ["研发", "运维"],
  })

  // 宽容归一化
  assert.deepEqual(
    normalizeTaskBotTagsLenient([
      " 研发 ",
      "R&D",
      "研发",
      123,
      "12345678901234567890",
      "A",
      "B",
      "C",
    ]),
    ["研发", "R&D", "1234567890123456", "A", "B"]
  )

  assert.equal(
    formatTaskBotTagError({ code: "taskbot_tags_limit_exceeded" }),
    "每个智能体最多配置 5 个标签"
  )
})

test("collectTaskBotTagPool 动态聚合频次并去重合并推荐标签", () => {
  const bots = [
    makeBot({ id: "b1", name: "前端", tags: ["研发", "rCodex"] }),
    makeBot({ id: "b2", name: "后端", tags: ["研发", "接口"] }),
    makeBot({ id: "b3", name: "PM", tags: ["产品设计"] }),
  ]

  const existingOnly = collectTaskBotTagPool(bots, [])
  assert.deepEqual(
    existingOnly.map((i) => ({ tag: i.tag, count: i.count })),
    [
      { tag: "研发", count: 2 },
      { tag: "产品设计", count: 1 },
      { tag: "接口", count: 1 },
      { tag: "rCodex", count: 1 },
    ]
  )

  const withPresets = collectTaskBotTagPool(bots, TASKBOT_PRESET_TAGS)
  // 推荐中已在 bots 使用过的「研发」「产品设计」不重复出现
  const keys = withPresets.map((i) => i.tag.toLowerCase())
  assert.equal(new Set(keys).size, keys.length)
  assert.ok(withPresets.some((i) => i.tag === "内容运营" && i.count === 0))
  assert.ok(withPresets.some((i) => i.tag === "运维" && i.count === 0))
  assert.ok(withPresets.some((i) => i.tag === "个人助手" && i.count === 0))
})

test("groupTaskBotsByPrimaryTag 严格防重复，每 Bot 仅落入 tags[0] 或未分类并聚合组内计数", () => {
  const bots = [
    makeBot({
      id: "b1",
      name: "前端",
      tags: ["研发", "rCodex"],
      stats: { pendingInputCount: 1, runningChatCount: 1 },
    }),
    makeBot({
      id: "b2",
      name: "设计",
      tags: ["产品设计", "rCodex"],
      stats: { pendingApprovalCount: 1 },
    }),
    makeBot({
      id: "b3",
      name: "日常助手",
      heartbeatState: { enabled: true, running: true },
    }),
  ]

  assert.equal(hasAnyTaskBotTags(bots), true)
  assert.equal(hasAnyTaskBotTags([makeBot({ id: "x", name: "X" })]), false)

  // 副标签快筛必须命中多个不同主分组中的 Bot
  const bySecondary = bots.filter((b) => matchesTaskBotTagFilter(b, "rcodex"))
  assert.deepEqual(
    bySecondary.map((b) => b.id),
    ["b1", "b2"]
  )
  assert.deepEqual(
    bots.filter((b) => matchesTaskBotTagFilter(b, TASKBOT_UNGROUPED_KEY)).map((b) => b.id),
    ["b3"]
  )
  assert.equal(matchesTaskBotSearchQuery(bots[0]!, "rcodex"), true)

  const pool = collectTaskBotTagPool(bots, [])
  const groups = groupTaskBotsByPrimaryTag(bots, pool)
  assert.deepEqual(
    groups.map((g) => ({
      label: g.label,
      ids: g.bots.map((b) => b.id),
      waitingCount: g.waitingCount,
      runningCount: g.runningCount,
    })),
    [
      { label: "研发", ids: ["b1"], waitingCount: 1, runningCount: 1 },
      { label: "产品设计", ids: ["b2"], waitingCount: 1, runningCount: 0 },
      { label: "未分类", ids: ["b3"], waitingCount: 0, runningCount: 1 },
    ]
  )
  // 防重复硬约束：总渲染个数 === 输入智能体个数
  const totalRendered = groups.reduce((acc, g) => acc + g.bots.length, 0)
  assert.equal(totalRendered, bots.length)
})

test("Console 侧栏、详情 Popover、创建抽屉与协作群加人已接入智能体标签契约", () => {
  const viewSrc = fs.readFileSync(path.join(CONSOLE_ROOT, "src/views/taskbots-view.tsx"), "utf8")
  const popoverSrc = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/components/taskbot-tag-popover.tsx"),
    "utf8"
  )
  const createSrc = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/components/taskbot-create-drawer.tsx"),
    "utf8"
  )
  const groupDrawerSrc = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/components/botgroup-settings-drawer.tsx"),
    "utf8"
  )

  assert.match(viewSrc, /sidebarBots\.length > 0 && hasSidebarTags/)
  assert.match(viewSrc, /matchesTaskBotTagFilter\(bot, effectiveTagFilter\) &&\s+matchesTaskBotSearchQuery\(bot, sidebarSearchQuery\)/)
  assert.match(viewSrc, /setSidebarSearchQuery\(""\)\s+setActiveTagFilter\(""\)/)
  assert.match(viewSrc, /<TaskBotTagPopover/)
  assert.match(viewSrc, /<TaskBotTagChipsEditor/)
  assert.match(viewSrc, /tagMutationSeqRef/)
  assert.match(popoverSrc, /modal=\{false\}/)
  assert.match(popoverSrc, /pinTaskBotTagAsPrimary/)
  assert.match(createSrc, /<TaskBotTagChipsEditor/)
  assert.match(groupDrawerSrc, /showCandidateTagBar/)
})

import {
  formatTaskBotActivitySourceLabel,
  isBotPinned,
  resolveTaskBotDisplayActivity,
  resolveTaskBotPrivateChatAt,
  sortPinnedBots,
  splitSidebarBots,
} from "../src/lib/taskbot-pin.ts"

test("置顶跨标签优先，撤销乐观状态恢复原排序且不污染源数据", () => {
  const bots = [
    { id: "a", updatedAt: "2026-12-10", tags: ["work"] },
    { id: "b", pinnedAt: "2026-12-01", tags: ["home"] },
    { id: "c", pinned: true, pinnedAt: "2026-12-02", tags: ["work"] },
  ] as Parameters<typeof sortPinnedBots>[0]
  const pending = new Map([["a", { pinned: true, pinnedAt: "2026-12-03" }]])
  assert.deepEqual(sortPinnedBots(bots, pending).map(b => b.id), ["a", "c", "b"])
  assert.deepEqual(sortPinnedBots(bots, new Map()).map(b => b.id), ["c", "b", "a"])
  assert.equal(isBotPinned(bots[0]), false)
  assert.deepEqual(sortPinnedBots(bots, new Map([["c", { pinned: false, pinnedAt: undefined }]]))
    .map(b => b.id), ["b", "a", "c"])
})

test("群活动参与列表排序但不冒充私聊时间，无动作按创建时间倒序", () => {
  const bots = [
    { id: "a", lastActiveAt: "2030-01-01", updatedAt: "2030-01-01", createdAt: "2026-01-01" },
    { id: "b", lastMessageAt: "invalid", createdAt: "2026-01-02" },
    { id: "c", lastMessageAt: "2025-01-01" },
  ] as TaskBot[]
  assert.equal(resolveTaskBotPrivateChatAt(bots[0]), undefined)
  assert.equal(resolveTaskBotPrivateChatAt(bots[1]), undefined)
  assert.deepEqual(sortPinnedBots(bots, new Map()).map(b => b.id), ["a", "c", "b"])
})

test("侧栏展示时间与排序口径统一（排除群协作），并覆盖全部运行态标识文案", () => {
  const bots = [
    {
      id: "group-latest",
      lastMessageAt: "2026-12-10T08:00:00.000Z",
      lastActiveAt: "2026-12-30T10:00:00.000Z",
      activitySummary: {
        lastActiveAt: "2026-12-30T10:00:00.000Z",
        lastSource: "group",
        todayDate: "2026-12-30",
        todayTotal: 1,
        todayFailed: 0,
        todayDurationMs: 1000,
        bySource: { group: 1, chat: 0, task: 0, heartbeat: 0 },
        loadLevel: "normal",
      },
      createdAt: "2026-12-01T00:00:00.000Z",
    },
    {
      id: "task-newest",
      activitySummary: {
        lastActiveAt: "2026-12-30T12:00:00.000Z",
        lastSource: "group",
        lastDirectActiveAt: "2026-12-29T08:00:00.000Z",
        lastDirectSource: "task",
        todayDate: "2026-12-30",
        todayTotal: 2,
        todayFailed: 0,
        todayDurationMs: 2000,
        bySource: { group: 1, chat: 0, task: 1, heartbeat: 0 },
        loadLevel: "normal",
      },
      createdAt: "2026-12-01T00:00:00.000Z",
    },
    {
      id: "chat-mid",
      lastMessageAt: "2026-12-27T08:00:00.000Z",
      createdAt: "2026-12-02T00:00:00.000Z",
    },
    {
      id: "patrol-old",
      heartbeatState: { lastRunAt: "2026-12-20T08:00:00.000Z", running: false },
      createdAt: "2026-12-03T00:00:00.000Z",
    },
    {
      id: "legacy-updated",
      updatedAt: "2026-12-15T08:00:00.000Z",
    },
  ] as TaskBot[]

  const sorted = sortPinnedBots(bots, new Map())
  assert.deepEqual(sorted.map((b) => b.id), ["task-newest", "chat-mid", "patrol-old", "legacy-updated", "group-latest"])
  const activities = sorted.map((b) => resolveTaskBotDisplayActivity(b))
  assert.deepEqual(activities.map((a) => a?.source), ["task", "chat", "heartbeat", "updated", "chat"])
  assert.equal(activities[0]?.at, "2026-12-29T08:00:00.000Z")
  assert.equal(activities[4]?.at, "2026-12-10T08:00:00.000Z")
  assert.ok(activities.every((a, i) => i === 0 || (activities[i - 1]!.ms >= a!.ms)))
  assert.equal(formatTaskBotActivitySourceLabel("group", false), "最近群协作：")
  assert.equal(formatTaskBotActivitySourceLabel("chat", true), "Last chat: ")
  assert.equal(formatTaskBotActivitySourceLabel("heartbeat", false), "最近巡检：")
  assert.equal(formatTaskBotActivitySourceLabel("updated", true), "Last updated: ")
  assert.equal(formatTaskBotActivitySourceLabel("task", true), "Last task: ")

  // 旧后端兼容：无 lastDirectActiveAt 但 lastSource === "task" 时允许回退
  const legacyTask = resolveTaskBotDisplayActivity({
    id: "legacy-task",
    activitySummary: {
      lastActiveAt: "2026-12-25T09:00:00.000Z",
      lastSource: "task",
      todayDate: "2026-12-25",
      todayTotal: 1,
      todayFailed: 0,
      todayDurationMs: 1000,
      bySource: { group: 0, chat: 0, task: 1, heartbeat: 0 },
      loadLevel: "normal",
    },
    createdAt: "2026-12-01T00:00:00.000Z",
  } as TaskBot)
  assert.equal(legacyTask?.source, "task")
  assert.equal(legacyTask?.at, "2026-12-25T09:00:00.000Z")

  assert.equal(taskBotRunningStatusLabel({ enabled: true, stats: { runningChatCount: 1 } } as TaskBot, false), "对话回复中")
  assert.equal(taskBotRunningStatusLabel({ enabled: true, stats: { activeTasks: 2 } } as TaskBot, false), "任务执行中")
  assert.equal(taskBotRunningStatusLabel({ enabled: true, heartbeatState: { running: true } } as TaskBot, true), "Patrol running")
  assert.equal(taskBotRunningStatusLabel({ enabled: true, scheduleSummary: { runningCount: 1 } } as TaskBot, false), "定时任务运行中")
  assert.equal(taskBotRunningStatusLabel({ enabled: false, stats: { runningChatCount: 1, activeTasks: 1 } } as TaskBot, false), undefined)
  assert.equal(taskBotRunningStatusLabel({ enabled: true, stats: {} } as TaskBot, false), undefined)
})

test("私聊副标题按阻塞、进行中、预览、简介和模型降级", () => {
  const bot = { enabled: true, lastMessagePreview: "**[链接](url)**", lastMessageRole: "user",
    description: "# 简介", activeSummary: "巡检", stats: { runningScheduleCount: 1 } } as TaskBot
  assert.equal(hasRunningAutomation(bot), true)
  assert.equal(taskBotSubtitle(bot, false).text, "巡检")
  bot.activeSummary = ""
  assert.equal(taskBotSubtitle(bot, false).text, "正在执行定时任务…")
  bot.stats = {}
  assert.equal(hasRunningAutomation(bot), false)
  assert.equal(taskBotSubtitle(bot, false).text, "你：链接")
  const heartbeat = { ...bot, stats: undefined, heartbeatState: { running: true } } as TaskBot
  assert.equal(taskBotSubtitle(heartbeat, true).text, "Patrolling…")
  assert.equal(hasRunningAutomation({ ...heartbeat, enabled: false }), false)
  const scheduled = { ...bot, scheduleSummary: { runningCount: 1 } } as TaskBot
  assert.equal(taskBotSubtitle(scheduled, true).text, "Running scheduled task…")
  assert.equal(taskBotSubtitle({ ...scheduled, activeSummary: "定时任务 **检查**" }, false).text, "定时任务 检查")
  bot.stats = { runningChatCount: 1 }
  assert.match(taskBotSubtitle(bot, false).tone, /var\(--brand-dot\)/)
  const taskbotsSrc = fs.readFileSync(
    new URL("../src/views/taskbots-view.tsx", import.meta.url),
    "utf8"
  )
  assert.match(
    taskbotsSrc,
    /sidebar-taskbot-running-\$\{bot\.id\}[\s\S]{0,400}bg-\[var\(--brand-dot\)\]/
  )
  assert.doesNotMatch(
    taskbotsSrc,
    /sidebar-taskbot-running-\$\{bot\.id\}[\s\S]{0,400}dark-graphite:bg-info/
  )
  assert.equal(taskBotSubtitle(bot, true).text, "Thinking & replying…")
  bot.activeSummary = ""
  bot.stats = { pendingApprovalCount: 1, pendingInputCount: 1, awaitingConfirmation: 1 }
  assert.equal(taskBotSubtitle(bot, false).text, "等待权限审批")
  bot.stats.pendingApprovalCount = 0
  assert.equal(taskBotSubtitle(bot, false).text, "等待你回答问题")
  bot.stats.pendingInputCount = 0
  assert.equal(taskBotSubtitle(bot, true).text, "Awaiting confirmation")
  bot.enabled = false
  bot.lastMessagePreview = ""
  assert.equal(taskBotSubtitle(bot, false).text, "简介")
  bot.description = ""
  assert.equal(taskBotSubtitle(bot, false).text, "")
})

test("私聊新消息优先于群活动", () => {
  const bots = [
    {
      id: "reply-latest",
      lastActiveAt: "2026-12-21T10:00:00.000Z",
      lastMessageAt: "2026-12-21T10:05:00.000Z",
      updatedAt: "2026-12-21T10:00:00.000Z",
    },
    {
      id: "activity-latest",
      lastActiveAt: "2026-12-21T10:04:00.000Z",
      lastMessageAt: "2026-12-20T10:04:00.000Z",
      updatedAt: "2026-12-21T10:04:00.000Z",
    },
  ] as Parameters<typeof sortPinnedBots>[0]

  assert.deepEqual(sortPinnedBots(bots, new Map()).map((bot) => bot.id), [
    "reply-latest",
    "activity-latest",
  ])
})

test("筛选后的置顶区不重复进入标签组，空列表和单区不产生多余分区", () => {
  const bots = [
    { id: "a", tags: ["work"] },
    { id: "b", pinnedAt: "2026-12-01", tags: ["work"] },
  ] as TaskBot[]
  const { pinnedBots, regularBots } = splitSidebarBots(sortPinnedBots(bots, new Map()))
  assert.deepEqual(pinnedBots, [bots[1]])
  assert.deepEqual(regularBots, [bots[0]])
  assert.deepEqual(groupTaskBotsByPrimaryTag(regularBots, []).flatMap(g => g.bots), regularBots)
  assert.deepEqual(splitSidebarBots(pinnedBots), { pinnedBots, regularBots: [] })
  assert.deepEqual(splitSidebarBots(regularBots), { pinnedBots: [], regularBots })
  assert.deepEqual(splitSidebarBots([]), { pinnedBots: [], regularBots: [] })
})

test("默认收起不占高度，按需展开搜索框，标签筛选按钮收拢顶栏且已选可单独清除", async (ctx) => {
  const { createServer } = await import("vite")
  const { createElement } = await import("react")
  const { renderToStaticMarkup } = await import("react-dom/server")
  const server = await createServer({
    configFile: false,
    root: CONSOLE_ROOT,
    resolve: { alias: { "@": path.join(CONSOLE_ROOT, "src") } },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  ctx.after(() => server.close())
  const { TaskBotSidebarFilter, TaskBotSidebarTagFilterButton } = await server.ssrLoadModule(
    "/src/components/taskbot-sidebar-filter.tsx"
  )
  const { TooltipProvider } = await server.ssrLoadModule("/src/components/ui/tooltip.tsx")
  const renderFilter = (tags: string[], active: string, query: string, searchOpen = false) =>
    renderToStaticMarkup(createElement(TaskBotSidebarFilter, {
      query, active, searchOpen,
      tags: collectTaskBotTagPool([{ tags }], []),
      onQueryChange() {}, onSelect() {},
    }))
  const renderTagBtn = (tags: string[], active: string) =>
    renderToStaticMarkup(
      createElement(
        TooltipProvider,
        null,
        createElement(TaskBotSidebarTagFilterButton, {
          active, total: 2, ungrouped: 1,
          tags: collectTaskBotTagPool([{ tags }], []),
          onSelect() {},
        })
      )
    )

  // 默认收起：无查询且无已选标签时不渲染搜索输入框，释放纵向空间
  assert.equal(renderFilter(["研发"], "", ""), "")
  // 显式展开 searchOpen 或存在查询词时渲染搜索框
  assert.match(renderFilter([], "", "", true), /aria-label="搜索智能体"/)
  const withQuery = renderFilter([], "", "Console", false)
  assert.match(withQuery, /aria-label="搜索智能体"/)
  assert.match(withQuery, /value="Console"/)
  // 无标签不显示筛选触发钮；有标签时显示
  assert.equal(renderTagBtn([], ""), "")
  assert.match(renderTagBtn(["研发"], ""), /aria-label="按标签筛选"/)
  // 已选标签展示紧凑提示条并可单独清除
  const selected = renderFilter(["研发"], "研发", "")
  assert.match(selected, /清除标签筛选/)
  assert.match(selected, />研发</)
  assert.doesNotMatch(selected, /aria-label="搜索智能体"/)
  assert.match(renderFilter(["研发"], TASKBOT_UNGROUPED_KEY, ""), />未分类</)
})

test("平铺为默认值，忽略旧分组缓存并记住 v2 显式选择", () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage")
  const data = new Map<string, string>()
  const key = "rcodex.console.taskbots.sidebarViewMode"
  try {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true, value: { getItem: data.get.bind(data), setItem: data.set.bind(data) },
    })
    assert.equal(readTaskBotSidebarViewMode(), "flat")
    data.set(key, "grouped")
    assert.equal(readTaskBotSidebarViewMode(), "flat")
    writeTaskBotSidebarViewMode("grouped")
    assert.equal(data.get(key + ".v2"), "grouped")
    assert.equal(readTaskBotSidebarViewMode(), "grouped")
    writeTaskBotSidebarViewMode("flat")
    assert.equal(readTaskBotSidebarViewMode(), "flat")
  } finally {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous)
    else Reflect.deleteProperty(globalThis, "localStorage")
  }
})

test("平铺只看置顶和活跃，未分类与小组按待办、运行、最大动作时间上浮", () => {
  const bots = [
    { id: "old", tags: ["big"], lastMessageAt: "2026-01-01", updatedAt: "2030-01-01" },
    { id: "idle", tags: ["big"] },
    { id: "reply", tags: ["small"], lastMessageAt: "2026-01-02" },
    { id: "latest", lastActiveAt: "2026-01-03", lastMessageAt: "2025-02-01" },
    { id: "pin", pinned: true },
  ] as TaskBot[]
  const order = () => sortPinnedBots(bots, new Map()).map(b => b.id)
  const groups = () => groupTaskBotsByPrimaryTag(bots.slice(0,4), collectTaskBotTagPool(bots, [])).map(g=>g.key)
  assert.deepEqual(order(), ["pin","latest","reply","old","idle"])
  assert.deepEqual(groups(), [TASKBOT_UNGROUPED_KEY,"small","big"])
  bots[3]!.lastActiveAt = undefined
  bots[3]!.stats = { runningChatCount: 1 }
  bots[2]!.stats = { awaitingConfirmation: 1 }
  assert.deepEqual(groups(), ["small",TASKBOT_UNGROUPED_KEY,"big"])
  bots[3]!.stats = { pendingApprovalCount: 1 }
  bots[2]!.stats = { runningScheduleCount: 1 }
  assert.deepEqual(groups(), [TASKBOT_UNGROUPED_KEY,"small","big"])
  assert.deepEqual(order(), ["pin","reply","old","latest","idle"])
})
