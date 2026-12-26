import * as React from "react"
import {
  AlertCircleIcon,
  CheckIcon,
  EyeIcon,
  EyeOffIcon,
  PlusIcon,
  SearchIcon,
  XIcon,
} from "lucide-react"
import { Spinner } from "@/components/ui/spinner"
import {
  MAX_SECRET_LABEL_LENGTH,
  MAX_SECRET_ORIGINS,
  MAX_SECRET_PASSWORD_LENGTH,
  normalizeSecretWebsiteInput,
  type BrowserSecretFormDraft,
  type BrowserSecretFormErrors,
} from "@/lib/browser-secret-validation"
import { useI18n } from "@/lib/i18n"
import { cn } from "@/lib/utils"

export interface SecretBotOption {
  id: string
  name: string
}

export interface SandboxBrowserSecretsFormProps {
  isOffice: boolean
  draft: BrowserSecretFormDraft
  errors: BrowserSecretFormErrors
  submitError: string
  submitting: boolean
  bots: SecretBotOption[]
  loadingBots: boolean
  onChange: (next: BrowserSecretFormDraft) => void
  onErrorsChange: (next: BrowserSecretFormErrors) => void
  onCancel: () => void
  onSubmit: (e: React.FormEvent) => void
}

/**
 * 「添加网站凭据」子视图表单（单弹窗平级切换，零弹窗套弹窗）：
 * - 失焦自动归一化允许网站并展示温和微提示，硬拦截 http:// 与通配符 *；
 * - 密码仅在当前录入阶段允许显隐核对，强制 autoComplete="new-password"；
 * - 适用助手双选（默认全选），选「仅指定助手」渐进展开多选清单。
 */
export function SandboxBrowserSecretsForm({
  isOffice,
  draft,
  errors,
  submitError,
  submitting,
  bots,
  loadingBots,
  onChange,
  onErrorsChange,
  onCancel,
  onSubmit,
}: SandboxBrowserSecretsFormProps) {
  const { t } = useI18n()
  const [showPassword, setShowPassword] = React.useState(false)
  const [botQuery, setBotQuery] = React.useState("")
  const [normalizedHints, setNormalizedHints] = React.useState<Record<number, string>>({})

  const fgPrimary = isOffice ? "text-[var(--office-fg)]" : "text-foreground"
  const fgSecondary = isOffice ? "text-[var(--office-fg-secondary)]" : "text-foreground/80"
  const fgMuted = isOffice ? "text-[var(--office-fg-muted)]" : "text-muted-foreground"
  const mutedSurface = isOffice ? "bg-[var(--office-muted)]/60" : "bg-muted/60"
  const hairlineBorder = isOffice ? "border-[var(--office-hairline)]" : "border-border/60"
  const primaryBtn = isOffice
    ? "bg-[var(--office-primary)] text-[var(--office-primary-fg)] hover:opacity-90"
    : "bg-primary text-primary-foreground hover:opacity-90"

  const inputBase = (invalid?: boolean) =>
    cn(
      "h-9 w-full rounded-[10px] px-3 text-xs outline-none transition-colors focus:ring-2 focus:ring-[var(--ring)] max-sm:min-h-[44px]",
      invalid
        ? isOffice
          ? "bg-[var(--office-card)] text-[var(--office-fg)] shadow-[0_0_0_1px_var(--destructive)]"
          : "border border-[var(--destructive)] bg-background text-foreground ring-1 ring-[var(--destructive)]/25"
        : isOffice
          ? "bg-[var(--office-card)] text-[var(--office-fg)] shadow-[0_0_0_1px_var(--office-hairline)] placeholder:text-[var(--office-fg-muted)]"
          : "border border-border/60 bg-background text-foreground placeholder:text-muted-foreground"
    )

  const handleWebsiteBlur = (index: number) => {
    const raw = draft.websites[index] ?? ""
    if (!raw.trim()) return
    const res = normalizeSecretWebsiteInput(raw)
    if (res.ok) {
      const nextWebsites = [...draft.websites]
      nextWebsites[index] = res.origin
      onChange({ ...draft, websites: nextWebsites })
      const nextErrs = { ...errors.websites }
      const isDuplicate = nextWebsites.some(
        (item, idx) => idx !== index && item.trim() === res.origin
      )
      if (isDuplicate) {
        nextErrs[index] = t("该网站已重复添加")
      } else {
        delete nextErrs[index]
      }
      onErrorsChange({ ...errors, websites: nextErrs })
      setNormalizedHints((prev) => {
        const next = { ...prev }
        if (res.autoNormalized && !isDuplicate) {
          next[index] = res.origin
        } else {
          delete next[index]
        }
        return next
      })
    } else {
      setNormalizedHints((prev) => {
        const next = { ...prev }
        delete next[index]
        return next
      })
      onErrorsChange({
        ...errors,
        websites: { ...errors.websites, [index]: t(res.error) },
      })
    }
  }

  const handleAddWebsite = () => {
    if (draft.websites.length >= MAX_SECRET_ORIGINS) return
    onChange({ ...draft, websites: [...draft.websites, ""] })
  }

  const handleRemoveWebsite = (index: number) => {
    if (draft.websites.length <= 1) return
    const nextWebsites = draft.websites.filter((_, idx) => idx !== index)
    onChange({ ...draft, websites: nextWebsites })
    setNormalizedHints({})
    onErrorsChange({ ...errors, websites: {} })
  }

  const filteredBots = React.useMemo(() => {
    const q = botQuery.trim().toLowerCase()
    if (!q) return bots
    return bots.filter((b) => b.name.toLowerCase().includes(q))
  }, [bots, botQuery])

  const toggleBotId = (botId: string) => {
    const exists = draft.boundBotIds.includes(botId)
    const nextIds = exists
      ? draft.boundBotIds.filter((id) => id !== botId)
      : [...draft.boundBotIds, botId]
    onChange({ ...draft, boundBotIds: nextIds })
    if (nextIds.length > 0 && errors.boundBotIds) {
      onErrorsChange({ ...errors, boundBotIds: undefined })
    }
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        {submitError && (
          <div
            role="alert"
            data-testid="secret-form-submit-error"
            className="mb-3 flex items-start gap-2 rounded-[10px] bg-[var(--destructive-soft)] px-3 py-2.5 text-xs text-[var(--destructive-foreground)]"
          >
            <AlertCircleIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <span className="min-w-0 wrap-anywhere">{submitError}</span>
          </div>
        )}

        <div className="flex flex-col gap-4">
          {/* 1. 凭据名称 */}
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="secret-label-input"
              className={cn("text-xs font-medium", fgSecondary)}
            >
              {t("凭据名称")}
            </label>
            <input
              id="secret-label-input"
              data-testid="secret-label-input"
              type="text"
              maxLength={MAX_SECRET_LABEL_LENGTH}
              value={draft.label}
              disabled={submitting}
              aria-invalid={Boolean(errors.label)}
              placeholder={t("例如：GitHub 工作号、公司邮箱")}
              onChange={(e) => {
                onChange({ ...draft, label: e.target.value })
                if (errors.label) onErrorsChange({ ...errors, label: undefined })
              }}
              className={inputBase(Boolean(errors.label))}
            />
            {errors.label && (
              <span role="alert" className="text-[11.5px] text-[var(--destructive-foreground)]">
                {t(errors.label)}
              </span>
            )}
          </div>

          {/* 2. 允许访问的网站 */}
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="secret-website-input-0"
              className={cn("text-xs font-medium", fgSecondary)}
            >
              {t("允许访问的网站")}
            </label>
            <div className="flex flex-col gap-2">
              {draft.websites.map((site, idx) => {
                const siteError = errors.websites[idx]
                const normalizedHint = normalizedHints[idx]
                return (
                  <div key={idx} className="flex flex-col gap-1">
                    <div className="flex items-center gap-1.5">
                      <input
                        id={`secret-website-input-${idx}`}
                        data-testid={`secret-website-input-${idx}`}
                        type="url"
                        inputMode="url"
                        value={site}
                        disabled={submitting}
                        aria-invalid={Boolean(siteError)}
                        placeholder="https://github.com"
                        onChange={(e) => {
                          const next = [...draft.websites]
                          next[idx] = e.target.value
                          onChange({ ...draft, websites: next })
                          if (siteError) {
                            const nextErrs = { ...errors.websites }
                            delete nextErrs[idx]
                            onErrorsChange({ ...errors, websites: nextErrs })
                          }
                          if (normalizedHint) {
                            setNormalizedHints((prev) => {
                              const copy = { ...prev }
                              delete copy[idx]
                              return copy
                            })
                          }
                        }}
                        onBlur={() => handleWebsiteBlur(idx)}
                        className={cn(inputBase(Boolean(siteError)), "flex-1 font-mono")}
                      />
                      {draft.websites.length > 1 && (
                        <button
                          type="button"
                          disabled={submitting}
                          aria-label={t("移除该网站")}
                          onClick={() => handleRemoveWebsite(idx)}
                          className={cn(
                            "inline-flex size-8 shrink-0 items-center justify-center rounded-[10px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] max-sm:size-11",
                            fgMuted,
                            "hover:bg-[var(--destructive-soft)] hover:text-[var(--destructive-foreground)]"
                          )}
                        >
                          <XIcon className="size-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                    {siteError ? (
                      <span
                        role="alert"
                        data-testid={`secret-website-error-${idx}`}
                        className="text-[11.5px] text-[var(--destructive-foreground)]"
                      >
                        {t(siteError)}
                      </span>
                    ) : normalizedHint ? (
                      <span
                        data-testid={`secret-website-hint-${idx}`}
                        className="inline-flex items-center gap-1 text-[11.5px] text-[var(--success-foreground)]"
                      >
                        <CheckIcon className="size-3 shrink-0" aria-hidden="true" />
                        <span>{t(`已自动规范为：${normalizedHint}`)}</span>
                      </span>
                    ) : null}
                  </div>
                )
              })}
            </div>
            {draft.websites.length < MAX_SECRET_ORIGINS && (
              <button
                type="button"
                disabled={submitting}
                onClick={handleAddWebsite}
                className={cn(
                  "inline-flex h-7 w-fit items-center gap-1 rounded-lg px-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] max-sm:min-h-[44px]",
                  fgSecondary,
                  isOffice ? "hover:bg-[var(--office-hover)]" : "hover:bg-muted"
                )}
              >
                <PlusIcon className="size-3.5" aria-hidden="true" />
                <span>{t("添加其他网站")}</span>
              </button>
            )}
          </div>

          {/* 3. 账号（选填） */}
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="secret-username-input"
              className={cn("text-xs font-medium", fgSecondary)}
            >
              {t("账号（选填）")}
            </label>
            <input
              id="secret-username-input"
              data-testid="secret-username-input"
              type="text"
              autoComplete="off"
              value={draft.username}
              disabled={submitting}
              placeholder={t("邮箱、手机号或用户名")}
              onChange={(e) => onChange({ ...draft, username: e.target.value })}
              className={inputBase(false)}
            />
          </div>

          {/* 4. 密码（必填） */}
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="secret-password-input"
              className={cn("text-xs font-medium", fgSecondary)}
            >
              {t("密码")}
            </label>
            <div
              className={cn(
                "flex h-9 items-center overflow-hidden rounded-[10px] transition-colors focus-within:ring-2 focus-within:ring-[var(--ring)] max-sm:min-h-[44px]",
                errors.password
                  ? isOffice
                    ? "bg-[var(--office-card)] shadow-[0_0_0_1px_var(--destructive)]"
                    : "border border-[var(--destructive)] bg-background ring-1 ring-[var(--destructive)]/25"
                  : isOffice
                    ? "bg-[var(--office-card)] shadow-[0_0_0_1px_var(--office-hairline)]"
                    : "border border-border/60 bg-background"
              )}
            >
              <input
                id="secret-password-input"
                data-testid="secret-password-input"
                type={showPassword ? "text" : "password"}
                autoComplete="new-password"
                maxLength={MAX_SECRET_PASSWORD_LENGTH}
                value={draft.password}
                disabled={submitting}
                aria-invalid={Boolean(errors.password)}
                placeholder={t("输入网站登录密码")}
                onChange={(e) => {
                  onChange({ ...draft, password: e.target.value })
                  if (errors.password) onErrorsChange({ ...errors, password: undefined })
                }}
                className={cn(
                  "h-full min-w-0 flex-1 bg-transparent px-3 text-xs outline-none",
                  fgPrimary,
                  isOffice
                    ? "placeholder:text-[var(--office-fg-muted)]"
                    : "placeholder:text-muted-foreground"
                )}
              />
              <button
                type="button"
                disabled={submitting}
                aria-label={showPassword ? t("隐藏密码") : t("显示密码")}
                onClick={() => setShowPassword((v) => !v)}
                className={cn(
                  "inline-flex size-8 shrink-0 items-center justify-center rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] max-sm:size-11",
                  fgMuted,
                  isOffice ? "hover:text-[var(--office-fg)]" : "hover:text-foreground"
                )}
              >
                {showPassword ? (
                  <EyeOffIcon className="size-3.5" aria-hidden="true" />
                ) : (
                  <EyeIcon className="size-3.5" aria-hidden="true" />
                )}
              </button>
            </div>
            {errors.password ? (
              <span role="alert" className="text-[11.5px] text-[var(--destructive-foreground)]">
                {t(errors.password)}
              </span>
            ) : (
              <span className={cn("text-[11.5px]", fgMuted)}>
                {t("保存后将加密存储，之后不可再查看明文。")}
              </span>
            )}
          </div>

          {/* 5. 适用助手 */}
          <div className="flex flex-col gap-2">
            <span className={cn("text-xs font-medium", fgSecondary)}>{t("适用助手")}</span>
            <div
              role="radiogroup"
              aria-label={t("适用助手")}
              className="grid grid-cols-2 gap-2"
            >
              {(
                [
                  { value: "all", label: t("全部助手（默认）") },
                  { value: "selected", label: t("仅指定助手") },
                ] as const
              ).map((opt) => {
                const selected = draft.scope === opt.value
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    disabled={submitting}
                    onClick={() => {
                      onChange({
                        ...draft,
                        scope: opt.value,
                        ...(opt.value === "all" ? { boundBotIds: [] } : {}),
                      })
                      if (errors.boundBotIds) {
                        onErrorsChange({ ...errors, boundBotIds: undefined })
                      }
                    }}
                    className={cn(
                      "flex min-h-[40px] items-center gap-2 rounded-[10px] px-3 py-2 text-left text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] max-sm:min-h-[44px]",
                      selected
                        ? isOffice
                          ? "bg-[var(--office-card)] text-[var(--office-fg)] ring-1 ring-[var(--office-primary)]/40"
                          : "bg-background text-foreground ring-1 ring-primary/35"
                        : cn(mutedSurface, fgSecondary)
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        "inline-flex size-3.5 shrink-0 items-center justify-center rounded-full border",
                        selected
                          ? isOffice
                            ? "border-[var(--office-primary)]"
                            : "border-primary"
                          : isOffice
                            ? "border-[var(--office-fg-muted)]/50"
                            : "border-muted-foreground/50"
                      )}
                    >
                      {selected && (
                        <span
                          className={cn(
                            "size-1.5 rounded-full",
                            isOffice ? "bg-[var(--office-primary)]" : "bg-primary"
                          )}
                        />
                      )}
                    </span>
                    <span className="truncate">{opt.label}</span>
                  </button>
                )
              })}
            </div>

            {draft.scope === "selected" && (
              <div className={cn("flex flex-col gap-2 rounded-[10px] p-2.5", mutedSurface)}>
                {bots.length > 8 && (
                  <div className="relative flex items-center">
                    <SearchIcon
                      className={cn("pointer-events-none absolute left-2.5 size-3.5", fgMuted)}
                      aria-hidden="true"
                    />
                    <input
                      type="text"
                      value={botQuery}
                      onChange={(e) => setBotQuery(e.target.value)}
                      placeholder={t("筛选助手名称")}
                      className={cn(inputBase(false), "h-8 pl-8")}
                    />
                  </div>
                )}
                {loadingBots ? (
                  <div className={cn("flex items-center gap-2 py-2 text-xs", fgMuted)}>
                    <Spinner className="size-3.5" />
                    <span>{t("正在读取助手列表…")}</span>
                  </div>
                ) : filteredBots.length === 0 ? (
                  <span className={cn("py-2 text-xs", fgMuted)}>
                    {bots.length === 0 ? t("当前暂无可用助手") : t("未找到匹配的助手")}
                  </span>
                ) : (
                  <div className="flex max-h-44 flex-col gap-0.5 overflow-y-auto">
                    {filteredBots.map((bot) => {
                      const checked = draft.boundBotIds.includes(bot.id)
                      return (
                        <label
                          key={bot.id}
                          className={cn(
                            "flex min-h-[38px] cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-xs transition-colors max-sm:min-h-[44px]",
                            isOffice ? "hover:bg-[var(--office-hover)]" : "hover:bg-background/70"
                          )}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={submitting}
                            onChange={() => toggleBotId(bot.id)}
                            className="size-3.5 shrink-0 accent-primary"
                          />
                          <span className={cn("min-w-0 flex-1 truncate", fgPrimary)}>
                            {bot.name}
                          </span>
                        </label>
                      )
                    })}
                  </div>
                )}
              </div>
            )}

            {errors.boundBotIds && (
              <span role="alert" className="text-[11.5px] text-[var(--destructive-foreground)]">
                {t(errors.boundBotIds)}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* 固定底栏 */}
      <div
        className={cn(
          "flex shrink-0 flex-col-reverse gap-2 border-t px-5 py-3.5 sm:flex-row sm:justify-end",
          hairlineBorder
        )}
      >
        <button
          type="button"
          disabled={submitting}
          onClick={onCancel}
          className={cn(
            "inline-flex h-9 items-center justify-center rounded-[10px] px-4 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] disabled:opacity-50 max-sm:min-h-[44px]",
            mutedSurface,
            fgPrimary
          )}
        >
          {t("取消")}
        </button>
        <button
          type="submit"
          data-testid="secret-form-submit"
          disabled={submitting}
          aria-busy={submitting}
          className={cn(
            "inline-flex h-9 items-center justify-center gap-1.5 rounded-full px-4 text-xs font-semibold transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] disabled:cursor-not-allowed disabled:opacity-55 max-sm:min-h-[44px]",
            primaryBtn
          )}
        >
          {submitting && <Spinner className="size-3.5" />}
          <span>{submitting ? t("正在保存…") : t("安全保存")}</span>
        </button>
      </div>
    </form>
  )
}
