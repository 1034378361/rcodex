import * as React from "react"
import {
  BotIcon,
  CheckIcon,
  ChevronDownIcon,
  RefreshCwIcon,
  SearchIcon,
  UsersIcon,
} from "lucide-react"
import { BotAvatar } from "@/components/bot-avatar"
import { BotGroupAvatarStack } from "@/components/botgroup-avatar-stack"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import type { BotGroup, TaskBot } from "@/lib/gateway-api"
import { useI18n } from "@/lib/i18n"
import {
  getBotGroupBusyCount,
  getTaskBotDisplayModel,
  hasBotGroupPendingAsk,
  isBotGroupBusy,
  isTaskBotBusy,
} from "@/lib/unified-launcher"
import { cn } from "@/lib/utils"

interface SharedPickerProps {
  disabled?: boolean
  loading?: boolean
  error?: string | null
  onRetry?: () => void
  onSelectDone?: () => void
}

function PickerLoadingSkeleton() {
  return (
    <div className="flex flex-col gap-1 py-0.5" aria-busy="true">
      {[0, 1, 2].map((i) => (
        <div
          key={i}
          className="h-11 rounded-[calc(var(--radius-xl)-4px)] bg-[var(--surface-well)] animate-pulse motion-reduce:animate-none"
        />
      ))}
    </div>
  )
}

function PickerErrorState({
  message,
  onRetry,
}: {
  message: string
  onRetry?: () => void
}) {
  const { t } = useI18n()
  return (
    <div className="flex items-center justify-between gap-2 rounded-[calc(var(--radius-xl)-4px)] bg-[var(--surface-well)] px-3 py-2.5 text-xs text-muted-foreground">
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

export function LauncherTaskBotPicker({
  items,
  selectedBot,
  onSelect,
  query,
  onQueryChange,
  disabled,
  loading,
  error,
  onRetry,
  onSelectDone,
}: SharedPickerProps & {
  items: readonly TaskBot[]
  selectedBot: TaskBot | null
  onSelect: (botId: string) => void
  query: string
  onQueryChange: (next: string) => void
}) {
  const { t } = useI18n()
  const [open, setOpen] = React.useState(false)
  const [activeIdx, setActiveIdx] = React.useState(0)
  const searchRef = React.useRef<HTMLInputElement | null>(null)
  const quickItems = React.useMemo(
    () => items.filter((item) => item.id !== selectedBot?.id).slice(0, 2),
    [items, selectedBot?.id]
  )

  React.useEffect(() => {
    setActiveIdx(0)
  }, [query, open])

  React.useEffect(() => {
    if (!open) return
    const id = window.requestAnimationFrame(() => searchRef.current?.focus())
    return () => window.cancelAnimationFrame(id)
  }, [open])

  const choose = (botId: string) => {
    onSelect(botId)
    setOpen(false)
    onQueryChange("")
    onSelectDone?.()
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault()
      setActiveIdx((i) => (items.length === 0 ? 0 : (i + 1) % items.length))
    } else if (e.key === "ArrowUp") {
      e.preventDefault()
      setActiveIdx((i) => (items.length === 0 ? 0 : (i - 1 + items.length) % items.length))
    } else if (e.key === "Enter" && items[activeIdx]) {
      e.preventDefault()
      choose(items[activeIdx]!.id)
    }
  }

  const selectedModel = selectedBot ? getTaskBotDisplayModel(selectedBot) : ""

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          render={
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={disabled}
              aria-label={t("选择智能体")}
              className="h-9 max-w-full gap-2 rounded-[var(--radius-xl)] px-3"
            />
          }
        >
          {selectedBot ? (
            <>
              <BotAvatar
                avatar={selectedBot.avatar}
                seed={selectedBot.id}
                size="xs"
                preferStatic
                className="size-5 rounded-[6px]"
              />
              <span
                data-i18n-ignore="true"
                className="max-w-[180px] truncate text-[13px] font-semibold text-foreground"
              >
                {selectedBot.name}
              </span>
              {selectedModel && (
                <span
                  data-i18n-ignore="true"
                  className="hidden max-w-[120px] truncate font-mono text-xs font-normal text-muted-foreground sm:inline"
                >
                  {selectedModel}
                </span>
              )}
            </>
          ) : (
            <>
              <BotIcon className="size-4 shrink-0 text-muted-foreground" />
              <span className="text-[13px] font-medium text-muted-foreground">
                {t("选择智能体")}
              </span>
            </>
          )}
          <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
        </PopoverTrigger>
        <PopoverContent
          align="start"
          className="w-[min(23rem,calc(100vw-2rem))] rounded-[var(--radius-xl)] bg-[var(--surface-l4)] p-2 shadow-[var(--rc-elev-l4)] origin-(--transform-origin)"
        >
          <div className="relative mb-1.5">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              ref={searchRef}
              value={query}
              onChange={(e) => onQueryChange(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={t("搜索智能体名称、职责或模型…")}
              aria-label={t("搜索智能体")}
              data-i18n-ignore="true"
              className="h-8 rounded-[calc(var(--radius-xl)-4px)] pl-8 text-xs"
            />
          </div>
          {loading ? (
            <PickerLoadingSkeleton />
          ) : error ? (
            <PickerErrorState message={error} onRetry={onRetry} />
          ) : items.length === 0 ? (
            <div className="px-2.5 py-5 text-center text-xs text-muted-foreground">
              {t("未找到匹配的智能体")}
            </div>
          ) : (
            <div className="flex max-h-72 flex-col gap-0.5 overflow-y-auto" role="listbox">
              {items.map((bot, idx) => {
                const isSelected = selectedBot?.id === bot.id
                const isActive = idx === activeIdx
                const busy = isTaskBotBusy(bot)
                const model = getTaskBotDisplayModel(bot)
                return (
                  <button
                    key={bot.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onMouseEnter={() => setActiveIdx(idx)}
                    onClick={() => choose(bot.id)}
                    className={cn(
                      "flex w-full cursor-pointer items-center gap-2.5 rounded-[calc(var(--radius-xl)-4px)] px-2.5 py-2 text-left transition-colors duration-[var(--rc-motion-micro)] motion-reduce:transition-none",
                      isActive ? "bg-foreground/[0.05] dark:bg-white/[0.07]" : "hover:bg-foreground/[0.04]"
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
                      <div className="flex items-center gap-1.5">
                        <span
                          data-i18n-ignore="true"
                          className="truncate text-[13px] font-medium text-foreground"
                        >
                          {bot.name}
                        </span>
                      </div>
                      <div className="flex min-w-0 items-center gap-1 text-[11.5px] text-muted-foreground">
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
                    {isSelected && <CheckIcon className="size-3.5 shrink-0 text-foreground" />}
                  </button>
                )
              })}
            </div>
          )}
        </PopoverContent>
      </Popover>

      {!query && items.length > 1 && quickItems.length > 0 && (
        <div className="hidden flex-wrap items-center gap-1.5 sm:flex">
          {quickItems.map((bot) => {
            const busy = isTaskBotBusy(bot)
            return (
              <button
                key={bot.id}
                type="button"
                disabled={disabled}
                onClick={() => choose(bot.id)}
                className="inline-flex h-8 max-w-full cursor-pointer items-center gap-1.5 rounded-full bg-[var(--surface-l2)] px-2.5 text-xs font-medium text-muted-foreground shadow-[var(--rc-elev-l2)] transition-[color,box-shadow,transform] duration-[var(--rc-motion-micro)] ease-[var(--rc-ease-out)] hover:text-foreground hover:shadow-[var(--rc-elev-l2-hover)] active:scale-[0.975] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 motion-reduce:transition-none"
              >
                <span className="relative shrink-0">
                  <BotAvatar
                    avatar={bot.avatar}
                    seed={bot.id}
                    size="xs"
                    preferStatic
                    className="size-[18px] rounded-[5px]"
                  />
                  {busy && (
                    <span
                      aria-hidden="true"
                      className="absolute -right-0.5 -bottom-0.5 size-1.5 rounded-full bg-info"
                    />
                  )}
                </span>
                <span data-i18n-ignore="true" className="max-w-[150px] truncate">
                  {bot.name}
                </span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

export function LauncherBotGroupPicker({
  items,
  selectedGroup,
  onSelect,
  query,
  onQueryChange,
  disabled,
  loading,
  error,
  onRetry,
  onSelectDone,
}: SharedPickerProps & {
  items: readonly BotGroup[]
  selectedGroup: BotGroup | null
  onSelect: (groupId: string) => void
  query: string
  onQueryChange: (next: string) => void
}) {
  const { t } = useI18n()
  const [open, setOpen] = React.useState(false)
  const [activeIdx, setActiveIdx] = React.useState(0)
  const searchRef = React.useRef<HTMLInputElement | null>(null)
  const quickItems = React.useMemo(
    () => items.filter((item) => item.id !== selectedGroup?.id).slice(0, 2),
    [items, selectedGroup?.id]
  )

  React.useEffect(() => {
    setActiveIdx(0)
  }, [query, open])

  React.useEffect(() => {
    if (!open) return
    const id = window.requestAnimationFrame(() => searchRef.current?.focus())
    return () => window.cancelAnimationFrame(id)
  }, [open])

  const choose = (groupId: string) => {
    onSelect(groupId)
    setOpen(false)
    onQueryChange("")
    onSelectDone?.()
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault()
      setActiveIdx((i) => (items.length === 0 ? 0 : (i + 1) % items.length))
    } else if (e.key === "ArrowUp") {
      e.preventDefault()
      setActiveIdx((i) => (items.length === 0 ? 0 : (i - 1 + items.length) % items.length))
    } else if (e.key === "Enter" && items[activeIdx]) {
      e.preventDefault()
      choose(items[activeIdx]!.id)
    }
  }

  const selectedBusy = selectedGroup ? isBotGroupBusy(selectedGroup) : false
  const selectedMemberCount = selectedGroup?.members?.length ?? 0

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          render={
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={disabled}
              aria-label={t("选择协作群")}
              className="h-9 max-w-full gap-2 rounded-[var(--radius-xl)] px-3"
            />
          }
        >
          {selectedGroup ? (
            <>
              <BotGroupAvatarStack
                size="xs"
                members={selectedGroup.members}
                frameless
              />
              <span
                data-i18n-ignore="true"
                className="max-w-[180px] truncate text-[13px] font-semibold text-foreground"
              >
                {selectedGroup.name}
              </span>
              <span className="shrink-0 text-xs font-normal text-muted-foreground tabular-nums">
                · {t(`${selectedMemberCount} 人`)}
              </span>
              {selectedBusy && (
                <span
                  aria-hidden="true"
                  className="size-1.5 shrink-0 rounded-full bg-warning-foreground"
                />
              )}
            </>
          ) : (
            <>
              <UsersIcon className="size-4 shrink-0 text-muted-foreground" />
              <span className="text-[13px] font-medium text-muted-foreground">
                {t("选择协作群")}
              </span>
            </>
          )}
          <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
        </PopoverTrigger>
        <PopoverContent
          align="start"
          className="w-[min(23rem,calc(100vw-2rem))] rounded-[var(--radius-xl)] bg-[var(--surface-l4)] p-2 shadow-[var(--rc-elev-l4)] origin-(--transform-origin)"
        >
          <div className="relative mb-1.5">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              ref={searchRef}
              value={query}
              onChange={(e) => onQueryChange(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={t("搜索群名、简介或成员…")}
              aria-label={t("搜索协作群")}
              data-i18n-ignore="true"
              className="h-8 rounded-[calc(var(--radius-xl)-4px)] pl-8 text-xs"
            />
          </div>
          {loading ? (
            <PickerLoadingSkeleton />
          ) : error ? (
            <PickerErrorState message={error} onRetry={onRetry} />
          ) : items.length === 0 ? (
            <div className="px-2.5 py-5 text-center text-xs text-muted-foreground">
              {t("未找到匹配的协作群")}
            </div>
          ) : (
            <div className="flex max-h-72 flex-col gap-0.5 overflow-y-auto" role="listbox">
              {items.map((group, idx) => {
                const isSelected = selectedGroup?.id === group.id
                const isActive = idx === activeIdx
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
                    onMouseEnter={() => setActiveIdx(idx)}
                    onClick={() => choose(group.id)}
                    className={cn(
                      "flex w-full cursor-pointer items-center gap-2.5 rounded-[calc(var(--radius-xl)-4px)] px-2.5 py-2 text-left transition-colors duration-[var(--rc-motion-micro)] motion-reduce:transition-none",
                      isActive ? "bg-foreground/[0.05] dark:bg-white/[0.07]" : "hover:bg-foreground/[0.04]"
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
                        <span
                          data-i18n-ignore="true"
                          className="truncate text-[13px] font-medium text-foreground"
                        >
                          {group.name}
                        </span>
                        <span className="shrink-0 text-[11.5px] text-muted-foreground tabular-nums">
                          {t(`${memberCount} 人`)}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 text-[11.5px]">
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
                    {isSelected && <CheckIcon className="size-3.5 shrink-0 text-foreground" />}
                  </button>
                )
              })}
            </div>
          )}
        </PopoverContent>
      </Popover>

      {!query && items.length > 1 && quickItems.length > 0 && (
        <div className="hidden flex-wrap items-center gap-1.5 sm:flex">
          {quickItems.map((group) => {
            const busy = isBotGroupBusy(group)
            return (
              <button
                key={group.id}
                type="button"
                disabled={disabled}
                onClick={() => choose(group.id)}
                className="inline-flex h-8 max-w-full cursor-pointer items-center gap-1.5 rounded-full bg-[var(--surface-l2)] px-2.5 text-xs font-medium text-muted-foreground shadow-[var(--rc-elev-l2)] transition-[color,box-shadow,transform] duration-[var(--rc-motion-micro)] ease-[var(--rc-ease-out)] hover:text-foreground hover:shadow-[var(--rc-elev-l2-hover)] active:scale-[0.975] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 motion-reduce:transition-none"
              >
                <span className="relative shrink-0">
                  <BotGroupAvatarStack
                    size="xs"
                    members={group.members}
                    frameless
                    className="size-[18px]"
                  />
                  {busy && (
                    <span
                      aria-hidden="true"
                      className="absolute -right-0.5 -bottom-0.5 size-1.5 rounded-full bg-warning-foreground"
                    />
                  )}
                </span>
                <span data-i18n-ignore="true" className="max-w-[150px] truncate">
                  {group.name}
                </span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
