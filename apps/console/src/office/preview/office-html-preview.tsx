import { useEffect, useState } from "react"
import {
  HtmlPreviewDialog,
  HtmlSandboxPreviewBody,
} from "@/components/html-preview-canvas"
import { Button } from "@/components/ui/button"
import { useI18n } from "@/lib/i18n"
import {
  HtmlTooLarge,
  readOfficeHtml,
  type OfficeHtmlSource,
} from "@/lib/office-html-preview"
import { triggerOfficeBlobDownload } from "@/office/office-attachments"

import type { HtmlPreviewLoadedAsset } from "@/lib/html-preview-protocol"

type Result = {
  source: OfficeHtmlSource
  html: string | null
  blob?: Blob
  previewAssets?: HtmlPreviewLoadedAsset[]
  previewPartial?: boolean
  error: string
}

export function OfficeHtmlPreview({
  source,
  onClose,
}: {
  source: OfficeHtmlSource
  onClose?: () => void
}) {
  const { t } = useI18n()
  const [result, setResult] = useState<Result>()
  const [showCode, setShowCode] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    void readOfficeHtml(source, signal)
      .then((data) => {
        if (!signal.aborted) setResult({ ...data, source, error: "" })
      })
      .catch((error) => {
        if (!signal.aborted)
          setResult({
            source,
            html: null,
            error:
              error instanceof HtmlTooLarge
                ? "文件超出 20 MB 在线预览上限，请直接下载查看"
                : "暂时无法在线预览该文件，请稍后重试",
          })
      })
    return () => controller.abort()
  }, [source])
  const current = result?.source === source ? result : undefined
  const props = {
    fileName: source.name,
    loading: !current,
    htmlContent: current?.html ?? null,
    previewAssets: current?.previewAssets ?? null,
    previewPartial: current?.previewPartial ?? false,
    error: current?.error ? t(current.error) : "",
  }
  const blob = current?.blob
  if (onClose)
    return (
      <HtmlPreviewDialog
        {...props}
        open
        onOpenChange={(open) => {
          if (!open) onClose()
        }}
        onDownload={
          blob ? () => triggerOfficeBlobDownload(blob, source.name) : undefined
        }
      />
    )
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {current?.html && (
        <div className="flex justify-end gap-1 px-3 py-1">
          <Button
            variant={showCode ? "ghost" : "secondary"}
            aria-pressed={!showCode}
            size="sm"
            className="max-sm:min-h-11"
            onClick={() => setShowCode(false)}
          >
            {t("渲染")}
          </Button>
          <Button
            variant={showCode ? "secondary" : "ghost"}
            aria-pressed={showCode}
            size="sm"
            className="max-sm:min-h-11"
            onClick={() => setShowCode(true)}
          >
            {t("源码")}
          </Button>
        </div>
      )}
      <HtmlSandboxPreviewBody
        {...props}
        mode={showCode ? "source" : "preview"}
        viewport="desktop"
        reloadNonce={0}
      />
    </div>
  )
}
