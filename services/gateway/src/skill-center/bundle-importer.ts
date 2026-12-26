import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import { createGunzip } from "node:zlib";
import JSZip from "jszip";
import { SkillCenterActionError } from "./types.js";

export const SKILL_BUNDLE_MAX_ARCHIVE_BYTES = 10 * 1024 * 1024;
export const SKILL_BUNDLE_MAX_JSON_BODY_BYTES = 28 * 1024 * 1024;
export const SKILL_BUNDLE_MAX_TOTAL_BYTES = 20 * 1024 * 1024;
export const SKILL_BUNDLE_MAX_FILE_BYTES = 2 * 1024 * 1024;
export const SKILL_BUNDLE_MAX_FILES = 100;
export const SKILL_BUNDLE_MAX_ARCHIVE_ENTRIES = 2048;
export const SKILL_BUNDLE_MAX_DEPTH = 8;
export const SKILL_BUNDLE_MAX_PATH_LENGTH = 200;

const PREVIEW_TTL_MS = 10 * 60 * 1000;
const PREVIEW_MAX_ENTRIES = 16;
const PREVIEW_MAX_TOTAL_BYTES = 64 * 1024 * 1024;

const SCRIPT_EXTENSION_RE = /\.(?:py|sh|bash|js|mjs|cjs|ts|ps1|bat|cmd)$/i;
const FORBIDDEN_BINARY_EXT_RE = /\.(?:exe|dll|so(?:\.\d+)*|dylib|wasm|node|msi|dmg|apk|ipa)$/i;
const FORBIDDEN_BINARY_MAGIC_RE = /^(?:7f454c46|4d5a|feedfa(?:ce|cf)|(?:ce|cf)faedfe|cafebabe|bebafeca|0061736d)/i;
const WINDOWS_RESERVED_NAME_RE = /^(?:con|aux|prn|nul|com\d|lpt\d)(?:\.|$)/i;
const PRIVATE_SENSITIVE_NAME_RE = /^(?:\.env.*|secret-store.*|secrets\.json)$/i;

const SECRET_PATTERN =
  /(?:sk-|ghp_|github_pat_|npm_|AIza|AKIA)[\w-]{12,}|Bearer\s+[A-Za-z0-9._~+/=-]{8,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:password|api[_-]?key|secret|token)["']?\s*[:=]\s*["']?[\w./+-]{8,}/gi;

const RISK_RULES: ReadonlyArray<readonly [string, RegExp, string]> = [
  [
    "remote_pipe_exec",
    /\b(?:curl|wget)\b[^|]{0,1024}\|\s*(?:sudo\s+)?(?:ba)?sh\b|\b(?:iex|Invoke-Expression)\b/i,
    "下载并执行外部命令",
  ],
  [
    "destructive_fs",
    /\brm\s+-[\w-]*r[\w-]*\s+[/~]|chmod\s+777/i,
    "可能破坏文件或放宽权限",
  ],
  [
    "sensitive_path_access",
    /\.(?:ssh|aws)\b|\.env\b|secret-store/i,
    "访问敏感路径",
  ],
  [
    "dynamic_code_exec",
    /\beval\s*\(|new\s+Function\s*\(|os\.system|subprocess/i,
    "动态执行代码或外部子进程",
  ],
  [
    "child_process_spawn",
    /child_process|\b(?:spawn|execFile|execSync)\s*\(/i,
    "创建子进程",
  ],
  [
    "svg_active_script",
    /<script|\bon\w+\s*=|javascript:/i,
    "SVG 含活动内容",
  ],
];

export interface SkillBundleFileEntry {
  path: string;
  bytes: number;
  isEntry: boolean;
  isScript: boolean;
  isText: boolean;
}

export interface SkillBundleRiskFlag {
  code: string;
  level: "high" | "medium";
  file: string;
  line: number;
  snippet: string;
  reason: string;
}

export interface ParsedSkillBundle {
  files: Map<string, Buffer>;
  fileEntries: SkillBundleFileEntry[];
  totalBytes: number;
  scriptCount: number;
  skippedJunkCount: number;
  suggestedId: string;
  name: string;
  description: string;
  markdown: string;
  riskFlags: SkillBundleRiskFlag[];
  requiresRiskAck: boolean;
  riskAckToken?: string;
}

export interface CachedSkillBundlePreview {
  previewToken: string;
  createdAtMs: number;
  expiresAtMs: number;
  committing?: boolean;
  parsed: ParsedSkillBundle;
}

export interface FolderUploadFileInput {
  path: string;
  contentBase64: string;
}

export function normalizeBundleSkillId(raw: string, fallbackPrefix = "skill"): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  if (/^[a-z0-9][a-z0-9_-]{0,63}$/.test(cleaned)) return cleaned;
  return `${fallbackPrefix}-${randomUUID().slice(0, 8)}`;
}

/** 过滤系统/构建垃圾文件（静默跳过并计入 skippedJunkCount）。 */
function isJunkPath(rawPath: string): boolean {
  const normalized = rawPath.replaceAll("\\", "/").replace(/^\/+/, "");
  const segments = normalized.split("/").filter(Boolean);
  if (segments.length === 0) return true;
  for (const seg of segments) {
    if (
      seg === "__MACOSX"
      || seg === ".DS_Store"
      || seg === "Thumbs.db"
      || seg === "__pycache__"
      || seg === ".git"
      || seg === ".venv"
      || seg === "venv"
      || seg === "node_modules"
    ) {
      return true;
    }
  }
  const fileName = segments.at(-1) ?? "";
  if (fileName.startsWith("._") || /\.(?:pyc|pyo)$/i.test(fileName)) {
    return true;
  }
  return false;
}

/** 初步校验原始条目路径（在剥离顶层目录前阻断绝对路径、反斜杠、.. 与控制字符）。 */
function sanitizeRawEntryPath(rawPath: string): string {
  if (!rawPath || /[\x00-\x1f\x7f]/.test(rawPath)) {
    throw new SkillCenterActionError(400, "skill_bundle_invalid_path", "技能包包含非法控制字符路径");
  }
  if (rawPath.includes("\\") || rawPath.startsWith("/") || /^[A-Za-z]:/.test(rawPath) || rawPath.includes(":")) {
    throw new SkillCenterActionError(400, "skill_bundle_invalid_path", `技能包包含非法路径: ${rawPath}`);
  }
  const trimmed = rawPath.replace(/^\.\//, "").replace(/\/+$/, "");
  const parts = trimmed.split("/");
  if (parts.some((seg) => !seg || seg === "." || seg === "..")) {
    throw new SkillCenterActionError(400, "skill_bundle_invalid_path", `技能包包含越界路径: ${rawPath}`);
  }
  return parts.join("/");
}

/** 校验最终归一化后的包内相对路径。 */
function validateFinalBundlePath(relativePath: string): void {
  if (!relativePath || relativePath.length > SKILL_BUNDLE_MAX_PATH_LENGTH) {
    throw new SkillCenterActionError(400, "skill_bundle_invalid_path", "技能包文件路径超过 200 字符上限");
  }
  const parts = relativePath.split("/");
  if (parts.length > SKILL_BUNDLE_MAX_DEPTH) {
    throw new SkillCenterActionError(400, "skill_bundle_invalid_path", "技能包目录嵌套深度超过 8 层上限");
  }
  for (const seg of parts) {
    if (
      !seg
      || seg === "."
      || seg === ".."
      || seg.includes("..")
      || /[. ]$/.test(seg)
      || WINDOWS_RESERVED_NAME_RE.test(seg)
      || PRIVATE_SENSITIVE_NAME_RE.test(seg)
    ) {
      throw new SkillCenterActionError(400, "skill_bundle_invalid_path", `技能包包含非法文件名或敏感文件: ${relativePath}`);
    }
  }
}

function assertNotForbiddenBinary(filePath: string, data: Buffer): void {
  const magic = data.subarray(0, 12).toString("hex");
  if (FORBIDDEN_BINARY_EXT_RE.test(filePath) || FORBIDDEN_BINARY_MAGIC_RE.test(magic)) {
    throw new SkillCenterActionError(
      400,
      "skill_bundle_forbidden_binary",
      `技能包禁止包含可执行原生二进制文件: ${filePath}`,
    );
  }
}

function tryDecodeUtf8Text(data: Buffer): string | undefined {
  if (data.includes(0)) return undefined;
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(data);
  } catch {
    return undefined;
  }
}

function parseOctal(bytes: Buffer): number {
  const raw = bytes.toString("latin1").replace(/[\0 ]+$/, "").trim();
  if (!raw) return 0;
  if (!/^[0-7]+$/.test(raw)) {
    throw new SkillCenterActionError(400, "skill_bundle_invalid_archive", "TAR 压缩包头部格式无效");
  }
  return Number.parseInt(raw, 8);
}

function parseTarHeaderString(bytes: Buffer): string {
  const end = bytes.indexOf(0);
  const slice = end < 0 ? bytes : bytes.subarray(0, end);
  return slice.toString("utf8");
}

/** 严格按 Buffer 字节偏移解析 TAR PAX 扩展头（修复多字节 UTF-8 中文长路径切片错位/截断）。 */
function parsePaxHeaders(payload: Buffer): Record<string, string> {
  const result: Record<string, string> = {};
  let offset = 0;
  while (offset < payload.length) {
    const spaceIdx = payload.indexOf(0x20, offset);
    if (spaceIdx <= offset) break;
    const lenStr = payload.subarray(offset, spaceIdx).toString("ascii");
    if (!/^\d+$/.test(lenStr)) break;
    const len = Number.parseInt(lenStr, 10);
    if (!Number.isSafeInteger(len) || len <= spaceIdx - offset + 1) break;
    if (offset + len > payload.length) break;
    if (payload[offset + len - 1] !== 0x0a) break;
    const record = payload.subarray(spaceIdx + 1, offset + len - 1).toString("utf8");
    const eqIdx = record.indexOf("=");
    if (eqIdx > 0) {
      result[record.slice(0, eqIdx)] = record.slice(eqIdx + 1);
    }
    offset += len;
  }
  return result;
}

/** 流式解压 `.tar.gz` / `.tgz`（边解压边断流防炸弹，支持 USTAR/PAX/GNU 长路径，拒绝软链/硬链/特殊文件）。 */
async function extractTarGzArchive(
  bytes: Buffer,
): Promise<{ rawFiles: Map<string, Buffer>; skippedJunkCount: number }> {
  const maxRawTarBytes = SKILL_BUNDLE_MAX_TOTAL_BYTES + SKILL_BUNDLE_MAX_FILES * 2048 + 16 * 1024;
  const gunzip = createGunzip();
  const chunks: Buffer[] = [];
  let totalDecompressed = 0;
  gunzip.end(bytes);

  try {
    for await (const chunk of gunzip) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalDecompressed += buf.length;
      if (totalDecompressed > maxRawTarBytes) {
        gunzip.destroy();
        throw new SkillCenterActionError(413, "skill_bundle_too_large", "技能包解压后总体积超过 20 MB 上限");
      }
      chunks.push(buf);
    }
  } catch (error) {
    if (error instanceof SkillCenterActionError) throw error;
    throw new SkillCenterActionError(400, "skill_bundle_invalid_archive", "无法解压 .tar.gz 技能包，文件可能已损坏");
  }

  const tar = Buffer.concat(chunks, totalDecompressed);
  const rawFiles = new Map<string, Buffer>();
  let skippedJunkCount = 0;
  let totalEffectiveBytes = 0;
  let offset = 0;
  let nextPax: Record<string, string> | undefined;
  let globalPax: Record<string, string> = {};
  let nextGnuLongName: string | undefined;

  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    offset += 512;
    if (!header.some(Boolean)) {
      break;
    }

    const typeByte = header[156] ?? 0;
    const typeFlag = typeByte === 0 ? "0" : String.fromCharCode(typeByte);
    const size = parseOctal(header.subarray(124, 136));
    const paddedSize = Math.ceil(size / 512) * 512;
    if (offset + paddedSize > tar.length) {
      throw new SkillCenterActionError(400, "skill_bundle_invalid_archive", "TAR 归档内容不完整或已截断");
    }
    const content = tar.subarray(offset, offset + size);
    offset += paddedSize;

    if (typeFlag === "x") {
      nextPax = parsePaxHeaders(content);
      continue;
    }
    if (typeFlag === "g") {
      const parsedGlobal = parsePaxHeaders(content);
      // 全局 PAX 头禁止向后续条目注入 path / linkpath，防止跨条目路径污染。
      delete parsedGlobal.path;
      delete parsedGlobal.linkpath;
      globalPax = { ...globalPax, ...parsedGlobal };
      continue;
    }
    if (typeFlag === "L") {
      nextGnuLongName = parseTarHeaderString(content);
      continue;
    }

    const pax = { ...globalPax, ...(nextPax ?? {}) };
    nextPax = undefined;
    const prefix = parseTarHeaderString(header.subarray(345, 500));
    const baseName = parseTarHeaderString(header.subarray(0, 100));
    const ustarName = prefix ? `${prefix}/${baseName}` : baseName;
    const entryName = nextGnuLongName ?? pax.path ?? ustarName;
    nextGnuLongName = undefined;

    if (typeFlag === "1" || typeFlag === "2" || typeFlag === "3" || typeFlag === "4" || typeFlag === "6") {
      throw new SkillCenterActionError(
        400,
        "skill_bundle_forbidden_entry",
        `技能包禁止包含符号链接、硬链接或特殊设备文件: ${entryName}`,
      );
    }
    if (typeFlag === "5") {
      continue;
    }
    if (typeFlag !== "0") {
      throw new SkillCenterActionError(
        400,
        "skill_bundle_forbidden_entry",
        `技能包包含不支持的归档条目类型 (${typeFlag}): ${entryName}`,
      );
    }

    if (isJunkPath(entryName)) {
      skippedJunkCount += 1;
      continue;
    }
    const cleanPath = sanitizeRawEntryPath(entryName);
    if (content.length > SKILL_BUNDLE_MAX_FILE_BYTES) {
      throw new SkillCenterActionError(
        413,
        "skill_bundle_file_too_large",
        `单文件超出 2 MB 上限: ${cleanPath}`,
      );
    }
    totalEffectiveBytes += content.length;
    if (totalEffectiveBytes > SKILL_BUNDLE_MAX_TOTAL_BYTES) {
      throw new SkillCenterActionError(413, "skill_bundle_too_large", "技能包解压后总体积超过 20 MB 上限");
    }
    if (rawFiles.size >= SKILL_BUNDLE_MAX_FILES) {
      throw new SkillCenterActionError(400, "skill_bundle_too_many_files", "技能包有效文件数超过 100 个上限");
    }
    rawFiles.set(cleanPath, Buffer.from(content));
  }

  return { rawFiles, skippedJunkCount };
}

/** 流式解压 `.zip` / `.skill`（使用 entry.nodeStream() 边读边断流防 zip bomb，校验 unixPermissions 拒软链）。 */
async function extractZipArchive(
  bytes: Buffer,
): Promise<{ rawFiles: Map<string, Buffer>; skippedJunkCount: number }> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    throw new SkillCenterActionError(400, "skill_bundle_invalid_archive", "无法解析 ZIP/.skill 压缩包，文件可能已损坏");
  }

  const rawFiles = new Map<string, Buffer>();
  let skippedJunkCount = 0;
  let totalEffectiveBytes = 0;
  const zipEntries = Object.entries(zip.files);
  if (zipEntries.length > SKILL_BUNDLE_MAX_ARCHIVE_ENTRIES) {
    throw new SkillCenterActionError(
      400,
      "skill_bundle_too_many_files",
      `压缩包总条目数超过 ${SKILL_BUNDLE_MAX_ARCHIVE_ENTRIES} 上限`,
    );
  }

  for (const [rawName, entry] of zipEntries) {
    const unixPerm = typeof entry.unixPermissions === "number" ? entry.unixPermissions : 0;
    const fileTypeBits = unixPerm & 0o170000;
    if (fileTypeBits === 0o120000) {
      throw new SkillCenterActionError(
        400,
        "skill_bundle_forbidden_entry",
        `技能包禁止包含符号链接: ${rawName}`,
      );
    }
    if (fileTypeBits !== 0 && fileTypeBits !== 0o100000 && fileTypeBits !== 0o040000) {
      throw new SkillCenterActionError(
        400,
        "skill_bundle_forbidden_entry",
        `技能包禁止包含特殊文件条目: ${rawName}`,
      );
    }
    if (entry.dir) {
      continue;
    }
    if (isJunkPath(rawName)) {
      skippedJunkCount += 1;
      continue;
    }
    const cleanPath = sanitizeRawEntryPath(rawName);
    if (rawFiles.size >= SKILL_BUNDLE_MAX_FILES) {
      throw new SkillCenterActionError(400, "skill_bundle_too_many_files", "技能包有效文件数超过 100 个上限");
    }

    const fileChunks: Buffer[] = [];
    let fileBytes = 0;
    const stream = entry.nodeStream("nodebuffer");
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const fail = (err: Error) => {
        if (settled) return;
        settled = true;
        if ("destroy" in stream && typeof stream.destroy === "function") {
          stream.destroy();
        }
        reject(err);
      };
      stream.on("data", (chunk: Buffer | Uint8Array) => {
        if (settled) return;
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        fileBytes += buf.length;
        if (fileBytes > SKILL_BUNDLE_MAX_FILE_BYTES) {
          fail(new SkillCenterActionError(413, "skill_bundle_file_too_large", `单文件超出 2 MB 上限: ${cleanPath}`));
          return;
        }
        totalEffectiveBytes += buf.length;
        if (totalEffectiveBytes > SKILL_BUNDLE_MAX_TOTAL_BYTES) {
          fail(new SkillCenterActionError(413, "skill_bundle_too_large", "技能包解压后总体积超过 20 MB 上限"));
          return;
        }
        fileChunks.push(buf);
      });
      stream.on("error", () => {
        fail(new SkillCenterActionError(400, "skill_bundle_invalid_archive", `读取压缩包条目失败: ${cleanPath}`));
      });
      stream.on("end", () => {
        if (settled) return;
        settled = true;
        resolve();
      });
    });

    rawFiles.set(cleanPath, Buffer.concat(fileChunks, fileBytes));
  }

  return { rawFiles, skippedJunkCount };
}

/** 解码浏览器本地文件夹多文件 JSON 上传载荷。 */
function extractFolderUploadFiles(
  files: readonly FolderUploadFileInput[],
): { rawFiles: Map<string, Buffer>; skippedJunkCount: number } {
  if (!Array.isArray(files) || files.length === 0) {
    throw new SkillCenterActionError(400, "skill_bundle_missing_entry", "未选择任何技能文件");
  }
  const rawFiles = new Map<string, Buffer>();
  let skippedJunkCount = 0;
  let totalEffectiveBytes = 0;

  for (const item of files) {
    if (!item || typeof item.path !== "string" || typeof item.contentBase64 !== "string") {
      throw new SkillCenterActionError(400, "skill_bundle_invalid_path", "文件夹上传条目缺少 path 或 contentBase64");
    }
    if (isJunkPath(item.path)) {
      skippedJunkCount += 1;
      continue;
    }
    const cleanPath = sanitizeRawEntryPath(item.path);
    if (rawFiles.size >= SKILL_BUNDLE_MAX_FILES) {
      throw new SkillCenterActionError(400, "skill_bundle_too_many_files", "技能包有效文件数超过 100 个上限");
    }
    const data = Buffer.from(item.contentBase64, "base64");
    if (data.length > SKILL_BUNDLE_MAX_FILE_BYTES) {
      throw new SkillCenterActionError(413, "skill_bundle_file_too_large", `单文件超出 2 MB 上限: ${cleanPath}`);
    }
    totalEffectiveBytes += data.length;
    if (totalEffectiveBytes > SKILL_BUNDLE_MAX_TOTAL_BYTES) {
      throw new SkillCenterActionError(413, "skill_bundle_too_large", "技能包总有效体积超过 20 MB 上限");
    }
    rawFiles.set(cleanPath, data);
  }

  return { rawFiles, skippedJunkCount };
}

function countDirectSubdirSkillEntries(filePaths: Iterable<string>): number {
  const dirs = new Set<string>();
  for (const p of filePaths) {
    const parts = p.split("/");
    if (parts.length === 2 && parts[1] === "SKILL.md") {
      dirs.add(parts[0]!);
    }
  }
  return dirs.size;
}

/** 宽松解析 SKILL.md frontmatter（支持中文 name；无 description 回退正文首段）。 */
function extractLooseSkillMetadata(
  markdown: string,
  fallbackName: string,
): { suggestedId: string; name: string; description: string } {
  const cleaned = markdown.replace(/^\uFEFF/, "");
  const frontMatch = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(cleaned);
  const front = frontMatch?.[1] ?? "";
  const body = frontMatch ? cleaned.slice(frontMatch[0].length) : cleaned;

  const pickField = (key: string): string => {
    const match = new RegExp(`^${key}:[ \\t]*(.+)$`, "m").exec(front);
    return match?.[1]?.trim().replace(/^['"]|['"]$/g, "").trim() ?? "";
  };

  const frontId = pickField("id");
  const frontName = pickField("name");
  const frontDesc = pickField("description");

  const name = (frontName || fallbackName || "未命名技能").trim().slice(0, 80);
  const suggestedId = normalizeBundleSkillId(frontId || frontName || fallbackName, "skill");

  let description = frontDesc.slice(0, 300);
  if (!description) {
    const paragraphs = body
      .split(/\r?\n\r?\n+/)
      .map((block) => block.trim())
      .filter((block) => block.length > 0 && !block.startsWith("#") && !block.startsWith("```"));
    const firstParagraph = (paragraphs[0] ?? "")
      .replace(/\r?\n+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    description = firstParagraph.slice(0, 300);
  }

  return { suggestedId, name, description };
}

function redactSecretSnippet(line: string): string {
  return line.replace(SECRET_PATTERN, "[REDACTED]").trim().slice(0, 120);
}

/** 规范化、剥离单层顶层目录、路径冲突校验、二进制拦截与静态风险扫描。 */
function finalizeParsedSkillBundle(
  rawFiles: Map<string, Buffer>,
  skippedJunkCount: number,
  fallbackRootName?: string,
): ParsedSkillBundle {
  if (rawFiles.size === 0) {
    throw new SkillCenterActionError(400, "skill_bundle_missing_entry", "技能包中没有有效文件或缺少 SKILL.md");
  }

  let workingFiles = rawFiles;
  let inferredRootName = fallbackRootName?.trim() || "";

  // 检查未剥离前是否直接包含多个子技能目录（无根 SKILL.md 且 ≥2 个 <dir>/SKILL.md）
  if (!workingFiles.has("SKILL.md") && countDirectSubdirSkillEntries(workingFiles.keys()) >= 2) {
    throw new SkillCenterActionError(
      400,
      "skill_bundle_multiple_skills",
      "检测到多个独立技能目录（包含多个子目录 SKILL.md），请每次仅导入单个技能目录",
    );
  }

  // 若所有有效文件路径共享唯一顶层目录，自动剥离该单层顶层目录
  const allPaths = [...workingFiles.keys()];
  if (allPaths.every((p) => p.includes("/"))) {
    const topDirs = new Set(allPaths.map((p) => p.split("/", 1)[0]!));
    if (topDirs.size === 1) {
      const soleTop = [...topDirs][0]!;
      const stripped = new Map<string, Buffer>();
      for (const [p, buf] of workingFiles) {
        stripped.set(p.slice(soleTop.length + 1), buf);
      }
      workingFiles = stripped;
      if (!inferredRootName) inferredRootName = soleTop;
    }
  }

  // 剥离单层外框后再次检查是否包含多个子技能目录（如误选 skills/ 父目录）
  if (!workingFiles.has("SKILL.md") && countDirectSubdirSkillEntries(workingFiles.keys()) >= 2) {
    throw new SkillCenterActionError(
      400,
      "skill_bundle_multiple_skills",
      "检测到多个独立技能目录（包含多个子目录 SKILL.md），请每次仅导入单个技能目录",
    );
  }

  // 校验路径合法性、大小写不敏感重名冲突以及文件/目录同名冲突
  const files = new Map<string, Buffer>();
  const lowerSeen = new Set<string>();
  const dirPrefixes = new Set<string>();
  for (const [relPath, buf] of workingFiles) {
    validateFinalBundlePath(relPath);
    const lower = relPath.toLowerCase();
    if (lowerSeen.has(lower)) {
      throw new SkillCenterActionError(400, "skill_bundle_invalid_path", `技能包存在大小写重名路径冲突: ${relPath}`);
    }
    lowerSeen.add(lower);
    const parts = relPath.split("/");
    for (let i = 1; i < parts.length; i += 1) {
      dirPrefixes.add(parts.slice(0, i).join("/").toLowerCase());
    }
    assertNotForbiddenBinary(relPath, buf);
    files.set(relPath, buf);
  }
  for (const relPath of files.keys()) {
    if (dirPrefixes.has(relPath.toLowerCase())) {
      throw new SkillCenterActionError(400, "skill_bundle_invalid_path", `技能包存在文件与目录同名冲突: ${relPath}`);
    }
  }

  const entryBuffer = files.get("SKILL.md");
  if (!entryBuffer) {
    throw new SkillCenterActionError(400, "skill_bundle_missing_entry", "技能包根目录缺少必需的 SKILL.md 入口文件");
  }
  const markdown = tryDecodeUtf8Text(entryBuffer);
  if (markdown === undefined || !markdown.trim()) {
    throw new SkillCenterActionError(400, "skill_bundle_invalid_entry", "SKILL.md 必须是有效的非空 UTF-8 文本文件");
  }

  const sortedPaths = [...files.keys()].sort((a, b) => {
    if (a === "SKILL.md") return -1;
    if (b === "SKILL.md") return 1;
    return a.localeCompare(b);
  });

  const fileEntries: SkillBundleFileEntry[] = [];
  const riskFlags: SkillBundleRiskFlag[] = [];
  let totalBytes = 0;
  let scriptCount = 0;

  for (const filePath of sortedPaths) {
    const data = files.get(filePath)!;
    totalBytes += data.length;
    const isEntry = filePath === "SKILL.md";
    const isScript = !isEntry && SCRIPT_EXTENSION_RE.test(filePath);
    if (isScript) scriptCount += 1;
    const decodedText = tryDecodeUtf8Text(data);
    const isText = decodedText !== undefined;
    fileEntries.push({
      path: filePath,
      bytes: data.length,
      isEntry,
      isScript,
      isText,
    });

    if (isScript) {
      riskFlags.push({
        code: "executable_script",
        level: "medium",
        file: filePath,
        line: 1,
        snippet: filePath,
        reason: "包含可执行脚本文件",
      });
    }

    if (decodedText !== undefined) {
      const ext = path.posix.extname(filePath).slice(1).toLowerCase();
      const lines = decodedText.split(/\r?\n/);
      for (let idx = 0; idx < lines.length; idx += 1) {
        if (riskFlags.length >= 256) break;
        const lineText = lines[idx] ?? "";
        if (!lineText.trim()) continue;
        SECRET_PATTERN.lastIndex = 0;
        if (SECRET_PATTERN.test(lineText)) {
          SECRET_PATTERN.lastIndex = 0;
          riskFlags.push({
            code: "potential_secret",
            level: "high",
            file: filePath,
            line: idx + 1,
            snippet: redactSecretSnippet(lineText),
            reason: "检测到疑似硬编码密钥或凭据，请核实后决定是否导入",
          });
        }
        for (const [code, pattern, reason] of RISK_RULES) {
          if (code === "svg_active_script" && ext !== "svg") continue;
          if (pattern.test(lineText)) {
            riskFlags.push({
              code,
              level: "high",
              file: filePath,
              line: idx + 1,
              snippet: redactSecretSnippet(lineText),
              reason,
            });
          }
        }
      }
    }
  }

  const { suggestedId, name, description } = extractLooseSkillMetadata(markdown, inferredRootName);
  const requiresRiskAck = riskFlags.length > 0;
  const riskAckToken = requiresRiskAck
    ? createHash("sha256").update(JSON.stringify(riskFlags)).digest("hex")
    : undefined;

  return {
    files,
    fileEntries,
    totalBytes,
    scriptCount,
    skippedJunkCount,
    suggestedId,
    name,
    description,
    markdown,
    riskFlags,
    requiresRiskAck,
    ...(riskAckToken ? { riskAckToken } : {}),
  };
}

/** 解析压缩包（.zip / .skill / .tar.gz / .tgz）。 */
export async function parseSkillArchiveBundle(
  bytes: Buffer,
  fileName?: string,
): Promise<ParsedSkillBundle> {
  if (bytes.length === 0) {
    throw new SkillCenterActionError(400, "skill_bundle_invalid_archive", "上传的技能包内容为空");
  }
  if (bytes.length > SKILL_BUNDLE_MAX_ARCHIVE_BYTES) {
    throw new SkillCenterActionError(413, "skill_bundle_too_large", "上传压缩包超过 10 MB 上限");
  }

  const lowerName = (fileName ?? "").trim().toLowerCase();
  const isZipMagic = bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 0x03 || bytes[2] === 0x05);
  const isGzipMagic = bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
  const fallbackName = (fileName ?? "")
    .replace(/\.(?:tar\.gz|tgz|zip|skill)$/i, "")
    .trim();

  if (isZipMagic || lowerName.endsWith(".zip") || lowerName.endsWith(".skill")) {
    const { rawFiles, skippedJunkCount } = await extractZipArchive(bytes);
    return finalizeParsedSkillBundle(rawFiles, skippedJunkCount, fallbackName);
  }
  if (isGzipMagic || lowerName.endsWith(".tar.gz") || lowerName.endsWith(".tgz")) {
    const { rawFiles, skippedJunkCount } = await extractTarGzArchive(bytes);
    return finalizeParsedSkillBundle(rawFiles, skippedJunkCount, fallbackName);
  }
  throw new SkillCenterActionError(
    400,
    "skill_bundle_unsupported_format",
    "仅支持 .zip、.skill、.tar.gz / .tgz 压缩包或本地文件夹上传",
  );
}

/** 解析浏览器本地文件夹多文件上传载荷。 */
export function parseSkillFolderBundle(input: {
  rootName?: string;
  files: readonly FolderUploadFileInput[];
}): ParsedSkillBundle {
  const { rawFiles, skippedJunkCount } = extractFolderUploadFiles(input.files);
  return finalizeParsedSkillBundle(rawFiles, skippedJunkCount, input.rootName);
}

/** 有界内存 LRU 预检暂存池（TTL 10 分钟、上限 16 份、总内存上限 64 MB）。 */
export class SkillBundlePreviewStore {
  private readonly entries = new Map<string, CachedSkillBundlePreview>();
  private totalBytes = 0;

  constructor(private readonly now: () => number = Date.now) {}

  private pruneExpired(): void {
    const currentMs = this.now();
    for (const [token, entry] of this.entries) {
      if (entry.committing) continue;
      if (entry.expiresAtMs <= currentMs) {
        this.entries.delete(token);
        this.totalBytes = Math.max(0, this.totalBytes - entry.parsed.totalBytes);
      }
    }
  }

  put(parsed: ParsedSkillBundle): CachedSkillBundlePreview {
    this.pruneExpired();
    while (
      this.entries.size >= PREVIEW_MAX_ENTRIES
      || (this.totalBytes + parsed.totalBytes > PREVIEW_MAX_TOTAL_BYTES && this.entries.size > 0)
    ) {
      let evictKey: string | undefined;
      for (const [key, candidate] of this.entries) {
        if (!candidate.committing) {
          evictKey = key;
          break;
        }
      }
      if (!evictKey) break;
      const oldest = this.entries.get(evictKey);
      this.entries.delete(evictKey);
      if (oldest) {
        this.totalBytes = Math.max(0, this.totalBytes - oldest.parsed.totalBytes);
      }
    }
    const createdAtMs = this.now();
    const previewToken = `skp_${randomUUID().replaceAll("-", "")}`;
    const entry: CachedSkillBundlePreview = {
      previewToken,
      createdAtMs,
      expiresAtMs: createdAtMs + PREVIEW_TTL_MS,
      parsed,
    };
    this.entries.set(previewToken, entry);
    this.totalBytes += parsed.totalBytes;
    return entry;
  }

  get(previewToken: string): CachedSkillBundlePreview | undefined {
    this.pruneExpired();
    const entry = this.entries.get(previewToken);
    if (!entry) return undefined;
    // 刷新 LRU 顺序
    this.entries.delete(previewToken);
    this.entries.set(previewToken, entry);
    return entry;
  }

  delete(previewToken: string): void {
    const existing = this.entries.get(previewToken);
    if (!existing) return;
    this.entries.delete(previewToken);
    this.totalBytes = Math.max(0, this.totalBytes - existing.parsed.totalBytes);
  }
}
