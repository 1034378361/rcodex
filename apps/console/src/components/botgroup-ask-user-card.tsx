import * as React from "react"
import {
  ArrowUpRightIcon,
  BanIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  CornerDownRightIcon,
  PencilLineIcon,
  SendHorizontalIcon,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { DynamicHeightBox } from "@/components/ui/motion"
import { Keycap } from "@/components/ui/motion/keycap"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import {
  Card,
  CardAction,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  buildAskOptionReplyText,
  isAskOptionDraftDirty,
  resolveAskMatchedDecisionSummary,
  switchAskOptionDraft,
} from "@/lib/botgroup-ask-user-decision"
import { parseAskUserDecision, type ParsedAskUserOption } from "@/lib/botgroup-ask-user-parser"
import type { BotGroupAskUserStatus } from "@/lib/gateway-api"
import { cn } from "@/lib/utils"

/** 从选项文本中剥离「推荐 / 推荐方案 / Recommended」标签并保留干净正文字段。 */
function extractRecommendBadge(rawLabel: string): { text: string; recommended: boolean } {
  let text = rawLabel.trim()
  let recommended = false

  const prefixRe = /^(?:推荐方案|推荐|Recommended)\s*[:：\-—]?\s*/i
  if (prefixRe.test(text)) {
    recommended = true
    text = text.replace(prefixRe, "").trim()
  }

  const suffixRe = /\s*[（(【[]\s*(?:推荐方案|推荐|Recommended)\s*[）)】\]]\s*$/i
  if (suffixRe.test(text)) {
    recommended = true
    text = text.replace(suffixRe, "").trim()
  }

  return { text: text || rawLabel.trim(), recommended }
}

/** 按中文长破折号 `—` 将选项文本拆为「主标题 + 副说明」两层（无分隔符时保持单层）。 */
function splitDecisionOptionLabel(label: string): { title: string; detail: string } {
  const spacedIdx = label.indexOf(" — ")
  if (spacedIdx > 0) {
    const title = label.slice(0, spacedIdx).trim()
    const detail = label.slice(spacedIdx + 3).trim()
    if (title && detail) return { title, detail }
  }
  const idx = label.indexOf("—")
  if (idx > 0 && idx < label.length - 1) {
    const title = label.slice(0, idx).trim()
    const detail = label.slice(idx + 1).trim()
    if (title && detail) return { title, detail }
  }
  return { title: label, detail: "" }
}

/**
 * BOT 群「待你拍板」问答卡片：
 * - 顶栏承接状态徽标与提问人，正文展示题干与交互选项；
 * - 未拍板时点击选项整行即直接发送确认（1 次点击拍板；若当前卡内已有未发送编辑草稿，点选自动走草稿保护而不丢稿）；
 * - 选项右侧提供独立的「编辑」按钮，点击后原地展开可编辑输入框按需补充后再发送；
 * - 已拍板自动收敛为静默态并高亮已选方案，含补充或自定义回复时展示 1 行摘要。
 */
export const BotGroupAskUserCard = React.memo(function BotGroupAskUserCard({
  question,
  options: rawOptions,
  senderName,
  status,
  resolved: resolvedProp = false,
  resolvedChoiceKey,
  matchedReply,
  sending,
  dismissing = false,
  errorMessage,
  onQuickReply,
  onPrefillReply,
  onDismiss,
}: {
  question?: string
  options?: unknown
  senderName?: string
  status?: BotGroupAskUserStatus
  resolved?: boolean
  resolvedChoiceKey?: string
  matchedReply?: string
  sending: boolean
  dismissing?: boolean
  errorMessage?: string
  onQuickReply: (replyText: string, index?: number) => void
  onPrefillReply: (draftText: string) => void
  onDismiss?: () => void
}) {
  const effectiveStatus: BotGroupAskUserStatus =
    status ?? (resolvedProp ? "resolved" : "pending")
  const resolved = effectiveStatus === "resolved"
  const dismissed = effectiveStatus === "dismissed"
  const isSettled = effectiveStatus !== "pending"
  // 历史已加载的已拍板/已忽略消息直出收拢态，仅交互触发的转换播放原位三拍收拢
  const wasInitiallySettledRef = React.useRef(isSettled)
  const prevIsSettledRef = React.useRef(isSettled)
  const [animateSettledEnter, setAnimateSettledEnter] = React.useState(false)
  const cardRootRef = React.useRef<HTMLDivElement | null>(null)
  const settledToggleRef = React.useRef<HTMLButtonElement | null>(null)
  const hadFocusInsideRef = React.useRef(false)
  const [hasCardFocus, setHasCardFocus] = React.useState(false)

  const parsed = React.useMemo(
    () => parseAskUserDecision(question, rawOptions),
    [question, rawOptions]
  )

  const [selectedOptionKey, setSelectedOptionKey] = React.useState<string | null>(null)
  const [optionDraft, setOptionDraft] = React.useState("")
  const [baseTemplate, setBaseTemplate] = React.useState("")
  const [pendingSwitchOption, setPendingSwitchOption] =
    React.useState<ParsedAskUserOption | null>(null)
  const [escConfirmPending, setEscConfirmPending] = React.useState(false)
  const [quickSendingKey, setQuickSendingKey] = React.useState<string | null>(null)

  const [customOpen, setCustomOpen] = React.useState(false)
  const [customDraft, setCustomDraft] = React.useState("")
  const [customEscConfirmPending, setCustomEscConfirmPending] = React.useState(false)
  const [review, setReview] = React.useState(false)
  const [dismissedExpanded, setDismissedExpanded] = React.useState(false)

  const optionInputRef = React.useRef<HTMLTextAreaElement | null>(null)
  const customInputRef = React.useRef<HTMLTextAreaElement | null>(null)

  const focusTextareaAtEnd = React.useCallback(
    (ref: React.RefObject<HTMLTextAreaElement | null>) => {
      requestAnimationFrame(() => {
        const el = ref.current
        if (!el) return
        el.focus()
        const len = el.value.length
        el.setSelectionRange(len, len)
      })
    },
    []
  )

  React.useEffect(() => {
    if (!sending) {
      setQuickSendingKey(null)
    }
  }, [sending])

  // 仅在卡片收敛为已拍板或已忽略时清空选中态与草稿；发送失败保留草稿不丢失。
  React.useEffect(() => {
    const justSettled = !prevIsSettledRef.current && isSettled
    prevIsSettledRef.current = isSettled
    if (isSettled) {
      setReview(false)
      if (justSettled && !wasInitiallySettledRef.current) {
        setAnimateSettledEnter(true)
        const active = document.activeElement
        const shouldRestoreFocus =
          Boolean(active && cardRootRef.current?.contains(active)) ||
          ((!active || active === document.body) && hadFocusInsideRef.current)
        hadFocusInsideRef.current = false
        if (shouldRestoreFocus) {
          queueMicrotask(() => {
            settledToggleRef.current?.focus({ preventScroll: true })
          })
        }
      }
      setSelectedOptionKey(null)
      setOptionDraft("")
      setBaseTemplate("")
      setPendingSwitchOption(null)
      setEscConfirmPending(false)
      setQuickSendingKey(null)
      setCustomOpen(false)
      setCustomDraft("")
      setCustomEscConfirmPending(false)
    } else {
      setAnimateSettledEnter(false)
    }
  }, [isSettled])

  const decisionSummary = React.useMemo(() => {
    if (!resolved) {
      return { selectedKey: null, kind: "none" as const, summaryText: "" }
    }
    return resolveAskMatchedDecisionSummary({
      options: parsed.options,
      explicitKey: resolvedChoiceKey,
      matchedReply,
    })
  }, [matchedReply, parsed.options, resolved, resolvedChoiceKey])

  if (!parsed.prompt && parsed.options.length === 0) {
    return null
  }

  const promptPreview = parsed.prompt.replace(/\s+/g, " ").trim()
  const settledExpanded = dismissed ? dismissedExpanded : review
  const isBusy = sending || dismissing
  const isOptionDirty =
    selectedOptionKey !== null && isAskOptionDraftDirty(optionDraft, baseTemplate)

  function handleSelectOption(option: ParsedAskUserOption) {
    if (isBusy || isSettled) return

    if (selectedOptionKey === null) {
      // 若自定义输入已有未发送文字，触发同一套轻量保护；空草稿则直接切到预设选项编辑
      if (customOpen && customDraft.trim().length > 0) {
        setOptionDraft(customDraft)
        setBaseTemplate("")
        setCustomOpen(false)
        setCustomDraft("")
        setSelectedOptionKey(option.key)
        setPendingSwitchOption(option)
        setEscConfirmPending(false)
        focusTextareaAtEnd(optionInputRef)
        return
      }
      const template = buildAskOptionReplyText(option)
      setCustomOpen(false)
      setCustomDraft("")
      setCustomEscConfirmPending(false)
      setSelectedOptionKey(option.key)
      setBaseTemplate(template)
      setOptionDraft(template)
      setPendingSwitchOption(null)
      setEscConfirmPending(false)
      focusTextareaAtEnd(optionInputRef)
      return
    }

    if (selectedOptionKey === option.key) {
      setPendingSwitchOption(null)
      setEscConfirmPending(false)
      focusTextareaAtEnd(optionInputRef)
      return
    }

    const result = switchAskOptionDraft({
      currentDraft: optionDraft,
      currentBaseTemplate: baseTemplate,
      nextOption: option,
    })
    if (result.status === "switched") {
      setSelectedOptionKey(option.key)
      setBaseTemplate(result.nextBaseTemplate)
      setOptionDraft(result.nextDraft)
      setPendingSwitchOption(null)
      setEscConfirmPending(false)
      focusTextareaAtEnd(optionInputRef)
      return
    }

    setPendingSwitchOption(option)
    setEscConfirmPending(false)
  }

  function handleConfirmReplaceSwitch() {
    if (!pendingSwitchOption) return
    const nextTemplate = buildAskOptionReplyText(pendingSwitchOption)
    setSelectedOptionKey(pendingSwitchOption.key)
    setBaseTemplate(nextTemplate)
    setOptionDraft(nextTemplate)
    setPendingSwitchOption(null)
    setEscConfirmPending(false)
    focusTextareaAtEnd(optionInputRef)
  }

  function handleKeepCurrentDraft() {
    setPendingSwitchOption(null)
    focusTextareaAtEnd(optionInputRef)
  }

  function handleOptionSubmit() {
    const trimmed = optionDraft.trim()
    if (!trimmed || isBusy) return
    setPendingSwitchOption(null)
    setEscConfirmPending(false)
    onQuickReply(trimmed, isOptionDirty ? undefined : parsed.options.findIndex(o => o.key === selectedOptionKey))
  }

  function handleQuickSendOption(option: ParsedAskUserOption) {
    if (isBusy || isSettled) return
    setPendingSwitchOption(null)
    setEscConfirmPending(false)
    setQuickSendingKey(option.key)
    onQuickReply(buildAskOptionReplyText(option), parsed.options.indexOf(option))
  }

  function handlePrimaryOptionClick(option: ParsedAskUserOption) {
    if (isBusy || isSettled) return
    // 若当前正处于卡内编辑态且有未发送的编辑草稿，点击选项沿用草稿保护/切换逻辑，避免绕过草稿误发丢稿。
    const hasUnsentDraft =
      (selectedOptionKey !== null && isOptionDirty) ||
      (customOpen && customDraft.trim().length > 0)
    if (hasUnsentDraft) {
      handleSelectOption(option)
      return
    }
    handleQuickSendOption(option)
  }

  function handleOptionCancel() {
    setSelectedOptionKey(null)
    setOptionDraft("")
    setBaseTemplate("")
    setPendingSwitchOption(null)
    setEscConfirmPending(false)
  }

  function handleOpenCustomInput() {
    if (isBusy) return
    if (selectedOptionKey !== null) {
      if (isOptionDirty) {
        setCustomDraft(optionDraft)
      }
      setSelectedOptionKey(null)
      setOptionDraft("")
      setBaseTemplate("")
      setPendingSwitchOption(null)
      setEscConfirmPending(false)
    }
    setCustomOpen(true)
    setCustomEscConfirmPending(false)
    focusTextareaAtEnd(customInputRef)
  }

  function handleCustomSubmit() {
    const trimmed = customDraft.trim()
    if (!trimmed || isBusy) return
    setCustomEscConfirmPending(false)
    onQuickReply(trimmed)
  }

  // 历史记录先呈现真实回复，旧数据缺少回复时回退到问题摘要。
  const recordPreview = matchedReply?.trim() ||
    parsed.options.find(option => option.key === decisionSummary.selectedKey)?.label ||
    parsed.prompt
  const isBodyCollapsed = isSettled && !settledExpanded
  function handleOptionKey(event: React.KeyboardEvent<HTMLDivElement>) {
    // 委托给同一条点击路径，保留草稿切换确认、忙态与定向回复保护。
    const target = event.target
    if (isSettled || isBusy || !parsed.interactiveChoices || event.defaultPrevented ||
        event.repeat || event.nativeEvent.isComposing || event.keyCode === 229 ||
        event.ctrlKey || event.altKey || event.metaKey || event.shiftKey ||
        !(target instanceof HTMLElement) || !event.currentTarget.contains(target) || target !== document.activeElement ||
        target.isContentEditable || target.closest("input, textarea, select, [role=textbox]") ||
        !/^[1-9]$/.test(event.key)) return
    const option = parsed.options.find(item => item.key === event.key)
    if (!option) return
    event.preventDefault()
    handlePrimaryOptionClick(option)
  }

  return (
    <Card
      ref={cardRootRef}
      size="sm"
      data-decision="" onKeyDown={handleOptionKey}
      data-testid={dismissed ? "botgroup-ask-dismissed-card" : undefined}
      onFocusCapture={() => {
        hadFocusInsideRef.current = true
        setHasCardFocus(true)
      }}
      onBlurCapture={(e) => {
        const next = e.relatedTarget
        if (!(next instanceof Node) || !cardRootRef.current?.contains(next)) {
          hadFocusInsideRef.current = false
          setHasCardFocus(false)
        }
      }}
      className={cn(
        "mt-1.5 w-full min-w-0 max-w-[720px] rounded-[var(--radius-2xl)] bg-[var(--surface-l3)] bg-[image:var(--surface-l3-bg)] shadow-[var(--rc-elev-l3)] transition-colors [overflow-wrap:anywhere]",
        isSettled && "gap-0 rounded-[var(--radius-xl)] bg-[var(--surface-l2)] bg-none py-0 shadow-[var(--rc-elev-l2)]",
        resolved ? "trail-settled" : dismissed ? "" : "trail-decision duration-[140ms] motion-reduce:transition-none"
      )}
    >
      <DynamicHeightBox contentClassName={cn("flex flex-col", isSettled ? "gap-0" : "gap-2")}>
      {resolved ? (
        <button
          ref={settledToggleRef}
          type="button"
          className={cn(
            "flex w-full min-w-0 items-center gap-2 px-3 py-2.5 text-left text-[13px] leading-5 hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
            animateSettledEnter && "rc-ask-settled-enter"
          )}
          aria-expanded={review}
          title={review ? "收起记录" : "查看拍板记录"}
          onClick={() => setReview(!review)}
        >
          <span className="flex shrink-0 items-center gap-1 text-success-foreground">
            <CheckCircle2Icon className="size-4" />已拍板回复
          </span>
          <span className="min-w-0 flex-1 truncate" data-i18n-ignore="true" title={recordPreview}>{recordPreview}</span>
          <ChevronDownIcon className={cn("size-4 shrink-0 text-muted-foreground transition-transform duration-[var(--rc-motion-fast)] ease-[var(--rc-ease-out)] motion-reduce:transition-none", review && "rotate-180")} />
        </button>
      ) : dismissed ? (
        <div
          className={cn(
            "flex items-center justify-between gap-2 px-3 py-2",
            animateSettledEnter && "rc-ask-settled-enter"
          )}
        >
          <div className="flex min-w-0 flex-1 items-center gap-2 text-xs">
            <Badge variant="default" className="shrink-0 gap-1">
              <BanIcon className="size-3" />
              <span>已忽略</span>
            </Badge>
            {senderName && (
              <span className="max-w-[35%] truncate text-muted-foreground">· {senderName}</span>
            )}
            {promptPreview && (
              <span className="min-w-0 flex-1 truncate text-muted-foreground">
                {promptPreview}
              </span>
            )}
          </div>
          <Button
            ref={settledToggleRef}
            type="button"
            variant="ghost"
            size="xs"
            data-testid="botgroup-ask-dismissed-toggle"
            onClick={() => setDismissedExpanded((prev) => !prev)}
            className="h-6 shrink-0 gap-1 px-1.5 text-[11px] text-muted-foreground hover:text-foreground"
          >
            <span>{dismissedExpanded ? "收起" : "展开"}</span>
            <ChevronDownIcon
              className={cn(
                "size-3 transition-transform duration-[var(--rc-motion-fast)] ease-[var(--rc-ease-out)] motion-reduce:transition-none",
                dismissedExpanded && "rotate-180"
              )}
            />
          </Button>
        </div>
      ) : (
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2 text-xs">
            <Badge variant="warning" className="gap-1.5">
              <span className="size-1.5 motion-safe:animate-pulse rounded-full bg-warning" />
              <span>待你拍板</span>
            </Badge>
            {senderName && (
              <span className="font-normal text-muted-foreground">· {senderName}</span>
            )}
          </CardTitle>

          {(!parsed.interactiveChoices || Boolean(onDismiss)) && (
            <CardAction className="flex items-center gap-1">
              {!parsed.interactiveChoices && (
                <Button
                  type="button"
                  variant="secondary"
                  size="xs"
                  disabled={isBusy}
                  onClick={() => {
                    const template =
                      parsed.options.length >= 2
                        ? parsed.options.map((opt) => `${opt.key}. `).join("\n")
                        : ""
                    onPrefillReply(template)
                  }}
                >
                  <CornerDownRightIcon className="size-3" />
                  <span>去输入框回复</span>
                </Button>
              )}
              {onDismiss && (
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  data-testid="botgroup-ask-dismiss-btn"
                  disabled={isBusy || isOptionDirty || Boolean(customDraft.trim())}
                  onClick={onDismiss}
                  className="h-6 px-2 text-[11px] text-muted-foreground hover:text-foreground"
                >
                  {dismissing ? (
                    <>
                      <Spinner className="size-3" />
                      <span>忽略中…</span>
                    </>
                  ) : (
                    <span>忽略</span>
                  )}
                </Button>
              )}
            </CardAction>
          )}
        </CardHeader>
      )}

      <div
        className="rc-ask-collapse-body"
        data-collapsed={isBodyCollapsed ? "true" : "false"}
      >
        <div className="rc-ask-collapse-inner" inert={isBodyCollapsed}>
          <CardContent
            data-testid={dismissed && dismissedExpanded ? "botgroup-ask-dismissed-detail" : undefined}
            className={cn("flex flex-col gap-2.5", isSettled && "border-t border-border/70 py-3")}
          >
            {!isSettled && errorMessage && (
              <p
                role="alert"
                className="rounded-lg bg-destructive-soft px-2.5 py-1.5 text-xs text-destructive-foreground"
              >
                {errorMessage}
              </p>
            )}
            {resolved && (senderName || decisionSummary.kind === "custom") && (
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                {decisionSummary.kind === "custom" && <Badge variant="default">自定义回复</Badge>}
                {senderName}
              </div>
            )}
        {parsed.prompt && (
          <p
            className={cn(
              "whitespace-pre-wrap",
              resolved
                ? "text-[13px] leading-5 text-muted-foreground"
                : "trail-question text-[13.5px] font-semibold leading-[1.55] text-foreground"
            )}
          >
            {parsed.prompt}
          </p>
        )}

        {parsed.options.length > 0 && (!resolved || review) && (
          <div className="trail-feedback flex flex-col gap-1.5">
            {parsed.options.map((option) => {
              const { text: cleanLabel, recommended } = extractRecommendBadge(option.label)
              const { title: optionTitle, detail: optionDetail } = splitDecisionOptionLabel(cleanLabel)
              const isResolvedSelected =
                resolved && decisionSummary.selectedKey === option.key
              const isDraftSelected =
                !resolved && selectedOptionKey === option.key

              if (parsed.interactiveChoices && !isSettled) {
                const isOtherDimmed =
                  sending && quickSendingKey !== null && quickSendingKey !== option.key
                return (
                  <div
                    key={`${option.key}-${option.label}`}
                    data-testid={`botgroup-ask-option-${option.key}`}
                    data-selected={isDraftSelected ? "true" : "false"}
                    className={cn(
                      "group flex items-center gap-2 rounded-[10px] pr-2 transition-[background-color,opacity,box-shadow] duration-[var(--rc-motion-micro)] motion-reduce:transition-none",
                      isDraftSelected
                        ? "bg-primary/10 ring-1 ring-inset ring-primary/60"
                        : "bg-muted/60 hover:bg-muted",
                      isOtherDimmed && "opacity-50"
                    )}
                  >
                    <button
                      type="button"
                      data-testid={`botgroup-ask-quick-send-${option.key}`}
                      disabled={sending}
                      aria-pressed={isDraftSelected}
                      onClick={() => handlePrimaryOptionClick(option)}
                      className="flex min-w-0 flex-1 cursor-pointer items-start gap-2 px-2.5 py-2 text-left text-[13px] font-medium leading-[1.45] text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-60"
                      title="点击直接发送确认"
                    >
                      <Keycap
                        listenKey={!isSettled && hasCardFocus ? option.key : undefined}
                        className={cn(
                          "mt-[1px] size-5 shrink-0 text-[11px] font-semibold",
                          isDraftSelected &&
                            "bg-primary text-primary-foreground shadow-none"
                        )}
                      >
                        {sending && quickSendingKey === option.key ? (
                          <Spinner className="size-3" />
                        ) : (
                          option.key
                        )}
                      </Keycap>
                      <span className="min-w-0 flex-1">
                        <span className="block">
                          <span className="font-medium text-foreground">{optionTitle}</span>
                          {recommended && (
                            <Badge
                              variant="default"
                              className="ml-1.5 inline-flex h-4 bg-primary/10 px-1.5 align-middle text-[10px] font-medium text-primary"
                            >
                              推荐
                            </Badge>
                          )}
                        </span>
                        {optionDetail && (
                          <span className="mt-0.5 block text-[12px] font-normal leading-[1.48] text-muted-foreground">
                            {optionDetail}
                          </span>
                        )}
                      </span>
                      {!selectedOptionKey && !customOpen && (
                        <span className="trail-send-hint mt-[1px] shrink-0 items-center gap-0.5 text-[11px] text-muted-foreground">
                          发送 <ArrowUpRightIcon className="size-3" />
                        </span>
                      )}
                    </button>

                    <div className="flex shrink-0 items-center">
                      <Button
                        type="button"
                        variant={isDraftSelected ? "secondary" : "ghost"}
                        size="xs"
                        data-testid={`botgroup-ask-edit-${option.key}`}
                        disabled={sending}
                        className={cn(
                          "size-[30px] rounded-[10px] p-0 transition-colors",
                          isDraftSelected
                            ? "text-primary"
                            : "text-muted-foreground hover:bg-primary/10 hover:text-primary"
                        )}
                        title="编辑后再发送"
                        aria-label="编辑后再发送"
                        onClick={(e) => {
                          e.stopPropagation()
                          handleSelectOption(option)
                        }}
                      >
                        <PencilLineIcon className="size-3" />
                        <span className="sr-only">编辑</span>
                      </Button>
                    </div>
                  </div>
                )
              }

              return (
                <div
                  key={`${option.key}-${option.label}`}
                  className={cn(
                    "flex items-start gap-2 rounded-[10px] px-2.5 py-2 text-[13px] leading-[1.45] transition-colors",
                    isResolvedSelected
                      ? "bg-primary/10 ring-1 ring-inset ring-primary/60 text-foreground"
                      : resolved
                        ? "bg-muted/60 text-muted-foreground"
                        : "bg-muted/60 text-foreground"
                  )}
                >
                  <Keycap
                    className={cn(
                      "mt-[1px] size-5 shrink-0 text-[11px] font-semibold",
                      isResolvedSelected
                        ? "bg-primary text-primary-foreground shadow-none"
                        : resolved && "text-muted-foreground"
                    )}
                  >
                    {option.key}
                  </Keycap>
                  <span className="min-w-0 flex-1">
                    <span className="block">
                      <span className={cn(resolved && !isResolvedSelected ? "font-medium" : "font-medium text-foreground")}>
                        {optionTitle}
                      </span>
                      {recommended && !isResolvedSelected && (
                        <Badge
                          variant="default"
                          className="ml-1.5 inline-flex h-4 bg-primary/10 px-1.5 align-middle text-[10px] font-medium text-primary"
                        >
                          推荐
                        </Badge>
                      )}
                    </span>
                    {optionDetail && (
                      <span className="mt-0.5 block text-[12px] font-normal leading-[1.48] text-muted-foreground">
                        {optionDetail}
                      </span>
                    )}
                  </span>
                  {isResolvedSelected && (
                    <Badge className="h-4 shrink-0 px-1.5 text-[10px]">
                      {decisionSummary.kind === "supplemented"
                        ? "已选（含补充）"
                        : "已选"}
                    </Badge>
                  )}
                </div>
              )
            })}
          </div>
        )}

        {/* 卡内原地编辑确认区（方案 A：先选后发、原地补充） */}
        {!isSettled && selectedOptionKey !== null && (
          <div
            data-testid="botgroup-ask-inline-editor"
            className="flex flex-col gap-2 rounded-[10px] bg-muted/60 p-2.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
              <span className="font-medium text-primary">
                {`已选方案 ${selectedOptionKey}`}
                <span className="ml-1.5 font-normal text-muted-foreground">
                  可补充或修改后确认发送
                </span>
              </span>
              <span>Ctrl/Cmd+Enter 发送 · Esc 收起</span>
            </div>

            {pendingSwitchOption && (
              <div
                data-testid="botgroup-ask-switch-guard"
                className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-warning-soft px-2.5 py-1.5 text-[11.5px] text-foreground"
              >
                <span>
                  {`草稿已修改，是否替换为方案 ${pendingSwitchOption.key}？`}
                </span>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={sending}
                    onClick={handleKeepCurrentDraft}
                  >
                    保留草稿
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="secondary"
                    disabled={sending}
                    onClick={handleConfirmReplaceSwitch}
                  >
                    替换为新方案
                  </Button>
                </div>
              </div>
            )}

            <Textarea
              ref={optionInputRef}
              data-testid="botgroup-ask-selected-input"
              value={optionDraft}
              disabled={sending}
              onChange={(e) => {
                setOptionDraft(e.target.value)
                if (escConfirmPending) setEscConfirmPending(false)
              }}
              onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault()
                  handleOptionSubmit()
                  return
                }
                if (e.key === "Escape") {
                  e.preventDefault()
                  if (pendingSwitchOption) {
                    setPendingSwitchOption(null)
                    return
                  }
                  if (!isOptionDirty || escConfirmPending) {
                    handleOptionCancel()
                  } else {
                    setEscConfirmPending(true)
                  }
                }
              }}
              rows={2}
              placeholder="输入自定义方案或补充意见…"
              className="min-h-14 resize-none text-[13px]"
            />

            {escConfirmPending && (
              <p className="rounded-md bg-[var(--warning-soft)] px-2 py-1 text-[11px] font-medium text-[var(--warning-foreground)]">
                草稿有未发送修改，再按一次 Esc 将放弃编辑
              </p>
            )}

            <div className="flex items-center justify-end gap-1.5">
              <Button
                type="button"
                size="xs"
                variant="ghost"
                disabled={sending}
                onClick={handleOptionCancel}
              >
                取消
              </Button>
              <Button
                type="button"
                size="xs"
                data-testid="botgroup-ask-selected-send-btn"
                disabled={sending || !optionDraft.trim()}
                onClick={handleOptionSubmit}
              >
                {sending && quickSendingKey === null ? (
                  <>
                    <Spinner className="size-3" />
                    <span>发送中…</span>
                  </>
                ) : (
                  <>
                    <SendHorizontalIcon className="size-3" />
                    <span>确认并发送</span>
                  </>
                )}
              </Button>
            </div>
          </div>
        )}

        {!isSettled && (
          <div className="flex flex-col gap-2">
            {!customOpen ? (
              <button
                type="button"
                data-testid="botgroup-ask-custom-option-btn"
                disabled={sending}
                onClick={handleOpenCustomInput}
                className="group flex h-9 w-full cursor-pointer items-center gap-2 rounded-[10px] bg-muted/40 px-2.5 py-1.5 text-left text-[12.5px] font-medium text-muted-foreground transition-colors hover:bg-muted/75 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-60"
              >
                <PencilLineIcon className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 font-medium">自定义输入</span>
              </button>
            ) : (
              <div className="flex flex-col gap-2 rounded-[10px] bg-muted/60 p-2.5">
                <Textarea
                  ref={customInputRef}
                  data-testid="botgroup-ask-custom-input"
                  value={customDraft}
                  disabled={sending}
                  onChange={(e) => {
                    setCustomDraft(e.target.value)
                    if (customEscConfirmPending) setCustomEscConfirmPending(false)
                  }}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return
                    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                      e.preventDefault()
                      handleCustomSubmit()
                      return
                    }
                    if (e.key === "Escape") {
                      e.preventDefault()
                      if (!customDraft.trim() || customEscConfirmPending) {
                        setCustomOpen(false)
                        setCustomDraft("")
                        setCustomEscConfirmPending(false)
                      } else {
                        setCustomEscConfirmPending(true)
                      }
                    }
                  }}
                  rows={2}
                  placeholder="输入自定义方案或补充意见…"
                  className="min-h-14 resize-none text-[13px]"
                />
                {customEscConfirmPending && (
                  <p className="rounded-md bg-[var(--warning-soft)] px-2 py-1 text-[11px] font-medium text-[var(--warning-foreground)]">
                    草稿有未发送修改，再按一次 Esc 将放弃编辑
                  </p>
                )}
                <div className="flex items-center justify-end gap-1.5">
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={sending}
                    onClick={() => {
                      setCustomOpen(false)
                      setCustomDraft("")
                      setCustomEscConfirmPending(false)
                    }}
                  >
                    取消
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    data-testid="botgroup-ask-custom-send-btn"
                    disabled={sending || !customDraft.trim()}
                    onClick={handleCustomSubmit}
                  >
                    {sending && quickSendingKey === null ? (
                      <>
                        <Spinner className="size-3" />
                        <span>发送中…</span>
                      </>
                    ) : (
                      <>
                        <SendHorizontalIcon className="size-3" />
                        <span>确认并发送</span>
                      </>
                    )}
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}

        {resolved &&
          (decisionSummary.kind === "supplemented" ||
            decisionSummary.kind === "custom") &&
          decisionSummary.summaryText && (
            <p
              data-testid="botgroup-ask-resolved-summary"
              title={matchedReply?.trim()}
              className="truncate rounded-[10px] bg-muted/60 px-2.5 py-1.5 text-[11.5px] text-muted-foreground"
            >
              {decisionSummary.kind === "supplemented"
                ? `补充内容：${decisionSummary.summaryText}`
                : `回复内容：${decisionSummary.summaryText}`}
            </p>
          )}
          </CardContent>
        </div>
      </div>
      </DynamicHeightBox>
    </Card>
  )
})
