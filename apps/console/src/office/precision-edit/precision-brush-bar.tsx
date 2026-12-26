import { Trash2Icon, Undo2Icon } from "lucide-react"
import { PRECISION_BRUSH_PRESETS } from "@/office/precision-edit/precision-edit-types"
import { cn } from "@/lib/utils"

interface PrecisionBrushControlsProps {
  brushSizePx: number
  onBrushSizeChange: (sizePx: number) => void
  strokeCount: number
  onUndo: () => void
  onClear: () => void
  className?: string
}

/** 3 档圆点笔刷 + 单步撤销 + 清除（供原位微调条与全屏画板底栏共同复用，零毛玻璃）。 */
export function PrecisionBrushControls({
  brushSizePx,
  onBrushSizeChange,
  strokeCount,
  onUndo,
  onClear,
  className,
}: PrecisionBrushControlsProps) {
  return (
    <div className={cn("inline-flex shrink-0 items-center gap-1.5 @max-[519px]/office-stage:gap-0.5", className)}>
      <div
        role="group"
        aria-label="笔刷粗细"
        className="inline-flex items-center gap-1 rounded-[10px] bg-[var(--office-secondary)] p-[3px] @max-[519px]/office-stage:gap-0.5 @max-[519px]/office-stage:p-[2px]"
      >
        {PRECISION_BRUSH_PRESETS.map((preset) => {
          const active = brushSizePx === preset.sizePx
          const dotPx = preset.id === "sm" ? 6 : preset.id === "md" ? 10 : 14
          return (
            <button
              key={preset.id}
              type="button"
              title={`笔刷：${preset.label}`}
              aria-pressed={active}
              onClick={() => onBrushSizeChange(preset.sizePx)}
              className={cn(
                "inline-flex size-6 items-center justify-center rounded-md transition-colors @max-[519px]/office-stage:size-5",
                active
                  ? "bg-[var(--office-card)] text-[var(--office-vermilion)] shadow-2xs"
                  : "text-[var(--office-fg-secondary)] hover:text-[var(--office-fg)]"
              )}
            >
              <span
                aria-hidden="true"
                className="rounded-full bg-current"
                style={{ width: dotPx, height: dotPx }}
              />
            </button>
          )
        })}
      </div>

      <button
        type="button"
        disabled={strokeCount === 0}
        onClick={onUndo}
        title="撤销上一笔"
        aria-label="撤销上一笔"
        className="inline-flex h-7 shrink-0 items-center justify-center gap-1 rounded-lg px-1.5 text-xs font-medium whitespace-nowrap text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] disabled:opacity-35 @max-[519px]/office-stage:size-6 @max-[519px]/office-stage:px-0"
      >
        <Undo2Icon className="size-3.5" />
        <span className="@max-[519px]/office-stage:hidden">撤销</span>
      </button>

      <button
        type="button"
        disabled={strokeCount === 0}
        onClick={onClear}
        title="清除当前涂抹"
        aria-label="清除当前涂抹"
        className="inline-flex h-7 shrink-0 items-center justify-center gap-1 rounded-lg px-1.5 text-xs font-medium whitespace-nowrap text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] disabled:opacity-35 @max-[519px]/office-stage:size-6 @max-[519px]/office-stage:px-0"
      >
        <Trash2Icon className="size-3.5" />
        <span className="@max-[519px]/office-stage:hidden">清除</span>
      </button>
    </div>
  )
}

/** 图片多笔聚合涂抹完成浮胶囊（防一笔生成一个碎标号）。 */
export function PrecisionBrushCommitPill({
  nextIndexLabel,
  onCancel,
  onCommit,
  className,
}: {
  nextIndexLabel: string
  onCancel: () => void
  onCommit: () => void
  className?: string
}) {
  return (
    <div
      className={cn(
        "office-card-surface inline-flex items-center gap-2 rounded-full py-1.5 pr-2 pl-3.5 text-xs shadow-[var(--office-shadow-lift)]",
        className
      )}
    >
      <span className="font-medium text-[var(--office-fg-secondary)]">已涂抹区域</span>
      <button
        type="button"
        onClick={onCancel}
        className="rounded-full px-2 py-1 font-medium text-[var(--office-fg-muted)] hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)]"
      >
        取消
      </button>
      <button
        type="button"
        onClick={onCommit}
        className="rounded-full bg-[var(--office-vermilion-solid)] px-3 py-1 font-semibold text-[var(--office-vermilion-on-solid)] hover:opacity-90"
      >
        完成涂抹 → 记为 {nextIndexLabel}
      </button>
    </div>
  )
}
