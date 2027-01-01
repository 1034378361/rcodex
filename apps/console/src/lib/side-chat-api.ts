/**
 * 旁路聊天（Side Chat / 旁聊）v2.0 HTTP + 双模流式（直连短 SSE / Relay E2EE 加密轮询）客户端。
 * - 全链路强制 `cache: "no-store"`；`X-Side-Chat-Page-Id` 降级为可选兼容头（不再强制刷新重置）。
 * - 复用现有 Console 鉴权 Token 与 `relayFetch`，严禁明文绕过 Relay E2EE。
 */

import {
  GatewayApiError,
  getStoredToken,
  notifyUnauthorized,
  resolveGatewayUrl,
} from "./gateway-api.ts"
import { isRelayE2eeActiveForCurrentLocation, relayFetch } from "./relay-e2ee.ts"
import type {
  SideChatAbortResponse,
  SideChatCreateTurnRequest,
  SideChatCreateTurnResponse,
  SideChatDeleteResponse,
  SideChatEvent,
  SideChatGetResponse,
  SideChatScope,
  SideChatStreamJsonResponse,
} from "./side-chat-types.ts"

export const SIDE_CHAT_PAGE_ID_HEADER = "X-Side-Chat-Page-Id"
const PAGE_ID_PATTERN = /^[A-Za-z0-9_-]{16,64}$/
const MAX_SSE_BUFFER_BYTES = 256 * 1024

function randomBase64Url(byteLength: number): string {
  const bytes = new Uint8Array(byteLength)
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(bytes)
  } else {
    for (let i = 0; i < byteLength; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256)
    }
  }
  let out = ""
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"
  for (let i = 0; i < bytes.length; i += 1) {
    out += alphabet[bytes[i] % alphabet.length]
  }
  return out
}

/** 生成 32 位高熵标识（可选兼容头或单测使用，不再强制作为服务端存储隔离键）。 */
export function generateSideChatPageId(): string {
  const id = `sc_${randomBase64Url(29)}`
  return PAGE_ID_PATTERN.test(id) ? id : id.slice(0, 32)
}

export function isValidSideChatPageId(value: string): boolean {
  return PAGE_ID_PATTERN.test(value)
}

export function generateClientRequestId(): string {
  return `scr_${Date.now().toString(36)}_${randomBase64Url(16)}`
}

let cachedPageId: string | null = null

export function getSideChatPageId(): string {
  if (!cachedPageId) {
    cachedPageId = generateSideChatPageId()
  }
  return cachedPageId
}

/** 仅供单测重置页面 ID。 */
export function resetSideChatPageIdForTest(): string {
  cachedPageId = generateSideChatPageId()
  return cachedPageId
}

export class SideChatApiError extends GatewayApiError {
  retryAfterMs?: number
  retryable: boolean
  userMessage: string

  constructor(params: {
    message: string
    status: number
    code?: string
    retryAfterMs?: number
    retryable?: boolean
    details?: Record<string, unknown>
  }) {
    super(params.message, params.status, params.code ?? "", params.details)
    this.name = "SideChatApiError"
    this.retryAfterMs = params.retryAfterMs
    this.retryable = params.retryable ?? false
    this.userMessage = params.message
  }
}

export function mapSideChatErrorMessage(
  status: number,
  code: string,
  serverMessage: string,
  retryAfterMs?: number
): string {
  const trimmed = serverMessage.trim()
  if (trimmed) return trimmed
  if (code === "side_chat_empty_response") {
    return "模型本次未返回正文内容，可点击重试。"
  }
  if (code === "side_chat_timeout") {
    return "等待响应超时（300s），已保留当前内容。"
  }
  if (code === "side_chat_payload_too_large" || status === 413) {
    return "本次提问或引用内容过长，请精简后再试。"
  }
  if (code === "side_chat_concurrency_limit" || status === 429) {
    const secs = retryAfterMs && retryAfterMs > 0 ? Math.ceil(retryAfterMs / 1000) : 0
    return secs > 0
      ? `旁聊当前请求较频繁，请在 ${secs} 秒后重试（不影响主线任务）。`
      : "旁聊当前请求较频繁，请稍后再试（不影响主线任务）。"
  }
  if (code === "side_chat_busy") {
    return "当前旁聊正在生成中，请稍候。"
  }
  if (code === "side_chat_resync_required") {
    return "旁聊状态已更新，正在同步最新记录…"
  }
  if (code === "side_chat_confirm_abort_required") {
    return "当前旁聊正在生成，请确认中止后再删除。"
  }
  if (status === 503) {
    return "当前模型驱动暂未启用旁聊或隔离条件不满足。"
  }
  if (status === 404) {
    return "旁聊会话或引用内容已失效，请重新发起。"
  }
  if (status === 409) {
    return "上下文已变化，请刷新后再试。"
  }
  return `旁聊请求失败（HTTP ${status}）`
}

function buildHeaders(
  optionalPageId?: string,
  extra?: Record<string, string>
): Headers {
  const headers = new Headers(extra)
  if (optionalPageId && isValidSideChatPageId(optionalPageId)) {
    headers.set(SIDE_CHAT_PAGE_ID_HEADER, optionalPageId)
  }
  const token = getStoredToken()
  if (token && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${token}`)
  }
  return headers
}

async function parseErrorResponse(response: Response): Promise<SideChatApiError> {
  let payload: Record<string, unknown> | undefined
  try {
    const raw = await response.text()
    if (raw) {
      const parsed: unknown = JSON.parse(raw)
      if (parsed && typeof parsed === "object") {
        payload = parsed as Record<string, unknown>
      }
    }
  } catch {
    // 非 JSON 错误体使用状态码兜底文案
  }
  const code =
    typeof payload?.errorCode === "string"
      ? payload.errorCode
      : typeof payload?.error === "string"
        ? payload.error
        : typeof payload?.code === "string"
          ? payload.code
          : ""
  const serverMsg =
    typeof payload?.userMessage === "string"
      ? payload.userMessage
      : typeof payload?.message === "string"
        ? payload.message
        : ""
  const retryAfterHeader = response.headers.get("retry-after")
  let retryAfterMs: number | undefined
  if (typeof payload?.retryAfterMs === "number" && Number.isFinite(payload.retryAfterMs)) {
    retryAfterMs = Math.max(0, payload.retryAfterMs)
  } else if (retryAfterHeader) {
    const parsedSeconds = Number(retryAfterHeader)
    if (Number.isFinite(parsedSeconds) && parsedSeconds > 0) {
      retryAfterMs = Math.round(parsedSeconds * 1000)
    }
  }
  const retryable =
    typeof payload?.retryable === "boolean"
      ? payload.retryable
      : response.status === 429 ||
        response.status >= 500 ||
        code === "side_chat_empty_response" ||
        code === "side_chat_timeout"

  if (response.status === 401) {
    notifyUnauthorized()
  }

  return new SideChatApiError({
    message: mapSideChatErrorMessage(response.status, code, serverMsg, retryAfterMs),
    status: response.status,
    code,
    retryAfterMs,
    retryable,
    details: payload,
  })
}

export interface SideChatGetQuery extends SideChatScope {
  sideChatId?: string
  beforeTurnId?: string
  limit?: number
  turnId?: string
  providerConfigId?: string
  model?: string
  reasoningEffort?: string
}

export interface SideChatTransportDeps {
  fetchImpl?: (url: string, init: RequestInit) => Promise<Response>
  resolveUrl?: (path: string) => string
  pageId?: string
  isRelayE2ee?: () => boolean
}

function getFetch(deps?: SideChatTransportDeps) {
  return deps?.fetchImpl ?? ((url: string, init: RequestInit) => relayFetch(url, init))
}

function getUrl(path: string, deps?: SideChatTransportDeps): string {
  return deps?.resolveUrl ? deps.resolveUrl(path) : resolveGatewayUrl(path)
}

export function shouldUsePollingMode(deps?: SideChatTransportDeps): boolean {
  if (deps?.isRelayE2ee) return deps.isRelayE2ee()
  try {
    return isRelayE2eeActiveForCurrentLocation()
  } catch {
    return true
  }
}

function scopeParams(query: SideChatScope): URLSearchParams {
  const params = new URLSearchParams()
  params.set("scopeType", query.scopeType)
  params.set("scopeId", query.scopeId)
  if (query.targetBotId) params.set("targetBotId", query.targetBotId)
  if (query.threadId) params.set("threadId", query.threadId)
  return params
}

export async function fetchSideChatThread(
  query: SideChatGetQuery,
  signal?: AbortSignal,
  deps?: SideChatTransportDeps
): Promise<SideChatGetResponse> {
  const params = scopeParams(query)
  if (query.sideChatId) params.set("sideChatId", query.sideChatId)
  if (query.beforeTurnId) params.set("beforeTurnId", query.beforeTurnId)
  if (typeof query.limit === "number") params.set("limit", String(query.limit))
  if (query.turnId) params.set("turnId", query.turnId)
  if (query.providerConfigId?.trim()) params.set("providerConfigId", query.providerConfigId.trim())
  if (query.model?.trim()) params.set("model", query.model.trim())
  const effort = query.reasoningEffort?.trim()
  if (effort && effort.toLowerCase() !== "default") params.set("reasoningEffort", effort)

  const response = await getFetch(deps)(getUrl(`/side-chats?${params.toString()}`, deps), {
    method: "GET",
    cache: "no-store",
    headers: buildHeaders(deps?.pageId, { Accept: "application/json" }),
    signal,
  })
  if (!response.ok) throw await parseErrorResponse(response)
  return (await response.json()) as SideChatGetResponse
}

export async function createSideChatTurn(
  body: SideChatCreateTurnRequest,
  signal?: AbortSignal,
  deps?: SideChatTransportDeps
): Promise<SideChatCreateTurnResponse> {
  // 防御性清理互斥引用字段及空模型覆盖字段；新建线程时移除旧 sideChatId。
  const normalized: SideChatCreateTurnRequest = { ...body }
  if (normalized.createNew) {
    delete normalized.sideChatId
    delete normalized.expectedRevision
  } else {
    delete normalized.createNew
  }
  if (!normalized.providerConfigId?.trim()) delete normalized.providerConfigId
  if (!normalized.model?.trim()) delete normalized.model
  const effort = normalized.reasoningEffort?.trim()
  if (!effort || effort.toLowerCase() === "default") delete normalized.reasoningEffort
  else normalized.reasoningEffort = effort
  if (normalized.quoteSeq !== undefined) {
    delete normalized.quoteMessageId
    delete normalized.selectionText
  } else if (normalized.quoteMessageId !== undefined) {
    delete normalized.selectionText
  }

  const response = await getFetch(deps)(getUrl("/side-chats/turns", deps), {
    method: "POST",
    cache: "no-store",
    headers: buildHeaders(deps?.pageId, {
      Accept: "application/json",
      "Content-Type": "application/json",
    }),
    body: JSON.stringify(normalized),
    signal,
  })
  if (!response.ok) throw await parseErrorResponse(response)
  return (await response.json()) as SideChatCreateTurnResponse
}

export async function pollSideChatEvents(
  sideChatId: string,
  afterEventId: number,
  signal?: AbortSignal,
  deps?: SideChatTransportDeps
): Promise<SideChatStreamJsonResponse> {
  const safeCursor = Number.isSafeInteger(afterEventId) && afterEventId >= 0 ? afterEventId : 0
  const path = `/side-chats/${encodeURIComponent(sideChatId)}/stream?afterEventId=${safeCursor}`
  const response = await getFetch(deps)(getUrl(path, deps), {
    method: "GET",
    cache: "no-store",
    headers: buildHeaders(deps?.pageId, { Accept: "application/json" }),
    signal,
  })
  if (!response.ok) throw await parseErrorResponse(response)
  return (await response.json()) as SideChatStreamJsonResponse
}

/**
 * 解析单段 SSE 文本帧：跳过注释心跳（`:...`），仅保留合法 `data:` JSON 的 `SideChatEvent`。
 */
export function parseSseFrame(rawFrame: string): SideChatEvent | null {
  const lines = rawFrame.split(/\r?\n/)
  let eventId: number | undefined
  const dataLines: string[] = []
  for (const line of lines) {
    if (!line || line.startsWith(":")) continue
    const colon = line.indexOf(":")
    const field = colon === -1 ? line : line.slice(0, colon)
    const value = colon === -1 ? "" : line.slice(colon + 1).replace(/^ /, "")
    if (field === "id") {
      const parsed = Number(value)
      if (Number.isSafeInteger(parsed) && parsed > 0) eventId = parsed
    } else if (field === "data") {
      dataLines.push(value)
    }
  }
  if (dataLines.length === 0) return null
  try {
    const parsed = JSON.parse(dataLines.join("\n")) as Partial<SideChatEvent>
    if (!parsed || typeof parsed !== "object" || typeof parsed.type !== "string") return null
    const id =
      typeof parsed.id === "number" && Number.isSafeInteger(parsed.id) && parsed.id > 0
        ? parsed.id
        : eventId
    if (!id) return null
    return { ...parsed, id } as SideChatEvent
  } catch {
    return null
  }
}

/**
 * 直连短 SSE 消费（通过鉴权 fetch 读取流，绝不使用原生明文 EventSource）。
 * 关闭 signal 仅断流，绝不等价于 Abort 服务端生成。
 */
export async function streamSideChatSse(params: {
  sideChatId: string
  afterEventId: number
  signal: AbortSignal
  onEvent: (event: SideChatEvent) => void
  deps?: SideChatTransportDeps
}): Promise<{ sawTerminal: boolean }> {
  const safeCursor =
    Number.isSafeInteger(params.afterEventId) && params.afterEventId >= 0
      ? params.afterEventId
      : 0
  const path = `/side-chats/${encodeURIComponent(params.sideChatId)}/stream?afterEventId=${safeCursor}`
  const response = await getFetch(params.deps)(getUrl(path, params.deps), {
    method: "GET",
    cache: "no-store",
    headers: buildHeaders(params.deps?.pageId, { Accept: "text/event-stream" }),
    signal: params.signal,
  })
  if (!response.ok) throw await parseErrorResponse(response)
  const contentType = response.headers.get("content-type") || ""
  if (!contentType.includes("text/event-stream") || !response.body?.getReader) {
    // 若代理/服务端自动退化为 JSON，无缝消费单包事件后由调用方切回轮询。
    const payload = (await response.json()) as SideChatStreamJsonResponse
    let sawTerminal = false
    for (const evt of payload.events ?? []) {
      params.onEvent(evt)
      if (isTerminalEvent(evt)) sawTerminal = true
    }
    return { sawTerminal }
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ""
  let sawTerminal = false

  try {
    while (!params.signal.aborted) {
      const { done, value } = await reader.read()
      if (done) break
      if (value) {
        buffer += decoder.decode(value, { stream: true })
        if (buffer.length > MAX_SSE_BUFFER_BYTES) {
          throw new SideChatApiError({
            message: "流式缓冲超限，正在重同步…",
            status: 409,
            code: "side_chat_resync_required",
            retryable: true,
          })
        }
        let splitIdx = buffer.search(/\r?\n\r?\n/)
        while (splitIdx !== -1) {
          const frame = buffer.slice(0, splitIdx)
          const matchLen = buffer.slice(splitIdx).startsWith("\r\n\r\n") ? 4 : 2
          buffer = buffer.slice(splitIdx + matchLen)
          const evt = parseSseFrame(frame)
          if (evt) {
            params.onEvent(evt)
            if (isTerminalEvent(evt)) {
              sawTerminal = true
              return { sawTerminal }
            }
          }
          splitIdx = buffer.search(/\r?\n\r?\n/)
        }
      }
    }
    const tail = buffer.trim()
    if (tail) {
      const evt = parseSseFrame(tail)
      if (evt) {
        params.onEvent(evt)
        if (isTerminalEvent(evt)) sawTerminal = true
      }
    }
    return { sawTerminal }
  } finally {
    try {
      await reader.cancel()
    } catch {
      // 忽略已关闭流异常
    }
  }
}

export function isTerminalEvent(event: SideChatEvent): boolean {
  return (
    event.type === "side_chat.completed" ||
    event.type === "side_chat.aborted" ||
    event.type === "side_chat.error"
  )
}

export async function abortSideChatTurn(
  sideChatId: string,
  turnId: string,
  signal?: AbortSignal,
  deps?: SideChatTransportDeps
): Promise<SideChatAbortResponse> {
  const path = `/side-chats/${encodeURIComponent(sideChatId)}/abort`
  const response = await getFetch(deps)(getUrl(path, deps), {
    method: "POST",
    cache: "no-store",
    headers: buildHeaders(deps?.pageId, {
      Accept: "application/json",
      "Content-Type": "application/json",
    }),
    body: JSON.stringify({ turnId }),
    signal,
  })
  if (!response.ok) throw await parseErrorResponse(response)
  return (await response.json()) as SideChatAbortResponse
}

/**
 * 删除指定旁聊线程（v2.0 无需强卡 `If-Match`，若传入合法 `revision` 仅做向后兼容）。
 */
export async function deleteSideChatThread(
  sideChatId: string,
  options?: { scope?: SideChatScope; confirmAbortTurnId?: string; revision?: number; signal?: AbortSignal },
  deps?: SideChatTransportDeps
): Promise<SideChatDeleteResponse> {
  const query = options?.scope ? `?${scopeParams(options.scope)}` : ""
  const path = `/side-chats/${encodeURIComponent(sideChatId)}${query}`
  const headers = buildHeaders(deps?.pageId, {
    Accept: "application/json",
  })
  if (typeof options?.revision === "number" && Number.isSafeInteger(options.revision)) {
    headers.set("If-Match", `"${options.revision}"`)
  }
  const init: RequestInit = {
    method: "DELETE",
    cache: "no-store",
    headers,
    signal: options?.signal,
  }
  if (options?.confirmAbortTurnId) {
    headers.set("Content-Type", "application/json")
    init.body = JSON.stringify({ confirmAbortTurnId: options.confirmAbortTurnId })
  }
  const response = await getFetch(deps)(getUrl(path, deps), init)
  if (!response.ok) throw await parseErrorResponse(response)
  return (await response.json()) as SideChatDeleteResponse
}

/** 仅允许同源或安全 https/http 预览链接，拦截 javascript:/data:/file: 等非法协议。 */
export function isSafeSideChatFileHref(href?: string): boolean {
  const raw = String(href || "").trim()
  if (!raw) return false
  if (raw.startsWith("/") && !raw.startsWith("//")) return true
  try {
    const parsed = new URL(raw)
    return parsed.protocol === "https:" || parsed.protocol === "http:"
  } catch {
    return false
  }
}
