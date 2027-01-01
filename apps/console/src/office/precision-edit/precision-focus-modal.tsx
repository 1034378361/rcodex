import * as React from "react"
import { createPortal } from "react-dom"
import { ArrowLeftIcon, GitCompareArrowsIcon, XIcon } from "lucide-react"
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
import { toast } from "@/components/ui/toast"
import { gatewayApi } from "@/lib/gateway-api"
import {
  fetchOfficeDeliverableVersions,
  fetchOfficePreviewImageBlob,
  fetchOfficePreviewManifest,
  fetchOfficePreviewPageBlob,
  type OfficeDeliverableVersion,
} from "@/office/office-sprint2-api"
import { PrecisionCompareView } from "@/office/precision-edit/precision-compare-view"
import {
  fetchPptSlideElements,
  fetchPrecisionEditCapabilities,
  preparePrecisionEdit,
} from "@/office/precision-edit/precision-edit-api"
import {
  computeStrokesBounds,
  findFirstEmptyInstructionIndex,
  getCircleNum,
  PRECISION_BRUSH_PRESETS,
  PRECISION_MAX_MARKERS,
  removeMarkerAt,
  sanitizePrecisionError,
  type NormalizedStroke,
  type PptSlideElementHotspot,
  type PrecisionDraftMarker,
  type PrecisionEditContext,
  type PrecisionImageEditMode,
  type PrecisionMarkerSubmitItem,
  type PrecisionToolMode,
} from "@/office/precision-edit/precision-edit-types"
import { PrecisionFocusCanvas } from "@/office/precision-edit/precision-focus-canvas"
import { exportStrokesToMaskPngBase64 } from "@/office/precision-edit/precision-mask-canvas"
import {
  PrecisionMarkerList,
  type PrecisionRecipientOption,
} from "@/office/precision-edit/precision-marker-list"

export interface PrecisionFocusModalProps {
  artifactId: string
  title: string
  versionGroupId?: string
  versionNum?: number
  versionCount?: number
  isPpt: boolean
  initialPage: number
  initialTotalPages: number
  initialMarker?: PrecisionDraftMarker | null
  context?: PrecisionEditContext
  onClose: () => void
  onOpenMarket?: () => void
  onSubmittedSuccess?: (versionGroupId: string) => void
}

/**
 * 全屏精修焦点画板（React.lazy 唯一懒加载入口，createPortal 挂载于 document.body 防止被抽屉 transform 截断）。
 * - 严格零毛玻璃滤镜，关闭/切换/翻页全量 revokeObjectURL + 离屏 Canvas 归零释放。
 */
export default function PrecisionFocusModal({
  artifactId,
  title,
  versionGroupId,
  versionNum = 1,
  versionCount = 1,
  isPpt,
  initialPage,
  initialTotalPages,
  initialMarker,
  context,
  onClose,
  onOpenMarket,
  onSubmittedSuccess,
}: PrecisionFocusModalProps) {
  const [workingArtifactId, setWorkingArtifactId] = React.useState(artifactId)
  const [workingVersionNum, setWorkingVersionNum] = React.useState(versionNum)
  const [pageNo, setPageNo] = React.useState(Math.max(1, initialPage))
  const [totalPages, setTotalPages] = React.useState(Math.max(1, initialTotalPages))
  const [mode, setMode] = React.useState<"edit" | "compare">("edit")
  const [versions, setVersions] = React.useState<OfficeDeliverableVersion[]>([])

  const [mediaUrl, setMediaUrl] = React.useState("")
  const [naturalRatio, setNaturalRatio] = React.useState(isPpt ? 16 / 9 : 4 / 3)
  const [elements, setElements] = React.useState<PptSlideElementHotspot[]>([])
  const [hotspotsSupported, setHotspotsSupported] = React.useState(isPpt)
  const [toolMode, setToolMode] = React.useState<PrecisionToolMode>(isPpt ? "element" : "box")
  const [brushSizePx, setBrushSizePx] = React.useState<number>(PRECISION_BRUSH_PRESETS[1].sizePx)
  const [strokes, setStrokes] = React.useState<NormalizedStroke[]>([])

  // PPT 每页未发送标号轻草稿（仅内存 JSON，绝不缓存 ImageData/Base64）
  const pageDraftsRef = React.useRef<Map<number, PrecisionDraftMarker[]>>(new Map())
  const [markers, setMarkers] = React.useState<PrecisionDraftMarker[]>(() =>
    initialMarker ? [initialMarker] : []
  )
  const [activeMarkerId, setActiveMarkerId] = React.useState(initialMarker?.localId ?? "")
  const [invalidMarkerId, setInvalidMarkerId] = React.useState("")
  const [focusInputSignal, setFocusInputSignal] = React.useState(initialMarker ? 1 : 0)

  const [zoomPct, setZoomPct] = React.useState(100)
  const [pan, setPan] = React.useState({ x: 0, y: 0 })
  const [spaceDown, setSpaceDown] = React.useState(false)

  const [imageEditMode, setImageEditMode] = React.useState<PrecisionImageEditMode>("inpaint_ready")
  const [confirmFallbackOpen, setConfirmFallbackOpen] = React.useState(false)
  const [confirmCloseOpen, setConfirmCloseOpen] = React.useState(false)
  const [pendingPageSwitch, setPendingPageSwitch] = React.useState<number | null>(null)
  const [submitting, setSubmitting] = React.useState(false)
  const [submitError, setSubmitError] = React.useState("")

  const [recipientOptions, setRecipientOptions] = React.useState<PrecisionRecipientOption[]>([])
  const [selectedRecipientKey, setSelectedRecipientKey] = React.useState("")
  const undoTimerRef = React.useRef<number | null>(null)

  const effectiveScope = context?.scope ?? "handoff_draft"
  const fixedRecipientName = context?.botName || context?.groupName || ""

  React.useEffect(() => {
    if (!versionGroupId) return
    let alive = true
    void fetchOfficeDeliverableVersions(versionGroupId).then((list) => {
      if (alive) setVersions(list)
    })
    return () => {
      alive = false
    }
  }, [versionGroupId])

  React.useEffect(() => {
    if (effectiveScope !== "handoff_draft") return
    let alive = true
    void gatewayApi
      .listTaskBots()
      .then((res) => {
        if (!alive) return
        const enabled = (res.bots ?? [])
          .filter((b) => b.enabled !== false)
          .map((b) => ({ id: b.id, name: b.name, scope: "taskbot" as const }))
        setRecipientOptions(enabled)
        if (enabled[0]) setSelectedRecipientKey(`taskbot:${enabled[0].id}`)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [effectiveScope])

  React.useEffect(() => {
    const ac = new AbortController()
    void fetchPrecisionEditCapabilities(workingArtifactId, ac.signal).then((caps) => {
      if (!ac.signal.aborted) setImageEditMode(caps.imageEditMode)
    })
    return () => ac.abort()
  }, [workingArtifactId])

  React.useEffect(() => {
    if (mode !== "edit") {
      setMediaUrl("")
      return
    }
    const ac = new AbortController()
    let objectUrl = ""
    const task = isPpt
      ? fetchOfficePreviewPageBlob(workingArtifactId, pageNo, "hd", ac.signal)
      : fetchOfficePreviewImageBlob(workingArtifactId, "preview", ac.signal)

    void task
      .then((blob) => {
        if (ac.signal.aborted) return
        objectUrl = URL.createObjectURL(blob)
        setMediaUrl(objectUrl)
      })
      .catch(() => {
        if (!ac.signal.aborted) setMediaUrl("")
      })

    if (isPpt) {
      void fetchOfficePreviewManifest(workingArtifactId).then((res) => {
        if (ac.signal.aborted || !res) return
        const count = res.totalPages || res.readyPages?.length || res.structuredSlides?.length || 1
        setTotalPages(Math.max(1, count))
      })
    }
    return () => {
      ac.abort()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [isPpt, mode, pageNo, workingArtifactId])

  React.useEffect(() => {
    if (!isPpt || mode !== "edit") {
      setElements([])
      return
    }
    const ac = new AbortController()
    void fetchPptSlideElements(workingArtifactId, pageNo, ac.signal).then((resp) => {
      if (ac.signal.aborted) return
      if (resp && resp.supportsElementHotspots && resp.elements.length > 0) {
        setElements(resp.elements)
        setHotspotsSupported(true)
        if (resp.slideAspectRatio > 0.1) setNaturalRatio(resp.slideAspectRatio)
      } else {
        setElements([])
        setHotspotsSupported(false)
        setToolMode("box")
      }
    })
    return () => ac.abort()
  }, [isPpt, mode, pageNo, workingArtifactId])

  React.useEffect(() => {
    return () => {
      if (undoTimerRef.current !== null) window.clearTimeout(undoTimerRef.current)
    }
  }, [])

  const tryClose = React.useCallback(() => {
    if (markers.length > 0 || strokes.length > 0) setConfirmCloseOpen(true)
    else onClose()
  }, [markers.length, onClose, strokes.length])

  React.useEffect(() => {
    const onDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      const inInput = target && /INPUT|TEXTAREA|SELECT/.test(target.tagName)
      if (e.key === "Escape") {
        if (confirmCloseOpen || confirmFallbackOpen || pendingPageSwitch !== null) return
        tryClose()
      } else if (e.code === "Space" && !inInput) {
        setSpaceDown(true)
      } else if (e.key === "0" && !inInput && !e.metaKey && !e.ctrlKey) {
        setZoomPct(100)
        setPan({ x: 0, y: 0 })
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z" && toolMode === "brush" && !inInput) {
        e.preventDefault()
        setStrokes((prev) => prev.slice(0, -1))
      }
    }
    const onUp = (e: KeyboardEvent) => {
      if (e.code === "Space") setSpaceDown(false)
    }
    window.addEventListener("keydown", onDown)
    window.addEventListener("keyup", onUp)
    return () => {
      window.removeEventListener("keydown", onDown)
      window.removeEventListener("keyup", onUp)
    }
  }, [confirmCloseOpen, confirmFallbackOpen, pendingPageSwitch, toolMode, tryClose])

  const appendMarker = (marker: PrecisionDraftMarker) => {
    if (markers.length >= PRECISION_MAX_MARKERS) {
      toast.add({ title: "单次最多标注 8 处，建议先发送后再继续", type: "warning" })
      return
    }
    setMarkers((prev) => [...prev, marker])
    setActiveMarkerId(marker.localId)
    setInvalidMarkerId("")
    setSubmitError("")
    setFocusInputSignal((s) => s + 1)
  }

  const handleRemoveMarker = (idx: number) => {
    const prevSnapshot = markers
    const { next, removed } = removeMarkerAt(markers, idx)
    setMarkers(next)
    if (removed && activeMarkerId === removed.localId) {
      setActiveMarkerId(next[Math.min(idx, next.length - 1)]?.localId ?? "")
    }
    if (removed) {
      if (undoTimerRef.current !== null) window.clearTimeout(undoTimerRef.current)
      toast.add({
        title: "已删除 1 处标注",
        type: "info",
        actionProps: { children: "撤销", onClick: () => setMarkers(prevSnapshot) },
      })
      undoTimerRef.current = window.setTimeout(() => {
        undoTimerRef.current = null
      }, 3000)
    }
  }

  const applyPageSwitch = (nextPage: number) => {
    pageDraftsRef.current.set(pageNo, markers)
    setPageNo(nextPage)
    const saved = pageDraftsRef.current.get(nextPage) ?? []
    setMarkers(saved)
    setActiveMarkerId(saved[0]?.localId ?? "")
    setStrokes([])
    setPendingPageSwitch(null)
  }

  const requestPageSwitch = (nextPage: number) => {
    const clamped = Math.max(1, Math.min(totalPages, nextPage))
    if (clamped === pageNo) return
    if (markers.length > 0) setPendingPageSwitch(clamped)
    else applyPageSwitch(clamped)
  }

  const commitBrushStrokes = () => {
    const bounds = computeStrokesBounds(strokes)
    if (!bounds) return
    appendMarker({
      localId: `mk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      targetKind: "image_mask",
      elementLabel: "涂抹修改区域",
      bbox: bounds.bbox,
      strokes: strokes.slice(),
      instruction: "",
    })
    setStrokes([])
  }

  const handleSubmit = async (skipFallbackConfirm = false) => {
    if (submitting || markers.length === 0) return
    const emptyIdx = findFirstEmptyInstructionIndex(markers)
    if (emptyIdx >= 0) {
      const target = markers[emptyIdx]!
      setInvalidMarkerId(target.localId)
      setActiveMarkerId(target.localId)
      return
    }
    if (!isPpt && imageEditMode === "agent_regen_fallback" && !skipFallbackConfirm) {
      setConfirmFallbackOpen(true)
      return
    }
    setConfirmFallbackOpen(false)
    setSubmitting(true)
    setSubmitError("")

    try {
      const submitItems: PrecisionMarkerSubmitItem[] = markers.map((m, idx) => {
        const maskPngBase64 =
          m.targetKind === "image_mask" && m.strokes?.length
            ? exportStrokesToMaskPngBase64(m.strokes, naturalRatio)
            : undefined
        return {
          index: idx + 1,
          targetKind: m.targetKind,
          ...(isPpt ? { page: m.page ?? pageNo } : {}),
          ...(m.shapeId ? { shapeId: m.shapeId } : {}),
          elementLabel: m.elementLabel,
          ...(m.elementSummary ? { elementSummary: m.elementSummary } : {}),
          bbox: m.bbox,
          ...(maskPngBase64 ? { maskPngBase64 } : {}),
          instruction: m.instruction.trim(),
        }
      })

      let targetScope = effectiveScope
      let botId = context?.botId
      let groupId = context?.groupId
      if (effectiveScope === "handoff_draft" && selectedRecipientKey) {
        const [rawScope, rawId] = selectedRecipientKey.split(":")
        if (rawScope === "taskbot" && rawId) {
          targetScope = "taskbot"
          botId = rawId
        } else if (rawScope === "botgroup" && rawId) {
          targetScope = "botgroup"
          groupId = rawId
        }
      }

      const prepared = await preparePrecisionEdit(workingArtifactId, {
        targetScope,
        ...(botId ? { botId } : {}),
        ...(groupId ? { groupId } : {}),
        markers: submitItems,
      })

      if (context?.onSubmitPrepared) {
        const ok = await context.onSubmitPrepared(prepared, { scope: targetScope, botId, groupId })
        if (!ok) {
          setSubmitError("发送未完成，已为您保留全部标注，请重试。")
          return
        }
      } else if (targetScope === "taskbot" && botId) {
        await gatewayApi.sendTaskBotChat(botId, prepared.agentPrompt)
      }

      toast.add({
        title: `已打包发送 ${markers.length} 处修改，完成后可在右上角对比版本`,
        type: "info",
      })
      pageDraftsRef.current.delete(pageNo)
      setMarkers([])
      onSubmittedSuccess?.(prepared.versionGroupId)
      onClose()
    } catch (err) {
      setSubmitError(sanitizePrecisionError(err instanceof Error ? err.message : ""))
    } finally {
      setSubmitting(false)
    }
  }

  const canCompare = Math.max(versions.length, versionCount) >= 2
  const nextPinLabel = getCircleNum(Math.min(PRECISION_MAX_MARKERS - 1, markers.length))

  const modalContent = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`精修画板：${title}`}
      className="fixed inset-0 z-50 flex flex-col bg-[var(--office-stage-well)] text-[var(--office-fg)]"
    >
      <header className="rc-header-fade flex h-[52px] shrink-0 items-center justify-between gap-3 bg-[var(--office-card)] px-4 [--rc-fade-surface:var(--office-card)]">
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={() => (mode === "compare" ? setMode("edit") : tryClose())}
            className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-medium text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)]"
          >
            <ArrowLeftIcon className="size-4" />
            <span>{mode === "compare" ? "返回标注" : "返回"}</span>
          </button>
          <strong className="truncate text-[14px] font-semibold">{title}</strong>
          {isPpt && mode === "edit" && (
            <span className="shrink-0 font-mono text-xs text-[var(--office-fg-muted)] tabular-nums">
              · 第 {pageNo} / {totalPages} 页
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {versions.length > 0 && mode === "edit" && (
            <select
              aria-label="切换预览版本"
              value={workingArtifactId}
              onChange={(e) => {
                const picked = versions.find((v) => v.artifactId === e.target.value)
                if (!picked) return
                setWorkingArtifactId(picked.artifactId)
                setWorkingVersionNum(picked.versionNum)
              }}
              className="rounded-lg border border-[var(--office-hairline-strong)] bg-[var(--office-card-warm)] px-2.5 py-1 font-mono text-xs font-medium text-[var(--office-fg)] focus:outline-none"
            >
              {versions.map((v) => (
                <option key={v.artifactId} value={v.artifactId}>
                  v{v.versionNum} {v.artifactId === versions[0]?.artifactId ? "(最新)" : ""}
                </option>
              ))}
            </select>
          )}
          {mode === "edit" && (
            <button
              type="button"
              disabled={!canCompare}
              title={canCompare ? "对比历史版本" : "生成新版本后可对比"}
              onClick={() => setMode("compare")}
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--office-secondary)] px-3 text-xs font-medium text-[var(--office-fg)] hover:bg-[var(--office-hover)] disabled:opacity-45"
            >
              <GitCompareArrowsIcon className="size-3.5" />
              <span>对比版本</span>
            </button>
          )}
          <button
            type="button"
            aria-label="关闭精修画板"
            onClick={tryClose}
            className="inline-flex size-8 items-center justify-center rounded-lg text-[var(--office-fg-muted)] hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)]"
          >
            <XIcon className="size-4" />
          </button>
        </div>
      </header>

      {mode === "compare" ? (
        <PrecisionCompareView
          versions={versions}
          isPpt={isPpt}
          initialPage={pageNo}
          onRevertToVersion={(ver) => {
            setWorkingArtifactId(ver.artifactId)
            setWorkingVersionNum(ver.versionNum)
            setMode("edit")
          }}
        />
      ) : (
        <div className="flex min-h-0 flex-1">
          <PrecisionFocusCanvas
            title={title}
            workingVersionNum={workingVersionNum}
            isPpt={isPpt}
            pageNo={pageNo}
            totalPages={totalPages}
            mediaUrl={mediaUrl}
            naturalRatio={naturalRatio}
            onNaturalRatioChange={setNaturalRatio}
            elements={elements}
            hotspotsSupported={hotspotsSupported}
            toolMode={toolMode}
            onToolModeChange={setToolMode}
            brushSizePx={brushSizePx}
            onBrushSizeChange={setBrushSizePx}
            strokes={strokes}
            onStrokesChange={setStrokes}
            onCommitBrush={commitBrushStrokes}
            markers={markers}
            activeMarkerId={activeMarkerId}
            onSelectMarker={(id) => {
              setActiveMarkerId(id)
              setFocusInputSignal((s) => s + 1)
            }}
            onAppendMarker={appendMarker}
            nextPinLabel={nextPinLabel}
            zoomPct={zoomPct}
            onZoomChange={setZoomPct}
            pan={pan}
            onPanChange={setPan}
            spaceDown={spaceDown}
            onRequestPageSwitch={requestPageSwitch}
          />
          <PrecisionMarkerList
            markers={markers}
            activeMarkerId={activeMarkerId}
            invalidMarkerId={invalidMarkerId}
            focusInputSignal={focusInputSignal}
            onSelectMarker={setActiveMarkerId}
            onChangeInstruction={(localId, value) => {
              setMarkers((prev) =>
                prev.map((m) => (m.localId === localId ? { ...m, instruction: value } : m))
              )
              if (invalidMarkerId === localId && value.trim()) setInvalidMarkerId("")
            }}
            onRemoveMarker={handleRemoveMarker}
            submitting={submitting}
            submitError={submitError}
            scope={effectiveScope}
            fixedRecipientName={fixedRecipientName}
            recipientOptions={recipientOptions}
            selectedRecipientId={selectedRecipientKey}
            onSelectRecipientId={setSelectedRecipientKey}
            onOpenMarket={onOpenMarket}
            onSubmit={() => void handleSubmit(false)}
          />
        </div>
      )}

      <AlertDialog open={confirmFallbackOpen} onOpenChange={setConfirmFallbackOpen}>
        <AlertDialogContent className="max-w-[400px]">
          <AlertDialogHeader>
            <AlertDialogTitle>按标注区域重新生成</AlertDialogTitle>
            <AlertDialogDescription>
              当前将把选区位置交给数字员工重新生成，可能轻微影响周边细节，原图会完好保留为历史版本。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction onClick={() => void handleSubmit(true)}>
              继续生成
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmCloseOpen} onOpenChange={setConfirmCloseOpen}>
        <AlertDialogContent className="max-w-[400px]">
          <AlertDialogHeader>
            <AlertDialogTitle>还有未发送的修改意见</AlertDialogTitle>
            <AlertDialogDescription>
              当前还有 {markers.length} 处标注未发送，离开后本次标注草稿将不会保留。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>继续编辑</AlertDialogCancel>
            <AlertDialogAction onClick={onClose}>放弃并离开</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={pendingPageSwitch !== null}
        onOpenChange={(o) => !o && setPendingPageSwitch(null)}
      >
        <AlertDialogContent className="max-w-[400px]">
          <AlertDialogHeader>
            <AlertDialogTitle>保留本页标注并翻页？</AlertDialogTitle>
            <AlertDialogDescription>
              第 {pageNo} 页还有 {markers.length} 处未发送的修改意见，暂存后切回本页仍可继续编辑。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>留在本页</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => pendingPageSwitch !== null && applyPageSwitch(pendingPageSwitch)}
            >
              保留草稿并翻页
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )

  return typeof document !== "undefined" ? createPortal(modalContent, document.body) : null
}
