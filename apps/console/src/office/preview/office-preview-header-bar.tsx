import * as React from "react"
import {
  DownloadIcon,
  EllipsisIcon,
  FolderOutputIcon,
  MapPinIcon,
  PanelRightCloseIcon,
  PlusIcon,
  SendIcon,
  TagIcon,
  XIcon,
} from "lucide-react"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { Spinner } from "@/components/ui/spinner"
import type { OfficeTagCount } from "@/office/office-api"
import type { OfficeDeliverableHandoffPayload } from "@/office/office-handoff-types"
import { OfficeDeliverableFlowMenu, OfficeTagEditorPopover } from "@/office/office-handoff-widgets"
import type { OfficePreviewTabItem } from "@/office/preview/office-deliverable-preview-stage"
import { OfficePreviewFilePicker } from "@/office/preview/office-preview-file-picker"
import { cn } from "@/lib/utils"

interface OfficePreviewHeaderBarProps {
  items: OfficePreviewTabItem[]
  active: OfficePreviewTabItem
  unreadIds?: ReadonlySet<string>
  onRequestSelectId: (id: string) => void
  onViewLatestNew?: () => void
  onUploadFile?: () => void
  onLockAnchor?: (item: OfficePreviewTabItem, detail?: string) => void
  onHandoff?: (payload: OfficeDeliverableHandoffPayload) => void
  onOpenChannelSettings?: () => void
  availableTags: OfficeTagCount[]
  onUpdateTags?: (artifactId: string, nextTags: string[]) => Promise<void> | void
  primaryActionLabel?: string
  onSendToEmployee?: (item: OfficePreviewTabItem) => void
  onSaveToLocal?: (item: OfficePreviewTabItem) => void
  downloading: boolean
  onDownload: () => void
  onCollapse?: () => void
  onClose?: () => void
}

const focusRingCls =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--office-vermilion)]/55 focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--office-card)]"

function useIsMobileSheet(): boolean {
  const [isMobile, setIsMobile] = React.useState(false)
  React.useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return
    const mq = window.matchMedia("(max-width: 639px)")
    const sync = () => setIsMobile(mq.matches)
    sync()
    mq.addEventListener?.("change", sync)
    return () => mq.removeEventListener?.("change", sync)
  }, [])
  return isMobile
}

/**
 * 预览舞台 L1 头部（固定 48px / 移动 52px）：
 * 左区对象切换 + 右区 Priority+ 操作组与最右系统槽 + 按需 24px 轻标签副带（无标签 0px）。
 */
export function OfficePreviewHeaderBar({
  items,
  active,
  unreadIds,
  onRequestSelectId,
  onViewLatestNew,
  onUploadFile,
  onLockAnchor,
  onHandoff,
  onOpenChannelSettings,
  availableTags,
  onUpdateTags,
  primaryActionLabel,
  onSendToEmployee,
  onSaveToLocal,
  downloading,
  onDownload,
  onCollapse,
  onClose,
}: OfficePreviewHeaderBarProps) {
  const isMobile = useIsMobileSheet()
  const [pickerOpen, setPickerOpen] = React.useState(false)
  const [moreOpen, setMoreOpen] = React.useState(false)
  const [tagOpen, setTagOpen] = React.useState(false)
  const [flowOpen, setFlowOpen] = React.useState(false)
  const moreRef = React.useRef<HTMLDivElement | null>(null)

  React.useEffect(() => {
    if (!moreOpen || isMobile) return
    const onDocDown = (e: MouseEvent) => {
      if (!moreRef.current?.contains(e.target as Node)) setMoreOpen(false)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMoreOpen(false)
    }
    document.addEventListener("mousedown", onDocDown)
    document.addEventListener("keydown", onKeyDown)
    return () => {
      document.removeEventListener("mousedown", onDocDown)
      document.removeEventListener("keydown", onKeyDown)
    }
  }, [isMobile, moreOpen])

  const closeAllOthers = (keep: "picker" | "more" | "tag" | "flow") => {
    if (keep !== "picker") setPickerOpen(false)
    if (keep !== "more") setMoreOpen(false)
    if (keep !== "tag") setTagOpen(false)
    if (keep !== "flow") setFlowOpen(false)
  }

  const tags = active.projectTags ?? []
  const showWindowSlot = Boolean(onClose || onCollapse)
  const windowLabel = onClose ? "关闭预览" : "收起预览栏"
  const anchorTitle = active.ownerName ? `引用并通知 @${active.ownerName}` : "引用到输入框"

  return (
    <div className="relative z-30 shrink-0 border-b border-[var(--office-hairline)] bg-[var(--office-card)]">
      <div className="flex h-12 flex-nowrap items-center justify-between gap-2 pr-2.5 pl-3 max-sm:h-[52px] max-sm:pr-1.5">
        <OfficePreviewFilePicker
          items={items}
          active={active}
          unreadIds={unreadIds}
          isMobile={isMobile}
          open={pickerOpen}
          onOpenChange={(next) => {
            setPickerOpen(next)
            if (next) closeAllOthers("picker")
          }}
          onRequestSelectId={onRequestSelectId}
          onViewLatestNew={onViewLatestNew}
          onUploadFile={onUploadFile}
        />

        <div className="flex shrink-0 flex-nowrap items-center gap-1">
          {onLockAnchor && (
            <button
              type="button"
              title={anchorTitle}
              aria-label={anchorTitle}
              onClick={() => onLockAnchor(active, active.anchorHint || active.title)}
              className={cn("hidden h-7 shrink-0 items-center gap-1 rounded-[10px] bg-[var(--office-secondary)] px-2 text-xs font-medium whitespace-nowrap text-[var(--office-fg)] transition-colors hover:bg-[var(--office-hover)] sm:inline-flex", focusRingCls)}
            >
              <MapPinIcon className="size-3.5 shrink-0" />
              <span className="hidden @[520px]/office-stage:inline">引用</span>
            </button>
          )}

          {onHandoff && (
            <div className="hidden @[520px]/office-stage:inline-flex">
              <OfficeDeliverableFlowMenu
                artifactId={active.id}
                title={active.title}
                ext={active.ext}
                sizeBytes={active.sizeBytes}
                onHandoff={onHandoff}
                onOpenChannelSettings={onOpenChannelSettings}
                open={flowOpen}
                onOpenChange={(next) => {
                  setFlowOpen(next)
                  if (next) closeAllOthers("flow")
                }}
                popoverAlign="right"
                triggerClassName={cn("inline-flex h-7 shrink-0 items-center gap-1 rounded-[10px] bg-[var(--office-secondary)] px-2 text-xs font-medium whitespace-nowrap text-[var(--office-fg)] transition-colors hover:bg-[var(--office-hover)] disabled:opacity-50", focusRingCls)}
                triggerContent={<><SendIcon className="size-3 shrink-0" /><span>转发</span></>}
              />
            </div>
          )}

          {onSaveToLocal && !onSendToEmployee && (
            <button
              type="button"
              aria-label="保存到本地文件夹"
              title="保存到本地文件夹"
              onClick={() => onSaveToLocal(active)}
              className={cn("hidden h-7 shrink-0 items-center gap-1 rounded-[10px] bg-[var(--office-secondary)] px-2 text-xs font-medium whitespace-nowrap text-[var(--office-fg)] transition-colors hover:bg-[var(--office-hover)] sm:inline-flex", focusRingCls)}
            >
              <FolderOutputIcon className="size-3.5 shrink-0" />
              <span className="hidden @[560px]/office-stage:inline">保存到本地</span>
            </button>
          )}

          {onSendToEmployee ? (
            <>
              <button
                type="button"
                aria-label="发给员工处理"
                title="发给员工处理"
                onClick={() => onSendToEmployee(active)}
                className={cn("inline-flex h-8 shrink-0 items-center justify-center gap-1 rounded-full bg-[var(--office-primary)] px-2.5 text-xs font-semibold whitespace-nowrap text-[var(--office-primary-fg)] transition-opacity hover:opacity-90 max-sm:min-h-[44px]", focusRingCls)}
              >
                <span className="inline-flex items-center justify-center gap-1">
                  <SendIcon className="size-3 shrink-0" />
                  <span className="max-sm:hidden">发给员工处理</span>
                  <span className="hidden max-sm:inline">发送</span>
                </span>
              </button>
              <button
                type="button"
                disabled={downloading}
                aria-label="下载原件"
                title="下载原件"
                onClick={onDownload}
                className={cn("inline-flex h-8 shrink-0 items-center justify-center gap-1 rounded-[10px] bg-[var(--office-secondary)] px-2 text-xs font-medium whitespace-nowrap text-[var(--office-fg)] transition-colors hover:bg-[var(--office-hover)] disabled:opacity-50 max-sm:size-11 max-sm:bg-transparent max-sm:p-0", focusRingCls)}
              >
                <span className="inline-flex items-center justify-center gap-1 max-sm:size-11 max-sm:rounded-[10px] max-sm:bg-[var(--office-secondary)]">
                  {downloading ? <Spinner className="size-3.5 shrink-0" /> : <DownloadIcon className="size-3.5 shrink-0" />}
                  <span className="hidden @[520px]/office-stage:inline">{downloading ? "下载中" : "下载"}</span>
                </span>
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={downloading}
              aria-label={primaryActionLabel || "下载原件"}
              title={primaryActionLabel || "下载原件"}
              onClick={onDownload}
              className={cn("group inline-flex h-7 shrink-0 items-center justify-center rounded-full bg-[var(--office-primary)] px-2.5 text-xs font-semibold whitespace-nowrap text-[var(--office-primary-fg)] transition-opacity hover:opacity-90 disabled:opacity-50 max-sm:size-11 max-sm:bg-transparent max-sm:p-0", focusRingCls)}
            >
              <span className="inline-flex items-center justify-center gap-1 max-sm:size-[34px] max-sm:rounded-full max-sm:bg-[var(--office-primary)] max-sm:text-[var(--office-primary-fg)]">
                {downloading ? <Spinner className="size-3.5 shrink-0" /> : <DownloadIcon className="size-3.5 shrink-0" />}
                <span className="hidden @[520px]/office-stage:inline">{primaryActionLabel || (downloading ? "下载中" : "下载")}</span>
              </span>
            </button>
          )}

          {onUpdateTags && (
            <div className="relative hidden @[520px]/office-stage:inline-flex">
              <OfficeTagEditorPopover
                alwaysVisible
                tags={tags}
                availableTags={availableTags}
                onChangeTags={(next) => onUpdateTags(active.id, next)}
                open={tagOpen}
                onOpenChange={(next) => {
                  setTagOpen(next)
                  if (next) closeAllOthers("tag")
                }}
                popoverAlign="right"
                triggerAriaLabel="管理标签"
                triggerClassName={cn("relative inline-flex size-7 shrink-0 items-center justify-center rounded-[10px] text-[var(--office-fg-secondary)] transition-colors hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)]", focusRingCls)}
                triggerContent={
                  <>
                    <TagIcon className="size-3.5" />
                    {tags.length > 0 && <span aria-hidden="true" className="absolute top-1 right-1 size-1.5 rounded-full bg-[var(--office-vermilion)]" />}
                  </>
                }
              />
            </div>
          )}

          {(onHandoff || onUpdateTags || (isMobile && onLockAnchor)) && (
            <div ref={moreRef} className="relative inline-flex @[520px]/office-stage:hidden">
              <button
                type="button"
                aria-label="更多操作"
                title="更多操作"
                aria-expanded={moreOpen}
                onClick={() => {
                  const next = !moreOpen
                  setMoreOpen(next)
                  if (next) closeAllOthers("more")
                }}
                className={cn("inline-flex size-7 items-center justify-center rounded-[10px] text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] max-sm:size-11", focusRingCls)}
              >
                <EllipsisIcon className="size-4" />
              </button>

              {moreOpen && !isMobile && (
                <div className="office-card-surface absolute top-[calc(100%+6px)] right-0 z-50 w-[180px] rounded-xl p-1 shadow-[var(--office-shadow-lift)]">
                  {onHandoff && (
                    <button type="button" onClick={() => { setMoreOpen(false); setFlowOpen(true) }} className="flex h-8 w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs text-[var(--office-fg)] hover:bg-[var(--office-muted)]">
                      <SendIcon className="size-3.5 text-[var(--office-fg-secondary)]" />
                      <span>转发文件</span>
                    </button>
                  )}
                  {onUpdateTags && (
                    <button type="button" onClick={() => { setMoreOpen(false); setTagOpen(true) }} className="flex h-8 w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs text-[var(--office-fg)] hover:bg-[var(--office-muted)]">
                      <TagIcon className="size-3.5 text-[var(--office-fg-secondary)]" />
                      <span>项目标签{tags.length > 0 ? ` (${tags.length})` : ""}</span>
                    </button>
                  )}
                </div>
              )}

              {onHandoff && (
                <OfficeDeliverableFlowMenu hideTrigger popoverAlign="right" artifactId={active.id} title={active.title} ext={active.ext} sizeBytes={active.sizeBytes} onHandoff={onHandoff} onOpenChannelSettings={onOpenChannelSettings} open={flowOpen} onOpenChange={setFlowOpen} className="absolute top-0 right-0" />
              )}
              {onUpdateTags && (
                <OfficeTagEditorPopover hideTrigger popoverAlign="right" tags={tags} availableTags={availableTags} onChangeTags={(next) => onUpdateTags(active.id, next)} open={tagOpen} onOpenChange={setTagOpen} className="absolute top-0 right-0" />
              )}
            </div>
          )}

          {showWindowSlot && (
            <>
              <span
                aria-hidden="true"
                className={cn("mx-0.5 h-4 w-px shrink-0 bg-[var(--office-hairline-strong)]", !onClose && "max-sm:hidden")}
              />
              <button
                type="button"
                aria-label={windowLabel}
                title={windowLabel}
                onClick={onClose ?? onCollapse}
                className={cn(
                  "inline-flex size-7 shrink-0 items-center justify-center rounded-[10px] text-[var(--office-fg-muted)] transition-colors hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] max-sm:size-11",
                  !onClose && "max-sm:hidden",
                  focusRingCls
                )}
              >
                {onClose ? <XIcon className="size-4" /> : <PanelRightCloseIcon className="size-4" />}
              </button>
            </>
          )}
        </div>
      </div>

      {tags.length > 0 && (
        <div className="flex h-6 items-center gap-1.5 overflow-hidden px-3 pb-1 max-sm:h-7">
          {tags.slice(0, 4).map((tag) => (
            <span key={tag} className="inline-flex h-5 shrink-0 items-center rounded-full bg-[var(--office-muted)] px-2 text-[11px] font-medium text-[var(--office-fg-secondary)]">
              <span className="mr-0.5 opacity-55">#</span>{tag}
            </span>
          ))}
          {tags.length > 4 && (
            <span className="inline-flex h-5 shrink-0 items-center rounded-full bg-[var(--office-muted)] px-1.5 font-mono text-[10.5px] font-medium text-[var(--office-fg-muted)] tabular-nums">+{tags.length - 4}</span>
          )}
          {onUpdateTags && (
            <button type="button" aria-label="添加或管理标签" title="管理标签" onClick={() => setTagOpen(true)} className={cn("inline-flex size-5 shrink-0 items-center justify-center rounded-full text-[var(--office-fg-muted)] hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)]", focusRingCls)}>
              <PlusIcon className="size-3" />
            </button>
          )}
        </div>
      )}

      <Sheet open={moreOpen && isMobile} onOpenChange={setMoreOpen}>
        <SheetContent disableBlur side="bottom" className="rounded-t-[var(--radius-2xl)] bg-[var(--office-card)] px-3 pt-2 pb-6 text-[var(--office-fg)]">
          <div className="mx-auto mb-2 h-1 w-9 rounded-full bg-[var(--office-hairline-strong)]" />
          <SheetHeader className="pb-2 text-left">
            <SheetTitle className="text-sm font-semibold">更多操作</SheetTitle>
            <SheetDescription className="sr-only">文件引用、转发与标签管理</SheetDescription>
          </SheetHeader>
          <div className="flex flex-col gap-1">
            {onSaveToLocal && !onSendToEmployee && (
              <button type="button" onClick={() => { setMoreOpen(false); onSaveToLocal(active) }} className="flex min-h-[44px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-sm font-medium text-[var(--office-fg)] hover:bg-[var(--office-muted)]">
                <FolderOutputIcon className="size-4 text-[var(--office-fg-secondary)]" />
                <span>保存到本地文件夹</span>
              </button>
            )}
            {onLockAnchor && (
              <button type="button" onClick={() => { setMoreOpen(false); onLockAnchor(active, active.anchorHint || active.title) }} className="flex min-h-[44px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-sm font-medium text-[var(--office-fg)] hover:bg-[var(--office-muted)]">
                <MapPinIcon className="size-4 text-[var(--office-fg-secondary)]" />
                <span>引用到输入框</span>
              </button>
            )}
            {onHandoff && (
              <button type="button" onClick={() => { setMoreOpen(false); setFlowOpen(true) }} className="flex min-h-[44px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-sm font-medium text-[var(--office-fg)] hover:bg-[var(--office-muted)]">
                <SendIcon className="size-4 text-[var(--office-fg-secondary)]" />
                <span>转发文件</span>
              </button>
            )}
            {onUpdateTags && (
              <button type="button" onClick={() => { setMoreOpen(false); setTagOpen(true) }} className="flex min-h-[44px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-sm font-medium text-[var(--office-fg)] hover:bg-[var(--office-muted)]">
                <TagIcon className="size-4 text-[var(--office-fg-secondary)]" />
                <span>项目标签{tags.length > 0 ? ` (${tags.length})` : ""}</span>
              </button>
            )}
          </div>
        </SheetContent>
      </Sheet>
    </div>
  )
}
