import path from "node:path";
import type { SessionTimelineEntry } from "../session-history.js";
import type { DeliverablePublicView } from "./deliverables-index.js";
import {
  capMessageDeliverableRefs,
  OFFICE_TURN_COLLECT_TIMEOUT_MS,
  stripPathsForUser,
  type MessageDeliverableRef,
} from "./office-types.js";

const DEFAULT_DEDUPE_TTL_MS = 30_000;
const DEFAULT_DEDUPE_MAX_ENTRIES = 512;

/**
 * 办公产物回合采集有界去重器（按 turnKey 幂等）：
 * 统一供 TaskBotService / BotGroupService 与 index.ts sessionManager.onSessionEvent 共享，
 * 避免同一回合重复扫盘登记。
 */
export class OfficeCollectDedupeTracker {
  private readonly entries = new Map<string, number>();
  private readonly ttlMs: number;
  private readonly maxEntries: number;

  constructor(options?: { ttlMs?: number; maxEntries?: number }) {
    this.ttlMs = Math.max(1_000, options?.ttlMs ?? DEFAULT_DEDUPE_TTL_MS);
    this.maxEntries = Math.max(16, options?.maxEntries ?? DEFAULT_DEDUPE_MAX_ENTRIES);
  }

  /** 若 turnKey 尚未在 TTL 内被认领，则标记并返回 true；否则返回 false。 */
  claim(turnKey: string, nowMs = Date.now()): boolean {
    const key = turnKey.trim();
    if (!key) return false;
    if (this.entries.size >= this.maxEntries) {
      for (const [k, ts] of this.entries) {
        if (nowMs - ts >= this.ttlMs) this.entries.delete(k);
      }
      if (this.entries.size >= this.maxEntries) {
        const oldestKey = this.entries.keys().next().value;
        if (oldestKey !== undefined) this.entries.delete(oldestKey);
      }
    }
    const prev = this.entries.get(key);
    if (prev !== undefined && nowMs - prev < this.ttlMs) {
      return false;
    }
    this.entries.set(key, nowMs);
    return true;
  }

  /** 主动检查是否已被认领（不修改状态）。 */
  has(turnKey: string, nowMs = Date.now()): boolean {
    const prev = this.entries.get(turnKey.trim());
    return prev !== undefined && nowMs - prev < this.ttlMs;
  }
}

/** Gateway 进程内共享去重实例，确保单聊/群收口钩子与全局会话事件监听不重复采集。 */
export const sharedOfficeCollectDedupe = new OfficeCollectDedupeTracker();

export function toMessageDeliverableRef(
  view: DeliverablePublicView,
  options?: { isPrecisionRevised?: boolean; thumbReady?: boolean },
): MessageDeliverableRef {
  const rawName = view.fileName?.trim() || view.displayTitle || "未命名文件";
  const safeFileName = path.basename(rawName.replace(/\\/g, "/")).replace(/[\r\n\x00]/g, "").trim() || "未命名文件";
  const safeTitle = stripPathsForUser(view.displayTitle || safeFileName).slice(0, 120) || safeFileName;
  const category =
    view.category === "sheet" || view.category === "ppt" || view.category === "pdf" || view.category === "image"
      ? view.category
      : "doc";
  return {
    artifactId: view.artifactId,
    versionGroupId: view.versionGroupId,
    versionNum: view.versionNum,
    displayTitle: safeTitle,
    fileName: safeFileName,
    category,
    ext: view.ext.replace(/^\./, "").toLowerCase(),
    sizeBytes: view.sizeBytes,
    ...(options?.isPrecisionRevised ? { isPrecisionRevised: true } : {}),
    ...(options?.thumbReady ? { thumbReady: true } : {}),
  };
}

/** 从会话最近事件中倒序提取本回合非删除变更路径（供 O(k) 精准采集）。 */
export function extractChangedPathsFromTurnEvents(
  entries: readonly SessionTimelineEntry[],
  turnId?: string,
): string[] {
  const changedPaths: string[] = [];
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const msg = entries[i]?.message;
    if (!msg || msg.type !== "session-output") continue;
    const map = msg.payload.jsonPayload?.turnFileChanges as
      | Record<string, { files?: Array<{ path?: string; status?: string }> }>
      | undefined;
    if (!map || typeof map !== "object") continue;
    const values = Object.values(map);
    const bucket = (turnId && map[turnId]) || values[values.length - 1];
    for (const f of bucket?.files ?? []) {
      if (f.path && f.status !== "deleted") changedPaths.push(f.path);
    }
    if (changedPaths.length > 0) break;
  }
  return changedPaths;
}

export interface BoundedCollectResult {
  timedOut: boolean;
  deliverables: MessageDeliverableRef[];
  truncated: boolean;
  /** 仅当 timedOut === true 时返回，供调用方异步回填消息并广播 SSE。 */
  pendingPromise?: Promise<{ deliverables: MessageDeliverableRef[]; truncated: boolean }>;
}

/**
 * 1500ms 有界同步采集（热路径严禁调用 LibreOffice/Poppler）：
 * - 命中窗口：直接返回映射并截断至 10 条的 MessageDeliverableRef[] 随助手消息原子落盘；
 * - 超时兜底：立即返回 timedOut=true，绝不阻塞消息落盘；调用方可挂接 pendingPromise 异步回填。
 */
export async function collectDeliverablesBounded(options: {
  collector: () => Promise<DeliverablePublicView[]>;
  timeoutMs?: number;
  isPrecisionRevised?: boolean;
}): Promise<BoundedCollectResult> {
  const timeoutMs = Math.max(50, options.timeoutMs ?? OFFICE_TURN_COLLECT_TIMEOUT_MS);

  const mappedPromise = Promise.resolve()
    .then(() => options.collector())
    .then((views) => {
      const rawRefs = views.map((v) =>
        toMessageDeliverableRef(v, { isPrecisionRevised: options.isPrecisionRevised }),
      );
      return capMessageDeliverableRefs(rawRefs);
    })
    .catch(() => ({ deliverables: [] as MessageDeliverableRef[], truncated: false }));

  let timer: NodeJS.Timeout | undefined;
  const timeoutMarker = Symbol("office-collect-timeout");
  const timeoutPromise = new Promise<typeof timeoutMarker>((resolve) => {
    timer = setTimeout(() => resolve(timeoutMarker), timeoutMs);
    timer.unref?.();
  });

  try {
    const raced = await Promise.race([mappedPromise, timeoutPromise]);
    if (raced === timeoutMarker) {
      return {
        timedOut: true,
        deliverables: [],
        truncated: false,
        pendingPromise: mappedPromise,
      };
    }
    return {
      timedOut: false,
      deliverables: raced.deliverables,
      truncated: raced.truncated,
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
