/**
 * 办公模式布局偏好与三栏互斥折叠纯逻辑（兼容 PATROL-81 与 PRD-34 单左侧栏架构）。
 * - 右侧预览默认收起（false），支持 localStorage 脏值容错记忆手动偏好；
 * - 1024~1279px 笔记本视口展开预览时自动临时收折唯一左栏至 60px 图标轨，收起自动复原；
 * - 保留既有宽屏互斥折叠辅助函数供回归测试与兼容调用。
 */

export const OFFICE_PREVIEW_PREF_KEY = "rcodex.office.previewExpandedPref"
export const OFFICE_LEFT_RAIL_PREF_KEY = "rcodex.office.leftRailExpandedPref"
export const OFFICE_LEFT_RAIL_WIDTH = 228
export const OFFICE_SIDEBAR_EXPANDED_WIDTH = 248
export const OFFICE_SIDEBAR_COLLAPSED_WIDTH = 60
export const OFFICE_MIN_MAIN_WIDTH = 480
export const OFFICE_LEFT_RAIL_MIN_VIEWPORT = 1280
export const OFFICE_LAPTOP_MIN_VIEWPORT = 1024

export type OfficePreviewPreference = "expanded" | "collapsed" | null

export function readOfficePreviewPreference(): OfficePreviewPreference {
  try {
    const raw = window.localStorage.getItem(OFFICE_PREVIEW_PREF_KEY)
    if (raw === "expanded" || raw === "collapsed") return raw
    return null
  } catch {
    return null
  }
}

export function writeOfficePreviewPreference(pref: "expanded" | "collapsed"): void {
  try {
    window.localStorage.setItem(OFFICE_PREVIEW_PREF_KEY, pref)
  } catch {
    // 隐私模式或存储受限时静默忽略
  }
}

export function readOfficeLeftRailPreference(): boolean {
  try {
    const raw = window.localStorage.getItem(OFFICE_LEFT_RAIL_PREF_KEY)
    if (raw === "0" || raw === "false") return false
    if (raw === "1" || raw === "true") return true
    return true
  } catch {
    return true
  }
}

export function writeOfficeLeftRailPreference(expanded: boolean): void {
  try {
    window.localStorage.setItem(OFFICE_LEFT_RAIL_PREF_KEY, expanded ? "1" : "0")
  } catch {
    // 隐私模式或存储受限时静默忽略
  }
}

/**
 * 判定收到新产出文件时是否自动展开右侧预览：
 * - 用户当前会话未手动收起且存在新产出 -> 自动展开；
 * - 用户已手动收起 -> 不强行复弹（仅亮顶栏提示）。
 */
export function shouldAutoExpandOfficePreview(opts: {
  freshDeliverableCount: number
  manuallyCollapsed: boolean
}): boolean {
  return opts.freshDeliverableCount > 0 && !opts.manuallyCollapsed
}

/**
 * PRD-34 单左侧栏实际折叠态解析：
 * - 用户主动收折 -> 始终为 true；
 * - 1024~1279px 笔记本视口且右侧预览展开 -> 自动临时收折至 60px 图标轨；
 * - 收起预览或 >= 1280px 宽屏 -> 恢复为用户偏好态。
 */
export function resolveOfficeSidebarCollapsed(opts: {
  viewportWidth: number
  userCollapsed: boolean
  previewVisible: boolean
}): boolean {
  if (opts.userCollapsed) return true
  if (
    opts.previewVisible &&
    opts.viewportWidth >= OFFICE_LAPTOP_MIN_VIEWPORT &&
    opts.viewportWidth < OFFICE_LEFT_RAIL_MIN_VIEWPORT
  ) {
    return true
  }
  return false
}

/**
 * 宽屏左侧精简切对话栏可见性判定（防三栏挤压，保留 PATROL-81 兼容）。
 */
export function resolveOfficeLeftRailVisible(opts: {
  viewportWidth: number
  containerWidth: number
  leftRailPreferred: boolean
  previewVisible: boolean
  chatSplitRatioPercent: number
}): boolean {
  if (!opts.leftRailPreferred) return false
  if (opts.viewportWidth < OFFICE_LEFT_RAIL_MIN_VIEWPORT) return false
  if (!opts.previewVisible) return true
  const baseWidth = opts.containerWidth > 0 ? opts.containerWidth : opts.viewportWidth
  const remainingForChatAndPreview = baseWidth - OFFICE_LEFT_RAIL_WIDTH
  const ratio = Math.min(70, Math.max(28, opts.chatSplitRatioPercent)) / 100
  const estimatedMainWidth = remainingForChatAndPreview * ratio
  return estimatedMainWidth >= OFFICE_MIN_MAIN_WIDTH
}
