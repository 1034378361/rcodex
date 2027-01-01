/**
 * 协作群运行中原生追加（task_input_status）纯只读观测模块：
 * 统一由后端 `POST /botgroups/:groupId/messages` 调度 steer / queue，
 * 本模块仅负责零正文状态记录的 `version` 单调合并与微胶囊文案映射。
 */

export type BotGroupActiveInputStatus =
  | "recorded"
  | "sending"
  | "accepted"
  | "rejected_not_applied"
  | "uncertain"
  | "revoked"

export interface BotGroupActiveInputView {
  inputId: string
  clientInputId: string
  taskId: string
  intentId: string
  expectedTurnId: string
  mode: "append_current"
  status: BotGroupActiveInputStatus
  version: number
  reasonCode?: string
  createdAt: string
  updatedAt: string
}

export interface TaskInputStatusEvent {
  type: "task_input_status"
  groupId: string
  taskId: string
  intentId: string
  inputId: string
  clientInputId: string
  status: BotGroupActiveInputStatus
  version: number
  reasonCode?: string
  updatedAt: string
}

export interface BotGroupActiveInputLocalEntry extends BotGroupActiveInputView {
  groupId: string
  botId?: string
  botName?: string
  text?: string
  textPreview?: string
}

export function buildActiveInputPreview(text: string, maxChars = 60): string {
  const compact = text.replace(/\s+/g, " ").trim()
  if (compact.length <= maxChars) return compact
  return `${compact.slice(0, maxChars)}…`
}

function isSameActiveInput(
  a: Pick<BotGroupActiveInputView, "inputId" | "clientInputId">,
  b: Pick<BotGroupActiveInputView, "inputId" | "clientInputId">
): boolean {
  return (
    (Boolean(a.inputId) && a.inputId === b.inputId) ||
    (Boolean(a.clientInputId) && a.clientInputId === b.clientInputId)
  )
}

/**
 * 按 `version` 单调递增合并单条状态更新；
 * 无论 SSE 与 `GET /inputs` 谁先到达，均保留高版本状态并补齐缺失的定位与本地摘要字段。
 */
export function mergeActiveInputView(
  current: ReadonlyArray<BotGroupActiveInputLocalEntry>,
  incoming: BotGroupActiveInputView & {
    groupId: string
    botId?: string
    botName?: string
    text?: string
    textPreview?: string
  }
): BotGroupActiveInputLocalEntry[] {
  const idx = current.findIndex((item) => isSameActiveInput(item, incoming))
  if (idx === -1) {
    return [
      {
        ...incoming,
        textPreview:
          incoming.textPreview ??
          (incoming.text ? buildActiveInputPreview(incoming.text) : undefined),
      },
      ...current,
    ]
  }
  const existing = current[idx]!
  const backfilledFields: Partial<BotGroupActiveInputLocalEntry> = {
    ...(existing.expectedTurnId ? {} : incoming.expectedTurnId ? { expectedTurnId: incoming.expectedTurnId } : {}),
    ...(existing.intentId ? {} : incoming.intentId ? { intentId: incoming.intentId } : {}),
    ...(existing.botId ? {} : incoming.botId ? { botId: incoming.botId } : {}),
    ...(existing.botName ? {} : incoming.botName ? { botName: incoming.botName } : {}),
    ...(existing.text ? {} : incoming.text ? { text: incoming.text } : {}),
    ...(existing.textPreview
      ? {}
      : (incoming.textPreview ?? (incoming.text ? buildActiveInputPreview(incoming.text) : undefined))
        ? {
            textPreview:
              incoming.textPreview ??
              (incoming.text ? buildActiveInputPreview(incoming.text) : undefined),
          }
        : {}),
  }
  const hasBackfill = Object.keys(backfilledFields).length > 0

  if (incoming.version < existing.version) {
    if (!hasBackfill) return [...current]
    const next = current.slice()
    next[idx] = { ...existing, ...backfilledFields }
    return next
  }
  if (incoming.version === existing.version) {
    const incomingUpdated = incoming.updatedAt || ""
    const existingUpdated = existing.updatedAt || ""
    const shouldPatch =
      hasBackfill ||
      Boolean(incoming.reasonCode && !existing.reasonCode) ||
      Boolean(incomingUpdated && incomingUpdated > existingUpdated)
    if (!shouldPatch) {
      return [...current]
    }
    const next = current.slice()
    next[idx] = {
      ...existing,
      ...backfilledFields,
      reasonCode: incoming.reasonCode ?? existing.reasonCode,
      updatedAt:
        incomingUpdated && incomingUpdated > existingUpdated
          ? incomingUpdated
          : existing.updatedAt,
    }
    return next
  }
  const merged: BotGroupActiveInputLocalEntry = {
    ...existing,
    ...incoming,
    expectedTurnId: incoming.expectedTurnId || existing.expectedTurnId,
    intentId: incoming.intentId || existing.intentId,
    botId: incoming.botId ?? existing.botId,
    botName: incoming.botName ?? existing.botName,
    text: incoming.text ?? existing.text,
    textPreview:
      incoming.textPreview ??
      existing.textPreview ??
      (incoming.text ? buildActiveInputPreview(incoming.text) : undefined),
    reasonCode: incoming.reasonCode,
  }
  const next = current.slice()
  next[idx] = merged
  return next
}

export function mergeActiveInputList(
  current: ReadonlyArray<BotGroupActiveInputLocalEntry>,
  groupId: string,
  items: ReadonlyArray<BotGroupActiveInputView>
): BotGroupActiveInputLocalEntry[] {
  let next = [...current]
  for (const item of items) {
    next = mergeActiveInputView(next, { ...item, groupId })
  }
  return next.sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0))
}

export interface ActiveInputStatusMeta {
  label: string
  variant: "info" | "success" | "warning" | "default"
  isTerminal: boolean
}

/** 严禁将 `recorded` 渲染成“已生效”。 */
export function getActiveInputStatusMeta(
  status: BotGroupActiveInputStatus
): ActiveInputStatusMeta {
  switch (status) {
    case "recorded":
      return {
        label: "已登记等待注入",
        variant: "info",
        isTerminal: false,
      }
    case "sending":
      return {
        label: "正在注入当前任务",
        variant: "info",
        isTerminal: false,
      }
    case "accepted":
      return {
        label: "已追加至当前任务",
        variant: "success",
        isTerminal: true,
      }
    case "rejected_not_applied":
      return {
        label: "未能注入",
        variant: "warning",
        isTerminal: true,
      }
    case "uncertain":
      return {
        label: "注入结果待确认",
        variant: "warning",
        isTerminal: false,
      }
    case "revoked":
      return {
        label: "已随停止撤销",
        variant: "default",
        isTerminal: true,
      }
  }
}
