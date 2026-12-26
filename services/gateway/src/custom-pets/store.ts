import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { PetCharacter, UserPluginWidgetPetStateView } from "../user-plugins/manifest.js";
import { inspectPetImage, type InspectedPetImage } from "./image-inspector.js";
import { parseCustomPetZip } from "./zip-importer.js";
import {
  CUSTOM_PET_FILE_RE,
  CUSTOM_PET_ID_RE,
  CUSTOM_PET_MAX_COUNT,
  CUSTOM_PET_MAX_FILE_BYTES,
  CUSTOM_PET_MAX_PET_BYTES,
  CUSTOM_PET_PLUGIN_ID,
  CUSTOM_PET_STATES,
  CustomPetError,
  isCustomPetState,
  isPetAspectRatio,
  sanitizeCustomPetBubbles,
  sanitizeCustomPetName,
  type CustomPetAssetResult,
  type CustomPetRecord,
  type CustomPetState,
  type CustomPetStateAsset,
  type CustomPetStateView,
  type CustomPetView,
  type PetAspectRatio,
} from "./types.js";

const INDEX_FILENAME = "index.json";

interface PersistedCustomPetsIndex {
  schemaVersion: 1;
  items: CustomPetRecord[];
}

export interface CustomPetCreateInput {
  name: string;
  aspectRatio?: PetAspectRatio;
  bubbles?: Partial<Record<CustomPetState, string[]>>;
  files: Partial<Record<CustomPetState, Buffer>>;
}

export interface CustomPetPatchInput {
  name?: unknown;
  aspectRatio?: unknown;
  bubbles?: unknown;
}

export interface CustomPetZipImportResult {
  pet: CustomPetView;
  matchedStates: CustomPetState[];
  fallbackStates: CustomPetState[];
  skippedFiles: string[];
}

async function writeJsonAtomic(filePath: string, value: unknown): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const tempPath = `${filePath}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    await fs.writeFile(tempPath, JSON.stringify(value, null, 2) + "\n", {
      encoding: "utf8",
      mode: 0o600,
    });
    await fs.rename(tempPath, filePath);
  } catch (error) {
    await fs.rm(tempPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

function buildStateAsset(state: CustomPetState, meta: InspectedPetImage): CustomPetStateAsset {
  return {
    file: `${state}.${meta.ext}`,
    mimeType: meta.mimeType,
    bytes: meta.bytes,
    width: meta.width,
    height: meta.height,
    sha256: meta.sha256,
  };
}

function computeTotalBytes(states: Partial<Record<CustomPetState, CustomPetStateAsset>>): number {
  return Object.values(states).reduce((sum, item) => sum + (item?.bytes ?? 0), 0);
}

function toCustomPetView(record: CustomPetRecord): CustomPetView {
  const idle = record.states.idle;
  if (!idle) {
    throw new CustomPetError(500, "custom_pet_corrupted", `自定义宠物 ${record.id} 缺少 idle 资源`);
  }
  const states = {} as Record<CustomPetState, CustomPetStateView>;
  for (const state of CUSTOM_PET_STATES) {
    const own = record.states[state];
    const effective = own ?? idle;
    const version = effective.sha256.slice(0, 8);
    const stateBubbles = record.bubbles?.[state];
    states[state] = {
      file: effective.file,
      mimeType: effective.mimeType,
      bytes: effective.bytes,
      width: effective.width,
      height: effective.height,
      version,
      assetUrl: `/custom-pets/${encodeURIComponent(record.id)}/assets/${encodeURIComponent(effective.file)}?v=${version}`,
      fallback: !own,
      ...(stateBubbles && stateBubbles.length > 0 ? { bubbles: [...stateBubbles] } : {}),
    };
  }
  return {
    id: record.id,
    name: record.name,
    aspectRatio: record.aspectRatio,
    aspectRatioLocked: Boolean(record.aspectRatioLocked),
    totalBytes: record.totalBytes,
    stateCount: Object.keys(record.states).length,
    states,
    bubbles: Object.fromEntries(
      Object.entries(record.bubbles ?? {}).map(([k, v]) => [k, [...(v ?? [])]]),
    ),
    idleUrl: states.idle.assetUrl,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

/**
 * 自定义宠物持久化存储：管理 `<dataDir>/custom-pets/` 下的索引与状态图资源。
 */
export class CustomPetStore {
  readonly rootDir: string;
  private readonly indexPath: string;
  private readonly onChanged?: (reason: string, petId?: string) => void;
  private records = new Map<string, CustomPetRecord>();
  private writeTail: Promise<void> = Promise.resolve();
  private initialized = false;

  constructor(
    dataDir: string,
    options: { onChanged?: (reason: string, petId?: string) => void } = {},
  ) {
    this.rootDir = path.resolve(dataDir, "custom-pets");
    this.indexPath = path.join(this.rootDir, INDEX_FILENAME);
    this.onChanged = options.onChanged;
  }

  private withWriteLock<T>(task: () => Promise<T>): Promise<T> {
    const run = this.writeTail.then(task, task);
    this.writeTail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async initialize(): Promise<void> {
    if (this.initialized) return;
    await this.withWriteLock(async () => {
      if (this.initialized) return;
      await fs.mkdir(this.rootDir, { recursive: true, mode: 0o700 });
      try {
        const raw = await fs.readFile(this.indexPath, "utf8");
        const parsed = JSON.parse(raw) as Partial<PersistedCustomPetsIndex>;
        if (parsed && parsed.schemaVersion === 1 && Array.isArray(parsed.items)) {
          for (const item of parsed.items) {
            if (
              item
              && typeof item.id === "string"
              && CUSTOM_PET_ID_RE.test(item.id)
              && item.states?.idle
            ) {
              this.records.set(item.id, item);
            }
          }
        }
      } catch (error) {
        const code = (error as NodeJS.ErrnoException | undefined)?.code;
        if (code !== "ENOENT") {
          // 索引损坏时以空集合启动，避免阻塞 Gateway。
          this.records.clear();
        }
      }
      this.initialized = true;
    });
  }

  private async ensureInitialized(): Promise<void> {
    if (!this.initialized) {
      await this.initialize();
    }
  }

  private async persistIndexUnlocked(): Promise<void> {
    const payload: PersistedCustomPetsIndex = {
      schemaVersion: 1,
      items: Array.from(this.records.values()).sort((a, b) =>
        a.createdAt.localeCompare(b.createdAt),
      ),
    };
    await writeJsonAtomic(this.indexPath, payload);
  }

  private generatePetId(): string {
    for (let attempt = 0; attempt < 16; attempt += 1) {
      const candidate = `custom-${randomBytes(5).toString("hex")}`;
      if (!this.records.has(candidate)) return candidate;
    }
    throw new CustomPetError(500, "custom_pet_id_exhausted", "生成宠物 ID 失败");
  }

  private emitChanged(reason: string, petId?: string): void {
    try {
      this.onChanged?.(reason, petId);
    } catch {
      // 忽略监听器异常
    }
  }

  listSync(): CustomPetView[] {
    return Array.from(this.records.values())
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map(toCustomPetView);
  }

  listIdsSync(): string[] {
    return Array.from(this.records.values())
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((item) => item.id);
  }

  async list(): Promise<CustomPetView[]> {
    await this.ensureInitialized();
    return this.listSync();
  }

  async get(petId: string): Promise<CustomPetView | undefined> {
    await this.ensureInitialized();
    const record = this.records.get(petId);
    return record ? toCustomPetView(record) : undefined;
  }

  /** 生成供 `UserPluginManager` 动态合并至 `rcodex.cowgirl-pet` 的角色映射（8 态补全）。 */
  toPluginCharacters(): Record<string, PetCharacter<UserPluginWidgetPetStateView>> {
    const result: Record<string, PetCharacter<UserPluginWidgetPetStateView>> = {};
    for (const record of Array.from(this.records.values()).sort((a, b) =>
      a.createdAt.localeCompare(b.createdAt),
    )) {
      const idle = record.states.idle;
      if (!idle) continue;
      const states: Record<string, UserPluginWidgetPetStateView> = {};
      for (const state of CUSTOM_PET_STATES) {
        const effective = record.states[state] ?? idle;
        const version = effective.sha256.slice(0, 8);
        const bubbles = record.bubbles?.[state];
        states[state] = {
          asset: `./custom/${record.id}/${effective.file}`,
          assetUrl: `/user-plugins/${encodeURIComponent(CUSTOM_PET_PLUGIN_ID)}/assets/custom/${encodeURIComponent(record.id)}/${encodeURIComponent(effective.file)}?v=${version}`,
          ...(bubbles && bubbles.length > 0 ? { bubbles: [...bubbles] } : {}),
        };
      }
      result[record.id] = {
        label: record.name,
        aspectRatio: record.aspectRatio,
        custom: true,
        states,
      };
    }
    return result;
  }

  private async commitNewPetUnlocked(input: {
    name: string;
    aspectRatio: PetAspectRatio;
    aspectRatioLocked: boolean;
    bubbles: Partial<Record<CustomPetState, string[]>>;
    inspected: Partial<Record<CustomPetState, { buffer: Buffer; meta: InspectedPetImage }>>;
  }): Promise<CustomPetView> {
    if (this.records.size >= CUSTOM_PET_MAX_COUNT) {
      throw new CustomPetError(
        409,
        "custom_pet_limit_exceeded",
        `每个空间最多只能创建 ${CUSTOM_PET_MAX_COUNT} 个自定义宠物`,
      );
    }

    const states: Partial<Record<CustomPetState, CustomPetStateAsset>> = {};
    let totalBytes = 0;
    for (const state of CUSTOM_PET_STATES) {
      const entry = input.inspected[state];
      if (!entry) continue;
      totalBytes += entry.meta.bytes;
      if (totalBytes > CUSTOM_PET_MAX_PET_BYTES) {
        throw new CustomPetError(
          413,
          "custom_pet_size_exceeded",
          `单角色图片总大小不能超过 ${Math.floor(CUSTOM_PET_MAX_PET_BYTES / (1024 * 1024))} MB`,
        );
      }
      states[state] = buildStateAsset(state, entry.meta);
    }
    if (!states.idle) {
      throw new CustomPetError(400, "custom_pet_missing_idle", "必须上传 idle 待机图");
    }

    const petId = this.generatePetId();
    const stagingDir = path.join(this.rootDir, `.staging-${randomBytes(6).toString("hex")}`);
    const finalDir = path.join(this.rootDir, petId);

    try {
      await fs.mkdir(stagingDir, { recursive: true, mode: 0o700 });
      for (const state of CUSTOM_PET_STATES) {
        const entry = input.inspected[state];
        const asset = states[state];
        if (!entry || !asset) continue;
        await fs.writeFile(path.join(stagingDir, asset.file), entry.buffer, { mode: 0o600 });
      }
      await fs.rename(stagingDir, finalDir);

      const nowIso = new Date().toISOString();
      const record: CustomPetRecord = {
        id: petId,
        name: input.name,
        aspectRatio: input.aspectRatio,
        ...(input.aspectRatioLocked ? { aspectRatioLocked: true } : {}),
        states,
        ...(Object.keys(input.bubbles).length > 0 ? { bubbles: input.bubbles } : {}),
        totalBytes,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      this.records.set(petId, record);
      await this.persistIndexUnlocked();
      this.emitChanged("custom_pet_created", petId);
      return toCustomPetView(record);
    } catch (error) {
      await fs.rm(stagingDir, { recursive: true, force: true }).catch(() => undefined);
      if (!this.records.has(petId)) {
        await fs.rm(finalDir, { recursive: true, force: true }).catch(() => undefined);
      }
      throw error;
    }
  }

  async create(input: CustomPetCreateInput): Promise<CustomPetView> {
    await this.ensureInitialized();
    const name = sanitizeCustomPetName(input.name);
    const bubbles = sanitizeCustomPetBubbles(input.bubbles);
    const idleBuffer = input.files.idle;
    if (!idleBuffer) {
      throw new CustomPetError(400, "custom_pet_missing_idle", "必须上传 idle 待机图");
    }

    const inspected: Partial<Record<CustomPetState, { buffer: Buffer; meta: InspectedPetImage }>> = {};
    for (const [key, buffer] of Object.entries(input.files)) {
      if (!isCustomPetState(key) || !buffer) continue;
      inspected[key] = { buffer, meta: inspectPetImage(buffer) };
    }

    const aspectRatioLocked = input.aspectRatio !== undefined;
    if (aspectRatioLocked && !isPetAspectRatio(input.aspectRatio)) {
      throw new CustomPetError(
        400,
        "custom_pet_invalid_aspect_ratio",
        "aspectRatio 仅支持 square / landscape / portrait",
      );
    }
    const aspectRatio = input.aspectRatio ?? inspected.idle!.meta.aspectRatio;

    return this.withWriteLock(() =>
      this.commitNewPetUnlocked({
        name,
        aspectRatio,
        aspectRatioLocked,
        bubbles,
        inspected,
      }),
    );
  }

  async importZip(
    zipBuffer: Buffer,
    options: { overrideName?: string; originalFilename?: string } = {},
  ): Promise<CustomPetZipImportResult> {
    await this.ensureInitialized();
    const parsed = await parseCustomPetZip(zipBuffer, options);
    const pet = await this.withWriteLock(() =>
      this.commitNewPetUnlocked({
        name: parsed.name,
        aspectRatio: parsed.aspectRatio,
        aspectRatioLocked: parsed.aspectRatioLocked,
        bubbles: parsed.bubbles,
        inspected: parsed.states,
      }),
    );
    return {
      pet,
      matchedStates: parsed.matchedStates,
      fallbackStates: parsed.fallbackStates,
      skippedFiles: parsed.skippedFiles,
    };
  }

  async updateMeta(petId: string, patch: CustomPetPatchInput): Promise<CustomPetView> {
    await this.ensureInitialized();
    if (!CUSTOM_PET_ID_RE.test(petId)) {
      throw new CustomPetError(404, "custom_pet_not_found", "自定义宠物不存在");
    }
    return this.withWriteLock(async () => {
      const existing = this.records.get(petId);
      if (!existing) {
        throw new CustomPetError(404, "custom_pet_not_found", "自定义宠物不存在");
      }
      const next: CustomPetRecord = {
        ...existing,
        states: { ...existing.states },
        ...(existing.bubbles ? { bubbles: { ...existing.bubbles } } : {}),
      };
      if (patch.name !== undefined) {
        next.name = sanitizeCustomPetName(patch.name);
      }
      if (patch.aspectRatio !== undefined) {
        if (patch.aspectRatio === null || patch.aspectRatio === "auto") {
          const idle = existing.states.idle!;
          next.aspectRatio = inspectPetImageAspectFallback(idle.width, idle.height);
          delete next.aspectRatioLocked;
        } else if (isPetAspectRatio(patch.aspectRatio)) {
          next.aspectRatio = patch.aspectRatio;
          next.aspectRatioLocked = true;
        } else {
          throw new CustomPetError(
            400,
            "custom_pet_invalid_aspect_ratio",
            "aspectRatio 仅支持 square / landscape / portrait",
          );
        }
      }
      if (patch.bubbles !== undefined) {
        const cleaned = sanitizeCustomPetBubbles(patch.bubbles);
        if (Object.keys(cleaned).length > 0) {
          next.bubbles = cleaned;
        } else {
          delete next.bubbles;
        }
      }
      next.updatedAt = new Date().toISOString();
      this.records.set(petId, next);
      await this.persistIndexUnlocked();
      this.emitChanged("custom_pet_updated", petId);
      return toCustomPetView(next);
    });
  }

  async putStateAsset(
    petId: string,
    state: string,
    imageBuffer: Buffer,
  ): Promise<CustomPetView> {
    await this.ensureInitialized();
    if (!CUSTOM_PET_ID_RE.test(petId)) {
      throw new CustomPetError(404, "custom_pet_not_found", "自定义宠物不存在");
    }
    if (!isCustomPetState(state)) {
      throw new CustomPetError(400, "custom_pet_invalid_state", `不支持的宠物状态: ${state}`);
    }
    const meta = inspectPetImage(imageBuffer);

    return this.withWriteLock(async () => {
      const existing = this.records.get(petId);
      if (!existing) {
        throw new CustomPetError(404, "custom_pet_not_found", "自定义宠物不存在");
      }
      const nextStates: Partial<Record<CustomPetState, CustomPetStateAsset>> = {
        ...existing.states,
        [state]: buildStateAsset(state, meta),
      };
      const nextTotalBytes = computeTotalBytes(nextStates);
      if (nextTotalBytes > CUSTOM_PET_MAX_PET_BYTES) {
        throw new CustomPetError(
          413,
          "custom_pet_size_exceeded",
          `单角色图片总大小不能超过 ${Math.floor(CUSTOM_PET_MAX_PET_BYTES / (1024 * 1024))} MB`,
        );
      }

      const petDir = path.join(this.rootDir, petId);
      const nextAsset = nextStates[state]!;
      const oldAsset = existing.states[state];
      const targetPath = path.join(petDir, nextAsset.file);
      const tempPath = `${targetPath}.${randomBytes(5).toString("hex")}.tmp`;

      try {
        await fs.mkdir(petDir, { recursive: true, mode: 0o700 });
        await fs.writeFile(tempPath, imageBuffer, { mode: 0o600 });
        await fs.rename(tempPath, targetPath);
      } catch (error) {
        await fs.rm(tempPath, { force: true }).catch(() => undefined);
        throw error;
      }

      if (oldAsset && oldAsset.file !== nextAsset.file) {
        await fs.rm(path.join(petDir, oldAsset.file), { force: true }).catch(() => undefined);
      }

      const next: CustomPetRecord = {
        ...existing,
        states: nextStates,
        totalBytes: nextTotalBytes,
        ...(state === "idle" && !existing.aspectRatioLocked
          ? { aspectRatio: meta.aspectRatio }
          : {}),
        updatedAt: new Date().toISOString(),
      };
      this.records.set(petId, next);
      await this.persistIndexUnlocked();
      this.emitChanged("custom_pet_state_updated", petId);
      return toCustomPetView(next);
    });
  }

  async deleteStateAsset(petId: string, state: string): Promise<CustomPetView> {
    await this.ensureInitialized();
    if (!CUSTOM_PET_ID_RE.test(petId)) {
      throw new CustomPetError(404, "custom_pet_not_found", "自定义宠物不存在");
    }
    if (!isCustomPetState(state)) {
      throw new CustomPetError(400, "custom_pet_invalid_state", `不支持的宠物状态: ${state}`);
    }
    if (state === "idle") {
      throw new CustomPetError(
        400,
        "custom_pet_cannot_delete_idle",
        "不能删除 idle 待机图，请使用替换或删除整个角色",
      );
    }
    return this.withWriteLock(async () => {
      const existing = this.records.get(petId);
      if (!existing) {
        throw new CustomPetError(404, "custom_pet_not_found", "自定义宠物不存在");
      }
      const oldAsset = existing.states[state];
      if (!oldAsset) {
        return toCustomPetView(existing);
      }
      const nextStates: Partial<Record<CustomPetState, CustomPetStateAsset>> = {
        ...existing.states,
      };
      delete nextStates[state];
      const next: CustomPetRecord = {
        ...existing,
        states: nextStates,
        totalBytes: computeTotalBytes(nextStates),
        updatedAt: new Date().toISOString(),
      };
      this.records.set(petId, next);
      await this.persistIndexUnlocked();
      await fs
        .rm(path.join(this.rootDir, petId, oldAsset.file), { force: true })
        .catch(() => undefined);
      this.emitChanged("custom_pet_state_deleted", petId);
      return toCustomPetView(next);
    });
  }

  async deletePet(petId: string): Promise<boolean> {
    await this.ensureInitialized();
    if (!CUSTOM_PET_ID_RE.test(petId)) {
      throw new CustomPetError(404, "custom_pet_not_found", "自定义宠物不存在");
    }
    return this.withWriteLock(async () => {
      if (!this.records.has(petId)) {
        throw new CustomPetError(404, "custom_pet_not_found", "自定义宠物不存在");
      }
      this.records.delete(petId);
      await this.persistIndexUnlocked();
      await fs
        .rm(path.join(this.rootDir, petId), { recursive: true, force: true })
        .catch(() => undefined);
      this.emitChanged("custom_pet_deleted", petId);
      return true;
    });
  }

  async readAsset(petId: string, fileName: string): Promise<CustomPetAssetResult> {
    await this.ensureInitialized();
    if (!CUSTOM_PET_ID_RE.test(petId) || !CUSTOM_PET_FILE_RE.test(fileName)) {
      throw new CustomPetError(404, "custom_pet_asset_not_found", "自定义宠物资源不存在");
    }
    const record = this.records.get(petId);
    if (!record) {
      throw new CustomPetError(404, "custom_pet_asset_not_found", "自定义宠物不存在");
    }
    const assetMeta = Object.values(record.states).find((item) => item?.file === fileName);
    if (!assetMeta) {
      throw new CustomPetError(404, "custom_pet_asset_not_found", "自定义宠物资源未声明");
    }

    const filePath = path.join(this.rootDir, petId, fileName);
    let handle: Awaited<ReturnType<typeof fs.open>> | undefined;
    try {
      handle = await fs.open(filePath, "r");
      const stat = await handle.stat();
      if (!stat.isFile()) {
        throw new CustomPetError(404, "custom_pet_asset_not_found", "资源不是常规文件");
      }
      if (stat.size > CUSTOM_PET_MAX_FILE_BYTES) {
        throw new CustomPetError(413, "custom_pet_file_too_large", "资源超出单图大小上限");
      }
      const readSize = Math.min(CUSTOM_PET_MAX_FILE_BYTES + 1, stat.size + 1);
      const buffer = Buffer.allocUnsafe(Math.max(1, readSize));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      if (bytesRead <= 0) {
        throw new CustomPetError(404, "custom_pet_asset_not_found", "资源文件为空");
      }
      if (bytesRead > CUSTOM_PET_MAX_FILE_BYTES) {
        throw new CustomPetError(413, "custom_pet_file_too_large", "资源超出单图大小上限");
      }
      return {
        contentType: assetMeta.mimeType,
        data: Buffer.from(buffer.subarray(0, bytesRead)),
        etag: `"${assetMeta.sha256.slice(0, 16)}"`,
      };
    } catch (error) {
      if (error instanceof CustomPetError) throw error;
      throw new CustomPetError(404, "custom_pet_asset_not_found", "自定义宠物资源不存在");
    } finally {
      await handle?.close().catch(() => undefined);
    }
  }
}

function inspectPetImageAspectFallback(width: number, height: number): PetAspectRatio {
  if (height / width >= 1.15) return "portrait";
  if (width / height >= 1.35) return "landscape";
  return "square";
}
