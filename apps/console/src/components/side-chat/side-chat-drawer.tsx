import * as React from "react"
import {
  ArrowUpIcon,
  ArrowUpRightIcon,
  ChevronDownIcon,
  HistoryIcon,
  InfoIcon,
  MessageCircleDashedIcon,
  QuoteIcon,
  ShieldCheckIcon,
  SquareIcon,
  SquarePenIcon,
  XIcon,
} from "lucide-react"
import { BotAvatar } from "@/components/bot-avatar"
import type { TaskBotAvatar } from "@/lib/gateway-api"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import {
  getIdentityStripText,
  hasBackgroundGeneratingThread,
  hasSideChatHistory,
  isOldProjectThread,
  isSideChatGenerating,
  sortGroupMembersForSideChat,
} from "@/lib/side-chat-store"
import type {
  SideChatEntryState,
  SideChatGroupMemberOption,
  SideChatModelPreference,
  SideChatTurnView,
} from "@/lib/side-chat-types"
import {
  DEFAULT_SIDE_CHAT_SHEET_VH,
  DEFAULT_SIDE_CHAT_WIDTH,
  MAX_SIDE_CHAT_SHEET_VH,
  MAX_SIDE_CHAT_WIDTH,
  MIN_SIDE_CHAT_FLOAT_HEIGHT,
  MIN_SIDE_CHAT_SHEET_VH,
  MIN_SIDE_CHAT_WIDTH,
  SIDE_CHAT_FLOAT_HEIGHT_KEY,
  SIDE_CHAT_FLOAT_MARGIN_PX,
  SIDE_CHAT_SHEET_HEIGHT_KEY,
  SIDE_CHAT_WIDTH_STORAGE_KEY,
  SIDE_CHAT_XL_BREAKPOINT,
  clampSideChatFloatHeightPx,
  clampSideChatSheetHeightVh,
  clampSideChatWidth,
  readStoredSideChatNumber,
  writeStoredSideChatNumber,
} from "@/lib/side-chat-resize"
import { useI18n } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import { SideChatHistoryPopover } from "./side-chat-history-popover"
import { SideChatModelPicker } from "./side-chat-model-picker"
import { SideChatTurnItem } from "./side-chat-messages"

export interface SideChatDrawerProps {
  open: boolean
  scopeType: "taskbot" | "botgroup"
  targetName: string
  targetBotId: string
  targetAvatar?: TaskBotAvatar | null
  targetBusy?: boolean
  /** 仅协作群传入：供成员快切 Popover 使用。 */
  groupMembers?: SideChatGroupMemberOption[]
  hasHistoryForBot?: (botId: string) => boolean
  onSelectGroupMember?: (botId: string) => void
  entry: SideChatEntryState
  onClose: () => void
  onDraftChange: (draft: string) => void
  onClearQuote: () => void
  onSend: (overridePrompt?: string) => Promise<boolean>
  onRetryTurn: (turn: SideChatTurnView) => Promise<boolean>
  onAbort: () => Promise<void>
  onRequestClear: () => Promise<void>
  onCancelClearConfirm: () => void
  onConfirmClearAndAbort: () => Promise<void>
  onLoadMore: () => Promise<void>
  onInsertReply: (text: string) => void
  onMovePromptToMainline?: (prompt: string) => void
  onSelectThread?: (sideChatId: string) => Promise<void>
  onNewThread?: () => void
  onRequestDeleteThread?: (target?: { sideChatId: string; title?: string }) => void
  onDismissWindowTrimNotice?: () => void
  onOpenHistory?: () => Promise<void>
  modelPreference?: SideChatModelPreference
  onModelPreferenceChange?: (next: SideChatModelPreference) => void
  /** 由外部聚焦计数器触发输入框聚焦（如点击「改用旁聊提问」）。 */
  focusSignal?: number
}

/**
 * 旁路聊天（Side Chat / 旁聊）v2.0 三断点抽屉：
 * - ≥1280px：右侧并排停靠轨（默认 400px，可拖拽 320–760px，bg-[var(--surface-l1-rail)]，零暗幕）
 * - 768–1279px：右侧悬浮卡片（L4，零暗幕，禁用 backdrop-filter）
 * - <768px：底部滑出近全屏 Sheet（默认 90dvh，纯色 --scrim）
 * Zero-Hairline：顶底统一 .rc-header-fade / .rc-footer-fade，无硬分割线。
 */
export function SideChatDrawer({
  open,
  scopeType,
  targetName,
  targetBotId,
  targetAvatar,
  targetBusy = false,
  groupMembers,
  hasHistoryForBot,
  onSelectGroupMember,
  entry,
  onClose,
  onDraftChange,
  onClearQuote,
  onSend,
  onRetryTurn,
  onAbort,
  onRequestClear,
  onCancelClearConfirm,
  onConfirmClearAndAbort,
  onLoadMore,
  onInsertReply,
  onSelectThread,
  onNewThread,
  onRequestDeleteThread,
  onDismissWindowTrimNotice,
  onOpenHistory,
  modelPreference,
  onModelPreferenceChange,
  focusSignal = 0,
}: SideChatDrawerProps) {
  const { t } = useI18n()
  const textareaRef = React.useRef<HTMLTextAreaElement | null>(null)
  const scrollRef = React.useRef<HTMLDivElement | null>(null)
  const dragCleanupRef = React.useRef<(() => void) | null>(null)
  const [memberPopoverOpen, setMemberPopoverOpen] = React.useState(false)
  const [historyPopoverOpen, setHistoryPopoverOpen] = React.useState(false)
  const [draggingAxis, setDraggingAxis] = React.useState<"width" | "height" | null>(null)
  const [drawerWidth, setDrawerWidth] = React.useState<number>(() => {
    const stored = readStoredSideChatNumber(SIDE_CHAT_WIDTH_STORAGE_KEY)
    return clampSideChatWidth(
      stored ?? DEFAULT_SIDE_CHAT_WIDTH,
      typeof window !== "undefined" ? window.innerWidth : undefined
    )
  })
  const [sheetHeightVh, setSheetHeightVh] = React.useState<number>(() => {
    const stored = readStoredSideChatNumber(SIDE_CHAT_SHEET_HEIGHT_KEY)
    return clampSideChatSheetHeightVh(stored ?? DEFAULT_SIDE_CHAT_SHEET_VH)
  })
  const [floatHeightPx, setFloatHeightPx] = React.useState<number | null>(() => {
    const stored = readStoredSideChatNumber(SIDE_CHAT_FLOAT_HEIGHT_KEY)
    return clampSideChatFloatHeightPx(
      stored,
      typeof window !== "undefined" ? window.innerHeight : undefined
    )
  })

  // 视口尺寸变化时重新钳制已存宽高，防止主区被挤压或浮窗越出视口。
  React.useEffect(() => {
    const onResize = () => {
      setDrawerWidth((prev) => clampSideChatWidth(prev, window.innerWidth))
      setFloatHeightPx((prev) => clampSideChatFloatHeightPx(prev, window.innerHeight))
    }
    window.addEventListener("resize", onResize)
    return () => window.removeEventListener("resize", onResize)
  }, [])

  React.useEffect(() => {
    return () => {
      dragCleanupRef.current?.()
      dragCleanupRef.current = null
    }
  }, [])

  const updateDrawerWidth = React.useCallback((next: number) => {
    const clamped = clampSideChatWidth(
      next,
      typeof window !== "undefined" ? window.innerWidth : undefined
    )
    setDrawerWidth(clamped)
    writeStoredSideChatNumber(SIDE_CHAT_WIDTH_STORAGE_KEY, clamped)
  }, [])

  const resetDrawerWidth = React.useCallback(() => {
    updateDrawerWidth(DEFAULT_SIDE_CHAT_WIDTH)
  }, [updateDrawerWidth])

  const updateHeightForViewport = React.useCallback((nextPx: number) => {
    if (typeof window === "undefined") return
    if (window.innerWidth < 768) {
      const nextVh = clampSideChatSheetHeightVh((nextPx / Math.max(1, window.innerHeight)) * 100)
      setSheetHeightVh(nextVh)
      writeStoredSideChatNumber(SIDE_CHAT_SHEET_HEIGHT_KEY, nextVh)
    } else {
      const clamped = clampSideChatFloatHeightPx(nextPx, window.innerHeight)
      setFloatHeightPx(clamped)
      writeStoredSideChatNumber(SIDE_CHAT_FLOAT_HEIGHT_KEY, clamped)
    }
  }, [])

  const resetHeightForViewport = React.useCallback(() => {
    if (typeof window !== "undefined" && window.innerWidth < 768) {
      setSheetHeightVh(DEFAULT_SIDE_CHAT_SHEET_VH)
      writeStoredSideChatNumber(SIDE_CHAT_SHEET_HEIGHT_KEY, null)
    } else {
      setFloatHeightPx(null)
      writeStoredSideChatNumber(SIDE_CHAT_FLOAT_HEIGHT_KEY, null)
    }
  }, [])

  const startWidthDrag = React.useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.pointerType === "mouse" && event.button !== 0) return
      event.preventDefault()
      dragCleanupRef.current?.()
      const startX = event.clientX
      const startW = drawerWidth
      const prevUserSelect = document.body.style.userSelect
      const prevCursor = document.body.style.cursor
      document.body.style.userSelect = "none"
      document.body.style.cursor = "col-resize"
      setDraggingAxis("width")

      const onMove = (ev: PointerEvent) => {
        updateDrawerWidth(startW + (startX - ev.clientX))
      }
      const cleanup = () => {
        window.removeEventListener("pointermove", onMove)
        window.removeEventListener("pointerup", cleanup)
        window.removeEventListener("pointercancel", cleanup)
        document.body.style.userSelect = prevUserSelect
        document.body.style.cursor = prevCursor
        setDraggingAxis(null)
        if (dragCleanupRef.current === cleanup) dragCleanupRef.current = null
      }
      dragCleanupRef.current = cleanup
      window.addEventListener("pointermove", onMove)
      window.addEventListener("pointerup", cleanup)
      window.addEventListener("pointercancel", cleanup)
    },
    [drawerWidth, updateDrawerWidth]
  )

  const startHeightDrag = React.useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.pointerType === "mouse" && event.button !== 0) return
      event.preventDefault()
      dragCleanupRef.current?.()
      const startY = event.clientY
      const isMobile = typeof window !== "undefined" && window.innerWidth < 768
      const startHeight = isMobile
        ? (sheetHeightVh / 100) * window.innerHeight
        : floatHeightPx ?? Math.max(MIN_SIDE_CHAT_FLOAT_HEIGHT, window.innerHeight - SIDE_CHAT_FLOAT_MARGIN_PX)
      const prevUserSelect = document.body.style.userSelect
      const prevCursor = document.body.style.cursor
      document.body.style.userSelect = "none"
      document.body.style.cursor = "row-resize"
      setDraggingAxis("height")

      const onMove = (ev: PointerEvent) => {
        updateHeightForViewport(startHeight + (startY - ev.clientY))
      }
      const cleanup = () => {
        window.removeEventListener("pointermove", onMove)
        window.removeEventListener("pointerup", cleanup)
        window.removeEventListener("pointercancel", cleanup)
        document.body.style.userSelect = prevUserSelect
        document.body.style.cursor = prevCursor
        setDraggingAxis(null)
        if (dragCleanupRef.current === cleanup) dragCleanupRef.current = null
      }
      dragCleanupRef.current = cleanup
      window.addEventListener("pointermove", onMove)
      window.addEventListener("pointerup", cleanup)
      window.addEventListener("pointercancel", cleanup)
    },
    [floatHeightPx, sheetHeightVh, updateHeightForViewport]
  )

  const handleWidthKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault()
        const delta = event.key === "ArrowLeft" ? 16 : -16
        updateDrawerWidth(drawerWidth + delta)
      } else if (event.key === "Home") {
        event.preventDefault()
        resetDrawerWidth()
      }
    },
    [drawerWidth, resetDrawerWidth, updateDrawerWidth]
  )

  const handleHeightKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.key === "Home") {
        event.preventDefault()
        resetHeightForViewport()
        return
      }
      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return
      event.preventDefault()
      if (typeof window === "undefined") return
      if (window.innerWidth < 768) {
        const nextVh = clampSideChatSheetHeightVh(
          sheetHeightVh + (event.key === "ArrowUp" ? 4 : -4)
        )
        setSheetHeightVh(nextVh)
        writeStoredSideChatNumber(SIDE_CHAT_SHEET_HEIGHT_KEY, nextVh)
      } else {
        const current =
          floatHeightPx ??
          Math.max(MIN_SIDE_CHAT_FLOAT_HEIGHT, window.innerHeight - SIDE_CHAT_FLOAT_MARGIN_PX)
        updateHeightForViewport(current + (event.key === "ArrowUp" ? 24 : -24))
      }
    },
    [floatHeightPx, resetHeightForViewport, sheetHeightVh, updateHeightForViewport]
  )

  const generating = isSideChatGenerating(entry)
  const hasHistory = hasSideChatHistory(entry)
  const hasBgGenerating = hasBackgroundGeneratingThread(entry)
  const viewingOldProject = isOldProjectThread(entry)
  const turns = entry.thread?.turns ?? []
  const newThreadDisabled =
    ((turns.length === 0 && !generating) || entry.isDraftNewThread) && !viewingOldProject
  const sortedMembers = React.useMemo(
    () => (scopeType === "botgroup" && groupMembers ? sortGroupMembersForSideChat(groupMembers) : []),
    [groupMembers, scopeType]
  )

  const focusComposer = React.useCallback((selectAll = false) => {
    window.requestAnimationFrame(() => {
      const el = textareaRef.current
      if (!el) return
      el.focus({ preventScroll: true })
      if (selectAll && el.value) {
        el.setSelectionRange(0, el.value.length)
      }
    })
  }, [])

  React.useEffect(() => {
    if (open) focusComposer(focusSignal > 0 && Boolean(entry.draft))
  }, [open, focusSignal, targetBotId]) // eslint-disable-line react-hooks/exhaustive-deps

  // 新消息或流式输出时保持滚动跟随到底部。
  const lastTurn = turns[turns.length - 1]
  React.useEffect(() => {
    if (!open || !scrollRef.current) return
    const el = scrollRef.current
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 140
    if (nearBottom || generating) {
      el.scrollTop = el.scrollHeight
    }
  }, [open, turns.length, lastTurn?.text, lastTurn?.status, generating])

  // 分层 Esc：先关历史/成员 Popover，再关删除确认条，再中止在途生成或收起抽屉（绝不打断主线）。
  React.useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return
      if (historyPopoverOpen) {
        event.preventDefault()
        setHistoryPopoverOpen(false)
        return
      }
      if (memberPopoverOpen) {
        event.preventDefault()
        setMemberPopoverOpen(false)
        return
      }
      // 通用 ModelPickerPopover 等外部浮层打开时，将 Esc 交给浮层本身关闭，不误收起旁聊抽屉
      if (document.querySelector('[data-slot="popover-content"]:not([data-ending-style])')) {
        return
      }
      if (entry.pendingDeleteTarget || entry.needsConfirmAbortTurnId) {
        event.preventDefault()
        onCancelClearConfirm()
        return
      }
      event.preventDefault()
      if (generating) {
        void onAbort()
      } else {
        onClose()
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [entry.needsConfirmAbortTurnId, entry.pendingDeleteTarget, generating, historyPopoverOpen, memberPopoverOpen, onAbort, onCancelClearConfirm, onClose, open])

  // 自动增高 textarea（40px ~ 120px）。
  React.useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = "auto"
    el.style.height = `${Math.min(120, Math.max(40, el.scrollHeight))}px`
  }, [entry.draft, open])

  if (!open) return null

  const oldProjectLabel =
    entry.thread?.boundProjectName || entry.thread?.boundProjectId || t("未绑定项目")
  const identityText = viewingOldProject
    ? `${t("旧项目")}「${oldProjectLabel}」${t("记录 · 仅回看，不混入当前项目")}`
    : t(getIdentityStripText(entry.thread, { hasLiveSummary: entry.hasLiveSummary }))
  const isUnavailable = entry.availability === "unavailable"
  const showWindowTrimNotice =
    Boolean(entry.contextWindowTrimmed) &&
    Boolean(entry.thread?.sideChatId) &&
    entry.windowTrimNoticeDismissedForId !== entry.thread?.sideChatId
  const pendingDelete = entry.pendingDeleteTarget
  const isDeleteGenerating = Boolean(pendingDelete?.activeTurnId || (!pendingDelete && entry.needsConfirmAbortTurnId))
  const contextChips =
    scopeType === "botgroup"
      ? [
          t("概括一下当前正在推进的重点"),
          t("这一步有什么潜在风险吗？"),
          t("用通俗的话解释刚刚的结论"),
        ]
      : [
          t("帮我理一下当前的进度和卡点"),
          t("这个方案还有更简单的思路吗？"),
          t("用几句话总结最近讨论的结论"),
        ]

  const headerContent = (
    <header className="rc-header-fade flex h-[52px] shrink-0 items-center justify-between gap-2 pl-3.5 pr-3 [--rc-fade-surface:var(--surface-l4)] xl:[--rc-fade-surface:var(--surface-l1-rail)]">
      <div className="flex min-w-0 flex-1 items-center">
        {scopeType === "botgroup" && sortedMembers.length > 0 && onSelectGroupMember ? (
          <Popover open={memberPopoverOpen} onOpenChange={setMemberPopoverOpen}>
            <PopoverTrigger
              render={
                <button
                  type="button"
                  aria-label={t("切换旁聊成员")}
                  className="inline-flex min-w-0 max-w-full cursor-pointer items-center gap-2 rounded-[var(--radius-lg)] px-1.5 py-1 transition-[background-color,transform] duration-150 hover:bg-foreground/[0.05] active:scale-[0.985]"
                >
                <span className="relative shrink-0">
                  <BotAvatar avatar={targetAvatar} seed={targetBotId} size="xs" className="size-6 rounded-full" />
                  {targetBusy && (
                    <span
                      aria-hidden="true"
                      className="absolute -right-0.5 -bottom-0.5 size-[7px] animate-pulse rounded-full bg-[var(--brand-dot)] ring-[1.5px] ring-[var(--surface-l4)] motion-reduce:animate-none xl:ring-[var(--surface-l1-rail)]"
                    />
                  )}
                </span>
                <span className="truncate text-[13.5px] font-semibold text-foreground">{targetName}</span>
                {targetBusy && (
                  <span className="shrink-0 text-[11.5px] text-[var(--brand-dot)]">{t("忙碌")}</span>
                )}
                <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
              </button>
            }
          />
          <PopoverContent
            align="start"
            className="w-[248px] rounded-[var(--radius-xl)] bg-[var(--surface-l4)] p-1 shadow-[var(--rc-elev-l4)]"
          >
            <div className="flex max-h-[280px] flex-col gap-0.5 overflow-y-auto">
              {sortedMembers.map((member) => {
                const selected = member.botId === targetBotId
                const memberHasHistory = hasHistoryForBot?.(member.botId) ?? false
                return (
                  <button
                    key={member.botId}
                    type="button"
                    onClick={() => {
                      setMemberPopoverOpen(false)
                      onSelectGroupMember(member.botId)
                    }}
                    className={cn(
                      "flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] transition-colors",
                      selected
                        ? "bg-[color-mix(in_srgb,var(--primary)_12%,var(--surface-l4))] shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--primary)_28%,transparent)] dark:bg-[color-mix(in_srgb,var(--primary)_18%,var(--surface-l4))] dark:shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--primary)_38%,transparent)]"
                        : "hover:bg-foreground/[0.05]"
                    )}
                  >
                    <span className="relative shrink-0">
                      <BotAvatar avatar={member.avatar} seed={member.botId} size="xs" className="size-6 rounded-full" />
                      {member.busy && (
                        <span
                          aria-hidden="true"
                          className="absolute -right-0.5 -bottom-0.5 size-1.5 animate-pulse rounded-full bg-[var(--brand-dot)] ring-[1.5px] ring-[var(--surface-l4)] motion-reduce:animate-none"
                        />
                      )}
                    </span>
                    <span className="min-w-0 flex-1 truncate font-medium text-foreground">
                      {member.name}
                    </span>
                    {memberHasHistory ? (
                      <span className="shrink-0 text-[11px] text-muted-foreground">{t("对话中")}</span>
                    ) : member.isLead ? (
                      <span className="shrink-0 text-[11px] text-muted-foreground">{t("负责人")}</span>
                    ) : null}
                  </button>
                )
              })}
            </div>
          </PopoverContent>
        </Popover>
      ) : (
        <div className="flex min-w-0 items-center gap-2 px-1">
          <span className="relative shrink-0">
            <BotAvatar avatar={targetAvatar} seed={targetBotId} size="xs" className="size-6 rounded-full" />
            {targetBusy && (
              <span
                aria-hidden="true"
                className="absolute -right-0.5 -bottom-0.5 size-[7px] animate-pulse rounded-full bg-[var(--brand-dot)] ring-[1.5px] ring-[var(--surface-l4)] motion-reduce:animate-none xl:ring-[var(--surface-l1-rail)]"
              />
            )}
          </span>
          <span className="truncate text-[13.5px] font-semibold text-foreground">{targetName}</span>
          {targetBusy && (
            <span className="shrink-0 text-[11.5px] text-[var(--brand-dot)]">{t("忙碌")}</span>
          )}
        </div>
      )}
      </div>

      {/* 顶栏右侧严格 3 颗无破坏性图标键：[历史] [新建] [收起] */}
      <div className="flex shrink-0 items-center gap-0.5">
        <SideChatHistoryPopover
          open={historyPopoverOpen}
          onOpenChange={(nextOpen) => {
            setHistoryPopoverOpen(nextOpen)
            if (nextOpen && onOpenHistory) void onOpenHistory()
          }}
          scopeType={scopeType}
          currentBoundProjectId={entry.boundProjectId}
          threads={entry.threads}
          activeSideChatId={entry.isDraftNewThread ? null : (entry.thread?.sideChatId ?? null)}
          loading={entry.threadsLoading}
          hasBackgroundGenerating={hasBgGenerating}
          hasCurrentHistory={hasHistory}
          disabled={entry.deleting}
          onSelectThread={(id) => {
            if (onSelectThread) void onSelectThread(id)
          }}
          onRequestDelete={(target) => {
            if (onRequestDeleteThread) onRequestDeleteThread(target)
            else void onRequestClear()
          }}
        />
        <button
          type="button"
          disabled={newThreadDisabled || entry.deleting}
          onClick={() => {
            onNewThread?.()
            focusComposer(false)
          }}
          title={t("新建旁聊")}
          aria-label={t("新建旁聊")}
          className="inline-flex size-8 cursor-pointer items-center justify-center rounded-[var(--radius-lg)] text-muted-foreground transition-colors hover:bg-foreground/[0.05] hover:text-foreground disabled:cursor-not-allowed disabled:opacity-35 pointer-coarse:size-9"
        >
          <SquarePenIcon className="size-4" />
        </button>
        <button
          type="button"
          onClick={onClose}
          title={t("收起旁聊")}
          aria-label={t("收起旁聊")}
          className="inline-flex size-8 cursor-pointer items-center justify-center rounded-[var(--radius-lg)] text-muted-foreground transition-colors hover:bg-foreground/[0.05] hover:text-foreground pointer-coarse:size-9"
        >
          <XIcon className="size-4" />
        </button>
      </div>
    </header>
  )

  const drawerBody = (
    <>
      {/* 移动端与平板浮层顶部拖拽调高热区（桌面停靠轨 xl+ 隐藏） */}
      <div
        role="separator"
        tabIndex={0}
        aria-orientation="horizontal"
        aria-label={t("调整旁聊高度")}
        aria-valuenow={
          typeof window !== "undefined" && window.innerWidth >= 768
            ? floatHeightPx ?? Math.max(MIN_SIDE_CHAT_FLOAT_HEIGHT, window.innerHeight - SIDE_CHAT_FLOAT_MARGIN_PX)
            : sheetHeightVh
        }
        aria-valuemin={
          typeof window !== "undefined" && window.innerWidth >= 768
            ? MIN_SIDE_CHAT_FLOAT_HEIGHT
            : MIN_SIDE_CHAT_SHEET_VH
        }
        aria-valuemax={
          typeof window !== "undefined" && window.innerWidth >= 768
            ? Math.max(MIN_SIDE_CHAT_FLOAT_HEIGHT, window.innerHeight - SIDE_CHAT_FLOAT_MARGIN_PX)
            : MAX_SIDE_CHAT_SHEET_VH
        }
        title={t("拖动调节高度 · 双击复位")}
        onPointerDown={startHeightDrag}
        onDoubleClick={resetHeightForViewport}
        onKeyDown={handleHeightKeyDown}
        className="group flex shrink-0 cursor-row-resize touch-none items-center justify-center pt-2 pb-0.5 focus-visible:outline-none md:absolute md:inset-x-4 md:-top-1.5 md:z-20 md:h-3 md:p-0 xl:hidden"
      >
        <span
          aria-hidden="true"
          className={cn(
            "h-1 w-9 rounded-full transition-colors duration-150 md:h-0.5 md:w-10",
            draggingAxis === "height"
              ? "bg-primary/75"
              : "bg-foreground/15 md:bg-transparent md:group-hover:bg-primary/40 md:group-focus-visible:bg-primary/60"
          )}
        />
      </div>

      {/* 平板浮层与桌面停靠轨左侧拖拽调宽热区（移动端 <768px 隐藏） */}
      <div
        role="separator"
        tabIndex={0}
        aria-orientation="vertical"
        aria-label={t("调整旁聊宽度")}
        aria-valuenow={drawerWidth}
        aria-valuemin={MIN_SIDE_CHAT_WIDTH}
        aria-valuemax={
          typeof window !== "undefined"
            ? Math.max(
                MIN_SIDE_CHAT_WIDTH,
                Math.min(
                  MAX_SIDE_CHAT_WIDTH,
                  window.innerWidth -
                    (window.innerWidth >= SIDE_CHAT_XL_BREAKPOINT ? 420 : SIDE_CHAT_FLOAT_MARGIN_PX)
                )
              )
            : MAX_SIDE_CHAT_WIDTH
        }
        title={t("拖动调节宽度 · 双击复位")}
        onPointerDown={startWidthDrag}
        onDoubleClick={resetDrawerWidth}
        onKeyDown={handleWidthKeyDown}
        className="group absolute inset-y-0 -left-1.5 z-20 hidden w-3 cursor-col-resize touch-none items-center justify-center focus-visible:outline-none md:flex"
      >
        <span
          aria-hidden="true"
          className={cn(
            "h-8 w-0.5 rounded-full transition-colors duration-[var(--rc-motion-micro)] motion-reduce:transition-none",
            draggingAxis === "width"
              ? "bg-primary/75"
              : "bg-transparent group-hover:bg-primary/40 group-focus-visible:bg-primary/60"
          )}
        />
      </div>

      {headerContent}

      {/* 内联删除确认条（零模态弹窗，明示保留托管草稿文件） */}
      {(pendingDelete || entry.needsConfirmAbortTurnId) && (
        <div className="mx-3.5 mt-1 mb-1 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-warning-soft px-3 py-2 text-[12px] text-warning-foreground">
          <div className="min-w-0 flex-1">
            <div className="font-medium">
              {isDeleteGenerating
                ? t("将中止当前生成并删除这段旁聊？")
                : t("删除这段旁聊记录？")}
            </div>
            <div className="text-[11.5px] text-warning-foreground/85">
              {t("已发布的托管草稿文件将保留")}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              disabled={entry.deleting}
              onClick={onCancelClearConfirm}
              className="h-7 cursor-pointer rounded-[var(--radius-md)] px-2 text-[11.5px] font-medium hover:bg-foreground/[0.08] disabled:opacity-50"
            >
              {t("取消")}
            </button>
            <button
              type="button"
              disabled={entry.deleting}
              onClick={() => void onConfirmClearAndAbort()}
              className="h-7 cursor-pointer rounded-[var(--radius-md)] bg-[var(--danger-solid)] px-2.5 text-[11.5px] font-medium text-[var(--danger-solid-fg)] hover:opacity-90 disabled:opacity-50"
            >
              {isDeleteGenerating ? t("中止并删除") : t("确认删除")}
            </button>
          </div>
        </div>
      )}

      {/* 28px 只读上下文身份微条 */}
      <div
        title={t("旁聊独立保存，刷新不丢失，不会写入主对话流或打断主任务")}
        className={cn(
          "mx-3.5 mb-1 flex min-h-[28px] shrink-0 items-center gap-1.5 rounded-[var(--radius-lg)] px-2.5 py-1 text-[11.5px] text-muted-foreground",
          viewingOldProject
            ? "bg-foreground/[0.05] dark:bg-white/[0.06]"
            : "bg-foreground/[0.035] dark:bg-white/[0.045]"
        )}
      >
        {viewingOldProject ? (
          <HistoryIcon className="size-3.5 shrink-0 text-muted-foreground/85" />
        ) : (
          <ShieldCheckIcon className="size-3.5 shrink-0 text-muted-foreground/85" />
        )}
        <span className="truncate">{identityText}</span>
      </div>

      {/* 可滚动多轮消息区 */}
      <div
        ref={scrollRef}
        aria-live="polite"
        className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-3.5 py-3"
      >
        {isUnavailable ? (
          <div className="mt-8 flex flex-col items-center gap-2 rounded-[var(--radius-xl)] bg-[var(--surface-l2)] px-4 py-5 text-center shadow-[var(--rc-elev-l2)]">
            <MessageCircleDashedIcon className="size-5 text-muted-foreground" />
            <p className="text-[13px] font-medium text-foreground">
              {t("当前暂不支持旁聊")}
            </p>
            <p className="text-[12px] text-muted-foreground">
              {entry.unavailableMessage || t("当前模型驱动暂未启用旁聊或隔离条件不满足。")}
            </p>
          </div>
        ) : turns.length === 0 ? (
          <div className="mt-6 flex flex-col items-center gap-3 px-1">
            <div className="flex size-10 items-center justify-center rounded-2xl bg-[var(--surface-l2)] text-[var(--brand-dot)] shadow-[var(--rc-elev-l2)]">
              <MessageCircleDashedIcon className="size-5" />
            </div>
            <div className="text-center">
              <p className="text-[14px] font-semibold text-foreground">
                {t("随时向")}{`「${targetName}」`}{t("旁问一句")}
              </p>
              <p className="mt-1 text-[12.5px] text-muted-foreground">
                {!entry.thread
                  ? t("提问时自动参考近期讨论，回答不会写入主对话流")
                  : entry.thread.contextSynced === false
                    ? t("当前暂未同步历史上下文，回答不会写入主对话流")
                    : t("已同步近期协作动态，回答不会写入主对话流")}
              </p>
            </div>
            <div className="mt-2 flex w-full flex-col gap-2">
              {contextChips.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  disabled={generating}
                  onClick={() => void onSend(chip)}
                  className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-[var(--radius-xl)] bg-[var(--surface-l2)] px-3.5 py-2.5 text-left text-[12.5px] text-foreground/90 shadow-[var(--rc-elev-l2)] transition-[background-color,box-shadow,transform] duration-150 hover:text-foreground hover:shadow-[var(--rc-elev-l2-hover)] active:scale-[0.985] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <span className="min-w-0 truncate">{chip}</span>
                  <ArrowUpRightIcon className="size-3.5 shrink-0 text-muted-foreground/60" />
                </button>
              ))}
            </div>
          </div>
        ) : (
          <>
            {showWindowTrimNotice && (
              <div className="flex items-start justify-between gap-2 rounded-[var(--radius-lg)] bg-foreground/[0.04] px-2.5 py-2 text-[11.5px] leading-[1.48] text-muted-foreground dark:bg-white/[0.05]">
                <InfoIcon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground/80" />
                <span className="min-w-0 flex-1">
                  {t("对话较长，已自动保留主线背景与近期追问；如需全新上下文可点右上角「新建」")}
                </span>
                <button
                  type="button"
                  aria-label={t("关闭提示")}
                  onClick={() => onDismissWindowTrimNotice?.()}
                  className="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-foreground/[0.08] hover:text-foreground"
                >
                  <XIcon className="size-3" />
                </button>
              </div>
            )}
            {entry.thread?.hasMore && (
              <button
                type="button"
                disabled={entry.loadingMore}
                onClick={() => void onLoadMore()}
                className="mx-auto cursor-pointer rounded-full bg-foreground/[0.045] px-3 py-1 text-[11.5px] text-muted-foreground transition-colors hover:bg-foreground/[0.08] hover:text-foreground disabled:opacity-50"
              >
                {entry.loadingMore ? t("正在加载…") : t("加载更早旁聊")}
              </button>
            )}
            {turns.map((turn) => (
              <SideChatTurnItem
                key={turn.turnId}
                turn={turn}
                scopeType={scopeType}
                onInsertReply={onInsertReply}
                onRetryTurn={(item) => void onRetryTurn(item)}
              />
            ))}
          </>
        )}

        {/* 独立于轮次外的全局异常提示 */}
        {entry.lastError && !isUnavailable && (
          <div
            className={cn(
              "flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2 text-[12px]",
              entry.lastError.errorCode === "side_chat_concurrency_limit" ||
                entry.lastError.errorCode === "side_chat_busy" ||
                entry.lastError.errorCode === "side_chat_empty_response" ||
                entry.lastError.errorCode === "side_chat_timeout"
                ? "bg-warning-soft text-warning-foreground"
                : "bg-destructive-soft text-destructive-foreground"
            )}
          >
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
              {entry.lastError.userMessage}
            </span>
            {entry.lastError.retryable && entry.pendingRequest && !generating && (
              <button
                type="button"
                onClick={() => void onSend(entry.pendingRequest?.prompt)}
                className="shrink-0 cursor-pointer rounded-md bg-foreground/[0.08] px-2 py-0.5 text-[11.5px] font-medium hover:bg-foreground/[0.14]"
              >
                {t("重新生成")}
              </button>
            )}
          </div>
        )}
      </div>

      {/* 独立旁聊输入舱 / 旧项目只读回看底栏（.rc-footer-fade，零 border-t） */}
      <div className="rc-footer-fade shrink-0 px-3.5 pt-2 pb-3.5 [--rc-fade-surface:var(--surface-l4)] xl:[--rc-fade-surface:var(--surface-l1-rail)]">
        {viewingOldProject ? (
          <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-[var(--radius-xl)] bg-[var(--surface-l2)] px-3.5 py-2.5 shadow-[var(--rc-elev-l2)]">
            <span className="min-w-0 flex-1 text-[12px] leading-[1.45] text-muted-foreground">
              {t("旧项目旁聊仅支持回看，不会混入当前项目送模")}
            </span>
            <button
              type="button"
              onClick={() => {
                onNewThread?.()
                focusComposer(false)
              }}
              className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-[var(--radius-md)] bg-primary px-2.5 text-[12px] font-medium text-primary-foreground shadow-xs transition-opacity hover:opacity-90 active:scale-[0.98]"
            >
              {t("新建当前项目旁聊")}
            </button>
          </div>
        ) : (
        <div className="rounded-[var(--radius-xl)] bg-[var(--surface-l2)] shadow-[var(--rc-elev-input)] transition-shadow duration-150 focus-within:shadow-[var(--rc-elev-input-focus)]">
          {entry.quote && (
            <div className="mx-1.5 mt-1.5 flex items-center gap-2 rounded-[var(--radius-lg)] bg-foreground/[0.04] px-2.5 py-1.5 text-[12px] dark:bg-white/[0.05]">
              <QuoteIcon className="size-3 shrink-0 text-[var(--brand-dot)]" />
              <span className="shrink-0 font-medium text-foreground/85">
                {t("追问")}{entry.quote.senderName ? ` · ${entry.quote.senderName}` : ""}
              </span>
              <span className="min-w-0 flex-1 truncate text-muted-foreground">
                {entry.quote.excerpt}
              </span>
              <button
                type="button"
                aria-label={t("移除引用")}
                onClick={onClearQuote}
                className="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-foreground/[0.08] hover:text-foreground"
              >
                <XIcon className="size-3" />
              </button>
            </div>
          )}
          <textarea
            ref={textareaRef}
            rows={1}
            value={entry.draft}
            disabled={isUnavailable}
            placeholder={t("旁聊提问，不打断主线（Enter 发送）")}
            onChange={(e) => onDraftChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                if (!generating && entry.draft.trim()) {
                  void onSend()
                }
              }
            }}
            className="block max-h-[120px] min-h-[40px] w-full resize-none bg-transparent px-3 pt-2.5 pb-1 text-[13.5px] leading-[1.5] text-foreground placeholder:text-muted-foreground/70 focus:outline-none disabled:opacity-50"
          />
          <div className="flex items-center justify-between gap-2 px-2.5 pt-1 pb-2">
            <div className="flex min-w-0 flex-1 items-center gap-1">
              {modelPreference && onModelPreferenceChange ? (
                <SideChatModelPicker
                  preference={modelPreference}
                  effectiveDriver={entry.effectiveDriver}
                  effectiveProviderConfigId={entry.effectiveProviderConfigId}
                  effectiveModel={entry.effectiveModel}
                  effectiveReasoningEffort={entry.effectiveReasoningEffort}
                  disabled={generating}
                  onSelect={onModelPreferenceChange}
                />
              ) : (
                <span className="shrink-0 text-[11px] text-muted-foreground/80">
                  {t("只读 · ⌘⇧/")}
                </span>
              )}
            </div>
            {generating ? (
              <button
                type="button"
                onClick={() => void onAbort()}
                disabled={entry.aborting}
                aria-label={t("停止本次旁聊生成")}
                title={t("停止本次旁聊生成")}
                className="inline-flex size-7 cursor-pointer items-center justify-center rounded-full bg-[var(--danger-solid)] text-white transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                <SquareIcon className="size-2.5 fill-current" />
              </button>
            ) : (
              <button
                type="button"
                disabled={isUnavailable || !entry.draft.trim()}
                onClick={() => void onSend()}
                aria-label={t("发送旁聊")}
                className="inline-flex size-7 cursor-pointer items-center justify-center rounded-full bg-primary text-primary-foreground transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-35"
              >
                <ArrowUpIcon className="size-3.5" />
              </button>
            )}
          </div>
        </div>
        )}
      </div>
    </>
  )

  return (
    <>
      {/* 仅移动端窄屏（<768px）渲染纯色轻量暗幕，禁用 backdrop-filter */}
      <div
        aria-hidden="true"
        onClick={onClose}
        className="fixed inset-0 z-40 bg-[var(--scrim)] md:hidden"
      />
      <aside
        data-testid="side-chat-drawer"
        aria-label={t("旁聊")}
        style={
          {
            "--side-chat-width": `${drawerWidth}px`,
            "--side-chat-sheet-h": `${sheetHeightVh}dvh`,
            "--side-chat-float-h": floatHeightPx ? `${floatHeightPx}px` : "calc(100dvh - 24px)",
          } as React.CSSProperties
        }
        className={cn(
          "fixed inset-x-0 bottom-0 z-50 flex h-[var(--side-chat-sheet-h)] flex-col rounded-t-[var(--radius-2xl)] bg-[var(--surface-l4)] shadow-[var(--rc-elev-l4)]",
          "md:inset-x-auto md:top-auto md:right-3 md:bottom-3 md:h-[min(var(--side-chat-float-h),calc(100dvh-24px))] md:w-[min(var(--side-chat-width),calc(100vw-24px))] md:rounded-[var(--radius-2xl)]",
          "xl:relative xl:inset-y-auto xl:right-auto xl:bottom-auto xl:z-auto xl:h-full xl:w-[var(--side-chat-width)] xl:shrink-0 xl:rounded-none xl:bg-[var(--surface-l1-rail)] xl:shadow-[inset_1px_0_0_var(--trail-drawer-hairline)]",
          draggingAxis && "select-none transition-none"
        )}
      >
        <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden rounded-[inherit]">
          {drawerBody}
        </div>
      </aside>
    </>
  )
}
