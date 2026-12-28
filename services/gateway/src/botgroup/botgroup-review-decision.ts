import {randomUUID,createHash} from "node:crypto";
import type {BotGroupActionContext} from "./botgroup-action-tool-policy.js";
import {getDelegateTargetBlockReason} from "./botgroup-action-arbiter.js";
import {evaluateMemberCapabilityGate} from "./botgroup-write-guard.js";
import {checkReview,type ReviewOption,type WorkReview} from "./botgroup-work-review.js";
import { reviewState } from "./botgroup-review-projection.js";
import {BotGroupValidationError, BOTGROUP_DEFAULT_AUTONOMOUS_HOPS, type BotGroupConfig, type BotGroupMessage} from "./botgroup-types.js";
import {addWave,deliveryScope, type PersistedTaskRecord, type BotGroupTaskLedger} from "./botgroup-task-ledger.js";
import type { BotGroupStore, AppendGroupMessageInput } from "./botgroup-store.js";
import type { BotGroupDeliveryCoordinator, DeliveryScope } from "./botgroup-delivery.js";

function reviewForAsk(task: PersistedTaskRecord | undefined, id: string) {
  for (const w of task?.reviews ?? []) {
    if (w.ask?.id === id) return w;
    const previous = w.previous?.find(r => r.ask.id === id);
    if (previous) return {...w,...previous,revision:previous.decision.reviewRevision};
  }
  return undefined;
}

function decisionById(task: PersistedTaskRecord | undefined, id: unknown) {
  if (typeof id !== "string") return;
  for (const w of task?.reviews ?? []) {
    if (w.decision?.id === id) return w.decision;
    const previous = w.previous?.find(r => r.decision.id === id);
    if (previous) return previous.decision;
  }
  return undefined;
}

export function sealOptions(ctx:BotGroupActionContext,labels:string[],raw:unknown):ReviewOption[]{
  const options:ReviewOption[]=labels.map((_,optionIndex)=>({optionIndex,optionId:randomUUID()}));
  if(raw===undefined) return options;
  checkReview(ctx.allowDirect && Array.isArray(raw) && raw.length===1,403);
  const action=raw[0];
  checkReview(action && action.kind==="delegate" && Number.isInteger(action.optionIndex) &&
    options[action.optionIndex] && typeof action.to==="string" && typeof action.task==="string" &&
    action.task.trim() && action.task.length<=2000 && !/[\u0000-\u0008\u200b-\u200f\u202a-\u202e\u2066-\u2069]/u.test(action.task),400);
  const members=ctx.members.filter(m=>m.botId===action.to || m.handle===action.to.replace(/^@/,""));
  const to=members[0]?.botId;
  checkReview(members.length===1 && to && to!==ctx.botId && ctx.allowedTargetBotIds?.has(to),403);
  Object.assign(options[action.optionIndex],{to,task:action.task.trim()});
  return options;
}

export interface Click {optionId:string;reviewRevision:number;clientRequestId:string}
export function parseClick(body:Record<string,unknown>):Click|undefined {
  if(body.optionId===undefined && body.reviewRevision===undefined) return;
  const {optionId,reviewRevision,clientRequestId,replyToAskId,replyToAskSeq}=body;
  checkReview([optionId,clientRequestId,replyToAskId].every(v=>typeof v==="string" && v.trim() && v.length<=128) &&
    Number.isSafeInteger(replyToAskSeq) && Number.isSafeInteger(reviewRevision) && typeof body.content==="string" &&
    Object.keys(body).every(k=>["optionId","replyToAskId","replyToAskSeq","content","reviewRevision","clientRequestId"].includes(k)),400);
  return {optionId,reviewRevision,clientRequestId} as Click;
}
export interface ReviewDecision extends Click {
  id:string;seq:number;intentId:string;at:string;queued?:boolean;
}

export function policyStamp(g:BotGroupConfig) {
  return createHash("sha256").update(JSON.stringify([g.members,g.capabilityPolicyMode,g.orchestration,g.workspacePath])).digest("hex");
}

function optionFor(w:WorkReview,ask:BotGroupMessage,click:Click,content:string){
  checkReview(w.ask?.id===ask.id && w.ask.seq===ask.seq && w.revision===click.reviewRevision,400);
  const option=w.ask.options.find(o=>o.optionId===click.optionId);
  checkReview(option && Array.isArray(ask.meta?.askUserOptions) && ask.meta.askUserOptions[option.optionIndex]===content,400);
  if(w.decision) checkReview(w.decision.optionId===click.optionId);
  return option;
}

export function verifyTarget(t:PersistedTaskRecord,w:WorkReview,g:BotGroupConfig,o:ReviewOption) {
  const owner=g.members.find(m=>m.botId===w.owner);
  if (!o.to) {
    checkReview(g.enabled && owner && t.identity.groupId===g.id &&
      t.identity.origin==="human" && !o.task && !w.frozen);
    return 1;
  }
  const source=t.intents.find(i=>i.intentId===w.sources.at(-1)?.intentId);
  const wave=source && t.waves[source.waveKey];
  checkReview(g.enabled && g.orchestration.autonomousEnabled!==false &&
    t.identity.origin==="human" && t.identity.groupId===g.id && w.ask?.stamp===policyStamp(g) &&
    source && wave && source.targetBotId===w.owner && wave.participantBotIds.length===1 &&
    source.hop<(g.orchestration.maxAutonomousHops??BOTGROUP_DEFAULT_AUTONOMOUS_HOPS));
  checkReview(owner && o.to && o.task && o.to!==w.author &&
    evaluateMemberCapabilityGate(owner,"approval.request",g.capabilityPolicyMode).allowed &&
    evaluateMemberCapabilityGate(owner,"orchestrate.delegate",g.capabilityPolicyMode).allowed &&
    !getDelegateTargetBlockReason(o.to,o.task,{senderBotId:w.owner,availableMemberIds:new Set(g.members.map(m=>m.botId)),
      origin:t.identity.origin,wave:{participantBotIds:wave.participantBotIds,isExplicitSynthesisTurn:false,
      alreadyDispatchedTargets:new Set(wave.dispatchedTargets)}}),403);
  return source.hop+1;
}

// 群发送队列内执行。台账先提交，消息投影只使用封存的文本，重试不生成第二个波次。
export async function submitReview(p:{
  group:BotGroupConfig;ledger:BotGroupTaskLedger;store:BotGroupStore;click:Click;ask:BotGroupMessage;
  content:string;senderName:string;enabled:Set<string>;delivery:BotGroupDeliveryCoordinator;
  append:(input:AppendGroupMessageInput)=>Promise<BotGroupMessage>;
  settled:(seq:number,reply:number)=>Promise<void>;
}){
  const {group:g,ledger,click,ask,store}=p;
  const taskId=ask.meta?.taskId;
  checkReview(taskId && ask.meta?.review,400);
  const snapshot=await ledger.read();
  const task=snapshot.tasks[taskId];
  const work=reviewForAsk(task,ask.id);
  checkReview(task && work && work.owner===ask.senderBotId);
  const o=optionFor(work,ask,click,p.content);
  for(const row of Object.values(snapshot.tasks)) {
    checkReview(!row.reviews?.some(w=>
      (w.decision?.clientRequestId===click.clientRequestId && w.ask?.id!==ask.id) ||
      w.previous?.some(r=>r.decision.clientRequestId===click.clientRequestId && r.ask.id!==ask.id)));
  }
  const to=o.to ?? work.owner;
  const readResult=async(decision:ReviewDecision)=>{
    const index=await store.getMessageIndex(g.id);
    const pendingAsks=index.pendingAsks??[];
    const current=await ledger.getTask(taskId);
    const i=current?.intents.find(i=>i.intentId===decision.intentId);
    return {alreadyResolved:true as const,askStatus:"resolved" as const,resolvedBySeq:decision.seq,
      decisionId:decision.id,intentId:decision.intentId,receiptState:i?.status==="dispatched" ?
        i.accepted?"accepted":"starting":i?.status==="prepared"&&decision.queued?"queued":i?.status,
      pendingAsk:!!pendingAsks.length,pendingAskCount:pendingAsks.length,pendingAsks};
  };
  let decision=work.decision;
  if(decision && (decision.queued || task.status!=="running")) return readResult(decision);
  checkReview(p.enabled.has(to) && p.enabled.has(work.owner) && (!o.to || !ask.meta?.deliverables?.length));
  const hop=verifyTarget(task,work,g,o);
  if(!decision) checkReview((await store.inspectAskMessage(g.id,{seq:ask.seq})).status==="pending");
  const id=decision?.id??randomUUID();
  const prior=decision && (await store.queryMessages(g.id,{aroundSeq:decision.seq,limit:1})).messages
    .find(m=>m.seq===decision!.seq && m.meta?.decisionId===id);
  if(!prior) await p.append({
    senderType:"user",senderName:p.senderName,kind:"chat",content:p.content,
    meta:{decisionId:id,targetSource:o.to?"approved_next":"ask_owner",routeReason:"claim",replyToAskSeq:ask.seq,
      replyToAskId:ask.id,resolvedAskSeqs:[ask.seq],taskId,receiptState:"prepared",targetBotId:to},
    beforeAppend:async msg=>{
      decision=await ledger.update(taskId,undefined,t=>{
        const w=t.reviews?.find(r=>r.ask?.id===ask.id);
        checkReview(w && (t.status==="waiting_user" || t.status==="running"));
        const option=optionFor(w,ask,click,p.content);
        checkReview(option.to===o.to && (option.to??w.owner)===to && verifyTarget(t,w,g,option)===hop);
        if(w.decision){
          checkReview(w.decision.id===id && !w.decision.queued);
          w.decision.seq=msg.seq;
          const i=t.intents.find(i=>i.intentId===w.decision!.intentId);
          checkReview(i?.status==="prepared");
          i.sourceMessageSeq=msg.seq;
          return w.decision;
        }
        checkReview(t.pendingAskSeqs.includes(ask.seq) && !w.frozen &&
          !t.intents.some(i=>i.status==="uncertain" || i.targetBotId===to && ["prepared","dispatched"].includes(i.status)));
        t.pendingAskSeqs=t.pendingAskSeqs.filter(s=>s!==ask.seq);
        t.status="running";
        w.frozen=!!option.to;
        const intent=addWave(t,[to],id,"queue",hop,undefined,msg.seq)[0]!;
        Object.assign(intent,{replyToAskSeq:ask.seq,approvalId:id,...(option.to ?
          {fromBotId:w.owner} : {workId:w.workId,inputRevision:w.revision})});
        return w.decision={...click,id,seq:msg.seq,intentId:intent.intentId,at:msg.createdAt};
      },true);
    },
  });
  checkReview(decision);
  const d=decision;
  await p.settled(ask.seq,d.seq);
  const latest=await ledger.getTask(taskId);
  const i=latest?.intents.find(i=>i.intentId===d.intentId);
  checkReview(latest?.status==="running" && i?.status==="prepared");
  p.delivery.startChain({groupId:g.id,senderName:p.senderName,content:o.task??p.content,targetBotIds:[to],
    scope:{...deliveryScope(latest,[i]),replyToAskSeq:ask.seq,approvalId:id,initialHop:hop},
    sourceMessageSeq:d.seq,maxHops:g.orchestration.maxAutonomousHops,fanInEnabled:false});
  await ledger.update(taskId,undefined,t=>{
    const saved=decisionById(t,id);
    checkReview(saved);
    saved.queued=true;
  });
  return readResult({...d,queued:true});
}

// 仅恢复尚未占位的唯一意图。已占位的外部效果未知，必须人工核对。
export async function restoreReviewQueue(p:{
  ledger:BotGroupTaskLedger;group:BotGroupConfig;store:BotGroupStore;delivery:BotGroupDeliveryCoordinator;
  append:(msg:AppendGroupMessageInput)=>Promise<BotGroupMessage>;enabled:(botId:string)=>Promise<boolean>;
}){
  const {ledger,group,store}=p;
  const records=Object.values((await ledger.read()).tasks);
  for(const t of records){
    if(t.status!=="running") continue;
    for(const w of t.reviews??[]){
      const d=w.decision;
      if(!d || !w.ask || !t.intents.some(i=>i.intentId===d.intentId && i.status==="prepared")) continue;
      try {
        const {ask}=await store.inspectAskMessage(group.id,{seq:w.ask.seq,messageId:w.ask.id});
        const o=w.ask.options.find(v=>v.optionId===d.optionId);
        checkReview(o && ask && Array.isArray(ask.meta?.askUserOptions) &&
          (!o.to || await p.enabled(o.to)) && await p.enabled(w.owner));
        const content=ask.meta.askUserOptions[o.optionIndex];
        checkReview(typeof content==="string");
        await submitReview({...p,ask,click:d,content,enabled:new Set([o.to??w.owner,w.owner]),senderName:"管理员",
          settled:async(seq,reply)=>{
            await store.settlePendingAsk(group.id,{seq},{status:"resolved",resolvedBySeq:reply,resolvedReply:content,resolvedAt:d.at});
          }});
      } catch {
        await ledger.update(t.identity.taskId,undefined,task=>{
          const i=task.intents.find(i=>i.intentId===d.intentId);
          if(i?.status==="prepared"){
            i.status="uncertain";
            task.status="needs_attention";
            task.attentionReason="确认交接待核对";
          }
        });
      }
    }
  }
}

/** 按当前页引用查询热台账，不从“批准”或队列占位推断会话已接手。 */
export async function projectReviewMessages(ledger:BotGroupTaskLedger,messages:BotGroupMessage[]){
  if(!messages.some(m=>m.meta?.decisionId || m.meta?.review)) return messages;
  const {tasks}=await ledger.read();
  return messages.map(m=>{
    const meta=m.meta;
    if(!meta?.taskId || (!meta.decisionId && !meta.review)) return m;
    const t=tasks[meta.taskId];
    if(meta.review){
      const state=reviewState(t,m.id,m.seq,meta.review.workId,meta.review.revision);
      const pending=state==="pending" && meta.askUserStatus==="pending";
      const askUserStatus=state==="resolved" || meta.askUserStatus==="pending" ? state : meta.askUserStatus;
      return {...m,meta:{...meta,askUserStatus,review:{...meta.review,
        enabled:!!pending && meta.review.enabled}}};
    }
    const decision=decisionById(t,meta.decisionId);
    const i=decision && t?.intents.find(intent=>intent.intentId===decision.intentId);
    if(!i) return {...m,meta:{...meta,receiptState:"archived"}};
    const receiptState=i.status==="dispatched" ? (i.accepted?"accepted":"starting") :
      i.status==="prepared" && decision?.queued?"queued":i.status;
    return {...m,meta:{...meta,receiptState,intentId:i.intentId,acceptedAt:i.accepted?.at}};
  });
}

export async function canStartApprovedWork(ledger:BotGroupTaskLedger,group:BotGroupConfig,
  scope:DeliveryScope,target:string,enabled:(id:string)=>Promise<boolean>){
  const intentId=scope.intents[target];
  try {
    const task=await ledger.getTask(scope.taskId);
    const work=task?.reviews?.find(w=>w.decision?.id===scope.approvalId);
    const option=work?.ask?.options.find(o=>o.optionId===work.decision?.optionId);
    checkReview(task && work && option && (option.to??work.owner)===target &&
      work.decision?.intentId===intentId && await enabled(work.owner) && await enabled(target));
    verifyTarget(task,work,group,option);
    return true;
  } catch(error) {
    if(!(error instanceof BotGroupValidationError) || error.statusCode>=500) throw error;
    await ledger.update(scope.taskId,undefined,t=>{
      const i=t.intents.find(row=>row.intentId===intentId);
      if(t.status==="running" && i?.status==="prepared"){
        i.status="failed";
        t.status="needs_attention";
        t.attentionReason="确认交接条件已变化，请重新确认";
      }
    });
    return false;
  }
}
