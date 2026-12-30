export interface DesktopLowPowerPayload {
  active: boolean
  reason?: string
}

type DesktopPowerListener = (payload: DesktopLowPowerPayload) => void

interface DesktopShellPowerBridge {
  onLowPowerMode?: (listener: DesktopPowerListener) => () => void
}

const listeners = new Set<DesktopPowerListener>()
let currentLowPowerActive = false
let ipcBridgeRefCount = 0
let ipcBridgeCleanup: (() => void) | null = null

export function subscribeDesktopLowPower(listener: DesktopPowerListener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getDesktopLowPowerSnapshot(): boolean {
  return currentLowPowerActive
}

export function dispatchDesktopLowPower(payload: DesktopLowPowerPayload): void {
  currentLowPowerActive = Boolean(payload?.active)
  for (const listener of listeners) {
    try {
      listener(payload)
    } catch {
      // 避免单个监听异常阻断其余降载动作
    }
  }
}

/**
 * 以引用计数单例方式订阅桌面端 `desktop:low-power-mode` IPC，
 * 避免多个模块重复绑定 Electron preload 监听；纯浏览器环境自动退化为空操作。
 */
export function ensureDesktopLowPowerIpc(): () => void {
  if (typeof window === "undefined") {
    return () => {}
  }
  const bridge = (window as Window & { rcodexDesktopShell?: DesktopShellPowerBridge })
    .rcodexDesktopShell
  if (typeof bridge?.onLowPowerMode !== "function") {
    return () => {}
  }
  ipcBridgeRefCount += 1
  if (!ipcBridgeCleanup) {
    const unsubscribeIpc = bridge.onLowPowerMode((payload) => {
      dispatchDesktopLowPower({
        active: Boolean(payload?.active),
        reason: typeof payload?.reason === "string" ? payload.reason : undefined,
      })
    })
    ipcBridgeCleanup = () => {
      unsubscribeIpc?.()
      ipcBridgeCleanup = null
      currentLowPowerActive = false
    }
  }
  let released = false
  return () => {
    if (released) return
    released = true
    ipcBridgeRefCount = Math.max(0, ipcBridgeRefCount - 1)
    if (ipcBridgeRefCount === 0 && ipcBridgeCleanup) {
      ipcBridgeCleanup()
    }
  }
}

/**
 * 接入桌面壳后台低功耗 IPC：仅触发清理与降载通知，不影响当前激活会话显示。
 */
export function installDesktopPowerBridge(options?: {
  onClearCaches?: () => void
}): () => void {
  const unsubscribeLocal = subscribeDesktopLowPower((payload) => {
    if (!payload?.active) return
    options?.onClearCaches?.()
  })
  const releaseIpc = ensureDesktopLowPowerIpc()
  return () => {
    releaseIpc()
    unsubscribeLocal()
  }
}
