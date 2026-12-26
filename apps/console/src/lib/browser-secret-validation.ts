export const MAX_SECRET_ORIGINS = 5
export const MAX_SECRET_LABEL_LENGTH = 64
export const MAX_SECRET_PASSWORD_LENGTH = 512

export type SecretWebsiteValidationResult =
  | { ok: true; origin: string; autoNormalized: boolean }
  | { ok: false; error: string }

const LOOPBACK_OR_PRIVATE_HOST_RE =
  /^(?:localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+|0\.0\.0\.0|\[?::1\]?)$/i

/**
 * 校验并防呆归一化允许访问的网站地址：
 * - 硬拦截 http://、通配符 *、非法协议、含凭据 user:pass@ 与本地回环地址；
 * - 裸域名自动补全 https://，带路径/查询参数自动提取源站并标记 autoNormalized。
 */
export function normalizeSecretWebsiteInput(raw: string): SecretWebsiteValidationResult {
  const trimmed = raw.trim()
  if (!trimmed) {
    return { ok: false, error: "请输入允许访问的网站地址" }
  }
  if (/\s/.test(trimmed)) {
    return { ok: false, error: "请输入有效的网站地址，例如 https://github.com" }
  }
  if (trimmed.includes("*")) {
    return { ok: false, error: "不支持通配符（*），请填写具体网站域名" }
  }
  if (/^http:\/\//i.test(trimmed)) {
    return {
      ok: false,
      error: "为保障密码安全，仅支持 https:// 开头的加密网站地址",
    }
  }
  // 拦截除 https:// 外的显式协议（如 javascript:、file:、ftp:）
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) && !/^https:\/\//i.test(trimmed)) {
    return { ok: false, error: "请输入有效的网站地址，例如 https://github.com" }
  }

  const candidate = /^https:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
  let parsed: URL
  try {
    parsed = new URL(candidate)
  } catch {
    return { ok: false, error: "请输入有效的网站地址，例如 https://github.com" }
  }

  if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
    return { ok: false, error: "请输入有效的网站地址，例如 https://github.com" }
  }
  const host = parsed.hostname.toLowerCase()
  if (
    !host ||
    host.startsWith(".") ||
    host.endsWith(".") ||
    !host.includes(".") ||
    LOOPBACK_OR_PRIVATE_HOST_RE.test(host)
  ) {
    return { ok: false, error: "请输入有效的网站地址，例如 https://github.com" }
  }

  const origin = parsed.origin
  return {
    ok: true,
    origin,
    autoNormalized: origin !== trimmed,
  }
}

export interface BrowserSecretFormDraft {
  label: string
  websites: string[]
  username: string
  password: string
  scope: "all" | "selected"
  boundBotIds: string[]
}

export interface BrowserSecretFormErrors {
  label?: string
  websites: Record<number, string>
  password?: string
  boundBotIds?: string
}

export function createEmptyBrowserSecretDraft(): BrowserSecretFormDraft {
  return {
    label: "",
    websites: [""],
    username: "",
    password: "",
    scope: "all",
    boundBotIds: [],
  }
}

export function isBrowserSecretDraftDirty(draft: BrowserSecretFormDraft): boolean {
  return Boolean(
    draft.label.trim() ||
      draft.websites.some((w) => w.trim().length > 0) ||
      draft.username.trim() ||
      draft.password.length > 0 ||
      draft.scope === "selected" ||
      draft.boundBotIds.length > 0
  )
}

export function validateBrowserSecretDraft(draft: BrowserSecretFormDraft):
  | {
      ok: true
      payload: {
        label: string
        allowedOrigins: string[]
        username?: string
        password: string
        boundBotIds?: string[]
      }
      errors: BrowserSecretFormErrors
    }
  | { ok: false; errors: BrowserSecretFormErrors } {
  const errors: BrowserSecretFormErrors = { websites: {} }

  const label = draft.label.trim()
  if (!label) {
    errors.label = "请输入凭据名称"
  } else if (label.length > MAX_SECRET_LABEL_LENGTH) {
    errors.label = `凭据名称最多 ${MAX_SECRET_LABEL_LENGTH} 个字符`
  }

  const normalizedOrigins: string[] = []
  const seenOrigins = new Set<string>()
  const sites = draft.websites.length > 0 ? draft.websites : [""]
  for (let i = 0; i < sites.length; i += 1) {
    const res = normalizeSecretWebsiteInput(sites[i] ?? "")
    if (!res.ok) {
      errors.websites[i] = res.error
    } else if (seenOrigins.has(res.origin)) {
      errors.websites[i] = "该网站已重复添加"
    } else {
      seenOrigins.add(res.origin)
      normalizedOrigins.push(res.origin)
    }
  }

  if (!draft.password) {
    errors.password = "请输入密码"
  } else if (draft.password.length > MAX_SECRET_PASSWORD_LENGTH) {
    errors.password = `密码长度不能超过 ${MAX_SECRET_PASSWORD_LENGTH} 个字符`
  }

  if (draft.scope === "selected" && draft.boundBotIds.length === 0) {
    errors.boundBotIds = "请至少选择一位助手"
  }

  const hasWebsiteErrors = Object.keys(errors.websites).length > 0
  if (errors.label || hasWebsiteErrors || errors.password || errors.boundBotIds) {
    return { ok: false, errors }
  }

  const trimmedUsername = draft.username.trim()
  return {
    ok: true,
    errors,
    payload: {
      label,
      allowedOrigins: normalizedOrigins,
      ...(trimmedUsername ? { username: trimmedUsername } : {}),
      password: draft.password,
      ...(draft.scope === "selected" ? { boundBotIds: draft.boundBotIds } : {}),
    },
  }
}

/** 将服务端或网络错误清洗为无底层黑话的中文人话提示。 */
export function sanitizeSecretApiError(err: unknown, fallback: string): string {
  if (err && typeof err === "object") {
    const rec = err as { message?: unknown }
    if (typeof rec.message === "string" && rec.message.trim()) {
      const msg = rec.message.trim()
      if (
        !/secretId|boundBotIds|Origin|AES|0600|CDP|AXTree|ECONNREFUSED|HTTP\s+\d{3}|socket/i.test(
          msg
        ) &&
        msg.length <= 80
      ) {
        return msg
      }
    }
  }
  return fallback
}
