import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { hasUnsafeObjectKeys, isPlainObject } from "./office/office-types.js";

export const UI_STYLE_PACKS_FILE_NAME = "ui-style-packs.json";
export const UI_STYLE_PACKS_MAX_COUNT = 16;
export const UI_STYLE_PACK_MAX_BYTES = 16 * 1024;
export const UI_STYLE_PACK_ID_RE = /^[a-z0-9][a-z0-9._-]{1,47}$/;

/** 官方内置风格包 ID（允许激活但不可覆盖或删除）。 */
export const OFFICIAL_UI_STYLE_PACK_IDS = [
  "default",
  "warm-paper",
  "geek-deep-space",
  "high-contrast",
] as const;

const OFFICIAL_UI_STYLE_PACK_ID_SET = new Set<string>(OFFICIAL_UI_STYLE_PACK_IDS);

export type UiStylePackDensity = "compact" | "default" | "comfortable";
export type UiStylePackRadius = "sharp" | "default" | "soft" | "pill";
export type UiStylePackFontPreset = "system-cn" | "editorial-serif" | "mono-tech";

const ALLOWED_DENSITIES = new Set<UiStylePackDensity>(["compact", "default", "comfortable"]);
const ALLOWED_RADII = new Set<UiStylePackRadius>(["sharp", "default", "soft", "pill"]);
const ALLOWED_FONT_PRESETS = new Set<UiStylePackFontPreset>(["system-cn", "editorial-serif", "mono-tech"]);

const ALLOWED_TOP_KEYS = new Set([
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

const ALLOWED_PALETTE_KEYS = new Set([
  "background",
  "surface",
  "surfaceMuted",
  "foreground",
  "foregroundMuted",
  "primary",
  "primaryForeground",
  "border",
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

export interface UiStylePackV1 {
  schemaVersion: 1;
  id: string;
  name: string;
  author?: string;
  description?: string;
  density: UiStylePackDensity;
  radius: UiStylePackRadius;
  fontPreset: UiStylePackFontPreset;
  tokens: {
    light: UiStylePackPalette;
    dark: UiStylePackPalette;
  };
}

interface UiStylePacksDocument {
  schemaVersion: 1;
  activePackId: string;
  customPacks: UiStylePackV1[];
  updatedAt: string;
}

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

function relativeLuminance(hex: string): number {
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

function pickContrastForeground(bgHex: string): string {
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

function validatePalette(
  raw: unknown,
  modeLabel: "浅色" | "深色",
  warnings: string[],
): UiStylePackPalette {
  if (!isPlainObject(raw)) {
    throw new UiStylePackError({
      statusCode: 400,
      errorCode: "STYLE_PACK_INVALID_PALETTE",
      userMessage: `风格包缺少完整的${modeLabel}色板配置。`,
    });
  }
  for (const key of Object.keys(raw)) {
    if (!ALLOWED_PALETTE_KEYS.has(key)) {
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

  let primaryForeground: string;
  if (raw.primaryForeground !== undefined && raw.primaryForeground !== null && String(raw.primaryForeground).trim() !== "") {
    const candidate = normalizeHexColor(raw.primaryForeground, `${modeLabel}.primaryForeground`);
    if (contrastRatio(candidate, primary) < 4.5) {
      primaryForeground = pickContrastForeground(primary);
      warnings.push(`${modeLabel}主题主按钮文字对比度不足，已自动调整为高对比度文字色。`);
    } else {
      primaryForeground = candidate;
    }
  } else {
    primaryForeground = pickContrastForeground(primary);
  }

  if (contrastRatio(foreground, background) < 4.5) {
    warnings.push(`${modeLabel}主题主文字与页面背景对比度偏低，建议适当加深或提亮文字色。`);
  }
  if (contrastRatio(foreground, surface) < 4.5) {
    warnings.push(`${modeLabel}主题主文字与卡片底色对比度偏低，可能影响阅读清晰度。`);
  }
  if (contrastRatio(foregroundMuted, background) < 3.0) {
    warnings.push(`${modeLabel}主题次要文字与页面背景对比度偏低。`);
  }

  return {
    background,
    surface,
    surfaceMuted,
    foreground,
    foregroundMuted,
    primary,
    primaryForeground,
    border,
  };
}

/**
 * 六道 Fail-Closed 安全校验：
 * 1. 体积 ≤ 16 KB；2. 拒绝原型污染键；3. 严格 schemaVersion=1 与字段白名单（禁原始 CSS/脚本/backdrop-filter）；
 * 4. 严格枚举（density/radius/fontPreset）；5. 严格 #RRGGBB 色值（禁 url()/expression()）；
 * 6. WCAG AA 4 组对比度检查与 primaryForeground 自动纠偏。
 */
export function validateUiStylePackV1(
  raw: unknown,
  rawByteLength?: number,
): { pack: UiStylePackV1; warnings: string[] } {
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

  for (const key of Object.keys(raw)) {
    if (!ALLOWED_TOP_KEYS.has(key)) {
      throw new UiStylePackError({
        statusCode: 400,
        errorCode: "STYLE_PACK_FORBIDDEN_KEY",
        userMessage: `风格包包含不允许的字段「${key}」，不支持自定义 CSS、脚本或毛玻璃属性。`,
      });
    }
  }

  if (raw.schemaVersion !== 1) {
    throw new UiStylePackError({
      statusCode: 400,
      errorCode: "STYLE_PACK_UNSUPPORTED_VERSION",
      userMessage: "仅支持 schemaVersion 为 1 的声明式风格包。",
    });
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
  const author = raw.author !== undefined && raw.author !== null && String(raw.author).trim() !== ""
    ? sanitizeSafeText(raw.author, "作者", 1, 32)
    : undefined;
  const description = raw.description !== undefined && raw.description !== null && String(raw.description).trim() !== ""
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
  const light = validatePalette(raw.tokens.light, "浅色", warnings);
  const dark = validatePalette(raw.tokens.dark, "深色", warnings);

  return {
    pack: {
      schemaVersion: 1,
      id,
      name,
      ...(author ? { author } : {}),
      ...(description ? { description } : {}),
      density: raw.density as UiStylePackDensity,
      radius: raw.radius as UiStylePackRadius,
      fontPreset: raw.fontPreset as UiStylePackFontPreset,
      tokens: { light, dark },
    },
    warnings,
  };
}

/**
 * 平台通用声明式 UI 风格包独立存储（`<dataDir>/ui-style-packs.json`，权限 `0o600`）：
 * - 与办公模式完全解耦，研发与办公模式共用；
 * - 串行队列 + 原子写盘，上限 16 个自定义风格包、单包 ≤ 16 KB。
 */
export class UiStylePacksStore {
  readonly filePath: string;
  private writeQueue: Promise<unknown> = Promise.resolve();

  constructor(dataDir: string) {
    this.filePath = path.join(path.resolve(dataDir), UI_STYLE_PACKS_FILE_NAME);
  }

  private runSerialized<T>(task: () => Promise<T>): Promise<T> {
    const next = this.writeQueue.then(task, task);
    this.writeQueue = next.then(() => undefined, () => undefined);
    return next;
  }

  private async readDocument(): Promise<UiStylePacksDocument> {
    try {
      const raw = await fs.readFile(this.filePath, "utf8");
      const parsed = JSON.parse(raw) as Partial<UiStylePacksDocument>;
      const validPacks: UiStylePackV1[] = [];
      if (Array.isArray(parsed.customPacks)) {
        for (const item of parsed.customPacks.slice(0, UI_STYLE_PACKS_MAX_COUNT)) {
          try {
            validPacks.push(validateUiStylePackV1(item).pack);
          } catch {
            // 忽略异常条目，确保损坏单条不拖垮启动
          }
        }
      }
      const rawActive = typeof parsed.activePackId === "string" ? parsed.activePackId.trim() : "default";
      const activeValid = OFFICIAL_UI_STYLE_PACK_ID_SET.has(rawActive)
        || validPacks.some((p) => p.id === rawActive);
      return {
        schemaVersion: 1,
        activePackId: activeValid ? rawActive : "default",
        customPacks: validPacks,
        updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : new Date().toISOString(),
      };
    } catch {
      return {
        schemaVersion: 1,
        activePackId: "default",
        customPacks: [],
        updatedAt: new Date().toISOString(),
      };
    }
  }

  private async writeDocument(doc: UiStylePacksDocument): Promise<void> {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    const tmpPath = `${this.filePath}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
    await fs.writeFile(tmpPath, JSON.stringify(doc, null, 2), { mode: 0o600 });
    await fs.rename(tmpPath, this.filePath);
    await fs.chmod(this.filePath, 0o600).catch(() => undefined);
  }

  async list(): Promise<{
    activePackId: string;
    customPacks: UiStylePackV1[];
    maxCustomPacks: number;
  }> {
    const doc = await this.readDocument();
    return {
      activePackId: doc.activePackId,
      customPacks: doc.customPacks,
      maxCustomPacks: UI_STYLE_PACKS_MAX_COUNT,
    };
  }

  async importPack(
    rawPack: unknown,
    rawByteLength?: number,
  ): Promise<{ pack: UiStylePackV1; warnings: string[]; activePackId: string }> {
    const { pack, warnings } = validateUiStylePackV1(rawPack, rawByteLength);
    return this.runSerialized(async () => {
      const doc = await this.readDocument();
      const idx = doc.customPacks.findIndex((p) => p.id === pack.id);
      if (idx < 0 && doc.customPacks.length >= UI_STYLE_PACKS_MAX_COUNT) {
        throw new UiStylePackError({
          statusCode: 409,
          errorCode: "STYLE_PACKS_LIMIT",
          userMessage: `最多可保存 ${UI_STYLE_PACKS_MAX_COUNT} 个自定义风格包，请先删除不常用的风格包。`,
        });
      }
      const nextPacks = [...doc.customPacks];
      if (idx >= 0) {
        nextPacks[idx] = pack;
      } else {
        nextPacks.push(pack);
      }
      const nextDoc: UiStylePacksDocument = {
        schemaVersion: 1,
        activePackId: doc.activePackId,
        customPacks: nextPacks,
        updatedAt: new Date().toISOString(),
      };
      await this.writeDocument(nextDoc);
      return { pack, warnings, activePackId: nextDoc.activePackId };
    });
  }

  async setActivePack(packId: unknown): Promise<{ activePackId: string }> {
    const id = typeof packId === "string" ? packId.trim() : "";
    if (!id) {
      throw new UiStylePackError({
        statusCode: 400,
        errorCode: "STYLE_PACK_INVALID_ID",
        userMessage: "请指定要启用的风格包标识。",
      });
    }
    return this.runSerialized(async () => {
      const doc = await this.readDocument();
      const exists = OFFICIAL_UI_STYLE_PACK_ID_SET.has(id) || doc.customPacks.some((p) => p.id === id);
      if (!exists) {
        throw new UiStylePackError({
          statusCode: 404,
          errorCode: "STYLE_PACK_NOT_FOUND",
          userMessage: "未找到对应的风格包，可能已被移除。",
        });
      }
      const nextDoc: UiStylePacksDocument = {
        ...doc,
        activePackId: id,
        updatedAt: new Date().toISOString(),
      };
      await this.writeDocument(nextDoc);
      return { activePackId: id };
    });
  }

  async deletePack(packId: string): Promise<{ deletedId: string; activePackId: string }> {
    const id = packId.trim();
    if (!id || OFFICIAL_UI_STYLE_PACK_ID_SET.has(id)) {
      throw new UiStylePackError({
        statusCode: 400,
        errorCode: "STYLE_PACK_CANNOT_DELETE_BUILTIN",
        userMessage: "系统内置风格包不可删除。",
      });
    }
    return this.runSerialized(async () => {
      const doc = await this.readDocument();
      const exists = doc.customPacks.some((p) => p.id === id);
      if (!exists) {
        throw new UiStylePackError({
          statusCode: 404,
          errorCode: "STYLE_PACK_NOT_FOUND",
          userMessage: "未找到要删除的自定义风格包。",
        });
      }
      const nextPacks = doc.customPacks.filter((p) => p.id !== id);
      const nextActive = doc.activePackId === id ? "default" : doc.activePackId;
      const nextDoc: UiStylePacksDocument = {
        schemaVersion: 1,
        activePackId: nextActive,
        customPacks: nextPacks,
        updatedAt: new Date().toISOString(),
      };
      await this.writeDocument(nextDoc);
      return { deletedId: id, activePackId: nextActive };
    });
  }
}
