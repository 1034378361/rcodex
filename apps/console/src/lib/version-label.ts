/**
 * 归一化版本展示文案：剥离多余的前导 v/V 与首尾空白，统一补单前缀 `v`。
 * 当入参为空或无有效版本号时返回空字符串。
 */
export function formatVersionLabel(version?: string | null): string {
  const trimmed = typeof version === "string" ? version.trim() : ""
  if (!trimmed) return ""
  const stripped = trimmed.replace(/^[vV]+\s*/, "").trim()
  if (!stripped) return ""
  return `v${stripped}`
}
