import { realpathSync, statSync } from "node:fs";
import path from "node:path";

export const MAX_COMMAND_CHARS = 20_000;
/** 每个回合最多核对的候选数，避免长脚本在回合收尾时产生大量磁盘访问。 */
export const MAX_FILE_CHECKS = 60;

const IGNORED_SEGMENTS = new Set(["node_modules", ".git", "dist", "build"]);
const IGNORED_EXTENSIONS = new Set([".log"]);

// 依次匹配 `cd 目录` 与带扩展名的路径；前面紧跟变量、通配符或花括号的片段不是完整路径，跳过。
const COMMAND_TOKEN_RE =
  /(?<![\w./-])cd\s+["']?([^\s"';&|()$*{}]+)|["']([^"'\n$*{};|<>]+\.[A-Za-z][A-Za-z0-9]{0,9})["']|(?<![\p{L}\p{N}_.@+~$*{}\\/-])((?:[\p{L}\p{N}_.@+-]*\/)*[\p{L}\p{N}_.@+-]+\.[A-Za-z][A-Za-z0-9]{0,9})(?![\p{L}\p{N}_*{}/-])/gu;

const SHELL_WRAPPER_RE = /^\s*(?:\/(?:usr\/)?bin\/)?(?:ba|z)?sh\s+-[a-zA-Z]*c\s+([\s\S]+)$/;
const LEADING_ENV_RE = /^[A-Za-z_][A-Za-z0-9_]*=(?:"(?:\\.|[^"\\])*"|'[^']*'|[^\s]*)\s+/;
const REDIRECT_TARGET_RE = /(?:^|[\s;|&])(?:\d*>>?|\d*<>?|&>>?|<)\s*("[^"\n]+"|'[^'\n]+'|[^\s;|&<>]+)/g;
const GIT_COMMIT_MSG_RE = /(?:^|\s)(?:-m|--message)(?:=|\s+)(?:"(?:\\.|[^"\\])*"|'[^']*'|[^\s]+)/g;
const HEREDOC_START_RE = /<<(-?)\s*(?:'([A-Za-z0-9_]+)'|"([A-Za-z0-9_]+)"|([A-Za-z0-9_]+))/;

/** 显式跳过纯输出/无文件语义的命令动词（仅允许提取其重定向目标路径）。 */
const NON_FILE_VERBS = new Set([
  "echo",
  "printf",
  "true",
  "false",
  "sleep",
  "export",
  "set",
  "unset",
  "which",
  "type",
  "pwd",
  "date",
  "env",
  "alias",
]);

/** 具有文件读写/检索/校验/版本控制语义的命令动词白名单。 */
const FILE_VERB_ALLOWLIST = new Set([
  "cat",
  "sed",
  "head",
  "tail",
  "less",
  "more",
  "nl",
  "wc",
  "sort",
  "uniq",
  "cut",
  "diff",
  "cmp",
  "comm",
  "stat",
  "file",
  "readlink",
  "realpath",
  "md5sum",
  "sha1sum",
  "sha256sum",
  "rg",
  "grep",
  "egrep",
  "fgrep",
  "awk",
  "gawk",
  "jq",
  "yq",
  "node",
  "tsx",
  "ts-node",
  "bun",
  "deno",
  "python",
  "python3",
  "ruby",
  "perl",
  "bash",
  "sh",
  "zsh",
  "rm",
  "mv",
  "cp",
  "ln",
  "touch",
  "tee",
  "patch",
  "apply_patch",
  "chmod",
  "chown",
  "git",
  "bat",
]);

const GIT_FILE_SUBCOMMANDS = new Set([
  "diff",
  "add",
  "show",
  "checkout",
  "status",
  "restore",
  "rm",
  "mv",
  "apply",
  "blame",
  "log",
  "ls-files",
  "grep",
  "commit",
]);

/** 工作区内的路径统一为相对路径，使同一文件的绝对与相对写法能够去重；其他路径原样返回。 */
export function toWorkspaceRelativePath(filePath: string, workspacePath: string): string {
  const relative = path.relative(workspacePath, path.resolve(workspacePath, filePath));
  const inside = relative !== "" && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
  return inside ? relative.split(path.sep).join("/") : filePath;
}

/** 剥离 `/bin/(ba|z)?sh -lc "..."` 外壳，保留内部脚本文本。 */
function unwrapShellCommand(raw: string): string {
  let current = raw.trim();
  for (let i = 0; i < 2; i += 1) {
    const match = current.match(SHELL_WRAPPER_RE);
    if (!match?.[1]) break;
    const inner = match[1].trim();
    if (inner.length >= 2 && inner.startsWith("'") && inner.endsWith("'")) {
      current = inner.slice(1, -1).replace(/'\\''/g, "'");
      continue;
    }
    if (inner.length >= 2 && inner.startsWith('"') && inner.endsWith('"')) {
      current = inner
        .slice(1, -1)
        .replace(/\\(["\\$`])/g, "$1");
      continue;
    }
    current = inner;
    break;
  }
  return current;
}

/**
 * 按 shell 分隔符（`;` / `&&` / `||` / `\n` / `|`）切分子命令，
 * 忽略引号内的分隔符，并将 `<<EOF ... EOF` heredoc 归并到发起命令段内。
 */
function splitShellSegments(script: string): string[] {
  const segments: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  let pendingHeredocs: Array<{ delimiter: string; stripTabs: boolean }> = [];

  const flush = () => {
    const trimmed = current.trim();
    if (trimmed) segments.push(trimmed);
    current = "";
  };

  let i = 0;
  while (i < script.length) {
    const ch = script[i]!;

    // 处于 heredoc 内容行时，按整行读取直到所有待闭合分隔符结束。
    if (pendingHeredocs.length > 0 && ch === "\n") {
      current += "\n";
      i += 1;
      while (i < script.length && pendingHeredocs.length > 0) {
        const nextNl = script.indexOf("\n", i);
        const lineEnd = nextNl === -1 ? script.length : nextNl;
        const line = script.slice(i, lineEnd);
        current += line;
        const active = pendingHeredocs[0]!;
        const candidate = active.stripTabs ? line.replace(/^\t+/, "") : line;
        if (candidate === active.delimiter) {
          pendingHeredocs.shift();
        }
        i = nextNl === -1 ? script.length : nextNl + 1;
        if (nextNl !== -1) current += "\n";
      }
      if (pendingHeredocs.length === 0) {
        flush();
      }
      continue;
    }

    if (quote === "'") {
      current += ch;
      if (ch === "'") quote = null;
      i += 1;
      continue;
    }

    if (quote === '"') {
      current += ch;
      if (ch === "\\" && i + 1 < script.length) {
        current += script[i + 1]!;
        i += 2;
        continue;
      }
      if (ch === '"') quote = null;
      i += 1;
      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
      current += ch;
      i += 1;
      continue;
    }

    if (ch === "\\" && i + 1 < script.length) {
      current += ch + script[i + 1]!;
      i += 2;
      continue;
    }

    // 检查是否开始新的 heredoc（排除 here-string `<<<`）。
    if (ch === "<" && script[i + 1] === "<" && script[i + 2] !== "<") {
      const rest = script.slice(i);
      const hdMatch = rest.match(HEREDOC_START_RE);
      if (hdMatch && hdMatch.index === 0) {
        const delimiter = hdMatch[2] ?? hdMatch[3] ?? hdMatch[4]!;
        pendingHeredocs.push({ delimiter, stripTabs: hdMatch[1] === "-" });
        current += hdMatch[0];
        i += hdMatch[0].length;
        continue;
      }
    }

    if (ch === ";" || ch === "\n") {
      flush();
      i += 1;
      continue;
    }
    if ((ch === "&" && script[i + 1] === "&") || (ch === "|" && script[i + 1] === "|")) {
      flush();
      i += 2;
      continue;
    }
    if (ch === "|") {
      flush();
      i += 1;
      continue;
    }

    current += ch;
    i += 1;
  }

  flush();
  return segments;
}

/** 剥离前导 `KEY=VAL` 环境变量赋值，提取首动词与其参数部分。 */
function parseSegmentVerb(segment: string): { verb: string; rest: string } | undefined {
  let body = segment.trim();
  while (LEADING_ENV_RE.test(body)) {
    body = body.replace(LEADING_ENV_RE, "").trimStart();
  }
  if (!body) return undefined;
  const firstWs = body.search(/\s/);
  const rawVerb = firstWs === -1 ? body : body.slice(0, firstWs);
  const rest = firstWs === -1 ? "" : body.slice(firstWs + 1).trim();
  const unquoted = rawVerb.replace(/^['"]|['"]$/g, "");
  const verb = path.posix.basename(unquoted).toLowerCase();
  if (!verb) return undefined;
  return { verb, rest };
}

/** 提取 `git` 子命令并过滤 `commit -m ...` 提交信息参数；不支持的子命令返回 undefined。 */
function filterGitSegmentText(segment: string, rest: string): string | undefined {
  const tokens = rest.match(/"(?:\\.|[^"\\])*"|'[^']*'|[^\s]+/g) ?? [];
  let subcommand: string | undefined;
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i]!;
    if (tok === "-C" || tok === "-c" || tok === "--git-dir" || tok === "--work-tree") {
      i += 1;
      continue;
    }
    if (tok.startsWith("-")) continue;
    subcommand = tok.toLowerCase();
    break;
  }
  if (!subcommand || !GIT_FILE_SUBCOMMANDS.has(subcommand)) return undefined;
  if (subcommand === "commit") {
    return segment.replace(GIT_COMMIT_MSG_RE, " ");
  }
  return segment;
}

/** 从一段命令中仅提取重定向（`>`/`>>`/`<`）后的目标路径文本。 */
function extractRedirectTargets(segment: string): string[] {
  const targets: string[] = [];
  REDIRECT_TARGET_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = REDIRECT_TARGET_RE.exec(segment)) !== null) {
    const target = match[1];
    if (!target || target.startsWith("&")) continue;
    targets.push(target);
  }
  return targets;
}

function resolveCandidate(
  candidateToken: string,
  currentDir: string,
  workspacePath: string,
  workspaceRealpath: string,
  budget: { remaining: number },
  checkedCache: Map<string, boolean>,
): string | undefined {
  // 子 shell 或引号内的 cd 不影响后续命令，因此当前目录找不到时再按工作区根目录核对。
  for (const base of new Set([currentDir, workspacePath])) {
    const relative = toWorkspaceRelativePath(path.resolve(base, candidateToken), workspacePath);
    if (path.isAbsolute(relative) || isIgnored(relative)) continue;
    const cached = checkedCache.get(relative);
    if (cached !== undefined) {
      if (cached) return relative;
      continue;
    }
    if (budget.remaining <= 0) return undefined;
    budget.remaining -= 1;
    const exists = isExistingFile(workspacePath, workspaceRealpath, relative);
    checkedCache.set(relative, exists);
    if (exists) return relative;
  }
  return undefined;
}

/**
 * 从 shell 命令中识别操作过的文件，按出现顺序返回工作区相对路径。
 * - 先剥离 shell 外壳并按子命令分段，跳过 `echo`/`printf` 等无文件语义动词及 `git commit -m` 文案；
 * - 入口单次缓存 `workspaceRealpath`，并通过 `checkedCache` 对同回合相对路径 O(1) 复用。
 */
export function findCommandFiles(
  command: string,
  workspacePath: string,
  budget: { remaining: number },
  cwd?: string,
  checkedCache: Map<string, boolean> = new Map(),
): string[] {
  const found: string[] = [];
  if (budget.remaining <= 0) return found;

  let workspaceRealpath: string;
  try {
    workspaceRealpath = realpathSync.native(workspacePath);
  } catch {
    return found;
  }

  let currentDir = cwd ? path.resolve(workspacePath, cwd) : workspacePath;
  const bounded = command.slice(0, MAX_COMMAND_CHARS);
  const unwrapped = unwrapShellCommand(bounded);
  const segments = splitShellSegments(unwrapped);

  for (const segment of segments) {
    if (budget.remaining <= 0) break;
    const parsed = parseSegmentVerb(segment);
    if (!parsed) continue;

    if (parsed.verb === "cd") {
      const target = parsed.rest.match(/^["']?([^\s"';&|()$*{}]+)/)?.[1];
      if (target) {
        currentDir = path.resolve(currentDir, target);
      }
      continue;
    }

    let scanText: string | undefined;
    if (NON_FILE_VERBS.has(parsed.verb)) {
      const redirectTargets = extractRedirectTargets(segment);
      if (redirectTargets.length === 0) continue;
      scanText = redirectTargets.join(" ");
    } else if (parsed.verb === "git") {
      scanText = filterGitSegmentText(segment, parsed.rest);
      if (!scanText) {
        const redirectTargets = extractRedirectTargets(segment);
        if (redirectTargets.length === 0) continue;
        scanText = redirectTargets.join(" ");
      }
    } else if (FILE_VERB_ALLOWLIST.has(parsed.verb)) {
      scanText = segment;
    } else {
      const redirectTargets = extractRedirectTargets(segment);
      if (redirectTargets.length === 0) continue;
      scanText = redirectTargets.join(" ");
    }

    for (const match of scanText.matchAll(COMMAND_TOKEN_RE)) {
      if (match[1]) {
        currentDir = path.resolve(currentDir, match[1]);
        continue;
      }
      const token = match[2] ?? match[3];
      if (!token) continue;
      const resolved = resolveCandidate(
        token,
        currentDir,
        workspacePath,
        workspaceRealpath,
        budget,
        checkedCache,
      );
      if (resolved) {
        found.push(resolved);
      }
      if (budget.remaining <= 0) break;
    }
  }

  return found;
}

function isIgnored(relativePath: string): boolean {
  return IGNORED_EXTENSIONS.has(path.extname(relativePath).toLowerCase())
    || relativePath.split("/").some((segment) => IGNORED_SEGMENTS.has(segment));
}

function isExistingFile(workspace: string, workspaceRealpath: string, relative: string): boolean {
  try {
    // 目录本身也可能是符号链接，基于入口缓存的真实工作区根目录校验边界。
    const file = realpathSync.native(path.join(workspace, relative));
    const resolved = toWorkspaceRelativePath(file, workspaceRealpath);
    return !path.isAbsolute(resolved) && !isIgnored(resolved) && statSync(file).isFile();
  } catch {
    // 无权限或路径非法的候选同样视为无法确认。
    return false;
  }
}
