import { commitConflict } from "./memory-conflict-queue.js";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import type { BotGroupStore } from "../botgroup/botgroup-store.js";
import type { TaskBotStore } from "../taskbot-store.js";
import {
  parseMemoryFrontmatter,
  buildMemoryTags,
  normalizeVikingUri,
  resolveCanonicalProjectId,
  sanitizeSlug,
  type MemoryProposalKind,
  type MemoryScope,
  type MemoryScopeContext,
} from "./memory-bridge-types.js";
import {
  buildUriForExplicitScope,
  redactWithSecretCount,
  type MemoryBridgeService,
} from "./memory-bridge-service.js";
import {
  jaccardSimilarity,
  sha256Hex,
  tokenizeForFingerprint,
} from "./memory-fingerprint.js";
import type {
  DreamConfig,
  DreamOverviewResponse,
  DreamRollbackResponse,
  DreamRunRecord,
  DreamRunsListResponse,
} from "./memory-dream-types.js";
import {
  toEntrySummary,
  toFrontmatterMeta,
  TRASH_RETENTION_MS,
} from "./memory-governance-store.js";
import {
  MemoryGovernanceError,
  type ConstitutionProposal,
  type ConstitutionTargetType,
  type LegacyMigrationPreview,
  type LegacyMigrationResult,
  type MemoryBatchPinnedActionItem,
  type MemoryBatchPinnedActionKind,
  type MemoryBatchPinnedActionResponse,
  type MemoryConflict,
  type MemoryEntryCategoryFilter,
  type MemoryEntryContentResponse,
  type MemoryEntryIndexRecord,
  type MemoryEntryListResponse,
  type MemoryEntryStatusFilter,
  type MemoryEntrySummary,
  type MemoryGovernanceSearchMode,
  type MemoryGovernanceSortMode,
  type MemoryGovernanceStatusResponse,
  type MemoryHygieneCheckupResponse,
  type MemoryHygienePinnedItem,
  type MemoryHygieneStaleItem,
  type MemoryRepoMapOverview,
  type MemoryRuleApplicability,
  type StaleEntryItem,
} from "./memory-governance-types.js";
import {
  COMPACT_ABSTRACT_MAX_CHARS,
  COMPACT_ABSTRACT_TRIGGER_CHARS,
  COMPACT_BODY_TRIGGER_CHARS,
  EVENT_NO_ACCESS_MS,
  PINNED_COLD_NO_ACCESS_MS,
  PINNED_COLD_NO_EDIT_MS,
  PINNED_DUPLICATE_SIMILARITY_THRESHOLD,
  PINNED_SCOPE_SOFT_LIMIT,
  STALE_OBSOLETE_AGE_MS,
} from "./memory-auto-hygiene-types.js";
import { summarizePreservingConstraints } from "./memory-context-assembler.js";
import { buildScopeBucketKey } from "./memory-fingerprint.js";
import {
  computePinnedDuplicateSimilarity,
  getEntryLastAccessMs,
  getPinnedLivenessAccessMs,
  inferApplicabilityFromPaths,
  samePolarity,
  validateConstraintPreservation,
} from "./memory-pinned-auto-tuner.js";
import { findRcodexCanonicalApplicability } from "./memory-rule-applicability.js";
import { OpenVikingEntryCatalog } from "./openviking-entry-catalog.js";
import { classifyOpenVikingError } from "./openviking-client.js";

const execFileAsync = promisify(execFile);
const MAX_CONTENT_BYTES = 32 * 1024;
const PROBE_DEBOUNCE_MS = 5_000;
const LEGACY_MIGRATION_BATCH_LIMIT = 200;

interface CursorPayload {
  sort: string;
  k: number | string;
  id: string;
}

function encodeCursor(payload: CursorPayload): string {
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

function decodeCursor(raw?: string | null): CursorPayload | undefined {
  if (!raw || !raw.trim()) return undefined;
  try {
    const parsed = JSON.parse(Buffer.from(raw.trim(), "base64url").toString("utf8")) as CursorPayload;
    if (parsed && typeof parsed.sort === "string" && typeof parsed.id === "string") {
      return parsed;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

function truncateUtf8Bytes(text: string, maxBytes: number): { content: string; truncated: boolean } {
  const buf = Buffer.from(text, "utf8");
  if (buf.length <= maxBytes) return { content: text, truncated: false };
  let end = maxBytes;
  let slice = buf.subarray(0, end).toString("utf8");
  while (slice.endsWith("\uFFFD") && end > 0) {
    end -= 1;
    slice = buf.subarray(0, end).toString("utf8");
  }
  return { content: slice, truncated: true };
}

function validateScopeRequiredKeys(
  scope: MemoryScope,
  ctx: { projectId?: string; groupId?: string; botId?: string },
): void {
  if (scope === "project" && !ctx.projectId) {
    throw new MemoryGovernanceError("项目共享域条目必须提供 projectId", "memory_invalid_params", 400);
  }
  if (scope === "group" && !ctx.groupId) {
    throw new MemoryGovernanceError("协作群域条目必须提供 groupId", "memory_invalid_params", 400);
  }
  if (scope === "bot_project" && (!ctx.botId || !ctx.projectId)) {
    throw new MemoryGovernanceError("智能体项目隔离域条目必须提供 botId 与 projectId", "memory_invalid_params", 400);
  }
  if (scope === "bot_global" && !ctx.botId) {
    throw new MemoryGovernanceError("智能体通用域条目必须提供 botId", "memory_invalid_params", 400);
  }
}

function matchesCategory(entry: MemoryEntryIndexRecord, category: MemoryEntryCategoryFilter): boolean {
  if (category === "all") return true;
  if (category === "decisions_pitfalls") return entry.kind === "decision" || entry.kind === "pitfall";
  if (category === "digests") return entry.kind === "digest";
  if (category === "conventions") return entry.kind === "convention";
  if (category === "experiences") return entry.kind === "experience";
  if (category === "rules") return entry.kind === "rule";
  if (category === "preferences") return entry.kind === "preference";
  return true;
}

function matchesStatus(entry: MemoryEntryIndexRecord, status: MemoryEntryStatusFilter): boolean {
  if (status === "active") return entry.status === "active";
  if (status === "pinned") return entry.pinned && entry.status !== "forgotten" && entry.status !== "superseded";
  if (status === "stale") return entry.status === "stale";
  if (status === "superseded") return entry.status === "superseded";
  if (status === "forgotten") return entry.status === "forgotten";
  if (status === "trash") return entry.status === "forgotten" || entry.status === "superseded";
  return true;
}

async function readGitHeadShort(repoRoot?: string): Promise<string | undefined> {
  if (!repoRoot) return undefined;
  try {
    const { stdout } = await execFileAsync("git", ["-C", repoRoot, "rev-parse", "HEAD"], {
      timeout: 2_500,
    });
    const sha = stdout.trim();
    return sha ? sha.slice(0, 8) : undefined;
  } catch {
    return undefined;
  }
}

export interface MemoryGovernanceServiceOptions {
  bridge: MemoryBridgeService;
  taskBotStore?: Pick<TaskBotStore, "listBots" | "botDir" | "readCoreFiles">;
  botGroupStore?: Pick<BotGroupStore, "listGroups">;
  now?: () => number;
}

/**
 * 记忆共治中心服务层（支撑 `/memory/v2/*` 全量能力）：
 * - 四域游标分页、L0/L1/L2 懒加载、改域原子迁移、回收站 30 天保留与防复燃闭环；
 * - L3 审批队列、Stale 批处理、Conflict 三选一裁决、Repo Map 冷却同步及旧库幂等迁移。
 */
export class MemoryGovernanceService {
  private readonly bridge: MemoryBridgeService;
  private readonly taskBotStore?: MemoryGovernanceServiceOptions["taskBotStore"];
  private readonly botGroupStore?: MemoryGovernanceServiceOptions["botGroupStore"];
  private readonly now: () => number;
  private readonly remote: OpenVikingEntryCatalog;
  private lastProbeAtMs = 0;

  constructor(options: MemoryGovernanceServiceOptions) {
    this.bridge = options.bridge;
    this.remote = new OpenVikingEntryCatalog(options.bridge);
    this.taskBotStore = options.taskBotStore;
    this.botGroupStore = options.botGroupStore;
    this.now = options.now ?? (() => Date.now());
  }

  private async collectRepoMapProjects(): Promise<
    Map<string, { canonicalRepoRoot: string; lastSyncedCommit?: string }>
  > {
    const result = new Map<string, { canonicalRepoRoot: string; lastSyncedCommit?: string }>();
    const repoMapRoot = this.bridge.fallback.repoMapRootDir;
    const dirs = await fs.readdir(repoMapRoot, { withFileTypes: true }).catch(() => []);
    for (const d of dirs) {
      if (!d.isDirectory()) continue;
      const statePath = path.join(repoMapRoot, d.name, "_state.json");
      try {
        const raw = await fs.readFile(statePath, "utf8");
        const parsed = JSON.parse(raw) as {
          projectId?: string;
          canonicalRepoRoot?: string;
          lastSyncedCommit?: string;
        };
        if (parsed.projectId || d.name) {
          result.set(parsed.projectId || d.name, {
            canonicalRepoRoot: parsed.canonicalRepoRoot || "",
            ...(parsed.lastSyncedCommit ? { lastSyncedCommit: parsed.lastSyncedCommit } : {}),
          });
        }
      } catch {
        // 忽略无 _state.json 的目录
      }
    }
    return result;
  }

  async getStatus(): Promise<MemoryGovernanceStatusResponse> {
    await this.bridge.governanceStore.ensureLoaded();
    const [entries, proposals, conflicts, componentSnap, repoProjects, groups, bots, legacyPreview] =
      await Promise.all([
        this.bridge.governanceStore.listEntries(),
        this.bridge.governanceStore.listProposals(),
        this.bridge.governanceStore.listConflicts(),
        this.bridge.getOpenVikingSnapshot({ probe: false }),
        this.collectRepoMapProjects(),
        this.botGroupStore?.listGroups().catch(() => []) ?? Promise.resolve([]),
        this.taskBotStore?.listBots().catch(() => []) ?? Promise.resolve([]),
        this.previewLegacyMigration().catch(() => ({
          sqliteEntryCount: 0,
          botMemoryFilesCount: 0,
          alreadyMigratedCount: 0,
          pendingCount: 0,
        })),
      ]);

    const counts = {
      active: 0,
      pinned: 0,
      pendingApprovals: proposals.filter((p) => p.status === "pending_approval").length,
      stale: 0,
      conflicts: conflicts.filter((c) => c.status === "open").length,
      trash: 0,
      totalHits: 0,
      totalInjections: 0,
      totalReads: 0,
      adoptionRate: null as number | null,
    };

    const projectStats = new Map<string, { activeCount: number; staleCount: number }>();
    const groupStats = new Map<string, { activeCount: number }>();
    const botStats = new Map<string, { projectCount: number; globalCount: number }>();

    for (const entry of entries) {
      if (entry.status === "active") counts.active += 1;
      if (entry.pinned && entry.status !== "forgotten" && entry.status !== "superseded") counts.pinned += 1;
      if (entry.status === "stale") counts.stale += 1;
      if (entry.status === "forgotten" || entry.status === "superseded") counts.trash += 1;

      if (entry.status !== "forgotten" && entry.status !== "superseded") {
        counts.totalHits += entry.hitCount ?? 0;
        counts.totalInjections += entry.injectedCount ?? 0;
        counts.totalReads += entry.readCount ?? 0;
        if (entry.projectId && entry.scope === "project") {
          const cur = projectStats.get(entry.projectId) ?? { activeCount: 0, staleCount: 0 };
          if (entry.status === "active") cur.activeCount += 1;
          if (entry.status === "stale") cur.staleCount += 1;
          projectStats.set(entry.projectId, cur);
        }
        if (entry.groupId && entry.scope === "group") {
          const cur = groupStats.get(entry.groupId) ?? { activeCount: 0 };
          cur.activeCount += 1;
          groupStats.set(entry.groupId, cur);
        }
        if (entry.botId && (entry.scope === "bot_project" || entry.scope === "bot_global")) {
          const cur = botStats.get(entry.botId) ?? { projectCount: 0, globalCount: 0 };
          if (entry.scope === "bot_project") cur.projectCount += 1;
          else cur.globalCount += 1;
          botStats.set(entry.botId, cur);
        }
      }
    }

    counts.adoptionRate = counts.totalHits > 0
      ? Math.min(100, Math.round((counts.totalReads / counts.totalHits) * 100))
      : null;

    const projectIds = new Set<string>([...repoProjects.keys(), ...projectStats.keys()]);
    const projects = [...projectIds].map((projectId) => {
      const repo = repoProjects.get(projectId);
      const stats = projectStats.get(projectId) ?? { activeCount: 0, staleCount: 0 };
      const root = repo?.canonicalRepoRoot || "";
      return {
        projectId,
        name: root ? path.basename(root) : projectId,
        canonicalRepoRoot: root,
        activeCount: stats.activeCount,
        staleCount: stats.staleCount,
      };
    });

    const groupNameById = new Map(groups.map((g) => [g.id, g.name]));
    const groupIds = new Set<string>([...groups.map((g) => g.id), ...groupStats.keys()]);
    const facetGroups = [...groupIds].map((groupId) => ({
      groupId,
      name: groupNameById.get(groupId) || groupId,
      activeCount: groupStats.get(groupId)?.activeCount ?? 0,
    }));

    const botNameById = new Map(bots.map((b) => [b.id, b.name]));
    const botIds = new Set<string>([...bots.map((b) => b.id), ...botStats.keys()]);
    const facetBots = [...botIds].map((botId) => {
      const stats = botStats.get(botId) ?? { projectCount: 0, globalCount: 0 };
      return {
        botId,
        name: botNameById.get(botId) || botId,
        projectCount: stats.projectCount,
        globalCount: stats.globalCount,
      };
    });

    const cooldownRemainingMs = componentSnap.runtime.circuitOpenUntil
      ? Math.max(0, Date.parse(componentSnap.runtime.circuitOpenUntil) - this.now())
      : 0;

    return {
      engineMode: this.bridge.getActiveEngineMode(),
      ...this.bridge.nativeBufferStatus,
      ovSessionSync: { ...this.bridge.ovSessionSync, ...this.bridge.nativeBufferStatus },
      mode: componentSnap.config.enabled
        ? (componentSnap.runtime.status === "healthy" ? "openviking" : "fallback")
        : "disabled",
      health: componentSnap.runtime.status,
      ...(componentSnap.runtime.status === "degraded" && componentSnap.runtime.lastError
        ? { degradedReason: classifyOpenVikingError(new Error(componentSnap.runtime.lastError)).message }
        : {}),
      ...(componentSnap.runtime.version ? { engineVersion: componentSnap.runtime.version } : {}),
      circuitState: componentSnap.runtime.circuitState,
      circuitCooldownRemainingMs: cooldownRemainingMs,
      studioUrl: componentSnap.runtime.studioUrl,
      counts,
      facets: {
        projects,
        groups: facetGroups,
        bots: facetBots,
      },
      legacyMigrationAvailable: legacyPreview.pendingCount > 0,
      usageStats: this.bridge.getUsageStats(),
      autoHygiene: this.bridge.autoHygiene.getStatusSummary(),
    };
  }

  async probeHealth(): Promise<MemoryGovernanceStatusResponse> {
    const nowMs = this.now();
    // 降级时让重测立即探活，并发请求由连接层合并。
    if (this.bridge.client.isDegraded() || nowMs - this.lastProbeAtMs >= PROBE_DEBOUNCE_MS) {
      this.lastProbeAtMs = nowMs;
      await this.bridge.getOpenVikingSnapshot({ probe: true });
    }
    return await this.getStatus();
  }

  async listEntries(input: {
    scope?: MemoryScope | "all";
    projectId?: string;
    groupId?: string;
    botId?: string;
    botSubScope?: "project" | "global";
    category?: MemoryEntryCategoryFilter;
    status?: MemoryEntryStatusFilter;
    query?: string;
    searchMode?: MemoryGovernanceSearchMode;
    sort?: MemoryGovernanceSortMode;
    cursor?: string;
    limit?: number;
  }): Promise<MemoryEntryListResponse> {
    await this.bridge.governanceStore.ensureLoaded();
    const rawQuery = (input.query ?? "").trim();
    if (rawQuery.length > 500) {
      throw new MemoryGovernanceError("搜索词长度不能超过 500 字符", "memory_invalid_params", 400);
    }

    const limit = Math.max(1, Math.min(50, Math.trunc(input.limit ?? 20)));
    const scope = input.scope ?? "all";
    const category = input.category ?? "all";
    const status = input.status ?? "active";
    const requestedSearchMode = input.searchMode ?? "auto";

    let effectiveSearchMode: "semantic" | "keyword" = "keyword";
    let degradedReason: string | undefined;
    const semanticScores = new Map<string, number>();

    let all: MemoryEntryIndexRecord[];
    const native = this.bridge.getActiveEngineMode() === "openviking_native";
    if (native && status !== "pinned") {
      if (rawQuery) effectiveSearchMode = "semantic";
      try {
        if (!this.bridge.remoteReady()) throw new Error("offline");
        all = await this.remote.list(input, rawQuery, semanticScores);
      } catch {
        return { items: [], totalEstimate: 0, nextCursor: null, effectiveSearchMode,
          degradedReason: "OpenViking 暂不可用，请检查连接后重试" };
      }
    } else {
      all = await this.bridge.governanceStore.listEntries();
      if (!native && rawQuery && requestedSearchMode === "semantic") {
        degradedReason = "OpenViking 未连接，已切换本地关键词检索";
      }
    }

    const sortMode: MemoryGovernanceSortMode = input.sort
      ?? (rawQuery && effectiveSearchMode === "semantic" ? "relevance" : "updated_desc");

    const queryTokens = rawQuery ? tokenizeForFingerprint(rawQuery) : [];
    const queryLower = rawQuery.toLowerCase();

    const scored: Array<{ entry: MemoryEntryIndexRecord; score: number }> = [];
    for (const entry of all) {
      if (scope !== "all" && entry.scope !== scope) continue;
      if (input.projectId && entry.projectId !== input.projectId) continue;
      if (input.groupId && entry.groupId !== input.groupId) continue;
      if (input.botId && entry.botId !== input.botId) continue;
      if (input.botSubScope === "project" && entry.scope !== "bot_project") continue;
      if (input.botSubScope === "global" && entry.scope !== "bot_global") continue;
      if (!matchesCategory(entry, category)) continue;
      if (!matchesStatus(entry, status)) continue;

      if (!rawQuery) {
        scored.push({ entry, score: 1 });
        continue;
      }

      const semScore = semanticScores.get(entry.uri);
      const text = `${entry.title}\n${entry.abstract}\n${entry.relatedPaths.join(" ")}`;
      const entryTokens = tokenizeForFingerprint(text);
      const tokenOverlap = queryTokens.length > 0 ? jaccardSimilarity(queryTokens, entryTokens) : 0;
      const substrHit = text.toLowerCase().includes(queryLower) ? 0.6 : 0;
      const kwScore = Math.max(tokenOverlap, substrHit);

      if (effectiveSearchMode === "semantic") {
        if (semScore === undefined && kwScore <= 0) continue;
        const combined = Math.max(semScore ?? 0, kwScore * 0.8);
        scored.push({ entry, score: entry.status === "stale" ? combined * 0.65 : combined });
      } else {
        if (kwScore <= 0) continue;
        scored.push({ entry, score: entry.status === "stale" ? kwScore * 0.65 : kwScore });
      }
    }

    scored.sort((a, b) => {
      if (sortMode === "relevance") {
        if (b.score !== a.score) return b.score - a.score;
        return b.entry.updatedAt.localeCompare(a.entry.updatedAt) || a.entry.id.localeCompare(b.entry.id);
      }
      if (sortMode === "hits_desc") {
        if (b.entry.hitCount !== a.entry.hitCount) return b.entry.hitCount - a.entry.hitCount;
        return b.entry.updatedAt.localeCompare(a.entry.updatedAt) || a.entry.id.localeCompare(b.entry.id);
      }
      if (sortMode === "reads_desc") {
        const readDiff = (b.entry.readCount ?? 0) - (a.entry.readCount ?? 0);
        if (readDiff !== 0) return readDiff;
        if (b.entry.hitCount !== a.entry.hitCount) return b.entry.hitCount - a.entry.hitCount;
        return b.entry.updatedAt.localeCompare(a.entry.updatedAt) || a.entry.id.localeCompare(b.entry.id);
      }
      return b.entry.updatedAt.localeCompare(a.entry.updatedAt) || a.entry.id.localeCompare(b.entry.id);
    });

    const cursor = decodeCursor(input.cursor);
    let startIndex = 0;
    if (cursor && cursor.sort === sortMode) {
      const idx = scored.findIndex((item) => item.entry.id === cursor.id);
      if (idx >= 0) {
        startIndex = idx + 1;
      }
    }

    const slice = scored.slice(startIndex, startIndex + limit);
    const hasMore = startIndex + limit < scored.length;
    const last = slice[slice.length - 1];
    const nextCursor = hasMore && last
      ? encodeCursor({
          sort: sortMode,
          k: sortMode === "relevance"
            ? last.score
            : sortMode === "hits_desc"
              ? last.entry.hitCount
              : sortMode === "reads_desc"
                ? (last.entry.readCount ?? 0)
                : last.entry.updatedAt,
          id: last.entry.id,
        })
      : null;

    return {
      items: slice.map((s) => toEntrySummary(s.entry)),
      nextCursor,
      totalEstimate: scored.length,
      effectiveSearchMode,
      ...(degradedReason ? { degradedReason } : {}),
    };
  }

  async getEntryContent(
    id: string,
    level: "abstract" | "overview" | "full" = "overview",
  ): Promise<MemoryEntryContentResponse> {
    const remote = id.startsWith("ov:");
    const entry = remote ? this.remote.resolve(id) : await this.bridge.governanceStore.getEntryById(id);
    if (!entry) {
      throw new MemoryGovernanceError("记忆条目不存在", "memory_not_found", 404);
    }

    let rawContent = "";
    let source: "openviking" | "local_cache" = "local_cache";

    if (remote) {
      rawContent = await this.remote.read(id, level);
      if (level === "full") {
        const parsed = parseMemoryFrontmatter(rawContent);
        if (parsed.meta.id && parsed.meta.scope) rawContent = parsed.body;
      }
      source = "openviking";
    } else if (level === "abstract") {
      rawContent = entry.abstract;
    } else if (level === "overview") {
      if (this.bridge.canAccessRemoteUri(entry.uri)) {
        const ov = await this.bridge.client.readOverview(entry.uri).catch(() => "");
        if (ov) {
          rawContent = ov;
          source = "openviking";
        }
      }
      if (!rawContent) {
        rawContent = entry.overview ?? (await this.bridge.governanceStore.readEntryBody(entry.uri))?.body ?? entry.abstract;
      }
    } else {
      if (this.bridge.canAccessRemoteUri(entry.uri)) {
        const full = await this.bridge.client.readContent(entry.uri).catch(() => "");
        if (full) {
          rawContent = full;
          source = "openviking";
        }
      }
      if (!rawContent) {
        rawContent = (await this.bridge.governanceStore.readEntryBody(entry.uri))?.body ?? entry.overview ?? entry.abstract;
      }
    }

    const { content, truncated } = truncateUtf8Bytes(rawContent, MAX_CONTENT_BYTES);
    const estimatedTokens = Math.ceil(Buffer.byteLength(content, "utf8") / 3);
    return {
      id: entry.id,
      uri: entry.uri,
      version: entry.version,
      level,
      content,
      estimatedTokens,
      truncated,
      source,
    };
  }

  async createEntry(input: {
    title: string;
    content: string;
    scope: MemoryScope;
    kind?: MemoryProposalKind;
    projectId?: string;
    groupId?: string;
    botId?: string;
    pinned?: boolean;
    relatedPaths?: string[];
    sourceRef?: string;
    sourceCommit?: string;
    forceCreate?: boolean;
  }): Promise<{ entry?: MemoryEntrySummary; redactedSecretCount: number; conflictId?: string }> {
    validateScopeRequiredKeys(input.scope, input);
    const titleRedacted = redactWithSecretCount(input.title);
    const contentRedacted = redactWithSecretCount(input.content);
    const safeTitle = titleRedacted.text.trim().slice(0, 120);
    const safeContent = contentRedacted.text.trim().slice(0, 8_000);
    const redactedSecretCount = titleRedacted.redactedSecretCount + contentRedacted.redactedSecretCount;

    if (!safeTitle || contentRedacted.meaningfulChars < 4) {
      throw new MemoryGovernanceError("检测到敏感凭据或正文过短，已拦截未入库。", "memory_secret_blocked", 422);
    }

    const kind: MemoryProposalKind = input.kind
      ?? (input.scope === "project"
        ? "decision"
        : input.scope === "group"
          ? "convention"
          : input.scope === "bot_global"
            ? "rule"
            : input.scope === "user"
              ? "preference"
              : "experience");

    const revision = this.bridge.getAuthRevision();
    const remoteOnly = this.bridge.getActiveEngineMode() === "openviking_native" && !input.pinned;
    const res = await this.bridge.proposeInternal(
      {
        ...(input.projectId ? { projectId: input.projectId } : {}),
        ...(input.groupId ? { groupId: input.groupId } : {}),
        ...(input.botId ? { botId: input.botId } : {}),
      },
      {
        kind,
        title: safeTitle,
        content: safeContent,
        ...(input.relatedPaths ? { relatedPaths: input.relatedPaths.slice(0, 12) } : {}),
        ...(input.sourceRef ? { sourceRef: input.sourceRef } : {}),
        ...(input.sourceCommit ? { sourceCommit: input.sourceCommit } : {}),
      },
      {
        explicitScope: input.scope,
        skipFingerprint: true,
        forceCreate: input.forceCreate === true,
        pinned: input.pinned === true,
      },
    );

    if (res.outcome === "conflict_detected" && res.conflictId) {
      return { redactedSecretCount, conflictId: res.conflictId };
    }
    return {
      ...(res.entry ? { entry: toEntrySummary(remoteOnly ? this.remote.created(res.entry, revision) : res.entry) } : {}),
      redactedSecretCount,
    };
  }

  async patchEntry(
    id: string,
    input: {
      version: number;
      title?: string;
      content?: string;
      relatedPaths?: string[];
      refreshBaseline?: boolean;
      targetScope?: MemoryScope;
      targetProjectId?: string;
      targetGroupId?: string;
      targetBotId?: string;
      confirmPinned?: boolean;
      applicability?: MemoryRuleApplicability | null;
    },
  ): Promise<{ entry: MemoryEntrySummary; migratedFromUri?: string; redactedSecretCount: number }> {
    if (id.startsWith("ov:")) {
      return this.remote.mutate(id, async (entry, local) => {
        const revision = this.bridge.getAuthRevision();
        const raw = await this.remote.read(id, "full");
        if (!raw?.trim()) throw new MemoryGovernanceError("远端正文不可读", "openviking_unavailable", 503);
        const { meta, title, body } = parseMemoryFrontmatter(raw);
        // 忽略远端头部中的权限、路径归属与标识，避免把目录占位标题覆盖回正文。
        const managed = !!meta.id && !!meta.scope;
        const existing = managed ? {
          ...entry, title: title || entry.title, relatedPaths: meta.relatedPaths ?? entry.relatedPaths,
          applicability: meta.applicability ?? entry.applicability,
        } : entry;
        return this.applyPatch(existing, input, { revision, local, body: managed ? body : raw });
      });
    }
    const existing = await this.bridge.governanceStore.getEntryById(id);
    if (!existing) {
      throw new MemoryGovernanceError("记忆条目不存在", "memory_not_found", 404);
    }
    if (this.bridge.getActiveEngineMode() === "openviking_native" && !existing.pinned && !this.bridge.remoteReady()) {
      throw new MemoryGovernanceError("OpenViking 暂不可用", "openviking_unavailable", 503);
    }
    return this.applyPatch(existing, input);
  }

  private async applyPatch(
    existing: MemoryEntryIndexRecord,
    input: Parameters<MemoryGovernanceService["patchEntry"]>[1],
    remote?: { revision: string; local?: MemoryEntryIndexRecord; body: string },
  ) {
    if (existing.version !== input.version) {
      throw new MemoryGovernanceError(
        "记忆条目已被更新，请刷新后重试。",
        "memory_version_conflict",
        409,
        { latestEntry: toEntrySummary(existing) },
      );
    }
    if (existing.pinned && !input.confirmPinned) {
      throw new MemoryGovernanceError("修改置顶铁律需要二次确认。", "memory_pinned_confirm_required", 409);
    }

    const disk = remote ? undefined : await this.bridge.governanceStore.readEntryBody(existing.uri);
    const oldBody = remote?.body ?? disk?.body ?? existing.overview ?? existing.abstract;

    let redactedSecretCount = 0;
    let nextTitle = existing.title;
    if (input.title !== undefined) {
      const tr = redactWithSecretCount(input.title);
      redactedSecretCount += tr.redactedSecretCount;
      nextTitle = tr.text.trim().slice(0, 120);
      if (!nextTitle) {
        throw new MemoryGovernanceError("标题脱敏后为空", "memory_secret_blocked", 422);
      }
    }

    let nextBody = oldBody;
    if (input.content !== undefined) {
      const cr = redactWithSecretCount(input.content);
      redactedSecretCount += cr.redactedSecretCount;
      if (cr.meaningfulChars < 4) {
        throw new MemoryGovernanceError("正文脱敏后为空或有效字符不足", "memory_secret_blocked", 422);
      }
      if (remote && (cr.text.trim().length > 8000 || Buffer.byteLength(oldBody) > MAX_CONTENT_BYTES)) {
        throw new MemoryGovernanceError("正文过长，无法安全覆盖远端原件", "memory_content_too_large", 422);
      }
      nextBody = cr.text.trim().slice(0, 8_000);
    }

    const nextScope = input.targetScope ?? existing.scope;
    const field = (target: string | undefined, current: string | undefined, relevant: boolean) =>
      remote && !relevant ? undefined : (target ?? current) || undefined;
    const nextProjectId = field(input.targetProjectId, existing.projectId, nextScope === "project" || nextScope === "bot_project");
    const nextGroupId = field(input.targetGroupId, existing.groupId, nextScope === "group");
    const nextBotId = field(input.targetBotId, existing.botId, nextScope === "bot_project" || nextScope === "bot_global");

    const scopeChanged =
      nextScope !== existing.scope
      || nextProjectId !== existing.projectId
      || nextGroupId !== existing.groupId
      || nextBotId !== existing.botId;

    validateScopeRequiredKeys(nextScope, {
      projectId: nextProjectId,
      groupId: nextGroupId,
      botId: nextBotId,
    });

    let nextUri = existing.uri;
    let nextTier = existing.tier;
    if (scopeChanged) {
      const slug = `${sanitizeSlug(nextTitle, "note").slice(0, 36)}-${remote ? randomUUID().slice(0, 18) : existing.id.slice(-6)}`;
      const built = buildUriForExplicitScope(
        nextScope,
        { projectId: nextProjectId, groupId: nextGroupId, botId: nextBotId },
        existing.kind,
        slug,
        this.bridge.userWriteNamespace,
      );
      nextUri = built.uri;
      if (existing.tier !== "L3_CONSTITUTION") nextTier = built.tier;
    }

    let nextStatus = existing.status;
    let nextSourceCommit = existing.sourceCommit;
    let nextStaleReason = existing.staleReason;
    let nextStaleChangedFiles = existing.staleChangedFiles;
    const shouldRefreshBaseline = existing.status === "stale" && input.refreshBaseline !== false;
    if (shouldRefreshBaseline) {
      nextStatus = "active";
      nextStaleReason = undefined;
      nextStaleChangedFiles = undefined;
      if (nextProjectId) {
        const repoMap = await this.collectRepoMapProjects();
        const head = await readGitHeadShort(repoMap.get(nextProjectId)?.canonicalRepoRoot);
        if (head) nextSourceCommit = head;
      }
    }

    const nowIso = new Date().toISOString();
    const nextRecord: MemoryEntryIndexRecord = {
      ...existing,
      uri: nextUri,
      version: existing.version + 1,
      title: nextTitle,
      scope: nextScope,
      tier: nextTier,
      status: nextStatus,
      relatedPaths: input.relatedPaths !== undefined ? input.relatedPaths.slice(0, 12) : existing.relatedPaths,
      ...(nextProjectId ? { projectId: nextProjectId } : {}),
      ...(nextGroupId ? { groupId: nextGroupId } : {}),
      ...(nextBotId ? { botId: nextBotId } : {}),
      ...(nextSourceCommit ? { sourceCommit: nextSourceCommit } : {}),
      ...(nextStaleReason ? { staleReason: nextStaleReason } : {}),
      ...(nextStaleChangedFiles ? { staleChangedFiles: nextStaleChangedFiles } : {}),
      updatedAt: nowIso,
    };
    if (!nextProjectId) delete nextRecord.projectId;
    if (!nextGroupId) delete nextRecord.groupId;
    if (!nextBotId) delete nextRecord.botId;
    if (!nextStaleReason) delete nextRecord.staleReason;
    if (!nextStaleChangedFiles) delete nextRecord.staleChangedFiles;
    if (input.applicability === null) {
      delete nextRecord.applicability;
    } else if (input.applicability !== undefined) {
      nextRecord.applicability = input.applicability;
    }

    if (remote) {
      if (nextRecord.relatedPaths.some(p => /[\r\n]/.test(p)) ||
          [nextProjectId, nextBotId, nextGroupId].some(value => value && /[\r\n]/.test(value))) {
        throw new MemoryGovernanceError("路径和作用域标识不可包含换行", "memory_invalid_params", 400);
      }
      const saved = await this.remote.save(existing, nextRecord, nextBody, remote.revision, remote.local);
      return { entry: toEntrySummary(saved), redactedSecretCount,
        ...(existing.uri !== saved.uri ? { migratedFromUri: existing.uri } : {}) };
    }

    let saved: MemoryEntryIndexRecord;
    if (scopeChanged && nextUri !== existing.uri) {
      saved = await this.bridge.governanceStore.migrateEntryUri(nextRecord, existing.uri, nextBody);
    } else {
      saved = await this.bridge.governanceStore.writeEntry(nextRecord, nextBody);
    }
    this.bridge.invalidateSearchCache();

    if (this.bridge.canAccessRemoteUri(saved.uri)) {
      const updatedDisk = await this.bridge.governanceStore.readEntryBody(saved.uri);
      await this.bridge.client
        .writeContent({
          uri: saved.uri,
          content: updatedDisk?.raw ?? nextBody,
          mode: "replace",
          wait: false,
          tags: buildMemoryTags(toFrontmatterMeta(saved)),
          tagMode: "replace",
        })
        .then(async () => {
          if (scopeChanged && nextUri !== existing.uri && this.bridge.canAccessRemoteUri(existing.uri)) {
            await this.bridge.client.deleteFs(existing.uri, false).catch(() => undefined);
          }
        })
        .catch(async () => {
          saved = await this.bridge.governanceStore.writeEntry({ ...saved, syncPending: true }, nextBody);
        });
    }

    return {
      entry: toEntrySummary(saved),
      ...(scopeChanged && nextUri !== existing.uri ? { migratedFromUri: existing.uri } : {}),
      redactedSecretCount,
    };
  }

  async pinEntry(id: string, input: { pinned: boolean; version: number }): Promise<{ entry: MemoryEntrySummary }> {
    if (id.startsWith("ov:")) {
      return this.remote.mutate(id, async (remote, local) => {
        if (remote.version !== input.version || local && local.status !== "active") {
          throw new MemoryGovernanceError("条目版本已变更", "memory_version_conflict", 409);
        }
        if (local && !input.pinned) {
          const result = await this.pinEntry(local.id, { ...input, version: local.version });
          return { entry: { ...result.entry, id } };
        }
        if (!input.pinned) return { entry: toEntrySummary(remote) };
        // 仅显式置顶时保存独立本地副本。远端头部不能指定本地 id、路径或权限。
        const parsed = parseMemoryFrontmatter(await this.remote.read(id, "full"));
        const body = redactWithSecretCount(parsed.body).text.trim();
        if (!body || Buffer.byteLength(body) > MAX_CONTENT_BYTES) {
          throw new MemoryGovernanceError("正文为空或超出置顶大小限制", "memory_invalid_params", 422);
        }
        const now = new Date(this.now()).toISOString();
        const saved = await this.bridge.governanceStore.writeEntry({
          ...remote, id: local?.id ?? "mem_" + randomUUID(), pinned: true, version: remote.version + 1,
          title: redactWithSecretCount(parsed.title || remote.title).text.slice(0, 120),
          createdAt: local?.createdAt ?? now, updatedAt: now,
        }, body, local?.version);
        this.bridge.invalidateSearchCache();
        return { entry: { ...toEntrySummary(saved), id } };
      });
    }
    const existing = await this.bridge.governanceStore.getEntryById(id);
    if (!existing) {
      throw new MemoryGovernanceError("记忆条目不存在", "memory_not_found", 404);
    }
    if (existing.version !== input.version) {
      throw new MemoryGovernanceError("记忆条目版本已变更", "memory_version_conflict", 409, {
        latestEntry: toEntrySummary(existing),
      });
    }
    const revision = this.bridge.getAuthRevision();
    const disk = await this.bridge.governanceStore.readEntryBody(existing.uri);
    const body = disk?.body ?? existing.overview ?? existing.abstract;
    const saved = await this.bridge.governanceStore.writeEntry(
      { ...existing, pinned: input.pinned, version: existing.version + 1, updatedAt: new Date().toISOString() },
      body, existing.version,
    );
    this.bridge.invalidateSearchCache();
    if (revision === this.bridge.getAuthRevision() && this.bridge.canAccessRemoteUri(saved.uri)) {
      await this.bridge.client.setTags({
        uri: saved.uri,
        tags: buildMemoryTags(toFrontmatterMeta(saved)),
        mode: "replace",
      }).catch(() => undefined);
    }
    return { entry: toEntrySummary(saved) };
  }

  async updateApplicability(
    id: string,
    input: { applicability: MemoryRuleApplicability | null; version: number },
  ): Promise<{ entry: MemoryEntrySummary }> {
    if (id.startsWith("ov:")) {
      const { entry } = await this.patchEntry(id, { ...input, confirmPinned: true });
      return { entry };
    }
    const existing = await this.bridge.governanceStore.getEntryById(id);
    if (!existing) {
      throw new MemoryGovernanceError("记忆条目不存在", "memory_not_found", 404);
    }
    if (existing.version !== input.version) {
      throw new MemoryGovernanceError("记忆条目版本已变更", "memory_version_conflict", 409, {
        latestEntry: toEntrySummary(existing),
      });
    }
    const disk = await this.bridge.governanceStore.readEntryBody(existing.uri);
    const body = disk?.body ?? existing.overview ?? existing.abstract;
    const nextRecord: MemoryEntryIndexRecord = {
      ...existing,
      version: existing.version + 1,
      updatedAt: new Date().toISOString(),
    };
    if (input.applicability === null) {
      delete nextRecord.applicability;
    } else {
      nextRecord.applicability = input.applicability;
    }
    const saved = await this.bridge.governanceStore.writeEntry(nextRecord, body);
    this.bridge.invalidateSearchCache();
    return { entry: toEntrySummary(saved) };
  }

  async forgetEntry(
    id: string,
    input: { version: number; reason?: string; confirmPinned?: boolean; recordFingerprint?: boolean },
  ): Promise<{ entry: MemoryEntrySummary }> {
    if (id.startsWith("ov:")) {
      return this.remote.mutate(id, async (remote, local) => {
        if (remote.version !== input.version) {
          throw new MemoryGovernanceError("条目版本已变更", "memory_version_conflict", 409);
        }
        if (local?.pinned && !input.confirmPinned) {
          throw new MemoryGovernanceError("遗忘置顶规则需要二次确认", "memory_pinned_confirm_required", 409);
        }
        await this.remote.retire(remote, local, false);
        return { entry: toEntrySummary({ ...remote, status: "forgotten" }) };
      });
    }
    const existing = await this.bridge.governanceStore.getEntryById(id);
    if (!existing) {
      throw new MemoryGovernanceError("记忆条目不存在", "memory_not_found", 404);
    }
    if (existing.version !== input.version) {
      throw new MemoryGovernanceError("记忆条目版本已变更", "memory_version_conflict", 409, {
        latestEntry: toEntrySummary(existing),
      });
    }
    if (existing.pinned && !input.confirmPinned) {
      throw new MemoryGovernanceError("遗忘置顶铁律需要二次确认", "memory_pinned_confirm_required", 409);
    }

    const nowMs = this.now();
    const nowIso = new Date(nowMs).toISOString();
    const purgeAt = new Date(nowMs + TRASH_RETENTION_MS).toISOString();
    const disk = await this.bridge.governanceStore.readEntryBody(existing.uri);
    const body = disk?.body ?? existing.overview ?? existing.abstract;

    const updated = await this.bridge.governanceStore.writeEntry(
      {
        ...existing,
        version: existing.version + 1,
        status: "forgotten",
        forgottenAt: nowIso,
        purgeAt,
        updatedAt: nowIso,
      },
      body,
    );
    this.bridge.invalidateSearchCache();

    if (this.bridge.getActiveEngineMode() === "local_managed" && input.recordFingerprint !== false) {
      await this.bridge.governanceStore.addRejectionFingerprint({
        scope: existing.scope,
        projectId: existing.projectId,
        groupId: existing.groupId,
        botId: existing.botId,
        sourceEntryId: existing.id,
        title: existing.title,
        content: body,
        reason: input.reason,
      });
    }

    if (this.bridge.canAccessRemoteUri(updated.uri)) {
      await this.bridge.client.setTags({
        uri: updated.uri,
        tags: buildMemoryTags(toFrontmatterMeta(updated)),
        mode: "replace",
      }).catch(() => undefined);
    }

    return { entry: toEntrySummary(updated) };
  }

  async batchForget(input: {
    entryIds: string[];
    reason?: string;
    confirmPinned?: boolean;
  }): Promise<{ succeededIds: string[]; failed: Array<{ id: string; error: string }> }> {
    if (!Array.isArray(input.entryIds) || input.entryIds.length === 0 || input.entryIds.length > 50) {
      throw new MemoryGovernanceError("单批撤销/遗忘条目数必须在 1~50 之间", "batch_limit_exceeded", 400);
    }
    const succeededIds: string[] = [];
    const failed: Array<{ id: string; error: string }> = [];
    for (const id of input.entryIds) {
      try {
        const entry = id.startsWith("ov:") ? this.remote.resolve(id) : await this.bridge.governanceStore.getEntryById(id);
        if (!entry) {
          failed.push({ id, error: "memory_not_found" });
          continue;
        }
        await this.forgetEntry(id, {
          version: entry.version,
          reason: input.reason,
          confirmPinned: input.confirmPinned,
        });
        succeededIds.push(id);
      } catch (err) {
        failed.push({ id, error: err instanceof MemoryGovernanceError ? err.code : "forget_failed" });
      }
    }
    return { succeededIds, failed };
  }

  async restoreEntry(id: string): Promise<{ entry: MemoryEntrySummary }> {
    const existing = await this.bridge.governanceStore.getEntryById(id);
    if (!existing) {
      throw new MemoryGovernanceError("记忆条目不存在", "memory_not_found", 404);
    }
    if (existing.status !== "forgotten" && existing.status !== "superseded") {
      throw new MemoryGovernanceError("仅支持恢复回收站中的条目", "memory_invalid_params", 400);
    }

    let restoredStatus: "active" | "stale" = "active";
    let staleReason: string | undefined;
    if (existing.projectId && existing.sourceCommit && existing.relatedPaths.length > 0) {
      const repoMap = await this.collectRepoMapProjects();
      const head = await readGitHeadShort(repoMap.get(existing.projectId)?.canonicalRepoRoot);
      if (head && head !== existing.sourceCommit) {
        restoredStatus = "stale";
        staleReason = `恢复前代码提交已由 ${existing.sourceCommit} 变更至 ${head}`;
      }
    }

    const disk = await this.bridge.governanceStore.readEntryBody(existing.uri);
    const body = disk?.body ?? existing.overview ?? existing.abstract;
    const nextRecord: MemoryEntryIndexRecord = {
      ...existing,
      version: existing.version + 1,
      status: restoredStatus,
      ...(staleReason ? { staleReason } : {}),
      updatedAt: new Date().toISOString(),
    };
    delete nextRecord.forgottenAt;
    delete nextRecord.purgeAt;
    delete nextRecord.supersededById;

    const saved = await this.bridge.governanceStore.writeEntry(nextRecord, body);
    await this.bridge.governanceStore.removeFingerprintsBySourceEntryId(id);
    this.bridge.invalidateSearchCache();

    if (this.bridge.canAccessRemoteUri(saved.uri)) {
      const updatedDisk = await this.bridge.governanceStore.readEntryBody(saved.uri);
      await this.bridge.client.writeContent({
        uri: saved.uri,
        content: updatedDisk?.raw ?? body,
        mode: "replace",
        wait: false,
        tags: buildMemoryTags(toFrontmatterMeta(saved)),
        tagMode: "replace",
      }).catch(() => undefined);
    }
    await this.bridge.clearRemoteTombstone(saved.uri).catch(() => undefined);

    return { entry: toEntrySummary(saved) };
  }

  async batchRestore(input: {
    entryIds: string[];
  }): Promise<{ succeededIds: string[]; failed: Array<{ id: string; error: string }> }> {
    if (!Array.isArray(input.entryIds) || input.entryIds.length === 0 || input.entryIds.length > 50) {
      throw new MemoryGovernanceError("单批恢复条目数必须在 1~50 之间", "batch_limit_exceeded", 400);
    }
    const succeededIds: string[] = [];
    const failed: Array<{ id: string; error: string }> = [];
    for (const id of input.entryIds) {
      try {
        await this.restoreEntry(id);
        succeededIds.push(id);
      } catch (err) {
        failed.push({ id, error: err instanceof MemoryGovernanceError ? err.code : "restore_failed" });
      }
    }
    return { succeededIds, failed };
  }

  async permanentDeleteEntry(
    id: string,
    input: { confirmed: boolean; clearFingerprint?: boolean },
  ): Promise<{ ok: true }> {
    if (input.confirmed !== true) {
      throw new MemoryGovernanceError("永久删除需要明确确认", "memory_invalid_params", 400);
    }
    if (id.startsWith("ov:")) {
      return this.remote.mutate(id, async (entry, local) => {
        if (local?.pinned) throw new MemoryGovernanceError("请先取消置顶", "memory_pinned_confirm_required", 409);
        await this.remote.retire(entry, local, true);
        return { ok: true as const };
      });
    }
    const existing = await this.bridge.governanceStore.getEntryById(id);
    if (!existing) {
      throw new MemoryGovernanceError("记忆条目不存在", "memory_not_found", 404);
    }
    if (existing.status !== "forgotten" && existing.status !== "superseded") {
      throw new MemoryGovernanceError("请先将条目移入回收站后再执行永久删除", "memory_must_forget_first", 400);
    }

    await this.bridge.governanceStore.deleteEntryPermanent(id);
    if (input.clearFingerprint) {
      await this.bridge.governanceStore.removeFingerprintsBySourceEntryId(id);
    this.bridge.invalidateSearchCache();
    }
    if (this.bridge.canAccessRemoteUri(existing.uri)) {
      await this.bridge.client.deleteFs(existing.uri, false).catch(() => undefined);
    }
    this.bridge.invalidateSearchCache();
    return { ok: true };
  }

  async purgeTrash(input: {
    mode: "expired_only" | "all";
    confirmed?: boolean;
  }): Promise<{ purgedIds: string[] }> {
    if (input.mode === "all" && input.confirmed !== true) {
      throw new MemoryGovernanceError("清空全部回收站需要明确确认", "memory_invalid_params", 400);
    }
    const purgedIds = await this.bridge.purgeExpiredTrashAndSync(input.mode, 100, this.now());
    return { purgedIds };
  }

  // ── L3 待审提案接口 ────────────────────────────────────────────────────────

  async listProposals(input: {
    status?: "pending_approval" | "approved" | "rejected" | "reverted" | "all";
    targetType?: ConstitutionTargetType;
    botId?: string;
    projectId?: string;
    cursor?: string;
    limit?: number;
  }): Promise<{ items: ConstitutionProposal[]; nextCursor: string | null; total: number }> {
    const all = await this.bridge.governanceStore.listProposals();
    const statusFilter = input.status ?? "pending_approval";
    const limit = Math.max(1, Math.min(50, Math.trunc(input.limit ?? 20)));

    const filtered = all
      .filter((p) => {
        if (statusFilter !== "all" && p.status !== statusFilter) return false;
        if (input.targetType && p.targetType !== input.targetType) return false;
        if (input.botId && p.scopeContext.botId !== input.botId) return false;
        if (input.projectId && p.scopeContext.projectId !== input.projectId) return false;
        return true;
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));

    const cursor = decodeCursor(input.cursor);
    let startIndex = 0;
    if (cursor) {
      const idx = filtered.findIndex((p) => p.id === cursor.id);
      if (idx >= 0) startIndex = idx + 1;
    }

    const items = filtered.slice(startIndex, startIndex + limit);
    const hasMore = startIndex + limit < filtered.length;
    const last = items[items.length - 1];
    return {
      items,
      nextCursor: hasMore && last ? encodeCursor({ sort: "created_desc", k: last.createdAt, id: last.id }) : null,
      total: filtered.length,
    };
  }

  // ── Stale 保鲜与批处理 ──────────────────────────────────────────────────────

  async listStale(input: {
    projectId?: string;
    cursor?: string;
    limit?: number;
  }): Promise<{ items: StaleEntryItem[]; nextCursor: string | null; total: number }> {
    const [all, repoMap] = await Promise.all([
      this.bridge.governanceStore.listEntries(),
      this.collectRepoMapProjects(),
    ]);
    const limit = Math.max(1, Math.min(50, Math.trunc(input.limit ?? 20)));
    const filtered = all
      .filter((e) => e.status === "stale" && (!input.projectId || e.projectId === input.projectId))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));

    const cursor = decodeCursor(input.cursor);
    let startIndex = 0;
    if (cursor) {
      const idx = filtered.findIndex((e) => e.id === cursor.id);
      if (idx >= 0) startIndex = idx + 1;
    }
    const slice = filtered.slice(startIndex, startIndex + limit);

    const headByProject = new Map<string, string | undefined>();
    const items: StaleEntryItem[] = [];
    for (const entry of slice) {
      let currentHeadCommit: string | undefined;
      if (entry.projectId) {
        if (!headByProject.has(entry.projectId)) {
          headByProject.set(
            entry.projectId,
            await readGitHeadShort(repoMap.get(entry.projectId)?.canonicalRepoRoot),
          );
        }
        currentHeadCommit = headByProject.get(entry.projectId);
      }
      const changed = entry.staleChangedFiles ?? [];
      items.push({
        ...toEntrySummary(entry),
        staleChangedFiles: changed.slice(0, 8),
        moreFilesCount: Math.max(0, changed.length - 8),
        ...(entry.sourceCommit ? { baselineCommit: entry.sourceCommit } : {}),
        ...(currentHeadCommit ? { currentHeadCommit } : {}),
      });
    }

    const hasMore = startIndex + limit < filtered.length;
    const last = items[items.length - 1];
    return {
      items,
      nextCursor: hasMore && last ? encodeCursor({ sort: "stale_desc", k: last.updatedAt, id: last.id }) : null,
      total: filtered.length,
    };
  }

  async refreshBaseline(id: string, input: { version: number }): Promise<{ entry: MemoryEntrySummary }> {
    const existing = await this.bridge.governanceStore.getEntryById(id);
    if (!existing) {
      throw new MemoryGovernanceError("记忆条目不存在", "memory_not_found", 404);
    }
    if (existing.version !== input.version) {
      throw new MemoryGovernanceError("记忆条目版本已变更", "memory_version_conflict", 409, {
        latestEntry: toEntrySummary(existing),
      });
    }

    const repoMap = await this.collectRepoMapProjects();
    const head = existing.projectId
      ? await readGitHeadShort(repoMap.get(existing.projectId)?.canonicalRepoRoot)
      : undefined;

    const disk = await this.bridge.governanceStore.readEntryBody(existing.uri);
    const body = disk?.body ?? existing.overview ?? existing.abstract;
    const nextRecord: MemoryEntryIndexRecord = {
      ...existing,
      version: existing.version + 1,
      status: "active",
      ...(head ? { sourceCommit: head } : existing.sourceCommit ? { sourceCommit: existing.sourceCommit } : {}),
      updatedAt: new Date().toISOString(),
    };
    delete nextRecord.staleReason;
    delete nextRecord.staleChangedFiles;

    const saved = await this.bridge.governanceStore.writeEntry(nextRecord, body);
    this.bridge.invalidateSearchCache();
    if (this.bridge.canAccessRemoteUri(saved.uri)) {
      await this.bridge.client.setTags({
        uri: saved.uri,
        tags: buildMemoryTags(toFrontmatterMeta(saved)),
        mode: "replace",
      }).catch(() => undefined);
    }
    return { entry: toEntrySummary(saved) };
  }

  async batchStale(input: {
    action: "refresh_baseline" | "forget";
    entryIds: string[];
    confirmPinned?: boolean;
  }): Promise<{ succeededIds: string[]; failed: Array<{ id: string; error: string }> }> {
    if (!Array.isArray(input.entryIds) || input.entryIds.length === 0 || input.entryIds.length > 50) {
      throw new MemoryGovernanceError("保鲜批处理条目数必须在 1~50 之间", "batch_limit_exceeded", 400);
    }

    if (input.action === "forget" && input.confirmPinned !== true) {
      const pinnedIds: string[] = [];
      for (const id of input.entryIds) {
        const entry = await this.bridge.governanceStore.getEntryById(id);
        if (entry?.pinned) pinnedIds.push(id);
      }
      if (pinnedIds.length > 0) {
        throw new MemoryGovernanceError(
          "选中项包含置顶铁律，批量遗忘需要二次确认。",
          "memory_pinned_confirm_required",
          409,
          { pinnedEntryIds: pinnedIds },
        );
      }
    }

    const succeededIds: string[] = [];
    const failed: Array<{ id: string; error: string }> = [];
    for (const id of input.entryIds) {
      const entry = await this.bridge.governanceStore.getEntryById(id);
      if (!entry) {
        failed.push({ id, error: "memory_not_found" });
        continue;
      }
      try {
        if (input.action === "refresh_baseline") {
          await this.refreshBaseline(id, { version: entry.version });
        } else {
          await this.forgetEntry(id, { version: entry.version, confirmPinned: input.confirmPinned });
        }
        succeededIds.push(id);
      } catch (err) {
        failed.push({ id, error: err instanceof MemoryGovernanceError ? err.code : "batch_action_failed" });
      }
    }
    return { succeededIds, failed };
  }

  // ── Conflict 冲突消解 ──────────────────────────────────────────────────────

  private async hydrateConflictSnapshot(conflict: MemoryConflict): Promise<MemoryConflict> {
    const existing = await this.bridge.governanceStore.getEntryById(conflict.existingEntryId);
    if (!existing) {
      return conflict;
    }
    let latestContent = conflict.existingSnapshot.content;
    if (existing.status === "active" || existing.status === "stale") {
      const disk = await this.bridge.governanceStore.readEntryBody(existing.uri);
      if (disk?.body) {
        latestContent = disk.body;
      } else if (existing.overview || existing.abstract) {
        latestContent = existing.overview ?? existing.abstract;
      }
    }
    return {
      ...conflict,
      existingSnapshot: {
        ...conflict.existingSnapshot,
        version: existing.version,
        title: existing.title,
        content: latestContent,
        pinned: existing.pinned,
        hitCount: existing.hitCount,
        ...(existing.sourceRef ? { sourceRef: existing.sourceRef } : {}),
        updatedAt: existing.updatedAt,
      },
    };
  }

  async listConflicts(input: {
    status?: "open" | "resolved" | "all";
    projectId?: string;
    cursor?: string;
    limit?: number;
  }): Promise<{ items: MemoryConflict[]; nextCursor: string | null; total: number }> {
    const all = await this.bridge.governanceStore.listConflicts();
    const statusFilter = input.status ?? "open";
    const limit = Math.max(1, Math.min(50, Math.trunc(input.limit ?? 20)));
    const filtered = all
      .filter((c) => {
        if (statusFilter !== "all" && c.status !== statusFilter) return false;
        if (input.projectId && c.projectId !== input.projectId) return false;
        return true;
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));

    const cursor = decodeCursor(input.cursor);
    let startIndex = 0;
    if (cursor) {
      const idx = filtered.findIndex((c) => c.id === cursor.id);
      if (idx >= 0) startIndex = idx + 1;
    }
    const rawItems = filtered.slice(startIndex, startIndex + limit);
    // 列表返回时用实时索引同步 existingSnapshot（如保鲜标 stale 或人工编辑导致的 version/pinned 变化），避免乐观锁死锁
    const items = await Promise.all(rawItems.map((item) => this.hydrateConflictSnapshot(item)));
    const hasMore = startIndex + limit < filtered.length;
    const last = items[items.length - 1];
    return {
      items,
      nextCursor: hasMore && last ? encodeCursor({ sort: "conflict_desc", k: last.createdAt, id: last.id }) : null,
      total: filtered.length,
    };
  }

  async batchResolveConflicts(input: {
    action: "keep_both" | "keep_new" | "keep_old";
    conflictIds?: string[];
    applyToAllOpen?: boolean;
    projectId?: string;
    blockIncomingSimilar?: boolean;
    confirmOverridePinned?: boolean;
  }) {
    const all = input.applyToAllOpen === true;
    if (!["keep_both","keep_new","keep_old"].includes(input.action)
      || (all ? input.conflictIds !== undefined : !input.conflictIds?.length)) {
      throw new MemoryGovernanceError("请选择处理方式及唯一的处理范围", "memory_invalid_params", 400);
    }
    if ((input.conflictIds?.length ?? 0) > 100) {
      throw new MemoryGovernanceError("单批最多指定 100 条冲突", "batch_limit_exceeded", 400);
    }
    const store = this.bridge.governanceStore;
    const ids = all ? (await store.listConflicts())
      .filter(c => c.status === "open" && (!input.projectId || c.projectId === input.projectId))
      .slice(0,200).map(c => c.id) : [...new Set(input.conflictIds)];
    const report = { action:input.action, processed:ids.length, succeeded:0, skippedPinned:0,
      failed:[] as Array<{ conflictId:string; reason:string }> };
    for (const conflictId of ids) {
      try {
        await commitConflict(store, async () => {
          const row = await store.getConflict(conflictId);
          if (!row || (input.projectId && row.projectId !== input.projectId)) {
            throw new MemoryGovernanceError("冲突记录不存在", "conflict_not_found", 404);
          }
          const entry = await store.getEntryById(row.existingEntryId);
          // 全选只处理非置顶项；覆盖置顶必须逐项指定 ID 并显式确认。
          if ((entry?.pinned || row.existingSnapshot.pinned) && (all || input.confirmOverridePinned !== true)) {
            report.skippedPinned++;
            return;
          }
          await this.resolveLocked(conflictId, {
            strategy:input.action, expectedExistingVersion:entry?.version ?? row.existingSnapshot.version,
            blockIncomingSimilar:input.action === "keep_old" && input.blockIncomingSimilar === true,
            confirmOverridePinned:!all && input.confirmOverridePinned === true,
          });
          report.succeeded++;
        });
      } catch (error) {
        report.failed.push({ conflictId, reason:error instanceof MemoryGovernanceError ? error.code : "batch_action_failed" });
      }
    }
    return report;
  }

  async resolveConflict(
    id: string,
    input: {
      strategy: "keep_new" | "keep_old" | "keep_both" | "merge";
      expectedExistingVersion: number;
      mergedTitle?: string;
      mergedContent?: string;
      blockIncomingSimilar?: boolean;
      confirmOverridePinned?: boolean;
    },
  ): Promise<{ conflict: MemoryConflict; entry?: MemoryEntrySummary }> {
    return commitConflict(this.bridge.governanceStore, () => this.resolveLocked(id,input));
  }

  private async resolveLocked(id: string, input: Parameters<MemoryGovernanceService["resolveConflict"]>[1])
    : Promise<{ conflict: MemoryConflict; entry?: MemoryEntrySummary }> {
    const conflict = await this.bridge.governanceStore.getConflict(id);
    if (!conflict) {
      throw new MemoryGovernanceError("冲突记录不存在", "conflict_not_found", 404);
    }
    if (conflict.status !== "open") {
      throw new MemoryGovernanceError("该冲突已裁决处理", "proposal_already_decided", 409);
    }

    const existing = await this.bridge.governanceStore.getEntryById(conflict.existingEntryId);
    const existingRetired = existing ? (existing.status === "superseded" || existing.status === "forgotten") : true;
    if (
      input.strategy !== "keep_old"
      && existing
      && !existingRetired
      && existing.version !== input.expectedExistingVersion
    ) {
      throw new MemoryGovernanceError("原记忆条目版本已变更，请刷新后重试。", "memory_version_conflict", 409, {
        latestEntry: toEntrySummary(existing),
      });
    }

    const nowMs = this.now();
    const nowIso = new Date(nowMs).toISOString();
    let resultEntry: MemoryEntryIndexRecord | undefined;

    if (input.strategy === "keep_new" || input.strategy === "keep_both") {
      const replace = input.strategy === "keep_new";
      const inheritPinned = replace && existing && !existingRetired ? existing.pinned : false;
      if (inheritPinned && input.confirmOverridePinned !== true) {
        throw new MemoryGovernanceError("替换置顶铁律需要二次确认", "memory_pinned_confirm_required", 409);
      }

      const created = await this.createEntry({
        title: conflict.incomingDraft.title,
        content: conflict.incomingDraft.content,
        scope: conflict.scope,
        kind: conflict.incomingDraft.kind,
        projectId: conflict.projectId,
        groupId: conflict.groupId,
        botId: conflict.botId,
        pinned: inheritPinned,
        relatedPaths: conflict.incomingDraft.relatedPaths,
        sourceRef: conflict.incomingDraft.sourceRef,
        forceCreate: true,
      });

      if (!created.entry) throw new MemoryGovernanceError("新条目未写入", "memory_write_failed", 500);
      if (replace && existing && !existingRetired) {
        const oldDisk = await this.bridge.governanceStore.readEntryBody(existing.uri);
        const supersededEntry = await this.bridge.governanceStore.writeEntry(
          {
            ...existing,
            version: existing.version + 1,
            status: "superseded",
            pinned: false,
            supersededById: created.entry?.id,
            purgeAt: new Date(nowMs + TRASH_RETENTION_MS).toISOString(),
            updatedAt: nowIso,
          },
          oldDisk?.body ?? existing.overview ?? existing.abstract, existing.version,
        );
        if (this.bridge.canAccessRemoteUri(supersededEntry.uri)) {
          await this.bridge.client.setTags({
            uri: supersededEntry.uri,
            tags: buildMemoryTags(toFrontmatterMeta(supersededEntry)),
            mode: "replace",
          }).catch(() => undefined);
        }
      }
      if (created.entry) {
        resultEntry = await this.bridge.governanceStore.getEntryById(created.entry.id);
      }
    } else if (input.strategy === "keep_old") {
      if (input.blockIncomingSimilar !== false) {
        await this.bridge.governanceStore.addRejectionFingerprint({
          scope: conflict.scope,
          projectId: conflict.projectId,
          groupId: conflict.groupId,
          botId: conflict.botId,
          title: conflict.incomingDraft.title,
          content: conflict.incomingDraft.content,
          reason: `冲突裁决保留旧条（${conflict.id}）`,
        });
      }
      resultEntry = existing;
    } else {
      // merge
      const mergedContentRaw = input.mergedContent ?? "";
      const cr = redactWithSecretCount(mergedContentRaw);
      if (cr.meaningfulChars < 4) {
        throw new MemoryGovernanceError("融合正文脱敏后为空或有效字符不足", "memory_secret_blocked", 422);
      }
      const fallbackTitle = existing?.title ?? conflict.existingSnapshot.title;
      const mergedTitle = input.mergedTitle?.trim()
        ? redactWithSecretCount(input.mergedTitle).text.trim().slice(0, 120)
        : fallbackTitle;
      const mergedBody = cr.text.trim().slice(0, 8_000);

      if (!existing || existingRetired) {
        const created = await this.createEntry({
          title: mergedTitle,
          content: mergedBody,
          scope: conflict.scope,
          kind: conflict.incomingDraft.kind,
          projectId: conflict.projectId,
          groupId: conflict.groupId,
          botId: conflict.botId,
          relatedPaths: [...new Set([...conflict.incomingDraft.relatedPaths])].slice(0, 12),
          sourceRef: conflict.incomingDraft.sourceRef,
          forceCreate: true,
        });
        if (created.entry) {
          resultEntry = await this.bridge.governanceStore.getEntryById(created.entry.id);
        }
      } else {
        if (existing.pinned && input.confirmOverridePinned !== true) {
          throw new MemoryGovernanceError("修改置顶铁律需要二次确认", "memory_pinned_confirm_required", 409);
        }
        const repoMap = await this.collectRepoMapProjects();
        const head = existing.projectId
          ? await readGitHeadShort(repoMap.get(existing.projectId)?.canonicalRepoRoot)
          : undefined;

        const nextRecord: MemoryEntryIndexRecord = {
          ...existing,
          version: existing.version + 1,
          title: mergedTitle,
          status: "active",
          relatedPaths: [...new Set([...existing.relatedPaths, ...conflict.incomingDraft.relatedPaths])].slice(0, 12),
          ...(head ? { sourceCommit: head } : existing.sourceCommit ? { sourceCommit: existing.sourceCommit } : {}),
          updatedAt: nowIso,
        };
        delete nextRecord.staleReason;
        delete nextRecord.staleChangedFiles;
        resultEntry = await this.bridge.governanceStore.writeEntry(nextRecord, mergedBody, existing.version);

        if (this.bridge.canAccessRemoteUri(resultEntry.uri)) {
          const disk = await this.bridge.governanceStore.readEntryBody(resultEntry.uri);
          await this.bridge.client.writeContent({
            uri: resultEntry.uri,
            content: disk?.raw ?? mergedBody,
            mode: "replace",
            wait: false,
            tags: buildMemoryTags(toFrontmatterMeta(resultEntry)),
            tagMode: "replace",
          }).catch(() => undefined);
        }
      }
    }

    const updatedConflict = await this.bridge.governanceStore.updateConflict(id, (cur) => ({
      ...cur,
      status: "resolved",
      resolution: input.strategy,
      resolvedAt: nowIso,
    }));
    this.bridge.invalidateSearchCache();

    return {
      conflict: updatedConflict!,
      ...(resultEntry ? { entry: toEntrySummary(resultEntry) } : {}),
    };
  }

  // ── Repo Map 检视与手动冷却同步 ────────────────────────────────────────────

  async getRepoMap(
    projectId: string,
    moduleSlug?: string,
  ): Promise<MemoryRepoMapOverview | { projectId: string; moduleSlug: string; uri: string; content: string }> {
    const repoMap = await this.collectRepoMapProjects();
    const projectInfo = repoMap.get(projectId);
    if (!projectInfo) {
      throw new MemoryGovernanceError("未找到该项目的 Repo Map 记录", "memory_not_found", 404);
    }
    if (moduleSlug) {
      const mod = await this.bridge.repoMapSync.readModuleMarkdown(projectId, moduleSlug);
      if (!mod) {
        throw new MemoryGovernanceError("找不到指定模块结构文件", "memory_not_found", 404);
      }
      return {
        projectId,
        moduleSlug,
        uri: mod.uri,
        content: mod.content,
      };
    }
    return await this.bridge.repoMapSync.getProjectOverview(projectId, projectInfo.canonicalRepoRoot);
  }

  async syncRepoMap(
    projectId: string,
    input: { forceFull?: boolean },
  ): Promise<{ statusCode: number; body: unknown }> {
    const repoMap = await this.collectRepoMapProjects();
    const projectInfo = repoMap.get(projectId);
    if (!projectInfo?.canonicalRepoRoot) {
      throw new MemoryGovernanceError("未找到该项目绑定的仓库根目录", "memory_not_found", 404);
    }

    if (this.bridge.repoMapSync.isSyncInProgress(projectId)) {
      return {
        statusCode: 202,
        body: { accepted: true, alreadyRunning: true, projectId },
      };
    }

    const cooldownRemainingMs = this.bridge.repoMapSync.getCooldownRemainingMs(projectId, this.now());
    if (cooldownRemainingMs > 0) {
      throw new MemoryGovernanceError(
        `Repo Map 手动同步处于冷却期，请在 ${Math.ceil(cooldownRemainingMs / 1000)} 秒后重试`,
        "repo_map_sync_cooldown",
        429,
        { retryAfterMs: cooldownRemainingMs },
      );
    }

    this.bridge.repoMapSync.markManualSyncTriggered(projectId, this.now());
    const syncPromise = this.bridge.repoMapSync.syncNow(
      projectInfo.canonicalRepoRoot,
      "manual",
      { forceFull: input.forceFull === true },
    );

    const fastResult = await Promise.race([
      syncPromise.then((result) => ({ done: true as const, result })),
      new Promise<{ done: false }>((resolve) => {
        const timer = setTimeout(() => resolve({ done: false }), 2_000);
        timer.unref?.();
      }),
    ]);

    if (fastResult.done) {
      return {
        statusCode: 200,
        body: { completed: true, result: fastResult.result },
      };
    }

    void syncPromise.catch(() => undefined);
    return {
      statusCode: 202,
      body: { accepted: true, syncInProgress: true, projectId },
    };
  }

  // ── 聊天轻交互快捷接口 ─────────────────────────────────────────────────────

  async chatRemember(input: {
    channel: "botgroup" | "session";
    groupId?: string;
    sessionId?: string;
    messageId?: string;
    botId?: string;
    projectId?: string;
    rawText: string;
    title?: string;
    scope?: MemoryScope;
    pinned?: boolean;
  }): Promise<{ entry?: MemoryEntrySummary; redactedSecretCount: number; conflictId?: string }> {
    const rawText = (input.rawText ?? "").trim();
    if (!rawText || rawText.length > 4_000) {
      throw new MemoryGovernanceError("记住内容不能为空且不能超过 4000 字", "memory_invalid_params", 400);
    }

    const derivedTitle = input.title?.trim()
      || rawText.split(/[。\n!?！？]/)[0]?.replace(/\s+/g, " ").trim().slice(0, 24)
      || "快捷记忆结论";

    let scope: MemoryScope = input.scope ?? (
      input.channel === "botgroup"
        ? (input.projectId ? "project" : "group")
        : (input.botId && input.projectId ? "bot_project" : "user")
    );
    if (scope === "project" && !input.projectId) scope = input.groupId ? "group" : "user";
    if (scope === "group" && !input.groupId) scope = "user";
    if (scope === "bot_project" && (!input.botId || !input.projectId)) scope = input.botId ? "bot_global" : "user";
    if (scope === "bot_global" && !input.botId) scope = "user";

    const sourceRef = input.channel === "botgroup" && input.groupId
      ? `botgroup:${input.groupId}${input.messageId ? `#${input.messageId}` : ""}`
      : input.sessionId
        ? `session:${input.sessionId}${input.messageId ? `#${input.messageId}` : ""}`
        : undefined;

    return await this.createEntry({
      title: derivedTitle,
      content: rawText,
      scope,
      projectId: input.projectId,
      groupId: input.groupId,
      botId: input.botId,
      pinned: input.pinned,
      sourceRef,
    });
  }

  async chatForgetCandidates(input: {
    channel: "botgroup" | "session";
    groupId?: string;
    sessionId?: string;
    botId?: string;
    projectId?: string;
    query: string;
    limit?: number;
  }): Promise<{
    candidates: Array<{
      id: string;
      version: number;
      uri: string;
      title: string;
      scope: MemoryScope;
      pinned: boolean;
      abstract: string;
      score: number;
    }>;
    effectiveSearchMode: "semantic" | "keyword";
  }> {
    const query = (input.query ?? "").trim();
    if (!query || query.length > 200) {
      throw new MemoryGovernanceError("检索关键词不能为空且不超过 200 字", "memory_invalid_params", 400);
    }
    const limit = Math.max(1, Math.min(5, Math.trunc(input.limit ?? 3)));
    const ctx: MemoryScopeContext = {
      ...(input.projectId ? { projectId: input.projectId } : {}),
      ...(input.groupId ? { groupId: input.groupId } : {}),
      ...(input.botId ? { botId: input.botId } : {}),
    };

    const hits = await this.bridge.search(ctx, query, { limit: limit * 2 });
    const candidates: Array<{
      id: string;
      version: number;
      uri: string;
      title: string;
      scope: MemoryScope;
      pinned: boolean;
      abstract: string;
      score: number;
    }> = [];
    const seenIds = new Set<string>();

    for (const hit of hits) {
      const entry = hit.id
        ? await this.bridge.governanceStore.getEntryById(hit.id)
        : await this.bridge.governanceStore.getEntryByUri(hit.uri);
      if (!entry || seenIds.has(entry.id)) continue;
      if (entry.status === "forgotten" || entry.status === "superseded") continue;
      seenIds.add(entry.id);
      candidates.push({
        id: entry.id,
        version: entry.version,
        uri: entry.uri,
        title: entry.title,
        scope: entry.scope,
        pinned: entry.pinned,
        abstract: entry.abstract,
        score: hit.score,
      });
      if (candidates.length >= limit) break;
    }

    return {
      candidates,
      effectiveSearchMode: this.bridge.client.isAvailable() ? "semantic" : "keyword",
    };
  }

  async markStale(input: {
    id?: string;
    uri?: string;
    reason?: string;
    version?: number;
  }): Promise<{ entry: MemoryEntrySummary }> {
    const entry = input.id
      ? await this.bridge.governanceStore.getEntryById(input.id)
      : input.uri
        ? await this.bridge.governanceStore.getEntryByUri(normalizeVikingUri(input.uri))
        : undefined;
    if (!entry) {
      throw new MemoryGovernanceError("记忆条目不存在", "memory_not_found", 404);
    }
    if (input.version !== undefined && entry.version !== input.version) {
      throw new MemoryGovernanceError("记忆条目版本已变更", "memory_version_conflict", 409, {
        latestEntry: toEntrySummary(entry),
      });
    }
    const disk = await this.bridge.governanceStore.readEntryBody(entry.uri);
    const body = disk?.body ?? entry.overview ?? entry.abstract;
    const saved = await this.bridge.governanceStore.writeEntry(
      {
        ...entry,
        version: entry.version + 1,
        status: "stale",
        staleReason: input.reason?.trim().slice(0, 200) || "由管理员在会话召回 Trace 中手动标为过期",
        updatedAt: new Date().toISOString(),
      },
      body,
    );
    this.bridge.invalidateSearchCache();

    if (this.bridge.canAccessRemoteUri(saved.uri)) {
      await this.bridge.client.setTags({
        uri: saved.uri,
        tags: buildMemoryTags(toFrontmatterMeta(saved)),
        mode: "replace",
      }).catch(() => undefined);
    }

    return { entry: toEntrySummary(saved) };
  }

  // ── 旧版记忆一次性幂等只读迁移 ─────────────────────────────────────────────

  private legacySqlitePath(): string {
    return path.join(this.bridge.dataDir, "gateway-memory", "memory.sqlite");
  }

  private async readLegacySqliteRows(): Promise<
    Array<{
      id: string;
      kind: string;
      scope: string;
      projectId: string | null;
      subject: string;
      text: string;
      workspacePaths: string[];
    }>
  > {
    const dbPath = this.legacySqlitePath();
    const exists = await fs.access(dbPath).then(() => true).catch(() => false);
    if (!exists) return [];

    let db: DatabaseSync | undefined;
    try {
      db = new DatabaseSync(dbPath, { readOnly: true });
      const projectPaths = new Map<string, string[]>();
      const projRows = db.prepare("SELECT id, json FROM projects").all() as Array<{ id: string; json: string }>;
      for (const pr of projRows) {
        try {
          const parsed = JSON.parse(pr.json) as { workspacePaths?: string[] };
          if (Array.isArray(parsed.workspacePaths)) {
            projectPaths.set(pr.id, parsed.workspacePaths);
          }
        } catch {
          // 忽略坏项目记录
        }
      }

      const rows = db.prepare("SELECT id, kind, scope, project_id, json FROM entries").all() as Array<{
        id: string;
        kind: string;
        scope: string;
        project_id: string | null;
        json: string;
      }>;
      const out: Array<{
        id: string;
        kind: string;
        scope: string;
        projectId: string | null;
        subject: string;
        text: string;
        workspacePaths: string[];
      }> = [];
      for (const row of rows) {
        try {
          const parsed = JSON.parse(row.json) as { subject?: string; text?: string };
          if (!parsed.text?.trim()) continue;
          out.push({
            id: row.id,
            kind: row.kind,
            scope: row.scope,
            projectId: row.project_id,
            subject: parsed.subject?.trim() || "历史记忆",
            text: parsed.text.trim(),
            workspacePaths: row.project_id ? (projectPaths.get(row.project_id) ?? []) : [],
          });
        } catch {
          continue;
        }
      }
      return out;
    } catch {
      return [];
    } finally {
      try {
        db?.close();
      } catch {
        // 忽略关闭异常
      }
    }
  }

  private async readLegacyBotMemoryFiles(): Promise<
    Array<{ botId: string; botName: string; content: string; sectionHash: string }>
  > {
    if (!this.taskBotStore) return [];
    const bots = await this.taskBotStore.listBots().catch(() => []);
    const out: Array<{ botId: string; botName: string; content: string; sectionHash: string }> = [];
    for (const bot of bots) {
      const core = await this.taskBotStore.readCoreFiles(bot.id).catch(() => undefined);
      const memory = core?.memory?.trim();
      if (!memory) continue;
      out.push({
        botId: bot.id,
        botName: bot.name,
        content: memory,
        sectionHash: sha256Hex(memory).slice(0, 12),
      });
    }
    return out;
  }

  async previewLegacyMigration(): Promise<LegacyMigrationPreview> {
    await this.bridge.governanceStore.ensureLoaded();
    const [sqliteRows, botFiles] = await Promise.all([
      this.readLegacySqliteRows(),
      this.readLegacyBotMemoryFiles(),
    ]);

    let alreadyMigratedCount = 0;
    let pendingCount = 0;

    for (const row of sqliteRows) {
      if (await this.bridge.governanceStore.hasLegacySourceKey(`sqlite:${row.id}`)) {
        alreadyMigratedCount += 1;
      } else {
        pendingCount += 1;
      }
    }
    for (const bf of botFiles) {
      if (await this.bridge.governanceStore.hasLegacySourceKey(`bot-md:${bf.botId}:${bf.sectionHash}`)) {
        alreadyMigratedCount += 1;
      } else {
        pendingCount += 1;
      }
    }

    return {
      sqliteEntryCount: sqliteRows.length,
      botMemoryFilesCount: botFiles.length,
      alreadyMigratedCount,
      pendingCount,
    };
  }

  async runLegacyMigration(): Promise<LegacyMigrationResult> {
    await this.bridge.governanceStore.ensureLoaded();
    const [sqliteRows, botFiles] = await Promise.all([
      this.readLegacySqliteRows(),
      this.readLegacyBotMemoryFiles(),
    ]);

    let importedCount = 0;
    let skippedDuplicateCount = 0;
    let redactedSecretCount = 0;
    let failedCount = 0;

    for (const row of sqliteRows) {
      if (importedCount >= LEGACY_MIGRATION_BATCH_LIMIT) break;
      const legacyKey = `sqlite:${row.id}`;
      if (await this.bridge.governanceStore.hasLegacySourceKey(legacyKey)) {
        skippedDuplicateCount += 1;
        continue;
      }

      try {
        let projectId: string | undefined;
        if (row.scope === "project" && row.workspacePaths[0]) {
          const resolved = await resolveCanonicalProjectId(row.workspacePaths[0]).catch(() => undefined);
          projectId = resolved?.projectId;
        }
        const kind: MemoryProposalKind = row.kind === "preference"
          ? "preference"
          : row.kind === "decision"
            ? "decision"
            : "experience";
        const ctx: MemoryScopeContext = projectId ? { projectId } : {};

        const res = await this.bridge.proposeInternal(
          ctx,
          { kind, title: row.subject.slice(0, 80), content: row.text, sourceRef: legacyKey },
          { skipFingerprint: true, forceCreate: true, legacySourceKey: legacyKey },
        );
        redactedSecretCount += res.redactedSecretCount;
        importedCount += 1;
      } catch {
        failedCount += 1;
      }
    }

    for (const bf of botFiles) {
      if (importedCount >= LEGACY_MIGRATION_BATCH_LIMIT) break;
      const legacyKey = `bot-md:${bf.botId}:${bf.sectionHash}`;
      if (await this.bridge.governanceStore.hasLegacySourceKey(legacyKey)) {
        skippedDuplicateCount += 1;
        continue;
      }
      try {
        const res = await this.bridge.proposeInternal(
          { botId: bf.botId },
          {
            kind: "rule",
            title: `${bf.botName} 历史长期记忆`,
            content: bf.content.slice(0, 8_000),
            sourceRef: legacyKey,
          },
          { skipFingerprint: true, forceCreate: true, legacySourceKey: legacyKey },
        );
        redactedSecretCount += res.redactedSecretCount;
        importedCount += 1;
      } catch {
        failedCount += 1;
      }
    }

    return {
      importedCount,
      skippedDuplicateCount,
      redactedSecretCount,
      failedCount,
    };
  }

  /**
   * 预览此前“每轮原文直灌”产生的模板过程流水条目（安全只读扫描）：
   * - 仅匹配 kind === "experience"、!pinned、非历史 MEMORY.md 迁移、且正文包含 `**触发任务**：` 与 `**结论摘要**：` 的活跃/标脏条目；
   * - 100% 保护 Pinned 铁律、人工 /remember 及显式 decision/pitfall/rule/convention/preference/digest 条目。
   */
  async previewLegacyTemplatePollution(): Promise<{
    totalScanned: number;
    matchedCount: number;
    protectedCount: number;
    items: MemoryEntrySummary[];
  }> {
    await this.bridge.governanceStore.ensureLoaded();
    const entries = await this.bridge.governanceStore.listEntries();
    const activeEntries = entries.filter((e) => e.status === "active" || e.status === "stale");
    const matched: MemoryEntrySummary[] = [];

    for (const entry of activeEntries) {
      if (entry.kind !== "experience" || entry.pinned || entry.legacySourceKey) continue;
      const previewHit =
        entry.abstract.includes("**触发任务**") && entry.abstract.includes("**结论摘要**");
      let matches = previewHit;
      if (!matches) {
        const disk = await this.bridge.governanceStore.readEntryBody(entry.uri);
        const body = disk?.body ?? entry.overview ?? entry.abstract;
        matches = body.includes("**触发任务**：") && body.includes("**结论摘要**：");
      }
      if (matches) {
        matched.push(toEntrySummary(entry));
      }
    }

    return {
      totalScanned: activeEntries.length,
      matchedCount: matched.length,
      protectedCount: Math.max(0, activeEntries.length - matched.length),
      items: matched,
    };
  }

  /**
   * 安全可逆清理存量模板过程流水：
   * - 必须显式传 confirmed=true；
   * - 仅移入 30 天回收站（status="forgotten"）并同步更新 OpenViking 标签摘除，支持随时从回收站恢复。
   */
  async cleanupLegacyTemplatePollution(input: {
    confirmed: boolean;
  }): Promise<{
    totalScanned: number;
    matchedCount: number;
    trashedIds: string[];
    failed: Array<{ id: string; error: string }>;
  }> {
    if (!input.confirmed) {
      throw new MemoryGovernanceError("执行存量模板流水清理必须显式 confirmed=true", "memory_cleanup_unconfirmed", 400);
    }
    const preview = await this.previewLegacyTemplatePollution();
    const trashedIds: string[] = [];
    const failed: Array<{ id: string; error: string }> = [];

    for (const item of preview.items) {
      try {
        await this.forgetEntry(item.id, {
          version: item.version,
          reason: "存量模板过程流水治理移入回收站",
          recordFingerprint: true,
        });
        trashedIds.push(item.id);
      } catch (err) {
        failed.push({
          id: item.id,
          error: err instanceof MemoryGovernanceError ? err.code : "cleanup_failed",
        });
      }
    }

    return {
      totalScanned: preview.totalScanned,
      matchedCount: preview.matchedCount,
      trashedIds,
      failed,
    };
  }

  async getDreamOverview(days?: number): Promise<DreamOverviewResponse> {
    return await this.bridge.dreamConsolidator.getOverview(days);
  }

  async listDreamRuns(limit?: number, offset?: number): Promise<DreamRunsListResponse> {
    return await this.bridge.dreamConsolidator.listRuns(limit, offset);
  }

  async getDreamRun(runId: string): Promise<DreamRunRecord> {
    return await this.bridge.dreamConsolidator.getRun(runId);
  }

  async triggerDreamRun(input?: {
    dryRun?: boolean;
    maxClusters?: number;
    scope?: MemoryScope;
  }): Promise<{ run: DreamRunRecord }> {
    return await this.bridge.dreamConsolidator.triggerRun({
      ...input,
      trigger: "manual",
    });
  }

  async updateDreamConfig(patch: Partial<DreamConfig>): Promise<{ config: DreamConfig }> {
    const config = await this.bridge.dreamConsolidator.updateConfig(patch);
    return { config };
  }

  async rollbackDreamMerge(mergeId: string): Promise<DreamRollbackResponse> {
    return await this.bridge.dreamConsolidator.rollbackMerge(mergeId);
  }

  async rollbackDreamRun(runId: string): Promise<DreamRollbackResponse> {
    return await this.bridge.dreamConsolidator.rollbackRun(runId);
  }

  /**
   * 严格只读一键记忆体检（0 写盘、0 同步 LLM 阻塞，纯内存扫描索引）。
   */
  async getHygieneCheckup(input?: {
    projectId?: string;
    scope?: MemoryScope;
    limitPerCategory?: number;
  }): Promise<MemoryHygieneCheckupResponse> {
    await this.bridge.governanceStore.ensureLoaded();
    const nowMs = this.now();
    const scannedAt = new Date(nowMs).toISOString();
    const limit = Math.max(1, Math.min(50, Math.trunc(input?.limitPerCategory ?? 50)));
    const charLen = (text: string) => [...text].length;
    const parseMs = (iso?: string) => {
      if (!iso) return 0;
      const ms = Date.parse(iso);
      return Number.isFinite(ms) ? ms : 0;
    };

    const [allEntries, allConflicts] = await Promise.all([
      this.bridge.governanceStore.listEntries(),
      this.bridge.governanceStore.listConflicts(),
    ]);

    const matchesFilter = (entry: { projectId?: string; scope: MemoryScope }) => {
      if (input?.projectId && entry.projectId !== input.projectId) return false;
      if (input?.scope && entry.scope !== input.scope) return false;
      return true;
    };

    const filteredEntries = allEntries.filter(matchesFilter);

    // 1. 过时候选
    const staleEntries = filteredEntries
      .filter((e) => e.status === "stale")
      .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt) || a.id.localeCompare(b.id));
    const allStaleItems: MemoryHygieneStaleItem[] = staleEntries.map((entry) => {
      const lastAccessMs = getEntryLastAccessMs(entry);
      const ageMs = nowMs - parseMs(entry.updatedAt);
      const noRecentAccess = nowMs - Math.max(lastAccessMs, parseMs(entry.createdAt)) >= EVENT_NO_ACCESS_MS;
      const suggestForget = !entry.pinned && (
        ageMs >= STALE_OBSOLETE_AGE_MS
        || entry.kind === "digest"
        || ((entry.staleChangedFiles?.length ?? 0) > 0 && noRecentAccess)
      );
      return {
        id: entry.id,
        uri: entry.uri,
        title: entry.title,
        version: entry.version,
        scope: entry.scope,
        pinned: entry.pinned,
        ...(entry.staleReason ? { staleReason: entry.staleReason } : {}),
        changedFilesCount: entry.staleChangedFiles?.length ?? 0,
        ...(lastAccessMs > 0 ? { lastAccessAt: new Date(lastAccessMs).toISOString() } : {}),
        suggestedAction: suggestForget ? "forget" : "refresh_baseline",
      };
    });

    // 2. 未决冲突
    const openConflicts = allConflicts
      .filter((c) => c.status === "open" && matchesFilter(c))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));

    // 3. 置顶健康度候选（严格按优先级去重，每条置顶最多产出 1 项提案）
    const activePinned = filteredEntries.filter((e) => e.status === "active" && e.pinned);
    const stalePinned = filteredEntries.filter((e) => e.status === "stale" && e.pinned);
    const allPinnedItems: MemoryHygienePinnedItem[] = [];
    const flaggedPinnedIds = new Set<string>();

    const textOf = (entry: MemoryEntryIndexRecord) => entry.overview?.trim() || entry.abstract;

    // 3a. 失效僵尸置顶
    for (const entry of stalePinned) {
      flaggedPinnedIds.add(entry.id);
      const staleDays = Math.max(0, Math.floor((nowMs - parseMs(entry.updatedAt)) / (24 * 60 * 60 * 1_000)));
      const currentChars = charLen(entry.compactAbstract ?? entry.abstract);
      allPinnedItems.push({
        id: entry.id,
        uri: entry.uri,
        title: entry.title,
        version: entry.version,
        scope: entry.scope,
        tier: entry.tier,
        issueType: "stale_pinned",
        reason: staleDays > 0
          ? `已失效 ${staleDays} 天，建议取消置顶转入普通记忆池`
          : "已标记失效，建议取消置顶转入普通记忆池",
        currentChars,
        estimatedSavedChars: currentChars,
        suggestedAction: "unpin",
      });
    }

    // 3b & 3c. 同作用域高重合重复 + 超软上限冷置顶
    const byScope = new Map<string, MemoryEntryIndexRecord[]>();
    for (const entry of activePinned) {
      const key = buildScopeBucketKey(entry.scope, {
        projectId: entry.projectId,
        groupId: entry.groupId,
        botId: entry.botId,
      });
      const list = byScope.get(key) ?? [];
      list.push(entry);
      byScope.set(key, list);
    }

    for (const group of byScope.values()) {
      const limited = group.slice(0, 60);
      for (let i = 0; i < limited.length; i += 1) {
        const a = limited[i]!;
        if (flaggedPinnedIds.has(a.id)) continue;
        const aBody = textOf(a);
        for (let j = i + 1; j < limited.length; j += 1) {
          const b = limited[j]!;
          if (flaggedPinnedIds.has(b.id)) continue;
          const bBody = textOf(b);
          if (!samePolarity(`${a.title}\n${aBody}`, `${b.title}\n${bBody}`)) continue;
          const sim = computePinnedDuplicateSimilarity(a, aBody, b, bBody);
          if (sim < PINNED_DUPLICATE_SIMILARITY_THRESHOLD) continue;
          const aScore = parseMs(a.updatedAt) + aBody.length;
          const bScore = parseMs(b.updatedAt) + bBody.length;
          const loser = aScore >= bScore ? b : a;
          const keeper = loser === b ? a : b;
          const currentChars = charLen(loser.compactAbstract ?? loser.abstract);
          flaggedPinnedIds.add(loser.id);
          allPinnedItems.push({
            id: loser.id,
            uri: loser.uri,
            title: loser.title,
            version: loser.version,
            scope: loser.scope,
            tier: loser.tier,
            issueType: "duplicate",
            reason: `与同作用域更完整置顶「${keeper.title}」高度重合，建议取消置顶`,
            currentChars,
            estimatedSavedChars: currentChars,
            suggestedAction: "unpin",
          });
          if (loser === a) break;
        }
      }

      const surviving = group.filter((e) => !flaggedPinnedIds.has(e.id));
      if (surviving.length > PINNED_SCOPE_SOFT_LIMIT) {
        const excess = surviving.length - PINNED_SCOPE_SOFT_LIMIT;
        const coldCandidates = surviving.filter((entry) => {
          const lastAccess = getPinnedLivenessAccessMs(entry);
          return (
            nowMs - Math.max(lastAccess, parseMs(entry.createdAt)) >= PINNED_COLD_NO_ACCESS_MS
            && nowMs - parseMs(entry.updatedAt) >= PINNED_COLD_NO_EDIT_MS
          );
        });
        coldCandidates.sort((a, b) => {
          const aIsL3 = a.tier === "L3_CONSTITUTION" ? 1 : 0;
          const bIsL3 = b.tier === "L3_CONSTITUTION" ? 1 : 0;
          if (aIsL3 !== bIsL3) return aIsL3 - bIsL3;
          const accDiff = getPinnedLivenessAccessMs(a) - getPinnedLivenessAccessMs(b);
          if (accDiff !== 0) return accDiff;
          return parseMs(a.updatedAt) - parseMs(b.updatedAt);
        });
        for (const cold of coldCandidates.slice(0, excess)) {
          const currentChars = charLen(cold.compactAbstract ?? cold.abstract);
          flaggedPinnedIds.add(cold.id);
          allPinnedItems.push({
            id: cold.id,
            uri: cold.uri,
            title: cold.title,
            version: cold.version,
            scope: cold.scope,
            tier: cold.tier,
            issueType: "over_limit_cold",
            reason: `同域置顶超上限（>${PINNED_SCOPE_SOFT_LIMIT}），且超 30 天未访问、14 天未编辑`,
            currentChars,
            estimatedSavedChars: currentChars,
            suggestedAction: "unpin",
          });
        }
      }
    }

    // 3d & 3e. 超长摘要精简（0-LLM 确定性预览，严格与 batchPinnedAction 共用 disk.body ?? overview ?? abstract 口径）与缺失触发范围补全
    for (const entry of activePinned) {
      if (flaggedPinnedIds.has(entry.id)) continue;
      const disk = await this.bridge.governanceStore.readEntryBody(entry.uri);
      const sourceText = disk?.body?.trim() ? disk.body.trim() : textOf(entry).trim();
      const sourceHash = sha256Hex(sourceText);
      const abstractChars = charLen(entry.abstract);
      const needsCompact =
        (abstractChars > COMPACT_ABSTRACT_TRIGGER_CHARS || charLen(sourceText) > COMPACT_BODY_TRIGGER_CHARS)
        && (!entry.compactAbstract || entry.compactAbstractSourceHash !== sourceHash);
      if (needsCompact) {
        const candidate = summarizePreservingConstraints(sourceText, COMPACT_ABSTRACT_MAX_CHARS);
        const check = candidate
          ? validateConstraintPreservation(sourceText, candidate)
          : { ok: false, missingAnchors: ["empty"] };
        if (candidate && check.ok) {
          const currentChars = Math.max(abstractChars, charLen(entry.compactAbstract ?? ""));
          const estimatedSavedChars = Math.max(0, currentChars - charLen(candidate));
          flaggedPinnedIds.add(entry.id);
          allPinnedItems.push({
            id: entry.id,
            uri: entry.uri,
            title: entry.title,
            version: entry.version,
            scope: entry.scope,
            tier: entry.tier,
            issueType: "overlong_abstract",
            reason: "置顶注入摘要偏长，可应用不丢失约束锚点的精简摘要（保留原文）",
            currentChars,
            estimatedSavedChars,
            suggestedAction: "compact_abstract",
            previewCompactAbstract: candidate.trim(),
          });
          continue;
        }
      }

      if (!entry.applicability) {
        const canonical = findRcodexCanonicalApplicability(entry.uri, entry.title);
        const inferred = canonical ?? inferApplicabilityFromPaths(entry);
        if (inferred) {
          const currentChars = charLen(entry.compactAbstract ?? entry.abstract);
          flaggedPinnedIds.add(entry.id);
          allPinnedItems.push({
            id: entry.id,
            uri: entry.uri,
            title: entry.title,
            version: entry.version,
            scope: entry.scope,
            tier: entry.tier,
            issueType: "missing_applicability",
            reason: canonical
              ? "可按内置路径规范补充按需触发范围，减少无关轮次注入"
              : "可按关联代码路径补充按需触发范围，减少无关轮次注入",
            currentChars,
            estimatedSavedChars: 0,
            suggestedAction: "add_applicability",
            previewApplicability: inferred,
          });
        }
      }
    }

    const staleItems = allStaleItems.slice(0, limit);
    const conflictItems = openConflicts.slice(0, limit);
    const pinnedItems = allPinnedItems.slice(0, limit);
    const estimatedSavedChars = allPinnedItems.reduce((sum, item) => sum + item.estimatedSavedChars, 0);

    return {
      ok: true,
      engineMode: this.bridge.getActiveEngineMode(),
      scannedAt,
      summary: {
        totalCandidates: allStaleItems.length + openConflicts.length + allPinnedItems.length,
        staleCount: allStaleItems.length,
        conflictCount: openConflicts.length,
        pinnedCount: allPinnedItems.length,
        estimatedSavedChars,
      },
      staleItems,
      conflictItems,
      pinnedItems,
    };
  }

  /**
   * 批量执行置顶治理提案：
   * - unpin：OV 模式严格先写远端再写本地，绝不删除正文；
   * - apply_compact：仅更新 compactAbstract + compactAbstractSourceHash，严禁覆盖原文；
   * - apply_applicability：更新触发范围；
   * - 版本冲突与校验失败单条跳过，不阻塞同批其余条目。
   */
  async batchPinnedAction(input: {
    action: MemoryBatchPinnedActionKind;
    items: MemoryBatchPinnedActionItem[];
  }): Promise<MemoryBatchPinnedActionResponse> {
    if (input.action !== "unpin" && input.action !== "apply_compact" && input.action !== "apply_applicability") {
      throw new MemoryGovernanceError("action 仅支持 unpin | apply_compact | apply_applicability", "memory_invalid_params", 400);
    }
    if (!Array.isArray(input.items) || input.items.length === 0 || input.items.length > 50) {
      throw new MemoryGovernanceError("单批置顶治理条目数必须在 1~50 之间", "batch_limit_exceeded", 400);
    }

    await this.bridge.governanceStore.ensureLoaded();
    const nowIso = new Date(this.now()).toISOString();
    const succeeded: MemoryBatchPinnedActionResponse["succeeded"] = [];
    const skipped: MemoryBatchPinnedActionResponse["skipped"] = [];

    for (const item of input.items) {
      const id = typeof item.id === "string" ? item.id.trim() : "";
      if (!id || typeof item.expectedVersion !== "number" || !Number.isSafeInteger(item.expectedVersion) || item.expectedVersion < 1) {
        skipped.push({ id: id || "(empty)", code: "invalid_item", message: "缺少合法的 id 或 expectedVersion" });
        continue;
      }

      const existing = await this.bridge.governanceStore.getEntryById(id);
      if (!existing) {
        skipped.push({ id, code: "not_found", message: "记忆条目不存在" });
        continue;
      }
      if (existing.version !== item.expectedVersion) {
        skipped.push({
          id,
          code: "version_conflict",
          message: "条目版本已变更，已跳过",
          currentVersion: existing.version,
        });
        continue;
      }

      const disk = await this.bridge.governanceStore.readEntryBody(existing.uri);
      const body = disk?.body?.trim() ? disk.body : (existing.overview ?? existing.abstract);

      if (input.action === "unpin") {
        const res = await this.bridge.pinnedAutoTuner.unpinEntryRemoteFirst(existing, body, nowIso);
        if (res.ok) {
          succeeded.push({ id, version: res.entry.version });
        } else {
          skipped.push({
            id,
            code: res.code,
            message: res.message,
            ...(res.code === "version_conflict" ? { currentVersion: existing.version } : {}),
          });
        }
        continue;
      }

      if (input.action === "apply_compact") {
        const compact = typeof item.compactAbstract === "string" ? item.compactAbstract.trim() : "";
        if (!compact) {
          skipped.push({ id, code: "invalid_item", message: "apply_compact 必须提供 compactAbstract" });
          continue;
        }
        const guard = validateConstraintPreservation(body, compact);
        if (!guard.ok) {
          skipped.push({
            id,
            code: "guard_rejected",
            message: `精简摘要未通过约束守护校验（缺失：${guard.missingAnchors.slice(0, 5).join("、")}）`,
          });
          continue;
        }
        try {
          const saved = await this.bridge.governanceStore.writeEntry(
            {
              ...existing,
              compactAbstract: compact,
              compactAbstractSourceHash: sha256Hex(body.trim()),
              version: existing.version + 1,
              updatedAt: nowIso,
            },
            body,
            existing.version,
          );
          succeeded.push({ id, version: saved.version });
        } catch (error) {
          const msg = error instanceof Error ? error.message : String(error);
          const isConflict = msg.includes("conflict") || msg.includes("version");
          skipped.push({
            id,
            code: isConflict ? "version_conflict" : "write_failed",
            message: isConflict ? "条目版本已变更，已跳过" : msg,
          });
        }
        continue;
      }

      // apply_applicability
      const rawApp = item.applicability;
      if (
        !rawApp
        || typeof rawApp !== "object"
        || Array.isArray(rawApp)
        || (rawApp.mode !== "always" && rawApp.mode !== "conditional")
      ) {
        skipped.push({ id, code: "invalid_item", message: "apply_applicability 必须提供合法的 applicability" });
        continue;
      }
      try {
        const saved = await this.bridge.governanceStore.writeEntry(
          {
            ...existing,
            applicability: rawApp,
            version: existing.version + 1,
            updatedAt: nowIso,
          },
          body,
          existing.version,
        );
        succeeded.push({ id, version: saved.version });
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        const isConflict = msg.includes("conflict") || msg.includes("version");
        skipped.push({
          id,
          code: isConflict ? "version_conflict" : "write_failed",
          message: isConflict ? "条目版本已变更，已跳过" : msg,
        });
      }
    }

    if (succeeded.length > 0) {
      this.bridge.invalidateSearchCache();
    }
    return {
      ok: true,
      action: input.action,
      succeeded,
      skipped,
    };
  }
}
