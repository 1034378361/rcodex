import * as React from "react"
import {
  ArrowLeftIcon,
  CheckIcon,
  Code2Icon,
  CopyIcon,
  DownloadIcon,
  EyeIcon,
  FileIcon,
  FileTextIcon,
  MoreHorizontalIcon,
  ShieldAlertIcon,
  ShieldCheckIcon,
} from "lucide-react"
import { PluginFileViewerSurface, type ViewerSurfaceMode } from "@/components/file-viewer/plugin-file-viewer-surface"
import { HtmlSandboxPreviewBody } from "@/components/html-preview-canvas"
import {
  DelimitedTableView,
  HighlightedSourceView,
  LocalFileKindIcon,
  ZoomableMediaFrame,
} from "@/components/local-files/local-file-preview-renderers"
import {
  QuoteToChatPopover,
  type QuoteTargetSelection,
} from "@/components/local-files/quote-to-chat-popover"
import { MarkdownContent } from "@/components/markdown-content"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { MetaText } from "@/components/ui/tag-meta"
import { toast } from "@/components/ui/toast"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useRequestEpoch } from "@/hooks/use-request-epoch"
import { copyTextToClipboard } from "@/lib/clipboard-files"
import {
  createWorkspaceFileSource,
  triggerBrowserBlobDownload,
} from "@/lib/file-content-source"
import {
  matchFileViewers,
  resolvePreferredViewer,
  usePluginFileViewers,
} from "@/lib/file-viewer-registry"
import { isAbortError, type BotGroup, type TaskBot } from "@/lib/gateway-api"
import { useI18n } from "@/lib/i18n"
import {
  LOCAL_FILE_HARD_MAX_BYTES,
  LOCAL_FILE_VIDEO_MAX_BYTES,
  classifyLocalFile,
  formatLocalFileErrorMessage,
  formatLocalFileSize,
  isOversizeLocalFileError,
  isSensitiveLocalFileError,
  joinRootAndRelativePath,
  supportsRenderedToggle,
  type LocalFileKind,
} from "@/lib/local-files"
import { sessionsApi } from "@/lib/sessions-api"
import { cn } from "@/lib/utils"

export interface SelectedLocalFile {
  rootPath: string
  relativePath: string
  name: string
  size?: number | null
}

/**
 * 本地文件全格式只读预览面板：
 * - 复用 MarkdownContent、HtmlSandboxPreviewBody（强制 sandbox="allow-scripts"）、Shiki highlightCode 与 PluginFileViewerSurface（referenced-readonly）；
 * - SVG 严格通过 blob URL 渲染于 <img> 中，禁用内联 HTML 注入防止 XSS；
 * - 每次切换文件绑定 requestEpoch + AbortController，严格防止并发串显。
 */
export function LocalFilePreview({
  file,
  bots,
  groups,
  onBackMobile,
  onQuoteToChat,
}: {
  file: SelectedLocalFile | null
  bots: TaskBot[]
  groups: BotGroup[]
  onBackMobile: () => void
  onQuoteToChat: (target: QuoteTargetSelection, absolutePath: string) => void
}) {
  const { t } = useI18n()
  const { plugins, refresh: refreshPlugins } = usePluginFileViewers()
  const fileEpoch = useRequestEpoch()

  const [viewMode, setViewMode] = React.useState<"render" | "source">("render")
  const [pluginMode, setPluginMode] = React.useState<ViewerSurfaceMode>("canvas")
  const [loading, setLoading] = React.useState(false)
  const [downloading, setDownloading] = React.useState(false)
  const [copiedPath, setCopiedPath] = React.useState(false)
  const [textContent, setTextContent] = React.useState<string | null>(null)
  const [mediaUrl, setMediaUrl] = React.useState<string | null>(null)
  const [measuredBytes, setMeasuredBytes] = React.useState<number | null>(null)
  const [errorState, setErrorState] = React.useState<{ sensitive: boolean; message: string } | null>(null)
  const [oversizeBlocked, setOversizeBlocked] = React.useState(false)

  const mediaUrlRef = React.useRef<string | null>(null)
  const revokeMediaUrl = React.useCallback(() => {
    if (mediaUrlRef.current) {
      URL.revokeObjectURL(mediaUrlRef.current)
      mediaUrlRef.current = null
    }
    setMediaUrl(null)
  }, [])

  React.useEffect(() => () => revokeMediaUrl(), [revokeMediaUrl])

  const fileKind = React.useMemo<LocalFileKind>(
    () => (file ? classifyLocalFile(file.name) : "text"),
    [file]
  )
  const absolutePath = file ? joinRootAndRelativePath(file.rootPath, file.relativePath) : ""

  const matchedPluginViewer = React.useMemo(() => {
    if (!file) return null
    const matched = matchFileViewers(file.name, plugins)
    return resolvePreferredViewer(file.name, matched.enabledMatches)
  }, [file, plugins])

  const readonlyPluginSource = React.useMemo(() => {
    if (!file || !matchedPluginViewer) return null
    const base = createWorkspaceFileSource({
      workspacePath: file.rootPath,
      relativePath: file.relativePath,
      fileName: file.name,
      sizeBytes: file.size ?? null,
    })
    return {
      ...base,
      accessMode: "referenced-readonly" as const,
      allowWorkspaceWriteback: false,
    }
  }, [file, matchedPluginViewer])

  const showRenderToggle = Boolean(
    file && (supportsRenderedToggle(fileKind) || (matchedPluginViewer && fileKind !== "html" && fileKind !== "svg"))
  )

  React.useEffect(() => {
    setViewMode("render")
    setPluginMode("canvas")
    setTextContent(null)
    setErrorState(null)
    setOversizeBlocked(false)
    setCopiedPath(false)
    setMeasuredBytes(file?.size ?? null)
    revokeMediaUrl()

    if (!file) {
      fileEpoch.cancel()
      setLoading(false)
      return
    }

    // 命中独立插件渲染器（如 PDF/Office/DrawIO）时交由只读沙箱组件自身拉取并门禁大小
    if (matchedPluginViewer && fileKind !== "html" && fileKind !== "svg") {
      fileEpoch.cancel()
      setLoading(false)
      return
    }

    const req = fileEpoch.begin()
    setLoading(true)

    async function loadFile(target: SelectedLocalFile) {
      try {
        const sizeCap =
          fileKind === "video" ? LOCAL_FILE_VIDEO_MAX_BYTES : LOCAL_FILE_HARD_MAX_BYTES
        let sizeBytes = target.size ?? null
        if (sizeBytes === null) {
          sizeBytes = await sessionsApi.statWorkspaceFileSize(
            target.rootPath,
            target.relativePath,
            req.signal
          )
          if (!req.isCurrent()) return
          setMeasuredBytes(sizeBytes)
        }
        if (sizeBytes !== null && sizeBytes > sizeCap) {
          setOversizeBlocked(true)
          return
        }
        if (fileKind === "binary") {
          return
        }

        if (fileKind === "image" || fileKind === "video") {
          const blob = await sessionsApi.downloadWorkspaceFileBlob(
            target.rootPath,
            target.relativePath,
            req.signal
          )
          if (!req.isCurrent()) return
          if (blob.size > sizeCap) {
            setOversizeBlocked(true)
            return
          }
          setMeasuredBytes(blob.size)
          const nextUrl = URL.createObjectURL(blob)
          mediaUrlRef.current = nextUrl
          setMediaUrl(nextUrl)
          return
        }

        const blob = await sessionsApi.downloadWorkspaceFileBlob(
          target.rootPath,
          target.relativePath,
          req.signal
        )
        if (!req.isCurrent()) return
        if (blob.size > LOCAL_FILE_HARD_MAX_BYTES) {
          setOversizeBlocked(true)
          return
        }
        setMeasuredBytes(blob.size)
        const text = await blob.text()
        if (!req.isCurrent()) return
        setTextContent(text)
        if (fileKind === "svg") {
          const svgBlob = new Blob([text], { type: "image/svg+xml;charset=utf-8" })
          const nextUrl = URL.createObjectURL(svgBlob)
          mediaUrlRef.current = nextUrl
          setMediaUrl(nextUrl)
        }
      } catch (err) {
        if (!req.isCurrent() || isAbortError(err)) return
        if (isOversizeLocalFileError(err)) {
          setOversizeBlocked(true)
          return
        }
        setErrorState({
          sensitive: isSensitiveLocalFileError(err),
          message: formatLocalFileErrorMessage(err),
        })
      } finally {
        if (req.isCurrent()) setLoading(false)
      }
    }

    void loadFile(file)
    return () => fileEpoch.cancel()
  }, [file, fileEpoch, fileKind, matchedPluginViewer, revokeMediaUrl])

  async function handleCopyPath() {
    if (!absolutePath) return
    try {
      await copyTextToClipboard(absolutePath)
      setCopiedPath(true)
      toast.add({ title: t("已复制路径"), type: "success" })
      window.setTimeout(() => setCopiedPath(false), 1800)
    } catch {
      toast.add({ title: t("复制失败"), type: "error" })
    }
  }

  async function handleDownload() {
    if (!file || downloading) return
    setDownloading(true)
    try {
      const blob = await sessionsApi.downloadWorkspaceFileBlob(file.rootPath, file.relativePath)
      triggerBrowserBlobDownload(blob, file.name)
    } catch (err) {
      toast.add({
        title: t("下载失败"),
        description: formatLocalFileErrorMessage(err, t("请稍后重试")),
        type: "error",
      })
    } finally {
      setDownloading(false)
    }
  }

  if (!file) {
    return (
      <div className="flex h-full min-h-0 flex-1 items-center justify-center bg-card p-6">
        <Empty className="max-w-sm border-0">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <FileTextIcon />
            </EmptyMedia>
            <EmptyTitle className="text-sm font-medium">{t("选择左侧文件即可预览")}</EmptyTitle>
          </EmptyHeader>
        </Empty>
      </div>
    )
  }

  const sizeLabel = formatLocalFileSize(measuredBytes ?? file.size)
  const metaParts = [sizeLabel, absolutePath].filter(Boolean)
  const effectiveIsRender = matchedPluginViewer && fileKind !== "html" && fileKind !== "svg"
    ? pluginMode === "canvas"
    : viewMode === "render"

  const setToggleMode = (next: "render" | "source") => {
    if (matchedPluginViewer && fileKind !== "html" && fileKind !== "svg") {
      setPluginMode(next === "render" ? "canvas" : "source")
    } else {
      setViewMode(next)
    }
  }

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-card">
      {/* 52px 预览顶栏，与左栏水平基准线齐平 */}
      <header className="flex h-[52px] shrink-0 items-center justify-between gap-2 border-b border-border/70 px-3 sm:px-4">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label={t("返回文件列表")}
            onClick={onBackMobile}
            className="shrink-0 md:hidden"
          >
            <ArrowLeftIcon className="size-4" />
          </Button>
          <LocalFileKindIcon kind={fileKind} className="size-4 shrink-0" />
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-sm leading-tight font-semibold text-foreground">
              {file.name}
            </span>
            {metaParts.length > 0 && (
              <button
                type="button"
                onClick={() => void handleCopyPath()}
                title={absolutePath}
                className="hidden min-w-0 max-w-full items-center gap-1 text-left sm:inline-flex"
              >
                <MetaText className="truncate font-mono text-[11.5px] hover:text-foreground">
                  {metaParts.join(" · ")}
                </MetaText>
              </button>
            )}
          </div>
        </div>

        {/* 桌面端动作区（<= 4 项） */}
        <div className="hidden shrink-0 items-center gap-1.5 md:flex">
          {showRenderToggle && (
            <div className="inline-flex h-[30px] items-center rounded-lg bg-muted p-0.5">
              <button
                type="button"
                onClick={() => setToggleMode("render")}
                className={cn(
                  "inline-flex h-full items-center gap-1 rounded-md px-2.5 text-xs font-medium transition-colors",
                  effectiveIsRender
                    ? "bg-card text-foreground shadow-xs dark:bg-accent"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                <EyeIcon className="size-3" />
                <span>{t("渲染")}</span>
              </button>
              <button
                type="button"
                onClick={() => setToggleMode("source")}
                className={cn(
                  "inline-flex h-full items-center gap-1 rounded-md px-2.5 text-xs font-medium transition-colors",
                  !effectiveIsRender
                    ? "bg-card text-foreground shadow-xs dark:bg-accent"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                <Code2Icon className="size-3" />
                <span>{t("源码")}</span>
              </button>
            </div>
          )}

          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  aria-label={t("复制路径")}
                  onClick={() => void handleCopyPath()}
                  className="size-[30px]"
                />
              }
            >
              {copiedPath ? (
                <CheckIcon className="size-4 text-success-foreground" />
              ) : (
                <CopyIcon className="size-4" />
              )}
            </TooltipTrigger>
            <TooltipContent side="bottom">{t("复制路径")}</TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  disabled={downloading}
                  aria-label={t("下载")}
                  onClick={() => void handleDownload()}
                  className="size-[30px]"
                />
              }
            >
              {downloading ? <Spinner className="size-3.5" /> : <DownloadIcon className="size-4" />}
            </TooltipTrigger>
            <TooltipContent side="bottom">{t("下载")}</TooltipContent>
          </Tooltip>

          <QuoteToChatPopover
            bots={bots}
            groups={groups}
            disabled={!absolutePath}
            onSelect={(target) => onQuoteToChat(target, absolutePath)}
          />
        </div>

        {/* 窄屏（375px）收敛动作区：引用按钮 + 更多菜单 */}
        <div className="flex shrink-0 items-center gap-1 md:hidden">
          <QuoteToChatPopover
            bots={bots}
            groups={groups}
            compactTrigger
            disabled={!absolutePath}
            onSelect={(target) => onQuoteToChat(target, absolutePath)}
          />
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button type="button" size="icon-sm" variant="ghost" aria-label={t("更多操作")} />
              }
            >
              <MoreHorizontalIcon className="size-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-36">
              {showRenderToggle && (
                <>
                  <DropdownMenuItem onClick={() => setToggleMode("render")}>
                    <EyeIcon className="size-4" />
                    <span>{t("渲染")}</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => setToggleMode("source")}>
                    <Code2Icon className="size-4" />
                    <span>{t("源码")}</span>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                </>
              )}
              <DropdownMenuItem onClick={() => void handleCopyPath()}>
                <CopyIcon className="size-4" />
                <span>{t("复制路径")}</span>
              </DropdownMenuItem>
              <DropdownMenuItem disabled={downloading} onClick={() => void handleDownload()}>
                <DownloadIcon className="size-4" />
                <span>{t("下载")}</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      {/* HTML / SVG 安全沙箱预览提示条 */}
      {(fileKind === "html" || fileKind === "svg") && viewMode === "render" && !loading && !errorState && !oversizeBlocked && (
        <div className="flex h-[34px] shrink-0 items-center justify-between gap-2 border-b border-border/70 bg-muted/65 px-3 sm:px-4">
          <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            <ShieldCheckIcon className="size-3.5 shrink-0 text-info-foreground" />
            <span className="truncate">{t("安全预览中 · 可切换源码查看")}</span>
          </div>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            onClick={() => setViewMode("source")}
            className="h-6 shrink-0 px-2 text-xs"
          >
            {t("查看源码")}
          </Button>
        </div>
      )}

      {/* 内容画布 */}
      {matchedPluginViewer && readonlyPluginSource && fileKind !== "html" && fileKind !== "svg" ? (
        <PluginFileViewerSurface
          source={readonlyPluginSource}
          matchedViewer={matchedPluginViewer}
          viewMode={pluginMode}
          onViewModeChange={setPluginMode}
          onAfterFallbackOffline={() => void refreshPlugins()}
        />
      ) : loading ? (
        <div className="flex min-h-0 flex-1 flex-col gap-3 p-6">
          <Skeleton className="h-6 w-1/3 rounded-md" />
          <Skeleton className="h-4 w-4/5 rounded-md" />
          <Skeleton className="h-4 w-2/3 rounded-md" />
          <Skeleton className="mt-2 min-h-40 flex-1 rounded-xl" />
        </div>
      ) : errorState ? (
        <div className="flex min-h-0 flex-1 items-center justify-center p-6">
          <Empty className="max-w-md border-0">
            <EmptyHeader>
              <EmptyMedia
                variant="icon"
                className={cn(
                  errorState.sensitive && "bg-destructive-soft text-destructive-foreground"
                )}
              >
                <ShieldAlertIcon />
              </EmptyMedia>
              <EmptyTitle className="text-sm font-medium text-foreground">
                {errorState.message}
              </EmptyTitle>
            </EmptyHeader>
            <EmptyContent>
              <Button type="button" size="sm" variant="secondary" onClick={() => void handleCopyPath()}>
                <CopyIcon data-icon="inline-start" />
                <span>{t("复制路径")}</span>
              </Button>
            </EmptyContent>
          </Empty>
        </div>
      ) : oversizeBlocked || fileKind === "binary" ? (
        <div className="flex min-h-0 flex-1 items-center justify-center p-6">
          <Empty className="max-w-md border-0">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <FileIcon />
              </EmptyMedia>
              <EmptyTitle className="text-sm font-medium">
                {oversizeBlocked ? t("文件较大，请下载查看") : t("该文件暂不支持在线预览")}
              </EmptyTitle>
              <EmptyDescription className="text-xs">
                <span className="font-mono tabular-nums">
                  {[file.name, sizeLabel].filter(Boolean).join(" · ")}
                </span>
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent className="flex flex-wrap items-center justify-center gap-2">
              <Button type="button" size="sm" disabled={downloading} onClick={() => void handleDownload()}>
                {downloading ? <Spinner data-icon="inline-start" /> : <DownloadIcon data-icon="inline-start" />}
                <span>{t("下载文件")}</span>
              </Button>
              <Button type="button" size="sm" variant="secondary" onClick={() => void handleCopyPath()}>
                <CopyIcon data-icon="inline-start" />
                <span>{t("复制路径")}</span>
              </Button>
            </EmptyContent>
          </Empty>
        </div>
      ) : fileKind === "image" && mediaUrl ? (
        <ZoomableMediaFrame src={mediaUrl} alt={file.name} />
      ) : fileKind === "video" && mediaUrl ? (
        <div className="flex min-h-0 flex-1 items-center justify-center bg-muted/25 p-5">
          <video
            src={mediaUrl}
            controls
            playsInline
            className="max-h-[75vh] max-w-full rounded-xl bg-black shadow-sm"
          />
        </div>
      ) : fileKind === "svg" && viewMode === "render" && mediaUrl ? (
        <ZoomableMediaFrame src={mediaUrl} alt={file.name} isSvg />
      ) : fileKind === "html" && viewMode === "render" ? (
        <HtmlSandboxPreviewBody
          htmlContent={textContent}
          loading={false}
          error=""
          fileName={file.name}
          mode="preview"
          viewport="desktop"
          reloadNonce={0}
          downloading={downloading}
          onSwitchToSource={() => setViewMode("source")}
          onDownload={() => void handleDownload()}
        />
      ) : fileKind === "markdown" && viewMode === "render" && textContent !== null ? (
        <div className="min-h-0 flex-1 overflow-y-auto bg-card">
          <div className="mx-auto max-w-[780px] px-5 py-6 sm:px-8 sm:py-7">
            <MarkdownContent content={textContent} />
          </div>
        </div>
      ) : (fileKind === "csv" || fileKind === "tsv") && textContent !== null ? (
        <DelimitedTableView
          content={textContent}
          delimiter={fileKind === "tsv" ? "\t" : ","}
        />
      ) : textContent !== null ? (
        <HighlightedSourceView content={textContent} fileName={file.name} />
      ) : null}
    </div>
  )
}
