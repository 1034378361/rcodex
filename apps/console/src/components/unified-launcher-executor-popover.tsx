import * as React from "react"
import {
  BotIcon,
  CheckIcon,
  ChevronDownIcon,
  RefreshCwIcon,
  SearchIcon,
  SparklesIcon,
  UsersIcon,
  ZapIcon,
} from "lucide-react"
import { BotAvatar } from "@/components/bot-avatar"
import { BotGroupAvatarStack } from "@/components/botgroup-avatar-stack"
import { ModelBrandIcon } from "@/components/model-brand-icon"
import {
  formatReasoningEffortLabel,
  getReasoningOptionsForModel,
  ReasoningEffortSlider,
  type ModelCatalogProvider,
  type ModelPickerValue,
} from "@/components/model-picker-popover"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { Separator } from "@/components/ui/separator"
import { Switch } from "@/components/ui/switch"
import type { BotGroup, TaskBot } from "@/lib/gateway-api"
import { useI18n } from "@/lib/i18n"
import { filterProvidersForSessionType } from "@/lib/session-model-selection"
import {
  getBotGroupBusyCount,
  getTaskBotDisplayModel,
  hasBotGroupPendingAsk,
  isBotGroupBusy,
  isTaskBotBusy,
  type LauncherMode,
} from "@/lib/unified-launcher"
import { cn } from "@/lib/utils"

function LoadingRows() {
  return (
    <div className="flex flex-col gap-1 py-0.5" aria-busy="true">
      {[0, 1, 2].map((i) => (
        <div
          key={i}
          className="h-10 rounded-[9px] bg-[var(--surface-well)] animate-pulse motion-reduce:animate-none"
        />
      ))}
    </div>
  )
}

function ErrorRow({
  message,
  onRetry,
}: {
  message: string
  onRetry?: () => void
}) {
  const { t } = useI18n()
  return (
    <div className="flex items-center justify-between gap-2 rounded-[10px] bg-[var(--surface-well)] px-3 py-2.5 text-xs text-muted-foreground">
      <span className="min-w-0 truncate">{message || t("加载失败，请重试")}</span>
      {onRetry && (
        <Button type="button" size="xs" variant="secondary" onClick={onRetry}>
          <RefreshCwIcon data-icon="inline-start" className="size-3" />
          {t("重新加载")}
        </Button>
      )}
    </div>
  )
}

/**
 * 发起需求底部左下角「统一执行对象选择器」（模型对话 / 智能体 / 协作群三合一）。
 * 点击向上弹出单个 L4 浮窗；allowTargetModes=false 时自动隐藏顶部三页签，仅展示模型列表。
 */
export function UnifiedLauncherExecutorPopover({
  mode,
  onModeChange,
  allowTargetModes = true,
  catalog,
  sessionType,
  modelSelection,
  onModelSelectionChange,
  bots,
  selectedBot,
  onSelectBot,
  botQuery,
  onBotQueryChange,
  loadingBots,
  botsError,
  onRefreshBots,
  onOpenTaskBots,
  onOpenTemplates,
  groups,
  selectedGroup,
  onSelectGroup,
  groupQuery,
  onGroupQueryChange,
  loadingGroups,
  groupsError,
  onRefreshGroups,
  onOpenBotGroups,
  disabled,
  onSelectDone,
}: {
  mode: LauncherMode
  onModeChange: (next: LauncherMode) => void
  allowTargetModes?: boolean
  catalog: ModelCatalogProvider[]
  sessionType: "development" | "assistant"
  modelSelection: ModelPickerValue
  onModelSelectionChange: (next: ModelPickerValue) => void
  bots: readonly TaskBot[]
  selectedBot: TaskBot | null
  onSelectBot: (botId: string) => void
  botQuery: string
  onBotQueryChange: (next: string) => void
  loadingBots?: boolean
  botsError?: string | null
  onRefreshBots?: () => void
  onOpenTaskBots?: () => void
  onOpenTemplates?: () => void
  groups: readonly BotGroup[]
  selectedGroup: BotGroup | null
  onSelectGroup: (groupId: string) => void
  groupQuery: string
  onGroupQueryChange: (next: string) => void
  loadingGroups?: boolean
  groupsError?: string | null
  onRefreshGroups?: () => void
  onOpenBotGroups?: () => void
  disabled?: boolean
  onSelectDone?: () => void
}) {
  const { t, isEnglish } = useI18n()
  const [open, setOpen] = React.useState(false)
  const [tab, setTab] = React.useState<LauncherMode>(mode)
  const [modelQuery, setModelQuery] = React.useState("")
  const [previewEffortIdx, setPreviewEffortIdx] = React.useState<number | null>(null)
  const searchRef = React.useRef<HTMLInputElement | null>(null)

  React.useEffect(() => {
    if (open) {
      setTab(allowTargetModes ? mode : "direct")
      setPreviewEffortIdx(null)
      const id = window.requestAnimationFrame(() => searchRef.current?.focus())
      return () => window.cancelAnimationFrame(id)
    }
  }, [open, mode, allowTargetModes])

  const enabledProviders = React.useMemo(
    () => filterProvidersForSessionType(catalog, sessionType),
    [catalog, sessionType]
  )

  const activeProvider = React.useMemo(() => {
    if (modelSelection.providerConfigId) {
      const exact = enabledProviders.find(
        (p) => p.providerConfigId === modelSelection.providerConfigId
      )
      if (exact) return exact
    }
    if (modelSelection.provider) {
      const matched = enabledProviders.find((p) => p.provider === modelSelection.provider)
      if (matched) return matched
    }
    return enabledProviders[0]
  }, [enabledProviders, modelSelection.provider, modelSelection.providerConfigId])

  const activeModelId = modelSelection.model || activeProvider?.defaultModel || ""
  const activeModelMeta = React.useMemo(
    () =>
      activeProvider?.models?.find((m) => m.id === activeModelId) ??
      activeProvider?.models?.[0],
    [activeProvider, activeModelId]
  )
  const activeModelLabel = activeModelMeta?.label || activeModelId || t("选择模型")
  const effortLabel = formatReasoningEffortLabel(modelSelection.reasoningEffort)
  const effortOptions = React.useMemo(
    () => getReasoningOptionsForModel(activeModelMeta),
    [activeModelMeta]
  )
  const fastSupported = React.useMemo(() => {
    if (Array.isArray(activeModelMeta?.supportedServiceTiers)) {
      return activeModelMeta.supportedServiceTiers.some((tier) => String(tier) === "fast")
    }
    return Boolean(activeProvider?.capabilities?.runtimeConfig?.serviceTier)
  }, [activeModelMeta, activeProvider])
  const fastEnabled = fastSupported && modelSelection.serviceTier === "fast"
  const hasRuntimeControls = effortOptions.length > 0 || fastSupported
  const currentEffortValue = modelSelection.reasoningEffort || ""
  const resolvedEffortIdx = Math.max(
    0,
    effortOptions.findIndex((o) => o.value === currentEffortValue)
  )
  const activeEffortOption =
    effortOptions[previewEffortIdx ?? resolvedEffortIdx] ?? effortOptions[0]

  const filteredModelGroups = React.useMemo(() => {
    const q = modelQuery.trim().toLowerCase()
    return enabledProviders
      .map((provider) => {
        const models = (provider.models ?? []).filter((m) => {
          if (!q) return true
          return (
            m.id.toLowerCase().includes(q) ||
            (m.label ?? "").toLowerCase().includes(q) ||
            provider.label.toLowerCase().includes(q)
          )
        })
        return { provider, models }
      })
      .filter((entry) => entry.models.length > 0)
  }, [enabledProviders, modelQuery])

  const selectedBotModel = selectedBot ? getTaskBotDisplayModel(selectedBot) : ""
  const selectedGroupBusy = selectedGroup ? isBotGroupBusy(selectedGroup) : false
  const selectedGroupCount = selectedGroup?.members?.length ?? 0

  const handleChooseModel = (provider: ModelCatalogProvider, modelId: string) => {
    const meta = provider.models?.find((m) => m.id === modelId)
    const nextEfforts = getReasoningOptionsForModel(meta)
    const keepEffort =
      modelSelection.reasoningEffort &&
      nextEfforts.some((e) => e.value === modelSelection.reasoningEffort)
        ? modelSelection.reasoningEffort
        : undefined
    onModelSelectionChange({
      ...modelSelection,
      provider: provider.provider,
      providerConfigId: provider.providerConfigId,
      model: modelId,
      reasoningEffort: keepEffort,
    })
    if (mode !== "direct") onModeChange("direct")
    setPreviewEffortIdx(null)
    setOpen(false)
    setModelQuery("")
    onSelectDone?.()
  }

  const commitEffortAt = (idx: number) => {
    const opt = effortOptions[idx]
    if (!opt) return
    onModelSelectionChange({
      ...modelSelection,
      reasoningEffort: opt.value || undefined,
    })
  }

  const handleToggleFast = () => {
    if (!fastSupported) return
    onModelSelectionChange({
      ...modelSelection,
      serviceTier: fastEnabled ? undefined : "fast",
    })
  }

  const handleChooseBot = (botId: string) => {
    onSelectBot(botId)
    if (mode !== "taskbot") onModeChange("taskbot")
    setOpen(false)
    onBotQueryChange("")
    onSelectDone?.()
  }

  const handleChooseGroup = (groupId: string) => {
    onSelectGroup(groupId)
    if (mode !== "botgroup") onModeChange("botgroup")
    setOpen(false)
    onGroupQueryChange("")
    onSelectDone?.()
  }

  const tabItems: Array<{ value: LauncherMode; label: string }> = [
    { value: "direct", label: isEnglish ? "Models" : "模型对话" },
    { value: "taskbot", label: isEnglish ? "Agent" : "智能体" },
    { value: "botgroup", label: isEnglish ? "Group" : "协作群" },
  ]

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <button
            type="button"
            disabled={disabled}
            aria-label={t("选择执行对象")}
            data-testid="launcher-executor-trigger"
            className="inline-flex h-[30px] max-w-[280px] cursor-pointer items-center gap-1.5 rounded-[9px] bg-foreground/[0.045] pr-2.5 pl-2 text-[12.5px] font-medium text-foreground transition-colors duration-[var(--rc-motion-micro)] ease-[var(--rc-ease-out)] hover:bg-foreground/[0.075] active:scale-[0.975] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 motion-reduce:transition-none dark:bg-white/[0.05] dark:hover:bg-white/[0.08]"
          />
        }
      >
        {mode === "direct" && (
          <>
            {activeProvider ? (
              <ModelBrandIcon
                modelId={activeModelId}
                provider={activeProvider.provider || activeProvider.providerType}
                providerLabel={activeProvider.label}
                size={14}
                className="shrink-0"
              />
            ) : (
              <SparklesIcon className="size-3.5 shrink-0 text-muted-foreground" />
            )}
            <span data-i18n-ignore="true" className="min-w-0 truncate">
              {activeModelLabel}
            </span>
            {effortLabel && (
              <span className="hidden shrink-0 text-[11px] font-normal text-muted-foreground sm:inline">
                · {effortLabel}
              </span>
            )}
            {fastEnabled && (
              <ZapIcon className="size-3 shrink-0 fill-current text-primary" />
            )}
          </>
        )}

        {mode === "taskbot" && (
          <>
            {selectedBot ? (
              <>
                <BotAvatar
                  avatar={selectedBot.avatar}
                  seed={selectedBot.id}
                  size="xs"
                  preferStatic
                  className="size-[18px] rounded-[5px]"
                />
                <span data-i18n-ignore="true" className="min-w-0 truncate">
                  {selectedBot.name}
                </span>
                {selectedBotModel && (
                  <span
                    data-i18n-ignore="true"
                    className="hidden shrink-0 font-mono text-[11px] font-normal text-muted-foreground sm:inline"
                  >
                    · {selectedBotModel}
                  </span>
                )}
              </>
            ) : (
              <>
                <BotIcon className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="text-muted-foreground">{t("选择智能体")}</span>
              </>
            )}
          </>
        )}

        {mode === "botgroup" && (
          <>
            {selectedGroup ? (
              <>
                <BotGroupAvatarStack
                  size="xs"
                  members={selectedGroup.members}
                  frameless
                  className="size-[18px]"
                />
                <span data-i18n-ignore="true" className="min-w-0 truncate">
                  {selectedGroup.name}
                </span>
                <span className="hidden shrink-0 text-[11px] font-normal text-muted-foreground tabular-nums sm:inline">
                  · {t(`${selectedGroupCount} 人`)}
                </span>
                {selectedGroupBusy && (
                  <span
                    aria-hidden="true"
                    className="size-1.5 shrink-0 rounded-full bg-warning-foreground"
                  />
                )}
              </>
            ) : (
              <>
                <UsersIcon className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="text-muted-foreground">{t("选择协作群")}</span>
              </>
            )}
          </>
        )}

        <ChevronDownIcon className="size-3 shrink-0 opacity-60" />
      </PopoverTrigger>

      <PopoverContent
        side="top"
        align="start"
        sideOffset={10}
        aria-label={t("统一执行对象选择器")}
        className="flex w-[min(396px,calc(100vw-2rem))] flex-col gap-2 rounded-[var(--radius-xl)] bg-[var(--surface-l4)] p-2.5 shadow-[var(--rc-elev-l4)] origin-(--transform-origin)"
      >
        {allowTargetModes && (
          <div
            role="tablist"
            aria-label={t("需求承接方式")}
            className="grid grid-cols-3 gap-0.5 rounded-[10px] bg-[var(--surface-well)] p-[3px]"
          >
            {tabItems.map((item) => {
              const selected = tab === item.value
              return (
                <button
                  key={item.value}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  data-i18n-ignore="true"
                  onClick={() => setTab(item.value)}
                  className={cn(
                    "inline-flex h-[27px] cursor-pointer items-center justify-center gap-1.5 rounded-[7px] text-xs font-medium transition-colors duration-[var(--rc-motion-micro)] motion-reduce:transition-none",
                    selected
                      ? "bg-[var(--surface-l2)] font-semibold text-foreground shadow-[var(--rc-elev-l2)]"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {selected && (
                    <span
                      aria-hidden="true"
                      className="size-[5px] shrink-0 rounded-full bg-[var(--brand-dot)]"
                    />
                  )}
                  <span>{item.label}</span>
                </button>
              )
            })}
          </div>
        )}

        {tab === "direct" && (
          <>
            <div className="relative">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                ref={searchRef}
                value={modelQuery}
                onChange={(e) => setModelQuery(e.target.value)}
                placeholder={t("搜索模型或模型源…")}
                aria-label={t("搜索模型或模型源…")}
                data-i18n-ignore="true"
                className="h-8 rounded-[9px] bg-[var(--surface-well)] pl-8 text-xs"
              />
            </div>

            {filteredModelGroups.length === 0 ? (
              <div className="rounded-[10px] bg-[var(--surface-well)] px-3 py-4 text-center text-xs text-muted-foreground">
                {t("无匹配模型")}
              </div>
            ) : (
              <div className="flex max-h-[220px] flex-col gap-1.5 overflow-y-auto" role="listbox">
                {filteredModelGroups.map(({ provider, models }) => (
                  <div
                    key={provider.providerConfigId || provider.provider}
                    className="flex flex-col gap-0.5"
                  >
                    <div className="flex items-center justify-between px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                      <span className="truncate">{provider.label}</span>
                      <span className="tabular-nums opacity-75">{models.length}</span>
                    </div>
                    {models.map((m) => {
                      const isSelected =
                        m.id === activeModelId &&
                        (!modelSelection.providerConfigId ||
                          !provider.providerConfigId ||
                          modelSelection.providerConfigId === provider.providerConfigId)
                      return (
                        <button
                          key={`${provider.providerConfigId || provider.provider}:${m.id}`}
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          onClick={() => handleChooseModel(provider, m.id)}
                          className={cn(
                            "flex w-full cursor-pointer items-center gap-2 rounded-[9px] px-2.5 py-2 text-left text-xs transition-colors duration-[var(--rc-motion-micro)] motion-reduce:transition-none",
                            isSelected
                              ? "bg-foreground/[0.07] font-semibold text-foreground dark:bg-white/[0.09]"
                              : "text-foreground hover:bg-foreground/[0.045]"
                          )}
                        >
                          <ModelBrandIcon
                            modelId={m.label || m.id}
                            provider={provider.provider || provider.providerType}
                            providerLabel={provider.label}
                            size={14}
                          />
                          <span data-i18n-ignore="true" className="min-w-0 flex-1 truncate">
                            {m.label || m.id}
                          </span>
                          {isSelected && <CheckIcon className="size-3.5 shrink-0 text-primary" />}
                        </button>
                      )
                    })}
                  </div>
                ))}
              </div>
            )}

            {hasRuntimeControls && (
              <div className="flex shrink-0 flex-col gap-2">
                <Separator />
                <div className="flex flex-col gap-2.5 px-1 pb-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-muted-foreground">
                      {effortOptions.length > 0 ? t("推理强度") : t("响应速度")}
                    </span>
                    <div className="flex items-center gap-1.5">
                      {effortOptions.length > 0 && activeEffortOption && (
                        <Badge variant="default" className="h-5 px-2 text-xs font-semibold tabular-nums">
                          {activeEffortOption.label}
                        </Badge>
                      )}
                      {fastSupported && (
                        <Label
                          title={t("快速响应模式（用量略高）")}
                          className="cursor-pointer gap-1.5 text-xs font-medium text-muted-foreground"
                        >
                          <ZapIcon
                            className={cn(
                              "size-3.5 transition-colors",
                              fastEnabled ? "fill-current text-warning-foreground" : "text-muted-foreground"
                            )}
                          />
                          <span className={cn(fastEnabled && "text-foreground")}>Fast</span>
                          <Switch
                            size="sm"
                            checked={fastEnabled}
                            disabled={disabled}
                            onCheckedChange={handleToggleFast}
                          />
                        </Label>
                      )}
                    </div>
                  </div>

                  <ReasoningEffortSlider
                    effortOptions={effortOptions}
                    currentEffortIdx={resolvedEffortIdx}
                    currentEffortValue={currentEffortValue}
                    fastEnabled={fastEnabled}
                    disabled={disabled}
                    ariaLabel={t("推理强度")}
                    onCommitIndex={commitEffortAt}
                    onPreviewIndex={setPreviewEffortIdx}
                    onToggleFast={fastSupported ? handleToggleFast : undefined}
                  />
                </div>
              </div>
            )}
          </>
        )}

        {allowTargetModes && tab === "taskbot" && (
          <>
            <div className="relative">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                ref={searchRef}
                value={botQuery}
                onChange={(e) => onBotQueryChange(e.target.value)}
                placeholder={t("搜索智能体名称、职责或模型…")}
                aria-label={t("搜索智能体")}
                data-i18n-ignore="true"
                className="h-8 rounded-[9px] bg-[var(--surface-well)] pl-8 text-xs"
              />
            </div>

            {loadingBots ? (
              <LoadingRows />
            ) : botsError ? (
              <ErrorRow message={botsError} onRetry={onRefreshBots} />
            ) : bots.length === 0 ? (
              <div className="flex flex-col gap-2 rounded-[10px] bg-[var(--surface-well)] p-3 text-xs text-muted-foreground">
                <span>
                  {botQuery.trim()
                    ? t("未找到匹配的智能体")
                    : t("还没有可用智能体，可立即创建或前往人才市场挑选。")}
                </span>
                {!botQuery.trim() && (onOpenTaskBots || onOpenTemplates) && (
                  <div className="flex flex-wrap gap-1.5">
                    {onOpenTaskBots && (
                      <Button
                        type="button"
                        size="xs"
                        variant="secondary"
                        onClick={() => {
                          setOpen(false)
                          onOpenTaskBots()
                        }}
                      >
                        {t("创建智能体")}
                      </Button>
                    )}
                    {onOpenTemplates && (
                      <Button
                        type="button"
                        size="xs"
                        variant="secondary"
                        onClick={() => {
                          setOpen(false)
                          onOpenTemplates()
                        }}
                      >
                        {t("逛人才市场")}
                      </Button>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div className="flex max-h-[240px] flex-col gap-0.5 overflow-y-auto" role="listbox">
                {bots.map((bot) => {
                  const isSelected = selectedBot?.id === bot.id && mode === "taskbot"
                  const busy = isTaskBotBusy(bot)
                  const model = getTaskBotDisplayModel(bot)
                  return (
                    <button
                      key={bot.id}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onClick={() => handleChooseBot(bot.id)}
                      className={cn(
                        "flex w-full cursor-pointer items-center gap-2.5 rounded-[9px] px-2.5 py-2 text-left transition-colors duration-[var(--rc-motion-micro)] motion-reduce:transition-none",
                        isSelected
                          ? "bg-foreground/[0.07] dark:bg-white/[0.09]"
                          : "hover:bg-foreground/[0.045]"
                      )}
                    >
                      <span className="relative shrink-0">
                        <BotAvatar
                          avatar={bot.avatar}
                          seed={bot.id}
                          size="sm"
                          preferStatic
                          className="size-[26px] rounded-[var(--radius-md)]"
                        />
                        {busy && (
                          <span
                            aria-hidden="true"
                            className="absolute -right-0.5 -bottom-0.5 size-2 rounded-full bg-info ring-2 ring-[var(--surface-l4)]"
                          />
                        )}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div data-i18n-ignore="true" className="truncate text-[12.5px] font-medium text-foreground">
                          {bot.name}
                        </div>
                        <div className="flex min-w-0 items-center gap-1 text-[11px] text-muted-foreground">
                          {bot.description && (
                            <span data-i18n-ignore="true" className="truncate">
                              {bot.description}
                            </span>
                          )}
                          {bot.description && model && <span aria-hidden="true">·</span>}
                          {model && (
                            <span data-i18n-ignore="true" className="shrink-0 font-mono">
                              {model}
                            </span>
                          )}
                        </div>
                      </div>
                      {isSelected && <CheckIcon className="size-3.5 shrink-0 text-primary" />}
                    </button>
                  )
                })}
              </div>
            )}
          </>
        )}

        {allowTargetModes && tab === "botgroup" && (
          <>
            <div className="relative">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                ref={searchRef}
                value={groupQuery}
                onChange={(e) => onGroupQueryChange(e.target.value)}
                placeholder={t("搜索群名、简介或成员…")}
                aria-label={t("搜索协作群")}
                data-i18n-ignore="true"
                className="h-8 rounded-[9px] bg-[var(--surface-well)] pl-8 text-xs"
              />
            </div>

            {loadingGroups ? (
              <LoadingRows />
            ) : groupsError ? (
              <ErrorRow message={groupsError} onRetry={onRefreshGroups} />
            ) : groups.length === 0 ? (
              <div className="flex flex-col gap-2 rounded-[10px] bg-[var(--surface-well)] p-3 text-xs text-muted-foreground">
                <span>
                  {groupQuery.trim()
                    ? t("未找到匹配的协作群")
                    : t("还没有可用协作群，可先组建团队再发布协作需求。")}
                </span>
                {!groupQuery.trim() && onOpenBotGroups && (
                  <div className="flex flex-wrap gap-1.5">
                    <Button
                      type="button"
                      size="xs"
                      variant="secondary"
                      onClick={() => {
                        setOpen(false)
                        onOpenBotGroups()
                      }}
                    >
                      {t("组建协作群")}
                    </Button>
                  </div>
                )}
              </div>
            ) : (
              <div className="flex max-h-[240px] flex-col gap-0.5 overflow-y-auto" role="listbox">
                {groups.map((group) => {
                  const isSelected = selectedGroup?.id === group.id && mode === "botgroup"
                  const busyCount = getBotGroupBusyCount(group)
                  const busy = isBotGroupBusy(group)
                  const pendingAsk = hasBotGroupPendingAsk(group)
                  const memberCount = group.members?.length ?? 0
                  return (
                    <button
                      key={group.id}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onClick={() => handleChooseGroup(group.id)}
                      className={cn(
                        "flex w-full cursor-pointer items-center gap-2.5 rounded-[9px] px-2.5 py-2 text-left transition-colors duration-[var(--rc-motion-micro)] motion-reduce:transition-none",
                        isSelected
                          ? "bg-foreground/[0.07] dark:bg-white/[0.09]"
                          : "hover:bg-foreground/[0.045]"
                      )}
                    >
                      <BotGroupAvatarStack
                        size="sm"
                        members={group.members}
                        busy={busy}
                        frameless
                        dotRingClassName="ring-[var(--surface-l4)]"
                        className="size-[26px]"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span data-i18n-ignore="true" className="truncate text-[12.5px] font-medium text-foreground">
                            {group.name}
                          </span>
                          <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
                            {t(`${memberCount} 人`)}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 text-[11px]">
                          {busy ? (
                            <span className="inline-flex items-center gap-1 text-warning-foreground tabular-nums">
                              <span aria-hidden="true" className="size-1.5 rounded-full bg-warning-foreground" />
                              {busyCount > 0 ? t(`${busyCount} 人执勤中`) : t("执勤中")}
                            </span>
                          ) : pendingAsk ? (
                            <span className="inline-flex items-center gap-1 text-warning-foreground">
                              <span aria-hidden="true" className="size-1.5 rounded-full bg-warning-foreground" />
                              {t("待拍板")}
                            </span>
                          ) : (
                            <span className="text-muted-foreground">{t("空闲")}</span>
                          )}
                        </div>
                      </div>
                      {isSelected && <CheckIcon className="size-3.5 shrink-0 text-primary" />}
                    </button>
                  )
                })}
              </div>
            )}
          </>
        )}
      </PopoverContent>
    </Popover>
  )
}
