import { hasUnsafeObjectKeys, isPlainObject } from "./office/office-types.js";

export const UI_STYLE_PACKS_MAX_COUNT = 16;
export const UI_STYLE_PACK_MAX_BYTES = 16 * 1024;
export const UI_STYLE_PACK_ID_RE = /^[a-z0-9][a-z0-9._-]{1,47}$/;
export const UI_STYLE_PACK_MAX_AMBIENT_GLOW_OPACITY = 0.18;

/** 官方内置风格包 ID（允许激活但不可覆盖或删除）。 */
export const OFFICIAL_UI_STYLE_PACK_IDS = [
  "default",
  "warm-paper",
  "geek-deep-space",
  "high-contrast",
  "kyoto-split",
  "amber-midnight",
] as const;

export const OFFICIAL_UI_STYLE_PACK_ID_SET = new Set<string>(OFFICIAL_UI_STYLE_PACK_IDS);

export type UiStylePackDensity = "compact" | "default" | "comfortable";
export type UiStylePackRadius = "sharp" | "default" | "soft" | "pill";
export type UiStylePackFontPreset = "system-cn" | "editorial-serif" | "mono-tech";
export type UiStylePackElevationStyle = "tactile" | "crisp" | "soft";
export type UiStylePackContourPattern = "none" | "subtle";

const ALLOWED_DENSITIES = new Set<UiStylePackDensity>(["compact", "default", "comfortable"]);
const ALLOWED_RADII = new Set<UiStylePackRadius>(["sharp", "default", "soft", "pill"]);
const ALLOWED_FONT_PRESETS = new Set<UiStylePackFontPreset>(["system-cn", "editorial-serif", "mono-tech"]);
const ALLOWED_ELEVATION_STYLES = new Set<UiStylePackElevationStyle>(["tactile", "crisp", "soft"]);
const ALLOWED_CONTOUR_PATTERNS = new Set<UiStylePackContourPattern>(["none", "subtle"]);

const ALLOWED_TOP_KEYS_V1 = new Set([
  "schemaVersion",
  "id",
  "name",
  "author",
  "description",
  "density",
  "radius",
  "fontPreset",
  "tokens",
]);

const ALLOWED_TOP_KEYS_V2 = new Set([
  ...ALLOWED_TOP_KEYS_V1,
  "atmosphere",
]);

const REQUIRED_PALETTE_KEYS = [
  "background",
  "surface",
  "surfaceMuted",
  "foreground",
  "foregroundMuted",
  "primary",
  "border",
] as const;

const ALLOWED_PALETTE_KEYS_V1 = new Set<string>([
  ...REQUIRED_PALETTE_KEYS,
  "primaryForeground",
]);

const OPTIONAL_PALETTE_KEYS_V2 = [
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
] as const;

const ALLOWED_PALETTE_KEYS_V2 = new Set<string>([
  ...ALLOWED_PALETTE_KEYS_V1,
  ...OPTIONAL_PALETTE_KEYS_V2,
]);

const ALLOWED_ATMOSPHERE_KEYS = new Set([
  "elevationStyle",
  "ambientGlow",
  "ambientGlowOpacity",
  "stageGradientTo",
  "contourPattern",
]);

const FORBIDDEN_TEXT_PATTERN = /(?:url\s*\(|expression\s*\(|image-set\s*\(|<\s*script|javascript:|backdrop-filter|@import)/i;
const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

export interface UiStylePackPalette {
  background: string;
  surface: string;
  surfaceMuted: string;
  foreground: string;
  foregroundMuted: string;
  primary: string;
  primaryForeground: string;
  border: string;
}

export interface UiStylePackPaletteV2 extends UiStylePackPalette {
  accent?: string;
  accentForeground?: string;
  sidebar?: string;
  sidebarForeground?: string;
  rail?: string;
  surfaceElevated?: string;
  userBubble?: string;
  userBubbleForeground?: string;
  composerSurface?: string;
  info?: string;
  success?: string;
  warning?: string;
  danger?: string;
}

export interface UiStylePackAtmosphere {
  elevationStyle?: UiStylePackElevationStyle;
  ambientGlow?: string;
  ambientGlowOpacity?: number;
  stageGradientTo?: string;
  contourPattern?: UiStylePackContourPattern;
}

interface UiStylePackBase {
  id: string;
  name: string;
  author?: string;
  description?: string;
  density: UiStylePackDensity;
  radius: UiStylePackRadius;
  fontPreset: UiStylePackFontPreset;
}

export interface UiStylePackV1 extends UiStylePackBase {
  schemaVersion: 1;
  tokens: {
    light: UiStylePackPalette;
    dark: UiStylePackPalette;
  };
}

export interface UiStylePackV2 extends UiStylePackBase {
  schemaVersion: 2;
  atmosphere?: UiStylePackAtmosphere;
  tokens: {
    light: UiStylePackPaletteV2;
    dark: UiStylePackPaletteV2;
  };
}

export type UiStylePack = UiStylePackV1 | UiStylePackV2;

/** 面向前端的声明式 UI 风格包校验与存储错误（纯中文人话，零堆栈与路径泄露）。 */
export class UiStylePackError extends Error {
  readonly statusCode: number;
  readonly errorCode: string;
  readonly userMessage: string;
  readonly retryable: boolean;

  constructor(options: { statusCode: number; errorCode: string; userMessage: string; retryable?: boolean }) {
    super(options.userMessage);
    this.name = "UiStylePackError";
    this.statusCode = options.statusCode;
    this.errorCode = options.errorCode;
    this.userMessage = options.userMessage;
    this.retryable = options.retryable ?? false;
  }

  toResponseBody(): Record<string, unknown> {
    return {
      ok: false,
      errorCode: this.errorCode,
      userMessage: this.userMessage,
      retryable: this.retryable,
    };
  }
}

function isOmittedValue(raw: unknown): boolean {
  return raw === undefined || raw === null || (typeof raw === "string" && raw.trim() === "");
}

function normalizeHexColor(raw: unknown, fieldLabel: string): string {
  if (typeof raw !== "string") {
    throw new UiStylePackError({
      statusCode: 400,
      errorCode: "STYLE_PACK_INVALID_COLOR",
      userMessage: `风格包色值「${fieldLabel}」必须是有效的十六进制颜色（如 #1A2B3C）。`,
    });
  }
  const trimmed = raw.trim();
  if (FORBIDDEN_TEXT_PATTERN.test(trimmed) || !HEX_COLOR_RE.test(trimmed)) {
    throw new UiStylePackError({
      statusCode: 400,
      errorCode: "STYLE_PACK_INVALID_COLOR",
      userMessage: `风格包色值「${fieldLabel}」格式不合法，仅允许 #RGB 或 #RRGGBB 色值。`,
    });
  }
  if (trimmed.length === 4) {
    const r = trimmed[1]!;
    const g = trimmed[2]!;
    const b = trimmed[3]!;
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  return trimmed.toUpperCase();
}

function hexToRgb(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((ch) => {
    const s = ch / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

export function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

export function pickContrastForeground(bgHex: string): string {
  return contrastRatio("#FFFFFF", bgHex) >= contrastRatio("#111111", bgHex) ? "#FFFFFF" : "#111111";
}

function sanitizeSafeText(raw: unknown, fieldLabel: string, minLen: number, maxLen: number): string {
  if (typeof raw !== "string") {
    throw new UiStylePackError({
      statusCode: 400,
      errorCode: "STYLE_PACK_INVALID_FIELD",
      userMessage: `风格包「${fieldLabel}」格式不正确。`,
    });
  }
  const cleaned = raw.replace(/[\r\n\t\x00-\x1f\x7f]+/g, " ").trim();
  if (FORBIDDEN_TEXT_PATTERN.test(cleaned) || /[<>]/.test(cleaned)) {
    throw new UiStylePackError({
      statusCode: 400,
      errorCode: "STYLE_PACK_UNSAFE_CONTENT",
      userMessage: `风格包「${fieldLabel}」包含不允许的脚本或样式片段。`,
    });
  }
  if (cleaned.length < minLen || cleaned.length > maxLen) {
    throw new UiStylePackError({
      statusCode: 400,
      errorCode: "STYLE_PACK_INVALID_FIELD",
      userMessage: `风格包「${fieldLabel}」长度需在 ${minLen}~${maxLen} 字之间。`,
    });
  }
  return cleaned;
}

function resolveForegroundWithAa(options: {
  rawFg: unknown;
  bgHex: string;
  fieldLabel: string;
  warningText: string;
  warnings: string[];
}): string {
  if (isOmittedValue(options.rawFg)) {
    return pickContrastForeground(options.bgHex);
  }
  const candidate = normalizeHexColor(options.rawFg, options.fieldLabel);
  if (contrastRatio(candidate, options.bgHex) < 4.5) {
    options.warnings.push(options.warningText);
    return pickContrastForeground(options.bgHex);
  }
  return candidate;
}

function validatePalette(
  raw: unknown,
  schemaVersion: 1 | 2,
  modeLabel: "浅色" | "深色",
  warnings: string[],
): UiStylePackPalette | UiStylePackPaletteV2 {
  if (!isPlainObject(raw)) {
    throw new UiStylePackError({
      statusCode: 400,
      errorCode: "STYLE_PACK_INVALID_PALETTE",
      userMessage: `风格包缺少完整的${modeLabel}色板配置。`,
    });
  }
  if (hasUnsafeObjectKeys(raw)) {
    throw new UiStylePackError({
      statusCode: 400,
      errorCode: "STYLE_PACK_UNSAFE_KEYS",
      userMessage: "风格包包含不安全的保留键名，已拒绝导入。",
    });
  }
  const allowedKeys = schemaVersion === 2 ? ALLOWED_PALETTE_KEYS_V2 : ALLOWED_PALETTE_KEYS_V1;
  for (const key of Object.keys(raw)) {
    if (!allowedKeys.has(key)) {
      throw new UiStylePackError({
        statusCode: 400,
        errorCode: "STYLE_PACK_FORBIDDEN_KEY",
        userMessage: `风格包${modeLabel}色板包含不允许的自定义样式字段，仅支持标准色彩令牌。`,
      });
    }
  }
  for (const key of REQUIRED_PALETTE_KEYS) {
    if (raw[key] === undefined || raw[key] === null) {
      throw new UiStylePackError({
        statusCode: 400,
        errorCode: "STYLE_PACK_INVALID_PALETTE",
        userMessage: `风格包${modeLabel}色板缺少必填色值「${key}」。`,
      });
    }
  }

  const background = normalizeHexColor(raw.background, `${modeLabel}.background`);
  const surface = normalizeHexColor(raw.surface, `${modeLabel}.surface`);
  const surfaceMuted = normalizeHexColor(raw.surfaceMuted, `${modeLabel}.surfaceMuted`);
  const foreground = normalizeHexColor(raw.foreground, `${modeLabel}.foreground`);
  const foregroundMuted = normalizeHexColor(raw.foregroundMuted, `${modeLabel}.foregroundMuted`);
  const primary = normalizeHexColor(raw.primary, `${modeLabel}.primary`);
  const border = normalizeHexColor(raw.border, `${modeLabel}.border`);
  const primaryForeground = resolveForegroundWithAa({
    rawFg: raw.primaryForeground,
    bgHex: primary,
    fieldLabel: `${modeLabel}.primaryForeground`,
    warningText: `${modeLabel}主题主按钮文字对比度不足，已自动调整为高对比度文字色。`,
    warnings,
  });

  if (contrastRatio(foreground, background) < 4.5) {
    warnings.push(`${modeLabel}主题主文字与页面背景对比度偏低，建议适当加深或提亮文字色。`);
  }
  if (contrastRatio(foreground, surface) < 4.5) {
    warnings.push(`${modeLabel}主题主文字与卡片底色对比度偏低，可能影响阅读清晰度。`);
  }
  if (contrastRatio(foregroundMuted, background) < 3.0) {
    warnings.push(`${modeLabel}主题次要文字与页面背景对比度偏低。`);
  }

  const base: UiStylePackPalette = {
    background,
    surface,
    surfaceMuted,
    foreground,
    foregroundMuted,
    primary,
    primaryForeground,
    border,
  };
  if (schemaVersion === 1) {
    return base;
  }

  const v2: UiStylePackPaletteV2 = { ...base };
  for (const key of OPTIONAL_PALETTE_KEYS_V2) {
    if (key === "sidebarForeground" || key === "accentForeground" || key === "userBubbleForeground") {
      continue;
    }
    if (!isOmittedValue(raw[key])) {
      v2[key] = normalizeHexColor(raw[key], `${modeLabel}.${key}`);
    }
  }

  if (v2.sidebar) {
    v2.sidebarForeground = resolveForegroundWithAa({
      rawFg: raw.sidebarForeground,
      bgHex: v2.sidebar,
      fieldLabel: `${modeLabel}.sidebarForeground`,
      warningText: `${modeLabel}主题侧栏文字对比度不足，已自动调整为高对比度文字色。`,
      warnings,
    });
  } else if (!isOmittedValue(raw.sidebarForeground)) {
    v2.sidebarForeground = normalizeHexColor(raw.sidebarForeground, `${modeLabel}.sidebarForeground`);
  }

  if (v2.accent) {
    v2.accentForeground = resolveForegroundWithAa({
      rawFg: raw.accentForeground,
      bgHex: v2.accent,
      fieldLabel: `${modeLabel}.accentForeground`,
      warningText: `${modeLabel}主题副强调色文字对比度不足，已自动调整为高对比度文字色。`,
      warnings,
    });
    if (contrastRatio(v2.accent, surface) < 3.0) {
      warnings.push(`${modeLabel}主题副强调色与卡片底色对比度偏低，建议适当增强区分度。`);
    }
  } else if (!isOmittedValue(raw.accentForeground)) {
    v2.accentForeground = normalizeHexColor(raw.accentForeground, `${modeLabel}.accentForeground`);
  }

  if (v2.userBubble) {
    v2.userBubbleForeground = resolveForegroundWithAa({
      rawFg: raw.userBubbleForeground,
      bgHex: v2.userBubble,
      fieldLabel: `${modeLabel}.userBubbleForeground`,
      warningText: `${modeLabel}主题用户气泡文字对比度不足，已自动调整为高对比度文字色。`,
      warnings,
    });
  } else if (!isOmittedValue(raw.userBubbleForeground)) {
    v2.userBubbleForeground = normalizeHexColor(raw.userBubbleForeground, `${modeLabel}.userBubbleForeground`);
  }

  // 层次防拍扁软提示（不阻断导入）
  if (!v2.sidebar && !v2.rail && Math.abs(relativeLuminance(background) - relativeLuminance(surface)) < 0.015) {
    warnings.push(`${modeLabel}主题背景与卡片底色过于接近，建议拉开明度差或配置独立侧栏色以增强层次感。`);
  }

  return v2;
}

function validateAtmosphere(raw: unknown): UiStylePackAtmosphere | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!isPlainObject(raw)) {
    throw new UiStylePackError({
      statusCode: 400,
      errorCode: "STYLE_PACK_INVALID_FIELD",
      userMessage: "风格包氛围层配置 atmosphere 格式不正确。",
    });
  }
  if (hasUnsafeObjectKeys(raw)) {
    throw new UiStylePackError({
      statusCode: 400,
      errorCode: "STYLE_PACK_UNSAFE_KEYS",
      userMessage: "风格包包含不安全的保留键名，已拒绝导入。",
    });
  }
  for (const key of Object.keys(raw)) {
    if (!ALLOWED_ATMOSPHERE_KEYS.has(key)) {
      throw new UiStylePackError({
        statusCode: 400,
        errorCode: "STYLE_PACK_FORBIDDEN_KEY",
        userMessage: `风格包氛围层包含不允许的字段「${key}」，不支持自定义 CSS、脚本或毛玻璃属性。`,
      });
    }
  }

  const normalized: UiStylePackAtmosphere = {};
  if (raw.elevationStyle !== undefined && raw.elevationStyle !== null) {
    if (
      typeof raw.elevationStyle !== "string"
      || !ALLOWED_ELEVATION_STYLES.has(raw.elevationStyle as UiStylePackElevationStyle)
    ) {
      throw new UiStylePackError({
        statusCode: 400,
        errorCode: "STYLE_PACK_INVALID_ENUM",
        userMessage: "海拔材质仅支持 tactile、crisp 或 soft。",
      });
    }
    normalized.elevationStyle = raw.elevationStyle as UiStylePackElevationStyle;
  }
  if (raw.contourPattern !== undefined && raw.contourPattern !== null) {
    if (
      typeof raw.contourPattern !== "string"
      || !ALLOWED_CONTOUR_PATTERNS.has(raw.contourPattern as UiStylePackContourPattern)
    ) {
      throw new UiStylePackError({
        statusCode: 400,
        errorCode: "STYLE_PACK_INVALID_ENUM",
        userMessage: "等高线纹理仅支持 none 或 subtle。",
      });
    }
    normalized.contourPattern = raw.contourPattern as UiStylePackContourPattern;
  }
  if (!isOmittedValue(raw.ambientGlow)) {
    normalized.ambientGlow = normalizeHexColor(raw.ambientGlow, "atmosphere.ambientGlow");
  }
  if (!isOmittedValue(raw.stageGradientTo)) {
    normalized.stageGradientTo = normalizeHexColor(raw.stageGradientTo, "atmosphere.stageGradientTo");
  }
  if (raw.ambientGlowOpacity !== undefined && raw.ambientGlowOpacity !== null) {
    if (
      typeof raw.ambientGlowOpacity !== "number"
      || !Number.isFinite(raw.ambientGlowOpacity)
      || raw.ambientGlowOpacity < 0
      || raw.ambientGlowOpacity > UI_STYLE_PACK_MAX_AMBIENT_GLOW_OPACITY
    ) {
      throw new UiStylePackError({
        statusCode: 400,
        errorCode: "STYLE_PACK_INVALID_FIELD",
        userMessage: "风格包顶光透明度 ambientGlowOpacity 必须是 0 到 0.18 之间的数值。",
      });
    }
    normalized.ambientGlowOpacity = raw.ambientGlowOpacity;
  }

  return Object.keys(normalized).length > 0 ? normalized : undefined;
}

/**
 * Fail-Closed 安全校验（同时兼容 schemaVersion 1 与 2）：
 * 1. 体积 ≤ 16 KB；2. 拒绝原型污染键；3. 严格版本白名单（v1 禁 v2 字段，全程禁原始 CSS/脚本/backdrop-filter）；
 * 4. 严格枚举校验；5. 严格 #RRGGBB 色值与氛围参数夹逼；6. WCAG AA 对比度检查与前景色自动纠偏。
 */
export function validateUiStylePack(
  raw: unknown,
  rawByteLength?: number,
): { pack: UiStylePack; warnings: string[] } {
  if (rawByteLength !== undefined && rawByteLength > UI_STYLE_PACK_MAX_BYTES) {
    throw new UiStylePackError({
      statusCode: 413,
      errorCode: "STYLE_PACK_TOO_LARGE",
      userMessage: "风格包体积超过 16 KB 上限，请精简后重试。",
    });
  }
  if (!isPlainObject(raw)) {
    throw new UiStylePackError({
      statusCode: 400,
      errorCode: "STYLE_PACK_INVALID_JSON",
      userMessage: "风格包格式不正确，请上传合法的 JSON 风格配置文件。",
    });
  }
  if (hasUnsafeObjectKeys(raw)) {
    throw new UiStylePackError({
      statusCode: 400,
      errorCode: "STYLE_PACK_UNSAFE_KEYS",
      userMessage: "风格包包含不安全的保留键名，已拒绝导入。",
    });
  }

  const serializedSize = Buffer.byteLength(JSON.stringify(raw), "utf8");
  if (serializedSize > UI_STYLE_PACK_MAX_BYTES) {
    throw new UiStylePackError({
      statusCode: 413,
      errorCode: "STYLE_PACK_TOO_LARGE",
      userMessage: "风格包体积超过 16 KB 上限，请精简后重试。",
    });
  }

  if (raw.schemaVersion !== 1 && raw.schemaVersion !== 2) {
    throw new UiStylePackError({
      statusCode: 400,
      errorCode: "STYLE_PACK_UNSUPPORTED_VERSION",
      userMessage: "仅支持 schemaVersion 为 1 或 2 的声明式风格包。",
    });
  }
  const schemaVersion: 1 | 2 = raw.schemaVersion;
  const allowedTopKeys = schemaVersion === 2 ? ALLOWED_TOP_KEYS_V2 : ALLOWED_TOP_KEYS_V1;
  for (const key of Object.keys(raw)) {
    if (!allowedTopKeys.has(key)) {
      throw new UiStylePackError({
        statusCode: 400,
        errorCode: "STYLE_PACK_FORBIDDEN_KEY",
        userMessage: `风格包包含不允许的字段「${key}」，不支持自定义 CSS、脚本或毛玻璃属性。`,
      });
    }
  }

  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  if (!UI_STYLE_PACK_ID_RE.test(id)) {
    throw new UiStylePackError({
      statusCode: 400,
      errorCode: "STYLE_PACK_INVALID_ID",
      userMessage: "风格包标识需为 2~48 位小写字母、数字、点、短横线或下划线。",
    });
  }
  if (OFFICIAL_UI_STYLE_PACK_ID_SET.has(id)) {
    throw new UiStylePackError({
      statusCode: 400,
      errorCode: "STYLE_PACK_RESERVED_ID",
      userMessage: "该标识为系统内置风格保留名称，请更换自定义标识。",
    });
  }

  const name = sanitizeSafeText(raw.name, "名称", 1, 24);
  const author = !isOmittedValue(raw.author)
    ? sanitizeSafeText(raw.author, "作者", 1, 32)
    : undefined;
  const description = !isOmittedValue(raw.description)
    ? sanitizeSafeText(raw.description, "简介", 1, 80)
    : undefined;

  if (typeof raw.density !== "string" || !ALLOWED_DENSITIES.has(raw.density as UiStylePackDensity)) {
    throw new UiStylePackError({
      statusCode: 400,
      errorCode: "STYLE_PACK_INVALID_ENUM",
      userMessage: "布局密度仅支持 compact、default 或 comfortable。",
    });
  }
  if (typeof raw.radius !== "string" || !ALLOWED_RADII.has(raw.radius as UiStylePackRadius)) {
    throw new UiStylePackError({
      statusCode: 400,
      errorCode: "STYLE_PACK_INVALID_ENUM",
      userMessage: "圆角风格仅支持 sharp、default、soft 或 pill。",
    });
  }
  if (typeof raw.fontPreset !== "string" || !ALLOWED_FONT_PRESETS.has(raw.fontPreset as UiStylePackFontPreset)) {
    throw new UiStylePackError({
      statusCode: 400,
      errorCode: "STYLE_PACK_INVALID_ENUM",
      userMessage: "字体方案仅支持 system-cn、editorial-serif 或 mono-tech。",
    });
  }

  if (!isPlainObject(raw.tokens)) {
    throw new UiStylePackError({
      statusCode: 400,
      errorCode: "STYLE_PACK_INVALID_PALETTE",
      userMessage: "风格包缺少 tokens.light 与 tokens.dark 色彩配置。",
    });
  }
  if (hasUnsafeObjectKeys(raw.tokens)) {
    throw new UiStylePackError({
      statusCode: 400,
      errorCode: "STYLE_PACK_UNSAFE_KEYS",
      userMessage: "风格包包含不安全的保留键名，已拒绝导入。",
    });
  }
  for (const tk of Object.keys(raw.tokens)) {
    if (tk !== "light" && tk !== "dark") {
      throw new UiStylePackError({
        statusCode: 400,
        errorCode: "STYLE_PACK_FORBIDDEN_KEY",
        userMessage: "tokens 仅允许包含 light 与 dark 两套色板。",
      });
    }
  }

  const warnings: string[] = [];
  const light = validatePalette(raw.tokens.light, schemaVersion, "浅色", warnings);
  const dark = validatePalette(raw.tokens.dark, schemaVersion, "深色", warnings);

  const basePack: UiStylePackBase = {
    id,
    name,
    ...(author ? { author } : {}),
    ...(description ? { description } : {}),
    density: raw.density as UiStylePackDensity,
    radius: raw.radius as UiStylePackRadius,
    fontPreset: raw.fontPreset as UiStylePackFontPreset,
  };

  if (schemaVersion === 1) {
    return {
      pack: {
        schemaVersion: 1,
        ...basePack,
        tokens: { light, dark },
      },
      warnings,
    };
  }

  const atmosphere = validateAtmosphere(raw.atmosphere);
  return {
    pack: {
      schemaVersion: 2,
      ...basePack,
      ...(atmosphere ? { atmosphere } : {}),
      tokens: {
        light: light as UiStylePackPaletteV2,
        dark: dark as UiStylePackPaletteV2,
      },
    },
    warnings,
  };
}

/** 向后兼容别名：保留旧调用方与测试引用。 */
export const validateUiStylePackV1 = validateUiStylePack;
