import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import {
  OFFICIAL_UI_STYLE_PACK_ID_SET,
  UI_STYLE_PACKS_MAX_COUNT,
  UiStylePackError,
  validateUiStylePack,
  type UiStylePack,
} from "./ui-style-packs-validator.js";

export * from "./ui-style-packs-validator.js";

export const UI_STYLE_PACKS_FILE_NAME = "ui-style-packs.json";

interface UiStylePacksDocument {
  schemaVersion: 1;
  activePackId: string;
  customPacks: UiStylePack[];
  updatedAt: string;
}

/**
 * 平台通用声明式 UI 风格包独立存储（`<dataDir>/ui-style-packs.json`，权限 `0o600`）：
 * - 与办公模式完全解耦，研发与办公模式共用；
 * - 外壳保持 schemaVersion: 1，`customPacks` 兼容存放 v1 与 v2 风格包；
 * - 串行队列 + 原子写盘，上限 16 个自定义风格包、单包 ≤ 16 KB。
 */
export class UiStylePacksStore {
  readonly filePath: string;
  private writeQueue: Promise<unknown> = Promise.resolve();

  constructor(dataDir: string) {
    this.filePath = path.join(path.resolve(dataDir), UI_STYLE_PACKS_FILE_NAME);
  }

  private runSerialized<T>(task: () => Promise<T>): Promise<T> {
    const next = this.writeQueue.then(task, task);
    this.writeQueue = next.then(() => undefined, () => undefined);
    return next;
  }

  private async readDocument(): Promise<UiStylePacksDocument> {
    try {
      const raw = await fs.readFile(this.filePath, "utf8");
      const parsed = JSON.parse(raw) as Partial<UiStylePacksDocument>;
      const validPacks: UiStylePack[] = [];
      if (Array.isArray(parsed.customPacks)) {
        for (const item of parsed.customPacks.slice(0, UI_STYLE_PACKS_MAX_COUNT)) {
          try {
            validPacks.push(validateUiStylePack(item).pack);
          } catch {
            // 忽略异常条目，确保损坏单条不拖垮启动
          }
        }
      }
      const rawActive = typeof parsed.activePackId === "string" ? parsed.activePackId.trim() : "default";
      const activeValid = OFFICIAL_UI_STYLE_PACK_ID_SET.has(rawActive)
        || validPacks.some((p) => p.id === rawActive);
      return {
        schemaVersion: 1,
        activePackId: activeValid ? rawActive : "default",
        customPacks: validPacks,
        updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : new Date().toISOString(),
      };
    } catch {
      return {
        schemaVersion: 1,
        activePackId: "default",
        customPacks: [],
        updatedAt: new Date().toISOString(),
      };
    }
  }

  private async writeDocument(doc: UiStylePacksDocument): Promise<void> {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    const tmpPath = `${this.filePath}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
    await fs.writeFile(tmpPath, JSON.stringify(doc, null, 2), { mode: 0o600 });
    await fs.rename(tmpPath, this.filePath);
    await fs.chmod(this.filePath, 0o600).catch(() => undefined);
  }

  async list(): Promise<{
    activePackId: string;
    customPacks: UiStylePack[];
    maxCustomPacks: number;
  }> {
    const doc = await this.readDocument();
    return {
      activePackId: doc.activePackId,
      customPacks: doc.customPacks,
      maxCustomPacks: UI_STYLE_PACKS_MAX_COUNT,
    };
  }

  async importPack(
    rawPack: unknown,
    rawByteLength?: number,
  ): Promise<{ pack: UiStylePack; warnings: string[]; activePackId: string }> {
    const { pack, warnings } = validateUiStylePack(rawPack, rawByteLength);
    return this.runSerialized(async () => {
      const doc = await this.readDocument();
      const idx = doc.customPacks.findIndex((p) => p.id === pack.id);
      if (idx < 0 && doc.customPacks.length >= UI_STYLE_PACKS_MAX_COUNT) {
        throw new UiStylePackError({
          statusCode: 409,
          errorCode: "STYLE_PACKS_LIMIT",
          userMessage: `最多可保存 ${UI_STYLE_PACKS_MAX_COUNT} 个自定义风格包，请先删除不常用的风格包。`,
        });
      }
      const nextPacks = [...doc.customPacks];
      if (idx >= 0) {
        nextPacks[idx] = pack;
      } else {
        nextPacks.push(pack);
      }
      const nextDoc: UiStylePacksDocument = {
        schemaVersion: 1,
        activePackId: doc.activePackId,
        customPacks: nextPacks,
        updatedAt: new Date().toISOString(),
      };
      await this.writeDocument(nextDoc);
      return { pack, warnings, activePackId: nextDoc.activePackId };
    });
  }

  async setActivePack(packId: unknown): Promise<{ activePackId: string }> {
    const id = typeof packId === "string" ? packId.trim() : "";
    if (!id) {
      throw new UiStylePackError({
        statusCode: 400,
        errorCode: "STYLE_PACK_INVALID_ID",
        userMessage: "请指定要启用的风格包标识。",
      });
    }
    return this.runSerialized(async () => {
      const doc = await this.readDocument();
      const exists = OFFICIAL_UI_STYLE_PACK_ID_SET.has(id) || doc.customPacks.some((p) => p.id === id);
      if (!exists) {
        throw new UiStylePackError({
          statusCode: 404,
          errorCode: "STYLE_PACK_NOT_FOUND",
          userMessage: "未找到对应的风格包，可能已被移除。",
        });
      }
      const nextDoc: UiStylePacksDocument = {
        ...doc,
        activePackId: id,
        updatedAt: new Date().toISOString(),
      };
      await this.writeDocument(nextDoc);
      return { activePackId: id };
    });
  }

  async deletePack(packId: string): Promise<{ deletedId: string; activePackId: string }> {
    const id = packId.trim();
    if (!id || OFFICIAL_UI_STYLE_PACK_ID_SET.has(id)) {
      throw new UiStylePackError({
        statusCode: 400,
        errorCode: "STYLE_PACK_CANNOT_DELETE_BUILTIN",
        userMessage: "系统内置风格包不可删除。",
      });
    }
    return this.runSerialized(async () => {
      const doc = await this.readDocument();
      const exists = doc.customPacks.some((p) => p.id === id);
      if (!exists) {
        throw new UiStylePackError({
          statusCode: 404,
          errorCode: "STYLE_PACK_NOT_FOUND",
          userMessage: "未找到要删除的自定义风格包。",
        });
      }
      const nextPacks = doc.customPacks.filter((p) => p.id !== id);
      const nextActive = doc.activePackId === id ? "default" : doc.activePackId;
      const nextDoc: UiStylePacksDocument = {
        schemaVersion: 1,
        activePackId: nextActive,
        customPacks: nextPacks,
        updatedAt: new Date().toISOString(),
      };
      await this.writeDocument(nextDoc);
      return { deletedId: id, activePackId: nextActive };
    });
  }
}
