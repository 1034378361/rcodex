import fsSync, { constants } from "node:fs";
import fs, { type FileHandle } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseFileLocationSuffix, sessionFileETag } from "../session-file-access.js";

const MAX_REFERENCE_HREF_LENGTH = 8 * 1024;
const MAX_AGY_PROFILE_SCAN = 64;
const SENSITIVE_HOME_ENTRIES = new Set([
  ".rcodex", ".ssh", ".aws", ".gnupg", ".kube", ".docker", ".config", ".codex", ".claude", ".gemini",
  ".npmrc", ".netrc", ".gitconfig", ".git-credentials", ".zsh_history", ".bash_history",
]);
const SENSITIVE_SEGMENTS = new Set([".secrets", ".docker", ".ssh", ".aws", ".gnupg", ".kube", "keychains"]);
const SENSITIVE_FILE_NAMES = new Set([
  ".npmrc",
  ".netrc",
  ".pypirc",
  "auth.json",
  "token.json",
  "providers.json",
  "gateway.env",
  "codex-provider-config.json",
  "claude-code-config.json",
  "notification-channels.json",
  "channel-plugins.json",
  "relay-identity.json",
  "codex-official-accounts.json",
  "antigravity-account-meta.json",
  "feishu-approval-secret.json",
  "secrets.json",
  ".credentials.json",
  ".claude.json",
  "rcodex-provider.env",
  "rcodex-provider-key.cjs",
  "rcodex-api-key-helper.sh",
]);
const SENSITIVE_ROOTS = ["/etc", "/proc", "/sys", "/private/etc"];
const SENSITIVE_FILE = /^(?:id_(?:rsa|ed25519|ecdsa)|credentials|secrets(?:\.|$))|(?:secret.*\.json|\.(?:pem|key|p12|pfx|jks|keystore|kdbx|sqlite3?|db)(?:-(?:wal|shm|journal))?|\.local\.env)$/;

export const READ_REGULAR_NOFOLLOW = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);

export interface AbsoluteFileReference {
  absolutePath: string;
  line?: number;
  column?: number;
}

export interface BuiltinReadableRootItem {
  path: string;
  label: string;
  kind: "builtin_tmp" | "builtin_agy" | "builtin_codex" | "builtin_claude";
}

export interface BuiltinReadableRootsResult {
  tmpRoots: string[];
  agyBrainRoots: string[];
  codexRoots: string[];
  claudeRoots: string[];
  all: string[];
  items: BuiltinReadableRootItem[];
}

function blacklistPath(filePath: string): string {
  return filePath.normalize("NFC").replaceAll("\\", "/").toLowerCase()
    .split("/").map((segment) => segment.replace(/[ .]+$/, "")).join("/");
}

function isNormalizedPathInside(normalizedFile: string, normalizedRoot: string): boolean {
  const root = normalizedRoot.replace(/\/+$/, "");
  return root.length > 0 && (normalizedFile === root || normalizedFile.startsWith(`${root}/`));
}

function realpathSyncOrFallback(target: string): string {
  try {
    return fsSync.realpathSync(target);
  } catch {
    return path.resolve(target);
  }
}

/** 展开 Gateway 数据目录（含 realpath 别名），用于非 `.rcodex` 路径下的数据目录默认拦截。 */
export function expandDataDirsSync(dataDir?: string): string[] {
  if (!dataDir) return [];
  const lexical = path.resolve(dataDir);
  return [...new Set([lexical, realpathSyncOrFallback(lexical)])];
}

export interface ManagedDataSubpathExemption {
  /** 命中的托管豁免区规范化前缀（小写 POSIX 路径）。 */
  matchedPrefix: string;
  /** 目标位于托管豁免区内部的相对路径（小写 POSIX 路径）。 */
  relativeInsideExempt: string;
}

/**
 * 统一识别 <dataDir> 下 5 类合法只读托管子目录：
 * 1) botgroups/_worktrees/...
 * 2) botgroups/<validId>/workspace/...
 * 3) taskbots/<validId>/workspace/...
 * 4) taskbots/<validId>/outputs/...
 * 5) antigravity-profiles/<slot>/.gemini/antigravity-cli/brain/...
 */
export function isManagedDataSubpathExempt(
  normalizedFile: string,
  normalizedDataDirs: readonly string[],
): ManagedDataSubpathExemption | undefined {
  // 拒绝任何包含 `.`、`..` 或空段（如未归一化 `..` 经 blacklistPath 剥离末尾点后形成的空段）的歧义路径。
  const rawParts = normalizedFile.replaceAll("\\", "/").split("/");
  if (rawParts.some((seg, idx) => seg === "." || seg === ".." || (idx > 0 && seg === ""))) {
    return undefined;
  }
  for (const rawDir of normalizedDataDirs) {
    const dir = rawDir.replace(/\/+$/, "");
    if (!isNormalizedPathInside(normalizedFile, dir)) continue;
    const relative = normalizedFile.slice(dir.length).replace(/^\/+/, "");
    if (!relative) return undefined;
    const parts = relative.split("/");
    if (parts.some((seg) => !seg || seg === "." || seg === "..")) {
      return undefined;
    }
    const [top, second, third, fourth, fifth] = parts;
    let exemptDepth = 0;
    if (top === "botgroups" && second === "_worktrees" && parts.length >= 2) {
      exemptDepth = 2;
    } else if (
      top === "botgroups"
      && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(second ?? "")
      && third === "workspace"
      && parts.length >= 3
    ) {
      exemptDepth = 3;
    } else if (
      top === "taskbots"
      && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(second ?? "")
      && (third === "workspace" || third === "outputs")
      && parts.length >= 3
    ) {
      exemptDepth = 3;
    } else if (
      top === "antigravity-profiles"
      && Boolean(second)
      && second !== "."
      && second !== ".."
      && /^[A-Za-z0-9._-]+$/.test(second)
      && third === ".gemini"
      && fourth === "antigravity-cli"
      && fifth === "brain"
      && parts.length >= 5
    ) {
      exemptDepth = 5;
    }
    if (exemptDepth > 0) {
      return {
        matchedPrefix: `${dir}/${parts.slice(0, exemptDepth).join("/")}`,
        relativeInsideExempt: parts.slice(exemptDepth).join("/"),
      };
    }
  }
  return undefined;
}

function isBlockedByDataDirs(normalizedFile: string, normalizedDataDirs: readonly string[]): boolean {
  for (const rawDir of normalizedDataDirs) {
    const dir = rawDir.replace(/\/+$/, "");
    if (!isNormalizedPathInside(normalizedFile, dir)) continue;
    if (!isManagedDataSubpathExempt(normalizedFile, [dir])) {
      return true;
    }
  }
  return false;
}

/** 采集宿主家目录（含 realpath 别名），用于全局敏感目录拦截与 AGY brain 精准豁免。 */
export function collectHostHomesSync(): string[] {
  const home = os.homedir();
  let userHome = home;
  try {
    userHome = os.userInfo().homedir;
  } catch {
    // 部分容器没有用户目录条目，仍按 Gateway 进程的 HOME 拦截。
  }
  const result = new Set<string>();
  for (const dir of [home, userHome]) {
    if (!dir) continue;
    const lexical = path.resolve(dir);
    result.add(lexical);
    result.add(realpathSyncOrFallback(lexical));
  }
  return [...result];
}

/**
 * 逐段以 lstatSync 校验相对子目录，绝不跟随任何符号链接；
 * 并复核 realpath 严格等于 canonical(baseDir) + segments，杜绝软链将敏感目录提升为豁免根。
 */
function resolveStrictSubdirSync(
  baseDir: string,
  segments: readonly string[],
  includeMissing: boolean,
): { resolved: string; canonical: string } | undefined {
  const resolvedBase = path.resolve(baseDir);
  const resolved = path.resolve(resolvedBase, ...segments);
  const canonicalBase = realpathSyncOrFallback(resolvedBase);
  const expectedCanonical = path.join(canonicalBase, ...segments);
  let current = resolvedBase;
  let exists = true;
  for (const segment of segments) {
    current = path.join(current, segment);
    try {
      const lst = fsSync.lstatSync(current);
      if (lst.isSymbolicLink() || !lst.isDirectory()) return undefined;
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
        exists = false;
        break;
      }
      return undefined;
    }
  }
  if (!exists) {
    return includeMissing ? { resolved, canonical: expectedCanonical } : undefined;
  }
  let canonical: string;
  try {
    canonical = fsSync.realpathSync(resolved);
  } catch {
    return undefined;
  }
  if (canonical !== expectedCanonical) return undefined;
  return { resolved, canonical };
}

/** 采集 AGY brain 精确产物目录（严禁放开 `.gemini` 外层配置与凭据，严禁跟随符号链接）。 */
export function collectAgyBrainRootsSync(options: { dataDir?: string; includeMissing?: boolean } = {}): Array<{
  path: string;
  aliases: string[];
  label: string;
}> {
  const entries: Array<{ path: string; aliases: string[]; label: string }> = [];
  const seen = new Set<string>();
  const addCandidate = (baseDir: string, segments: readonly string[], label: string) => {
    const verified = resolveStrictSubdirSync(baseDir, segments, Boolean(options.includeMissing));
    if (!verified || seen.has(verified.canonical)) return;
    seen.add(verified.canonical);
    entries.push({
      path: verified.canonical,
      aliases: [...new Set([verified.resolved, verified.canonical])],
      label,
    });
  };

  for (const home of collectHostHomesSync()) {
    addCandidate(home, [".gemini", "antigravity-cli", "brain"], "AGY 产物目录");
  }

  if (options.dataDir) {
    const dataDir = path.resolve(options.dataDir);
    const profilesDir = path.join(dataDir, "antigravity-profiles");
    try {
      const profilesStat = fsSync.lstatSync(profilesDir);
      if (!profilesStat.isSymbolicLink() && profilesStat.isDirectory()) {
        const slots = fsSync.readdirSync(profilesDir, { withFileTypes: true }).slice(0, MAX_AGY_PROFILE_SCAN);
        for (const slot of slots) {
          if (!slot.isDirectory() || slot.isSymbolicLink()) continue;
          addCandidate(
            dataDir,
            ["antigravity-profiles", slot.name, ".gemini", "antigravity-cli", "brain"],
            `AGY 产物目录 (${slot.name})`,
          );
        }
      }
    } catch {
      // 无 antigravity-profiles 目录或无权读取时跳过。
    }
  }
  return entries;
}

const CODEX_READONLY_SUBDIRS: ReadonlyArray<{ subpath: readonly string[]; label: string }> = [
  { subpath: ["generated_images"], label: "Codex 生成图片" },
  { subpath: ["memories"], label: "Codex 记忆" },
  { subpath: ["tmp"], label: "Codex 临时文件" },
];

const CLAUDE_READONLY_SUBDIRS: ReadonlyArray<{ subpath: readonly string[]; label: string }> = [
  { subpath: ["plans"], label: "Claude 计划" },
];

interface CollectedExemptedRoot {
  path: string;
  aliases: string[];
  label: string;
  kind: "builtin_agy" | "builtin_codex" | "builtin_claude";
}

function collectHomeSubdirRootsSync(
  cliDir: string,
  subdirs: ReadonlyArray<{ subpath: readonly string[]; label: string }>,
  kind: "builtin_codex" | "builtin_claude",
  includeMissing = false,
): CollectedExemptedRoot[] {
  const entries: CollectedExemptedRoot[] = [];
  const seen = new Set<string>();
  for (const home of collectHostHomesSync()) {
    for (const { subpath, label } of subdirs) {
      const verified = resolveStrictSubdirSync(home, [cliDir, ...subpath], includeMissing);
      if (!verified || seen.has(verified.canonical)) continue;
      seen.add(verified.canonical);
      entries.push({
        path: verified.canonical,
        aliases: [...new Set([verified.resolved, verified.canonical])],
        label,
        kind,
      });
    }
  }
  return entries;
}

/** 采集 Codex CLI 精准只读产物子目录（严禁放开 `~/.codex` 外层凭据与 SQLite）。 */
export function collectCodexReadonlyRootsSync(options: { includeMissing?: boolean } = {}): CollectedExemptedRoot[] {
  return collectHomeSubdirRootsSync(".codex", CODEX_READONLY_SUBDIRS, "builtin_codex", options.includeMissing);
}

/** 采集 Claude Code CLI 精准只读产物子目录（严禁放开 `~/.claude` 外层凭据与辅助脚本）。 */
export function collectClaudeReadonlyRootsSync(options: { includeMissing?: boolean } = {}): CollectedExemptedRoot[] {
  return collectHomeSubdirRootsSync(".claude", CLAUDE_READONLY_SUBDIRS, "builtin_claude", options.includeMissing);
}

/** 采集全部受控豁免的 CLI 产物子目录（AGY brain + Codex 产物 + Claude plans）。 */
export function collectBuiltinExemptedRootsSync(options: {
  dataDir?: string;
  includeMissing?: boolean;
} = {}): CollectedExemptedRoot[] {
  return [
    ...collectAgyBrainRootsSync(options).map((entry) => ({ ...entry, kind: "builtin_agy" as const })),
    ...collectCodexReadonlyRootsSync(options),
    ...collectClaudeReadonlyRootsSync(options),
  ];
}

/** 采集默认只读放行根目录（系统临时目录 + AGY brain + Codex 产物 + Claude plans）。 */
export function collectBuiltinReadableRoots(options: {
  dataDir?: string;
  includeMissing?: boolean;
} = {}): BuiltinReadableRootsResult {
  const tmpRoots: string[] = [];
  const agyBrainRoots: string[] = [];
  const codexRoots: string[] = [];
  const claudeRoots: string[] = [];
  const items: BuiltinReadableRootItem[] = [];
  const seenItems = new Set<string>();

  const tmpLexical = path.resolve(os.tmpdir());
  let tmpCanonical = tmpLexical;
  let tmpExists = false;
  try {
    if (fsSync.statSync(tmpLexical).isDirectory()) {
      tmpCanonical = fsSync.realpathSync(tmpLexical);
      tmpExists = true;
    }
  } catch {
    tmpExists = false;
  }
  if (tmpExists || options.includeMissing) {
    for (const candidate of new Set([tmpLexical, tmpCanonical])) {
      tmpRoots.push(candidate);
    }
    if (tmpExists && !seenItems.has(tmpCanonical)) {
      seenItems.add(tmpCanonical);
      items.push({ path: tmpCanonical, label: "系统临时目录", kind: "builtin_tmp" });
    }
  }

  for (const entry of collectBuiltinExemptedRootsSync(options)) {
    const bucket = entry.kind === "builtin_agy"
      ? agyBrainRoots
      : entry.kind === "builtin_codex"
        ? codexRoots
        : claudeRoots;
    for (const alias of entry.aliases) {
      if (!bucket.includes(alias)) bucket.push(alias);
    }
    if (!seenItems.has(entry.path)) {
      seenItems.add(entry.path);
      items.push({ path: entry.path, label: entry.label, kind: entry.kind });
    }
  }

  return {
    tmpRoots,
    agyBrainRoots,
    codexRoots,
    claudeRoots,
    all: [...new Set([...tmpRoots, ...agyBrainRoots, ...codexRoots, ...claudeRoots])],
    items,
  };
}

/** 输出结构化安全审计日志（严禁打印密钥/正文）。 */
export function logFilesystemSecurityBlock(context: {
  source: string;
  targetPath: string;
  reason: string;
}): void {
  const safePath = context.targetPath.length > 512 ? `${context.targetPath.slice(0, 512)}...` : context.targetPath;
  console.warn("[filesystem-security]", JSON.stringify({
    event: "sensitive_path_blocked",
    source: context.source,
    reason: context.reason,
    path: safePath,
  }));
}

const SAFE_RCODEX_MEDIA_IMAGE_EXT = /\.(?:png|jpe?g|webp|gif)$/;
const SAFE_RCODEX_SESSION_DIR = /^[a-z0-9][a-z0-9._-]{0,127}$/;

/**
 * 精准识别工作区/托管区内部合法的不可变媒体文件路径：
 * - `.rcodex/generated-images/<sessionId>/<image.(png|jpe?g|webp|gif)>`
 * - `.rcodex/attachments/<sessionId>/<image.(png|jpe?g|webp|gif)>` 或 `.rcodex/attachments/<image.(png|jpe?g|webp|gif)>`
 * 严格约束：
 * - 仅允许出现一次 `.rcodex` 路径段，严禁嵌套 `.rcodex`；
 * - 仅放行受支持的图片文件本身，严禁放行 `.rcodex` 或其子目录，避免扩大目录遍历或授权根范围；
 * - 调用方仍须继续执行 `homeBlocked`、`dataDirs`、敏感文件名/扩展名等全部既有红线校验。
 */
function isSafeRcodexMediaSegments(
  targetSegments: readonly string[],
  rawFileName: string,
): boolean {
  if (!rawFileName || rawFileName.startsWith(".") || /[ .]$/.test(rawFileName)) {
    return false;
  }
  const firstIdx = targetSegments.indexOf(".rcodex");
  if (firstIdx < 0) return false;
  if (targetSegments.indexOf(".rcodex", firstIdx + 1) >= 0) return false;
  const after = targetSegments.slice(firstIdx + 1);
  if (after.length < 2 || after.length > 3) return false;
  const [bucket] = after;
  if (bucket !== "generated-images" && bucket !== "attachments") return false;
  if (bucket === "generated-images") {
    if (after.length !== 3) return false;
    const [, sessionSeg, fileName] = after;
    return SAFE_RCODEX_SESSION_DIR.test(sessionSeg)
      && Boolean(fileName)
      && !fileName.startsWith(".")
      && SAFE_RCODEX_MEDIA_IMAGE_EXT.test(fileName);
  }
  if (after.length === 3) {
    const [, sessionSeg, fileName] = after;
    return SAFE_RCODEX_SESSION_DIR.test(sessionSeg)
      && Boolean(fileName)
      && !fileName.startsWith(".")
      && SAFE_RCODEX_MEDIA_IMAGE_EXT.test(fileName);
  }
  const [, fileName] = after;
  return Boolean(fileName)
    && !fileName.startsWith(".")
    && SAFE_RCODEX_MEDIA_IMAGE_EXT.test(fileName);
}

export function isSensitiveReferencedFilePath(
  filePath: string,
  homes: readonly string[] = [],
  managed = false,
  exemptedBrainRoots: readonly string[] = [],
  dataDirs: readonly string[] = [],
): boolean {
  // 任何包含未归一化 `.` 或 `..` 路径段的输入一律 fail-closed 拦截，彻底杜绝借豁免前缀绕过黑名单。
  const rawSegments = filePath.split(/[\\/]/);
  if (rawSegments.some((segment) => segment === "." || segment === "..")) {
    return true;
  }
  const normalized = blacklistPath(filePath);
  const normalizedDataDirs = dataDirs.map((dir) => blacklistPath(dir));
  if (normalizedDataDirs.length > 0 && isBlockedByDataDirs(normalized, normalizedDataDirs)) {
    return true;
  }
  const matchedBrainRoot = exemptedBrainRoots
    .map((root) => blacklistPath(root).replace(/\/+$/, ""))
    .find((root) => isNormalizedPathInside(normalized, root));
  const matchedManagedExempt = normalizedDataDirs.length > 0
    ? isManagedDataSubpathExempt(normalized, normalizedDataDirs)
    : undefined;
  const matchedExemptPrefix = matchedBrainRoot ?? matchedManagedExempt?.matchedPrefix;
  const checkSegmentsPath = matchedExemptPrefix
    ? normalized.slice(matchedExemptPrefix.length).replace(/^\/+/, "")
    : normalized;
  const segments = checkSegmentsPath ? checkSegmentsPath.split("/") : [];
  const allSegments = normalized.split("/");
  const targetSegments = matchedExemptPrefix ? segments : allSegments;
  const fileName = targetSegments.at(-1) ?? "";
  const rawFileName = rawSegments.at(-1) ?? "";
  const safeRcodexMedia = isSafeRcodexMediaSegments(targetSegments, rawFileName);
  const homeBlocked = !matchedExemptPrefix && homes.some((home) => {
    const prefix = `${blacklistPath(home).replace(/\/$/, "")}/`;
    const first = normalized.slice(prefix.length).split("/", 1)[0];
    return normalized.startsWith(prefix) && !(managed && first === ".rcodex") && SENSITIVE_HOME_ENTRIES.has(first);
  });
  return (!path.isAbsolute(filePath) && SENSITIVE_HOME_ENTRIES.has(allSegments[0]) && !(allSegments[0] === ".rcodex" && safeRcodexMedia))
    || homeBlocked
    || (!managed && !matchedExemptPrefix && !safeRcodexMedia && allSegments.includes(".rcodex"))
    || (!matchedExemptPrefix && allSegments.includes(".gemini"))
    || (!matchedExemptPrefix && allSegments.includes(".claude"))
    || (Boolean(matchedExemptPrefix) && segments.some((segment) =>
      (segment === ".rcodex" && !safeRcodexMedia) || segment === ".gemini" || segment === ".codex" || segment === ".claude"))
    || /^(?:group\.json|messages.*\.ndjson.*|messages[.-]index\.json|task-board.*)$/.test(fileName)
    || (allSegments.includes("attachments") && /\.(?:meta\.json|extracted\.txt)$/.test(fileName))
    || /\.sqlite[^/]*$/.test(fileName)
    || SENSITIVE_ROOTS.some((root) => normalized === root || normalized.startsWith(`${root}/`))
    || targetSegments.some((segment, index, arr) => SENSITIVE_SEGMENTS.has(segment)
      || (segment === ".env" || (segment.startsWith(".env.") && segment !== ".env.example"))
      || (segment === "user-plugins" && arr[index + 1] === "secrets"))
    || SENSITIVE_FILE_NAMES.has(fileName)
    || SENSITIVE_FILE.test(fileName);
}

/**
 * 为未授权外部文件或目录计算安全的一键授权建议目录：
 * - 目录本身若为合法非敏感子目录则优先建议自身，文件建议其父目录；
 * - 严格拒绝 `/`（文件系统根）、`$HOME`、`dataDir` 根本身及任意敏感黑名单目录。
 */
export function computeSafeSuggestedRoot(
  realTargetPath: string,
  isDirectory: boolean,
  homes: readonly string[],
  dataRoots: readonly string[],
  exemptedBrainRoots: readonly string[] = [],
): string | undefined {
  const candidate = path.resolve(isDirectory ? realTargetPath : path.dirname(realTargetPath));
  if (candidate === path.parse(candidate).root) return undefined;
  const blockedExact = [...homes, ...dataRoots].map((root) => path.resolve(root));
  if (blockedExact.some((root) => path.relative(root, candidate) === "")) return undefined;
  if (isSensitiveReferencedFilePath(candidate, homes, false, exemptedBrainRoots, dataRoots)) return undefined;
  return candidate;
}

function asNativeAbsolutePath(rawPath: string): string | undefined {
  const windows = process.platform === "win32";
  if (!(windows ? /^[a-z]:[\\/]/i.test(rawPath) : /^\/(?![\\/])/.test(rawPath))) return;
  if (/[\x00-\x1f\x7f]/.test(rawPath) || rawPath.split(/[\\/]/).includes("..")) return;
  if (windows && rawPath.slice(2).includes(":")) return;
  if (Buffer.byteLength(rawPath, "utf8") > 4096) return;
  return path.resolve(rawPath);
}

export function parseAbsoluteFileReference(href: string): AbsoluteFileReference[] {
  const trimmed = href.trim();
  if (!trimmed || trimmed.length > MAX_REFERENCE_HREF_LENGTH || /[\r\n]/.test(trimmed)) return [];
  const isFileUrl = /^file:/i.test(trimmed);
  const fileUrl = isFileUrl
    ? /^file:(?:\/\/(?:localhost)?(?=\/))?(\/(?![\\/])[^?#]*)(?:\?[^#]*)?(#.*)?$/i.exec(trimmed)
    : null;
  if (isFileUrl && !fileUrl) return [];
  let decoded: string;
  try {
    decoded = decodeURIComponent(fileUrl?.[1] ?? trimmed);
  } catch {
    return [];
  }
  if (isFileUrl && process.platform === "win32") decoded = decoded.replace(/^\/(?=[a-z]:\/)/i, "");
  const fragment = fileUrl?.[2];
  const location = fragment
    ? (/^#L/i.test(fragment) ? parseFileLocationSuffix("file" + fragment) : undefined)
    : (!isFileUrl || /:[1-9]\d*-[1-9]\d*$/.test(decoded) ? parseFileLocationSuffix(decoded) : undefined);
  const exactPath = asNativeAbsolutePath(decoded);
  const candidates: AbsoluteFileReference[] = exactPath ? [{ absolutePath: exactPath }] : [];
  if (location) {
    const locatedPath = fragment ? exactPath : asNativeAbsolutePath(location.path);
    if (locatedPath) {
      const located = { absolutePath: locatedPath, line: location.line, ...(location.column ? { column: location.column } : {}) };
      if (fragment) return [located];
      candidates.push(located);
    }
  }
  return candidates;
}

export function isPathInsideDirectory(filePath: string, directory: string, api = path): boolean {
  const relative = api.relative(directory, filePath);
  return relative !== ".." && !relative.startsWith(`..${api.sep}`) && !api.isAbsolute(relative);
}

export interface ReferencedFilePolicy {
  cacheKey: string;
  exactOnly?: boolean;
  permits: (filePath: string) => boolean;
}

export async function createReferencedFilePolicy(
  allowedRoots: readonly string[],
  storeRoot: string,
  managedReadableRoots: readonly string[] = [],
  builtinReadonlyRoots: readonly string[] = [],
) {
  const expandRoots = async (inputRoots: readonly string[]) => {
    const expanded = await Promise.all(inputRoots.map(async (root) => {
      const lexical = path.resolve(root);
      return [lexical, await fs.realpath(lexical).catch(() => lexical)];
    }));
    return [...new Set(expanded.flat())];
  };
  const allowed = await expandRoots(allowedRoots);
  const readonlyAllowed = builtinReadonlyRoots.length > 0
    ? [...new Set([...allowed, ...(await expandRoots(builtinReadonlyRoots))])]
    : allowed;
  const homes = collectHostHomesSync();
  // 仅用托管配置确定布局边界，不能因普通授权目录下出现同名子目录而豁免 .rcodex。
  const dataRoots = await expandRoots([path.dirname(path.resolve(storeRoot)), ...managedReadableRoots]);
  const agyBrainRootSet = new Set<string>();
  for (const entry of collectBuiltinExemptedRootsSync()) {
    for (const alias of entry.aliases) agyBrainRootSet.add(alias);
  }
  for (const dataRoot of dataRoots) {
    for (const entry of collectAgyBrainRootsSync({ dataDir: dataRoot })) {
      for (const alias of entry.aliases) agyBrainRootSet.add(alias);
    }
  }
  const agyBrainRoots = [...agyBrainRootSet];
  const managedDirs = dataRoots.flatMap(root => ["botgroups", "taskbots"].map(kind => ({
    root: path.join(root, kind), kind, worktrees: kind === "botgroups",
  })));
  const sensitive = (file: string) => {
    if (!asNativeAbsolutePath(file)) return true;
    let managed = false;
    for (const dir of managedDirs) {
      if (!isPathInsideDirectory(file, dir.root)) continue;
      const relative = path.relative(dir.root, file);
      const parts = (process.platform === "win32" ? relative.toLowerCase() : relative).split(path.sep);
      const [id, scope] = parts;
      const isValidScope =
        /^[a-z0-9][a-z0-9_-]{0,63}$/.test(id)
        && (scope === "workspace" || (dir.kind === "taskbots" && scope === "outputs"));
      if (parts.length < 2 || !(isValidScope || (dir.worktrees && id === "_worktrees"))) return true;
      const insideRel = parts.slice(dir.worktrees && id === "_worktrees" ? 1 : 2).join("/");
      if (insideRel && isSensitiveReferencedFilePath(insideRel)) return true;
      managed = true;
    }
    return isSensitiveReferencedFilePath(file, homes, managed, agyBrainRoots, dataRoots);
  };
  const cacheKey = JSON.stringify([readonlyAllowed, homes, dataRoots, agyBrainRoots]);
  return {
    cacheKey,
    readonlyAllowed,
    permits: (file: string) => !sensitive(file) && readonlyAllowed.some(root => isPathInsideDirectory(file, root)),
    sensitive,
    // 该策略只用于核验消息引用，严禁用于签发票据或打开文件。
    referenceOnly: { exactOnly: true, cacheKey: "reference:" + cacheKey, permits: (file: string) => !sensitive(file) },
    suggestedRoot: (file: string, isDirectory = false) =>
      computeSafeSuggestedRoot(file, isDirectory, homes, dataRoots, agyBrainRoots),
    matchedRoot: (file: string) =>
      [...readonlyAllowed]
        .sort((a, b) => b.length - a.length)
        .find((root) => isPathInsideDirectory(file, root)),
  };
}

/** 用同一个文件描述符限长读取，并复核读取期间未替换或修改。 */
export async function readVerifiedFileBytes(handle: FileHandle, size: number, etag: string): Promise<Buffer | undefined> {
  const before = await handle.stat();
  if (!before.isFile() || sessionFileETag(before) !== etag) return;
  const bytes = Buffer.allocUnsafe(size);
  let offset = 0;
  while (offset < size) {
    const { bytesRead } = await handle.read(bytes, offset, size - offset, offset);
    if (bytesRead === 0) return undefined;
    offset += bytesRead;
  }
  const stats = await handle.stat();
  return stats.isFile() && sessionFileETag(stats) === etag ? bytes : undefined;
}
