export const PET_WINDOW_WIDTH = 440;
export const PET_WINDOW_HEIGHT = 300;
export const PET_DEFAULT_EDGE_MARGIN = 24;

export const DESKTOP_PET_DIMENSIONS = Object.freeze({
  square: Object.freeze({
    sm: Object.freeze({ width: 96, height: 96 }),
    md: Object.freeze({ width: 128, height: 128 }),
    lg: Object.freeze({ width: 160, height: 160 }),
  }),
  landscape: Object.freeze({
    sm: Object.freeze({ width: 144, height: 81 }),
    md: Object.freeze({ width: 184, height: 104 }),
    lg: Object.freeze({ width: 224, height: 126 }),
  }),
  portrait: Object.freeze({
    sm: Object.freeze({ width: 96, height: 128 }),
    md: Object.freeze({ width: 126, height: 168 }),
    lg: Object.freeze({ width: 156, height: 208 }),
  }),
});

export function resolveDesktopPetDimensions(size = "md", aspectRatio = "landscape") {
  const ratioGroup = DESKTOP_PET_DIMENSIONS[aspectRatio] || DESKTOP_PET_DIMENSIONS.landscape;
  return ratioGroup[size] || ratioGroup.md;
}

function getWorkArea(display) {
  const area = display?.workArea || display?.bounds || { x: 0, y: 0, width: 1440, height: 900 };
  return {
    x: Number.isFinite(area.x) ? area.x : 0,
    y: Number.isFinite(area.y) ? area.y : 0,
    width: Math.max(320, Number.isFinite(area.width) ? area.width : 1440),
    height: Math.max(240, Number.isFinite(area.height) ? area.height : 900),
  };
}

export function defaultPetPositionForDisplays(displays = [], windowSize = {}) {
  const width = windowSize.width || PET_WINDOW_WIDTH;
  const height = windowSize.height || PET_WINDOW_HEIGHT;
  const primary = Array.isArray(displays) && displays.length > 0 ? displays[0] : null;
  const area = getWorkArea(primary);
  return {
    x: Math.round(area.x + area.width - width - PET_DEFAULT_EDGE_MARGIN),
    y: Math.round(area.y + area.height - height - PET_DEFAULT_EDGE_MARGIN),
    ...(primary?.id !== undefined ? { displayId: primary.id } : {}),
  };
}

/**
 * 校验桌宠坐标是否落在任意可用显示器 workArea 内；多屏拔插越界时自动归位主屏右下安全区。
 */
export function clampPetPosition(position, displays = [], windowSize = {}) {
  const width = windowSize.width || PET_WINDOW_WIDTH;
  const height = windowSize.height || PET_WINDOW_HEIGHT;
  const list = Array.isArray(displays) && displays.length > 0
    ? displays
    : [{ id: 0, workArea: { x: 0, y: 0, width: 1440, height: 900 } }];

  if (!position || !Number.isFinite(position.x) || !Number.isFinite(position.y)) {
    return defaultPetPositionForDisplays(list, { width, height });
  }

  const centerX = position.x + width / 2;
  const centerY = position.y + height / 2;
  const matched = list.find((display) => {
    const area = getWorkArea(display);
    return (
      centerX >= area.x &&
      centerX <= area.x + area.width &&
      centerY >= area.y &&
      centerY <= area.y + area.height
    );
  });

  if (!matched) {
    return defaultPetPositionForDisplays(list, { width, height });
  }

  const area = getWorkArea(matched);
  const maxX = Math.max(area.x, area.x + area.width - width);
  const maxY = Math.max(area.y, area.y + area.height - height);
  return {
    x: Math.round(Math.min(maxX, Math.max(area.x, position.x))),
    y: Math.round(Math.min(maxY, Math.max(area.y, position.y))),
    ...(matched.id !== undefined ? { displayId: matched.id } : {}),
  };
}

export function resolvePetDockSide(position, displays = [], windowSize = {}) {
  const width = windowSize.width || PET_WINDOW_WIDTH;
  const list = Array.isArray(displays) && displays.length > 0
    ? displays
    : [{ workArea: { x: 0, y: 0, width: 1440, height: 900 } }];
  const pos = clampPetPosition(position, list, windowSize);
  const centerX = pos.x + width / 2;
  const host = list.find((d) => {
    const area = getWorkArea(d);
    return centerX >= area.x && centerX <= area.x + area.width;
  }) || list[0];
  const area = getWorkArea(host);
  return centerX < area.x + area.width / 2 ? "left" : "right";
}

/**
 * 有界内存 LRU 资产缓存（默认 <= 12 项且 <= 16 MB），防止多角色切换造成内存膨胀。
 */
export class PetAssetLruCache {
  constructor(maxEntries = 12, maxTotalBytes = 16 * 1024 * 1024) {
    this.maxEntries = maxEntries;
    this.maxTotalBytes = maxTotalBytes;
    this.entries = new Map();
    this.totalBytes = 0;
  }

  get(key) {
    const entry = this.entries.get(key);
    if (!entry) return null;
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry;
  }

  set(key, value) {
    const bytes = value?.data?.byteLength || value?.data?.length || 0;
    if (bytes > this.maxTotalBytes) return;
    if (this.entries.has(key)) {
      const prev = this.entries.get(key);
      this.totalBytes -= prev?.bytes || 0;
      this.entries.delete(key);
    }
    this.entries.set(key, { ...value, bytes });
    this.totalBytes += bytes;
    while (this.entries.size > this.maxEntries || this.totalBytes > this.maxTotalBytes) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.entries.get(oldestKey);
      this.totalBytes -= oldest?.bytes || 0;
      this.entries.delete(oldestKey);
    }
  }

  clear() {
    this.entries.clear();
    this.totalBytes = 0;
  }
}

const URGENT_STATUSES = new Set([
  "waiting-approval",
  "waiting_approval",
  "ask_user",
  "pending_input",
  "pending-input",
]);
const FAILED_STATUSES = new Set(["failed", "error"]);
const RUNNING_STATUSES = new Set(["running", "in_progress", "starting", "streaming"]);

export const DESKTOP_PET_COOLDOWN = Object.freeze({
  GLOBAL_GAP_MS: 8_000,
  SAME_SOURCE_MS: 45_000,
  MESSAGE_DISMISS_MS: 4_500,
  URGENT_DISMISS_MS: 6_000,
  SLEEP_IDLE_MS: 300_000,
});

function seenKey(kind, id) {
  const k = String(kind || "session").trim().toLowerCase();
  return k === "session" || !k ? String(id || "").trim() : `${k}:${String(id || "").trim()}`;
}

function priorityRank(priority) {
  return priority === "approval" ? 3 : priority === "failed" ? 2 : 1;
}

function kindRank(kind) {
  const k = String(kind || "").toLowerCase();
  return k === "botgroup" ? 3 : k === "taskbot" ? 2 : 1;
}

/**
 * 桌面独立悬浮宠提醒引擎（分键去重 / 8s全局+45s同源冷却 / 高优插队 / 多条合并 / 隐私脱敏 / 5min休眠）。
 */
export class DesktopPetReminderTracker {
  constructor() {
    this.groupCandidates = new Map();
    this.initialized = false;
    this.seenResults = new Map();
    this.seenUrgent = new Map();
    this.lastBubbleAtMs = 0;
    this.lastSourceAtMs = new Map();
    this.lastActiveAtMs = Date.now();
  }

  reset() {
    this.groupCandidates = new Map();
    this.initialized = false;
    this.seenResults.clear();
    this.seenUrgent.clear();
    this.lastBubbleAtMs = 0;
    this.lastSourceAtMs.clear();
    this.lastActiveAtMs = Date.now();
  }

  markRead(item) {
    if (!item) return;
    const key = seenKey(item.kind, item.id);
    if (item.resultMarker) this.seenResults.set(key, item.resultMarker);
    if (item.urgentMarker) this.seenUrgent.set(key, item.urgentMarker);
  }

  evaluate(summary, options = {}) {
    const nowMs = typeof options.nowMs === "number" ? options.nowMs : Date.now();
    const hideDetails = Boolean(options.hideDetails);
    const sessions = Array.isArray(summary?.overlaySessions) ? summary.overlaySessions.slice(0, 12) : [];
    const primaryFocus = summary?.primaryFocus || null;
    const focusKey = primaryFocus ? seenKey(primaryFocus.kind, primaryFocus.id) : "";
    const focusUrgent = primaryFocus && URGENT_STATUSES.has(String(primaryFocus.status || "").toLowerCase());

    const baseline = !this.initialized;
    this.initialized = true;
    let running = 0;
    let queued = false;
    let approval = Boolean(focusUrgent);
    let confirmInMs = Infinity;
    // 新标记只作为候选，必须在 5 秒后再次确认同一群仍然空闲。
    const candidates = new Map();
    const unread = [];

    for (const s of sessions) {
      if (!s || !s.id) continue;
      const key = seenKey(s.kind, s.id);
      const st = String(s.status || "").toLowerCase();
      const active = RUNNING_STATUSES.has(st);
      if (active) running += s.kind === "botgroup" ? (s.runningWorkerCount ?? 1) : 1;
      if (st === "queued" || s.queuedWorkerCount > 0) queued = true;
      if (baseline && s.resultMarker) this.seenResults.set(key, String(s.resultMarker));

      const isApproval = URGENT_STATUSES.has(st) || (focusUrgent && focusKey === key && RUNNING_STATUSES.has(st));
      if (isApproval) {
        approval = true;
        const uBody = String(s.summary || (focusKey === key ? primaryFocus?.summary : "") || s.lastActivityAt || s.id).trim();
        const uMarker = `urgent:${uBody}`;
        if (baseline) this.seenUrgent.set(key, uMarker);
        if (this.seenUrgent.get(key) !== uMarker) {
          unread.push({
            targetKey: key,
            kind: s.kind || "session",
            id: s.id,
            title: s.title || "",
            summary: String(s.summary || "").trim(),
            priority: "approval",
            lastActivityAt: s.lastActivityAt || "",
            resultMarker: s.resultMarker || null,
            urgentMarker: uMarker,
          });
        }
        continue;
      }

      this.seenUrgent.delete(key);
      if (active || st === "queued" || s.queuedWorkerCount > 0) continue;
      if (s.resultMarker && this.seenResults.get(key) !== String(s.resultMarker)) {
        if (s.kind === "botgroup") {
          const previous = this.groupCandidates.get(key);
          const until = previous?.marker === s.resultMarker ? previous.until : nowMs + 5_000;
          if (until > nowMs) {
            candidates.set(key, { marker: s.resultMarker, until });
            confirmInMs = Math.min(confirmInMs, until - nowMs);
            continue;
          }
        }
        unread.push({
          targetKey: key,
          kind: s.kind || "session",
          id: s.id,
          title: s.title || "",
          summary: String(s.summary || "").trim(),
          priority: FAILED_STATUSES.has(st) ? "failed" : "completed",
          lastActivityAt: s.lastActivityAt || "",
          resultMarker: String(s.resultMarker),
          urgentMarker: null,
        });
      }
    }

    unread.sort((a, b) => {
      const pDiff = priorityRank(b.priority) - priorityRank(a.priority);
      if (pDiff !== 0) return pDiff;
      const kDiff = kindRank(b.kind) - kindRank(a.kind);
      if (kDiff !== 0) return kDiff;
      return String(b.lastActivityAt).localeCompare(String(a.lastActivityAt));
    });

    this.groupCandidates = candidates;
    const hasRunning = running > 0 || queued || candidates.size > 0;
    if (baseline || hasRunning || approval || unread.length > 0) {
      this.lastActiveAtMs = nowMs;
    }

    let bubble = null;
    if (unread.length > 0 && !options.mutedBubbles) {
      const top = unread[0];
      const isUrgent = top.priority === "approval" || top.priority === "failed";
      const globalReady = this.lastBubbleAtMs === 0 || nowMs - this.lastBubbleAtMs >= DESKTOP_PET_COOLDOWN.GLOBAL_GAP_MS;
      const eligible = isUrgent
        ? unread
        : globalReady
          ? unread.filter((item) => {
              const last = this.lastSourceAtMs.get(item.targetKey) || 0;
              return last === 0 || nowMs - last >= DESKTOP_PET_COOLDOWN.SAME_SOURCE_MS;
            })
          : [];

      if (eligible.length > 0) {
        this.lastBubbleAtMs = nowMs;
        for (const item of eligible) {
          this.lastSourceAtMs.set(item.targetKey, nowMs);
          this.markRead(item);
        }
        bubble = buildDesktopBubble(eligible, hideDetails);
      }
    }

    // 冷却与静音仅影响气泡。已消费的事件不能在别的任务结束后重播。
    for (const item of unread) this.markRead(item);
    let mood = "idle";
    if (approval) mood = "approval";
    else if (running >= 2) mood = "burst";
    else if (running || candidates.size) mood = "running";
    else if (queued) mood = "thinking";
    else if (unread.length) mood = unread[0].priority;
    else if (nowMs - this.lastActiveAtMs >= DESKTOP_PET_COOLDOWN.SLEEP_IDLE_MS) mood = "sleep";

    return { bubble, unreadItems: unread, mood, hasRunning, confirmInMs };
  }
}

function buildDesktopBubble(items, hideDetails) {
  const primary = items[0];
  const count = items.length;
  const dismissMs = primary.priority === "completed"
    ? DESKTOP_PET_COOLDOWN.MESSAGE_DISMISS_MS
    : DESKTOP_PET_COOLDOWN.URGENT_DISMISS_MS;

  if (hideDetails) {
    const primaryLine = primary.priority === "approval"
      ? "有事项等你确认"
      : primary.priority === "failed"
        ? "有任务执行异常"
        : count >= 2
          ? `有 ${count} 条新消息`
          : "有新消息";
    return {
      priority: primary.priority,
      primaryLine,
      secondaryLine: "",
      dismissMs,
      privacyMasked: true,
      target: { kind: primary.kind, id: primary.id },
    };
  }

  const title = primary.title || (primary.kind === "botgroup" ? "协作群" : primary.kind === "taskbot" ? "智能体" : "会话");
  if (count >= 2) {
    return {
      priority: primary.priority,
      primaryLine: `${title}等 ${count} 条新消息`,
      secondaryLine: "点击前往查看",
      dismissMs,
      privacyMasked: false,
      target: { kind: primary.kind, id: primary.id },
    };
  }
  const primaryLine = primary.priority === "approval"
    ? `${title} · 等你拍板`
    : primary.priority === "failed"
      ? `${title} · 执行出错`
      : title;
  const secondaryLine = primary.summary || (
    primary.priority === "approval"
      ? "点击前往确认方案"
      : primary.priority === "failed"
        ? "点击查看详情"
        : "有新回复 · 点击查看"
  );
  return {
    priority: primary.priority,
    primaryLine,
    secondaryLine,
    dismissMs,
    privacyMasked: false,
    target: { kind: primary.kind, id: primary.id },
  };
}
