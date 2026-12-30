import * as React from "react"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { toast } from "@/components/ui/toast"
import { archiveDeliverablesToLocalFolder } from "@/office/local-folders/office-local-folders-api"
import type { MessageDeliverableRef } from "@/office/office-p1-api"

/**
 * 成品卡片「存回目录」极简轻确认（O_EXCL 只增不覆，零绝对路径）。
 */
export function OfficeSaveToFolderDialog({
  target,
  folderId,
  folderAlias,
  onClose,
}: {
  target: MessageDeliverableRef | null
  folderId?: string
  folderAlias?: string
  onClose: () => void
}) {
  const [saving, setSaving] = React.useState(false)

  const handleConfirm = async () => {
    if (!target || !folderId || saving) return
    setSaving(true)
    try {
      const res = await archiveDeliverablesToLocalFolder({
        folderId,
        artifactIds: [target.artifactId],
      })
      if (res.ok && res.savedCount > 0) {
        toast.add({
          title: `已存入「${res.folderAlias || folderAlias || "本地目录"}」`,
          type: "success",
        })
        onClose()
      } else {
        const firstErr = res.results?.[0]?.userMessage
        toast.add({
          title: firstErr || "存回目录失败，请确认目录是否可写入",
          type: "warning",
        })
      }
    } catch {
      toast.add({ title: "存回目录失败，请稍后重试", type: "error" })
    } finally {
      setSaving(false)
    }
  }

  return (
    <AlertDialog open={Boolean(target)} onOpenChange={(open) => !open && !saving && onClose()}>
      <AlertDialogContent className="rounded-[var(--radius-2xl)] bg-[var(--office-card)] text-[var(--office-fg)]">
        <AlertDialogHeader>
          <AlertDialogTitle>存回本地目录？</AlertDialogTitle>
          <AlertDialogDescription>
            将作为新文件存入「{folderAlias || "已关联目录"}」，不会覆盖原有文件。
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={saving} className="max-sm:min-h-[44px]">
            取消
          </AlertDialogCancel>
          <AlertDialogAction
            disabled={saving || !folderId}
            onClick={(e) => {
              e.preventDefault()
              void handleConfirm()
            }}
            className="bg-[var(--office-primary)] text-[var(--office-primary-fg)] disabled:opacity-50 max-sm:min-h-[44px]"
          >
            {saving ? "存入中…" : "确认存入"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
