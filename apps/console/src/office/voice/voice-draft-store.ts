/**
 * 断网防丢语音暂存库（纯 TS，IndexedDB 优先 + 内存兜底，严格封顶 5 条 / 保留 10 分钟）。
 */

export const VOICE_MAX_DRAFT_COUNT = 5
export const VOICE_DRAFT_TTL_MS = 10 * 60 * 1000

export interface VoiceDraftRecord {
  id: string
  createdAtMs: number
  durationSec: number
  mimeType: string
  blob?: Blob
  transcriptHint?: string
}

/** 纯函数裁剪：过滤过期条目并仅保留最新 cap 条 */
export function pruneVoiceDrafts(
  items: VoiceDraftRecord[],
  nowMs: number,
  maxCount = VOICE_MAX_DRAFT_COUNT,
  ttlMs = VOICE_DRAFT_TTL_MS
): VoiceDraftRecord[] {
  return items
    .filter((item) => nowMs - item.createdAtMs <= ttlMs)
    .sort((a, b) => b.createdAtMs - a.createdAtMs)
    .slice(0, Math.max(0, maxCount))
}

const DB_NAME = "rcodex-office-voice-drafts"
const STORE_NAME = "drafts"
const memoryFallback = new Map<string, VoiceDraftRecord>()

function openDraftDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null)
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: "id" })
        }
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

export async function listVoiceDrafts(nowMs = Date.now()): Promise<VoiceDraftRecord[]> {
  const db = await openDraftDb()
  if (!db) {
    const pruned = pruneVoiceDrafts(Array.from(memoryFallback.values()), nowMs)
    memoryFallback.clear()
    for (const item of pruned) memoryFallback.set(item.id, item)
    return pruned
  }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readonly")
      const req = tx.objectStore(STORE_NAME).getAll()
      req.onsuccess = () => {
        const all = Array.isArray(req.result) ? (req.result as VoiceDraftRecord[]) : []
        resolve(pruneVoiceDrafts(all, nowMs))
      }
      req.onerror = () => resolve([])
    } catch {
      resolve([])
    }
  })
}

export async function saveVoiceDraft(record: VoiceDraftRecord): Promise<VoiceDraftRecord[]> {
  const nowMs = Date.now()
  const existing = await listVoiceDrafts(nowMs)
  const pruned = pruneVoiceDrafts([record, ...existing.filter((x) => x.id !== record.id)], nowMs)
  const keepIds = new Set(pruned.map((x) => x.id))

  const db = await openDraftDb()
  if (!db) {
    memoryFallback.clear()
    for (const item of pruned) memoryFallback.set(item.id, item)
    return pruned
  }

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite")
      const store = tx.objectStore(STORE_NAME)
      store.put(record)
      for (const old of existing) {
        if (!keepIds.has(old.id)) store.delete(old.id)
      }
      tx.oncomplete = () => resolve(pruned)
      tx.onerror = () => resolve(pruned)
    } catch {
      resolve(pruned)
    }
  })
}

export async function deleteVoiceDraft(id: string): Promise<void> {
  memoryFallback.delete(id)
  const db = await openDraftDb()
  if (!db) return
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite")
      tx.objectStore(STORE_NAME).delete(id)
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
    } catch {
      resolve()
    }
  })
}
