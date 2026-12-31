import * as React from "react"
import {
  getOfficialStylePack,
  OFFICIAL_UI_STYLE_PACKS,
  type UiStylePack,
  type UiStylePackAtmosphere,
  type UiStylePackElevationStyle,
  type UiStylePackFontPreset,
  type UiStylePackPaletteV2,
  type UiStylePackRadius,
} from "@/lib/ui-style-pack-schema"
import { uiStylePacksApi } from "@/lib/ui-style-packs-api"
import {
  normalizeCustomAccentHex,
  pickContrastForeground,
} from "@/lib/theme-color-utils"

const ACTIVE_PACK_STORAGE_KEY = "rcodexActiveStylePackV1"
const CUSTOM_PACKS_STORAGE_KEY = "rcodexCustomStylePacksV1"
const TRIAL_DURATION_SEC = 15

/** 所有由运行时注入并在切回 default 时完整清理的白名单 CSS 变量。 */
export const MANAGED_STYLE_VARS = [
  "--background",
  "--card",
  "--popover",
  "--muted",
  "--secondary",
  "--accent",
  "--accent-foreground",
  "--foreground",
  "--card-foreground",
  "--popover-foreground",
  "--muted-foreground",
  "--primary",
  "--primary-foreground",
  "--ring",
  "--brand-dot",
  "--trail-accent",
  "--trail-accent-foreground",
  "--border",
  "--sidebar",
  "--sidebar-rail",
  "--sidebar-foreground",
  "--sidebar-muted-foreground",
  "--sidebar-accent",
  "--sidebar-accent-foreground",
  "--sidebar-border",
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
  "--user-bubble",
  "--user-bubble-foreground",
  "--user-bubble-border",
  "--composer-surface",
  "--rc-elev-l2",
  "--rc-elev-l3",
  "--rc-elev-l4",
  "--rc-elev-well",
  "--rc-elev-input",
  "--rc-elev-input-focus",
  "--trail-ambient-glow",
  "--trail-ambient-opacity",
  "--trail-stage-glow",
  "--trail-stage-bg-image",
  "--trail-sidebar-glow",
  "--info",
  "--info-soft",
  "--info-foreground",
  "--info-border",
  "--success",
  "--success-soft",
  "--success-foreground",
  "--success-border",
  "--warning",
  "--warning-soft",
  "--warning-foreground",
  "--warning-border",
  "--destructive",
  "--destructive-soft",
  "--destructive-foreground",
  "--destructive-border",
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
  "system-cn": "var(--rc-font-sans)",
  "editorial-serif":
    '"Source Han Serif SC", "Noto Serif SC", "Songti SC", var(--rc-font-cn-ui, "Microsoft YaHei UI"), Georgia, Cambria, serif',
  "mono-tech":
    '"JetBrains Mono", "SFMono-Regular", Menlo, Consolas, var(--rc-font-cn-ui, "Microsoft YaHei UI"), monospace',
}

export interface StylePackTrialState {
  pack: UiStylePack
  previousPackId: string
  secondsLeft: number
}

interface UiStylePackStoreState {
  activePackId: string
  customPacks: UiStylePack[]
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

function readStoredCustomPacks(): UiStylePack[] {
  try {
    if (typeof window === "undefined") return []
    const raw = window.localStorage.getItem(CUSTOM_PACKS_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as UiStylePack[]) : []
  } catch {
    return []
  }
}

function writeStorage(activePackId: string, customPacks: UiStylePack[]) {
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
): UiStylePack {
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

function autoFgForHex(hex: string | undefined, fallback: string): string {
  const norm = hex ? normalizeCustomAccentHex(hex) : null
  if (!norm) return fallback
  const r = Number.parseInt(norm.slice(1, 3), 16)
  const g = Number.parseInt(norm.slice(3, 5), 16)
  const b = Number.parseInt(norm.slice(5, 7), 16)
  return pickContrastForeground(r, g, b)
}

function buildElevationTokens(
  style: UiStylePackElevationStyle,
  isDark: boolean,
  p: UiStylePackPaletteV2,
  accent: string
) {
  const focus = isDark
    ? `0 0 0 1px color-mix(in srgb, ${accent} 68%, transparent), 0 0 0 3.5px color-mix(in srgb, ${accent} 22%, transparent)`
    : `0 0 0 1px color-mix(in srgb, ${accent} 60%, transparent), 0 0 0 3.5px color-mix(in srgb, ${accent} 18%, transparent)`

  if (style === "crisp") {
    return {
      l2: `inset 0 0 0 1px ${p.border}`,
      l3: `inset 0 0 0 1px ${p.border}, 0 2px 8px rgba(0,0,0,${isDark ? 0.28 : 0.05})`,
      l4: `inset 0 0 0 1px ${p.border}, 0 8px 20px rgba(0,0,0,${isDark ? 0.42 : 0.08})`,
      well: `inset 0 0 0 1px ${p.border}`,
      input: `inset 0 0 0 1px ${p.border}`,
      focus,
    }
  }
  if (style === "soft") {
    return isDark
      ? {
          l2: `0 4px 16px rgba(0,0,0,0.34), inset 0 1px 0 rgba(255,255,255,0.08)`,
          l3: `0 10px 28px -6px rgba(0,0,0,0.44), inset 0 1px 0 rgba(255,255,255,0.10)`,
          l4: `0 18px 42px -6px rgba(0,0,0,0.55), inset 0 1px 0 rgba(255,255,255,0.12)`,
          well: `inset 0 2px 4px rgba(0,0,0,0.35)`,
          input: `inset 0 0 0 1px color-mix(in srgb, ${p.border} 70%, transparent)`,
          focus,
        }
      : {
          l2: `0 4px 18px -4px rgba(15,23,42,0.08), 0 1px 2px rgba(15,23,42,0.04)`,
          l3: `0 6px 20px -4px rgba(15,23,42,0.09), inset 0 1px 0 #ffffff`,
          l4: `0 16px 36px -6px rgba(15,23,42,0.12), inset 0 1px 0 #ffffff`,
          well: `inset 0 1px 3px rgba(15,23,42,0.07)`,
          input: `0 2px 6px rgba(15,23,42,0.05)`,
          focus,
        }
  }
  // 默认 tactile：Trail UI 标志性 1px 顶缘内高光 + 复合柔影
  return isDark
    ? {
        l2: `0 1px 2px rgba(0,0,0,0.32), inset 0 0 0 1px color-mix(in srgb, ${p.foreground} 8%, transparent), inset 0 1px 0 rgba(255,255,255,0.09)`,
        l3: `0 8px 22px -8px rgba(0,0,0,0.48), inset 0 0 0 1px color-mix(in srgb, ${p.foreground} 10%, transparent), inset 0 1px 0 rgba(255,255,255,0.13)`,
        l4: `0 14px 36px -8px rgba(0,0,0,0.58), inset 0 0 0 1px color-mix(in srgb, ${p.foreground} 11%, transparent), inset 0 1px 0 rgba(255,255,255,0.15)`,
        well: `inset 0 1px 2px rgba(0,0,0,0.45)`,
        input: `inset 0 0 0 1px ${p.border}`,
        focus,
      }
    : {
        l2: `0 0 0 1px color-mix(in srgb, ${p.border} 85%, transparent), 0 2px 6px rgba(15,23,42,0.05), 0 8px 18px -6px rgba(15,23,42,0.06), inset 0 1px 0 #ffffff`,
        l3: `0 0 0 1px color-mix(in srgb, ${p.border} 95%, transparent), 0 2px 5px rgba(15,23,42,0.06), inset 0 1px 0 #ffffff`,
        l4: `0 0 0 1px color-mix(in srgb, ${p.border} 90%, transparent), 0 12px 28px -6px rgba(15,23,42,0.10), inset 0 1px 0 #ffffff`,
        well: `inset 0 1px 2px rgba(15,23,42,0.08)`,
        input: `0 0 0 1px ${p.border}, 0 1px 2px rgba(15,23,42,0.04)`,
        focus,
      }
}

function setSemanticTokenGroup(
  root: HTMLElement,
  token: "info" | "success" | "warning" | "destructive",
  hex: string | undefined,
  isDark: boolean,
  foregroundFallback: string
) {
  const keys = [
    `--${token}`,
    `--${token}-soft`,
    `--${token}-foreground`,
    `--${token}-border`,
  ] as const
  if (!hex) {
    for (const k of keys) root.style.removeProperty(k)
    return
  }
  const softPct = isDark ? 18 : 11
  const borderPct = isDark ? 32 : 24
  root.style.setProperty(`--${token}`, hex)
  root.style.setProperty(`--${token}-soft`, `color-mix(in srgb, ${hex} ${softPct}%, transparent)`)
  root.style.setProperty(
    `--${token}-foreground`,
    isDark
      ? `color-mix(in srgb, ${hex} 88%, #ffffff 12%)`
      : `color-mix(in srgb, ${hex} 86%, ${foregroundFallback} 14%)`
  )
  root.style.setProperty(
    `--${token}-border`,
    `color-mix(in srgb, ${hex} ${borderPct}%, transparent)`
  )
}

/** 通过白名单 style.setProperty 同步注入 v1/v2 标准 Token、海拔光影与 --office-* 别名（零 <style> 注入、零毛玻璃）。 */
export function applyUiStylePackToDom(
  pack: UiStylePack,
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
    delete root.dataset.uiStyleElevation
    delete root.dataset.uiStyleContour
    return
  }

  const isDark = resolvedTheme === "dark"
  const rawPalette = isDark ? pack.tokens.dark : pack.tokens.light
  const p: UiStylePackPaletteV2 = rawPalette
  const atmosphere: UiStylePackAtmosphere =
    pack.schemaVersion === 2 && pack.atmosphere ? pack.atmosphere : {}
  const elevationStyle: UiStylePackElevationStyle = atmosphere.elevationStyle ?? "tactile"
  const contourPattern = atmosphere.contourPattern ?? "subtle"

  root.dataset.uiStylePack = pack.id
  root.dataset.uiStyleDensity = pack.density
  root.dataset.uiStyleElevation = elevationStyle
  root.dataset.uiStyleContour = contourPattern

  const accent = p.accent ?? p.primary
  const accentFg = p.accentForeground ?? autoFgForHex(accent, p.primaryForeground)
  const sidebarFg =
    p.sidebarForeground ??
    (p.sidebar ? autoFgForHex(p.sidebar, p.foreground) : p.foreground)
  const sidebarMutedFg = `color-mix(in srgb, ${sidebarFg} 66%, transparent)`
  const sidebarSurface = p.sidebar ?? `color-mix(in srgb, ${p.background} 62%, ${p.surface} 38%)`
  const rail = p.rail ?? `color-mix(in srgb, ${sidebarSurface} 55%, ${p.surface} 45%)`
  const l3 = p.surfaceElevated
    ? p.surfaceElevated
    : isDark
      ? `color-mix(in srgb, ${p.surface} 86%, #FFFFFF 14%)`
      : p.surface
  const l3Bg = isDark
    ? "none"
    : `linear-gradient(180deg, ${p.surface} 0%, color-mix(in srgb, ${p.surface} 94%, ${p.background} 6%) 100%)`
  const l4Light = p.surfaceElevated ?? p.surface
  const well = isDark
    ? `color-mix(in srgb, ${p.background} 82%, #000000 18%)`
    : `color-mix(in srgb, ${p.surfaceMuted} 82%, ${p.border} 18%)`
  const inputBg = isDark ? well : p.surface

  const userBubble = p.userBubble ?? `color-mix(in srgb, ${p.surfaceMuted} 86%, ${p.primary} 14%)`
  const userBubbleFg =
    p.userBubbleForeground ??
    (p.userBubble ? autoFgForHex(p.userBubble, p.foreground) : p.foreground)
  const userBubbleBorder = `color-mix(in srgb, ${userBubbleFg} ${isDark ? 14 : 9}%, transparent)`
  const composerSurface = p.composerSurface ?? l3

  const elev = buildElevationTokens(elevationStyle, isDark, p, accent)

  const glowColor = atmosphere.ambientGlow ?? accent
  const glowOpacity = Math.max(
    0,
    Math.min(0.18, atmosphere.ambientGlowOpacity ?? (isDark ? 0.12 : 0.08))
  )
  const glowPct = Math.round(glowOpacity * 100)
  const stageGlow = `radial-gradient(ellipse 68% 240px at 50% -40px, color-mix(in srgb, ${glowColor} ${glowPct}%, transparent), transparent 72%)`
  const stageBgImage = atmosphere.stageGradientTo
    ? `${stageGlow}, linear-gradient(180deg, ${p.background} 0%, ${atmosphere.stageGradientTo} 100%)`
    : stageGlow
  const sidebarGlow = `linear-gradient(180deg, color-mix(in srgb, ${accent} ${Math.max(4, Math.round(glowPct * 0.85))}%, transparent) 0%, transparent 120px)`

  // L0–L4 & S-Well 光学海拔层级
  root.style.setProperty("--background", p.background)
  root.style.setProperty("--card", p.surface)
  root.style.setProperty(
    "--popover",
    isDark
      ? p.surfaceElevated
        ? `color-mix(in srgb, ${p.surfaceElevated} 94%, #FFFFFF 6%)`
        : `color-mix(in srgb, ${p.surface} 78%, #FFFFFF 22%)`
      : l4Light
  )
  root.style.setProperty("--muted", p.surfaceMuted)
  root.style.setProperty("--secondary", p.surfaceMuted)
  root.style.setProperty("--accent", `color-mix(in srgb, ${p.surfaceMuted} 82%, ${p.primary} 18%)`)
  root.style.setProperty("--accent-foreground", p.foreground)
  root.style.setProperty("--surface-l0", p.background)
  root.style.setProperty(
    "--surface-l1",
    `color-mix(in srgb, ${p.sidebar ?? p.background} ${p.sidebar ? 100 : 62}%, ${p.surface} ${p.sidebar ? 0 : 38}%)`
  )
  root.style.setProperty("--surface-l1-rail", rail)
  root.style.setProperty("--surface-l2", p.surface)
  root.style.setProperty("--surface-l3", l3)
  root.style.setProperty("--surface-l3-bg", l3Bg)
  root.style.setProperty(
    "--surface-l4",
    isDark
      ? `color-mix(in srgb, ${p.surfaceElevated ?? p.surface} ${p.surfaceElevated ? 94 : 78}%, #FFFFFF ${p.surfaceElevated ? 6 : 22}%)`
      : l4Light
  )
  root.style.setProperty("--surface-well", well)
  root.style.setProperty("--input-bg", inputBg)

  // 文字与主/副强调色分工
  root.style.setProperty("--foreground", p.foreground)
  root.style.setProperty("--card-foreground", p.foreground)
  root.style.setProperty("--popover-foreground", p.foreground)
  root.style.setProperty("--muted-foreground", p.foregroundMuted)
  root.style.setProperty("--primary", p.primary)
  root.style.setProperty("--primary-foreground", p.primaryForeground)
  root.style.setProperty("--ring", p.primary)
  root.style.setProperty("--brand-dot", accent)
  root.style.setProperty("--trail-accent", accent)
  root.style.setProperty("--trail-accent-foreground", accentFg)
  root.style.setProperty("--border", p.border)

  // 独立侧栏与二级目录
  root.style.setProperty("--sidebar", sidebarSurface)
  root.style.setProperty("--sidebar-rail", rail)
  root.style.setProperty("--sidebar-foreground", sidebarFg)
  root.style.setProperty("--sidebar-muted-foreground", sidebarMutedFg)
  root.style.setProperty("--sidebar-accent", `color-mix(in srgb, ${sidebarSurface} 86%, ${sidebarFg} 14%)`)
  root.style.setProperty("--sidebar-accent-foreground", sidebarFg)
  root.style.setProperty("--sidebar-border", `color-mix(in srgb, ${sidebarFg} 9%, transparent)`)
  root.style.setProperty("--sidebar-primary", accent)
  root.style.setProperty("--sidebar-primary-foreground", accentFg)
  root.style.setProperty("--sidebar-ring", accent)

  // 对话气泡、输入舱、海拔阴影与氛围光晕
  root.style.setProperty("--user-bubble", userBubble)
  root.style.setProperty("--user-bubble-foreground", userBubbleFg)
  root.style.setProperty("--user-bubble-border", userBubbleBorder)
  root.style.setProperty("--composer-surface", composerSurface)
  root.style.setProperty("--rc-elev-l2", elev.l2)
  root.style.setProperty("--rc-elev-l3", elev.l3)
  root.style.setProperty("--rc-elev-l4", elev.l4)
  root.style.setProperty("--rc-elev-well", elev.well)
  root.style.setProperty("--rc-elev-input", elev.input)
  root.style.setProperty("--rc-elev-input-focus", elev.focus)
  root.style.setProperty("--trail-ambient-glow", glowColor)
  root.style.setProperty("--trail-ambient-opacity", String(glowOpacity))
  root.style.setProperty("--trail-stage-glow", stageGlow)
  root.style.setProperty("--trail-stage-bg-image", stageBgImage)
  root.style.setProperty("--trail-sidebar-glow", sidebarGlow)

  root.style.setProperty("--radius", RADIUS_VAR_MAP[pack.radius])
  root.style.setProperty("--font-sans", FONT_STACK_MAP[pack.fontPreset])

  // v2 语义微调色（缺省时清除旧覆写，回退 CSS 默认）
  setSemanticTokenGroup(root, "info", p.info, isDark, p.foreground)
  setSemanticTokenGroup(root, "success", p.success, isDark, p.foreground)
  setSemanticTokenGroup(root, "warning", p.warning, isDark, p.foreground)
  setSemanticTokenGroup(root, "destructive", p.danger, isDark, p.foreground)

  // 同步桥接 --office-* 别名：对齐分栏底色、副强调色与三档光学海拔
  root.style.setProperty("--office-bg", p.background)
  root.style.setProperty(
    "--office-bg-radial",
    isDark ? `color-mix(in srgb, ${p.background} 65%, ${p.surface} 35%)` : p.surface
  )
  root.style.setProperty("--office-stage-well", well)
  root.style.setProperty("--office-sidebar", sidebarSurface)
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
  root.style.setProperty("--office-seg-active", l3)
  root.style.setProperty("--office-shadow-card", elev.l2)
  root.style.setProperty("--office-shadow-lift", elev.l4)
  root.style.setProperty("--office-vermilion", accent)
  root.style.setProperty("--office-vermilion-text", accent)
  root.style.setProperty("--office-vermilion-solid", accent)
  root.style.setProperty("--office-vermilion-on-solid", accentFg)
  root.style.setProperty(
    "--office-vermilion-soft",
    `color-mix(in srgb, ${accent} ${isDark ? 18 : 12}%, transparent)`
  )
  root.style.setProperty(
    "--office-vermilion-tint",
    `color-mix(in srgb, ${accent} ${isDark ? 9 : 6}%, transparent)`
  )
  root.style.setProperty(
    "--office-vermilion-border",
    `color-mix(in srgb, ${accent} ${isDark ? 32 : 26}%, transparent)`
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
  pack: UiStylePack,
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
