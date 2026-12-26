import * as React from "react"
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  DownloadIcon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  PenToolIcon,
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
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { toast } from "@/components/ui/toast"
import {
  listBotGroupCuratedFiles,
  type CuratedGroupFileCategory,
  type CuratedGroupFileCounts,
  type CuratedGroupFileItem,
} from "@/lib/botgroup-curated-files-api"
import {
  buildCuratedFileQuotePrompt,
  formatCuratedFileSize,
  formatCuratedFileTime,
  matchCuratedFileTarget,
} from "@/components/plugins/botgroup-curated-files-helpers"
import {
  BotGroupCuratedFileList,
  CuratedFileTypeIcon,
} from "@/components/plugins/botgroup-curated-file-list"
import { BotGroupCuratedFileStage } from "@/components/plugins/botgroup-curated-file-stage"
import { downloadOfficeDeliverableBlob } from "@/office/office-sprint2-api"
import { cn } from "@/lib/utils"

const EMPTY_COUNTS: CuratedGroupFileCounts = {
  all: 0,
  image: 0,
  ppt: 0,
  doc: 0,
  sheet: 0,
  web: 0,
  other: 0,
}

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

/**
 * 内建插件 builtin.office-preview 协作群文件增强宽抽屉（全量懒加载，未开启时 0 KB）：
 * - 顶部双视图分段：自动整理（默认）/ 目录树（一键切原生 BotGroupFilesSheet）
 * - 桌面查看态：240px 可收起导轨 + 高清预览精修舞台（支持 Alt+[/] 切文件）
 * - 375px 移动端：两级主从钻取 + 底部固定 44px 操作条
 * - 未提交标记切文件/切 Tab/关抽屉实底确认防误触（零毛玻璃）
 */
export default function BotGroupCuratedFilesDrawer({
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
  const [category, setCategory] = React.useState<CuratedGroupFileCategory>("all")
  const [query, setQuery] = React.useState("")
  const [items, setItems] = React.useState<CuratedGroupFileItem[]>([])
  const [counts, setCounts] = React.useState<CuratedGroupFileCounts>(EMPTY_COUNTS)
  const [nextCursor, setNextCursor] = React.useState<string | null>(null)
  const [loading, setLoading] = React.useState(false)
  const [loadingMore, setLoadingMore] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const [refreshNonce, setRefreshNonce] = React.useState(0)

  const [selectedId, setSelectedId] = React.useState<string | null>(null)
  const [autoEnterPrecision, setAutoEnterPrecision] = React.useState(false)
  const [railCollapsed, setRailCollapsed] = React.useState(false)
  const [precisionActive, setPrecisionActive] = React.useState(false)
  const [pendingAction, setPendingAction] = React.useState<(() => void) | null>(null)
  const consumedTargetRef = React.useRef<BotGroupCuratedInitialTarget | null>(null)

  React.useEffect(() => {
    if (!open) {
      consumedTargetRef.current = null
    }
  }, [open])

  // 切群时重置抽屉状态
  React.useEffect(() => {
    setSelectedId(null)
    setCategory("all")
    setQuery("")
    setViewMode("curated")
    setPrecisionActive(false)
    setPendingAction(null)
  }, [groupId])

  // 打开抽屉时按 category + q 拉取自动整理列表
  React.useEffect(() => {
    if (!open || viewMode !== "curated") return
    const controller = new AbortController()
    const debounceMs = query.trim() ? 180 : 0
    const timer = window.setTimeout(() => {
      setLoading(true)
      setError(null)
      void listBotGroupCuratedFiles(groupId, {
        category,
        q: query,
        limit: 50,
        signal: controller.signal,
      })
        .then((resp) => {
          if (controller.signal.aborted) return
          const nextItems = Array.isArray(resp.items) ? resp.items : []
          setItems(nextItems)
          setCounts(resp.counts ?? EMPTY_COUNTS)
          setNextCursor(resp.nextCursor ?? null)
          if (initialTarget && consumedTargetRef.current !== initialTarget) {
            const hit = matchCuratedFileTarget(nextItems, initialTarget)
            consumedTargetRef.current = initialTarget
            if (hit) {
              setSelectedId(hit.id)
              setAutoEnterPrecision(Boolean(initialTarget.autoEnterPrecision))
            }
          }
        })
        .catch((err) => {
          if (controller.signal.aborted) return
          setError(err instanceof Error ? err.message : "加载群文件列表失败，请稍后重试")
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false)
        })
    }, debounceMs)

    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [category, groupId, initialTarget, open, query, refreshNonce, viewMode])

  const selectedIndex = React.useMemo(
    () => (selectedId ? items.findIndex((i) => i.id === selectedId) : -1),
    [items, selectedId]
  )
  const selectedItem = selectedIndex >= 0 ? items[selectedIndex] ?? null : null

  const runGuarded = React.useCallback(
    (action: () => void) => {
      if (precisionActive) {
        setPendingAction(() => action)
        return
      }
      action()
    },
    [precisionActive]
  )

  const handleCloseDrawer = React.useCallback(() => {
    runGuarded(() => {
      setSelectedId(null)
      setViewMode("curated")
      onOpenChange(false)
    })
  }, [onOpenChange, runGuarded])

  // 桌面快捷键 Alt+[ / Alt+] 上下快速切文件
  React.useEffect(() => {
    if (!open || viewMode !== "curated" || !selectedItem || items.length <= 1) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.altKey || e.metaKey || e.ctrlKey) return
      if (e.key !== "[" && e.key !== "]") return
      const target = e.target as HTMLElement | null
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return
      }
      const nextIdx = e.key === "[" ? selectedIndex - 1 : selectedIndex + 1
      const nextItem = items[nextIdx]
      if (!nextItem) return
      e.preventDefault()
      runGuarded(() => {
        setAutoEnterPrecision(false)
        setSelectedId(nextItem.id)
      })
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [items, open, runGuarded, selectedIndex, selectedItem, viewMode])

  const handleLoadMore = async () => {
    if (!nextCursor || loadingMore) return
    setLoadingMore(true)
    try {
      const resp = await listBotGroupCuratedFiles(groupId, {
        category,
        q: query,
        limit: 50,
        cursor: nextCursor,
      })
      const appended = Array.isArray(resp.items) ? resp.items : []
      setItems((prev) => {
        const seen = new Set(prev.map((i) => i.id))
        return [...prev, ...appended.filter((i) => !seen.has(i.id))]
      })
      setNextCursor(resp.nextCursor ?? null)
    } catch {
      toast.add({ title: "加载更多文件失败，请稍后重试", type: "warning" })
    } finally {
      setLoadingMore(false)
    }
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
    onFillGroupPrompt?.(prompt)
    toast.add({ title: "已填入群聊输入框", type: "success" })
    setPrecisionActive(false)
    onOpenChange(false)
  }

  const handleApplyPrecisionEdit = (payload: { prompt: string; summary: string }) => {
    onFillGroupPrompt?.(payload.prompt)
    toast.add({ title: "已将标记修改意见填入输入框", type: "success" })
    setPrecisionActive(false)
    onOpenChange(false)
  }

  // 当切换至「目录树」Tab 时直接复用原生 BotGroupFilesSheet，保留完整工作区/交付物/群附件与上传能力
  if (open && viewMode === "tree") {
    return (
      <BotGroupFilesSheet
        open={open}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setViewMode("curated")
            onOpenChange(false)
          }
        }}
        groupId={groupId}
        groupName={groupName}
        workspacePath={workspacePath}
        onOpenFileLink={onOpenFileLink}
      />
    )
  }

  const hasPrev = selectedIndex > 0
  const hasNext = selectedIndex >= 0 && selectedIndex < items.length - 1

  const primaryActionLabel = selectedItem
    ? selectedItem.canPrecisionEdit
      ? "标记修改"
      : selectedItem.category === "doc" || selectedItem.category === "sheet"
        ? "引用修改"
        : "引用到群聊"
    : ""

  const handlePrimaryStageAction = () => {
    if (!selectedItem) return
    if (selectedItem.canPrecisionEdit && selectedItem.category === "image") {
      setAutoEnterPrecision(true)
      return
    }
    handleQuoteToGroup(buildCuratedFileQuotePrompt(selectedItem))
  }

  return (
    <>
      <Sheet
        open={open}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) handleCloseDrawer()
        }}
      >
        <SheetContent
          disableBlur
          side="right"
          showCloseButton={false}
          className="flex w-full flex-col gap-0 overflow-hidden bg-[var(--office-bg,var(--background))] p-0 text-[var(--office-fg,var(--foreground))] shadow-[var(--office-shadow-lift)] sm:max-w-[960px] xl:max-w-[1080px]"
        >
          <SheetHeader className="sr-only">
            <SheetTitle>群文件</SheetTitle>
            <SheetDescription>查看自动整理的群文件并进行高清预览与标记修改</SheetDescription>
          </SheetHeader>

          {/* 顶部双视图头部条（min-h-56px） */}
          <div className="flex min-h-[56px] shrink-0 items-center justify-between gap-2 border-b border-[var(--office-hairline,var(--border))] bg-[var(--office-card,var(--card))] px-4 py-2.5 max-sm:px-3">
            <div className="flex min-w-0 items-center gap-2">
              {selectedItem ? (
                <button
                  type="button"
                  onClick={() =>
                    runGuarded(() => {
                      setAutoEnterPrecision(false)
                      setSelectedId(null)
                    })
                  }
                  className="inline-flex h-8 items-center gap-1 rounded-[9px] px-2 text-xs font-medium text-[var(--office-fg-secondary,var(--muted-foreground))] transition-colors hover:bg-[var(--office-muted,var(--muted))] hover:text-[var(--office-fg,var(--foreground))] max-sm:min-h-[44px]"
                >
                  <ChevronLeftIcon className="size-4" />
                  <span>全部文件</span>
                </button>
              ) : (
                <div className="flex items-baseline gap-2">
                  <span className="text-sm font-semibold">群文件</span>
                  {counts.all > 0 && (
                    <span className="font-mono text-[11.5px] text-[var(--office-fg-muted,var(--muted-foreground))] tabular-nums">
                      {counts.all}
                    </span>
                  )}
                </div>
              )}
            </div>

            {/* 中间双视图分段：自动整理（默认）/ 目录树 */}
            <div
              role="tablist"
              aria-label="群文件视图模式"
              className="inline-flex items-center rounded-[10px] bg-[var(--office-muted,var(--muted))] p-0.5"
            >
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === "curated"}
                onClick={() => setViewMode("curated")}
                className="inline-flex h-7 items-center rounded-[8px] bg-[var(--office-seg-active,var(--card))] px-3 text-xs font-semibold text-[var(--office-fg,var(--foreground))] shadow-2xs max-sm:min-h-[38px]"
              >
                自动整理
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={false}
                onClick={() => runGuarded(() => setViewMode("tree"))}
                className="inline-flex h-7 items-center rounded-[8px] px-3 text-xs font-medium text-[var(--office-fg-secondary,var(--muted-foreground))] transition-colors hover:text-[var(--office-fg,var(--foreground))] max-sm:min-h-[38px]"
              >
                目录树
              </button>
            </div>

            <button
              type="button"
              aria-label="关闭群文件"
              onClick={handleCloseDrawer}
              className="inline-flex size-8 shrink-0 items-center justify-center rounded-[9px] text-[var(--office-fg-secondary,var(--muted-foreground))] transition-colors hover:bg-[var(--office-muted,var(--muted))] hover:text-[var(--office-fg,var(--foreground))] max-sm:size-11"
            >
              <XIcon className="size-4" />
            </button>
          </div>

          {/* 主体区：列表态 vs 桌面 240px 可收起导轨 + 预览舞台态 */}
          {!selectedItem ? (
            <BotGroupCuratedFileList
              groupId={groupId}
              items={items}
              counts={counts}
              loading={loading}
              error={error}
              category={category}
              query={query}
              hasMore={Boolean(nextCursor)}
              loadingMore={loadingMore}
              hasWorkspace={Boolean(workspacePath)}
              onCategoryChange={setCategory}
              onQueryChange={setQuery}
              onClearFilters={() => {
                setCategory("all")
                setQuery("")
              }}
              onRefresh={() => setRefreshNonce((n) => n + 1)}
              onLoadMore={() => void handleLoadMore()}
              onOpenTree={() => setViewMode("tree")}
              onSelectFile={(item) => {
                setAutoEnterPrecision(false)
                setSelectedId(item.id)
              }}
              onQuoteFile={(item) => handleQuoteToGroup(buildCuratedFileQuotePrompt(item))}
              onDownloadFile={(item) => void handleDownload(item)}
            />
          ) : (
            <div className="flex min-h-0 flex-1 overflow-hidden">
              {/* 桌面左侧 240px 可收起导轨（严禁 transition: width） */}
              {!railCollapsed && (
                <aside
                  aria-label="群文件列表导轨"
                  className="hidden w-[240px] shrink-0 flex-col border-r border-[var(--office-hairline,var(--border))] bg-[var(--office-sidebar,var(--sidebar))] lg:flex"
                >
                  <div className="flex h-11 shrink-0 items-center justify-between border-b border-[var(--office-hairline,var(--border))] px-2.5">
                    <span className="px-1 text-xs font-medium text-[var(--office-fg-secondary,var(--muted-foreground))]">
                      共 {items.length} 份
                    </span>
                    <button
                      type="button"
                      aria-label="收起文件列表"
                      title="收起文件列表"
                      onClick={() => setRailCollapsed(true)}
                      className="inline-flex size-7 items-center justify-center rounded-[7px] text-[var(--office-fg-secondary,var(--muted-foreground))] hover:bg-[var(--office-hover,var(--accent))] hover:text-[var(--office-fg,var(--foreground))]"
                    >
                      <PanelLeftCloseIcon className="size-4" />
                    </button>
                  </div>

                  <div className="office-thin-scroll flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto p-1.5">
                    {items.map((item) => {
                      const active = item.id === selectedItem.id
                      const sub = [
                        formatCuratedFileSize(item.sizeBytes),
                        formatCuratedFileTime(item.updatedAt),
                      ]
                        .filter(Boolean)
                        .join(" · ")
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() =>
                            runGuarded(() => {
                              setAutoEnterPrecision(false)
                              setSelectedId(item.id)
                            })
                          }
                          className={cn(
                            "flex min-h-[48px] w-full items-center gap-2 rounded-[9px] px-2.5 py-1.5 text-left transition-colors",
                            active
                              ? "bg-[var(--office-seg-active,var(--card))] font-semibold text-[var(--office-fg,var(--foreground))] shadow-2xs"
                              : "text-[var(--office-fg-secondary,var(--muted-foreground))] hover:bg-[var(--office-hover,var(--accent))]/60 hover:text-[var(--office-fg,var(--foreground))]"
                          )}
                        >
                          <CuratedFileTypeIcon category={item.category} size="sm" />
                          <span className="flex min-w-0 flex-1 flex-col">
                            <span className="truncate text-xs">{item.fileName}</span>
                            {sub && (
                              <span className="truncate font-mono text-[10.5px] font-normal text-[var(--office-fg-muted,var(--muted-foreground))] tabular-nums">
                                {sub}
                              </span>
                            )}
                          </span>
                        </button>
                      )
                    })}
                  </div>

                  <div className="border-t border-[var(--office-hairline,var(--border))] px-3 py-2 font-mono text-[11px] text-[var(--office-fg-muted,var(--muted-foreground))]">
                    Alt + [ / ] 切换文件
                  </div>
                </aside>
              )}

              {/* 右侧高清预览与精修舞台 */}
              <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-[var(--office-bg,var(--background))]">
                {/* 舞台动作顶栏 */}
                <div className="flex min-h-[48px] shrink-0 items-center justify-between gap-2 border-b border-[var(--office-hairline,var(--border))] bg-[var(--office-card,var(--card))] px-4 py-2 max-sm:px-2">
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    {railCollapsed && (
                      <button
                        type="button"
                        aria-label="展开文件列表"
                        title="展开文件列表"
                        onClick={() => setRailCollapsed(false)}
                        className="hidden size-7 shrink-0 items-center justify-center rounded-[7px] text-[var(--office-fg-secondary,var(--muted-foreground))] hover:bg-[var(--office-muted,var(--muted))] hover:text-[var(--office-fg,var(--foreground))] lg:inline-flex"
                      >
                        <PanelLeftOpenIcon className="size-4" />
                      </button>
                    )}
                    <span className="truncate text-[13.5px] font-semibold">
                      {selectedItem.fileName}
                    </span>
                    {items.length > 1 && (
                      <span className="shrink-0 font-mono text-[11.5px] text-[var(--office-fg-muted,var(--muted-foreground))] tabular-nums">
                        {selectedIndex + 1} / {items.length}
                      </span>
                    )}
                    {items.length > 1 && (
                      <div className="flex shrink-0 items-center gap-0.5">
                        <button
                          type="button"
                          disabled={!hasPrev}
                          aria-label="上一份文件"
                          title="上一份"
                          onClick={() =>
                            hasPrev &&
                            runGuarded(() => {
                              setAutoEnterPrecision(false)
                              setSelectedId(items[selectedIndex - 1]!.id)
                            })
                          }
                          className="inline-flex size-7 items-center justify-center rounded-[7px] text-[var(--office-fg-secondary,var(--muted-foreground))] hover:bg-[var(--office-muted,var(--muted))] disabled:opacity-35 max-sm:size-11"
                        >
                          <ChevronLeftIcon className="size-4" />
                        </button>
                        <button
                          type="button"
                          disabled={!hasNext}
                          aria-label="下一份文件"
                          title="下一份"
                          onClick={() =>
                            hasNext &&
                            runGuarded(() => {
                              setAutoEnterPrecision(false)
                              setSelectedId(items[selectedIndex + 1]!.id)
                            })
                          }
                          className="inline-flex size-7 items-center justify-center rounded-[7px] text-[var(--office-fg-secondary,var(--muted-foreground))] hover:bg-[var(--office-muted,var(--muted))] disabled:opacity-35 max-sm:size-11"
                        >
                          <ChevronRightIcon className="size-4" />
                        </button>
                      </div>
                    )}
                  </div>

                  {/* 桌面右侧操作（每屏至多 1 枚主按钮） */}
                  <div className="hidden shrink-0 items-center gap-2 sm:flex">
                    <button
                      type="button"
                      onClick={() => void handleDownload(selectedItem)}
                      className="inline-flex h-8 items-center gap-1 rounded-[10px] bg-[var(--office-secondary,var(--secondary))] px-3 text-xs font-medium text-[var(--office-fg,var(--foreground))] hover:bg-[var(--office-hover,var(--accent))]"
                    >
                      <DownloadIcon className="size-3.5" />
                      <span>下载原件</span>
                    </button>
                    {!selectedItem.tooLargeForPreview && selectedItem.previewable && (
                      <button
                        type="button"
                        onClick={handlePrimaryStageAction}
                        className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--office-primary,var(--primary))] px-3.5 text-xs font-semibold text-[var(--office-primary-fg,var(--primary-foreground))] hover:opacity-90"
                      >
                        {selectedItem.canPrecisionEdit && <PenToolIcon className="size-3.5" />}
                        <span>{primaryActionLabel}</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* 舞台主内容 */}
                <BotGroupCuratedFileStage
                  groupId={groupId}
                  item={selectedItem}
                  autoEnterPrecision={autoEnterPrecision}
                  onDeliverableEnsured={(itemId, deliverable) => {
                    setItems((prev) =>
                      prev.map((it) =>
                        it.id === itemId
                          ? {
                              ...it,
                              artifactId: deliverable.artifactId,
                              versionLabel: deliverable.versionLabel || it.versionLabel,
                            }
                          : it
                      )
                    )
                  }}
                  onDownload={(it) => void handleDownload(it)}
                  onQuoteToGroup={handleQuoteToGroup}
                  onApplyPrecisionEdit={handleApplyPrecisionEdit}
                  onRefreshList={() => {
                    setSelectedId(null)
                    setRefreshNonce((n) => n + 1)
                  }}
                  onPrecisionActiveChange={setPrecisionActive}
                />

                {/* 窄屏底部固定 44px 操作条 */}
                <div className="flex shrink-0 items-center gap-2 border-t border-[var(--office-hairline,var(--border))] bg-[var(--office-card,var(--card))] px-3 py-2.5 sm:hidden">
                  <button
                    type="button"
                    onClick={() => void handleDownload(selectedItem)}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1 rounded-[10px] bg-[var(--office-secondary,var(--secondary))] px-4 text-xs font-medium text-[var(--office-fg,var(--foreground))]"
                  >
                    <DownloadIcon className="size-3.5" />
                    <span>下载原件</span>
                  </button>
                  <button
                    type="button"
                    onClick={handlePrimaryStageAction}
                    className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-full bg-[var(--office-primary,var(--primary))] px-4 text-xs font-semibold text-[var(--office-primary-fg,var(--primary-foreground))]"
                  >
                    {selectedItem.canPrecisionEdit && <PenToolIcon className="size-3.5" />}
                    <span>{primaryActionLabel}</span>
                  </button>
                </div>
              </div>
            </div>
          )}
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
          className="w-[min(392px,calc(100vw-2rem))] rounded-2xl border-0 bg-[var(--office-card,var(--card))] p-5 text-[var(--office-fg,var(--foreground))] shadow-[var(--office-shadow-lift)] ring-1 ring-[var(--office-hairline-strong,var(--border))]"
        >
          <DialogHeader className="gap-0">
            <DialogTitle className="text-[15px] font-semibold">放弃当前标记？</DialogTitle>
            <DialogDescription className="mt-2 text-[13px] leading-relaxed text-[var(--office-fg-secondary,var(--muted-foreground))]">
              当前画布有未发送的修改标记，离开后将不会保留。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="mt-5 flex-row items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setPendingAction(null)}
              className="inline-flex h-9 items-center justify-center rounded-[10px] bg-[var(--office-secondary,var(--secondary))] px-4 text-xs font-medium text-[var(--office-fg,var(--foreground))] hover:bg-[var(--office-hover,var(--accent))] max-sm:min-h-[44px]"
            >
              继续编辑
            </button>
            <button
              type="button"
              onClick={() => {
                const act = pendingAction
                setPendingAction(null)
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
