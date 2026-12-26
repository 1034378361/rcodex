import path from "node:path";
import JSZip from "jszip";
import { inspectPetImage, type InspectedPetImage } from "./image-inspector.js";
import {
  CUSTOM_PET_MAX_FILE_BYTES,
  CUSTOM_PET_MAX_MANIFEST_BYTES,
  CUSTOM_PET_MAX_PET_BYTES,
  CUSTOM_PET_MAX_ZIP_BYTES,
  CUSTOM_PET_MAX_ZIP_FILES,
  CUSTOM_PET_MAX_ZIP_UNCOMPRESSED_BYTES,
  CUSTOM_PET_STATES,
  CustomPetError,
  isCustomPetState,
  isPetAspectRatio,
  sanitizeCustomPetBubbles,
  sanitizeCustomPetName,
  type CustomPetState,
  type PetAspectRatio,
} from "./types.js";

const UNIX_MODE_TYPE_MASK = 0o170000;
const UNIX_MODE_SYMLINK = 0o120000;
const IGNORED_FILENAMES = new Set([".ds_store", "thumbs.db", "desktop.ini"]);

export interface ParsedZipPetState {
  buffer: Buffer;
  meta: InspectedPetImage;
}

export interface ParsedCustomPetZip {
  name: string;
  aspectRatio: PetAspectRatio;
  aspectRatioLocked: boolean;
  bubbles: Partial<Record<CustomPetState, string[]>>;
  states: Partial<Record<CustomPetState, ParsedZipPetState>>;
  matchedStates: CustomPetState[];
  fallbackStates: CustomPetState[];
  skippedFiles: string[];
}

function assertSafeZipEntry(entry: JSZip.JSZipObject): string[] {
  const rawName = entry.name;
  if (!rawName || rawName.includes("\0")) {
    throw new CustomPetError(400, "custom_pet_zip_unsafe_path", "ZIP 包含非法空路径或控制字符");
  }
  if (
    rawName.startsWith("/")
    || rawName.startsWith("\\")
    || rawName.includes("\\")
    || /^[A-Za-z]:/.test(rawName)
  ) {
    throw new CustomPetError(400, "custom_pet_zip_unsafe_path", `ZIP 路径不安全: ${rawName}`);
  }
  const unixPermissions = (entry as { unixPermissions?: number | null }).unixPermissions;
  if (
    typeof unixPermissions === "number"
    && (unixPermissions & UNIX_MODE_TYPE_MASK) === UNIX_MODE_SYMLINK
  ) {
    throw new CustomPetError(
      400,
      "custom_pet_zip_unsafe_path",
      `ZIP 禁止包含符号链接: ${rawName}`,
    );
  }
  const trimmed = rawName.replace(/\/+$/, "");
  const segments = trimmed.split("/").filter(Boolean);
  if (segments.some((seg) => seg === "." || seg === "..")) {
    throw new CustomPetError(400, "custom_pet_zip_unsafe_path", `ZIP 包含路径穿越段: ${rawName}`);
  }
  return segments;
}

function isIgnoredEntry(segments: string[]): boolean {
  if (segments.length === 0) return true;
  if (segments[0] === "__MACOSX") return true;
  const leaf = segments[segments.length - 1]!.toLowerCase();
  return IGNORED_FILENAMES.has(leaf) || leaf.startsWith("._");
}

/** 流式读取单个 ZIP 条目并严格限制单文件体积与全局累计解压字节，防御解压炸弹。 */
async function readZipEntryBounded(
  entry: JSZip.JSZipObject,
  maxEntryBytes: number,
  budget: { remaining: number },
): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let entryBytes = 0;
    let settled = false;
    const stream = entry.nodeStream("nodebuffer");

    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      stream.pause();
      (stream as NodeJS.ReadableStream & { destroy?: () => void }).destroy?.();
      reject(error);
    };

    stream.on("data", (chunk: Buffer) => {
      if (settled) return;
      entryBytes += chunk.byteLength;
      budget.remaining -= chunk.byteLength;
      if (budget.remaining < 0) {
        fail(
          new CustomPetError(
            413,
            "custom_pet_zip_too_large",
            `ZIP 解压总大小超过 ${Math.floor(CUSTOM_PET_MAX_ZIP_UNCOMPRESSED_BYTES / (1024 * 1024))} MB 上限`,
          ),
        );
        return;
      }
      if (entryBytes > maxEntryBytes) {
        fail(
          new CustomPetError(
            413,
            "custom_pet_file_too_large",
            `ZIP 内文件 ${entry.name} 超出单文件体积上限`,
          ),
        );
        return;
      }
      chunks.push(chunk);
    });

    stream.on("error", (err) => {
      fail(new CustomPetError(400, "custom_pet_invalid_zip", `ZIP 解压失败: ${err.message}`));
    });

    stream.on("end", () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks));
    });
  });
}

function deriveNameFromZipFilename(filename?: string): string {
  const base = path.basename(filename || "自定义宠物", path.extname(filename || "")).trim();
  const cleaned = Array.from(base.replace(/\s+/g, " ")).slice(0, 24).join("").trim();
  return cleaned || "自定义宠物";
}

function parsePetManifestJson(raw: Buffer): {
  name?: string;
  aspectRatio?: PetAspectRatio;
  bubbles: Partial<Record<CustomPetState, string[]>>;
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.toString("utf8"));
  } catch {
    throw new CustomPetError(400, "custom_pet_invalid_manifest", "pet.json 不是合法 JSON");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new CustomPetError(400, "custom_pet_invalid_manifest", "pet.json 顶层必须为对象");
  }
  const obj = parsed as Record<string, unknown>;
  if (obj.schemaVersion !== 1) {
    throw new CustomPetError(
      400,
      "custom_pet_invalid_manifest",
      "pet.json 的 schemaVersion 必须为 1",
    );
  }
  const name = obj.name !== undefined ? sanitizeCustomPetName(obj.name) : undefined;
  let aspectRatio: PetAspectRatio | undefined;
  if (obj.aspectRatio !== undefined) {
    if (!isPetAspectRatio(obj.aspectRatio)) {
      throw new CustomPetError(
        400,
        "custom_pet_invalid_manifest",
        "pet.json 的 aspectRatio 仅支持 square / landscape / portrait",
      );
    }
    aspectRatio = obj.aspectRatio;
  }
  const bubbles = sanitizeCustomPetBubbles(obj.bubbles);
  return { name, aspectRatio, bubbles };
}

/** 解析并校验自定义宠物 ZIP 包，全部通过后返回待原子落盘的内存资产。 */
export async function parseCustomPetZip(
  zipBuffer: Buffer,
  options: { overrideName?: string; originalFilename?: string } = {},
): Promise<ParsedCustomPetZip> {
  if (zipBuffer.byteLength === 0) {
    throw new CustomPetError(400, "custom_pet_invalid_zip", "ZIP 文件不能为空");
  }
  if (zipBuffer.byteLength > CUSTOM_PET_MAX_ZIP_BYTES) {
    throw new CustomPetError(
      413,
      "custom_pet_zip_too_large",
      `ZIP 原包不能超过 ${Math.floor(CUSTOM_PET_MAX_ZIP_BYTES / (1024 * 1024))} MB`,
    );
  }

  let archive: JSZip;
  try {
    archive = await JSZip.loadAsync(zipBuffer);
  } catch {
    throw new CustomPetError(400, "custom_pet_invalid_zip", "无法解析 ZIP 压缩包");
  }

  const candidateFiles: Array<{ entry: JSZip.JSZipObject; segments: string[] }> = [];
  for (const entry of Object.values(archive.files)) {
    const segments = assertSafeZipEntry(entry);
    if (entry.dir || isIgnoredEntry(segments)) continue;
    candidateFiles.push({ entry, segments });
  }

  if (candidateFiles.length === 0) {
    throw new CustomPetError(400, "custom_pet_invalid_zip", "ZIP 压缩包内无有效文件");
  }
  if (candidateFiles.length > CUSTOM_PET_MAX_ZIP_FILES) {
    throw new CustomPetError(
      400,
      "custom_pet_zip_too_many_files",
      `ZIP 内有效文件数不能超过 ${CUSTOM_PET_MAX_ZIP_FILES} 个`,
    );
  }

  // 若全部有效文件共享单一顶层目录，则自动剥离该顶层目录。
  const sharedTopDir =
    candidateFiles.every((item) => item.segments.length >= 2)
    && candidateFiles.every((item) => item.segments[0] === candidateFiles[0]!.segments[0])
      ? candidateFiles[0]!.segments[0]
      : null;

  const budget = { remaining: CUSTOM_PET_MAX_ZIP_UNCOMPRESSED_BYTES };
  const skippedFiles: string[] = [];
  const states: Partial<Record<CustomPetState, ParsedZipPetState>> = {};
  let manifestData: ReturnType<typeof parsePetManifestJson> | null = null;
  let totalImageBytes = 0;

  for (const { entry, segments } of candidateFiles) {
    const normalizedSegments = sharedTopDir ? segments.slice(1) : segments;
    const relPath = normalizedSegments.join("/");
    if (normalizedSegments.length !== 1) {
      skippedFiles.push(relPath);
      continue;
    }

    const fileName = normalizedSegments[0]!;
    const lowerName = fileName.toLowerCase();

    if (lowerName === "pet.json") {
      const manifestBuf = await readZipEntryBounded(entry, CUSTOM_PET_MAX_MANIFEST_BYTES, budget);
      manifestData = parsePetManifestJson(manifestBuf);
      continue;
    }

    const ext = path.extname(lowerName);
    const stem = path.basename(lowerName, ext);
    if (ext === ".svg") {
      throw new CustomPetError(
        415,
        "custom_pet_svg_forbidden",
        `ZIP 内禁止包含 SVG 文件: ${fileName}`,
      );
    }

    if (!isCustomPetState(stem) || (ext !== ".webp" && ext !== ".png" && ext !== ".gif")) {
      skippedFiles.push(relPath);
      continue;
    }

    if (states[stem]) {
      skippedFiles.push(relPath);
      continue;
    }

    const imageBuf = await readZipEntryBounded(entry, CUSTOM_PET_MAX_FILE_BYTES, budget);
    const meta = inspectPetImage(imageBuf);
    totalImageBytes += meta.bytes;
    if (totalImageBytes > CUSTOM_PET_MAX_PET_BYTES) {
      throw new CustomPetError(
        413,
        "custom_pet_size_exceeded",
        `单角色图片总大小不能超过 ${Math.floor(CUSTOM_PET_MAX_PET_BYTES / (1024 * 1024))} MB`,
      );
    }
    states[stem] = { buffer: imageBuf, meta };
  }

  const idleState = states.idle;
  if (!idleState) {
    throw new CustomPetError(400, "custom_pet_missing_idle", "ZIP 宠物包必须包含 idle 待机图");
  }

  const name = options.overrideName?.trim()
    ? sanitizeCustomPetName(options.overrideName)
    : (manifestData?.name ?? deriveNameFromZipFilename(options.originalFilename));

  const aspectRatioLocked = Boolean(manifestData?.aspectRatio);
  const aspectRatio = manifestData?.aspectRatio ?? idleState.meta.aspectRatio;
  const matchedStates = CUSTOM_PET_STATES.filter((state) => Boolean(states[state]));
  const fallbackStates = CUSTOM_PET_STATES.filter((state) => !states[state]);

  return {
    name,
    aspectRatio,
    aspectRatioLocked,
    bubbles: manifestData?.bubbles ?? {},
    states,
    matchedStates,
    fallbackStates,
    skippedFiles,
  };
}
