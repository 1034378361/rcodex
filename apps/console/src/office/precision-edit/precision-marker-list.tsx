import * as React from "react"
import { Trash2Icon } from "lucide-react"
import { Spinner } from "@/components/ui/spinner"
import {
  getCircleNum,
  PRECISION_COUNT_WARN_THRESHOLD,
  PRECISION_MAX_INSTRUCTION_LEN,
  PRECISION_MAX_MARKERS,
  type PrecisionDraftMarker,
  type PrecisionTargetScope,
} from "@/office/precision-edit/precision-edit-types"
import { cn } from "@/lib/utils"

export interface PrecisionRecipientOption {
  id: string
  name: string
  scope: "taskbot" | "botgroup"
}

interface PrecisionMarkerListProps {
  markers: PrecisionDraftMarker[]
  activeMarkerId: string
  invalidMarkerId: string
  onSelectMarker: (localId: string) => void
  onChangeInstruction: (localId: string, value: string) => void
  onRemoveMarker: (index: number) => void
  submitting: boolean
  submitError?: string
  scope: PrecisionTargetScope
  fixedRecipientName?: string
  recipientOptions: PrecisionRecipientOption[]
  selectedRecipientId: string
  onSelectRecipientId: (id: string) => void
  onOpenMarket?: () => void
  onSubmit: () => void
  focusInputSignal?: number
}

/**
 * 全屏精修焦点画板右侧 332px 清爽修改清单。
 * - 严格保持唯一实底主按钮「打包发送修改 (N)」；
 * - 双向联动高亮、删除重排、空意见红字拦截与滚动聚焦、超 160 字等宽计数。
 */
export function PrecisionMarkerList({
  markers,
  activeMarkerId,
  invalidMarkerId,
  onSelectMarker,
  onChangeInstruction,
  onRemoveMarker,
  submitting,
  submitError,
  scope,
  fixedRecipientName,
  recipientOptions,
  selectedRecipientId,
  onSelectRecipientId,
  onOpenMarket,
  onSubmit,
  focusInputSignal = 0,
}: PrecisionMarkerListProps) {
  const inputRefs = React.useRef<Map<string, HTMLTextAreaElement>>(new Map())

  React.useEffect(() => {
    if (!activeMarkerId) return
    const el = inputRefs.current.get(activeMarkerId)
    if (!el) return
    el.scrollIntoView({ block: "nearest", behavior: "smooth" })
    if (focusInputSignal > 0) {
      el.focus()
    }
  }, [activeMarkerId, focusInputSignal])

  React.useEffect(() => {
    if (!invalidMarkerId) return
    const el = inputRefs.current.get(invalidMarkerId)
    if (el) {
      el.scrollIntoView({ block: "center", behavior: "smooth" })
      el.focus()
    }
  }, [invalidMarkerId])

  const reachedMax = markers.length >= PRECISION_MAX_MARKERS
  const needRecipientPicker = scope === "handoff_draft"
  const noEmployees = needRecipientPicker && recipientOptions.length === 0

  return (
    <aside className="flex w-[332px] shrink-0 flex-col border-l border-[var(--office-hairline)] bg-[var(--office-card)]">
      <div className="flex items-center justify-between border-b border-[var(--office-hairline)] px-4 py-3">
        <span className="text-[13px] font-semibold text-[var(--office-fg)]">修改清单</span>
        <span
          className={cn(
            "font-mono text-xs font-medium tabular-nums",
            reachedMax
              ? "text-[var(--warning-foreground)]"
              : "text-[var(--office-fg-muted)]"
          )}
        >
          {markers.length} / {PRECISION_MAX_MARKERS}
        </span>
      </div>

      <div className="flex-1 space-y-2.5 overflow-y-auto p-3">
        {reachedMax && (
          <div className="rounded-xl bg-[var(--warning-soft)] px-3 py-2 text-[11px] leading-relaxed text-[var(--warning-foreground)]">
            单次最多标注 8 处，建议先发送后再继续添加。
          </div>
        )}

        {markers.length === 0 ? (
          <div className="flex h-full min-h-[220px] flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-[var(--office-hairline-strong)] bg-[var(--office-card-warm)] px-6 text-center">
            <span className="text-[13px] font-medium text-[var(--office-fg-secondary)]">
              还没有添加标注
            </span>
            <p className="text-xs leading-relaxed text-[var(--office-fg-muted)]">
              在左侧画布上点击元素、框选或涂抹需要修改的位置。
            </p>
          </div>
        ) : (
          markers.map((marker, idx) => {
            const isActive = marker.localId === activeMarkerId
            const isInvalid = marker.localId === invalidMarkerId && !marker.instruction.trim()
            const len = marker.instruction.length
            return (
              <div
                key={marker.localId}
                onClick={() => onSelectMarker(marker.localId)}
                className={cn(
                  "group rounded-2xl border p-3 transition-colors",
                  isActive
                    ? "border-[var(--office-vermilion)]/55 bg-[var(--office-vermilion-tint)]"
                    : "border-[var(--office-hairline)] bg-[var(--office-card-warm)] hover:border-[var(--office-hairline-strong)]"
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-[var(--office-vermilion-solid)] font-mono text-[10px] font-bold text-[var(--office-vermilion-on-solid)] tabular-nums">
                      {getCircleNum(idx)}
                    </span>
                    <span className="truncate text-xs font-semibold text-[var(--office-fg)]">
                      {marker.elementLabel}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={submitting}
                    aria-label={`删除第 ${idx + 1} 处标注`}
                    onClick={(e) => {
                      e.stopPropagation()
                      onRemoveMarker(idx)
                    }}
                    className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-[var(--office-fg-muted)] opacity-70 transition-opacity hover:bg-[var(--office-muted)] hover:text-[var(--destructive-foreground)] group-hover:opacity-100 disabled:opacity-30"
                  >
                    <Trash2Icon className="size-3.5" />
                  </button>
                </div>

                {marker.elementSummary && (
                  <p className="mt-1 truncate text-[11px] text-[var(--office-fg-muted)]">
                    「{marker.elementSummary}」
                  </p>
                )}

                <textarea
                  ref={(el) => {
                    if (el) inputRefs.current.set(marker.localId, el)
                    else inputRefs.current.delete(marker.localId)
                  }}
                  rows={2}
                  disabled={submitting}
                  maxLength={PRECISION_MAX_INSTRUCTION_LEN}
                  value={marker.instruction}
                  onFocus={() => onSelectMarker(marker.localId)}
                  onChange={(e) => onChangeInstruction(marker.localId, e.target.value)}
                  placeholder="输入想怎么改，如：字号放大、结论先行…"
                  className={cn(
                    "mt-2 w-full resize-none rounded-xl border bg-[var(--office-muted)] px-2.5 py-2 text-[13px] leading-[1.55] text-[var(--office-fg)] placeholder:text-[var(--office-fg-muted)] focus:outline-none disabled:opacity-60",
                    isInvalid
                      ? "border-[var(--destructive)] focus:border-[var(--destructive)]"
                      : "border-transparent focus:border-[var(--office-vermilion)]/60"
                  )}
                />

                {(isInvalid || len >= PRECISION_COUNT_WARN_THRESHOLD) && (
                  <div className="mt-1 flex items-center justify-between gap-2 text-[11px]">
                    {isInvalid ? (
                      <span className="font-medium text-[var(--destructive-foreground)]">
                        请填写修改意见或删除该标注
                      </span>
                    ) : (
                      <span />
                    )}
                    {len >= PRECISION_COUNT_WARN_THRESHOLD && (
                      <span className="font-mono text-[var(--office-fg-muted)] tabular-nums">
                        {len}/{PRECISION_MAX_INSTRUCTION_LEN}
                      </span>
                    )}
                  </div>
                )}
              </div>
            )
          })
        )}
      </div>

      <div className="space-y-2.5 border-t border-[var(--office-hairline)] p-4">
        {submitError && (
          <div className="rounded-xl bg-[var(--destructive)]/10 px-3 py-2 text-xs leading-relaxed text-[var(--destructive-foreground)]">
            {submitError}
          </div>
        )}

        {needRecipientPicker ? (
          noEmployees ? (
            <div className="flex items-center justify-between gap-2 rounded-xl bg-[var(--office-muted)] px-3 py-2 text-xs text-[var(--office-fg-secondary)]">
              <span>暂无数字员工可执行</span>
              {onOpenMarket && (
                <button
                  type="button"
                  onClick={onOpenMarket}
                  className="shrink-0 font-semibold text-[var(--office-vermilion)] hover:underline"
                >
                  去聘用 →
                </button>
              )}
            </div>
          ) : (
            <label className="flex items-center justify-between gap-2 text-xs text-[var(--office-fg-secondary)]">
              <span className="shrink-0">交给：</span>
              <select
                value={selectedRecipientId}
                disabled={submitting}
                onChange={(e) => onSelectRecipientId(e.target.value)}
                className="min-w-0 flex-1 rounded-lg border border-[var(--office-hairline-strong)] bg-[var(--office-card-warm)] px-2.5 py-1.5 text-xs font-medium text-[var(--office-fg)] focus:border-[var(--office-vermilion)] focus:outline-none"
              >
                {recipientOptions.map((opt) => (
                  <option key={`${opt.scope}:${opt.id}`} value={`${opt.scope}:${opt.id}`}>
                    {opt.name}
                  </option>
                ))}
              </select>
            </label>
          )
        ) : (
          fixedRecipientName && (
            <div className="flex items-center justify-between text-xs text-[var(--office-fg-secondary)]">
              <span>交给：{fixedRecipientName}</span>
            </div>
          )
        )}

        <button
          type="button"
          disabled={submitting || markers.length === 0 || noEmployees}
          onClick={onSubmit}
          className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-full bg-[var(--office-primary)] text-[13px] font-semibold text-[var(--office-primary-fg)] transition-opacity hover:opacity-90 disabled:opacity-45"
        >
          {submitting ? (
            <>
              <Spinner className="size-4" />
              <span>正在发给员工精修…</span>
            </>
          ) : (
            <span>
              {submitError
                ? `一键重试 (${markers.length})`
                : `打包发送修改 (${markers.length})`}
            </span>
          )}
        </button>
      </div>
    </aside>
  )
}
