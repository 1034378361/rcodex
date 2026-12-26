import type { OfficeQuickHireRole } from "@/office/office-quick-hire"
import {
  buildPromptParts,
  type OfficePromptTemplate,
} from "./office-prompt-catalog.ts"

export function buildPromptText(
  tpl: OfficePromptTemplate,
  values: Record<string, string>
): string {
  return buildPromptParts(tpl, values)
    .map((seg) => seg.text)
    .join("")
}

/** 检索首个【待补充：…】位置，供填入 textarea 后自动 setSelectionRange 选中。 */
export function findFirstPlaceholderRange(text: string): { start: number; end: number } | null {
  const match = /【待补充：[^】]+】/.exec(text)
  if (!match) return null
  return { start: match.index, end: match.index + match[0].length }
}

/** 判断当前草稿是否需要触发底栏原地保护条（非空且不等于上次自动填入的原文）。 */
export function hasUserEditedDraft(currentDraft: string, lastAutoInjected: string): boolean {
  const trimmed = currentDraft.trim()
  if (!trimmed) return false
  if (lastAutoInjected && currentDraft === lastAutoInjected) return false
  return true
}

export function resolveDraftInjection(
  currentDraft: string,
  incoming: string,
  mode: "replace" | "append"
): string {
  if (mode === "append" && currentDraft.trim()) {
    return `${currentDraft.trim()}\n\n${incoming}`
  }
  return incoming
}

export function focusAndSelectFirstPlaceholder(
  el: { focus: () => void; setSelectionRange: (start: number, end: number) => void } | null,
  text: string
): void {
  if (!el) return
  el.focus()
  const range = findFirstPlaceholderRange(text)
  if (range) {
    el.setSelectionRange(range.start, range.end)
  } else {
    el.setSelectionRange(text.length, text.length)
  }
}

export function matchQuickHireRoleIdForPrompt(
  hint: OfficePromptTemplate["recommendedRoleHint"] | undefined,
  roles: readonly OfficeQuickHireRole[]
): string | undefined {
  if (!hint) return undefined
  const hit = roles.find((r) => {
    const key = `${r.name} ${r.shortRole} ${r.description} ${r.tags.join(" ")}`.toLowerCase()
    if (hint === "sheet") return key.includes("数据") || key.includes("财务") || key.includes("分析")
    if (hint === "doc") return key.includes("行政") || key.includes("秘书") || key.includes("会议")
    return key.includes("汇报") || key.includes("方案") || key.includes("演示")
  })
  return hit?.id ?? roles[0]?.id
}

/** 剪贴板复制（Clipboard API + execCommand 降级兜底）。 */
export async function copyTextWithFallback(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // 降级 execCommand
  }
  try {
    if (typeof document === "undefined") return false
    const ta = document.createElement("textarea")
    ta.value = text
    ta.setAttribute("readonly", "true")
    ta.style.position = "fixed"
    ta.style.opacity = "0"
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand("copy")
    document.body.removeChild(ta)
    return ok
  } catch {
    return false
  }
}
