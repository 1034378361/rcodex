import assert from "node:assert/strict"
import test from "node:test"
import { GlobalRegistrator } from "@happy-dom/global-registrator"
import react from "@vitejs/plugin-react"
import { createServer } from "vite"
import { act, createElement } from "react"
import { fileURLToPath } from "node:url"

test("HoldConfirmButton 纯函数：充能进度边界与键盘触发判定", async () => {
  const server = await createServer({
    root: fileURLToPath(new URL("../", import.meta.url)),
    configFile: false,
    plugins: [react()],
    resolve: { alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) } },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  try {
    const {
      HOLD_CONFIRM_DEFAULT_MS,
      computeHoldProgress,
      shouldTriggerHoldKeyboard,
    } = await server.ssrLoadModule("/src/components/ui/motion/hold-confirm-button.tsx")

    assert.equal(HOLD_CONFIRM_DEFAULT_MS, 1200)
    assert.equal(computeHoldProgress(0, 1200), 0)
    assert.equal(computeHoldProgress(-50, 1200), 0)
    assert.equal(computeHoldProgress(600, 1200), 0.5)
    assert.equal(computeHoldProgress(1200, 1200), 1)
    assert.equal(computeHoldProgress(2400, 1200), 1)
    assert.equal(computeHoldProgress(10, 0), 1)

    assert.equal(shouldTriggerHoldKeyboard("Enter", false), true)
    assert.equal(shouldTriggerHoldKeyboard(" ", false), true)
    assert.equal(shouldTriggerHoldKeyboard("Enter", true), false)
    assert.equal(shouldTriggerHoldKeyboard(" ", true), false)
    assert.equal(shouldTriggerHoldKeyboard("Escape", false), false)
  } finally {
    await server.close()
  }
})

test("HoldConfirmButton 交互：未满额松手取消不触发，满额仅触发一次", async (ctx) => {
  const server = await createServer({
    root: fileURLToPath(new URL("../", import.meta.url)),
    configFile: false,
    plugins: [react()],
    resolve: { alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) } },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  GlobalRegistrator.register()
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true)
  const { createRoot } = await import("react-dom/client")
  const container = document.body.appendChild(document.createElement("div"))
  const root = createRoot(container)
  const origRaf = globalThis.requestAnimationFrame
  const origCancelRaf = globalThis.cancelAnimationFrame
  const origNow = performance.now.bind(performance)
  let fakeNow = 0
  let nextId = 1
  const queue = new Map<number, FrameRequestCallback>()
  globalThis.requestAnimationFrame = (cb) => {
    const id = nextId++
    queue.set(id, cb)
    return id
  }
  globalThis.cancelAnimationFrame = (id) => {
    queue.delete(id)
  }
  Object.defineProperty(performance, "now", {
    configurable: true,
    value: () => fakeNow,
  })
  const flushFrame = async (ms: number) => {
    fakeNow = ms
    const batch = Array.from(queue.entries())
    queue.clear()
    await act(async () => {
      for (const [, cb] of batch) cb(fakeNow)
    })
  }
  ctx.after(async () => {
    await act(() => root.unmount())
    globalThis.requestAnimationFrame = origRaf
    globalThis.cancelAnimationFrame = origCancelRaf
    Object.defineProperty(performance, "now", { configurable: true, value: origNow })
    await server.close()
    Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT")
    await GlobalRegistrator.unregister()
  })

  const { LazyMotion } = await import("motion/react")
  const { default: domLayout } = await server.ssrLoadModule("/src/lib/motion-features.ts")
  const { HoldConfirmButton } = await server.ssrLoadModule(
    "/src/components/ui/motion/hold-confirm-button.tsx"
  )

  let confirmedCount = 0
  await act(async () => {
    root.render(
      createElement(
        LazyMotion,
        { features: domLayout, strict: true },
        createElement(
          HoldConfirmButton,
          {
            holdDurationMs: 1200,
            onConfirm: () => {
              confirmedCount += 1
            },
          },
          "确认删除"
        )
      )
    )
  })
  const btn = container.querySelector<HTMLButtonElement>("button[data-slot='hold-confirm-button']")!
  assert.ok(btn)

  // 未满额松手：不触发 onConfirm
  await act(async () => {
    btn.dispatchEvent(new PointerEvent("pointerdown", { button: 0, bubbles: true }))
  })
  await flushFrame(500)
  await act(async () => {
    btn.dispatchEvent(new PointerEvent("pointerup", { button: 0, bubbles: true }))
  })
  assert.equal(confirmedCount, 0)

  // 键盘按住满 1200ms：触发一次并置 data-confirmed="true"
  await act(async () => {
    btn.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", repeat: false, bubbles: true }))
  })
  await flushFrame(1100)
  assert.equal(confirmedCount, 0)
  await flushFrame(1750)
  assert.equal(confirmedCount, 1)
  assert.equal(btn.getAttribute("data-confirmed"), "true")

  // 确认期内重复按住不二次触发
  await act(async () => {
    btn.dispatchEvent(new PointerEvent("pointerdown", { button: 0, bubbles: true }))
  })
  await flushFrame(3200)
  assert.equal(confirmedCount, 1)
})
