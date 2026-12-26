import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { GlobalRegistrator } from "@happy-dom/global-registrator"
import react from "@vitejs/plugin-react"
import { act, createElement } from "react"
import { createServer } from "vite"
import type { BotGroupPauseState } from "../src/lib/gateway-api.ts"

const readSrc = (rel: string) =>
  readFileSync(new URL(`../src/${rel}`, import.meta.url), "utf8")

const basePause: BotGroupPauseState = {
  id: "pause_128_hop_limit",
  reason: "hop_limit",
  summary: "本轮自动协作已达步数上限",
  taskRootSeq: 120,
  canContinue: true,
  pausedAt: "2026-12-26T04:10:00.000Z",
}

test("PATROL-41：停摆状态卡三级互斥、文案人话、交互渲染与集成契约", async (context) => {
  const server = await createServer({
    root: fileURLToPath(new URL("../", import.meta.url)),
    configFile: false,
    cacheDir: fileURLToPath(
      new URL("../../../.local/console-botgroup-pause-test", import.meta.url)
    ),
    plugins: [react()],
    resolve: {
      alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) },
    },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  GlobalRegistrator.register()
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true)
  const [
    { createRoot },
    {
      BotGroupPauseStatusBar,
      resolveBotGroupPauseCopy,
      resolveVisibleBotGroupPauseState,
    },
  ] = await Promise.all([
    import("react-dom/client"),
    server.ssrLoadModule("/src/components/botgroup-pause-status-bar.tsx"),
  ])
  const container = document.body.appendChild(document.createElement("div"))
  const root = createRoot(container)
  context.after(async () => {
    await act(async () => root.unmount())
    Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT")
    try {
      await GlobalRegistrator.unregister()
    } finally {
      await server.close()
    }
  })

  await context.test("三级互斥判定严格遵守 运行中 > 待拍板 > 停摆卡，并支持按 pauseId 局部收起", () => {
    assert.equal(
      resolveVisibleBotGroupPauseState({
        pauseState: basePause,
        liveActivityCount: 1,
        pendingAskCount: 0,
      }),
      null
    )
    assert.equal(
      resolveVisibleBotGroupPauseState({
        pauseState: basePause,
        liveActivityCount: 0,
        pendingAskCount: 1,
      }),
      null
    )
    assert.equal(
      resolveVisibleBotGroupPauseState({
        pauseState: basePause,
        liveActivityCount: 0,
        pendingAskCount: 0,
        dismissedPauseId: "pause_128_hop_limit",
      }),
      null
    )
    assert.equal(
      resolveVisibleBotGroupPauseState({
        pauseState: { ...basePause, id: "pause_140_pingpong_limit" },
        liveActivityCount: 0,
        pendingAskCount: 0,
        dismissedPauseId: "pause_128_hop_limit",
      })?.id,
      "pause_140_pingpong_limit"
    )
  })

  await context.test("5 类停摆场景人话文案、动作语义与零研发术语核验", () => {
    const cases: Array<{
      state: BotGroupPauseState
      tone: "warning" | "neutral"
      actionKind: "resume" | "mention"
      actionLabel: string
    }> = [
      { state: basePause, tone: "warning", actionKind: "resume", actionLabel: "继续推进" },
      {
        state: { ...basePause, reason: "pingpong_limit" },
        tone: "warning",
        actionKind: "resume",
        actionLabel: "继续推进",
      },
      {
        state: { ...basePause, reason: "awaiting_confirmation" },
        tone: "warning",
        actionKind: "resume",
        actionLabel: "确认并继续",
      },
      {
        state: { ...basePause, reason: "interrupted_recovery" },
        tone: "warning",
        actionKind: "resume",
        actionLabel: "继续推进",
      },
      {
        state: { ...basePause, reason: "all_passed", canContinue: false },
        tone: "neutral",
        actionKind: "mention",
        actionLabel: "@指定成员",
      },
      {
        state: { ...basePause, reason: "hop_limit", canContinue: false },
        tone: "neutral",
        actionKind: "mention",
        actionLabel: "@指定成员",
      },
    ]

    for (const c of cases) {
      const copy = resolveBotGroupPauseCopy(c.state)
      assert.equal(copy.tone, c.tone)
      assert.equal(copy.actionKind, c.actionKind)
      assert.equal(copy.actionLabel, c.actionLabel)
      const combined = `${copy.title} ${copy.description} ${copy.actionLabel}`
      for (const forbidden of [/maxHops/i, /PINGPONG_LIMIT/, /waveKey/i, /ledger/i, /\[PASS\]/]) {
        assert.equal(forbidden.test(combined), false, `严禁出现研发黑话: ${forbidden}`)
      }
    }
  })

  await context.test("组件渲染、防连点加载态、原位错误重试、all_passed 拉起 @ 与零毛玻璃核验", async () => {
    let resumeCount = 0
    let mentionCount = 0
    const dismissed: string[] = []

    await act(async () =>
      root.render(
        createElement(BotGroupPauseStatusBar, {
          pauseState: basePause,
          submitting: false,
          onResume: () => { resumeCount += 1 },
          onMentionMember: () => { mentionCount += 1 },
          onDismiss: (id: string) => dismissed.push(id),
        })
      )
    )
    const rootEl = container.querySelector('[data-testid="botgroup-pause-status-bar"]')!
    assert.equal(rootEl.getAttribute("role"), "status")
    assert.ok(rootEl.textContent?.includes("本轮自动协作已达步数上限，暂已停驻"))
    assert.ok(rootEl.textContent?.includes("继续推进"))
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="botgroup-pause-primary-action"]')!.click()
      container.querySelector<HTMLButtonElement>('[data-testid="botgroup-pause-dismiss"]')!.click()
    })
    assert.equal(resumeCount, 1)
    assert.deepEqual(dismissed, ["pause_128_hop_limit"])

    await act(async () =>
      root.render(
        createElement(BotGroupPauseStatusBar, {
          pauseState: basePause,
          submitting: true,
          onResume: () => { resumeCount += 1 },
          onMentionMember: () => {},
          onDismiss: () => {},
        })
      )
    )
    const primaryBtn = container.querySelector<HTMLButtonElement>(
      '[data-testid="botgroup-pause-primary-action"]'
    )!
    assert.equal(primaryBtn.disabled, true)
    assert.ok(primaryBtn.textContent?.includes("正在恢复…"))

    await act(async () =>
      root.render(
        createElement(BotGroupPauseStatusBar, {
          pauseState: basePause,
          submitting: false,
          errorMessage: "恢复失败，请检查网络后重试",
          onResume: () => { resumeCount += 1 },
          onMentionMember: () => {},
          onDismiss: () => {},
        })
      )
    )
    const alertEl = container.querySelector('[data-testid="botgroup-pause-error"]')!
    assert.equal(alertEl.getAttribute("role"), "alert")
    assert.ok(alertEl.textContent?.includes("恢复失败，请检查网络后重试"))
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="botgroup-pause-retry"]')!.click()
    })
    assert.equal(resumeCount, 2)

    await act(async () =>
      root.render(
        createElement(BotGroupPauseStatusBar, {
          pauseState: { ...basePause, reason: "all_passed", canContinue: false },
          submitting: false,
          onResume: () => {},
          onMentionMember: () => { mentionCount += 1 },
          onDismiss: () => {},
        })
      )
    )
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="botgroup-pause-primary-action"]')!.click()
    })
    assert.equal(mentionCount, 1)

    const barSrc = readSrc("components/botgroup-pause-status-bar.tsx")
    const viewSrc = readSrc("views/botgroups-view.tsx")
    const apiSrc = readSrc("lib/gateway-api.ts")
    assert.equal(barSrc.includes("backdrop-blur"), false)
    assert.ok(apiSrc.includes("/resume"))
    assert.ok(viewSrc.includes('addEventListener("pause_updated"'))
    assert.ok(viewSrc.includes("botgroup_already_running"))
    assert.ok(viewSrc.includes("<BotGroupPauseStatusBar"))
    // 快照无条件按 stats.pauseState ?? null 同步（不再用 Object.hasOwn 漏清残留停摆态）
    assert.equal(viewSrc.includes('Object.hasOwn(resp.group.stats, "pauseState")'), false)
    assert.ok(viewSrc.includes("const nextPause = resp.group.stats.pauseState ?? null"))
    // 恢复防连点锁按 groupId 隔离，防跨群误解锁
    assert.ok(viewSrc.includes("resumingPauseGroupIdsRef.current.add(groupId)"))
    assert.ok(viewSrc.includes("resumingPauseGroupIdsRef.current.delete(groupId)"))
  })
})
