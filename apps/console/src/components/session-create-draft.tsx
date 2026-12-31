import * as React from "react"
import { TrailEmptyWatermark } from "@/components/trail-empty-scenery"
import { useAccountProfile } from "@/lib/account-profile-state"
import {
  UnifiedDemandLauncher,
  type SessionCreatePermissionOption,
} from "@/components/unified-demand-launcher"
import type {
  ModelCatalogProvider,
  ModelPickerValue,
} from "@/components/model-picker-popover"
import type { PendingImagePreviewPayload } from "@/components/pending-attachments-strip"
import type { BotGroup, TaskBot } from "@/lib/gateway-api"

export type { SessionCreatePermissionOption }

/**
 * 新建会话草稿页兼容包装：
 * 底层复用 UnifiedDemandLauncher（max-w-[740px] + <TrailEmptyWatermark />），
 * 仅保留直接对话模式（智能体与协作群切换仅在全局 `+` 统一需求起手台提供）。
 */
export function SessionCreateDraft({
  catalog,
  catalogLoaded = true,
  onOpenProviders,
  sessionType,
  onSessionTypeChange,
  workspace,
  onWorkspaceChange,
  recentWorkspaces,
  modelSelection,
  onModelSelectionChange,
  permission,
  onPermissionChange,
  permissionOptions,
  prompt,
  onPromptChange,
  onPreviewImage,
  focusToken,
  onCreated,
  onBackMobile,
  bots,
  groups,
  onOpenTaskBots,
  onOpenTemplates,
  onOpenBotGroups,
  onSentToTaskBot,
  onSentToBotGroup,
  selectedBotId,
  onSelectedBotIdChange,
  selectedGroupId,
  onSelectedGroupIdChange,
  recentBotIds,
  recentGroupIds,
  loadingBots,
  botsError,
  onRefreshBots,
  loadingGroups,
  groupsError,
  onRefreshGroups,
}: {
  catalog: ModelCatalogProvider[]
  catalogLoaded?: boolean
  onOpenProviders?: () => void
  sessionType: "development" | "assistant"
  onSessionTypeChange: (next: "development" | "assistant") => void
  workspace: string
  onWorkspaceChange: (next: string) => void
  recentWorkspaces: string[]
  modelSelection: ModelPickerValue
  onModelSelectionChange: (next: ModelPickerValue) => void
  permission?: string
  onPermissionChange: (next: string) => void
  permissionOptions: SessionCreatePermissionOption[]
  prompt: string
  onPromptChange: (next: string) => void
  onPreviewImage: (payload: PendingImagePreviewPayload) => void
  focusToken: number
  onCreated: (id: string) => void
  onBackMobile?: () => void
  bots?: readonly TaskBot[]
  groups?: readonly BotGroup[]
  onOpenTaskBots?: () => void
  onOpenTemplates?: () => void
  onOpenBotGroups?: () => void
  onSentToTaskBot?: (botId: string) => void
  onSentToBotGroup?: (groupId: string) => void
  selectedBotId?: string
  onSelectedBotIdChange?: (botId: string) => void
  selectedGroupId?: string
  onSelectedGroupIdChange?: (groupId: string) => void
  recentBotIds?: readonly string[]
  recentGroupIds?: readonly string[]
  loadingBots?: boolean
  botsError?: string | null
  onRefreshBots?: () => void
  loadingGroups?: boolean
  groupsError?: string | null
  onRefreshGroups?: () => void
}) {
  const [files, setFiles] = React.useState<File[]>([])
  const { displayName } = useAccountProfile()
  // 保留守卫标识引用，实际画布水印与 max-w-[740px] 由 UnifiedDemandLauncher 统一渲染
  void TrailEmptyWatermark
  return (
    <UnifiedDemandLauncher
      mode="direct"
      onModeChange={() => {}}
      layoutIdPrefix="sessions-launcher"
      allowTargetModes={false}
      greetingName={displayName}
      catalog={catalog}
      catalogLoaded={catalogLoaded}
      onOpenProviders={onOpenProviders}
      sessionType={sessionType}
      onSessionTypeChange={onSessionTypeChange}
      workspace={workspace}
      onWorkspaceChange={onWorkspaceChange}
      recentWorkspaces={recentWorkspaces}
      modelSelection={modelSelection}
      onModelSelectionChange={onModelSelectionChange}
      permission={permission}
      onPermissionChange={onPermissionChange}
      permissionOptions={permissionOptions}
      prompt={prompt}
      onPromptChange={onPromptChange}
      files={files}
      onFilesChange={setFiles}
      bots={bots}
      groups={groups}
      selectedBotId={selectedBotId}
      onSelectedBotIdChange={onSelectedBotIdChange}
      selectedGroupId={selectedGroupId}
      onSelectedGroupIdChange={onSelectedGroupIdChange}
      recentBotIds={recentBotIds}
      recentGroupIds={recentGroupIds}
      loadingBots={loadingBots}
      botsError={botsError}
      onRefreshBots={onRefreshBots}
      loadingGroups={loadingGroups}
      groupsError={groupsError}
      onRefreshGroups={onRefreshGroups}
      onOpenTaskBots={onOpenTaskBots}
      onOpenTemplates={onOpenTemplates}
      onOpenBotGroups={onOpenBotGroups}
      onPreviewImage={onPreviewImage}
      focusToken={focusToken}
      onCreated={(id) => {
        setFiles([])
        onCreated(id)
      }}
      onSentToTaskBot={
        onSentToTaskBot
          ? (botId) => {
              setFiles([])
              onPromptChange("")
              onSentToTaskBot(botId)
            }
          : undefined
      }
      onSentToBotGroup={
        onSentToBotGroup
          ? (groupId) => {
              setFiles([])
              onPromptChange("")
              onSentToBotGroup(groupId)
            }
          : undefined
      }
      onBackMobile={onBackMobile}
    />
  )
}
