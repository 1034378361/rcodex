import fs from "node:fs/promises";
import path from "node:path";
import { normalizeWorkspaceRelativePath } from "../workspace-file.js";
import {
  isSensitiveReferencedFilePath,
  isPathInsideDirectory,
} from "../botgroup/botgroup-referenced-file-path.js";

export interface ParsedSessionFileLink {
  relativePath: string;
  line?: number;
  column?: number;
}

type SessionFilePathStyle = "posix" | "win32";

function detectSessionFilePathStyle(workspacePath: string): SessionFilePathStyle {
  return /^[A-Za-z]:[\\/]/.test(workspacePath) || workspacePath.startsWith("\\\\") ? "win32" : "posix";
}

function decodeSessionFileHrefPath(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    throw new Error("session_file_link_invalid");
  }
}

export function parseFileLocationSuffix(value: string):
  | {
      path: string;
      line: number;
      column?: number;
    }
  | undefined {
  const fragmentMatch = value.match(/^(.*)#L([1-9]\d*)(?:C([1-9]\d*))?(?:-L[1-9]\d*(?:C[1-9]\d*)?)?$/i);
  const suffixMatch = fragmentMatch
    ? undefined
    : (value.match(/^(.*):([1-9]\d*):([1-9]\d*)$/) ?? value.match(/^(.*):([1-9]\d*)(?:-[1-9]\d*)?$/));
  const match = fragmentMatch ?? suffixMatch;
  if (!match || match[1].length === 0) {
    return undefined;
  }
  const line = Number(match[2]);
  const column = match[3] ? Number(match[3]) : undefined;
  if (!Number.isSafeInteger(line) || (column !== undefined && !Number.isSafeInteger(column))) {
    return undefined;
  }
  return { path: match[1], line, column };
}

function toWorkspaceRelativeFilePath(input: {
  workspacePath: string;
  filePath: string;
  pathStyle: SessionFilePathStyle;
}): string {
  const pathApi = input.pathStyle === "win32" ? path.win32 : path.posix;
  const oppositePathApi = input.pathStyle === "win32" ? path.posix : path.win32;
  const normalizedWorkspace = pathApi.resolve(input.workspacePath);
  const filePath = input.filePath.trim();
  if (!filePath || filePath.includes("\0")) {
    throw new Error("session_file_link_invalid");
  }

  if (!pathApi.isAbsolute(filePath) && oppositePathApi.isAbsolute(filePath)) {
    throw new Error("session_file_path_escape");
  }
  if (!pathApi.isAbsolute(filePath)) {
    return normalizeWorkspaceRelativePath(filePath);
  }

  const relativePath = pathApi.relative(normalizedWorkspace, pathApi.resolve(filePath));
  if (
    relativePath === ".." ||
    relativePath.startsWith(`..${pathApi.sep}`) ||
    pathApi.isAbsolute(relativePath)
  ) {
    throw new Error("session_file_path_escape");
  }
  return normalizeWorkspaceRelativePath(relativePath);
}

/**
 * 将 Markdown href 转成工作区相对路径候选。候选按“真实文件名优先、行号后缀其次”排序，
 * 避免把合法的 `report:12` 文件误当成 report 文件第 12 行。
 */
export function parseSessionFileLinkHref(input: {
  workspacePath: string;
  href: string;
  pathStyle?: SessionFilePathStyle;
}): ParsedSessionFileLink[] {
  const href = input.href.trim();
  if (!href) {
    throw new Error("session_file_link_invalid");
  }
  const pathStyle = input.pathStyle ?? detectSessionFilePathStyle(input.workspacePath);
  const windowsDrivePath = /^[A-Za-z]:[\\/]/.test(href);
  const location = parseFileLocationSuffix(href);
  const schemeMatch = href.match(/^([A-Za-z][A-Za-z\d+.-]*):/);
  const lowerScheme = schemeMatch?.[1].toLowerCase();
  if (
    lowerScheme &&
    lowerScheme !== "file" &&
    lowerScheme !== "sandbox" &&
    !windowsDrivePath &&
    !location
  ) {
    throw new Error("session_file_link_external");
  }

  if (lowerScheme === "file" || lowerScheme === "sandbox") {
    let rawPathname: string;
    let rawHash = "";
    if (lowerScheme === "file") {
      let fileUrl: URL;
      try {
        fileUrl = new URL(href);
      } catch {
        throw new Error("session_file_link_invalid");
      }
      if (fileUrl.hostname && fileUrl.hostname !== "localhost") {
        throw new Error("session_file_link_invalid");
      }
      rawPathname = fileUrl.pathname;
      rawHash = fileUrl.hash;
    } else {
      // 仅放行 sandbox:/abs、sandbox:///abs、sandbox://localhost/abs；严拒非 localhost 主机、相对路径与非法控制字符
      const sandboxMatch = /^sandbox:(?:\/\/(?:localhost)?(?=\/))?(\/(?![\\/])[^?#]*)(?:\?[^#]*)?(#.*)?$/i.exec(href);
      if (!sandboxMatch || /[\x00-\x1f\x7f]/.test(sandboxMatch[1])) {
        throw new Error("session_file_link_invalid");
      }
      rawPathname = sandboxMatch[1];
      rawHash = sandboxMatch[2] ?? "";
    }
    let filePath = decodeSessionFileHrefPath(rawPathname);
    if (pathStyle === "win32" && /^\/[A-Za-z]:\//.test(filePath)) {
      filePath = filePath.slice(1);
    }
    const fragmentLocation = /^#L/i.test(rawHash)
      ? parseFileLocationSuffix("file" + rawHash)
      : undefined;
    const suffix =
      !rawHash && /:[1-9]\d*-[1-9]\d*$/.test(filePath) ? parseFileLocationSuffix(filePath) : undefined;
    const relativePath = toWorkspaceRelativeFilePath({
      workspacePath: input.workspacePath,
      filePath,
      pathStyle,
    });
    if (suffix) {
      return [
        { relativePath },
        {
          relativePath: toWorkspaceRelativeFilePath({
            workspacePath: input.workspacePath,
            filePath: suffix.path,
            pathStyle,
          }),
          line: suffix.line,
          column: suffix.column,
        },
      ];
    }
    return fragmentLocation
      ? [
          {
            relativePath,
            line: fragmentLocation.line,
            column: fragmentLocation.column,
          },
        ]
      : [{ relativePath }];
  }

  const decodedHref = decodeSessionFileHrefPath(href);
  const decodedLocation = parseFileLocationSuffix(decodedHref);
  const candidates: ParsedSessionFileLink[] = [
    {
      relativePath: toWorkspaceRelativeFilePath({
        workspacePath: input.workspacePath,
        filePath: decodedHref,
        pathStyle,
      }),
    },
  ];
  if (decodedLocation) {
    candidates.push({
      relativePath: toWorkspaceRelativeFilePath({
        workspacePath: input.workspacePath,
        filePath: decodedLocation.path,
        pathStyle,
      }),
      line: decodedLocation.line,
      column: decodedLocation.column,
    });
  }
  return candidates;
}

export interface FileRoot<S extends string> {
  scope: S;
  directory: string;
  aliases?: string[];
  prefix?: string;
  absoluteOnly?: boolean;
}

export interface FileFact<S extends string> {
  scope: S;
  relativePath: string;
  originalName?: string;
}

export function isAbsoluteLink(href: string) {
  return /^file:/i.test(href) || path.isAbsolute(href) || path.win32.isAbsolute(href);
}

// 只枚举已声明的根和当前消息的附件。命中消息后不再尝试其他根，避免旧附件被同名文件替代。
export async function orderedCandidates<S extends string>(
  href: string,
  roots: FileRoot<S>[],
  facts?: () => Promise<FileFact<S>[]>,
): Promise<Array<ParsedSessionFileLink & { scope: S }>> {
  const absolute = isAbsoluteLink(href);
  if (href.length > 8192 || /[\r\n]/.test(href)) throw new Error("session_file_link_invalid");
  if (decodeSessionFileHrefPath(href).split(/[\\/]/).includes("..")) throw new Error("invalid_document_path");
  const result: Array<ParsedSessionFileLink & { scope: S }> = [];
  const ordered = absolute ? [...roots].sort((a, b) => b.directory.length - a.directory.length) : roots;
  let checkFacts = !absolute && !!facts;
  for (const root of ordered) {
    if (!absolute && root.absoluteOnly) continue;
    let parsed: ParsedSessionFileLink[];
    try {
      parsed = parseSessionFileLinkHref({ workspacePath: root.directory, href });
    } catch (error) {
      if (absolute && error instanceof Error && error.message === "session_file_path_escape") continue;
      throw error;
    }
    if (checkFacts && facts) {
      checkFacts = false;
      const records = await facts();
      const link = parsed.at(-1)!;
      const name = link.relativePath;
      const exact = records.filter(
        (f) => f.relativePath === name || (f.scope === "home" && f.relativePath === "outputs/" + name),
      );
      const matches = exact.length
        ? exact
        : records.filter(
            (f) => !name.includes("/") && path.posix.basename(f.originalName ?? f.relativePath) === name,
          );
      if (matches.length === 1) {
        const fact = matches[0]!;
        return [{ ...link, scope: fact.scope, relativePath: fact.relativePath }];
      }
    }
    for (const link of parsed) {
      const names = [link.relativePath];
      if (!absolute)
        for (const alias of root.aliases ?? []) {
          if (link.relativePath.startsWith(alias + "/"))
            names.unshift(link.relativePath.slice(alias.length + 1));
        }
      for (const name of names) {
        const relativePath = (root.prefix ?? "") + name;
        if (!result.some((r) => r.scope === root.scope && r.relativePath === relativePath)) {
          result.push({ ...link, scope: root.scope, relativePath });
        }
      }
    }
    if (absolute) break;
  }
  return result;
}

type PathFailure = "forbidden" | "symlink" | "missing" | "escape";

// 路径按服务端授权根解释。软链即使指向根内也拒绝，逐段检查后再次核验真实路径。
export async function verifyRootPath(
  root: string,
  relative: string,
  fail: (reason: PathFailure) => Error,
  sensitive?: (absolute: string) => boolean,
) {
  const target = path.resolve(root, relative);
  const rel = path.relative(root, target);
  if (path.isAbsolute(rel) || rel.split(path.sep).includes("..") || relative.split(/[\\/]/).includes(".."))
    throw fail("escape");
  if (sensitive ? sensitive(target) : relative && isSensitiveReferencedFilePath(relative))
    throw fail("forbidden");
  let current = root;
  for (const part of ["", ...rel.split(path.sep).filter(Boolean)]) {
    current = path.join(current, part);
    const stat = await fs.lstat(current).catch((e: NodeJS.ErrnoException) => {
      if (e.code === "ENOENT" || e.code === "ENOTDIR") throw fail("missing");
      throw fail("forbidden");
    });
    if (stat.isSymbolicLink()) throw fail("symlink");
  }
  const [base, real] = await Promise.all([fs.realpath(root), fs.realpath(target)]).catch(() => {
    throw fail("missing");
  });
  if (real !== path.resolve(base, rel)) throw fail("symlink");
  if (sensitive?.(real)) throw fail("forbidden");
  return target;
}

// 只读目录按最长词法前缀匹配。禁止先跟随软链再为目标选择授权根。
export function readonlyRoot(
  target: string,
  input: { builtinReadonlyRoots?: readonly string[]; allowedFilesystemRoots: readonly string[] },
) {
  const roots = [
    ...(input.builtinReadonlyRoots ?? []).map((directory) => ({
      directory: path.resolve(directory),
      builtin: true,
    })),
    ...input.allowedFilesystemRoots.map((directory) => ({
      directory: path.resolve(directory),
      builtin: false,
    })),
  ];
  return roots
    .sort((a, b) => b.directory.length - a.directory.length)
    .find((r) => isPathInsideDirectory(target, r.directory));
}

// 工作区可能绑定在存储根的上层，广域授权不能替代当前 Bot/群的归属校验。
export function belongsToPeer(target: string, ownerDir: string) {
  const parent = path.dirname(ownerDir);
  if (!isPathInsideDirectory(target, parent)) return false;
  return !isPathInsideDirectory(target, ownerDir);
}

// 仅未找到候选时允许尝试下一根。权限、软链、元数据异常不得降级。
export async function resolveLocalLink<S extends string, T extends { entryType?: "file" | "directory" }>(input: {
  href: string;
  roots: FileRoot<S>[];
  facts: () => Promise<FileFact<S>[]>;
  open: (scope: S, relativePath: string) => Promise<T>;
  missing: (error: unknown) => boolean;
  invalid: (kind: "external" | "escape" | "invalid") => Error;
}) {
  let local;
  try {
    local = await orderedCandidates(input.href, input.roots, input.facts);
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    if (code === "session_file_link_external") throw input.invalid("external");
    if (code === "session_file_path_escape" || code === "invalid_document_path")
      throw input.invalid("escape");
    if (code === "session_file_link_invalid") throw input.invalid("invalid");
    throw error;
  }
  for (const { scope, relativePath, line, column } of local) {
    try {
      const target = await input.open(scope, relativePath);
      const result =
        target.entryType === "directory"
          ? target
          : { ...target, ...(line ? { line } : {}), ...(column ? { column } : {}) };
      return { result, matched: true };
    } catch (error) {
      if (!input.missing(error)) throw error;
    }
  }
  return { matched: local.length > 0 };
}
