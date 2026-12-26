import type { BotGroupTaskLedgerFile } from "./botgroup-task-ledger.js";

// 写入成功后只保留整群状态和结算时间，不在桌宠轮询时读取台账或扫描消息。
export function groupPetActivity(file: BotGroupTaskLedgerFile) {
  let latest = "";
  let result: "completed" | "failed" | "idle" = "idle";
  let waiting = false;
  for (const task of Object.values(file.tasks)) {
    if (task.status === "running") return { status: "running" as const, at: "" };
    if (task.status === "waiting_user") waiting = true;
    const at = task.settledAt ?? task.updatedAt;
    if (at <= latest) continue;
    latest = at;
    result = task.status === "completed" || task.status === "failed" ? task.status : "idle";
  }
  if (waiting) return { status: "waiting" as const, at: "" };
  return { status: result, at: result === "idle" ? "" : latest };
}
