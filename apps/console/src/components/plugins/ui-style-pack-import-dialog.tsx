import * as React from "react"
import { CheckIcon, CopyIcon, UploadIcon, Wand2Icon, XIcon } from "lucide-react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { toast } from "@/components/ui/toast"
import { copyTextToClipboard } from "@/lib/clipboard-files"
import {
  buildOfficialStylePackTemplate,
  UI_STYLE_PACK_MAX_BYTES,
  validateUiStylePackClient,
  type UiStylePackPalette,
} from "@/lib/ui-style-pack-schema"
import { uiStylePacksApi } from "@/lib/ui-style-packs-api"
import { startCustomStylePackTrial } from "@/lib/ui-style-pack-runtime"

function MiniThemePreview({
  label,
  palette,
}: {
  label: string
  palette: UiStylePackPalette
}) {
  return (
    <div
      className="flex h-14 flex-col justify-between rounded-[10px] border p-2"
      style={{
        backgroundColor: palette.background,
        borderColor: palette.border,
      }}
    >
      <div className="flex items-center justify-between gap-1.5">
        <span
          className="text-[11px] font-semibold"
          style={{ color: palette.foreground }}
        >
          {label}
        </span>
        <span
          className="rounded-full px-2 py-0.5 text-[10px] font-semibold"
          style={{
            backgroundColor: palette.primary,
            color: palette.primaryForeground,
          }}
        >
          主按钮
        </span>
      </div>
      <div
        className="flex items-center justify-between rounded-md px-2 py-1 text-[10px]"
        style={{
          backgroundColor: palette.surface,
          color: palette.foregroundMuted,
        }}
      >
        <span>正文卡片示例</span>
        <span
          className="inline-block size-2 rounded-full"
          style={{ backgroundColor: palette.primary }}
        />
      </div>
    </div>
  )
}

/** 导入/粘贴自定义风格弹窗（纯实底零毛玻璃，≤ 16 KB，支持亮暗双主题实时预览与清晰度纠偏）。 */
export function UiStylePackImportDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [rawText, setRawText] = React.useState("")
  const [copied, setCopied] = React.useState(false)
  const [submitting, setSubmitting] = React.useState(false)
  const [fileError, setFileError] = React.useState("")
  const fileInputRef = React.useRef<HTMLInputElement | null>(null)

  React.useEffect(() => {
    if (!open) {
      setFileError("")
      setSubmitting(false)
    }
  }, [open])

  const validation = React.useMemo(
    () => (rawText.trim() ? validateUiStylePackClient(rawText) : null),
    [rawText]
  )

  const handleCopyTemplate = async () => {
    try {
      await copyTextToClipboard(buildOfficialStylePackTemplate())
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      toast.add({ title: "复制失败，请手动导出模板", type: "warning" })
    }
  }

  const handlePickFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ""
    if (!file) return
    setFileError("")
    if (!file.name.toLowerCase().endsWith(".json")) {
      setFileError("请选择 .json 格式的风格文件")
      return
    }
    if (file.size > UI_STYLE_PACK_MAX_BYTES) {
      setFileError("风格文件体积超过 16 KB 上限，请精简后重试")
      return
    }
    try {
      const content = await file.text()
      setRawText(content)
    } catch {
      setFileError("读取风格文件失败，请重试")
    }
  }

  const handleAutoFix = () => {
    if (!validation?.autoFixedPack) return
    setRawText(JSON.stringify(validation.autoFixedPack, null, 2))
    toast.add({ title: "已自动优化文字清晰度", type: "success" })
  }

  const handleApply = async () => {
    if (!validation?.ok || !validation.pack || validation.severeContrast || submitting) return
    setSubmitting(true)
    try {
      const res = await uiStylePacksApi.importPack(validation.pack)
      const savedPack = res.pack ?? validation.pack
      onOpenChange(false)
      setRawText("")
      startCustomStylePackTrial(savedPack, () => {
        toast.add({ title: "已自动恢复原界面风格", type: "info" })
      })
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : "导入风格失败，请检查内容后重试"
      toast.add({ title: msg, type: "warning" })
    } finally {
      setSubmitting(false)
    }
  }

  const canApply = Boolean(validation?.ok && validation.pack && !validation.severeContrast && !submitting)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        disableBlur
        showCloseButton={false}
        className="w-[min(480px,calc(100vw-24px))] rounded-[var(--radius-2xl)] border border-[var(--office-hairline-strong,var(--border))] bg-[var(--office-card,var(--card))] p-5 text-[var(--office-fg,var(--foreground))] shadow-[var(--office-shadow-lift)]"
      >
        <DialogHeader className="flex-row items-center justify-between gap-2 space-y-0">
          <DialogTitle className="text-[15px] font-semibold">导入自定义风格</DialogTitle>
          <DialogDescription className="sr-only">
            粘贴或选择自定义界面风格文件，预览并应用
          </DialogDescription>
          <button
            type="button"
            aria-label="关闭弹窗"
            onClick={() => onOpenChange(false)}
            className="inline-flex size-8 shrink-0 items-center justify-center rounded-[10px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground max-sm:size-11"
          >
            <XIcon className="size-4" />
          </button>
        </DialogHeader>

        <div className="mt-3 flex flex-col gap-3">
          <textarea
            rows={6}
            value={rawText}
            onChange={(e) => {
              setFileError("")
              setRawText(e.target.value)
            }}
            spellCheck={false}
            placeholder="粘贴风格 JSON，或让数字员工生成风格后直接粘到这里…"
            className="w-full resize-none rounded-[10px] bg-[var(--office-muted,var(--muted))] p-3 font-mono text-xs leading-relaxed outline-none focus:ring-2 focus:ring-[var(--ring)]"
          />

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => void handlePickFile(e)}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex h-8 items-center gap-1.5 rounded-[10px] bg-[var(--office-muted,var(--muted))] px-3 text-xs font-medium transition-colors hover:bg-[var(--office-hover,var(--accent))] max-sm:min-h-[44px]"
            >
              <UploadIcon className="size-3.5" />
              <span>选择 .json 文件</span>
            </button>
            <button
              type="button"
              onClick={() => void handleCopyTemplate()}
              className="inline-flex h-8 items-center gap-1.5 rounded-[10px] bg-[var(--office-muted,var(--muted))] px-3 text-xs font-medium transition-colors hover:bg-[var(--office-hover,var(--accent))] max-sm:min-h-[44px]"
            >
              {copied ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}
              <span>{copied ? "已复制模板" : "复制官方模板"}</span>
            </button>
          </div>

          {fileError && (
            <div
              role="alert"
              className="rounded-[10px] bg-[var(--destructive-soft)] p-3 text-xs text-[var(--destructive-foreground)]"
            >
              {fileError}
            </div>
          )}

          {validation && !validation.ok && validation.errorMessage && (
            <div
              role="alert"
              className="rounded-[10px] bg-[var(--destructive-soft)] p-3 text-xs text-[var(--destructive-foreground)]"
            >
              {validation.errorMessage}
            </div>
          )}

          {validation?.ok && validation.pack && (
            <div className="flex flex-col gap-2.5">
              <div className="grid grid-cols-2 gap-2">
                <MiniThemePreview label="亮色预览" palette={validation.pack.tokens.light} />
                <MiniThemePreview label="暗色预览" palette={validation.pack.tokens.dark} />
              </div>

              {validation.warnings.length > 0 && (
                <div
                  role="alert"
                  className={
                    validation.severeContrast
                      ? "flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-[var(--destructive-soft)] p-3 text-xs text-[var(--destructive-foreground)]"
                      : "flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-[var(--warning-soft)] p-3 text-xs text-[var(--warning-foreground)]"
                  }
                >
                  <span className="min-w-0 flex-1">{validation.warnings[0]}</span>
                  {validation.autoFixedPack && (
                    <button
                      type="button"
                      onClick={handleAutoFix}
                      className="inline-flex h-7 shrink-0 items-center gap-1 rounded-[10px] bg-background/90 px-2.5 text-xs font-semibold text-foreground transition-opacity hover:opacity-90 max-sm:min-h-[44px]"
                    >
                      <Wand2Icon className="size-3" />
                      <span>自动优化清晰度</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        <DialogFooter className="mt-5 flex-row items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            className="inline-flex h-9 items-center justify-center rounded-[10px] bg-[var(--office-muted,var(--muted))] px-4 text-xs font-medium transition-colors hover:bg-[var(--office-hover,var(--accent))] max-sm:min-h-[44px]"
          >
            取消
          </button>
          <button
            type="button"
            disabled={!canApply}
            onClick={() => void handleApply()}
            className="inline-flex h-9 items-center justify-center rounded-full bg-[var(--office-primary,var(--primary))] px-4 text-xs font-semibold text-[var(--office-primary-fg,var(--primary-foreground))] transition-opacity hover:opacity-90 disabled:opacity-45 max-sm:min-h-[44px]"
          >
            {submitting ? "正在应用…" : "立即应用"}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
