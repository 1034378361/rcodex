/** 读取当前主题下的精修画笔朱砂描边 Token，统一覆盖亮/暗双主题。 */
export function resolveOfficeBrushStrokeColor(): string {
  if (typeof window !== "undefined" && typeof document !== "undefined") {
    const val = window.getComputedStyle(document.documentElement).getPropertyValue("--office-brush-stroke").trim()
    if (val) return val
  }
  return "rgba(217, 78, 42, 0.44)"
}
