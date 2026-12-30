import * as React from "react"
import {
  ChevronLeftIcon,
  CornerUpLeftIcon,
  DownloadIcon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  XIcon,
} from "lucide-react"
import { BotGroupFilesSheet, triggerBotGroupFileDownload } from "@/components/botgroup-files-sheet"
import { triggerBlobDownload } from "@/components/entity-files-sheet"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet"
import { toast } from "@/components/ui/toast"
import { useI18n } from "@/lib/i18n"
import type { CuratedGroupFileItem } from "@/lib/botgroup-curated-files-api"
import { useCuratedFiles } from "./use-curated-files"
import {
  formatCuratedFileSource,
  buildCuratedFileQuotePrompt,
  formatCuratedFileSize,
  formatCuratedFileTime,
  matchCuratedFileTarget,
} from "@/components/plugins/botgroup-curated-files-helpers"
import { BotGroupCuratedFileList } from "@/components/plugins/botgroup-curated-file-list"
import { BotGroupCuratedFileStage } from "@/components/plugins/botgroup-curated-file-stage"
import { downloadOfficeDeliverableBlob } from "@/office/office-sprint2-api"
import { cn } from "@/lib/utils"

export interface BotGroupCuratedInitialTarget {
  artifactId?: string
  fileName?: string
  relativePath?: string
  autoEnterPrecision?: boolean
}

export interface BotGroupCuratedFilesDrawerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  groupId: string
  groupName: string
  workspacePath?: string
  initialTarget?: BotGroupCuratedInitialTarget | null
  onOpenFileLink?: (href: string, label: string) => void
  onFillGroupPrompt?: (prompt: string) => void
}

export default function BotGroupCuratedFilesDrawer(props: BotGroupCuratedFilesDrawerProps) {
  return props.open ? <Workbench key={props.groupId} {...props} /> : null
}

function Workbench({
  open,
  onOpenChange,
  groupId,
  groupName,
  workspacePath,
  initialTarget,
  onOpenFileLink,
  onFillGroupPrompt,
}: BotGroupCuratedFilesDrawerProps) {
  const [viewMode, setViewMode] = React.useState<"curated" | "tree">("curated")
  const { t } = useI18n()
  const files = useCuratedFiles(groupId)
  const { page, filters, status, setFilters } = files
  const [selectedId, setSelectedId] = React.useState("")
  const [mobilePreview, setMobilePreview] = React.useState(false)
  const [railCollapsed, setRailCollapsed] = React.useState(false)
  const [treeMounted, setTreeMounted] = React.useState(false)
  const [toolbar, setToolbar] = React.useState<HTMLDivElement | null>(null)
  const [autoEnterPrecision, setAutoEnterPrecision] = React.useState(false)
  const [precisionActive, setPrecisionActive] = React.useState(false)
  const [pendingAction, setPendingAction] = React.useState<(() => void) | null>(null)
  const [revision, resetStage] = React.useReducer((n) => n + 1, 0)
  const search = React.useRef<HTMLInputElement>(null)
  const stageActions = React.useRef<HTMLDivElement>(null)
  const rail = React.useRef<HTMLElement>(null)
  const treeGuard = React.useRef<() => boolean>(null)
  const consumedTargetRef = React.useRef(false)
  const [wide, setWide] = React.useState(() => window.matchMedia("(min-width: 1024px)").matches)
  React.useEffect(() => {
    const media = window.matchMedia("(min-width: 1024px)")
    const change = () => setWide(media.matches)
    media.addEventListener("change", change)
    return () => media.removeEventListener("change", change)
  }, [])
  const tree = viewMode === "tree"
  const items = page?.items
  const selected = React.useMemo(
    () => items?.find((item) => item.id === selectedId) ?? items?.[0],
    [items, selectedId]
  )
  const detail = Boolean(selected && (wide || mobilePreview || precisionActive))
  const hideList = wide ? railCollapsed && detail : detail

  React.useLayoutEffect(() => {
    if (!items || consumedTargetRef.current) return
    consumedTargetRef.current = true
    const hit = initialTarget && matchCuratedFileTarget(items, initialTarget)
    if (hit) {
      setSelectedId(hit.id)
      requestAnimationFrame(() =>
        rail.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest" })
      )
      setMobilePreview(true)
      setAutoEnterPrecision(Boolean(initialTarget?.autoEnterPrecision))
    }
  }, [initialTarget, items])

  function runGuarded(action: () => void) {
    if (precisionActive) setPendingAction(() => action)
    else action()
  }
  function close() {
    runGuarded(() => {
      if (!treeGuard.current || treeGuard.current()) onOpenChange(false)
    })
  }
  function refresh() {
    runGuarded(() => {
      resetStage()
      files.reload()
    })
  }
  function openTree() {
    runGuarded(() => {
      setTreeMounted(true)
      setViewMode("tree")
    })
  }
  function choose(item: CuratedGroupFileItem) {
    if (item.id === selected?.id) return setMobilePreview(true)
    runGuarded(() => {
      setAutoEnterPrecision(false)
      setSelectedId(item.id)
      setMobilePreview(true)
    })
  }
  function handleKeys(e: React.KeyboardEvent) {
    if (
      !e.currentTarget.contains(e.target as Node) ||
      pendingAction ||
      tree ||
      e.nativeEvent.isComposing ||
      e.defaultPrevented ||
      e.ctrlKey ||
      e.metaKey
    )
      return
    const target = e.target as HTMLElement
    if (e.key === "Escape" && (precisionActive || filters.query || (!wide && detail))) {
      e.preventDefault()
      e.stopPropagation()
      runGuarded(() => {
        if (precisionActive) return
        if (filters.query) setFilters({ ...filters, query: "" })
        else setMobilePreview(false)
      })
      return
    }
    if (target.closest("input, textarea, [contenteditable=true]")) return
    if (e.key === "/") {
      e.preventDefault()
      runGuarded(() => {
        setRailCollapsed(false)
        setMobilePreview(false)
        requestAnimationFrame(() => search.current?.focus())
      })
      return
    }
    if (
      !items?.length ||
      !wide ||
      (!e.altKey && target.closest("section") && !rail.current?.contains(target))
    )
      return
    const row = target.closest<HTMLElement>("[data-file-row]")
    if (e.key === "Enter" && row) {
      e.preventDefault()
      const item = items.find((it) => it.id === row.dataset.fileRow)
      if (item) choose(item)
      stageActions.current?.focus()
      return
    }
    const delta =
      e.key === "ArrowDown" || (e.altKey && e.key === "]")
        ? 1
        : e.key === "ArrowUp" || (e.altKey && e.key === "[")
          ? -1
          : 0
    if (!delta) return
    e.preventDefault()
    const index = items.findIndex((it) => it.id === selected?.id) + delta
    if (!items[index]) return
    runGuarded(() => {
      setSelectedId(items[index].id)
      setAutoEnterPrecision(false)
      const button = rail.current?.querySelectorAll<HTMLButtonElement>("[data-file-row]")[index]
      button?.focus({ preventScroll: true })
      button?.scrollIntoView({ block: "nearest" })
    })
  }

  const handleDownload = async (item: CuratedGroupFileItem) => {
    try {
      if (item.scope && item.relativePath) {
        await triggerBotGroupFileDownload(groupId, item.scope, item.relativePath, item.fileName)
        return
      }
      if (item.artifactId) {
        const blob = await downloadOfficeDeliverableBlob(item.artifactId)
        triggerBlobDownload(blob, item.fileName)
      }
    } catch {
      toast.add({ title: "下载原件失败，请稍后重试", type: "warning" })
    }
  }

  const handleQuoteToGroup = (prompt: string) => {
    if (treeGuard.current && !treeGuard.current()) return
    onFillGroupPrompt?.(prompt)
    toast.add({ title: "已填入群聊输入框", type: "success" })
    setPrecisionActive(false)
    onOpenChange(false)
  }

  const handleApplyPrecisionEdit = (payload: { prompt: string; summary: string }) => {
    if (treeGuard.current && !treeGuard.current()) return false
    onFillGroupPrompt?.(payload.prompt)
    toast.add({ title: "已将标记修改意见填入输入框", type: "success" })
    setPrecisionActive(false)
    onOpenChange(false)
    return true
  }

  const quote = (item: CuratedGroupFileItem) =>
    runGuarded(() => handleQuoteToGroup(buildCuratedFileQuotePrompt(item)))
  const icon =
    "inline-grid size-8 shrink-0 place-items-center rounded-[var(--rc-radius-shell-item)] hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring max-sm:size-11"
  return (
    <>
      <Sheet
        open={open}
        onOpenChange={(next) => {
          if (!next && !pendingAction) close()
        }}
      >
        <SheetContent
          disableBlur
          side="right"
          showCloseButton={false}
          onKeyDownCapture={handleKeys}
          className="flex w-full flex-col gap-0 overflow-hidden bg-background p-0 text-foreground sm:max-w-[min(980px,calc(100vw-20px))] xl:max-w-[1120px]"
        >
          <header className="grid h-16 shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 bg-[var(--trail-drawer-bg)] px-5 max-sm:grid-cols-[minmax(0,1fr)_auto_auto] max-sm:gap-1 max-sm:px-2">
            <div className="flex min-w-0 items-center gap-1">
              {!tree && wide && (
                <button
                  className={icon}
                  aria-expanded={!hideList}
                  aria-label={t(hideList ? "展开文件列表" : "收起文件列表")}
                  onClick={() => setRailCollapsed(!hideList)}
                >
                  {hideList ? (
                    <PanelLeftOpenIcon className="size-4" />
                  ) : (
                    <PanelLeftCloseIcon className="size-4" />
                  )}
                </button>
              )}
              {!tree && !wide && detail && (
                <button
                  className="flex min-h-11 min-w-0 items-center text-xs"
                  aria-label={t("全部文件")}
                  onClick={() => runGuarded(() => setMobilePreview(false))}
                >
                  <ChevronLeftIcon className="size-4 shrink-0" />
                  <span className="truncate">{t("全部文件")}</span>
                </button>
              )}
              <SheetTitle
                className={cn("truncate text-sm font-semibold", !tree && !wide && detail && "sr-only")}
              >
                {t("群文件")}
              </SheetTitle>
              <span className="hidden font-mono text-xs text-muted-foreground tabular-nums sm:inline">
                {page?.sourceCounts?.all ?? page?.counts.all}
              </span>
            </div>
            <div className="flex rounded-[var(--rc-radius-shell-item)] bg-muted/80 p-0.5">
              {(["curated", "tree"] as const).map((mode) => (
                <button
                  key={mode}
                  aria-pressed={mode === viewMode}
                  onClick={() => {
                    if (mode !== viewMode) {
                      if (mode === "tree") openTree()
                      else setViewMode("curated")
                    }
                  }}
                  className="h-7 rounded-[calc(var(--rc-radius-shell-item)-2px)] px-3 text-xs whitespace-nowrap aria-pressed:bg-card aria-pressed:font-semibold aria-pressed:shadow-sm max-sm:min-h-11 max-sm:px-2 dark:aria-pressed:bg-secondary/95"
                >
                  {t(mode === "tree" ? "目录树" : "自动整理")}
                </button>
              ))}
            </div>
            <div className="flex justify-end">
              <button className={icon} onClick={close} aria-label={t("关闭群文件")}>
                <XIcon className="size-4" />
              </button>
            </div>
          </header>
          {treeMounted && (
            <div className={tree ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
              <BotGroupFilesSheet
                open
                embeddedCloseGuard={treeGuard}
                groupId={groupId}
                groupName={groupName}
                workspacePath={workspacePath}
                onOpenFileLink={onOpenFileLink}
                onOpenChange={(next) => {
                  if (!next) close()
                }}
              />
            </div>
          )}
          <div className={tree ? "hidden" : "flex min-h-0 flex-1 overflow-hidden"}>
            <aside
              ref={rail}
              className={cn(
                "min-h-0 w-full shrink-0 flex-col bg-[var(--trail-drawer-rail-bg)] lg:w-[360px]",
                hideList ? "hidden" : "flex"
              )}
            >
              <BotGroupCuratedFileList
                files={files}
                groupId={groupId}
                search={search}
                selected={detail ? selected?.id : undefined}
                onFilter={(next) =>
                  runGuarded(() => {
                    setAutoEnterPrecision(false)
                    setFilters(next)
                  })
                }
                onSelect={choose}
                onTree={openTree}
                onDownload={handleDownload}
                onQuote={quote}
              />
            </aside>
            {detail && selected ? (
              <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
                <div
                  ref={stageActions}
                  tabIndex={-1}
                  className="flex h-[50px] shrink-0 items-center gap-1.5 bg-[var(--trail-drawer-surface)] px-3 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset max-sm:gap-0 max-sm:px-1"
                >
                  <div className="min-w-0 flex-1" title={selected.fileName}>
                    <div data-i18n-ignore="true" className="truncate text-[13.5px] font-semibold">
                      {selected.fileName}
                    </div>
                    <div className="truncate font-mono text-[11px] text-muted-foreground tabular-nums">
                      {[
                        t(formatCuratedFileSource(selected.source)),
                        selected.ownerName,
                        formatCuratedFileTime(selected.updatedAt),
                        formatCuratedFileSize(selected.sizeBytes),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </div>
                  </div>
                  <div ref={setToolbar} className="flex min-w-0 shrink-0 items-center gap-1 max-sm:gap-0" />
                  <button
                    className={cn(
                      icon,
                      "bg-secondary sm:flex sm:w-auto sm:items-center sm:gap-1 sm:px-2.5 sm:text-xs"
                    )}
                    aria-label={t("引用到群聊")}
                    onClick={() => quote(selected)}
                  >
                    <CornerUpLeftIcon className="size-4" />
                    <span className="hidden sm:inline">{t("引用")}</span>
                  </button>
                  <button
                    className={cn(icon, "bg-secondary")}
                    aria-label={t("下载原件")}
                    title={t("下载原件")}
                    onClick={() => handleDownload(selected)}
                  >
                    <DownloadIcon className="size-4" />
                  </button>
                </div>
                <BotGroupCuratedFileStage
                  key={selected.id + ":" + revision}
                  toolbar={toolbar}
                  disablePrecision={status === "loading"}
                  groupId={groupId}
                  item={selected}
                  autoEnterPrecision={autoEnterPrecision && selected.id === selectedId}
                  onDeliverableEnsured={(id, result) =>
                    files.setPage(
                      (prev) =>
                        prev && {
                          ...prev,
                          items: prev.items.map((item) =>
                            item.id === id
                              ? {
                                  ...item,
                                  artifactId: result.artifactId,
                                  versionLabel: result.versionLabel || item.versionLabel,
                                }
                              : item
                          ),
                        }
                    )
                  }
                  onPrecisionActiveChange={setPrecisionActive}
                  onDownload={handleDownload}
                  onQuoteToGroup={(prompt) => runGuarded(() => handleQuoteToGroup(prompt))}
                  onApplyPrecisionEdit={handleApplyPrecisionEdit}
                  onRefreshList={refresh}
                />
              </section>
            ) : (
              wide && (
                <div className="grid min-w-0 flex-1 place-items-center text-sm text-muted-foreground">
                  {status === "loading" ? (
                    <div className="h-3/4 w-3/4 rounded-xl bg-muted motion-safe:animate-pulse" />
                  ) : (
                    t("未选择文件")
                  )}
                </div>
              )
            )}
          </div>
        </SheetContent>
      </Sheet>

      {/* 「放弃当前标记？」实底零毛玻璃确认框 */}
      <Dialog
        open={pendingAction !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setPendingAction(null)
        }}
      >
        <DialogContent
          disableBlur
          showCloseButton={false}
          className="w-[min(392px,calc(100vw-2rem))] rounded-[var(--radius-2xl)] border-0 p-5 text-foreground"
        >
          <DialogHeader className="gap-0">
            <DialogTitle className="text-[15px] font-semibold">放弃当前标记？</DialogTitle>
            <DialogDescription className="mt-2 text-[13px] leading-relaxed text-muted-foreground">
              当前画布有未发送的修改标记，离开后将不会保留。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="mt-5 flex-row items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setPendingAction(null)}
              className="inline-flex h-9 items-center justify-center rounded-[10px] bg-secondary px-4 text-xs font-medium text-foreground hover:bg-accent max-sm:min-h-[44px]"
            >
              继续编辑
            </button>
            <button
              type="button"
              onClick={() => {
                const act = pendingAction
                setPendingAction(null)
                setAutoEnterPrecision(false)
                resetStage()
                setPrecisionActive(false)
                act?.()
              }}
              className="office-danger-solid inline-flex h-9 items-center justify-center rounded-full px-4 text-xs font-semibold hover:opacity-90 max-sm:min-h-[44px]"
            >
              放弃并离开
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
