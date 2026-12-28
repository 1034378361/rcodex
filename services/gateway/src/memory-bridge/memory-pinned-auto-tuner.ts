import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { callLightweightProvider } from "../lightweight-llm-client.js";
import type { TaskBotCuratorProviderAccess } from "../taskbot-memory-curator.js";
import type { LightweightLlmUsageRecord } from "../usage-ledger.js";
import {
  resolveDistillModelTarget,
  type DistillAutoRouteSettings,
} from "./memory-batch-distiller.js";
import {
  buildMemoryTags,
  formatMemoryMarkdownWithFrontmatter,
} from "./memory-bridge-types.js";
import { summarizePreservingConstraints } from "./memory-context-assembler.js";
import {
  buildScopeBucketKey,
  computeMemorySemanticSimilarity,
  jaccardSimilarity,
  sha256Hex,
  tokenizeForFingerprint,
} from "./memory-fingerprint.js";
import {
  isShallowDirectoryPath,
  toFrontmatterMeta,
  type MemoryGovernanceStore,
} from "./memory-governance-store.js";
import type {
  MemoryEntryIndexRecord,
  MemoryRuleApplicability,
  MemoryRulePlatform,
} from "./memory-governance-types.js";
import { findRcodexCanonicalApplicability } from "./memory-rule-applicability.js";
import type { OpenVikingClient } from "./openviking-client.js";
import type { OpenVikingEntryState } from "./openviking-entry-state.js";
import {
  AUTO_HYGIENE_AUDIT_MAX_ITEMS,
  COMPACT_ABSTRACT_MAX_CHARS,
  COMPACT_ABSTRACT_TRIGGER_CHARS,
  COMPACT_BODY_TRIGGER_CHARS,
  COMPACT_LLM_TARGET_CHARS,
  DAILY_HYGIENE_LLM_TOKEN_BUDGET,
  MAX_HYGIENE_LLM_CALLS_PER_RUN,
  MAX_HYGIENE_LLM_CONSECUTIVE_FAILURES,
  PINNED_COLD_NO_ACCESS_MS,
  PINNED_COLD_NO_EDIT_MS,
  PINNED_DUPLICATE_SIMILARITY_THRESHOLD,
  PINNED_SCOPE_SOFT_LIMIT,
  PINNED_STALE_DEMOTE_AGE_MS,
  type AutoHygieneAuditEntry,
  type AutoHygieneEngineMode,
  type PinnedTuneReport,
} from "./memory-auto-hygiene-types.js";

const AUDIT_FILE_NAME = "auto-hygiene-audit.json";
const MAX_PAIRWISE_PER_SCOPE = 60;

const NEGATIVE_POLARITY_RE =
  /(?:禁止|严禁|不得|不可|不要|切勿|不能|绝不|不再|must\s+not|never|do\s+not|don't|forbid)/i;
const CONSTRAINT_ANCHOR_RE =
  /(?:禁止|严禁|不得|不可|不要|切勿|不能|绝不|不再|必须|务必|仅允许|只能|must\s+not|never|do\s+not|don't|forbid)/gi;
const REPO_PATH_RE =
  /(?:apps|services|scripts|docs|deploy|packages)\/[a-zA-Z0-9._/-]+/g;
const VERSION_OR_ABI_RE =
  /\b(?:arm64-v8a|armeabi-v7a|x86_64|x86|v\d+(?:\.\d+)+|v[1-9]\b|L[123]_[A-Z]+)\b/g;

function parseIsoMs(iso?: string): number {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

export function getEntryLastAccessMs(entry: MemoryEntryIndexRecord): number {
  return Math.max(
    parseIsoMs(entry.lastHitAt),
    parseIsoMs(entry.lastInjectedAt),
    parseIsoMs(entry.lastReadAt),
    0,
  );
}

/**
 * 冷置顶判活时间：
 * - 未配置 applicability 或 mode === "always" 的置顶每轮无条件强注入，严禁计入 lastInjectedAt（防止永生盲区）；
 * - 仅 applicability.mode === "conditional"（命中真实条件才注入）保留 lastInjectedAt 作为活跃信号。
 */
export function getPinnedLivenessAccessMs(entry: MemoryEntryIndexRecord): number {
  if (entry.applicability?.mode === "conditional") {
    return getEntryLastAccessMs(entry);
  }
  return Math.max(parseIsoMs(entry.lastHitAt), parseIsoMs(entry.lastReadAt), 0);
}

function charLen(text: string): number {
  return [...text].length;
}

function previewText(text: string, max = 80): string {
  const clean = text.replace(/\s+/g, " ").trim();
  const chars = [...clean];
  return chars.length <= max ? clean : `${chars.slice(0, max - 1).join("")}…`;
}

function extractUniqueMatches(text: string, re: RegExp): string[] {
  const out = new Set<string>();
  const cloned = new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`);
  for (const m of text.matchAll(cloned)) {
    const val = (m[0] ?? "").trim();
    if (val) out.add(val.toLowerCase());
  }
  return [...out];
}

/**
 * 强约束词、仓库路径与关键版本号/常量守护校验：
 * 任何候选压缩摘要只要丢失原文中的约束锚点，一律拒绝写入，确保置顶铁律不失真。
 */
export function validateConstraintPreservation(
  body: string,
  candidate: string,
): { ok: boolean; missingAnchors: string[] } {
  const trimmed = candidate.trim();
  if (!trimmed || charLen(trimmed) > COMPACT_ABSTRACT_MAX_CHARS) {
    return { ok: false, missingAnchors: ["length_out_of_bounds"] };
  }
  const lowerCandidate = trimmed.toLowerCase();
  const missing: string[] = [];

  for (const word of extractUniqueMatches(body, CONSTRAINT_ANCHOR_RE)) {
    if (!lowerCandidate.includes(word)) {
      missing.push(word);
    }
  }
  for (const repoPath of extractUniqueMatches(body, REPO_PATH_RE)) {
    const cleanPath = repoPath.replace(/[.,;:!?)'"`]+$/, "");
    if (cleanPath && !lowerCandidate.includes(cleanPath)) {
      missing.push(cleanPath);
    }
  }
  for (const token of extractUniqueMatches(body, VERSION_OR_ABI_RE)) {
    if (!lowerCandidate.includes(token)) {
      missing.push(token);
    }
  }
  return { ok: missing.length === 0, missingAnchors: missing };
}

export function inferApplicabilityFromPaths(entry: MemoryEntryIndexRecord): MemoryRuleApplicability | undefined {
  const concrete = entry.relatedPaths
    .map((p) => p.trim().replace(/^\/+/, ""))
    .filter((p) => p.length > 0 && !isShallowDirectoryPath(p));
  if (concrete.length === 0) return undefined;

  const platforms = new Set<MemoryRulePlatform>();
  const keywords = new Set<string>();
  for (const p of concrete) {
    if (p.startsWith("apps/mobile/android/")) platforms.add("android");
    else if (p.startsWith("apps/mobile/ios/")) platforms.add("ios");
    else if (p.startsWith("apps/mobile/")) platforms.add("mobile");
    else if (p.startsWith("apps/console/")) platforms.add("console");
    else if (p.startsWith("services/gateway/")) platforms.add("gateway");
    const base = path.basename(p).replace(/\.[^.]+$/, "");
    if (base.length >= 4) keywords.add(base.toLowerCase());
  }
  return {
    mode: "conditional",
    pathPrefixes: concrete.slice(0, 6),
    ...(platforms.size > 0 ? { platforms: [...platforms] } : {}),
    ...(keywords.size > 0 ? { keywords: [...keywords].slice(0, 6) } : {}),
  };
}

export function computePinnedDuplicateSimilarity(
  a: MemoryEntryIndexRecord,
  aBody: string,
  b: MemoryEntryIndexRecord,
  bBody: string,
): number {
  const textA = `${a.title}\n${aBody}`;
  const textB = `${b.title}\n${bBody}`;
  const sem = computeMemorySemanticSimilarity(textA, textB);
  const tokA = tokenizeForFingerprint(textA);
  const tokB = tokenizeForFingerprint(textB);
  const jac = jaccardSimilarity(tokA, tokB);
  let pathBonus = 0;
  if (a.relatedPaths.length > 0 && b.relatedPaths.length > 0) {
    const setB = new Set(b.relatedPaths.map((p) => p.toLowerCase()));
    const overlap = a.relatedPaths.filter((p) => setB.has(p.toLowerCase())).length;
    const union = new Set([...a.relatedPaths, ...b.relatedPaths].map((p) => p.toLowerCase())).size;
    if (union > 0) pathBonus = (overlap / union) * 0.15;
  }
  return Math.min(1, Math.max(sem, jac) + pathBonus);
}

export function samePolarity(aText: string, bText: string): boolean {
  return NEGATIVE_POLARITY_RE.test(aText) === NEGATIVE_POLARITY_RE.test(bText);
}

async function atomicWriteJson(filePath: string, data: unknown): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const tmp = `${filePath}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600, flag: "wx" });
    await fs.rename(tmp, filePath);
  } finally {
    await fs.rm(tmp, { force: true }).catch(() => undefined);
  }
}

export interface MemoryPinnedAutoTunerOptions {
  governanceStore: MemoryGovernanceStore;
  client: OpenVikingClient;
  getEngineMode: () => AutoHygieneEngineMode;
  remoteReady: () => boolean;
  canAccessRemoteUri: (uri: string) => boolean;
  entryState?: OpenVikingEntryState;
  providers?: TaskBotCuratorProviderAccess;
  getDistillSettings?: () => Promise<DistillAutoRouteSettings | undefined>;
  fetchImpl?: typeof fetch;
  onLlmUsage?: (record: LightweightLlmUsageRecord) => void;
  invalidateSearchCache: () => void;
  onLog?: (message: string) => void;
  now?: () => number;
}

export class MemoryPinnedAutoTuner {
  private readonly auditPath: string;
  private dailyBudgetDayKey = "";
  private dailyTokensUsed = 0;
  private consecutiveLlmFailures = 0;

  constructor(private readonly opts: MemoryPinnedAutoTunerOptions) {
    this.auditPath = path.join(opts.governanceStore.cacheRootDir, AUDIT_FILE_NAME);
  }

  private nowMs(): number {
    return this.opts.now ? this.opts.now() : Date.now();
  }

  private resetDailyBudgetIfNeeded(nowMs: number): void {
    const dayKey = new Date(nowMs).toISOString().slice(0, 10);
    if (dayKey !== this.dailyBudgetDayKey) {
      this.dailyBudgetDayKey = dayKey;
      this.dailyTokensUsed = 0;
      this.consecutiveLlmFailures = 0;
    }
  }

  async getAuditEntries(): Promise<AutoHygieneAuditEntry[]> {
    try {
      const raw = await fs.readFile(this.auditPath, "utf8");
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as AutoHygieneAuditEntry[]) : [];
    } catch {
      return [];
    }
  }

  /**
   * 同步单条置顶条目降级（供交互式批量治理复用 OV 先远端后本地保底契约）。
   */
  async unpinEntryRemoteFirst(
    entry: MemoryEntryIndexRecord,
    body: string,
    nowIso: string,
  ): Promise<
    | { ok: true; entry: MemoryEntryIndexRecord }
    | { ok: false; code: "remote_unavailable" | "version_conflict" | "write_failed"; message: string }
  > {
    const engineMode = this.opts.getEngineMode();
    const nextRecord: MemoryEntryIndexRecord = {
      ...entry,
      pinned: false,
      version: entry.version + 1,
      updatedAt: nowIso,
    };
    if (engineMode === "openviking_native") {
      if (!this.opts.remoteReady() || !this.opts.canAccessRemoteUri(entry.uri)) {
        return { ok: false, code: "remote_unavailable", message: "OpenViking 远端暂不可用，已保留置顶状态" };
      }
      try {
        const meta = toFrontmatterMeta(nextRecord);
        const markdown = formatMemoryMarkdownWithFrontmatter(meta, nextRecord.title, body);
        await this.opts.client.writeContent({
          uri: entry.uri,
          content: markdown,
          mode: "replace",
          wait: false,
          tags: buildMemoryTags(meta),
          tagMode: "replace",
        });
      } catch (error) {
        return {
          ok: false,
          code: "remote_unavailable",
          message: `OpenViking 写入失败，已保留置顶：${error instanceof Error ? error.message : String(error)}`,
        };
      }
    }
    try {
      const stored = await this.opts.governanceStore.writeEntry(nextRecord, body, entry.version);
      if (engineMode === "openviking_native" && this.opts.entryState) {
        await this.opts.entryState.write(stored.uri, stored).catch(() => undefined);
      }
      return { ok: true, entry: stored };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      const isConflict = msg.includes("conflict") || msg.includes("version");
      return {
        ok: false,
        code: isConflict ? "version_conflict" : "write_failed",
        message: isConflict ? "条目版本已变更，已跳过" : msg,
      };
    }
  }

  private async appendAuditEntries(entries: AutoHygieneAuditEntry[]): Promise<void> {
    if (entries.length === 0) return;
    const existing = await this.getAuditEntries();
    const merged = [...existing, ...entries].slice(-AUTO_HYGIENE_AUDIT_MAX_ITEMS);
    await atomicWriteJson(this.auditPath, merged);
  }

  async tunePinnedEntries(): Promise<PinnedTuneReport> {
    await this.opts.governanceStore.ensureLoaded();
    const nowMs = this.nowMs();
    const nowIso = new Date(nowMs).toISOString();
    const engineMode = this.opts.getEngineMode();
    this.resetDailyBudgetIfNeeded(nowMs);

    const report: PinnedTuneReport = {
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
    };

    const allEntries = await this.opts.governanceStore.listEntries();
    const activePinned = allEntries.filter((e) => e.status === "active" && e.pinned);
    const stalePinned = allEntries.filter((e) => e.status === "stale" && e.pinned);
    report.scannedPinned = activePinned.length + stalePinned.length;
    if (report.scannedPinned === 0) return report;

    const bodies = new Map<string, string>();
    for (const entry of [...activePinned, ...stalePinned]) {
      const disk = await this.opts.governanceStore.readEntryBody(entry.uri);
      bodies.set(entry.id, disk?.body?.trim() || entry.overview || entry.abstract || "");
    }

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

    const demoteTargets = new Map<
      string,
      { entry: MemoryEntryIndexRecord; action: "demote_duplicate" | "demote_cold" | "demote_stale"; reason: string }
    >();
    const audits: AutoHygieneAuditEntry[] = [];

    // 0. 纳管持续失效满 7 天的 stale 僵尸置顶（不受 5 条软上限限制，平滑取消置顶回普通池）
    for (const entry of stalePinned) {
      if (nowMs - parseIsoMs(entry.updatedAt) >= PINNED_STALE_DEMOTE_AGE_MS) {
        demoteTargets.set(entry.id, {
          entry,
          action: "demote_stale",
          reason: "已失效超过 7 天，已自动取消置顶并转入普通记忆池",
        });
      }
    }

    for (const group of byScope.values()) {
      // 1. 高重合旧置顶自动去重降级
      const limited = group.slice(0, MAX_PAIRWISE_PER_SCOPE);
      for (let i = 0; i < limited.length; i += 1) {
        const a = limited[i]!;
        if (demoteTargets.has(a.id)) continue;
        const aBody = bodies.get(a.id) ?? "";
        for (let j = i + 1; j < limited.length; j += 1) {
          const b = limited[j]!;
          if (demoteTargets.has(b.id)) continue;
          const bBody = bodies.get(b.id) ?? "";
          if (!samePolarity(`${a.title}\n${aBody}`, `${b.title}\n${bBody}`)) continue;
          const sim = computePinnedDuplicateSimilarity(a, aBody, b, bBody);
          if (sim < PINNED_DUPLICATE_SIMILARITY_THRESHOLD) continue;
          const aScore = parseIsoMs(a.updatedAt) + aBody.length;
          const bScore = parseIsoMs(b.updatedAt) + bBody.length;
          const loser = aScore >= bScore ? b : a;
          const keeper = loser === b ? a : b;
          demoteTargets.set(loser.id, {
            entry: loser,
            action: "demote_duplicate",
            reason: `与更完整的同作用域置顶「${keeper.title}」高度重合，已自动转入普通记忆池`,
          });
          if (loser === a) break;
        }
      }

      // 2. 超软上限（>5条）冷置顶平滑降级
      const surviving = group.filter((e) => !demoteTargets.has(e.id));
      if (surviving.length > PINNED_SCOPE_SOFT_LIMIT) {
        const excess = surviving.length - PINNED_SCOPE_SOFT_LIMIT;
        const coldCandidates = surviving.filter((entry) => {
          const lastAccess = getPinnedLivenessAccessMs(entry);
          const created = parseIsoMs(entry.createdAt);
          const updated = parseIsoMs(entry.updatedAt);
          return (
            nowMs - Math.max(lastAccess, created) >= PINNED_COLD_NO_ACCESS_MS
            && nowMs - updated >= PINNED_COLD_NO_EDIT_MS
          );
        });
        coldCandidates.sort((a, b) => {
          // 非 L3 普通冷置顶始终优先于宪法级降级；同级再按最久未访问与最久未改升序排列。
          const aIsL3 = a.tier === "L3_CONSTITUTION" ? 1 : 0;
          const bIsL3 = b.tier === "L3_CONSTITUTION" ? 1 : 0;
          if (aIsL3 !== bIsL3) return aIsL3 - bIsL3;
          const accDiff = getPinnedLivenessAccessMs(a) - getPinnedLivenessAccessMs(b);
          if (accDiff !== 0) return accDiff;
          return parseIsoMs(a.updatedAt) - parseIsoMs(b.updatedAt);
        });
        for (const cold of coldCandidates.slice(0, excess)) {
          demoteTargets.set(cold.id, {
            entry: cold,
            action: "demote_cold",
            reason: "超过 30 天未使用且 14 天未修改，已自动降级回普通记忆池",
          });
        }
      }
    }

    let mutated = false;
    const demotedIds = new Set<string>();

    // 执行降级（OV 模式严格先写远端确认成功再取消本地置顶）
    for (const target of demoteTargets.values()) {
      const { entry, action, reason } = target;
      const body = bodies.get(entry.id) ?? "";
      const nextRecord: MemoryEntryIndexRecord = {
        ...entry,
        pinned: false,
        version: entry.version + 1,
        updatedAt: nowIso,
      };
      if (engineMode === "openviking_native") {
        if (!this.opts.remoteReady() || !this.opts.canAccessRemoteUri(entry.uri)) {
          report.skippedRemoteUnavailable += 1;
          continue;
        }
        try {
          const meta = toFrontmatterMeta(nextRecord);
          const markdown = formatMemoryMarkdownWithFrontmatter(meta, nextRecord.title, body);
          await this.opts.client.writeContent({
            uri: entry.uri,
            content: markdown,
            mode: "replace",
            wait: false,
            tags: buildMemoryTags(meta),
            tagMode: "replace",
          });
        } catch (error) {
          report.skippedRemoteUnavailable += 1;
          this.opts.onLog?.(
            `[memory-pinned-auto-tuner] OV 写入失败，保留置顶 ${entry.uri}: ${error instanceof Error ? error.message : String(error)}`,
          );
          continue;
        }
      }
      try {
        const stored = await this.opts.governanceStore.writeEntry(nextRecord, body, entry.version);
        if (engineMode === "openviking_native" && this.opts.entryState) {
          await this.opts.entryState.write(stored.uri, stored).catch(() => undefined);
        }
        demotedIds.add(entry.id);
        mutated = true;
        if (action === "demote_duplicate") report.demotedDuplicateCount += 1;
        else if (action === "demote_stale") report.demotedStaleCount += 1;
        else report.demotedColdCount += 1;
        audits.push({
          id: `hyg_${randomUUID().slice(0, 8)}`,
          at: nowIso,
          engineMode,
          action,
          entryId: entry.id,
          uri: entry.uri,
          title: entry.title,
          reason,
        });
      } catch (error) {
        this.opts.onLog?.(
          `[memory-pinned-auto-tuner] 本地降级写回冲突跳过 ${entry.uri}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    // 3 & 4. 留存活跃置顶自动补 applicability 与 compactAbstract
    for (const entry of activePinned) {
      if (demotedIds.has(entry.id)) continue;
      const body = bodies.get(entry.id) ?? "";
      let latest = (await this.opts.governanceStore.getEntryById(entry.id)) ?? entry;
      if (!latest.pinned || latest.status !== "active") continue;

      // 自动补 applicability
      if (!latest.applicability) {
        const canonical = findRcodexCanonicalApplicability(latest.uri, latest.title);
        const inferred = canonical ?? inferApplicabilityFromPaths(latest);
        if (inferred) {
          try {
            latest = await this.opts.governanceStore.writeEntry(
              { ...latest, applicability: inferred, version: latest.version + 1, updatedAt: nowIso },
              body,
              latest.version,
            );
            mutated = true;
            report.addedApplicabilityCount += 1;
            audits.push({
              id: `hyg_${randomUUID().slice(0, 8)}`,
              at: nowIso,
              engineMode,
              action: "add_applicability",
              entryId: latest.id,
              uri: latest.uri,
              title: latest.title,
              reason: canonical ? "已按内置路径规范自动补充触发范围" : "已按关联代码路径自动补充触发范围",
            });
          } catch {
            // 并发版本冲突时保守跳过
          }
        }
      }

      // 自动精简 compactAbstract（原始 body 不动 + 约束词/路径/版本号守护）
      const bodyHash = sha256Hex(body.trim());
      const needsCompact =
        (charLen(latest.abstract) > COMPACT_ABSTRACT_TRIGGER_CHARS
          || charLen(body) > COMPACT_BODY_TRIGGER_CHARS)
        && latest.compactAbstractSourceHash !== bodyHash;

      if (needsCompact) {
        let candidate = summarizePreservingConstraints(body, COMPACT_ABSTRACT_MAX_CHARS);
        let check = candidate ? validateConstraintPreservation(body, candidate) : { ok: false, missingAnchors: ["empty"] };

        if (!check.ok) {
          const llmCandidate = await this.tryCompactWithLlm(latest.title, body, report);
          if (llmCandidate) {
            candidate = llmCandidate;
            check = validateConstraintPreservation(body, candidate);
          }
        }

        if (candidate && check.ok) {
          const beforePreview = previewText(latest.abstract);
          try {
            latest = await this.opts.governanceStore.writeEntry(
              {
                ...latest,
                compactAbstract: candidate.trim(),
                compactAbstractSourceHash: bodyHash,
                version: latest.version + 1,
                updatedAt: nowIso,
              },
              body,
              latest.version,
            );
            mutated = true;
            report.compactedAbstractCount += 1;
            audits.push({
              id: `hyg_${randomUUID().slice(0, 8)}`,
              at: nowIso,
              engineMode,
              action: "compact_abstract",
              entryId: latest.id,
              uri: latest.uri,
              title: latest.title,
              reason: "已生成不丢失约束条件的精简注入摘要（原始正文未改动）",
              beforeAbstractPreview: beforePreview,
              afterAbstractPreview: previewText(candidate),
            });
          } catch {
            // 并发冲突时跳过
          }
        } else {
          report.rejectedByGuardCount += 1;
        }
      }
    }

    if (audits.length > 0) {
      await this.appendAuditEntries(audits).catch(() => undefined);
    }
    if (mutated) {
      this.opts.invalidateSearchCache();
    }
    return report;
  }

  private async tryCompactWithLlm(
    title: string,
    body: string,
    report: PinnedTuneReport,
  ): Promise<string | null> {
    if (!this.opts.providers) return null;
    if (report.llmCalls >= MAX_HYGIENE_LLM_CALLS_PER_RUN) return null;
    if (this.dailyTokensUsed >= DAILY_HYGIENE_LLM_TOKEN_BUDGET) return null;
    if (this.consecutiveLlmFailures >= MAX_HYGIENE_LLM_CONSECUTIVE_FAILURES) return null;

    const settings = await this.opts.getDistillSettings?.().catch(() => undefined);
    const target = resolveDistillModelTarget(this.opts.providers, settings);
    if (!target) return null;

    report.llmCalls += 1;
    try {
      const resp = await callLightweightProvider({
        telemetry: {
          sourceType: "memory",
          operation: "memory_auto_hygiene",
          sourceLabel: "记忆自动治理",
          locationDetail: "记忆系统 · 置顶摘要精简",
        },
        provider: target.provider,
        model: target.model,
        reasoningEffort: target.reasoningEffort,
        instructions:
          `你是记忆摘要压缩器。将给定规则压缩为不超过 ${COMPACT_LLM_TARGET_CHARS} 字的单段中文摘要，必须完整保留所有否定/强制词（禁止/严禁/不得/必须等）、代码路径与版本号，只输出摘要纯文本。`,
        userPrompt: `标题：${title}\n正文：\n${body.slice(0, 2_000)}`,
        signal: AbortSignal.timeout(12_000),
        maxTokens: 220,
        temperature: 0.1,
        fetchImpl: this.opts.fetchImpl,
      });
      this.consecutiveLlmFailures = 0;
      const tokens = resp.usage?.totalTokens ?? 0;
      this.dailyTokensUsed += tokens;
      report.llmTokensUsed += tokens;
      if (this.opts.onLlmUsage && resp.usage) {
        this.opts.onLlmUsage({
          channel: "memory-distill",
          providerId: resp.meta.providerId,
          providerName: resp.meta.providerName,
          providerType: resp.meta.providerType,
          model: resp.meta.model,
          usage: resp.usage,
        });
      }
      return resp.text.trim() || null;
    } catch {
      this.consecutiveLlmFailures += 1;
      return null;
    }
  }
}
