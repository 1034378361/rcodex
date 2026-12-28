import { requestJson } from "@/lib/gateway-api"
import type { TaskBotAvatar } from "@/lib/gateway-api"

/**
 * PRD-34 Phase 1 前端接口契约（严格对齐 adb1c7279 后端实现，零宿主机绝对路径）。
 */

export type MessageDeliverableCategory = "doc" | "sheet" | "ppt" | "pdf" | "image"
export type OfficeLocalFolderBindingStatus = "available" | "unavailable" | "unbound"
export type OfficeTaskProgressStatus = "running" | "waiting" | "unread" | "failed" | "idle"

export interface MessageDeliverableRef {
  artifactId: string
  versionGroupId: string
  versionNum: number
  displayTitle: string
  fileName: string
  category: MessageDeliverableCategory
  ext: string
  sizeBytes: number
  isPrecisionRevised?: boolean
  thumbReady?: boolean
}

export interface OfficeTaskGroupMemberSummary {
  botId: string
  name: string
  avatar?: TaskBotAvatar
  role: "lead" | "member"
}

export interface OfficeTaskGroupLedgerItem {
  groupId: string
  title: string
  members: OfficeTaskGroupMemberSummary[]
  status: OfficeTaskProgressStatus
  unreadDeliverableCount: number
  deliverableCount: number
  boundLocalFolderId?: string
  boundLocalFolderStatus: OfficeLocalFolderBindingStatus
  boundLocalFolderAlias?: string
  pendingAskCount: number
  lastMessagePreview?: string
  updatedAt: string
}

export interface OfficeTaskEmployeeLedgerItem {
  botId: string
  name: string
  avatar: TaskBotAvatar
  description: string
  pinned: boolean
  systemRole?: "office_default"
  threadId: string
  status: OfficeTaskProgressStatus
  unreadDeliverableCount: number
  deliverableCount: number
  boundLocalFolderId?: string
  boundLocalFolderStatus: OfficeLocalFolderBindingStatus
  boundLocalFolderAlias?: string
  lastMessagePreview?: string
  updatedAt: string
}

export interface OfficeTasksLedgerResponse {
  ok: true
  groups: OfficeTaskGroupLedgerItem[]
  employees: OfficeTaskEmployeeLedgerItem[]
  updatedAt: string
}

export interface EnsureDefaultAssistantResult {
  ok: boolean
  created?: boolean
  errorCode?: string
  userMessage?: string
  suggestedAction?: string
  bot?: {
    id: string
    name: string
    description: string
    avatar: TaskBotAvatar
    enabled: boolean
    systemRole: "office_default"
    sourceTemplateId?: string
    managedOutputs: boolean
    permissionMode: string
    worktreeMode: string
    provider?: string
    providerConfigId?: string
    model?: string
    skills: string[]
  }
}

export interface LocalFolderBindingResponse {
  ok: boolean
  boundLocalFolderId?: string
  boundLocalFolderStatus: OfficeLocalFolderBindingStatus
  boundLocalFolderAlias?: string
  boundLocalFolderPathLabel?: string
}

/** 幂等惰性自举内置「办公总助」（仅办公入口触发，无可用模型返回 NO_MODEL_CONFIGURED）。 */
export async function ensureDefaultOfficeAssistant(): Promise<EnsureDefaultAssistantResult> {
  try {
    return await requestJson<EnsureDefaultAssistantResult>(
      "/office/default-assistant/ensure",
      { method: "POST" }
    )
  } catch (err) {
    const rec = err as {
      errorCode?: unknown
      userMessage?: unknown
      suggestedAction?: unknown
      details?: Record<string, unknown> | null
    }
    const details = rec?.details ?? null
    const errorCode =
      typeof details?.errorCode === "string"
        ? details.errorCode
        : typeof rec?.errorCode === "string"
          ? rec.errorCode
          : "ENSURE_ASSISTANT_FAILED"
    const userMessage =
      typeof details?.userMessage === "string"
        ? details.userMessage
        : typeof rec?.userMessage === "string"
          ? rec.userMessage
          : err instanceof Error && err.message
            ? err.message
            : "暂时无法创建办公总助，请先检查模型服务配置。"
    const suggestedAction =
      typeof details?.suggestedAction === "string"
        ? details.suggestedAction
        : typeof rec?.suggestedAction === "string"
          ? rec.suggestedAction
          : undefined
    return { ok: false, errorCode, userMessage, suggestedAction }
  }
}

/** 单次拉取统一办公台账（员工群 + 数字员工），杜绝 N+1 轮询。 */
export async function fetchOfficeTasksLedger(opts?: {
  includeAllGroups?: boolean
  signal?: AbortSignal
}): Promise<OfficeTasksLedgerResponse | null> {
  try {
    const qs = opts?.includeAllGroups ? "?includeAllGroups=1" : ""
    const resp = await requestJson<Partial<OfficeTasksLedgerResponse>>(
      `/office/tasks${qs}`,
      { method: "GET", signal: opts?.signal }
    )
    return {
      ok: true,
      groups: Array.isArray(resp.groups) ? resp.groups : [],
      employees: Array.isArray(resp.employees) ? resp.employees : [],
      updatedAt: typeof resp.updatedAt === "string" ? resp.updatedAt : new Date().toISOString(),
    }
  } catch {
    return null
  }
}

/** 绑定或解绑单聊任务只读本地目录（绝不写入 Agent workspacePath）。 */
export async function bindTaskBotLocalFolder(
  botId: string,
  folderId: string | null,
  threadId = "primary"
): Promise<LocalFolderBindingResponse> {
  return requestJson<LocalFolderBindingResponse>(
    `/taskbots/${encodeURIComponent(botId)}/chats/${encodeURIComponent(threadId)}/local-folder`,
    {
      method: "PATCH",
      body: JSON.stringify({ folderId }),
    }
  )
}

/** 绑定或解绑办公协作群只读本地目录。 */
export async function bindBotGroupLocalFolder(
  groupId: string,
  folderId: string | null
): Promise<LocalFolderBindingResponse> {
  return requestJson<LocalFolderBindingResponse>(
    `/office/botgroups/${encodeURIComponent(groupId)}/local-folder`,
    {
      method: "PATCH",
      body: JSON.stringify({ folderId }),
    }
  )
}

export {
  formatDeliverableSize,
  OFFICE_ARTIFACT_PREVIEW_MAX_BYTES,
} from "@/office/office-artifact-helpers"
