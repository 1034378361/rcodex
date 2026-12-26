import * as React from "react"
import {
  AlertCircleIcon,
  ArrowLeftIcon,
  CheckIcon,
  ChevronRightIcon,
  CopyIcon,
  FileCodeIcon,
  FileIcon,
  FileTextIcon,
  RotateCcwIcon,
  WrapTextIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Skeleton } from "@/components/ui/skeleton"
import { toast } from "@/components/ui/toast"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useRequestEpoch } from "@/hooks/use-request-epoch"
import { copyTextToClipboard } from "@/lib/clipboard-files"
import { isAbortError } from "@/lib/gateway-api"
import {
  extractSkillBundleErrorCode,
  formatBundleBytes,
  formatSkillBundleErrorMessage,
  type SkillCompanionFileContentResponse,
  type SkillCompanionFileItem,
} from "@/lib/skill-bundle-import"
import { skillCenterApi } from "@/lib/skill-center-api"
import { cn } from "@/lib/utils"

/**
 * 编辑技能抽屉内的「附属文件（只读）」Tab：
 * - 展示除 SKILL.md 外的全部附属文件清单；
 * - 点击任意文件在抽屉内原地钻取只读预览（禁止套娃 Dialog，零编辑/删除按钮）；
 * - 绑定 requestEpoch + AbortController 防快切串显，413/415 友好降级。
 */
export function SkillCompanionFilesTab({
  skillId,
  active,
}: {
  skillId: string
  active: boolean
}) {
  const listEpoch = useRequestEpoch()
  const contentEpoch = useRequestEpoch()

  const [loadingList, setLoadingList] = React.useState(false)
  const [listError, setListError] = React.useState("")
  const [files, setFiles] = React.useState<SkillCompanionFileItem[]>([])

  const [selectedFile, setSelectedFile] = React.useState<SkillCompanionFileItem | null>(null)
  const [loadingContent, setLoadingContent] = React.useState(false)
  const [contentData, setContentData] = React.useState<SkillCompanionFileContentResponse | null>(
    null
  )
  const [contentBlocked, setContentBlocked] = React.useState(false)
  const [contentError, setContentError] = React.useState("")
  const [wrapLines, setWrapLines] = React.useState(false)
  const [copied, setCopied] = React.useState(false)

  const loadFiles = React.useCallback(async () => {
    const req = listEpoch.begin()
    setLoadingList(true)
    setListError("")
    try {
      const resp = await skillCenterApi.listSkillFiles(skillId, req.signal)
      if (!req.isCurrent()) return
      setFiles((resp.files || []).filter((f) => !f.isEntry))
    } catch (err) {
      if (!req.isCurrent() || isAbortError(err)) return
      setListError(formatSkillBundleErrorMessage(err, "无法读取附属文件列表"))
    } finally {
      if (req.isCurrent()) setLoadingList(false)
    }
  }, [skillId, listEpoch])

  React.useEffect(() => {
    setSelectedFile(null)
    setContentData(null)
    setContentBlocked(false)
    setContentError("")
    contentEpoch.cancel()
    if (active && skillId) {
      void loadFiles()
    }
    return () => {
      listEpoch.cancel()
      contentEpoch.cancel()
    }
  }, [active, skillId, loadFiles, listEpoch, contentEpoch])

  const openFilePreview = React.useCallback(
    async (file: SkillCompanionFileItem) => {
      setSelectedFile(file)
      setContentData(null)
      setContentError("")
      setCopied(false)

      if (!file.previewable) {
        contentEpoch.cancel()
        setContentBlocked(true)
        setLoadingContent(false)
        return
      }

      const req = contentEpoch.begin()
      setContentBlocked(false)
      setLoadingContent(true)
      try {
        const resp = await skillCenterApi.readSkillFileContent(skillId, file.path, req.signal)
        if (!req.isCurrent()) return
        setContentData(resp)
      } catch (err) {
        if (!req.isCurrent() || isAbortError(err)) return
        const code = extractSkillBundleErrorCode(err)
        if (code === "skill_file_too_large" || code === "skill_file_binary") {
          setContentBlocked(true)
          return
        }
        setContentError(formatSkillBundleErrorMessage(err, "无法读取文件内容"))
      } finally {
        if (req.isCurrent()) setLoadingContent(false)
      }
    },
    [skillId, contentEpoch]
  )

  const handleCopyContent = async () => {
    if (!contentData?.content) return
    try {
      await copyTextToClipboard(contentData.content)
      setCopied(true)
      toast.add({ title: "已复制文件内容", type: "success" })
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      toast.add({ title: "复制失败", type: "error" })
    }
  }

  // 抽屉内原地钻取单文件只读预览态
  if (selectedFile) {
    const lines = contentData ? contentData.content.split(/\r?\n/) : []
    return (
      <div className="flex min-h-0 flex-1 flex-col gap-3">
        <div className="flex h-[42px] shrink-0 items-center justify-between gap-2 border-b border-border/60 pb-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={() => {
                contentEpoch.cancel()
                setSelectedFile(null)
                setContentData(null)
                setContentBlocked(false)
                setContentError("")
              }}
              className="h-7 shrink-0 gap-1 px-2 text-xs"
            >
              <ArrowLeftIcon className="size-3.5" />
              <span>返回列表</span>
            </Button>
            <span
              title={selectedFile.path}
              className="min-w-0 truncate font-mono text-xs font-medium text-foreground"
            >
              {selectedFile.path}
            </span>
            <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">
              {formatBundleBytes(selectedFile.bytes)}
            </span>
          </div>

          {contentData && (
            <div className="flex shrink-0 items-center gap-1">
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      size="icon-xs"
                      variant={wrapLines ? "secondary" : "ghost"}
                      aria-label="自动换行"
                      onClick={() => setWrapLines((prev) => !prev)}
                    />
                  }
                >
                  <WrapTextIcon className="size-3.5" />
                </TooltipTrigger>
                <TooltipContent side="bottom">自动换行</TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      aria-label="复制"
                      onClick={() => void handleCopyContent()}
                    />
                  }
                >
                  {copied ? (
                    <CheckIcon className="size-3.5 text-success-foreground" />
                  ) : (
                    <CopyIcon className="size-3.5" />
                  )}
                </TooltipTrigger>
                <TooltipContent side="bottom">复制</TooltipContent>
              </Tooltip>
            </div>
          )}
        </div>

        {loadingContent ? (
          <div className="space-y-2 py-2">
            <Skeleton className="h-4 w-2/3 rounded" />
            <Skeleton className="h-4 w-5/6 rounded" />
            <Skeleton className="h-4 w-1/2 rounded" />
            <Skeleton className="h-32 w-full rounded-xl" />
          </div>
        ) : contentBlocked ? (
          <div className="flex flex-1 items-center justify-center py-10">
            <Empty className="max-w-xs border-0">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <FileIcon />
                </EmptyMedia>
                <EmptyTitle className="text-xs font-medium leading-relaxed">
                  该文件为二进制或体积超过 512 KB，暂不支持在线预览
                </EmptyTitle>
                <EmptyDescription className="font-mono text-[11px] tabular-nums">
                  {selectedFile.path} · {formatBundleBytes(selectedFile.bytes)}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          </div>
        ) : contentError ? (
          <div className="flex flex-col items-center justify-center gap-2.5 py-10 text-center">
            <AlertCircleIcon className="size-5 text-destructive-foreground" />
            <p className="text-xs text-foreground">{contentError}</p>
            <Button
              type="button"
              size="xs"
              variant="secondary"
              onClick={() => void openFilePreview(selectedFile)}
            >
              <RotateCcwIcon data-icon="inline-start" className="size-3" />
              重试
            </Button>
          </div>
        ) : contentData ? (
          <div className="min-h-0 flex-1 overflow-auto rounded-xl bg-muted p-3 font-mono text-[12px] leading-relaxed text-foreground">
            <table className="w-full border-collapse">
              <tbody>
                {lines.map((line, idx) => (
                  <tr key={idx}>
                    <td className="w-9 pr-3 text-right align-top text-[11px] text-muted-foreground/65 select-none tabular-nums">
                      {idx + 1}
                    </td>
                    <td
                      className={cn(
                        "align-top",
                        wrapLines ? "break-all whitespace-pre-wrap" : "whitespace-pre"
                      )}
                    >
                      {line || " "}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>
    )
  }

  // 清单态
  if (loadingList) {
    return (
      <div className="space-y-2 py-1">
        <Skeleton className="h-10 w-full rounded-xl" />
        <Skeleton className="h-10 w-full rounded-xl" />
        <Skeleton className="h-10 w-4/5 rounded-xl" />
      </div>
    )
  }

  if (listError) {
    return (
      <div className="flex flex-col items-center justify-center gap-2.5 py-10 text-center">
        <AlertCircleIcon className="size-5 text-destructive-foreground" />
        <p className="text-xs text-foreground">{listError}</p>
        <Button type="button" size="xs" variant="secondary" onClick={() => void loadFiles()}>
          <RotateCcwIcon data-icon="inline-start" className="size-3" />
          重试
        </Button>
      </div>
    )
  }

  if (files.length === 0) {
    return (
      <div className="py-12 text-center text-xs text-muted-foreground">
        暂无附属文件
      </div>
    )
  }

  return (
    <div className="overflow-hidden rounded-xl bg-muted/55">
      {files.map((file) => (
        <button
          key={file.path}
          type="button"
          onClick={() => void openFilePreview(file)}
          className="flex h-10 w-full cursor-pointer items-center gap-2 border-b border-border/50 px-3 text-left text-xs transition-colors last:border-b-0 hover:bg-accent/55"
        >
          {file.isScript ? (
            <FileCodeIcon className="size-3.5 shrink-0 text-warning-foreground" />
          ) : (
            <FileTextIcon className="size-3.5 shrink-0 text-muted-foreground" />
          )}
          <span
            title={file.path}
            className="min-w-0 flex-1 truncate font-mono text-[12px] text-foreground"
          >
            {file.path}
          </span>
          {file.isScript && (
            <span className="shrink-0 rounded-md bg-warning-soft px-1.5 py-0.5 text-[11px] text-warning-foreground">
              脚本
            </span>
          )}
          <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">
            {formatBundleBytes(file.bytes)}
          </span>
          <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground/70" />
        </button>
      ))}
    </div>
  )
}
