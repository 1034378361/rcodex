import { isHtmlExt } from "./office-html.js";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import {
  normalizeProjectTags,
  OfficeActionError,
  resolveOfficeDataDir,
  stripPathsForUser,
  type OfficeTagCount,
} from "./office-types.js";

export type DeliverableCategory = "image" | "doc" | "sheet" | "ppt" | "pdf";
export type DeliverableTimeGroup = "today" | "yesterday" | "last7d" | "earlier";

export const DELIVERABLES_INDEX_FILE_NAME = "deliverables-index.json";
export const DELIVERABLES_MAX_ITEMS = 5_000;
export const DELIVERABLES_DEFAULT_PAGE_SIZE = 20;
export const DELIVERABLES_MAX_PAGE_SIZE = 100;

const AUTO_INGEST_IGNORED_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  "__pycache__",
  ".venv",
  ".next",
  "attachments",
  "chat",
  "tasks",
  "memories",
  ".rcodex-edit-jobs",
]);

export const PENDING_PRECISION_JOB_MAX_ENTRIES = 64;
export const PENDING_PRECISION_JOB_TTL_MS = 30 * 60 * 1000;

export interface PendingPrecisionJob {
  jobId: string;
  sourceSessionId: string;
  sourceThreadId?: string;
  sourceMessageId?: string;
  sourceGroupId?: string;
  versionGroupId: string;
  baseArtifactId: string;
  baseCategory: DeliverableCategory;
  displayTitle: string;
  projectTags?: string[];
  createdAtMs: number;
  expiresAtMs: number;
}

/** 识别 Gateway 对话附件保存副本（如 att_<32位hex>-原文件名.pptx），防止自动采集误把上传附件当新产物。 */
const CHAT_ATTACHMENT_COPY_NAME_RE = /^att_[0-9a-f]{16,}-/i;

function isIgnoredAutoIngestPath(
  relPath: string,
  baseName: string,
  excludeSideChatSubtree = false,
): boolean {
  if (CHAT_ATTACHMENT_COPY_NAME_RE.test(baseName)) return true;
  const segments = relPath.split(/[\\/]+/).filter(Boolean);
  if (excludeSideChatSubtree && segments[0]?.toLowerCase() === "side-chat") return true;
  for (let i = 0; i < segments.length - 1; i += 1) {
    if (AUTO_INGEST_IGNORED_DIRS.has(segments[i]!.toLowerCase())) return true;
  }
  return false;
}

const GENERIC_ORIGIN_LABELS = new Set(["数字员工产物", "智能体产出", "智能体生成"]);
const GENERIC_BOT_NAMES = new Set(["本地上传", "用户上传", "数字员工", "智能助手"]);

function isConcreteBotName(raw: string | undefined): raw is string {
  const name = raw?.trim();
  return Boolean(name && !GENERIC_BOT_NAMES.has(name));
}

function resolveDisplayOriginLabel(
  rawOriginLabel: string | undefined,
  sourceBotName: string | undefined,
): string {
  const origin = rawOriginLabel?.trim() ?? "";
  if ((!origin || GENERIC_ORIGIN_LABELS.has(origin)) && isConcreteBotName(sourceBotName)) {
    return sourceBotName.trim().slice(0, 40);
  }
  return (origin || (isConcreteBotName(sourceBotName) ? sourceBotName.trim() : "智能体生成")).slice(0, 40);
}

function resolveDisplayVersionLabel(rec: DeliverableInternalRecord): string {
  if (!isConcreteBotName(rec.sourceBotName)) {
    return rec.versionLabel;
  }
  const suffix = rec.versionLabel.replace(/^v\d+\s*·\s*/i, "").trim();
  if (
    GENERIC_ORIGIN_LABELS.has(rec.originLabel?.trim() ?? "")
    || GENERIC_ORIGIN_LABELS.has(suffix)
  ) {
    return `v${rec.versionNum} · ${rec.sourceBotName.trim().slice(0, 40)}`;
  }
  return rec.versionLabel;
}

/** 仅存储于服务端内部索引，严禁直接返回至 /office/* 接口。 */
export interface DeliverableInternalRecord {
  artifactId: string;
  versionGroupId: string;
  versionNum: number;
  versionLabel: string;
  displayTitle: string;
  fileName: string;
  category: DeliverableCategory;
  ext: string;
  sizeBytes: number;
  storageFilePath: string;
  versionHash: string;
  isStarred: boolean;
  projectTags?: string[];
  snippetPreview: string;
  taskPromptSnippet?: string;
  contentSummary?: string;
  sourceSessionId: string;
  sourceThreadId?: string;
  sourceMessageId?: string;
  sourceGroupId?: string;
  sourceScope?: "workspace" | "deliverables" | "attachments";
  sourceRelativePath?: string;
  sourceBotName: string;
  originLabel: string;
  upstreamGroupId?: string;
  upstreamArtifactId?: string;
  upstreamVersionHash?: string;
  createdAt: string;
  updatedAt: string;
}

/** 面向办公壳的零路径成果库列表项 DTO。 */
export interface DeliverablePublicView {
  artifactId: string;
  versionGroupId: string;
  versionNum: number;
  versionCount: number;
  versionLabel: string;
  displayTitle: string;
  fileName?: string;
  category: DeliverableCategory;
  ext: string;
  sizeBytes: number;
  timeGroup: DeliverableTimeGroup;
  isStarred: boolean;
  projectTags: string[];
  thumbUrl: string;
  downloadUrl: string;
  snippetPreview: string;
  sourceSessionId: string;
  sourceThreadId?: string;
  sourceMessageId?: string;
  sourceGroupId?: string;
  sourceScope?: "workspace" | "deliverables" | "attachments";
  sourceRelativePath?: string;
  sourceBotName: string;
  versionHash: string;
  upstreamRef?: {
    artifactId: string;
    displayTitle: string;
    outdated: boolean;
  };
  createdAt: string;
  updatedAt: string;
}

export interface DeliverableListResponse {
  items: DeliverablePublicView[];
  availableTags: OfficeTagCount[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
}

interface DeliverablesIndexFile {
  schemaVersion: 1;
  records: DeliverableInternalRecord[];
  updatedAt: string;
}

export function inferDeliverableCategory(extOrFileName: string): { category: DeliverableCategory; ext: string } {
  const cleanExt = path.extname(extOrFileName).replace(/^\./, "").toLowerCase() || extOrFileName.toLowerCase().replace(/^\./, "");
  if (["png", "jpg", "jpeg", "webp", "gif", "bmp"].includes(cleanExt)) return { category: "image", ext: cleanExt };
  if (["xlsx", "xls", "csv"].includes(cleanExt)) return { category: "sheet", ext: cleanExt };
  if (["pptx", "ppt"].includes(cleanExt)) return { category: "ppt", ext: cleanExt };
  if (cleanExt === "pdf") return { category: "pdf", ext: cleanExt };
  return { category: "doc", ext: cleanExt || "docx" };
}

function computeTimeGroup(iso: string, now = new Date()): DeliverableTimeGroup {
  const target = new Date(iso);
  if (Number.isNaN(target.getTime())) return "earlier";
  const todayStart = new Date(now);
  todayStart.setHours(0, 0, 0, 0);
  const diffMs = todayStart.getTime() - target.getTime();
  if (diffMs <= 0) return "today";
  if (diffMs <= 24 * 60 * 60 * 1000) return "yesterday";
  if (diffMs <= 7 * 24 * 60 * 60 * 1000) return "last7d";
  return "earlier";
}

export function computeBufferVersionHash(buffer: Buffer): string {
  return createHash("sha256").update(buffer).digest("hex").slice(0, 24);
}

export async function computeFileVersionHash(filePath: string): Promise<string> {
  const buf = await fs.readFile(filePath);
  return computeBufferVersionHash(buf);
}

/**
 * 零文件夹成果库索引（单机原子持久化 + 版本折叠树 + 上下游过期检测 + 语义模糊搜）：
 * - 列表/版本响应严格剥离一切物理路径与磁盘布局；
 * - 写操作通过队列串行化，上限 5,000 条防膨胀。
 */
export class DeliverablesIndex {
  readonly indexFilePath: string;
  readonly filesDir: string;
  private loaded = false;
  private recordsById = new Map<string, DeliverableInternalRecord>();
  private writeQueue: Promise<unknown> = Promise.resolve();
  private pendingPrecisionJobs = new Map<string, PendingPrecisionJob>();

  constructor(dataDir: string) {
    const officeDir = resolveOfficeDataDir(dataDir);
    this.indexFilePath = path.join(officeDir, DELIVERABLES_INDEX_FILE_NAME);
    this.filesDir = path.join(officeDir, "deliverables");
  }

  private async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    try {
      const raw = await fs.readFile(this.indexFilePath, "utf8");
      const parsed = JSON.parse(raw) as Partial<DeliverablesIndexFile>;
      if (Array.isArray(parsed.records)) {
        for (const rec of parsed.records) {
          if (rec && typeof rec.artifactId === "string") {
            this.recordsById.set(rec.artifactId, rec);
          }
        }
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") {
        this.recordsById.clear();
      }
    }
    this.loaded = true;
  }

  private async persist(): Promise<void> {
    await fs.mkdir(path.dirname(this.indexFilePath), { recursive: true });
    let records = [...this.recordsById.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    if (records.length > DELIVERABLES_MAX_ITEMS) {
      records = records.slice(0, DELIVERABLES_MAX_ITEMS);
      this.recordsById = new Map(records.map((r) => [r.artifactId, r]));
    }
    const payload: DeliverablesIndexFile = {
      schemaVersion: 1,
      records,
      updatedAt: new Date().toISOString(),
    };
    const tmpPath = `${this.indexFilePath}.${process.pid}.${randomBytes(3).toString("hex")}.tmp`;
    await fs.writeFile(tmpPath, JSON.stringify(payload, null, 2), { mode: 0o600 });
    await fs.rename(tmpPath, this.indexFilePath);
  }

  private runSerialized<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.writeQueue.catch(() => undefined).then(async () => {
      await this.ensureLoaded();
      return fn();
    });
    this.writeQueue = next;
    return next;
  }

  private latestInGroup(versionGroupId: string): DeliverableInternalRecord | undefined {
    let best: DeliverableInternalRecord | undefined;
    for (const rec of this.recordsById.values()) {
      if (rec.versionGroupId !== versionGroupId) continue;
      if (!best || rec.versionNum > best.versionNum) best = rec;
    }
    return best;
  }

  private countInGroup(versionGroupId: string): number {
    let count = 0;
    for (const rec of this.recordsById.values()) {
      if (rec.versionGroupId === versionGroupId) count += 1;
    }
    return count;
  }

  private toPublicView(rec: DeliverableInternalRecord, now = new Date()): DeliverablePublicView {
    const versionCount = this.countInGroup(rec.versionGroupId);
    let upstreamRef: DeliverablePublicView["upstreamRef"];
    if (rec.upstreamGroupId || rec.upstreamArtifactId) {
      const latestUpstream = rec.upstreamGroupId
        ? this.latestInGroup(rec.upstreamGroupId)
        : rec.upstreamArtifactId
          ? this.recordsById.get(rec.upstreamArtifactId)
          : undefined;
      if (latestUpstream) {
        const outdated = Boolean(rec.upstreamVersionHash && latestUpstream.versionHash !== rec.upstreamVersionHash);
        upstreamRef = {
          artifactId: latestUpstream.artifactId,
          displayTitle: latestUpstream.displayTitle,
          outdated,
        };
      }
    }
    return {
      artifactId: rec.artifactId,
      versionGroupId: rec.versionGroupId,
      versionNum: rec.versionNum,
      versionCount,
      versionLabel: resolveDisplayVersionLabel(rec),
      displayTitle: rec.displayTitle,
      fileName: path.basename(rec.fileName),
      category: rec.category,
      ext: rec.ext,
      sizeBytes: rec.sizeBytes,
      timeGroup: computeTimeGroup(rec.updatedAt, now),
      isStarred: rec.isStarred,
      projectTags: Array.isArray(rec.projectTags) ? rec.projectTags : [],
      thumbUrl:
        rec.category === "image"
          ? `/office/deliverables/${encodeURIComponent(rec.artifactId)}/preview/image?tier=thumb`
          : `/office/deliverables/${encodeURIComponent(rec.artifactId)}/preview/page/1?tier=thumb`,
      downloadUrl: `/office/deliverables/${encodeURIComponent(rec.artifactId)}/download`,
      snippetPreview: stripPathsForUser(rec.snippetPreview),
      sourceSessionId: rec.sourceSessionId,
      ...(rec.sourceThreadId ? { sourceThreadId: rec.sourceThreadId } : {}),
      ...(rec.sourceMessageId ? { sourceMessageId: rec.sourceMessageId } : {}),
      ...(rec.sourceGroupId ? { sourceGroupId: rec.sourceGroupId } : {}),
      sourceBotName: rec.sourceBotName,
      versionHash: rec.versionHash,
      ...(upstreamRef ? { upstreamRef } : {}),
      createdAt: rec.createdAt,
      updatedAt: rec.updatedAt,
    };
  }

  private async registerArtifactUnlocked(input: {
    artifactId?: string;
    versionGroupId?: string;
    displayTitle: string;
    fileName: string;
    storageFilePath: string;
    sizeBytes?: number;
    versionHash?: string;
    snippetPreview?: string;
    taskPromptSnippet?: string;
    contentSummary?: string;
    sourceSessionId: string;
    sourceThreadId?: string;
    sourceMessageId?: string;
    sourceGroupId?: string;
    sourceScope?: "workspace" | "deliverables" | "attachments";
    sourceRelativePath?: string;
    sourceBotName: string;
    originLabel?: string;
    isStarred?: boolean;
    projectTags?: string[];
    upstreamArtifactId?: string;
    createdAt?: string;
  }): Promise<DeliverablePublicView> {
    const nowIso = input.createdAt ?? new Date().toISOString();
    const { category, ext } = inferDeliverableCategory(input.fileName);
    const stat = input.sizeBytes === undefined ? await fs.stat(input.storageFilePath) : undefined;
    const sizeBytes = input.sizeBytes ?? stat?.size ?? 0;
    const versionHash = input.versionHash ?? (await computeFileVersionHash(input.storageFilePath));
    const versionGroupId = input.versionGroupId?.trim() || `grp_${randomBytes(6).toString("hex")}`;
    const existingLatest = this.latestInGroup(versionGroupId);
    const versionNum = existingLatest ? existingLatest.versionNum + 1 : 1;
    const originLabel = resolveDisplayOriginLabel(input.originLabel, input.sourceBotName);
    const artifactId = input.artifactId?.trim() || `art_${randomBytes(6).toString("hex")}`;
    const projectTags = input.projectTags !== undefined
      ? normalizeProjectTags(input.projectTags)
      : (Array.isArray(existingLatest?.projectTags) ? [...existingLatest!.projectTags!] : []);

    let upstreamGroupId: string | undefined;
    let upstreamArtifactId: string | undefined;
    let upstreamVersionHash: string | undefined;
    if (input.upstreamArtifactId) {
      const up = this.recordsById.get(input.upstreamArtifactId);
      if (up) {
        upstreamGroupId = up.versionGroupId;
        upstreamArtifactId = up.artifactId;
        upstreamVersionHash = up.versionHash;
      }
    }

    const record: DeliverableInternalRecord = {
      artifactId,
      versionGroupId,
      versionNum,
      versionLabel: `v${versionNum} · ${originLabel}`,
      displayTitle: stripPathsForUser(input.displayTitle.trim()).slice(0, 120) || path.basename(input.fileName),
      fileName: path.basename(input.fileName),
      category,
      ext,
      sizeBytes,
      storageFilePath: path.resolve(input.storageFilePath),
      versionHash,
      isStarred: input.isStarred ?? existingLatest?.isStarred ?? false,
      projectTags,
      // HTML 只记录原件名称与大小，忽略上传摘要和导入时的自定义标题。
      snippetPreview: isHtmlExt(ext)
        ? `${path.basename(input.fileName)}（${Math.max(1, Math.round(sizeBytes / 1024))} KB）`
        : stripPathsForUser(input.snippetPreview ?? "").slice(0, 300),
      ...(input.taskPromptSnippet ? { taskPromptSnippet: stripPathsForUser(input.taskPromptSnippet).slice(0, 300) } : {}),
      ...(input.contentSummary ? { contentSummary: stripPathsForUser(input.contentSummary).slice(0, 1000) } : {}),
      sourceSessionId: input.sourceSessionId,
      ...(input.sourceThreadId?.trim() ? { sourceThreadId: input.sourceThreadId.trim().slice(0, 64) } : {}),
      ...(input.sourceMessageId?.trim() ? { sourceMessageId: input.sourceMessageId.trim().slice(0, 128) } : {}),
      ...(input.sourceGroupId?.trim() ? { sourceGroupId: input.sourceGroupId.trim().slice(0, 128) } : {}),
      ...(input.sourceScope ? { sourceScope: input.sourceScope } : {}),
      ...(input.sourceRelativePath?.trim()
        ? { sourceRelativePath: input.sourceRelativePath.trim().slice(0, 512) }
        : {}),
      sourceBotName: input.sourceBotName,
      originLabel,
      ...(upstreamGroupId ? { upstreamGroupId, upstreamArtifactId, upstreamVersionHash } : {}),
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    this.recordsById.set(record.artifactId, record);
    await this.persist();
    return this.toPublicView(record);
  }

  async registerArtifact(input: Parameters<DeliverablesIndex["registerArtifactUnlocked"]>[0]): Promise<DeliverablePublicView> {
    return this.runSerialized(() => this.registerArtifactUnlocked(input));
  }

  async getInternalRecord(artifactId: string): Promise<DeliverableInternalRecord | undefined> {
    await this.ensureLoaded();
    return this.recordsById.get(artifactId);
  }

  async getLatestInGroupInternal(versionGroupId: string): Promise<DeliverableInternalRecord | undefined> {
    await this.ensureLoaded();
    return this.latestInGroup(versionGroupId);
  }

  /** 按内容哈希幂等查找既有成果记录（优先匹配同 sourceSessionId / fileName，避免冗余副本）。 */
  async findExistingByHash(
    versionHash: string,
    prefer?: { sourceSessionId?: string; fileName?: string },
  ): Promise<DeliverablePublicView | undefined> {
    await this.ensureLoaded();
    let best: DeliverableInternalRecord | undefined;
    let bestScore = -1;
    for (const rec of this.recordsById.values()) {
      if (rec.versionHash !== versionHash) continue;
      let score = 0;
      if (prefer?.sourceSessionId && rec.sourceSessionId === prefer.sourceSessionId) score += 2;
      if (prefer?.fileName && rec.fileName === prefer.fileName) score += 1;
      if (
        score > bestScore
        || (score === bestScore && (!best || rec.versionNum > best.versionNum))
      ) {
        best = rec;
        bestScore = score;
      }
    }
    return best ? this.toPublicView(best) : undefined;
  }

  /**
   * 按 `(versionHash, groupId, fileName)` 在同群内幂等查找既有成果记录，
   * 优先匹配相同 `(sourceScope, sourceRelativePath)` 与最高版本号。
   */
  async findExistingForGroup(input: {
    versionHash: string;
    groupId: string;
    fileName: string;
    sourceScope?: "workspace" | "deliverables" | "attachments";
    sourceRelativePath?: string;
  }): Promise<DeliverablePublicView | undefined> {
    await this.ensureLoaded();
    const targetGroupId = input.groupId.trim();
    const targetFileName = path.basename(input.fileName);
    if (!targetGroupId || !targetFileName) return undefined;
    let best: DeliverableInternalRecord | undefined;
    let bestScore = -1;
    for (const rec of this.recordsById.values()) {
      if (rec.versionHash !== input.versionHash) continue;
      if (rec.sourceGroupId !== targetGroupId) continue;
      if (rec.fileName !== targetFileName) continue;
      let score = 0;
      if (
        input.sourceScope
        && input.sourceRelativePath
        && rec.sourceScope === input.sourceScope
        && rec.sourceRelativePath === input.sourceRelativePath
      ) {
        score += 2;
      }
      if (
        score > bestScore
        || (score === bestScore && (!best || rec.versionNum > best.versionNum))
      ) {
        best = rec;
        bestScore = score;
      }
    }
    return best ? this.toPublicView(best) : undefined;
  }

  /**
   * 只读内存查询：按 groupId 返回每个版本组最新版本的内部记录（零磁盘 I/O，O(N)），
   * 供群文件自动整理聚合接口高效合并去重。
   */
  async listLatestByGroupId(groupId: string, limit = 500): Promise<DeliverableInternalRecord[]> {
    await this.ensureLoaded();
    const normalizedGroupId = groupId.trim();
    if (!normalizedGroupId) return [];
    const safeLimit = Math.max(1, Math.min(500, Math.floor(limit)));
    const latestRecords = this.collectLatestByGroup()
      .filter((rec) => rec.sourceGroupId === normalizedGroupId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.artifactId.localeCompare(b.artifactId));
    return latestRecords.slice(0, safeLimit);
  }

  async setStarred(artifactId: string, isStarred: boolean): Promise<DeliverablePublicView> {
    return this.runSerialized(async () => {
      const rec = this.recordsById.get(artifactId);
      if (!rec) {
        throw new OfficeActionError({
          statusCode: 404,
          errorCode: "DELIVERABLE_NOT_FOUND",
          userMessage: "未找到对应的成果文件。",
          retryable: false,
        });
      }
      const updated: DeliverableInternalRecord = { ...rec, isStarred, updatedAt: new Date().toISOString() };
      this.recordsById.set(artifactId, updated);
      await this.persist();
      return this.toPublicView(updated);
    });
  }

  private collectLatestByGroup(): DeliverableInternalRecord[] {
    const latestByGroup = new Map<string, DeliverableInternalRecord>();
    for (const rec of this.recordsById.values()) {
      const prev = latestByGroup.get(rec.versionGroupId);
      if (!prev || rec.versionNum > prev.versionNum) {
        latestByGroup.set(rec.versionGroupId, rec);
      }
    }
    return [...latestByGroup.values()];
  }

  private computeAvailableTags(latestRecords?: DeliverableInternalRecord[]): OfficeTagCount[] {
    const source = latestRecords ?? this.collectLatestByGroup();
    const counts = new Map<string, { display: string; count: number }>();
    for (const rec of source) {
      if (!Array.isArray(rec.projectTags)) continue;
      for (const rawTag of rec.projectTags) {
        const key = rawTag.toLowerCase();
        const prev = counts.get(key);
        if (prev) {
          prev.count += 1;
        } else {
          counts.set(key, { display: rawTag, count: 1 });
        }
      }
    }
    return [...counts.values()]
      .sort((a, b) => b.count - a.count || a.display.localeCompare(b.display, "zh-CN"))
      .map((entry) => ({ tag: entry.display, count: entry.count }));
  }

  async setProjectTags(
    artifactId: string,
    rawTags: unknown,
  ): Promise<{ item: DeliverablePublicView; availableTags: OfficeTagCount[] }> {
    const projectTags = normalizeProjectTags(rawTags);
    return this.runSerialized(async () => {
      const rec = this.recordsById.get(artifactId);
      if (!rec) {
        throw new OfficeActionError({
          statusCode: 404,
          errorCode: "DELIVERABLE_NOT_FOUND",
          userMessage: "未找到对应的成果文件。",
          retryable: false,
        });
      }
      const nowIso = new Date().toISOString();
      const updated: DeliverableInternalRecord = { ...rec, projectTags: [...projectTags], updatedAt: nowIso };
      this.recordsById.set(artifactId, updated);
      // 同步更新同版本组最新版本，确保升版与折叠列表读取一致。
      const latest = this.latestInGroup(rec.versionGroupId);
      if (latest && latest.artifactId !== artifactId) {
        this.recordsById.set(latest.artifactId, { ...latest, projectTags: [...projectTags] });
      }
      await this.persist();
      return {
        item: this.toPublicView(updated),
        availableTags: this.computeAvailableTags(),
      };
    });
  }

  async listDeliverables(query: {
    q?: string;
    category?: string;
    tag?: string;
    sessionId?: string;
    sessionIds?: string[];
    threadId?: string;
    groupId?: string;
    starredOnly?: boolean;
    page?: number;
    pageSize?: number;
  } = {}): Promise<DeliverableListResponse> {
    await this.ensureLoaded();
    const now = new Date();
    const q = query.q?.trim().toLowerCase() ?? "";
    const cat = query.category?.trim().toLowerCase() ?? "all";
    const tagFilter = query.tag?.trim().toLowerCase() ?? "";
    const sessionId = query.sessionId?.trim() || "";
    const sessionIdSet = Array.isArray(query.sessionIds) && query.sessionIds.length > 0
      ? new Set(query.sessionIds.map((s) => s.trim()).filter(Boolean))
      : undefined;
    const groupId = query.groupId?.trim() || "";
    const threadId = query.threadId?.trim() || "";
    const page = Math.max(1, Math.floor(query.page ?? 1));
    const pageSize = Math.max(1, Math.min(DELIVERABLES_MAX_PAGE_SIZE, Math.floor(query.pageSize ?? DELIVERABLES_DEFAULT_PAGE_SIZE)));

    // 版本折叠：列表默认每个 versionGroupId 只展示最新版本。
    const latestRecords = this.collectLatestByGroup();
    const availableTags = this.computeAvailableTags(latestRecords);

    const filtered = latestRecords.filter((rec) => {
      if (cat && cat !== "all" && rec.category !== cat) return false;
      if (sessionId && rec.sourceSessionId !== sessionId) return false;
      if (sessionIdSet && !sessionIdSet.has(rec.sourceSessionId)) return false;
      if (threadId && (rec.sourceThreadId || "primary") !== threadId) return false;
      if (groupId && rec.sourceGroupId !== groupId) return false;
      if (query.starredOnly && !rec.isStarred) return false;
      if (tagFilter) {
        const tags = Array.isArray(rec.projectTags) ? rec.projectTags : [];
        if (!tags.some((t) => t.toLowerCase() === tagFilter)) return false;
      }
      if (q) {
        const tagsText = Array.isArray(rec.projectTags) ? rec.projectTags.join(" ") : "";
        const hay = `${rec.displayTitle} ${rec.fileName} ${tagsText} ${rec.taskPromptSnippet ?? ""} ${rec.contentSummary ?? ""} ${rec.snippetPreview} ${rec.sourceBotName}`.toLowerCase();
        // 支持空格分词语义模糊匹配
        const tokens = q.split(/\s+/).filter(Boolean);
        if (!tokens.every((t) => hay.includes(t))) return false;
      }
      return true;
    });

    filtered.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const offset = (page - 1) * pageSize;
    const paged = filtered.slice(offset, offset + pageSize).map((r) => this.toPublicView(r, now));
    return {
      items: paged,
      availableTags,
      total: filtered.length,
      page,
      pageSize,
      hasMore: offset + paged.length < filtered.length,
    };
  }

  async listVersions(versionGroupId: string): Promise<DeliverablePublicView[]> {
    await this.ensureLoaded();
    const now = new Date();
    return [...this.recordsById.values()]
      .filter((r) => r.versionGroupId === versionGroupId)
      .sort((a, b) => b.versionNum - a.versionNum)
      .map((r) => this.toPublicView(r, now));
  }

  /** 严格校验路径经 realpath 后仍位于授权根目录内，防止符号链接逃逸读取宿主机敏感文件。 */
  private async isWithinRealRoot(realRoot: string, targetPath: string): Promise<string | undefined> {
    try {
      const realTarget = await fs.realpath(targetPath);
      if (realTarget === realRoot || realTarget.startsWith(realRoot + path.sep)) {
        return realTarget;
      }
      return undefined;
    } catch {
      return undefined;
    }
  }

  private pruneExpiredPrecisionJobs(nowMs = Date.now()): void {
    for (const [id, job] of this.pendingPrecisionJobs.entries()) {
      if (job.expiresAtMs <= nowMs) {
        this.pendingPrecisionJobs.delete(id);
      }
    }
  }

  /** 登记待消费的精准微调版本绑定任务（上限 64 条、TTL 30 分钟），防 AI 另存新文件名造成版本分裂。 */
  registerPendingPrecisionJob(input: {
    jobId: string;
    sourceSessionId: string;
    sourceGroupId?: string;
    versionGroupId: string;
    baseArtifactId: string;
    baseCategory: DeliverableCategory;
    displayTitle: string;
    projectTags?: string[];
    ttlMs?: number;
  }): void {
    const nowMs = Date.now();
    this.pruneExpiredPrecisionJobs(nowMs);
    if (this.pendingPrecisionJobs.size >= PENDING_PRECISION_JOB_MAX_ENTRIES) {
      let oldestKey: string | undefined;
      let oldestMs = Number.POSITIVE_INFINITY;
      for (const [id, job] of this.pendingPrecisionJobs.entries()) {
        if (job.createdAtMs < oldestMs) {
          oldestMs = job.createdAtMs;
          oldestKey = id;
        }
      }
      if (oldestKey) this.pendingPrecisionJobs.delete(oldestKey);
    }
    const ttlMs = Math.max(1_000, input.ttlMs ?? PENDING_PRECISION_JOB_TTL_MS);
    this.pendingPrecisionJobs.set(input.jobId, {
      jobId: input.jobId,
      sourceSessionId: input.sourceSessionId,
      ...(input.sourceGroupId ? { sourceGroupId: input.sourceGroupId } : {}),
      versionGroupId: input.versionGroupId,
      baseArtifactId: input.baseArtifactId,
      baseCategory: input.baseCategory,
      displayTitle: input.displayTitle,
      ...(Array.isArray(input.projectTags) ? { projectTags: [...input.projectTags] } : {}),
      createdAtMs: nowMs,
      expiresAtMs: nowMs + ttlMs,
    });
  }

  private consumePendingPrecisionJob(input: {
    sourceSessionId: string;
    sourceGroupId?: string;
    category: DeliverableCategory;
  }): PendingPrecisionJob | undefined {
    const nowMs = Date.now();
    this.pruneExpiredPrecisionJobs(nowMs);
    let matched: PendingPrecisionJob | undefined;
    for (const job of this.pendingPrecisionJobs.values()) {
      if (job.sourceSessionId !== input.sourceSessionId) continue;
      if ((job.sourceGroupId ?? "") !== (input.sourceGroupId ?? "")) continue;
      if (job.baseCategory !== input.category) continue;
      if (!matched || job.createdAtMs > matched.createdAtMs) {
        matched = job;
      }
    }
    if (matched) {
      this.pendingPrecisionJobs.delete(matched.jobId);
    }
    return matched;
  }

  /** 单次 O(N) 聚合各会话与协作群的去重成果数量及最新时间戳（供 /office/tasks 使用，零 N+1）。 */
  async getCountsSnapshot(): Promise<{
    bySessionId: Map<string, { count: number; latestAt: string }>;
    byGroupId: Map<string, { count: number; latestAt: string }>;
  }> {
    await this.ensureLoaded();
    const latestRecords = this.collectLatestByGroup();
    const bySessionId = new Map<string, { count: number; latestAt: string }>();
    const byGroupId = new Map<string, { count: number; latestAt: string }>();
    for (const rec of latestRecords) {
      if (rec.sourceSessionId) {
        const prev = bySessionId.get(rec.sourceSessionId);
        bySessionId.set(rec.sourceSessionId, {
          count: (prev?.count ?? 0) + 1,
          latestAt: !prev || rec.updatedAt > prev.latestAt ? rec.updatedAt : prev.latestAt,
        });
      }
      if (rec.sourceGroupId) {
        const prev = byGroupId.get(rec.sourceGroupId);
        byGroupId.set(rec.sourceGroupId, {
          count: (prev?.count ?? 0) + 1,
          latestAt: !prev || rec.updatedAt > prev.latestAt ? rec.updatedAt : prev.latestAt,
        });
      }
    }
    return { bySessionId, byGroupId };
  }

  private async ingestVerifiedFiles(
    files: Array<{ realPath: string; fileName: string; ext: string; sizeBytes: number }>,
    input: {
      sourceSessionId: string;
      sourceThreadId?: string;
      sourceMessageId?: string;
      sourceGroupId?: string;
      sourceBotName: string;
    },
  ): Promise<DeliverablePublicView[]> {
    if (files.length === 0) return [];
    const ingested: DeliverablePublicView[] = [];

    for (const file of files) {
      try {
        if (CHAT_ATTACHMENT_COPY_NAME_RE.test(file.fileName)) continue;
        const buffer = await fs.readFile(file.realPath);
        const versionHash = computeBufferVersionHash(buffer);

        // 查重、写盘与索引登记必须在同一串行锁内原子完成，杜绝并发触发生成重复 versionGroupId。
        const view = await this.runSerialized(async () => {
          let existingLatest: DeliverableInternalRecord | undefined;
          let sameSessionSameHash = false;
          for (const rec of this.recordsById.values()) {
            if (rec.sourceSessionId !== input.sourceSessionId) continue;
            if ((rec.sourceGroupId ?? "") !== (input.sourceGroupId ?? "")) continue;
            if (rec.versionHash === versionHash) {
              sameSessionSameHash = true;
              break;
            }
            if (rec.fileName !== file.fileName) continue;
            if (!existingLatest || rec.versionNum > existingLatest.versionNum) {
              existingLatest = rec;
            }
          }
          if (sameSessionSameHash || (existingLatest && existingLatest.versionHash === versionHash)) {
            return undefined;
          }

          const { category } = inferDeliverableCategory(file.fileName);
          const pendingJob = this.consumePendingPrecisionJob({
            sourceSessionId: input.sourceSessionId,
            sourceGroupId: input.sourceGroupId,
            category,
          });

          await fs.mkdir(this.filesDir, { recursive: true });
          const storedPath = path.join(this.filesDir, `auto_${randomBytes(8).toString("hex")}.${file.ext}`);
          await fs.writeFile(storedPath, buffer, { mode: 0o600 });
          const snippetPreview = (file.ext === "txt" || file.ext === "md" || file.ext === "csv")
            ? buffer.toString("utf8").replace(/\s+/g, " ").trim().slice(0, 200)
            : `${file.fileName}（${Math.max(1, Math.round(file.sizeBytes / 1024))} KB）`;

          const targetGroupId = pendingJob?.versionGroupId ?? existingLatest?.versionGroupId;
          const displayTitle = pendingJob?.displayTitle ?? existingLatest?.displayTitle ?? file.fileName;
          const originLabel = pendingJob
            ? "精准微调"
            : isConcreteBotName(input.sourceBotName)
              ? input.sourceBotName.trim().slice(0, 40)
              : (existingLatest ? "自动升版" : "智能体产出");

          return this.registerArtifactUnlocked({
            ...(targetGroupId ? { versionGroupId: targetGroupId } : {}),
            ...(pendingJob?.projectTags !== undefined ? { projectTags: pendingJob.projectTags } : {}),
            displayTitle,
            fileName: file.fileName,
            storageFilePath: storedPath,
            sizeBytes: file.sizeBytes,
            versionHash,
            snippetPreview,
            sourceSessionId: input.sourceSessionId,
            sourceThreadId: input.sourceThreadId,
            sourceMessageId: input.sourceMessageId,
            sourceGroupId: input.sourceGroupId,
            sourceBotName: input.sourceBotName,
            originLabel,
          });
        });
        if (view) ingested.push(view);
      } catch {
        // 单文件异常不影响其余产物入库或主对话流。
      }
    }
    return ingested;
  }

  /**
   * 优先消费已知变更文件路径列表（零扫盘 O(k)），强校验 realpath 根边界、扩展名白名单与单轮 10 文件上限。
   */
  async ingestChangedFiles(input: {
    rootDir: string;
    filePaths: string[];
    sourceSessionId: string;
    sourceThreadId?: string;
    sourceMessageId?: string;
    sourceGroupId?: string;
    sourceScope?: "workspace" | "deliverables" | "attachments";
    sourceRelativePath?: string;
    sourceBotName: string;
    allowedExts?: ReadonlySet<string>;
    maxFiles?: number;
    /** 仅对已登记的托管交付根开启：精确排除根级 side-chat/ 子树，不影响业务代码仓同名目录。 */
    excludeSideChatSubtree?: boolean;
  }): Promise<DeliverablePublicView[]> {
    const allowedExts = input.allowedExts ?? new Set([
      "docx", "doc", "pdf", "xlsx", "xls", "csv",
      "pptx", "ppt", "png", "jpg", "jpeg", "webp",
    ]);
    const maxFileBytes = 20 * 1024 * 1024;
    const maxFiles = Math.max(1, Math.min(10, input.maxFiles ?? 10));
    let realRoot: string;
    try {
      realRoot = await fs.realpath(input.rootDir);
      const stat = await fs.stat(realRoot);
      if (!stat.isDirectory()) return [];
    } catch {
      return [];
    }

    const discovered: Array<{ realPath: string; fileName: string; ext: string; sizeBytes: number }> = [];
    const seen = new Set<string>();
    for (const rawPath of input.filePaths) {
      if (discovered.length >= maxFiles) break;
      const trimmed = rawPath.trim();
      if (!trimmed) continue;
      const candidate = path.isAbsolute(trimmed) ? trimmed : path.resolve(realRoot, trimmed);
      const baseName = path.basename(candidate);
      if (!baseName || baseName.startsWith(".") || baseName.startsWith("~$")) continue;
      const ext = path.extname(baseName).replace(/^\./, "").toLowerCase();
      if (!ext || !allowedExts.has(ext)) continue;
      const realPath = await this.isWithinRealRoot(realRoot, candidate);
      if (!realPath || seen.has(realPath)) continue;
      const relFromRoot = path.relative(realRoot, realPath);
      if (isIgnoredAutoIngestPath(relFromRoot, baseName, Boolean(input.excludeSideChatSubtree))) continue;
      seen.add(realPath);
      const stat = await fs.stat(realPath).catch(() => undefined);
      if (!stat || !stat.isFile() || stat.size <= 0 || stat.size > maxFileBytes) continue;
      discovered.push({ realPath, fileName: baseName, ext, sizeBytes: stat.size });
    }
    return this.ingestVerifiedFiles(discovered, input);
  }

  /**
   * 扫描会话/协作群工作区新产出办公成品并自动原子入库（同名内容变更自动升版 vN+1，相同哈希跳过）。
   * 强校验 realpath 根边界防符号链接逃逸，depth ≤ 2，单轮 ≤ 10 文件，单文件 ≤ 20 MB。
   */
  async scanAndIngestDirectory(input: {
    dirPath: string;
    sourceSessionId: string;
    sourceThreadId?: string;
    sourceMessageId?: string;
    sourceGroupId?: string;
    sourceScope?: "workspace" | "deliverables" | "attachments";
    sourceRelativePath?: string;
    sourceBotName: string;
    sinceMs?: number;
    maxFiles?: number;
    allowedExts?: ReadonlySet<string>;
    /** 仅对已登记的托管交付根开启：精确排除根级 side-chat/ 子树，不影响业务代码仓同名目录。 */
    excludeSideChatSubtree?: boolean;
  }): Promise<DeliverablePublicView[]> {
    const allowedExts = input.allowedExts ?? new Set([
      "docx", "doc", "pdf", "xlsx", "xls", "csv",
      "pptx", "ppt", "png", "jpg", "jpeg", "webp", "md", "txt",
    ]);
    const ignoredDirs = AUTO_INGEST_IGNORED_DIRS;
    const maxFileBytes = 20 * 1024 * 1024;
    const maxFiles = Math.max(1, Math.min(10, input.maxFiles ?? 10));
    const discovered: Array<{ realPath: string; fileName: string; ext: string; sizeBytes: number }> = [];

    let realRoot: string;
    try {
      realRoot = await fs.realpath(input.dirPath);
      const rootStat = await fs.stat(realRoot);
      if (!rootStat.isDirectory()) return [];
    } catch {
      return [];
    }

    const walk = async (dir: string, depth: number): Promise<void> => {
      if (depth > 2 || discovered.length >= maxFiles) return;
      const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        if (discovered.length >= maxFiles) break;
        const name = entry.name;
        if (!name || name.startsWith(".") || name.startsWith("~$")) continue;
        const fullPath = path.join(dir, name);
        const realTarget = await this.isWithinRealRoot(realRoot, fullPath);
        if (!realTarget) continue;
        if (entry.isDirectory()) {
          if (ignoredDirs.has(name.toLowerCase())) continue;
          if (input.excludeSideChatSubtree && depth === 0 && name.toLowerCase() === "side-chat") continue;
          await walk(realTarget, depth + 1);
          continue;
        }
        if (CHAT_ATTACHMENT_COPY_NAME_RE.test(name)) continue;
        if (entry.isSymbolicLink()) {
          // 即使符号链接目标位于根内，也仅放行普通文件，严禁符号链接目录造成循环。
          const linkStat = await fs.stat(realTarget).catch(() => undefined);
          if (!linkStat?.isFile()) continue;
        } else if (!entry.isFile()) {
          continue;
        }
        const ext = path.extname(name).replace(/^\./, "").toLowerCase();
        if (!ext || !allowedExts.has(ext)) continue;
        const stat = await fs.stat(realTarget).catch(() => undefined);
        if (!stat || !stat.isFile() || stat.size <= 0 || stat.size > maxFileBytes) continue;
        if (input.sinceMs !== undefined && stat.mtimeMs < input.sinceMs - 2000) continue;
        discovered.push({ realPath: realTarget, fileName: name, ext, sizeBytes: stat.size });
      }
    };

    try {
      await walk(realRoot, 0);
    } catch {
      return [];
    }
    return this.ingestVerifiedFiles(discovered, input);
  }
}
