import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import type { NormalizedImportableThreadItem } from "@/lib/importable-threads"

/**
 * 本地 CLI 历史会话导入工作台的防误触轻量确认弹层：
 * 1. 单条未授权目录导入确认（授权并导入 / 仅导入）；
 * 2. 导入进行中关闭拦截确认（后台继续并关闭 / 继续等待）。
 */
export function ImportThreadsConfirmModals({
  singleAuthPrompt,
  onCloseSingleAuth,
  onConfirmSingleImport,
  closeConfirmOpen,
  onCloseConfirmOpenChange,
  inFlightCount,
  queuedCount,
  onConfirmBackgroundClose,
}: {
  singleAuthPrompt: NormalizedImportableThreadItem | null
  onCloseSingleAuth: () => void
  onConfirmSingleImport: (item: NormalizedImportableThreadItem, authorizeWorkspace: boolean) => void
  closeConfirmOpen: boolean
  onCloseConfirmOpenChange: (open: boolean) => void
  inFlightCount: number
  queuedCount: number
  onConfirmBackgroundClose: () => void
}) {
  return (
    <>
      <Dialog
        open={Boolean(singleAuthPrompt)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) onCloseSingleAuth()
        }}
      >
        <DialogContent className="w-[calc(100vw-24px)] sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle className="text-sm font-semibold">是否同时授权该目录？</DialogTitle>
          </DialogHeader>
          {singleAuthPrompt?.workspacePath && (
            <div className="rounded-lg bg-muted px-3 py-2 font-mono text-xs break-all text-foreground">
              {singleAuthPrompt.workspacePath}
            </div>
          )}
          <p className="text-xs leading-relaxed text-muted-foreground">
            授权后导入即可直接继续对话；不授权仍可导入并查看历史。
          </p>
          <DialogFooter>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => {
                const target = singleAuthPrompt
                onCloseSingleAuth()
                if (target) onConfirmSingleImport(target, false)
              }}
            >
              仅导入（不授权）
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => {
                const target = singleAuthPrompt
                onCloseSingleAuth()
                if (target) onConfirmSingleImport(target, true)
              }}
            >
              授权目录并导入
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={closeConfirmOpen} onOpenChange={onCloseConfirmOpenChange}>
        <DialogContent className="w-[calc(100vw-24px)] sm:max-w-[400px]">
          <DialogHeader>
            <DialogTitle className="text-sm font-semibold">
              有 {inFlightCount} 个会话正在导入
            </DialogTitle>
          </DialogHeader>
          <p className="text-xs leading-relaxed text-muted-foreground">
            已开始的导入会在后台继续完成，稍后可在会话列表查看。
            {queuedCount > 0 ? `尚未开始的 ${queuedCount} 项将停止排队。` : ""}
          </p>
          <DialogFooter>
            <Button type="button" size="sm" variant="secondary" onClick={onConfirmBackgroundClose}>
              后台继续并关闭
            </Button>
            <Button
              type="button"
              size="sm"
              autoFocus
              onClick={() => onCloseConfirmOpenChange(false)}
            >
              继续等待
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
