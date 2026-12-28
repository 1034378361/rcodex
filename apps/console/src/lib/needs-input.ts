export const kinds = {
  computer_use_takeover: "人工接管",
  approval: "审批",
  input_request: "提问",
  botgroup_ask: "待拍板",
}
export interface Need {
  id: string
  kind: keyof typeof kinds
  domain: "taskbot" | "session" | "botgroup"
  actionMode: string
  title: string
  sourceTitle: string
  summary?: string
  createdAt: string
  expiresAt?: string
  riskLevel?: string
  target: {
    sessionId?: string
    botId?: string
    threadId?: string
    groupId?: string
    messageId?: string
    seq?: number
    requestId?: string
    approvalId?: string
  }
  inlinePayload?: {
    options?: string[]
    questionId?: string
    allowAlways?: boolean
    review?: {
      revision: number
      optionId?: string
      directEnabled: boolean
      nextTargetName?: string
      nextTaskPreview?: string
      options?: {
        optionIndex: number
        optionId: string
        nextTargetName?: string
        nextTaskPreview?: string
      }[]
    }
  }
}
export type Counts = {
  revision: number
  totalPendingCount: number
  runningSummary: { total: number }
}
export type Inbox = Counts & { items: Need[]; truncated: boolean }
export function inline(n: Need) {
  const p = n.inlinePayload,
    t = n.target
  if (n.actionMode !== "inline_action" || n.riskLevel === "L3") return false
  if (n.kind === "approval")
    return !!(
      t.sessionId &&
      t.approvalId &&
      ["L1", "L2", ""].includes(n.riskLevel ?? "")
    )
  if (!p?.options?.length) return false
  if (n.kind === "input_request")
    return !!(t.sessionId && t.requestId && p.questionId)
  if (
    n.kind !== "botgroup_ask" ||
    !t.groupId ||
    !t.messageId ||
    !t.seq ||
    p.options.length < 2 ||
    p.options.length > 6
  )
    return false
  const r = p.review
  return (
    !r ||
    !!(
      r.directEnabled &&
      r.optionId &&
      r.options?.some((o) => o.optionId === r.optionId) &&
      Number.isSafeInteger(r.revision) &&
      p.options.every((_, i) => {
        const o = r.options?.find((x) => x.optionIndex === i)
        return (
          o?.optionId &&
          (o.nextTargetName || r.nextTargetName) &&
          (o.nextTaskPreview || r.nextTaskPreview)
        )
      })
    )
  )
}
export function action(
  n: Need,
  index: number,
  decision: string,
  questionId?: string
) {
  if (!inline(n)) throw Error()
  const t = n.target,
    p = n.inlinePayload,
    e = encodeURIComponent
  const path = "/sessions/" + e(t.sessionId ?? "")
  if (n.kind === "approval") {
    if (
      !["approved", "rejected"].includes(decision) &&
      !(decision === "always" && p?.allowAlways)
    )
      throw Error()
    return {
      path: path + "/approvals/" + e(t.approvalId!) + "/resolve",
      body: { decision },
    }
  }
  const content = p?.options?.[index]
  if (!content) throw Error()
  if (n.kind === "input_request") {
    if (!questionId) throw Error()
    return {
      path:
        (n.domain === "taskbot" && t.botId
          ? "/taskbots/" +
            e(t.botId) +
            (t.threadId
              ? "/chats/" + e(t.threadId) + "/inputs/"
              : "/chat/inputs/")
          : path + "/input-requests/") +
        e(t.requestId!) +
        "/resolve",
      body: { answers: { [questionId]: [content] } },
    }
  }
  const r = p?.review
  return {
    path: "/botgroups/" + e(t.groupId!) + "/messages",
    body: {
      content,
      replyToAskId: t.messageId,
      replyToAskSeq: t.seq,
      ...(r
        ? {
            optionId: r.options!.find((o) => o.optionIndex === index)!.optionId,
            reviewRevision: r.revision,
          }
        : {}),
      clientRequestId: Array.from(
        crypto.getRandomValues(new Uint8Array(16)),
        (b) => b.toString(16).padStart(2, "0")
      ).join(""),
    },
  }
}

// 仅响应 Alt+I，保留命令面板和系统组合键。
export function isNeedsInputShortcut(
  event: Pick<
    KeyboardEvent,
    "code" | "altKey" | "metaKey" | "ctrlKey" | "shiftKey" | "isComposing"
  >
) {
  return (
    event.code === "KeyI" &&
    event.altKey &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.isComposing
  )
}
