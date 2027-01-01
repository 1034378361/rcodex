/**
 * 旁聊（Side Chat）默认模型偏好存储与快模型分组排序纯函数。
 * 零 React 依赖，支持 Node 单测直接验证读写、失效回退与覆盖参数透传。
 */

import type { SessionModelCatalogProvider } from "./session-model-selection.ts"
import type { SideChatModelPreference } from "./side-chat-types.ts"

export const SIDE_CHAT_MODEL_PREF_KEY = "rcodex.sideChat.modelPreference.v1"

export const FOLLOW_TARGET_PREFERENCE: SideChatModelPreference = {
  mode: "follow_target",
}

const FAST_API_DRIVERS = new Set(["openai-compatible", "pi-agent"])
const CLI_DRIVERS = new Set(["claude-code", "codex", "antigravity"])

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

function getDefaultStorage(): StorageLike | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null
  } catch {
    return null
  }
}

function normalizeReasoningEffort(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined
  const trimmed = raw.trim()
  if (!trimmed || trimmed.toLowerCase() === "default") return undefined
  return trimmed
}

/** 安全读取旁聊默认模型偏好；畸形数据一律回退 `follow_target`。 */
export function readSideChatModelPreference(
  storage: StorageLike | null = getDefaultStorage()
): SideChatModelPreference {
  if (!storage) return FOLLOW_TARGET_PREFERENCE
  try {
    const raw = storage.getItem(SIDE_CHAT_MODEL_PREF_KEY)
    if (!raw) return FOLLOW_TARGET_PREFERENCE
    const parsed = JSON.parse(raw) as Partial<SideChatModelPreference> & {
      providerConfigId?: unknown
      model?: unknown
      label?: unknown
      reasoningEffort?: unknown
    }
    if (
      parsed &&
      parsed.mode === "custom" &&
      typeof parsed.providerConfigId === "string" &&
      parsed.providerConfigId.trim() &&
      typeof parsed.model === "string" &&
      parsed.model.trim()
    ) {
      const reasoningEffort = normalizeReasoningEffort(parsed.reasoningEffort)
      return {
        mode: "custom",
        providerConfigId: parsed.providerConfigId.trim(),
        model: parsed.model.trim(),
        label: typeof parsed.label === "string" && parsed.label.trim() ? parsed.label.trim() : undefined,
        ...(reasoningEffort ? { reasoningEffort } : {}),
      }
    }
  } catch {
    // 忽略 JSON 解析或隐私存储异常
  }
  return FOLLOW_TARGET_PREFERENCE
}

let cachedPreference: SideChatModelPreference | null = null
const prefListeners = new Set<() => void>()
let storageListenerAttached = false

function notifyPrefListeners(): void {
  for (const listener of prefListeners) {
    try {
      listener()
    } catch {
      // 隔离单个订阅者异常，确保其他保活视图仍可同步
    }
  }
}

function handleWindowStorageEvent(event: StorageEvent): void {
  if (event.key !== null && event.key !== SIDE_CHAT_MODEL_PREF_KEY) return
  cachedPreference = readSideChatModelPreference()
  notifyPrefListeners()
}

function normalizePreferenceValue(pref: SideChatModelPreference): SideChatModelPreference {
  if (pref.mode !== "custom") return FOLLOW_TARGET_PREFERENCE
  const providerConfigId = pref.providerConfigId.trim()
  const model = pref.model.trim()
  if (!providerConfigId || !model) return FOLLOW_TARGET_PREFERENCE
  const reasoningEffort = normalizeReasoningEffort(pref.reasoningEffort)
  return {
    mode: "custom",
    providerConfigId,
    model,
    ...(pref.label?.trim() ? { label: pref.label.trim() } : {}),
    ...(reasoningEffort ? { reasoningEffort } : {}),
  }
}

function arePreferencesEqual(a: SideChatModelPreference, b: SideChatModelPreference): boolean {
  if (a.mode !== b.mode) return false
  if (a.mode === "follow_target" || b.mode === "follow_target") return true
  return (
    a.providerConfigId === b.providerConfigId &&
    a.model === b.model &&
    (a.label ?? "") === (b.label ?? "") &&
    (a.reasoningEffort ?? "") === (b.reasoningEffort ?? "")
  )
}

/** 供 useSyncExternalStore 使用的同步快照读取器（同标签页多保活视图共享引用）。 */
export function getSideChatModelPreferenceSnapshot(
  storage: StorageLike | null = getDefaultStorage()
): SideChatModelPreference {
  if (cachedPreference === null) {
    cachedPreference = readSideChatModelPreference(storage)
  }
  return cachedPreference
}

/** 订阅旁聊默认模型偏好变化（同标签页即时广播 + 跨标签页 storage 事件同步）。 */
export function subscribeSideChatModelPreference(listener: () => void): () => void {
  prefListeners.add(listener)
  if (!storageListenerAttached && typeof window !== "undefined") {
    window.addEventListener("storage", handleWindowStorageEvent)
    storageListenerAttached = true
  }
  return () => {
    prefListeners.delete(listener)
    if (prefListeners.size === 0 && storageListenerAttached && typeof window !== "undefined") {
      window.removeEventListener("storage", handleWindowStorageEvent)
      storageListenerAttached = false
    }
  }
}

/** 仅供单测重置内存快照缓存与监听器。 */
export function resetSideChatModelPreferenceCacheForTest(): void {
  cachedPreference = null
  prefListeners.clear()
}

export function writeSideChatModelPreference(
  pref: SideChatModelPreference,
  storage: StorageLike | null = getDefaultStorage()
): void {
  const normalized = normalizePreferenceValue(pref)
  if (storage) {
    try {
      if (normalized.mode === "follow_target") {
        storage.removeItem(SIDE_CHAT_MODEL_PREF_KEY)
      } else {
        storage.setItem(SIDE_CHAT_MODEL_PREF_KEY, JSON.stringify(normalized))
      }
    } catch {
      // 隐私模式或配额已满时仍更新内存快照，保证同标签页视图一致
    }
  }
  const shouldNotify =
    cachedPreference === null || !arePreferencesEqual(cachedPreference, normalized)
  cachedPreference = normalized
  if (shouldNotify) {
    notifyPrefListeners()
  }
}

export function clearSideChatModelPreference(
  storage: StorageLike | null = getDefaultStorage()
): void {
  if (storage) {
    try {
      storage.removeItem(SIDE_CHAT_MODEL_PREF_KEY)
    } catch {
      // 忽略存储异常
    }
  }
  const shouldNotify =
    cachedPreference === null || cachedPreference.mode !== "follow_target"
  cachedPreference = FOLLOW_TARGET_PREFERENCE
  if (shouldNotify) {
    notifyPrefListeners()
  }
}

export function resolveProviderDriverKey(
  provider: Pick<SessionModelCatalogProvider, "provider" | "providerType">
): string {
  return String(provider.providerType || provider.provider || "").trim().toLowerCase()
}

export function resolveProviderConfigKey(
  provider: Pick<SessionModelCatalogProvider, "provider" | "providerConfigId">
): string {
  return String(provider.providerConfigId || provider.provider || "").trim()
}

export function isFastApiDriver(driver?: string | null): boolean {
  return FAST_API_DRIVERS.has(String(driver || "").trim().toLowerCase())
}

/**
 * 校验已保存的旁聊模型偏好是否仍存在于当前可用 Provider 列表：
 * - 若列表尚未加载（`catalogLoaded === false`），暂保留偏好不误删；
 * - 若目标 `providerConfigId` 不存在或已禁用，自动安全回退 `follow_target` 并清理存储。
 */
export function resolveEffectiveModelPreference(
  pref: SideChatModelPreference,
  catalog: ReadonlyArray<SessionModelCatalogProvider>,
  catalogLoaded = true,
  storage: StorageLike | null = getDefaultStorage()
): { preference: SideChatModelPreference; fellBack: boolean } {
  if (pref.mode !== "custom") {
    return { preference: FOLLOW_TARGET_PREFERENCE, fellBack: false }
  }
  if (!catalogLoaded) {
    return { preference: pref, fellBack: false }
  }
  const matched = catalog.find(
    (p) => p.enabled && resolveProviderConfigKey(p) === pref.providerConfigId
  )
  if (!matched) {
    clearSideChatModelPreference(storage)
    return { preference: FOLLOW_TARGET_PREFERENCE, fellBack: true }
  }
  return { preference: pref, fellBack: false }
}

/** 构造 GET/POST 旁聊请求的可选覆盖字段；`follow_target` 时返回空对象保持向后兼容。 */
export function buildSideChatModelOverride(pref?: SideChatModelPreference | null): {
  providerConfigId?: string
  model?: string
  reasoningEffort?: string
} {
  if (!pref || pref.mode !== "custom") return {}
  const providerConfigId = pref.providerConfigId.trim()
  const model = pref.model.trim()
  if (!providerConfigId || !model) return {}
  const reasoningEffort = normalizeReasoningEffort(pref.reasoningEffort)
  return {
    providerConfigId,
    model,
    ...(reasoningEffort ? { reasoningEffort } : {}),
  }
}

export interface SideChatGroupedModelItem {
  providerConfigId: string
  provider: string
  providerLabel: string
  model: string
  modelLabel: string
  isFastApi: boolean
}

export interface SideChatGroupedModelProviders {
  fastApi: Array<{
    providerConfigId: string
    provider: string
    label: string
    models: SideChatGroupedModelItem[]
  }>
  cli: Array<{
    providerConfigId: string
    provider: string
    label: string
    models: SideChatGroupedModelItem[]
  }>
}

/**
 * 将已配置可用模型源分组为「直连快 API（置顶）」与「CLI 驱动」。
 * 仅展示已启用且具备明确可用模型的配置项。
 */
export function groupSideChatModelProviders(
  catalog: ReadonlyArray<SessionModelCatalogProvider>
): SideChatGroupedModelProviders {
  const fastApi: SideChatGroupedModelProviders["fastApi"] = []
  const cli: SideChatGroupedModelProviders["cli"] = []

  for (const prov of catalog) {
    if (!prov.enabled) continue
    const driver = resolveProviderDriverKey(prov)
    const fast = FAST_API_DRIVERS.has(driver)
    const isCli = CLI_DRIVERS.has(driver)
    if (!fast && !isCli) continue

    const providerConfigId = resolveProviderConfigKey(prov)
    if (!providerConfigId) continue

    const rawModels = Array.isArray(prov.models) && prov.models.length > 0
      ? prov.models
      : prov.defaultModel?.trim()
        ? [{ id: prov.defaultModel.trim(), label: prov.defaultModel.trim() }]
        : []

    const models: SideChatGroupedModelItem[] = []
    const seen = new Set<string>()
    for (const m of rawModels) {
      const id = String(m.id || "").trim()
      if (!id || seen.has(id)) continue
      seen.add(id)
      models.push({
        providerConfigId,
        provider: driver,
        providerLabel: prov.label || driver,
        model: id,
        modelLabel: m.label?.trim() || id,
        isFastApi: fast,
      })
    }
    if (models.length === 0) continue

    const group = {
      providerConfigId,
      provider: driver,
      label: prov.label || driver,
      models,
    }
    if (fast) fastApi.push(group)
    else cli.push(group)
  }

  return { fastApi, cli }
}

/**
 * 过滤并排序供通用 `ModelPickerPopover` 使用的旁聊模型目录：
 * 仅保留已启用且受旁聊支持的 5 类驱动，直连快 API 置顶，并补齐仅有 `defaultModel` 的模型项。
 */
export function filterSideChatModelCatalog(
  catalog: ReadonlyArray<SessionModelCatalogProvider>
): SessionModelCatalogProvider[] {
  const fastApi: SessionModelCatalogProvider[] = []
  const cli: SessionModelCatalogProvider[] = []

  for (const prov of catalog) {
    if (!prov.enabled) continue
    const driver = resolveProviderDriverKey(prov)
    const fast = FAST_API_DRIVERS.has(driver)
    const isCli = CLI_DRIVERS.has(driver)
    if (!fast && !isCli) continue
    if (!resolveProviderConfigKey(prov)) continue

    const hasModels = Array.isArray(prov.models) && prov.models.length > 0
    const defaultModel = prov.defaultModel?.trim()
    if (!hasModels && !defaultModel) continue

    const normalized: SessionModelCatalogProvider = hasModels
      ? prov
      : { ...prov, models: [{ id: defaultModel!, label: defaultModel! }] }

    if (fast) fastApi.push(normalized)
    else cli.push(normalized)
  }

  return [...fastApi, ...cli]
}
