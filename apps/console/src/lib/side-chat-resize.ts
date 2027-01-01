/**
 * 旁聊侧栏宽高拖拽纯计算与持久化工具（零 React 依赖，可单测）。
 * 复用全站 `clampRightSideDrawerWidth` 保证主对话区最小保护宽度。
 */

import {
  DEFAULT_MIN_MAIN_WIDTH,
  clampRightSideDrawerWidth,
} from "./drawer-resize-state.ts"

export const SIDE_CHAT_WIDTH_STORAGE_KEY = "rcodex.sideChat.drawerWidth.v1"
export const SIDE_CHAT_SHEET_HEIGHT_KEY = "rcodex.sideChat.sheetHeightVh.v1"
export const SIDE_CHAT_FLOAT_HEIGHT_KEY = "rcodex.sideChat.floatHeightPx.v1"

export const DEFAULT_SIDE_CHAT_WIDTH = 400
export const MIN_SIDE_CHAT_WIDTH = 320
export const MAX_SIDE_CHAT_WIDTH = 760

export const DEFAULT_SIDE_CHAT_SHEET_VH = 90
export const MIN_SIDE_CHAT_SHEET_VH = 40
export const MAX_SIDE_CHAT_SHEET_VH = 96

export const MIN_SIDE_CHAT_FLOAT_HEIGHT = 360
export const SIDE_CHAT_FLOAT_MARGIN_PX = 24
export const SIDE_CHAT_XL_BREAKPOINT = 1280

export function resolveSideChatMinMainWidth(viewportWidth?: number): number {
  if (typeof viewportWidth === "number" && viewportWidth >= SIDE_CHAT_XL_BREAKPOINT) {
    return DEFAULT_MIN_MAIN_WIDTH
  }
  return SIDE_CHAT_FLOAT_MARGIN_PX
}

export function clampSideChatWidth(
  candidate: number,
  viewportWidth?: number
): number {
  return clampRightSideDrawerWidth(candidate, {
    defaultWidth: DEFAULT_SIDE_CHAT_WIDTH,
    minWidth: MIN_SIDE_CHAT_WIDTH,
    maxWidth: MAX_SIDE_CHAT_WIDTH,
    viewportWidth,
    minMainWidth: resolveSideChatMinMainWidth(viewportWidth),
  })
}

export function clampSideChatSheetHeightVh(candidate: number): number {
  if (!Number.isFinite(candidate)) return DEFAULT_SIDE_CHAT_SHEET_VH
  return Math.round(
    Math.min(MAX_SIDE_CHAT_SHEET_VH, Math.max(MIN_SIDE_CHAT_SHEET_VH, candidate))
  )
}

export function clampSideChatFloatHeightPx(
  candidate: number | null,
  viewportHeight?: number
): number | null {
  if (candidate === null || !Number.isFinite(candidate) || candidate <= 0) {
    return null
  }
  const maxHeight =
    typeof viewportHeight === "number" &&
    Number.isFinite(viewportHeight) &&
    viewportHeight > 0
      ? Math.max(
          MIN_SIDE_CHAT_FLOAT_HEIGHT,
          viewportHeight - SIDE_CHAT_FLOAT_MARGIN_PX
        )
      : candidate
  return Math.round(
    Math.min(maxHeight, Math.max(MIN_SIDE_CHAT_FLOAT_HEIGHT, candidate))
  )
}

export function readStoredSideChatNumber(storageKey: string): number | null {
  try {
    if (typeof window === "undefined") return null
    const raw = window.localStorage.getItem(storageKey)
    if (raw == null || raw.trim() === "") return null
    const parsed = Number(raw)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null
  } catch {
    return null
  }
}

export function writeStoredSideChatNumber(
  storageKey: string,
  value: number | null
): void {
  try {
    if (typeof window === "undefined") return
    if (value === null) {
      window.localStorage.removeItem(storageKey)
    } else {
      window.localStorage.setItem(storageKey, String(Math.round(value)))
    }
  } catch {
    // 隐私模式或存储受限时静默忽略
  }
}
