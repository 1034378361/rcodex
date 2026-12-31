import { copyTextToClipboard } from "@/lib/clipboard-files"
import { classifyLocalFile } from "@/lib/local-files"
import { useDirectoryUpload } from "@/components/directory-upload"
import * as React from "react"
import {
  ArrowLeftIcon,
  CheckIcon,
  ChevronsDownUpIcon,
  Code2Icon,
  CopyIcon,
  DownloadIcon,
  EyeIcon,
  FileCodeIcon,
  FileIcon,
  FileTextIcon,
  FolderOpenIcon,
  ImageIcon,
  Maximize2Icon,
  MoreHorizontalIcon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  RefreshCwIcon,
  RotateCwIcon,
  WrapTextIcon,
} from "lucide-react"
import {
  FileContextMenu,
  FileOpenWithDropdown,
  type FileOpenActionRequest,
} from "@/components/file-viewer/file-context-menu"
import { PluginFileViewerDialog } from "@/components/file-viewer/plugin-file-viewer-dialog"
import {
  PluginFileViewerSurface,
  type PluginFileViewerSurfaceHandle,
  type ViewerSurfaceMode,
} from "@/components/file-viewer/plugin-file-viewer-surface"
import { LazyFileTree } from "@/components/lazy-file-tree"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { ScrollArea } from "@/components/ui/scroll-area"
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Spinner } from "@/components/ui/spinner"
import { MetaText } from "@/components/ui/tag-meta"
import { TrailSegmented } from "@/components/ui/trail-segmented"
import { toast } from "@/components/ui/toast"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useLazyFileTree } from "@/hooks/use-lazy-file-tree"
import { useRequestEpoch } from "@/hooks/use-request-epoch"
import { createWorkspaceFileSource } from "@/lib/file-content-source"
import {
  matchFileViewers,
  resolvePreferredViewer,
  usePluginFileViewers,
  type MatchedFileViewer,
} from "@/lib/file-viewer-registry"
import { isAbortError } from "@/lib/gateway-api"
import { sessionsApi, type WorkspaceDirectoryEntry } from "@/lib/sessions-api"
import { cn } from "@/lib/utils"

const CODE_EXTENSIONS = new Set([
  "ts",
  "tsx",
  "js",
  "jsx",
  "mjs",
  "cjs",
  "py",
  "go",
  "rs",
  "java",
  "kt",
  "swift",
  "c",
  "cc",
  "cpp",
  "h",
  "hpp",
  "cs",
  "rb",
  "php",
  "dart",
  "sh",
  "bash",
  "zsh",
  "sql",
  "css",
  "scss",
  "html",
  "vue",
  "svelte",
])

const TEXT_EXTENSIONS = new Set([
  "md",
  "mdx",
  "txt",
  "json",
  "yaml",
  "yml",
  "toml",
  "ini",
  "env",
  "xml",
  "csv",
  "lock",
  "gitignore",
])

function resolveFileIcon(name: string) {
  const ext = name.includes(".") ? name.split(".").pop()?.toLowerCase() ?? "" : ""
  if (CODE_EXTENSIONS.has(ext)) return FileCodeIcon
  if (TEXT_EXTENSIONS.has(ext)) return FileTextIcon
  return FileIcon
}

function formatFileSize(size: number | null): string {
  if (size === null || size < 0) return ""
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  return `${(size / (1024 * 1024)).toFixed(1)} MB`
}

type WorkspaceTreeEntry = WorkspaceDirectoryEntry & { path: string }

/**
 * 工作区文件浏览与完整代码阅读侧栏：
 * - 紧凑单区顶栏 + 图标按钮（配 Tooltip），消除顶部冗余留白与文字按钮堆砌
 * - 支持原地懒加载目录树展开/折叠、按路径缓存、全部折叠与刷新清缓存
 * - 宽屏双栏浏览 + 可收起目录栏 + 横向/纵向完整代码滚动与自动换行切换
 */
export function WorkspaceFilesSheet({
  open,
  onOpenChange,
  workspacePath,
  initialFilePath,
  initialDirPath,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  workspacePath: string
  initialFilePath?: string
  initialDirPath?: string
}) {
  const { plugins, refresh: refreshPlugins } = usePluginFileViewers()
  const viewerSurfaceRef = React.useRef<PluginFileViewerSurfaceHandle | null>(null)
  const [selectedFilePath, setSelectedFilePath] = React.useState("")
  const [selectedFileSize, setSelectedFileSize] = React.useState<number | null>(null)
  const [activeViewerMatch, setActiveViewerMatch] = React.useState<MatchedFileViewer | null>(null)
  const [viewerMode, setViewerMode] = React.useState<ViewerSurfaceMode>("canvas")
  const [fullscreenDialogOpen, setFullscreenDialogOpen] = React.useState(false)
  const [filePreview, setFilePreview] = React.useState<{
    path: string
    content: string
    truncated?: boolean
  } | null>(null)
  const [previewKind, setPreviewKind] = React.useState<"text" | "image" | "binary" | null>(null)
  const [imageUrl, setImageUrl] = React.useState("")
  const imageUrlRef = React.useRef("")
  const [loadingFile, setLoadingFile] = React.useState(false)
  const [fileError, setFileError] = React.useState("")

  const revokeImageUrl = React.useCallback(() => {
    if (imageUrlRef.current) {
      URL.revokeObjectURL(imageUrlRef.current)
      imageUrlRef.current = ""
    }
    setImageUrl("")
  }, [])

  React.useEffect(() => () => {
    if (imageUrlRef.current) {
      URL.revokeObjectURL(imageUrlRef.current)
      imageUrlRef.current = ""
    }
  }, [])

  const [treeCollapsed, setTreeCollapsed] = React.useState(false)
  const [dirHighlight, setDirHighlight] = React.useState("")
  const dirHighlightTimerRef = React.useRef<number | null>(null)
  const triggerDirHighlight = React.useCallback((dirPath: string) => {
    if (dirHighlightTimerRef.current !== null) {
      window.clearTimeout(dirHighlightTimerRef.current)
      dirHighlightTimerRef.current = null
    }
    if (!dirPath) {
      setDirHighlight("")
      return
    }
    setDirHighlight(dirPath)
    dirHighlightTimerRef.current = window.setTimeout(() => {
      setDirHighlight("")
      dirHighlightTimerRef.current = null
    }, 1500)
  }, [])
  React.useEffect(() => () => {
    if (dirHighlightTimerRef.current !== null) {
      window.clearTimeout(dirHighlightTimerRef.current)
    }
  }, [])
  const [wrapLines, setWrapLines] = React.useState(false)
  const [copied, setCopied] = React.useState(false)

  const fileEpoch = useRequestEpoch()
  const lastWorkspaceRef = React.useRef(workspacePath)

  const tree = useLazyFileTree<WorkspaceTreeEntry>({
    scopeKey: workspacePath || "__empty__",
    loadDir: async (targetRelPath, signal) => {
      const resp = await sessionsApi.listWorkspaceDir(workspacePath, targetRelPath, signal)
      return {
        entries: resp.entries.map((entry) => ({
          ...entry,
          path: entry.relativePath,
        })),
        truncated: false,
      }
    },
    onError: (_relPath, err) => {
      const msg = err instanceof Error ? err.message : "读取工作区目录失败"
      toast.add({ title: "读取工作区目录失败", description: msg, type: "error" })
    },
  })

  const upload = useDirectoryUpload({
    owner: open ? workspacePath : "", scope: "workspace", label: "工作区", tree,
    send: workspacePath ? item => sessionsApi.uploadWorkspaceFile(workspacePath, item) : undefined,
    showTree: () => {
      setTreeCollapsed(false)
      if (window.matchMedia("(max-width: 767px)").matches) setSelectedFilePath("")
    },
  })

  const openFile = React.useCallback(
    async (
      targetRelPath: string,
      options?: {
        sizeBytes?: number | null
        forcedAction?: FileOpenActionRequest
      }
    ) => {
      if (!workspacePath) return
      const fileName = targetRelPath.split(/[/\\]/).pop() || targetRelPath
      const matched = matchFileViewers(fileName, plugins)
      const preferred =
        options?.forcedAction?.kind === "viewer"
          ? options.forcedAction.match
          : options?.forcedAction?.kind === "source"
            ? null
            : resolvePreferredViewer(fileName, matched.enabledMatches)

      setSelectedFilePath(targetRelPath)
      setSelectedFileSize(options?.sizeBytes ?? null)
      setFileError("")
      revokeImageUrl()

      if (preferred) {
        fileEpoch.cancel()
        setFilePreview(null)
        setPreviewKind(null)
        setLoadingFile(false)
        setActiveViewerMatch(preferred)
        setViewerMode("canvas")
        return
      }

      setActiveViewerMatch(null)
      const localKind = classifyLocalFile(fileName)
      if (localKind === "binary" || localKind === "video") {
        fileEpoch.cancel()
        setFilePreview(null)
        setPreviewKind("binary")
        setLoadingFile(false)
        return
      }

      const req = fileEpoch.begin()
      setLoadingFile(true)
      setFilePreview(null)
      if (localKind === "image") {
        setPreviewKind("image")
        try {
          const blob = await sessionsApi.downloadWorkspaceFileBlob(workspacePath, targetRelPath, req.signal)
          if (!req.isCurrent()) return
          const nextUrl = URL.createObjectURL(blob)
          imageUrlRef.current = nextUrl
          setImageUrl(nextUrl)
        } catch (err) {
          if (isAbortError(err) || !req.isCurrent()) return
          const msg = err instanceof Error ? err.message : "读取图片失败"
          setFileError(msg)
          toast.add({ title: "读取图片失败", description: msg, type: "error" })
        } finally {
          if (req.isCurrent()) setLoadingFile(false)
        }
        return
      }

      setPreviewKind("text")
      try {
        const resp = await sessionsApi.readWorkspaceFile(workspacePath, targetRelPath, req.signal)
        if (!req.isCurrent()) return
        // 兜底识别无扩展名或误标后缀的二进制文件，避免将字节流当文本渲染成乱码
        if (resp.content.includes("\u0000")) {
          setFilePreview(null)
          setPreviewKind("binary")
          return
        }
        setFilePreview({
          path: resp.path || targetRelPath,
          content: resp.content,
          truncated: resp.truncated,
        })
      } catch (err) {
        if (isAbortError(err) || !req.isCurrent()) return
        const msg = err instanceof Error ? err.message : "读取文件失败"
        setFileError(msg)
        setFilePreview(null)
        toast.add({ title: "读取文件失败", description: msg, type: "error" })
      } finally {
        if (req.isCurrent()) setLoadingFile(false)
      }
    },
    [workspacePath, fileEpoch, plugins, revokeImageUrl]
  )

  // 切换工作区时重置选中文件与预览缓存
  React.useEffect(() => {
    if (lastWorkspaceRef.current === workspacePath) return
    lastWorkspaceRef.current = workspacePath
    fileEpoch.cancel()
    revokeImageUrl()
    setSelectedFilePath("")
    setSelectedFileSize(null)
    setActiveViewerMatch(null)
    setFilePreview(null)
    setPreviewKind(null)
    setFileError("")
  }, [workspacePath, fileEpoch, revokeImageUrl])

  // 打开抽屉时加载根目录（支持 initialFilePath / initialDirPath 精确定位）
  React.useEffect(() => {
    if (!open || !workspacePath) {
      tree.cancelAll()
      fileEpoch.cancel()
      revokeImageUrl()
      return
    }
    if (initialDirPath !== undefined) {
      setSelectedFilePath("")
      setFilePreview(null)
      setFileError("")
      void tree.openDirectoryPath(initialDirPath).then((res) => {
        const target = res.reached ? initialDirPath : res.fallbackParent
        if (target) triggerDirHighlight(target)
        if (!res.reached && initialDirPath) {
          toast.add({
            title: "找不到目标文件夹，已定位至上级目录",
            type: "info",
          })
        }
      })
      return
    }
    const target = initialFilePath || selectedFilePath || undefined
    void tree.openRoot(target)
    if (initialFilePath) {
      void openFile(initialFilePath)
    }
    // 仅在抽屉打开或初始文件/目录/工作区切换时触发
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, workspacePath, initialFilePath, initialDirPath])

  const selectedViewerSource = React.useMemo(
    () =>
      workspacePath && selectedFilePath
        ? createWorkspaceFileSource({
            workspacePath,
            relativePath: selectedFilePath,
            sizeBytes: selectedFileSize,
          })
        : null,
    [workspacePath, selectedFilePath, selectedFileSize]
  )

  const codeLines = React.useMemo(() => {
    if (!filePreview) return []
    return filePreview.content.split(/\r?\n/)
  }, [filePreview])

  const dirCount = React.useMemo(
    () => tree.rootEntries.filter((e) => e.type === "directory").length,
    [tree.rootEntries]
  )
  const fileCount = tree.rootEntries.length - dirCount

  async function handleCopyCode() {
    if (!filePreview) return
    try {
      await copyTextToClipboard(filePreview.content)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    } catch {
      toast.add({ title: "复制失败", description: "浏览器未授予剪贴板权限", type: "error" })
    }
  }

  return (
    <Sheet open={open} onOpenChange={next => { if (next || upload.canClose()) onOpenChange(next) }}>
      <SheetContent {...upload.dropProps} className="data-[side=right]:w-[min(96vw,72rem)] gap-0 p-0 sm:max-w-5xl">
        {/* 单行 52px 顶栏：标题、统计与工具栏齐平 */}
        <SheetHeader className="h-[52px] min-h-[52px] shrink-0 justify-center px-5 py-0 pr-14">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <FolderOpenIcon className="size-4 shrink-0 text-primary" />
              <SheetTitle className="truncate">工作区文件</SheetTitle>
              {tree.rootEntries.length > 0 && (
                <MetaText className="shrink-0 font-mono text-[11px] tabular-nums">
                  {dirCount} 目录 · {fileCount} 文件
                </MetaText>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-0.5">
              {tree.hasExpandedDirs && !treeCollapsed && (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="ghost"
                        aria-label="全部折叠"
                        onClick={tree.collapseAll}
                      />
                    }
                  >
                    <ChevronsDownUpIcon />
                  </TooltipTrigger>
                  <TooltipContent side="bottom">全部折叠</TooltipContent>
                </Tooltip>
              )}

              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      size="icon-xs"
                      variant={treeCollapsed ? "secondary" : "ghost"}
                      aria-label={treeCollapsed ? "展开文件列表" : "收起文件列表"}
                      className="hidden md:inline-flex"
                      onClick={() => setTreeCollapsed((v) => !v)}
                    />
                  }
                >
                  {treeCollapsed ? <PanelLeftOpenIcon /> : <PanelLeftCloseIcon />}
                </TooltipTrigger>
                <TooltipContent side="bottom">
                  {treeCollapsed ? "展开文件列表" : "收起文件列表（专注看代码）"}
                </TooltipContent>
              </Tooltip>

              {filePreview && (
                <>
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <Button
                          type="button"
                          size="icon-xs"
                          variant={wrapLines ? "secondary" : "ghost"}
                          aria-label={wrapLines ? "关闭自动换行" : "开启自动换行"}
                          onClick={() => setWrapLines((v) => !v)}
                        />
                      }
                    >
                      <WrapTextIcon />
                    </TooltipTrigger>
                    <TooltipContent side="bottom">
                      {wrapLines ? "关闭自动换行（横向滚动）" : "开启自动换行"}
                    </TooltipContent>
                  </Tooltip>

                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <Button
                          type="button"
                          size="icon-xs"
                          variant="ghost"
                          aria-label="复制文件内容"
                          onClick={handleCopyCode}
                        />
                      }
                    >
                      {copied ? <CheckIcon /> : <CopyIcon />}
                    </TooltipTrigger>
                    <TooltipContent side="bottom">
                      {copied ? "已复制" : "复制文件内容"}
                    </TooltipContent>
                  </Tooltip>
                </>
              )}

              {upload.button}
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      disabled={tree.isRefreshing}
                      aria-label="刷新目录"
                      onClick={() => {
                        tree.refresh()
                        if (selectedFilePath) void openFile(selectedFilePath)
                      }}
                    />
                  }
                >
                  {tree.isRefreshing ? <Spinner /> : <RefreshCwIcon />}
                </TooltipTrigger>
                <TooltipContent side="bottom">刷新</TooltipContent>
              </Tooltip>
            </div>
          </div>
        </SheetHeader>
        {upload.panel}

        {/* 主体区：左侧原地展开文件树 + 右侧完整代码阅读区 */}
        <div
          className={cn(
            "grid min-h-0 flex-1",
            treeCollapsed ? "grid-cols-1" : "md:grid-cols-[280px_minmax(0,1fr)]"
          )}
        >
          {/* 左列：原地展开文件树（移动端选中文件后自动切换至代码区） */}
          <div
            className={cn(
              "min-h-0 flex-col bg-[var(--trail-drawer-rail-bg)]",
              treeCollapsed ? "hidden" : selectedFilePath ? "hidden md:flex" : "flex"
            )}
          >
            {workspacePath && (
              <div
                title={workspacePath}
                className="flex h-9 shrink-0 items-center truncate px-3 font-mono text-[11px] text-muted-foreground"
              >
                {workspacePath}
              </div>
            )}
            <ScrollArea className="min-h-0 flex-1 p-2">
              {tree.rootLoading && tree.rootEntries.length === 0 ? (
                <div className="flex items-center justify-center py-12">
                  <Spinner />
                </div>
              ) : tree.rootError && tree.rootEntries.length === 0 ? (
                <Empty className="border-0 py-10">
                  <EmptyHeader>
                    <EmptyTitle className="text-xs text-destructive">{tree.rootError}</EmptyTitle>
                  </EmptyHeader>
                  <EmptyContent>
                    <Button type="button" size="xs" variant="secondary" onClick={tree.refresh}>
                      重新加载
                    </Button>
                  </EmptyContent>
                </Empty>
              ) : tree.rootEntries.length === 0 ? (
                <Empty className="border-0 py-10">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <FolderOpenIcon />
                    </EmptyMedia>
                    <EmptyTitle className="text-xs">当前目录为空</EmptyTitle>
                  </EmptyHeader>
                  {upload.empty}
                </Empty>
              ) : (
                <LazyFileTree {...upload.treeProps}
                  highlight={dirHighlight || upload.treeProps.highlight}
                  rows={tree.rows}
                  selectedPath={selectedFilePath}
                  onToggleDir={tree.toggleDir}
                  onSelectFile={(entry) =>
                    void openFile(entry.relativePath, { sizeBytes: entry.size })
                  }
                  onRetryDir={tree.retryDir}
                  renderFileIcon={(entry) => {
                    const FileEntryIcon = resolveFileIcon(entry.name)
                    return <FileEntryIcon className="size-4 shrink-0 text-muted-foreground" />
                  }}
                  wrapFileRow={(entry, rowNode) => {
                    const rowSource = createWorkspaceFileSource({
                      workspacePath,
                      relativePath: entry.relativePath,
                      fileName: entry.name,
                      sizeBytes: entry.size,
                    })
                    return (
                      <FileContextMenu
                        source={rowSource}
                        onOpen={(req) =>
                          void openFile(entry.relativePath, {
                            sizeBytes: entry.size,
                            forcedAction: req,
                          })
                        }
                      >
                        {rowNode}
                      </FileContextMenu>
                    )
                  }}
                  renderFileAction={(entry) => {
                    const sizeText = formatFileSize(entry.size)
                    const rowSource = createWorkspaceFileSource({
                      workspacePath,
                      relativePath: entry.relativePath,
                      fileName: entry.name,
                      sizeBytes: entry.size,
                    })
                    return (
                      <div className="flex shrink-0 items-center gap-0.5 pr-1">
                        {sizeText && (
                          <span className="pr-1 font-mono text-[10px] text-muted-foreground tabular-nums">
                            {sizeText}
                          </span>
                        )}
                        <FileOpenWithDropdown
                          source={rowSource}
                          onOpen={(req) =>
                            void openFile(entry.relativePath, {
                              sizeBytes: entry.size,
                              forcedAction: req,
                            })
                          }
                          trigger={
                            <Button
                              type="button"
                              size="icon-xs"
                              variant="ghost"
                              aria-label={`更多操作 ${entry.name}`}
                              onClick={(e) => e.stopPropagation()}
                              className="size-6 opacity-100 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100"
                            >
                              <MoreHorizontalIcon className="size-3.5" />
                            </Button>
                          }
                        />
                      </div>
                    )
                  }}
                />
              )}
            </ScrollArea>
          </div>

          {/* 右列：完整代码内容预览（带行号与横纵双滚动，避免截断或挤压） */}
          <div
            className={cn(
              "min-h-0 min-w-0 flex-col bg-[var(--surface-l0)]",
              selectedFilePath || treeCollapsed ? "flex" : "hidden md:flex"
            )}
          >
            {selectedFilePath && (
              <div className="flex shrink-0 items-center justify-between gap-2 bg-[var(--surface-l1)]/75 px-3 py-2">
                <div className="flex min-w-0 items-center gap-1.5">
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <Button
                          type="button"
                          size="icon-xs"
                          variant="ghost"
                          aria-label="返回文件列表"
                          className="md:hidden"
                          onClick={() => {
                            revokeImageUrl()
                            setSelectedFilePath("")
                            setFilePreview(null)
                            setPreviewKind(null)
                            setFileError("")
                          }}
                        />
                      }
                    >
                      <ArrowLeftIcon />
                    </TooltipTrigger>
                    <TooltipContent side="bottom">返回文件列表</TooltipContent>
                  </Tooltip>
                  {previewKind === "image" ? (
                    <ImageIcon className="size-3.5 shrink-0 text-muted-foreground" />
                  ) : previewKind === "binary" ? (
                    <FileIcon className="size-3.5 shrink-0 text-muted-foreground" />
                  ) : (
                    <FileCodeIcon className="size-3.5 shrink-0 text-muted-foreground" />
                  )}
                  <span className="truncate font-mono text-xs font-medium">{selectedFilePath}</span>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {activeViewerMatch && selectedViewerSource && (
                    <>
                      <TrailSegmented<"canvas" | "source">
                        aria-label="视图模式"
                        layoutId="workspace-files-viewer-mode"
                        size="xs"
                        value={viewerMode}
                        onValueChange={setViewerMode}
                        options={[
                          { value: "canvas", label: "画布", icon: <EyeIcon className="size-3" /> },
                          { value: "source", label: "源码", icon: <Code2Icon className="size-3" /> },
                        ]}
                      />
                      <FileOpenWithDropdown
                        source={selectedViewerSource}
                        onOpen={(req) =>
                          void openFile(selectedFilePath, {
                            sizeBytes: selectedFileSize,
                            forcedAction: req,
                          })
                        }
                        trigger={
                          <Button type="button" size="xs" variant="secondary" className="h-6 px-2 text-[11px]">
                            打开方式
                          </Button>
                        }
                      />
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <Button
                              type="button"
                              size="icon-xs"
                              variant="ghost"
                              aria-label="重载画布"
                              onClick={() => viewerSurfaceRef.current?.reload()}
                            />
                          }
                        >
                          <RotateCwIcon className="size-3.5" />
                        </TooltipTrigger>
                        <TooltipContent side="bottom">重载画布</TooltipContent>
                      </Tooltip>
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <Button
                              type="button"
                              size="icon-xs"
                              variant="ghost"
                              aria-label="独立大窗打开"
                              onClick={() => setFullscreenDialogOpen(true)}
                            />
                          }
                        >
                          <Maximize2Icon className="size-3.5" />
                        </TooltipTrigger>
                        <TooltipContent side="bottom">独立大窗打开</TooltipContent>
                      </Tooltip>
                      <Button
                        type="button"
                        size="xs"
                        variant="secondary"
                        className="h-6 gap-1 px-2 text-[11px]"
                        onClick={() => void selectedViewerSource.downloadOriginal()}
                      >
                        <DownloadIcon className="size-3" />
                        下载
                      </Button>
                    </>
                  )}
                  {!activeViewerMatch && (previewKind === "image" || previewKind === "binary") && selectedViewerSource && (
                    <Button
                      type="button"
                      size="xs"
                      variant="secondary"
                      className="h-6 gap-1 px-2 text-[11px]"
                      onClick={() => void selectedViewerSource.downloadOriginal()}
                    >
                      <DownloadIcon className="size-3" />
                      下载
                    </Button>
                  )}
                  {!activeViewerMatch && previewKind === "text" && filePreview && (
                    <Badge variant="default" className="h-5 font-mono text-[10px] tabular-nums">
                      {codeLines.length} 行
                    </Badge>
                  )}
                  {!activeViewerMatch && previewKind === "text" && filePreview?.truncated && (
                    <Badge variant="default" className="h-5 text-[10px]">
                      文件较大已截断
                    </Badge>
                  )}
                </div>
              </div>
            )}

            {activeViewerMatch && selectedViewerSource ? (
              <PluginFileViewerSurface
                ref={viewerSurfaceRef}
                source={selectedViewerSource}
                matchedViewer={activeViewerMatch}
                viewMode={viewerMode}
                wrapLines={wrapLines}
                onViewModeChange={setViewerMode}
                onAfterFallbackOffline={() => void refreshPlugins()}
              />
            ) : (
            <ScrollArea horizontal className="min-h-0 flex-1">
              {loadingFile ? (
                <div className="flex items-center justify-center py-16">
                  <Spinner />
                </div>
              ) : fileError ? (
                <Empty className="border-0 py-14">
                  <EmptyHeader>
                    <EmptyTitle className="text-xs text-destructive">{fileError}</EmptyTitle>
                  </EmptyHeader>
                </Empty>
              ) : previewKind === "image" && imageUrl ? (
                <div className="flex min-h-full items-center justify-center p-6">
                  <img
                    src={imageUrl}
                    alt={selectedFilePath.split(/[/\\]/).pop() || selectedFilePath}
                    className="max-h-[76vh] max-w-full rounded-[var(--radius-xl)] object-contain shadow-[var(--shadow-surface)]"
                  />
                </div>
              ) : previewKind === "binary" ? (
                <Empty className="my-12 border-0">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <FileIcon />
                    </EmptyMedia>
                    <EmptyTitle className="text-sm">
                      {selectedFilePath.split(/[/\\]/).pop() || selectedFilePath}
                    </EmptyTitle>
                    <EmptyDescription className="text-xs">
                      该文件为二进制或媒体文件，不支持文本预览，请直接下载查看。
                    </EmptyDescription>
                  </EmptyHeader>
                  {selectedViewerSource && (
                    <EmptyContent>
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => void selectedViewerSource.downloadOriginal()}
                      >
                        <DownloadIcon data-icon="inline-start" />
                        下载文件
                      </Button>
                    </EmptyContent>
                  )}
                </Empty>
              ) : !filePreview ? (
                <Empty className="border-0 py-16">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <FileCodeIcon />
                    </EmptyMedia>
                    <EmptyTitle className="text-sm">选择左侧文件查看代码</EmptyTitle>
                    <EmptyDescription className="text-xs">
                      在左侧目录树展开文件夹并选择文件，即可在此完整浏览源码。
                    </EmptyDescription>
                  </EmptyHeader>
                </Empty>
              ) : (
                <div
                  className={cn(
                    "py-2 font-mono text-xs leading-relaxed",
                    wrapLines ? "w-full min-w-0" : "w-max min-w-full"
                  )}
                >
                  {codeLines.map((line, idx) => (
                    <div
                      key={idx}
                      className={cn(
                        "flex items-start px-3 hover:bg-foreground/[0.04] dark:hover:bg-white/[0.045]",
                        wrapLines ? "w-full min-w-0" : "w-max min-w-full"
                      )}
                    >
                      <span className="mr-4 w-10 shrink-0 text-right text-[11px] text-muted-meta tabular-nums select-none">
                        {idx + 1}
                      </span>
                      <span
                        className={cn(
                          "min-w-0 flex-1",
                          wrapLines
                            ? "whitespace-pre-wrap break-words [overflow-wrap:anywhere]"
                            : "whitespace-pre"
                        )}
                      >
                        {line || " "}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </ScrollArea>
            )}
          </div>
        </div>
      </SheetContent>

      {selectedViewerSource && (
        <PluginFileViewerDialog
          open={fullscreenDialogOpen}
          onOpenChange={setFullscreenDialogOpen}
          source={selectedViewerSource}
          initialViewerKey={activeViewerMatch?.key}
          initialMode={viewerMode}
        />
      )}
    </Sheet>
  )
}
