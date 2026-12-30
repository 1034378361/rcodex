const MB = 1024 ** 2
const ttl = 30 * 86400000
type Entry = {
  key: string
  blob: Blob
  etag: string
  created: number
  used: number
}
const memory = new Map<string, Entry>()
const pending = new Map<string, Promise<Blob>>()
let epoch = 0
let db: Promise<IDBDatabase> | undefined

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
        if (Date.now() - row.created >= ttl) return remove(key)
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
          Date.now() - item.created >= ttl ||
          count >= 256 ||
          bytes + item.size > 128 * MB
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
    if (memory.size <= 48 && bytes <= 32 * MB) break
    memory.delete(key)
    bytes -= item.blob.size
  }
}

export function clearAttachmentCache(persistent = false) {
  memory.clear()
  pending.clear()
  epoch++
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
  // 凭据不落盘。非安全上下文没有 WebCrypto 时只使用内存。
  async function cacheKey(path: string) {
    const digest = await globalThis.crypto?.subtle
      ?.digest(
        "SHA-256",
        new TextEncoder().encode(JSON.stringify([path, token]))
      )
      .catch(() => undefined)
    check()
    return digest
      ? Array.from(new Uint8Array(digest)).join(".")
      : JSON.stringify([path, token])
  }
  const key = await cacheKey(path)
  const persistent = !key.startsWith("[")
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
      const textKey = await cacheKey(path.replace("/download?", "/content?"))
      old =
        memory.get(textKey) ??
        (persistent
          ? await disk(version, textKey).catch(() => undefined)
          : undefined)
    }
    check()
    if (old && Date.now() - old.created < ttl) {
      remember(old)
      if (persistent && Date.now() - old.used > 60000) {
        old.used = Date.now()
        void disk(version, old.key, undefined, true).catch(() => {})
      }
      if (immutable) return old.blob
    }
    const response = await load(
      old?.etag && Date.now() - old.created < ttl ? old : undefined
    )
    check()
    if (old && response.blob === old.blob) return old.blob
    if (response.blob.size <= 20 * MB && (immutable || response.etag)) {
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
