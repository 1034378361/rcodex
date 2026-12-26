export const CUSTOM_PET_STATES = [
  "idle",
  "completed",
  "approval",
  "failed",
  "running",
  "sleep",
  "thinking",
  "burst",
] as const;

export type CustomPetState = (typeof CUSTOM_PET_STATES)[number];

export const CUSTOM_PET_ASPECT_RATIOS = ["square", "landscape", "portrait"] as const;
export type PetAspectRatio = (typeof CUSTOM_PET_ASPECT_RATIOS)[number];

export type CustomPetImageFormat = "webp" | "png" | "gif";
export type CustomPetImageMimeType = "image/webp" | "image/png" | "image/gif";

export const CUSTOM_PET_PLUGIN_ID = "rcodex.cowgirl-pet";
export const CUSTOM_PET_DEFAULT_CHARACTER = "classic";

export const CUSTOM_PET_MAX_COUNT = 12;
export const CUSTOM_PET_MAX_FILE_BYTES = 2 * 1024 * 1024;
export const CUSTOM_PET_MAX_PET_BYTES = 10 * 1024 * 1024;
export const CUSTOM_PET_MAX_ZIP_BYTES = 10 * 1024 * 1024;
export const CUSTOM_PET_MAX_ZIP_UNCOMPRESSED_BYTES = 12 * 1024 * 1024;
export const CUSTOM_PET_MAX_ZIP_FILES = 24;
export const CUSTOM_PET_MAX_MANIFEST_BYTES = 64 * 1024;
export const CUSTOM_PET_PATCH_MAX_JSON_BYTES = 16 * 1024;
export const CUSTOM_PET_MAX_NAME_LENGTH = 24;
export const CUSTOM_PET_MAX_BUBBLES_PER_STATE = 4;
export const CUSTOM_PET_MAX_BUBBLE_LENGTH = 24;

export const CUSTOM_PET_ID_RE = /^custom-[a-z0-9]{8,12}$/;
export const CUSTOM_PET_FILE_RE =
  /^(idle|completed|approval|failed|running|sleep|thinking|burst)\.(webp|png|gif)$/;

const CUSTOM_PET_STATE_SET = new Set<string>(CUSTOM_PET_STATES);
const CUSTOM_PET_ASPECT_RATIO_SET = new Set<string>(CUSTOM_PET_ASPECT_RATIOS);

export interface CustomPetStateAsset {
  file: string;
  mimeType: CustomPetImageMimeType;
  bytes: number;
  width: number;
  height: number;
  sha256: string;
}

export interface CustomPetRecord {
  id: string;
  name: string;
  aspectRatio: PetAspectRatio;
  aspectRatioLocked?: boolean;
  states: Partial<Record<CustomPetState, CustomPetStateAsset>>;
  bubbles?: Partial<Record<CustomPetState, string[]>>;
  totalBytes: number;
  createdAt: string;
  updatedAt: string;
}

export interface CustomPetStateView {
  file: string;
  mimeType: CustomPetImageMimeType;
  bytes: number;
  width: number;
  height: number;
  version: string;
  assetUrl: string;
  fallback: boolean;
  bubbles?: string[];
}

export interface CustomPetView {
  id: string;
  name: string;
  aspectRatio: PetAspectRatio;
  aspectRatioLocked: boolean;
  totalBytes: number;
  stateCount: number;
  states: Record<CustomPetState, CustomPetStateView>;
  bubbles: Partial<Record<CustomPetState, string[]>>;
  idleUrl: string;
  createdAt: string;
  updatedAt: string;
}

export interface CustomPetAssetResult {
  contentType: CustomPetImageMimeType;
  data: Buffer;
  etag: string;
}

export class CustomPetError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "CustomPetError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export function isCustomPetState(value: string): value is CustomPetState {
  return CUSTOM_PET_STATE_SET.has(value);
}

export function isPetAspectRatio(value: unknown): value is PetAspectRatio {
  return typeof value === "string" && CUSTOM_PET_ASPECT_RATIO_SET.has(value);
}

/** 校验并裁剪角色名称（1~24 字符）。 */
export function sanitizeCustomPetName(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new CustomPetError(400, "custom_pet_invalid_name", "宠物名称必须为 1~24 个字符");
  }
  const trimmed = raw.trim().replace(/\s+/g, " ");
  const chars = Array.from(trimmed);
  if (chars.length === 0 || chars.length > CUSTOM_PET_MAX_NAME_LENGTH) {
    throw new CustomPetError(
      400,
      "custom_pet_invalid_name",
      `宠物名称必须为 1~${CUSTOM_PET_MAX_NAME_LENGTH} 个字符`,
    );
  }
  return trimmed;
}

/** 校验并清洗状态气泡语录（每态最多 4 条，每条不超过 24 字）。 */
export function sanitizeCustomPetBubbles(
  raw: unknown,
): Partial<Record<CustomPetState, string[]>> {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new CustomPetError(400, "custom_pet_invalid_bubbles", "bubbles 必须为对象");
  }
  const result: Partial<Record<CustomPetState, string[]>> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!isCustomPetState(key)) {
      throw new CustomPetError(400, "custom_pet_invalid_bubbles", `bubbles 包含不支持的状态: ${key}`);
    }
    if (value === undefined || value === null) continue;
    if (!Array.isArray(value)) {
      throw new CustomPetError(
        400,
        "custom_pet_invalid_bubbles",
        `bubbles.${key} 必须为字符串数组`,
      );
    }
    if (value.length > CUSTOM_PET_MAX_BUBBLES_PER_STATE) {
      throw new CustomPetError(
        400,
        "custom_pet_invalid_bubbles",
        `bubbles.${key} 最多包含 ${CUSTOM_PET_MAX_BUBBLES_PER_STATE} 条语录`,
      );
    }
    const cleaned: string[] = [];
    for (const item of value) {
      if (typeof item !== "string") {
        throw new CustomPetError(
          400,
          "custom_pet_invalid_bubbles",
          `bubbles.${key} 语录必须为字符串`,
        );
      }
      const text = item.trim();
      if (!text) continue;
      if (Array.from(text).length > CUSTOM_PET_MAX_BUBBLE_LENGTH) {
        throw new CustomPetError(
          400,
          "custom_pet_invalid_bubbles",
          `bubbles.${key} 单条语录不能超过 ${CUSTOM_PET_MAX_BUBBLE_LENGTH} 字`,
        );
      }
      cleaned.push(text);
    }
    if (cleaned.length > 0) {
      result[key] = cleaned;
    }
  }
  return result;
}
