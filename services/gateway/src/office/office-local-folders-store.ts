import { randomBytes } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { writeJsonFileAtomic } from "../atomic-json-file.js";
import { FilesystemRootsError, type FilesystemRootsStore } from "../filesystem-roots-store.js";
import { isPathWithinAllowedRoots } from "../workspace-path.js";
import { OfficeActionError, resolveOfficeDataDir, stripPathsForUser } from "./office-types.js";

export const MAX_OFFICE_LOCAL_FOLDERS = 24;
export const LOCAL_FOLDER_PROBE_TIMEOUT_MS = 1_500;
export const LOCAL_FOLDER_ID_RE = /^lfd_[a-f0-9]{12}$/;
export const MAX_LOCAL_ALIAS_LENGTH = 40;
export const MAX_LOCAL_PATH_LENGTH = 4_096;
const MAX_STORAGE_BYTES = 256 * 1024;
const LOCAL_FOLDERS_FILE_NAME = "local-folders.json";

export interface OfficeLocalFolderRecord {
  folderId: string;
  alias: string;
  canonicalPath: string;
  /** 预留目录级只读锁位，默认 false。 */
  readOnly?: boolean;
  addedAt: string;
  updatedAt: string;
}

interface OfficeLocalFoldersDocument {
  version: 1;
  folders: OfficeLocalFolderRecord[];
}

export interface OfficeLocalFolderView {
  folderId: string;
  alias: string;
  /** 仅用于展示定位（脱敏不暴露多余内部信息，前端默认用 alias）。 */
  pathLabel: string;
  readOnly?: boolean;
  status: "available" | "unavailable";
  statusMessage?: string;
  addedAt: string;
  updatedAt: string;
}

const POSIX_EXACT_FORBIDDEN = new Set(["/", "/home", "/Users", "/root"]);
const POSIX_PREFIX_FORBIDDEN = [
  "/etc",
  "/proc",
  "/sys",
  "/dev",
  "/boot",
  "/sbin",
  "/usr/sbin",
  "/run",
  "/var/run",
  "/private/etc",
  "/private/var/db",
  "/System",
  "/Library/Keychains",
];
const SENSITIVE_PATH_SEGMENTS = new Set([".ssh", ".gnupg", ".aws", ".kube", ".docker"]);
const WIN32_DRIVE_ROOT_RE = /^[A-Za-z]:\\?$/;
const WIN32_PREFIX_FORBIDDEN = [
  "c:\\windows",
  "c:\\program files",
  "c:\\program files (x86)",
  "c:\\programdata",
];

function isSameOrInside(parentDir: string, candidatePath: string): boolean {
  const normParent = parentDir.endsWith(path.sep) ? parentDir : parentDir + path.sep;
  return candidatePath === parentDir || candidatePath.startsWith(normParent);
}

function isPosixSameOrInside(parentDir: string, candidatePath: string): boolean {
  const normParent = parentDir.endsWith("/") ? parentDir : `${parentDir}/`;
  return candidatePath === parentDir || candidatePath.startsWith(normParent);
}

/** 跨平台敏感系统目录与 Gateway 数据目录自保护黑名单（Fail-Closed 硬拒绝）。 */
export function assertNotSensitiveLocalFolder(canonicalPath: string, gatewayDataDir: string): void {
  const forbiddenError = () =>
    new OfficeActionError({
      statusCode: 403,
      errorCode: "LOCAL_FOLDER_FORBIDDEN",
      userMessage: "该系统目录受安全保护，请选择具体业务文件夹。",
      retryable: false,
    });

  // POSIX 规则校验
  const posixNorm = path.posix.normalize(canonicalPath.replace(/\\/g, "/"));
  if (POSIX_EXACT_FORBIDDEN.has(posixNorm)) throw forbiddenError();
  for (const prefix of POSIX_PREFIX_FORBIDDEN) {
    if (isPosixSameOrInside(prefix, posixNorm)) throw forbiddenError();
  }
  const segments = posixNorm.split("/").filter(Boolean);
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i]!;
    if (SENSITIVE_PATH_SEGMENTS.has(seg)) throw forbiddenError();
    if (seg === ".config" && segments[i + 1] === "gcloud") throw forbiddenError();
  }

  // Windows 规则校验
  if (WIN32_DRIVE_ROOT_RE.test(canonicalPath)) throw forbiddenError();
  const winLower = canonicalPath.replace(/\//g, "\\").toLowerCase();
  for (const prefix of WIN32_PREFIX_FORBIDDEN) {
    if (winLower === prefix || winLower.startsWith(`${prefix}\\`)) throw forbiddenError();
  }

  // Gateway 自身数据目录自保护（严禁暴露凭据密文与内部索引）
  const resolvedDataDir = path.resolve(gatewayDataDir);
  if (isSameOrInside(resolvedDataDir, path.resolve(canonicalPath))) {
    throw forbiddenError();
  }
}

export function sanitizeFolderAlias(rawAlias: unknown, fallbackPath: string): string {
  const candidate = typeof rawAlias === "string" ? rawAlias : "";
  const cleaned = stripPathsForUser(candidate)
    .replace(/[\r\n\t\x00-\x1f\x7f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_LOCAL_ALIAS_LENGTH);
  if (cleaned) return cleaned;
  const base = path.basename(fallbackPath).replace(/[\r\n\t\x00-\x1f\x7f]+/g, " ").trim();
  return (base || "本地文件夹").slice(0, MAX_LOCAL_ALIAS_LENGTH);
}

/** 仅向 UI 展示末尾两级目录名，隐藏晦涩系统绝对前缀。 */
export function buildSafeFolderPathLabel(canonicalPath: string): string {
  const parts = canonicalPath.split(/[\\/]+/).filter(Boolean);
  if (parts.length <= 2) return canonicalPath;
  return `…/${parts.slice(-2).join("/")}`;
}

export interface OfficeLocalFoldersStoreOptions {
  filesystemRootsStore?: FilesystemRootsStore;
  allowedFilesystemRoots?: string[];
  onRootPublished?: (canonicalRoot: string) => void;
  probeTimeoutMs?: number;
}

/**
 * 办公模式本地文件夹绑定独立存储（`<officeDir>/local-folders.json`，权限 `0o600`）：
 * - 与 `workspace.preset.json` 物理隔离，避免迁移导出泄露本机绝对路径；
 * - 新增目录经敏感系统黑名单拦截后协同登记入 `FilesystemRootsStore`；
 * - 改别名与解除绑定绝不触碰宿主机磁盘文件。
 */
export class OfficeLocalFoldersStore {
  readonly filePath: string;
  readonly gatewayDataDir: string;
  private readonly probeTimeoutMs: number;
  private readonly options: OfficeLocalFoldersStoreOptions;
  private folders: OfficeLocalFolderRecord[] = [];
  private loaded = false;
  private loadPromise?: Promise<void>;
  private queue: Promise<void> = Promise.resolve();

  constructor(dataDir: string, options: OfficeLocalFoldersStoreOptions = {}) {
    this.gatewayDataDir = path.resolve(dataDir);
    this.filePath = path.join(resolveOfficeDataDir(dataDir), LOCAL_FOLDERS_FILE_NAME);
    this.probeTimeoutMs = options.probeTimeoutMs ?? LOCAL_FOLDER_PROBE_TIMEOUT_MS;
    this.options = options;
  }

  getAllowedRoots(): string[] {
    if (this.options.filesystemRootsStore) {
      return this.options.filesystemRootsStore.roots;
    }
    return this.options.allowedFilesystemRoots ?? [];
  }

  async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    if (!this.loadPromise) {
      this.loadPromise = this.loadFromDisk().finally(() => {
        this.loadPromise = undefined;
      });
    }
    await this.loadPromise;
  }

  private async loadFromDisk(): Promise<void> {
    try {
      const handle = await fsp.open(this.filePath, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
      let raw: string;
      try {
        const stat = await handle.stat();
        if (!stat.isFile() || stat.size > MAX_STORAGE_BYTES) throw new Error("invalid_storage");
        raw = await handle.readFile("utf8");
      } finally {
        await handle.close();
      }
      const parsed = JSON.parse(raw) as Partial<OfficeLocalFoldersDocument>;
      if (parsed?.version !== 1 || !Array.isArray(parsed.folders)) {
        this.folders = [];
      } else {
        this.folders = parsed.folders
          .filter(
            (item): item is OfficeLocalFolderRecord =>
              Boolean(item)
              && typeof item.folderId === "string"
              && LOCAL_FOLDER_ID_RE.test(item.folderId)
              && typeof item.alias === "string"
              && typeof item.canonicalPath === "string"
              && path.isAbsolute(item.canonicalPath),
          )
          .slice(0, MAX_OFFICE_LOCAL_FOLDERS);
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") {
        console.warn("[office-local-folders] 读取绑定配置异常，已安全回退为空列表");
      }
      this.folders = [];
    }
    this.loaded = true;
  }

  private persistAtomic(next: OfficeLocalFolderRecord[]): void {
    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const doc: OfficeLocalFoldersDocument = { version: 1, folders: next };
    writeJsonFileAtomic(this.filePath, doc, {
      writeFileSync: (file, content, encoding) =>
        fs.writeFileSync(file, content, { encoding, mode: 0o600, flag: "wx" }),
    });
  }

  private runSerial<T>(task: () => Promise<T>): Promise<T> {
    const op = this.queue.then(task);
    this.queue = op.then(() => undefined, () => undefined);
    return op;
  }

  async getRecord(folderId: string): Promise<OfficeLocalFolderRecord | undefined> {
    if (!LOCAL_FOLDER_ID_RE.test(folderId)) return undefined;
    await this.ensureLoaded();
    return this.folders.find((f) => f.folderId === folderId);
  }

  /** 返回已绑定目录的规范路径映射表，供办公浏览端点标记已添加状态。 */
  async getBoundPathMap(): Promise<Map<string, { folderId: string; alias: string }>> {
    await this.ensureLoaded();
    const map = new Map<string, { folderId: string; alias: string }>();
    for (const f of this.folders) {
      map.set(f.canonicalPath, { folderId: f.folderId, alias: f.alias });
    }
    return map;
  }

  async listFolders(): Promise<{
    folders: OfficeLocalFolderView[];
    maxFolders: number;
    authorizedRoots: string[];
  }> {
    await this.ensureLoaded();
    const snapshot = [...this.folders];
    const views = await Promise.all(snapshot.map((rec) => this.toFolderView(rec)));
    return {
      folders: views,
      maxFolders: MAX_OFFICE_LOCAL_FOLDERS,
      authorizedRoots: [...this.getAllowedRoots()],
    };
  }

  async toFolderView(record: OfficeLocalFolderRecord): Promise<OfficeLocalFolderView> {
    const probe = await this.probeDirectory(record.canonicalPath);
    return {
      folderId: record.folderId,
      alias: record.alias,
      pathLabel: buildSafeFolderPathLabel(record.canonicalPath),
      ...(record.readOnly ? { readOnly: true } : {}),
      status: probe.available ? "available" : "unavailable",
      ...(probe.message ? { statusMessage: probe.message } : {}),
      addedAt: record.addedAt,
      updatedAt: record.updatedAt,
    };
  }

  private async probeDirectory(canonicalPath: string): Promise<{ available: boolean; message?: string }> {
    let timer: NodeJS.Timeout | undefined;
    const timeoutPromise = new Promise<{ available: false; message: string }>((resolve) => {
      timer = setTimeout(() => {
        resolve({ available: false, message: "目录暂时无法访问，请确认硬盘或网络存储已连接。" });
      }, this.probeTimeoutMs);
    });
    const checkPromise = (async (): Promise<{ available: boolean; message?: string }> => {
      try {
        const lst = await fsp.lstat(canonicalPath);
        if (lst.isSymbolicLink() || !lst.isDirectory()) {
          return { available: false, message: "目录已变更或不是常规文件夹，请重新检查。" };
        }
        const real = await fsp.realpath(canonicalPath);
        if (real !== canonicalPath) {
          return { available: false, message: "目录路径发生变化，请移除后重新绑定。" };
        }
        await fsp.access(real, fs.constants.R_OK | fs.constants.X_OK);
        return { available: true };
      } catch {
        return { available: false, message: "目录暂时无法访问，请确认硬盘或网络存储已连接。" };
      }
    })();
    try {
      return await Promise.race([checkPromise, timeoutPromise]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async addFolder(input: { path: unknown; alias?: unknown }): Promise<{
    folder: OfficeLocalFolderView;
    alreadyBound: boolean;
  }> {
    await this.ensureLoaded();
    const rawPath = input.path;
    if (
      typeof rawPath !== "string"
      || !rawPath
      || rawPath.length > MAX_LOCAL_PATH_LENGTH
      || rawPath.includes("\0")
      || !path.isAbsolute(rawPath)
    ) {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "LOCAL_FOLDER_INVALID_PATH",
        userMessage: "请选择有效的绝对文件夹路径。",
        retryable: false,
      });
    }

    // 校验符号链接本体与目录可用性
    let lst: fs.Stats;
    try {
      lst = await fsp.lstat(rawPath);
    } catch {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "LOCAL_FOLDER_UNAVAILABLE",
        userMessage: "该文件夹不存在或暂时无法访问。",
        retryable: false,
      });
    }
    if (lst.isSymbolicLink()) {
      throw new OfficeActionError({
        statusCode: 403,
        errorCode: "LOCAL_SYMLINK_FORBIDDEN",
        userMessage: "出于安全保护，暂不支持直接绑定快捷方式或符号链接。",
        retryable: false,
      });
    }
    if (!lst.isDirectory()) {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "LOCAL_FOLDER_NOT_DIRECTORY",
        userMessage: "所选路径不是文件夹，请重新选择。",
        retryable: false,
      });
    }

    let canonicalPath: string;
    try {
      canonicalPath = await fsp.realpath(rawPath);
      await fsp.access(canonicalPath, fs.constants.R_OK | fs.constants.X_OK);
    } catch {
      throw new OfficeActionError({
        statusCode: 403,
        errorCode: "LOCAL_FOLDER_UNAVAILABLE",
        userMessage: "当前无权限读取该文件夹，请检查目录权限。",
        retryable: false,
      });
    }

    // 黑名单校验必须在协同写入 FilesystemRootsStore 之前执行
    assertNotSensitiveLocalFolder(canonicalPath, this.gatewayDataDir);

    // 校验自身数据目录包含 credentials.local.enc 的额外防线
    const credProbe = path.join(canonicalPath, "credentials.local.enc");
    if (fs.existsSync(credProbe)) {
      throw new OfficeActionError({
        statusCode: 403,
        errorCode: "LOCAL_FOLDER_FORBIDDEN",
        userMessage: "该系统目录受安全保护，请选择具体业务文件夹。",
        retryable: false,
      });
    }

    return this.runSerial(async () => {
      const existing = this.folders.find((f) => f.canonicalPath === canonicalPath);
      if (existing) {
        return { folder: await this.toFolderView(existing), alreadyBound: true };
      }
      if (this.folders.length >= MAX_OFFICE_LOCAL_FOLDERS) {
        throw new OfficeActionError({
          statusCode: 409,
          errorCode: "LOCAL_FOLDERS_LIMIT",
          userMessage: `最多可绑定 ${MAX_OFFICE_LOCAL_FOLDERS} 个常用本地文件夹，请先移除不需要的入口。`,
          retryable: false,
        });
      }

      // 若未被现有授权根目录覆盖，协同登记入 FilesystemRootsStore
      if (
        this.options.filesystemRootsStore
        && !isPathWithinAllowedRoots(canonicalPath, this.options.filesystemRootsStore.roots)
      ) {
        try {
          const result = await this.options.filesystemRootsStore.add(canonicalPath);
          if (result.roots.includes(result.path)) {
            this.options.onRootPublished?.(result.path);
          }
        } catch (error) {
          if (error instanceof FilesystemRootsError) {
            throw new OfficeActionError({
              statusCode: error.statusCode,
              errorCode: error.code.toUpperCase(),
              userMessage: error.code === "filesystem_roots_limit"
                ? "系统授权根目录已达上限，请先在设置中清理。"
                : "该文件夹暂时无法加入授权列表。",
              retryable: false,
            });
          }
          throw error;
        }
      }

      const now = new Date().toISOString();
      const record: OfficeLocalFolderRecord = {
        folderId: `lfd_${randomBytes(6).toString("hex")}`,
        alias: sanitizeFolderAlias(input.alias, canonicalPath),
        canonicalPath,
        addedAt: now,
        updatedAt: now,
      };
      const next = [...this.folders, record];
      this.persistAtomic(next);
      this.folders = next;
      return { folder: await this.toFolderView(record), alreadyBound: false };
    });
  }

  async renameFolder(folderId: string, alias: unknown): Promise<OfficeLocalFolderView> {
    if (!LOCAL_FOLDER_ID_RE.test(folderId)) {
      throw new OfficeActionError({
        statusCode: 404,
        errorCode: "LOCAL_FOLDER_NOT_FOUND",
        userMessage: "未找到对应的本地文件夹入口。",
        retryable: false,
      });
    }
    await this.ensureLoaded();
    return this.runSerial(async () => {
      const idx = this.folders.findIndex((f) => f.folderId === folderId);
      if (idx < 0) {
        throw new OfficeActionError({
          statusCode: 404,
          errorCode: "LOCAL_FOLDER_NOT_FOUND",
          userMessage: "未找到对应的本地文件夹入口。",
          retryable: false,
        });
      }
      const current = this.folders[idx]!;
      if (typeof alias !== "string" || !alias.trim()) {
        throw new OfficeActionError({
          statusCode: 400,
          errorCode: "LOCAL_FOLDER_INVALID_ALIAS",
          userMessage: "文件夹名称不能为空。",
          retryable: false,
        });
      }
      const updated: OfficeLocalFolderRecord = {
        ...current,
        alias: sanitizeFolderAlias(alias, current.canonicalPath),
        updatedAt: new Date().toISOString(),
      };
      const next = [...this.folders];
      next[idx] = updated;
      this.persistAtomic(next);
      this.folders = next;
      return this.toFolderView(updated);
    });
  }

  async removeFolder(folderId: string): Promise<string> {
    if (!LOCAL_FOLDER_ID_RE.test(folderId)) {
      throw new OfficeActionError({
        statusCode: 404,
        errorCode: "LOCAL_FOLDER_NOT_FOUND",
        userMessage: "未找到对应的本地文件夹入口。",
        retryable: false,
      });
    }
    await this.ensureLoaded();
    return this.runSerial(async () => {
      const exists = this.folders.some((f) => f.folderId === folderId);
      if (!exists) {
        throw new OfficeActionError({
          statusCode: 404,
          errorCode: "LOCAL_FOLDER_NOT_FOUND",
          userMessage: "未找到对应的本地文件夹入口。",
          retryable: false,
        });
      }
      const next = this.folders.filter((f) => f.folderId !== folderId);
      this.persistAtomic(next);
      this.folders = next;
      return folderId;
    });
  }
}
