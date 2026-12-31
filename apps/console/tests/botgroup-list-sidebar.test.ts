import { matchesGroup, pendingCount } from "../src/lib/group-directory.ts"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import {
  BOTGROUP_LIST_COLLAPSED_STORAGE_KEY,
  buildActiveGroupStatsPatch,
  countPendingAskUserMessages,
  extractBotGroupShortLabel,
  getBotGroupBadgeToneIndex,
  partitionBotGroupsForSwitcher,
  readBotGroupListCollapsed,
  resolveBotGroupRailBadge,
  resolveEffectiveBotGroupRailCollapsed,
  resolveNextBotGroupIdAfterDelete,
  sortBotGroupsByActivity,
  writeBotGroupListCollapsed,
} from "../src/lib/botgroup-list-rail.ts"

const CONSOLE_ROOT = path.resolve(import.meta.dirname, "..")
const SIDEBAR_PATH = path.join(CONSOLE_ROOT, "src/components/botgroup-list-sidebar.tsx")
const AVATAR_STACK_PATH = path.join(CONSOLE_ROOT, "src/components/botgroup-avatar-stack.tsx")
const VIEW_PATH = path.join(CONSOLE_ROOT, "src/views/botgroups-view.tsx")

test("删群后优先切换剩余列表首群，最后一群则清空选择", () => {
  const groups = [{ id: "deleted" }, { id: "next" }, { id: "last" }]
  assert.equal(resolveNextBotGroupIdAfterDelete(groups, "deleted"), "next")
  assert.equal(resolveNextBotGroupIdAfterDelete([{ id: "deleted" }], "deleted"), "")
  assert.equal(resolveNextBotGroupIdAfterDelete(groups, "unknown"), "deleted")

  const viewSource = fs.readFileSync(VIEW_PATH, "utf8")
  const deleteBlock = viewSource.match(/async function confirmDeleteGroup\(\) \{[\s\S]*?\n\s{2}\}/)?.[0] ?? ""
  assert.match(deleteBlock, /resolveNextBotGroupIdAfterDelete\(groups, activeGroup\.id\)/)
  assert.match(deleteBlock, /setSelectedGroupId\(nextGroupId\)/)
  assert.ok(deleteBlock.indexOf("setSelectedGroupId(nextGroupId)") < deleteBlock.indexOf("await onRefreshGroups()"))
})

test("协作群列表折叠偏好读写 localStorage 并在异常存储时安全兜底", () => {
  const store = new Map<string, string>()
  const mockStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value)
    },
  }

  assert.equal(readBotGroupListCollapsed(mockStorage), false)
  writeBotGroupListCollapsed(true, mockStorage)
  assert.equal(store.get(BOTGROUP_LIST_COLLAPSED_STORAGE_KEY), "true")
  assert.equal(readBotGroupListCollapsed(mockStorage), true)
  writeBotGroupListCollapsed(false, mockStorage)
  assert.equal(readBotGroupListCollapsed(mockStorage), false)

  const brokenStorage = {
    getItem: () => {
      throw new Error("SecurityError")
    },
    setItem: () => {
      throw new Error("QuotaExceededError")
    },
  }
  assert.equal(readBotGroupListCollapsed(brokenStorage), false)
  assert.doesNotThrow(() => writeBotGroupListCollapsed(true, brokenStorage))
})

test("窄轨生效逻辑仅限桌面端非空列表，移动端与无群空态自动展开且不覆写偏好", () => {
  assert.equal(
    resolveEffectiveBotGroupRailCollapsed({
      isMobile: true,
      collapsedPreference: true,
      loadingGroups: false,
      groupCount: 4,
    }),
    false
  )
  assert.equal(
    resolveEffectiveBotGroupRailCollapsed({
      isMobile: false,
      collapsedPreference: true,
      loadingGroups: false,
      groupCount: 0,
    }),
    false
  )
  assert.equal(
    resolveEffectiveBotGroupRailCollapsed({
      isMobile: false,
      collapsedPreference: true,
      loadingGroups: true,
      groupCount: 0,
    }),
    true
  )
  assert.equal(
    resolveEffectiveBotGroupRailCollapsed({
      isMobile: false,
      collapsedPreference: true,
      loadingGroups: false,
      groupCount: 2,
    }),
    true
  )
})

test("群列表状态严格遵守互斥优先级：待拍板/待审批 > 运行中 > 排队中 > 静默", () => {
  const attentionAndBusy = resolveBotGroupRailBadge({
    askUserCount: 1,
    waitingApprovalCount: 2,
    liveCount: 3,
    runningCount: 1,
    queuedCount: 2,
    schedRunning: true,
  })
  assert.deepEqual(attentionAndBusy, {
    kind: "attention",
    count: 3,
    label: "3",
  })
  for (const counts of [{ askUserCount: 1 }, { waitingApprovalCount: 1 }]) {
    assert.equal(resolveBotGroupRailBadge({ ...counts, liveCount: 1, schedRunning: true }).kind, "attention")
  }

  const overflowCount = resolveBotGroupRailBadge({
    askUserCount: 4,
    waitingApprovalCount: 8,
  })
  assert.deepEqual(overflowCount, {
    kind: "attention",
    count: 12,
    label: "9+",
  })

  assert.deepEqual(
    resolveBotGroupRailBadge({ liveCount: 1, schedRunning: false }),
    { kind: "running", count: 0, label: "" }
  )
  assert.deepEqual(
    resolveBotGroupRailBadge({ liveCount: 0, schedRunning: true }),
    { kind: "running", count: 0, label: "" }
  )
  assert.deepEqual(
    resolveBotGroupRailBadge({ liveCount: 0, schedRunning: false }),
    { kind: "idle", count: 0, label: "" }
  )
  assert.deepEqual(
    resolveBotGroupRailBadge({ liveCount: 2, runningCount: 0, queuedCount: 3 }),
    { kind: "queued", count: 3, label: "排队中" }
  )
  assert.equal(resolveBotGroupRailBadge({ runningCount: 1, queuedCount: 3 }).kind, "running")
  assert.equal(resolveBotGroupRailBadge({ schedRunning: true, queuedCount: 3 }).kind, "running")
})

test("countPendingAskUserMessages 仅统计最近管理员发言之后未关闭的 ask_user 请求", () => {
  const messages = [
    {
      seq: 10,
      senderType: "bot",
      meta: { askUser: true, askUserQuestion: "已解决的旧提问" },
    },
    { seq: 11, senderType: "user", meta: {} },
    {
      seq: 12,
      senderType: "bot",
      meta: { askUser: true, askUserQuestion: "是否直接启用窄轨？" },
    },
    {
      seq: 13,
      senderType: "bot",
      meta: { askUser: true, askUserOptions: ["选项 A"] },
    },
    {
      seq: 14,
      senderType: "bot",
      meta: { askUser: true, askUserQuestion: "   " },
    },
  ]
  assert.deepEqual(countPendingAskUserMessages(messages, 11), {
    count: 2,
    latestQuestion: "是否直接启用窄轨？",
  })
  assert.deepEqual(countPendingAskUserMessages(messages, 14), {
    count: 0,
    latestQuestion: "",
  })
})

test("BotGroupListSidebar 与 BotGroupAvatarStack 满足窄轨视觉 Token、Tooltip 与无障碍规范", () => {
  const sidebarSource = fs.readFileSync(SIDEBAR_PATH, "utf8")
  const avatarSource = fs.readFileSync(AVATAR_STACK_PATH, "utf8")
  const viewSource = fs.readFileSync(VIEW_PATH, "utf8")

  assert.match(sidebarSource, /if \(railCollapsed\) \{\s*return null\s*\}/)
  assert.match(sidebarSource, /md:w-\[288px\]/)
  assert.match(sidebarSource, /trail-rows flex flex-col gap-1\.5/)
  assert.match(sidebarSource, /重置筛选/)
  // 展开和折叠态共享亮暗纸面浮卡。
  const styleSource = fs.readFileSync(path.join(CONSOLE_ROOT, "src/lib/sidebar-item-style.ts"), "utf8")
  const sessionsSource = fs.readFileSync(path.join(CONSOLE_ROOT, "src/views/sessions-view.tsx"), "utf8")
  const taskbotsSource = fs.readFileSync(path.join(CONSOLE_ROOT, "src/views/taskbots-view.tsx"), "utf8")
  assert.match(styleSource, /bg-sidebar-rail/)
  assert.ok(styleSource.includes("rounded-[var(--radius-xl)]"))
  assert.ok(styleSource.includes('SIDEBAR_LIST_SCROLL_CLASS = "min-h-0 flex-1 px-2.5 pt-2.5 pb-4"'))
  assert.ok(styleSource.includes('SIDEBAR_LIST_VIEWPORT_CLASS = "px-3 pt-3 pb-5"'))
  assert.match(sidebarSource, /viewportClassName=\{cn\("\[overflow-anchor:none\]",\s*SIDEBAR_LIST_VIEWPORT_CLASS\)\}/)
  assert.match(styleSource, /bg-\[var\(--surface-l2\)\] text-foreground/)
  assert.match(styleSource, /shadow-\[var\(--rc-elev-l2\)\]/)
  assert.doesNotMatch(styleSource, /dark:shadow-none/)
  assert.match(sidebarSource, /const itemSurfaceRing = active \? "ring-card" : "ring-sidebar"/)
  assert.match(sidebarSource, /SIDEBAR_ITEM_ACTIVE_CLASS/)
  assert.match(sessionsSource, /SIDEBAR_ITEM_ACTIVE_CLASS/)
  assert.match(taskbotsSource, /SIDEBAR_ITEM_ACTIVE_CLASS/)
  for (const rel of [
    "lib/sidebar-item-style.ts",
    "components/botgroup-list-sidebar.tsx",
    "components/lazy-file-tree.tsx",
    "components/settings/settings-appearance-panel.tsx",
    "office/components/office-sidebar-ledger.tsx",
    "views/sessions-view.tsx",
    "views/taskbots-view.tsx",
    "views/automation-view.tsx",
    "views/local-files-view.tsx",
  ]) {
    const source = fs.readFileSync(path.join(CONSOLE_ROOT, "src", rel), "utf8")
    assert.doesNotMatch(source, /SIDEBAR_ITEM_INDICATOR_CLASS|w-\[2\.5px\]/, rel)
  }
  assert.doesNotMatch(sidebarSource, /border-foreground\/12/)
  assert.doesNotMatch(sidebarSource, /w-\[3px\]/)
  assert.doesNotMatch(sidebarSource, /border-primary\/45 ring-1 ring-primary\/20/)
  assert.match(avatarSource, /!frameless && "border border-border\/85 bg-muted\/60"/)
  assert.match(sidebarSource, /bg-warning px-1 text-\[10px\] leading-none font-bold text-white ring-2 tabular-nums dark:text-background/)
  assert.match(sidebarSource, /TooltipProvider delay=\{150\}/)
  assert.match(sidebarSource, /aria-expanded=\{true\}/)
  assert.match(sidebarSource, /aria-current=\{active \? "true" : undefined\}/)

  const switcherSource = fs.readFileSync(path.join(CONSOLE_ROOT, "src/components/botgroup-header-switcher.tsx"), "utf8")
  assert.match(switcherSource, /PanelLeftOpenIcon/)
  assert.match(switcherSource, /aria-expanded=\{false\}/)
  assert.match(sidebarSource, /PanelLeftCloseIcon/)
  assert.doesNotMatch(sidebarSource, /Chevrons(?:Left|Right)Icon/)
  assert.doesNotMatch(sidebarSource, /<SidebarTrigger/)

  const appShellSource = fs.readFileSync(path.join(CONSOLE_ROOT, "src/components/app-shell.tsx"), "utf8")
  assert.match(appShellSource, /h-\[52px\][\s\S]*?md:hidden[\s\S]*?<SidebarTrigger[\s\S]*?aria-label="打开导航菜单"/)

  for (const rel of [
    "src/views/taskbots-view.tsx",
    "src/views/automation-view.tsx",
    "src/views/local-files-view.tsx",
    "src/views/usage-view.tsx",
  ]) {
    const viewText = fs.readFileSync(path.join(CONSOLE_ROOT, rel), "utf8")
    assert.doesNotMatch(viewText, /<SidebarTrigger/, `${rel} 不得在 <768px 重复渲染 SidebarTrigger`)
  }

  const systemViewText = fs.readFileSync(path.join(CONSOLE_ROOT, "src/views/system-view.tsx"), "utf8")
  assert.match(systemViewText, /showMobileSidebarTrigger=\{false\}/)
  for (const name of ["automation", "local-files"]) {
    const source = fs.readFileSync(path.join(CONSOLE_ROOT, "src/views", name + "-view.tsx"), "utf8")
    assert.match(source, /SIDEBAR_ITEM_ACTIVE_CLASS : SIDEBAR_ITEM_INACTIVE_CLASS|SIDEBAR_ITEM_ACTIVE_CLASS, "font-medium"\] : SIDEBAR_ITEM_INACTIVE_CLASS/)
  }
  assert.match(avatarSource, /ring-2 motion-reduce:animate-none/)
  assert.match(viewSource, /<BotGroupListSidebar/)
})

test("群列表展开和窄轨共用主题运行态令牌 --brand-dot，全预设下零 dark-graphite 串蓝", () => {
  const sidebarSource = fs.readFileSync(SIDEBAR_PATH, "utf8")
  const avatarSource = fs.readFileSync(AVATAR_STACK_PATH, "utf8")

  assert.match(sidebarSource, /const hasAttention = railBadge\.kind === "attention"/)
  assert.match(sidebarSource, /const isRunning = railBadge\.kind === "running"/)
  assert.match(sidebarSource, /hasAttention\s*\? "font-semibold text-warning-foreground"\s*: isRunning\s*\? "font-medium text-\[var\(--brand-dot\)\]"/)
  assert.equal(sidebarSource.match(/busy=\{isRunning\}/g)?.length, 1)
  assert.match(sidebarSource, /: isRunning \? \(\s*<Badge\s+variant="default"\s+data-testid=\{`sidebar-botgroup-running-\$\{group\.id\}`\}/)
  assert.match(sidebarSource, /liveText \|\| runningLabel\s*:\s*scheduleText/)
  assert.equal(sidebarSource.match(/queued=\{isQueued\}/g)?.length, 1)
  assert.match(avatarSource, /rounded-full bg-muted-foreground ring-2/)
  assert.match(avatarSource, /rounded-full bg-\[var\(--brand-dot\)\] ring-2/)
  assert.doesNotMatch(avatarSource, /dark-graphite:/)
  assert.doesNotMatch(sidebarSource, /dark-graphite:/)
  assert.doesNotMatch(avatarSource, /overflow-hidden/)
})

test("排队行、待审批和待拍板具有不依赖色觉的状态标记", () => {
  const sidebarSource = fs.readFileSync(SIDEBAR_PATH, "utf8")

  assert.match(sidebarSource, /isQueued\s*\?\s*liveText \|\| railBadge\.label/)
  assert.match(sidebarSource, /<ClockIcon aria-hidden="true" \/>\s*\{railBadge\.label\}/)
  assert.match(sidebarSource, /<ShieldAlertIcon aria-hidden="true" \/>\s*待审批/)
  assert.match(sidebarSource, /<ShieldAlertIcon aria-hidden="true" \/>\s*待拍板/)
})

test("Console 群列表与拍板卡支持待拍板汇总回显、主题主色选项与自定义输入", () => {
  const sidebarSource = fs.readFileSync(SIDEBAR_PATH, "utf8")
  const askCardSource = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/components/botgroup-ask-user-card.tsx"),
    "utf8"
  )

  // 群列表消费服务端 pendingAsk / pendingAskQuestion，且按 待拍板 > 待审批 > 作业中 > 最新消息 渲染
  assert.match(sidebarSource, /group\.stats\?\.pendingAskQuestion/)
  assert.match(sidebarSource, /待拍板：\$\{askUserQuestion\}/)
  assert.match(sidebarSource, /data-testid=\{`sidebar-botgroup-pending-ask-\$\{group\.id\}`\}/)
  assert.match(sidebarSource, /askUserCount > 0\s*\?\s*askUserSummaryText\s*:\s*waitingApprovalCount > 0/)

  // 拍板卡选项跟随主题 primary 且支持「自定义输入」原地填写发送
  assert.match(askCardSource, /bg-muted\/60 hover:bg-muted/)
  assert.match(askCardSource, /resolved \? "trail-settled"/)
  assert.match(askCardSource, /!resolved \|\| review/)
  assert.match(askCardSource, /ring-inset ring-primary\/60/)
  assert.match(askCardSource, /data-testid="botgroup-ask-custom-option-btn"/)
  assert.match(askCardSource, /data-testid="botgroup-ask-custom-input"/)
  assert.match(askCardSource, /data-testid="botgroup-ask-custom-send-btn"/)
  assert.match(askCardSource, /disabled=\{sending \|\| !customDraft\.trim\(\)\}/)
})

test("buildActiveGroupStatsPatch 同步激活群实时进展与最新消息并在切走后不回退陈旧快照", () => {
  const runningPatch = buildActiveGroupStatsPatch({
    liveActivities: [{ botName: "Ops", status: "thinking", label: "正在深入推理..." }],
    activeLatestMsg: {
      seq: 120,
      senderName: "Ops",
      content: "已完成前序核对",
      createdAt: "2026-12-07T05:25:00.000Z",
    },
    askUserSummary: { count: 0, latestQuestion: "" },
    latestSeq: 120,
    existingStats: {
      latestSeq: 98,
      lastMessagePreview: "旧历史消息",
      lastMessageSenderName: "PM",
      lastMessageAt: "2026-12-07T04:00:00.000Z",
    },
  })
  assert.equal(runningPatch.latestSeq, 120)
  assert.equal(runningPatch.activeWorkerCount, 1)
  assert.equal(runningPatch.activeWorkerSummary, "Ops · 正在深入推理...")
  assert.equal(runningPatch.lastMessagePreview, "已完成前序核对")
  assert.equal(runningPatch.lastMessageSenderName, "Ops")

  // 成员结束推理且产生新回复后，清除旧 activeWorkerSummary 并更新最新回复
  const finishedPatch = buildActiveGroupStatsPatch({
    liveActivities: [],
    activeLatestMsg: {
      seq: 121,
      senderName: "Ops",
      content: "**测试 APK 已就绪**",
      createdAt: "2026-12-07T05:26:00.000Z",
    },
    askUserSummary: { count: 1, latestQuestion: "是否继续发布？" },
    latestSeq: 121,
    existingStats: runningPatch,
  })
  assert.equal(finishedPatch.activeWorkerCount, 0)
  assert.equal(finishedPatch.activeWorkerSummary, undefined)
  assert.equal(finishedPatch.lastMessagePreview, "测试 APK 已就绪")
  assert.equal(finishedPatch.pendingAsk, true)
  assert.equal(finishedPatch.pendingAskQuestion, "是否继续发布？")

  // 若本地消息序号落后于服务端已有 stats，禁止用旧消息覆盖较新的服务端预览
  const guardedPatch = buildActiveGroupStatsPatch({
    liveActivities: [],
    activeLatestMsg: {
      seq: 90,
      senderName: "Old",
      content: "很早之前的消息",
      createdAt: "2026-12-07T01:00:00.000Z",
    },
    askUserSummary: { count: 0, latestQuestion: "" },
    latestSeq: 90,
    existingStats: {
      latestSeq: 121,
      lastMessagePreview: "服务端较新摘要",
      lastMessageSenderName: "Ops",
      lastMessageAt: "2026-12-07T05:26:00.000Z",
    },
  })
  assert.equal(guardedPatch.latestSeq, 121)
  assert.equal(guardedPatch.lastMessagePreview, undefined)
})

test("切群缓存区分运行、纯排队和忙时待办，清空队列时写回零", () => {
  const askUserSummary = { count: 0, latestQuestion: "" }
  const waiting = { botId: "qa", botName: "qa", status: "queued", queuedCount: 1 }
  const queued = buildActiveGroupStatsPatch({
    liveActivities: [waiting],
    members: [{ botId: "qa", name: "审核员" }],
    askUserSummary,
  })
  assert.equal(queued.runningWorkerCount, 0)
  assert.equal(queued.queuedWorkerCount, 2)
  assert.equal(queued.activeWorkerSummary, "审核员 · 排队等待执行…")

  const mixed = buildActiveGroupStatsPatch({
    liveActivities: [{ botName: "协调员", status: "running", queuedCount: 2 }, waiting],
    askUserSummary,
  })
  assert.equal(mixed.runningWorkerCount, 1)
  assert.equal(mixed.queuedWorkerCount, 4)
  assert.match(mixed.activeWorkerSummary ?? "", /另有 4 项排队/)
  assert.equal(buildActiveGroupStatsPatch({ liveActivities: [], askUserSummary }).queuedWorkerCount, 0)
})

test("协作群列表支持 activeFeedLoaded 切换衔接、切群静默刷新与可见态后台同步", () => {
  const sidebarSource = fs.readFileSync(SIDEBAR_PATH, "utf8")
  const viewSource = fs.readFileSync(VIEW_PATH, "utf8")
  const appSource = fs.readFileSync(path.join(CONSOLE_ROOT, "src/shells/dev-shell.tsx"), "utf8")

  assert.match(sidebarSource, /activeFeedLoaded\s*=\s*true/)
  assert.match(sidebarSource, /const useLiveFeed = active && activeFeedLoaded/)
  assert.match(viewSource, /onPatchGroupStats/)
  assert.match(viewSource, /triggerSilentGroupsRefresh\(true\)/)
  assert.match(viewSource, /10_000/)
  assert.match(appSource, /refreshGroups\(\{\s*silent:\s*groupsLoadedRef\.current\s*\}\)/)
  assert.match(appSource, /onPatchGroupStats=\{patchGroupStats\}/)
})

test("只在收到群摘要时计算列表顺序，实时事件仅更新消息序号", () => {
  const viewSource = fs.readFileSync(VIEW_PATH, "utf8")
  const appSource = fs.readFileSync(path.join(CONSOLE_ROOT, "src/shells/dev-shell.tsx"), "utf8")
  const start = appSource.indexOf('if (msg.type === "botgroup-update")')
  const end = appSource.indexOf("groupsNeedsRefreshRef.current = true", start)
  assert.ok(start >= 0 && end > start)
  const realtimeUpdate = appSource.slice(start, end)

  assert.match(appSource, /sortBotGroupsByActivity\(resp\.groups\)/)
  assert.match(viewSource, /<BotGroupListSidebar\s+groups=\{groups\}/)
  assert.doesNotMatch(viewSource, /sortBotGroupsByActivity/)
  assert.match(realtimeUpdate, /latestSeq: incomingSeq/)
  assert.doesNotMatch(realtimeUpdate, /lastMessageAt|sortBotGroupsByActivity/)
})

test("协作群列表关闭滚动视口的自动锚定", () => {
  const sidebarSource = fs.readFileSync(SIDEBAR_PATH, "utf8")

  assert.ok(/<ScrollArea\b[^>]*viewportClassName=\{[^}]*\[overflow-anchor:none\]/.test(sidebarSource))
})

test("过程事件只增长序号，最新群摘要包含真实发言时才调整顺序", () => {
  const loadedGroup = { id: "loaded", stats: { lastMessageAt: "2026-12-10T08:00:00Z", latestSeq: 2 } }
  const otherGroup = { id: "other", updatedAt: "2026-12-10T09:00:00Z" }
  const selectedGroup = { id: "selected", createdAt: "2026-12-10T07:00:00Z", stats: { latestSeq: 5 } }
  const groups = [otherGroup, loadedGroup, selectedGroup]
  const progressGroup = { ...selectedGroup, stats: { latestSeq: 9 } }
  const messageGroup = {
    ...progressGroup,
    stats: { latestSeq: 10, lastMessageAt: "2026-12-10T11:00:00Z" },
  }

  assert.deepEqual(sortBotGroupsByActivity([progressGroup, loadedGroup, otherGroup]), [
    otherGroup,
    loadedGroup,
    progressGroup,
  ])
  const messageSnapshot = [otherGroup, loadedGroup, messageGroup]
  assert.deepEqual(sortBotGroupsByActivity(messageSnapshot), [
    messageGroup,
    otherGroup,
    loadedGroup,
  ])
  assert.deepEqual(sortBotGroupsByActivity(groups), groups)
  assert.deepEqual(messageSnapshot, [otherGroup, loadedGroup, messageGroup])
})

test("群摘要活跃时间相同按群 ID 排序", () => {
  const activityAt = "2026-12-10T10:00:00Z"
  const groups = [
    { id: "charlie", createdAt: activityAt },
    { id: "", updatedAt: "invalid" },
    { id: "bravo", updatedAt: activityAt },
    { id: "alpha", stats: { lastMessageAt: activityAt } },
  ]

  assert.deepEqual(
    sortBotGroupsByActivity(groups).map(({ id }) => id),
    ["alpha", "bravo", "charlie", ""]
  )
})

test("目录按本地摘要、群名、成员和实时预览匹配，显式零覆盖旧待拍板", () => {
  const group = { id: "g", name: "Console", members: [{ name: "小乔", handle: "Qiao", botId: "b" }],
    stats: { lastMessagePreview: "最新发布", pendingAsk: true } }
  for (const term of ["console", "小乔", "qiao", "发布", ""]) assert.ok(matchesGroup(group, term))
  assert.ok(matchesGroup(group, "进度", "部署进度"))
  assert.equal(matchesGroup(group, "无匹配"), false)
  assert.equal(pendingCount(group), 1)
  assert.equal(pendingCount(group, 0), 0)
  assert.equal(pendingCount(group, 3), 3)
  assert.equal(pendingCount({ ...group, stats: { pendingAsk: true, pendingAskCount: 0 } }), 0)
})

test("三栏目录已去除顶部波浪等高线与渐变蒙层且协作群左栏顶部对齐 SSOT", () => {
  const dirSrc = fs.readFileSync(path.join(CONSOLE_ROOT, "src/components/trail-directory.tsx"), "utf8")
  const cssSrc = fs.readFileSync(path.join(CONSOLE_ROOT, "src/index.css"), "utf8")
  const sidebarSrc = fs.readFileSync(SIDEBAR_PATH, "utf8")

  assert.doesNotMatch(dirSrc, /trail-directory-contour|<svg/)
  assert.doesNotMatch(cssSrc, /trail-directory-contour|\.trail-directory::before|--trail-header-tint/)

  const skyBlock = sidebarSrc.slice(
    sidebarSrc.indexOf('className="trail-sky flex shrink-0 items-center justify-between px-3"'),
    sidebarSrc.indexOf("{!railCollapsed && groups.length > 0 &&")
  )
  assert.ok(skyBlock.length > 0, "协作群 .trail-sky 必须统一 px-3")
  assert.ok(skyBlock.indexOf("<StoreIcon") < skyBlock.indexOf("<PanelLeftCloseIcon"))
  assert.ok(skyBlock.indexOf("<PanelLeftCloseIcon") < skyBlock.indexOf("<PlusIcon"))

  assert.match(sidebarSrc, /<InputGroup[\s\S]*?bg-\[var\(--input-bg\)\][\s\S]*?shadow-\[var\(--rc-elev-input\)\]/)
  assert.match(sidebarSrc, /has-\[\[data-slot=input-group-control\]:focus-visible\]:shadow-\[var\(--rc-elev-input-focus\)\]/)
  assert.match(sidebarSrc, /aria-label="清空搜索"/)
  assert.doesNotMatch(sidebarSrc, /botgroup-sidebar-filter|<TrailSegmented/)
  assert.doesNotMatch(sidebarSrc, /title="待拍板汇总"/)
})

test("0px 沉浸收起 + 顶栏群快切：去前缀两字简称、稳定色板哈希、三段分组与非当前群告警汇总", () => {
  assert.equal(extractBotGroupShortLabel("rCodex-主线研发群"), "主线")
  assert.equal(extractBotGroupShortLabel("rCodex 视觉体验优化群"), "视觉")
  assert.equal(extractBotGroupShortLabel("客户支持"), "客户")
  assert.equal(extractBotGroupShortLabel("   "), "群")

  const toneA = getBotGroupBadgeToneIndex("g-alpha")
  const toneA2 = getBotGroupBadgeToneIndex("g-alpha")
  assert.equal(toneA, toneA2)
  assert.ok(toneA >= 0 && toneA < 6)

  const groups = [
    {
      id: "g-active",
      name: "rCodex-主线研发群",
      stats: { activeWorkerCount: 2, lastMessagePreview: "推进中" },
    },
    {
      id: "g-ask",
      name: "rCodex-视觉体验优化群",
      stats: { pendingAsk: true, pendingAskCount: 1, pendingAskQuestion: "选哪套配色？" },
    },
    {
      id: "g-run",
      name: "rCodex-移动端发版群",
      stats: { activeWorkerCount: 1, activeWorkerSummary: "正在打包" },
    },
    {
      id: "g-idle",
      name: "客户支持与工单流转",
      stats: { lastMessagePreview: "已回复" },
    },
  ]

  const all = partitionBotGroupsForSwitcher({
    groups,
    query: "",
    selectedGroupId: "g-active",
  })
  assert.deepEqual(all.attention.map((e) => e.group.id), ["g-ask"])
  assert.deepEqual(all.running.map((e) => e.group.id), ["g-active", "g-run"])
  assert.deepEqual(all.others.map((e) => e.group.id), ["g-idle"])
  assert.equal(all.otherAttentionCount, 1)
  assert.equal(all.otherHasRunning, true)

  const filtered = partitionBotGroupsForSwitcher({
    groups,
    query: "视觉",
    selectedGroupId: "g-active",
  })
  assert.deepEqual(filtered.ordered.map((e) => e.group.id), ["g-ask"])
  // 非当前群告警计数不受搜索词屏蔽，保证顶栏展开按钮始终提示真实未处理项
  assert.equal(filtered.otherAttentionCount, 1)

  const sidebarSrc = fs.readFileSync(SIDEBAR_PATH, "utf8")
  const switcherSrc = fs.readFileSync(path.join(CONSOLE_ROOT, "src/components/botgroup-header-switcher.tsx"), "utf8")
  assert.match(sidebarSrc, /if \(railCollapsed\) \{\s*return null\s*\}/)
  assert.doesNotMatch(switcherSrc, /#[0-9a-fA-F]{3,8}\b/, "botgroup-header-switcher 严禁硬编码 hex")
  assert.doesNotMatch(switcherSrc, /backdrop-blur/, "botgroup-header-switcher 严禁包含 backdrop-blur")
})
