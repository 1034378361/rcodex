import * as React from "react"
import { OfficeComposer } from "@/office/components/office-composer"
import {
  OfficeHomeAssigneeStrip,
  OfficeStarterShowcase,
  type HomeAssigneeTarget,
} from "@/office/components/office-home-starter"
import type { OfficeLocalFolderItem } from "@/office/local-folders/office-local-folders-api"
import type { OfficeMonthlyUsage } from "@/office/office-api"
import {
  AtelierAstrolabeWatermark,
  DocThumbSvg,
  type OfficeDocThumbType,
} from "@/office/office-artwork"
import type { useOfficeAttachments } from "@/office/office-attachments"
import {
  formatOfficeTimeGroup,
  shouldShowDeliverableOwner,
} from "@/office/office-handoff-types"
import type {
  OfficeLocalFolderBindingStatus,
  OfficeTaskEmployeeLedgerItem,
  OfficeTaskGroupLedgerItem,
} from "@/office/office-p1-api"
import type { OfficeDeliverableItem } from "@/office/office-sprint2-api"

function mapCategoryToThumb(category: OfficeDeliverableItem["category"]): OfficeDocThumbType {
  if (category === "sheet" || category === "ppt" || category === "image") return category
  return "doc"
}

export interface OfficeHomeViewProps {
  budgetInfo: OfficeMonthlyUsage | null
  modelConfigured: boolean
  employees: OfficeTaskEmployeeLedgerItem[]
  groups: OfficeTaskGroupLedgerItem[]
  homeAssignee: HomeAssigneeTarget | null
  onSelectAssignee: (target: HomeAssigneeTarget) => void
  onCreateGroup: () => void
  promptDraft: string
  onDraftChange: (val: string, cursorPos: number) => void
  onCursorChange: (pos: number) => void
  onStartTask: (override?: string) => void
  inputRef: React.RefObject<HTMLTextAreaElement | null>
  mentionTriggerRef: React.RefObject<HTMLButtonElement | null>
  placeholder: string
  startingTask: boolean
  attachments: ReturnType<typeof useOfficeAttachments>
  mentionOpen: boolean
  mentionItems: OfficeDeliverableItem[]
  mentionLoading: boolean
  mentionActiveIdx: number
  onMentionHoverIdx: (idx: number) => void
  onMentionSelect: (item: OfficeDeliverableItem) => void
  onMentionToggle: () => void
  onMentionClose: () => void
  planMode: boolean
  onPlanModeChange: (next: boolean) => void
  localFolder: { folderId?: string; alias?: string; status: OfficeLocalFolderBindingStatus }
  onSelectLocalFolder: (folderId: string | null, folder?: OfficeLocalFolderItem) => void
  onRequestAddLocalFolder: () => void
  voicePluginEnabled: boolean
  templatesPluginEnabled: boolean
  onOpenPrompts: (templateId?: string) => void
  onApplyStarter: (payload: {
    prompt: string
    target?: HomeAssigneeTarget
    append?: boolean
  }) => void
  recentDeliverables: OfficeDeliverableItem[]
  onOpenRecentDeliverable: (item: OfficeDeliverableItem) => void
  onOpenAssets: () => void
  onOpenModelSettings: () => void
  onOpenUsageSettings: () => void
}

/**
 * 合并后的工作台 / 新任务首屏视图（PRD-34 Phase 1）。
 */
export function OfficeHomeView(props: OfficeHomeViewProps) {
  const { budgetInfo, modelConfigured, recentDeliverables } = props

  return (
    <div className="relative mx-auto flex w-full max-w-[780px] flex-col gap-6 pt-4 sm:pt-10">
      <AtelierAstrolabeWatermark className="pointer-events-none absolute -top-[72px] -right-[72px] h-[260px] w-[260px] opacity-[0.12] sm:-top-[108px] sm:-right-[96px] sm:h-[420px] sm:w-[420px] sm:opacity-[0.14]" />

      {budgetInfo &&
        budgetInfo.softBudgetCny &&
        budgetInfo.softBudgetCny > 0 &&
        budgetInfo.totalCostCny / budgetInfo.softBudgetCny >= 0.8 && (
          <div className="relative z-10 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--warning-soft)] px-3.5 py-2 text-xs text-[var(--warning-foreground)]">
            <span className="tabular-nums">
              本月已用 ¥{budgetInfo.totalCostCny.toFixed(2)} / 提醒线 ¥
              {budgetInfo.softBudgetCny.toFixed(0)}
            </span>
            <button
              type="button"
              onClick={props.onOpenUsageSettings}
              className="font-semibold underline underline-offset-2 max-sm:min-h-[44px]"
            >
              查看用量
            </button>
          </div>
        )}

      <section className="relative z-10">
        <h2 className="office-serif mb-5 text-[26px] leading-[1.28] font-semibold tracking-[-0.022em] text-[var(--office-fg)] sm:text-[30px]">
          今天想先处理什么？
        </h2>

        {!modelConfigured && (
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--warning-soft)] px-3.5 py-2.5 text-xs text-[var(--warning-foreground)]">
            <span>使用前请先配置一个模型服务</span>
            <button
              type="button"
              onClick={props.onOpenModelSettings}
              className="font-semibold underline underline-offset-2 max-sm:min-h-[44px]"
            >
              去配置
            </button>
          </div>
        )}

        <OfficeHomeAssigneeStrip
          employees={props.employees}
          groups={props.groups}
          selected={props.homeAssignee}
          onSelect={props.onSelectAssignee}
          onCreateGroup={props.onCreateGroup}
        />

        <OfficeComposer
          variant="hero"
          enterToSend={true}
          value={props.promptDraft}
          onChange={props.onDraftChange}
          onCursorChange={props.onCursorChange}
          onSubmit={props.onStartTask}
          inputRef={props.inputRef}
          placeholder={props.placeholder}
          sending={props.startingTask}
          submitLabel="开始"
          attachments={props.attachments}
          mentionOpen={props.mentionOpen}
          mentionItems={props.mentionItems}
          mentionLoading={props.mentionLoading}
          mentionActiveIdx={props.mentionActiveIdx}
          onMentionHoverIdx={props.onMentionHoverIdx}
          onMentionSelect={props.onMentionSelect}
          onMentionToggle={props.onMentionToggle}
          onMentionClose={props.onMentionClose}
          mentionTriggerRef={props.mentionTriggerRef}
          planMode={props.planMode}
          onPlanModeChange={props.onPlanModeChange}
          showLocalFolder
          localFolderId={props.localFolder.folderId}
          localFolderAlias={props.localFolder.alias}
          localFolderStatus={props.localFolder.status}
          onSelectLocalFolder={props.onSelectLocalFolder}
          onRequestAddLocalFolder={props.onRequestAddLocalFolder}
          voiceEnabled={props.voicePluginEnabled}
          onOpenVoiceSettings={props.onOpenModelSettings}
        />
      </section>

      {props.templatesPluginEnabled && (
        <OfficeStarterShowcase
          employees={props.employees}
          groups={props.groups}
          hasExistingDraft={props.promptDraft.trim().length > 0}
          onApplyStarter={props.onApplyStarter}
          onOpenAllTemplates={() => props.onOpenPrompts(undefined)}
        />
      )}

      {recentDeliverables.length > 0 && (
        <section className="relative z-10 flex flex-col gap-2.5" aria-label="最近文件">
          <div className="flex items-center justify-between px-0.5 text-[12px] text-[var(--office-fg-muted)]">
            <span className="font-medium">最近文件</span>
            <button
              type="button"
              onClick={props.onOpenAssets}
              className="rounded-lg px-2 py-1 hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] max-sm:min-h-[44px]"
            >
              全部文件 →
            </button>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {recentDeliverables.map((item) => {
              const vLabel = item.versionLabel || `v${item.versionNum}`
              return (
                <button
                  key={item.artifactId}
                  type="button"
                  onClick={() => props.onOpenRecentDeliverable(item)}
                  className="office-card-surface flex items-center gap-3.5 rounded-2xl p-3.5 text-left transition-transform duration-150 hover:-translate-y-0.5 max-sm:min-h-[64px]"
                >
                  <DocThumbSvg type={mapCategoryToThumb(item.category)} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13.5px] font-semibold text-[var(--office-fg)]">
                      {item.displayTitle}
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5 truncate text-[11.5px] text-[var(--office-fg-muted)] tabular-nums">
                      <span className="font-mono">{vLabel}</span>
                      {shouldShowDeliverableOwner(vLabel, item.sourceBotName) && (
                        <>
                          <span>·</span>
                          <span className="truncate font-medium text-[var(--office-fg-secondary)]">
                            {item.sourceBotName}
                          </span>
                        </>
                      )}
                      <span>·</span>
                      <span>{formatOfficeTimeGroup(item.timeGroup)}</span>
                    </div>
                  </div>
                </button>
              )
            })}
          </div>
        </section>
      )}
    </div>
  )
}
