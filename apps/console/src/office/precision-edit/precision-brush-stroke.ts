/** 读取当前主题下的精修画笔朱砂描边 Token，统一覆盖亮/暗双主题。 */
export function resolveOfficeBrushStrokeColor(): string {
  if (typeof window !== "undefined" && typeof document !== "undefined") {
    const style = window.getComputedStyle(document.documentElement)
    const val = style.getPropertyValue("--office-brush-stroke").trim()
    if (val) return val
    const primary = style.getPropertyValue("--primary").trim()
    if (primary) return `color-mix(in srgb, ${primary} 44%, transparent)`
  }
  return "var(--office-brush-stroke)"
}
