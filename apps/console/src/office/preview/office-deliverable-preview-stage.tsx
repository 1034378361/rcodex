import * as React from "react"
import { FileUpIcon, PanelRightCloseIcon, XIcon } from "lucide-react"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import type { OfficeTagCount } from "@/office/office-api"
import { triggerOfficeBlobDownload } from "@/office/office-attachments"
import type { OfficeDeliverableHandoffPayload } from "@/office/office-handoff-types"
import {
  type OfficeDeliverableItem,
  type OfficeExcelCell,
  type OfficeExcelSliceResponse,
  type OfficePreviewManifest,
} from "@/office/office-sprint2-api"
import { isOfficeMarkdown } from "@/office/office-artifact-helpers"
import { isOfficeHtml, type OfficeHtmlSource } from "@/lib/office-html-preview"
import { OfficeHtmlPreview } from "./office-html-preview"
import { OfficeMarkdownPreview } from "./office-markdown-preview"
import { OfficePreviewBody } from "@/office/preview/office-preview-body"
import { OfficePreviewControlBar } from "@/office/preview/office-preview-control-bar"
import { OfficePreviewHeaderBar } from "@/office/preview/office-preview-header-bar"
import {
  defaultDeliverablePreviewAdapter,
  type OfficePreviewAdapter,
  type OfficePreviewSourceKind,
} from "@/office/preview/office-preview-source"
import { IMAGE_ZOOM_MAX, useImagePanZoom } from "@/office/preview/use-image-pan-zoom"
import { OfficeVerticalPageStream, type OfficePreviewPageMode } from "@/office/preview/office-vertical-pages"
import { useIsDesktopPrecision } from "@/office/precision-edit/precision-inline-controls"
import {
  PRECISION_BRUSH_PRESETS,
  type NormalizedStroke,
  type PrecisionDraftMarker,
  type PrecisionEditContext,
  type PrecisionToolMode,
} from "@/office/precision-edit/precision-edit-types"
import { cn } from "@/lib/utils"

const LazyPrecisionFocusModal = React.lazy(() => import("@/office/precision-edit/precision-focus-modal"))
const LazyOfficeImageLightbox = React.lazy(() => import("@/office/preview/office-image-lightbox"))

export interface OfficePreviewTabItem {
  id: string
  type: "ppt" | "sheet" | "doc" | "image" | "other"
  label: string
  title: string
  version: string
  versionGroupId?: string
  versionNum?: number
  versionCount?: number
  ownerName?: string
  anchorHint?: string
  ext?: string
  sizeBytes?: number
  projectTags?: string[]
}

export function mapDeliverableToPreviewTab(item: OfficeDeliverableItem): OfficePreviewTabItem {
  return {
    id: item.artifactId,
    type: item.category,
    label: item.displayTitle,
    title: item.displayTitle,
    version: item.versionLabel || `v${item.versionNum}`,
    versionGroupId: item.versionGroupId,
    versionNum: item.versionNum,
    versionCount: item.versionCount,
    ownerName: item.sourceBotName,
    ext: item.ext,
    sizeBytes: item.sizeBytes,
    projectTags: item.projectTags ?? [],
  }
}

interface OfficeDeliverablePreviewStageProps {
  items: OfficePreviewTabItem[]
  activeId: string
  onSelectId: (id: string) => void
  onLockAnchor?: (item: OfficePreviewTabItem, detail?: string) => void
  onUploadFile?: () => void
  onOpenPrompts?: () => void
  onCollapse?: () => void
  onClose?: () => void
  primaryActionLabel?: string
  onPrimaryAction?: (item: OfficePreviewTabItem) => void
  /** 预览数据来源：local_file 自动切换为只读态并隐藏编辑/标签/版本/转发入口。 */
  previewSource?: OfficePreviewSourceKind
  /** 自定义预览适配器（本地文件走 ?path= 查询参数）。 */
  previewAdapter?: OfficePreviewAdapter
  /** 本地文件等场景独立「发给员工处理」回调（与真实下载原件解耦）。 */
  onSendToEmployee?: (item: OfficePreviewTabItem) => void
  /** 成果库预览模式下单份「保存到本地文件夹」回调。 */
  onSaveToLocal?: (item: OfficePreviewTabItem) => void
  availableTags?: OfficeTagCount[]
  onUpdateTags?: (artifactId: string, nextTags: string[]) => Promise<void> | void
  onHandoff?: (payload: OfficeDeliverableHandoffPayload) => void
  onOpenChannelSettings?: () => void
  unreadIds?: ReadonlySet<string>
  newBannerCount?: number
  onViewLatestNew?: () => void
  onDismissNewBanner?: () => void
  degradedMode?: boolean
  loading?: boolean
  precisionContext?: PrecisionEditContext
  onOpenMarket?: () => void
  className?: string
}

const normalizeCell = (raw: OfficeExcelCell | string | number | null | undefined): OfficeExcelCell =>
  raw && typeof raw === "object" ? raw : { v: raw ?? "" }

function excelColName(index: number): string {
  let n = index
  let out = ""
  while (n >= 0) {
    out = String.fromCharCode((n % 26) + 65) + out
    n = Math.floor(n / 26) - 1
  }
  return out
}

const isEditableTarget = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)

/**
 * 共享单激活四大件真实动态预览舞台（单聊/协作群分栏 + 成果库/团队抽屉复用）。
 * 稳态 2 层头部（L1 48px + 按需 L2 40px），@container/office-stage 驱动自适应收敛。
 */
export function OfficeDeliverablePreviewStage({
  items,
  activeId,
  onSelectId,
  onLockAnchor,
  onUploadFile,
  onOpenPrompts,
  onCollapse,
  onClose,
  primaryActionLabel,
  onPrimaryAction,
  previewSource = "deliverable",
  previewAdapter,
  onSendToEmployee,
  onSaveToLocal,
  availableTags = [],
  onUpdateTags,
  onHandoff,
  onOpenChannelSettings,
  unreadIds,
  newBannerCount = 0,
  onViewLatestNew,
  onDismissNewBanner,
  degradedMode = false,
  loading = false,
  precisionContext,
  onOpenMarket,
  className,
}: OfficeDeliverablePreviewStageProps) {
  const active = items.find((i) => i.id === activeId) ?? items[0] ?? null
  const activeKey = active?.id ?? ""
  const htmlActive = isOfficeHtml(active)
  const activeType = htmlActive ? "" : active?.type ?? ""
  const isLocalFile = previewSource === "local_file" || previewAdapter?.source === "local_file"
  const resolvedAdapter = previewAdapter ?? defaultDeliverablePreviewAdapter
  // 只依赖当前文件和适配器，避免列表静默更新时重载交互稿。
  const htmlSource = React.useMemo<OfficeHtmlSource | null>(() => activeKey && htmlActive ? {
    kind: isLocalFile ? "local_file" : "deliverable",
    id: activeKey, name: active?.title || activeKey, size: active?.sizeBytes, download: resolvedAdapter.downloadBlob,
  } : null, [activeKey, htmlActive, active?.title, active?.sizeBytes, isLocalFile, resolvedAdapter.downloadBlob])
  const adapterRef = React.useRef<OfficePreviewAdapter>(resolvedAdapter)
  React.useEffect(() => {
    adapterRef.current = resolvedAdapter
  }, [resolvedAdapter])

  // 按请求键绑定结果，本地文件的 artifactId 可能和预览键不同。
  const [loaded, setManifest] = React.useState<{ key: string; value: OfficePreviewManifest } | null>(null)
  const manifest = loaded?.key === activeKey ? loaded.value : null
  const [manifestLoading, setManifestLoading] = React.useState(false)
  const [excelSlice, setExcelSlice] = React.useState<OfficeExcelSliceResponse | null>(null)
  const [activeSheet, setActiveSheet] = React.useState("")
  const [selectedCell, setSelectedCell] = React.useState({ r: 0, c: 0 })
  const [currentPage, setCurrentPage] = React.useState(1)
  const [pageMode, setPageMode] = React.useState<OfficePreviewPageMode>("continuous")
  const [mediaUrl, setMediaUrl] = React.useState("")
  const [mediaLoading, setMediaLoading] = React.useState(false)
  const [downloading, setDownloading] = React.useState(false)
  const [degradeDismissedKey, setDegradeDismissedKey] = React.useState("")
  const [pendingGuardAction, setPendingGuardAction] = React.useState<(() => void) | null>(null)

  const isDesktopPrecision = useIsDesktopPrecision()
  const [precisionInline, setPrecisionInline] = React.useState(false)
  const [precisionTool, setPrecisionTool] = React.useState<PrecisionToolMode>("element")
  const [precisionBrushPx, setPrecisionBrushPx] = React.useState<number>(PRECISION_BRUSH_PRESETS[1].sizePx)
  const [precisionStrokes, setPrecisionStrokes] = React.useState<NormalizedStroke[]>([])
  const [precisionFallback, setPrecisionFallback] = React.useState("")
  const [focusModalOpen, setFocusModalOpen] = React.useState(false)
  const [focusInitialMarker, setFocusInitialMarker] = React.useState<PrecisionDraftMarker | null>(null)
  const [lightboxOpen, setLightboxOpen] = React.useState(false)

  const scrollContainerRef = React.useRef<HTMLDivElement | null>(null)
  const pageNodeRefs = React.useRef<Map<number, HTMLDivElement>>(new Map())
  const prevPageModeRef = React.useRef<OfficePreviewPageMode>("continuous")
  const precisionDirtyRef = React.useRef(false)

  const handlePrecisionDirtyChange = React.useCallback((dirty: boolean) => {
    precisionDirtyRef.current = dirty
  }, [])

  const requestGuardedAction = React.useCallback(
    (action: () => void) => {
      if (precisionInline && (precisionDirtyRef.current || precisionStrokes.length > 0)) {
        setPendingGuardAction(() => action)
        return
      }
      action()
    },
    [precisionInline, precisionStrokes.length]
  )

  const exitPrecisionInline = React.useCallback(() => {
    setPrecisionInline(false)
    setPrecisionStrokes([])
    setPrecisionFallback("")
    precisionDirtyRef.current = false
    setPageMode(prevPageModeRef.current)
  }, [])

  const togglePrecisionInline = React.useCallback(() => {
    if (precisionInline) return requestGuardedAction(exitPrecisionInline)
    prevPageModeRef.current = pageMode
    setPrecisionStrokes([])
    setPrecisionFallback("")
    setPrecisionInline(true)
  }, [exitPrecisionInline, pageMode, precisionInline, requestGuardedAction])

  // 仅依赖稳定主键与类型，避免列表静默刷新闪动与重置页码
  React.useEffect(() => {
    if (!activeKey || !activeType) {
      setManifestLoading(false)
      setManifest(null)
      setExcelSlice(null)
      return
    }
    let alive = true
    setManifestLoading(true)
    setExcelSlice(null)
    setActiveSheet("")
    setSelectedCell({ r: 0, c: 0 })
    setCurrentPage(1)
    setPageMode("continuous")
    prevPageModeRef.current = "continuous"
    setPrecisionInline(false)
    setPrecisionStrokes([])
    setPrecisionFallback("")
    precisionDirtyRef.current = false
    setPrecisionTool(activeType === "ppt" ? "element" : "box")

    void adapterRef.current.fetchManifest(activeKey)
      .then((res) => {
        if (!alive) return
        setManifest(res ? { key: activeKey, value: res } : null)
        if (res?.readyPages?.length) setCurrentPage(res.readyPages[0]!)
        // 先确认 manifest 支持预览再拉表格切片，避免 .xls 等不可预览格式触发冗余 HTTP 400
        if (activeType === "sheet" && res?.renderStatus !== "unsupported") {
          void adapterRef.current.fetchExcelSlice(activeKey).then((slice) => {
            if (!alive || !slice) return
            setExcelSlice(slice)
            setActiveSheet(slice.activeSheet || slice.sheetNames?.[0] || "")
          }).catch(() => {
            // 忽略切片拉取失败，由降级视图兜底
          })
        }
      })
      .catch(() => {
        if (alive) setManifest(null)
      })
      .finally(() => {
        if (alive) setManifestLoading(false)
      })
    return () => { alive = false }
  }, [activeKey, activeType])

  // 桌面快捷键 Alt+[ / Alt+] 切换文件
  React.useEffect(() => {
    if (items.length <= 1 || !activeKey) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.altKey || e.metaKey || e.ctrlKey || isEditableTarget(e.target)) return
      if (e.key !== "[" && e.key !== "]") return
      const idx = items.findIndex((i) => i.id === activeKey)
      const next = e.key === "[" ? items[idx - 1] : items[idx + 1]
      if (!next) return
      e.preventDefault()
      requestGuardedAction(() => onSelectId(next.id))
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [activeKey, items, onSelectId, requestGuardedAction])

  const isMultiPageType = activeType === "ppt" || activeType === "doc" || activeType === "other"
  const totalSlidePages = React.useMemo(
    () => manifest?.structuredSlides?.length || manifest?.readyPages?.length || manifest?.totalPages || 0,
    [manifest]
  )
  const hasOutline = Boolean(manifest?.structuredSlides && manifest.structuredSlides.length > 0)
  const showMultiPageControls = Boolean(isMultiPageType && totalSlidePages > 1)
  const canPrecisionEdit = Boolean(!isLocalFile && isDesktopPrecision && (activeType === "ppt" || activeType === "image"))
  const isUnsupported = manifest?.renderStatus === "unsupported"
  const isImageViewportMode = Boolean(!manifestLoading && !isUnsupported && activeType === "image" && !(canPrecisionEdit && precisionInline))
  const imagePanZoom = useImagePanZoom({ enabled: isImageViewportMode && Boolean(mediaUrl) })
  const resetImagePanZoom = imagePanZoom.reset
  const effectivePageMode: OfficePreviewPageMode =
    precisionInline && canPrecisionEdit && activeType === "ppt" ? "single" : showMultiPageControls ? pageMode : "single"
  const imageItems = React.useMemo(() => items.filter((i) => i.type === "image"), [items])
  const activeImageIndex = React.useMemo(() => imageItems.findIndex((i) => i.id === activeKey), [activeKey, imageItems])

  // 切文件或进入原位微调时自动复位图片缩放/平移/旋转，非图片类型自动关闭灯箱
  React.useEffect(() => {
    resetImagePanZoom()
  }, [activeKey, precisionInline, resetImagePanZoom])

  React.useEffect(() => {
    if (activeType !== "image" || precisionInline) setLightboxOpen(false)
  }, [activeType, precisionInline])
  const manifestVersionHash = manifest?.versionHash ?? ""
  const manifestDegraded = Boolean(manifest?.degradedMode)
  const manifestHasReadyPage = Boolean(manifest && !manifest.degradedMode && manifest.readyPages.includes(currentPage))

  const handleVisiblePageChange = React.useCallback((page: number) => {
    setCurrentPage((prev) => (prev === page ? prev : page))
  }, [])

  const goToPage = React.useCallback(
    (nextPage: number) => {
      if (totalSlidePages > 0) setCurrentPage(Math.max(1, Math.min(totalSlidePages, nextPage)))
    },
    [totalSlidePages]
  )

  const jumpToPage = React.useCallback(
    (nextPage: number) => {
      if (totalSlidePages <= 0) return
      const clamped = Math.max(1, Math.min(totalSlidePages, nextPage))
      setCurrentPage(clamped)
      if (effectivePageMode === "continuous") {
        window.requestAnimationFrame(() => pageNodeRefs.current.get(clamped)?.scrollIntoView({ behavior: "smooth", block: "start" }))
      }
    },
    [effectivePageMode, totalSlidePages]
  )

  const getSlideTitle = React.useCallback((no: number) => manifest?.structuredSlides?.[no - 1]?.title, [manifest?.structuredSlides])

  React.useEffect(() => {
    if (!activeKey || isUnsupported) return setMediaUrl("")
    const needImage = activeType === "image"
    const needPageImg = isMultiPageType && (!showMultiPageControls || effectivePageMode === "single") && manifestHasReadyPage && !manifestDegraded
    if (!needImage && !needPageImg) return setMediaUrl("")

    const controller = new AbortController()
    let objectUrl = ""
    setMediaLoading(true)
    const task = needImage
      ? adapterRef.current.fetchImageBlob(activeKey, "preview", controller.signal)
      : adapterRef.current.fetchPageBlob(activeKey, currentPage, "hd", controller.signal)
    void task
      .then((blob) => {
        if (controller.signal.aborted) return
        objectUrl = URL.createObjectURL(blob)
        setMediaUrl(objectUrl)
      })
      .catch(() => { if (!controller.signal.aborted) setMediaUrl("") })
      .finally(() => { if (!controller.signal.aborted) setMediaLoading(false) })
    return () => {
      controller.abort()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [activeKey, activeType, currentPage, effectivePageMode, isMultiPageType, isUnsupported, manifestDegraded, manifestHasReadyPage, manifestVersionHash, showMultiPageControls])

  const handleDownload = async () => {
    if (!active) return
    if (onPrimaryAction && !onSendToEmployee && !isLocalFile) return onPrimaryAction(active)
    setDownloading(true)
    try {
      const blob = await adapterRef.current.downloadBlob(active.id)
      const fileName = active.ext && !active.title.toLowerCase().endsWith(`.${active.ext.toLowerCase()}`) ? `${active.title}.${active.ext}` : active.title
      triggerOfficeBlobDownload(blob, fileName)
    } catch {
      toast.add({ title: "下载原件失败，请稍后重试", type: "warning" })
    } finally {
      setDownloading(false)
    }
  }

  const handleSelectSheet = async (sheet: string) => {
    if (!active) return
    setActiveSheet(sheet)
    setSelectedCell({ r: 0, c: 0 })
    const slice = await adapterRef.current.fetchExcelSlice(active.id, { sheet })
    if (slice) setExcelSlice(slice)
  }

  const windowButton = onClose || onCollapse ? (
    <button type="button" onClick={onClose ?? onCollapse} aria-label={onClose ? "关闭预览" : "收起预览栏"} className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg text-[var(--office-fg-muted)] hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] max-sm:min-h-[44px] max-sm:min-w-[44px]">
      {onClose ? <XIcon className="size-4" /> : <PanelRightCloseIcon className="size-4" />}
    </button>
  ) : null

  if ((loading && items.length === 0) || !active) {
    return (
      <section className={cn("office-card-surface @container/office-stage flex min-h-[440px] flex-col overflow-hidden rounded-2xl", className)}>
        <div className="rc-header-fade flex h-[52px] shrink-0 items-center justify-between bg-[var(--office-card)] px-3.5 [--rc-fade-surface:var(--office-card)]">
          <span className="text-xs font-medium text-[var(--office-fg-secondary)]">文件预览</span>
          {windowButton}
        </div>
        {loading && items.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 bg-[var(--office-bg)] p-6 text-xs text-[var(--office-fg-muted)]">
            <Spinner className="size-4" />
            <span>正在加载文件预览…</span>
          </div>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 bg-[var(--office-bg)] p-8 text-center">
            <div className="text-sm font-medium text-[var(--office-fg)]">暂无预览文件</div>
            <p className="max-w-[280px] text-xs leading-relaxed text-[var(--office-fg-muted)]">上传办公文件或在对话中生成文档、表格、演示稿、图片后，会在这里动态显示。</p>
            {(onUploadFile || onOpenPrompts) && (
              <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
                {onUploadFile && (
                  <button type="button" onClick={onUploadFile} className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--office-secondary)] px-4 text-xs font-medium text-[var(--office-fg)] hover:bg-[var(--office-hover)] max-sm:min-h-[44px]">
                    <FileUpIcon className="size-3.5" />
                    <span>上传文件预览</span>
                  </button>
                )}
                {onOpenPrompts && (
                  <button type="button" onClick={onOpenPrompts} className="inline-flex h-8 items-center rounded-full bg-[var(--office-muted)] px-4 text-xs font-medium text-[var(--office-fg)] hover:bg-[var(--office-hover)] max-sm:min-h-[44px]">
                    <span>用提示词制作</span>
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </section>
    )
  }

  const markdown = isOfficeMarkdown(active) && !isUnsupported ? manifest?.structuredText : undefined
  const effectiveDegraded = !htmlSource && markdown === undefined && (degradedMode || Boolean(manifest?.degradedMode)) && degradeDismissedKey !== activeKey
  const excelRows = Array.isArray(excelSlice?.rows) ? excelSlice.rows : []
  const excelMode = Boolean(!manifestLoading && active.type === "sheet" && excelRows.length > 0)
  const excelColCount = Math.max(excelSlice?.headers?.length ?? 0, excelRows.reduce((m, r) => Math.max(m, r.length), 0))
  const activeCell = normalizeCell(excelRows[selectedCell.r]?.[selectedCell.c])

  return (
    <section className={cn("office-card-surface @container/office-stage relative flex min-h-[440px] flex-col overflow-hidden rounded-2xl", className)}>
      <OfficePreviewHeaderBar
        items={items}
        active={active}
        unreadIds={unreadIds}
        onRequestSelectId={(id) => id !== active.id && requestGuardedAction(() => onSelectId(id))}
        onViewLatestNew={onViewLatestNew ? () => requestGuardedAction(onViewLatestNew) : undefined}
        onUploadFile={isLocalFile ? undefined : onUploadFile}
        onLockAnchor={isLocalFile ? undefined : onLockAnchor}
        onHandoff={isLocalFile ? undefined : onHandoff}
        onOpenChannelSettings={isLocalFile ? undefined : onOpenChannelSettings}
        availableTags={isLocalFile ? [] : availableTags}
        onUpdateTags={isLocalFile ? undefined : onUpdateTags}
        primaryActionLabel={primaryActionLabel}
        onSendToEmployee={onSendToEmployee}
        onSaveToLocal={isLocalFile ? undefined : onSaveToLocal}
        downloading={downloading}
        onDownload={() => void handleDownload()}
        onCollapse={onCollapse ? () => requestGuardedAction(onCollapse) : undefined}
        onClose={onClose ? () => requestGuardedAction(onClose) : undefined}
      />

      {!htmlSource && !manifestLoading && markdown === undefined && (
        <OfficePreviewControlBar
          activeType={activeType}
          showMultiPageControls={showMultiPageControls}
          hasOutline={hasOutline}
          effectivePageMode={effectivePageMode}
          currentPage={currentPage}
          totalSlidePages={totalSlidePages}
          getSlideTitle={getSlideTitle}
          onSelectPageMode={(nextMode) =>
            precisionInline
              ? requestGuardedAction(() => {
                  setPrecisionInline(false)
                  setPrecisionStrokes([])
                  precisionDirtyRef.current = false
                  setPageMode(nextMode)
                })
              : setPageMode(nextMode)
          }
          onJumpToPage={jumpToPage}
          canPrecisionEdit={canPrecisionEdit}
          precisionInline={precisionInline}
          onTogglePrecisionInline={togglePrecisionInline}
          onExitPrecisionInline={() => requestGuardedAction(exitPrecisionInline)}
          onOpenFocus={() => { setFocusInitialMarker(null); setFocusModalOpen(true) }}
          precisionTool={precisionTool}
          onPrecisionToolChange={setPrecisionTool}
          precisionBrushPx={precisionBrushPx}
          onPrecisionBrushChange={setPrecisionBrushPx}
          precisionStrokes={precisionStrokes}
          onUndoStroke={() => setPrecisionStrokes((prev) => prev.slice(0, -1))}
          onClearStrokes={() => setPrecisionStrokes([])}
          precisionFallback={precisionFallback}
          excelMode={excelMode}
          activeCellRef={`${excelColName(selectedCell.c)}${selectedCell.r + 1}`}
          activeCellText={activeCell.f ? `fx ${activeCell.f}` : String(activeCell.v ?? "")}
          sheetNames={Array.isArray(excelSlice?.sheetNames) ? excelSlice.sheetNames : []}
          activeSheet={activeSheet}
          onSelectSheet={(sheet) => void handleSelectSheet(sheet)}
          showImageZoomControls={isImageViewportMode}
          imageZoomPercent={imagePanZoom.scalePercent}
          imageZoomMode={imagePanZoom.mode}
          imageCanZoomIn={imagePanZoom.scale < IMAGE_ZOOM_MAX - 0.01}
          imageCanZoomOut={imagePanZoom.scale > imagePanZoom.minScale + 0.01}
          imageZoomDisabled={!mediaUrl || (mediaLoading && !mediaUrl)}
          onImageZoomIn={imagePanZoom.zoomIn}
          onImageZoomOut={imagePanZoom.zoomOut}
          onImageZoomFit={imagePanZoom.zoomToFit}
          onImageToggleActual={imagePanZoom.toggleFitActual}
          onOpenImageLightbox={() => setLightboxOpen(true)}
        />
      )}

      {/* L3 外包裹层：居中悬浮新文件微胶囊（0 流高，不随正文滚动） */}
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--office-bg)]">
        {newBannerCount > 0 && onViewLatestNew && (
          <div className="pointer-events-none absolute top-2.5 right-3 left-3 z-20 flex justify-center">
            <div className="office-card-surface pointer-events-auto inline-flex h-8 max-w-full items-center gap-2 rounded-full pr-1.5 pl-3 text-xs text-[var(--office-fg)] shadow-[var(--office-shadow-lift)] ring-1 ring-[var(--office-ring-line)]">
              <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-[var(--office-vermilion)]" />
              <span className="truncate tabular-nums">新生成 {newBannerCount} 份文件</span>
              <button type="button" onClick={() => requestGuardedAction(onViewLatestNew)} className="shrink-0 font-semibold text-[var(--office-vermilion-solid)] hover:underline dark:text-[var(--office-badge-slides-ink)]">
                查看最新
              </button>
              {onDismissNewBanner && (
                <button type="button" aria-label="忽略新文件提示" onClick={onDismissNewBanner} className="inline-flex size-6 shrink-0 items-center justify-center rounded-full text-[var(--office-fg-muted)] hover:bg-[var(--office-muted)]">
                  <XIcon className="size-3.5" />
                </button>
              )}
            </div>
          </div>
        )}

        {htmlSource ? (
          <OfficeHtmlPreview key={activeKey} source={htmlSource} />
        ) : (
        <div ref={scrollContainerRef} className={cn("flex flex-1 flex-col", isImageViewportMode ? "min-h-0 overflow-hidden" : "office-thin-scroll overflow-y-auto")}>
          <div className={cn("flex flex-1 flex-col gap-3", isImageViewportMode ? "min-h-0 gap-0 overflow-hidden p-0" : !manifestLoading && showMultiPageControls && effectivePageMode === "continuous" ? "p-0" : "p-3.5")}>
            {effectiveDegraded && (
              <div className={cn("flex items-center justify-between gap-2 rounded-xl bg-[var(--warning-soft)] px-3 py-2 text-xs text-[var(--warning-foreground)]", (isImageViewportMode || (showMultiPageControls && effectivePageMode === "continuous")) && "mx-3.5 mt-2.5")}>
                <span>{manifest?.degradeHint || "当前环境暂未启用高清排版预览组件，已切换为简洁阅读模式（原文件排版不受影响）。"}</span>
                <button type="button" aria-label="关闭提示" onClick={() => setDegradeDismissedKey(activeKey)} className="inline-flex size-6 shrink-0 items-center justify-center rounded-md opacity-75 hover:bg-foreground/[0.06] hover:opacity-100 dark:hover:bg-white/[0.08] max-sm:size-11">
                  <XIcon className="size-3.5" />
                </button>
              </div>
            )}

            {!manifestLoading && markdown !== undefined ? (
              <OfficeMarkdownPreview key={activeKey} text={markdown} />
            ) : !manifestLoading && showMultiPageControls && effectivePageMode === "continuous" ? (
              <OfficeVerticalPageStream
                artifactId={active.id}
                title={active.title}
                isPpt={active.type === "ppt"}
                totalPages={totalSlidePages}
                manifest={manifest}
                scrollRootRef={scrollContainerRef}
                pageNodeRefs={pageNodeRefs}
                fetchPageBlob={resolvedAdapter.fetchPageBlob}
                onVisiblePageChange={handleVisiblePageChange}
                onLockPageAnchor={!isLocalFile && onLockAnchor ? (page, slideTitle) => onLockAnchor(active, slideTitle ? `第 ${page} 页「${slideTitle}」` : `第 ${page} 页`) : undefined}
              />
            ) : (
              <OfficePreviewBody
                active={active}
                manifest={manifest}
                manifestLoading={manifestLoading}
                excelSlice={excelSlice}
                excelRows={excelRows}
                excelColCount={excelColCount}
                selectedCell={selectedCell}
                onSelectCell={setSelectedCell}
                excelColName={excelColName}
                normalizeCell={normalizeCell}
                showMultiPageControls={showMultiPageControls}
                effectivePageMode={effectivePageMode}
                hasOutline={hasOutline}
                currentPage={currentPage}
                totalSlidePages={totalSlidePages}
                getSlideTitle={getSlideTitle}
                onGoToPage={goToPage}
                onJumpOutlinePage={(p) => { setPageMode("continuous"); window.requestAnimationFrame(() => jumpToPage(p)) }}
                onLockAnchor={isLocalFile ? undefined : onLockAnchor}
                mediaUrl={mediaUrl}
                mediaLoading={mediaLoading}
                canPrecisionEdit={canPrecisionEdit}
                precisionInline={precisionInline}
                precisionTool={precisionTool}
                onPrecisionToolChange={setPrecisionTool}
                precisionBrushPx={precisionBrushPx}
                precisionStrokes={precisionStrokes}
                onPrecisionStrokesChange={setPrecisionStrokes}
                onFallbackReason={setPrecisionFallback}
                precisionContext={precisionContext}
                onPrecisionDirtyChange={handlePrecisionDirtyChange}
                onExpandToFocus={(mk) => { setFocusInitialMarker(mk ?? null); setFocusModalOpen(true) }}
                onExitPrecisionInline={exitPrecisionInline}
                imagePanZoom={imagePanZoom}
                onOpenImageLightbox={() => setLightboxOpen(true)}
                onDownloadFallback={() => void handleDownload()}
                onSendFallback={onSendToEmployee}
              />
            )}
          </div>
        </div>
        )}
      </div>

      {pendingGuardAction && (
        <div role="alertdialog" aria-modal="false" aria-label="离开微调确认" className="absolute inset-0 z-40 flex items-center justify-center bg-black/15 p-4">
          <div className="office-card-surface flex w-full max-w-[300px] flex-col gap-3 rounded-2xl p-4 shadow-[var(--office-shadow-lift)]">
            <div className="text-sm font-semibold text-[var(--office-fg)]">当前标选尚未发送</div>
            <p className="text-xs leading-relaxed text-[var(--office-fg-secondary)]">离开当前画面将丢弃未发送的圈选或修改说明，确定继续吗？</p>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button type="button" onClick={() => setPendingGuardAction(null)} className="inline-flex h-8 items-center rounded-full bg-[var(--office-secondary)] px-3.5 text-xs font-medium text-[var(--office-fg)] hover:bg-[var(--office-hover)]">继续微调</button>
              <button
                type="button"
                onClick={() => {
                  const fn = pendingGuardAction
                  setPendingGuardAction(null)
                  precisionDirtyRef.current = false
                  setPrecisionInline(false)
                  setPrecisionStrokes([])
                  fn()
                }}
                className="inline-flex h-8 items-center rounded-full bg-[var(--office-vermilion-solid)] px-3.5 text-xs font-semibold text-white hover:opacity-90"
              >
                放弃并切换
              </button>
            </div>
          </div>
        </div>
      )}

      {focusModalOpen && canPrecisionEdit && (
        <React.Suspense fallback={null}>
          <LazyPrecisionFocusModal
            artifactId={active.id}
            title={active.title}
            versionGroupId={active.versionGroupId}
            versionNum={active.versionNum}
            versionCount={active.versionCount}
            isPpt={active.type === "ppt"}
            initialPage={currentPage}
            initialTotalPages={Math.max(1, totalSlidePages)}
            initialMarker={focusInitialMarker}
            context={precisionContext}
            onOpenMarket={onOpenMarket}
            onClose={() => { setFocusModalOpen(false); setFocusInitialMarker(null) }}
          />
        </React.Suspense>
      )}

      {lightboxOpen && isImageViewportMode && mediaUrl && (
        <React.Suspense fallback={null}>
          <LazyOfficeImageLightbox
            title={active.title}
            mediaUrl={mediaUrl}
            mediaLoading={mediaLoading}
            downloading={downloading}
            imageIndex={Math.max(0, activeImageIndex)}
            imageCount={imageItems.length}
            onPrevImage={
              activeImageIndex > 0
                ? () => requestGuardedAction(() => onSelectId(imageItems[activeImageIndex - 1]!.id))
                : undefined
            }
            onNextImage={
              activeImageIndex >= 0 && activeImageIndex < imageItems.length - 1
                ? () => requestGuardedAction(() => onSelectId(imageItems[activeImageIndex + 1]!.id))
                : undefined
            }
            onDownload={() => void handleDownload()}
            onClose={() => setLightboxOpen(false)}
          />
        </React.Suspense>
      )}
    </section>
  )
}
