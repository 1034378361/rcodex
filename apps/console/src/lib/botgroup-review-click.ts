export type Review = {
  enabled: boolean
  revision: number
  options: { optionIndex: number; optionId: string }[]
}

export type ReviewSelection = { review: Review; index: number; labels: string[] }

// 只接受显式选项事件，标签使用服务端原文，绝不合并普通消息参数。
export function reviewBody({ review, index, labels }: ReviewSelection, id?: string, seq?: number) {
  const option = review.options.find(o => o.optionIndex === index)
  const content = labels[index]
  if (!review.enabled || !option?.optionId || !content || !id || !seq ||
      !Number.isSafeInteger(review.revision)) throw new Error("Invalid review")
  const clientRequestId = Array.from(crypto.getRandomValues(new Uint8Array(16)),
    byte => byte.toString(16).padStart(2, "0")).join("")
  return { content, optionId: option.optionId, reviewRevision: review.revision,
    replyToAskId: id, replyToAskSeq: seq, clientRequestId }
}
