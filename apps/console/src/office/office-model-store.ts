/**
 * 办公视角模型选择偏好与分组派生纯函数（纯 TS、无 React/别名依赖，供 Node 单测与 useSyncExternalStore 复用）。
 * 真实模型源与模型目录统一来自 provider-catalog-store，严禁内置写死假模型。
 */

export interface OfficeModelSelection {
  providerId: string
  providerConfigId?: string
  modelId: string
  reasoningEffort?: string
}

export type OfficeModelPickerScope = "home" | "task" | "group"

export interface OfficeModelCatalogItemLike {
  id: string
  label?: string
  reasoning?: {
    defaultEffort?: string
  }
}

export interface OfficeModelCatalogProviderLike {
  provider: string
  providerConfigId?: string
  providerType?: string
  label: string
  enabled: boolean
  defaultModel?: string
  models?: OfficeModelCatalogItemLike[]
}

export interface OfficeModelOptionEntry {
  optionKey: string
  selection: OfficeModelSelection
  modelId: string
  label: string
  providerLabel: string
  isDefaultForProvider: boolean
}

export interface OfficeModelGroupSection {
  providerKey: string
  providerId: string
  providerConfigId?: string
  providerLabel: string
  models: OfficeModelOptionEntry[]
}

export interface OfficeModelStoreSnapshot {
  /** 首页派活台与全局默认选择；null 表示跟随首个已启用模型源的默认模型 */
  defaultSelection: OfficeModelSelection | null
  /** 单人任务临时选择；null 表示跟随全局默认 */
  taskSelection: OfficeModelSelection | null
  /** 协作群覆写；null 表示「默认 · 按专家设定」 */
  groupSelection: OfficeModelSelection | null
  /** 仅用于单测或外部强制覆盖未配置引导态；null 表示完全以真实目录为准 */
  configuredOverride: boolean | null
}

export interface OfficeModelDisplayResult {
  configured: boolean
  isLoading: boolean
  isGroupExpertDefault: boolean
  optionKey: string
  selection: OfficeModelSelection | null
  label: string
  providerLabel: string
}

const STORAGE_KEY = "rcodexOfficeModelPrefs"

const EMPTY_STATE: OfficeModelStoreSnapshot = {
  defaultSelection: null,
  taskSelection: null,
  groupSelection: null,
  configuredOverride: null,
}

let state: OfficeModelStoreSnapshot = loadInitialState()
const listeners = new Set<() => void>()

function sanitizeSelection(raw: unknown): OfficeModelSelection | null {
  if (!raw || typeof raw !== "object") return null
  const obj = raw as Record<string, unknown>
  const providerId = typeof obj.providerId === "string" ? obj.providerId.trim() : ""
  const modelId = typeof obj.modelId === "string" ? obj.modelId.trim() : ""
  if (!providerId || !modelId) return null
  const providerConfigId =
    typeof obj.providerConfigId === "string" && obj.providerConfigId.trim()
      ? obj.providerConfigId.trim()
      : undefined
  const reasoningEffort =
    typeof obj.reasoningEffort === "string" && obj.reasoningEffort.trim()
      ? obj.reasoningEffort.trim()
      : undefined
  return {
    providerId,
    ...(providerConfigId ? { providerConfigId } : {}),
    modelId,
    ...(reasoningEffort ? { reasoningEffort } : {}),
  }
}

function loadInitialState(): OfficeModelStoreSnapshot {
  if (typeof window === "undefined") return EMPTY_STATE
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return EMPTY_STATE
    const parsed = JSON.parse(raw) as Record<string, unknown>
    return {
      defaultSelection: sanitizeSelection(parsed.defaultSelection),
      taskSelection: sanitizeSelection(parsed.taskSelection),
      groupSelection: sanitizeSelection(parsed.groupSelection),
      configuredOverride: null,
    }
  } catch {
    return EMPTY_STATE
  }
}

function persistState(next: OfficeModelStoreSnapshot): void {
  if (typeof window === "undefined") return
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        defaultSelection: next.defaultSelection,
        taskSelection: next.taskSelection,
        groupSelection: next.groupSelection,
      })
    )
  } catch {
    // 忽略隐私模式或配额异常
  }
}

function emit(next: OfficeModelStoreSnapshot): void {
  state = next
  persistState(next)
  for (const listener of listeners) listener()
}

export function subscribeOfficeModelStore(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getOfficeModelSnapshot(): OfficeModelStoreSnapshot {
  return state
}

export function isSameOfficeModelSelection(
  a: OfficeModelSelection | null | undefined,
  b: OfficeModelSelection | null | undefined
): boolean {
  if (!a && !b) return true
  if (!a || !b) return false
  return (
    a.providerId === b.providerId &&
    (a.providerConfigId || "") === (b.providerConfigId || "") &&
    a.modelId === b.modelId &&
    (a.reasoningEffort || "") === (b.reasoningEffort || "")
  )
}

export function buildOfficeModelGroups(
  catalog: readonly OfficeModelCatalogProviderLike[]
): OfficeModelGroupSection[] {
  const sections: OfficeModelGroupSection[] = []
  const seenProviders = new Set<string>()

  for (const provider of catalog) {
    if (!provider || !provider.enabled) continue
    const providerId = (provider.provider || "").trim()
    if (!providerId) continue
    const providerConfigId = provider.providerConfigId?.trim() || undefined
    const providerKey = providerConfigId || providerId
    if (seenProviders.has(providerKey)) continue
    const providerLabel = (provider.label || provider.provider || "模型服务").trim()
    const defaultModel = (provider.defaultModel || "").trim()

    const rawModels: OfficeModelCatalogItemLike[] =
      Array.isArray(provider.models) && provider.models.length > 0
        ? provider.models
        : defaultModel
          ? [{ id: defaultModel, label: defaultModel }]
          : []

    const models: OfficeModelOptionEntry[] = []
    const seenModels = new Set<string>()
    for (const item of rawModels) {
      const modelId = (item?.id || "").trim()
      if (!modelId || seenModels.has(modelId)) continue
      seenModels.add(modelId)
      const reasoningEffort = item.reasoning?.defaultEffort?.trim() || undefined
      const selection: OfficeModelSelection = {
        providerId,
        ...(providerConfigId ? { providerConfigId } : {}),
        modelId,
        ...(reasoningEffort ? { reasoningEffort } : {}),
      }
      models.push({
        optionKey: `${providerKey}::${modelId}`,
        selection,
        modelId,
        label: (item.label || modelId).trim(),
        providerLabel,
        isDefaultForProvider: Boolean(defaultModel && modelId === defaultModel),
      })
    }

    if (models.length === 0) continue
    seenProviders.add(providerKey)
    sections.push({
      providerKey,
      providerId,
      ...(providerConfigId ? { providerConfigId } : {}),
      providerLabel,
      models,
    })
  }

  return sections
}

export function hasEnabledOfficeModels(
  catalog: readonly OfficeModelCatalogProviderLike[]
): boolean {
  return buildOfficeModelGroups(catalog).length > 0
}

function findMatchingOption(
  groups: readonly OfficeModelGroupSection[],
  selection: OfficeModelSelection | null
): OfficeModelOptionEntry | null {
  if (!selection) return null
  for (const group of groups) {
    const providerMatched = selection.providerConfigId
      ? group.providerConfigId === selection.providerConfigId
      : !group.providerConfigId && group.providerId === selection.providerId
    if (!providerMatched) continue
    const found = group.models.find((m) => m.modelId === selection.modelId)
    if (found) return found
  }
  // 兜底：若目录变更导致 providerConfigId 不再一致，仅在 providerId 唯一命中且模型存在时匹配
  if (selection.providerConfigId) {
    const byType = groups.filter((g) => g.providerId === selection.providerId)
    if (byType.length === 1) {
      return byType[0].models.find((m) => m.modelId === selection.modelId) ?? null
    }
  }
  return null
}

function pickFirstDefaultOption(
  groups: readonly OfficeModelGroupSection[]
): OfficeModelOptionEntry | null {
  const firstGroup = groups[0]
  if (!firstGroup) return null
  return firstGroup.models.find((m) => m.isDefaultForProvider) ?? firstGroup.models[0] ?? null
}

export function setOfficeDefaultModelSelection(selection: OfficeModelSelection | null): void {
  const clean = sanitizeSelection(selection)
  emit({
    ...state,
    defaultSelection: clean,
    // 切换全局默认模型时清空临时任务偏移，保证首页与任务选择器同步联动
    taskSelection: null,
  })
}

export function setOfficeScopedModelSelection(
  scope: OfficeModelPickerScope,
  selection: OfficeModelSelection | null
): void {
  const clean = sanitizeSelection(selection)
  if (scope === "home") {
    emit({ ...state, defaultSelection: clean })
    return
  }
  if (scope === "task") {
    emit({ ...state, taskSelection: clean })
    return
  }
  emit({ ...state, groupSelection: clean })
}

export function setOfficeModelConfiguredOverride(configured: boolean | null): void {
  if (state.configuredOverride === configured) return
  emit({ ...state, configuredOverride: configured })
}

export function resetOfficeModelStoreForTest(): void {
  state = { ...EMPTY_STATE }
}

export function resolveOfficeModelDisplay(
  snap: OfficeModelStoreSnapshot,
  catalog: readonly OfficeModelCatalogProviderLike[],
  scope: OfficeModelPickerScope,
  catalogLoaded = true
): OfficeModelDisplayResult {
  if (snap.configuredOverride === false) {
    return {
      configured: false,
      isLoading: false,
      isGroupExpertDefault: false,
      optionKey: "",
      selection: null,
      label: "未配置模型服务",
      providerLabel: "",
    }
  }

  const groups = buildOfficeModelGroups(catalog)
  if (groups.length === 0) {
    return {
      configured: false,
      isLoading: !catalogLoaded,
      isGroupExpertDefault: false,
      optionKey: "",
      selection: null,
      label: catalogLoaded ? "未配置模型服务" : "加载模型…",
      providerLabel: "",
    }
  }

  if (scope === "group" && !snap.groupSelection) {
    return {
      configured: true,
      isLoading: false,
      isGroupExpertDefault: true,
      optionKey: "",
      selection: null,
      label: "默认 · 按专家设定",
      providerLabel: "",
    }
  }

  const primaryCandidate =
    scope === "task"
      ? (snap.taskSelection ?? snap.defaultSelection)
      : scope === "group"
        ? snap.groupSelection
        : snap.defaultSelection

  const resolved =
    findMatchingOption(groups, primaryCandidate) ??
    findMatchingOption(groups, snap.defaultSelection) ??
    pickFirstDefaultOption(groups)

  if (!resolved) {
    return {
      configured: false,
      isLoading: false,
      isGroupExpertDefault: false,
      optionKey: "",
      selection: null,
      label: "未配置模型服务",
      providerLabel: "",
    }
  }

  return {
    configured: true,
    isLoading: false,
    isGroupExpertDefault: false,
    optionKey: resolved.optionKey,
    selection: resolved.selection,
    label: resolved.label,
    providerLabel: resolved.providerLabel,
  }
}
