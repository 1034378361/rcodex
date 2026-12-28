import fs from "node:fs/promises";
import path from "node:path";
import {
  inferScopeFromUri,
  normalizeVikingUri,
  parseMemoryFrontmatter,
  type MemoryHit,
  type MemoryProposalKind,
} from "./memory-bridge-types.js";
import {
  jaccardSimilarity,
  sha256Hex,
  tokenizeForFingerprint,
} from "./memory-fingerprint.js";
import {
  inferKindFromUri,
  isShallowDirectoryPath,
  TRASH_RETENTION_MS,
  type MemoryGovernanceStore,
} from "./memory-governance-store.js";
import type { MemoryEntryIndexRecord } from "./memory-governance-types.js";
import type { OpenVikingClient } from "./openviking-client.js";
import type { OpenVikingEntryState } from "./openviking-entry-state.js";
import { getEntryLastAccessMs, type MemoryPinnedAutoTuner } from "./memory-pinned-auto-tuner.js";
import {
  AUTO_HYGIENE_INTERVAL_MS,
  AUTO_HYGIENE_STARTUP_DELAY_MS,
  EVENT_NO_ACCESS_MS,
  EVENT_OBSOLETE_AGE_MS,
  MAX_AUTO_ARCHIVE_PER_RUN,
  OV_OLD_EVENT_SCORE_FACTOR,
  OV_SAME_DAY_COLLAPSE_JACCARD,
  OV_SCAN_MAX_FILES,
  OV_SCAN_TIMEOUT_MS,
  STALE_OBSOLETE_AGE_MS,
  type AutoHygieneEngineMode,
  type AutoHygieneRunReport,
  type AutoHygieneStatusSummary,
  type AutoHygieneTrigger,
  type ObsoleteSweepReport,
  type RemoteRecallNoiseDefenseOptions,
} from "./memory-auto-hygiene-types.js";

const TOMBSTONE_CACHE_MAX_SIZE = 2_000;
const OV_SCAN_MAX_DEPTH = 6;
const OV_SCAN_MAX_QUEUE = 128;
const UNSAFE_OR_IGNORED_URI_RE = /[%\\?#\x00-\x1f\x7f]|\/(?:\.|repo-map(?:\/|$))/i;
const EVENT_URI_PATH_RE = /\/events\/(\d{4})\/(\d{2})\/(\d{2})\//;
const DATE_KEY_IN_URI_RE = /(\d{4})-(\d{2})-(\d{2})/;
const DIGEST_URI_RE = /\/digests\//;

function parseIsoMs(iso?: string): number {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

/** 从 URI 中解析事件日期键（YYYY-MM-DD）及对应 UTC 毫秒时间戳。 */
export function extractEventDateFromUri(
  uri: string,
): { dateKey: string; timestampMs: number } | undefined {
  const pathMatch = EVENT_URI_PATH_RE.exec(uri);
  if (pathMatch) {
    const dateKey = `${pathMatch[1]}-${pathMatch[2]}-${pathMatch[3]}`;
    const ts = Date.parse(`${dateKey}T00:00:00.000Z`);
    if (Number.isFinite(ts)) return { dateKey, timestampMs: ts };
  }
  const inlineMatch = DATE_KEY_IN_URI_RE.exec(uri);
  if (inlineMatch) {
    const dateKey = `${inlineMatch[1]}-${inlineMatch[2]}-${inlineMatch[3]}`;
    const ts = Date.parse(`${dateKey}T00:00:00.000Z`);
    if (Number.isFinite(ts)) return { dateKey, timestampMs: ts };
  }
  return undefined;
}

/** 判断用户本轮提问是否显式提及某个日期（命中时豁免超期事件降权）。 */
export function isDateMentionedInQuery(query: string, dateKey: string): boolean {
  if (!query || !dateKey) return false;
  const [y, m, d] = dateKey.split("-");
  if (!y || !m || !d) return false;
  const monthNum = Number(m);
  const dayNum = Number(d);
  if (query.includes(dateKey) || query.includes(`${y}/${m}/${d}`)) return true;
  if (query.includes(`${y}年${monthNum}月${dayNum}日`) || query.includes(`${monthNum}月${dayNum}日`)) {
    return true;
  }
  if (query.includes(`${monthNum}月${dayNum}号`)) return true;
  return false;
}

/**
 * OV 检索消费侧纯内存防噪（< 1ms，0-LLM）：
 * 1) 过滤本地墓碑已软归档的远端 URI；
 * 2) 超 14 天日期事件自动降权（query 显式提及该日期时豁免）；
 * 3) 同日高重合事件折叠去重，为其他相关记忆腾出槽位。
 */
export function applyRemoteRecallNoiseDefense(
  hits: MemoryHit[],
  opts: RemoteRecallNoiseDefenseOptions,
): MemoryHit[] {
  const nowMs = opts.nowMs ?? Date.now();
  const factor = opts.oldEventScoreFactor ?? OV_OLD_EVENT_SCORE_FACTOR;
  const collapseThreshold = opts.sameDayCollapseThreshold ?? OV_SAME_DAY_COLLAPSE_JACCARD;

  const adjusted: Array<{ hit: MemoryHit; dateKey?: string }> = [];
  for (const hit of hits) {
    if (opts.isHiddenUri?.(hit.uri)) continue;
    const dateInfo = extractEventDateFromUri(hit.uri);
    let score = hit.score;
    if (
      dateInfo
      && nowMs - dateInfo.timestampMs > EVENT_OBSOLETE_AGE_MS
      && !isDateMentionedInQuery(opts.query, dateInfo.dateKey)
    ) {
      score = hit.score * factor;
    }
    adjusted.push({
      hit: score === hit.score ? hit : { ...hit, score },
      dateKey: dateInfo?.dateKey,
    });
  }

  adjusted.sort((a, b) => b.hit.score - a.hit.score);

  const keptByDate = new Map<string, Array<{ titleKey: string; tokens: string[] }>>();
  const result: MemoryHit[] = [];

  for (const item of adjusted) {
    if (!item.dateKey) {
      result.push(item.hit);
      continue;
    }
    const titleKey = item.hit.title.trim().toLowerCase();
    const tokens = tokenizeForFingerprint(`${item.hit.title} ${item.hit.abstract}`);
    const prevList = keptByDate.get(item.dateKey) ?? [];
    const duplicated = prevList.some(
      (prev) =>
        (titleKey.length > 0 && prev.titleKey === titleKey)
        || jaccardSimilarity(prev.tokens, tokens) >= collapseThreshold,
    );
    if (duplicated) continue;
    prevList.push({ titleKey, tokens });
    keptByDate.set(item.dateKey, prevList);
    result.push(item.hit);
  }

  return result;
}

/**
 * OV 远端墓碑内存缓存（LRU 上限 2,000 条），避免检索热路径逐条读盘。
 */
export class OpenVikingTombstoneCache {
  private readonly cache = new Map<string, boolean>();

  constructor(private readonly entryState: OpenVikingEntryState) {}

  private setBounded(uri: string, hidden: boolean): void {
    const key = normalizeVikingUri(uri);
    if (this.cache.has(key)) this.cache.delete(key);
    this.cache.set(key, hidden);
    if (this.cache.size > TOMBSTONE_CACHE_MAX_SIZE) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
  }

  async isHidden(uri: string): Promise<boolean> {
    const key = normalizeVikingUri(uri);
    const cached = this.cache.get(key);
    if (cached !== undefined) return cached;
    const state = await this.entryState.read(key).catch(() => undefined);
    const hidden = state?.hidden === true;
    this.setBounded(key, hidden);
    return hidden;
  }

  async markHidden(uri: string): Promise<void> {
    const key = normalizeVikingUri(uri);
    await this.entryState.write(key);
    this.setBounded(key, true);
  }

  async clearHidden(uri: string): Promise<void> {
    const key = normalizeVikingUri(uri);
    await this.entryState.clear(key);
    this.setBounded(key, false);
  }

  invalidate(uri?: string): void {
    if (!uri) {
      this.cache.clear();
      return;
    }
    this.cache.delete(normalizeVikingUri(uri));
  }
}

export interface MemoryObsoleteSweeperOptions {
  governanceStore: MemoryGovernanceStore;
  client: OpenVikingClient;
  tombstoneCache: OpenVikingTombstoneCache;
  pinnedTuner: MemoryPinnedAutoTuner;
  getEngineMode: () => AutoHygieneEngineMode;
  remoteReady: () => boolean;
  canAccessRemoteUri: (uri: string) => boolean;
  listRemoteRootUris: () => Promise<string[]>;
  resolveProjectRepoRoot?: (projectId: string) => Promise<string | undefined>;
  invalidateSearchCache: () => void;
  onLog?: (message: string) => void;
  now?: () => number;
  intervalMs?: number;
  startupDelayMs?: number;
}

export class MemoryObsoleteSweeper {
  private runningPromise?: Promise<AutoHygieneRunReport>;
  private startupTimer?: ReturnType<typeof setTimeout>;
  private intervalTimer?: ReturnType<typeof setInterval>;
  private abortController?: AbortController;
  private lastSummary: AutoHygieneStatusSummary = {
    lastDemotedPinnedCount: 0,
    lastCompactedPinnedCount: 0,
    lastArchivedObsoleteCount: 0,
  };

  constructor(private readonly opts: MemoryObsoleteSweeperOptions) {}

  private nowMs(): number {
    return this.opts.now ? this.opts.now() : Date.now();
  }

  getStatusSummary(): AutoHygieneStatusSummary {
    return { ...this.lastSummary };
  }

  startScheduler(): void {
    this.dispose();
    const delayMs = this.opts.startupDelayMs ?? AUTO_HYGIENE_STARTUP_DELAY_MS;
    const intervalMs = this.opts.intervalMs ?? AUTO_HYGIENE_INTERVAL_MS;
    this.abortController = new AbortController();
    this.startupTimer = setTimeout(() => {
      this.startupTimer = undefined;
      void this.runAutoHygiene({ trigger: "scheduled" }).catch(() => undefined);
      this.intervalTimer = setInterval(() => {
        void this.runAutoHygiene({ trigger: "scheduled" }).catch(() => undefined);
      }, intervalMs);
      this.intervalTimer.unref?.();
    }, delayMs);
    this.startupTimer.unref?.();
  }

  dispose(): void {
    if (this.startupTimer) {
      clearTimeout(this.startupTimer);
      this.startupTimer = undefined;
    }
    if (this.intervalTimer) {
      clearInterval(this.intervalTimer);
      this.intervalTimer = undefined;
    }
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = undefined;
    }
  }

  async runAutoHygiene(input: {
    trigger: AutoHygieneTrigger;
    skipPinnedTune?: boolean;
  }): Promise<AutoHygieneRunReport> {
    if (this.runningPromise) {
      return await this.runningPromise;
    }
    const task = this.executeRun(input);
    this.runningPromise = task;
    try {
      return await task;
    } finally {
      if (this.runningPromise === task) {
        this.runningPromise = undefined;
      }
    }
  }

  private async executeRun(input: {
    trigger: AutoHygieneTrigger;
    skipPinnedTune?: boolean;
  }): Promise<AutoHygieneRunReport> {
    const signal = this.abortController?.signal;
    const startedAt = new Date(this.nowMs()).toISOString();
    const engineMode = this.opts.getEngineMode();
    const pinned = input.skipPinnedTune
      ? {
          scannedPinned: 0,
          demotedColdCount: 0,
          demotedDuplicateCount: 0,
          demotedStaleCount: 0,
          addedApplicabilityCount: 0,
          compactedAbstractCount: 0,
          skippedRemoteUnavailable: 0,
          rejectedByGuardCount: 0,
          llmCalls: 0,
          llmTokensUsed: 0,
        }
      : await this.opts.pinnedTuner.tunePinnedEntries();

    const obsolete = engineMode === "openviking_native"
      ? await this.sweepRemoteObsoleteEvents(signal)
      : await this.sweepLocalObsoleteEntries();

    const finishedAt = new Date(this.nowMs()).toISOString();
    this.lastSummary = {
      lastRunAt: finishedAt,
      lastDemotedPinnedCount:
        pinned.demotedColdCount + pinned.demotedDuplicateCount + pinned.demotedStaleCount,
      lastCompactedPinnedCount: pinned.compactedAbstractCount,
      lastArchivedObsoleteCount: obsolete.archivedCount,
    };

    if (
      this.lastSummary.lastDemotedPinnedCount > 0
      || this.lastSummary.lastCompactedPinnedCount > 0
      || this.lastSummary.lastArchivedObsoleteCount > 0
    ) {
      this.opts.onLog?.(
        `[memory-auto-hygiene] (${engineMode}/${input.trigger}) 降级置顶 ${this.lastSummary.lastDemotedPinnedCount} 条，精简摘要 ${this.lastSummary.lastCompactedPinnedCount} 条，归档过时 ${this.lastSummary.lastArchivedObsoleteCount} 条`,
      );
    }

    return { trigger: input.trigger, engineMode, startedAt, finishedAt, pinned, obsolete };
  }

  private async sweepLocalObsoleteEntries(): Promise<ObsoleteSweepReport> {
    await this.opts.governanceStore.ensureLoaded();
    const nowMs = this.nowMs();
    const nowIso = new Date(nowMs).toISOString();
    const purgeAt = new Date(nowMs + TRASH_RETENTION_MS).toISOString();
    const entries = await this.opts.governanceStore.listEntries();

    const report: ObsoleteSweepReport = {
      engineMode: "local_managed",
      scannedCount: 0,
      archivedCount: 0,
      archivedByCategory: { event: 0, stale: 0, cold: 0 },
      skippedCount: 0,
    };

    const repoRootCache = new Map<string, string | undefined>();
    const resolveRepoRoot = async (projectId?: string): Promise<string | undefined> => {
      if (!projectId || !this.opts.resolveProjectRepoRoot) return undefined;
      if (repoRootCache.has(projectId)) return repoRootCache.get(projectId);
      const root = await this.opts.resolveProjectRepoRoot(projectId).catch(() => undefined);
      repoRootCache.set(projectId, root);
      return root;
    };

    for (const entry of entries) {
      if (report.archivedCount >= MAX_AUTO_ARCHIVE_PER_RUN) break;
      if (entry.status !== "active" && entry.status !== "stale") continue;
      if (entry.pinned) {
        report.skippedCount += 1;
        continue;
      }
      report.scannedCount += 1;

      const lastAccessMs = getEntryLastAccessMs(entry);
      const createdMs = parseIsoMs(entry.createdAt);
      const updatedMs = parseIsoMs(entry.updatedAt);

      let category: "event" | "stale" | undefined;
      let nextStatus: "forgotten" | "superseded" = "forgotten";
      let reason = "";

      // 类型 1：一次性历史事件
      const isEventLike =
        EVENT_URI_PATH_RE.test(entry.uri)
        || DIGEST_URI_RE.test(entry.uri)
        || entry.kind === "digest";
      if (
        entry.status === "active"
        && entry.tier !== "L3_CONSTITUTION"
        && isEventLike
        && nowMs - createdMs >= EVENT_OBSOLETE_AGE_MS
        && (lastAccessMs === 0 || nowMs - lastAccessMs >= EVENT_NO_ACCESS_MS)
      ) {
        category = "event";
        reason = "一次性历史事件已超过 14 天未再使用，已自动移入回收站";
      }

      // 类型 2：stale 失效记忆
      if (!category && entry.status === "stale") {
        let allDeleted = false;
        const concretePaths = entry.relatedPaths.filter((p) => p.trim() && !isShallowDirectoryPath(p));
        if (concretePaths.length > 0 && entry.projectId) {
          const repoRoot = await resolveRepoRoot(entry.projectId);
          if (repoRoot) {
            let missingCount = 0;
            for (const rel of concretePaths) {
              const abs = path.resolve(repoRoot, rel);
              if (!abs.startsWith(path.resolve(repoRoot) + path.sep)) continue;
              const exists = await fs.access(abs).then(() => true).catch(() => false);
              if (!exists) missingCount += 1;
            }
            if (missingCount === concretePaths.length) allDeleted = true;
          }
        }
        const staleSinceMs = parseIsoMs(entry.staleVerifiedAt) || updatedMs;
        const staleExpired =
          nowMs - staleSinceMs >= STALE_OBSOLETE_AGE_MS
          && (lastAccessMs === 0 || nowMs - lastAccessMs >= STALE_OBSOLETE_AGE_MS);
        if (allDeleted || staleExpired) {
          category = "stale";
          nextStatus = "superseded";
          reason = allDeleted
            ? "关联代码文件已删除，已自动移入回收站"
            : "已失效超过 14 天且未被使用，已自动移入回收站";
        }
      }

      if (!category) continue;

      const disk = await this.opts.governanceStore.readEntryBody(entry.uri);
      const body = disk?.body ?? entry.overview ?? entry.abstract;
      try {
        await this.opts.governanceStore.writeEntry(
          {
            ...entry,
            version: entry.version + 1,
            status: nextStatus,
            forgottenAt: nowIso,
            purgeAt,
            staleReason: reason,
            updatedAt: nowIso,
          },
          body,
          entry.version,
        );
        report.archivedCount += 1;
        report.archivedByCategory[category] += 1;
      } catch {
        report.skippedCount += 1;
      }
    }

    if (report.archivedCount > 0) {
      this.opts.invalidateSearchCache();
    }
    return report;
  }

  private async sweepRemoteObsoleteEvents(signal?: AbortSignal): Promise<ObsoleteSweepReport> {
    await this.opts.governanceStore.ensureLoaded();
    const nowMs = this.nowMs();
    const nowIso = new Date(nowMs).toISOString();
    const purgeAt = new Date(nowMs + TRASH_RETENTION_MS).toISOString();
    const wallDeadlineMs = Date.now() + OV_SCAN_TIMEOUT_MS;

    const report: ObsoleteSweepReport = {
      engineMode: "openviking_native",
      scannedCount: 0,
      archivedCount: 0,
      archivedByCategory: { event: 0, stale: 0, cold: 0 },
      skippedCount: 0,
    };

    if (!this.opts.remoteReady()) return report;

    const rawRoots = await this.opts.listRemoteRootUris().catch(() => [] as string[]);
    const queue: Array<{ uri: string; depth: number }> = rawRoots
      .map((u) => normalizeVikingUri(u).replace(/\/$/, ""))
      .filter((u) => u.length > 0 && u.length <= 1024 && !UNSAFE_OR_IGNORED_URI_RE.test(u))
      .slice(0, OV_SCAN_MAX_QUEUE)
      .map((uri) => ({ uri, depth: 0 }));
    const visited = new Set<string>(queue.map((q) => q.uri));

    while (
      queue.length > 0
      && report.scannedCount < OV_SCAN_MAX_FILES
      && report.archivedCount < MAX_AUTO_ARCHIVE_PER_RUN
      && Date.now() < wallDeadlineMs
    ) {
      if (signal?.aborted) break;
      const current = queue.shift()!;
      const dirUri = current.uri;

      const remainingMs = Math.max(400, wallDeadlineMs - Date.now());
      const items = await this.opts.client.listDirectory(dirUri, Math.min(2_500, remainingMs)).catch(() => []);
      for (const item of items) {
        if (signal?.aborted) break;
        if (report.scannedCount >= OV_SCAN_MAX_FILES || report.archivedCount >= MAX_AUTO_ARCHIVE_PER_RUN) {
          break;
        }
        const rawNext = item?.uri || (item?.name ? `${dirUri}/${item.name}` : "");
        if (
          typeof rawNext !== "string"
          || !rawNext.startsWith(`${dirUri}/`)
          || rawNext.length > 1024
          || UNSAFE_OR_IGNORED_URI_RE.test(rawNext)
        ) {
          continue;
        }
        let uri: string;
        try {
          uri = normalizeVikingUri(rawNext).replace(/\/$/, "");
        } catch {
          continue;
        }
        if (visited.has(uri) || UNSAFE_OR_IGNORED_URI_RE.test(uri)) continue;
        visited.add(uri);

        const isDir = Boolean(
          item.isDir || item.is_dir || item.type === "directory" || item.type === "dir",
        );
        if (isDir) {
          if (current.depth < OV_SCAN_MAX_DEPTH && queue.length < OV_SCAN_MAX_QUEUE && this.opts.canAccessRemoteUri(uri)) {
            queue.push({ uri, depth: current.depth + 1 });
          }
          continue;
        }
        report.scannedCount += 1;
        if (!this.opts.canAccessRemoteUri(uri)) continue;

        const isEventPath = EVENT_URI_PATH_RE.test(uri) || DIGEST_URI_RE.test(uri);
        if (!isEventPath) continue;
        if (await this.opts.tombstoneCache.isHidden(uri)) {
          report.skippedCount += 1;
          continue;
        }

        const localEntry = await this.opts.governanceStore.getEntryByUri(uri);
        if (localEntry?.pinned) {
          report.skippedCount += 1;
          continue;
        }
        if (localEntry) {
          const lastAccess = getEntryLastAccessMs(localEntry);
          if (lastAccess > 0 && nowMs - lastAccess < EVENT_NO_ACCESS_MS) {
            report.skippedCount += 1;
            continue;
          }
        }

        const rawModTime = item.updated_at ?? item.modTime;
        const dateInfo = extractEventDateFromUri(uri);
        const modMs = parseIsoMs(rawModTime);
        const ageRefMs = dateInfo?.timestampMs ?? modMs;
        if (!ageRefMs || nowMs - ageRefMs < EVENT_OBSOLETE_AGE_MS) {
          continue;
        }

        const rawContent = await this.opts.client.readContent(uri).catch(() => "");
        const parsedRemote = rawContent.trim() ? parseMemoryFrontmatter(rawContent) : undefined;
        const title =
          localEntry?.title
          || parsedRemote?.title
          || item.name?.replace(/\.md$/i, "")
          || path.basename(uri, ".md");
        const body = parsedRemote?.body?.trim() || localEntry?.overview || localEntry?.abstract || title;
        const kind: MemoryProposalKind = localEntry?.kind ?? inferKindFromUri(uri);
        const mirrorRecord: MemoryEntryIndexRecord = localEntry
          ? {
              ...localEntry,
              version: localEntry.version + 1,
              status: "forgotten",
              forgottenAt: nowIso,
              purgeAt,
              staleReason: "远端一次性历史事件已超过 14 天未再使用，已自动移入回收站",
              syncPending: false,
              updatedAt: nowIso,
            }
          : {
              id: `mem_${sha256Hex(uri).slice(0, 12)}`,
              uri,
              version: 1,
              title,
              scope: inferScopeFromUri(uri),
              kind,
              tier: "L1_CACHE",
              status: "forgotten",
              pinned: false,
              abstract: "",
              relatedPaths: [],
              hitCount: 0,
              readCount: 0,
              createdAt: rawModTime || nowIso,
              updatedAt: nowIso,
              forgottenAt: nowIso,
              purgeAt,
              staleReason: "远端一次性历史事件已超过 14 天未再使用，已自动移入回收站",
              syncPending: false,
            };

        try {
          await this.opts.governanceStore.writeEntry(mirrorRecord, body);
          await this.opts.client.setTags({
            uri,
            tags: ["status=forgotten"],
            mode: "append",
          }).catch(() => undefined);
          await this.opts.tombstoneCache.markHidden(uri);
          report.archivedCount += 1;
          report.archivedByCategory.event += 1;
        } catch {
          report.skippedCount += 1;
        }
      }
    }

    if (report.archivedCount > 0) {
      this.opts.invalidateSearchCache();
    }
    return report;
  }
}
