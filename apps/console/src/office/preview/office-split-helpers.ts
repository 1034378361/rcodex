/**
 * 可调左右分栏纯函数钳制与常量（零 React / 路径别名依赖，供 Node 单测直接导入）。
 */

export const OFFICE_SPLIT_DEFAULT_RATIO = 42
export const OFFICE_SPLIT_MIN_RATIO = 32
export const OFFICE_SPLIT_MAX_RATIO = 68
export const OFFICE_SPLIT_LEFT_MIN_PX = 340
export const OFFICE_SPLIT_RIGHT_MIN_PX = 360
export const OFFICE_SPLIT_RESIZER_PX = 12
export const OFFICE_SPLIT_STORAGE_KEY = "rcodex.office.splitRatio"

/**
 * 纯函数钳制左右分栏比例：同时满足 32%~68% 百分比区间与双侧最小像素底线（340px / 360px）。
 */
export function clampOfficeSplitRatio(rawRatio: number, containerWidth = 0): number {
  const safeRaw = Number.isFinite(rawRatio) ? rawRatio : OFFICE_SPLIT_DEFAULT_RATIO
  let minRatio = OFFICE_SPLIT_MIN_RATIO
  let maxRatio = OFFICE_SPLIT_MAX_RATIO

  if (containerWidth > OFFICE_SPLIT_RESIZER_PX) {
    const usable = containerWidth - OFFICE_SPLIT_RESIZER_PX
    const minFromLeftPx = (OFFICE_SPLIT_LEFT_MIN_PX / usable) * 100
    const maxFromRightPx = ((usable - OFFICE_SPLIT_RIGHT_MIN_PX) / usable) * 100
    if (minFromLeftPx <= maxFromRightPx) {
      minRatio = Math.max(minRatio, minFromLeftPx)
      maxRatio = Math.min(maxRatio, maxFromRightPx)
    } else {
      return Number(
        Math.max(
          OFFICE_SPLIT_MIN_RATIO,
          Math.min(OFFICE_SPLIT_MAX_RATIO, (minFromLeftPx + maxFromRightPx) / 2)
        ).toFixed(2)
      )
    }
  }

  return Number(Math.max(minRatio, Math.min(maxRatio, safeRaw)).toFixed(2))
}
