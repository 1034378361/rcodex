import * as React from "react"
import {
  ensureDesktopLowPowerIpc,
  getDesktopLowPowerSnapshot,
  subscribeDesktopLowPower,
} from "./desktop-power-bridge.ts"

/** 用户前台连续无交互闲置超过 5 分钟后，仅暂停纯待机装饰类无限动画 */
export const WINDOW_IDLE_TIMEOUT_MS = 5 * 60 * 1000

const IDLE_ACTIVITY_EVENTS = ["pointerdown", "keydown", "wheel"] as const
const ACTIVITY_TIMESTAMP_THROTTLE_MS = 1000

/**
 * 判定窗口是否进入全局后台/低功耗暂停态（`data-window-inactive="1"`）：
 * 仅在页面不可见（`hidden`）或 Desktop 派发低功耗态时返回 true；
 * 失焦仍可见或前台闲置 5 分钟不会冻结活跃态与运行中动效。
 */
export function isWindowActivityPaused(input: {
  hidden: boolean
  focused: boolean
  lowPowerMode?: boolean
  idle?: boolean
}): boolean {
  return Boolean(input.hidden || input.lowPowerMode)
}

/** 判定前台可见但连续无交互满 5 分钟时是否应启用 `data-window-idle="1"`（仅停纯待机装饰）。 */
export function isWindowIdleDecorationPaused(input: {
  hidden: boolean
  lowPowerMode?: boolean
  idle?: boolean
}): boolean {
  return Boolean(!input.hidden && !input.lowPowerMode && input.idle)
}

export function syncWindowInactiveAttribute(
  root: HTMLElement | null | undefined,
  inactive: boolean
): void {
  if (!root) return
  if (inactive) {
    root.dataset.windowInactive = "1"
  } else {
    delete root.dataset.windowInactive
  }
}

export function syncWindowIdleAttribute(
  root: HTMLElement | null | undefined,
  idle: boolean
): void {
  if (!root) return
  if (idle) {
    root.dataset.windowIdle = "1"
  } else {
    delete root.dataset.windowIdle
  }
}

function computeDocumentHidden(): boolean {
  if (typeof document === "undefined") return false
  return document.visibilityState === "hidden"
}

let lowPowerModeActive = false
let idleTimedOut = false
let lastInteractionAtMs = 0
let idleTimerId: ReturnType<typeof setTimeout> | null = null

function computeWindowActive(): boolean {
  return !isWindowActivityPaused({
    hidden: computeDocumentHidden(),
    focused: true,
    lowPowerMode: lowPowerModeActive,
    idle: idleTimedOut,
  })
}

function computeWindowIdle(): boolean {
  return isWindowIdleDecorationPaused({
    hidden: computeDocumentHidden(),
    lowPowerMode: lowPowerModeActive,
    idle: idleTimedOut,
  })
}

let currentWindowActive = computeWindowActive()
let currentWindowIdle = computeWindowIdle()
const windowActiveListeners = new Set<() => void>()
let trackerInstallCount = 0
let cleanupDomListeners: (() => void) | null = null

function syncWindowActivityState(nextActive: boolean, nextIdle: boolean): void {
  if (typeof document !== "undefined") {
    syncWindowInactiveAttribute(document.documentElement, !nextActive)
    syncWindowIdleAttribute(document.documentElement, nextIdle)
  }
  currentWindowIdle = nextIdle
  if (currentWindowActive === nextActive) return
  currentWindowActive = nextActive
  for (const listener of windowActiveListeners) {
    listener()
  }
}

function clearIdleTimer(): void {
  if (idleTimerId !== null) {
    clearTimeout(idleTimerId)
    idleTimerId = null
  }
}

function scheduleIdleTimer(delayMs: number = WINDOW_IDLE_TIMEOUT_MS): void {
  clearIdleTimer()
  if (computeDocumentHidden() || lowPowerModeActive) return
  idleTimerId = setTimeout(() => {
    idleTimerId = null
    if (computeDocumentHidden() || lowPowerModeActive) return
    const elapsed = Date.now() - lastInteractionAtMs
    if (elapsed < WINDOW_IDLE_TIMEOUT_MS) {
      // 单次重排：交互热路径只更新时间戳，到期时再补齐剩余等待时长
      scheduleIdleTimer(WINDOW_IDLE_TIMEOUT_MS - elapsed)
      return
    }
    idleTimedOut = true
    syncWindowActivityState(computeWindowActive(), computeWindowIdle())
  }, Math.max(0, delayMs))
}

/**
 * 在根节点挂载 visibilitychange、Desktop lowPowerMode IPC 及 5 分钟无交互闲置分级追踪：
 * - 真正后台不可见（`hidden`）或 Desktop 低功耗（`lowPowerMode.active === true`）
 *   标记 `data-window-inactive="1"` 暂停全部装饰与状态无限动画；
 * - 前台可见但连续 5 分钟无交互仅标记 `data-window-idle="1"`，暂停纯待机装饰，
 *   保持 `useWindowActive() === true` 及所有运行中/流式/状态指示动效流畅运行；
 * - 窗口失焦但仍活跃可见且未闲置时双属性均不挂载。
 */
export function installWindowActivityTracker(): () => void {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return () => {}
  }
  trackerInstallCount += 1
  if (!cleanupDomListeners) {
    const releaseLowPowerIpc = ensureDesktopLowPowerIpc()
    lowPowerModeActive = getDesktopLowPowerSnapshot()
    idleTimedOut = false
    lastInteractionAtMs = Date.now()

    const syncPausedState = () => {
      syncWindowActivityState(computeWindowActive(), computeWindowIdle())
    }

    const handleVisibilityChange = () => {
      const hidden = computeDocumentHidden()
      if (hidden) {
        clearIdleTimer()
      } else {
        lastInteractionAtMs = Date.now()
        idleTimedOut = false
        if (!lowPowerModeActive) {
          scheduleIdleTimer(WINDOW_IDLE_TIMEOUT_MS)
        }
      }
      syncPausedState()
    }

    const handleUserActivity = () => {
      const now = Date.now()
      if (!idleTimedOut && now - lastInteractionAtMs < ACTIVITY_TIMESTAMP_THROTTLE_MS) {
        return
      }
      lastInteractionAtMs = now
      if (idleTimedOut) {
        idleTimedOut = false
        if (!computeDocumentHidden() && !lowPowerModeActive) {
          scheduleIdleTimer(WINDOW_IDLE_TIMEOUT_MS)
        }
        syncPausedState()
      }
    }

    const unsubscribeLowPower = subscribeDesktopLowPower((payload) => {
      const nextLowPower = Boolean(payload?.active)
      if (lowPowerModeActive === nextLowPower) return
      lowPowerModeActive = nextLowPower
      if (nextLowPower) {
        clearIdleTimer()
      } else {
        lastInteractionAtMs = Date.now()
        idleTimedOut = false
        if (!computeDocumentHidden()) {
          scheduleIdleTimer(WINDOW_IDLE_TIMEOUT_MS)
        }
      }
      syncPausedState()
    })

    syncPausedState()
    if (!computeDocumentHidden() && !lowPowerModeActive) {
      scheduleIdleTimer(WINDOW_IDLE_TIMEOUT_MS)
    }

    document.addEventListener("visibilitychange", handleVisibilityChange)
    for (const eventName of IDLE_ACTIVITY_EVENTS) {
      window.addEventListener(eventName, handleUserActivity, { passive: true })
    }

    cleanupDomListeners = () => {
      clearIdleTimer()
      document.removeEventListener("visibilitychange", handleVisibilityChange)
      for (const eventName of IDLE_ACTIVITY_EVENTS) {
        window.removeEventListener(eventName, handleUserActivity)
      }
      unsubscribeLowPower()
      releaseLowPowerIpc()
      lowPowerModeActive = false
      idleTimedOut = false
      lastInteractionAtMs = 0
      currentWindowIdle = false
      cleanupDomListeners = null
    }
  }
  let released = false
  return () => {
    if (released) return
    released = true
    trackerInstallCount = Math.max(0, trackerInstallCount - 1)
    if (trackerInstallCount === 0 && cleanupDomListeners) {
      cleanupDomListeners()
    }
  }
}

export function subscribeWindowActive(listener: () => void): () => void {
  const stopTracker = installWindowActivityTracker()
  windowActiveListeners.add(listener)
  return () => {
    windowActiveListeners.delete(listener)
    stopTracker()
  }
}

export function getWindowActiveSnapshot(): boolean {
  return currentWindowActive
}

export function getWindowIdleSnapshot(): boolean {
  return currentWindowIdle
}

export function useWindowActive(): boolean {
  return React.useSyncExternalStore(
    subscribeWindowActive,
    getWindowActiveSnapshot,
    () => true
  )
}
