import type { MemoryHit } from "./memory-bridge-types.js";

/** 同作用域活跃置顶软上限：超出后仅自动平滑降级冷置顶，绝不强行删除。 */
export const PINNED_SCOPE_SOFT_LIMIT = 5;
/** 冷置顶判定：距上次命中/注入/读取（或创建）满 30 天。 */
export const PINNED_COLD_NO_ACCESS_MS = 30 * 24 * 60 * 60 * 1_000;
/** 冷置顶判定：距上次编辑满 14 天。 */
export const PINNED_COLD_NO_EDIT_MS = 14 * 24 * 60 * 60 * 1_000;
/** 失效（stale）僵尸置顶自动取消置顶阈值：持续失效满 7 天。 */
export const PINNED_STALE_DEMOTE_AGE_MS = 7 * 24 * 60 * 60 * 1_000;
/** 同作用域高重合旧置顶自动去重降级相似度阈值。 */
export const PINNED_DUPLICATE_SIMILARITY_THRESHOLD = 0.85;

/** 触发自动精简 compactAbstract 的长度阈值与目标上限。 */
export const COMPACT_ABSTRACT_TRIGGER_CHARS = 200;
export const COMPACT_BODY_TRIGGER_CHARS = 400;
export const COMPACT_ABSTRACT_MAX_CHARS = 200;
export const COMPACT_LLM_TARGET_CHARS = 180;

/** 后台轻量 LLM 每日预算、单轮调用上限与熔断阈值。 */
export const DAILY_HYGIENE_LLM_TOKEN_BUDGET = 8_000;
export const MAX_HYGIENE_LLM_CALLS_PER_RUN = 6;
export const MAX_HYGIENE_LLM_CONSECUTIVE_FAILURES = 3;

/** 审计日志 FIFO 上限。 */
export const AUTO_HYGIENE_AUDIT_MAX_ITEMS = 200;

/** 后台轻定时调度周期与启动延迟。 */
export const AUTO_HYGIENE_INTERVAL_MS = 6 * 60 * 60 * 1_000;
export const AUTO_HYGIENE_STARTUP_DELAY_MS = 30_000;

/** 过时记忆软归档单批硬上限与各类生命周期阈值。 */
export const MAX_AUTO_ARCHIVE_PER_RUN = 50;
export const EVENT_OBSOLETE_AGE_MS = 14 * 24 * 60 * 60 * 1_000;
export const EVENT_NO_ACCESS_MS = 7 * 24 * 60 * 60 * 1_000;
export const STALE_OBSOLETE_AGE_MS = 14 * 24 * 60 * 60 * 1_000;
export const COLD_OBSOLETE_AGE_MS = 45 * 24 * 60 * 60 * 1_000;

/** OV 远端清扫与检索防噪阈值。 */
export const OV_SCAN_MAX_FILES = 200;
export const OV_SCAN_TIMEOUT_MS = 5_000;
export const OV_OLD_EVENT_SCORE_FACTOR = 0.45;
export const OV_SAME_DAY_COLLAPSE_JACCARD = 0.65;

export type AutoHygieneEngineMode = "openviking_native" | "local_managed";
export type AutoHygieneTrigger = "scheduled" | "manual" | "dream";

export type AutoHygieneAuditAction =
  | "demote_cold"
  | "demote_duplicate"
  | "demote_stale"
  | "add_applicability"
  | "compact_abstract";

export interface AutoHygieneAuditEntry {
  id: string;
  at: string;
  engineMode: AutoHygieneEngineMode;
  action: AutoHygieneAuditAction;
  entryId: string;
  uri: string;
  title: string;
  reason: string;
  beforeAbstractPreview?: string;
  afterAbstractPreview?: string;
}

export interface PinnedTuneReport {
  scannedPinned: number;
  demotedColdCount: number;
  demotedDuplicateCount: number;
  demotedStaleCount: number;
  addedApplicabilityCount: number;
  compactedAbstractCount: number;
  skippedRemoteUnavailable: number;
  rejectedByGuardCount: number;
  llmCalls: number;
  llmTokensUsed: number;
}

export interface ObsoleteSweepReport {
  engineMode: AutoHygieneEngineMode;
  scannedCount: number;
  archivedCount: number;
  archivedByCategory: {
    event: number;
    stale: number;
    cold: number;
  };
  skippedCount: number;
}

export interface AutoHygieneRunReport {
  trigger: AutoHygieneTrigger;
  engineMode: AutoHygieneEngineMode;
  startedAt: string;
  finishedAt: string;
  pinned: PinnedTuneReport;
  obsolete: ObsoleteSweepReport;
}

export interface AutoHygieneStatusSummary {
  lastRunAt?: string;
  lastDemotedPinnedCount: number;
  lastCompactedPinnedCount: number;
  lastArchivedObsoleteCount: number;
}

export interface RemoteRecallNoiseDefenseOptions {
  query: string;
  nowMs?: number;
  isHiddenUri?: (uri: string) => boolean;
  /** 仅用于测试或自定义降权系数，默认 0.45 */
  oldEventScoreFactor?: number;
  /** 同日高重合折叠 Jaccard 阈值，默认 0.65 */
  sameDayCollapseThreshold?: number;
}

export type RemoteRecallDefenseHit = MemoryHit;
