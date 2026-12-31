/**
 * 声明式 UI 风格插件（ui-style-pack v1/v2）纯函数校验、WCAG AA 对比度守卫与 5 套官方精品预设。
 * 零 React / DOM / 路径别名依赖，可供 Node 单测直接导入。
 */
import {
  getRelativeLuminance,
  normalizeCustomAccentHex,
  pickContrastForeground,
} from "./theme-color-utils.ts"

export const UI_STYLE_PACK_MAX_BYTES = 16 * 1024
export const UI_STYLE_PACK_ID_RE = /^[a-z0-9][a-z0-9._-]{1,47}$/

export const OFFICIAL_UI_STYLE_PACK_IDS = [
  "default",
  "geek-deep-space",
  "high-contrast",
  "kyoto-split",
  "amber-midnight",
] as const

export type OfficialUiStylePackId = (typeof OFFICIAL_UI_STYLE_PACK_IDS)[number]
export type UiStylePackDensity = "compact" | "default" | "comfortable"
export type UiStylePackRadius = "sharp" | "default" | "soft" | "pill"
export type UiStylePackFontPreset = "system-cn" | "editorial-serif" | "mono-tech"
export type UiStylePackElevationStyle = "tactile" | "crisp" | "soft"
export type UiStylePackContourPattern = "none" | "subtle"

export interface UiStylePackPalette {
  background: string
  surface: string
  surfaceMuted: string
  foreground: string
  foregroundMuted: string
  primary: string
  primaryForeground: string
  border: string
}

export interface UiStylePackPaletteV2 extends UiStylePackPalette {
  // 1. 副强调色（多色调碰撞核心）
  accent?: string
  accentForeground?: string
  // 2. 分栏撞色层次（允许深侧栏配浅舞台）
  sidebar?: string
  sidebarForeground?: string
  rail?: string
  surfaceElevated?: string
  // 3. 高频对话场景专属槽位
  userBubble?: string
  userBubbleForeground?: string
  composerSurface?: string
  // 4. 语义色和谐微调（运行时自动衍生 -soft / -foreground / -border）
  info?: string
  success?: string
  warning?: string
  danger?: string
}

export interface UiStylePackAtmosphere {
  elevationStyle?: UiStylePackElevationStyle
  ambientGlow?: string
  ambientGlowOpacity?: number
  stageGradientTo?: string
  contourPattern?: UiStylePackContourPattern
}

export interface UiStylePackV1 {
  schemaVersion: 1
  id: string
  name: string
  author?: string
  description?: string
  density: UiStylePackDensity
  radius: UiStylePackRadius
  fontPreset: UiStylePackFontPreset
  tokens: {
    light: UiStylePackPalette
    dark: UiStylePackPalette
  }
}

export interface UiStylePackV2 {
  schemaVersion: 2
  id: string
  name: string
  author?: string
  description?: string
  density: UiStylePackDensity
  radius: UiStylePackRadius
  fontPreset: UiStylePackFontPreset
  atmosphere?: UiStylePackAtmosphere
  tokens: {
    light: UiStylePackPaletteV2
    dark: UiStylePackPaletteV2
  }
}

export type UiStylePack = UiStylePackV1 | UiStylePackV2

export interface UiStylePackValidationResult {
  ok: boolean
  pack?: UiStylePack
  errorMessage?: string
  warnings: string[]
  severeContrast: boolean
  autoFixedPack?: UiStylePack
}

const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"])
const FORBIDDEN_TEXT_RE =
  /(?:url\s*\(|expression\s*\(|image-set\s*\(|<\s*script|javascript:|backdrop-filter|@import)/i

const ALLOWED_DENSITIES = new Set<UiStylePackDensity>(["compact", "default", "comfortable"])
const ALLOWED_RADII = new Set<UiStylePackRadius>(["sharp", "default", "soft", "pill"])
const ALLOWED_FONTS = new Set<UiStylePackFontPreset>([
  "system-cn",
  "editorial-serif",
  "mono-tech",
])
const ALLOWED_ELEVATIONS = new Set<UiStylePackElevationStyle>(["tactile", "crisp", "soft"])
const ALLOWED_CONTOURS = new Set<UiStylePackContourPattern>(["none", "subtle"])

const V2_OPTIONAL_COLOR_KEYS = [
  "accent",
  "accentForeground",
  "sidebar",
  "sidebarForeground",
  "rail",
  "surfaceElevated",
  "userBubble",
  "userBubbleForeground",
  "composerSurface",
  "info",
  "success",
  "warning",
  "danger",
] as const

type V2OptionalColorKey = (typeof V2_OPTIONAL_COLOR_KEYS)[number]

/** 5 套官方精品风格预设（ID 严格对齐后端 OFFICIAL_UI_STYLE_PACK_IDS，亮/暗全组 AA 达标）。 */
export const OFFICIAL_UI_STYLE_PACKS: ReadonlyArray<UiStylePack> = [
  {
    schemaVersion: 1,
    id: "default",
    name: "暖纸静谧",
    author: "rCodex",
    description: "暖白纸面与暖炭深色，克制耐看",
    density: "default",
    radius: "default",
    fontPreset: "system-cn",
    tokens: {
      light: {
        background: "#F7F6F2",
        surface: "#FFFFFF",
        surfaceMuted: "#EFEDE7",
        foreground: "#181715",
        foregroundMuted: "#6B6860",
        primary: "#1A1917",
        primaryForeground: "#FAF9F6",
        border: "#E4E1D9",
      },
      dark: {
        background: "#101113",
        surface: "#191B1F",
        surfaceMuted: "#22242A",
        foreground: "#F3F2EE",
        foregroundMuted: "#9A978E",
        primary: "#F3F2EE",
        primaryForeground: "#141413",
        border: "#2C2F38",
      },
    },
  },
  {
    schemaVersion: 2,
    id: "geek-deep-space",
    name: "极客深空",
    author: "rCodex",
    description: "冷静蓝灰阶梯，钴蓝主色撞霓虹青副色",
    density: "compact",
    radius: "sharp",
    fontPreset: "mono-tech",
    atmosphere: {
      elevationStyle: "crisp",
      ambientGlowOpacity: 0.1,
      contourPattern: "subtle",
    },
    tokens: {
      light: {
        background: "#F2F5FA",
        surface: "#FFFFFF",
        surfaceMuted: "#E5ECF5",
        foreground: "#0F172A",
        foregroundMuted: "#4D5D75",
        primary: "#2563EB",
        primaryForeground: "#FFFFFF",
        border: "#D6E0EE",
        accent: "#0F766E",
        accentForeground: "#FFFFFF",
        sidebar: "#E7EEF8",
        sidebarForeground: "#0F172A",
        rail: "#ECF2FA",
        userBubble: "#DBEAFE",
        userBubbleForeground: "#1E3A8A",
        composerSurface: "#FFFFFF",
        info: "#2563EB",
        success: "#0D9488",
        warning: "#D97706",
        danger: "#DC2626",
      },
      dark: {
        background: "#0B0F17",
        surface: "#141C2B",
        surfaceMuted: "#1C273B",
        foreground: "#EDF2FA",
        foregroundMuted: "#93A4BD",
        primary: "#60A5FA",
        primaryForeground: "#081224",
        border: "#26354F",
        accent: "#2DD4BF",
        accentForeground: "#05201D",
        sidebar: "#0E1420",
        sidebarForeground: "#E8EFFA",
        rail: "#111826",
        userBubble: "#182D4C",
        userBubbleForeground: "#DBEAFE",
        composerSurface: "#192336",
        info: "#60A5FA",
        success: "#2DD4BF",
        warning: "#FBBF24",
        danger: "#F87171",
      },
    },
  },
  {
    schemaVersion: 2,
    id: "high-contrast",
    name: "护眼柔绿",
    author: "rCodex",
    description: "林雾苔藓底阶，松绿主色撞暖琥珀副色",
    density: "comfortable",
    radius: "soft",
    fontPreset: "system-cn",
    atmosphere: {
      elevationStyle: "soft",
      ambientGlowOpacity: 0.09,
      contourPattern: "subtle",
    },
    tokens: {
      light: {
        background: "#F1F5F0",
        surface: "#FCFDFB",
        surfaceMuted: "#E4ECE3",
        foreground: "#16241B",
        foregroundMuted: "#475E4E",
        primary: "#1F6E4A",
        primaryForeground: "#FFFFFF",
        border: "#D2E0D1",
        accent: "#9A5B00",
        accentForeground: "#FFFFFF",
        sidebar: "#E7EFE6",
        sidebarForeground: "#16241B",
        rail: "#ECF2EB",
        userBubble: "#DEF2E6",
        userBubbleForeground: "#11442D",
        composerSurface: "#FCFDFB",
        info: "#2563EB",
        success: "#1F6E4A",
        warning: "#B45309",
        danger: "#BE123C",
      },
      dark: {
        background: "#0E1411",
        surface: "#17221C",
        surfaceMuted: "#1F2E26",
        foreground: "#EDF4EE",
        foregroundMuted: "#97B09E",
        primary: "#5ED19B",
        primaryForeground: "#0A1B12",
        border: "#2B3F34",
        accent: "#F5B759",
        accentForeground: "#221604",
        sidebar: "#111915",
        sidebarForeground: "#EAF2EC",
        rail: "#141E19",
        userBubble: "#1A3729",
        userBubbleForeground: "#D3F8E4",
        composerSurface: "#1C2922",
        info: "#60A5FA",
        success: "#5ED19B",
        warning: "#F5B759",
        danger: "#FB7185",
      },
    },
  },
  {
    schemaVersion: 2,
    id: "kyoto-split",
    name: "靛青朱砂",
    author: "rCodex",
    description: "深靛青侧栏配宣纸主舞台，靛青撞朱砂",
    density: "default",
    radius: "default",
    fontPreset: "system-cn",
    atmosphere: {
      elevationStyle: "tactile",
      ambientGlowOpacity: 0.1,
      contourPattern: "subtle",
    },
    tokens: {
      light: {
        background: "#F5F3EC",
        surface: "#FFFFFF",
        surfaceMuted: "#EAE6DA",
        foreground: "#1B1D24",
        foregroundMuted: "#5E6270",
        primary: "#28457A",
        primaryForeground: "#FFFFFF",
        border: "#DDD8CA",
        accent: "#BC3F1F",
        accentForeground: "#FFFFFF",
        sidebar: "#1C2538",
        sidebarForeground: "#F2F4F8",
        rail: "#EEECE3",
        userBubble: "#E8EEF8",
        userBubbleForeground: "#1A2B4C",
        composerSurface: "#FFFFFF",
        info: "#28457A",
        success: "#1F7A5A",
        warning: "#B45309",
        danger: "#C23B32",
      },
      dark: {
        background: "#10141E",
        surface: "#1A2131",
        surfaceMuted: "#222B3F",
        foreground: "#F1F3F8",
        foregroundMuted: "#9AA5BC",
        primary: "#6E9BFF",
        primaryForeground: "#0C1526",
        border: "#2B364E",
        accent: "#F26B48",
        accentForeground: "#1F0A05",
        sidebar: "#0C1018",
        sidebarForeground: "#EEF2FA",
        rail: "#141A27",
        userBubble: "#233457",
        userBubbleForeground: "#EEF3FF",
        composerSurface: "#1E273A",
        info: "#6E9BFF",
        success: "#4ADE80",
        warning: "#FBBF24",
        danger: "#FB7185",
      },
    },
  },
  {
    schemaVersion: 2,
    id: "amber-midnight",
    name: "午夜琥珀",
    author: "rCodex",
    description: "暖紫灰曜石底，琥珀金撞薰衣草紫",
    density: "default",
    radius: "soft",
    fontPreset: "system-cn",
    atmosphere: {
      elevationStyle: "tactile",
      ambientGlowOpacity: 0.13,
      contourPattern: "subtle",
    },
    tokens: {
      light: {
        background: "#F7F5FA",
        surface: "#FFFFFF",
        surfaceMuted: "#ECE8F2",
        foreground: "#1C1826",
        foregroundMuted: "#605A70",
        primary: "#B45309",
        primaryForeground: "#FFFFFF",
        border: "#E1DCEB",
        accent: "#6D4AFF",
        accentForeground: "#FFFFFF",
        sidebar: "#EFEBF6",
        sidebarForeground: "#221D30",
        rail: "#F3F0F8",
        userBubble: "#FEF3DC",
        userBubbleForeground: "#5C2B05",
        composerSurface: "#FFFFFF",
        info: "#6D4AFF",
        success: "#15803D",
        warning: "#B45309",
        danger: "#BE123C",
      },
      dark: {
        background: "#111018",
        surface: "#1C1A26",
        surfaceMuted: "#252233",
        foreground: "#F5F3FA",
        foregroundMuted: "#A59FB8",
        primary: "#F59E0B",
        primaryForeground: "#1A1205",
        border: "#322E44",
        accent: "#A78BFA",
        accentForeground: "#160E2E",
        sidebar: "#15131E",
        sidebarForeground: "#F3F0FA",
        rail: "#181622",
        userBubble: "#352817",
        userBubbleForeground: "#FDE6B8",
        composerSurface: "#221F2F",
        info: "#A78BFA",
        success: "#34D399",
        warning: "#FBBF24",
        danger: "#FB7185",
      },
    },
  },
]

export function getOfficialStylePack(id: string): UiStylePack | undefined {
  return OFFICIAL_UI_STYLE_PACKS.find((p) => p.id === id)
}

export function isOfficialStylePackId(id: string): boolean {
  return OFFICIAL_UI_STYLE_PACKS.some((p) => p.id === id) || id === "warm-paper"
}

function hexToRgbTuple(hex: string): [number, number, number] {
  const clean = hex.slice(1)
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16),
  ]
}

function luminanceOfHex(hex: string): number {
  const [r, g, b] = hexToRgbTuple(hex)
  return getRelativeLuminance(r, g, b)
}

function autoReadableText(bgHex: string): string {
  const [r, g, b] = hexToRgbTuple(bgHex)
  const picked = pickContrastForeground(r, g, b)
  if (computeHexContrastRatio(picked, bgHex) >= 4.5) return picked
  const whiteRatio = computeHexContrastRatio("#FFFFFF", bgHex)
  const blackRatio = computeHexContrastRatio("#000000", bgHex)
  return whiteRatio >= blackRatio ? "#FFFFFF" : "#000000"
}

export function computeHexContrastRatio(hexA: string, hexB: string): number {
  const l1 = luminanceOfHex(hexA)
  const l2 = luminanceOfHex(hexB)
  const lighter = Math.max(l1, l2)
  const darker = Math.min(l1, l2)
  return (lighter + 0.05) / (darker + 0.05)
}

function hasUnsafeKeysDeep(value: unknown, depth = 0): boolean {
  if (depth > 8 || !value || typeof value !== "object") return false
  if (Array.isArray(value)) {
    return value.some((item) => hasUnsafeKeysDeep(item, depth + 1))
  }
  for (const key of Object.keys(value as Record<string, unknown>)) {
    if (UNSAFE_KEYS.has(key)) return true
    if (hasUnsafeKeysDeep((value as Record<string, unknown>)[key], depth + 1)) return true
  }
  return false
}

function readHexSlot(
  rec: Record<string, unknown>,
  key: string,
  required: boolean
): string | null {
  const val = rec[key]
  if (val === undefined || val === null || val === "") {
    return required ? null : ""
  }
  if (typeof val !== "string") return null
  if (FORBIDDEN_TEXT_RE.test(val)) return "__FORBIDDEN__"
  return normalizeCustomAccentHex(val)
}

function validatePalette(
  raw: unknown,
  themeLabel: "亮色" | "暗色",
  schemaVersion: 1 | 2
): { ok: true; palette: UiStylePackPaletteV2 } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: `缺少${themeLabel}配色对象` }
  }
  const rec = raw as Record<string, unknown>

  const background = readHexSlot(rec, "background", true)
  const surface = readHexSlot(rec, "surface", true)
  const surfaceMuted = readHexSlot(rec, "surfaceMuted", true)
  const foreground = readHexSlot(rec, "foreground", true)
  const foregroundMuted = readHexSlot(rec, "foregroundMuted", true)
  const primary = readHexSlot(rec, "primary", true)
  const primaryForegroundRaw = readHexSlot(rec, "primaryForeground", false)
  const border = readHexSlot(rec, "border", true)

  const core = [
    background,
    surface,
    surfaceMuted,
    foreground,
    foregroundMuted,
    primary,
    primaryForegroundRaw,
    border,
  ]
  if (core.includes("__FORBIDDEN__")) {
    return { ok: false, error: "为保障页面安全，已拦截不支持的外链或滤镜属性" }
  }
  if (!background || !surface || !surfaceMuted || !foreground || !foregroundMuted || !primary || !border) {
    return { ok: false, error: `${themeLabel}配色缺少必填项或颜色格式不正确（需为 #RRGGBB）` }
  }

  const [pr, pg, pb] = hexToRgbTuple(primary)
  const autoPrimaryFg = pickContrastForeground(pr, pg, pb)
  const primaryForeground =
    primaryForegroundRaw && computeHexContrastRatio(primaryForegroundRaw, primary) >= 4.5
      ? primaryForegroundRaw
      : autoPrimaryFg

  const palette: UiStylePackPaletteV2 = {
    background,
    surface,
    surfaceMuted,
    foreground,
    foregroundMuted,
    primary,
    primaryForeground,
    border,
  }

  if (schemaVersion === 1) {
    return { ok: true, palette }
  }

  for (const key of V2_OPTIONAL_COLOR_KEYS) {
    const val = readHexSlot(rec, key, false)
    if (val === "__FORBIDDEN__") {
      return { ok: false, error: "为保障页面安全，已拦截不支持的外链或滤镜属性" }
    }
    if (val === null) {
      return { ok: false, error: `${themeLabel}配色字段 ${key} 颜色格式不正确（需为 #RRGGBB）` }
    }
    if (val) {
      palette[key as V2OptionalColorKey] = val
    }
  }

  return { ok: true, palette }
}

function validateAtmosphere(
  raw: unknown
): { ok: true; atmosphere?: UiStylePackAtmosphere } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, atmosphere: undefined }
  if (typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "氛围配置 atmosphere 必须是一个对象" }
  }
  const rec = raw as Record<string, unknown>
  const atmosphere: UiStylePackAtmosphere = {}

  if (rec.elevationStyle !== undefined && rec.elevationStyle !== null) {
    if (!ALLOWED_ELEVATIONS.has(rec.elevationStyle as UiStylePackElevationStyle)) {
      return { ok: false, error: "atmosphere.elevationStyle 仅支持 tactile / crisp / soft" }
    }
    atmosphere.elevationStyle = rec.elevationStyle as UiStylePackElevationStyle
  }

  if (rec.contourPattern !== undefined && rec.contourPattern !== null) {
    if (!ALLOWED_CONTOURS.has(rec.contourPattern as UiStylePackContourPattern)) {
      return { ok: false, error: "atmosphere.contourPattern 仅支持 none / subtle" }
    }
    atmosphere.contourPattern = rec.contourPattern as UiStylePackContourPattern
  }

  const ambientGlow = readHexSlot(rec, "ambientGlow", false)
  if (ambientGlow === "__FORBIDDEN__") {
    return { ok: false, error: "为保障页面安全，已拦截不支持的外链或滤镜属性" }
  }
  if (ambientGlow === null) {
    return { ok: false, error: "atmosphere.ambientGlow 颜色格式不正确（需为 #RRGGBB）" }
  }
  if (ambientGlow) atmosphere.ambientGlow = ambientGlow

  const stageGradientTo = readHexSlot(rec, "stageGradientTo", false)
  if (stageGradientTo === "__FORBIDDEN__") {
    return { ok: false, error: "为保障页面安全，已拦截不支持的外链或滤镜属性" }
  }
  if (stageGradientTo === null) {
    return { ok: false, error: "atmosphere.stageGradientTo 颜色格式不正确（需为 #RRGGBB）" }
  }
  if (stageGradientTo) atmosphere.stageGradientTo = stageGradientTo

  if (rec.ambientGlowOpacity !== undefined && rec.ambientGlowOpacity !== null) {
    if (typeof rec.ambientGlowOpacity !== "number" || !Number.isFinite(rec.ambientGlowOpacity)) {
      return { ok: false, error: "atmosphere.ambientGlowOpacity 必须是 0~0.18 的数值" }
    }
    atmosphere.ambientGlowOpacity = Math.max(0, Math.min(0.18, rec.ambientGlowOpacity))
  }

  return {
    ok: true,
    atmosphere: Object.keys(atmosphere).length > 0 ? atmosphere : undefined,
  }
}

function auditAndFixPalette(
  palette: UiStylePackPaletteV2,
  themeLabel: "亮色" | "暗色",
  schemaVersion: 1 | 2
): { warnings: string[]; severe: boolean; fixed: UiStylePackPaletteV2 } {
  const warnings: string[] = []
  let severe = false
  const fixed: UiStylePackPaletteV2 = { ...palette }

  const fgBg = computeHexContrastRatio(palette.foreground, palette.background)
  const fgSurf = computeHexContrastRatio(palette.foreground, palette.surface)
  const mutedBg = computeHexContrastRatio(palette.foregroundMuted, palette.background)
  const priFg = computeHexContrastRatio(palette.primaryForeground, palette.primary)

  if (fgBg < 3.0 || fgSurf < 3.0) {
    severe = true
    warnings.push(`${themeLabel}主文字与背景颜色过于接近，可能导致按钮和文字看不清`)
    fixed.foreground = autoReadableText(palette.background)
  } else if (fgBg < 4.5 || fgSurf < 4.5) {
    warnings.push(`${themeLabel}主文字清晰度偏低，建议加深文字对比`)
    fixed.foreground = autoReadableText(palette.background)
  }

  if (mutedBg < 3.0) {
    warnings.push(`${themeLabel}辅助文字清晰度偏低`)
    const [br, bg, bb] = hexToRgbTuple(palette.background)
    fixed.foregroundMuted =
      pickContrastForeground(br, bg, bb) === "#FFFFFF" ? "#A1A1AA" : "#52525B"
  }

  if (priFg < 4.5) {
    const [pr, pg, pb] = hexToRgbTuple(palette.primary)
    fixed.primaryForeground = pickContrastForeground(pr, pg, pb)
  }

  if (schemaVersion === 2) {
    // 1. 独立侧栏对比度守卫
    if (palette.sidebar) {
      const candidate = palette.sidebarForeground ?? palette.foreground
      if (computeHexContrastRatio(candidate, palette.sidebar) < 4.5) {
        warnings.push(`${themeLabel}侧栏文字与侧栏底色对比度不足，已准备自动纠偏`)
        fixed.sidebarForeground = autoReadableText(palette.sidebar)
      } else if (!palette.sidebarForeground) {
        fixed.sidebarForeground = candidate
      }
    }

    // 2. 副强调色与副文字对比度守卫
    if (palette.accent) {
      const autoAccentFg = autoReadableText(palette.accent)
      if (!palette.accentForeground || computeHexContrastRatio(palette.accentForeground, palette.accent) < 4.5) {
        if (palette.accentForeground) {
          warnings.push(`${themeLabel}副强调色文字清晰度偏低，已准备自动纠偏`)
        }
        fixed.accentForeground = autoAccentFg
      }
      if (computeHexContrastRatio(palette.accent, palette.surface) < 3.0) {
        warnings.push(`${themeLabel}副强调色与卡片底色反差偏弱，徽点可能不够醒目`)
      }
    }

    // 3. 用户气泡文字对比度守卫
    if (palette.userBubble) {
      const candidate = palette.userBubbleForeground ?? palette.foreground
      if (computeHexContrastRatio(candidate, palette.userBubble) < 4.5) {
        warnings.push(`${themeLabel}用户气泡文字与底色对比度不足，已准备自动纠偏`)
        fixed.userBubbleForeground = autoReadableText(palette.userBubble)
      } else if (!palette.userBubbleForeground) {
        fixed.userBubbleForeground = candidate
      }
    }
  }

  // 4. 层次防拍扁软提示（不阻断导入）
  const lumDiff = Math.abs(luminanceOfHex(palette.background) - luminanceOfHex(palette.surface))
  if (lumDiff < 0.015 && !palette.sidebar && !palette.rail) {
    warnings.push("背景与卡片底色过于接近，建议拉开明度差或配置独立侧栏色以增强层次感")
  }

  return { warnings, severe, fixed }
}

/** 校验原始 JSON 字符串或对象，兼容 schemaVersion 1 / 2，返回可读错误与自动纠偏版本。 */
export function validateUiStylePackClient(rawInput: string | unknown): UiStylePackValidationResult {
  let parsed: unknown = rawInput
  if (typeof rawInput === "string") {
    const trimmed = rawInput.trim()
    if (!trimmed) {
      return { ok: false, errorMessage: "请先粘贴风格 JSON 或选择 .json 文件", warnings: [], severeContrast: false }
    }
    const byteLen = new TextEncoder().encode(trimmed).byteLength
    if (byteLen > UI_STYLE_PACK_MAX_BYTES) {
      return {
        ok: false,
        errorMessage: "风格包体积超过 16 KB 上限，请精简后重试",
        warnings: [],
        severeContrast: false,
      }
    }
    if (FORBIDDEN_TEXT_RE.test(trimmed)) {
      return {
        ok: false,
        errorMessage: "为保障页面安全，已拦截不支持的外链或滤镜属性",
        warnings: [],
        severeContrast: false,
      }
    }
    try {
      parsed = JSON.parse(trimmed)
    } catch {
      return {
        ok: false,
        errorMessage: "JSON 格式有误，请检查逗号、引号或花括号是否完整",
        warnings: [],
        severeContrast: false,
      }
    }
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, errorMessage: "风格包内容必须是一个 JSON 对象", warnings: [], severeContrast: false }
  }
  if (hasUnsafeKeysDeep(parsed)) {
    return {
      ok: false,
      errorMessage: "为保障页面安全，已拦截不安全的字段名",
      warnings: [],
      severeContrast: false,
    }
  }

  const rec = parsed as Record<string, unknown>
  if (rec.schemaVersion !== 1 && rec.schemaVersion !== 2) {
    return {
      ok: false,
      errorMessage: "仅支持 schemaVersion 为 1 或 2 的风格模板",
      warnings: [],
      severeContrast: false,
    }
  }
  const schemaVersion = rec.schemaVersion
  const id = typeof rec.id === "string" ? rec.id.trim().toLowerCase() : ""
  if (!UI_STYLE_PACK_ID_RE.test(id)) {
    return {
      ok: false,
      errorMessage: "风格标识需为 2~48 位小写字母、数字、连字符或点号",
      warnings: [],
      severeContrast: false,
    }
  }
  if (isOfficialStylePackId(id)) {
    return {
      ok: false,
      errorMessage: "该风格标识已被官方预设占用，请更换一个名称标识",
      warnings: [],
      severeContrast: false,
    }
  }
  const name = typeof rec.name === "string" ? rec.name.trim() : ""
  if (!name || name.length > 24) {
    return { ok: false, errorMessage: "风格名称需为 1~24 个字符", warnings: [], severeContrast: false }
  }
  if (FORBIDDEN_TEXT_RE.test(name)) {
    return {
      ok: false,
      errorMessage: "为保障页面安全，已拦截不支持的外链或滤镜属性",
      warnings: [],
      severeContrast: false,
    }
  }

  const author = typeof rec.author === "string" ? rec.author.trim().slice(0, 32) : undefined
  const description =
    typeof rec.description === "string" ? rec.description.trim().slice(0, 80) : undefined
  const density: UiStylePackDensity = ALLOWED_DENSITIES.has(rec.density as UiStylePackDensity)
    ? (rec.density as UiStylePackDensity)
    : "default"
  const radius: UiStylePackRadius = ALLOWED_RADII.has(rec.radius as UiStylePackRadius)
    ? (rec.radius as UiStylePackRadius)
    : "default"
  const fontPreset: UiStylePackFontPreset = ALLOWED_FONTS.has(rec.fontPreset as UiStylePackFontPreset)
    ? (rec.fontPreset as UiStylePackFontPreset)
    : "system-cn"

  let atmosphere: UiStylePackAtmosphere | undefined
  if (schemaVersion === 2) {
    const atmoRes = validateAtmosphere(rec.atmosphere)
    if (!atmoRes.ok) {
      return { ok: false, errorMessage: atmoRes.error, warnings: [], severeContrast: false }
    }
    atmosphere = atmoRes.atmosphere
  }

  const tokensObj =
    rec.tokens && typeof rec.tokens === "object" && !Array.isArray(rec.tokens)
      ? (rec.tokens as Record<string, unknown>)
      : null
  if (!tokensObj) {
    return {
      ok: false,
      errorMessage: "缺少亮色与暗色配色配置（tokens.light / tokens.dark）",
      warnings: [],
      severeContrast: false,
    }
  }

  const lightRes = validatePalette(tokensObj.light, "亮色", schemaVersion)
  if (!lightRes.ok) {
    return { ok: false, errorMessage: lightRes.error, warnings: [], severeContrast: false }
  }
  const darkRes = validatePalette(tokensObj.dark, "暗色", schemaVersion)
  if (!darkRes.ok) {
    return { ok: false, errorMessage: darkRes.error, warnings: [], severeContrast: false }
  }

  const pack: UiStylePack =
    schemaVersion === 2
      ? {
          schemaVersion: 2,
          id,
          name,
          ...(author ? { author } : {}),
          ...(description ? { description } : {}),
          density,
          radius,
          fontPreset,
          ...(atmosphere ? { atmosphere } : {}),
          tokens: {
            light: lightRes.palette,
            dark: darkRes.palette,
          },
        }
      : {
          schemaVersion: 1,
          id,
          name,
          ...(author ? { author } : {}),
          ...(description ? { description } : {}),
          density,
          radius,
          fontPreset,
          tokens: {
            light: lightRes.palette,
            dark: darkRes.palette,
          },
        }

  const lightAudit = auditAndFixPalette(lightRes.palette, "亮色", schemaVersion)
  const darkAudit = auditAndFixPalette(darkRes.palette, "暗色", schemaVersion)
  const warnings = Array.from(new Set([...lightAudit.warnings, ...darkAudit.warnings]))
  const severeContrast = lightAudit.severe || darkAudit.severe
  const autoFixedPack: UiStylePack =
    pack.schemaVersion === 2
      ? {
          ...pack,
          tokens: {
            light: lightAudit.fixed,
            dark: darkAudit.fixed,
          },
        }
      : {
          ...pack,
          tokens: {
            light: lightAudit.fixed,
            dark: darkAudit.fixed,
          },
        }

  const hasColorFixes =
    JSON.stringify(autoFixedPack.tokens) !== JSON.stringify(pack.tokens)

  return {
    ok: true,
    pack,
    warnings,
    severeContrast,
    autoFixedPack: hasColorFixes ? autoFixedPack : undefined,
  }
}

/** 导出给用户或数字员工参考的 v2 多色调范例 JSON（基于「靛青朱砂」）。 */
export function buildOfficialStylePackTemplate(): string {
  const kyoto = getOfficialStylePack("kyoto-split") as UiStylePackV2
  const sample: UiStylePackV2 = {
    schemaVersion: 2,
    id: "my-custom-style",
    name: "我的专属风格",
    author: "我",
    description: "基于靛青朱砂 v2 模板定制的亮暗双主题多色调配色",
    density: kyoto.density,
    radius: kyoto.radius,
    fontPreset: kyoto.fontPreset,
    atmosphere: kyoto.atmosphere,
    tokens: kyoto.tokens,
  }
  return JSON.stringify(sample, null, 2)
}
