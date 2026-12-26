/**
 * Desktop / 纯 Web 办公原生能力探测与优雅降级桥接模块。
 * - 纯 Web 或旧版桌面壳下严禁伪造「已复制文件到微信」「已存到桌面」等不支持的系统级能力；
 * - 仅通过 window.rcodexDesktopShell 显式能力标志启用桌面增强 IPC。
 */

export interface DesktopOfficeCapabilities {
  isDesktopShell: boolean
  canOpenLocalApp: boolean
  canCopyFileToClipboard: boolean
  canSaveCopyToDesktop: boolean
  canWatchWpsEdit: boolean
  canRegisterGlobalVoiceHotkey: boolean
  canDetectHeadsetOutput: boolean
}

interface RawDesktopShellBridge {
  openRemoteOrLocalFile?: (...args: unknown[]) => Promise<unknown>
  copyFileToClipboard?: (payload: { fileName: string; url: string }) => Promise<{ ok: boolean }>
  saveCopyToDesktop?: (payload: { fileName: string; url: string }) => Promise<{ ok: boolean; savedName?: string }>
  watchLocalOfficeEdit?: (payload: { artifactId: string; versionHash: string }) => Promise<{ ok: boolean }>
  officeCapabilities?: Partial<{
    copyFileToClipboard: boolean
    saveCopyToDesktop: boolean
    watchLocalOfficeEdit: boolean
    globalVoiceHotkey: boolean
    headsetOutputDetect: boolean
  }>
}

function getRawBridge(): RawDesktopShellBridge | null {
  if (typeof window === "undefined") return null
  const win = window as unknown as { rcodexDesktopShell?: RawDesktopShellBridge }
  return win.rcodexDesktopShell ?? null
}

export function detectDesktopOfficeCapabilities(
  bridge: RawDesktopShellBridge | null = getRawBridge()
): DesktopOfficeCapabilities {
  if (!bridge) {
    return {
      isDesktopShell: false,
      canOpenLocalApp: false,
      canCopyFileToClipboard: false,
      canSaveCopyToDesktop: false,
      canWatchWpsEdit: false,
      canRegisterGlobalVoiceHotkey: false,
      canDetectHeadsetOutput: false,
    }
  }
  const caps = bridge.officeCapabilities ?? {}
  return {
    isDesktopShell: true,
    canOpenLocalApp: typeof bridge.openRemoteOrLocalFile === "function",
    canCopyFileToClipboard:
      Boolean(caps.copyFileToClipboard) && typeof bridge.copyFileToClipboard === "function",
    canSaveCopyToDesktop:
      Boolean(caps.saveCopyToDesktop) && typeof bridge.saveCopyToDesktop === "function",
    canWatchWpsEdit:
      Boolean(caps.watchLocalOfficeEdit) && typeof bridge.watchLocalOfficeEdit === "function",
    canRegisterGlobalVoiceHotkey: Boolean(caps.globalVoiceHotkey),
    canDetectHeadsetOutput: Boolean(caps.headsetOutputDetect),
  }
}

export interface OfficeActionPresentation {
  wechatPrimaryLabel: string
  saveLabel: string
  wpsEditLabel: string
}

/** 按真实运行环境输出诚实、小白可懂的按钮文案 */
export function resolveOfficeActionPresentation(
  caps: DesktopOfficeCapabilities
): OfficeActionPresentation {
  return {
    wechatPrimaryLabel: caps.canCopyFileToClipboard ? "复制发微信" : "保存到电脑",
    saveLabel: caps.canSaveCopyToDesktop ? "存到桌面" : "下载原件",
    wpsEditLabel: caps.canWatchWpsEdit ? "用 WPS 精修" : "下载修改后拖回更新",
  }
}

export async function runCopyFileOrDownloadFallback(input: {
  fileName: string
  url: string
}): Promise<{ ok: boolean; mode: "clipboard" | "download"; message: string }> {
  const bridge = getRawBridge()
  const caps = detectDesktopOfficeCapabilities(bridge)
  if (caps.canCopyFileToClipboard && bridge?.copyFileToClipboard) {
    const res = await bridge.copyFileToClipboard(input)
    if (res?.ok) {
      return {
        ok: true,
        mode: "clipboard",
        message: "已复制，切到微信 Ctrl+V 即可发送",
      }
    }
  }
  if (typeof document !== "undefined") {
    const a = document.createElement("a")
    a.href = input.url
    a.download = input.fileName
    a.click()
  }
  return {
    ok: true,
    mode: "download",
    message: `已开始保存到电脑：${input.fileName}`,
  }
}
