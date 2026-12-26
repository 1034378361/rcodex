import type { NotificationChannel } from "../notification.js";
import type { ScheduleDefinition, ScheduleRun, ScheduleTrigger } from "../schedule.js";
import {
  scheduleRunOutput,
  type ScheduleRunOutput,
} from "../schedule-run-output.js";
import {
  mapChannelErrorToChinese,
  toOfficeChannelKind,
} from "./office-channels-routes.js";
import {
  OFFICE_SCHEDULE_RUN_OUTPUT_LIST_MAX_BYTES,
  OfficeActionError,
  stripPathsForUser,
  type OfficeScheduleExecutionMode,
  type OfficeScheduleNotificationChannelRef,
  type OfficeSchedulePreset,
  type OfficeSchedulePublicView,
  type OfficeScheduleRunPublicView,
} from "./office-types.js";

export interface OfficeScheduleDeliverySummary {
  status: "delivered" | "failed" | "pending";
  errorText?: string;
}

export interface OfficeScheduleTargetLookup {
  bots?: ReadonlyMap<string, { name: string; enabled: boolean }>;
  groups?: ReadonlyMap<string, { name: string; enabled: boolean }>;
  channels?: ReadonlyMap<string, NotificationChannel>;
  lastDeliveryBySchedule?: ReadonlyMap<string, OfficeScheduleDeliverySummary>;
}

export interface OfficeResolvedScheduleTarget {
  executionMode: OfficeScheduleExecutionMode;
  targetBotId?: string;
  targetGroupId?: string;
  targetName: string;
  targetAvailable: boolean;
}

export interface ParsedOfficeScheduleInternal {
  frequencyPreset: OfficeSchedulePreset;
  time: string;
  weekday?: number;
  dayOfMonth?: number;
  humanLabel: string;
  /** 仅限服务端内部持久化调度使用，严禁直接透出至 /office/* HTTP 响应体。 */
  cronExpr: string;
}

export interface ParsedOfficeSchedulePublicView {
  frequencyPreset: OfficeSchedulePreset;
  time: string;
  weekday?: number;
  dayOfMonth?: number;
  humanLabel: string;
}

const WEEKDAY_NAMES: Record<number, string> = {
  0: "周日",
  1: "周一",
  2: "周二",
  3: "周三",
  4: "周四",
  5: "周五",
  6: "周六",
};

const WEEKDAY_CHAR_MAP: Record<string, number> = {
  日: 0,
  天: 0,
  "7": 0,
  一: 1,
  "1": 1,
  二: 2,
  "2": 2,
  三: 3,
  "3": 3,
  四: 4,
  "4": 4,
  五: 5,
  "5": 5,
  六: 6,
  "6": 6,
};

function chineseNumToInt(raw: string): number | undefined {
  if (/^\d+$/.test(raw)) return Number.parseInt(raw, 10);
  const map: Record<string, number> = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  if (raw === "十") return 10;
  if (raw.length === 1 && map[raw] !== undefined) return map[raw];
  if (raw.startsWith("十") && raw.length === 2 && map[raw[1]!] !== undefined) return 10 + map[raw[1]!]!;
  if (raw.endsWith("十") && raw.length === 2 && map[raw[0]!] !== undefined) return map[raw[0]!]! * 10;
  if (raw.length === 3 && raw[1] === "十" && map[raw[0]!] !== undefined && map[raw[2]!] !== undefined) {
    return map[raw[0]!]! * 10 + map[raw[2]!]!;
  }
  return undefined;
}

function parseTimeFromNl(text: string): { hour: number; minute: number } {
  const isPm = /(下午|晚上|晚间|傍晚|午后|夜间)/.test(text);
  const isNoon = /中午/.test(text);

  const colonMatch = text.match(/(\d{1,2})\s*[:：]\s*(\d{2})/);
  if (colonMatch) {
    let hour = Number.parseInt(colonMatch[1]!, 10);
    const minute = Number.parseInt(colonMatch[2]!, 10);
    if (isPm && hour < 12) hour += 12;
    return { hour: Math.max(0, Math.min(23, hour)), minute: Math.max(0, Math.min(59, minute)) };
  }

  const cnMatch = text.match(/([0-9一二两三四五六七八九十]{1,3})\s*[点时](?:\s*(半|一刻|三刻|(\d{1,2})\s*分?))?/);
  if (cnMatch) {
    let hour = chineseNumToInt(cnMatch[1]!) ?? 9;
    let minute = 0;
    if (cnMatch[2] === "半") minute = 30;
    else if (cnMatch[2] === "一刻") minute = 15;
    else if (cnMatch[2] === "三刻") minute = 45;
    else if (cnMatch[3]) minute = Number.parseInt(cnMatch[3], 10);
    if (isPm && hour < 12) hour += 12;
    if (isNoon && hour < 11) hour += 12;
    return { hour: Math.max(0, Math.min(23, hour)), minute: Math.max(0, Math.min(59, minute)) };
  }

  if (/下午|午后/.test(text)) return { hour: 15, minute: 0 };
  if (/晚上|晚间|傍晚/.test(text)) return { hour: 19, minute: 0 };
  return { hour: 9, minute: 0 };
}

function formatTimeLabel(hour: number, minute: number): string {
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

export function buildOfficeScheduleFromPreset(input: {
  frequencyPreset: OfficeSchedulePreset;
  time: string;
  weekday?: number;
  dayOfMonth?: number;
}): ParsedOfficeScheduleInternal {
  const timeMatch = String(input.time ?? "").trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!timeMatch) {
    throw new OfficeActionError({
      statusCode: 400,
      errorCode: "INVALID_SCHEDULE_TIME",
      userMessage: "请提供有效的时间，例如 09:00。",
      retryable: false,
    });
  }
  const hour = Number.parseInt(timeMatch[1]!, 10);
  const minute = Number.parseInt(timeMatch[2]!, 10);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    throw new OfficeActionError({
      statusCode: 400,
      errorCode: "INVALID_SCHEDULE_TIME",
      userMessage: "时间须在 00:00 到 23:59 之间。",
      retryable: false,
    });
  }
  const normalizedTime = formatTimeLabel(hour, minute);

  if (input.frequencyPreset === "weekdays") {
    return {
      frequencyPreset: "weekdays",
      time: normalizedTime,
      humanLabel: `每个工作日 ${normalizedTime}`,
      cronExpr: `${minute} ${hour} * * 1-5`,
    };
  }
  if (input.frequencyPreset === "weekly") {
    const weekday =
      typeof input.weekday === "number" && Number.isInteger(input.weekday) && input.weekday >= 0 && input.weekday <= 6
        ? input.weekday
        : 1;
    return {
      frequencyPreset: "weekly",
      time: normalizedTime,
      weekday,
      humanLabel: `每${WEEKDAY_NAMES[weekday] ?? "周一"} ${normalizedTime}`,
      cronExpr: `${minute} ${hour} * * ${weekday}`,
    };
  }
  if (input.frequencyPreset === "monthly") {
    const dayOfMonth =
      typeof input.dayOfMonth === "number" && Number.isInteger(input.dayOfMonth) && input.dayOfMonth >= 1 && input.dayOfMonth <= 28
        ? input.dayOfMonth
        : 1;
    return {
      frequencyPreset: "monthly",
      time: normalizedTime,
      dayOfMonth,
      humanLabel: `每月 ${dayOfMonth} 号 ${normalizedTime}`,
      cronExpr: `${minute} ${hour} ${dayOfMonth} * *`,
    };
  }
  return {
    frequencyPreset: "daily",
    time: normalizedTime,
    humanLabel: `每天 ${normalizedTime}`,
    cronExpr: `${minute} ${hour} * * *`,
  };
}

/**
 * 将中文自然语言频率解析为结构化办公定时配置（内部附 cronExpr，HTTP 返回前须剥离 cronExpr）。
 */
export function parseOfficeScheduleNl(rawText: string): ParsedOfficeScheduleInternal {
  const text = String(rawText ?? "").trim();
  if (!text) {
    throw new OfficeActionError({
      statusCode: 400,
      errorCode: "EMPTY_SCHEDULE_TEXT",
      userMessage: "请输入希望定时汇报的时间描述，例如“每个工作日早上9点”。",
      retryable: false,
    });
  }
  const { hour, minute } = parseTimeFromNl(text);
  const time = formatTimeLabel(hour, minute);

  if (/(工作日|周一[到至]周五|星期一[到至]星期五)/.test(text)) {
    return buildOfficeScheduleFromPreset({ frequencyPreset: "weekdays", time });
  }

  const weeklyMatch = text.match(/每(?:个)?(?:周|星期|礼拜)([一二三四五六日天1-7])/);
  if (weeklyMatch) {
    const weekday = WEEKDAY_CHAR_MAP[weeklyMatch[1]!] ?? 1;
    return buildOfficeScheduleFromPreset({ frequencyPreset: "weekly", time, weekday });
  }

  const monthlyMatch = text.match(/每(?:个)?月(?:的)?\s*([0-9一二两三四五六七八九十]{1,3})\s*[号日]/);
  if (monthlyMatch) {
    const rawDay = chineseNumToInt(monthlyMatch[1]!) ?? 1;
    const dayOfMonth = Math.max(1, Math.min(28, rawDay));
    return buildOfficeScheduleFromPreset({ frequencyPreset: "monthly", time, dayOfMonth });
  }

  if (/(每月|每个月)/.test(text)) {
    return buildOfficeScheduleFromPreset({ frequencyPreset: "monthly", time, dayOfMonth: 1 });
  }

  return buildOfficeScheduleFromPreset({ frequencyPreset: "daily", time });
}

export function toPublicParsedSchedule(parsed: ParsedOfficeScheduleInternal): ParsedOfficeSchedulePublicView {
  return {
    frequencyPreset: parsed.frequencyPreset,
    time: parsed.time,
    ...(parsed.weekday !== undefined ? { weekday: parsed.weekday } : {}),
    ...(parsed.dayOfMonth !== undefined ? { dayOfMonth: parsed.dayOfMonth } : {}),
    humanLabel: parsed.humanLabel,
  };
}

/** 将底层 ScheduleTrigger 映射为纯中文频率文案及编辑回填结构，彻底屏蔽原始 Cron 表达式。 */
export function describeScheduleHumanLabel(trigger: ScheduleTrigger): {
  frequencyPreset?: OfficeSchedulePreset;
  time?: string;
  weekday?: number;
  dayOfMonth?: number;
  humanLabel: string;
} {
  if (trigger.type === "once") {
    const date = new Date(trigger.runAt);
    if (Number.isNaN(date.getTime())) return { humanLabel: "单次执行" };
    const mm = String(date.getMonth() + 1).padStart(2, "0");
    const dd = String(date.getDate()).padStart(2, "0");
    const hh = String(date.getHours()).padStart(2, "0");
    const mi = String(date.getMinutes()).padStart(2, "0");
    return { time: `${hh}:${mi}`, humanLabel: `单次 ${mm}-${dd} ${hh}:${mi}` };
  }
  if (trigger.type === "interval") {
    const mins = Math.max(1, Math.round(trigger.intervalSeconds / 60));
    if (mins % 60 === 0) return { humanLabel: `每 ${mins / 60} 小时` };
    return { humanLabel: `每 ${mins} 分钟` };
  }
  const parts = trigger.expression.trim().split(/\s+/);
  if (parts.length !== 5) return { humanLabel: "按自定义时间" };
  const [minRaw, hourRaw, dom, mon, dow] = parts;
  const min = Number.parseInt(minRaw!, 10);
  const hour = Number.parseInt(hourRaw!, 10);
  if (!Number.isFinite(min) || !Number.isFinite(hour)) {
    return { humanLabel: "按设定周期" };
  }
  const time = formatTimeLabel(hour, min);
  if (dom === "*" && mon === "*" && dow === "*") {
    return { frequencyPreset: "daily", time, humanLabel: `每天 ${time}` };
  }
  if (dom === "*" && mon === "*" && dow === "1-5") {
    return { frequencyPreset: "weekdays", time, humanLabel: `每个工作日 ${time}` };
  }
  if (dom === "*" && mon === "*" && /^[0-7]$/.test(dow!)) {
    const normalizedDow = dow === "7" ? 0 : Number.parseInt(dow!, 10);
    return {
      frequencyPreset: "weekly",
      time,
      weekday: normalizedDow,
      humanLabel: `每${WEEKDAY_NAMES[normalizedDow] ?? "周一"} ${time}`,
    };
  }
  if (/^\d{1,2}$/.test(dom!) && mon === "*" && dow === "*") {
    const dayOfMonth = Number.parseInt(dom!, 10);
    return {
      frequencyPreset: "monthly",
      time,
      dayOfMonth,
      humanLabel: `每月 ${dayOfMonth} 号 ${time}`,
    };
  }
  return { time, humanLabel: `周期汇报 ${time}` };
}

/** 按预取 Map O(1) 解析执行主体真实名称与可用性（零 N+1）。 */
export function resolveScheduleTarget(
  schedule: ScheduleDefinition,
  lookup?: OfficeScheduleTargetLookup,
): OfficeResolvedScheduleTarget {
  if (schedule.executionMode === "taskbot" && schedule.targetBotId) {
    const bot = lookup?.bots?.get(schedule.targetBotId);
    const available = lookup?.bots ? Boolean(bot && bot.enabled !== false) : true;
    const targetName = bot?.name || schedule.targetBotName || "原数字员工";
    return {
      executionMode: "taskbot",
      targetBotId: schedule.targetBotId,
      targetName,
      targetAvailable: available,
    };
  }
  if (schedule.executionMode === "botgroup" && schedule.targetGroupId) {
    const group = lookup?.groups?.get(schedule.targetGroupId);
    const available = lookup?.groups ? Boolean(group && group.enabled !== false) : true;
    const targetName = group?.name || schedule.targetGroupName || "原协作群";
    return {
      executionMode: "botgroup",
      targetGroupId: schedule.targetGroupId,
      targetName,
      targetAvailable: available,
    };
  }
  return {
    executionMode: "heartbeat",
    targetName: "默认办公助手",
    targetAvailable: true,
  };
}

/** UTF-8 安全字节边界截断，避免切碎中文多字节字符。 */
export function truncateUtf8Safe(content: string, maxBytes: number): { text: string; truncated: boolean } {
  const bytes = Buffer.from(content, "utf8");
  if (bytes.length <= maxBytes) return { text: content, truncated: false };
  let end = maxBytes;
  while (end > 0 && (bytes[end]! & 0xc0) === 0x80) end -= 1;
  return { text: bytes.subarray(0, end).toString("utf8"), truncated: true };
}

/** 生成去 Markdown 的单行纯文本预览摘要（≤ maxChars 字）。 */
export function buildPlainOutputPreview(content: string, maxChars = 240): string {
  const cleaned = stripPathsForUser(content)
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[#>*_`~|]+/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length <= maxChars) return cleaned;
  return `${cleaned.slice(0, maxChars - 1)}…`;
}

/** 将 ScheduleDefinition 脱敏转换为办公壳定时汇报视图（0 路径、0 Git、0 原始 Cron）。 */
export function toOfficeSchedulePublicView(
  schedule: ScheduleDefinition,
  lookup?: OfficeScheduleTargetLookup,
  lastRunId?: string,
): OfficeSchedulePublicView {
  const { frequencyPreset, time, weekday, dayOfMonth, humanLabel } = describeScheduleHumanLabel(schedule.trigger);
  const target = resolveScheduleTarget(schedule, lookup);
  const notificationChannelIds = Array.isArray(schedule.notificationChannelIds)
    ? schedule.notificationChannelIds
    : [];
  const notificationChannels: OfficeScheduleNotificationChannelRef[] = notificationChannelIds.map((channelId) => {
    const channel = lookup?.channels?.get(channelId);
    const kind = channel ? toOfficeChannelKind(channel.type) : undefined;
    if (!channel || !kind) {
      return {
        id: channelId,
        kind: "wechat",
        name: "已删除通道",
        available: false,
      };
    }
    return {
      id: channel.id,
      kind,
      name: stripPathsForUser(channel.name),
      available: channel.enabled && channel.status !== "disabled",
    };
  });
  const hasUnavailableNotificationChannel = notificationChannels.some((ch) => !ch.available);
  const delivery = lookup?.lastDeliveryBySchedule?.get(schedule.id);
  const lastDeliveryErrorText = delivery?.errorText
    ? (mapChannelErrorToChinese(delivery.errorText) ?? stripPathsForUser(delivery.errorText))
    : undefined;
  return {
    id: schedule.id,
    name: stripPathsForUser(schedule.name),
    description: stripPathsForUser(schedule.description ?? ""),
    prompt: stripPathsForUser(schedule.prompt ?? "").slice(0, 2000),
    status: schedule.status,
    executionMode: target.executionMode,
    ...(target.targetBotId ? { targetBotId: target.targetBotId } : {}),
    ...(target.targetGroupId ? { targetGroupId: target.targetGroupId } : {}),
    targetName: stripPathsForUser(target.targetName),
    targetAvailable: target.targetAvailable,
    ...(frequencyPreset ? { frequencyPreset } : {}),
    ...(time ? { time } : {}),
    ...(weekday !== undefined ? { weekday } : {}),
    ...(dayOfMonth !== undefined ? { dayOfMonth } : {}),
    humanLabel,
    ...(schedule.nextRunAt ? { nextRunAt: schedule.nextRunAt } : {}),
    ...(schedule.lastRunAt ? { lastRunAt: schedule.lastRunAt } : {}),
    ...(schedule.lastRunStatus ? { lastRunStatus: schedule.lastRunStatus } : {}),
    ...(lastRunId ? { lastRunId } : {}),
    notificationChannelIds,
    notificationChannels,
    hasUnavailableNotificationChannel,
    ...(delivery ? { lastDeliveryStatus: delivery.status } : {}),
    ...(lastDeliveryErrorText ? { lastDeliveryErrorText } : {}),
  };
}

/** 将单条 ScheduleRun 与可选正文转换为脱敏历史视图（单条正文严控 ≤ 16 KB）。 */
export function toOfficeScheduleRunPublicView(
  run: ScheduleRun,
  savedOutput?: ScheduleRunOutput,
): OfficeScheduleRunPublicView {
  const normalizedStatus: OfficeScheduleRunPublicView["status"] =
    run.status === "waiting_session"
      ? "running"
      : run.status === "skipped_busy" || run.status === "needs_attention"
        ? "failed"
        : run.status;

  const resolved = scheduleRunOutput(run, savedOutput);
  const outputSource: OfficeScheduleRunPublicView["outputSource"] =
    resolved.source === "pending" || resolved.source === "output" || resolved.source === "summary"
      ? resolved.source
      : "empty";
  const sanitizedFull = resolved.content ? stripPathsForUser(resolved.content) : "";
  const bounded16k = truncateUtf8Safe(sanitizedFull, OFFICE_SCHEDULE_RUN_OUTPUT_LIST_MAX_BYTES);
  const hasOutput = (outputSource === "output" || outputSource === "summary") && sanitizedFull.trim().length > 0;
  const startedMs = run.startedAt ? Date.parse(run.startedAt) : NaN;
  const finishedMs = run.finishedAt ? Date.parse(run.finishedAt) : NaN;
  const durationMs = Number.isFinite(startedMs) && Number.isFinite(finishedMs) && finishedMs >= startedMs
    ? Math.round(finishedMs - startedMs)
    : undefined;
  const rawErr = normalizedStatus === "failed"
    ? run.resultSummary
    : undefined;
  const errorMessage = rawErr
    ? stripPathsForUser(rawErr).replace(/\s+/g, " ").trim().slice(0, 200)
    : undefined;

  return {
    runId: run.id,
    scheduleId: run.scheduleId,
    status: normalizedStatus,
    plannedAt: run.plannedAt,
    ...(run.startedAt ? { startedAt: run.startedAt } : {}),
    ...(run.finishedAt ? { finishedAt: run.finishedAt } : {}),
    ...(durationMs !== undefined ? { durationMs } : {}),
    hasOutput,
    outputSource,
    outputPreview: hasOutput ? buildPlainOutputPreview(sanitizedFull) : "",
    outputText: hasOutput ? bounded16k.text : "",
    outputTruncated: hasOutput ? (resolved.truncated || bounded16k.truncated) : false,
    ...(errorMessage ? { errorMessage } : {}),
  };
}
