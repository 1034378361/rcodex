import type {
  ImportableThreadSourceStatus,
  ImportableThreadSourceSummary,
} from "./sessions-api"

export const DEFAULT_GROUP_PAGE_SIZE = 20
export const IMPORT_MAX_CONCURRENCY = 3
export const UNBOUND_WORKSPACE_LABEL = "未绑定目录"

const PROVIDER_ORDER = ["codex", "claude-code", "antigravity"]

export interface RawImportableThreadItem {
  threadId?: string
  id?: string
  provider?: string
  accountId?: string
  title?: string
  preview?: string
  workspacePath?: string
  updatedAt?: string
  createdAt?: string
  alreadyImported?: boolean
  existingSessionId?: string
  workspaceAuthorized?: boolean
  canResume?: boolean
  hasReplayableHistory?: boolean
}

export interface NormalizedImportableThreadItem {
  /** 同来源、同账号槽位、同线程 ID 的稳定唯一键。 */
  key: string
  threadId: string
  provider: string
  accountId?: string
  title?: string
  preview?: string
  workspacePath?: string
  updatedAt?: string
  createdAt?: string
  alreadyImported: boolean
  existingSessionId?: string
  workspaceAuthorized: boolean
  canResume: boolean
  hasReplayableHistory: boolean
}

export interface NormalizedImportableThreadGroup {
  key: string
  /** 仅作旧接口向后兼容；UI 分组头统一使用中性文件夹图标，禁止用首条 provider 代表整组。 */
  provider: string
  label: string
  workspacePath?: string
  isUnbound: boolean
  workspaceAuthorized: boolean
  items: NormalizedImportableThreadItem[]
}

export interface RawImportableThreadsResponse {
  groups?: Array<{
    provider?: string
    label?: string
    workspacePath?: string
    threads?: RawImportableThreadItem[]
    items?: RawImportableThreadItem[]
  }>
  threads?: RawImportableThreadItem[]
  sources?: ImportableThreadSourceSummary[]
}

export interface NormalizedImportableThreadsSnapshot {
  groups: NormalizedImportableThreadGroup[]
  sources: ImportableThreadSourceSummary[]
  totalCount: number
}

export interface ImportableThreadFilterOptions {
  providerFilter: string
  query: string
  hideImported: boolean
  selectedOnly?: boolean
  selectedKeys?: ReadonlySet<string>
  importedKeys?: ReadonlySet<string>
}

export function buildImportableThreadKey(
  provider: string,
  threadId: string,
  accountId?: string
): string {
  const normProvider = provider.trim().toLowerCase() || "codex"
  const normAccount = (accountId || "").trim()
  return `${normProvider}:${normAccount}:${threadId.trim()}`
}

export function getProviderDisplayName(provider: string): string {
  const normalized = provider.trim().toLowerCase()
  if (normalized === "codex") return "Codex"
  if (normalized === "claude-code" || normalized === "claude") return "Claude Code"
  if (normalized === "antigravity" || normalized === "agy") return "Antigravity"
  return provider.trim() || "CLI"
}

export function workspaceGroupLabel(workspacePath: string): string {
  const cleaned = workspacePath.trim().replace(/[\\/]+$/, "")
  if (!cleaned) return UNBOUND_WORKSPACE_LABEL
  const parts = cleaned.split(/[\\/]/).filter(Boolean)
  return parts[parts.length - 1] || cleaned
}

function normalizeItem(
  raw: RawImportableThreadItem,
  fallbackProvider?: string,
  fallbackWorkspace?: string
): NormalizedImportableThreadItem | null {
  const threadId = String(raw?.threadId ?? raw?.id ?? "").trim()
  if (!threadId) return null
  const provider = String(raw?.provider ?? fallbackProvider ?? "codex").trim() || "codex"
  const accountId = typeof raw?.accountId === "string" ? raw.accountId.trim() || undefined : undefined
  const workspacePath = String(raw?.workspacePath ?? fallbackWorkspace ?? "").trim() || undefined
  const existingSessionId =
    typeof raw?.existingSessionId === "string"
      ? raw.existingSessionId.trim() || undefined
      : undefined
  return {
    key: buildImportableThreadKey(provider, threadId, accountId),
    threadId,
    provider,
    accountId,
    title: typeof raw?.title === "string" ? raw.title.trim() || undefined : undefined,
    preview: typeof raw?.preview === "string" ? raw.preview.trim() || undefined : undefined,
    workspacePath,
    updatedAt: typeof raw?.updatedAt === "string" ? raw.updatedAt : undefined,
    createdAt: typeof raw?.createdAt === "string" ? raw.createdAt : undefined,
    alreadyImported: Boolean(raw?.alreadyImported),
    existingSessionId,
    workspaceAuthorized: raw?.workspaceAuthorized !== false,
    canResume: raw?.canResume !== false,
    hasReplayableHistory: raw?.hasReplayableHistory !== false,
  }
}

/**
 * 统一兼容 Gateway 返回的 `{ groups: [{ workspacePath, threads: [{ id }] }], sources }`
 * 与旧版/测试桩的 `{ groups: [{ provider, label, items: [{ threadId }] }] }` 或扁平 `{ threads }` 结构。
 */
export function normalizeImportableThreadGroups(
  resp: RawImportableThreadsResponse | null | undefined
): NormalizedImportableThreadGroup[] {
  if (!resp) return []
  if (Array.isArray(resp.groups) && resp.groups.length > 0) {
    const normalized: NormalizedImportableThreadGroup[] = []
    const unboundGroups: NormalizedImportableThreadGroup[] = []
    resp.groups.forEach((group, index) => {
      const rawItems = Array.isArray(group.threads)
        ? group.threads
        : Array.isArray(group.items)
          ? group.items
          : []
      const items = rawItems
        .map((item) => normalizeItem(item, group.provider, group.workspacePath))
        .filter((item): item is NormalizedImportableThreadItem => item !== null)
      if (items.length === 0) return
      const provider = String(group.provider ?? items[0]?.provider ?? "codex").trim() || "codex"
      const ws = String(group.workspacePath ?? "").trim()
      const explicitLabel = String(group.label ?? "").trim()
      const isUnbound = !ws && !explicitLabel
      const label = explicitLabel || (ws ? workspaceGroupLabel(ws) : UNBOUND_WORKSPACE_LABEL)
      const key = ws ? `ws:${ws}:${index}` : `unbound:${provider}:${index}`
      const workspaceAuthorized = ws
        ? !items.some((item) => item.workspaceAuthorized === false)
        : true
      const entry: NormalizedImportableThreadGroup = {
        key,
        provider,
        label,
        workspacePath: ws || undefined,
        isUnbound,
        workspaceAuthorized,
        items,
      }
      if (isUnbound) {
        unboundGroups.push(entry)
      } else {
        normalized.push(entry)
      }
    })
    return [...normalized, ...unboundGroups]
  }

  if (Array.isArray(resp.threads) && resp.threads.length > 0) {
    const byProvider = new Map<string, NormalizedImportableThreadItem[]>()
    for (const raw of resp.threads) {
      const item = normalizeItem(raw)
      if (!item) continue
      const bucket = byProvider.get(item.provider) ?? []
      bucket.push(item)
      byProvider.set(item.provider, bucket)
    }
    return Array.from(byProvider.entries()).map(([provider, items]) => ({
      key: `prov:${provider}`,
      provider,
      label: provider,
      workspacePath: undefined,
      isUnbound: false,
      workspaceAuthorized: !items.some((item) => item.workspaceAuthorized === false),
      items,
    }))
  }

  return []
}

function normalizeSourceStatus(status?: string): ImportableThreadSourceStatus {
  if (
    status === "available" ||
    status === "empty" ||
    status === "unsupported" ||
    status === "disabled" ||
    status === "error"
  ) {
    return status
  }
  return "available"
}

export function normalizeImportableThreadSources(
  resp: RawImportableThreadsResponse | null | undefined,
  groups: NormalizedImportableThreadGroup[]
): ImportableThreadSourceSummary[] {
  if (Array.isArray(resp?.sources) && resp.sources.length > 0) {
    const supported = resp.sources
      .filter((src) => src && src.supported !== false && src.status !== "unsupported")
      .map((src) => ({
        provider: String(src.provider || "").trim(),
        enabled: src.enabled !== false,
        supported: true,
        status: normalizeSourceStatus(src.status),
        itemCount: typeof src.itemCount === "number" && Number.isFinite(src.itemCount) ? src.itemCount : 0,
        durationMs: typeof src.durationMs === "number" ? src.durationMs : undefined,
        message: typeof src.message === "string" ? src.message.trim() || undefined : undefined,
      }))
      .filter((src) => Boolean(src.provider))

    return supported.sort((a, b) => {
      const idxA = PROVIDER_ORDER.indexOf(a.provider)
      const idxB = PROVIDER_ORDER.indexOf(b.provider)
      const rankA = idxA === -1 ? 99 : idxA
      const rankB = idxB === -1 ? 99 : idxB
      return rankA - rankB
    })
  }

  const counts = new Map<string, number>()
  for (const group of groups) {
    for (const item of group.items) {
      counts.set(item.provider, (counts.get(item.provider) ?? 0) + 1)
    }
  }
  return Array.from(counts.entries())
    .sort(([a], [b]) => {
      const idxA = PROVIDER_ORDER.indexOf(a)
      const idxB = PROVIDER_ORDER.indexOf(b)
      return (idxA === -1 ? 99 : idxA) - (idxB === -1 ? 99 : idxB)
    })
    .map(([provider, itemCount]) => ({
      provider,
      enabled: true,
      supported: true,
      status: itemCount > 0 ? ("available" as const) : ("empty" as const),
      itemCount,
    }))
}

export function normalizeImportableThreadsSnapshot(
  resp: RawImportableThreadsResponse | null | undefined
): NormalizedImportableThreadsSnapshot {
  const groups = normalizeImportableThreadGroups(resp)
  const sources = normalizeImportableThreadSources(resp, groups)
  let totalCount = 0
  for (const group of groups) {
    totalCount += group.items.length
  }
  return { groups, sources, totalCount }
}

export function filterImportableThreadGroups(
  groups: NormalizedImportableThreadGroup[],
  options: ImportableThreadFilterOptions
): NormalizedImportableThreadGroup[] {
  const q = options.query.trim().toLowerCase()
  const providerFilter = options.providerFilter.trim().toLowerCase()
  const result: NormalizedImportableThreadGroup[] = []

  for (const group of groups) {
    const filteredItems = group.items.filter((item) => {
      const isImported = item.alreadyImported || Boolean(options.importedKeys?.has(item.key))
      if (options.selectedOnly) {
        if (!options.selectedKeys?.has(item.key)) return false
      }
      if (providerFilter && providerFilter !== "all" && item.provider.toLowerCase() !== providerFilter) {
        return false
      }
      if (options.hideImported && isImported) {
        return false
      }
      if (!q) return true
      return (
        (item.title || "").toLowerCase().includes(q) ||
        (item.preview || "").toLowerCase().includes(q) ||
        (item.workspacePath || "").toLowerCase().includes(q) ||
        item.threadId.toLowerCase().includes(q) ||
        (item.accountId || "").toLowerCase().includes(q)
      )
    })
    if (filteredItems.length > 0) {
      result.push({ ...group, items: filteredItems })
    }
  }
  return result
}

export function getVisibleGroupItems(
  items: NormalizedImportableThreadItem[],
  expanded: boolean,
  isSearching: boolean,
  pageSize = DEFAULT_GROUP_PAGE_SIZE
): { visibleItems: NormalizedImportableThreadItem[]; remainingCount: number } {
  if (expanded || isSearching || items.length <= pageSize) {
    return { visibleItems: items, remainingCount: 0 }
  }
  return {
    visibleItems: items.slice(0, pageSize),
    remainingCount: items.length - pageSize,
  }
}

export function collectUnauthorizedWorkspaces(
  items: Iterable<NormalizedImportableThreadItem>
): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of items) {
    const ws = item.workspacePath?.trim()
    if (!ws || item.workspaceAuthorized !== false) continue
    if (seen.has(ws)) continue
    seen.add(ws)
    out.push(ws)
  }
  return out
}

export function getThreadDisplayTitle(item: NormalizedImportableThreadItem): string {
  return item.title || item.preview || item.threadId
}

export function getThreadDisplayPreview(item: NormalizedImportableThreadItem): string | null {
  const preview = item.preview?.trim()
  if (!preview) return null
  const title = getThreadDisplayTitle(item).trim()
  if (preview === title) return null
  return preview
}

export function formatRelativeThreadTime(iso?: string, nowMs = Date.now()): string {
  if (!iso) return ""
  const ts = Date.parse(iso)
  if (!Number.isFinite(ts)) return ""
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000))
  if (diffSec < 60) return "刚刚"
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `${diffMin} 分钟前`
  const diffHour = Math.floor(diffMin / 60)
  if (diffHour < 24) return `${diffHour} 小时前`
  const diffDay = Math.floor(diffHour / 24)
  if (diffDay < 30) return `${diffDay} 天前`
  const date = new Date(ts)
  const month = String(date.getMonth() + 1).padStart(2, "0")
  const day = String(date.getDate()).padStart(2, "0")
  return `${month}/${day}`
}

export function formatExactThreadTime(iso?: string): string {
  if (!iso) return ""
  const ts = Date.parse(iso)
  if (!Number.isFinite(ts)) return iso
  const date = new Date(ts)
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, "0")
  const d = String(date.getDate()).padStart(2, "0")
  const hh = String(date.getHours()).padStart(2, "0")
  const mm = String(date.getMinutes()).padStart(2, "0")
  return `${y}-${m}-${d} ${hh}:${mm}`
}

export function formatAgyAccountBadge(item: NormalizedImportableThreadItem): string | null {
  if (item.provider !== "antigravity" || !item.accountId) return null
  const trimmed = item.accountId.trim()
  if (!trimmed || trimmed === "default") return null
  return trimmed
}

/**
 * 清理仍在队列或传输中的临时态，保留已完成与失败态，
 * 避免常驻弹窗在“后台继续并关闭”后重开时条目永久卡死在排队/读取中。
 */
export function clearInFlightRuntimeEntries<T extends { status: string }>(
  prev: Readonly<Record<string, T>>
): Record<string, T> {
  const next: Record<string, T> = {}
  for (const [key, state] of Object.entries(prev)) {
    if (
      state.status === "queued" ||
      state.status === "reading" ||
      state.status === "persisting"
    ) {
      continue
    }
    next[key] = state
  }
  return next
}
