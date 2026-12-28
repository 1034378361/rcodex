import * as React from "react"
import {
  ActivityIcon,
  ArchiveIcon,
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
  ServerIcon,
  ShieldCheckIcon,
  SlidersHorizontalIcon,
  SparklesIcon,
  Volume2Icon,
} from "lucide-react"
import { AccountUserAvatar } from "@/components/account-user-avatar"
import {
  getSettingsNavItemsForShell,
  isSystemGroupSection,
  searchSettingsItems,
  type SettingsSearchItem,
  type SettingsSectionId,
  type SettingsShellVariant,
} from "@/components/settings/settings-registry"
import { SettingsShellMobileNav } from "@/components/settings/settings-shell-mobile-nav"
import { SettingsShellSearchBox } from "@/components/settings/settings-shell-search"
import { useAccountProfile } from "@/lib/account-profile-state"
import { cn } from "@/lib/utils"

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

function getSummaryDotClass(summary: string, isOffice: boolean): string {
  if (summary.includes("有更新") || summary.includes("暂不可用") || summary.includes("降级")) {
    return "bg-[var(--warning-foreground)]"
  }
  if (
    summary.includes("已是最新") ||
    summary.includes("已在线") ||
    summary.includes("已开启") ||
    summary.includes("已关联") ||
    summary.includes("已启用") ||
    summary.includes("已记住") ||
    summary.includes("办公模式") ||
    summary.includes("研发模式")
  ) {
    return isOffice ? "bg-[var(--office-primary)]" : "bg-[var(--success)]"
  }
  return isOffice ? "bg-[var(--office-fg-muted)]" : "bg-muted-foreground/60"
}

export interface SettingsShellLayoutProps {
  variant: SettingsShellVariant
  activeSection: SettingsSectionId
  onSelectSection: (section: SettingsSectionId, meta?: { fromDeepLink?: boolean }) => void
  onSearchSelect: (item: SettingsSearchItem) => void
  hasGatewayUpdate?: boolean
  /** 二级页页眉与移动端目录右端现状摘要（如 办公模式 / 浅色 · 极简石墨） */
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
 * - ≥768px：左侧 232px 固定导轨（粘性搜索 + 三段心智分组 + 底部关于与账号名片）+ 右侧 780px 专注区（含轻场景页眉）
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
  const [systemExpanded, setSystemExpanded] = React.useState(
    () => !isOffice || isSystemGroupSection(activeSection)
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
  const activeSummary = sectionSummaries?.[activeSection]

  const searchResults = React.useMemo(
    () => searchSettingsItems(query, variant),
    [query, variant]
  )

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

  const renderSummaryPill = (compact = false) => {
    if (!activeSummary) return null
    return (
      <span
        className={cn(
          "inline-flex shrink-0 items-center gap-1.5 rounded-full text-xs font-medium tabular-nums",
          compact ? "h-6 max-w-[116px] px-2" : "h-7 max-w-[260px] px-2.5",
          isOffice
            ? "bg-[var(--office-muted)] text-[var(--office-fg-secondary)]"
            : "bg-muted text-muted-foreground"
        )}
      >
        <span
          aria-hidden="true"
          className={cn("size-1.5 shrink-0 rounded-full", getSummaryDotClass(activeSummary, isOffice))}
        />
        <span className="truncate">{activeSummary}</span>
      </span>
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
        <div className="shrink-0 p-3">
          <SettingsShellSearchBox
            variant={variant}
            inputRef={desktopSearchRef}
            containerRef={searchBoxRef}
            query={query}
            searchOpen={searchOpen}
            highlightedIdx={highlightedIdx}
            searchResults={searchResults}
            onQueryChange={(v) => {
              setQuery(v)
              setSearchOpen(true)
            }}
            onFocus={() => setSearchOpen(true)}
            onClear={() => {
              setQuery("")
              desktopSearchRef.current?.focus()
            }}
            onKeyDown={handleSearchKeyDown}
            onPickItem={handlePickSearchItem}
            onHoverIndex={setHighlightedIdx}
            onPickSuggestion={(word) => {
              setQuery(word)
              setSearchOpen(true)
            }}
            onClose={() => {
              setQuery("")
              setSearchOpen(false)
            }}
          />
        </div>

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
        <SettingsShellMobileNav
          variant={variant}
          showMobileSidebarTrigger={showMobileSidebarTrigger}
          systemExpanded={systemExpanded}
          onToggleSystemExpanded={() => setSystemExpanded((v) => !v)}
          prefItems={prefItems}
          capItems={capItems}
          sysItems={sysItems}
          sectionIcons={SECTION_ICONS}
          sectionSummaries={sectionSummaries}
          hasGatewayUpdate={hasGatewayUpdate}
          displayName={displayName}
          accountSubtitle={accountSubtitle}
          onNavClick={handleNavClick}
          searchSlot={
            <SettingsShellSearchBox
              variant={variant}
              mobile
              inputRef={mobileSearchRef}
              containerRef={mobileSearchBoxRef}
              query={query}
              searchOpen={searchOpen}
              highlightedIdx={highlightedIdx}
              searchResults={searchResults}
              onQueryChange={(v) => {
                setQuery(v)
                setSearchOpen(true)
              }}
              onFocus={() => setSearchOpen(true)}
              onClear={() => {
                setQuery("")
                mobileSearchRef.current?.focus()
              }}
              onKeyDown={handleSearchKeyDown}
              onPickItem={handlePickSearchItem}
              onHoverIndex={setHighlightedIdx}
              onPickSuggestion={(word) => {
                setQuery(word)
                setSearchOpen(true)
              }}
              onClose={() => {
                setQuery("")
                setSearchOpen(false)
              }}
            />
          }
        />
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
              "inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center gap-1 rounded-lg px-2 text-[13px] font-medium",
              isOffice
                ? "text-[var(--office-fg-secondary)] hover:text-[var(--office-fg)]"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            <ChevronLeftIcon className="size-4" />
            <span>设置</span>
          </button>
          <span className="min-w-0 truncate text-sm font-semibold">
            {activeNavMeta?.label || "设置"}
          </span>
          <div className="flex min-w-[44px] shrink-0 items-center justify-end">
            {headerActions || renderSummaryPill(true)}
          </div>
        </div>

        <div
          ref={contentScrollRef}
          className="office-thin-scroll min-h-0 flex-1 overflow-y-auto px-4 py-5 md:px-8 md:py-8"
        >
          <div className="mx-auto flex w-full max-w-[780px] flex-col gap-6 pb-8 [&_.tonal-surface]:shadow-none [&_.office-card-surface]:border-0 [&_.office-card-surface]:shadow-none">
            <div className="hidden min-h-[44px] items-center justify-between gap-3 md:flex">
              <h2 className="text-[18px] font-semibold tracking-[-0.02em]">
                {activeNavMeta?.label || "设置"}
              </h2>
              <div className="flex shrink-0 items-center gap-2">
                {renderSummaryPill(false)}
                {headerActions}
              </div>
            </div>
            {children}
          </div>
        </div>
      </section>
    </div>
  )
}
