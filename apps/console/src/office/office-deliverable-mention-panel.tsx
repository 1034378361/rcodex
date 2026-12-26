import * as React from "react"
import { createPortal } from "react-dom"
import { XIcon } from "lucide-react"
import { Spinner } from "@/components/ui/spinner"
import { DocThumbSvg, type OfficeDocThumbType } from "@/office/office-artwork"
import { OfficeEmployeeAvatar } from "@/office/office-employee-avatar"
import type { OfficeMentionCandidate } from "@/office/office-group-helpers"
import { formatOfficeTimeGroup } from "@/office/office-handoff-types"
import {
  OFFICE_MENTION_MAX_BYTES,
} from "@/office/office-mention-helpers"
import type { OfficeDeliverableItem } from "@/office/office-sprint2-api"
import { cn } from "@/lib/utils"

function mapCategory(cat: OfficeDeliverableItem["category"]): OfficeDocThumbType {
  if (cat === "sheet" || cat === "ppt" || cat === "image") return cat
  return "doc"
}

function DeliverableMentionRow({
  item,
  highlighted,
  alreadyAttached,
  onHover,
  onSelect,
}: {
  item: OfficeDeliverableItem
  highlighted: boolean
  alreadyAttached: boolean
  onHover: () => void
  onSelect: () => void
}) {
  const oversized = typeof item.sizeBytes === "number" && item.sizeBytes > OFFICE_MENTION_MAX_BYTES
  const firstTag = item.projectTags?.[0]
  return (
    <button
      type="button"
      role="option"
      aria-selected={highlighted}
      onMouseEnter={onHover}
      onClick={onSelect}
      className={cn(
        "flex w-full items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-left transition-colors max-sm:min-h-[44px]",
        alreadyAttached && "cursor-default opacity-65",
        highlighted ? "bg-[var(--office-muted)]" : "hover:bg-[var(--office-muted)]"
      )}
    >
      <div className="flex h-9 w-7 shrink-0 items-center justify-center overflow-hidden rounded-md">
        <DocThumbSvg type={mapCategory(item.category)} small />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="truncate text-xs font-medium text-[var(--office-fg)]">
            {item.displayTitle}
          </span>
          <span className="shrink-0 font-mono text-[10px] text-[var(--office-fg-muted)] tabular-nums">
            {item.versionLabel || `v${item.versionNum}`}
          </span>
        </div>
        <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-[var(--office-fg-muted)]">
          <span className="shrink-0 tabular-nums">{formatOfficeTimeGroup(item.timeGroup)}</span>
          {firstTag && (
            <span className="truncate rounded-full bg-[var(--office-secondary)] px-1.5 text-[10px] text-[var(--office-fg-secondary)]">
              #{firstTag}
            </span>
          )}
        </div>
      </div>
      {alreadyAttached ? (
        <span className="shrink-0 rounded-full bg-[var(--office-secondary)] px-2 py-0.5 text-[10px] font-medium text-[var(--office-fg-muted)]">
          已添加
        </span>
      ) : oversized ? (
        <span className="shrink-0 text-[10px] text-[var(--warning-foreground)] tabular-nums">
          超 20 MB
        </span>
      ) : null}
    </button>
  )
}

function DeliverableMentionSkeletons() {
  return (
    <div className="space-y-1.5 px-2.5 py-2" aria-hidden="true">
      {[0, 1, 2].map((idx) => (
        <div key={idx} className="flex items-center gap-2.5">
          <div className="rc-office-skel h-9 w-7 shrink-0 rounded-md bg-[var(--office-muted)]" />
          <div className="flex-1 space-y-1.5">
            <div className="rc-office-skel h-3 w-3/4 rounded bg-[var(--office-muted)]" />
            <div className="rc-office-skel h-2.5 w-1/2 rounded bg-[var(--office-muted)]" />
          </div>
        </div>
      ))}
    </div>
  )
}

interface MentionPortalPos {
  left: number
  bottom: number
  width: number
  maxHeight: number
}

/**
 * 计算 @ 提及浮层的视口防溢出 Portal 定位（彻底脱离外层 <section overflow-hidden> 裁切）：
 * - 基于原挂载点占位锚点的 getBoundingClientRect().top 动态限制 maxHeight ≤ anchorTop - 18px；
 * - 移动端 (<640px) 全宽贴边 left=12 / width=vw-24，零上下左右裁切。
 */
function useMentionPortalPosition(params: {
  anchorRef: React.RefObject<HTMLSpanElement | null>
  triggerRef?: React.RefObject<HTMLElement | null>
  matchAnchorWidth: boolean
  desktopWidth: number
  maxHeightCap: number
}): MentionPortalPos | null {
  const { anchorRef, triggerRef, matchAnchorWidth, desktopWidth, maxHeightCap } = params
  const [pos, setPos] = React.useState<MentionPortalPos | null>(null)

  const recompute = React.useCallback(() => {
    if (typeof window === "undefined") return
    const vw = window.innerWidth
    const vh = window.innerHeight
    const anchor = anchorRef.current ?? triggerRef?.current
    if (!anchor) return
    const rect = anchor.getBoundingClientRect()
    const anchorTop = rect.top > 0 ? rect.top : vh - 96
    const bottom = Math.max(12, Math.min(vh - 160, vh - anchorTop + 6))
    const maxHeight = Math.max(160, Math.min(maxHeightCap, anchorTop - 18))

    if (vw < 640) {
      setPos({
        left: 12,
        bottom,
        width: Math.max(240, vw - 24),
        maxHeight,
      })
      return
    }

    const rawWidth = matchAnchorWidth ? Math.max(280, rect.width - 24) : desktopWidth
    const width = Math.min(rawWidth, vw - 24)
    const desiredLeft = matchAnchorWidth ? rect.left + 12 : rect.left
    const left = Math.max(12, Math.min(vw - width - 12, desiredLeft))
    setPos({ left, bottom, width, maxHeight })
  }, [anchorRef, triggerRef, matchAnchorWidth, desktopWidth, maxHeightCap])

  React.useLayoutEffect(() => {
    recompute()
    window.addEventListener("resize", recompute)
    window.addEventListener("scroll", recompute, true)
    return () => {
      window.removeEventListener("resize", recompute)
      window.removeEventListener("scroll", recompute, true)
    }
  }, [recompute])

  return pos
}

/**
 * 单分组成果联想浮层（首页派活台 & 工作区单聊共用，createPortal 脱离裁切容器，L1 实底、零毛玻璃滤镜）。
 */
export function OfficeDeliverableMentionPanel({
  items,
  loading,
  activeIndex,
  attachedArtifactIds,
  onHoverIndex,
  onSelect,
  onClose,
  triggerRef,
  className,
}: {
  items: OfficeDeliverableItem[]
  loading: boolean
  activeIndex: number
  attachedArtifactIds: ReadonlySet<string>
  onHoverIndex: (index: number) => void
  onSelect: (item: OfficeDeliverableItem) => void
  onClose?: () => void
  triggerRef?: React.RefObject<HTMLElement | null>
  className?: string
}) {
  const anchorRef = React.useRef<HTMLSpanElement | null>(null)
  const panelRef = React.useRef<HTMLDivElement | null>(null)
  const portalPos = useMentionPortalPosition({
    anchorRef,
    triggerRef,
    matchAnchorWidth: false,
    desktopWidth: 340,
    maxHeightCap: 310,
  })

  React.useEffect(() => {
    if (!onClose) return
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node
      if (panelRef.current?.contains(target)) return
      if (triggerRef?.current?.contains(target)) return
      onClose()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose()
    }
    document.addEventListener("mousedown", onDown)
    document.addEventListener("keydown", onKey)
    return () => {
      document.removeEventListener("mousedown", onDown)
      document.removeEventListener("keydown", onKey)
    }
  }, [onClose, triggerRef])

  return (
    <>
      <span
        ref={anchorRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-0"
      />
      {portalPos &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={panelRef}
            role="listbox"
            aria-label="引用文件"
            style={{
              left: `${portalPos.left}px`,
              bottom: `${portalPos.bottom}px`,
              width: `${portalPos.width}px`,
              maxHeight: `${portalPos.maxHeight}px`,
            }}
            className={cn(
              "office-card-surface fixed z-50 flex flex-col overflow-hidden rounded-2xl shadow-[var(--office-shadow-lift)]",
              className
            )}
          >
            <div className="flex shrink-0 items-center justify-between gap-2 px-2.5 pt-2 pb-1 text-[11px] font-medium text-[var(--office-fg-muted)]">
              <div className="flex items-center gap-1.5">
                <span>引用文件</span>
                {loading && <Spinner className="size-3" />}
              </div>
              {onClose && (
                <button
                  type="button"
                  aria-label="关闭选择面板"
                  onClick={onClose}
                  className="inline-flex size-6 shrink-0 items-center justify-center rounded-[10px] text-[var(--office-fg-muted)] transition-colors hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] max-sm:size-11"
                >
                  <XIcon className="size-3.5" />
                </button>
              )}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
              {loading && items.length === 0 ? (
                <DeliverableMentionSkeletons />
              ) : items.length === 0 ? (
                <div className="py-6 text-center text-xs text-[var(--office-fg-muted)]">
                  暂无匹配文件
                </div>
              ) : (
                items.map((item, idx) => (
                  <DeliverableMentionRow
                    key={item.artifactId}
                    item={item}
                    highlighted={idx === activeIndex}
                    alreadyAttached={attachedArtifactIds.has(item.artifactId)}
                    onHover={() => onHoverIndex(idx)}
                    onSelect={() => onSelect(item)}
                  />
                ))
              )}
            </div>
          </div>,
          document.body
        )}
    </>
  )
}

export type OfficeGroupMentionFilter = "all" | "experts" | "deliverables"

/**
 * 协作群双分组融合 `@` 面板（「点名专家」置顶 0ms 本地过滤 + 「引用成果库」紧随异步拉取）。
 * 顶部提供极轻 3 段快滤胶囊（全部 / 专家 / 成果），绝不打断既有 @点名专家 肌肉记忆。
 */
export function OfficeUnifiedMentionPanel({
  filter,
  onChangeFilter,
  experts,
  deliverables,
  deliverablesLoading,
  activeFlatIndex,
  attachedArtifactIds,
  onHoverFlatIndex,
  onSelectExpert,
  onSelectDeliverable,
  onClose,
  triggerRef,
  className,
}: {
  filter: OfficeGroupMentionFilter
  onChangeFilter: (next: OfficeGroupMentionFilter) => void
  experts: OfficeMentionCandidate[]
  deliverables: OfficeDeliverableItem[]
  deliverablesLoading: boolean
  activeFlatIndex: number
  attachedArtifactIds: ReadonlySet<string>
  onHoverFlatIndex: (index: number) => void
  onSelectExpert: (expert: OfficeMentionCandidate) => void
  onSelectDeliverable: (item: OfficeDeliverableItem) => void
  onClose?: () => void
  triggerRef?: React.RefObject<HTMLElement | null>
  className?: string
}) {
  const anchorRef = React.useRef<HTMLSpanElement | null>(null)
  const panelRef = React.useRef<HTMLDivElement | null>(null)
  const portalPos = useMentionPortalPosition({
    anchorRef,
    triggerRef,
    matchAnchorWidth: true,
    desktopWidth: 420,
    maxHeightCap: 320,
  })

  React.useEffect(() => {
    if (!onClose) return
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node
      if (panelRef.current?.contains(target)) return
      if (triggerRef?.current?.contains(target)) return
      onClose()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose()
    }
    document.addEventListener("mousedown", onDown)
    document.addEventListener("keydown", onKey)
    return () => {
      document.removeEventListener("mousedown", onDown)
      document.removeEventListener("keydown", onKey)
    }
  }, [onClose, triggerRef])

  const showExperts = filter !== "deliverables" && experts.length > 0
  const showDeliverablesSection =
    filter === "deliverables" ||
    (filter === "all" && (deliverables.length > 0 || deliverablesLoading || experts.length === 0))

  return (
    <>
      <span
        ref={anchorRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-0"
      />
      {portalPos &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={panelRef}
            role="listbox"
            aria-label="点名专家或引用文件"
            style={{
              left: `${portalPos.left}px`,
              bottom: `${portalPos.bottom}px`,
              width: `${portalPos.width}px`,
              maxHeight: `${portalPos.maxHeight}px`,
            }}
            className={cn(
              "office-card-surface fixed z-50 flex flex-col overflow-hidden rounded-2xl shadow-[var(--office-shadow-lift)]",
              className
            )}
          >
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--office-hairline)] px-2.5 py-1.5">
        <div className="flex items-center gap-1">
          {(
            [
              { id: "all", label: "全部" },
              { id: "experts", label: "专家" },
              { id: "deliverables", label: "文件" },
            ] as const
          ).map((tab) => {
            const active = filter === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onChangeFilter(tab.id)}
                className={cn(
                  "rounded-full px-2.5 py-1 text-[11px] transition-colors max-sm:min-h-[44px] max-sm:px-3",
                  active
                    ? "bg-[var(--office-vermilion-soft)] font-semibold text-[var(--office-vermilion-text)]"
                    : "font-medium text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)]"
                )}
              >
                {tab.label}
              </button>
            )
          })}
        </div>

        {onClose && (
          <button
            type="button"
            aria-label="关闭选择面板"
            title="关闭"
            onClick={onClose}
            className="inline-flex size-7 shrink-0 items-center justify-center rounded-[10px] text-[var(--office-fg-muted)] transition-colors hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] max-sm:size-11"
          >
            <XIcon className="size-3.5" />
          </button>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {showExperts && (
          <div>
            <div className="px-2.5 pt-1 pb-1 text-[11px] font-medium text-[var(--office-fg-muted)]">
              点名专家
            </div>
            {experts.map((cand, idx) => (
              <button
                key={cand.id}
                type="button"
                role="option"
                aria-selected={idx === activeFlatIndex}
                onMouseEnter={() => onHoverFlatIndex(idx)}
                onClick={() => onSelectExpert(cand)}
                className={cn(
                  "flex w-full items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-left text-xs transition-colors max-sm:min-h-[44px]",
                  idx === activeFlatIndex
                    ? "bg-[var(--office-muted)]"
                    : "hover:bg-[var(--office-muted)]"
                )}
              >
                <OfficeEmployeeAvatar
                  avatar={cand.avatar}
                  seed={cand.id}
                  badge={cand.badge}
                  small
                />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-semibold text-[var(--office-fg)]">
                    {cand.isAll ? `@${cand.name}` : cand.name}
                  </div>
                  <div className="truncate text-[11px] text-[var(--office-fg-muted)]">
                    {cand.role}
                  </div>
                </div>
              </button>
            ))}
          </div>
        )}

        {showExperts && showDeliverablesSection && (
          <div className="my-1.5 border-t border-[var(--office-hairline)]" />
        )}

        {showDeliverablesSection && (
          <div>
            <div className="flex items-center justify-between px-2.5 pt-1 pb-1 text-[11px] font-medium text-[var(--office-fg-muted)]">
              <span>引用文件</span>
              {deliverablesLoading && <Spinner className="size-3" />}
            </div>
            {deliverablesLoading && deliverables.length === 0 ? (
              <DeliverableMentionSkeletons />
            ) : deliverables.length === 0 ? (
              <div className="py-4 text-center text-xs text-[var(--office-fg-muted)]">
                暂无匹配文件
              </div>
            ) : (
              deliverables.map((item, idx) => {
                const flatIdx = (showExperts ? experts.length : 0) + idx
                return (
                  <DeliverableMentionRow
                    key={item.artifactId}
                    item={item}
                    highlighted={flatIdx === activeFlatIndex}
                    alreadyAttached={attachedArtifactIds.has(item.artifactId)}
                    onHover={() => onHoverFlatIndex(flatIdx)}
                    onSelect={() => onSelectDeliverable(item)}
                  />
                )
              })
            )}
          </div>
        )}

        {!showExperts && !showDeliverablesSection && (
          <div className="py-5 text-center text-xs text-[var(--office-fg-muted)]">
            {filter === "experts" ? "未找到匹配的专家" : "暂无匹配文件"}
          </div>
        )}
      </div>
          </div>,
          document.body
        )}
    </>
  )
}
