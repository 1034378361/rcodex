import * as React from "react"
import {
  ActivityIcon,
  ArchiveIcon,
  ArrowUpRightIcon,
  BrainCircuitIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  DatabaseIcon,
  HardDriveIcon,
  InfoIcon,
  LayoutGridIcon,
  Link2Icon,
  NetworkIcon,
  PaletteIcon,
  SearchIcon,
  ServerIcon,
  ShieldCheckIcon,
  SlidersHorizontalIcon,
  SparklesIcon,
  Volume2Icon,
  XIcon,
} from "lucide-react"
import { AccountUserAvatar } from "@/components/account-user-avatar"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { useAccountProfile } from "@/lib/account-profile-state"
import { cn } from "@/lib/utils"
import {
  getSettingsNavItemsForShell,
  isSystemGroupSection,
  searchSettingsItems,
  SETTINGS_SEARCH_SUGGESTIONS,
  type SettingsSearchItem,
  type SettingsSectionId,
  type SettingsShellVariant,
} from "@/components/settings/settings-registry"

const SECTION_ICONS: Record<
  SettingsSectionId,
  React.ComponentType<{ className?: string }>
> = {
  general: SlidersHorizontalIcon,
  appearance: PaletteIcon,
  voice: Volume2Icon,
  runtime: SlidersHorizontalIcon,
  security: ShieldCheckIcon,
  components: DatabaseIcon,
  models: SparklesIcon,
  skills: LayoutGridIcon,
  memory: BrainCircuitIcon,
  backup: ArchiveIcon,
  connection: Link2Icon,
  proxy: NetworkIcon,
  nodes: ServerIcon,
  status: ActivityIcon,
  storage: HardDriveIcon,
  about: InfoIcon,
  account: InfoIcon,
}

export interface SettingsShellLayoutProps {
  variant: SettingsShellVariant
  activeSection: SettingsSectionId
  onSelectSection: (section: SettingsSectionId, meta?: { fromDeepLink?: boolean }) => void
  onSearchSelect: (item: SettingsSearchItem) => void
  hasGatewayUpdate?: boolean
  /** 移动端目录页右端现状摘要（如 办公模式 / 暖炭深色） */
  sectionSummaries?: Partial<Record<SettingsSectionId, string>>
  /** 研发态在主壳内顶部可展示 SidebarTrigger；办公态自带顶部栏不需要 */
  showMobileSidebarTrigger?: boolean
  /** 若通过深链或外部请求进入，移动端直接落入详情页 */
  initialMobileDetailOpen?: boolean
  /** 右侧顶部附加操作（如数据页局部刷新按钮） */
  headerActions?: React.ReactNode
  /** 脉冲高亮锚点信号：变化时滚动至 data-settings-anchor 并触发 1.6s 高亮 */
  highlightTarget?: { anchorId: string; nonce: number } | null
  children: React.ReactNode
}

/**
 * 研发态与办公态统一设置中心壳体：
 * - ≥768px：左侧 232px 固定导轨（粘性搜索 + 三段心智分组 + 底部固定关于与账号名片）+ 右侧 780px 专注区
 * - <768px：Master-Detail 二级主从钻取（目录页全宽 + 详情页粘性返回条），所有热区 ≥44px
 */
export function SettingsShellLayout({
  variant,
  activeSection,
  onSelectSection,
  onSearchSelect,
  hasGatewayUpdate = false,
  sectionSummaries,
  showMobileSidebarTrigger = false,
  initialMobileDetailOpen = false,
  headerActions,
  highlightTarget,
  children,
}: SettingsShellLayoutProps) {
  const isOffice = variant === "office"
  const { profile, displayName } = useAccountProfile()

  const [query, setQuery] = React.useState("")
  const [searchOpen, setSearchOpen] = React.useState(false)
  const [highlightedIdx, setHighlightedIdx] = React.useState(0)
  const [systemExpanded, setSystemExpanded] = React.useState(() =>
    !isOffice || isSystemGroupSection(activeSection)
  )
  const [mobileDetailOpen, setMobileDetailOpen] = React.useState(initialMobileDetailOpen)

  const desktopSearchRef = React.useRef<HTMLInputElement>(null)
  const mobileSearchRef = React.useRef<HTMLInputElement>(null)
  const contentScrollRef = React.useRef<HTMLDivElement>(null)
  const searchBoxRef = React.useRef<HTMLDivElement>(null)
  const mobileSearchBoxRef = React.useRef<HTMLDivElement>(null)

  const navItems = React.useMemo(() => getSettingsNavItemsForShell(variant), [variant])
  const prefItems = React.useMemo(
    () => navItems.filter((item) => item.group === "preferences"),
    [navItems]
  )
  const capItems = React.useMemo(
    () => navItems.filter((item) => item.group === "capabilities"),
    [navItems]
  )
  const sysItems = React.useMemo(
    () => navItems.filter((item) => item.group === "system"),
    [navItems]
  )

  const activeNavMeta = React.useMemo(
    () => navItems.find((item) => item.id === activeSection),
    [activeSection, navItems]
  )

  const searchResults = React.useMemo(
    () => searchSettingsItems(query, variant),
    [query, variant]
  )

  // 若外部切换到折叠组内项，自动展开办公态「系统与连接」
  React.useEffect(() => {
    if (isOffice && isSystemGroupSection(activeSection)) {
      setSystemExpanded(true)
    }
  }, [activeSection, isOffice])

  React.useEffect(() => {
    if (initialMobileDetailOpen) {
      setMobileDetailOpen(true)
    }
  }, [initialMobileDetailOpen])

  // `/` 快捷键聚焦设置搜索框（仅非输入态）
  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return
      const target = e.target as HTMLElement | null
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return
      }
      const desktopEl = desktopSearchRef.current
      if (desktopEl && desktopEl.offsetParent !== null) {
        e.preventDefault()
        desktopEl.focus()
        setSearchOpen(true)
        return
      }
      const mobileEl = mobileSearchRef.current
      if (mobileEl && mobileEl.offsetParent !== null) {
        e.preventDefault()
        mobileEl.focus()
        setSearchOpen(true)
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [])

  // 点击搜索浮层外部关闭结果框
  React.useEffect(() => {
    if (!searchOpen) return
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node
      if (
        searchBoxRef.current?.contains(target) ||
        mobileSearchBoxRef.current?.contains(target)
      ) {
        return
      }
      setSearchOpen(false)
    }
    document.addEventListener("mousedown", onPointerDown)
    return () => document.removeEventListener("mousedown", onPointerDown)
  }, [searchOpen])

  // 定位并触发 1.6s 柔和脉冲高亮
  React.useEffect(() => {
    if (!highlightTarget?.anchorId) return
    const anchorId = highlightTarget.anchorId
    let timer: number | null = null
    const raf = requestAnimationFrame(() => {
      const container = contentScrollRef.current ?? document
      const el = container.querySelector<HTMLElement>(
        `[data-settings-anchor="${anchorId}"]`
      )
      if (!el) return
      el.scrollIntoView({ behavior: "smooth", block: "center" })
      el.classList.remove("rc-settings-highlight")
      // 强制 reflow 以支持重复命中同一锚点时重新播放动画
      void el.offsetWidth
      el.classList.add("rc-settings-highlight")
      timer = window.setTimeout(() => {
        el.classList.remove("rc-settings-highlight")
      }, 1700)
    })
    return () => {
      cancelAnimationFrame(raf)
      if (timer !== null) window.clearTimeout(timer)
    }
  }, [highlightTarget])

  React.useEffect(() => {
    setHighlightedIdx(0)
  }, [query])

  const handlePickSearchItem = (item: SettingsSearchItem) => {
    setSearchOpen(false)
    setQuery("")
    if (item.expandSystemGroup && isOffice) {
      setSystemExpanded(true)
    }
    if (!item.externalView) {
      setMobileDetailOpen(true)
    }
    onSearchSelect(item)
  }

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      e.preventDefault()
      setQuery("")
      setSearchOpen(false)
      e.currentTarget.blur()
      return
    }
    if (!query.trim()) return
    if (e.key === "ArrowDown") {
      if (searchResults.length === 0) return
      e.preventDefault()
      setHighlightedIdx((prev) => (prev + 1) % searchResults.length)
      return
    }
    if (e.key === "ArrowUp") {
      if (searchResults.length === 0) return
      e.preventDefault()
      setHighlightedIdx((prev) =>
        prev <= 0 ? searchResults.length - 1 : prev - 1
      )
      return
    }
    if (e.key === "Enter") {
      const target = searchResults[highlightedIdx] ?? searchResults[0]
      if (target) {
        e.preventDefault()
        handlePickSearchItem(target)
      }
    }
  }

  const handleNavClick = (section: SettingsSectionId) => {
    onSelectSection(section)
    setMobileDetailOpen(true)
  }

  const renderSearchResults = () => {
    if (!searchOpen || !query.trim()) return null
    return (
      <div
        role="listbox"
        aria-label="设置搜索结果"
        className={cn(
          "absolute top-full right-0 left-0 z-40 mt-1.5 max-h-[360px] overflow-y-auto rounded-xl p-1.5 shadow-xl ring-1",
          isOffice
            ? "bg-[var(--office-card)] text-[var(--office-fg)] ring-[var(--office-hairline-strong)]"
            : "bg-card text-foreground ring-border/70"
        )}
      >
        {searchResults.length === 0 ? (
          <div className="flex flex-col items-center gap-3 px-3 py-5 text-center">
            <p
              className={cn(
                "text-xs",
                isOffice ? "text-[var(--office-fg-secondary)]" : "text-muted-foreground"
              )}
            >
              未找到「{query.trim()}」相关设置
            </p>
            <div className="flex flex-wrap items-center justify-center gap-1.5">
              {SETTINGS_SEARCH_SUGGESTIONS.map((word) => (
                <button
                  key={word}
                  type="button"
                  onClick={() => {
                    setQuery(word)
                    setSearchOpen(true)
                  }}
                  className={cn(
                    "rounded-full px-3 py-1.5 text-xs font-medium transition-colors max-sm:min-h-[44px]",
                    isOffice
                      ? "bg-[var(--office-muted)] text-[var(--office-fg)] hover:bg-[var(--office-hover)]"
                      : "bg-muted text-foreground hover:bg-accent"
                  )}
                >
                  {word}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => {
                setQuery("")
                setSearchOpen(false)
              }}
              className={cn(
                "text-xs font-medium underline underline-offset-2",
                isOffice
                  ? "text-[var(--office-fg-secondary)] hover:text-[var(--office-fg)]"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              清空搜索
            </button>
          </div>
        ) : (
          <div className="flex flex-col gap-0.5">
            {searchResults.map((item, idx) => {
              const active = idx === highlightedIdx
              return (
                <button
                  key={item.id}
                  type="button"
                  role="option"
                  aria-selected={active}
                  onMouseEnter={() => setHighlightedIdx(idx)}
                  onClick={() => handlePickSearchItem(item)}
                  className={cn(
                    "flex min-h-[42px] w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition-colors max-sm:min-h-[44px]",
                    active
                      ? isOffice
                        ? "bg-[var(--office-muted)] text-[var(--office-fg)]"
                        : "bg-accent text-foreground"
                      : isOffice
                        ? "text-[var(--office-fg)] hover:bg-[var(--office-muted)]"
                        : "text-foreground hover:bg-accent/70"
                  )}
                >
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-[13px] font-medium">{item.title}</span>
                    <span
                      className={cn(
                        "truncate text-[11px]",
                        isOffice
                          ? "text-[var(--office-fg-muted)]"
                          : "text-muted-foreground"
                      )}
                    >
                      {item.pathLabel}
                    </span>
                  </span>
                  {item.externalView && (
                    <span
                      className={cn(
                        "inline-flex shrink-0 items-center gap-0.5 text-[11px] font-medium",
                        isOffice
                          ? "text-[var(--office-fg-secondary)]"
                          : "text-muted-foreground"
                      )}
                    >
                      <span>前往主页面</span>
                      <ArrowUpRightIcon className="size-3.5" />
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        )}
      </div>
    )
  }

  const renderDesktopNavButton = (id: SettingsSectionId, label: string) => {
    const Icon = SECTION_ICONS[id]
    const active = activeSection === id
    return (
      <button
        key={id}
        type="button"
        aria-current={active ? "page" : undefined}
        onClick={() => handleNavClick(id)}
        className={cn(
          "flex h-9 w-full items-center gap-2.5 rounded-[9px] px-2.5 text-left text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          active
            ? isOffice
              ? "bg-[var(--office-card)] font-semibold text-[var(--office-fg)] shadow-2xs"
              : "bg-card font-semibold text-foreground shadow-2xs dark:bg-secondary"
            : isOffice
              ? "text-[var(--office-fg-secondary)] hover:bg-[var(--office-hover)]/65 hover:text-[var(--office-fg)]"
              : "text-muted-foreground hover:bg-accent/70 hover:text-foreground"
        )}
      >
        <Icon
          className={cn(
            "size-4 shrink-0",
            active
              ? isOffice
                ? "text-[var(--office-fg)]"
                : "text-foreground"
              : isOffice
                ? "text-[var(--office-fg-muted)]"
                : "text-muted-foreground"
          )}
        />
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {id === "about" && hasGatewayUpdate && (
          <span
            aria-label="发现新版本"
            title="发现新版本"
            className="size-1.5 shrink-0 rounded-full bg-[var(--warning-foreground)]"
          />
        )}
      </button>
    )
  }

  const renderMobileNavRow = (id: SettingsSectionId, label: string) => {
    const Icon = SECTION_ICONS[id]
    const summary = sectionSummaries?.[id]
    return (
      <button
        key={id}
        type="button"
        onClick={() => handleNavClick(id)}
        className={cn(
          "flex min-h-[48px] w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors",
          isOffice
            ? "text-[var(--office-fg)] hover:bg-[var(--office-muted)]"
            : "text-foreground hover:bg-accent/60"
        )}
      >
        <span className="flex min-w-0 items-center gap-3">
          <Icon
            className={cn(
              "size-4 shrink-0",
              isOffice ? "text-[var(--office-fg-secondary)]" : "text-muted-foreground"
            )}
          />
          <span className="truncate text-[14px] font-medium">{label}</span>
        </span>
        <span className="flex shrink-0 items-center gap-2">
          {id === "about" && hasGatewayUpdate && (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--warning-foreground)]">
              <span
                aria-hidden="true"
                className="size-1.5 rounded-full bg-[var(--warning-foreground)]"
              />
              <span>有更新</span>
            </span>
          )}
          {summary && (
            <span
              className={cn(
                "max-w-[110px] truncate text-xs",
                isOffice ? "text-[var(--office-fg-muted)]" : "text-muted-foreground"
              )}
            >
              {summary}
            </span>
          )}
          <ChevronRightIcon
            className={cn(
              "size-4 shrink-0",
              isOffice ? "text-[var(--office-fg-muted)]" : "text-muted-foreground"
            )}
          />
        </span>
      </button>
    )
  }

  const accountSubtitle = profile?.username ? `@${profile.username}` : "@admin"

  return (
    <div
      className={cn(
        "flex h-full min-h-0 flex-1 overflow-hidden",
        isOffice
          ? "rounded-2xl bg-[var(--office-bg)] text-[var(--office-fg)]"
          : "bg-background text-foreground"
      )}
    >
      {/* ===================== 桌面端左栏（≥768px，固定 232px） ===================== */}
      <aside
        aria-label="设置导航"
        className={cn(
          "hidden h-full w-[232px] shrink-0 flex-col border-r md:flex",
          isOffice
            ? "border-[var(--office-hairline)] bg-[var(--office-sidebar)]"
            : "border-border/50 bg-sidebar"
        )}
      >
        {/* 顶部粘性搜索 */}
        <div className="shrink-0 p-3">
          <div ref={searchBoxRef} className="relative">
            <div
              className={cn(
                "flex h-9 w-full items-center gap-2 rounded-[10px] px-2.5 transition-colors focus-within:ring-2 focus-within:ring-ring",
                isOffice
                  ? "bg-[var(--office-muted)] focus-within:bg-[var(--office-card)]"
                  : "bg-muted/85 focus-within:bg-card"
              )}
            >
              <SearchIcon
                className={cn(
                  "size-3.5 shrink-0",
                  isOffice ? "text-[var(--office-fg-muted)]" : "text-muted-foreground"
                )}
              />
              <input
                ref={desktopSearchRef}
                type="text"
                role="combobox"
                aria-expanded={searchOpen && Boolean(query.trim())}
                aria-label="搜索设置"
                value={query}
                onFocus={() => setSearchOpen(true)}
                onChange={(e) => {
                  setQuery(e.target.value)
                  setSearchOpen(true)
                }}
                onKeyDown={handleSearchKeyDown}
                placeholder="搜索设置…"
                className={cn(
                  "min-w-0 flex-1 bg-transparent text-xs outline-none",
                  isOffice
                    ? "text-[var(--office-fg)] placeholder:text-[var(--office-fg-secondary)]"
                    : "text-foreground placeholder:text-muted-foreground"
                )}
              />
              {query ? (
                <button
                  type="button"
                  aria-label="清空搜索"
                  onClick={() => {
                    setQuery("")
                    desktopSearchRef.current?.focus()
                  }}
                  className={cn(
                    "inline-flex size-5 shrink-0 items-center justify-center rounded-full",
                    isOffice
                      ? "text-[var(--office-fg-secondary)] hover:bg-[var(--office-hover)]"
                      : "text-muted-foreground hover:bg-accent"
                  )}
                >
                  <XIcon className="size-3" />
                </button>
              ) : (
                <kbd
                  className={cn(
                    "shrink-0 rounded px-1.5 py-0.5 font-mono text-[10.5px]",
                    isOffice
                      ? "bg-[var(--office-card)] text-[var(--office-fg-muted)]"
                      : "bg-card text-muted-foreground"
                  )}
                >
                  /
                </kbd>
              )}
            </div>
            {renderSearchResults()}
          </div>
        </div>

        {/* 中段分组导航 */}
        <nav className="office-thin-scroll flex min-h-0 flex-1 flex-col overflow-y-auto px-2.5 py-1">
          <div
            className={cn(
              "px-2.5 pt-1 pb-1.5 text-[11px] font-medium tracking-wide",
              isOffice ? "text-[var(--office-fg-muted)]" : "text-muted-foreground"
            )}
          >
            偏好设置
          </div>
          <div className="flex flex-col gap-0.5">
            {prefItems.map((item) => renderDesktopNavButton(item.id, item.label))}
          </div>

          <div
            className={cn(
              "px-2.5 pt-3.5 pb-1.5 text-[11px] font-medium tracking-wide",
              isOffice ? "text-[var(--office-fg-muted)]" : "text-muted-foreground"
            )}
          >
            能力与策略
          </div>
          <div className="flex flex-col gap-0.5">
            {capItems.map((item) => renderDesktopNavButton(item.id, item.label))}
          </div>

          {isOffice ? (
            <button
              type="button"
              aria-expanded={systemExpanded}
              onClick={() => setSystemExpanded((v) => !v)}
              className="mt-3.5 mb-1 flex w-full items-center justify-between rounded-md px-2.5 py-1 text-[11px] font-medium tracking-wide text-[var(--office-fg-muted)] transition-colors hover:text-[var(--office-fg)]"
            >
              <span>系统与连接</span>
              <ChevronRightIcon
                className={cn(
                  "size-3.5 transition-transform duration-150",
                  systemExpanded && "rotate-90"
                )}
              />
            </button>
          ) : (
            <div className="px-2.5 pt-3.5 pb-1.5 text-[11px] font-medium tracking-wide text-muted-foreground">
              连接与运维
            </div>
          )}

          {(!isOffice || systemExpanded) && (
            <div className="flex flex-col gap-0.5 pb-2">
              {sysItems.map((item) => renderDesktopNavButton(item.id, item.label))}
            </div>
          )}
        </nav>

        {/* 底部固定双锚点：关于 + 账号名片条 */}
        <div
          className={cn(
            "flex shrink-0 flex-col gap-1 border-t p-2.5",
            isOffice ? "border-[var(--office-hairline)]" : "border-border/50"
          )}
        >
          {renderDesktopNavButton("about", "关于")}
          <button
            type="button"
            aria-current={activeSection === "account" ? "page" : undefined}
            onClick={() => handleNavClick("account")}
            className={cn(
              "flex min-h-[52px] w-full items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              activeSection === "account"
                ? isOffice
                  ? "bg-[var(--office-card)] shadow-2xs"
                  : "bg-card shadow-2xs dark:bg-secondary"
                : isOffice
                  ? "hover:bg-[var(--office-hover)]/65"
                  : "hover:bg-accent/70"
            )}
          >
            <AccountUserAvatar size="sm" />
            <span className="flex min-w-0 flex-1 flex-col leading-tight">
              <span
                className={cn(
                  "truncate text-[13px] font-semibold",
                  isOffice ? "text-[var(--office-fg)]" : "text-foreground"
                )}
              >
                {displayName}
              </span>
              <span
                data-i18n-ignore="true"
                className={cn(
                  "truncate text-[11.5px]",
                  isOffice ? "text-[var(--office-fg-muted)]" : "text-muted-foreground"
                )}
              >
                {accountSubtitle}
              </span>
            </span>
          </button>
        </div>
      </aside>

      {/* ===================== 移动端目录页（<768px，Master） ===================== */}
      {!mobileDetailOpen && (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto md:hidden">
          <div
            className={cn(
              "sticky top-0 z-20 flex flex-col gap-2.5 border-b px-4 py-3",
              isOffice
                ? "border-[var(--office-hairline)] bg-[var(--office-bg)]"
                : "border-border/50 bg-background"
            )}
          >
            <div className="flex items-center gap-2">
              {showMobileSidebarTrigger && <SidebarTrigger className="size-11" />}
              <h1 className="text-base font-semibold">设置</h1>
            </div>

            <div ref={mobileSearchBoxRef} className="relative">
              <div
                className={cn(
                  "flex min-h-[44px] w-full items-center gap-2 rounded-[10px] px-3 transition-colors focus-within:ring-2 focus-within:ring-ring",
                  isOffice
                    ? "bg-[var(--office-muted)] focus-within:bg-[var(--office-card)]"
                    : "bg-muted/85 focus-within:bg-card"
                )}
              >
                <SearchIcon
                  className={cn(
                    "size-4 shrink-0",
                    isOffice ? "text-[var(--office-fg-muted)]" : "text-muted-foreground"
                  )}
                />
                <input
                  ref={mobileSearchRef}
                  type="text"
                  role="combobox"
                  aria-expanded={searchOpen && Boolean(query.trim())}
                  aria-label="搜索设置"
                  value={query}
                  onFocus={() => setSearchOpen(true)}
                  onChange={(e) => {
                    setQuery(e.target.value)
                    setSearchOpen(true)
                  }}
                  onKeyDown={handleSearchKeyDown}
                  placeholder="搜索设置…"
                  className={cn(
                    "min-w-0 flex-1 bg-transparent text-[13px] outline-none",
                    isOffice
                      ? "text-[var(--office-fg)] placeholder:text-[var(--office-fg-secondary)]"
                      : "text-foreground placeholder:text-muted-foreground"
                  )}
                />
                {query && (
                  <button
                    type="button"
                    aria-label="清空搜索"
                    onClick={() => {
                      setQuery("")
                      mobileSearchRef.current?.focus()
                    }}
                    className="inline-flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground"
                  >
                    <XIcon className="size-3.5" />
                  </button>
                )}
              </div>
              {renderSearchResults()}
            </div>
          </div>

          <div className="flex flex-col gap-5 px-4 py-4 pb-8">
            <div className="flex flex-col gap-1.5">
              <span
                className={cn(
                  "px-1 text-xs font-medium",
                  isOffice ? "text-[var(--office-fg-muted)]" : "text-muted-foreground"
                )}
              >
                偏好设置
              </span>
              <div
                className={cn(
                  "divide-y overflow-hidden rounded-2xl",
                  isOffice
                    ? "office-card-surface divide-[var(--office-hairline)]"
                    : "divide-border/50 bg-card"
                )}
              >
                {prefItems.map((item) => renderMobileNavRow(item.id, item.label))}
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <span
                className={cn(
                  "px-1 text-xs font-medium",
                  isOffice ? "text-[var(--office-fg-muted)]" : "text-muted-foreground"
                )}
              >
                能力与策略
              </span>
              <div
                className={cn(
                  "divide-y overflow-hidden rounded-2xl",
                  isOffice
                    ? "office-card-surface divide-[var(--office-hairline)]"
                    : "divide-border/50 bg-card"
                )}
              >
                {capItems.map((item) => renderMobileNavRow(item.id, item.label))}
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              {isOffice ? (
                <button
                  type="button"
                  aria-expanded={systemExpanded}
                  onClick={() => setSystemExpanded((v) => !v)}
                  className="flex min-h-[44px] w-full items-center justify-between px-1 text-xs font-medium text-[var(--office-fg-muted)]"
                >
                  <span>系统与连接</span>
                  <ChevronRightIcon
                    className={cn(
                      "size-4 transition-transform duration-150",
                      systemExpanded && "rotate-90"
                    )}
                  />
                </button>
              ) : (
                <span className="px-1 text-xs font-medium text-muted-foreground">
                  连接与运维
                </span>
              )}

              {(!isOffice || systemExpanded) && (
                <div
                  className={cn(
                    "divide-y overflow-hidden rounded-2xl",
                    isOffice
                      ? "office-card-surface divide-[var(--office-hairline)]"
                      : "divide-border/50 bg-card"
                  )}
                >
                  {sysItems.map((item) => renderMobileNavRow(item.id, item.label))}
                </div>
              )}
            </div>

            <div
              className={cn(
                "divide-y overflow-hidden rounded-2xl",
                isOffice
                  ? "office-card-surface divide-[var(--office-hairline)]"
                  : "divide-border/50 bg-card"
              )}
            >
              {renderMobileNavRow("about", "关于")}
              <button
                type="button"
                onClick={() => handleNavClick("account")}
                className={cn(
                  "flex min-h-[56px] w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors",
                  isOffice
                    ? "hover:bg-[var(--office-muted)]"
                    : "hover:bg-accent/60"
                )}
              >
                <span className="flex min-w-0 items-center gap-3">
                  <AccountUserAvatar size="sm" />
                  <span className="flex min-w-0 flex-col leading-tight">
                    <span className="truncate text-[14px] font-semibold">{displayName}</span>
                    <span
                      data-i18n-ignore="true"
                      className={cn(
                        "truncate text-xs",
                        isOffice ? "text-[var(--office-fg-muted)]" : "text-muted-foreground"
                      )}
                    >
                      {accountSubtitle}
                    </span>
                  </span>
                </span>
                <ChevronRightIcon
                  className={cn(
                    "size-4 shrink-0",
                    isOffice ? "text-[var(--office-fg-muted)]" : "text-muted-foreground"
                  )}
                />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===================== 右侧专注区（桌面常驻 / 移动端 Detail） ===================== */}
      <section
        className={cn(
          "tonal-form min-h-0 min-w-0 flex-1 flex-col",
          mobileDetailOpen ? "flex" : "hidden md:flex"
        )}
      >
        {/* 移动端顶部粘性返回条（48px，热区 ≥44×44px） */}
        <div
          className={cn(
            "sticky top-0 z-20 flex h-12 shrink-0 items-center justify-between gap-2 border-b px-2 md:hidden",
            isOffice
              ? "border-[var(--office-hairline)] bg-[var(--office-bg)]"
              : "border-border/50 bg-background"
          )}
        >
          <button
            type="button"
            onClick={() => setMobileDetailOpen(false)}
            className={cn(
              "inline-flex min-h-[44px] min-w-[44px] items-center gap-1 rounded-lg px-2 text-[13px] font-medium",
              isOffice
                ? "text-[var(--office-fg-secondary)] hover:text-[var(--office-fg)]"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            <ChevronLeftIcon className="size-4" />
            <span>设置</span>
          </button>
          <span className="truncate text-sm font-semibold">
            {activeNavMeta?.label || "设置"}
          </span>
          <div className="flex min-w-[44px] items-center justify-end">
            {headerActions}
          </div>
        </div>

        <div
          ref={contentScrollRef}
          className="office-thin-scroll min-h-0 flex-1 overflow-y-auto px-4 py-5 md:px-8 md:py-8"
        >
          <div className="mx-auto flex w-full max-w-[780px] flex-col gap-6 pb-8">
            <div className="hidden items-center justify-between gap-3 md:flex">
              <h2 className="text-lg font-semibold tracking-tight">
                {activeNavMeta?.label || "设置"}
              </h2>
              {headerActions && <div className="flex items-center gap-2">{headerActions}</div>}
            </div>
            {children}
          </div>
        </div>
      </section>
    </div>
  )
}
