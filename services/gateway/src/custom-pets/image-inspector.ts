import { createHash } from "node:crypto";
import {
  CUSTOM_PET_MAX_FILE_BYTES,
  CustomPetError,
  type CustomPetImageFormat,
  type CustomPetImageMimeType,
  type PetAspectRatio,
} from "./types.js";

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_IMAGE_DIMENSION = 8192;

export interface InspectedPetImage {
  format: CustomPetImageFormat;
  ext: CustomPetImageFormat;
  mimeType: CustomPetImageMimeType;
  width: number;
  height: number;
  bytes: number;
  sha256: string;
  aspectRatio: PetAspectRatio;
}

/** 按真实宽高比自动判定画幅：h/w >= 1.15 判竖版，w/h >= 1.35 判横版，其余判方图。 */
export function detectPetAspectRatio(width: number, height: number): PetAspectRatio {
  if (height / width >= 1.15) return "portrait";
  if (width / height >= 1.35) return "landscape";
  return "square";
}

function looksLikeSvgOrMarkup(buffer: Buffer): boolean {
  const probe = buffer
    .subarray(0, Math.min(buffer.byteLength, 512))
    .toString("utf8")
    .replace(/^\uFEFF/, "")
    .trimStart()
    .toLowerCase();
  return (
    probe.startsWith("<svg")
    || probe.startsWith("<?xml")
    || probe.startsWith("<!doctype")
    || probe.startsWith("<html")
    || probe.startsWith("<script")
    || probe.includes("<svg")
  );
}

function parsePngDimensions(buffer: Buffer): { width: number; height: number } | null {
  if (buffer.byteLength < 24) return null;
  if (!buffer.subarray(0, 8).equals(PNG_SIGNATURE)) return null;
  if (buffer.subarray(12, 16).toString("ascii") !== "IHDR") return null;
  return {
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20),
  };
}

function parseGifDimensions(buffer: Buffer): { width: number; height: number } | null {
  if (buffer.byteLength < 10) return null;
  const header = buffer.subarray(0, 6).toString("ascii");
  if (header !== "GIF87a" && header !== "GIF89a") return null;
  return {
    width: buffer.readUInt16LE(6),
    height: buffer.readUInt16LE(8),
  };
}

function parseWebpDimensions(buffer: Buffer): { width: number; height: number } | null {
  if (buffer.byteLength < 16) return null;
  if (
    buffer.subarray(0, 4).toString("ascii") !== "RIFF"
    || buffer.subarray(8, 12).toString("ascii") !== "WEBP"
  ) {
    return null;
  }

  const chunkType = buffer.subarray(12, 16).toString("ascii");
  if (chunkType === "VP8X") {
    if (buffer.byteLength < 30) return null;
    const width = 1 + (buffer[24]! | (buffer[25]! << 8) | (buffer[26]! << 16));
    const height = 1 + (buffer[27]! | (buffer[28]! << 8) | (buffer[29]! << 16));
    return { width, height };
  }

  if (chunkType === "VP8L") {
    if (buffer.byteLength < 25 || buffer[20] !== 0x2f) return null;
    const bits = buffer.readUInt32LE(21);
    const width = (bits & 0x3fff) + 1;
    const height = ((bits >> 14) & 0x3fff) + 1;
    return { width, height };
  }

  if (chunkType === "VP8 ") {
    if (buffer.byteLength < 30) return null;
    if (buffer[23] !== 0x9d || buffer[24] !== 0x01 || buffer[25] !== 0x2a) return null;
    const width = buffer.readUInt16LE(26) & 0x3fff;
    const height = buffer.readUInt16LE(28) & 0x3fff;
    return { width, height };
  }

  return null;
}

/**
 * 纯 Buffer 零依赖图片魔数与尺寸校验：仅放行 PNG/GIF/WebP，显式拒 SVG/XML/HTML。
 */
export function inspectPetImage(buffer: Buffer): InspectedPetImage {
  if (buffer.byteLength === 0) {
    throw new CustomPetError(400, "custom_pet_empty_image", "图片内容不能为空");
  }
  if (buffer.byteLength > CUSTOM_PET_MAX_FILE_BYTES) {
    throw new CustomPetError(
      413,
      "custom_pet_file_too_large",
      `单张图片不能超过 ${Math.floor(CUSTOM_PET_MAX_FILE_BYTES / (1024 * 1024))} MB`,
    );
  }

  if (looksLikeSvgOrMarkup(buffer)) {
    throw new CustomPetError(
      415,
      "custom_pet_svg_forbidden",
      "不支持 SVG/XML/HTML 文件，请上传透明底 WebP、PNG 或 GIF 图片",
    );
  }

  let format: CustomPetImageFormat | null = null;
  let mimeType: CustomPetImageMimeType | null = null;
  let dimensions: { width: number; height: number } | null = null;

  const png = parsePngDimensions(buffer);
  if (png) {
    format = "png";
    mimeType = "image/png";
    dimensions = png;
  } else {
    const gif = parseGifDimensions(buffer);
    if (gif) {
      format = "gif";
      mimeType = "image/gif";
      dimensions = gif;
    } else {
      const webp = parseWebpDimensions(buffer);
      if (webp) {
        format = "webp";
        mimeType = "image/webp";
        dimensions = webp;
      }
    }
  }

  if (!format || !mimeType || !dimensions) {
    throw new CustomPetError(
      415,
      "custom_pet_unsupported_image_type",
      "仅支持有效的 WebP、PNG 或 GIF 图片文件",
    );
  }

  const { width, height } = dimensions;
  if (
    !Number.isInteger(width)
    || !Number.isInteger(height)
    || width <= 0
    || height <= 0
    || width > MAX_IMAGE_DIMENSION
    || height > MAX_IMAGE_DIMENSION
  ) {
    throw new CustomPetError(400, "custom_pet_invalid_image", "图片尺寸非法或超出安全上限");
  }

  const sha256 = createHash("sha256").update(buffer).digest("hex");
  return {
    format,
    ext: format,
    mimeType,
    width,
    height,
    bytes: buffer.byteLength,
    sha256,
    aspectRatio: detectPetAspectRatio(width, height),
  };
}
