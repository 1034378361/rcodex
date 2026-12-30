import * as React from "react"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import type { OfficeTagCount } from "@/office/office-api"
import type { OfficeDeliverableHandoffPayload } from "@/office/office-handoff-types"
import type { OfficeDeliverableItem } from "@/office/office-sprint2-api"
import {
  OfficeDeliverablePreviewStage,
  type OfficePreviewTabItem,
} from "@/office/preview/office-deliverable-preview-stage"
import {
  OfficeSplitResizer,
  type useOfficeSplitRatio,
} from "@/office/preview/office-split-resizer"
import type { PrecisionEditContext } from "@/office/precision-edit/precision-edit-types"
import { cn } from "@/lib/utils"

/**
 * 1v1 与员工群共享的右侧通高按需预览分栏 + 移动端全屏 Sheet。
 */
export function OfficeOnDemandPreviewPane({
  containerRef,
  split,
  previewEnabled,
  showDesktopPanel,
  mobileOpen,
  onMobileOpenChange,
  items,
  rawDeliverables,
  activeId,
  unreadIds,
  newBannerCount,
  loading,
  availableTags,
  sheetDescription,
  precisionContext,
  onSelectId,
  onViewLatestNew,
  onDismissNewBanner,
  onCollapseDesktop,
  onUploadFile,
  onOpenPrompts,
  onUpdateTags,
  onHandoff,
  onOpenChannelSettings,
  onLockAnchor,
}: {
  containerRef: React.RefObject<HTMLDivElement | null>
  split: ReturnType<typeof useOfficeSplitRatio>
  previewEnabled: boolean
  showDesktopPanel: boolean
  mobileOpen: boolean
  onMobileOpenChange: (open: boolean) => void
  items: OfficePreviewTabItem[]
  rawDeliverables: OfficeDeliverableItem[]
  activeId: string
  unreadIds: ReadonlySet<string>
  newBannerCount: number
  loading: boolean
  availableTags: OfficeTagCount[]
  sheetDescription: string
  precisionContext?: PrecisionEditContext
  onSelectId: (id: string) => void
  onViewLatestNew: () => void
  onDismissNewBanner: () => void
  onCollapseDesktop: () => void
  onUploadFile?: () => void
  onOpenPrompts?: () => void
  onUpdateTags: (artifactId: string, nextTags: string[]) => Promise<void> | void
  onHandoff?: (payload: OfficeDeliverableHandoffPayload) => void
  onOpenChannelSettings?: () => void
  onLockAnchor?: (item: OfficePreviewTabItem, detail?: string) => void
}) {
  const renderStage = (isSheet: boolean) => (
    <OfficeDeliverablePreviewStage
      items={items}
      activeId={activeId}
      onSelectId={onSelectId}
      unreadIds={unreadIds}
      newBannerCount={newBannerCount}
      onViewLatestNew={onViewLatestNew}
      onDismissNewBanner={onDismissNewBanner}
      loading={loading}
      availableTags={availableTags}
      onUploadFile={onUploadFile}
      onOpenPrompts={onOpenPrompts}
      onCollapse={() => (isSheet ? onMobileOpenChange(false) : onCollapseDesktop())}
      onUpdateTags={onUpdateTags}
      onHandoff={onHandoff}
      onOpenChannelSettings={onOpenChannelSettings}
      precisionContext={precisionContext}
      onLockAnchor={onLockAnchor}
      className={cn(
        "min-h-0 flex-1",
        // 白名单：桌面端非 Sheet 右侧内嵌预览栏，仅保留左缘发丝线分隔，不叠外浮卡阴影
        !isSheet && "rounded-none border-0 border-l border-[var(--office-hairline)] shadow-none"
      )}
    />
  )

  void rawDeliverables
  return (
    <>
      {showDesktopPanel && (
        <>
          <OfficeSplitResizer
            containerRef={containerRef}
            ratio={split.ratio}
            dragging={split.dragging}
            onRatioChange={split.setRatio}
            onDraggingChange={split.setDragging}
            onReset={split.resetRatio}
          />
          <div className="hidden min-h-0 min-w-[380px] flex-1 overflow-hidden lg:flex">
            {renderStage(false)}
          </div>
        </>
      )}

      <Sheet open={previewEnabled && mobileOpen} onOpenChange={onMobileOpenChange}>
        <SheetContent
          side="right"
          showCloseButton={false}
          className="flex w-full max-w-full flex-col bg-[var(--office-card)] p-0 sm:max-w-[560px]"
        >
          <SheetHeader className="sr-only">
            <SheetTitle>文件预览</SheetTitle>
            <SheetDescription>{sheetDescription}</SheetDescription>
          </SheetHeader>
          {renderStage(true)}
        </SheetContent>
      </Sheet>
    </>
  )
}
