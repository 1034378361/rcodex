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
// “继续调整”不冻结工作项。再次出卡时保留原决定，防止旧请求重放触发新轮次。
export function retainOwnerReply(w:WorkReview) {
  if(!w.decision) return;
  checkReview(!w.frozen && w.ask && (w.previous?.length??0)<24);
  (w.previous??=[]).push({ask:w.ask,decision:w.decision});
  delete w.decision;
  delete w.ask;
}
export function checkReview(value:unknown, status=409):asserts value {
  if(!value) throw new BotGroupValidationError("确认事项或版本已变化，请刷新后核对","botgroup_review_conflict",status);
}

export function stageWork(t:Task,author:string,targets:string[],args:Record<string,unknown>):WorkChange|undefined {
  const rows=args.handoffs;
  if(!Array.isArray(rows)||!rows.some(r=>r?.review!==undefined)) return;
  checkReview(t.identity.origin==="human" && targets.length===1 && rows.length===1 && !args.onAllSettled,400);
  const {review,task}=rows[0];
  const owner=targets[0]!;
  checkReview(review && typeof task==="string" && task.trim() && task.length<=4000,400);
  if(review.mode==="new"){
    checkReview(typeof review.title==="string" && review.title.trim() && review.title.length<=120 && !review.workId,400);
    checkReview((t.reviews?.length??0)<24);
    return {author,owner,workId:randomUUID(),title:review.title,task,baseRevision:0};
  }
  const work=t.reviews?.find(w=>w.workId===review.workId);
  checkReview(review.mode==="amend" && work && !work.frozen && work.author===author && work.owner===owner);
  if(work.revision!==review.baseRevision || work.sources.length>=24){
    throw new BotGroupValidationError("请核对最新版本与修订范围","botgroup_review_conflict",409,
      {revision:work.revision,sourceLimit:24});
  }
  return {author,owner,workId:work.workId,baseRevision:work.revision,title:work.title,task};
}

// 与创建下一跳同一台账事务提交，早于消息投影。未通过最终仲裁的受理不能升版。
export function applyWork(t:Task,c:WorkChange,intent:Intent) {
  const list=t.reviews??=[];
  let w=list.find(x=>x.workId===c.workId);
  checkReview(intent.targetBotId===c.owner && (w?.revision??0)===c.baseRevision);
  if(!w){
    checkReview(list.length<24);
    w={workId:c.workId,revision:0,title:c.title,author:c.author,owner:c.owner,sources:[]};
    list.push(w);
  }
  checkReview(!w.frozen && w.author===c.author && w.owner===c.owner && w.sources.length<24);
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
    '本次最终确认必须用 ask_user.review，逐条覆盖所列来源。需指定后继时仅可用 nextActions=[{optionIndex:0,kind:"delegate",to:"成员句柄",task:"完整任务"}]。'+JSON.stringify({
      workId:work.workId,revision:work.revision,purpose:"final",sources:work.sources.map(s=>s.task),
    }) : "本轮版本已过期，只能保留草稿。"
    : "最终确认交付可在单条 handoff.review 声明 mode=new,title。仅明确补充时用 mode=amend,workId,baseRevision。可补充事项："+JSON.stringify(refs??[]);
  return {latest,work,reminder};
}
