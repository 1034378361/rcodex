import {applyQualityCheck, type QualityCheckChange} from "./botgroup-quality-check.js";
import {applyWork, type WorkChange} from "./botgroup-work-review.js";
import { randomUUID } from "node:crypto";
import type { PersistedTaskRecord, PersistedDispatchIntent } from "./botgroup-task-ledger.js";
import { BotGroupValidationError } from "./botgroup-types.js";

export interface HandoffReceipt {
  id:string;
  sourceIntent:string;
  turnId:string;
  targets:string[];
  acceptedAt:string;
  state:"accepted"|"committed"|"cancelled"|"interrupted"|"rejected";
  intents?:string[];
  change?:WorkChange;
  qualityCheck?:QualityCheckChange;
}

function requireValid(ok:unknown): asserts ok {
  if(!ok) throw new BotGroupValidationError("交棒记录不可用，请核对任务","botgroup_ledger_unavailable",503);
}

export function reserveReceipt(
  t:PersistedTaskRecord,
  sourceIntent:string,
  turnId:string,
  targets:string[],
  change?:WorkChange,
  qualityCheck?:QualityCheckChange,
) {
  const rows=t.handoffReceipts ??= [];
  const old=rows.find(row=>row.turnId===turnId);
  requireValid(t.status==="running" && t.intents.some(i=>i.intentId===sourceIntent && i.status==="dispatched"));
  if(old) {
    requireValid(old.state==="accepted" && old.sourceIntent===sourceIntent && JSON.stringify(old.targets)===JSON.stringify(targets));
    return old.id;
  }
  requireValid(rows.length<128 && targets.length && targets.every(Boolean));
  const id=randomUUID();
  rows.push({id,sourceIntent,turnId,targets,change,qualityCheck,state:"accepted",acceptedAt:new Date().toISOString()});
  return id;
}

export function bindReceipt(t:PersistedTaskRecord,id:string,intents:PersistedDispatchIntent[]) {
  const row=t.handoffReceipts?.find(r=>r.id===id);
  requireValid(row?.state==="accepted" && intents.every(i=>row.targets.includes(i.targetBotId)));
  row.state="committed";
  row.intents=intents.map(i=>i.intentId);
  if(row.qualityCheck){
    applyQualityCheck(t,row.qualityCheck,intents[0]!);
    delete row.qualityCheck;
  }
  if(row.change){
    const stale=applyWork(t,row.change,intents[0]!);
    delete row.change;
    return stale;
  }
  return undefined;
}

export function closeReceipts(t:PersistedTaskRecord,state:"cancelled"|"interrupted"|"rejected",source?:string) {
  for(const row of t.handoffReceipts ?? []) {
    if(row.state==="accepted" && (!source || source===row.sourceIntent)) row.state=state;
  }
}

export function recordSession(t:PersistedTaskRecord,id:string,sessionId:string,turnId:string) {
  const i=t.intents.find(i=>i.intentId===id);
  requireValid(i && (i.status==="dispatched" || i.status==="cancelled"));
  if (!i.accepted) {
    i.accepted = { sessionId, turnId, at: new Date().toISOString() };
    return;
  }
  // 会话重试或切号重建期间，仅对仍在 dispatched 的意图刷新为最新真实 sessionId/turnId，避免锁死旧 turnId。
  if (i.status === "dispatched" && (i.accepted.sessionId !== sessionId || i.accepted.turnId !== turnId)) {
    i.accepted = { sessionId, turnId, at: new Date().toISOString() };
  }
}
