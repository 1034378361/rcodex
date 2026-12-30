import type {ReviewDecision} from "./botgroup-review-decision.js";
import { randomUUID } from "node:crypto";
import type { PersistedTaskRecord as Task, PersistedDispatchIntent as Intent } from "./botgroup-task-ledger.js";
import { BotGroupValidationError } from "./botgroup-types.js";

export interface WorkChange {
  workId:string;
  baseRevision:number;
  title:string;
  author:string;
  owner:string;
  task:string;
}
export interface ReviewOption {optionIndex:number;optionId:string;to?:string;task?:string}
export interface WorkReview {
  workId:string;
  author:string;
  owner:string;
  title:string;
  revision:number;
  sources:Array<{intentId:string;task:string}>;
  decision?:ReviewDecision;
  previous?: Array<{ask: NonNullable<WorkReview["ask"]>; decision:ReviewDecision}>;
  ask?:{stamp?:string;id:string;seq:number;options:ReviewOption[]};
  frozen?:boolean;
}
export type ReviewConflictReason =
  | "invalid_click_payload"
  | "option_mismatch"
  | "revision_mismatch"
  | "ask_superseded"
  | "ask_not_pending"
  | "policy_changed"
  | "member_disabled"
  | "capability_denied"
  | "review_target_is_author"
  | "target_in_flight"
  | "task_uncertain"
  | "deliverables_conflict"
  | "request_id_reused"
  | "option_conflict";

const REVIEW_CONFLICT_MESSAGES: Record<ReviewConflictReason, string> = {
  invalid_click_payload: "确认请求参数不合法，请刷新后重试",
  option_mismatch: "所选确认项与当前卡片不匹配，请刷新后核对",
  revision_mismatch: "确认事项版本已更新，请刷新后核对最新版本",
  ask_superseded: "当前确认卡片已被新版本替代，请查看最新卡片",
  ask_not_pending: "该确认事项已处理或已失效，请刷新查看最新状态",
  policy_changed: "群调度策略或成员权限已变化，请刷新后重新确认",
  member_disabled: "相关成员已停用或不可用，无法执行本次交接",
  capability_denied: "当前成员缺少执行该操作或交接的权限",
  review_target_is_author: "最终确认不能直接退回提交人；如需退回返工请改用普通 botgroup_delegate（省略 handoffs[].review）",
  target_in_flight: "目标成员正在执行当前任务，请稍候再试",
  task_uncertain: "当前任务存在待核对的执行记录，请先核对后再操作",
  deliverables_conflict: "该卡片已关联附件成品，不支持自动直达交棒",
  request_id_reused: "重复使用了已提交的确认请求标识，请刷新后重试",
  option_conflict: "该确认事项已选择其他选项，无法重复更改",
};

export interface ReviewConflictMeta {
  groupId?: string;
  askSeq?: number;
}

// “继续调整”不冻结工作项。再次出卡时保留原决定，防止旧请求重放触发新轮次。
export function retainOwnerReply(w:WorkReview) {
  if(!w.decision) return;
  checkReview(!w.frozen && w.ask && (w.previous?.length??0)<24, "revision_mismatch", 409);
  (w.previous??=[]).push({ask:w.ask,decision:w.decision});
  delete w.decision;
  delete w.ask;
}
export function checkReview(
  value:unknown,
  reason:ReviewConflictReason="revision_mismatch",
  status=409,
  message?:string,
  meta?:ReviewConflictMeta,
):asserts value {
  if(!value){
    const resolvedMessage=message??REVIEW_CONFLICT_MESSAGES[reason];
    console.warn("[botgroup-review-conflict]",JSON.stringify({
      reason,
      status,
      ...(meta?.groupId?{groupId:meta.groupId}:{}),
      ...(meta?.askSeq!==undefined?{askSeq:meta.askSeq}:{}),
    }));
    throw new BotGroupValidationError(resolvedMessage,"botgroup_review_conflict",status,{reason});
  }
}

export function stageWork(t:Task,author:string,targets:string[],args:Record<string,unknown>):WorkChange|undefined {
  const rows=args.handoffs;
  if(!Array.isArray(rows)||!rows.some(r=>r?.review!==undefined)) return;
  checkReview(t.identity.origin==="human" && targets.length===1 && rows.length===1 && !args.onAllSettled,"invalid_click_payload",400);
  const {review,task}=rows[0];
  const owner=targets[0]!;
  checkReview(review && typeof task==="string" && task.trim() && task.length<=4000,"invalid_click_payload",400);
  if(review.mode==="new"){
    checkReview(typeof review.title==="string" && review.title.trim() && review.title.length<=120 && !review.workId,"invalid_click_payload",400);
    checkReview((t.reviews?.length??0)<24,"revision_mismatch",409);
    return {author,owner,workId:randomUUID(),title:review.title,task,baseRevision:0};
  }
  const work=t.reviews?.find(w=>w.workId===review.workId);
  checkReview(review.mode==="amend" && work && !work.frozen && work.author===author && work.owner===owner,"revision_mismatch",409);
  if(work.revision!==review.baseRevision || work.sources.length>=24){
    console.warn("[botgroup-review-conflict]",JSON.stringify({reason:"revision_mismatch",status:409,groupId:t.identity.groupId}));
    throw new BotGroupValidationError("请核对最新版本与修订范围","botgroup_review_conflict",409,
      {reason:"revision_mismatch",revision:work.revision,sourceLimit:24});
  }
  return {author,owner,workId:work.workId,baseRevision:work.revision,title:work.title,task};
}

// 与创建下一跳同一台账事务提交，早于消息投影。未通过最终仲裁的受理不能升版。
export function applyWork(t:Task,c:WorkChange,intent:Intent) {
  const list=t.reviews??=[];
  let w=list.find(x=>x.workId===c.workId);
  checkReview(intent.targetBotId===c.owner && (w?.revision??0)===c.baseRevision,"revision_mismatch",409,undefined,{groupId:t.identity.groupId});
  if(!w){
    checkReview(list.length<24,"revision_mismatch",409,undefined,{groupId:t.identity.groupId});
    w={workId:c.workId,revision:0,title:c.title,author:c.author,owner:c.owner,sources:[]};
    list.push(w);
  }
  checkReview(!w.frozen && w.author===c.author && w.owner===c.owner && w.sources.length<24,"revision_mismatch",409,undefined,{groupId:t.identity.groupId});
  retainOwnerReply(w);
  const stale=w.ask?.seq;
  if(stale) t.pendingAskSeqs=t.pendingAskSeqs.filter(s=>s!==stale);
  delete w.ask;
  w.sources.push({intentId:intent.intentId,task:c.task});
  intent.workId=w.workId;
  intent.inputRevision=++w.revision;
  return stale;
}

export function currentWork(t:Task,i:Intent) {
  return t.reviews?.find(w=>w.workId===i.workId && w.revision===i.inputRevision && !w.frozen && w.owner===i.targetBotId);
}

export function reviewContext(t:Task,ids:string[],botId:string) {
  const inputs=t.intents.filter(i=>ids.includes(i.intentId) && i.workId);
  const latest=inputs.sort((a,b)=>b.inputRevision!-a.inputRevision!)[0];
  const work=latest && currentWork(t,latest);
  const refs=t.reviews?.filter(w=>w.author===botId&&!w.frozen).slice(-8)
    .map(({workId,revision,title,owner})=>({workId,revision,title,owner}));
  const reminder=latest ? work ?
    '本次最终确认必须用 ask_user.review，逐条覆盖所列来源。需指定后继时仅可用 nextActions=[{optionIndex:0,kind:"delegate",to:"成员句柄",task:"完整任务"}]（to 须为非提交人的合法第三方；内部返工请用普通 botgroup_delegate 并省略 handoffs[].review）。'+JSON.stringify({
      workId:work.workId,revision:work.revision,purpose:"final",sources:work.sources.map(s=>s.task),
    }) : "本轮版本已过期，只能保留草稿。"
    : "内部质检（QA PASS 交下位、P0/P1 退回作者、修复交复审）请用普通 botgroup_delegate 并完全省略 handoffs[].review；最终确认交付可在单条 handoff.review 声明 mode=new,title。仅明确补充时用 mode=amend,workId,baseRevision。可补充事项："+JSON.stringify(refs??[]);
  return {latest,work,reminder};
}
