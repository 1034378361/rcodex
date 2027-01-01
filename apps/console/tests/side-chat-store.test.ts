import assert from "node:assert/strict"
import test from "node:test"
import {
  generateClientRequestId,
  generateSideChatPageId,
  isSafeSideChatFileHref,
  isValidSideChatPageId,
  mapSideChatErrorMessage,
  parseSseFrame,
  shouldUsePollingMode,
} from "../src/lib/side-chat-api.ts"
import {
  FOLLOW_TARGET_PREFERENCE,
  IDENTITY_STRIP_READY,
  IDENTITY_STRIP_SYNCED,
  IDENTITY_STRIP_SYNCED_LIVE,
  IDENTITY_STRIP_UNSYNCED,
  SIDE_CHAT_MODEL_PREF_KEY,
  applySideChatEvent,
  applyTaskBotContextChange,
  buildQuotePayloadFields,
  buildSideChatModelOverride,
  buildSideChatThreadKey,
  createEmptySideChatEntry,
  clearSideChatModelPreference,
  filterSideChatModelCatalog,
  formatCarryOverDraft,
  formatSideChatRelativeTime,
  getIdentityStripText,
  getRemainingSideChatTurns,
  getSideChatModelPreferenceSnapshot,
  groupSideChatModelProviders,
  groupSideChatThreadsByProject,
  hasBackgroundGeneratingThread,
  isSideChatSummaryGenerating,
  isFastApiDriver,
  isOldProjectThread,
  isSideChatGenerating,
  mergeEarlierTurns,
  mergeServerSnapshot,
  pickDefaultGroupTargetBotId,
  readSideChatModelPreference,
  resetSideChatModelPreferenceCacheForTest,
  resolveEffectiveModelPreference,
  shouldReuseSideChatPendingRequest,
  sortGroupMembersForSideChat,
  stripLeadingMentionForSideChat,
  subscribeSideChatModelPreference,
  upsertThreadSummary,
  writeSideChatModelPreference,
} from "../src/lib/side-chat-store.ts"
import {
  clampSideChatFloatHeightPx,
  clampSideChatSheetHeightVh,
  clampSideChatWidth,
} from "../src/lib/side-chat-resize.ts"
import {
  SIDE_CHAT_PAGE_ID_HEADER,
  createSideChatTurn,
  deleteSideChatThread,
  fetchSideChatThread,
} from "../src/lib/side-chat-api.ts"
import type { SessionModelCatalogProvider } from "../src/lib/session-model-selection.ts"
import type { SideChatThreadView } from "../src/lib/side-chat-types.ts"

function makeThread(overrides: Partial<SideChatThreadView> = {}): SideChatThreadView {
  return {
    sideChatId: "sc-1",
    scope: { scopeType: "taskbot", scopeId: "bot-a", threadId: "primary" },
    contextEpoch: 2,
    boundProjectId: "proj-1",
    contextSynced: true,
    revision: 1,
    lastEventId: 0,
    expiresAt: "2026-12-31T20:00:00.000Z",
    activeTurnId: null,
    usedTurns: 18,
    maxTurns: 20,
    hasMore: true,
    turns: [
      {
        turnId: "t-18",
        prompt: "hi",
        status: "completed",
        text: "hello",
        createdAt: "2026-12-31T19:00:00.000Z",
      },
    ],
    ...overrides,
  }
}

test("X-Side-Chat-Page-Id 满足 16–64 安全字符且每次生成独立新值", () => {
  const id1 = generateSideChatPageId()
  const id2 = generateSideChatPageId()
  assert.equal(isValidSideChatPageId(id1), true)
  assert.equal(isValidSideChatPageId(id2), true)
  assert.notEqual(id1, id2)
  assert.equal(isValidSideChatPageId("too-short"), false)
  assert.equal(isValidSideChatPageId("bad chars !@#$%^&*()_+="), false)
  assert.ok(generateClientRequestId().startsWith("scr_"))
})

test("v2.0 已拆除 20 轮硬上限：未下发 maxTurns 返回 null，显式下发则正常计算", () => {
  const unlimited = makeThread({ usedTurns: 45, maxTurns: undefined })
  assert.equal(getRemainingSideChatTurns(unlimited), null)
  const zeroMax = makeThread({ usedTurns: 45, maxTurns: 0 })
  assert.equal(getRemainingSideChatTurns(zeroMax), null)
  const bounded = makeThread({ usedTurns: 18, maxTurns: 20 })
  assert.equal(getRemainingSideChatTurns(bounded), 2)
  assert.equal(getRemainingSideChatTurns(null), null)
})

test("身份微条文案严格区分未发起首轮、未同步、已同步与含在途进度四态", () => {
  assert.equal(getIdentityStripText(null), IDENTITY_STRIP_READY)
  assert.equal(getIdentityStripText(makeThread({ contextSynced: false })), IDENTITY_STRIP_UNSYNCED)
  assert.equal(getIdentityStripText(makeThread({ contextSynced: true, hasLiveSummary: false })), IDENTITY_STRIP_SYNCED)
  assert.equal(
    getIdentityStripText(makeThread({ contextSynced: true }), { hasLiveSummary: true }),
    IDENTITY_STRIP_SYNCED_LIVE
  )
})

test("线程隔离键区分 TaskBot 私聊与 BotGroup 定向成员", () => {
  assert.equal(buildSideChatThreadKey({ scopeType: "taskbot", scopeId: "bot-1" }), "taskbot:bot-1")
  assert.equal(
    buildSideChatThreadKey({ scopeType: "botgroup", scopeId: "grp-1", targetBotId: "bot-2" }),
    "botgroup:grp-1:bot-2"
  )
  assert.notEqual(
    buildSideChatThreadKey({ scopeType: "botgroup", scopeId: "grp-1", targetBotId: "bot-1" }),
    buildSideChatThreadKey({ scopeType: "botgroup", scopeId: "grp-1", targetBotId: "bot-2" })
  )
})

test("TaskBot 切项目或 contextEpoch 变化时立即清空旧草稿、旧引用与待重试请求", () => {
  const base = {
    ...createEmptySideChatEntry({ scopeType: "taskbot", scopeId: "bot-a", threadId: "primary" }),
    contextEpoch: 2,
    boundProjectId: "proj-A",
    draft: "旧项目问题",
    quote: { kind: "taskbot_message" as const, messageId: "m-1", excerpt: "proj-A only" },
    pendingRequest: {
      clientRequestId: "scr-old",
      prompt: "旧请求",
      expectedContextEpoch: 2,
      boundProjectId: "proj-A",
    },
    thread: makeThread({ contextEpoch: 2, boundProjectId: "proj-A" }),
  }

  // 未变化时原样保留草稿、引用与锁定的 expectedContextEpoch
  const same = applyTaskBotContextChange(base, 2, "proj-A")
  assert.equal(same.draft, "旧项目问题")
  assert.equal(same.pendingRequest?.expectedContextEpoch, 2)

  // 切到项目 B（或 epoch 变化）立即清零
  const switched = applyTaskBotContextChange(base, 3, "proj-B")
  assert.equal(switched.draft, "")
  assert.equal(switched.quote, null)
  assert.equal(switched.pendingRequest, null)
  assert.equal(switched.thread, null)
  assert.equal(switched.contextEpoch, 3)
  assert.equal(switched.boundProjectId, "proj-B")

  // 清空项目（proj-A -> null）同样立即清零
  const cleared = applyTaskBotContextChange(base, 2, null)
  assert.equal(cleared.draft, "")
  assert.equal(cleared.quote, null)
  assert.equal(cleared.pendingRequest, null)
  assert.equal(cleared.thread, null)
  assert.equal(cleared.boundProjectId, null)
})

test("applySideChatEvent 保证幂等、单调游标与 completed 权威替换正文", () => {
  let thread = makeThread({ activeTurnId: "t-19", lastEventId: 0, turns: [] })
  thread = applySideChatEvent(thread, {
    id: 1,
    type: "side_chat.started",
    sideChatId: "sc-1",
    turnId: "t-19",
    revision: 2,
    executionMode: "stateless_snapshot",
    contextSynced: false,
    startedAt: "2026-12-31T19:01:00.000Z",
  })
  assert.equal(thread.contextSynced, false)
  assert.equal(thread.activeTurnId, "t-19")
  assert.equal(thread.turns[0].status, "running")
  assert.equal(
    isSideChatGenerating({
      ...createEmptySideChatEntry(thread.scope),
      thread,
    }),
    true
  )

  thread = applySideChatEvent(thread, {
    id: 2,
    type: "side_chat.delta",
    sideChatId: "sc-1",
    turnId: "t-19",
    revision: 2,
    delta: "半截",
  })
  assert.equal(thread.turns[0].status, "running")
  // 重复事件 id=2 被忽略
  const dup = applySideChatEvent(thread, {
    id: 2,
    type: "side_chat.delta",
    sideChatId: "sc-1",
    turnId: "t-19",
    revision: 2,
    delta: "半截",
  })
  assert.equal(dup.turns[0].text, "半截")

  thread = applySideChatEvent(thread, {
    id: 3,
    type: "side_chat.completed",
    sideChatId: "sc-1",
    turnId: "t-19",
    revision: 3,
    text: "权威终态正文",
    contextWindowTrimmed: true,
    guardrail: { code: "read_only", message: "只读旁聊" },
    durationMs: 420,
  })
  assert.equal(thread.turns[0].text, "权威终态正文")
  assert.equal(thread.contextWindowTrimmed, true)
  assert.equal(thread.turns[0].status, "completed")
  assert.equal(thread.activeTurnId, null)
  assert.equal(thread.turns[0].guardrail?.code, "read_only")
})

test("SSE 帧解析跳过 15s 心跳注释并兼容 id 行", () => {
  assert.equal(parseSseFrame(": heartbeat"), null)
  const evt = parseSseFrame(
    'id: 7\ndata: {"type":"side_chat.delta","sideChatId":"sc-1","turnId":"t-1","revision":2,"delta":"你好"}'
  )
  assert.ok(evt)
  assert.equal(evt.id, 7)
  assert.equal(evt.type, "side_chat.delta")
})

test("协作群带入主输入框自动补 @成员 且换行追加不覆盖；Steer 携草稿剥离行首 @", () => {
  assert.equal(
    formatCarryOverDraft("", "帮我改一下按钮配色", {
      scopeType: "botgroup",
      memberName: "前端",
    }),
    "@前端 帮我改一下按钮配色"
  )
  assert.equal(
    formatCarryOverDraft("原有草稿", "@前端 补充一条", {
      scopeType: "botgroup",
      memberName: "前端",
    }),
    "原有草稿\n@前端 补充一条"
  )
  assert.equal(stripLeadingMentionForSideChat("@前端 这个报错什么意思", { name: "前端" }), "这个报错什么意思")
})

test("协作群默认目标优先级：忙碌 > 最近发言者 > 负责人 > 首位启用成员（禁用 @all）", () => {
  const members = [
    { botId: "b-normal", name: "测试", enabled: true },
    { botId: "b-disabled", name: "离线", enabled: false, busy: true },
    { botId: "b-lead", name: "架构", isLead: true, enabled: true },
    { botId: "b-recent", name: "产品", recentSpeaker: true, enabled: true },
    { botId: "b-busy", name: "前端", busy: true, enabled: true },
  ]
  const sorted = sortGroupMembersForSideChat(members)
  assert.deepEqual(
    sorted.map((m) => m.botId),
    ["b-busy", "b-recent", "b-lead", "b-normal"]
  )
  assert.equal(pickDefaultGroupTargetBotId(members), "b-busy")
})

test("互斥引用字段、历史合并去重、双模传输与安全文件链接校验", () => {
  assert.deepEqual(
    buildQuotePayloadFields({ kind: "group_seq", seq: 42, messageId: "ignored", excerpt: "hi" }),
    { quoteSeq: 42 }
  )
  assert.deepEqual(
    buildQuotePayloadFields({ kind: "taskbot_message", messageId: "m-9", excerpt: "hi" }),
    { quoteMessageId: "m-9" }
  )
  assert.deepEqual(
    buildQuotePayloadFields({ kind: "selection", excerpt: "片段", selectionText: "x".repeat(2500) }),
    { selectionText: "x".repeat(2000) }
  )
  assert.equal(shouldUsePollingMode({ isRelayE2ee: () => true }), true)
  assert.equal(shouldUsePollingMode({ isRelayE2ee: () => false }), false)
  assert.equal(isSafeSideChatFileHref("/botgroups/g1/files/side-chat/t1/a.md"), true)
  assert.equal(isSafeSideChatFileHref("javascript:alert(1)"), false)
  assert.equal(isSafeSideChatFileHref("file:///etc/passwd"), false)
  assert.match(mapSideChatErrorMessage(429, "side_chat_concurrency_limit", "", 5000), /5 秒/)
  assert.match(mapSideChatErrorMessage(200, "side_chat_empty_response", ""), /重试/)

  const merged = mergeEarlierTurns(
    [makeThread().turns[0]],
    [
      { ...makeThread().turns[0], turnId: "t-17" },
      makeThread().turns[0],
    ]
  )
  assert.deepEqual(
    merged.map((t) => t.turnId),
    ["t-17", "t-18"]
  )
})

test("旁聊默认模型偏好读写、失效自动回退 follow_target 与快 API 置顶分组", () => {
  const store = new Map<string, string>()
  const storage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v) },
    removeItem: (k: string) => { store.delete(k) },
  }

  // 默认 follow_target，且不透传覆盖字段
  assert.deepEqual(readSideChatModelPreference(storage), FOLLOW_TARGET_PREFERENCE)
  assert.deepEqual(buildSideChatModelOverride(FOLLOW_TARGET_PREFERENCE), {})

  // 写入自定义偏好并读回
  const custom = {
    mode: "custom" as const,
    providerConfigId: "openai-fast-1",
    model: "gpt-5.2-mini",
    label: "GPT-5.2 Mini",
  }
  writeSideChatModelPreference(custom, storage)
  assert.ok(store.has(SIDE_CHAT_MODEL_PREF_KEY))
  assert.deepEqual(readSideChatModelPreference(storage), custom)
  assert.deepEqual(buildSideChatModelOverride(custom), {
    providerConfigId: "openai-fast-1",
    model: "gpt-5.2-mini",
  })

  // 畸形 JSON 安全回退
  store.set(SIDE_CHAT_MODEL_PREF_KEY, "{not-json")
  assert.deepEqual(readSideChatModelPreference(storage), FOLLOW_TARGET_PREFERENCE)

  const catalog: SessionModelCatalogProvider[] = [
    {
      provider: "codex",
      providerConfigId: "codex-1",
      label: "Codex CLI",
      enabled: true,
      models: [{ id: "gpt-5.2-codex", label: "Codex" }],
    },
    {
      provider: "openai-compatible",
      providerConfigId: "openai-fast-1",
      label: "OpenAI Fast",
      enabled: true,
      models: [{ id: "gpt-5.2-mini", label: "GPT-5.2 Mini" }],
    },
    {
      provider: "pi-agent",
      providerConfigId: "pi-disabled",
      label: "Disabled Pi",
      enabled: false,
      models: [{ id: "pi-fast" }],
    },
    {
      provider: "antigravity",
      providerConfigId: "agy-1",
      label: "Antigravity",
      enabled: true,
      defaultModel: "gemini-3-pro",
    },
  ]

  // 目录未加载时暂不误删
  assert.deepEqual(resolveEffectiveModelPreference(custom, [], false, storage), {
    preference: custom,
    fellBack: false,
  })
  // 命中启用 Provider 时保持自定义
  assert.deepEqual(resolveEffectiveModelPreference(custom, catalog, true, storage), {
    preference: custom,
    fellBack: false,
  })
  // 失效/被禁用 Provider 自动回退 follow_target 并清理存储
  writeSideChatModelPreference({ mode: "custom", providerConfigId: "pi-disabled", model: "pi-fast" }, storage)
  const fallback = resolveEffectiveModelPreference(
    { mode: "custom", providerConfigId: "pi-disabled", model: "pi-fast" },
    catalog,
    true,
    storage
  )
  assert.deepEqual(fallback, { preference: FOLLOW_TARGET_PREFERENCE, fellBack: true })
  assert.equal(store.has(SIDE_CHAT_MODEL_PREF_KEY), false)

  // 分组排序：直连快 API 置顶，禁用项与未支持驱动剔除
  const grouped = groupSideChatModelProviders(catalog)
  assert.deepEqual(grouped.fastApi.map((g) => g.providerConfigId), ["openai-fast-1"])
  assert.deepEqual(grouped.cli.map((g) => g.providerConfigId), ["codex-1", "agy-1"])
  assert.equal(isFastApiDriver("openai-compatible"), true)
  assert.equal(isFastApiDriver("pi-agent"), true)
  assert.equal(isFastApiDriver("codex"), false)
})

test("GET /side-chats 与 POST /side-chats/turns 正确透传或省略模型覆盖字段", async () => {
  const seen: Array<{ url: string; body?: string }> = []
  const deps = {
    pageId: "sc_test_page_id_1234567890",
    resolveUrl: (p: string) => `http://127.0.0.1:8787${p}`,
    fetchImpl: async (url: string, init: RequestInit) => {
      seen.push({ url, body: typeof init.body === "string" ? init.body : undefined })
      return new Response(JSON.stringify({ ok: true, availability: "available", thread: null }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    },
  }

  await fetchSideChatThread(
    {
      scopeType: "taskbot",
      scopeId: "bot-1",
      providerConfigId: "openai-fast-1",
      model: "gpt-5.2-mini",
    },
    undefined,
    deps
  )
  assert.match(seen[0].url, /providerConfigId=openai-fast-1/)
  assert.match(seen[0].url, /model=gpt-5\.2-mini/)

  await fetchSideChatThread({ scopeType: "taskbot", scopeId: "bot-1" }, undefined, deps)
  assert.doesNotMatch(seen[1].url, /providerConfigId=/)
  assert.doesNotMatch(seen[1].url, /model=/)

  await createSideChatTurn(
    {
      scopeType: "botgroup",
      scopeId: "grp-1",
      targetBotId: "bot-2",
      clientRequestId: "scr_1",
      prompt: "概括一下",
      providerConfigId: "openai-fast-1",
      model: "gpt-5.2-mini",
    },
    undefined,
    deps
  )
  const sentCustom = JSON.parse(seen[2].body!)
  assert.equal(sentCustom.providerConfigId, "openai-fast-1")
  assert.equal(sentCustom.model, "gpt-5.2-mini")

  await createSideChatTurn(
    {
      scopeType: "botgroup",
      scopeId: "grp-1",
      targetBotId: "bot-2",
      clientRequestId: "scr_2",
      prompt: "跟随智能体",
      providerConfigId: "   ",
      model: "",
    },
    undefined,
    deps
  )
  const sentFollow = JSON.parse(seen[3].body!)
  assert.equal("providerConfigId" in sentFollow, false)
  assert.equal("model" in sentFollow, false)
})

test("P1-1: 跨保活视图多订阅方即时同步旁聊默认模型偏好", () => {
  resetSideChatModelPreferenceCacheForTest()
  const store = new Map<string, string>()
  const storage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v) },
    removeItem: (k: string) => { store.delete(k) },
  }

  let groupViewNotified = 0
  let taskbotViewNotified = 0
  const unsubGroup = subscribeSideChatModelPreference(() => { groupViewNotified += 1 })
  const unsubTaskbot = subscribeSideChatModelPreference(() => { taskbotViewNotified += 1 })

  try {
    assert.deepEqual(getSideChatModelPreferenceSnapshot(storage), FOLLOW_TARGET_PREFERENCE)
    writeSideChatModelPreference(
      { mode: "custom", providerConfigId: "openai-fast-1", model: "gpt-5.2-mini", label: "Mini" },
      storage
    )
    assert.equal(groupViewNotified, 1)
    assert.equal(taskbotViewNotified, 1)
    assert.deepEqual(getSideChatModelPreferenceSnapshot(storage), {
      mode: "custom",
      providerConfigId: "openai-fast-1",
      model: "gpt-5.2-mini",
      label: "Mini",
    })

    // 清理回退同样广播给所有保活视图
    clearSideChatModelPreference(storage)
    assert.equal(groupViewNotified, 2)
    assert.equal(taskbotViewNotified, 2)
    assert.deepEqual(getSideChatModelPreferenceSnapshot(storage), FOLLOW_TARGET_PREFERENCE)
  } finally {
    unsubGroup()
    unsubTaskbot()
    resetSideChatModelPreferenceCacheForTest()
  }
})

test("P1-2: 未受理请求切换模型重试必须重签幂等键，避免 409 side_chat_idempotency_conflict", () => {
  const pending = {
    clientRequestId: "scr_first",
    prompt: "帮我总结这段改动",
    quote: { kind: "group_seq" as const, seq: 10, excerpt: "原文" },
    providerConfigId: "openai-fast-1",
    model: "gpt-5.2-mini",
  }

  // 完全相同（正文 + 引用 + 模型）允许复用原 clientRequestId
  assert.equal(
    shouldReuseSideChatPendingRequest(pending, {
      prompt: "帮我总结这段改动",
      quoteExcerpt: "原文",
      providerConfigId: "openai-fast-1",
      model: "gpt-5.2-mini",
    }),
    true
  )
  // 切换模型 → 禁止复用旧幂等键
  assert.equal(
    shouldReuseSideChatPendingRequest(pending, {
      prompt: "帮我总结这段改动",
      quoteExcerpt: "原文",
      providerConfigId: "codex-1",
      model: "gpt-5.2-codex",
    }),
    false
  )
  // 切回跟随智能体 → 禁止复用旧幂等键
  assert.equal(
    shouldReuseSideChatPendingRequest(pending, {
      prompt: "帮我总结这段改动",
      quoteExcerpt: "原文",
    }),
    false
  )
})

test("filterSideChatModelCatalog 供通用 ModelPickerPopover 使用：快 API 置顶、补齐 defaultModel 且不改动原目录对象", () => {
  const catalog: SessionModelCatalogProvider[] = [
    {
      provider: "codex",
      providerConfigId: "codex-1",
      label: "Codex CLI",
      enabled: true,
      models: [{ id: "gpt-5.2-codex", label: "Codex" }],
    },
    {
      provider: "unknown-driver",
      providerConfigId: "u-1",
      label: "Unknown",
      enabled: true,
      models: [{ id: "m-1" }],
    },
    {
      provider: "openai-compatible",
      providerConfigId: "openai-fast-1",
      label: "OpenAI Fast",
      enabled: true,
      models: [{ id: "gpt-5.2-mini", label: "GPT-5.2 Mini" }],
    },
    {
      provider: "pi-agent",
      providerConfigId: "pi-disabled",
      label: "Disabled Pi",
      enabled: false,
      models: [{ id: "pi-fast" }],
    },
    {
      provider: "antigravity",
      providerConfigId: "agy-1",
      label: "Antigravity",
      enabled: true,
      defaultModel: "gemini-3-pro",
    },
  ]

  const filtered = filterSideChatModelCatalog(catalog)
  assert.deepEqual(
    filtered.map((p) => p.providerConfigId),
    ["openai-fast-1", "codex-1", "agy-1"]
  )
  assert.deepEqual(filtered[2].models, [{ id: "gemini-3-pro", label: "gemini-3-pro" }])
  assert.equal(catalog[4].models, undefined)
})

test("reasoningEffort 偏好持久化、默认省略、换档重签幂等键与 GET/POST 透传", async () => {
  const store = new Map<string, string>()
  const storage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v) },
    removeItem: (k: string) => { store.delete(k) },
  }

  // 自定义 reasoningEffort 持久化并透传
  const highPref = {
    mode: "custom" as const,
    providerConfigId: "codex-1",
    model: "gpt-5.2-codex",
    label: "Codex",
    reasoningEffort: "high",
  }
  writeSideChatModelPreference(highPref, storage)
  assert.deepEqual(readSideChatModelPreference(storage), highPref)
  assert.deepEqual(buildSideChatModelOverride(highPref), {
    providerConfigId: "codex-1",
    model: "gpt-5.2-codex",
    reasoningEffort: "high",
  })

  // 空值与 "default" 自动省略
  const defaultPref = {
    mode: "custom" as const,
    providerConfigId: "codex-1",
    model: "gpt-5.2-codex",
    reasoningEffort: "default",
  }
  assert.deepEqual(buildSideChatModelOverride(defaultPref), {
    providerConfigId: "codex-1",
    model: "gpt-5.2-codex",
  })

  // 切换推理档位禁止复用旧幂等键
  const pending = {
    clientRequestId: "scr_effort_1",
    prompt: "帮我分析一下",
    providerConfigId: "codex-1",
    model: "gpt-5.2-codex",
    reasoningEffort: "low",
  }
  assert.equal(
    shouldReuseSideChatPendingRequest(pending, {
      prompt: "帮我分析一下",
      providerConfigId: "codex-1",
      model: "gpt-5.2-codex",
      reasoningEffort: "low",
    }),
    true
  )
  assert.equal(
    shouldReuseSideChatPendingRequest(pending, {
      prompt: "帮我分析一下",
      providerConfigId: "codex-1",
      model: "gpt-5.2-codex",
      reasoningEffort: "high",
    }),
    false
  )

  // GET / POST 透传与省略
  const seen: Array<{ url: string; body?: string }> = []
  const deps = {
    pageId: "sc_test_page_id_1234567890",
    resolveUrl: (p: string) => `http://127.0.0.1:8787${p}`,
    fetchImpl: async (url: string, init: RequestInit) => {
      seen.push({ url, body: typeof init.body === "string" ? init.body : undefined })
      return new Response(JSON.stringify({ ok: true, availability: "available", thread: null }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    },
  }

  await fetchSideChatThread(
    { scopeType: "taskbot", scopeId: "bot-1", reasoningEffort: "medium" },
    undefined,
    deps
  )
  assert.match(seen[0].url, /reasoningEffort=medium/)

  await fetchSideChatThread(
    { scopeType: "taskbot", scopeId: "bot-1", reasoningEffort: "default" },
    undefined,
    deps
  )
  assert.doesNotMatch(seen[1].url, /reasoningEffort=/)

  await createSideChatTurn(
    {
      scopeType: "taskbot",
      scopeId: "bot-1",
      clientRequestId: "scr_e1",
      prompt: "hi",
      reasoningEffort: "high",
    },
    undefined,
    deps
  )
  assert.equal(JSON.parse(seen[2].body!).reasoningEffort, "high")

  await createSideChatTurn(
    {
      scopeType: "taskbot",
      scopeId: "bot-1",
      clientRequestId: "scr_e2",
      prompt: "hi",
      reasoningEffort: "   ",
    },
    undefined,
    deps
  )
  assert.equal("reasoningEffort" in JSON.parse(seen[3].body!), false)
})

test("P1 回归: 权威快照省略 effectiveReasoningEffort 时必须清空旧档位，加载更早历史则保留", () => {
  const prev = {
    ...createEmptySideChatEntry({ scopeType: "taskbot", scopeId: "bot-a", threadId: "primary" }),
    effectiveModel: "gpt-5.2-codex",
    effectiveReasoningEffort: "high",
    thread: makeThread({ usedTurns: 10 }),
  }

  // 加载更早历史分页：保留当前生效档位
  const paginated = mergeServerSnapshot(prev, makeThread({ usedTurns: 10 }), {
    prependHistory: true,
    effectiveReasoningEffort: undefined,
  })
  assert.equal(paginated.effectiveReasoningEffort, "high")

  // 权威快照刷新且服务端省略 effectiveReasoningEffort：必须清空为 undefined
  const cleared = mergeServerSnapshot(prev, makeThread({ usedTurns: 10 }), {
    availability: "available",
    effectiveModel: "gpt-5.2-codex",
    effectiveReasoningEffort: undefined,
  })
  assert.equal(cleared.effectiveReasoningEffort, undefined)
})

test("旁聊侧栏宽高拖拽钳制：主区保护、视口边界与异常值回退", () => {
  assert.equal(clampSideChatWidth(Number.NaN, 1440), 400)
  assert.equal(clampSideChatWidth(120, 1440), 320)
  assert.equal(clampSideChatWidth(900, 1440), 760)
  // 1280px 桌面保护 420px 主区
  assert.equal(clampSideChatWidth(950, 1280), 760)
  assert.equal(clampSideChatWidth(900, 1000), 760)
  assert.equal(clampSideChatWidth(900, 1280), 760)
  // 800px 平板浮层仅保留 24px 边距
  assert.equal(clampSideChatWidth(900, 800), 760)
  // 极窄 640px 仍受 minWidth=320 与 24px 边距约束
  assert.equal(clampSideChatWidth(900, 640), 616)

  assert.equal(clampSideChatSheetHeightVh(Number.NaN), 90)
  assert.equal(clampSideChatSheetHeightVh(15), 40)
  assert.equal(clampSideChatSheetHeightVh(120), 96)
  assert.equal(clampSideChatSheetHeightVh(72), 72)

  assert.equal(clampSideChatFloatHeightPx(null, 800), null)
  assert.equal(clampSideChatFloatHeightPx(120, 800), 360)
  assert.equal(clampSideChatFloatHeightPx(999, 800), 776)
})

test("v2.0 思考流四阶段状态机：reasoning_delta 实时累积、首字切 answering、中止/错误绝不丢弃思考", () => {
  let thread = makeThread({ activeTurnId: "t-r1", lastEventId: 0, turns: [] })
  thread = applySideChatEvent(thread, {
    id: 1,
    type: "side_chat.started",
    sideChatId: "sc-1",
    turnId: "t-r1",
    revision: 2,
    executionMode: "stateless_snapshot",
    contextSynced: true,
    startedAt: "2027-01-01T07:00:00.000Z",
  })
  assert.equal(thread.turns[0].status, "running")
  assert.equal(thread.turns[0].phase, undefined)

  thread = applySideChatEvent(thread, {
    id: 2,
    type: "side_chat.reasoning_delta",
    sideChatId: "sc-1",
    turnId: "t-r1",
    revision: 2,
    delta: "先检查路径",
    durationMs: 4000,
  })
  assert.equal(thread.turns[0].phase, "thinking")
  assert.equal(thread.turns[0].reasoningText, "先检查路径")
  assert.equal(thread.turns[0].reasoningDurationMs, 4000)

  thread = applySideChatEvent(thread, {
    id: 3,
    type: "side_chat.reasoning_delta",
    sideChatId: "sc-1",
    turnId: "t-r1",
    revision: 2,
    delta: "与索引预算。",
    durationMs: 8500,
  })
  assert.equal(thread.turns[0].reasoningText, "先检查路径与索引预算。")

  // 首个正文 delta 到达 → 自动切 answering，保留思考文本与耗时
  thread = applySideChatEvent(thread, {
    id: 4,
    type: "side_chat.delta",
    sideChatId: "sc-1",
    turnId: "t-r1",
    revision: 2,
    delta: "结论是",
  })
  assert.equal(thread.turns[0].phase, "answering")
  assert.equal(thread.turns[0].reasoningText, "先检查路径与索引预算。")
  assert.equal(thread.turns[0].reasoningDurationMs, 8500)

  // 中止保留思考内容与半截正文
  const aborted = applySideChatEvent(thread, {
    id: 5,
    type: "side_chat.aborted",
    sideChatId: "sc-1",
    turnId: "t-r1",
    revision: 3,
    partialText: "结论是…",
  })
  assert.equal(aborted.turns[0].status, "aborted")
  assert.equal(aborted.turns[0].text, "结论是…")
  assert.equal(aborted.turns[0].reasoningText, "先检查路径与索引预算。")

  // 超时/断流错误同样保留思考内容与半截正文
  const errored = applySideChatEvent(thread, {
    id: 5,
    type: "side_chat.error",
    sideChatId: "sc-1",
    turnId: "t-r1",
    revision: 3,
    errorCode: "side_chat_timeout",
    userMessage: "超时",
    retryable: true,
    partialText: "结论是半截",
  })
  assert.equal(errored.turns[0].status, "error")
  assert.equal(errored.turns[0].text, "结论是半截")
  assert.equal(errored.turns[0].reasoningText, "先检查路径与索引预算。")
})

test("v2.0 持久化多会话：项目分段、旧项目只读回看、后台生成微点与懒新建保护", () => {
  const threads = [
    {
      sideChatId: "sc-old",
      title: "旧项目排查",
      turnCount: 4,
      updatedAt: "2027-01-01T06:00:00.000Z",
      boundProjectId: "proj-old",
      boundProjectName: "legacy-app",
    },
    {
      sideChatId: "sc-cur-1",
      title: "当前项目讨论",
      turnCount: 6,
      updatedAt: "2027-01-01T07:00:00.000Z",
      boundProjectId: "proj-cur",
      boundProjectName: "rcodex",
    },
    {
      sideChatId: "sc-cur-2",
      title: "后台生成中",
      turnCount: 2,
      updatedAt: "2027-01-01T06:30:00.000Z",
      boundProjectId: "proj-cur",
      isGenerating: true,
    },
  ]

  const grouped = groupSideChatThreadsByProject(threads, "taskbot", "proj-cur")
  assert.deepEqual(
    grouped.currentProject.map((t) => t.sideChatId),
    ["sc-cur-1", "sc-cur-2"]
  )
  assert.deepEqual(
    grouped.otherProjects.map((t) => t.sideChatId),
    ["sc-old"]
  )

  const base = {
    ...createEmptySideChatEntry({ scopeType: "taskbot", scopeId: "bot-1" }),
    boundProjectId: "proj-cur",
    threads,
  }
  assert.equal(hasBackgroundGeneratingThread(base), true)

  // 打开旧项目历史线程时，不得误触发清空，并准确识别为旧项目只读回看态
  const oldView = mergeServerSnapshot(
    base,
    makeThread({
      sideChatId: "sc-old",
      boundProjectId: "proj-old",
      boundProjectName: "legacy-app",
      turns: [{ turnId: "t1", prompt: "old", status: "completed", text: "ans", createdAt: "2027-01-01T06:00:00.000Z" }],
    }),
    {
      boundProjectId: "proj-cur",
      boundProjectName: "rcodex",
      threads,
    }
  )
  assert.equal(oldView.boundProjectId, "proj-cur")
  assert.equal(oldView.thread?.sideChatId, "sc-old")
  assert.equal(isOldProjectThread(oldView), true)

  // 新建空白懒落盘态静默刷新后仍保持空白态，且切新建标志禁用复用旧幂等键
  const draftNew = mergeServerSnapshot(
    { ...oldView, isDraftNewThread: true, thread: null },
    makeThread({ sideChatId: "sc-cur-1", boundProjectId: "proj-cur" }),
    { boundProjectId: "proj-cur", threads, preserveDraftNewThread: true }
  )
  assert.equal(draftNew.isDraftNewThread, true)
  assert.equal(draftNew.thread, null)
  assert.equal(
    shouldReuseSideChatPendingRequest(
      { clientRequestId: "scr_1", prompt: "hi", createNew: false },
      { prompt: "hi", createNew: true }
    ),
    false
  )

  // 相对时间与摘要置顶排序
  assert.equal(formatSideChatRelativeTime("2027-01-01T07:00:00.000Z", Date.parse("2027-01-01T07:05:00.000Z")), "5 分钟前")
  const upserted = upsertThreadSummary(threads, {
    sideChatId: "sc-new",
    title: "新会话",
    turnCount: 1,
    updatedAt: "2027-01-01T07:10:00.000Z",
    boundProjectId: "proj-cur",
  })
  assert.equal(upserted[0].sideChatId, "sc-new")
})

test("v2.0 API 契约：支持 sideChatId / createNew、DELETE 无需 If-Match 且不再强制 X-Side-Chat-Page-Id", async () => {
  const calls: Array<{ url: string; method: string; headers: Headers; body?: string }> = []
  const deps = {
    resolveUrl: (p: string) => `http://127.0.0.1:8787${p}`,
    fetchImpl: async (url: string, init: RequestInit) => {
      calls.push({
        url,
        method: init.method ?? "GET",
        headers: new Headers(init.headers),
        body: typeof init.body === "string" ? init.body : undefined,
      })
      return new Response(JSON.stringify({ ok: true, availability: "available", thread: null, deleted: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    },
  }

  await fetchSideChatThread(
    { scopeType: "botgroup", scopeId: "grp-1", targetBotId: "bot-1", sideChatId: "sc-42" },
    undefined,
    deps
  )
  assert.match(calls[0].url, /sideChatId=sc-42/)
  assert.equal(calls[0].headers.has(SIDE_CHAT_PAGE_ID_HEADER), false)

  await createSideChatTurn(
    {
      scopeType: "botgroup",
      scopeId: "grp-1",
      targetBotId: "bot-1",
      sideChatId: "sc-old-should-strip",
      createNew: true,
      expectedRevision: 5,
      clientRequestId: "scr_new_1",
      prompt: "新开一段",
    },
    undefined,
    deps
  )
  const body = JSON.parse(calls[1].body!)
  assert.equal(body.createNew, true)
  assert.equal("sideChatId" in body, false)
  assert.equal("expectedRevision" in body, false)

  await deleteSideChatThread("sc-42", undefined, deps)
  assert.equal(calls[2].method, "DELETE")
  assert.equal(calls[2].headers.has("If-Match"), false)
})

test("冷线程 DELETE 携带完整作用域并编码特殊字符", async () => {
  for (const scope of [
    { scopeType: "botgroup", scopeId: "g&1", targetBotId: "bot+1" },
    { scopeType: "taskbot", scopeId: "bot-1", threadId: "t/1" },
  ] as const) {
    await deleteSideChatThread("sc-42", { scope }, {
      resolveUrl: (path) => `https://example.test${path}`,
      fetchImpl: async (url, init) => {
        assert.equal(init.method, "DELETE")
        assert.deepEqual(Object.fromEntries(new URL(url).searchParams), scope)
        return Response.json({ ok: true, deleted: true })
      },
    })
  }
})

test("仅返回 generating 的历史项同时点亮列表和后台生成指示", () => {
  const entry = createEmptySideChatEntry({ scopeType: "taskbot", scopeId: "bot-1" })
  const item = { sideChatId: "sc-2", title: "历史", turnCount: 1, updatedAt: "", generating: true }
  assert.equal(hasBackgroundGeneratingThread({ ...entry, threads: [item] }), true)
  assert.equal(isSideChatSummaryGenerating(item), true)
})
