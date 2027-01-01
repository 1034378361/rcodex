const MB = 1024 ** 2
const TTL_MS = 30 * 86400000
const MAX_DISK_BYTES = 256 * MB
const MAX_DISK_ITEMS = 512
export const MAX_ATTACHMENT_DISK_FILE_BYTES = 25 * MB
const MAX_MEMORY_BYTES = 32 * MB
const MAX_MEMORY_ITEMS = 48
const LAST_CLEARED_AT_KEY = "rcodex.attachmentCache.lastClearedAt.v1"

export type AttachmentCacheMeta = Record<string, unknown>
export type AttachmentCacheUsage = {
  totalBytes: number
  itemCount: number
  lastClearedAt: string | null
}

type Entry = {
  key: string
  blob: Blob
  etag: string
  created: number
  used: number
  meta?: AttachmentCacheMeta
}
const memory = new Map<string, Entry>()
const pending = new Map<string, Promise<Blob>>()
let epoch = 0
let db: Promise<IDBDatabase> | undefined

function readLastClearedAt(): string | null {
  try {
    return typeof localStorage === "undefined"
      ? null
      : localStorage.getItem(LAST_CLEARED_AT_KEY)
  } catch {
    return null
  }
}

function writeLastClearedAt(iso: string): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(LAST_CLEARED_AT_KEY, iso)
    }
  } catch {
    // 隐私模式或存储受限时静默忽略
  }
}

function database() {
  return (db ??= new Promise((resolve, reject) => {
    const req = indexedDB.open("rcodex-attachment-cache-v1", 1)
    req.onupgradeneeded = () => {
      req.result.createObjectStore("data")
      req.result.createObjectStore("meta", { keyPath: "key" })
    }
    req.onerror = req.onblocked = () =>
      reject(new Error("IndexedDB unavailable"))
    req.onsuccess = () => resolve(req.result)
  }))
}

// 仅扫描小型元数据，淘汰时不把其他文件读入内存。
async function disk(
  version: number,
  key?: string,
  value?: Entry,
  touch = false
): Promise<Entry | undefined> {
  const connection = await database()
  if (key && version !== epoch) return
  return new Promise((resolve, reject) => {
    const tx = connection.transaction(["data", "meta"], "readwrite")
    const data = tx.objectStore("data"),
      meta = tx.objectStore("meta")
    let result: Entry | undefined
    tx.oncomplete = () => resolve(result)
    tx.onabort = () => reject(tx.error)
    if (!key) {
      data.clear()
      meta.clear()
      return
    }
    const remove = (id: string) => {
      data.delete(id)
      meta.delete(id)
    }
    if (!value) {
      const req = meta.get(key)
      req.onsuccess = () => {
        const row = req.result
        if (!row) return
        if (Date.now() - row.created >= TTL_MS) return remove(key)
        row.used = Date.now()
        meta.put(row)
        if (touch) return
        const read = data.get(key)
        read.onsuccess = () => {
          if (read.result instanceof Blob)
            result = { ...row, blob: read.result }
        }
      }
      return
    }
    const { blob, ...row } = value
    data.put(blob, key)
    meta.put({ ...row, size: blob.size })
    const req = meta.getAll()
    req.onsuccess = () => {
      let bytes = 0,
        count = 0
      for (const item of req.result.sort((a, b) => b.used - a.used)) {
        if (
          Date.now() - item.created >= TTL_MS ||
          count >= MAX_DISK_ITEMS ||
          bytes + item.size > MAX_DISK_BYTES
        )
          remove(item.key)
        else {
          bytes += item.size
          count++
        }
      }
    }
  })
}

function remember(entry: Entry) {
  memory.delete(entry.key)
  memory.set(entry.key, entry)
  let bytes = 0
  for (const item of memory.values()) bytes += item.blob.size
  for (const [key, item] of memory) {
    if (memory.size <= MAX_MEMORY_ITEMS && bytes <= MAX_MEMORY_BYTES) break
    memory.delete(key)
    bytes -= item.blob.size
  }
}

export function captureAttachmentCacheEpoch(): number {
  return epoch
}

/** 仅扫描 meta store（不读取 Blob），无 IndexedDB 时统计内存缓存。 */
export async function getAttachmentCacheUsage(): Promise<AttachmentCacheUsage> {
  const lastClearedAt = readLastClearedAt()
  try {
    if (typeof indexedDB === "undefined") throw new Error("IndexedDB unavailable")
    const connection = await database()
    return await new Promise<AttachmentCacheUsage>((resolve, reject) => {
      const tx = connection.transaction(["meta"], "readonly")
      const req = tx.objectStore("meta").getAll()
      req.onsuccess = () => {
        const now = Date.now()
        let totalBytes = 0
        let itemCount = 0
        for (const item of req.result as Array<{ created?: number; size?: number }>) {
          if (typeof item.created === "number" && now - item.created >= TTL_MS) continue
          totalBytes += typeof item.size === "number" && item.size > 0 ? item.size : 0
          itemCount += 1
        }
        resolve({ totalBytes, itemCount, lastClearedAt })
      }
      req.onerror = () => reject(req.error)
      tx.onabort = () => reject(tx.error)
    })
  } catch {
    const now = Date.now()
    let totalBytes = 0
    let itemCount = 0
    for (const item of memory.values()) {
      if (now - item.created >= TTL_MS) continue
      totalBytes += item.blob.size
      itemCount += 1
    }
    return { totalBytes, itemCount, lastClearedAt }
  }
}

// 凭据不落盘。非安全上下文没有 WebCrypto 时仅生成内存键（以 "[" 开头）。
async function hashCacheParts(
  parts: unknown[],
  expectedEpoch: number
): Promise<{ key: string; persistent: boolean }> {
  const serialized = JSON.stringify(parts)
  const digest = await globalThis.crypto?.subtle
    ?.digest("SHA-256", new TextEncoder().encode(serialized))
    .catch(() => undefined)
  if (expectedEpoch !== epoch) throw new DOMException("Aborted", "AbortError")
  if (!digest) {
    return { key: serialized, persistent: false }
  }
  return {
    key: Array.from(new Uint8Array(digest)).join("."),
    persistent: true,
  }
}

/** 读取带轻量元数据（如 size/thumb/gif/ratio）的缓存项；清理后旧 epoch 直接失效。 */
export async function readCachedBlobWithMeta<M extends AttachmentCacheMeta>(
  parts: unknown[],
  expectedEpoch = epoch
): Promise<{ blob: Blob; etag: string; meta?: M } | undefined> {
  if (expectedEpoch !== epoch) return undefined
  const { key, persistent } = await hashCacheParts(parts, expectedEpoch)
  if (expectedEpoch !== epoch) return undefined
  const old =
    memory.get(key) ??
    (persistent ? await disk(expectedEpoch, key).catch(() => undefined) : undefined)
  if (expectedEpoch !== epoch) return undefined
  if (!old || Date.now() - old.created >= TTL_MS) return undefined
  remember(old)
  if (persistent && Date.now() - old.used > 60000) {
    old.used = Date.now()
    void disk(expectedEpoch, old.key, undefined, true).catch(() => {})
  }
  return { blob: old.blob, etag: old.etag, meta: old.meta as M | undefined }
}

/** 写入带轻量元数据的缓存项（单文件 ≤ 25 MB，epoch 不一致时严禁回填）。 */
export async function writeCachedBlobWithMeta<M extends AttachmentCacheMeta>(
  parts: unknown[],
  payload: { blob: Blob; etag: string; meta?: M },
  expectedEpoch = epoch
): Promise<void> {
  if (expectedEpoch !== epoch) return
  if (payload.blob.size > MAX_ATTACHMENT_DISK_FILE_BYTES) return
  const { key, persistent } = await hashCacheParts(parts, expectedEpoch)
  if (expectedEpoch !== epoch) return
  const now = Date.now()
  const entry: Entry = {
    key,
    blob: payload.blob,
    etag: payload.etag,
    created: now,
    used: now,
    ...(payload.meta ? { meta: payload.meta } : {}),
  }
  remember(entry)
  if (persistent) {
    await disk(expectedEpoch, key, entry).catch(() => undefined)
  }
}

export function clearAttachmentCache(
  persistent = false,
  options?: { recordClearedAt?: boolean }
) {
  memory.clear()
  pending.clear()
  epoch++
  if (options?.recordClearedAt) {
    writeLastClearedAt(new Date().toISOString())
  }
  if (persistent) return disk(epoch).catch(() => undefined)
}

export async function cachedAttachment(
  path: string,
  token: string,
  immutable: boolean,
  load: (old?: Entry) => Promise<{ blob: Blob; etag: string }>
) {
  const version = epoch
  const check = () => {
    if (version !== epoch) throw new DOMException("Aborted", "AbortError")
  }
  const { key, persistent } = await hashCacheParts([path, token], version)
  const active = pending.get(key)
  if (active) return active
  async function run() {
    let old =
      memory.get(key) ??
      (persistent ? await disk(version, key).catch(() => undefined) : undefined)
    // 文本预览可作为下载校验的候选，反向仍由 content 接口执行预览限制。
    if (
      !old &&
      !immutable &&
      path.includes("/download?") &&
      !path.includes("variant=")
    ) {
      const textEntry = await hashCacheParts(
        [path.replace("/download?", "/content?"), token],
        version
      )
      old =
        memory.get(textEntry.key) ??
        (textEntry.persistent
          ? await disk(version, textEntry.key).catch(() => undefined)
          : undefined)
    }
    check()
    if (old && Date.now() - old.created < TTL_MS) {
      remember(old)
      if (persistent && Date.now() - old.used > 60000) {
        old.used = Date.now()
        void disk(version, old.key, undefined, true).catch(() => {})
      }
      if (immutable) return old.blob
    }
    const response = await load(
      old?.etag && Date.now() - old.created < TTL_MS ? old : undefined
    )
    check()
    if (old && response.blob === old.blob) return old.blob
    if (
      response.blob.size <= MAX_ATTACHMENT_DISK_FILE_BYTES &&
      (immutable || response.etag)
    ) {
      const entry = { key, ...response, created: Date.now(), used: Date.now() }
      remember(entry)
      if (persistent) void disk(version, key, entry).catch(() => {})
    }
    return response.blob
  }
  const job = run()
  pending.set(key, job)
  try {
    return await job
  } finally {
    if (pending.get(key) === job) pending.delete(key)
  }
}
