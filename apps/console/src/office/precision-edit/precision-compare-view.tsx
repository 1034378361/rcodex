import * as React from "react"
import { ArrowLeftRightIcon, ChevronLeftIcon, ChevronRightIcon } from "lucide-react"
import { Spinner } from "@/components/ui/spinner"
import {
  fetchOfficePreviewImageBlob,
  fetchOfficePreviewManifest,
  fetchOfficePreviewPageBlob,
  type OfficeDeliverableVersion,
} from "@/office/office-sprint2-api"
import {
  computeFittedStageSize,
  resolveComparePageState,
} from "@/office/precision-edit/precision-edit-types"
import { cn } from "@/lib/utils"

type CompareMode = "curtain" | "side"

interface CompareSlotState {
  loading: boolean
  url: string
  totalPages: number
  missingPage: boolean
}

function formatVerTime(iso?: string): string {
  if (!iso) return ""
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ""
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function useCompareSlotMedia(
  artifactId: string,
  isPpt: boolean,
  pageNo: number
): CompareSlotState {
  const [totalPages, setTotalPages] = React.useState(0)
  const [readyPages, setReadyPages] = React.useState<number[]>([])
  const [manifestLoaded, setManifestLoaded] = React.useState(false)
  const [url, setUrl] = React.useState("")
  const [loading, setLoading] = React.useState(false)

  React.useEffect(() => {
    if (!artifactId) {
      setTotalPages(0)
      setReadyPages([])
      setManifestLoaded(false)
      return
    }
    if (!isPpt) {
      setTotalPages(1)
      setReadyPages([1])
      setManifestLoaded(true)
      return
    }
    let alive = true
    setManifestLoaded(false)
    void fetchOfficePreviewManifest(artifactId).then((res) => {
      if (!alive) return
      const pages = res?.readyPages?.length
        ? res.readyPages
        : res?.structuredSlides?.map((s) => s.page) ?? []
      const count = res?.totalPages || pages.length || 0
      setTotalPages(count)
      setReadyPages(res?.readyPages ?? [])
      setManifestLoaded(true)
    })
    return () => {
      alive = false
    }
  }, [artifactId, isPpt])

  const { missingPage } = resolveComparePageState(pageNo, totalPages, manifestLoaded, isPpt)

  React.useEffect(() => {
    setUrl("")
    if (!artifactId || !manifestLoaded || missingPage) {
      setLoading(false)
      return
    }
    if (isPpt && readyPages.length > 0 && !readyPages.includes(pageNo)) {
      setLoading(false)
      return
    }

    const ac = new AbortController()
    let objectUrl = ""
    setLoading(true)

    const task = isPpt
      ? fetchOfficePreviewPageBlob(artifactId, pageNo, "hd", ac.signal)
      : fetchOfficePreviewImageBlob(artifactId, "preview", ac.signal)

    void task
      .then((blob) => {
        if (ac.signal.aborted) return
        objectUrl = URL.createObjectURL(blob)
        setUrl(objectUrl)
      })
      .catch(() => {
        if (!ac.signal.aborted) setUrl("")
      })
      .finally(() => {
        if (!ac.signal.aborted) setLoading(false)
      })

    return () => {
      ac.abort()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [artifactId, isPpt, manifestLoaded, missingPage, pageNo, readyPages])

  return { loading: loading || !manifestLoaded, url, totalPages, missingPage }
}

/**
 * v1 / v2 版本对比视图（卷帘 clip-path GPU 合成 + 并排同步对照 + PPT 页数不一致空页卡）。
 * - 最多并存 2 路 ObjectURL，切版/翻页/卸载即刻全量 revokeObjectURL；
 * - 零毛玻璃滤镜，零 width/left 动画。
 */
export function PrecisionCompareView({
  versions,
  isPpt,
  initialPage,
  onRevertToVersion,
}: {
  versions: OfficeDeliverableVersion[]
  isPpt: boolean
  initialPage: number
  onRevertToVersion: (version: OfficeDeliverableVersion) => void
}) {
  const newest = versions[0]
  const previous = versions[1] ?? versions[0]

  const [leftId, setLeftId] = React.useState(previous?.artifactId ?? "")
  const [rightId, setRightId] = React.useState(newest?.artifactId ?? "")
  const [mode, setMode] = React.useState<CompareMode>("curtain")
  const [pageNo, setPageNo] = React.useState(Math.max(1, initialPage))
  const [splitPct, setSplitPct] = React.useState(50)
  const [dragging, setDragging] = React.useState(false)
  const [naturalRatio, setNaturalRatio] = React.useState(isPpt ? 16 / 9 : 4 / 3)
  const [availBox, setAvailBox] = React.useState({ width: 960, height: 560 })
  const viewportRef = React.useRef<HTMLDivElement | null>(null)
  const curtainRef = React.useRef<HTMLDivElement | null>(null)

  const leftVer = versions.find((v) => v.artifactId === leftId) ?? previous
  const rightVer = versions.find((v) => v.artifactId === rightId) ?? newest

  const leftMedia = useCompareSlotMedia(leftVer?.artifactId ?? "", isPpt, pageNo)
  const rightMedia = useCompareSlotMedia(rightVer?.artifactId ?? "", isPpt, pageNo)

  const maxPages = Math.max(1, leftMedia.totalPages, rightMedia.totalPages)
  const pageCountDiffers =
    isPpt &&
    leftMedia.totalPages > 0 &&
    rightMedia.totalPages > 0 &&
    leftMedia.totalPages !== rightMedia.totalPages
  const hasMismatch = isPpt && (leftMedia.missingPage || rightMedia.missingPage)

  // P1-2：实时测量对比区可视宽高，横图/方图/竖版海报卷帘对比均 100% 完整无裁切
  React.useEffect(() => {
    const el = viewportRef.current
    if (!el) return
    const measure = () => {
      const r = el.getBoundingClientRect()
      if (r.width > 0 && r.height > 0) {
        setAvailBox({
          width: Math.max(240, r.width - 48),
          height: Math.max(200, r.height - (isPpt && maxPages > 1 ? 104 : 48)),
        })
      }
    }
    measure()
    if (typeof ResizeObserver === "undefined") return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [isPpt, maxPages])

  const curtainSize = computeFittedStageSize(availBox.width, availBox.height, naturalRatio)

  const updateSplitFromClientX = React.useCallback((clientX: number) => {
    const rect = curtainRef.current?.getBoundingClientRect()
    if (!rect || rect.width <= 0) return
    const pct = ((clientX - rect.left) / rect.width) * 100
    setSplitPct(Math.max(5, Math.min(95, pct)))
  }, [])

  const renderMediaFrame = (slot: CompareSlotState, ver?: OfficeDeliverableVersion, inCurtain = false) => {
    const label = `v${ver?.versionNum ?? 1}`
    if (slot.missingPage) {
      return (
        <div
          className={cn(
            "flex w-full flex-col items-center justify-center gap-2 rounded-[var(--radius-2xl)] bg-[var(--surface-l2)] text-xs text-[var(--office-fg-muted)] shadow-[var(--rc-elev-l2)]",
            inCurtain ? "h-full" : isPpt ? "aspect-[16/9]" : "min-h-[320px]"
          )}
        >
          <strong className="text-[13px] font-semibold text-[var(--office-fg-secondary)]">
            {label} 无第 {pageNo} 页
          </strong>
          <span>
            {label} 共 {slot.totalPages} 页
          </span>
        </div>
      )
    }
    return (
      <div
        className={cn(
          "office-card-surface relative flex w-full items-center justify-center overflow-hidden rounded-2xl bg-[var(--office-card)]",
          inCurtain ? "h-full" : isPpt ? "aspect-[16/9]" : "max-h-[calc(100dvh-210px)]"
        )}
      >
        {slot.loading ? (
          <div className="flex items-center gap-2 text-xs text-[var(--office-fg-muted)]">
            <Spinner className="size-4" />
            <span>正在加载 {label}…</span>
          </div>
        ) : slot.url ? (
          <img
            src={slot.url}
            alt={`${label} 对比画面`}
            onLoad={(e) => {
              const img = e.currentTarget
              if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                setNaturalRatio(img.naturalWidth / img.naturalHeight)
              }
            }}
            className={cn(
              "select-none",
              inCurtain
                ? "h-full w-full object-fill"
                : isPpt
                  ? "h-full w-full object-contain"
                  : "max-h-[calc(100dvh-210px)] w-auto max-w-full object-contain"
            )}
            draggable={false}
          />
        ) : (
          <span className="text-xs text-[var(--office-fg-muted)]">
            {label} 暂未生成预览图
          </span>
        )}
      </div>
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[var(--office-stage-well)]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--office-hairline)] bg-[var(--office-card)] px-5 py-2.5">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select
            aria-label="选择左侧旧版本"
            value={leftVer?.artifactId ?? ""}
            onChange={(e) => setLeftId(e.target.value)}
            className="rounded-lg border border-[var(--office-hairline-strong)] bg-[var(--office-card-warm)] px-2.5 py-1.5 font-medium text-[var(--office-fg)] focus:outline-none"
          >
            {versions.map((v) => (
              <option key={v.artifactId} value={v.artifactId}>
                v{v.versionNum} · {formatVerTime(v.updatedAt)}
              </option>
            ))}
          </select>
          <span className="font-mono text-[var(--office-fg-muted)]">vs</span>
          <select
            aria-label="选择右侧新版本"
            value={rightVer?.artifactId ?? ""}
            onChange={(e) => setRightId(e.target.value)}
            className="rounded-lg border border-[var(--office-hairline-strong)] bg-[var(--office-card-warm)] px-2.5 py-1.5 font-medium text-[var(--office-fg)] focus:outline-none"
          >
            {versions.map((v) => (
              <option key={v.artifactId} value={v.artifactId}>
                v{v.versionNum} · {formatVerTime(v.updatedAt)}
              </option>
            ))}
          </select>
          {pageCountDiffers && (
            <span className="rounded-full bg-[var(--warning-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--warning-foreground)] tabular-nums">
              v{leftVer?.versionNum ?? 1} 共 {leftMedia.totalPages} 页 · v{rightVer?.versionNum ?? 2} 共 {rightMedia.totalPages} 页
            </span>
          )}
        </div>

        <div className="flex items-center gap-2.5">
          <div
            role="tablist"
            aria-label="对比模式"
            className="inline-flex rounded-[10px] bg-[var(--office-secondary)] p-[3px]"
          >
            {(
              [
                { id: "curtain", label: "卷帘对比" },
                { id: "side", label: "并排对比" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                role="tab"
                aria-selected={mode === opt.id}
                onClick={() => setMode(opt.id)}
                className={cn(
                  "rounded-md px-2.5 py-1 text-xs transition-colors",
                  mode === opt.id
                    ? "bg-[var(--office-card)] font-semibold text-[var(--office-fg)] shadow-2xs"
                    : "font-medium text-[var(--office-fg-secondary)] hover:text-[var(--office-fg)]"
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {leftVer && (
            <button
              type="button"
              onClick={() => onRevertToVersion(leftVer)}
              className="rounded-full bg-[var(--office-secondary)] px-3 py-1.5 text-xs font-medium text-[var(--office-fg)] hover:bg-[var(--office-hover)]"
            >
              基于 v{leftVer.versionNum} 重新微调
            </button>
          )}
        </div>
      </div>

      <div
        ref={viewportRef}
        className="relative flex min-h-0 flex-1 flex-col items-center justify-center overflow-auto p-5"
      >
        {hasMismatch && mode === "curtain" && (
          <div className="mb-3 rounded-full bg-[var(--warning-soft)] px-3.5 py-1 text-xs font-medium text-[var(--warning-foreground)]">
            两版页数不同，建议切至并排对比查看
          </div>
        )}

        {mode === "curtain" ? (
          <div
            ref={curtainRef}
            style={
              {
                "--split": `${splitPct.toFixed(1)}%`,
                width: `${curtainSize.width}px`,
                height: `${curtainSize.height}px`,
              } as React.CSSProperties
            }
            className="office-card-surface relative shrink-0 overflow-hidden rounded-2xl bg-[var(--office-card)] select-none"
          >
            {/* 底层：右侧新版 */}
            <div className="absolute inset-0">
              {renderMediaFrame(rightMedia, rightVer, true)}
            </div>

            {/* 顶层：左侧旧版（纯百分比 clip-path GPU 合成裁切） */}
            <div
              className="absolute inset-0"
              style={{ clipPath: "inset(0 calc(100% - var(--split)) 0 0)" }}
            >
              {renderMediaFrame(leftMedia, leftVer, true)}
            </div>

            {/* 白名单：媒体对比画面角标与抓柄，使用高对比深浅固定色确保任意画稿底色下清晰可读 */}
            <span className="pointer-events-none absolute top-3 left-3 rounded-full bg-[#181715]/80 px-2.5 py-0.5 text-[11px] font-semibold text-white">
              v{leftVer?.versionNum ?? 1} 旧版
            </span>
            <span className="pointer-events-none absolute top-3 right-3 rounded-full bg-[#181715]/80 px-2.5 py-0.5 text-[11px] font-semibold text-white">
              v{rightVer?.versionNum ?? 2} 新版
            </span>

            {/* 卷帘滑杆竖线 + 纯白抓柄 */}
            <div
              style={{ left: "var(--split)" }}
              className="pointer-events-none absolute top-0 bottom-0 w-[2px] -translate-x-1/2 bg-white shadow-[0_0_8px_rgba(0,0,0,0.35)]"
            />
            <button
              type="button"
              role="slider"
              aria-label="左右拖动对比新旧版本"
              aria-valuemin={5}
              aria-valuemax={95}
              aria-valuenow={Math.round(splitPct)}
              style={{ left: "var(--split)" }}
              onPointerDown={(e) => {
                setDragging(true)
                e.currentTarget.setPointerCapture(e.pointerId)
              }}
              onPointerMove={(e) => {
                if (!dragging) return
                updateSplitFromClientX(e.clientX)
              }}
              onPointerUp={() => setDragging(false)}
              onPointerCancel={() => setDragging(false)}
              onKeyDown={(e) => {
                const step = e.shiftKey ? 1 : 5
                if (e.key === "ArrowLeft") {
                  e.preventDefault()
                  setSplitPct((v) => Math.max(5, v - step))
                } else if (e.key === "ArrowRight") {
                  e.preventDefault()
                  setSplitPct((v) => Math.min(95, v + step))
                }
              }}
              className="absolute top-1/2 flex size-9 -translate-x-1/2 -translate-y-1/2 touch-none items-center justify-center rounded-full bg-white text-[#181715] shadow-[0_4px_14px_rgba(0,0,0,0.28)] select-none focus:ring-2 focus:ring-[var(--office-vermilion)] focus:outline-none"
            >
              <ArrowLeftRightIcon className="size-4" />
            </button>
          </div>
        ) : (
          <div className="mx-auto grid w-full max-w-[1360px] grid-cols-2 gap-5">
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between px-1 text-xs">
                <span className="font-semibold text-[var(--office-fg)]">
                  v{leftVer?.versionNum ?? 1} · {formatVerTime(leftVer?.updatedAt)}
                </span>
                {leftVer && (
                  <button
                    type="button"
                    onClick={() => onRevertToVersion(leftVer)}
                    className="font-medium text-[var(--office-vermilion)] hover:underline"
                  >
                    基于此版重新微调
                  </button>
                )}
              </div>
              {renderMediaFrame(leftMedia, leftVer)}
            </div>

            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between px-1 text-xs">
                <span className="font-semibold text-[var(--office-fg)]">
                  v{rightVer?.versionNum ?? 2} · {formatVerTime(rightVer?.updatedAt)}
                </span>
                <span className="text-[var(--office-fg-muted)]">
                  {rightMedia.totalPages > 1 ? `共 ${rightMedia.totalPages} 页` : "当前对比版"}
                </span>
              </div>
              {renderMediaFrame(rightMedia, rightVer)}
            </div>
          </div>
        )}

        {isPpt && maxPages > 1 && (
          <div className="office-card-surface mt-5 inline-flex items-center gap-2 rounded-2xl px-3 py-1.5 shadow-[var(--office-shadow-lift)]">
            <button
              type="button"
              disabled={pageNo <= 1}
              onClick={() => setPageNo((p) => Math.max(1, p - 1))}
              className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-xs font-medium text-[var(--office-fg)] hover:bg-[var(--office-muted)] disabled:opacity-35"
            >
              <ChevronLeftIcon className="size-3.5" />
              <span>上一页</span>
            </button>
            <span className="px-2 font-mono text-xs font-medium text-[var(--office-fg-secondary)] tabular-nums">
              P{pageNo} / {maxPages}
            </span>
            <button
              type="button"
              disabled={pageNo >= maxPages}
              onClick={() => setPageNo((p) => Math.min(maxPages, p + 1))}
              className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-xs font-medium text-[var(--office-fg)] hover:bg-[var(--office-muted)] disabled:opacity-35"
            >
              <span>下一页</span>
              <ChevronRightIcon className="size-3.5" />
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
