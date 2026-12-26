import * as React from "react"
import {
  AlertCircleIcon,
  ArrowUpIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  FolderIcon,
  FolderOutputIcon,
  FolderPlusIcon,
  InfoIcon,
} from "lucide-react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { OfficeLocalFolderDialog } from "@/office/local-folders/office-local-folder-dialog"
import {
  archiveDeliverablesToLocalFolder,
  extractLocalFolderErrorMessage,
  fetchOfficeLocalEntries,
  fetchOfficeLocalFolders,
  type OfficeLocalArchiveResultItem,
  type OfficeLocalBreadcrumb,
  type OfficeLocalEntryItem,
  type OfficeLocalFolderItem,
} from "@/office/local-folders/office-local-folders-api"
import { cn } from "@/lib/utils"

export interface ArchiveTargetArtifact {
  id: string
  title: string
}

export interface OfficeArchiveDialogProps {
  open: boolean
  artifacts: ArchiveTargetArtifact[]
  onOpenChange: (open: boolean) => void
  onSaved?: (info: {
    folderId: string
    folderAlias: string
    targetPath: string
    savedCount: number
    renamedNames: string[]
  }) => void
  onJumpToFolder?: (folderId: string, targetPath: string) => void
}

/**
 * 「保存到本地文件夹」目标选择与归档结果弹窗（Dialog disableBlur）：
 * - 仅列已绑定目录与子目录（失联禁选），零文件干扰；
 * - 未绑定时引导一键添加并自动回到保存态；
 * - 支持同名自动避让回显，以及批量部分/全部失败原位汇总与重试未保存项。
 */
export default function OfficeArchiveDialog({
  open,
  artifacts,
  onOpenChange,
  onSaved,
  onJumpToFolder,
}: OfficeArchiveDialogProps) {
  const [folders, setFolders] = React.useState<OfficeLocalFolderItem[]>([])
  const [maxFolders, setMaxFolders] = React.useState(24)
  const [loadingFolders, setLoadingFolders] = React.useState(false)
  const [selectedFolderId, setSelectedFolderId] = React.useState("")
  const [targetPath, setTargetPath] = React.useState("")
  const [breadcrumbs, setBreadcrumbs] = React.useState<OfficeLocalBreadcrumb[]>([])
  const [subDirs, setSubDirs] = React.useState<OfficeLocalEntryItem[]>([])
  const [loadingDirs, setLoadingDirs] = React.useState(false)
  const [dirError, setDirError] = React.useState("")
  const [expandList, setExpandList] = React.useState(false)
  const [addOpen, setAddOpen] = React.useState(false)

  const [saving, setSaving] = React.useState(false)
  const [resultSummary, setResultSummary] = React.useState<{
    savedCount: number
    failedItems: OfficeLocalArchiveResultItem[]
    folderAlias: string
    folderId: string
    targetPath: string
  } | null>(null)

  const dirsAbortRef = React.useRef<AbortController | null>(null)

  const loadFolders = React.useCallback(async (preferId?: string) => {
    setLoadingFolders(true)
    try {
      const res = await fetchOfficeLocalFolders()
      setFolders(res.folders)
      setMaxFolders(res.maxFolders)
      setSelectedFolderId((prev) => {
        if (preferId && res.folders.some((f) => f.folderId === preferId && f.status === "available")) {
          return preferId
        }
        if (prev && res.folders.some((f) => f.folderId === prev && f.status === "available")) {
          return prev
        }
        return res.folders.find((f) => f.status === "available")?.folderId ?? ""
      })
    } catch (err) {
      setDirError(extractLocalFolderErrorMessage(err, "无法读取已关联的文件夹"))
    } finally {
      setLoadingFolders(false)
    }
  }, [])

  React.useEffect(() => {
    if (!open) {
      dirsAbortRef.current?.abort()
      setResultSummary(null)
      setExpandList(false)
      setDirError("")
      return
    }
    void loadFolders()
  }, [open, loadFolders])

  React.useEffect(() => {
    if (!open || !selectedFolderId) {
      setSubDirs([])
      setBreadcrumbs([])
      return
    }
    dirsAbortRef.current?.abort()
    const ac = new AbortController()
    dirsAbortRef.current = ac
    setLoadingDirs(true)
    setDirError("")
    void fetchOfficeLocalEntries(
      selectedFolderId,
      { path: targetPath, category: "all", sort: "name", order: "asc", page: 1, pageSize: 200 },
      ac.signal
    )
      .then((res) => {
        if (ac.signal.aborted) return
        setBreadcrumbs(res.breadcrumbs.filter((b) => Boolean(b.path)))
        setSubDirs(res.entries.filter((e) => e.kind === "dir"))
      })
      .catch((err) => {
        if (ac.signal.aborted) return
        setSubDirs([])
        setDirError(extractLocalFolderErrorMessage(err, "无法读取子文件夹"))
      })
      .finally(() => {
        if (!ac.signal.aborted) setLoadingDirs(false)
      })
    return () => ac.abort()
  }, [open, selectedFolderId, targetPath])

  const selectedFolder = folders.find((f) => f.folderId === selectedFolderId) ?? null
  const finalLabel =
    breadcrumbs.length > 0
      ? breadcrumbs[breadcrumbs.length - 1]!.name
      : selectedFolder?.alias || "所选目录"

  const runArchive = async (idsToSave: string[]) => {
    if (!selectedFolderId || idsToSave.length === 0 || saving) return
    setSaving(true)
    try {
      const res = await archiveDeliverablesToLocalFolder({
        folderId: selectedFolderId,
        targetPath,
        artifactIds: idsToSave,
      })
      const failedItems = res.results.filter((r) => !r.ok)
      const renamedNames = res.results
        .filter((r) => r.ok && r.renamed && r.savedFileName)
        .map((r) => r.savedFileName!)
      const alias = res.folderAlias || selectedFolder?.alias || "本地文件夹"
      const fullLabel =
        breadcrumbs.length > 0
          ? `${alias} / ${breadcrumbs.map((b) => b.name).join(" / ")}`
          : alias

      if (failedItems.length === 0) {
        onSaved?.({
          folderId: selectedFolderId,
          folderAlias: alias,
          targetPath,
          savedCount: res.savedCount,
          renamedNames,
        })
        const title =
          renamedNames.length === 1 && res.savedCount === 1
            ? `已保存（为保护原文件，已自动存为「${renamedNames[0]}」）`
            : `已保存 ${res.savedCount} 份成果至「${fullLabel}」`
        toast.add({
          title,
          type: "success",
          ...(onJumpToFolder
            ? {
                actionProps: {
                  children: "去查看",
                  onClick: () => onJumpToFolder(selectedFolderId, targetPath),
                },
              }
            : {}),
        })
        onOpenChange(false)
        return
      }

      setResultSummary({
        savedCount: res.savedCount,
        failedItems,
        folderAlias: alias,
        folderId: selectedFolderId,
        targetPath,
      })
    } catch (err) {
      toast.add({
        title: extractLocalFolderErrorMessage(err, "保存失败，请检查目录权限后重试"),
        type: "warning",
      })
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (saving) return
          onOpenChange(next)
        }}
      >
        <DialogContent
          disableBlur
          className="max-h-[90dvh] overflow-y-auto bg-[var(--office-card)] text-[var(--office-fg)] ring-[var(--office-hairline)] sm:max-w-[520px]"
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FolderOutputIcon className="size-4 text-[var(--office-vermilion)]" />
              <span>
                {resultSummary
                  ? `已保存 ${resultSummary.savedCount} 份，${resultSummary.failedItems.length} 份未保存`
                  : "保存到本地文件夹"}
              </span>
            </DialogTitle>
            {!resultSummary && (
              <DialogDescription className="text-[var(--office-fg-secondary)]">
                <button
                  type="button"
                  onClick={() => setExpandList((v) => !v)}
                  className="inline-flex items-center gap-1 hover:text-[var(--office-fg)] max-sm:min-h-[44px]"
                >
                  <span>将保存 {artifacts.length} 份成果</span>
                  <ChevronDownIcon
                    className={cn("size-3.5 transition-transform", expandList && "rotate-180")}
                  />
                </button>
              </DialogDescription>
            )}
          </DialogHeader>

          {expandList && !resultSummary && (
            <div className="max-h-28 overflow-y-auto rounded-xl bg-[var(--office-muted)] px-3 py-2 text-xs text-[var(--office-fg-secondary)]">
              {artifacts.map((a) => (
                <div key={a.id} className="truncate py-0.5">
                  {a.title}
                </div>
              ))}
            </div>
          )}

          {resultSummary ? (
            <div className="flex flex-col gap-2">
              <div className="max-h-56 divide-y divide-[var(--office-hairline)] overflow-y-auto rounded-xl bg-[var(--office-muted)]">
                {resultSummary.failedItems.map((item) => (
                  <div key={item.artifactId} className="flex items-start gap-2 px-3 py-2.5 text-xs">
                    <AlertCircleIcon className="mt-0.5 size-4 shrink-0 text-[var(--warning-foreground)]" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium text-[var(--office-fg)]">
                        {item.displayTitle}
                      </div>
                      <div className="mt-0.5 text-[var(--office-fg-secondary)]">
                        {item.userMessage || "暂无法保存到该目录"}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              <DialogFooter className="border-[var(--office-hairline)] bg-[var(--office-muted)]/60">
                <button
                  type="button"
                  onClick={() => onOpenChange(false)}
                  className="inline-flex h-9 items-center justify-center rounded-full bg-[var(--office-secondary)] px-4 text-xs font-medium text-[var(--office-fg)] hover:bg-[var(--office-hover)] max-sm:min-h-[44px]"
                >
                  完成
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() =>
                    void runArchive(resultSummary.failedItems.map((f) => f.artifactId))
                  }
                  className="inline-flex h-9 items-center justify-center gap-1.5 rounded-full bg-[var(--office-primary)] px-4 text-xs font-semibold text-[var(--office-primary-fg)] hover:opacity-90 disabled:opacity-50 max-sm:min-h-[44px]"
                >
                  {saving && <Spinner className="size-3.5" />}
                  <span>重试未保存项</span>
                </button>
              </DialogFooter>
            </div>
          ) : loadingFolders ? (
            <div className="flex items-center justify-center gap-2 py-10 text-xs text-[var(--office-fg-muted)]">
              <Spinner className="size-4" />
              <span>正在读取文件夹…</span>
            </div>
          ) : folders.length === 0 ? (
            <div className="flex flex-col items-center gap-3 py-8 text-center">
              <FolderIcon className="size-8 text-[var(--office-fg-muted)]" />
              <p className="max-w-[280px] text-xs leading-relaxed text-[var(--office-fg-secondary)]">
                还没有可用的本地文件夹，添加后即可把成果直接存回电脑或共享盘。
              </p>
              <button
                type="button"
                onClick={() => setAddOpen(true)}
                className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--office-primary)] px-4 text-xs font-semibold text-[var(--office-primary-fg)] hover:opacity-90 max-sm:min-h-[44px]"
              >
                <FolderPlusIcon className="size-3.5" />
                <span>去添加本地文件夹</span>
              </button>
            </div>
          ) : (
            <>
              <div className="flex flex-col gap-2">
                <div className="flex flex-wrap gap-1.5">
                  {folders.map((folder) => {
                    const unavailable = folder.status === "unavailable"
                    const active = folder.folderId === selectedFolderId
                    return (
                      <button
                        key={folder.folderId}
                        type="button"
                        disabled={unavailable}
                        onClick={() => {
                          setSelectedFolderId(folder.folderId)
                          setTargetPath("")
                        }}
                        className={cn(
                          "inline-flex h-8 max-w-full items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-colors disabled:opacity-45 max-sm:min-h-[44px]",
                          active
                            ? "bg-[var(--office-vermilion-soft)] text-[var(--office-vermilion)] ring-1 ring-[var(--office-vermilion)]/40"
                            : "bg-[var(--office-secondary)] text-[var(--office-fg-secondary)] hover:bg-[var(--office-hover)]"
                        )}
                      >
                        <FolderIcon className="size-3.5 shrink-0" />
                        <span className="truncate">{folder.alias}</span>
                        {unavailable && (
                          <span className="shrink-0 text-[10px] text-[var(--warning-foreground)]">
                            暂不可用
                          </span>
                        )}
                      </button>
                    )
                  })}
                </div>

                {selectedFolder && (
                  <div className="flex items-center justify-between gap-2 rounded-xl bg-[var(--office-muted)] px-2.5 py-1.5 text-xs">
                    <div className="flex min-w-0 items-center gap-1 overflow-x-auto">
                      <button
                        type="button"
                        onClick={() => setTargetPath("")}
                        className={cn(
                          "shrink-0 rounded px-1.5 py-1 hover:bg-[var(--office-hover)] max-sm:min-h-[44px]",
                          !targetPath && "font-semibold text-[var(--office-fg)]"
                        )}
                      >
                        {selectedFolder.alias}
                      </button>
                      {breadcrumbs.map((bc, idx) => (
                        <React.Fragment key={bc.path}>
                          <ChevronRightIcon className="size-3 shrink-0 opacity-50" />
                          <button
                            type="button"
                            onClick={() => setTargetPath(bc.path)}
                            className={cn(
                              "max-w-[120px] shrink-0 truncate rounded px-1.5 py-1 hover:bg-[var(--office-hover)] max-sm:min-h-[44px]",
                              idx === breadcrumbs.length - 1 && "font-semibold text-[var(--office-fg)]"
                            )}
                          >
                            {bc.name}
                          </button>
                        </React.Fragment>
                      ))}
                    </div>
                    {targetPath && (
                      <button
                        type="button"
                        aria-label="返回上一级"
                        onClick={() => {
                          const idx = targetPath.lastIndexOf("/")
                          setTargetPath(idx > 0 ? targetPath.slice(0, idx) : "")
                        }}
                        className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg bg-[var(--office-card)] hover:bg-[var(--office-hover)] max-sm:size-11"
                      >
                        <ArrowUpIcon className="size-3.5" />
                      </button>
                    )}
                  </div>
                )}

                <div className="max-h-48 min-h-[120px] overflow-y-auto rounded-xl border border-[var(--office-hairline)] bg-[var(--office-bg)] p-1.5">
                  {loadingDirs ? (
                    <div className="flex items-center justify-center gap-2 py-8 text-xs text-[var(--office-fg-muted)]">
                      <Spinner className="size-3.5" />
                      <span>读取子目录…</span>
                    </div>
                  ) : dirError ? (
                    <div className="px-3 py-6 text-center text-xs text-[var(--warning-foreground)]">
                      {dirError}
                    </div>
                  ) : subDirs.length === 0 ? (
                    <div className="px-3 py-8 text-center text-xs text-[var(--office-fg-muted)]">
                      当前目录下没有子文件夹，将直接保存到这里
                    </div>
                  ) : (
                    subDirs.map((dir) => (
                      <button
                        key={dir.relativePath}
                        type="button"
                        onClick={() => setTargetPath(dir.relativePath)}
                        className="flex min-h-[38px] w-full items-center justify-between gap-2 rounded-lg px-2.5 text-left text-xs hover:bg-[var(--office-hover)] max-sm:min-h-[44px]"
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <FolderIcon className="size-3.5 shrink-0 text-[var(--office-fg-secondary)]" />
                          <span className="truncate font-medium text-[var(--office-fg)]">
                            {dir.name}
                          </span>
                        </span>
                        <span className="shrink-0 text-[11px] text-[var(--office-fg-muted)]">
                          进入
                        </span>
                      </button>
                    ))
                  )}
                </div>

                <div className="flex items-center gap-1.5 px-1 text-[11.5px] text-[var(--office-fg-secondary)]">
                  <InfoIcon className="size-3.5 shrink-0 text-[var(--office-fg-muted)]" />
                  <span>同名文件将自动另存为新序号，绝不覆盖原文件。</span>
                </div>
              </div>

              <DialogFooter className="border-[var(--office-hairline)] bg-[var(--office-muted)]/60">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => onOpenChange(false)}
                  className="inline-flex h-9 items-center justify-center rounded-full bg-[var(--office-secondary)] px-4 text-xs font-medium text-[var(--office-fg)] hover:bg-[var(--office-hover)] disabled:opacity-50 max-sm:min-h-[44px]"
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={!selectedFolderId || saving || Boolean(dirError)}
                  onClick={() => void runArchive(artifacts.map((a) => a.id))}
                  className="inline-flex h-9 items-center justify-center gap-1.5 rounded-full bg-[var(--office-primary)] px-4 text-xs font-semibold text-[var(--office-primary-fg)] hover:opacity-90 disabled:opacity-50 max-sm:min-h-[44px]"
                >
                  {saving && <Spinner className="size-3.5" />}
                  <span className="max-w-[200px] truncate">保存到「{finalLabel}」</span>
                </button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      <OfficeLocalFolderDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        maxFolders={maxFolders}
        currentCount={folders.length}
        onBound={(folder) => {
          setFolders((prev) =>
            prev.some((f) => f.folderId === folder.folderId) ? prev : [...prev, folder]
          )
          setSelectedFolderId(folder.folderId)
          setTargetPath("")
        }}
      />
    </>
  )
}
