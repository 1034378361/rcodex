import { randomUUID } from "node:crypto";
import { OFFICE_VOICE_PRESETS, VOICE_SERVICE_TEMPLATES } from "./voice-protocol-adapters.js";
import type { BotGroupService } from "../botgroup/botgroup-service.js";
import type { BotGroupPublicView, CreateBotGroupInput } from "../botgroup/botgroup-types.js";
import type { ModelPricingCatalogService } from "../model-pricing-catalog.js";
import { computeNextRunAt, type ScheduleDefinition, type ScheduleTrigger } from "../schedule.js";
import type { ScheduleEngine } from "../schedule-engine.js";
import {
  scheduleRunOutput,
  type ReadScheduleRunOutput,
} from "../schedule-run-output.js";
import type { ScheduleStore } from "../schedule-store.js";
import type { TaskBotService } from "../taskbot-service.js";
import type { UnifiedProviderConfigService } from "../unified-provider-config-service.js";
import type { UsageLedgerStore } from "../usage-ledger.js";
import type { OfficeBootstrapStore } from "./office-bootstrap.js";
import type { OfficePackService } from "./office-pack-service.js";
import {
  handleOfficeChannelRoutes,
  toOfficeChannelKind,
  type OfficeChannelRouteDeps,
} from "./office-channels-routes.js";
import {
  buildOfficeScheduleFromPreset,
  buildPlainOutputPreview,
  parseOfficeScheduleNl,
  resolveScheduleTarget,
  toOfficeSchedulePublicView,
  toOfficeScheduleRunPublicView,
  toPublicParsedSchedule,
  type OfficeScheduleDeliverySummary,
  type OfficeScheduleTargetLookup,
} from "./office-schedule-adapter.js";
import { ensureDefaultOfficeAssistant } from "./office-default-assistant.js";
import { validateBindableLocalFolder } from "./office-local-folder-binding.js";
import { buildOfficeTasksLedger } from "./office-tasks-service.js";
import {
  handleOfficeDeliverablesBatchRoutes,
  type OfficeDeliverablesBatchRouteDeps,
} from "./office-deliverables-batch-routes.js";
import {
  handleOfficeLocalFoldersRoutes,
  type OfficeLocalFoldersRouteDeps,
} from "./office-local-folders-routes.js";
import {
  handleOfficeSprint2Routes,
  type OfficeSprint2RouteDeps,
} from "./office-sprint2-routes.js";
import {
  handleOfficeSprint3Routes,
  type OfficeSprint3RouteDeps,
} from "./office-sprint3-routes.js";
import {
  isPlainObject,
  OFFICE_SCHEDULE_RUN_LIST_DEFAULT_LIMIT,
  OFFICE_SCHEDULE_RUN_LIST_MAX_LIMIT,
  OfficeActionError,
  stripPathsForUser,
  type OfficeBotGroupPublicView,
  type OfficeExpertPublicView,
  type OfficeLatestBriefingView,
  type OfficeScheduleExecutionMode,
  type OfficeSchedulePreset,
} from "./office-types.js";

export interface OfficeRouteRequest {
  method: string;
  pathname: string;
  searchParams: URLSearchParams;
  headers?: {
    range?: string;
    ifNoneMatch?: string;
  };
  authorized: boolean;
  readBody: (maxBytes?: number) => Promise<unknown>;
}

export interface OfficeRouteResponse {
  statusCode: number;
  body: Record<string, unknown>;
  rawBody?: {
    data: Buffer;
    contentType: string;
    headers?: Record<string, string | number>;
  };
}

export interface OfficeRouteDeps
  extends OfficeSprint2RouteDeps,
    OfficeSprint3RouteDeps,
    OfficeChannelRouteDeps,
    OfficeLocalFoldersRouteDeps,
    OfficeDeliverablesBatchRouteDeps {
  bootstrapStore: OfficeBootstrapStore;
  packService: OfficePackService;
  unifiedProviderService?: UnifiedProviderConfigService;
  usageLedgerStore?: UsageLedgerStore;
  modelPricingCatalog?: ModelPricingCatalogService;
  scheduleStore?: ScheduleStore;
  scheduleEngine?: Pick<ScheduleEngine, "dispatchRun" | "refresh">;
  readScheduleRunOutput?: ReadScheduleRunOutput;
  taskBotService?: TaskBotService;
  botGroupService?: BotGroupService;
  getConnectionInfo?: () => { mode: "local" | "relay_e2ee"; estimatedRttMs?: number };
  hasLegacyDevHistory?: () => boolean;
  getPendingL3Count?: () => number;
  isImageEditConfigured?: () => boolean;
}

export function isAuthenticatedOfficeRoute(pathname: string): boolean {
  return pathname === "/office" || pathname.startsWith("/office/");
}

function toOfficeBotGroupView(group: BotGroupPublicView): OfficeBotGroupPublicView {
  return {
    id: group.id,
    name: group.name,
    description: stripPathsForUser(group.description ?? ""),
    enabled: group.enabled,
    memberCount: group.members.length,
    members: group.members.map((m) => ({
      botId: m.botId,
      name: m.name,
      isLead: m.isLead,
      canWriteFiles: m.canWriteFiles,
      handle: m.handle,
      focus: stripPathsForUser(m.focus ?? ""),
      available: m.available,
    })),
    messageCount: group.stats.messageCount,
    latestSeq: group.stats.latestSeq,
    ...(group.stats.lastMessagePreview ? { lastMessagePreview: stripPathsForUser(group.stats.lastMessagePreview) } : {}),
    ...(group.stats.lastMessageSenderName ? { lastMessageSenderName: group.stats.lastMessageSenderName } : {}),
    ...(group.stats.lastMessageAt ? { lastMessageAt: group.stats.lastMessageAt } : {}),
    pendingAsk: group.stats.pendingAsk,
    pendingAskCount: group.stats.pendingAskCount,
    updatedAt: group.updatedAt,
  };
}

function toOfficeErrorResponse(error: unknown): OfficeRouteResponse {
  if (error instanceof OfficeActionError) {
    return { statusCode: error.statusCode, body: error.toResponseBody() };
  }
  const code = error instanceof Error ? error.message : "";
  if (code === "invalid_json_body") {
    return {
      statusCode: 400,
      body: {
        ok: false,
        errorCode: "INVALID_JSON_BODY",
        userMessage: "请求数据格式不正确，请重试。",
        retryable: false,
      },
    };
  }
  if (code === "request_body_too_large") {
    return {
      statusCode: 413,
      body: {
        ok: false,
        errorCode: "REQUEST_TOO_LARGE",
        userMessage: "上传内容超出大小限制。",
        retryable: false,
      },
    };
  }
  return {
    statusCode: 500,
    body: {
      ok: false,
      errorCode: "OFFICE_INTERNAL_ERROR",
      userMessage: "办公服务暂时遇到异常，请稍后重试。",
      retryable: true,
    },
  };
}

function decodeSegment(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw new OfficeActionError({
      statusCode: 400,
      errorCode: "INVALID_PATH_PARAM",
      userMessage: "请求参数编码不正确。",
      retryable: false,
    });
  }
}

/** 一次性预取 Bot / Group / Channel / Outbox 轻摘要 Map，供定时汇报列表 O(1) 组装（杜绝 N+1）。 */
async function loadScheduleTargetLookup(deps: OfficeRouteDeps): Promise<OfficeScheduleTargetLookup> {
  const [bots, groups] = await Promise.all([
    deps.taskBotService ? deps.taskBotService.store.listBots().catch(() => []) : Promise.resolve([]),
    deps.botGroupService ? deps.botGroupService.listGroups().catch(() => []) : Promise.resolve([]),
  ]);
  const botsMap = deps.taskBotService
    ? new Map(bots.map((b) => [b.id, { name: b.name, enabled: b.enabled !== false }]))
    : undefined;
  const groupsMap = deps.botGroupService
    ? new Map(groups.map((g) => [g.id, { name: g.name, enabled: g.enabled !== false }]))
    : undefined;
  const channelsMap = deps.scheduleStore
    ? new Map(deps.scheduleStore.listChannels().map((c) => [c.id, c]))
    : undefined;
  const lastDeliveryBySchedule = new Map<string, OfficeScheduleDeliverySummary>();
  if (deps.scheduleStore) {
    const outboxPage = deps.scheduleStore.listOutbox({ limit: 100 });
    for (const entry of outboxPage.items) {
      if (lastDeliveryBySchedule.has(entry.scheduleId)) continue;
      const status: OfficeScheduleDeliverySummary["status"] =
        entry.status === "delivered"
          ? "delivered"
          : entry.status === "failed" || entry.status === "abandoned"
            ? "failed"
            : "pending";
      lastDeliveryBySchedule.set(entry.scheduleId, {
        status,
        ...(status === "failed" && entry.errorCode ? { errorText: entry.errorCode } : {}),
      });
    }
  }
  return {
    ...(botsMap ? { bots: botsMap } : {}),
    ...(groupsMap ? { groups: groupsMap } : {}),
    ...(channelsMap ? { channels: channelsMap } : {}),
    ...(deps.scheduleStore ? { lastDeliveryBySchedule } : {}),
  };
}

const OFFICE_MAX_SCHEDULE_NOTIFICATION_CHANNELS = 10;

function resolveNotificationChannelIds(
  body: Record<string, unknown>,
  lookup: OfficeScheduleTargetLookup,
  existing?: ScheduleDefinition,
): string[] {
  if (!Object.prototype.hasOwnProperty.call(body, "notificationChannelIds")) {
    return existing?.notificationChannelIds ? [...existing.notificationChannelIds] : [];
  }
  const raw = body.notificationChannelIds;
  if (!Array.isArray(raw)) {
    throw new OfficeActionError({
      statusCode: 400,
      errorCode: "INVALID_NOTIFICATION_CHANNELS",
      userMessage: "推送通道配置格式不正确。",
      retryable: false,
    });
  }
  const deduped: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const id = item.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    deduped.push(id);
  }
  if (deduped.length > OFFICE_MAX_SCHEDULE_NOTIFICATION_CHANNELS) {
    throw new OfficeActionError({
      statusCode: 400,
      errorCode: "TOO_MANY_NOTIFICATION_CHANNELS",
      userMessage: `单个定时汇报最多同时推送到 ${OFFICE_MAX_SCHEDULE_NOTIFICATION_CHANNELS} 个消息通道。`,
      retryable: false,
    });
  }
  const existingSet = new Set(existing?.notificationChannelIds ?? []);
  for (const id of deduped) {
    const channel = lookup.channels?.get(id);
    const isOfficeSupported = channel ? Boolean(toOfficeChannelKind(channel.type)) : false;
    // 编辑时保留历史已失效通道 ID 不报错，新增绑定的通道必须真实存在且属于办公支持类型。
    if (!isOfficeSupported && !existingSet.has(id)) {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "NOTIFICATION_CHANNEL_NOT_FOUND",
        userMessage: "所选推送通道不存在或暂不支持，请重新选择。",
        retryable: false,
      });
    }
  }
  return deduped;
}

function resolveRequestedTarget(
  body: Record<string, unknown>,
  lookup: OfficeScheduleTargetLookup,
  existing?: ScheduleDefinition,
): {
  executionMode: OfficeScheduleExecutionMode;
  targetBotId?: string;
  targetBotName?: string;
  targetGroupId?: string;
  targetGroupName?: string;
} {
  const hasExplicitMode = body.executionMode === "heartbeat" || body.executionMode === "taskbot" || body.executionMode === "botgroup";
  const hasBotField = Object.prototype.hasOwnProperty.call(body, "targetBotId");
  const hasGroupField = Object.prototype.hasOwnProperty.call(body, "targetGroupId");

  if (!hasExplicitMode && !hasBotField && !hasGroupField && existing) {
    return {
      executionMode:
        existing.executionMode === "taskbot" || existing.executionMode === "botgroup"
          ? existing.executionMode
          : "heartbeat",
      targetBotId: existing.targetBotId,
      targetBotName: existing.targetBotName,
      targetGroupId: existing.targetGroupId,
      targetGroupName: existing.targetGroupName,
    };
  }

  const rawGroupId = typeof body.targetGroupId === "string" ? body.targetGroupId.trim() : "";
  const rawBotId = typeof body.targetBotId === "string" ? body.targetBotId.trim() : "";

  if (body.executionMode === "heartbeat" || (hasBotField && hasGroupField && !rawBotId && !rawGroupId)) {
    return { executionMode: "heartbeat" };
  }

  const wantsGroup = body.executionMode === "botgroup" || (!hasExplicitMode && Boolean(rawGroupId));
  const wantsBot = body.executionMode === "taskbot" || (!hasExplicitMode && !wantsGroup && Boolean(rawBotId));

  if (wantsGroup) {
    const groupId = rawGroupId || (hasGroupField ? "" : existing?.targetGroupId ?? "");
    const group = groupId ? lookup.groups?.get(groupId) : undefined;
    if (!groupId || (lookup.groups && (!group || !group.enabled))) {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "TARGET_GROUP_UNAVAILABLE",
        userMessage: "所选协作群不存在或已停用，请重新选择执行对象。",
        retryable: false,
      });
    }
    return {
      executionMode: "botgroup",
      targetGroupId: groupId,
      targetGroupName: group?.name ?? existing?.targetGroupName ?? "协作群",
    };
  }

  if (wantsBot) {
    const botId = rawBotId || (hasBotField ? "" : existing?.targetBotId ?? "");
    const bot = botId ? lookup.bots?.get(botId) : undefined;
    if (!botId || (lookup.bots && (!bot || !bot.enabled))) {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "TARGET_BOT_UNAVAILABLE",
        userMessage: "所选数字员工不存在或已停用，请重新选择执行对象。",
        retryable: false,
      });
    }
    return {
      executionMode: "taskbot",
      targetBotId: botId,
      targetBotName: bot?.name ?? existing?.targetBotName ?? "数字员工",
    };
  }

  return { executionMode: "heartbeat" };
}

/**
 * `/office/*` 统一路由处理器：
 * - 所有响应严禁泄露物理磁盘路径、Git 分支/工作树术语与原始 Cron 表达式；
 * - 错误统一映射为 `{ ok: false, errorCode, userMessage, retryable }`。
 */
export async function handleOfficeRoutes(
  request: OfficeRouteRequest,
  deps: OfficeRouteDeps,
): Promise<OfficeRouteResponse | undefined> {
  if (!isAuthenticatedOfficeRoute(request.pathname)) return undefined;
  if (!request.authorized) {
    return {
      statusCode: 401,
      body: {
        ok: false,
        errorCode: "UNAUTHORIZED",
        userMessage: "登录状态已失效，请重新登录后继续。",
        retryable: false,
      },
    };
  }

  const { method, pathname, searchParams } = request;
  try {
    if (pathname === "/office/bootstrap" && method === "GET") {
      const conn = deps.getConnectionInfo?.() ?? { mode: "local" as const, estimatedRttMs: 5 };
      const providers = deps.unifiedProviderService?.list() ?? [];
      const storedProviders = deps.unifiedProviderService
        ? providers
            .map((p) => deps.unifiedProviderService!.getStored(p.id))
            .filter((p): p is NonNullable<typeof p> => Boolean(p))
        : [];
      const hasConfiguredModel = providers.some((p) => p.enabled !== false);
      const providerLookup = deps.unifiedProviderService
        ? (id: string) => deps.unifiedProviderService!.getStored(id)
        : undefined;
      const voiceCfg = await deps.bootstrapStore.getVoiceConfig(providerLookup, storedProviders);
      const view = await deps.bootstrapStore.getBootstrap({
        hasLegacyDevHistory: deps.hasLegacyDevHistory?.() ?? false,
        hasConfiguredModel,
        connectionMode: conn.mode,
        estimatedRttMs: conn.estimatedRttMs,
        pendingL3Count: deps.getPendingL3Count?.() ?? 0,
        imageEditConfigured: deps.isImageEditConfigured?.() ?? false,
        voiceConfigured: voiceCfg.configured,
        ...(voiceCfg.voiceStatus ? { voiceStatus: voiceCfg.voiceStatus } : {}),
      });
      return { statusCode: 200, body: { ok: true, ...view } };
    }

    if (pathname === "/office/preferences" && (method === "PUT" || method === "PATCH")) {
      const raw = await request.readBody(32 * 1024);
      const body = isPlainObject(raw) ? raw : {};
      const updated = await deps.bootstrapStore.updatePreferences(body);
      return {
        statusCode: 200,
        body: {
          ok: true,
          preferredShell: updated.preferredShell,
          ...(updated.softBudgetCny !== undefined ? { softBudgetCny: updated.softBudgetCny } : {}),
          builtinPlugins: updated.builtinPlugins ?? {},
          updatedAt: updated.updatedAt,
        },
      };
    }

    if (pathname === "/office/voice/presets" && method === "GET") {
      return {
        statusCode: 200,
        body: {
          ok: true,
          voicePresets: [...OFFICE_VOICE_PRESETS],
          voiceServiceTemplates: [...VOICE_SERVICE_TEMPLATES],
        },
      };
    }

    if (pathname === "/office/voice/config") {
      const providerLookup = deps.unifiedProviderService
        ? (id: string) => deps.unifiedProviderService!.getStored(id)
        : undefined;
      const storedProviders = deps.unifiedProviderService
        ? deps.unifiedProviderService.list()
            .map((p) => deps.unifiedProviderService!.getStored(p.id))
            .filter((p): p is NonNullable<typeof p> => Boolean(p))
        : [];
      if (method === "GET") {
        const config = await deps.bootstrapStore.getVoiceConfig(providerLookup, storedProviders);
        return { statusCode: 200, body: { ok: true, config } };
      }
      if (method === "PUT" || method === "PATCH") {
        const raw = await request.readBody(64 * 1024);
        const body = isPlainObject(raw) ? raw : {};
        await deps.bootstrapStore.updateVoiceConfig(body, providerLookup);
        const config = await deps.bootstrapStore.getVoiceConfig(providerLookup, storedProviders);
        return { statusCode: 200, body: { ok: true, config } };
      }
    }

    if (pathname === "/office/voice/auto-setup" && method === "POST") {
      const raw = await request.readBody(16 * 1024);
      const body = isPlainObject(raw) ? raw : {};
      const storedProviders = deps.unifiedProviderService
        ? deps.unifiedProviderService.list()
            .map((p) => deps.unifiedProviderService!.getStored(p.id))
            .filter((p): p is NonNullable<typeof p> => Boolean(p))
        : [];
      const result = await deps.bootstrapStore.autoSetupVoice(
        storedProviders,
        typeof body.providerConfigId === "string" ? body.providerConfigId : undefined,
      );
      return { statusCode: 200, body: { ok: true, ...result } };
    }

    if (pathname === "/office/voice/hotwords" && method === "POST") {
      const raw = await request.readBody(8 * 1024);
      const word = isPlainObject(raw) && typeof raw.word === "string" ? raw.word : "";
      const hotwords = await deps.bootstrapStore.addHotword(word);
      return { statusCode: 201, body: { ok: true, hotwords } };
    }

    const hotwordDeleteMatch = pathname.match(/^\/office\/voice\/hotwords\/([^/]+)$/);
    if (hotwordDeleteMatch && method === "DELETE") {
      const word = decodeSegment(hotwordDeleteMatch[1]!);
      const hotwords = await deps.bootstrapStore.removeHotword(word);
      return { statusCode: 200, body: { ok: true, hotwords } };
    }

    if (pathname === "/office/usage/monthly" && method === "GET") {
      const month = searchParams.get("month")?.trim() || undefined;
      const usage = await deps.bootstrapStore.getMonthlyUsage({
        usageLedgerStore: deps.usageLedgerStore,
        modelPricingCatalog: deps.modelPricingCatalog,
        month,
      });
      return { statusCode: 200, body: { ok: true, ...usage } };
    }

    if (pathname === "/office/pack/export" && method === "POST") {
      const raw = await request.readBody(16 * 1024);
      const body = isPlainObject(raw) ? raw : {};
      const exported = await deps.packService.exportPack({
        mode: typeof body.mode === "string" ? body.mode : "assets_only",
        passphrase: typeof body.passphrase === "string" ? body.passphrase : undefined,
      });
      return { statusCode: 200, body: { ...exported } };
    }

    if (pathname === "/office/pack/inspect" && method === "POST") {
      const raw = await request.readBody(8 * 1024 * 1024);
      const body = isPlainObject(raw) ? raw : {};
      const inspected = await deps.packService.inspectPack({
        packData: typeof body.packData === "string" ? body.packData : "",
        passphrase: typeof body.passphrase === "string" ? body.passphrase : undefined,
      });
      return { statusCode: 200, body: { ok: true, ...inspected } };
    }

    if (pathname === "/office/pack/apply" && method === "POST") {
      const raw = await request.readBody(16 * 1024);
      const body = isPlainObject(raw) ? raw : {};
      const applied = await deps.packService.applyPack({
        previewToken: typeof body.previewToken === "string" ? body.previewToken : "",
        overwriteCredentials: body.overwriteCredentials === true,
      });
      return { statusCode: 200, body: { ...applied } };
    }

    if (pathname === "/office/schedules/parse-nl" && method === "POST") {
      const raw = await request.readBody(16 * 1024);
      const text = isPlainObject(raw) && typeof raw.text === "string" ? raw.text : "";
      const parsed = parseOfficeScheduleNl(text);
      // 严禁在 HTTP DTO 中泄露原始 cronExpr 字符串。
      return { statusCode: 200, body: { ok: true, ...toPublicParsedSchedule(parsed) } };
    }

    if (pathname === "/office/schedules/latest-briefing" && method === "GET") {
      if (!deps.scheduleStore) {
        return { statusCode: 200, body: { ok: true, briefing: null } };
      }
      const lookup = await loadScheduleTargetLookup(deps);
      const succeededPage = deps.scheduleStore.listRuns({ status: "succeeded", limit: 10 });
      let briefing: OfficeLatestBriefingView | null = null;
      for (const run of succeededPage.items) {
        const saved = deps.readScheduleRunOutput?.(run);
        const resolved = scheduleRunOutput(run, saved);
        const fullText = resolved.content ? stripPathsForUser(resolved.content) : "";
        if (!fullText.trim()) continue;
        const schedule = deps.scheduleStore.getSchedule(run.scheduleId);
        const target = schedule
          ? resolveScheduleTarget(schedule, lookup)
          : { executionMode: "heartbeat" as const, targetName: "默认办公助手", targetAvailable: true };
        briefing = {
          runId: run.id,
          scheduleId: run.scheduleId,
          scheduleName: stripPathsForUser(schedule?.name ?? "定时汇报"),
          targetName: stripPathsForUser(target.targetName),
          executionMode: target.executionMode,
          ...(target.targetBotId ? { targetBotId: target.targetBotId } : {}),
          ...(target.targetGroupId ? { targetGroupId: target.targetGroupId } : {}),
          finishedAt: run.finishedAt ?? run.plannedAt,
          outputPreview: buildPlainOutputPreview(fullText),
          outputText: fullText,
          outputTruncated: resolved.truncated,
        };
        break;
      }
      return { statusCode: 200, body: { ok: true, briefing } };
    }

    if (pathname === "/office/schedules" && method === "GET") {
      if (!deps.scheduleStore) {
        return { statusCode: 200, body: { ok: true, items: [], total: 0 } };
      }
      const limitRaw = Number(searchParams.get("limit") ?? 50);
      const offsetRaw = Number(searchParams.get("offset") ?? 0);
      const [lookup, page] = await Promise.all([
        loadScheduleTargetLookup(deps),
        Promise.resolve(deps.scheduleStore.listSchedules({
          offset: Number.isFinite(offsetRaw) ? offsetRaw : 0,
          limit: Number.isFinite(limitRaw) ? limitRaw : 50,
        })),
      ]);
      // 列表严禁调用 readScheduleRunOutput，仅从轻量内存索引取最新 runId。
      const lastRunIdBySchedule = new Map<string, string>();
      const recentRuns = deps.scheduleStore.listRuns({ limit: 100 });
      for (const r of recentRuns.items) {
        if (!lastRunIdBySchedule.has(r.scheduleId)) {
          lastRunIdBySchedule.set(r.scheduleId, r.id);
        }
      }
      return {
        statusCode: 200,
        body: {
          ok: true,
          items: page.items.map((sch) => toOfficeSchedulePublicView(sch, lookup, lastRunIdBySchedule.get(sch.id))),
          total: page.total,
        },
      };
    }

    if (pathname === "/office/schedules" && method === "POST") {
      if (!deps.scheduleStore) {
        throw new OfficeActionError({
          statusCode: 503,
          errorCode: "SCHEDULE_SERVICE_UNAVAILABLE",
          userMessage: "定时汇报服务暂不可用。",
          retryable: true,
        });
      }
      const raw = await request.readBody(32 * 1024);
      const body = isPlainObject(raw) ? raw : {};
      const name = typeof body.name === "string" ? body.name.trim().slice(0, 80) : "";
      const prompt = typeof body.prompt === "string" ? body.prompt.trim().slice(0, 2000) : "";
      if (!name || !prompt) {
        throw new OfficeActionError({
          statusCode: 400,
          errorCode: "SCHEDULE_FIELDS_REQUIRED",
          userMessage: "请填写汇报名称与任务内容。",
          retryable: false,
        });
      }
      const lookup = await loadScheduleTargetLookup(deps);
      const target = resolveRequestedTarget(body, lookup);
      const notificationChannelIds = resolveNotificationChannelIds(body, lookup);
      const parsed = typeof body.nlText === "string" && body.nlText.trim()
        ? parseOfficeScheduleNl(body.nlText)
        : buildOfficeScheduleFromPreset({
            frequencyPreset:
              body.frequencyPreset === "weekdays" || body.frequencyPreset === "weekly" || body.frequencyPreset === "monthly"
                ? (body.frequencyPreset as OfficeSchedulePreset)
                : "daily",
            time: typeof body.time === "string" ? body.time : "09:00",
            weekday: typeof body.weekday === "number" ? body.weekday : undefined,
            dayOfMonth: typeof body.dayOfMonth === "number" ? body.dayOfMonth : undefined,
          });
      const timezone = typeof body.timezone === "string" && body.timezone.trim() ? body.timezone.trim() : "Asia/Shanghai";
      const now = new Date();
      const nowIso = now.toISOString();
      const trigger: ScheduleTrigger = {
        type: "cron",
        expression: parsed.cronExpr,
        timezone,
      };
      const definition: ScheduleDefinition = {
        id: `office-sch-${randomUUID().slice(0, 12)}`,
        version: 1,
        status: "active",
        consecutiveFailures: 0,
        nextRunAt: computeNextRunAt(trigger, now),
        name,
        description: typeof body.description === "string" ? stripPathsForUser(body.description.trim()).slice(0, 300) : parsed.humanLabel,
        executionMode: target.executionMode,
        ...(target.targetGroupId ? { targetGroupId: target.targetGroupId, targetGroupName: target.targetGroupName } : {}),
        ...(target.targetBotId ? { targetBotId: target.targetBotId, targetBotName: target.targetBotName } : {}),
        trigger,
        prompt,
        notificationChannelIds,
        notifyOnFailure: true,
        notificationSummaryMaxChars: 500,
        maxRuntimeSeconds: 300,
        maxHeartbeatWaitSeconds: 60,
        maxConsecutiveFailures: 3,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      const created = deps.scheduleStore.createSchedule(definition);
      deps.scheduleEngine?.refresh();
      return {
        statusCode: 201,
        body: { ok: true, item: toOfficeSchedulePublicView(created, lookup) },
      };
    }

    const scheduleRunOutputMatch = pathname.match(/^\/office\/schedules\/([^/]+)\/runs\/([^/]+)\/output$/);
    if (scheduleRunOutputMatch && method === "GET") {
      if (!deps.scheduleStore) {
        throw new OfficeActionError({
          statusCode: 503,
          errorCode: "SCHEDULE_SERVICE_UNAVAILABLE",
          userMessage: "定时汇报服务暂不可用。",
          retryable: true,
        });
      }
      const id = decodeSegment(scheduleRunOutputMatch[1]!);
      const runId = decodeSegment(scheduleRunOutputMatch[2]!);
      const schedule = deps.scheduleStore.getSchedule(id);
      if (!schedule) {
        throw new OfficeActionError({
          statusCode: 404,
          errorCode: "SCHEDULE_NOT_FOUND",
          userMessage: "未找到对应的定时汇报。",
          retryable: false,
        });
      }
      const run = deps.scheduleStore.getRun(runId);
      if (!run || run.scheduleId !== id) {
        throw new OfficeActionError({
          statusCode: 404,
          errorCode: "SCHEDULE_RUN_NOT_FOUND",
          userMessage: "未找到对应的汇报记录。",
          retryable: false,
        });
      }
      const lookup = await loadScheduleTargetLookup(deps);
      const target = resolveScheduleTarget(schedule, lookup);
      const saved = deps.readScheduleRunOutput?.(run);
      const resolved = scheduleRunOutput(run, saved);
      const outputText = resolved.content ? stripPathsForUser(resolved.content) : "";
      const hasOutput = (resolved.source === "output" || resolved.source === "summary") && outputText.trim().length > 0;
      return {
        statusCode: 200,
        body: {
          ok: true,
          runId: run.id,
          scheduleId: schedule.id,
          scheduleName: stripPathsForUser(schedule.name),
          targetName: stripPathsForUser(target.targetName),
          executionMode: target.executionMode,
          ...(target.targetBotId ? { targetBotId: target.targetBotId } : {}),
          ...(target.targetGroupId ? { targetGroupId: target.targetGroupId } : {}),
          ...(run.finishedAt ? { finishedAt: run.finishedAt } : {}),
          outputText: hasOutput ? outputText : "",
          outputTruncated: hasOutput ? resolved.truncated : false,
          hasOutput,
        },
      };
    }

    const scheduleRunsMatch = pathname.match(/^\/office\/schedules\/([^/]+)\/runs$/);
    if (scheduleRunsMatch && method === "GET") {
      if (!deps.scheduleStore) {
        throw new OfficeActionError({
          statusCode: 503,
          errorCode: "SCHEDULE_SERVICE_UNAVAILABLE",
          userMessage: "定时汇报服务暂不可用。",
          retryable: true,
        });
      }
      const id = decodeSegment(scheduleRunsMatch[1]!);
      const schedule = deps.scheduleStore.getSchedule(id);
      if (!schedule) {
        throw new OfficeActionError({
          statusCode: 404,
          errorCode: "SCHEDULE_NOT_FOUND",
          userMessage: "未找到对应的定时汇报。",
          retryable: false,
        });
      }
      const limitRaw = Number(searchParams.get("limit") ?? OFFICE_SCHEDULE_RUN_LIST_DEFAULT_LIMIT);
      const offsetRaw = Number(searchParams.get("offset") ?? 0);
      const limit = Number.isFinite(limitRaw)
        ? Math.max(1, Math.min(OFFICE_SCHEDULE_RUN_LIST_MAX_LIMIT, Math.floor(limitRaw)))
        : OFFICE_SCHEDULE_RUN_LIST_DEFAULT_LIMIT;
      const offset = Number.isFinite(offsetRaw) ? Math.max(0, Math.floor(offsetRaw)) : 0;
      const page = deps.scheduleStore.listRuns({ scheduleId: id, limit, offset });
      const items = page.items.map((run) => toOfficeScheduleRunPublicView(run, deps.readScheduleRunOutput?.(run)));
      return {
        statusCode: 200,
        body: {
          ok: true,
          scheduleId: id,
          items,
          total: page.total,
          limit,
          offset,
          hasMore: offset + items.length < page.total,
        },
      };
    }

    const scheduleRunMatch = pathname.match(/^\/office\/schedules\/([^/]+)\/run$/);
    if (scheduleRunMatch && method === "POST") {
      if (!deps.scheduleStore) {
        throw new OfficeActionError({
          statusCode: 503,
          errorCode: "SCHEDULE_SERVICE_UNAVAILABLE",
          userMessage: "定时汇报服务暂不可用。",
          retryable: true,
        });
      }
      const id = decodeSegment(scheduleRunMatch[1]!);
      const existing = deps.scheduleStore.getSchedule(id);
      if (!existing) {
        throw new OfficeActionError({
          statusCode: 404,
          errorCode: "SCHEDULE_NOT_FOUND",
          userMessage: "未找到对应的定时汇报。",
          retryable: false,
        });
      }
      const lookup = await loadScheduleTargetLookup(deps);
      const target = resolveScheduleTarget(existing, lookup);
      if (!target.targetAvailable) {
        throw new OfficeActionError({
          statusCode: 409,
          errorCode: "SCHEDULE_TARGET_UNAVAILABLE",
          userMessage: "原执行对象已不可用，请先编辑重新指派。",
          retryable: false,
        });
      }
      const triggeredAt = new Date().toISOString();
      const run = deps.scheduleStore.createRun({
        scheduleId: existing.id,
        plannedAt: triggeredAt,
        now: triggeredAt,
      });
      deps.scheduleEngine?.dispatchRun(run.id);
      return {
        statusCode: 200,
        body: {
          ok: true,
          item: toOfficeSchedulePublicView(existing, lookup, run.id),
          runId: run.id,
          status: run.status,
          triggeredAt,
        },
      };
    }

    const scheduleItemMatch = pathname.match(/^\/office\/schedules\/([^/]+)$/);
    if (scheduleItemMatch && (method === "PATCH" || method === "PUT")) {
      if (!deps.scheduleStore) {
        throw new OfficeActionError({
          statusCode: 503,
          errorCode: "SCHEDULE_SERVICE_UNAVAILABLE",
          userMessage: "定时汇报服务暂不可用。",
          retryable: true,
        });
      }
      const id = decodeSegment(scheduleItemMatch[1]!);
      const existing = deps.scheduleStore.getSchedule(id);
      if (!existing) {
        throw new OfficeActionError({
          statusCode: 404,
          errorCode: "SCHEDULE_NOT_FOUND",
          userMessage: "未找到对应的定时汇报。",
          retryable: false,
        });
      }
      const raw = await request.readBody(32 * 1024);
      const body = isPlainObject(raw) ? raw : {};
      const nextName = typeof body.name === "string" && body.name.trim()
        ? body.name.trim().slice(0, 80)
        : existing.name;
      const nextPrompt = typeof body.prompt === "string" && body.prompt.trim()
        ? body.prompt.trim().slice(0, 2000)
        : existing.prompt;
      const timezone = typeof body.timezone === "string" && body.timezone.trim()
        ? body.timezone.trim()
        : existing.trigger.timezone || "Asia/Shanghai";

      let nextTrigger = existing.trigger;
      let parsedLabel: string | undefined;
      if (typeof body.nlText === "string" && body.nlText.trim()) {
        const parsed = parseOfficeScheduleNl(body.nlText);
        nextTrigger = { type: "cron", expression: parsed.cronExpr, timezone };
        parsedLabel = parsed.humanLabel;
      } else if (
        body.frequencyPreset !== undefined
        || body.time !== undefined
        || body.weekday !== undefined
        || body.dayOfMonth !== undefined
      ) {
        const parsed = buildOfficeScheduleFromPreset({
          frequencyPreset:
            body.frequencyPreset === "weekdays" || body.frequencyPreset === "weekly" || body.frequencyPreset === "monthly"
              ? (body.frequencyPreset as OfficeSchedulePreset)
              : "daily",
          time: typeof body.time === "string" ? body.time : "09:00",
          weekday: typeof body.weekday === "number" ? body.weekday : undefined,
          dayOfMonth: typeof body.dayOfMonth === "number" ? body.dayOfMonth : undefined,
        });
        nextTrigger = { type: "cron", expression: parsed.cronExpr, timezone };
        parsedLabel = parsed.humanLabel;
      }

      const nextDescription = typeof body.description === "string"
        ? stripPathsForUser(body.description.trim()).slice(0, 300)
        : parsedLabel ?? existing.description;

      const lookup = await loadScheduleTargetLookup(deps);
      const target = resolveRequestedTarget(body, lookup, existing);
      const notificationChannelIds = resolveNotificationChannelIds(body, lookup, existing);

      const nextRunAt = existing.status === "active"
        ? computeNextRunAt(nextTrigger, new Date())
        : existing.nextRunAt;
      const updated = deps.scheduleStore.updateSchedule(id, existing.version, (current) => ({
        ...current,
        name: nextName,
        description: nextDescription,
        prompt: nextPrompt,
        trigger: nextTrigger,
        executionMode: target.executionMode,
        targetGroupId: target.targetGroupId,
        targetGroupName: target.targetGroupName,
        targetBotId: target.targetBotId,
        targetBotName: target.targetBotName,
        notificationChannelIds,
        ...(nextRunAt ? { nextRunAt } : {}),
      }));
      deps.scheduleEngine?.refresh();
      return {
        statusCode: 200,
        body: { ok: true, item: toOfficeSchedulePublicView(updated, lookup) },
      };
    }

    if (scheduleItemMatch && method === "DELETE") {
      if (!deps.scheduleStore) {
        throw new OfficeActionError({
          statusCode: 503,
          errorCode: "SCHEDULE_SERVICE_UNAVAILABLE",
          userMessage: "定时汇报服务暂不可用。",
          retryable: true,
        });
      }
      const id = decodeSegment(scheduleItemMatch[1]!);
      const existing = deps.scheduleStore.getSchedule(id);
      if (!existing) {
        throw new OfficeActionError({
          statusCode: 404,
          errorCode: "SCHEDULE_NOT_FOUND",
          userMessage: "未找到对应的定时汇报。",
          retryable: false,
        });
      }
      deps.scheduleStore.deleteSchedule(id, existing.version);
      deps.scheduleEngine?.refresh();
      return {
        statusCode: 200,
        body: { ok: true, deletedId: id },
      };
    }

    const scheduleToggleMatch = pathname.match(/^\/office\/schedules\/([^/]+)\/toggle$/);
    if (scheduleToggleMatch && (method === "PATCH" || method === "POST")) {
      if (!deps.scheduleStore) {
        throw new OfficeActionError({
          statusCode: 503,
          errorCode: "SCHEDULE_SERVICE_UNAVAILABLE",
          userMessage: "定时汇报服务暂不可用。",
          retryable: true,
        });
      }
      const id = decodeSegment(scheduleToggleMatch[1]!);
      const raw = await request.readBody(8 * 1024);
      const enabled = isPlainObject(raw) ? raw.enabled : undefined;
      if (typeof enabled !== "boolean") {
        throw new OfficeActionError({
          statusCode: 400,
          errorCode: "INVALID_TOGGLE_VALUE",
          userMessage: "请指定开启或暂停状态。",
          retryable: false,
        });
      }
      const existing = deps.scheduleStore.getSchedule(id);
      if (!existing) {
        throw new OfficeActionError({
          statusCode: 404,
          errorCode: "SCHEDULE_NOT_FOUND",
          userMessage: "未找到对应的定时汇报。",
          retryable: false,
        });
      }
      const nextStatus = enabled ? "active" : "paused";
      const nextRunAt = enabled ? computeNextRunAt(existing.trigger, new Date()) : existing.nextRunAt;
      const updated = deps.scheduleStore.updateSchedule(id, existing.version, (current) => ({
        ...current,
        status: nextStatus,
        ...(nextRunAt ? { nextRunAt } : {}),
      }));
      const lookup = await loadScheduleTargetLookup(deps);
      deps.scheduleEngine?.refresh();
      return { statusCode: 200, body: { ok: true, item: toOfficeSchedulePublicView(updated, lookup) } };
    }

    if (pathname === "/office/team/experts" && method === "GET") {
      if (!deps.taskBotService) {
        return { statusCode: 200, body: { ok: true, experts: [] } };
      }
      const bots = await deps.taskBotService.store.listBots();
      const experts: OfficeExpertPublicView[] = bots
        .filter((b) => b.enabled !== false)
        .map((b) => ({
          id: b.id,
          name: b.name,
          description: stripPathsForUser(b.description ?? ""),
          enabled: b.enabled,
          ...(b.model ? { modelLabel: b.model } : {}),
          skillNames: (b.skills ?? []).map((s) => s.name).filter((n): n is string => Boolean(n)),
        }));
      return { statusCode: 200, body: { ok: true, experts } };
    }

    if (pathname === "/office/default-assistant/ensure" && method === "POST") {
      if (!deps.taskBotService) {
        throw new OfficeActionError({
          statusCode: 503,
          errorCode: "TASKBOT_SERVICE_UNAVAILABLE",
          userMessage: "办公助手服务暂不可用。",
          retryable: true,
        });
      }
      const ensured = await ensureDefaultOfficeAssistant({
        store: deps.taskBotService.store,
        unifiedProviderService: deps.unifiedProviderService,
      });
      return { statusCode: ensured.created ? 201 : 200, body: ensured };
    }

    if (pathname === "/office/tasks" && method === "GET") {
      const ledger = await buildOfficeTasksLedger({
        taskBotService: deps.taskBotService,
        botGroupService: deps.botGroupService,
        deliverablesIndex: deps.deliverablesIndex,
        localFoldersStore: deps.localFoldersStore,
        includeAllGroups: searchParams.get("includeAllGroups") === "1",
      });
      return { statusCode: 200, body: ledger as unknown as Record<string, unknown> };
    }

    const groupLocalFolderMatch = pathname.match(/^\/office\/botgroups\/([^/]+)\/local-folder$/);
    if (groupLocalFolderMatch && method === "PATCH") {
      if (!deps.botGroupService) {
        throw new OfficeActionError({
          statusCode: 503,
          errorCode: "BOTGROUP_SERVICE_UNAVAILABLE",
          userMessage: "办公协作群服务暂不可用。",
          retryable: true,
        });
      }
      const groupId = decodeSegment(groupLocalFolderMatch[1]!);
      const raw = await request.readBody(8 * 1024);
      const body = isPlainObject(raw) ? raw : {};
      if (!Object.prototype.hasOwnProperty.call(body, "folderId")) {
        throw new OfficeActionError({
          statusCode: 400,
          errorCode: "INVALID_LOCAL_FOLDER_ID",
          userMessage: "请提供 folderId（解除绑定传 null）。",
          retryable: false,
        });
      }
      const validated = await validateBindableLocalFolder(deps.localFoldersStore, body.folderId);
      const updated = await deps.botGroupService.updateGroup(groupId, {
        boundLocalFolderId: validated.folderId ?? null,
      });
      return {
        statusCode: 200,
        body: {
          ok: true,
          groupId: updated.id,
          ...(validated.folderId ? { boundLocalFolderId: validated.folderId } : {}),
          boundLocalFolderStatus: validated.status,
          ...(validated.alias ? { boundLocalFolderAlias: validated.alias } : {}),
          ...(validated.pathLabel ? { boundLocalFolderPathLabel: validated.pathLabel } : {}),
        },
      };
    }

    if (pathname === "/office/botgroups" && method === "GET") {
      if (!deps.botGroupService) {
        return { statusCode: 200, body: { ok: true, groups: [] } };
      }
      const groups = await deps.botGroupService.listGroups();
      return { statusCode: 200, body: { ok: true, groups: groups.map(toOfficeBotGroupView) } };
    }

    if (pathname === "/office/botgroups" && method === "POST") {
      if (!deps.botGroupService) {
        throw new OfficeActionError({
          statusCode: 503,
          errorCode: "BOTGROUP_SERVICE_UNAVAILABLE",
          userMessage: "办公协作群服务暂不可用。",
          retryable: true,
        });
      }
      const raw = await request.readBody(128 * 1024);
      const body = isPlainObject(raw) ? raw : {};
      // 办公协作群强制采用无 Git 仓文档模式，剥离任何传入的 workspacePath。
      const input: CreateBotGroupInput = {
        ...(typeof body.id === "string" ? { id: body.id } : {}),
        name: typeof body.name === "string" ? body.name : "",
        description: typeof body.description === "string" ? body.description : "",
        workspaceMode: "office_doc_only",
        members: Array.isArray(body.members) ? (body.members as CreateBotGroupInput["members"]) : [],
      };
      const created = await deps.botGroupService.createGroup(input);
      return { statusCode: 201, body: { ok: true, group: toOfficeBotGroupView(created) } };
    }

    const deliverablesBatchResult = await handleOfficeDeliverablesBatchRoutes(request, deps);
    if (deliverablesBatchResult) {
      return deliverablesBatchResult;
    }

    const localFoldersResult = await handleOfficeLocalFoldersRoutes(request, deps);
    if (localFoldersResult) {
      return localFoldersResult;
    }

    const channelsResult = await handleOfficeChannelRoutes(request, deps);
    if (channelsResult) {
      return channelsResult;
    }

    const sprint2Result = await handleOfficeSprint2Routes(request, deps);
    if (sprint2Result) {
      return sprint2Result;
    }

    const sprint3Result = await handleOfficeSprint3Routes(request, deps);
    if (sprint3Result) {
      return sprint3Result;
    }

    return {
      statusCode: 404,
      body: {
        ok: false,
        errorCode: "OFFICE_ROUTE_NOT_FOUND",
        userMessage: "未找到对应的办公服务接口。",
        retryable: false,
      },
    };
  } catch (error) {
    return toOfficeErrorResponse(error);
  }
}
