/**
 * 右侧抽屉拖拽调宽纯状态与钳制工具（PATROL-67）。
 * 独立于 React/UI 组件，便于单测直接验证持久化容错与主区最小宽度保护。
 */

export const DEFAULT_MIN_MAIN_WIDTH = 420

export function clampRightSideDrawerWidth(
  candidate: number,
  opts: {
    defaultWidth: number
    minWidth: number
    maxWidth: number
    viewportWidth?: number
    minMainWidth?: number
  }
): number {
  const {
    defaultWidth,
    minWidth,
    maxWidth,
    viewportWidth,
    minMainWidth = DEFAULT_MIN_MAIN_WIDTH,
  } = opts
  const effectiveMax =
    typeof viewportWidth === "number" && Number.isFinite(viewportWidth) && viewportWidth > 0
      ? Math.max(minWidth, Math.min(maxWidth, viewportWidth - minMainWidth))
      : maxWidth
  if (!Number.isFinite(candidate)) {
    return Math.round(Math.min(effectiveMax, Math.max(minWidth, defaultWidth)))
  }
  return Math.round(Math.min(effectiveMax, Math.max(minWidth, candidate)))
}

export function readStoredDrawerWidth(
  storageKey: string,
  opts: {
    defaultWidth: number
    minWidth: number
    maxWidth: number
    viewportWidth?: number
    minMainWidth?: number
  }
): number {
  try {
    const raw = window.localStorage.getItem(storageKey)
    if (raw == null || raw.trim() === "") {
      return clampRightSideDrawerWidth(opts.defaultWidth, opts)
    }
    const parsed = Number(raw)
    if (!Number.isFinite(parsed) || parsed <= 0) {
      return clampRightSideDrawerWidth(opts.defaultWidth, opts)
    }
    return clampRightSideDrawerWidth(parsed, opts)
  } catch {
    return clampRightSideDrawerWidth(opts.defaultWidth, opts)
  }
}
