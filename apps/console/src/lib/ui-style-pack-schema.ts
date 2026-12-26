/**
 * 声明式 UI 风格插件（ui-style-pack）纯函数校验、WCAG AA 对比度守卫与 3 套官方精品预设。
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
] as const

export type OfficialUiStylePackId = (typeof OFFICIAL_UI_STYLE_PACK_IDS)[number]
export type UiStylePackDensity = "compact" | "default" | "comfortable"
export type UiStylePackRadius = "sharp" | "default" | "soft" | "pill"
export type UiStylePackFontPreset = "system-cn" | "editorial-serif" | "mono-tech"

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

export interface UiStylePackValidationResult {
  ok: boolean
  pack?: UiStylePackV1
  errorMessage?: string
  warnings: string[]
  severeContrast: boolean
  autoFixedPack?: UiStylePackV1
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

/** 3 套官方精品风格预设（ID 严格对齐后端 OFFICIAL_UI_STYLE_PACK_IDS，亮/暗全组 AA 达标）。 */
export const OFFICIAL_UI_STYLE_PACKS: ReadonlyArray<UiStylePackV1> = [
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
    schemaVersion: 1,
    id: "geek-deep-space",
    name: "极客深空",
    author: "rCodex",
    description: "冷静中性灰蓝与紧凑信息密度",
    density: "compact",
    radius: "sharp",
    fontPreset: "mono-tech",
    tokens: {
      light: {
        background: "#F4F6F9",
        surface: "#FFFFFF",
        surfaceMuted: "#EAEFF5",
        foreground: "#0F172A",
        foregroundMuted: "#526075",
        primary: "#2563EB",
        primaryForeground: "#FFFFFF",
        border: "#DCE3EC",
      },
      dark: {
        background: "#0B0F17",
        surface: "#121826",
        surfaceMuted: "#1B2335",
        foreground: "#EDF2FA",
        foregroundMuted: "#94A3B8",
        primary: "#60A5FA",
        primaryForeground: "#0B1120",
        border: "#263148",
      },
    },
  },
  {
    schemaVersion: 1,
    id: "high-contrast",
    name: "护眼柔绿",
    author: "rCodex",
    description: "舒展行距与柔和森林绿高对比护眼",
    density: "comfortable",
    radius: "soft",
    fontPreset: "system-cn",
    tokens: {
      light: {
        background: "#F2F6F1",
        surface: "#FBFCFA",
        surfaceMuted: "#E6EEE5",
        foreground: "#16241B",
        foregroundMuted: "#485E4F",
        primary: "#1F6E4A",
        primaryForeground: "#FFFFFF",
        border: "#D5E2D4",
      },
      dark: {
        background: "#0F1512",
        surface: "#161F1A",
        surfaceMuted: "#1E2A24",
        foreground: "#EEF4EF",
        foregroundMuted: "#9AB0A1",
        primary: "#5ED19B",
        primaryForeground: "#0C1A12",
        border: "#293A31",
      },
    },
  },
]

export function getOfficialStylePack(id: string): UiStylePackV1 | undefined {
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

export function computeHexContrastRatio(hexA: string, hexB: string): number {
  const [r1, g1, b1] = hexToRgbTuple(hexA)
  const [r2, g2, b2] = hexToRgbTuple(hexB)
  const l1 = getRelativeLuminance(r1, g1, b1)
  const l2 = getRelativeLuminance(r2, g2, b2)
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

function validatePalette(
  raw: unknown,
  themeLabel: "亮色" | "暗色"
): { ok: true; palette: UiStylePackPalette } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: `缺少${themeLabel}配色对象` }
  }
  const rec = raw as Record<string, unknown>
  const readHex = (key: string, required = true): string | null => {
    const val = rec[key]
    if (val === undefined || val === null || val === "") {
      return required ? null : ""
    }
    if (typeof val !== "string") return null
    if (FORBIDDEN_TEXT_RE.test(val)) return "__FORBIDDEN__"
    return normalizeCustomAccentHex(val)
  }

  const background = readHex("background")
  const surface = readHex("surface")
  const surfaceMuted = readHex("surfaceMuted")
  const foreground = readHex("foreground")
  const foregroundMuted = readHex("foregroundMuted")
  const primary = readHex("primary")
  const primaryForegroundRaw = readHex("primaryForeground", false)
  const border = readHex("border")

  const all = [
    background,
    surface,
    surfaceMuted,
    foreground,
    foregroundMuted,
    primary,
    primaryForegroundRaw,
    border,
  ]
  if (all.includes("__FORBIDDEN__")) {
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

  return {
    ok: true,
    palette: {
      background,
      surface,
      surfaceMuted,
      foreground,
      foregroundMuted,
      primary,
      primaryForeground,
      border,
    },
  }
}

function auditAndFixPalette(
  palette: UiStylePackPalette,
  themeLabel: "亮色" | "暗色"
): { warnings: string[]; severe: boolean; fixed: UiStylePackPalette } {
  const warnings: string[] = []
  let severe = false
  const fixed: UiStylePackPalette = { ...palette }

  const fgBg = computeHexContrastRatio(palette.foreground, palette.background)
  const fgSurf = computeHexContrastRatio(palette.foreground, palette.surface)
  const mutedBg = computeHexContrastRatio(palette.foregroundMuted, palette.background)
  const priFg = computeHexContrastRatio(palette.primaryForeground, palette.primary)

  if (fgBg < 3.0 || fgSurf < 3.0) {
    severe = true
    warnings.push(`${themeLabel}主文字与背景颜色过于接近，可能导致按钮和文字看不清`)
    const [br, bg, bb] = hexToRgbTuple(palette.background)
    fixed.foreground = pickContrastForeground(br, bg, bb) === "#FFFFFF" ? "#F4F4F5" : "#141413"
  } else if (fgBg < 4.5 || fgSurf < 4.5) {
    warnings.push(`${themeLabel}主文字清晰度偏低，建议加深文字对比`)
    const [br, bg, bb] = hexToRgbTuple(palette.background)
    fixed.foreground = pickContrastForeground(br, bg, bb) === "#FFFFFF" ? "#F4F4F5" : "#141413"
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

  return { warnings, severe, fixed }
}

/** 校验原始 JSON 字符串或对象，返回可读人话错误、安全拦截与对比度自动纠偏版本。 */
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
  if (rec.schemaVersion !== 1) {
    return { ok: false, errorMessage: "仅支持 schemaVersion 为 1 的风格模板", warnings: [], severeContrast: false }
  }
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

  const tokensObj =
    rec.tokens && typeof rec.tokens === "object" && !Array.isArray(rec.tokens)
      ? (rec.tokens as Record<string, unknown>)
      : null
  if (!tokensObj) {
    return { ok: false, errorMessage: "缺少亮色与暗色配色配置（tokens.light / tokens.dark）", warnings: [], severeContrast: false }
  }

  const lightRes = validatePalette(tokensObj.light, "亮色")
  if (!lightRes.ok) {
    return { ok: false, errorMessage: lightRes.error, warnings: [], severeContrast: false }
  }
  const darkRes = validatePalette(tokensObj.dark, "暗色")
  if (!darkRes.ok) {
    return { ok: false, errorMessage: darkRes.error, warnings: [], severeContrast: false }
  }

  const pack: UiStylePackV1 = {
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

  const lightAudit = auditAndFixPalette(lightRes.palette, "亮色")
  const darkAudit = auditAndFixPalette(darkRes.palette, "暗色")
  const warnings = [...lightAudit.warnings, ...darkAudit.warnings]
  const severeContrast = lightAudit.severe || darkAudit.severe
  const autoFixedPack: UiStylePackV1 = {
    ...pack,
    tokens: {
      light: lightAudit.fixed,
      dark: darkAudit.fixed,
    },
  }

  return {
    ok: true,
    pack,
    warnings,
    severeContrast,
    autoFixedPack: warnings.length > 0 ? autoFixedPack : undefined,
  }
}

/** 导出给用户或数字员工参考的标准风格模板 JSON 字符串。 */
export function buildOfficialStylePackTemplate(): string {
  const sample: UiStylePackV1 = {
    schemaVersion: 1,
    id: "my-custom-style",
    name: "我的专属风格",
    author: "我",
    description: "基于官方模板定制的亮暗双主题配色",
    density: "default",
    radius: "default",
    fontPreset: "system-cn",
    tokens: OFFICIAL_UI_STYLE_PACKS[2]!.tokens,
  }
  return JSON.stringify(sample, null, 2)
}
