import type { BotGroupDemandAnchorItem, BotGroupMessage } from "./gateway-api"

export function demandFromMessage(
  m: BotGroupMessage
): BotGroupDemandAnchorItem | null {
  const meta = m.meta
  if (
    m.senderType !== "user" ||
    meta?.forcedInterrupt === true ||
    (Array.isArray(meta?.resolvedAskSeqs) && meta.resolvedAskSeqs.length) ||
    (typeof meta?.replyToAskSeq === "number" && meta.replyToAskSeq > 0) ||
    (typeof meta?.replyToAskId === "string" && meta.replyToAskId.trim())
  )
    return null
  const files = m.attachments ?? []
  const body = m.content
    .replace(
      /[A-Za-z]:[\\/][^\s"'\x60,;)]+|\/(?:Users|home|data|var|etc|tmp|opt|mnt|root)\/[^\s"'\x60,;)]+/g,
      "…"
    )
    .replace(/```[\s\S]*?(?:```|$)/g, "")
    .replace(/^[\t >#]+/gm, "")
    .replace(/\s+/g, " ")
    .trim()
  if (!body && !files.length) return null
  const name = files[0]?.originalName?.split(/[\\/]/).pop()
  return {
    seq: m.seq,
    senderName: m.senderName,
    createdAt: m.createdAt ?? "",
    preview: Array.from(body || name || "📎")
      .slice(0, 120)
      .join(""),
    attachmentCount: files.length,
    hasImage: files.some((f) => f.kind === "image"),
    isDecision: false,
  }
}

export function mergeDemands(
  items: BotGroupDemandAnchorItem[],
  additions: BotGroupDemandAnchorItem[]
) {
  const map = new Map(items.map((item) => [item.seq, item]))
  for (const item of additions) map.set(item.seq, item)
  return [...map.values()].sort((a, b) => a.seq - b.seq)
}

// 只有相邻或相交的窗口能合并，双向检查也覆盖从历史跳回较新位置。
export function joinedWindows(
  current: BotGroupMessage[],
  page: BotGroupMessage[]
) {
  return (
    !!current.length &&
    !!page.length &&
    page[page.length - 1]!.seq >= current[0]!.seq - 1 &&
    current[current.length - 1]!.seq >= page[0]!.seq - 1
  )
}
