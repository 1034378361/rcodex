import * as React from "react"
import {
  getOfficialStylePack,
  OFFICIAL_UI_STYLE_PACKS,
  type UiStylePackFontPreset,
  type UiStylePackRadius,
  type UiStylePackV1,
} from "@/lib/ui-style-pack-schema"
import { uiStylePacksApi } from "@/lib/ui-style-packs-api"

const ACTIVE_PACK_STORAGE_KEY = "rcodexActiveStylePackV1"
const CUSTOM_PACKS_STORAGE_KEY = "rcodexCustomStylePacksV1"
const TRIAL_DURATION_SEC = 15

const MANAGED_STYLE_VARS = [
  "--background",
  "--card",
  "--popover",
  "--muted",
  "--secondary",
  "--foreground",
  "--card-foreground",
  "--popover-foreground",
  "--muted-foreground",
  "--primary",
  "--primary-foreground",
  "--ring",
  "--brand-dot",
  "--border",
  "--sidebar",
  "--sidebar-foreground",
  "--sidebar-primary",
  "--sidebar-primary-foreground",
  "--sidebar-ring",
  "--radius",
  "--font-sans",
  "--surface-l0",
  "--surface-l1",
  "--surface-l1-rail",
  "--surface-l2",
  "--surface-l3",
  "--surface-l3-bg",
  "--surface-l4",
  "--surface-well",
  "--input-bg",
  "--office-bg",
  "--office-bg-radial",
  "--office-stage-well",
  "--office-sidebar",
  "--office-card",
  "--office-card-warm",
  "--office-muted",
  "--office-secondary",
  "--office-hover",
  "--office-fg",
  "--office-fg-secondary",
  "--office-fg-muted",
  "--office-primary",
  "--office-primary-fg",
  "--office-hairline",
  "--office-hairline-strong",
  "--office-seg-active",
  "--office-shadow-card",
  "--office-shadow-lift",
  "--office-vermilion",
  "--office-vermilion-text",
  "--office-vermilion-solid",
  "--office-vermilion-on-solid",
  "--office-vermilion-soft",
  "--office-vermilion-tint",
  "--office-vermilion-border",
] as const

const RADIUS_VAR_MAP: Record<UiStylePackRadius, string> = {
  sharp: "0.375rem",
  default: "0.625rem",
  soft: "0.875rem",
  pill: "1rem",
}

const FONT_STACK_MAP: Record<UiStylePackFontPreset, string> = {
  "system-cn":
    'Inter, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", system-ui, -apple-system, sans-serif',
  "editorial-serif":
    '"Source Han Serif SC", "Noto Serif SC", "Songti SC", Georgia, Cambria, serif',
  "mono-tech":
    '"JetBrains Mono", "SFMono-Regular", Menlo, Consolas, "PingFang SC", monospace',
}

export interface StylePackTrialState {
  pack: UiStylePackV1
  previousPackId: string
  secondsLeft: number
}

interface UiStylePackStoreState {
  activePackId: string
  customPacks: UiStylePackV1[]
  loaded: boolean
  trial: StylePackTrialState | null
}

function readStoredActiveId(): string {
  try {
    if (typeof window === "undefined") return "default"
    return window.localStorage.getItem(ACTIVE_PACK_STORAGE_KEY) || "default"
  } catch {
    return "default"
  }
}

function readStoredCustomPacks(): UiStylePackV1[] {
  try {
    if (typeof window === "undefined") return []
    const raw = window.localStorage.getItem(CUSTOM_PACKS_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as UiStylePackV1[]) : []
  } catch {
    return []
  }
}

function writeStorage(activePackId: string, customPacks: UiStylePackV1[]) {
  try {
    if (typeof window === "undefined") return
    window.localStorage.setItem(ACTIVE_PACK_STORAGE_KEY, activePackId)
    window.localStorage.setItem(CUSTOM_PACKS_STORAGE_KEY, JSON.stringify(customPacks))
  } catch {
    // 忽略本地存储异常
  }
}

let storeState: UiStylePackStoreState = {
  activePackId: readStoredActiveId(),
  customPacks: readStoredCustomPacks(),
  loaded: false,
  trial: null,
}

let trialTimer: number | null = null
const listeners = new Set<() => void>()

function emitChange() {
  for (const fn of listeners) fn()
}

function stopTrialTimer() {
  if (trialTimer !== null && typeof window !== "undefined") {
    window.clearInterval(trialTimer)
    trialTimer = null
  }
}

export function resolveActiveStylePack(
  activePackId = storeState.activePackId,
  customPacks = storeState.customPacks
): UiStylePackV1 {
  if (activePackId === "default" || activePackId === "warm-paper") {
    return OFFICIAL_UI_STYLE_PACKS[0]!
  }
  return (
    getOfficialStylePack(activePackId) ??
    customPacks.find((p) => p.id === activePackId) ??
    OFFICIAL_UI_STYLE_PACKS[0]!
  )
}

const PRESERVED_CUSTOM_ACCENT_VARS = new Set<string>([
  "--primary",
  "--primary-foreground",
  "--ring",
  "--brand-dot",
  "--sidebar-primary",
  "--sidebar-primary-foreground",
  "--sidebar-ring",
])

/** 通过白名单 style.setProperty 同步注入标准 Token 与 --office-* 别名（零 <style> 注入、零毛玻璃）。 */
export function applyUiStylePackToDom(
  pack: UiStylePackV1,
  resolvedTheme: "light" | "dark"
): void {
  if (typeof document === "undefined") return
  const root = document.documentElement

  if (pack.id === "default") {
    const preserveCustomAccent = root.dataset.accent === "custom"
    for (const key of MANAGED_STYLE_VARS) {
      if (preserveCustomAccent && PRESERVED_CUSTOM_ACCENT_VARS.has(key)) continue
      root.style.removeProperty(key)
    }
    delete root.dataset.uiStylePack
    delete root.dataset.uiStyleDensity
    return
  }

  const p = resolvedTheme === "dark" ? pack.tokens.dark : pack.tokens.light
  root.dataset.uiStylePack = pack.id
  root.dataset.uiStyleDensity = pack.density

  root.style.setProperty("--background", p.background)
  root.style.setProperty("--card", p.surface)
  root.style.setProperty("--popover", p.surface)
  root.style.setProperty("--muted", p.surfaceMuted)
  root.style.setProperty("--secondary", p.surfaceMuted)
  const isDark = resolvedTheme === "dark"
  root.style.setProperty("--surface-l0", p.background)
  root.style.setProperty(
    "--surface-l1",
    `color-mix(in srgb, ${p.background} 60%, ${p.surface} 40%)`
  )
  root.style.setProperty(
    "--surface-l1-rail",
    `color-mix(in srgb, ${p.background} 45%, ${p.surface} 55%)`
  )
  root.style.setProperty("--surface-l2", p.surface)
  root.style.setProperty(
    "--surface-l3",
    isDark ? `color-mix(in srgb, ${p.surface} 88%, #ffffff 12%)` : p.surface
  )
  root.style.setProperty("--surface-l3-bg", "none")
  root.style.setProperty(
    "--surface-l4",
    isDark ? `color-mix(in srgb, ${p.surface} 82%, #ffffff 18%)` : p.surface
  )
  root.style.setProperty(
    "--surface-well",
    isDark ? `color-mix(in srgb, ${p.background} 82%, #000000 18%)` : p.surfaceMuted
  )
  root.style.setProperty(
    "--input-bg",
    resolvedTheme === "dark" ? p.background : p.surface
  )
  root.style.setProperty("--foreground", p.foreground)
  root.style.setProperty("--card-foreground", p.foreground)
  root.style.setProperty("--popover-foreground", p.foreground)
  root.style.setProperty("--muted-foreground", p.foregroundMuted)
  root.style.setProperty("--primary", p.primary)
  root.style.setProperty("--primary-foreground", p.primaryForeground)
  root.style.setProperty("--ring", p.primary)
  root.style.setProperty("--brand-dot", p.primary)
  root.style.setProperty("--border", p.border)
  root.style.setProperty("--sidebar", p.surface)
  root.style.setProperty("--sidebar-foreground", p.foreground)
  root.style.setProperty("--sidebar-primary", p.primary)
  root.style.setProperty("--sidebar-primary-foreground", p.primaryForeground)
  root.style.setProperty("--sidebar-ring", p.primary)
  root.style.setProperty("--radius", RADIUS_VAR_MAP[pack.radius])
  root.style.setProperty("--font-sans", FONT_STACK_MAP[pack.fontPreset])

  // 同步桥接 --office-* 别名：保持左栏与激活卡片表面分层，并联动风格主色与阴影（零暖纸残留）
  root.style.setProperty("--office-bg", p.background)
  root.style.setProperty(
    "--office-bg-radial",
    isDark ? `color-mix(in srgb, ${p.background} 65%, ${p.surface} 35%)` : p.surface
  )
  root.style.setProperty("--office-stage-well", isDark ? p.background : p.surfaceMuted)
  root.style.setProperty(
    "--office-sidebar",
    isDark ? `color-mix(in srgb, ${p.background} 55%, ${p.surface} 45%)` : p.background
  )
  root.style.setProperty("--office-card", p.surface)
  root.style.setProperty(
    "--office-card-warm",
    `color-mix(in srgb, ${p.surface} 85%, ${p.surfaceMuted} 15%)`
  )
  root.style.setProperty("--office-muted", p.surfaceMuted)
  root.style.setProperty("--office-secondary", p.surfaceMuted)
  root.style.setProperty(
    "--office-hover",
    `color-mix(in srgb, ${p.surfaceMuted} 75%, ${p.border} 25%)`
  )
  root.style.setProperty("--office-fg", p.foreground)
  root.style.setProperty(
    "--office-fg-secondary",
    `color-mix(in srgb, ${p.foreground} 78%, ${p.foregroundMuted} 22%)`
  )
  root.style.setProperty("--office-fg-muted", p.foregroundMuted)
  root.style.setProperty("--office-primary", p.primary)
  root.style.setProperty("--office-primary-fg", p.primaryForeground)
  root.style.setProperty("--office-hairline", p.border)
  root.style.setProperty("--office-hairline-strong", p.border)
  root.style.setProperty(
    "--office-seg-active",
    isDark ? p.border : p.surface
  )
  root.style.setProperty("--office-shadow-card", `0 0 0 1px ${p.border}`)
  root.style.setProperty(
    "--office-shadow-lift",
    isDark
      ? `0 16px 36px rgba(0, 0, 0, 0.48), 0 0 0 1px ${p.border}`
      : `0 12px 28px rgba(15, 23, 42, 0.08), 0 0 0 1px ${p.border}`
  )
  root.style.setProperty("--office-vermilion", p.primary)
  root.style.setProperty("--office-vermilion-text", p.primary)
  root.style.setProperty("--office-vermilion-solid", p.primary)
  root.style.setProperty("--office-vermilion-on-solid", p.primaryForeground)
  root.style.setProperty(
    "--office-vermilion-soft",
    `color-mix(in srgb, ${p.primary} ${isDark ? 18 : 12}%, transparent)`
  )
  root.style.setProperty(
    "--office-vermilion-tint",
    `color-mix(in srgb, ${p.primary} ${isDark ? 9 : 6}%, transparent)`
  )
  root.style.setProperty(
    "--office-vermilion-border",
    `color-mix(in srgb, ${p.primary} ${isDark ? 32 : 26}%, transparent)`
  )
}

export function applyCurrentStylePackToDom(resolvedTheme: "light" | "dark"): void {
  const pack = storeState.trial?.pack ?? resolveActiveStylePack()
  applyUiStylePackToDom(pack, resolvedTheme)
}

export async function refreshUiStylePacksFromServer(): Promise<void> {
  try {
    const resp = await uiStylePacksApi.list()
    if (!resp.ok) return
    const nextActive = resp.activePackId || "default"
    const nextCustom = Array.isArray(resp.customPacks) ? resp.customPacks : []
    storeState = {
      ...storeState,
      activePackId: nextActive,
      customPacks: nextCustom,
      loaded: true,
    }
    writeStorage(nextActive, nextCustom)
    emitChange()
  } catch {
    // 离线或旧版网关静默保留本地缓存
  }
}

export async function selectUiStylePack(
  packId: string,
  options?: { onRemoteError?: () => void }
): Promise<void> {
  stopTrialTimer()
  storeState = { ...storeState, activePackId: packId, trial: null }
  writeStorage(packId, storeState.customPacks)
  emitChange()
  try {
    await uiStylePacksApi.setActivePack(packId)
  } catch {
    options?.onRemoteError?.()
  }
}

export async function restoreDefaultStylePack(): Promise<void> {
  await selectUiStylePack("default")
}

export function startCustomStylePackTrial(
  pack: UiStylePackV1,
  onAutoRevert?: () => void
): void {
  stopTrialTimer()
  const previousPackId = storeState.activePackId
  const exists = storeState.customPacks.some((p) => p.id === pack.id)
  const nextCustom = exists
    ? storeState.customPacks.map((p) => (p.id === pack.id ? pack : p))
    : [pack, ...storeState.customPacks]

  storeState = {
    ...storeState,
    customPacks: nextCustom,
    trial: {
      pack,
      previousPackId,
      secondsLeft: TRIAL_DURATION_SEC,
    },
  }
  writeStorage(storeState.activePackId, nextCustom)
  emitChange()

  if (typeof window !== "undefined") {
    trialTimer = window.setInterval(() => {
      if (!storeState.trial) {
        stopTrialTimer()
        return
      }
      if (storeState.trial.secondsLeft <= 1) {
        stopTrialTimer()
        const revertTo = storeState.trial.previousPackId
        storeState = {
          ...storeState,
          activePackId: revertTo,
          trial: null,
        }
        writeStorage(revertTo, storeState.customPacks)
        emitChange()
        onAutoRevert?.()
        return
      }
      storeState = {
        ...storeState,
        trial: {
          ...storeState.trial,
          secondsLeft: storeState.trial.secondsLeft - 1,
        },
      }
      emitChange()
    }, 1000)
  }
}

export async function confirmCustomStylePackTrial(
  options?: { onRemoteError?: () => void }
): Promise<void> {
  const trial = storeState.trial
  if (!trial) return
  stopTrialTimer()
  const nextId = trial.pack.id
  storeState = {
    ...storeState,
    activePackId: nextId,
    trial: null,
  }
  writeStorage(nextId, storeState.customPacks)
  emitChange()
  try {
    await uiStylePacksApi.setActivePack(nextId)
  } catch {
    options?.onRemoteError?.()
  }
}

export function cancelCustomStylePackTrial(): void {
  const trial = storeState.trial
  if (!trial) return
  stopTrialTimer()
  const revertTo = trial.previousPackId
  storeState = {
    ...storeState,
    activePackId: revertTo,
    trial: null,
  }
  writeStorage(revertTo, storeState.customPacks)
  emitChange()
}

export async function deleteCustomStylePack(packId: string): Promise<void> {
  const wasActive = storeState.activePackId === packId || storeState.trial?.pack.id === packId
  if (storeState.trial?.pack.id === packId) {
    stopTrialTimer()
  }
  const nextCustom = storeState.customPacks.filter((p) => p.id !== packId)
  const nextActive = wasActive ? "default" : storeState.activePackId
  storeState = {
    ...storeState,
    activePackId: nextActive,
    customPacks: nextCustom,
    trial: storeState.trial?.pack.id === packId ? null : storeState.trial,
  }
  writeStorage(nextActive, nextCustom)
  emitChange()
  try {
    await uiStylePacksApi.deletePack(packId)
  } catch {
    // 忽略远端删除失败
  }
}

export function useUiStylePacks() {
  const state = React.useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => storeState,
    () => storeState
  )
  const activePack = React.useMemo(
    () => state.trial?.pack ?? resolveActiveStylePack(state.activePackId, state.customPacks),
    [state.activePackId, state.customPacks, state.trial]
  )
  return {
    ...state,
    activePack,
    isDefault: activePack.id === "default",
  }
}
