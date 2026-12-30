import * as React from "react"
import { CheckSquareIcon, FileUpIcon, SearchIcon } from "lucide-react"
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
import { Spinner } from "@/components/ui/spinner"
import { TrailSegmented } from "@/components/ui/trail-segmented"
import { NumberFlowMetric } from "@/components/ui/motion/number-flow-metric"
import { toast } from "@/components/ui/toast"
import type { OfficeTagCount } from "@/office/office-api"
import {
  fileToBase64,
  formatOfficeFileSize,
  isIngestableOfficeFile,
  triggerOfficeBlobDownload,
} from "@/office/office-attachments"
import { DocThumbSvg, type OfficeDocThumbType } from "@/office/office-artwork"
import { OfficeEmptyState } from "@/office/office-empty-state"
import {
  formatOfficeTimeGroup,
  type OfficeDeliverableHandoffPayload,
} from "@/office/office-handoff-types"
import { useBuiltinCapabilityEnabled } from "@/components/plugins/builtin-tool-slots"
import { OfficeBatchActionBar } from "@/office/local-folders/office-batch-action-bar"
import {
  DELIVERABLES_ZIP_MAX_FILES,
  DELIVERABLES_ZIP_MAX_RAW_BYTES,
  downloadAndSaveDeliverablesZip,
} from "@/office/local-folders/office-deliverables-zip-api"
import type { ArchiveTargetArtifact } from "@/office/local-folders/office-archive-dialog"
import type { LocalFoldersInitialTarget } from "@/office/local-folders/office-local-folders-view"
import {
  downloadOfficeDeliverableBlob,
  fetchOfficeDeliverables,
  fetchOfficeDeliverableVersions,
  fetchOfficePreviewImageBlob,
  ingestOfficeDeliverable,
  setOfficeDeliverableStarred,
  updateOfficeDeliverableTags,
  type OfficeDeliverableVersion,
} from "@/office/office-sprint2-api"
import {
  OfficeDeliverablePreviewStage,
  type OfficePreviewTabItem,
} from "@/office/preview/office-deliverable-preview-stage"
import {
  AssetImageCard,
  AssetListRow,
  type OfficeAssetItem,
} from "@/office/views/office-assets-items"
import { cn } from "@/lib/utils"

const LazyOfficeLocalFoldersView = React.lazy(
  () => import("@/office/local-folders/office-local-folders-view")
)
const LazyOfficeArchiveDialog = React.lazy(
  () => import("@/office/local-folders/office-archive-dialog")
)

const GENERIC_BOT_LABELS = new Set([
  ["数字员工", "产物"].join(""),
  ["智能体", "产出"].join(""),
  ["智能体", "生成"].join(""),
  "数字员工",
])

function normalizeOwnerName(raw?: string): string | undefined {
  const cleaned = String(raw ?? "").trim()
  if (!cleaned || GENERIC_BOT_LABELS.has(cleaned)) return undefined
  return cleaned
}

type AssetCategory = "all" | "doc" | "sheet" | "ppt" | "image" | "starred"

/** 图片相册真实缩略图（经鉴权 Blob 转 ObjectURL，卸载即回收） */
function AssetThumbImage({ artifactId, alt }: { artifactId: string; alt: string }) {
  const [url, setUrl] = React.useState("")

  React.useEffect(() => {
    const controller = new AbortController()
    let objectUrl = ""
    void fetchOfficePreviewImageBlob(artifactId, "thumb", controller.signal)
      .then((blob) => {
        if (controller.signal.aborted || !blob || blob.size === 0) return
        objectUrl = URL.createObjectURL(blob)
        setUrl(objectUrl)
      })
      .catch(() => {})
    return () => {
      controller.abort()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [artifactId])

  if (!url) {
    return (
      <div className="flex aspect-[16/10] w-full items-center justify-center bg-[var(--office-muted)]">
        <DocThumbSvg type="image" />
      </div>
    )
  }
  return (
    <div className="aspect-[16/10] w-full overflow-hidden bg-[var(--office-muted)]">
      <img src={url} alt={alt} loading="lazy" className="h-full w-full object-cover" />
    </div>
  )
}

/**
 * 视图 D：零文件夹真实成果库（支持多选归档存回本地、流式 ZIP 打包下载与本地文件夹直连 Tab）。
 */
export function OfficeAssetsView({
  onOpenWorkspace,
  onOpenPrompts,
  onHandoff,
  onOpenChannelSettings,
}: {
  onOpenWorkspace?: () => void
  onOpenPrompts?: () => void
  onHandoff?: (payload: OfficeDeliverableHandoffPayload) => void
  onOpenChannelSettings?: () => void
}) {
  void onOpenWorkspace
  const [sourceTab, setSourceTab] = React.useState<"deliverables" | "local">("deliverables")
  const localFoldersEnabled = useBuiltinCapabilityEnabled("builtin.office-local-folders", "office")
  const templatesEnabled = useBuiltinCapabilityEnabled("builtin.office-templates", "office")
  const previewEnabled = useBuiltinCapabilityEnabled("builtin.office-preview", "office")
  const effectiveOpenPrompts = templatesEnabled ? onOpenPrompts : undefined

  React.useEffect(() => {
    if (!localFoldersEnabled && sourceTab === "local") {
      setSourceTab("deliverables")
    }
  }, [localFoldersEnabled, sourceTab])
  const [localJumpTarget, setLocalJumpTarget] = React.useState<LocalFoldersInitialTarget | null>(null)
  const [assets, setAssets] = React.useState<OfficeAssetItem[]>([])
  const [availableTags, setAvailableTags] = React.useState<OfficeTagCount[]>([])
  const [activeTag, setActiveTag] = React.useState("")
  const [loading, setLoading] = React.useState(true)
  const [uploading, setUploading] = React.useState(false)
  const [query, setQuery] = React.useState("")
  const [debouncedQuery, setDebouncedQuery] = React.useState("")
  const [cat, setCat] = React.useState<AssetCategory>("all")

  const [selectMode, setSelectMode] = React.useState(false)
  const [selectedIds, setSelectedIds] = React.useState<Set<string>>(() => new Set())
  const [archiveTargets, setArchiveTargets] = React.useState<ArchiveTargetArtifact[]>([])
  const [archiveOpen, setArchiveOpen] = React.useState(false)
  const [zipBusy, setZipBusy] = React.useState(false)
  const [zipProgress, setZipProgress] = React.useState(0)

  React.useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query), 250)
    return () => window.clearTimeout(timer)
  }, [query])

  const [expandedId, setExpandedId] = React.useState<string | null>(null)
  const [remoteVersions, setRemoteVersions] = React.useState<Record<string, OfficeDeliverableVersion[]>>({})
  const [previewItem, setPreviewItem] = React.useState<OfficePreviewTabItem | null>(null)
  const [conflictAsset, setConflictAsset] = React.useState<OfficeAssetItem | null>(null)
  const uploadRef = React.useRef<HTMLInputElement | null>(null)
  const zipAbortRef = React.useRef<AbortController | null>(null)

  React.useEffect(() => () => zipAbortRef.current?.abort(), [])

  const loadDeliverables = React.useCallback(async () => {
    setLoading(true)
    try {
      const page = await fetchOfficeDeliverables({
        q: debouncedQuery || undefined,
        category: cat === "starred" ? "all" : cat,
        tag: activeTag || undefined,
        starredOnly: cat === "starred",
        page: 1,
        pageSize: 40,
      })
      const items = page?.items ?? []
      if (page?.availableTags) setAvailableTags(page.availableTags)
      setAssets(
        items.map((it) => ({
          id: it.artifactId,
          groupId: it.versionGroupId,
          versionNum: it.versionNum,
          versionCount: it.versionCount,
          title: it.displayTitle,
          ext: it.ext,
          sizeBytes: it.sizeBytes,
          type:
            it.category === "sheet" || it.category === "ppt" || it.category === "image"
              ? it.category
              : "doc",
          version: it.versionLabel || `v${it.versionNum}`,
          ownerName: normalizeOwnerName(it.sourceBotName),
          timeGroup: formatOfficeTimeGroup(it.timeGroup || (it.updatedAt ? it.updatedAt.slice(0, 10) : "")),
          sizeLabel: it.sizeBytes ? formatOfficeFileSize(it.sizeBytes) : "",
          meta: it.sizeBytes
            ? formatOfficeFileSize(it.sizeBytes)
            : it.snippetPreview && !it.snippetPreview.includes(it.displayTitle)
              ? it.snippetPreview
              : "文件",
          starred: it.isStarred,
          projectTags: it.projectTags ?? [],
        }))
      )
    } finally {
      setLoading(false)
    }
  }, [cat, debouncedQuery, activeTag])

  React.useEffect(() => {
    void loadDeliverables()
  }, [loadDeliverables])

  const openPreview = (item: {
    id: string
    groupId?: string
    versionNum?: number
    versionCount?: number
    title: string
    type: OfficeDocThumbType
    version: string
    ownerName?: string
    ext?: string
    sizeBytes?: number
    projectTags?: string[]
  }) => {
    setPreviewItem({
      id: item.id,
      versionGroupId: item.groupId,
      versionNum: item.versionNum,
      versionCount: item.versionCount,
      label: item.title,
      title: item.title,
      type: item.type,
      version: item.version,
      ownerName: item.ownerName,
      ext: item.ext,
      sizeBytes: item.sizeBytes,
      projectTags: item.projectTags ?? [],
    })
  }

  const clearAssetSelection = React.useCallback(() => {
    setSelectedIds(new Set())
    setSelectMode(false)
  }, [])

  const toggleSelectAsset = React.useCallback((id: string) => {
    setSelectMode(true)
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) {
        next.delete(id)
        if (next.size === 0) setSelectMode(false)
        return next
      }
      if (next.size >= DELIVERABLES_ZIP_MAX_FILES) {
        toast.add({ title: `一次最多选择 ${DELIVERABLES_ZIP_MAX_FILES} 份成果`, type: "info" })
        return prev
      }
      next.add(id)
      return next
    })
  }, [])

  const selectedAssets = React.useMemo(
    () => assets.filter((a) => selectedIds.has(a.id)),
    [assets, selectedIds]
  )
  const selectedTotalBytes = React.useMemo(
    () => selectedAssets.reduce((sum, a) => sum + (a.sizeBytes ?? 0), 0),
    [selectedAssets]
  )
  const zipOverLimit =
    selectedAssets.length > DELIVERABLES_ZIP_MAX_FILES ||
    selectedTotalBytes > DELIVERABLES_ZIP_MAX_RAW_BYTES
  const allPageSelected =
    assets.length > 0 &&
    assets.slice(0, DELIVERABLES_ZIP_MAX_FILES).every((a) => selectedIds.has(a.id))

  const handleToggleSelectAll = () => {
    if (allPageSelected) {
      clearAssetSelection()
      return
    }
    const next = new Set<string>()
    for (const a of assets) {
      if (next.size >= DELIVERABLES_ZIP_MAX_FILES) break
      next.add(a.id)
    }
    if (assets.length > DELIVERABLES_ZIP_MAX_FILES) {
      toast.add({
        title: `单次最多选择 ${DELIVERABLES_ZIP_MAX_FILES} 份，已为你选中前 ${DELIVERABLES_ZIP_MAX_FILES} 份`,
        type: "info",
      })
    }
    setSelectedIds(next)
    setSelectMode(next.size > 0)
  }

  const openArchiveModal = (targets: ArchiveTargetArtifact[]) => {
    if (targets.length === 0) return
    setArchiveTargets(targets)
    setArchiveOpen(true)
  }

  const handleZipDownload = async () => {
    if (zipBusy || selectedAssets.length === 0 || zipOverLimit) return
    zipAbortRef.current?.abort()
    const ac = new AbortController()
    zipAbortRef.current = ac
    setZipBusy(true)
    setZipProgress(0)
    try {
      const prepared = await downloadAndSaveDeliverablesZip({
        artifactIds: selectedAssets.map((a) => a.id),
        signal: ac.signal,
        onProgress: (pct) => setZipProgress(pct),
      })
      toast.add({
        title: `已开始下载「${prepared.fileName}」（${prepared.fileCount} 份）`,
        type: "success",
      })
    } catch (err) {
      if (!ac.signal.aborted) {
        toast.add({
          title: err instanceof Error ? err.message : "打包下载失败，请稍后重试",
          type: "warning",
        })
      }
    } finally {
      setZipBusy(false)
      setZipProgress(0)
    }
  }

  const handleJumpToLocalFolder = (folderId: string, targetPath: string) => {
    setPreviewItem(null)
    clearAssetSelection()
    setLocalJumpTarget({ folderId, path: targetPath, seq: Date.now() })
    setSourceTab("local")
  }

  const handleUpdateTags = async (artifactId: string, nextTags: string[]) => {
    const prevAssets = assets
    const prevPreview = previewItem
    setAssets((prev) =>
      prev.map((a) => (a.id === artifactId ? { ...a, projectTags: nextTags } : a))
    )
    if (previewItem?.id === artifactId) {
      setPreviewItem({ ...previewItem, projectTags: nextTags })
    }
    try {
      const res = await updateOfficeDeliverableTags(artifactId, nextTags)
      if (!res) throw new Error("更新失败")
      setAvailableTags(res.availableTags)
      if (activeTag && !res.availableTags.some((t) => t.tag.toLowerCase() === activeTag.toLowerCase())) {
        setActiveTag("")
      }
    } catch {
      setAssets(prevAssets)
      setPreviewItem(prevPreview)
      toast.add({ title: "更新标签失败，已恢复", type: "warning" })
    }
  }

  const hasActiveFilters = Boolean(debouncedQuery.trim() || cat !== "all" || activeTag)

  const clearAllFilters = () => {
    setQuery("")
    setDebouncedQuery("")
    setCat("all")
    setActiveTag("")
  }

  const toggleStar = (item: OfficeAssetItem) => {
    const next = !item.starred
    setAssets((prev) => prev.map((a) => (a.id === item.id ? { ...a, starred: next } : a)))
    void setOfficeDeliverableStarred(item.id, next)
  }

  const handleToggleVersions = async (item: OfficeAssetItem) => {
    const nextId = expandedId === item.id ? null : item.id
    setExpandedId(nextId)
    if (nextId && !remoteVersions[item.groupId]) {
      const list = await fetchOfficeDeliverableVersions(item.groupId)
      setRemoteVersions((prev) => ({ ...prev, [item.groupId]: list }))
    }
  }

  const handleUploadFiles = async (files: File[]) => {
    if (files.length === 0) return
    setUploading(true)
    let uploaded = 0
    try {
      for (const file of files) {
        if (!isIngestableOfficeFile(file)) {
          toast.add({ title: `「${file.name}」暂不支持或超过 20 MB`, type: "warning" })
          continue
        }
        const contentBase64 = await fileToBase64(file)
        const item = await ingestOfficeDeliverable({
          fileName: file.name,
          contentBase64,
          sourceBotName: "本地上传",
        })
        if (item) uploaded += 1
      }
      if (uploaded > 0) {
        toast.add({ title: `已上传 ${uploaded} 份文件`, type: "success" })
        await loadDeliverables()
      }
    } catch {
      toast.add({ title: "上传失败，请稍后重试", type: "warning" })
    } finally {
      setUploading(false)
    }
  }

  const handleDownloadById = async (artifactId: string, title: string, ext?: string) => {
    try {
      const blob = await downloadOfficeDeliverableBlob(artifactId)
      const fileName =
        ext && !title.toLowerCase().endsWith(`.${ext.toLowerCase()}`)
          ? `${title}.${ext}`
          : title
      triggerOfficeBlobDownload(blob, fileName)
    } catch {
      toast.add({ title: "下载原件失败，请稍后重试", type: "warning" })
    }
  }

  return (
    <div
      data-office-slot="office-assets"
      className={cn(
        "mx-auto flex w-full max-w-[960px] flex-col gap-5",
        sourceTab === "deliverables" && selectedIds.size > 0 && "pb-24"
      )}
    >
      <input
        ref={uploadRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? [])
          e.target.value = ""
          void handleUploadFiles(files)
        }}
      />

      {localFoldersEnabled && (
        <TrailSegmented<"deliverables" | "local">
          aria-label="文件来源"
          layoutId="office-assets-source"
          value={sourceTab}
          onValueChange={(next) => {
            setSourceTab(next)
            if (next !== "deliverables") clearAssetSelection()
          }}
          options={[
            { value: "deliverables", label: "成果库" },
            { value: "local", label: "本地文件夹" },
          ]}
        />
      )}

      {localFoldersEnabled && sourceTab === "local" ? (
        <React.Suspense fallback={<div className="office-card-surface flex items-center justify-center gap-2 rounded-2xl py-16 text-xs text-[var(--office-fg-muted)]"><Spinner className="size-4" /><span>正在打开本地文件夹…</span></div>}>
          <LazyOfficeLocalFoldersView onHandoff={onHandoff} initialTarget={localJumpTarget} />
        </React.Suspense>
      ) : (
        <>
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="office-card-surface flex min-w-[200px] flex-1 items-center gap-2.5 rounded-2xl px-3.5 py-2.5 max-sm:min-h-[44px] max-sm:py-0">
                <SearchIcon className="size-4 shrink-0 text-[var(--office-fg-muted)]" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="搜索文件名称或内容…"
                  className="h-full min-h-[44px] w-full bg-transparent text-sm outline-none placeholder:text-[var(--office-fg-muted)] sm:min-h-0"
                />
              </div>
              {assets.length > 0 && (
                <button
                  type="button"
                  aria-pressed={selectMode}
                  onClick={() => (selectMode ? clearAssetSelection() : setSelectMode(true))}
                  className={cn(
                    "inline-flex h-10 shrink-0 items-center justify-center gap-1 rounded-full px-3.5 text-xs font-medium transition-colors max-sm:min-h-[44px]",
                    selectMode
                      ? "bg-[var(--office-vermilion-soft)] text-[var(--office-vermilion)]"
                      : "bg-[var(--office-secondary)] text-[var(--office-fg)] hover:bg-[var(--office-hover)]"
                  )}
                >
                  <CheckSquareIcon className="size-3.5" />
                  <span>{selectMode ? "完成" : "多选"}</span>
                </button>
              )}
              {effectiveOpenPrompts && (
                <button
                  type="button"
                  onClick={effectiveOpenPrompts}
                  className="inline-flex h-10 shrink-0 items-center justify-center rounded-full bg-[var(--office-muted)] px-3.5 text-xs font-medium text-[var(--office-fg)] transition-colors hover:bg-[var(--office-hover)] max-sm:min-h-[44px]"
                >
                  提示词库
                </button>
              )}
              <button
                type="button"
                disabled={uploading}
                onClick={() => uploadRef.current?.click()}
                className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-full bg-[var(--office-primary)] px-4 text-xs font-semibold text-[var(--office-primary-fg)] disabled:opacity-50 max-sm:min-h-[44px]"
              >
                <FileUpIcon className="size-3.5" />
                <span>{uploading ? "上传中…" : "上传文件"}</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-0.5 rounded-[12px] bg-[var(--surface-well)] p-[3px] shadow-[var(--rc-elev-well)]">
                {(
                  [
                    { id: "all", label: "全部" },
                    { id: "doc", label: "文档" },
                    { id: "sheet", label: "表格" },
                    { id: "ppt", label: "演示稿" },
                    { id: "image", label: "图片相册" },
                    { id: "starred", label: "星标" },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={cat === opt.id}
                    onClick={() => setCat(opt.id)}
                    className={cn(
                      "rounded-[9px] px-3 py-1.5 text-xs font-medium transition-[color,background-color,box-shadow,transform] duration-[var(--rc-motion-micro)] active:scale-[0.975] motion-reduce:transition-none motion-reduce:active:scale-100 max-sm:min-h-[44px]",
                      cat === opt.id
                        ? "bg-[var(--surface-l3)] bg-[image:var(--surface-l3-bg)] font-semibold text-foreground shadow-[var(--rc-elev-l3)]"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <span className="inline-flex items-baseline gap-1 text-xs text-[var(--office-fg-muted)] tabular-nums">
                <span>共</span>
                <NumberFlowMetric value={assets.length} />
                <span>份文件</span>
              </span>
            </div>

            {availableTags.length > 0 && (
              <div aria-label="项目标签筛选" className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                <button
                  type="button"
                  onClick={() => setActiveTag("")}
                  className={cn(
                    "shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium whitespace-nowrap transition-colors max-sm:min-h-[44px]",
                    !activeTag
                      ? "bg-[var(--office-vermilion-soft)] text-[var(--office-vermilion)]"
                      : "bg-[var(--office-muted)] text-[var(--office-fg-secondary)] hover:bg-[var(--office-hover)] hover:text-[var(--office-fg)]"
                  )}
                >
                  全部项目
                </button>
                {availableTags.map((entry) => {
                  const active = activeTag.toLowerCase() === entry.tag.toLowerCase()
                  return (
                    <button
                      key={entry.tag}
                      type="button"
                      onClick={() => setActiveTag(active ? "" : entry.tag)}
                      className={cn(
                        "inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium whitespace-nowrap transition-colors tabular-nums max-sm:min-h-[44px]",
                        active
                          ? "bg-[var(--office-vermilion-soft)] text-[var(--office-vermilion)]"
                          : "bg-[var(--office-muted)] text-[var(--office-fg-secondary)] hover:bg-[var(--office-hover)] hover:text-[var(--office-fg)]"
                      )}
                    >
                      <span>
                        <span className="mr-0.5 opacity-60">#</span>
                        {entry.tag}
                      </span>
                      <span className="opacity-60">{entry.count}</span>
                    </button>
                  )
                })}
              </div>
            )}
          </div>

          {loading ? (
            <div className="office-card-surface flex items-center justify-center gap-2 rounded-2xl py-14 text-xs text-[var(--office-fg-muted)]">
              <Spinner className="size-4" />
              <span>正在加载文件…</span>
            </div>
          ) : assets.length === 0 ? (
            hasActiveFilters ? (
              <div className="office-card-surface flex flex-col items-center gap-3 rounded-2xl px-6 py-12 text-center">
                <div className="text-sm font-medium text-[var(--office-fg)]">没有符合筛选条件的文件</div>
                <button
                  type="button"
                  onClick={clearAllFilters}
                  className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--office-secondary)] px-4 text-xs font-medium text-[var(--office-fg)] hover:bg-[var(--office-hover)] max-sm:min-h-[44px]"
                >
                  <span>清除全部筛选</span>
                </button>
              </div>
            ) : (
              <OfficeEmptyState
                glyph="files"
                title="还没有文件"
                description="上传办公文件，或在「对话」「协作群」中生成文件后，会自动出现在这里。"
                action={
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => uploadRef.current?.click()}
                      className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--office-secondary)] px-4 text-xs font-medium text-[var(--office-fg)] hover:bg-[var(--office-hover)] max-sm:min-h-[44px]"
                    >
                      <FileUpIcon className="size-3.5" />
                      <span>上传文件</span>
                    </button>
                    {effectiveOpenPrompts && (
                      <button
                        type="button"
                        onClick={effectiveOpenPrompts}
                        className="inline-flex h-8 items-center rounded-full bg-[var(--office-muted)] px-4 text-xs font-medium text-[var(--office-fg)] hover:bg-[var(--office-hover)] max-sm:min-h-[44px]"
                      >
                        <span>用提示词制作</span>
                      </button>
                    )}
                  </div>
                }
              />
            )
          ) : cat === "image" ? (
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
              {assets.map((item) => (
                <AssetImageCard
                  key={item.id}
                  item={item}
                  thumb={<AssetThumbImage artifactId={item.id} alt={item.title} />}
                  selectMode={selectMode}
                  selected={selectedIds.has(item.id)}
                  selectionDisabled={selectedIds.size >= DELIVERABLES_ZIP_MAX_FILES}
                  onToggleSelect={toggleSelectAsset}
                  onOpenPreview={openPreview}
                />
              ))}
            </div>
          ) : (
            <div className="office-card-surface divide-y divide-[var(--office-hairline)] overflow-hidden rounded-2xl">
              {assets.map((item) => (
                <AssetListRow
                  key={item.id}
                  item={item}
                  expanded={expandedId === item.id}
                  versionRows={remoteVersions[item.groupId] ?? []}
                  availableTags={availableTags}
                  selectMode={selectMode}
                  selected={selectedIds.has(item.id)}
                  selectionDisabled={selectedIds.size >= DELIVERABLES_ZIP_MAX_FILES}
                  onToggleSelect={toggleSelectAsset}
                  onOpenPreview={openPreview}
                  onOpenVersionPreview={(base, ver, vLabel) =>
                    openPreview({
                      id: ver.artifactId,
                      groupId: base.groupId,
                      versionNum: ver.versionNum,
                      versionCount: base.versionCount,
                      title: base.title,
                      type: base.type,
                      version: vLabel,
                      ownerName: normalizeOwnerName(ver.sourceBotName) ?? base.ownerName,
                      ext: base.ext,
                    })
                  }
                  onUpdateTags={handleUpdateTags}
                  onToggleVersions={(it) => void handleToggleVersions(it)}
                  onSaveToLocal={(it) => openArchiveModal([{ id: it.id, title: it.title }])}
                  onDownload={(id, title, ext) => void handleDownloadById(id, title, ext)}
                  onDownloadVersion={(id, title, ext) => void handleDownloadById(id, title, ext)}
                  onToggleStar={toggleStar}
                  onHandoff={onHandoff}
                  onOpenChannelSettings={onOpenChannelSettings}
                />
              ))}
            </div>
          )}

          <OfficeBatchActionBar
            mode="assets"
            selectedCount={selectedIds.size}
            maxCount={DELIVERABLES_ZIP_MAX_FILES}
            allPageSelected={allPageSelected}
            totalBytes={selectedTotalBytes}
            zipOverLimit={zipOverLimit}
            zipBusy={zipBusy}
            zipProgress={zipProgress}
            onToggleSelectAll={handleToggleSelectAll}
            onClear={() => setSelectedIds(new Set())}
            onCancel={clearAssetSelection}
            onZipDownload={() => void handleZipDownload()}
            onSaveToLocal={() =>
              openArchiveModal(selectedAssets.map((a) => ({ id: a.id, title: a.title })))
            }
          />
        </>
      )}

      <Sheet open={previewEnabled && Boolean(previewItem)} onOpenChange={(o) => !o && setPreviewItem(null)}>
        <SheetContent
          disableBlur
          side="right"
          showCloseButton={false}
          className="flex w-full flex-col bg-[var(--office-bg)] p-4 text-[var(--office-fg)] sm:max-w-[760px]"
        >
          <SheetHeader className="sr-only">
            <SheetTitle>{previewItem?.title || "文件预览"}</SheetTitle>
            <SheetDescription>查看与下载文件原件</SheetDescription>
          </SheetHeader>
          {previewEnabled && previewItem && (
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
              <OfficeDeliverablePreviewStage
                items={[previewItem]}
                activeId={previewItem.id}
                onSelectId={() => {}}
                onClose={() => setPreviewItem(null)}
                availableTags={availableTags}
                onUpdateTags={handleUpdateTags}
                onSaveToLocal={
                  localFoldersEnabled
                    ? (it) => openArchiveModal([{ id: it.id, title: it.title }])
                    : undefined
                }
                precisionContext={{ scope: "handoff_draft" }}
                onHandoff={(payload) => {
                  setPreviewItem(null)
                  onHandoff?.(payload)
                }}
                onOpenChannelSettings={() => {
                  setPreviewItem(null)
                  onOpenChannelSettings?.()
                }}
                className="min-h-0 flex-1"
              />
            </div>
          )}
        </SheetContent>
      </Sheet>

      {archiveOpen && (
        <React.Suspense fallback={null}>
          <LazyOfficeArchiveDialog
            open={archiveOpen}
            artifacts={archiveTargets}
            onOpenChange={setArchiveOpen}
            onSaved={() => clearAssetSelection()}
            onJumpToFolder={handleJumpToLocalFolder}
          />
        </React.Suspense>
      )}

      <AlertDialog open={Boolean(conflictAsset)} onOpenChange={(o) => !o && setConflictAsset(null)}>
        <AlertDialogContent disableBlur>
          <AlertDialogHeader>
            <AlertDialogTitle>这份文件刚才已有新版本</AlertDialogTitle>
            <AlertDialogDescription>
              您修改的「{conflictAsset?.title}」基于旧版本，云端已有新内容。请选择保存方式。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel
              className="office-danger-solid border-0 hover:opacity-90"
              onClick={() => setConflictAsset(null)}
            >
              用我的修改覆盖
            </AlertDialogCancel>
            <AlertDialogAction onClick={() => setConflictAsset(null)}>
              保留双方，另存新版
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
