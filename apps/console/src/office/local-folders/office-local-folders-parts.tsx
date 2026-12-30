import {
  AlertCircleIcon,
  CheckIcon,
  ChevronDownIcon,
  DownloadIcon,
  EyeIcon,
  FolderIcon,
  FolderOpenIcon,
  FolderPlusIcon,
  PencilIcon,
  SendIcon,
  Trash2Icon,
} from "lucide-react"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { DocThumbSvg } from "@/office/office-artwork"
import { formatOfficeFileSize } from "@/office/office-attachments"
import type { OfficeLocalFileRef } from "@/office/office-handoff-types"
import {
  mapLocalEntryToFileRef,
  type OfficeLocalEntryItem,
  type OfficeLocalFolderItem,
} from "@/office/local-folders/office-local-folders-api"
import {
  mapLocalThumbType,
  OfficeLocalImageThumb,
} from "@/office/local-folders/office-local-thumb"
import { cn } from "@/lib/utils"

function formatModifiedShort(iso?: string): string {
  if (!iso) return ""
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10)
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${d.getMonth() + 1}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function LocalFolderListItems({
  folders,
  activeFolderId,
  compact = false,
  onSelect,
  onRename,
  onRemove,
}: {
  folders: OfficeLocalFolderItem[]
  activeFolderId: string
  compact?: boolean
  onSelect: (folderId: string) => void
  onRename: (folder: OfficeLocalFolderItem) => void
  onRemove: (folder: OfficeLocalFolderItem) => void
}) {
  return (
    <div className="flex flex-col gap-1">
      {folders.map((folder) => {
        const selected = folder.folderId === activeFolderId
        const unavailable = folder.status === "unavailable"
        return (
          <div
            key={folder.folderId}
            className={cn(
              "group flex items-center gap-1 rounded-xl px-2 py-1.5 transition-colors",
              selected
                ? "bg-[var(--office-card)] shadow-2xs ring-1 ring-[var(--office-hairline)]"
                : "hover:bg-[var(--office-hover)]",
              compact && "min-h-[48px]"
            )}
          >
            <button
              type="button"
              onClick={() => onSelect(folder.folderId)}
              className="flex min-w-0 flex-1 items-center gap-2 text-left max-sm:min-h-[44px]"
            >
              <FolderIcon
                className={cn(
                  "size-4 shrink-0",
                  unavailable
                    ? "text-[var(--warning-foreground)]"
                    : selected
                      ? "text-[var(--office-vermilion)]"
                      : "text-[var(--office-fg-secondary)]"
                )}
              />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px] font-medium text-[var(--office-fg)]">
                  {folder.alias}
                </div>
                <div
                  className="truncate font-mono text-[10.5px] text-[var(--office-fg-muted)]"
                  title={folder.pathLabel}
                >
                  {unavailable ? "暂不可访问" : folder.pathLabel}
                </div>
              </div>
            </button>
            <div className="flex shrink-0 items-center gap-0.5 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100">
              <button
                type="button"
                aria-label={`重命名 ${folder.alias}`}
                title="改显示名称"
                onClick={() => onRename(folder)}
                className="inline-flex size-7 items-center justify-center rounded-lg text-[var(--office-fg-muted)] hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] max-sm:size-11"
              >
                <PencilIcon className="size-3.5" />
              </button>
              <button
                type="button"
                aria-label={`解除关联 ${folder.alias}`}
                title="解除关联"
                onClick={() => onRemove(folder)}
                className="inline-flex size-7 items-center justify-center rounded-lg text-[var(--office-fg-muted)] hover:bg-[var(--office-vermilion-soft)] hover:text-[var(--office-vermilion)] max-sm:size-11"
              >
                <Trash2Icon className="size-3.5" />
              </button>
            </div>
          </div>
        )
      })}
    </div>
  )
}

export function LocalEntryRow({
  folderId,
  entry,
  canSend,
  selectMode = false,
  selected = false,
  selectionDisabled = false,
  parentPathLabel,
  highlighted = false,
  onToggleSelect,
  onLocateInDir,
  onOpenDir,
  onPreview,
  onSend,
  onDownload,
}: {
  folderId: string
  entry: OfficeLocalEntryItem
  canSend: boolean
  selectMode?: boolean
  selected?: boolean
  selectionDisabled?: boolean
  parentPathLabel?: string
  highlighted?: boolean
  onToggleSelect?: (ref: OfficeLocalFileRef) => void
  onLocateInDir?: () => void
  onOpenDir: (relativePath: string) => void
  onPreview: (ref: OfficeLocalFileRef) => void
  onSend: (ref: OfficeLocalFileRef) => void
  onDownload: (entry: OfficeLocalEntryItem) => void
}) {
  const isDir = entry.kind === "dir"
  const fileRef = isDir ? null : mapLocalEntryToFileRef(folderId, entry)
  const canCheck = Boolean(!isDir && fileRef && onToggleSelect)

  return (
    <div
      data-local-entry-path={entry.relativePath}
      className={cn(
        "group flex items-center justify-between gap-2 px-3.5 py-2.5 transition-colors max-sm:min-h-[54px]",
        selected && "bg-[var(--office-vermilion-soft)]/55",
        highlighted && "bg-[var(--office-vermilion-soft)] ring-1 ring-inset ring-[var(--office-vermilion)]/40"
      )}
    >
      <div className="flex min-w-0 flex-1 items-center gap-2">
        {/* 仅普通文件可勾选；文件夹行永不渲染复选框 */}
        {canCheck && (
          <button
            type="button"
            role="checkbox"
            aria-checked={selected}
            aria-label={`选择 ${entry.name}`}
            disabled={selectionDisabled && !selected}
            onClick={() => fileRef && onToggleSelect?.(fileRef)}
            className={cn(
              "inline-flex size-6 shrink-0 items-center justify-center rounded-md transition-opacity max-sm:size-11",
              selectMode
                ? "opacity-100"
                : "hidden opacity-0 sm:inline-flex sm:group-hover:opacity-100 sm:focus-visible:opacity-100",
              selectionDisabled && !selected && "opacity-35"
            )}
          >
            <span
              className={cn(
                "inline-flex size-[18px] items-center justify-center rounded-md border transition-colors",
                selected
                  ? "border-[var(--office-primary)] bg-[var(--office-primary)] text-[var(--office-primary-fg)]"
                  : "border-[var(--office-hairline-strong)] bg-[var(--office-card)]"
              )}
            >
              {selected && <CheckIcon className="size-3 stroke-[2.5]" />}
            </span>
          </button>
        )}

        <button
          type="button"
          onClick={() => {
            if (isDir) {
              onOpenDir(entry.relativePath)
              return
            }
            if (!fileRef) return
            if (selectMode && onToggleSelect) {
              onToggleSelect(fileRef)
              return
            }
            onPreview(fileRef)
          }}
          className="flex min-w-0 flex-1 items-center gap-3 text-left max-sm:min-h-[44px]"
        >
          {isDir ? (
            <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-[var(--office-muted)] text-[var(--office-fg-secondary)]">
              <FolderIcon className="size-4" />
            </span>
          ) : entry.category === "image" ? (
            <OfficeLocalImageThumb
              folderId={folderId}
              relativePath={entry.relativePath}
              alt={entry.name}
              sizeBytes={entry.sizeBytes}
              small
            />
          ) : (
            <DocThumbSvg type={mapLocalThumbType(entry.category)} small />
          )}
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13.5px] font-medium text-[var(--office-fg)]">
              {entry.name}
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11.5px] text-[var(--office-fg-muted)] tabular-nums">
              {parentPathLabel && (
                <>
                  <span className="inline-flex max-w-[180px] items-center gap-1 truncate text-[var(--office-fg-secondary)]">
                    <FolderIcon className="size-3 shrink-0 opacity-70" />
                    <span className="truncate">{parentPathLabel}</span>
                  </span>
                  <span>·</span>
                </>
              )}
              <span>{isDir ? "文件夹" : formatOfficeFileSize(entry.sizeBytes ?? 0)}</span>
              {entry.modifiedAt && (
                <>
                  <span>·</span>
                  <span>{formatModifiedShort(entry.modifiedAt)}</span>
                </>
              )}
            </div>
          </div>
        </button>
      </div>

      {!isDir && fileRef && (
        <div
          className={cn(
            "flex shrink-0 items-center gap-1",
            selectMode
              ? "opacity-100"
              : "sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100"
          )}
        >
          <button
            type="button"
            aria-label={`预览 ${entry.name}`}
            title="预览"
            onClick={() => onPreview(fileRef)}
            className={cn(
              "inline-flex h-8 items-center gap-1 rounded-lg bg-[var(--office-secondary)] px-2.5 text-xs font-medium text-[var(--office-fg)] hover:bg-[var(--office-hover)]",
              selectMode ? "size-8 justify-center px-0 max-sm:size-11" : "hidden sm:inline-flex"
            )}
          >
            <EyeIcon className="size-3.5" />
            {!selectMode && <span>预览</span>}
          </button>

          {!selectMode && onLocateInDir && (
            <button
              type="button"
              aria-label="打开所在文件夹"
              title="打开所在文件夹"
              onClick={onLocateInDir}
              className="inline-flex size-8 items-center justify-center rounded-lg text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)] max-sm:size-11"
            >
              <FolderOpenIcon className="size-3.5" />
            </button>
          )}

          {!selectMode && canSend && (
            <button
              type="button"
              aria-label={`发给员工 ${entry.name}`}
              title="发给员工处理"
              onClick={() => onSend(fileRef)}
              className="inline-flex h-8 items-center gap-1 rounded-lg bg-[var(--office-primary)] px-2.5 text-xs font-medium text-[var(--office-primary-fg)] hover:opacity-90 max-sm:min-h-[44px] max-sm:min-w-[44px] max-sm:justify-center max-sm:bg-[var(--office-secondary)] max-sm:px-2 max-sm:text-[var(--office-fg)]"
            >
              <SendIcon className="size-3.5" />
              <span className="max-sm:hidden">发给员工</span>
            </button>
          )}
          {!selectMode && (
            <button
              type="button"
              aria-label={`下载 ${entry.name}`}
              title="下载原件"
              onClick={() => onDownload(entry)}
              className="hidden size-8 items-center justify-center rounded-lg text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)] sm:inline-flex"
            >
              <DownloadIcon className="size-3.5" />
            </button>
          )}
        </div>
      )}
    </div>
  )
}

export function LocalFolderConfirmDialogs({
  removeTarget,
  removing,
  onCloseRemove,
  onConfirmRemove,
  renameTarget,
  renameDraft,
  renaming,
  onRenameDraftChange,
  onCloseRename,
  onConfirmRename,
}: {
  removeTarget: OfficeLocalFolderItem | null
  removing: boolean
  onCloseRemove: () => void
  onConfirmRemove: () => void
  renameTarget: OfficeLocalFolderItem | null
  renameDraft: string
  renaming: boolean
  onRenameDraftChange: (value: string) => void
  onCloseRename: () => void
  onConfirmRename: () => void
}) {
  return (
    <>
      <AlertDialog open={Boolean(removeTarget)} onOpenChange={(o) => !removing && !o && onCloseRemove()}>
        <AlertDialogContent disableBlur className="bg-[var(--office-card)] text-[var(--office-fg)]">
          <AlertDialogHeader>
            <AlertDialogTitle>解除「{removeTarget?.alias}」关联？</AlertDialogTitle>
            <AlertDialogDescription>
              仅从办公模式列表中移除该入口，不会删除或修改磁盘上的任何文件。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="border-[var(--office-hairline)] bg-[var(--office-muted)]/60">
            <AlertDialogCancel disabled={removing} className="max-sm:min-h-[44px]">
              取消
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={removing}
              onClick={onConfirmRemove}
              className="border border-[var(--office-hairline)] bg-[var(--office-secondary)] text-[var(--office-fg)] hover:bg-[var(--office-hover)] max-sm:min-h-[44px]"
            >
              {removing ? "移除中…" : "解除关联"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={Boolean(renameTarget)} onOpenChange={(o) => !renaming && !o && onCloseRename()}>
        <AlertDialogContent disableBlur className="bg-[var(--office-card)] text-[var(--office-fg)]">
          <AlertDialogHeader>
            <AlertDialogTitle>修改显示名称</AlertDialogTitle>
            <AlertDialogDescription>仅更改列表展示名称，不会重命名磁盘文件夹。</AlertDialogDescription>
          </AlertDialogHeader>
          <input
            value={renameDraft}
            maxLength={40}
            onChange={(e) => onRenameDraftChange(e.target.value)}
            className="h-9 rounded-lg border border-[var(--office-hairline)] bg-[var(--office-bg)] px-3 text-xs text-[var(--office-fg)] outline-none focus:border-[var(--office-vermilion)] max-sm:min-h-[44px]"
          />
          <AlertDialogFooter className="border-[var(--office-hairline)] bg-[var(--office-muted)]/60">
            <AlertDialogCancel disabled={renaming} className="max-sm:min-h-[44px]">
              取消
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={renaming || !renameDraft.trim()}
              onClick={onConfirmRename}
              className="max-sm:min-h-[44px]"
            >
              {renaming ? "保存中…" : "保存"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

export function LocalFolderNavigationChrome({
  folders,
  activeFolder,
  activeFolderId,
  maxFolders,
  mobilePickerOpen,
  onMobilePickerOpenChange,
  onOpenAdd,
  onSelectFolder,
  onRenameFolder,
  onRemoveFolder,
}: {
  folders: OfficeLocalFolderItem[]
  activeFolder: OfficeLocalFolderItem | null
  activeFolderId: string
  maxFolders: number
  mobilePickerOpen: boolean
  onMobilePickerOpenChange: (open: boolean) => void
  onOpenAdd: () => void
  onSelectFolder: (folderId: string) => void
  onRenameFolder: (folder: OfficeLocalFolderItem) => void
  onRemoveFolder: (folder: OfficeLocalFolderItem) => void
}) {
  return (
    <>
      <div className="flex items-center gap-2 sm:hidden">
        <button
          type="button"
          onClick={() => onMobilePickerOpenChange(true)}
          className="office-card-surface flex min-h-[44px] min-w-0 flex-1 items-center justify-between gap-2 rounded-2xl px-3.5 text-left"
        >
          <span className="flex min-w-0 items-center gap-2">
            <FolderIcon className="size-4 shrink-0 text-[var(--office-vermilion)]" />
            <span className="truncate text-[13px] font-semibold text-[var(--office-fg)]">
              {activeFolder?.alias || "选择文件夹"}
            </span>
          </span>
          <ChevronDownIcon className="size-4 shrink-0 text-[var(--office-fg-muted)]" />
        </button>
        <button
          type="button"
          aria-label="添加本地文件夹"
          onClick={onOpenAdd}
          className="inline-flex size-11 shrink-0 items-center justify-center rounded-2xl bg-[var(--office-primary)] text-[var(--office-primary-fg)]"
        >
          <FolderPlusIcon className="size-4" />
        </button>
      </div>

      <aside className="hidden w-[228px] shrink-0 flex-col gap-2 rounded-2xl border border-[var(--office-hairline)] bg-[var(--office-muted)]/55 p-2.5 sm:flex">
        <div className="flex items-center justify-between px-1.5 py-0.5">
          <span className="text-[11px] font-semibold text-[var(--office-fg-muted)] tabular-nums">
            已添加 {folders.length}/{maxFolders}
          </span>
          <button
            type="button"
            onClick={onOpenAdd}
            className="inline-flex h-7 items-center gap-1 rounded-full bg-[var(--office-secondary)] px-2.5 text-[11px] font-medium text-[var(--office-fg)] hover:bg-[var(--office-hover)]"
          >
            <FolderPlusIcon className="size-3" />
            <span>添加</span>
          </button>
        </div>
        <LocalFolderListItems
          folders={folders}
          activeFolderId={activeFolderId}
          onSelect={onSelectFolder}
          onRename={onRenameFolder}
          onRemove={onRemoveFolder}
        />
      </aside>

      <Sheet open={mobilePickerOpen} onOpenChange={onMobilePickerOpenChange}>
        <SheetContent
          disableBlur
          side="bottom"
          className="rounded-t-[var(--radius-2xl)] bg-[var(--office-card)] px-3 pt-2 pb-6 text-[var(--office-fg)]"
        >
          <div className="mx-auto mb-2 h-1 w-9 rounded-full bg-[var(--office-hairline-strong)]" />
          <SheetHeader className="pb-2 text-left">
            <SheetTitle className="text-sm font-semibold">切换本地文件夹</SheetTitle>
            <SheetDescription className="sr-only">选择已关联的只读本地文件夹</SheetDescription>
          </SheetHeader>
          <div className="max-h-[55vh] overflow-y-auto">
            <LocalFolderListItems
              folders={folders}
              activeFolderId={activeFolderId}
              compact
              onSelect={onSelectFolder}
              onRename={(folder) => {
                onMobilePickerOpenChange(false)
                onRenameFolder(folder)
              }}
              onRemove={(folder) => {
                onMobilePickerOpenChange(false)
                onRemoveFolder(folder)
              }}
            />
          </div>
        </SheetContent>
      </Sheet>
    </>
  )
}

export function LocalFolderUnavailableCard({
  message,
  onRetry,
  onRemove,
}: {
  message: string
  onRetry: () => void
  onRemove?: () => void
}) {
  return (
    <div className="office-card-surface flex flex-col items-center gap-2.5 rounded-2xl px-6 py-12 text-center">
      <AlertCircleIcon className="size-6 text-[var(--warning-foreground)]" />
      <div className="text-sm font-medium text-[var(--office-fg)]">暂无法访问该文件夹</div>
      <p className="max-w-[320px] text-xs text-[var(--office-fg-muted)]">{message}</p>
      <div className="flex items-center gap-2 pt-1">
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex h-8 items-center rounded-full bg-[var(--office-secondary)] px-4 text-xs font-medium text-[var(--office-fg)] hover:bg-[var(--office-hover)] max-sm:min-h-[44px]"
        >
          重试
        </button>
        {onRemove && (
          <button
            type="button"
            onClick={onRemove}
            className="inline-flex h-8 items-center rounded-full bg-[var(--office-vermilion-soft)] px-4 text-xs font-medium text-[var(--office-vermilion)] max-sm:min-h-[44px]"
          >
            解除关联
          </button>
        )}
      </div>
    </div>
  )
}
