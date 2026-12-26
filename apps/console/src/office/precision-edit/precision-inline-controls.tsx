import * as React from "react"
import { CrosshairIcon, Maximize2Icon } from "lucide-react"
import { PrecisionBrushControls } from "@/office/precision-edit/precision-brush-bar"
import type {
  NormalizedStroke,
  PrecisionToolMode,
} from "@/office/precision-edit/precision-edit-types"
import { cn } from "@/lib/utils"

/** 仅桌面端（>=1024px）启用选中微调与全屏精修画板，窄屏完全不挂载监听与懒加载模块。 */
export function useIsDesktopPrecision(): boolean {
  const [isDesktop, setIsDesktop] = React.useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(min-width: 1024px)").matches
      : false
  )

  React.useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return
    const mq = window.matchMedia("(min-width: 1024px)")
    const onChange = () => setIsDesktop(mq.matches)
    onChange()
    mq.addEventListener("change", onChange)
    return () => mq.removeEventListener("change", onChange)
  }, [])

  return isDesktop
}

/** 预览控制条右侧轻置双入口：[选中微调 / 退出微调] + [精修画板]。 */
export function PrecisionStageButtons({
  inlineActive,
  onToggleInline,
  onOpenFocus,
}: {
  inlineActive: boolean
  onToggleInline: () => void
  onOpenFocus: () => void
}) {
  return (
    <div className="inline-flex items-center gap-1">
      <button
        type="button"
        aria-pressed={inlineActive}
        onClick={onToggleInline}
        className={cn(
          "inline-flex h-8 items-center gap-1.5 rounded-[10px] px-2.5 text-xs transition-colors",
          inlineActive
            ? "bg-[var(--office-vermilion-soft)] font-semibold text-[var(--office-vermilion)]"
            : "font-medium text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)]"
        )}
      >
        <CrosshairIcon className="size-3.5" />
        <span>{inlineActive ? "退出微调" : "选中微调"}</span>
      </button>
      <button
        type="button"
        onClick={onOpenFocus}
        className="inline-flex h-8 items-center gap-1.5 rounded-[10px] px-2.5 text-xs font-medium text-[var(--office-fg-secondary)] transition-colors hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)]"
      >
        <Maximize2Icon className="size-3.5" />
        <span>精修画板</span>
      </button>
    </div>
  )
}

/** 开启原位微调后的单行轻工具条。 */
export function PrecisionInlineToolbar({
  isPpt,
  toolMode,
  onToolModeChange,
  brushSizePx,
  onBrushSizeChange,
  strokes,
  onUndoStroke,
  onClearStrokes,
  fallbackReason,
}: {
  isPpt: boolean
  toolMode: PrecisionToolMode
  onToolModeChange: (mode: PrecisionToolMode) => void
  brushSizePx: number
  onBrushSizeChange: (sizePx: number) => void
  strokes: NormalizedStroke[]
  onUndoStroke: () => void
  onClearStrokes: () => void
  fallbackReason?: string
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--office-hairline)] bg-[var(--office-card-warm)] px-3.5 py-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-[10px] bg-[var(--office-secondary)] p-[3px]">
          {(isPpt
            ? [
                { id: "element" as const, label: "点选元素" },
                { id: "box" as const, label: "框选区域" },
              ]
            : [
                { id: "box" as const, label: "框选区域" },
                { id: "brush" as const, label: "涂抹修改" },
              ]
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => onToolModeChange(opt.id)}
              className={cn(
                "rounded-md px-2.5 py-1 text-xs transition-colors",
                toolMode === opt.id
                  ? "bg-[var(--office-card)] font-semibold text-[var(--office-fg)] shadow-2xs"
                  : "font-medium text-[var(--office-fg-secondary)] hover:text-[var(--office-fg)]"
              )}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {!isPpt && toolMode === "brush" && (
          <PrecisionBrushControls
            brushSizePx={brushSizePx}
            onBrushSizeChange={onBrushSizeChange}
            strokeCount={strokes.length}
            onUndo={onUndoStroke}
            onClear={onClearStrokes}
          />
        )}
      </div>

      {fallbackReason && (
        <span className="text-[11px] text-[var(--office-fg-muted)]">{fallbackReason}</span>
      )}
    </div>
  )
}
