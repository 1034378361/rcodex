import { useState } from "react"
import { useI18n } from "@/lib/i18n"
import { ConfirmAlertDialog } from "./ui/alert-dialog"

export function AlwaysApproval({
  disabled,
  source,
  title,
  onConfirm,
}: {
  disabled: boolean
  source: string
  title: string
  onConfirm: () => Promise<void>
}) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  return (
    <>
      <details>
        <summary>⋯</summary>
        <button
          type="button"
          className="min-h-11 rounded-xl px-3 text-sm hover:bg-muted disabled:opacity-50"
          disabled={disabled}
          onClick={() => setOpen(true)}
        >
          {t("同类始终允许")}
        </button>
      </details>
      <ConfirmAlertDialog
        open={open && !disabled}
        onOpenChange={setOpen}
        title={t("同类始终允许")}
        description={t("以后遇到同类操作将自动允许。")}
        extraContent={
          <p className="text-sm break-all">
            {source} · {title}
          </p>
        }
        cancelLabel={t("取消")}
        confirmLabel={t("确认")}
        destructive={false}
        onConfirm={() => {
          setOpen(false)
          if (!disabled) return onConfirm()
        }}
      />
    </>
  )
}
