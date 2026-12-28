import type { BotGroupService } from "../botgroup/botgroup-service.js";
import type { BotGroupPublicView } from "../botgroup/botgroup-types.js";
import type { TaskBotService } from "../taskbot-service.js";
import type { TaskBotAvatarConfig, TaskBotChatThreadSummary, TaskBotConfig } from "../taskbot-types.js";
import type { DeliverablesIndex } from "./deliverables-index.js";
import {
  loadLocalFolderStatusMap,
  resolveLocalFolderBindingStatus,
} from "./office-local-folder-binding.js";
import type { OfficeLocalFoldersStore } from "./office-local-folders-store.js";
import {
  stripPathsForUser,
  type OfficeLocalFolderBindingStatus,
  type OfficeTaskProgressStatus,
} from "./office-types.js";

const MAX_LEDGER_GROUPS = 100;
const MAX_LEDGER_EMPLOYEES = 100;

export interface OfficeTaskGroupMemberSummary {
  botId: string;
  name: string;
  avatar?: TaskBotAvatarConfig;
  role: "lead" | "member";
}

export interface OfficeTaskGroupLedgerItem {
  groupId: string;
  title: string;
  members: OfficeTaskGroupMemberSummary[];
  status: OfficeTaskProgressStatus;
  unreadDeliverableCount: number;
  deliverableCount: number;
  boundLocalFolderId?: string;
  boundLocalFolderStatus: OfficeLocalFolderBindingStatus;
  boundLocalFolderAlias?: string;
  pendingAskCount: number;
  lastMessagePreview?: string;
  updatedAt: string;
}

export interface OfficeTaskEmployeeLedgerItem {
  botId: string;
  name: string;
  avatar: TaskBotAvatarConfig;
  description: string;
  pinned: boolean;
  systemRole?: "office_default";
  threadId: string;
  status: OfficeTaskProgressStatus;
  unreadDeliverableCount: number;
  deliverableCount: number;
  boundLocalFolderId?: string;
  boundLocalFolderStatus: OfficeLocalFolderBindingStatus;
  boundLocalFolderAlias?: string;
  lastMessagePreview?: string;
  updatedAt: string;
}

export interface OfficeTasksLedgerResponse {
  ok: true;
  groups: OfficeTaskGroupLedgerItem[];
  employees: OfficeTaskEmployeeLedgerItem[];
  updatedAt: string;
}

function mapGroupStatus(group: BotGroupPublicView, unreadDeliverableCount: number): OfficeTaskProgressStatus {
  const stats = group.stats;
  if ((stats.runningWorkerCount ?? 0) > 0 || stats.taskStatus === "running") {
    return "running";
  }
  if (
    stats.pendingAsk
    || (stats.pendingAskCount ?? 0) > 0
    || (stats.pendingApprovalCount ?? 0) > 0
    || (stats.pendingInputCount ?? 0) > 0
    || stats.taskStatus === "waiting"
  ) {
    return "waiting";
  }
  if (stats.taskStatus === "failed") {
    return "failed";
  }
  if (unreadDeliverableCount > 0) {
    return "unread";
  }
  return "idle";
}

function mapEmployeeStatus(
  isRunning: boolean,
  thread: TaskBotChatThreadSummary | undefined,
  unreadDeliverableCount: number,
): OfficeTaskProgressStatus {
  if (isRunning || thread?.status === "running") {
    return "running";
  }
  if (
    thread?.status === "waiting_approval"
    || thread?.status === "waiting_input"
    || thread?.pendingApproval
    || thread?.pendingInput
  ) {
    return "waiting";
  }
  if (thread?.status === "error") {
    return "failed";
  }
  if (unreadDeliverableCount > 0) {
    return "unread";
  }
  return "idle";
}

export interface BuildOfficeTasksLedgerDeps {
  taskBotService?: Pick<TaskBotService, "store" | "runningChatCount">;
  botGroupService?: Pick<BotGroupService, "listGroups">;
  deliverablesIndex?: Pick<DeliverablesIndex, "getCountsSnapshot">;
  localFoldersStore?: OfficeLocalFoldersStore;
  includeAllGroups?: boolean;
  now?: () => Date;
}

/**
 * 构建 v2 单左侧栏统一聚合台账（GET /office/tasks）：
 * - 单次并发预取 bots / groups / deliverablesCounts / localFolderStatuses，杜绝 N+1 盘扫；
 * - 严格有界返回（groups ≤ 100，employees ≤ 100）；
 * - 零宿主机绝对路径泄露；
 * - 100% 向后兼容 Mobile 端 `/taskbots/:botId/chat` 与定时任务。
 */
export async function buildOfficeTasksLedger(
  deps: BuildOfficeTasksLedgerDeps,
): Promise<OfficeTasksLedgerResponse> {
  const nowIso = (deps.now?.() ?? new Date()).toISOString();
  const [bots, rawGroups, counts, folderMap] = await Promise.all([
    deps.taskBotService ? deps.taskBotService.store.listBots().catch(() => [] as TaskBotConfig[]) : Promise.resolve([]),
    deps.botGroupService ? deps.botGroupService.listGroups().catch(() => [] as BotGroupPublicView[]) : Promise.resolve([]),
    deps.deliverablesIndex
      ? deps.deliverablesIndex.getCountsSnapshot().catch(() => ({
          bySessionId: new Map<string, { count: number; latestAt: string }>(),
          byGroupId: new Map<string, { count: number; latestAt: string }>(),
        }))
      : Promise.resolve({
          bySessionId: new Map<string, { count: number; latestAt: string }>(),
          byGroupId: new Map<string, { count: number; latestAt: string }>(),
        }),
    loadLocalFolderStatusMap(deps.localFoldersStore),
  ]);

  const botById = new Map(bots.map((b) => [b.id, b]));
  const enabledBots = bots.filter((b) => b.enabled !== false);

  const threadResults = await Promise.all(
    enabledBots.map(async (bot) => {
      const threads = deps.taskBotService
        ? await deps.taskBotService.store.listChatThreads(bot.id).catch(() => [] as TaskBotChatThreadSummary[])
        : [];
      const primary = threads.find((t) => t.id === "primary") ?? threads[0];
      return [bot.id, primary] as const;
    }),
  );
  const threadByBotId = new Map(threadResults);

  const employees: OfficeTaskEmployeeLedgerItem[] = enabledBots
    .map((bot) => {
      const thread = threadByBotId.get(bot.id);
      const sessionKey = `taskbot:${bot.id}`;
      const deliv = counts.bySessionId.get(sessionKey);
      const deliverableCount = deliv?.count ?? 0;
      const isRunning = deps.taskBotService ? deps.taskBotService.runningChatCount(bot.id) > 0 : false;
      const unreadDeliverableCount =
        deliv && thread?.lastMessageAt && deliv.latestAt > thread.lastMessageAt
          ? 1
          : 0;
      const boundLocalFolderId = thread?.boundLocalFolderId;
      const folderStatus = resolveLocalFolderBindingStatus(boundLocalFolderId, folderMap);
      const folderInfo = boundLocalFolderId ? folderMap.get(boundLocalFolderId) : undefined;
      const updatedAt = thread?.updatedAt && thread.updatedAt > bot.updatedAt
        ? thread.updatedAt
        : bot.updatedAt;
      return {
        botId: bot.id,
        name: bot.name,
        avatar: bot.avatar,
        description: stripPathsForUser(bot.description ?? ""),
        pinned: Boolean(bot.pinnedAt),
        ...(bot.systemRole ? { systemRole: bot.systemRole } : {}),
        threadId: thread?.id ?? "primary",
        status: mapEmployeeStatus(isRunning, thread, unreadDeliverableCount),
        unreadDeliverableCount,
        deliverableCount,
        ...(boundLocalFolderId ? { boundLocalFolderId } : {}),
        boundLocalFolderStatus: folderStatus,
        ...(folderInfo?.alias ? { boundLocalFolderAlias: folderInfo.alias } : {}),
        ...(thread?.lastMessagePreview
          ? { lastMessagePreview: stripPathsForUser(thread.lastMessagePreview) }
          : {}),
        updatedAt,
      };
    })
    .sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      if (a.systemRole === "office_default" && b.systemRole !== "office_default") return -1;
      if (b.systemRole === "office_default" && a.systemRole !== "office_default") return 1;
      return b.updatedAt.localeCompare(a.updatedAt);
    })
    .slice(0, MAX_LEDGER_EMPLOYEES);

  const officeGroups = deps.includeAllGroups
    ? rawGroups.filter((g) => g.enabled !== false)
    : rawGroups.filter((g) => g.enabled !== false && g.workspaceMode === "office_doc_only");

  const groups: OfficeTaskGroupLedgerItem[] = officeGroups
    .map((group) => {
      const deliv = counts.byGroupId.get(group.id);
      const deliverableCount = deliv?.count ?? 0;
      const unreadDeliverableCount =
        deliv && group.stats.lastMessageAt && deliv.latestAt > group.stats.lastMessageAt
          ? 1
          : 0;
      const boundLocalFolderId = group.boundLocalFolderId;
      const folderStatus = resolveLocalFolderBindingStatus(boundLocalFolderId, folderMap);
      const folderInfo = boundLocalFolderId ? folderMap.get(boundLocalFolderId) : undefined;
      return {
        groupId: group.id,
        title: group.name,
        members: group.members.slice(0, 8).map((m) => {
          const matchedBot = botById.get(m.botId);
          return {
            botId: m.botId,
            name: m.name || matchedBot?.name || m.handle,
            ...(matchedBot?.avatar ? { avatar: matchedBot.avatar } : {}),
            role: m.isLead ? ("lead" as const) : ("member" as const),
          };
        }),
        status: mapGroupStatus(group, unreadDeliverableCount),
        unreadDeliverableCount,
        deliverableCount,
        ...(boundLocalFolderId ? { boundLocalFolderId } : {}),
        boundLocalFolderStatus: folderStatus,
        ...(folderInfo?.alias ? { boundLocalFolderAlias: folderInfo.alias } : {}),
        pendingAskCount: group.stats.pendingAskCount ?? 0,
        ...(group.stats.lastMessagePreview
          ? { lastMessagePreview: stripPathsForUser(group.stats.lastMessagePreview) }
          : {}),
        updatedAt: group.stats.lastMessageAt && group.stats.lastMessageAt > group.updatedAt
          ? group.stats.lastMessageAt
          : group.updatedAt,
      };
    })
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, MAX_LEDGER_GROUPS);

  return {
    ok: true,
    groups,
    employees,
    updatedAt: nowIso,
  };
}
