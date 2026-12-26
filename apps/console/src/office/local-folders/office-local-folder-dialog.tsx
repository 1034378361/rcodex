import * as React from "react"
import {
  AlertCircleIcon,
  ArrowUpIcon,
  ChevronRightIcon,
  DownloadIcon,
  FileTextIcon,
  FolderIcon,
  FolderOpenIcon,
  HardDriveIcon,
  HomeIcon,
  Link2Icon,
  MonitorIcon,
  SearchIcon,
  XIcon,
} from "lucide-react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { cn } from "@/lib/utils"
import {
  bindOfficeLocalFolder,
  browseOfficeLocalFolders,
  extractLocalFolderErrorMessage,
  type OfficeLocalBrowseResponse,
  type OfficeLocalBrowseShortcut,
  type OfficeLocalFolderItem,
} from "@/office/local-folders/office-local-folders-api"
import {
  collapseBrowseBreadcrumbs,
  deriveFolderPickerPrimaryAction,
  filterBrowseDirectories,
  partitionBrowseShortcuts,
  resolveFolderPickerTarget,
} from "@/office/local-folders/office-local-folder-dialog-helpers"

export interface OfficeLocalFolderDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  maxFolders: number
  currentCount: number
  onBound: (folder: OfficeLocalFolderItem, alreadyBound: boolean) => void
}

function renderShortcutIcon(kind: OfficeLocalBrowseShortcut["kind"]) {
  switch (kind) {
    case "documents":
      return <FileTextIcon className="size-4 shrink-0" />
    case "desktop":
      return <MonitorIcon className="size-4 shrink-0" />
    case "downloads":
      return <DownloadIcon className="size-4 shrink-0" />
    case "home":
      return <HomeIcon className="size-4 shrink-0" />
    case "mount":
      return <HardDriveIcon className="size-4 shrink-0" />
    default:
      return <FolderIcon className="size-4 shrink-0" />
  }
}

/**
 * 办公专用「添加本地文件夹」双栏 Finder 浏览器（纯色暗幕 disableBlur，零毛玻璃）：
 * - 完全独立于研发态目录选择器，100% 消费 GET /office/local-folders/browse；
 * - 单击选中 / 双击或点 › 进入 / 全弹窗唯一实底主按钮动态回显「添加『XX』」或「打开『XX』」；
 * - 严格 AbortController + 递增序号防快切串页，375px 全热区 >= 44px。
 */
export function OfficeLocalFolderDialog({
  open,
  onOpenChange,
  maxFolders,
  currentCount,
  onBound,
}: OfficeLocalFolderDialogProps) {
  const [browse, setBrowse] = React.useState<OfficeLocalBrowseResponse | null>(null)
  const [loading, setLoading] = React.useState(false)
  const [browseError, setBrowseError] = React.useState("")
  const [inlineAlert, setInlineAlert] = React.useState("")
  const [selectedDirPath, setSelectedDirPath] = React.useState("")

  // 右上轻量工具态：筛当前层 / 手动粘贴路径
  const [filterOpen, setFilterOpen] = React.useState(false)
  const [filterQuery, setFilterQuery] = React.useState("")
  const [pasteOpen, setPasteOpen] = React.useState(false)
  const [pasteValue, setPasteValue] = React.useState("")
  const [collapsedMenuOpen, setCollapsedMenuOpen] = React.useState(false)

  // 底栏显示名称与提交态
  const [alias, setAlias] = React.useState("")
  const [aliasEdited, setAliasEdited] = React.useState(false)
  const [submitting, setSubmitting] = React.useState(false)

  const abortRef = React.useRef<AbortController | null>(null)
  const reqSeqRef = React.useRef(0)
  const filterInputRef = React.useRef<HTMLInputElement | null>(null)
  const pasteInputRef = React.useRef<HTMLInputElement | null>(null)
  const collapsedMenuRef = React.useRef<HTMLDivElement | null>(null)

  const loadDirectory = React.useCallback(
    async (opts?: { path?: string; q?: string; fromPaste?: boolean }) => {
      abortRef.current?.abort()
      const ac = new AbortController()
      abortRef.current = ac
      const seq = ++reqSeqRef.current
      setLoading(true)
      setInlineAlert("")
      if (!opts?.fromPaste) {
        setBrowseError("")
      }
      try {
        const res = await browseOfficeLocalFolders({
          path: opts?.path,
          q: opts?.q,
          signal: ac.signal,
        })
        if (ac.signal.aborted || seq !== reqSeqRef.current) return
        setBrowse(res)
        setBrowseError("")
        setSelectedDirPath("")
        setCollapsedMenuOpen(false)
        if (opts?.fromPaste) {
          setPasteOpen(false)
          setPasteValue("")
        }
      } catch (err) {
        if (ac.signal.aborted || seq !== reqSeqRef.current) return
        const msg = extractLocalFolderErrorMessage(
          err,
          "暂时无法打开该文件夹，请选择其他常规办公目录。"
        )
        if (opts?.fromPaste) {
          // 粘贴路径出错时保留输入框内容与原列表，不清空用户视野
          setInlineAlert(msg)
        } else {
          setBrowseError(msg)
        }
      } finally {
        if (!ac.signal.aborted && seq === reqSeqRef.current) {
          setLoading(false)
        }
      }
    },
    []
  )

  // 打开弹窗自动加载推荐常用位置；关闭时中止请求并重置状态
  React.useEffect(() => {
    if (!open) {
      abortRef.current?.abort()
      abortRef.current = null
      setBrowse(null)
      setLoading(false)
      setBrowseError("")
      setInlineAlert("")
      setSelectedDirPath("")
      setFilterOpen(false)
      setFilterQuery("")
      setPasteOpen(false)
      setPasteValue("")
      setCollapsedMenuOpen(false)
      setAlias("")
      setAliasEdited(false)
      setSubmitting(false)
      return
    }
    void loadDirectory()
    return () => {
      abortRef.current?.abort()
    }
  }, [open, loadDirectory])

  // 若目录被截断且开启了筛选，防抖向服务端发筛选请求；未截断则纯本地秒筛零网络请求
  React.useEffect(() => {
    if (!open || !filterOpen || !browse?.truncated || !browse.currentPath) return
    const timer = window.setTimeout(() => {
      void loadDirectory({ path: browse.currentPath, q: filterQuery.trim() || undefined })
    }, 220)
    return () => window.clearTimeout(timer)
  }, [open, filterOpen, filterQuery, browse?.truncated, browse?.currentPath, loadDirectory])

  // 点击外部收起折叠面包屑下拉
  React.useEffect(() => {
    if (!collapsedMenuOpen) return
    const onDown = (e: MouseEvent) => {
      if (!collapsedMenuRef.current?.contains(e.target as Node)) {
        setCollapsedMenuOpen(false)
      }
    }
    document.addEventListener("mousedown", onDown)
    return () => document.removeEventListener("mousedown", onDown)
  }, [collapsedMenuOpen])

  const target = React.useMemo(
    () => resolveFolderPickerTarget(browse, selectedDirPath),
    [browse, selectedDirPath]
  )

  // 未手动编辑显示名称时，自动跟随当前焦点目录名
  React.useEffect(() => {
    if (!aliasEdited) {
      setAlias(target ? target.boundAlias || target.name : "")
    }
  }, [target, aliasEdited])

  const visibleDirs = React.useMemo(
    () => filterBrowseDirectories(browse?.directories ?? [], filterQuery),
    [browse?.directories, filterQuery]
  )

  const { primary: primaryShortcuts, external: externalShortcuts } = React.useMemo(
    () => partitionBrowseShortcuts(browse?.shortcuts ?? []),
    [browse?.shortcuts]
  )

  const allShortcuts = React.useMemo(
    () => [...primaryShortcuts, ...externalShortcuts],
    [primaryShortcuts, externalShortcuts]
  )

  const { head: headCrumb, collapsed: collapsedCrumbs, tail: tailCrumbs } = React.useMemo(
    () => collapseBrowseBreadcrumbs(browse?.breadcrumbs ?? []),
    [browse?.breadcrumbs]
  )

  const reachedLimit = currentCount >= maxFolders

  const primaryAction = React.useMemo(
    () =>
      deriveFolderPickerPrimaryAction({
        target,
        aliasDraft: alias,
        reachedLimit,
        loading,
        submitting,
      }),
    [target, alias, reachedLimit, loading, submitting]
  )

  const navigateToPath = React.useCallback(
    (nextPath: string) => {
      setFilterQuery("")
      setFilterOpen(false)
      setPasteOpen(false)
      setInlineAlert("")
      void loadDirectory({ path: nextPath })
    },
    [loadDirectory]
  )

  const handlePasteSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const clean = pasteValue.trim()
    if (!clean || loading) return
    void loadDirectory({ path: clean, fromPaste: true })
  }

  const handleConfirm = async () => {
    if (!target || primaryAction.disabled || submitting) return
    setSubmitting(true)
    setInlineAlert("")
    try {
      const res = await bindOfficeLocalFolder({
        path: target.path,
        alias: !target.alreadyBound && alias.trim() ? alias.trim() : undefined,
      })
      toast.add({
        title: res.alreadyBound
          ? `已打开「${res.folder.alias}」`
          : `已添加文件夹「${res.folder.alias}」`,
        type: "success",
      })
      onBound(res.folder, Boolean(res.alreadyBound))
      onOpenChange(false)
    } catch (err) {
      setInlineAlert(
        extractLocalFolderErrorMessage(
          err,
          "无法添加该文件夹，请选择常规办公目录后重试。"
        )
      )
    } finally {
      setSubmitting(false)
    }
  }

  // 键盘提效（↑/↓ 选行，Enter/→ 钻入，Backspace/← 返回上级，Esc 逐层退出）
  const handleDialogKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const tag = (e.target as HTMLElement | null)?.tagName
    const inInput = tag === "INPUT" || tag === "TEXTAREA"

    if (e.key === "Escape") {
      if (pasteOpen) {
        e.preventDefault()
        e.stopPropagation()
        setPasteOpen(false)
        setInlineAlert("")
        return
      }
      if (filterOpen) {
        e.preventDefault()
        e.stopPropagation()
        setFilterOpen(false)
        setFilterQuery("")
        return
      }
      return
    }

    if (inInput || loading || !browse) return

    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (visibleDirs.length === 0) return
      e.preventDefault()
      const idx = visibleDirs.findIndex((d) => d.path === selectedDirPath)
      const nextIdx =
        e.key === "ArrowDown"
          ? idx < 0
            ? 0
            : (idx + 1) % visibleDirs.length
          : idx <= 0
            ? visibleDirs.length - 1
            : idx - 1
      const next = visibleDirs[nextIdx]
      if (next) setSelectedDirPath(next.path)
      return
    }

    if ((e.key === "Enter" || e.key === "ArrowRight") && selectedDirPath) {
      const matched = visibleDirs.find((d) => d.path === selectedDirPath)
      if (matched) {
        e.preventDefault()
        navigateToPath(matched.path)
      }
      return
    }

    if ((e.key === "Backspace" || e.key === "ArrowLeft") && browse.parentPath) {
      e.preventDefault()
      navigateToPath(browse.parentPath)
    }
  }

  // 底部轻状态条文案
  const statusNotice = React.useMemo<{
    tone: "warning" | "muted"
    text: string
  } | null>(() => {
    if (reachedLimit && !target?.alreadyBound) {
      return {
        tone: "warning",
        text: `已达文件夹上限（${currentCount}/${maxFolders}），可先在左侧移除不常用的入口。`,
      }
    }
    if (target && !target.canBind && !target.alreadyBound) {
      return {
        tone: "warning",
        text: target.disabledReason || "请继续进入下级具体业务文件夹后再添加",
      }
    }
    if (target?.alreadyBound && target.boundAlias && target.boundAlias !== target.name) {
      return {
        tone: "muted",
        text: `已添加为「${target.boundAlias}」，点击下方按钮可直接打开`,
      }
    }
    if (
      browse &&
      visibleDirs.length > 0 &&
      browse.currentFileCount > 0 &&
      (!selectedDirPath || target?.isCurrentDir)
    ) {
      return {
        tone: "muted",
        text: `当前文件夹内含 ${browse.currentFileCount} 份可浏览文件，可直接添加`,
      }
    }
    if (browse?.truncated && browse.truncatedHint) {
      return { tone: "muted", text: browse.truncatedHint }
    }
    if (currentCount >= Math.max(maxFolders - 4, 1) && currentCount < maxFolders) {
      return { tone: "muted", text: `已关联 ${currentCount} / ${maxFolders}` }
    }
    return null
  }, [reachedLimit, currentCount, maxFolders, target, browse, visibleDirs.length, selectedDirPath])

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (submitting) return
        onOpenChange(next)
      }}
    >
      <DialogContent
        disableBlur
        showCloseButton={false}
        onKeyDown={handleDialogKeyDown}
        className="flex w-[calc(100vw-16px)] max-h-[88dvh] flex-col gap-0 overflow-hidden rounded-[20px] bg-[var(--office-card)] p-0 text-[var(--office-fg)] shadow-[var(--office-shadow-lift)] ring-1 ring-[var(--office-hairline)] sm:h-[min(520px,82dvh)] sm:max-w-[680px]"
      >
        {/* 顶栏（极简标题 + 关闭钮，零废话副标题） */}
        <div className="flex h-[52px] shrink-0 items-center justify-between gap-3 border-b border-[var(--office-hairline)] px-5 pr-3.5">
          <DialogTitle className="text-[15px] font-semibold text-[var(--office-fg)]">
            添加本地文件夹
          </DialogTitle>
          <DialogDescription className="sr-only">
            从常用位置或本机文件夹中选择目录添加至办公文件列表
          </DialogDescription>
          <button
            type="button"
            disabled={submitting}
            aria-label="关闭弹窗"
            onClick={() => onOpenChange(false)}
            className="inline-flex size-[30px] shrink-0 items-center justify-center rounded-[10px] text-[var(--office-fg-muted)] transition-colors hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] disabled:opacity-45 max-sm:size-11"
          >
            <XIcon className="size-4" />
          </button>
        </div>

        {/* 移动端顶部横滑常用位置胶囊带（≥44px 热区，零横向溢出） */}
        {allShortcuts.length > 0 && (
          <div
            aria-label="常用位置"
            className="flex shrink-0 flex-nowrap items-center gap-1.5 overflow-x-auto border-b border-[var(--office-hairline)] px-3 py-2 sm:hidden [scrollbar-width:none]"
          >
            {allShortcuts.map((sc) => {
              const active = browse?.currentPath === sc.path
              return (
                <button
                  key={sc.id}
                  type="button"
                  onClick={() => navigateToPath(sc.path)}
                  className={cn(
                    "inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full px-3.5 text-xs font-medium whitespace-nowrap transition-colors",
                    active
                      ? "bg-[var(--office-primary)] font-semibold text-[var(--office-primary-fg)]"
                      : "bg-[var(--office-muted)] text-[var(--office-fg-secondary)] hover:bg-[var(--office-hover)]"
                  )}
                >
                  {renderShortcutIcon(sc.kind)}
                  <span>{sc.label}</span>
                </button>
              )
            })}
          </div>
        )}

        {/* 主体双栏区（桌面左 188px 常用位置 + 右自由列表；移动单栏） */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* 桌面左侧常用位置栏 */}
          <aside
            aria-label="常用位置"
            className="hidden w-[188px] shrink-0 flex-col gap-3 overflow-y-auto border-r border-[var(--office-hairline)] bg-[var(--office-sidebar)] p-2.5 sm:flex"
          >
            {primaryShortcuts.length > 0 && (
              <div className="flex flex-col gap-0.5">
                <div className="px-2.5 pt-0.5 pb-1 text-[11px] font-medium text-[var(--office-fg-muted)]">
                  常用位置
                </div>
                {primaryShortcuts.map((sc) => {
                  const active = browse?.currentPath === sc.path
                  return (
                    <button
                      key={sc.id}
                      type="button"
                      onClick={() => navigateToPath(sc.path)}
                      className={cn(
                        "relative flex h-9 w-full items-center gap-2 rounded-[10px] px-2.5 text-left text-[13px] transition-colors",
                        active
                          ? "bg-[var(--office-seg-active)] font-semibold text-[var(--office-fg)] shadow-2xs"
                          : "font-medium text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)]"
                      )}
                    >
                      {active && (
                        <span
                          aria-hidden="true"
                          className="absolute top-[9px] bottom-[9px] left-0 w-[2.5px] rounded-sm bg-[var(--office-vermilion)]"
                        />
                      )}
                      {renderShortcutIcon(sc.kind)}
                      <span className="truncate">{sc.label}</span>
                    </button>
                  )
                })}
              </div>
            )}

            {externalShortcuts.length > 0 && (
              <div className="flex flex-col gap-0.5">
                <div className="px-2.5 pt-0.5 pb-1 text-[11px] font-medium text-[var(--office-fg-muted)]">
                  外部存储
                </div>
                {externalShortcuts.map((sc) => {
                  const active = browse?.currentPath === sc.path
                  return (
                    <button
                      key={sc.id}
                      type="button"
                      onClick={() => navigateToPath(sc.path)}
                      className={cn(
                        "relative flex h-9 w-full items-center gap-2 rounded-[10px] px-2.5 text-left text-[13px] transition-colors",
                        active
                          ? "bg-[var(--office-seg-active)] font-semibold text-[var(--office-fg)] shadow-2xs"
                          : "font-medium text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)]"
                      )}
                    >
                      {active && (
                        <span
                          aria-hidden="true"
                          className="absolute top-[9px] bottom-[9px] left-0 w-[2.5px] rounded-sm bg-[var(--office-vermilion)]"
                        />
                      )}
                      {renderShortcutIcon(sc.kind)}
                      <span className="truncate">{sc.label}</span>
                    </button>
                  )
                })}
              </div>
            )}
          </aside>

          {/* 右侧浏览区 */}
          <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-[var(--office-card)]">
            {/* 浏览顶栏：可点中文面包屑（或原地粘贴路径输入框）+ 筛选/粘贴图标 */}
            <div className="flex min-h-[46px] shrink-0 items-center justify-between gap-2 border-b border-[var(--office-hairline)] px-3.5 py-1.5">
              {pasteOpen ? (
                <form
                  onSubmit={handlePasteSubmit}
                  className="flex min-w-0 flex-1 items-center gap-1.5"
                >
                  <input
                    ref={pasteInputRef}
                    value={pasteValue}
                    onChange={(e) => {
                      setPasteValue(e.target.value)
                      if (inlineAlert) setInlineAlert("")
                    }}
                    placeholder="输入或粘贴文件夹路径，按回车跳转"
                    aria-label="输入或粘贴文件夹路径"
                    className="h-8 min-w-0 flex-1 rounded-[10px] bg-[var(--office-muted)] px-3 font-mono text-xs text-[var(--office-fg)] outline-none placeholder:font-sans placeholder:text-[var(--office-fg-muted)] focus-visible:ring-2 focus-visible:ring-[var(--ring)] max-sm:min-h-[44px]"
                  />
                  <button
                    type="submit"
                    disabled={!pasteValue.trim() || loading}
                    className="inline-flex h-8 shrink-0 items-center justify-center rounded-[10px] bg-[var(--office-secondary)] px-3 text-xs font-medium text-[var(--office-fg)] hover:bg-[var(--office-hover)] disabled:opacity-45 max-sm:min-h-[44px]"
                  >
                    跳转
                  </button>
                  <button
                    type="button"
                    aria-label="退出路径输入"
                    onClick={() => {
                      setPasteOpen(false)
                      setInlineAlert("")
                    }}
                    className="inline-flex size-[30px] shrink-0 items-center justify-center rounded-[10px] text-[var(--office-fg-muted)] hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] max-sm:size-11"
                  >
                    <XIcon className="size-3.5" />
                  </button>
                </form>
              ) : (
                <>
                  {browse?.parentPath && (
                    <button
                      type="button"
                      aria-label="返回上一级"
                      title="返回上一级"
                      onClick={() => navigateToPath(browse.parentPath!)}
                      className="inline-flex size-[30px] shrink-0 items-center justify-center rounded-[10px] text-[var(--office-fg-secondary)] transition-colors hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] max-sm:size-11"
                    >
                      <ArrowUpIcon className="size-3.5" />
                    </button>
                  )}
                  <nav
                    aria-label="当前路径"
                    className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto text-xs [scrollbar-width:none]"
                  >
                    {headCrumb && (
                      <>
                        <button
                          type="button"
                          onClick={() => navigateToPath(headCrumb.path)}
                          className="inline-flex h-7 shrink-0 items-center rounded-[10px] px-1.5 text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] max-sm:min-h-[44px]"
                        >
                          {headCrumb.name}
                        </button>
                        <ChevronRightIcon className="size-3 shrink-0 text-[var(--office-fg-muted)] opacity-60" />
                      </>
                    )}

                    {collapsedCrumbs.length > 0 && (
                      <>
                        <div ref={collapsedMenuRef} className="relative shrink-0">
                          <button
                            type="button"
                            aria-label="展开中间上级目录"
                            aria-expanded={collapsedMenuOpen}
                            onClick={() => setCollapsedMenuOpen((v) => !v)}
                            className="inline-flex h-7 items-center rounded-[10px] px-2 font-medium text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] max-sm:min-h-[44px] max-sm:min-w-[44px] max-sm:justify-center"
                          >
                            …
                          </button>
                          {collapsedMenuOpen && (
                            <div className="office-card-surface absolute top-[calc(100%+4px)] left-0 z-20 min-w-[160px] rounded-2xl p-1 shadow-[var(--office-shadow-lift)]">
                              {collapsedCrumbs.map((bc) => (
                                <button
                                  key={bc.path}
                                  type="button"
                                  onClick={() => navigateToPath(bc.path)}
                                  className="flex w-full items-center gap-1.5 rounded-[10px] px-2.5 py-1.5 text-left text-xs text-[var(--office-fg)] hover:bg-[var(--office-muted)] max-sm:min-h-[44px]"
                                >
                                  <FolderIcon className="size-3.5 shrink-0 text-[var(--office-fg-muted)]" />
                                  <span className="truncate">{bc.name}</span>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                        <ChevronRightIcon className="size-3 shrink-0 text-[var(--office-fg-muted)] opacity-60" />
                      </>
                    )}

                    {tailCrumbs.map((bc, idx) => {
                      const isLast = idx === tailCrumbs.length - 1
                      return (
                        <React.Fragment key={bc.path}>
                          {idx > 0 && (
                            <ChevronRightIcon className="size-3 shrink-0 text-[var(--office-fg-muted)] opacity-60" />
                          )}
                          {isLast ? (
                            <span className="inline-flex h-7 shrink-0 items-center px-1.5 font-semibold text-[var(--office-fg)] max-sm:min-h-[44px]">
                              {bc.name}
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => navigateToPath(bc.path)}
                              className="inline-flex h-7 shrink-0 items-center rounded-[10px] px-1.5 text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] max-sm:min-h-[44px]"
                            >
                              {bc.name}
                            </button>
                          )}
                        </React.Fragment>
                      )
                    })}
                  </nav>

                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      aria-label="筛选当前目录"
                      aria-pressed={filterOpen}
                      title="筛选当前层文件夹"
                      onClick={() => {
                        setFilterOpen((prev) => {
                          const next = !prev
                          if (!next) setFilterQuery("")
                          else window.requestAnimationFrame(() => filterInputRef.current?.focus())
                          return next
                        })
                      }}
                      className={cn(
                        "inline-flex size-[30px] shrink-0 items-center justify-center rounded-[10px] transition-colors max-sm:size-11",
                        filterOpen
                          ? "bg-[var(--office-vermilion-soft)] text-[var(--office-vermilion-text)]"
                          : "text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)]"
                      )}
                    >
                      <SearchIcon className="size-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label="输入或粘贴路径"
                      title="输入或粘贴路径"
                      onClick={() => {
                        setPasteOpen(true)
                        setPasteValue(browse?.currentPath ?? "")
                        setInlineAlert("")
                        window.requestAnimationFrame(() => {
                          pasteInputRef.current?.focus()
                          pasteInputRef.current?.select()
                        })
                      }}
                      className="inline-flex size-[30px] shrink-0 items-center justify-center rounded-[10px] text-[var(--office-fg-secondary)] transition-colors hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] max-sm:size-11"
                    >
                      <Link2Icon className="size-3.5" />
                    </button>
                  </div>
                </>
              )}
            </div>

            {/* 按需展开的当前层筛选栏 */}
            {filterOpen && !pasteOpen && (
              <div className="flex shrink-0 items-center gap-2 border-b border-[var(--office-hairline)] bg-[var(--office-card-warm)] px-3.5 py-1.5">
                <SearchIcon className="size-3.5 shrink-0 text-[var(--office-fg-muted)]" />
                <input
                  ref={filterInputRef}
                  value={filterQuery}
                  onChange={(e) => setFilterQuery(e.target.value)}
                  placeholder="筛选当前文件夹名称…"
                  aria-label="筛选当前文件夹名称"
                  className="h-7 min-w-0 flex-1 bg-transparent text-xs text-[var(--office-fg)] outline-none placeholder:text-[var(--office-fg-muted)] max-sm:min-h-[44px]"
                />
                {filterQuery && (
                  <button
                    type="button"
                    aria-label="清空筛选"
                    onClick={() => setFilterQuery("")}
                    className="inline-flex size-6 shrink-0 items-center justify-center rounded-[10px] text-[var(--office-fg-muted)] hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] max-sm:size-11"
                  >
                    <XIcon className="size-3" />
                  </button>
                )}
              </div>
            )}

            {/* 内联温和错误提示（粘贴非法路径/系统受保护目录/绑定失败，保留原列表不清空） */}
            {inlineAlert && (
              <div
                role="alert"
                className="mx-3 mt-2.5 flex shrink-0 items-start gap-2 rounded-[10px] bg-[var(--destructive-soft)] px-3 py-2 text-xs text-[var(--destructive-foreground)]"
              >
                <AlertCircleIcon className="mt-0.5 size-3.5 shrink-0" />
                <span className="min-w-0 flex-1 leading-relaxed">{inlineAlert}</span>
                <button
                  type="button"
                  aria-label="关闭提示"
                  onClick={() => setInlineAlert("")}
                  className="inline-flex size-5 shrink-0 items-center justify-center rounded-md opacity-75 hover:opacity-100 max-sm:size-11"
                >
                  <XIcon className="size-3" />
                </button>
              </div>
            )}

            {/* 目录列表主滚动区（8~10 行业务目录舒展视野） */}
            <div
              role="listbox"
              aria-label="子文件夹列表"
              className="min-h-0 flex-1 overflow-y-auto px-2.5 py-2"
              onClick={(e) => {
                if (e.target === e.currentTarget) setSelectedDirPath("")
              }}
            >
              {loading && !browse ? (
                <div className="flex h-full min-h-[200px] items-center justify-center gap-2 text-xs text-[var(--office-fg-muted)]">
                  <Spinner className="size-4" />
                  <span>正在读取文件夹…</span>
                </div>
              ) : browseError ? (
                <div className="flex h-full min-h-[200px] flex-col items-center justify-center gap-3 px-6 text-center">
                  <AlertCircleIcon className="size-6 text-[var(--office-fg-muted)]" />
                  <p className="max-w-xs text-xs leading-relaxed text-[var(--office-fg-secondary)]">
                    {browseError}
                  </p>
                  {browse?.parentPath && (
                    <button
                      type="button"
                      onClick={() => navigateToPath(browse.parentPath!)}
                      className="inline-flex h-8 items-center gap-1.5 rounded-[10px] bg-[var(--office-secondary)] px-3.5 text-xs font-medium text-[var(--office-fg)] hover:bg-[var(--office-hover)] max-sm:min-h-[44px]"
                    >
                      <ArrowUpIcon className="size-3.5" />
                      <span>返回上一级</span>
                    </button>
                  )}
                </div>
              ) : visibleDirs.length === 0 ? (
                <div className="flex h-full min-h-[200px] flex-col items-center justify-center gap-2.5 px-6 text-center">
                  <span className="inline-flex size-10 items-center justify-center rounded-2xl bg-[var(--office-muted)] text-[var(--office-fg-muted)]">
                    <FolderOpenIcon className="size-5" />
                  </span>
                  {filterQuery.trim() ? (
                    <>
                      <p className="text-xs font-medium text-[var(--office-fg)]">
                        没有名称包含「{filterQuery.trim()}」的文件夹
                      </p>
                      <button
                        type="button"
                        onClick={() => setFilterQuery("")}
                        className="inline-flex h-8 items-center rounded-[10px] bg-[var(--office-secondary)] px-3.5 text-xs font-medium text-[var(--office-fg)] hover:bg-[var(--office-hover)] max-sm:min-h-[44px]"
                      >
                        清空筛选
                      </button>
                    </>
                  ) : browse && browse.currentFileCount > 0 ? (
                    <>
                      <p className="text-[13px] font-medium text-[var(--office-fg)]">
                        这里没有更深层的子文件夹
                      </p>
                      <p className="max-w-xs text-xs leading-relaxed text-[var(--office-fg-muted)] tabular-nums">
                        当前文件夹内含 <strong className="font-semibold text-[var(--office-fg-secondary)]">{browse.currentFileCount}</strong> 份可浏览文件，可直接点击下方按钮添加。
                      </p>
                    </>
                  ) : browse && !browse.canBindCurrent ? (
                    <>
                      <p className="text-[13px] font-medium text-[var(--office-fg)]">
                        暂无子文件夹
                      </p>
                      <p className="max-w-xs text-xs leading-relaxed text-[var(--office-fg-muted)]">
                        该位置下暂无子文件夹，请切换左侧其他常用位置或粘贴具体路径。
                      </p>
                    </>
                  ) : (
                    <>
                      <p className="text-[13px] font-medium text-[var(--office-fg)]">
                        这个文件夹目前是空的
                      </p>
                      <p className="max-w-xs text-xs leading-relaxed text-[var(--office-fg-muted)]">
                        仍可添加，后续放入文件即可直接查看。
                      </p>
                    </>
                  )}
                </div>
              ) : (
                <div className={cn("flex flex-col gap-0.5", loading && "opacity-60")}>
                  {visibleDirs.map((dir) => {
                    const selected = selectedDirPath === dir.path
                    return (
                      <div
                        key={dir.path}
                        role="option"
                        aria-selected={selected}
                        onClick={() => setSelectedDirPath(dir.path)}
                        onDoubleClick={() => navigateToPath(dir.path)}
                        className={cn(
                          "group relative flex min-h-[40px] cursor-pointer items-center justify-between gap-2 rounded-[10px] px-2.5 transition-colors select-none max-sm:min-h-[48px]",
                          selected
                            ? "bg-[var(--office-vermilion-tint)] text-[var(--office-fg)] shadow-[inset_2.5px_0_0_var(--office-vermilion)]"
                            : "text-[var(--office-fg)] hover:bg-[var(--office-muted)]/75"
                        )}
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-2.5">
                          <span
                            aria-hidden="true"
                            className="inline-flex size-[26px] shrink-0 items-center justify-center rounded-md bg-[var(--office-muted)] text-[var(--office-fg-secondary)]"
                          >
                            <FolderIcon className="size-3.5" />
                          </span>
                          <span className="truncate text-[13.5px] font-medium">
                            {dir.name}
                          </span>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          {dir.alreadyBound && (
                            <span className="text-[11.5px] text-[var(--office-fg-muted)]">
                              已添加
                            </span>
                          )}
                          <button
                            type="button"
                            aria-label={`进入 ${dir.name}`}
                            title={`进入 ${dir.name}`}
                            onClick={(e) => {
                              e.stopPropagation()
                              navigateToPath(dir.path)
                            }}
                            className="inline-flex size-[30px] shrink-0 items-center justify-center rounded-[10px] text-[var(--office-fg-muted)] transition-colors hover:bg-[var(--office-hover)] hover:text-[var(--office-fg)] max-sm:size-11"
                          >
                            <ChevronRightIcon className="size-4" />
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>

            {/* 当前目录轻状态条（0 额外 IO 展示 currentFileCount / 中转容器提示 / 数量预警） */}
            {statusNotice && (
              <div
                className={cn(
                  "flex min-h-[34px] shrink-0 items-center border-t border-[var(--office-hairline)] bg-[var(--office-card-warm)] px-4 py-1.5 text-xs tabular-nums",
                  statusNotice.tone === "warning"
                    ? "text-[var(--warning-foreground)]"
                    : "text-[var(--office-fg-muted)]"
                )}
              >
                {statusNotice.text}
              </div>
            )}
          </div>
        </div>

        {/* 底栏（桌面单行、移动两行叠放：显示名称 + 取消 + 全弹窗唯一实底主钮） */}
        <div className="flex shrink-0 flex-col gap-2.5 border-t border-[var(--office-hairline)] bg-[var(--office-card)] px-4 py-3 sm:min-h-[64px] sm:flex-row sm:items-center sm:gap-3">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <label
              htmlFor="office-folder-alias-input"
              className="shrink-0 text-xs text-[var(--office-fg-muted)]"
            >
              显示名称
            </label>
            <input
              id="office-folder-alias-input"
              value={alias}
              maxLength={40}
              disabled={!target || target.alreadyBound || !target.canBind || reachedLimit}
              onChange={(e) => {
                const next = e.target.value
                setAlias(next)
                setAliasEdited(next.trim().length > 0)
              }}
              placeholder={target?.name || "自动使用文件夹名"}
              className="h-9 min-w-0 flex-1 rounded-[10px] bg-[var(--office-muted)] px-3 text-[13px] text-[var(--office-fg)] outline-none placeholder:text-[var(--office-fg-muted)] focus-visible:ring-2 focus-visible:ring-[var(--ring)] disabled:opacity-55 max-sm:min-h-[44px]"
            />
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              disabled={submitting}
              onClick={() => onOpenChange(false)}
              className="inline-flex h-9 shrink-0 items-center justify-center rounded-[10px] bg-[var(--office-muted)] px-3.5 text-xs font-medium text-[var(--office-fg)] transition-colors hover:bg-[var(--office-hover)] disabled:opacity-50 max-sm:min-h-[44px] max-sm:px-4"
            >
              取消
            </button>
            <button
              type="button"
              disabled={primaryAction.disabled}
              onClick={() => void handleConfirm()}
              className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-full bg-[var(--office-primary)] px-4 text-xs font-semibold text-[var(--office-primary-fg)] transition-opacity hover:opacity-90 disabled:opacity-45 max-sm:min-h-[44px] max-sm:flex-1"
            >
              {submitting && <Spinner className="size-3.5" />}
              <span className="truncate">{primaryAction.label}</span>
            </button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
