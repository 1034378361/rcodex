import * as React from "react"

export type ChatQuoteTargetKind = "session" | "taskbot" | "botgroup"

export interface RecentChatTarget {
  kind: ChatQuoteTargetKind
  id: string
  title: string
  updatedAt: number
}

export interface PendingChatQuote {
  targetKind: ChatQuoteTargetKind | "new-session"
  targetId?: string
  text: string
  nonce: number
}

let recentChat: RecentChatTarget | null = null
let pendingQuote: PendingChatQuote | null = null
let quoteNonce = 0
const listeners = new Set<() => void>()

function emit() {
  for (const listener of listeners) {
    listener()
  }
}

export function subscribeChatQuote(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getRecentChatTarget(): RecentChatTarget | null {
  return recentChat
}

export function recordRecentChatTarget(target: Omit<RecentChatTarget, "updatedAt">): void {
  const id = target.id.trim()
  if (!id) return
  const title = target.title.trim() || id
  if (recentChat && recentChat.kind === target.kind && recentChat.id === id && recentChat.title === title) {
    return
  }
  recentChat = { ...target, id, title, updatedAt: Date.now() }
  emit()
}

export function enqueuePendingChatQuote(input: {
  targetKind: ChatQuoteTargetKind | "new-session"
  targetId?: string
  text: string
}): PendingChatQuote {
  quoteNonce += 1
  pendingQuote = {
    targetKind: input.targetKind,
    targetId: input.targetId?.trim() || undefined,
    text: input.text,
    nonce: quoteNonce,
  }
  emit()
  return pendingQuote
}

export function getPendingChatQuote(): PendingChatQuote | null {
  return pendingQuote
}

export function consumePendingChatQuote(nonce: number): PendingChatQuote | null {
  if (!pendingQuote || pendingQuote.nonce !== nonce) return null
  const current = pendingQuote
  pendingQuote = null
  emit()
  return current
}

/** 将引用文件路径追加至草稿末尾，严禁覆盖用户已有未发送内容。 */
export function appendQuotedPath(currentDraft: string, quotedPath: string): string {
  const pathText = quotedPath.trim()
  if (!pathText) return currentDraft
  if (!currentDraft.trim()) return `${pathText} `
  const needsSpace = !/[\s\n]$/.test(currentDraft)
  return `${currentDraft}${needsSpace ? " " : ""}${pathText} `
}

export function useRecentChatTarget(): RecentChatTarget | null {
  return React.useSyncExternalStore(subscribeChatQuote, getRecentChatTarget, getRecentChatTarget)
}

export function usePendingChatQuote(
  kinds: Array<ChatQuoteTargetKind | "new-session">,
  active: boolean,
  onConsume: (quote: PendingChatQuote) => void
): void {
  const pending = React.useSyncExternalStore(subscribeChatQuote, getPendingChatQuote, getPendingChatQuote)
  const onConsumeRef = React.useRef(onConsume)
  React.useLayoutEffect(() => {
    onConsumeRef.current = onConsume
  })

  React.useEffect(() => {
    if (!active || !pending) return
    if (!kinds.includes(pending.targetKind)) return
    const claimed = consumePendingChatQuote(pending.nonce)
    if (claimed) {
      onConsumeRef.current(claimed)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, pending?.nonce])
}
