import * as React from "react"
import {
  AlertTriangleIcon,
  ArrowLeftIcon,
  GlobeIcon,
  LockIcon,
  PlusIcon,
  ShieldCheckIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import {
  SandboxBrowserSecretsForm,
  type SecretBotOption,
} from "@/components/sandbox-browser-secrets-form"
import {
  createEmptyBrowserSecretDraft,
  isBrowserSecretDraftDirty,
  sanitizeSecretApiError,
  validateBrowserSecretDraft,
  type BrowserSecretFormDraft,
  type BrowserSecretFormErrors,
} from "@/lib/browser-secret-validation"
import {
  computerUseSandboxApi,
  type BrowserSecretPublicItem,
} from "@/lib/computer-use-sandbox-api"
import { gatewayApi } from "@/lib/gateway-api"
import { useI18n } from "@/lib/i18n"
import { cn } from "@/lib/utils"

export interface SandboxBrowserSecretsDialogProps {
  open: boolean
  isOffice: boolean
  onOpenChange: (open: boolean) => void
  onCountChange?: (count: number) => void
}

/**
 * 「网站登录凭据」纯实底零套娃管理弹窗：
 * - 单弹窗内平级切换「列表态 ↔ 添加表单」，严禁弹窗套弹窗；
 * - 脱敏列表严格 3 层展示，严禁任何查看/复制明文密码入口；
 * - 提交成功后立即销毁内存中的明文密码状态。
 */
export function SandboxBrowserSecretsDialog({
  open,
  isOffice,
  onOpenChange,
  onCountChange,
}: SandboxBrowserSecretsDialogProps) {
  const { t } = useI18n()
  const [view, setView] = React.useState<"list" | "create">("list")
  const [items, setItems] = React.useState<BrowserSecretPublicItem[]>([])
  const [loading, setLoading] = React.useState(false)
  const [loadError, setLoadError] = React.useState("")
  const [listActionError, setListActionError] = React.useState("")

  const [draft, setDraft] = React.useState<BrowserSecretFormDraft>(createEmptyBrowserSecretDraft)
  const [formErrors, setFormErrors] = React.useState<BrowserSecretFormErrors>({ websites: {} })
  const [submitError, setSubmitError] = React.useState("")
  const [submitting, setSubmitting] = React.useState(false)

  const [bots, setBots] = React.useState<SecretBotOption[]>([])
  const [loadingBots, setLoadingBots] = React.useState(false)
  const botsLoadedRef = React.useRef(false)

  const [deleteTarget, setDeleteTarget] = React.useState<BrowserSecretPublicItem | null>(null)
  const [deleting, setDeleting] = React.useState(false)
  const [discardAction, setDiscardAction] = React.useState<"back" | "close" | null>(null)

  const fgPrimary = isOffice ? "text-[var(--office-fg)]" : "text-foreground"
  const fgSecondary = isOffice ? "text-[var(--office-fg-secondary)]" : "text-foreground/80"
  const fgMuted = isOffice ? "text-[var(--office-fg-muted)]" : "text-muted-foreground"
  const mutedSurface = isOffice ? "bg-[var(--office-muted)]/60" : "bg-muted/60"
  const hairlineBorder = isOffice ? "border-[var(--office-hairline)]" : "border-border/60"
  const divideClass = isOffice ? "divide-[var(--office-hairline)]" : "divide-border/60"
  const primaryBtn = isOffice
    ? "bg-[var(--office-primary)] text-[var(--office-primary-fg)] hover:opacity-90"
    : "bg-primary text-primary-foreground hover:opacity-90"
  const dialogSurface = isOffice
    ? "border border-[var(--office-hairline-strong)] bg-[var(--office-card)] text-[var(--office-fg)]"
    : "border border-border bg-card text-foreground"

  const clearDraftMemory = React.useCallback(() => {
    setDraft(createEmptyBrowserSecretDraft())
    setFormErrors({ websites: {} })
    setSubmitError("")
  }, [])

  const fetchSecrets = React.useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true)
      setLoadError("")
      try {
        const resp = await computerUseSandboxApi.listSecrets(signal)
        if (signal?.aborted) return
        const nextItems = Array.isArray(resp.items) ? resp.items : []
        setItems(nextItems)
        onCountChange?.(nextItems.length)
      } catch (err) {
        if (signal?.aborted) return
        setLoadError(sanitizeSecretApiError(err, t("读取网站凭据失败，请稍后重试")))
      } finally {
        if (!signal?.aborted) setLoading(false)
      }
    },
    [onCountChange, t]
  )

  const ensureBotsLoaded = React.useCallback(async () => {
    if (botsLoadedRef.current) return
    setLoadingBots(true)
    try {
      const resp = await gatewayApi.listTaskBots()
      const list = Array.isArray(resp.bots)
        ? resp.bots
            .filter((b) => b.enabled !== false)
            .map((b) => ({ id: b.id, name: b.name || b.id }))
        : []
      setBots(list)
      botsLoadedRef.current = true
    } catch {
      // 拉取助手列表失败不影响默认「全部助手」保存
    } finally {
      setLoadingBots(false)
    }
  }, [])

  // 打开弹窗时惰性拉取脱敏凭据列表，关闭时清理未提交草稿内存
  React.useEffect(() => {
    if (!open) {
      setView("list")
      setListActionError("")
      setDeleteTarget(null)
      setDiscardAction(null)
      clearDraftMemory()
      return
    }
    const ac = new AbortController()
    void fetchSecrets(ac.signal)
    return () => ac.abort()
  }, [open, fetchSecrets, clearDraftMemory])

  const enterCreateView = () => {
    setListActionError("")
    clearDraftMemory()
    setView("create")
    void ensureBotsLoaded()
  }

  const requestLeaveCreate = (action: "back" | "close") => {
    if (submitting) return
    if (view === "create" && isBrowserSecretDraftDirty(draft)) {
      setDiscardAction(action)
      return
    }
    if (action === "back") {
      clearDraftMemory()
      setView("list")
    } else {
      onOpenChange(false)
    }
  }

  const handleDialogOpenChange = (nextOpen: boolean) => {
    if (nextOpen) {
      onOpenChange(true)
      return
    }
    if (submitting || deleting) return
    if (view === "create" && isBrowserSecretDraftDirty(draft)) {
      setDiscardAction("close")
      return
    }
    onOpenChange(false)
  }

  const handleConfirmDiscard = () => {
    const action = discardAction
    setDiscardAction(null)
    clearDraftMemory()
    if (action === "close") {
      onOpenChange(false)
    } else {
      setView("list")
    }
  }

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (submitting) return
    setSubmitError("")
    const checked = validateBrowserSecretDraft(draft)
    if (!checked.ok) {
      setFormErrors(checked.errors)
      // 聚焦首个报错字段
      const focusId = checked.errors.label
        ? "secret-label-input"
        : Object.keys(checked.errors.websites).length > 0
          ? `secret-website-input-${Object.keys(checked.errors.websites)[0]}`
          : checked.errors.password
            ? "secret-password-input"
            : null
      if (focusId && typeof document !== "undefined") {
        document.getElementById(focusId)?.focus()
      }
      return
    }

    setSubmitting(true)
    try {
      const resp = await computerUseSandboxApi.createSecret(checked.payload)
      // 提交成功立即清空前端明文密码与草稿状态
      clearDraftMemory()
      setItems((prev) => {
        const next = [resp.item, ...prev.filter((i) => i.secretId !== resp.item.secretId)]
        onCountChange?.(next.length)
        return next
      })
      setView("list")
      toast.add({ title: t("已安全保存"), type: "success" })
    } catch (err) {
      setSubmitError(sanitizeSecretApiError(err, t("保存凭据失败，请检查后重试")))
    } finally {
      setSubmitting(false)
    }
  }

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deleting) return
    const target = deleteTarget
    setDeleting(true)
    setListActionError("")
    try {
      await computerUseSandboxApi.deleteSecret(target.secretId)
      setDeleteTarget(null)
      setItems((prev) => {
        const next = prev.filter((item) => item.secretId !== target.secretId)
        onCountChange?.(next.length)
        return next
      })
      toast.add({ title: t("已删除凭据"), type: "success" })
    } catch (err) {
      setDeleteTarget(null)
      setListActionError(sanitizeSecretApiError(err, t("删除凭据失败，请稍后重试")))
    } finally {
      setDeleting(false)
    }
  }

  return (
    <>
      <Dialog open={open} onOpenChange={handleDialogOpenChange}>
        <DialogContent
          disableBlur
          showCloseButton={false}
          data-testid="sandbox-secrets-dialog"
          className={cn(
            "flex max-h-[82vh] w-[min(560px,calc(100vw-24px))] flex-col overflow-hidden rounded-[20px] p-0 shadow-[var(--office-shadow-lift)]",
            dialogSurface
          )}
        >
          {/* 固定顶栏 */}
          <DialogHeader className={cn("shrink-0 border-b px-5 py-4 text-left", hairlineBorder)}>
            {view === "list" ? (
              <>
                <div className="flex items-center justify-between gap-2">
                  <DialogTitle className="text-[15px] font-semibold">
                    {t("网站登录凭据")}
                  </DialogTitle>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {items.length > 0 && !loading && (
                      <button
                        type="button"
                        data-testid="secrets-add-header-btn"
                        onClick={enterCreateView}
                        className={cn(
                          "inline-flex h-8 items-center gap-1 rounded-full px-3.5 text-xs font-semibold transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] max-sm:min-h-[44px]",
                          primaryBtn
                        )}
                      >
                        <PlusIcon className="size-3.5" aria-hidden="true" />
                        <span>{t("添加凭据")}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label={t("关闭")}
                      onClick={() => handleDialogOpenChange(false)}
                      className={cn(
                        "inline-flex size-8 items-center justify-center rounded-[10px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] max-sm:size-11",
                        fgMuted,
                        isOffice ? "hover:bg-[var(--office-hover)]" : "hover:bg-muted"
                      )}
                    >
                      <XIcon className="size-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>
                <DialogDescription className={cn("mt-1.5 text-xs leading-relaxed", fgMuted)}>
                  {t("助手仅在指定网站自动填表，密码已加密保存，助手无法查看明文。")}
                </DialogDescription>
              </>
            ) : (
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5">
                  <button
                    type="button"
                    aria-label={t("返回凭据列表")}
                    disabled={submitting}
                    onClick={() => requestLeaveCreate("back")}
                    className={cn(
                      "inline-flex h-8 shrink-0 items-center gap-1 rounded-[10px] px-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] disabled:opacity-50 max-sm:min-h-[44px]",
                      fgSecondary,
                      isOffice ? "hover:bg-[var(--office-hover)]" : "hover:bg-muted"
                    )}
                  >
                    <ArrowLeftIcon className="size-3.5" aria-hidden="true" />
                    <span>{t("返回")}</span>
                  </button>
                  <DialogTitle className="truncate text-[15px] font-semibold">
                    {t("添加网站凭据")}
                  </DialogTitle>
                </div>
                <button
                  type="button"
                  aria-label={t("关闭")}
                  disabled={submitting}
                  onClick={() => requestLeaveCreate("close")}
                  className={cn(
                    "inline-flex size-8 shrink-0 items-center justify-center rounded-[10px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] disabled:opacity-50 max-sm:size-11",
                    fgMuted,
                    isOffice ? "hover:bg-[var(--office-hover)]" : "hover:bg-muted"
                  )}
                >
                  <XIcon className="size-4" aria-hidden="true" />
                </button>
              </div>
            )}
          </DialogHeader>

          {/* 主体视图：列表态 vs 添加表单 */}
          {view === "list" ? (
            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
              {(loadError || listActionError) && (
                <div
                  role="alert"
                  data-testid="secrets-list-error"
                  className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-[var(--warning-soft)] px-3.5 py-2.5 text-xs text-[var(--warning-foreground)]"
                >
                  <span className="inline-flex min-w-0 items-center gap-2">
                    <AlertTriangleIcon className="size-3.5 shrink-0" aria-hidden="true" />
                    <span className="min-w-0 wrap-anywhere">{loadError || listActionError}</span>
                  </span>
                  {loadError && (
                    <button
                      type="button"
                      onClick={() => void fetchSecrets()}
                      className="inline-flex h-7 shrink-0 items-center rounded-md px-2.5 text-xs font-semibold hover:bg-black/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] max-sm:min-h-[44px]"
                    >
                      {t("重试")}
                    </button>
                  )}
                </div>
              )}

              {loading ? (
                <div className="flex min-h-[180px] flex-col items-center justify-center gap-2.5">
                  <Spinner className="size-4" />
                  <span className={cn("text-xs", fgMuted)}>{t("正在读取凭据…")}</span>
                </div>
              ) : items.length === 0 ? (
                <div
                  data-testid="secrets-empty-state"
                  className="flex min-h-[220px] flex-col items-center justify-center py-6 text-center"
                >
                  <div
                    className={cn(
                      "mb-3 inline-flex size-11 items-center justify-center rounded-2xl",
                      mutedSurface,
                      fgSecondary
                    )}
                  >
                    <ShieldCheckIcon className="size-5" aria-hidden="true" />
                  </div>
                  <p className={cn("text-sm font-semibold", fgPrimary)}>
                    {t("还没有保存网站凭据")}
                  </p>
                  <p className={cn("mt-1.5 max-w-[340px] text-xs leading-relaxed", fgMuted)}>
                    {t("添加常用网站账号后，助手可在授权网站自动填表登录，无需在对话中发送密码。")}
                  </p>
                  <button
                    type="button"
                    data-testid="secrets-empty-add-btn"
                    onClick={enterCreateView}
                    className={cn(
                      "mt-4 inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-xs font-semibold transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] max-sm:min-h-[44px]",
                      primaryBtn
                    )}
                  >
                    <PlusIcon className="size-3.5" aria-hidden="true" />
                    <span>{t("添加第一条凭据")}</span>
                  </button>
                </div>
              ) : (
                <ul
                  data-testid="secrets-list"
                  className={cn("flex flex-col divide-y", divideClass)}
                >
                  {items.map((item) => {
                    const firstOrigin = item.allowedOrigins[0] ?? ""
                    const extraOriginCount = Math.max(0, item.allowedOrigins.length - 1)
                    const scopeLabel =
                      item.boundBotIds && item.boundBotIds.length > 0
                        ? t(`仅 ${item.boundBotIds.length} 位助手`)
                        : t("全部助手")
                    return (
                      <li
                        key={item.secretId}
                        data-testid={`secret-row-${item.secretId}`}
                        className="flex items-start justify-between gap-3 py-3.5 first:pt-0.5 last:pb-0.5"
                      >
                        <div className="flex min-w-0 flex-1 flex-col gap-1">
                          {/* 1. 主行：名称 + 适用范围柔文字 */}
                          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                            <span
                              className={cn("truncate text-[13.5px] font-semibold", fgPrimary)}
                            >
                              {item.label}
                            </span>
                            <span className={cn("text-[11.5px] font-medium", fgMuted)}>
                              {scopeLabel}
                            </span>
                          </div>

                          {/* 2. 允许网站行 */}
                          <div className="flex flex-wrap items-center gap-1.5">
                            <GlobeIcon
                              className={cn("size-3.5 shrink-0", fgMuted)}
                              aria-hidden="true"
                            />
                            <span className={cn("font-mono text-[12px] break-all", fgSecondary)}>
                              {firstOrigin}
                            </span>
                            {extraOriginCount > 0 && (
                              <span className={cn("text-[11.5px] tabular-nums", fgMuted)}>
                                {t(`等 ${item.allowedOrigins.length} 个网站`)}
                              </span>
                            )}
                          </div>

                          {/* 3. 脱敏账号与密码已加密柔标（绝不提供任何查看/复制明文密码入口） */}
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className={cn("font-mono text-[12px]", fgMuted)}>
                              {item.hasUsername && item.usernameMasked
                                ? item.usernameMasked
                                : t("未填账号")}
                            </span>
                            <span aria-hidden="true" className={cn("text-xs", fgMuted)}>
                              ·
                            </span>
                            <span className="inline-flex items-center gap-1 rounded-md bg-[var(--success-soft)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--success-foreground)]">
                              <LockIcon className="size-3" aria-hidden="true" />
                              <span>{t("密码已加密")}</span>
                            </span>
                          </div>
                        </div>

                        <button
                          type="button"
                          data-testid={`secret-delete-${item.secretId}`}
                          aria-label={t(`删除 ${item.label}`)}
                          title={t(`删除 ${item.label}`)}
                          onClick={() => setDeleteTarget(item)}
                          className={cn(
                            "inline-flex size-8 shrink-0 items-center justify-center rounded-[10px] transition-colors hover:bg-[var(--destructive-soft)] hover:text-[var(--destructive-foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] max-sm:size-11",
                            fgMuted
                          )}
                        >
                          <Trash2Icon className="size-4" aria-hidden="true" />
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>
          ) : (
            <SandboxBrowserSecretsForm
              isOffice={isOffice}
              draft={draft}
              errors={formErrors}
              submitError={submitError}
              submitting={submitting}
              bots={bots}
              loadingBots={loadingBots}
              onChange={setDraft}
              onErrorsChange={setFormErrors}
              onCancel={() => requestLeaveCreate("back")}
              onSubmit={(e) => void handleFormSubmit(e)}
            />
          )}
        </DialogContent>
      </Dialog>

      {/* 删除凭据二次确认弹窗（纯实底零毛玻璃，取消默认焦点，确认删除实底危险红） */}
      <Dialog
        open={Boolean(deleteTarget)}
        onOpenChange={(next) => {
          if (!next && !deleting) setDeleteTarget(null)
        }}
      >
        <DialogContent
          disableBlur
          showCloseButton={false}
          data-testid="secret-delete-confirm-dialog"
          className={cn(
            "w-[min(420px,calc(100vw-24px))] rounded-[20px] p-5 shadow-[var(--office-shadow-lift)]",
            dialogSurface
          )}
        >
          <DialogHeader className="text-left">
            <DialogTitle className="text-[15px] font-semibold">
              {deleteTarget ? t(`删除网站凭据「${deleteTarget.label}」？`) : ""}
            </DialogTitle>
            <DialogDescription className={cn("mt-1.5 text-xs leading-relaxed", fgMuted)}>
              {t("删除后无法恢复，助手将无法再使用该凭据在对应网站自动填表。")}
            </DialogDescription>
          </DialogHeader>
          <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              autoFocus
              disabled={deleting}
              onClick={() => setDeleteTarget(null)}
              className={cn(
                "inline-flex h-9 items-center justify-center rounded-[10px] px-4 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] disabled:opacity-50 max-sm:min-h-[44px]",
                mutedSurface,
                fgPrimary
              )}
            >
              {t("取消")}
            </button>
            <button
              type="button"
              data-testid="secret-delete-confirm-btn"
              disabled={deleting}
              onClick={() => void handleConfirmDelete()}
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-full bg-[var(--danger-solid)] px-4 text-xs font-semibold text-[var(--danger-solid-fg)] transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] disabled:opacity-55 max-sm:min-h-[44px]"
            >
              {deleting && <Spinner className="size-3.5" />}
              <span>{deleting ? t("正在删除…") : t("确认删除")}</span>
            </button>
          </div>
        </DialogContent>
      </Dialog>

      {/* 放弃未保存草稿二次确认弹窗 */}
      <Dialog
        open={Boolean(discardAction)}
        onOpenChange={(next) => {
          if (!next) setDiscardAction(null)
        }}
      >
        <DialogContent
          disableBlur
          showCloseButton={false}
          data-testid="secret-discard-confirm-dialog"
          className={cn(
            "w-[min(380px,calc(100vw-24px))] rounded-[20px] p-5 shadow-[var(--office-shadow-lift)]",
            dialogSurface
          )}
        >
          <DialogHeader className="text-left">
            <DialogTitle className="text-[15px] font-semibold">
              {t("放弃正在编辑的凭据？")}
            </DialogTitle>
            <DialogDescription className={cn("mt-1.5 text-xs leading-relaxed", fgMuted)}>
              {t("当前表单中的内容尚未保存，离开后将不会保留。")}
            </DialogDescription>
          </DialogHeader>
          <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              autoFocus
              onClick={() => setDiscardAction(null)}
              className={cn(
                "inline-flex h-9 items-center justify-center rounded-[10px] px-4 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] max-sm:min-h-[44px]",
                mutedSurface,
                fgPrimary
              )}
            >
              {t("继续编辑")}
            </button>
            <button
              type="button"
              data-testid="secret-discard-confirm-btn"
              onClick={handleConfirmDiscard}
              className="inline-flex h-9 items-center justify-center rounded-full bg-[var(--destructive-soft)] px-4 text-xs font-semibold text-[var(--destructive-foreground)] transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] max-sm:min-h-[44px]"
            >
              {t("放弃")}
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
