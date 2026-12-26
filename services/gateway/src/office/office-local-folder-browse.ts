import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { isNoiseEntryName } from "./office-local-folders-service.js";
import {
  assertNotSensitiveLocalFolder,
  MAX_LOCAL_PATH_LENGTH,
  type OfficeLocalFoldersStore,
} from "./office-local-folders-store.js";
import { OfficeActionError } from "./office-types.js";

export const BROWSE_SHORTCUT_TIMEOUT_MS = 500;
export const BROWSE_MAX_RAW_ENTRIES = 3_000;
export const BROWSE_MAX_DIRS = 300;
export const BROWSE_CONCURRENCY = 16;
const BROWSE_MAX_MOUNTS = 6;
const BROWSE_MAX_AUTHORIZED = 3;

const HIDDEN_NOISE_DIR_NAMES = new Set([
  "node_modules",
  "__pycache__",
  "dist",
  "build",
  "vendor",
  "$recycle.bin",
  "system volume information",
  "appdata",
]);

const INTERNAL_FORBIDDEN_SEGMENTS = new Set([
  ".rcodex",
  ".gemini",
  "antigravity-profiles",
  "taskbots",
  "botgroups",
  "_worktrees",
  "node_modules",
]);

const WIN32_DRIVE_ROOT_RE = /^[A-Za-z]:[\\/]?$/;

export interface OfficeFolderShortcut {
  id: string;
  label: string;
  kind: "home" | "desktop" | "documents" | "downloads" | "mount" | "authorized";
  path: string;
  canBind: boolean;
}

export interface OfficeBrowseDirectoryItem {
  name: string;
  path: string;
  alreadyBound: boolean;
  boundFolderId?: string;
  boundAlias?: string;
  canBind: boolean;
}

export interface OfficeLocalFolderBrowseResult {
  shortcuts: OfficeFolderShortcut[];
  currentPath: string;
  currentName: string;
  parentPath: string | null;
  canBindCurrent: boolean;
  currentAlreadyBound: boolean;
  currentBoundAlias?: string;
  bindDisabledReason?: string;
  breadcrumbs: Array<{ name: string; path: string }>;
  directories: OfficeBrowseDirectoryItem[];
  currentFileCount: number;
  total: number;
  truncated: boolean;
  truncatedHint?: string;
}

export interface OfficeLocalFolderBrowseOptions {
  /** 测试专用注入项：覆盖默认家目录与平台（生产调用不传）。 */
  homeDir?: string;
  /** 测试专用注入项：当 homeDir 为空或命中内部路径时的回退家目录（生产默认 os.userInfo().homedir）。 */
  fallbackHomeDir?: string;
  platform?: NodeJS.Platform;
  mountContainers?: string[];
  /** 测试专用：允许指定测试根目录不受 /tmp 过滤影响。 */
  allowedTestRoot?: string;
}

function safeUserInfoHomedir(): string {
  try {
    return os.userInfo().homedir || "";
  } catch {
    return "";
  }
}

/**
 * 解析有效的用户家目录：
 * 当进程 HOME 环境变量被重定向至内部隔离目录（如 antigravity-profiles）触发过滤时，
 * 自动回退至系统真实家目录（os.userInfo().homedir）。
 */
function resolveEffectiveHomeDir(
  store: OfficeLocalFoldersStore,
  options?: OfficeLocalFolderBrowseOptions,
): string {
  const primary = (options?.homeDir ?? os.homedir() ?? "").trim();
  if (primary) {
    const resolvedPrimary = path.resolve(primary);
    if (!isSensitiveOrInternalPath(resolvedPrimary, store.gatewayDataDir, options)) {
      return resolvedPrimary;
    }
  }
  const fallback = (options?.fallbackHomeDir ?? (options?.homeDir !== undefined ? "" : safeUserInfoHomedir())).trim();
  if (fallback) {
    const resolvedFallback = path.resolve(fallback);
    if (!isSensitiveOrInternalPath(resolvedFallback, store.gatewayDataDir, options)) {
      return resolvedFallback;
    }
  }
  return "";
}

function isSameOrInside(parentDir: string, candidatePath: string): boolean {
  const normParent = parentDir.endsWith(path.sep) ? parentDir : parentDir + path.sep;
  return candidatePath === parentDir || candidatePath.startsWith(normParent);
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
  return new Promise<T | undefined>((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(undefined);
      }
    }, ms);
    promise.then(
      (val) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(val);
        }
      },
      () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(undefined);
        }
      },
    );
  });
}

async function runWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<R | undefined>,
): Promise<R[]> {
  const out: R[] = [];
  let cursor = 0;
  const next = async () => {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      const val = await worker(items[idx]!);
      if (val !== undefined) out.push(val);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, next));
  return out;
}

/** 判定是否为允许浏览下钻但不可直接绑定的中转挂载容器（如 /mnt、/Volumes、D:\）。 */
export function isTransitMountContainer(
  targetPath: string,
  platform: NodeJS.Platform = process.platform,
  extraContainers?: readonly string[],
): boolean {
  if (extraContainers?.some((c) => path.resolve(c) === path.resolve(targetPath))) {
    return true;
  }
  if (platform === "win32" || WIN32_DRIVE_ROOT_RE.test(targetPath)) {
    return WIN32_DRIVE_ROOT_RE.test(targetPath);
  }
  const norm = path.posix.normalize(targetPath.replace(/\\/g, "/"));
  if (norm === "/mnt" || norm === "/Volumes" || norm === "/media" || norm === "/run/media") {
    return true;
  }
  if (/^\/(media|run\/media)\/[^/]+$/.test(norm)) {
    return true;
  }
  return false;
}

function isInsideTmpDir(canonicalPath: string, allowedTestRoot?: string): boolean {
  const resolved = path.resolve(canonicalPath);
  if (allowedTestRoot && isSameOrInside(path.resolve(allowedTestRoot), resolved)) {
    return false;
  }
  const tmpRoots = [os.tmpdir(), "/tmp", "/var/tmp", "/private/tmp"];
  for (const tmp of tmpRoots) {
    if (!tmp) continue;
    if (isSameOrInside(path.resolve(tmp), resolved)) return true;
  }
  return false;
}

function hasInternalNoiseSegment(canonicalPath: string, allowedTestRoot?: string): boolean {
  let checkPath = path.resolve(canonicalPath);
  if (allowedTestRoot) {
    const resolvedTestRoot = path.resolve(allowedTestRoot);
    if (isSameOrInside(resolvedTestRoot, checkPath)) {
      checkPath = path.relative(resolvedTestRoot, checkPath);
    }
  }
  const segments = checkPath.replace(/\\/g, "/").split("/").filter(Boolean);
  for (const seg of segments) {
    if (seg.startsWith(".")) return true;
    if (INTERNAL_FORBIDDEN_SEGMENTS.has(seg.toLowerCase())) return true;
  }
  return false;
}

function isSensitiveOrInternalPath(
  canonicalPath: string,
  gatewayDataDir: string,
  options?: OfficeLocalFolderBrowseOptions,
): boolean {
  if (isInsideTmpDir(canonicalPath, options?.allowedTestRoot)) return true;
  if (hasInternalNoiseSegment(canonicalPath, options?.allowedTestRoot)) return true;
  try {
    assertNotSensitiveLocalFolder(canonicalPath, gatewayDataDir);
  } catch {
    return true;
  }
  return false;
}

function isBrowseablePath(
  canonicalPath: string,
  gatewayDataDir: string,
  platform: NodeJS.Platform,
  options?: OfficeLocalFolderBrowseOptions,
): boolean {
  if (isTransitMountContainer(canonicalPath, platform, options?.mountContainers)) {
    return true;
  }
  return !isSensitiveOrInternalPath(canonicalPath, gatewayDataDir, options);
}

async function probeReadableRealDir(
  candidatePath: string,
  timeoutMs = BROWSE_SHORTCUT_TIMEOUT_MS,
): Promise<string | undefined> {
  return withTimeout(
    (async () => {
      const lst = await fsp.lstat(candidatePath);
      if (lst.isSymbolicLink() || !lst.isDirectory()) return undefined;
      const real = await fsp.realpath(candidatePath);
      await fsp.access(real, fs.constants.R_OK | fs.constants.X_OK);
      return real;
    })(),
    timeoutMs,
  );
}

async function hasGatewayCredentialsFile(dirPath: string): Promise<boolean> {
  try {
    await fsp.access(path.join(dirPath, "credentials.local.enc"), fs.constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

async function discoverShortcuts(
  store: OfficeLocalFoldersStore,
  platform: NodeJS.Platform,
  homeDir: string,
  options?: OfficeLocalFolderBrowseOptions,
): Promise<OfficeFolderShortcut[]> {
  const shortcuts: OfficeFolderShortcut[] = [];
  const seenPaths = new Set<string>();
  const tryPush = (item: OfficeFolderShortcut) => {
    if (seenPaths.has(item.path)) return;
    seenPaths.add(item.path);
    shortcuts.push(item);
  };

  // 1. 用户个人常用位置（固定人性化排序）
  const resolvedHome = homeDir ? path.resolve(homeDir) : "";
  const homeReal = resolvedHome
    && !isSensitiveOrInternalPath(resolvedHome, store.gatewayDataDir, options)
    ? await probeReadableRealDir(resolvedHome)
    : undefined;

  if (homeReal) {
    tryPush({ id: "home", label: "主目录", kind: "home", path: homeReal, canBind: true });

    const personalDefs: Array<{
      id: "desktop" | "documents" | "downloads";
      label: string;
      candidates: string[];
    }> = [
      { id: "desktop", label: "桌面", candidates: ["Desktop", "桌面"] },
      { id: "documents", label: "文档", candidates: ["Documents", "文档"] },
      { id: "downloads", label: "下载", candidates: ["Downloads", "下载"] },
    ];

    const personalResults = await Promise.all(
      personalDefs.map(async (def) => {
        for (const name of def.candidates) {
          const p = path.join(homeReal, name);
          const real = await probeReadableRealDir(p);
          if (real && !isSensitiveOrInternalPath(real, store.gatewayDataDir, options)) {
            return { id: def.id, label: def.label, kind: def.id, path: real, canBind: true } satisfies OfficeFolderShortcut;
          }
        }
        return undefined;
      }),
    );
    for (const item of personalResults) {
      if (item) tryPush(item);
    }
  }

  // 2. 外置磁盘 / NAS / 业务挂载点（最多 6 个）
  let mountCount = 0;
  const addMount = (label: string, mountPath: string, canBind: boolean) => {
    if (mountCount >= BROWSE_MAX_MOUNTS || seenPaths.has(mountPath)) return;
    mountCount += 1;
    tryPush({ id: `mount_${mountCount}`, label, kind: "mount", path: mountPath, canBind });
  };

  if (platform === "win32") {
    const driveLetters = ["D", "E", "F", "G", "H", "I", "J", "K"];
    const probes = await Promise.all(
      driveLetters.map(async (letter) => {
        const root = `${letter}:\\`;
        const real = await probeReadableRealDir(root);
        return real ? { label: `${letter} 盘`, path: real } : undefined;
      }),
    );
    for (const hit of probes) {
      if (hit) addMount(hit.label, hit.path, false);
    }
  } else {
    const user = (() => {
      try {
        return os.userInfo().username;
      } catch {
        return "";
      }
    })();
    const mountParents = options?.mountContainers
      ?? (platform === "darwin"
        ? ["/Volumes"]
        : ["/mnt", ...(user ? [`/media/${user}`, `/run/media/${user}`] : [])]);

    for (const parent of mountParents) {
      if (mountCount >= BROWSE_MAX_MOUNTS) break;
      const realParent = await probeReadableRealDir(parent);
      if (!realParent) continue;
      const children = await withTimeout(fsp.readdir(realParent, { withFileTypes: true }), BROWSE_SHORTCUT_TIMEOUT_MS);
      if (!children) continue;

      let addedSub = 0;
      for (const entry of children) {
        if (mountCount >= BROWSE_MAX_MOUNTS) break;
        if (entry.name.startsWith(".") || entry.isSymbolicLink() || !entry.isDirectory()) continue;
        const childPath = path.join(realParent, entry.name);
        const childReal = await probeReadableRealDir(childPath);
        if (!childReal || childReal === "/") continue;
        if (isSensitiveOrInternalPath(childReal, store.gatewayDataDir, options)) continue;
        addMount(entry.name, childReal, true);
        addedSub += 1;
      }
      // 若挂载容器存在但暂无直接子卷或需作为中转入口，提供中转快捷项（canBind: false）
      if (addedSub === 0 && isTransitMountContainer(realParent, platform, options?.mountContainers)) {
        addMount(path.basename(realParent) || "外置存储", realParent, false);
      }
    }
  }

  // 3. 洁净业务授权根补充（最多 3 个，强制剔除 Gateway 数据目录、/tmp 与内部噪音）
  let authCount = 0;
  for (const root of store.getAllowedRoots()) {
    if (authCount >= BROWSE_MAX_AUTHORIZED) break;
    const real = await probeReadableRealDir(root);
    if (!real || seenPaths.has(real)) continue;
    if (isSensitiveOrInternalPath(real, store.gatewayDataDir, options)) continue;
    if (await hasGatewayCredentialsFile(real)) continue;
    authCount += 1;
    tryPush({
      id: `auth_${authCount}`,
      label: path.basename(real) || real,
      kind: "authorized",
      path: real,
      canBind: true,
    });
  }

  return shortcuts;
}

function buildBreadcrumbs(
  currentPath: string,
  shortcuts: readonly OfficeFolderShortcut[],
): Array<{ name: string; path: string }> {
  let best: OfficeFolderShortcut | undefined;
  for (const sc of shortcuts) {
    if (isSameOrInside(sc.path, currentPath)) {
      if (!best || sc.path.length > best.path.length) best = sc;
    }
  }

  if (best) {
    const crumbs: Array<{ name: string; path: string }> = [{ name: best.label, path: best.path }];
    const rel = path.relative(best.path, currentPath);
    if (rel && rel !== ".") {
      const parts = rel.split(path.sep).filter(Boolean);
      let acc = best.path;
      for (const seg of parts) {
        acc = path.join(acc, seg);
        crumbs.push({ name: seg, path: acc });
      }
    }
    return crumbs;
  }

  // 未命中任何快捷位置（如手动粘贴独立路径）：仅返回当前路径末级，避免暴露不可访问系统根
  const name = path.basename(currentPath) || currentPath;
  return [{ name, path: currentPath }];
}

/**
 * 办公模式专用洁净目录浏览服务（ARCH-25b）：
 * - 零修改研发态 `/filesystem/list` 与 `WorkspaceDirectoryPicker`；
 * - 跨平台探测真实常用位置并剔除 Gateway 内部与 `/tmp` 路径；
 * - 有界流式 `opendir`（3,000 原始项 / 300 目录，16 并发可读校验），同一次扫描顺手统计 `currentFileCount`。
 */
export async function browseOfficeLocalFolders(
  store: OfficeLocalFoldersStore,
  params: { path?: string; q?: string },
  options?: OfficeLocalFolderBrowseOptions,
): Promise<OfficeLocalFolderBrowseResult> {
  const platform = options?.platform ?? process.platform;
  const homeDir = resolveEffectiveHomeDir(store, options);
  const query = (params.q ?? "").trim().toLowerCase();

  const [shortcuts, boundMap] = await Promise.all([
    discoverShortcuts(store, platform, homeDir, options),
    store.getBoundPathMap(),
  ]);

  const rawPath = typeof params.path === "string" ? params.path.trim() : "";
  let currentPath = "";

  if (!rawPath) {
    // 默认起始目录优先级：文档 → 桌面 → 主目录 → 其余首个可用快捷位置（如外置/共享挂载）
    const preferred =
      shortcuts.find((s) => s.kind === "documents")
      ?? shortcuts.find((s) => s.kind === "desktop")
      ?? shortcuts.find((s) => s.kind === "home")
      ?? shortcuts[0];
    if (!preferred) {
      return {
        shortcuts,
        currentPath: "",
        currentName: "",
        parentPath: null,
        canBindCurrent: false,
        currentAlreadyBound: false,
        bindDisabledReason: "当前没有可直接浏览的常用文件夹，请手动粘贴文件夹路径。",
        breadcrumbs: [],
        directories: [],
        currentFileCount: 0,
        total: 0,
        truncated: false,
      };
    }
    currentPath = preferred.path;
  } else {
    if (
      rawPath.length > MAX_LOCAL_PATH_LENGTH
      || rawPath.includes("\0")
      || (!path.isAbsolute(rawPath) && !WIN32_DRIVE_ROOT_RE.test(rawPath))
    ) {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "LOCAL_FOLDER_INVALID_PATH",
        userMessage: "请输入完整的文件夹路径。",
        retryable: false,
      });
    }

    let lst: fs.Stats;
    try {
      lst = await fsp.lstat(rawPath);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code;
      if (code === "EACCES" || code === "EPERM") {
        throw new OfficeActionError({
          statusCode: 403,
          errorCode: "LOCAL_FOLDER_UNAVAILABLE",
          userMessage: "当前没有权限打开这个文件夹。",
          retryable: false,
        });
      }
      throw new OfficeActionError({
        statusCode: 404,
        errorCode: "LOCAL_FOLDER_UNAVAILABLE",
        userMessage: "找不到这个文件夹，请检查路径是否正确。",
        retryable: false,
      });
    }

    if (lst.isSymbolicLink()) {
      throw new OfficeActionError({
        statusCode: 403,
        errorCode: "LOCAL_SYMLINK_FORBIDDEN",
        userMessage: "出于安全保护，暂不支持选择快捷方式或符号链接。",
        retryable: false,
      });
    }
    if (!lst.isDirectory()) {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "LOCAL_FOLDER_NOT_DIRECTORY",
        userMessage: "请选择文件夹，而不是单个文件。",
        retryable: false,
      });
    }

    const realPath = await fsp.realpath(rawPath);
    if (!isBrowseablePath(realPath, store.gatewayDataDir, platform, options)) {
      throw new OfficeActionError({
        statusCode: 403,
        errorCode: "LOCAL_FOLDER_FORBIDDEN",
        userMessage: "该系统目录受安全保护，请选择具体业务文件夹。",
        retryable: false,
      });
    }

    try {
      await fsp.access(realPath, fs.constants.R_OK | fs.constants.X_OK);
    } catch {
      throw new OfficeActionError({
        statusCode: 403,
        errorCode: "LOCAL_FOLDER_UNAVAILABLE",
        userMessage: "当前没有权限打开这个文件夹。",
        retryable: false,
      });
    }

    currentPath = realPath;
  }

  const isTransit = isTransitMountContainer(currentPath, platform, options?.mountContainers);
  const currentBound = boundMap.get(currentPath);
  const currentAlreadyBound = Boolean(currentBound);
  const canBindCurrent = !isTransit && !currentAlreadyBound;
  const bindDisabledReason = isTransit
    ? "请继续进入下级具体业务文件夹后再添加。"
    : currentAlreadyBound
      ? `该文件夹已添加为「${currentBound!.alias}」。`
      : undefined;

  // 有界流式扫描当前目录：同一次 opendir 收集干净子目录 + 零额外 IO 顺手统计 currentFileCount
  const macUserLibrary = platform === "darwin" && homeDir ? path.join(path.resolve(homeDir), "Library") : "";
  const candidateDirs: Array<{ name: string; absPath: string }> = [];
  let rawScanned = 0;
  let currentFileCount = 0;
  let truncated = false;
  let dir: fs.Dir | undefined;
  let closedByLoop = false;

  try {
    dir = await fsp.opendir(currentPath, { bufferSize: 128 });
    for await (const dirent of dir) {
      rawScanned += 1;
      if (rawScanned > BROWSE_MAX_RAW_ENTRIES) {
        truncated = true;
        break;
      }
      if (dirent.isSymbolicLink() || dirent.name.startsWith(".")) continue;

      if (dirent.isFile()) {
        if (!isNoiseEntryName(dirent.name)) {
          currentFileCount += 1;
        }
        continue;
      }

      if (!dirent.isDirectory()) continue;
      if (HIDDEN_NOISE_DIR_NAMES.has(dirent.name.toLowerCase())) continue;

      const absPath = path.join(currentPath, dirent.name);
      if (macUserLibrary && absPath === macUserLibrary) continue;
      if (query && !dirent.name.toLowerCase().includes(query)) continue;
      if (
        !isTransitMountContainer(absPath, platform, options?.mountContainers)
        && isSensitiveOrInternalPath(absPath, store.gatewayDataDir, options)
      ) {
        continue;
      }

      if (candidateDirs.length >= BROWSE_MAX_DIRS) {
        truncated = true;
        continue;
      }
      candidateDirs.push({ name: dirent.name, absPath });
    }
    closedByLoop = !truncated || rawScanned <= BROWSE_MAX_RAW_ENTRIES;
  } catch {
    throw new OfficeActionError({
      statusCode: 403,
      errorCode: "LOCAL_FOLDER_UNAVAILABLE",
      userMessage: "当前没有权限打开这个文件夹。",
      retryable: false,
    });
  } finally {
    if (dir && !closedByLoop) {
      await dir.close().catch(() => undefined);
    }
  }

  const verifiedDirs = await runWithConcurrency(candidateDirs, BROWSE_CONCURRENCY, async (item) => {
    try {
      const lst = await fsp.lstat(item.absPath);
      if (lst.isSymbolicLink() || !lst.isDirectory()) return undefined;
      const realChild = await fsp.realpath(item.absPath);
      if (!isBrowseablePath(realChild, store.gatewayDataDir, platform, options)) return undefined;
      await fsp.access(realChild, fs.constants.R_OK | fs.constants.X_OK);
      const bound = boundMap.get(realChild);
      const childIsTransit = isTransitMountContainer(realChild, platform, options?.mountContainers);
      return {
        name: item.name,
        path: realChild,
        alreadyBound: Boolean(bound),
        ...(bound ? { boundFolderId: bound.folderId, boundAlias: bound.alias } : {}),
        canBind: !childIsTransit && !bound,
      } satisfies OfficeBrowseDirectoryItem;
    } catch {
      return undefined;
    }
  });

  verifiedDirs.sort((a, b) => a.name.localeCompare(b.name, "zh-Hans-CN", { sensitivity: "base" }));

  const rawParent = path.dirname(currentPath);
  let parentPath: string | null = null;
  if (rawParent && rawParent !== currentPath) {
    if (isBrowseablePath(rawParent, store.gatewayDataDir, platform, options)) {
      const readableParent = await probeReadableRealDir(rawParent, 300);
      if (readableParent) parentPath = readableParent;
    }
  }

  const matchedShortcut = shortcuts.find((s) => s.path === currentPath);
  const currentName = matchedShortcut?.label ?? (path.basename(currentPath) || currentPath);

  return {
    shortcuts,
    currentPath,
    currentName,
    parentPath,
    canBindCurrent,
    currentAlreadyBound,
    ...(currentBound ? { currentBoundAlias: currentBound.alias } : {}),
    ...(bindDisabledReason ? { bindDisabledReason } : {}),
    breadcrumbs: buildBreadcrumbs(currentPath, shortcuts),
    directories: verifiedDirs,
    currentFileCount,
    total: verifiedDirs.length,
    truncated,
    ...(truncated ? { truncatedHint: "当前文件夹子目录较多，已展示前 300 个，可输入关键词筛选。" } : {}),
  };
}
