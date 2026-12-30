import { copyTextToClipboard } from "@/lib/clipboard-files"
import { BrowserButton, BrowserPermissionBanner, useHtmlBrowserAction } from "./html-browser-action"
import { useDirectoryUpload } from "@/components/directory-upload"
import * as React from "react"
import {
  CheckIcon,
  ChevronsDownUpIcon,
  Code2Icon,
  CopyIcon,
  DownloadIcon,
  EyeIcon,
  FileCodeIcon,
  FileIcon,
  FileTextIcon,
  FolderIcon,
  ImageIcon,
  Maximize2Icon,
  MonitorIcon,
  MoreHorizontalIcon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  RefreshCwIcon,
  RotateCwIcon,
  ShieldCheckIcon,
  SmartphoneIcon,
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
import {
  HtmlSandboxPreviewBody,
  isHtmlFileName,
  type HtmlPreviewMode,
  type HtmlPreviewViewport,
} from "@/components/html-preview-canvas"
import { MarkdownContent } from "@/components/markdown-content"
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
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Spinner } from "@/components/ui/spinner"
import { TrailSegmented } from "@/components/ui/trail-segmented"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { toast } from "@/components/ui/toast"
import { useLazyFileTree } from "@/hooks/use-lazy-file-tree"
import { useRequestEpoch } from "@/hooks/use-request-epoch"
import { createEntityFileSource } from "@/lib/file-content-source"
import type { DesktopFileTarget } from "@/lib/desktop-file-actions"
import { loadBotGroupHtmlPreviewBundle } from "@/lib/botgroup-html-preview-client"
import {
  isAllowedHtmlPreviewScope,
  type HtmlPreviewLoadedAsset,
} from "@/lib/html-preview-protocol"
import {
  matchFileViewers,
  resolvePreferredViewer,
  usePluginFileViewers,
  type MatchedFileViewer,
} from "@/lib/file-viewer-registry"
import {
  GatewayApiError,
  isAbortError,
  type BotGroupFileEntry,
  type BotGroupFilePreviewKind,
} from "@/lib/gateway-api"
import { getConsoleDateLocale } from "@/lib/i18n"
import { cn } from "@/lib/utils"

export interface EntitySelectedFileTarget<TScope extends string = string> {
  scope: TScope
  path: string
  displayName?: string
  previewKind?: BotGroupFilePreviewKind
  size?: number | null
  modifiedAt?: string
  entryType?: "file" | "directory"
}

export interface EntityFileScopeTab<TScope extends string = string> {
  value: TScope
  label: string
  icon: React.ComponentType
  description: string
  emptyDescription: string
}

export interface EntityFilesAdapter<TScope extends string = string> {
  groupId?: string
  upload?: (scope: TScope) => import("@/lib/directory-uploads").SendFile | undefined
  allowWorkspaceWriteback?: boolean
  resolveDesktopTarget?: (scope: TScope, path: string, fileName: string) => DesktopFileTarget
  listDir: (
    scope: TScope,
    relPath: string,
    signal?: AbortSignal
  ) => Promise<{
    entries: BotGroupFileEntry[]
    parentPath: string | null
    truncated: boolean
  }>
  readText: (scope: TScope, filePath: string, signal?: AbortSignal) => Promise<string>
  downloadBlob: (
    scope: TScope,
    filePath: string,
    opts?: { inline?: boolean; signal?: AbortSignal }
  ) => Promise<Blob>
}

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
])

function FileTypeIcon({
  name,
  previewKind,
  className,
}: {
  name: string
  previewKind?: BotGroupFilePreviewKind
  className?: string
}) {
  if (previewKind === "image") return <ImageIcon className={className} />
  const ext = name.includes(".") ? name.split(".").pop()?.toLowerCase() ?? "" : ""
  if (CODE_EXTENSIONS.has(ext)) return <FileCodeIcon className={className} />
  if (TEXT_EXTENSIONS.has(ext)) return <FileTextIcon className={className} />
  return <FileIcon className={className} />
}

function isMarkdownFileName(name: string): boolean {
  const lower = name.toLowerCase()
  return lower.endsWith(".md") || lower.endsWith(".mdx")
}

function formatFileSize(size?: number | null): string {
  if (typeof size !== "number" || !Number.isFinite(size) || size < 0) return ""
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  return `${(size / (1024 * 1024)).toFixed(1)} MB`
}

function formatModifiedTime(iso?: string): string {
  if (!iso) return ""
  try {
    return new Date(iso).toLocaleString(getConsoleDateLocale(), {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    })
  } catch {
    return ""
  }
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  try {
    const link = document.createElement("a")
    link.href = url
    link.download = filename || "download"
    document.body.appendChild(link)
    link.click()
    link.remove()
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
}

/**
 * 通用独立文件查看与流式下载抽屉（不依赖会话，供 BOT 群与单个小助手共用）：
 * - 原地懒加载目录树展开/折叠 + 按路径缓存 + 500 条分页上限感知 + 行内一键下载
 * - 文本/代码阅读（Markdown 渲染/源码切换、换行、复制）+ 图片内联预览 + 二进制交付物下载
 */
export function EntityFilesSheet<TScope extends string>({
  embeddedCloseGuard,
  open,
  onOpenChange,
  entityKey,
  title,
  entityName,
  scopes,
  defaultScope,
  adapter,
  initialFile,
  onOpenFileLink,
}: {
  embeddedCloseGuard?: React.Ref<() => boolean>
  open: boolean
  onOpenChange: (open: boolean) => void
  entityKey: string
  title: string
  entityName: string
  scopes: EntityFileScopeTab<TScope>[]
  defaultScope: TScope
  adapter: EntityFilesAdapter<TScope>
  initialFile?: EntitySelectedFileTarget<TScope> | null
  onOpenFileLink?: (href: string, label: string) => void
}) {
  const { plugins, refresh: refreshPlugins } = usePluginFileViewers()
  const pluginSurfaceRef = React.useRef<PluginFileViewerSurfaceHandle | null>(null)
  const [scope, setScope] = React.useState<TScope>(defaultScope)

  const [selectedFile, setSelectedFile] = React.useState<EntitySelectedFileTarget<TScope> | null>(
    null
  )
  const [activeViewerMatch, setActiveViewerMatch] = React.useState<MatchedFileViewer | null>(null)
  const [pluginViewerMode, setPluginViewerMode] = React.useState<ViewerSurfaceMode>("canvas")
  const [pluginFullscreenOpen, setPluginFullscreenOpen] = React.useState(false)
  const [textContent, setTextContent] = React.useState<string | null>(null)
  const [htmlAssets, setHtmlAssets] = React.useState<HtmlPreviewLoadedAsset[] | null>(null)
  const [htmlPartial, setHtmlPartial] = React.useState(false)
  const [imageUrl, setImageUrl] = React.useState("")
  const [previewMode, setPreviewMode] = React.useState<"text" | "image" | "binary" | null>(null)
  const [loadingFile, setLoadingFile] = React.useState(false)
  const [fileError, setFileError] = React.useState("")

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
  const [renderMarkdown, setRenderMarkdown] = React.useState(true)
  const [htmlMode, setHtmlMode] = React.useState<HtmlPreviewMode>("preview")
  const [htmlViewport, setHtmlViewport] = React.useState<HtmlPreviewViewport>("desktop")
  const [htmlReloadNonce, setHtmlReloadNonce] = React.useState(0)
  const [copied, setCopied] = React.useState(false)
  const [downloadingKey, setDownloadingKey] = React.useState("")

  const fileEpoch = useRequestEpoch()
  const imageUrlRef = React.useRef("")
  const adapterRef = React.useRef(adapter)
  const pendingInitialFileRef = React.useRef<EntitySelectedFileTarget<TScope> | null>(null)
  React.useEffect(() => {
    adapterRef.current = adapter
  }, [adapter])

  const tree = useLazyFileTree<BotGroupFileEntry>({
    scopeKey: entityKey ? `${entityKey}\0${scope}` : "__empty__",
    loadDir: async (targetRelPath, signal) => {
      const resp = await adapterRef.current.listDir(scope, targetRelPath, signal)
      return {
        entries: resp.entries,
        truncated: resp.truncated,
      }
    },
  })

  const revokeImageUrl = React.useCallback(() => {
    if (imageUrlRef.current) {
      URL.revokeObjectURL(imageUrlRef.current)
      imageUrlRef.current = ""
    }
    setImageUrl("")
  }, [])

  React.useEffect(() => {
    return () => {
      if (imageUrlRef.current) {
        URL.revokeObjectURL(imageUrlRef.current)
        imageUrlRef.current = ""
      }
    }
  }, [])

  const openFile = React.useCallback(
    async (
      target: EntitySelectedFileTarget<TScope>,
      forcedAction?: FileOpenActionRequest
    ) => {
      if (!entityKey || !target.path) return
      const req = fileEpoch.begin()
      revokeImageUrl()
      setSelectedFile(target)
      if (window.matchMedia("(max-width: 639px)").matches) setTreeCollapsed(true)
      setTextContent(null)
      setHtmlAssets(null)
      setHtmlPartial(false)
      setFileError("")
      setCopied(false)

      const displayName = target.displayName || target.path.split("/").pop() || target.path
      const isHtmlTarget = isHtmlFileName(displayName)
      setRenderMarkdown(isMarkdownFileName(displayName))
      if (isHtmlTarget) {
        setActiveViewerMatch(null)
        setHtmlMode("preview")
        setHtmlViewport("desktop")
        setHtmlReloadNonce((n) => n + 1)
        // 打开 HTML 视觉稿时自动收起左侧文件树，释放完整审稿画布宽度
        setTreeCollapsed(true)
      } else {
        const matched = matchFileViewers(displayName, plugins)
        const preferred =
          forcedAction?.kind === "viewer"
            ? forcedAction.match
            : forcedAction?.kind === "source"
              ? null
              : resolvePreferredViewer(displayName, matched.enabledMatches)
        if (preferred) {
          setActiveViewerMatch(preferred)
          setPluginViewerMode("canvas")
          setPreviewMode("text")
          setLoadingFile(false)
          return
        }
        setActiveViewerMatch(null)
      }

      if (target.previewKind === "binary") {
        setPreviewMode("binary")
        setLoadingFile(false)
        return
      }

      if (target.previewKind === "image") {
        setPreviewMode("image")
        setLoadingFile(true)
        try {
          const blob = await adapterRef.current.downloadBlob(target.scope, target.path, {
            inline: true,
            signal: req.signal,
          })
          if (!req.isCurrent()) return
          const objectUrl = URL.createObjectURL(blob)
          imageUrlRef.current = objectUrl
          setImageUrl(objectUrl)
        } catch (err) {
          if (isAbortError(err) || !req.isCurrent()) return
          setFileError(err instanceof Error ? err.message : "图片预览加载失败，可直接下载查看")
        } finally {
          if (req.isCurrent()) setLoadingFile(false)
        }
        return
      }

      setPreviewMode("text")
      setLoadingFile(true)
      try {
        // 仅群内自有 workspace / deliverables HTML 走多文件增强预览，失败/旧网关/超限回退单文件。
        if (
          isHtmlTarget &&
          adapterRef.current.groupId &&
          isAllowedHtmlPreviewScope(target.scope)
        ) {
          const enhanced = await loadBotGroupHtmlPreviewBundle(
            {
              groupId: adapterRef.current.groupId,
              scope: target.scope,
              path: target.path,
            },
            req.signal
          )
          if (!req.isCurrent()) return
          if (enhanced.kind === "enhanced") {
            setTextContent(enhanced.bundle.html)
            setHtmlAssets(enhanced.bundle.assets)
            setHtmlPartial(enhanced.bundle.partial)
            return
          }
        }
        const text = await adapterRef.current.readText(target.scope, target.path, req.signal)
        if (!req.isCurrent()) return
        setTextContent(text)
      } catch (err) {
        if (isAbortError(err) || !req.isCurrent()) return
        if (
          err instanceof GatewayApiError &&
          (err.code === "botgroup_file_binary" ||
            err.code === "taskbot_file_binary" ||
            err.status === 415 ||
            err.status === 413)
        ) {
          setPreviewMode("binary")
          setFileError(err.status === 413 ? err.message : "")
        } else {
          setFileError(err instanceof Error ? err.message : "读取文件内容失败")
        }
      } finally {
        if (req.isCurrent()) setLoadingFile(false)
      }
    },
    [entityKey, fileEpoch, plugins, revokeImageUrl]
  )

  React.useEffect(() => {
    if (!open || !entityKey) {
      pendingInitialFileRef.current = null
      tree.cancelAll()
      fileEpoch.cancel()
      setTreeCollapsed(false)
      return
    }
    if (initialFile) {
      pendingInitialFileRef.current = initialFile
      if (initialFile.entryType === "directory") {
        revokeImageUrl()
        setSelectedFile(null)
        setTextContent(null)
        setPreviewMode(null)
        setFileError("")
      } else {
        void openFile(initialFile)
      }
      if (scope !== initialFile.scope) {
        setScope(initialFile.scope)
      }
      return
    }
    pendingInitialFileRef.current = null
    revokeImageUrl()
    setSelectedFile(null)
    setTextContent(null)
    setPreviewMode(null)
    setFileError("")
    if (scope !== defaultScope) {
      setScope(defaultScope)
    }
    // 仅响应打开态、实体与初始文件变化，避免手动切换 Scope 时被 defaultScope 覆盖
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, entityKey, initialFile, defaultScope])

  React.useEffect(() => {
    if (!open || !entityKey) return
    const pending = pendingInitialFileRef.current
    if (pending) {
      if (pending.scope !== scope) return
      pendingInitialFileRef.current = null
      if (pending.entryType === "directory") {
        void tree.openDirectoryPath(pending.path).then((res) => {
          const target = res.reached ? pending.path : res.fallbackParent
          if (target) triggerDirHighlight(target)
          if (!res.reached && pending.path) {
            toast.add({
              title: "找不到目标文件夹，已定位至上级目录",
              type: "info",
            })
          }
        })
        return
      }
      void tree.openRoot(pending.path)
      return
    }
    void tree.openRoot()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, entityKey, scope])

  async function handleDownload(targetScope: TScope, targetPath: string, displayName?: string) {
    const key = `${targetScope}:${targetPath}`
    if (downloadingKey === key) return
    setDownloadingKey(key)
    try {
      const blob = await adapterRef.current.downloadBlob(targetScope, targetPath)
      const fileName = displayName || targetPath.split("/").pop() || "download"
      triggerBlobDownload(blob, fileName)
      toast.add({ title: `已开始下载「${fileName}」`, type: "success" })
    } catch (err) {
      toast.add({
        title: "下载文件失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setDownloadingKey("")
    }
  }

  async function handleCopyText() {
    if (!textContent) return
    try {
      await copyTextToClipboard(textContent)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      toast.add({ title: "复制失败", type: "error" })
    }
  }

  const activeScopeMeta = scopes.find((s) => s.value === scope) ?? scopes[0]
  const activeDisplayName = selectedFile?.displayName || selectedFile?.path.split("/").pop() || ""
  const upload = useDirectoryUpload({
    owner: open ? entityKey : "", scope, label: activeScopeMeta?.label ?? scope, tree,
    send: adapter.upload?.(scope),
    showTree: next => {
      if (next !== scope) {
        fileEpoch.cancel()
        setSelectedFile(null)
        setScope(next as TScope)
      }
      setTreeCollapsed(false)
    },
  })
  const activeDownloadKey = selectedFile ? `${selectedFile.scope}:${selectedFile.path}` : ""
  const isMarkdown = activeDisplayName ? isMarkdownFileName(activeDisplayName) : false
  const isHtml = activeDisplayName ? isHtmlFileName(activeDisplayName) : false
  const selectedEntitySource = React.useMemo(
    () =>
      selectedFile
        ? createEntityFileSource({
            adapter,
            scope: selectedFile.scope,
            path: selectedFile.path,
            fileName: activeDisplayName,
            sizeBytes: selectedFile.size ?? null,
          })
        : null,
    [adapter, selectedFile, activeDisplayName]
  )

  const browserSource = React.useMemo(() => open && isHtml && selectedEntitySource
    ? { kind: "viewerSource" as const, source: selectedEntitySource } : null, [open, isHtml, selectedEntitySource])
  const browser = useHtmlBrowserAction(browserSource)

  // 群文件工作台提供外层 Sheet，关闭时仍须遵守目录上传保护。
  React.useImperativeHandle(embeddedCloseGuard, () => upload.canClose, [upload.canClose])
  const body = (
      <>
        <SheetHeader className="shrink-0 gap-2 px-5 py-3 pr-14">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              {!embeddedCloseGuard && <SheetTitle className="truncate text-sm">{title}</SheetTitle>}
              <Badge variant="default" className="max-w-44 truncate">
                {entityName}
              </Badge>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {scopes.length > 1 && (
                <TrailSegmented<TScope>
                  aria-label="文件范围"
                  layoutId="entity-files-scope"
                  size="xs"
                  value={scope}
                  onValueChange={(next) => {
                    if (scopes.some((s) => s.value === next)) {
                      pendingInitialFileRef.current = null
                      revokeImageUrl()
                      setSelectedFile(null)
                      setTextContent(null)
                      setPreviewMode(null)
                      setFileError("")
                      setScope(next)
                    }
                  }}
                  options={scopes.map((tab) => {
                    const TabIcon = tab.icon
                    return {
                      value: tab.value,
                      label: tab.label,
                      icon: <TabIcon />,
                    }
                  })}
                />
              )}

              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      aria-label={treeCollapsed ? "展开文件列表" : "收起文件列表"}
                      onClick={() => setTreeCollapsed((v) => !v)}
                    />
                  }
                >
                  {treeCollapsed ? <PanelLeftOpenIcon /> : <PanelLeftCloseIcon />}
                </TooltipTrigger>
                <TooltipContent side="bottom">
                  {treeCollapsed ? "展开文件列表" : "收起文件列表"}
                </TooltipContent>
              </Tooltip>

              {upload.button}
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      disabled={tree.isRefreshing}
                      aria-label="刷新目录"
                      onClick={() => {
                        tree.refresh()
                        if (selectedFile) void openFile(selectedFile)
                      }}
                    />
                  }
                >
                  {tree.isRefreshing ? <Spinner /> : <RefreshCwIcon />}
                </TooltipTrigger>
                <TooltipContent side="bottom">刷新目录</TooltipContent>
              </Tooltip>
            </div>
          </div>

          <SheetDescription className="truncate font-mono text-xs">
            {activeScopeMeta?.description || ""}
          </SheetDescription>
          {upload.panel}
        </SheetHeader>

        <div className="flex min-h-0 flex-1 overflow-hidden">
          {!treeCollapsed && (
            <aside className="flex w-full shrink-0 flex-col bg-[var(--trail-drawer-rail-bg)] sm:w-80">
              <div className="flex h-9 shrink-0 items-center justify-between gap-2 px-3">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className="truncate font-mono text-xs text-muted-foreground">
                    /
                  </span>
                  <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
                    {tree.rootEntries.length} 项{tree.rootTruncated ? "+" : ""}
                  </span>
                </div>
                {tree.hasExpandedDirs && (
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
              </div>

              <ScrollArea className="min-h-0 flex-1">
                {tree.rootLoading && tree.rootEntries.length === 0 ? (
                  <div className="flex items-center justify-center gap-2 py-10 text-xs text-muted-foreground">
                    <Spinner />
                    <span>读取目录中…</span>
                  </div>
                ) : tree.rootError && tree.rootEntries.length === 0 ? (
                  <div className="flex flex-col items-start gap-2 p-4 text-xs text-destructive">
                    <span>{tree.rootError}</span>
                    <Button type="button" size="xs" variant="secondary" onClick={tree.refresh}>
                      重新加载
                    </Button>
                  </div>
                ) : tree.rootEntries.length === 0 ? (
                  <Empty className="border-0 py-10">
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <FolderIcon />
                      </EmptyMedia>
                      <EmptyTitle className="text-sm">当前目录为空</EmptyTitle>
                      <EmptyDescription className="text-xs">
                        {activeScopeMeta?.emptyDescription || "当前目录暂无文件。"}
                      </EmptyDescription>
                    </EmptyHeader>
                    {upload.empty}
                  </Empty>
                ) : (
                  <div className="flex flex-col gap-1 p-2">
                    <LazyFileTree {...upload.treeProps}
                      highlight={dirHighlight || upload.treeProps.highlight}
                      rows={tree.rows}
                      selectedPath={
                        selectedFile?.scope === scope ? selectedFile.path : undefined
                      }
                      onToggleDir={tree.toggleDir}
                      onSelectFile={(entry) => {
                        const label = entry.displayName || entry.name
                        void openFile({
                          scope,
                          path: entry.path,
                          displayName: label,
                          previewKind: entry.previewKind,
                          size: entry.size,
                          modifiedAt: entry.modifiedAt,
                        })
                      }}
                      onRetryDir={tree.retryDir}
                      renderFileIcon={(entry) => (
                        <FileTypeIcon
                          name={entry.displayName || entry.name}
                          previewKind={entry.previewKind}
                          className="size-4 shrink-0 text-muted-foreground"
                        />
                      )}
                      renderFileMeta={(entry) =>
                        entry.size !== null ? (
                          <span className="text-[10px] text-muted-foreground tabular-nums">
                            {formatFileSize(entry.size)}
                          </span>
                        ) : null
                      }
                      wrapFileRow={(entry, rowNode) => {
                        const label = entry.displayName || entry.name
                        const rowSource = createEntityFileSource({
                          adapter: adapterRef.current,
                          scope,
                          path: entry.path,
                          fileName: label,
                          sizeBytes: entry.size,
                        })
                        return (
                          <FileContextMenu
                            source={rowSource}
                            onOpen={(req) =>
                              void openFile(
                                {
                                  scope,
                                  path: entry.path,
                                  displayName: label,
                                  previewKind: entry.previewKind,
                                  size: entry.size,
                                  modifiedAt: entry.modifiedAt,
                                },
                                req
                              )
                            }
                          >
                            {rowNode}
                          </FileContextMenu>
                        )
                      }}
                      renderFileAction={(entry) => {
                        const label = entry.displayName || entry.name
                        const dlKey = `${scope}:${entry.path}`
                        const isDownloading = downloadingKey === dlKey
                        const rowSource = createEntityFileSource({
                          adapter: adapterRef.current,
                          scope,
                          path: entry.path,
                          fileName: label,
                          sizeBytes: entry.size,
                        })
                        return (
                          <div className="flex shrink-0 items-center gap-0.5 pr-1">
                            <FileOpenWithDropdown
                              source={rowSource}
                              onOpen={(req) =>
                                void openFile(
                                  {
                                    scope,
                                    path: entry.path,
                                    displayName: label,
                                    previewKind: entry.previewKind,
                                    size: entry.size,
                                    modifiedAt: entry.modifiedAt,
                                  },
                                  req
                                )
                              }
                              trigger={
                                <Button
                                  type="button"
                                  size="icon-xs"
                                  variant="ghost"
                                  aria-label={`打开方式 ${label}`}
                                  onClick={(e) => e.stopPropagation()}
                                  className="opacity-100 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100"
                                >
                                  <MoreHorizontalIcon className="size-3.5" />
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
                                    disabled={isDownloading}
                                    aria-label={`下载 ${label}`}
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      void handleDownload(scope, entry.path, label)
                                    }}
                                    className="shrink-0 opacity-100 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100"
                                  />
                                }
                              >
                                {isDownloading ? <Spinner /> : <DownloadIcon />}
                              </TooltipTrigger>
                              <TooltipContent side="left">下载</TooltipContent>
                            </Tooltip>
                          </div>
                        )
                      }}
                    />
                    {tree.rootTruncated && (
                      <div className="px-2 py-1 text-[11px] text-muted-foreground/80">
                        仅展示前 500 项，可继续展开具体子目录
                      </div>
                    )}
                  </div>
                )}
              </ScrollArea>
            </aside>
          )}

          <section className={cn("min-h-0 min-w-0 flex-1 flex-col bg-background",treeCollapsed ? "flex" : "hidden sm:flex")}>
            {!selectedFile ? (
              <Empty className="m-auto max-w-md border-0">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <FileTextIcon />
                  </EmptyMedia>
                  <EmptyTitle className="text-sm">选择左侧文件查看或下载</EmptyTitle>
                  <EmptyDescription className="text-xs">
                    支持直接阅读 Markdown、代码与图片，或一键下载 PPT、PDF、Excel、Word 等交付文件。
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <>
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 bg-[var(--trail-drawer-surface)] px-4 py-2.5">
                  <div className="flex min-w-0 items-center gap-2">
                    <FileTypeIcon
                      name={activeDisplayName}
                      previewKind={selectedFile.previewKind}
                      className="size-4 shrink-0 text-muted-foreground"
                    />
                    <div className="flex min-w-0 flex-col">
                      <span className="truncate text-xs font-semibold">{activeDisplayName}</span>
                      <span className="truncate font-mono text-[11px] text-muted-foreground">
                        {[
                          selectedFile.path,
                          formatFileSize(selectedFile.size),
                          formatModifiedTime(selectedFile.modifiedAt),
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {activeViewerMatch && selectedEntitySource && !isHtml && (
                      <>
                        <TrailSegmented<ViewerSurfaceMode>
                          aria-label="插件视图模式"
                          layoutId="entity-files-plugin-mode"
                          size="xs"
                          value={pluginViewerMode}
                          onValueChange={setPluginViewerMode}
                          options={[
                            { value: "canvas", label: "画布", icon: <EyeIcon className="size-3" /> },
                            { value: "source", label: "源码", icon: <Code2Icon className="size-3" /> },
                          ]}
                        />
                        <FileOpenWithDropdown
                          source={selectedEntitySource}
                          onOpen={(req) => {
                            if (selectedFile) void openFile(selectedFile, req)
                          }}
                          trigger={
                            <Button type="button" size="xs" variant="secondary">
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
                                onClick={() => pluginSurfaceRef.current?.reload()}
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
                                onClick={() => setPluginFullscreenOpen(true)}
                              />
                            }
                          >
                            <Maximize2Icon className="size-3.5" />
                          </TooltipTrigger>
                          <TooltipContent side="bottom">独立大窗打开</TooltipContent>
                        </Tooltip>
                      </>
                    )}
                    {previewMode === "text" && isHtml && (
                      <>
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <Badge
                                variant="default"
                                className="hidden cursor-help gap-1 px-1.5 py-0 text-[10px] font-normal text-muted-foreground lg:inline-flex"
                              />
                            }
                          >
                            <ShieldCheckIcon className="size-3" />
                            沙箱隔离
                          </TooltipTrigger>
                          <TooltipContent side="bottom">
                            已启用沙箱隔离预览（外链及未内联外部资源受限）
                          </TooltipContent>
                        </Tooltip>
                        <TrailSegmented<HtmlPreviewMode>
                          aria-label="HTML 视图模式"
                          layoutId="entity-files-html-mode"
                          size="xs"
                          value={htmlMode}
                          onValueChange={setHtmlMode}
                          options={[
                            { value: "preview", label: "预览", icon: <EyeIcon className="size-3" /> },
                            { value: "source", label: "源码", icon: <Code2Icon className="size-3" /> },
                          ]}
                        />
                        {htmlMode === "preview" && (
                          <>
                            <TrailSegmented<HtmlPreviewViewport>
                              aria-label="预览视口"
                              layoutId="entity-files-html-viewport"
                              size="xs"
                              className="hidden sm:inline-flex"
                              value={htmlViewport}
                              onValueChange={setHtmlViewport}
                              options={[
                                { value: "desktop", label: <span className="hidden md:inline">自适应</span>, icon: <MonitorIcon className="size-3" />, ariaLabel: "自适应宽屏" },
                                { value: "mobile", label: <span className="hidden md:inline">390px</span>, icon: <SmartphoneIcon className="size-3" />, ariaLabel: "390px 窄屏预览" },
                              ]}
                            />
                            {textContent !== null && !loadingFile && !fileError && (
                              <Tooltip>
                                <TooltipTrigger
                                  render={
                                    <Button
                                      type="button"
                                      size="icon-xs"
                                      variant="ghost"
                                      aria-label="重载视觉稿"
                                      onClick={() => setHtmlReloadNonce((n) => n + 1)}
                                    />
                                  }
                                >
                                  <RotateCwIcon className="size-3.5" />
                                </TooltipTrigger>
                                <TooltipContent side="bottom">重载画布</TooltipContent>
                              </Tooltip>
                            )}
                          </>
                        )}
                      </>
                    )}
                    {previewMode === "text" && !activeViewerMatch && !isHtml && isMarkdown && (
                      <Button
                        type="button"
                        size="xs"
                        variant={renderMarkdown ? "secondary" : "ghost"}
                        onClick={() => setRenderMarkdown((v) => !v)}
                      >
                        <EyeIcon data-icon="inline-start" />
                        {renderMarkdown ? "源码" : "渲染"}
                      </Button>
                    )}
                    {previewMode === "text" &&
                      !activeViewerMatch &&
                      ((isHtml && htmlMode === "source") ||
                        (!isHtml && (!isMarkdown || !renderMarkdown))) && (
                        <Button
                          type="button"
                          size="xs"
                          variant={wrapLines ? "secondary" : "ghost"}
                          onClick={() => setWrapLines((v) => !v)}
                        >
                          <WrapTextIcon data-icon="inline-start" />
                          换行
                        </Button>
                      )}
                    {previewMode === "text" &&
                      textContent !== null &&
                      (!isHtml || htmlMode === "source") && (
                        <Button type="button" size="xs" variant="ghost" onClick={handleCopyText}>
                          {copied ? (
                            <CheckIcon data-icon="inline-start" />
                          ) : (
                            <CopyIcon data-icon="inline-start" />
                          )}
                          {copied ? "已复制" : "复制"}
                        </Button>
                      )}
                    <BrowserButton action={browser} mode="compact" />
                    <Button
                      type="button"
                      size="xs"
                      disabled={downloadingKey === activeDownloadKey}
                      onClick={() =>
                        void handleDownload(
                          selectedFile.scope,
                          selectedFile.path,
                          activeDisplayName
                        )
                      }
                    >
                      {downloadingKey === activeDownloadKey ? (
                        <Spinner data-icon="inline-start" />
                      ) : (
                        <DownloadIcon data-icon="inline-start" />
                      )}
                      下载
                    </Button>
                  </div>
                </div>

                <BrowserPermissionBanner
                  action={browser}
                  close={() => onOpenChange(false)}
                  downloading={downloadingKey === activeDownloadKey}
                  download={() => void handleDownload(selectedFile.scope, selectedFile.path, activeDisplayName)}
                />
                {activeViewerMatch && selectedEntitySource && !isHtml ? (
                  <PluginFileViewerSurface
                    ref={pluginSurfaceRef}
                    source={selectedEntitySource}
                    matchedViewer={activeViewerMatch}
                    viewMode={pluginViewerMode}
                    wrapLines={wrapLines}
                    onViewModeChange={setPluginViewerMode}
                    onAfterFallbackOffline={() => void refreshPlugins()}
                  />
                ) : previewMode === "text" && isHtml ? (
                  <HtmlSandboxPreviewBody
                    browser={browser}
                    htmlContent={textContent}
                    previewAssets={htmlAssets}
                    previewPartial={htmlPartial}
                    loading={loadingFile}
                    error={fileError}
                    fileName={activeDisplayName}
                    mode={htmlMode}
                    viewport={htmlViewport}
                    reloadNonce={htmlReloadNonce}
                    wrapLines={wrapLines}
                    downloading={downloadingKey === activeDownloadKey}
                    onSwitchToSource={() => setHtmlMode("source")}
                    onDownload={() =>
                      void handleDownload(
                        selectedFile.scope,
                        selectedFile.path,
                        activeDisplayName
                      )
                    }
                  />
                ) : (
                  <ScrollArea className="min-h-0 flex-1">
                  {loadingFile ? (
                    <div className="flex items-center justify-center gap-2 py-16 text-xs text-muted-foreground">
                      <Spinner />
                      <span>正在加载文件…</span>
                    </div>
                  ) : fileError && previewMode !== "binary" ? (
                    <Empty className="my-12 border-0">
                      <EmptyHeader>
                        <EmptyMedia variant="icon">
                          <FileIcon />
                        </EmptyMedia>
                        <EmptyTitle className="text-sm">无法在线预览该文件</EmptyTitle>
                        <EmptyDescription className="text-xs">{fileError}</EmptyDescription>
                      </EmptyHeader>
                      <EmptyContent>
                        <Button
                          size="sm"
                          disabled={downloadingKey === activeDownloadKey}
                          onClick={() =>
                            void handleDownload(
                              selectedFile.scope,
                              selectedFile.path,
                              activeDisplayName
                            )
                          }
                        >
                          {downloadingKey === activeDownloadKey ? (
                            <Spinner data-icon="inline-start" />
                          ) : (
                            <DownloadIcon data-icon="inline-start" />
                          )}
                          下载到本地查看
                        </Button>
                      </EmptyContent>
                    </Empty>
                  ) : previewMode === "image" && imageUrl ? (
                    <div className="flex min-h-full items-center justify-center p-6">
                      <img
                        src={imageUrl}
                        alt={activeDisplayName}
                        className="max-h-[72vh] max-w-full rounded-lg border border-border/85 object-contain"
                      />
                    </div>
                  ) : previewMode === "binary" ? (
                    <Empty className="my-12 border-0">
                      <EmptyHeader>
                        <EmptyMedia variant="icon">
                          <FileTypeIcon
                            name={activeDisplayName}
                            previewKind={selectedFile.previewKind}
                          />
                        </EmptyMedia>
                        <EmptyTitle className="text-sm">{activeDisplayName}</EmptyTitle>
                        <EmptyDescription className="text-xs">
                          {fileError ||
                            "该文件为办公文档或二进制交付物，不支持纯文本渲染，请直接下载到本地打开。"}
                        </EmptyDescription>
                      </EmptyHeader>
                      <EmptyContent>
                        <Button
                          size="sm"
                          disabled={downloadingKey === activeDownloadKey}
                          onClick={() =>
                            void handleDownload(
                              selectedFile.scope,
                              selectedFile.path,
                              activeDisplayName
                            )
                          }
                        >
                          {downloadingKey === activeDownloadKey ? (
                            <Spinner data-icon="inline-start" />
                          ) : (
                            <DownloadIcon data-icon="inline-start" />
                          )}
                          下载文件
                          {selectedFile.size ? `（${formatFileSize(selectedFile.size)}）` : ""}
                        </Button>
                      </EmptyContent>
                    </Empty>
                  ) : previewMode === "text" && textContent !== null ? (
                    isMarkdown && renderMarkdown ? (
                      <div className="mx-auto max-w-3xl p-6">
                        <MarkdownContent content={textContent} onOpenFileLink={onOpenFileLink} />
                      </div>
                    ) : (
                      <pre
                        className={cn(
                          "p-4 font-mono text-xs leading-relaxed text-foreground",
                          wrapLines ? "whitespace-pre-wrap break-words" : "whitespace-pre"
                        )}
                      >
                        {textContent}
                      </pre>
                    )
                  ) : null}
                </ScrollArea>
                )}
              </>
            )}
          </section>
        </div>
      </>
  )
  const viewer = selectedEntitySource && (
    <PluginFileViewerDialog
      open={pluginFullscreenOpen}
      onOpenChange={setPluginFullscreenOpen}
      source={selectedEntitySource}
      initialViewerKey={activeViewerMatch?.key}
      initialMode={pluginViewerMode}
    />
  )
  if (embeddedCloseGuard) {
    return <div {...upload.dropProps} className="flex min-h-0 flex-1 flex-col">{body}{viewer}</div>
  }
  return (
    <Sheet open={open} onOpenChange={next => { if (next || upload.canClose()) onOpenChange(next) }}>
      <SheetContent {...upload.dropProps}
        side="right"
        showCloseButton
        className="flex w-full flex-col gap-0 p-0 data-[side=right]:w-full sm:max-w-[min(92vw,72rem)]"
      >
        {body}
      </SheetContent>
      {viewer}
    </Sheet>
  )
}
