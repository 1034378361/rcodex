import { BotGroupTaskLedger, type PersistedTaskRecord } from "./botgroup-task-ledger.js";
import type { BotGroupPendingAskItem } from "./botgroup-types.js";

export function reviewState(task: PersistedTaskRecord | undefined, id: string, seq: number, workId: string, revision: number) {
  const work = task?.reviews?.find(w => w.workId === workId);
  if (work?.previous?.some(r => r.ask.id === id && r.ask.seq === seq)) return "resolved";
  if (!task || !work || work.ask?.id !== id || work.ask.seq !== seq || work.revision !== revision) return "dismissed";
  if (work.decision) return "resolved";
  return !work.frozen && task.pendingAskSeqs.includes(seq) && (task.status === "running" || task.status === "waiting_user")
    ? "pending" : "dismissed";
}

// 索引仅提供候选项。旧群不读台账，含版本卡的群每次只读一次热台账，不扫描历史消息。
export async function projectPendingReviews(dir: string, groupId: string, items: BotGroupPendingAskItem[]) {
  if (!items.some(item => item.review)) return items;
  const { tasks } = await new BotGroupTaskLedger(dir, groupId).read();
  const byId = new Map<string, PersistedTaskRecord>();
  for (const task of Object.values(tasks)) {
    for (const work of task.reviews ?? []) if (work.ask) byId.set(work.ask.id, task);
  }
  return items.filter(item => {
    const { review, messageId, seq } = item;
    if (!review) return true;
    return reviewState(byId.get(messageId), messageId, seq, review.workId, review.revision) === "pending";
  });
}
