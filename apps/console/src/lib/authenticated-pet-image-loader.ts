import {
  getConsoleAuthRevision,
  requestBlob,
} from "./gateway-api.ts"
import { getActiveRemoteNode } from "./remote-node-selection.ts"

const DIRECT_PREVIEW_PROTOCOL_RE = /^(?:blob|data):/i
const RELAY_GATEWAY_PREFIX_RE = /^\/gw-[a-f0-9]{16}(?=\/|$)/

export function isDirectPreviewUrl(src: string | null | undefined): boolean {
  const trimmed = String(src || "").trim()
  return DIRECT_PREVIEW_PROTOCOL_RE.test(trimmed)
}

/** 归一网关图片资产路径，去除重复的同源 origin 或 `/gw-<id>` 前缀，交由 requestBlob 统一拼接中继/远端节点。 */
export function normalizePetAssetApiPath(src: string): string {
  const trimmed = String(src || "").trim()
  if (!trimmed) return ""
  let pathWithSearch = trimmed
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed)
      pathWithSearch = `${parsed.pathname}${parsed.search}`
    } catch {
      pathWithSearch = trimmed
    }
  }
  if (!pathWithSearch.startsWith("/")) {
    pathWithSearch = `/${pathWithSearch}`
  }
  const stripped = pathWithSearch.replace(RELAY_GATEWAY_PREFIX_RE, "")
  return stripped || "/"
}

export interface AcquiredPetImage {
  objectUrl: string
  release: () => void
}

interface CacheEntry {
  key: string
  objectUrl: string
  refCount: number
}

interface InflightEntry {
  controller: AbortController
  waiters: number
  promise: Promise<string>
}

export interface AuthenticatedPetImageStoreDeps {
  fetchBlob?: (apiPath: string, signal?: AbortSignal) => Promise<Blob>
  createObjectURL?: (blob: Blob) => string
  revokeObjectURL?: (url: string) => void
  getScopeKey?: () => string
  maxEntries?: number
}

const DEFAULT_MAX_ENTRIES = 64

/**
 * 桌宠设置与编辑器统一鉴权图片加载与受控缓存器：
 * - 走 `requestBlob` 自动携带 Bearer Token、中继/远端节点前缀与 E2EE；
 * - 同 key 并发去重，按节点与认证版本隔离缓存键；
 * - 结合引用计数与 LRU 上限严格调用 `URL.revokeObjectURL` 防止内存泄漏。
 */
export class AuthenticatedPetImageStore {
  private readonly fetchBlob: (apiPath: string, signal?: AbortSignal) => Promise<Blob>
  private readonly createObjectURL: (blob: Blob) => string
  private readonly revokeObjectURL: (url: string) => void
  private readonly getScopeKey: () => string
  private readonly maxEntries: number

  private readonly cache = new Map<string, CacheEntry>()
  private readonly inflight = new Map<string, InflightEntry>()

  constructor(deps: AuthenticatedPetImageStoreDeps = {}) {
    this.fetchBlob =
      deps.fetchBlob ??
      ((apiPath, signal) => requestBlob(apiPath, "image/*,*/*;q=0.8", signal))
    this.createObjectURL = deps.createObjectURL ?? ((blob) => URL.createObjectURL(blob))
    this.revokeObjectURL = deps.revokeObjectURL ?? ((url) => URL.revokeObjectURL(url))
    this.getScopeKey =
      deps.getScopeKey ??
      (() => `${getActiveRemoteNode().id}:${getConsoleAuthRevision()}`)
    this.maxEntries = Math.max(1, deps.maxEntries ?? DEFAULT_MAX_ENTRIES)
  }

  getCacheSize(): number {
    return this.cache.size
  }

  private buildCacheKey(apiPath: string): string {
    return `${this.getScopeKey()}|${apiPath}`
  }

  private touchEntry(entry: CacheEntry): void {
    this.cache.delete(entry.key)
    this.cache.set(entry.key, entry)
  }

  private evictIdleEntries(): void {
    if (this.cache.size <= this.maxEntries) return
    for (const [key, entry] of this.cache) {
      if (this.cache.size <= this.maxEntries) break
      if (entry.refCount > 0) continue
      this.cache.delete(key)
      this.revokeObjectURL(entry.objectUrl)
    }
  }

  private makeLease(entry: CacheEntry): AcquiredPetImage {
    entry.refCount += 1
    this.touchEntry(entry)
    let released = false
    return {
      objectUrl: entry.objectUrl,
      release: () => {
        if (released) return
        released = true
        entry.refCount = Math.max(0, entry.refCount - 1)
        if (!this.cache.has(entry.key) && entry.refCount === 0) {
          this.revokeObjectURL(entry.objectUrl)
          return
        }
        this.evictIdleEntries()
      },
    }
  }

  async acquire(src: string, signal?: AbortSignal): Promise<AcquiredPetImage> {
    if (signal?.aborted) {
      throw new DOMException("The operation was aborted.", "AbortError")
    }
    const apiPath = normalizePetAssetApiPath(src)
    if (!apiPath) {
      throw new Error("无效的图片地址")
    }
    const key = this.buildCacheKey(apiPath)
    const cached = this.cache.get(key)
    if (cached) {
      return this.makeLease(cached)
    }

    const existingInflight = this.inflight.get(key)
    let pending =
      existingInflight && !existingInflight.controller.signal.aborted
        ? existingInflight
        : undefined
    if (!pending) {
      const controller = new AbortController()
      const promise = this.fetchBlob(apiPath, controller.signal)
        .then((blob) => {
          const objectUrl = this.createObjectURL(blob)
          const existing = this.cache.get(key)
          if (existing) {
            this.revokeObjectURL(objectUrl)
            return existing.objectUrl
          }
          const entry: CacheEntry = { key, objectUrl, refCount: 0 }
          this.cache.set(key, entry)
          return objectUrl
        })
        .finally(() => {
          if (this.inflight.get(key)?.controller === controller) {
            this.inflight.delete(key)
          }
        })
      pending = { controller, waiters: 0, promise }
      this.inflight.set(key, pending)
    }

    pending.waiters += 1
    let detached = false
    const detachWaiter = (abortIfEmpty: boolean) => {
      if (detached) return
      detached = true
      pending!.waiters = Math.max(0, pending!.waiters - 1)
      if (abortIfEmpty && pending!.waiters === 0) {
        if (this.inflight.get(key) === pending) {
          this.inflight.delete(key)
        }
        pending!.controller.abort()
      }
    }

    const onAbort = () => {
      detachWaiter(true)
    }
    signal?.addEventListener("abort", onAbort, { once: true })

    try {
      await pending.promise
      const entry = this.cache.get(key)
      if (signal?.aborted) {
        detachWaiter(true)
        // 仅当既无其他活跃等待者、也无已持有的 lease 时才回收，防止误杀同批活跃订阅者。
        if (entry && entry.refCount === 0 && pending.waiters === 0) {
          this.cache.delete(key)
          this.revokeObjectURL(entry.objectUrl)
        }
        throw new DOMException("The operation was aborted.", "AbortError")
      }
      if (!entry) {
        throw new Error("图片加载结果已失效")
      }
      const lease = this.makeLease(entry)
      this.evictIdleEntries()
      return lease
    } finally {
      signal?.removeEventListener("abort", onAbort)
      detachWaiter(Boolean(signal?.aborted))
    }
  }

  /** 清空全部未被引用的缓存并立即回收 object URL；仍在使用的条目待 release 后自动回收。 */
  clear(): void {
    for (const [key, entry] of this.cache) {
      this.cache.delete(key)
      if (entry.refCount === 0) {
        this.revokeObjectURL(entry.objectUrl)
      }
    }
    for (const [, pending] of this.inflight) {
      pending.controller.abort()
    }
    this.inflight.clear()
  }
}

export const petAssetImageStore = new AuthenticatedPetImageStore()
