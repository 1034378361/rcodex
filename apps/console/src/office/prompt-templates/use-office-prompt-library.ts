import * as React from "react"
import type { TaskBot } from "@/lib/gateway-api"
import { OFFICE_QUICK_HIRE_ROLES } from "@/office/office-quick-hire"
import type { OfficePromptTemplate } from "@/office/prompt-templates/office-prompt-catalog"
import {
  focusAndSelectFirstPlaceholder,
  hasUserEditedDraft,
  matchQuickHireRoleIdForPrompt,
  resolveDraftInjection,
} from "@/office/prompt-templates/office-prompt-helpers"

export interface PendingPromptInjection {
  text: string
  mode: "replace" | "append"
  seq: number
}

/**
 * 办公壳顶层提示词库状态桥接 Hook：
 * - 精准读取首页 / 对话 / 协作群三处真实草稿以触发底栏原地保护条；
 * - 填入后双帧自动选中首个【待补充：…】，0 员工快聘推荐点与草稿零丢失。
 */
export function useOfficePromptLibrary(params: {
  activeView: string
  promptDraft: string
  setPromptDraft: React.Dispatch<React.SetStateAction<string>>
  homeEnabledBots: TaskBot[]
  navigate: (view: "home" | "workspace" | "groups" | "team" | "assets" | "briefings" | "settings") => void
  homeInputRef: React.RefObject<HTMLTextAreaElement | null>
}) {
  const { activeView, promptDraft, setPromptDraft, homeEnabledBots, navigate, homeInputRef } = params
  const [libraryOpen, setLibraryOpen] = React.useState(false)
  const [initialTemplateId, setInitialTemplateId] = React.useState<string | undefined>(undefined)
  const [pendingInjection, setPendingInjection] = React.useState<PendingPromptInjection | null>(null)
  const [recommendedRoleHint, setRecommendedRoleHint] = React.useState<OfficePromptTemplate["recommendedRoleHint"]>(undefined)
  const [hasExistingDraft, setHasExistingDraft] = React.useState(false)
  const lastAutoPromptRef = React.useRef("")
  const seqRef = React.useRef(0)
  const workspaceDraftRef = React.useRef("")
  const groupDraftRef = React.useRef("")

  const reportWorkspaceDraft = React.useCallback((draft: string) => {
    workspaceDraftRef.current = draft
  }, [])

  const reportGroupDraft = React.useCallback((draft: string) => {
    groupDraftRef.current = draft
  }, [])

  const openLibrary = React.useCallback(
    (templateId?: string) => {
      const targetDraft =
        activeView === "workspace"
          ? workspaceDraftRef.current
          : activeView === "groups"
            ? groupDraftRef.current
            : activeView === "assets" && homeEnabledBots.length > 0
              ? workspaceDraftRef.current
              : promptDraft
      setHasExistingDraft(hasUserEditedDraft(targetDraft, lastAutoPromptRef.current))
      setInitialTemplateId(templateId)
      setLibraryOpen(true)
    },
    [activeView, homeEnabledBots.length, promptDraft]
  )

  const consumeInjection = React.useCallback(() => {
    setPendingInjection(null)
  }, [])

  const clearLastAutoPrompt = React.useCallback(() => {
    lastAutoPromptRef.current = ""
    setRecommendedRoleHint(undefined)
  }, [])

  const handleInsertPrompt = React.useCallback(
    (text: string, mode: "replace" | "append", template: OfficePromptTemplate) => {
      setRecommendedRoleHint(template.recommendedRoleHint)
      if (activeView === "workspace" || activeView === "groups") {
        seqRef.current += 1
        lastAutoPromptRef.current = mode === "replace" ? text : lastAutoPromptRef.current
        setPendingInjection({ text, mode, seq: seqRef.current })
        return
      }
      if (activeView === "assets" && homeEnabledBots.length > 0) {
        seqRef.current += 1
        lastAutoPromptRef.current = mode === "replace" ? text : lastAutoPromptRef.current
        setPendingInjection({ text, mode, seq: seqRef.current })
        navigate("workspace")
        return
      }
      const next = resolveDraftInjection(promptDraft, text, mode)
      setPromptDraft(next)
      lastAutoPromptRef.current = mode === "replace" ? text : next
      if (activeView === "assets") navigate("home")
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => focusAndSelectFirstPlaceholder(homeInputRef.current, next))
      })
    },
    [activeView, homeEnabledBots.length, homeInputRef, navigate, promptDraft, setPromptDraft]
  )

  const recommendedRoleId = matchQuickHireRoleIdForPrompt(recommendedRoleHint, OFFICE_QUICK_HIRE_ROLES)

  return {
    libraryOpen,
    setLibraryOpen,
    initialTemplateId,
    pendingInjection,
    hasExistingDraft,
    recommendedRoleId,
    openLibrary,
    consumeInjection,
    clearLastAutoPrompt,
    reportWorkspaceDraft,
    reportGroupDraft,
    handleInsertPrompt,
  }
}
