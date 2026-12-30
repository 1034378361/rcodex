import * as React from "react"
import type { FileOpenActionRequest } from "@/components/file-viewer/file-context-menu"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { useRequestEpoch } from "@/hooks/use-request-epoch"
import {
  captureGroupFileScope,
  invalidateBotGroupFile,
  type BotGroupFileLink,
} from "@/lib/botgroup-file-source"
import { copyTextToClipboard } from "@/lib/clipboard-files"
import {
  extractSuggestedDirectory,
  formatFileAccessErrorToast,
  pathTailName,
  type FileAccessEntryType,
} from "@/lib/file-access-errors"
import { isAbortError } from "@/lib/gateway-api"
import { useI18n } from "@/lib/i18n"
import { platformApi } from "@/lib/platform-api"

export type OpenResolvedGroupFile = (
  link: BotGroupFileLink,
  resolved: Awaited<ReturnType<BotGroupFileLink["resolve"]>>,
  action?: FileOpenActionRequest
) => Promise<void>

type AccessPrompt = {
  epoch: number
  fileName: string
  root: string
  entryType: FileAccessEntryType
  authorize: () => Promise<void>
}

export interface ExternalFileAccessTask<TResolved> {
  fileName: string
  resolve: (signal: AbortSignal) => Promise<TResolved>
  onResolved: (resolved: TResolved) => Promise<void> | void
  onAfterAuthorize?: () => void
}

/**
 * 三端（协作群 / 智能体单聊 / 普通会话）统一外部文件与目录访问 Hook：
 * - 绑定 requestEpoch + AbortController + 节点/鉴权作用域，严格防快点串显与跨节点误授权；
 * - 命中 403 *_external_root_not_allowed（含合法 suggestedRoot）弹出统一授权确认弹窗，授权后自动重试 1 次；
 * - 其余异常按 6 类精确错误码映射为面向用户的人话 Toast。
 */
export function useExternalFileAccess(scopeKey: string | undefined) {
  const requests = useRequestEpoch()
  const [prompt, setPrompt] = React.useState<AccessPrompt | null>(null)

  React.useLayoutEffect(() => {
    setPrompt(null)
    return requests.cancel
  }, [scopeKey, requests])

  const runAccess = React.useCallback(
    <TResolved,>(task: ExternalFileAccessTask<TResolved>) => {
      if (!scopeKey) return
      const request = requests.begin()
      const sameScope = captureGroupFileScope()
      const current = () => request.isCurrent() && sameScope()
      setPrompt(null)

      async function attempt(allowPrompt: boolean) {
        let resolving = true
        try {
          const resolved = await task.resolve(request.signal)
          if (!current()) return
          resolving = false
          await task.onResolved(resolved)
        } catch (error) {
          if (!current() || isAbortError(error)) return
          const suggestion =
            resolving && allowPrompt ? extractSuggestedDirectory(error) : null
          if (suggestion) {
            setPrompt({
              epoch: request.epoch,
              root: suggestion.root,
              fileName: suggestion.fileName || task.fileName,
              entryType: suggestion.entryType,
              authorize: async () => {
                if (!request.isCurrent()) return
                if (!sameScope()) {
                  setPrompt(null)
                  return
                }
                await platformApi.addFilesystemRoot(suggestion.root)
                if (!request.isCurrent()) return
                setPrompt(null)
                if (!sameScope()) return
                task.onAfterAuthorize?.()
                // 授权后仅自动重试 1 次，避免死循环。
                await attempt(false)
              },
            })
            return
          }
          toast.add(formatFileAccessErrorToast(error, task.fileName))
        }
      }

      void attempt(true)
    },
    [scopeKey, requests]
  )

  return {
    runAccess,
    cancelAccess: requests.cancel,
    accessDialog: prompt && (
      <FileAccessDialog
        key={prompt.epoch}
        prompt={prompt}
        onCancel={() => {
          requests.cancel()
          setPrompt(null)
        }}
      />
    ),
  }
}

export function useBotGroupFileAccess(
  groupId: string | undefined,
  openResolved: OpenResolvedGroupFile
) {
  const { runAccess, accessDialog } = useExternalFileAccess(groupId)

  const openGroupFile = React.useCallback(
    (link: BotGroupFileLink, action?: FileOpenActionRequest) => {
      if (!groupId || link.groupId !== groupId) return
      runAccess({
        fileName: link.fileName,
        resolve: () => link.resolve(),
        onResolved: (resolved) => openResolved(link, resolved, action),
        onAfterAuthorize: () => invalidateBotGroupFile(link.groupId, link.href, link.messageSeq),
      })
    },
    [groupId, openResolved, runAccess]
  )

  return { openGroupFile, accessDialog }
}

function FileAccessDialog({
  prompt,
  onCancel,
}: {
  prompt: AccessPrompt
  onCancel: () => void
}) {
  const { t } = useI18n()
  const [busy, setBusy] = React.useState(false)
  const lock = React.useRef(false)
  const [error, setError] = React.useState("")
  const [copied, setCopied] = React.useState(false)

  const isDirectory = prompt.entryType === "directory"
  const tailName = pathTailName(prompt.root)
  const showSubName =
    Boolean(prompt.fileName) && (!isDirectory || prompt.fileName !== tailName)

  const authorize = async () => {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError("")
    try {
      await prompt.authorize()
    } catch (err) {
      lock.current = false
      setBusy(false)
      setError(
        err instanceof Error && err.message ? err.message : "目录授权失败"
      )
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !lock.current) onCancel()
      }}
    >
      <DialogContent
        showCloseButton={false}
        className="max-h-[90dvh] overflow-y-auto sm:max-w-lg"
      >
        <DialogHeader>
          <DialogTitle>
            {isDirectory
              ? "允许访问此目录以浏览文件夹？"
              : "允许访问此目录以打开文件？"}
          </DialogTitle>
          {showSubName && (
            <DialogDescription className="break-all">
              {prompt.fileName}
            </DialogDescription>
          )}
        </DialogHeader>
        <code
          dir="ltr"
          className="max-h-40 overflow-auto rounded-md bg-muted p-3 text-xs break-all whitespace-pre-wrap select-text"
        >
          {prompt.root}
        </code>
        <p className="text-xs text-muted-foreground">
          授权后将以只读方式浏览该目录及其子目录
        </p>
        {error && (
          <p role="alert" className="text-sm break-words text-destructive">
            {t(error)}
          </p>
        )}
        <DialogFooter className="flex-wrap">
          <Button
            variant="ghost"
            disabled={busy}
            onClick={async () => {
              try {
                await copyTextToClipboard(prompt.root)
                setCopied(true)
              } catch {
                setError("复制失败，请手动选中复制")
              }
            }}
          >
            {copied ? t("已复制") : t("复制路径")}
          </Button>
          <Button variant="secondary" disabled={busy} onClick={onCancel}>
            取消
          </Button>
          <Button disabled={busy} onClick={authorize}>
            {busy && <Spinner />}
            {isDirectory ? "授权并浏览" : "授权并打开"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
