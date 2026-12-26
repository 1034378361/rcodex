import * as React from "react"
import { CheckCircle2Icon, PackageIcon, ShieldCheckIcon, UploadIcon } from "lucide-react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  applyOfficePack,
  inspectOfficePack,
  type OfficePackInspectResult,
} from "@/office/office-api"
import { cn } from "@/lib/utils"

interface PackWizardDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onImported?: () => void
}

/**
 * `.rcodex-pack` 两阶段令牌导入向导（对齐后端 inspect → previewToken → apply 契约）：
 * 步骤 1 选择配置包并读取 packData → 步骤 2 预览 diff 与 credentialImpact → 步骤 3 完成进入。
 */
export function PackWizardDialog({ open, onOpenChange, onImported }: PackWizardDialogProps) {
  const [step, setStep] = React.useState<1 | 2 | 3>(1)
  const [fileName, setFileName] = React.useState("")
  const [packData, setPackData] = React.useState("")
  const [passphrase, setPassphrase] = React.useState("")
  const [overwriteCredentials, setOverwriteCredentials] = React.useState(false)
  const [inspectResult, setInspectResult] = React.useState<OfficePackInspectResult | null>(null)
  const [error, setError] = React.useState("")
  const [submitting, setSubmitting] = React.useState(false)
  const fileInputRef = React.useRef<HTMLInputElement | null>(null)

  const reset = React.useCallback(() => {
    setStep(1)
    setFileName("")
    setPackData("")
    setPassphrase("")
    setOverwriteCredentials(false)
    setInspectResult(null)
    setError("")
    setSubmitting(false)
  }, [])

  const handleOpenChange = (next: boolean) => {
    if (!next) reset()
    onOpenChange(next)
  }

  const handlePickFile = (file: File | undefined) => {
    if (!file) return
    setFileName(file.name)
    setError("")
    const reader = new FileReader()
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : ""
      setPackData(result.trim())
    }
    reader.onerror = () => {
      setError("文件读取失败，请重新选择配置包")
    }
    reader.readAsText(file)
  }

  const handleInspect = async () => {
    if (!packData) {
      setError("请先选择一个团队配置包文件")
      return
    }
    setError("")
    setSubmitting(true)
    try {
      const result = await inspectOfficePack({
        packData,
        ...(passphrase.trim() ? { passphrase: passphrase.trim() } : {}),
      })
      if (!result.previewToken) {
        setError(result.userMessage || "口令不匹配或配置包已损坏，请核对后重试")
        return
      }
      setInspectResult(result)
      setOverwriteCredentials(false)
      setStep(2)
    } catch (err) {
      const msg = err instanceof Error ? err.message : ""
      setError(msg || "暂无法校验配置包，请核对口令后重试")
    } finally {
      setSubmitting(false)
    }
  }

  const handleApply = async () => {
    if (!inspectResult?.previewToken) return
    setError("")
    setSubmitting(true)
    try {
      const result = await applyOfficePack({
        previewToken: inspectResult.previewToken,
        overwriteCredentials: inspectResult.credentialImpact.included ? overwriteCredentials : false,
      })
      if (!result.ok) {
        setError(result.userMessage || "导入未完成，本机原有数据已保持不变")
        return
      }
      setStep(3)
    } catch {
      setError("导入未完成，本机原有数据已安全回滚")
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="overflow-hidden rounded-[20px] border-[var(--office-hairline)] bg-[var(--office-card)] p-0 text-[var(--office-fg)] sm:max-w-[520px]">
        <DialogHeader className="px-5 pt-5 pb-3 text-left">
          <DialogTitle className="flex items-center gap-2 text-base font-semibold">
            <PackageIcon className="size-4 text-[var(--office-vermilion)]" />
            <span>
              {step === 1
                ? "导入团队配置包"
                : step === 2
                  ? "确认安全增量合并"
                  : "配置包已就绪"}
            </span>
          </DialogTitle>
          <DialogDescription className="text-xs text-[var(--office-fg-muted)]">
            {step === 1
              ? "选择 .rcodex-pack 文件，加密包请输入团队口令"
              : step === 2
                ? "不会覆盖您本机已有的对话记录与个人记忆"
                : "模板、专属热词与数字员工已导入完成"}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-3 px-5 pb-4">
          <div className="flex items-center gap-2" aria-label="导入步骤">
            {([1, 2, 3] as const).map((n) => (
              <div key={n} className="flex flex-1 items-center gap-2">
                <span
                  className={cn(
                    "inline-flex size-5 items-center justify-center rounded-full text-[11px] font-semibold tabular-nums",
                    step >= n
                      ? "bg-[var(--office-primary)] text-[var(--office-primary-fg)]"
                      : "bg-[var(--office-muted)] text-[var(--office-fg-muted)]"
                  )}
                >
                  {n}
                </span>
                {n < 3 && (
                  <span
                    className={cn(
                      "h-px flex-1",
                      step > n ? "bg-[var(--office-primary)]" : "bg-[var(--office-hairline)]"
                    )}
                  />
                )}
              </div>
            ))}
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-xl bg-[var(--destructive-soft)] px-3.5 py-2.5 text-xs leading-relaxed text-[var(--destructive-foreground)]"
            >
              {error}
            </div>
          )}

          {step === 1 && (
            <>
              <input
                ref={fileInputRef}
                type="file"
                accept=".rcodex-pack,.pack,.json,text/plain,application/json"
                className="hidden"
                onChange={(e) => handlePickFile(e.target.files?.[0])}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex w-full items-center justify-between gap-3 rounded-xl border border-dashed border-[var(--office-hairline-strong)] bg-[var(--office-muted)] px-4 py-3 text-left transition-colors hover:bg-[var(--office-hover)] max-sm:min-h-[44px]"
              >
                <div className="min-w-0">
                  <div className="truncate text-[13px] font-medium text-[var(--office-fg)]">
                    {fileName || "点击选择 .rcodex-pack 配置包"}
                  </div>
                  <div className="text-xs text-[var(--office-fg-muted)]">
                    {fileName ? "已选定文件，可重新点击更换" : "自动识别业务资产更新包与加密完整包"}
                  </div>
                </div>
                <UploadIcon className="size-4 shrink-0 text-[var(--office-fg-secondary)]" />
              </button>

              <label className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-[var(--office-fg-secondary)]">
                  团队口令（仅加密包需要）
                </span>
                <input
                  type="password"
                  value={passphrase}
                  onChange={(e) => setPassphrase(e.target.value)}
                  placeholder="至少 6 位口令，纯资产包可留空"
                  className="h-9 rounded-[10px] border border-[var(--office-hairline-strong)] bg-[var(--office-muted)] px-3 text-[13px] text-[var(--office-fg)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] max-sm:min-h-[44px]"
                />
              </label>
            </>
          )}

          {step === 2 && inspectResult && (
            <>
              <div className="flex items-center gap-2 rounded-xl bg-[var(--success-soft)] px-3.5 py-2.5 text-xs text-[var(--success-foreground)]">
                <ShieldCheckIcon className="size-4 shrink-0" />
                <span>安全增量合并：绝不覆盖您本机已有记录与个人偏好</span>
              </div>

              <div className="overflow-hidden rounded-xl bg-[var(--office-muted)]">
                <div className="divide-y divide-[var(--office-hairline)] text-[13px]">
                  <div className="flex items-center justify-between px-3.5 py-2.5">
                    <span>高频办公模板</span>
                    <span className="text-xs text-[var(--office-fg-muted)] tabular-nums">
                      新增 {inspectResult.diff.templatesAdded.length} / 更新{" "}
                      {inspectResult.diff.templatesUpdated.length}
                    </span>
                  </div>
                  <div className="flex items-center justify-between px-3.5 py-2.5">
                    <span>团队专属热词</span>
                    <span className="text-xs text-[var(--office-fg-muted)] tabular-nums">
                      新增 {inspectResult.diff.hotwordsAdded.length} / 保留{" "}
                      {inspectResult.diff.hotwordsKept.length}
                    </span>
                  </div>
                  <div className="flex items-center justify-between px-3.5 py-2.5">
                    <span>企业文档与演示稿母版</span>
                    <span className="text-xs text-[var(--office-fg-muted)] tabular-nums">
                      {inspectResult.diff.masterTemplates.length} 套
                    </span>
                  </div>
                  <div className="flex items-center justify-between px-3.5 py-2.5">
                    <span>预设数字员工</span>
                    <span className="text-xs text-[var(--office-fg-muted)] tabular-nums">
                      {inspectResult.diff.botsAffected.length} 位
                    </span>
                  </div>
                </div>
              </div>

              {inspectResult.credentialImpact.included && (
                <div className="flex flex-col gap-1.5">
                  <span className="text-xs font-medium text-[var(--office-fg-secondary)]">
                    服务凭据策略
                  </span>
                  <label className="flex cursor-pointer items-center gap-2.5 rounded-xl bg-[var(--office-muted)] px-3 py-2.5 text-xs max-sm:min-h-[44px]">
                    <input
                      type="radio"
                      name="officePackCredPolicy"
                      checked={!overwriteCredentials}
                      onChange={() => setOverwriteCredentials(false)}
                    />
                    <span>保留本机已有凭据（推荐）</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2.5 rounded-xl bg-[var(--office-muted)] px-3 py-2.5 text-xs max-sm:min-h-[44px]">
                    <input
                      type="radio"
                      name="officePackCredPolicy"
                      checked={overwriteCredentials}
                      onChange={() => setOverwriteCredentials(true)}
                    />
                    <span>使用包内新凭据替换</span>
                  </label>
                </div>
              )}

              {inspectResult.warnings.length > 0 && (
                <div className="rounded-xl bg-[var(--warning-soft)] px-3.5 py-2 text-xs text-[var(--warning-foreground)]">
                  {inspectResult.warnings[0]}
                </div>
              )}
            </>
          )}

          {step === 3 && (
            <div className="flex flex-col items-center gap-2 rounded-2xl bg-[var(--office-muted)] px-5 py-7 text-center">
              <CheckCircle2Icon className="size-8 text-[var(--success)]" />
              <div className="text-sm font-semibold text-[var(--office-fg)]">
                团队配置包已成功导入
              </div>
              <div className="text-xs text-[var(--office-fg-muted)]">
                您可直接进入工作台开始使用与查看定时任务
              </div>
            </div>
          )}
        </div>

        <DialogFooter className="mx-0 mb-0 flex-row justify-end gap-2 rounded-b-[20px] border-t border-[var(--office-hairline)] px-5 py-3.5">
          {step === 1 && (
            <>
              <button
                type="button"
                onClick={() => handleOpenChange(false)}
                className="inline-flex h-9 items-center justify-center rounded-full bg-[var(--office-secondary)] px-4 text-xs font-medium text-[var(--office-fg)] transition-opacity hover:opacity-90 max-sm:min-h-[44px]"
              >
                取消
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={handleInspect}
                className="inline-flex h-9 items-center justify-center rounded-full bg-[var(--office-primary)] px-5 text-xs font-semibold text-[var(--office-primary-fg)] transition-opacity hover:opacity-90 disabled:opacity-45 max-sm:min-h-[44px]"
              >
                {submitting ? "正在解密…" : "解密并预览变更"}
              </button>
            </>
          )}
          {step === 2 && (
            <>
              <button
                type="button"
                disabled={submitting}
                onClick={() => setStep(1)}
                className="inline-flex h-9 items-center justify-center rounded-full bg-[var(--office-secondary)] px-4 text-xs font-medium text-[var(--office-fg)] transition-opacity hover:opacity-90 max-sm:min-h-[44px]"
              >
                返回
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={handleApply}
                className="inline-flex h-9 items-center justify-center rounded-full bg-[var(--office-primary)] px-5 text-xs font-semibold text-[var(--office-primary-fg)] transition-opacity hover:opacity-90 disabled:opacity-45 max-sm:min-h-[44px]"
              >
                {submitting ? "正在导入…" : "确认导入并进入"}
              </button>
            </>
          )}
          {step === 3 && (
            <button
              type="button"
              onClick={() => {
                handleOpenChange(false)
                onImported?.()
              }}
              className="inline-flex h-9 items-center justify-center rounded-full bg-[var(--office-primary)] px-5 text-xs font-semibold text-[var(--office-primary-fg)] transition-opacity hover:opacity-90 max-sm:min-h-[44px]"
            >
              进入办公工作台
            </button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
