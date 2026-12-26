import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { writeJsonFileAtomic } from "./atomic-json-file.js";
import {
  collectBuiltinReadableRoots,
  isSensitiveReferencedFilePath,
  type BuiltinReadableRootsResult,
} from "./botgroup/botgroup-referenced-file-path.js";

export interface AllowedFilesystemRootConsumer {
  addAllowedFilesystemRoot(root: string): void;
  removeAllowedFilesystemRoot?(root: string): void;
}

/** 统一向 Git 状态/浏览/历史等工作区消费者同步新增的已授权根目录，避免重启前 403。 */
export function publishAllowedFilesystemRootToServices(
  canonicalRoot: string,
  consumers: readonly AllowedFilesystemRootConsumer[],
): void {
  for (const consumer of consumers) {
    consumer.addAllowedFilesystemRoot(canonicalRoot);
  }
}

export const FILESYSTEM_ROOT_LIMITS = { additions: 128, pathLength: 4096, labelLength: 64, bodyBytes: 8 * 1024,
  storageBytes: 1024 * 1024, pending: 32 } as const;

export type FilesystemRootKind = "configured" | "added" | "builtin_tmp" | "builtin_agy" | "builtin_codex" | "builtin_claude";

export interface FilesystemRootItem {
  path: string;
  label: string;
  kind: FilesystemRootKind;
  removable: boolean;
  writable: boolean;
}

export class FilesystemRootsError extends Error {
  constructor(public readonly code: "filesystem_root_invalid" | "filesystem_root_not_directory"
    | "filesystem_root_unavailable" | "filesystem_root_protected"
    | "filesystem_root_label_invalid" | "filesystem_root_sensitive"
    | "filesystem_roots_limit" | "filesystem_roots_busy"
    | "filesystem_roots_storage_failed", public readonly statusCode: number) {
    super(code);
  }
}

export const DEFAULT_BUILTIN_READONLY_ROOTS_TTL_MS = 10_000;

interface RootsDocument { version: 1; roots: string[]; labels?: Record<string, string> }
interface RootsStoreOptions {
  dataDir?: string;
  builtinCacheTtlMs?: number;
  now?: () => number;
  save?: (file: string, document: RootsDocument) => void | Promise<void>;
  access?: (directory: string, mode: number) => Promise<void>;
  warn?: (message: string) => void;
}

function validatePath(value: unknown): asserts value is string {
  // 不 trim：目录名里的空格（包括末尾空格）属于真实路径的一部分。
  if (typeof value !== "string" || !value || value.length > FILESYSTEM_ROOT_LIMITS.pathLength
    || value.includes("\0") || !path.isAbsolute(value)) {
    throw new FilesystemRootsError("filesystem_root_invalid", 400);
  }
}

function normalizeRootLabel(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") {
    throw new FilesystemRootsError("filesystem_root_label_invalid", 400);
  }
  const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  if (cleaned.length > FILESYSTEM_ROOT_LIMITS.labelLength) {
    throw new FilesystemRootsError("filesystem_root_label_invalid", 400);
  }
  return cleaned || undefined;
}

/** 单进程串行追加；只有原子保存成功后才修改消费者持有的共享数组。 */
export class FilesystemRootsStore {
  readonly roots: string[];
  private readonly configured: Set<string>;
  private additions: string[] = [];
  private labels = new Map<string, string>();
  private queue: Promise<void> = Promise.resolve();
  private pending = 0;
  private loaded = false;
  private readonly builtinCacheTtlMs: number;
  private readonly now: () => number;
  private builtinCache?: { expiresAt: number; result: BuiltinReadableRootsResult };

  constructor(private readonly file: string, canonicalConfiguredRoots: string[],
    private readonly options: RootsStoreOptions = {}) {
    this.roots = canonicalConfiguredRoots;
    this.configured = new Set(canonicalConfiguredRoots);
    this.builtinCacheTtlMs = Math.max(0, options.builtinCacheTtlMs ?? DEFAULT_BUILTIN_READONLY_ROOTS_TTL_MS);
    this.now = options.now ?? Date.now;
  }

  private resolveBuiltinReadableRoots(options?: { bypassCache?: boolean }): BuiltinReadableRootsResult {
    const nowMs = this.now();
    if (
      !options?.bypassCache
      && this.builtinCache
      && this.builtinCacheTtlMs > 0
      && nowMs < this.builtinCache.expiresAt
    ) {
      return this.builtinCache.result;
    }
    const result = collectBuiltinReadableRoots({ dataDir: this.options.dataDir });
    this.builtinCache = {
      expiresAt: nowMs + this.builtinCacheTtlMs,
      result,
    };
    return result;
  }

  /** 动态获取当前内置只读放行目录（带 10s 短 TTL 缓存），与列表接口 100% 同源，避免运行期新建产物目录 403。 */
  getBuiltinReadonlyRoots(options?: { bypassCache?: boolean }): string[] {
    return [...this.resolveBuiltinReadableRoots(options).all];
  }

  getConfiguredRoots(): string[] {
    return [...this.configured];
  }

  getDataDir(): string | undefined {
    return this.options.dataDir;
  }

  private buildDocument(additions: string[], labels: Map<string, string>): RootsDocument {
    const labelRecord: Record<string, string> = {};
    for (const [key, val] of labels.entries()) {
      if (val && (additions.includes(key) || this.configured.has(key))) {
        labelRecord[key] = val;
      }
    }
    return Object.keys(labelRecord).length > 0
      ? { version: 1, roots: additions, labels: labelRecord }
      : { version: 1, roots: additions };
  }

  private async persistDocument(document: RootsDocument): Promise<void> {
    try {
      if (this.options.save) await this.options.save(this.file, document);
      else writeJsonFileAtomic(this.file, document, {
        writeFileSync: (file, content, encoding) => fs.writeFileSync(file, content, { encoding, mode: 0o600, flag: "wx" }),
      });
    } catch {
      throw new FilesystemRootsError("filesystem_roots_storage_failed", 500);
    }
  }

  snapshot(): { roots: string[]; defaultRoot: string; items: FilesystemRootItem[] } {
    const items: FilesystemRootItem[] = [];
    const seen = new Set<string>();
    const additionSet = new Set(this.additions);
    for (const root of this.roots) {
      if (seen.has(root)) continue;
      seen.add(root);
      const isAdded = additionSet.has(root) && !this.configured.has(root);
      items.push({
        path: root,
        label: this.labels.get(root) || path.basename(root) || root,
        kind: isAdded ? "added" : "configured",
        removable: isAdded,
        writable: true,
      });
    }
    // 列表刷新时同步重扫并更新短缓存，确保左侧可见的新建产物目录立即可访问。
    const builtins = this.resolveBuiltinReadableRoots({ bypassCache: true });
    for (const builtin of builtins.items) {
      if (seen.has(builtin.path)) continue;
      seen.add(builtin.path);
      items.push({
        path: builtin.path,
        label: builtin.label,
        kind: builtin.kind,
        removable: false,
        writable: false,
      });
    }
    return { roots: [...this.roots], defaultRoot: this.roots[0] ?? "", items };
  }

  async load(): Promise<void> {
    if (this.loaded) return;
    try {
      const handle = await fsp.open(this.file, "r");
      let raw: string;
      try {
        if ((await handle.stat()).size > FILESYSTEM_ROOT_LIMITS.storageBytes) throw new Error("too_large");
        // 固定缓冲区同时防止读取期间文件被替换/增长导致无界内存分配。
        const buffer = Buffer.alloc(FILESYSTEM_ROOT_LIMITS.storageBytes + 1);
        let bytes = 0;
        while (bytes < buffer.length) {
          const read = await handle.read(buffer, bytes, buffer.length - bytes, null);
          if (!read.bytesRead) break;
          bytes += read.bytesRead;
        }
        if (bytes > FILESYSTEM_ROOT_LIMITS.storageBytes) throw new Error("too_large");
        raw = buffer.subarray(0, bytes).toString("utf8");
      } finally { await handle.close(); }
      const document = JSON.parse(raw) as RootsDocument;
      if (!document || document.version !== 1 || !Array.isArray(document.roots)
        || document.roots.length > FILESYSTEM_ROOT_LIMITS.additions) throw new Error("invalid_document");
      const additions: string[] = [];
      const activeAdditions: string[] = [];
      const warn = this.options.warn ?? ((message: string) => console.warn(message));
      for (const root of document.roots) {
        validatePath(root);
        // 持久化的是已批准的真实路径；重启不能跟随后来替换的符号链接扩大授权。
        if (path.resolve(root) !== root) throw new Error("changed_root");
        const inspected = await this.inspectPersistedRoot(root);
        if (inspected === "missing") {
          warn(`[filesystem-roots] 持久化根目录不存在，启动时已跳过并保留记录: ${root}`);
          if (!this.configured.has(root) && !additions.includes(root)) additions.push(root);
          continue;
        }
        if (inspected !== root) throw new Error("changed_root");
        if (!this.configured.has(root)) {
          if (!additions.includes(root)) additions.push(root);
          if (!activeAdditions.includes(root)) activeAdditions.push(root);
        }
      }
      const loadedLabels = new Map<string, string>();
      if (document.labels && typeof document.labels === "object" && !Array.isArray(document.labels)) {
        for (const [key, rawLabel] of Object.entries(document.labels)) {
          if (typeof rawLabel !== "string") continue;
          const cleaned = rawLabel.replace(/[\u0000-\u001f\u007f]/g, "").trim();
          if (cleaned && cleaned.length <= FILESYSTEM_ROOT_LIMITS.labelLength) {
            loadedLabels.set(key, cleaned);
          }
        }
      }
      this.additions = additions;
      this.labels = loadedLabels;
      this.roots.push(...activeAdditions);
      this.loaded = true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === "ENOENT") { this.loaded = true; return; }
      throw new FilesystemRootsError("filesystem_roots_storage_failed", 500);
    }
  }

  async add(
    input: unknown,
    options?: { label?: unknown },
  ): Promise<{ roots: string[]; defaultRoot: string; items: FilesystemRootItem[]; path: string }> {
    validatePath(input);
    const label = normalizeRootLabel(options?.label);
    if (!this.loaded) throw new FilesystemRootsError("filesystem_roots_storage_failed", 500);
    if (this.pending >= FILESYSTEM_ROOT_LIMITS.pending) throw new FilesystemRootsError("filesystem_roots_busy", 429);
    this.pending++;
    const operation = this.queue.then(async () => {
      const canonical = await this.canonicalDirectory(input);
      if (canonical.length > FILESYSTEM_ROOT_LIMITS.pathLength) throw new FilesystemRootsError("filesystem_root_invalid", 400);
      const dataDirs = this.options.dataDir ? [this.options.dataDir] : undefined;
      if (isSensitiveReferencedFilePath(canonical, dataDirs)
        || isSensitiveReferencedFilePath(input, dataDirs)) {
        throw new FilesystemRootsError("filesystem_root_sensitive", 403);
      }
      // 两侧都是已确认的真实路径。只按路径分隔符匹配，避免历史根被替换为链接后间接扩大授权。
      const alreadyCovered = this.roots.some((root) => canonical === root ||
        canonical.startsWith(root.endsWith(path.sep) ? root : root + path.sep));
      if (!alreadyCovered) {
        if (!this.additions.includes(canonical)) {
          if (this.additions.length >= FILESYSTEM_ROOT_LIMITS.additions) throw new FilesystemRootsError("filesystem_roots_limit", 409);
          const additions = [...this.additions, canonical];
          const nextLabels = new Map(this.labels);
          if (label) nextLabels.set(canonical, label);
          await this.persistDocument(this.buildDocument(additions, nextLabels));
          this.additions = additions;
          this.labels = nextLabels;
        } else if (label && this.labels.get(canonical) !== label) {
          const nextLabels = new Map(this.labels);
          nextLabels.set(canonical, label);
          await this.persistDocument(this.buildDocument(this.additions, nextLabels));
          this.labels = nextLabels;
        }
        // 不重新规范化已有根，避免添加操作间接改变原授权边界。
        this.roots.push(canonical);
      } else if (label && this.roots.includes(canonical) && this.labels.get(canonical) !== label) {
        const nextLabels = new Map(this.labels);
        nextLabels.set(canonical, label);
        await this.persistDocument(this.buildDocument(this.additions, nextLabels));
        this.labels = nextLabels;
      }
      return { ...this.snapshot(), path: canonical };
    }).finally(() => { this.pending--; });
    this.queue = operation.then(() => undefined, () => undefined);
    return operation;
  }

  /** 仅允许移除动态添加的目录；配置内置根与系统只读根一律返回 filesystem_root_protected (403)。 */
  async remove(input: unknown): Promise<{ roots: string[]; defaultRoot: string; items: FilesystemRootItem[]; path: string }> {
    validatePath(input);
    if (!this.loaded) throw new FilesystemRootsError("filesystem_roots_storage_failed", 500);
    if (this.pending >= FILESYSTEM_ROOT_LIMITS.pending) throw new FilesystemRootsError("filesystem_roots_busy", 429);
    this.pending++;
    const operation = this.queue.then(async () => {
      const lexical = path.resolve(input);
      const canonical = await fsp.realpath(input).catch(() => lexical);
      const target = this.additions.includes(canonical)
        ? canonical
        : this.additions.includes(lexical)
          ? lexical
          : this.additions.includes(input)
            ? input
            : undefined;
      if (!target) {
        const builtins = this.resolveBuiltinReadableRoots({ bypassCache: true });
        const isProtected = this.configured.has(canonical)
          || this.configured.has(lexical)
          || this.configured.has(input)
          || builtins.all.includes(canonical)
          || builtins.all.includes(lexical);
        if (isProtected) throw new FilesystemRootsError("filesystem_root_protected", 403);
        throw new FilesystemRootsError("filesystem_root_unavailable", 400);
      }
      if (this.configured.has(target)) {
        throw new FilesystemRootsError("filesystem_root_protected", 403);
      }
      const additions = this.additions.filter((root) => root !== target);
      const nextLabels = new Map(this.labels);
      nextLabels.delete(target);
      await this.persistDocument(this.buildDocument(additions, nextLabels));
      this.additions = additions;
      this.labels = nextLabels;
      const index = this.roots.indexOf(target);
      if (index !== -1) this.roots.splice(index, 1);
      return { ...this.snapshot(), path: target };
    }).finally(() => { this.pending--; });
    this.queue = operation.then(() => undefined, () => undefined);
    return operation;
  }

  /**
   * 校验持久化根目录：仅当目标路径本身 ENOENT 时返回 "missing"（保留记录、告警跳过）；
   * 悬空或被替换的符号链接、非目录、权限异常一律抛出，维持 fail-closed 启动防线。
   */
  private async inspectPersistedRoot(root: string): Promise<string | "missing"> {
    let lst: fs.Stats;
    try {
      lst = await fsp.lstat(root);
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return "missing";
      throw error;
    }
    if (lst.isSymbolicLink() || !lst.isDirectory()) throw new Error("changed_root");
    return this.canonicalDirectory(root);
  }

  private async canonicalDirectory(input: string): Promise<string> {
    try {
      const canonical = await fsp.realpath(input);
      if (!(await fsp.stat(canonical)).isDirectory()) throw new FilesystemRootsError("filesystem_root_not_directory", 400);
      await (this.options.access ?? fsp.access)(canonical, fs.constants.R_OK | fs.constants.X_OK);
      return canonical;
    } catch (error) {
      if (error instanceof FilesystemRootsError) throw error;
      throw new FilesystemRootsError("filesystem_root_unavailable", 400);
    }
  }
}
