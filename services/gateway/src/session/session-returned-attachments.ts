import { isSensitiveReferencedFilePath } from "../botgroup/botgroup-referenced-file-path.js";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { SessionTimelineEntry } from "../session-history.js";
import { SessionFileAccessError, sessionFileETag, type SessionDownloadFile } from "../session-file-access.js";

export type SessionReturnedAttachmentScope = "workspace" | "taskbot_output";
export type SessionReturnedAttachmentKind =
  | "image"
  | "document"
  | "spreadsheet"
  | "presentation"
  | "code"
  | "archive"
  | "file";

export interface SessionReturnedAttachment {
  id: string;
  name: string;
  relativePath: string;
  scope: SessionReturnedAttachmentScope;
  mimeType: string;
  sizeBytes: number;
  kind: SessionReturnedAttachmentKind;
  previewable: boolean;
}

export interface SessionReturnedAttachmentsPayload {
  sessionId: string;
  turnId: string;
  attachments: SessionReturnedAttachment[];
  truncatedCount?: number;
}

export const MAX_RETURNED_ATTACHMENTS_PER_TURN = 12;
export const MAX_RETURNED_ATTACHMENT_BYTES = 50 * 1024 * 1024;
const MAX_OUTPUTS_SCAN_DEPTH = 2;
const MAX_OUTPUTS_SCAN_NODES = 200;

const BLOCKED_DIR_SEGMENTS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  ".next",
  ".nuxt",
  "__pycache__",
  ".venv",
  ".cache",
  "coverage",
]);

const BLOCKED_EXTENSIONS = new Set([
  ".tmp",
  ".temp",
  ".swp",
  ".swo",
  ".lock",
  ".log",
  ".pid",
  ".bak",
  ".pem",
  ".key",
  ".p12",
  ".pfx",
  ".jks",
  ".secret",
  ".secrets",
  ".env",
]);

const SENSITIVE_BASENAME_PATTERNS = [
  /^\.env(?:\..+)?$/i,
  /^id_(?:rsa|dsa|ecdsa|ed25519)(?:\..+)?$/i,
  /^credentials(?:\..+)?$/i,
  /credentials/i,
  /^\.(?:npmrc|netrc|git-credentials|pypirc|dockercfg)$/i,
  /^(?:auth|secrets?)\.(?:json|ya?ml|toml|ini|txt)$/i,
];

const MIME_AND_KIND_BY_EXT: Record<
  string,
  { mimeType: string; kind: SessionReturnedAttachmentKind; previewable: boolean }
> = {
  ".png": { mimeType: "image/png", kind: "image", previewable: true },
  ".jpg": { mimeType: "image/jpeg", kind: "image", previewable: true },
  ".jpeg": { mimeType: "image/jpeg", kind: "image", previewable: true },
  ".webp": { mimeType: "image/webp", kind: "image", previewable: true },
  ".gif": { mimeType: "image/gif", kind: "image", previewable: true },
  ".bmp": { mimeType: "image/bmp", kind: "image", previewable: true },
  ".md": { mimeType: "text/markdown", kind: "document", previewable: true },
  ".markdown": { mimeType: "text/markdown", kind: "document", previewable: true },
  ".txt": { mimeType: "text/plain", kind: "document", previewable: true },
  ".pdf": { mimeType: "application/pdf", kind: "document", previewable: true },
  ".docx": { mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", kind: "document", previewable: true },
  ".doc": { mimeType: "application/msword", kind: "document", previewable: false },
  ".html": { mimeType: "text/html", kind: "document", previewable: true },
  ".htm": { mimeType: "text/html", kind: "document", previewable: true },
  ".csv": { mimeType: "text/csv", kind: "document", previewable: true },
  ".xlsx": { mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", kind: "spreadsheet", previewable: true },
  ".xls": { mimeType: "application/vnd.ms-excel", kind: "spreadsheet", previewable: false },
  ".ods": { mimeType: "application/vnd.oasis.opendocument.spreadsheet", kind: "spreadsheet", previewable: false },
  ".pptx": { mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation", kind: "presentation", previewable: true },
  ".ppt": { mimeType: "application/vnd.ms-powerpoint", kind: "presentation", previewable: false },
  ".odp": { mimeType: "application/vnd.oasis.opendocument.presentation", kind: "presentation", previewable: false },
  ".ts": { mimeType: "text/typescript", kind: "code", previewable: true },
  ".tsx": { mimeType: "text/typescript", kind: "code", previewable: true },
  ".js": { mimeType: "text/javascript", kind: "code", previewable: true },
  ".jsx": { mimeType: "text/javascript", kind: "code", previewable: true },
  ".py": { mimeType: "text/x-python", kind: "code", previewable: true },
  ".dart": { mimeType: "text/x-dart", kind: "code", previewable: true },
  ".go": { mimeType: "text/x-go", kind: "code", previewable: true },
  ".rs": { mimeType: "text/x-rust", kind: "code", previewable: true },
  ".json": { mimeType: "application/json", kind: "code", previewable: true },
  ".yaml": { mimeType: "text/yaml", kind: "code", previewable: true },
  ".yml": { mimeType: "text/yaml", kind: "code", previewable: true },
  ".sql": { mimeType: "text/x-sql", kind: "code", previewable: true },
  ".css": { mimeType: "text/css", kind: "code", previewable: true },
  ".sh": { mimeType: "text/x-shellscript", kind: "code", previewable: true },
  ".zip": { mimeType: "application/zip", kind: "archive", previewable: false },
  ".tar": { mimeType: "application/x-tar", kind: "archive", previewable: false },
  ".gz": { mimeType: "application/gzip", kind: "archive", previewable: false },
  ".tgz": { mimeType: "application/gzip", kind: "archive", previewable: false },
  ".7z": { mimeType: "application/x-7z-compressed", kind: "archive", previewable: false },
};

/** 判定 POSIX 相对路径是否命中敏感凭据或垃圾噪音黑名单。 */
export function isBlockedReturnedAttachmentPath(relativePosixPath: string): boolean {
  const normalized = relativePosixPath.replace(/\\/g, "/").replace(/^\/+/, "");
  if (!normalized || normalized.includes("\0") || isSensitiveReferencedFilePath(normalized)) return true;
  const segments = normalized.split("/").filter(Boolean);
  if (segments.length === 0) return true;
  // 防止用户刚上传的输入附件反吐为助手返回附件
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i]!;
    const lower = seg.toLowerCase();
    if (seg === "." || seg === "..") return true;
    if (BLOCKED_DIR_SEGMENTS.has(lower)) return true;
    if (lower.startsWith(".rcodex-upload-")) return true;
    if (lower === ".rcodex" && segments[i + 1]?.toLowerCase() === "attachments") return true;
  }
  const baseName = segments[segments.length - 1]!;
  if (baseName.endsWith("~")) return true;
  if (SENSITIVE_BASENAME_PATTERNS.some((re) => re.test(baseName))) return true;
  const ext = path.extname(baseName).toLowerCase();
  if (ext && BLOCKED_EXTENSIONS.has(ext)) return true;
  return false;
}

/**
 * 强边界白名单校验：
 * 1. 先 realpath 解析 rootReal 与目标 realFile；
 * 2. 严格使用 `rootReal + path.sep` 判断归属（彻底防 `/outputs-secret` 前缀混淆与 symlink escape）；
 * 3. 拦截 `..` 穿越、空字节与敏感/噪音路径。
 */
export async function validatePathWithinRootReal(
  rootPath: string,
  candidatePath: string,
): Promise<{ realRoot: string; realPath: string; realFile: string; relativePath: string; sizeBytes: number } | undefined> {
  if (!rootPath || !candidatePath || candidatePath.includes("\0")) return undefined;
  const rawSegments = candidatePath.replace(/\\/g, "/").split("/");
  if (rawSegments.includes("..")) return undefined;

  let realRoot: string;
  try {
    if ((await fs.lstat(rootPath)).isSymbolicLink()) return undefined;
    realRoot = await fs.realpath(rootPath);
  } catch {
    return undefined;
  }
  const rootPrefix = realRoot.endsWith(path.sep) ? realRoot : `${realRoot}${path.sep}`;
  const resolvedCandidate = path.isAbsolute(candidatePath)
    ? path.resolve(candidatePath)
    : path.resolve(realRoot, candidatePath);

  // 词法预检：防止未解析前的绝对路径已指向兄弟目录（如 /outputs-secret）
  if (!resolvedCandidate.startsWith(rootPrefix)) return undefined;

  let realFile: string;
  try {
    realFile = await fs.realpath(resolvedCandidate);
  } catch {
    return undefined;
  }
  // 真实路径强边界校验：必须严格位于 rootReal + path.sep 之下（拦截软链逃逸与前缀混淆）
  if (realFile !== resolvedCandidate || !realFile.startsWith(rootPrefix)) return undefined;

  const relPosix = path.relative(realRoot, realFile).split(path.sep).join("/");
  if (!relPosix || relPosix.startsWith("..") || path.isAbsolute(relPosix)) return undefined;
  if (isBlockedReturnedAttachmentPath(relPosix)) return undefined;

  let stat;
  try {
    stat = await fs.stat(realFile);
  } catch {
    return undefined;
  }
  if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_RETURNED_ATTACHMENT_BYTES) return undefined;
  return { realRoot, realPath: realFile, realFile, relativePath: relPosix, sizeBytes: stat.size };
}

function buildAttachmentMeta(
  scope: SessionReturnedAttachmentScope,
  relativePath: string,
  sizeBytes: number,
): SessionReturnedAttachment {
  const name = path.posix.basename(relativePath);
  const ext = path.posix.extname(name).toLowerCase();
  const mapped = MIME_AND_KIND_BY_EXT[ext] ?? {
    mimeType: "application/octet-stream",
    kind: "file" as const,
    previewable: false,
  };
  return {
    id: createHash("sha256").update(`${scope}:${relativePath}`).digest("hex").slice(0, 16),
    name,
    relativePath,
    scope,
    mimeType: mapped.mimeType,
    sizeBytes,
    kind: mapped.kind,
    previewable: mapped.previewable,
  };
}

/** 从助手最终回复正文提取明确引用的文件路径候选（线性扫描，无复杂回溯）。 */
export function extractCandidatePathsFromText(text: string): string[] {
  if (!text) return [];
  const results = new Set<string>();
  const add = (raw: string) => {
    const cleaned = raw.trim().replace(/^file:\/\//i, "").replace(/#L\d+(?:-L?\d+)?$/i, "").replace(/[),.;:!?]+$/, "");
    if (!cleaned || /^https?:\/\//i.test(cleaned) || cleaned.includes("\0")) return;
    results.add(cleaned);
  };
  // Markdown 链接 [label](path)
  for (const m of text.matchAll(/\]\(([^)\s]+)\)/g)) {
    if (m[1]) add(m[1]);
  }
  // 反引号内路径
  for (const m of text.matchAll(/`([^`\n]{2,200})`/g)) {
    const val = m[1]?.trim() ?? "";
    if (val && !/\s/.test(val) && /\.[a-zA-Z0-9]{1,10}$/.test(val)) add(val);
  }
  return [...results];
}

/** 从本回合历史事件提取工具写入/修改路径与助手最终文本。 */
function extractTurnSignals(entries: readonly SessionTimelineEntry[]): {
  filePaths: string[];
  replyText: string;
} {
  const paths = new Set<string>();
  const textParts: string[] = [];
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const msg = entries[i]?.message;
    if (!msg) continue;
    if (msg.type === "session-user-input") break; // 仅扫描当前最后回合
    if (msg.type === "session-timeline") {
      for (const item of msg.payload.items) {
        const rec = item as unknown as Record<string, unknown>;
        if (typeof rec.path === "string") paths.add(rec.path);
        if (typeof rec.filePath === "string") paths.add(rec.filePath);
        if (Array.isArray(rec.files)) {
          for (const f of rec.files) {
            if (typeof f === "string") paths.add(f);
            else if (f && typeof f === "object" && typeof (f as Record<string, unknown>).path === "string") {
              paths.add(String((f as Record<string, unknown>).path));
            }
          }
        }
        if (typeof rec.text === "string" && rec.kind === "agent_message") textParts.unshift(rec.text);
      }
    } else if (msg.type === "session-output") {
      if (typeof msg.payload.chunk === "string") textParts.unshift(msg.payload.chunk);
      const jp = msg.payload.jsonPayload;
      if (jp && typeof jp === "object") {
        const rec = jp as Record<string, unknown>;
        if (typeof rec.path === "string") paths.add(rec.path);
        if (typeof rec.filePath === "string") paths.add(rec.filePath);
      }
    }
  }
  return { filePaths: [...paths], replyText: textParts.join("") };
}

/** 仅对智能体专属 outputs/ 目录做浅层（深度 ≤2，节点 ≤200）mtime 差集扫描。 */
async function scanTaskBotOutputsShallow(
  outputsDir: string,
  turnStartedAtMs: number,
): Promise<string[]> {
  let realRoot: string;
  try {
    if ((await fs.lstat(outputsDir)).isSymbolicLink()) return [];
    realRoot = await fs.realpath(outputsDir);
  } catch {
    return [];
  }
  const found: string[] = [];
  let visited = 0;
  const thresholdMs = turnStartedAtMs > 0 ? turnStartedAtMs - 1_000 : 0;

  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > MAX_OUTPUTS_SCAN_DEPTH || visited >= MAX_OUTPUTS_SCAN_NODES) return;
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (visited >= MAX_OUTPUTS_SCAN_NODES) return;
      visited += 1;
      if (ent.isSymbolicLink()) continue; // 浅扫直接忽略软链防逃逸
      const fullPath = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (BLOCKED_DIR_SEGMENTS.has(ent.name.toLowerCase())) continue;
        await walk(fullPath, depth + 1);
      } else if (ent.isFile()) {
        try {
          const stat = await fs.stat(fullPath);
          if (stat.mtimeMs >= thresholdMs && stat.size > 0 && stat.size <= MAX_RETURNED_ATTACHMENT_BYTES) {
            found.push(fullPath);
          }
        } catch {
          // 忽略并发消失的文件
        }
      }
    }
  };
  await walk(realRoot, 0);
  return found;
}

/**
 * 采集本回合结构化返回附件（O(1) 信号源优先 + outputs/ 有界浅扫，强白名单 realpath 校验，单轮上限 12 条）。
 */
export async function collectSessionReturnedAttachments(input: {
  sessionId: string;
  turnId: string;
  workspacePath?: string;
  taskbotOutputsDir?: string;
  turnStartedAtMs?: number;
  changedFilePaths?: readonly string[];
  replyText?: string;
  historyEntries?: readonly SessionTimelineEntry[];
}): Promise<SessionReturnedAttachmentsPayload | undefined> {
  const historySignals = input.historyEntries ? extractTurnSignals(input.historyEntries) : { filePaths: [], replyText: "" };
  const replyCandidates = extractCandidatePathsFromText(input.replyText ?? historySignals.replyText);
  const directCandidates = [
    ...(input.changedFilePaths ?? []),
    ...historySignals.filePaths,
    ...replyCandidates,
  ];

  const validMap = new Map<string, SessionReturnedAttachment>();

  // 1. 优先校验智能体 outputs/ 浅扫产物（若提供 taskbotOutputsDir）
  if (input.taskbotOutputsDir) {
    const shallowFiles = await scanTaskBotOutputsShallow(
      input.taskbotOutputsDir,
      input.turnStartedAtMs ?? 0,
    );
    for (const candidate of [...shallowFiles, ...directCandidates]) {
      const checked = await validatePathWithinRootReal(input.taskbotOutputsDir, candidate);
      if (!checked) continue;
      const key = checked.realPath;
      if (!validMap.has(key)) {
        validMap.set(key, buildAttachmentMeta("taskbot_output", checked.relativePath, checked.sizeBytes));
      }
    }
  }

  // 2. 校验工作区信号源产物（绝不递归扫描整个工作区）
  if (input.workspacePath) {
    for (const candidate of directCandidates) {
      const checked = await validatePathWithinRootReal(input.workspacePath, candidate);
      if (!checked) continue;
      const key = checked.realPath;
      if (!validMap.has(key)) {
        validMap.set(key, buildAttachmentMeta("workspace", checked.relativePath, checked.sizeBytes));
      }
    }
  }

  if (validMap.size === 0) return undefined;
  const all = [...validMap.values()];
  const attachments = all.slice(0, MAX_RETURNED_ATTACHMENTS_PER_TURN);
  const truncatedCount = all.length > MAX_RETURNED_ATTACHMENTS_PER_TURN
    ? all.length - MAX_RETURNED_ATTACHMENTS_PER_TURN
    : undefined;
  return {
    sessionId: input.sessionId,
    turnId: input.turnId,
    attachments,
    ...(truncatedCount !== undefined ? { truncatedCount } : {}),
  };
}

/**
 * 供鉴权下载路由调用：强校验会话归属与白名单目录边界（返回 SessionDownloadFile 或抛 403/404 SessionFileAccessError）。
 */
export async function resolveReturnedAttachmentDownloadFile(input: {
  sessionId: string;
  ownerSessionId: string;
  rootPath: string;
  relativePath: string;
}): Promise<SessionDownloadFile> {
  if (input.sessionId !== input.ownerSessionId) {
    throw new SessionFileAccessError("无权下载其他会话的附件", "session_attachment_forbidden", 403);
  }
  const checked = await validatePathWithinRootReal(input.rootPath, input.relativePath);
  if (!checked) {
    // 明确区分穿越/越权/敏感拦截(403)与普通不存在(404)
    const normalized = input.relativePath.replace(/\\/g, "/");
    if (
      normalized.includes("..")
      || normalized.includes("\0")
      || path.isAbsolute(input.relativePath)
      || isBlockedReturnedAttachmentPath(normalized)
    ) {
      throw new SessionFileAccessError("禁止访问受限或越界路径", "session_file_path_escape", 403);
    }
    // 检查是否为符号链接逃逸
    try {
      const resolved = path.resolve(await fs.realpath(input.rootPath), input.relativePath);
      const lstat = await fs.lstat(resolved);
      if (lstat.isSymbolicLink()) {
        throw new SessionFileAccessError("禁止访问越界符号链接", "session_symlink_not_allowed", 403);
      }
    } catch (error) {
      if (error instanceof SessionFileAccessError) throw error;
    }
    throw new SessionFileAccessError("附件文件不存在", "session_file_not_found", 404);
  }
  const stat = await fs.stat(checked.realFile);
  return {
    absolutePath: checked.realFile,
    relativePath: checked.relativePath,
    displayName: path.posix.basename(checked.relativePath),
    size: stat.size,
    modifiedAt: stat.mtime.toISOString(),
    etag: sessionFileETag(stat),
  };
}
