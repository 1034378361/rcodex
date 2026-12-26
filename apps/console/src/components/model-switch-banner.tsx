import * as React from "react"
import { AlertTriangleIcon, XIcon } from "lucide-react"
import { ConfirmAlertDialog } from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { useI18n } from "@/lib/i18n"
import {
  formatModelSwitchBannerText,
  formatModelSwitchConfirmDescription,
  type ModelSwitchNotice,
} from "@/lib/model-switch-notice"

export interface ModelSwitchBannerProps {
  notice: ModelSwitchNotice | null
  dismissed?: boolean
  isBusy?: boolean
  onDismiss: () => void
  onConfirmReset: () => Promise<void> | void
}

/**
 * PATROL-58：活跃对话中途修改模型后的顶部软底轻提示条 + 极简二次确认闭环。
 * 复用 Console V3 `bg-warning-soft text-warning-foreground` 语义色，绝不遮挡底部输入框。
 */
export function ModelSwitchBanner({
  notice,
  dismissed = false,
  isBusy = false,
  onDismiss,
  onConfirmReset,
}: ModelSwitchBannerProps) {
  const { t } = useI18n()
  const [confirmOpen, setConfirmOpen] = React.useState(false)
  const [resetting, setResetting] = React.useState(false)

  // 当提示消失或任务进入运行态时自动关闭确认弹窗，避免过时提交
  React.useEffect(() => {
    if (!notice || dismissed || isBusy) {
      setConfirmOpen(false)
    }
  }, [notice, dismissed, isBusy])

  if (!notice || dismissed) return null

  const bannerText = t(formatModelSwitchBannerText(notice))
  const confirmDescription = t(formatModelSwitchConfirmDescription(notice))

  async function handleConfirm() {
    if (resetting || isBusy) return
    setResetting(true)
    try {
      await onConfirmReset()
      setConfirmOpen(false)
    } finally {
      setResetting(false)
    }
  }

  return (
    <>
      <div
        role="status"
        aria-live="polite"
        className="flex min-h-10 shrink-0 flex-wrap items-center justify-between gap-2 bg-warning-soft px-4 py-2 text-xs text-warning-foreground"
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <AlertTriangleIcon className="size-3.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 break-words leading-5">{bannerText}</span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            type="button"
            size="xs"
            variant="secondary"
            disabled={isBusy || resetting}
            onClick={() => setConfirmOpen(true)}
          >
            {resetting && <Spinner className="size-3" />}
            {isBusy ? t("任务运行中，完成后可新开") : t("新开对话生效")}
          </Button>
          <button
            type="button"
            aria-label={t("忽略提示")}
            disabled={resetting}
            onClick={onDismiss}
            className="inline-flex size-6 items-center justify-center rounded-md text-warning-foreground/80 transition-colors hover:bg-black/5 hover:text-warning-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-current dark:hover:bg-white/10"
          >
            <XIcon className="size-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      <ConfirmAlertDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={t("开启新对话以启用新模型？")}
        description={confirmDescription}
        cancelLabel={t("取消")}
        confirmLabel={t("确认新开")}
        destructive={false}
        pending={resetting}
        onConfirm={handleConfirm}
      />
    </>
  )
}
