import * as React from "react"
import {
  useModelCatalogState,
  type ModelPickerValue,
} from "@/components/model-picker-popover"
import type { PendingImagePreviewPayload } from "@/components/pending-attachments-strip"
import { UnifiedDemandLauncher } from "@/components/unified-demand-launcher"
import { useAccountProfile } from "@/lib/account-profile-state"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import type { BotGroup, TaskBot } from "@/lib/gateway-api"
import { useI18n } from "@/lib/i18n"
import { pickFallbackModelSelectionForSessionType } from "@/lib/session-model-selection"
import {
  getSessionPermissionOptions,
  resolveSessionPermissionMode,
} from "@/lib/session-permissions"
import type { LauncherMode } from "@/lib/unified-launcher"

export interface UnifiedLauncherDraftState {
  mode: LauncherMode
  sessionType: "development" | "assistant"
  workspace: string
  modelSelection: ModelPickerValue
  permission: string
  prompt: string
  files: File[]
  selectedBotId: string
  selectedGroupId: string
}

/**
 * 统一需求起手台独立视图（`activeView === "launcher"`）：
 * 外壳级保活 draft 由 DevConsoleRoot 持有，切离/切回或发送失败均 100% 保留正文与附件。
 */
export function UnifiedLauncherView({
  draft,
  onPatchDraft,
  recentWorkspaces,
  recentBotIds,
  recentGroupIds,
  bots,
  groups,
  loadingBots,
  botsError,
  onRefreshBots,
  loadingGroups,
  groupsError,
  onRefreshGroups,
  focusToken,
  onOpenProviders,
  onOpenTaskBots,
  onOpenTemplates,
  onOpenBotGroups,
  onCreatedSession,
  onSentToTaskBot,
  onSentToBotGroup,
}: {
  draft: UnifiedLauncherDraftState
  onPatchDraft: (patch: Partial<UnifiedLauncherDraftState>) => void
  recentWorkspaces: string[]
  recentBotIds: string[]
  recentGroupIds: string[]
  bots: readonly TaskBot[]
  groups: readonly BotGroup[]
  loadingBots: boolean
  botsError: string | null
  onRefreshBots: () => void
  loadingGroups: boolean
  groupsError: string | null
  onRefreshGroups: () => void
  focusToken: number
  onOpenProviders: () => void
  onOpenTaskBots: () => void
  onOpenTemplates: () => void
  onOpenBotGroups: () => void
  onCreatedSession: (sessionId: string) => void
  onSentToTaskBot: (botId: string) => void
  onSentToBotGroup: (groupId: string) => void
}) {
  const { t } = useI18n()
  const { displayName } = useAccountProfile()
  const { catalog, loaded: catalogLoaded } = useModelCatalogState()
  const [previewImage, setPreviewImage] = React.useState<PendingImagePreviewPayload | null>(null)

  React.useEffect(() => {
    if (catalog.length === 0) return
    const next = pickFallbackModelSelectionForSessionType(
      catalog,
      draft.modelSelection,
      draft.sessionType
    )
    if (next !== draft.modelSelection) {
      onPatchDraft({ modelSelection: next })
    }
  }, [catalog, draft.modelSelection, draft.sessionType, onPatchDraft])

  const permissionOptions = React.useMemo(
    () =>
      getSessionPermissionOptions(catalog, {
        provider: draft.modelSelection.provider,
        providerConfigId: draft.modelSelection.providerConfigId,
        sessionType: draft.sessionType,
      }),
    [catalog, draft.modelSelection.provider, draft.modelSelection.providerConfigId, draft.sessionType]
  )
  const resolvedPermission = resolveSessionPermissionMode(permissionOptions, draft.permission)

  return (
    <>
      <UnifiedDemandLauncher
        mode={draft.mode}
        onModeChange={(mode) => onPatchDraft({ mode })}
        greetingName={displayName}
        catalog={catalog}
        catalogLoaded={catalogLoaded}
        onOpenProviders={onOpenProviders}
        sessionType={draft.sessionType}
        onSessionTypeChange={(sessionType) => onPatchDraft({ sessionType })}
        workspace={draft.workspace}
        onWorkspaceChange={(workspace) => onPatchDraft({ workspace })}
        recentWorkspaces={recentWorkspaces}
        modelSelection={draft.modelSelection}
        onModelSelectionChange={(modelSelection) => onPatchDraft({ modelSelection })}
        permission={resolvedPermission}
        onPermissionChange={(permission) => onPatchDraft({ permission })}
        permissionOptions={permissionOptions}
        prompt={draft.prompt}
        onPromptChange={(prompt) => onPatchDraft({ prompt })}
        files={draft.files}
        onFilesChange={(files) => onPatchDraft({ files })}
        bots={bots}
        groups={groups}
        selectedBotId={draft.selectedBotId}
        onSelectedBotIdChange={(selectedBotId) => onPatchDraft({ selectedBotId })}
        selectedGroupId={draft.selectedGroupId}
        onSelectedGroupIdChange={(selectedGroupId) => onPatchDraft({ selectedGroupId })}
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
        onPreviewImage={setPreviewImage}
        focusToken={focusToken}
        onCreated={onCreatedSession}
        onSentToTaskBot={onSentToTaskBot}
        onSentToBotGroup={onSentToBotGroup}
      />

      <Dialog open={Boolean(previewImage)} onOpenChange={(open) => !open && setPreviewImage(null)}>
        <DialogContent className="max-w-[min(90vw,56rem)] p-4">
          <DialogHeader>
            <DialogTitle className="truncate text-sm font-medium">
              {previewImage?.name || t("图片预览")}
            </DialogTitle>
          </DialogHeader>
          {previewImage && (
            <div className="flex max-h-[75dvh] items-center justify-center overflow-auto rounded-[var(--radius-lg)] bg-[var(--surface-well)] p-2">
              <img
                src={previewImage.url}
                alt={previewImage.name}
                className="max-h-[70dvh] w-auto rounded-[calc(var(--radius-lg)-4px)] object-contain"
              />
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}
