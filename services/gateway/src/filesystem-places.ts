import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isSensitiveReferencedFilePath } from "./botgroup/botgroup-referenced-file-path.js";

export interface FilesystemPlaceItem {
  id: string;
  label: string;
  path: string;
  section: "common" | "storage";
  icon: "home" | "desktop" | "documents" | "downloads" | "drive";
}

export interface FilesystemPlacesResponse {
  places: FilesystemPlaceItem[];
  defaultPath: string;
  platform: NodeJS.Platform;
}

export interface DiscoverFilesystemPlacesOptions {
  platform?: NodeJS.Platform;
  homedir?: string;
  env?: NodeJS.ProcessEnv;
  configuredRoots?: readonly string[];
  dataDir?: string;
}

const MAX_COMMON_PLACES = 16;
const MAX_STORAGE_PLACES = 16;

function slugifyPlaceId(input: string): string {
  const cleaned = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || "vol";
}

function resolveReadableDirectory(
  candidate: string,
  dataDir: string | undefined,
): string | undefined {
  if (!candidate || !path.isAbsolute(candidate)) return undefined;
  let real: string;
  try {
    real = fs.realpathSync(candidate);
    if (!fs.statSync(real).isDirectory()) return undefined;
    fs.accessSync(real, fs.constants.R_OK | fs.constants.X_OK);
  } catch {
    return undefined;
  }
  const dataDirs = dataDir ? [dataDir] : undefined;
  if (isSensitiveReferencedFilePath(real, dataDirs) || isSensitiveReferencedFilePath(candidate, dataDirs)) {
    return undefined;
  }
  return real;
}

function listChildDirectories(parentDir: string, limit: number): Array<{ name: string; fullPath: string }> {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(parentDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const results: Array<{ name: string; fullPath: string }> = [];
  for (const entry of entries) {
    if (results.length >= limit) break;
    if (!entry.name || entry.name.startsWith(".")) continue;
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
    results.push({ name: entry.name, fullPath: path.join(parentDir, entry.name) });
  }
  return results;
}

function currentPosixUsername(env: NodeJS.ProcessEnv): string | undefined {
  const fromEnv = env.USER?.trim() || env.LOGNAME?.trim();
  if (fromEnv) return fromEnv;
  try {
    return os.userInfo().username || undefined;
  } catch {
    return undefined;
  }
}

/**
 * 有界、纯本地只读探测当前宿主机常用位置与外部存储卷（目标 < 50ms），
 * 按 realpath 去重并经 isSensitiveReferencedFilePath 过滤。
 */
export function discoverFilesystemPlaces(
  options: DiscoverFilesystemPlacesOptions = {},
): FilesystemPlacesResponse {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const home = options.homedir ?? os.homedir();
  const dataDir = options.dataDir;

  const places: FilesystemPlaceItem[] = [];
  const seenPaths = new Set<string>();
  const usedIds = new Set<string>();

  const makeUniqueId = (base: string): string => {
    if (!usedIds.has(base)) {
      usedIds.add(base);
      return base;
    }
    let idx = 2;
    while (usedIds.has(`${base}-${idx}`)) idx += 1;
    const next = `${base}-${idx}`;
    usedIds.add(next);
    return next;
  };

  let commonCount = 0;
  let storageCount = 0;

  const tryAdd = (
    rawPath: string,
    item: Omit<FilesystemPlaceItem, "path" | "id"> & { id: string },
  ): void => {
    if (item.section === "common" && commonCount >= MAX_COMMON_PLACES) return;
    if (item.section === "storage" && storageCount >= MAX_STORAGE_PLACES) return;
    const real = resolveReadableDirectory(rawPath, dataDir);
    if (!real || seenPaths.has(real)) return;
    seenPaths.add(real);
    places.push({
      ...item,
      id: makeUniqueId(item.id),
      path: real,
    });
    if (item.section === "common") commonCount += 1;
    else storageCount += 1;
  };

  // 1. 常用位置（common）
  if (home) {
    tryAdd(home, { id: "home", label: "主目录", section: "common", icon: "home" });
    tryAdd(path.join(home, "Desktop"), { id: "desktop", label: "桌面", section: "common", icon: "desktop" });
    tryAdd(path.join(home, "Documents"), { id: "documents", label: "文档", section: "common", icon: "documents" });
    tryAdd(path.join(home, "Downloads"), { id: "downloads", label: "下载", section: "common", icon: "downloads" });
  }

  // 2. 外部存储（storage）
  if (platform === "win32") {
    for (let code = 67; code <= 90 && storageCount < MAX_STORAGE_PLACES; code += 1) {
      const letter = String.fromCharCode(code);
      const drivePath = `${letter}:\\`;
      tryAdd(drivePath, {
        id: `storage:${letter.toLowerCase()}`,
        label: `${letter}:`,
        section: "storage",
        icon: "drive",
      });
    }
  } else if (platform === "darwin") {
    const rootReal = (() => {
      try { return fs.realpathSync("/"); } catch { return "/"; }
    })();
    for (const child of listChildDirectories("/Volumes", MAX_STORAGE_PLACES)) {
      const real = resolveReadableDirectory(child.fullPath, dataDir);
      if (!real || real === rootReal || seenPaths.has(real)) continue;
      tryAdd(real, {
        id: `storage:${slugifyPlaceId(child.name)}`,
        label: child.name,
        section: "storage",
        icon: "drive",
      });
    }
  } else {
    // Linux / POSIX：/ 下 /^data\d*$/、/mnt/*、/media/<user>/*
    try {
      const rootEntries = fs.readdirSync("/", { withFileTypes: true });
      for (const entry of rootEntries) {
        if (storageCount >= MAX_STORAGE_PLACES) break;
        if (!/^data\d*$/.test(entry.name)) continue;
        if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
        tryAdd(path.join("/", entry.name), {
          id: `storage:${slugifyPlaceId(entry.name)}`,
          label: `/${entry.name}`,
          section: "storage",
          icon: "drive",
        });
      }
    } catch {
      // 忽略根目录不可列举场景。
    }

    for (const child of listChildDirectories("/mnt", MAX_STORAGE_PLACES)) {
      if (storageCount >= MAX_STORAGE_PLACES) break;
      tryAdd(child.fullPath, {
        id: `storage:mnt-${slugifyPlaceId(child.name)}`,
        label: child.name,
        section: "storage",
        icon: "drive",
      });
    }

    const username = currentPosixUsername(env);
    if (username) {
      for (const child of listChildDirectories(path.join("/media", username), MAX_STORAGE_PLACES)) {
        if (storageCount >= MAX_STORAGE_PLACES) break;
        tryAdd(child.fullPath, {
          id: `storage:media-${slugifyPlaceId(child.name)}`,
          label: child.name,
          section: "storage",
          icon: "drive",
        });
      }
    }
  }

  // 3. 并入尚未出现的 configured roots
  for (const root of options.configuredRoots ?? []) {
    if (storageCount >= MAX_STORAGE_PLACES) break;
    const base = path.basename(root) || root;
    tryAdd(root, {
      id: `storage:${slugifyPlaceId(base)}`,
      label: base,
      section: "storage",
      icon: "drive",
    });
  }

  const defaultPath =
    places.find((item) => item.section === "common")?.path
    ?? places[0]?.path
    ?? "";

  return { places, defaultPath, platform };
}
