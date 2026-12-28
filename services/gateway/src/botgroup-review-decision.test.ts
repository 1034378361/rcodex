import {beginDelivery} from "./botgroup/botgroup-task-ledger.js";
import fs from "node:fs/promises";
import test from "node:test";
import assert from "node:assert/strict";
import { sealOptions, parseClick } from "./botgroup/botgroup-review-decision.js";
test("T09–11 结构化单目标，禁止推断、越权、复合意图",()=>{
  const members=["a","b","c"].map(botId=>({botId,handle:botId}));
  const ctx={botId:"b",members,allowedTargetBotIds:new Set(["c"]),allowDirect:true} as never;
  const action={optionIndex:0,kind:"delegate",to:"c",task:"提交校样"};
  const labels=["立即交给 c","继续修改"];
  assert.equal(sealOptions(ctx,labels,undefined)[0]?.to,undefined);
  assert.equal(sealOptions(ctx,labels,[action])[0]?.to,"c");
  for(const bad of [[action,action],[{...action,to:"a"}],[{...action,to:"b"}],[{...action,task:"x".repeat(2001)}]]) {
    assert.throws(()=>sealOptions(ctx,labels,bad));
  }
  const click={replyToAskSeq:1,replyToAskId:"a",optionId:"b",reviewRevision:1,clientRequestId:"r",content:"确认"};
  for(const bad of [{senderName:"管理员"},{deliveryMode:"queue"},{task:"追加"},{to:"a"},{attachments:["x"]},{reviewRevision:undefined},{replyToAskId:""}]) {
    assert.throws(()=>parseClick({...click,...bad}));
  }
  assert.equal(parseClick({content:"立即交给 c"}),undefined);
});

import { mkdtemp,rm } from "node:fs/promises";
import {resolve} from "node:path";
import {BotGroupService} from "./botgroup/botgroup-service.js";
import {BotGroupStore} from "./botgroup/botgroup-store.js";
import {TaskBotStore} from "./taskbot-store.js";
import {actionMcpServers,BotGroupActionToolPolicy} from "./botgroup/botgroup-action-tool-policy.js";
import {BotGroupActionToolRouteService} from "./botgroup/botgroup-action-tool-route.js";
import {handleBotGroupRoute} from "./botgroup/botgroup-route.js";

for(const fault of ["正常","默认启用","撤卡","发卡中断","非直达","非直达再发卡","非直达中断","写决定后","消息后","占位中断","入队前","旧客户端","修订","在途修订","忙碌排队","排队取消","排队停用"]) test("T02 T08 T09 T10 T15 T16 T22 受控交棒与恢复 "+fault,async t=>{
  const dir=await mkdtemp(resolve(".review-"));
  const store=new BotGroupStore(dir);
  const taskBotStore=new TaskBotStore(dir);
  await store.ensureRoot();
  await taskBotStore.ensureRoot();
  const members=["editor","translator","proof"].map((handle,i)=>({handle,botId:handle,isLead:i===0}));
  for(const m of members) await taskBotStore.createBot({id:m.botId,name:m.handle,provider:"codex",workspacePath:dir});
  const policy=new BotGroupActionToolPolicy({internalUrl:"http://localhost"});
  const tool=new BotGroupActionToolRouteService(policy);
  const calls:string[]=[];
  const results:unknown[]=[];
  const sessions=new Map();
  const queue=fault.includes("排队");
  const busy=fault==="在途修订";
  const amend=busy || fault==="修订";
  let release!:()=>void;
  const blocked=new Promise<void>(resolve=>{release=resolve;});
  const options={store,taskBotStore,botGroupActionToolPolicy:policy,
    ...(busy?{providers:{list:()=>[],get:(id:string)=>({id,type:"openai-compatible",enabled:true,
      baseUrl:"http://127.0.0.1:9999/v1",apiKey:"test"} as never)},
      fetchImpl:async()=>Response.json({choices:[{message:{content:JSON.stringify({
        claims:[{botId:"editor",note:"补充"}],continueTaskRootSeq:1,handoffs:[],
      })}}]})}:{}),sessions:{
    async startSession({prompt}:{prompt:string}){
      calls.push(prompt);
      const id="s"+calls.length;
      if(queue && id==="s3") await blocked;
      if(calls.length<(amend?5:fault==="非直达再发卡"?4:3)){
        const turnId=prompt.match(/turnId=([a-f0-9-]+)/)?.[1];
        const token=actionMcpServers(id).rcodex_botgroup!.env.RCODEX_BOTGROUP_ACTION_INTERNAL_TOKEN!;
        const first=calls.length===1 || (amend && calls.length===3);
        const workId=prompt.match(/"workId":"([^"]+)"/)?.[1];
        const args=first?{handoffs:[{to:"translator",task:calls.length===3?"追加色板":"译稿",review:calls.length===3?{mode:"amend",workId,baseRevision:1}:{mode:"new",title:"终审"}}]}:{
          question:"译稿确认？",options:["交付","修改"],review:{workId,revision:calls.length===4?2:1,purpose:"final"},
          nextActions:[{optionIndex:0,kind:"delegate",to:"proof",task:"仅校对译稿"}]};
        const res=await tool.handleDurable({socket:{remoteAddress:"::1"},headers:{authorization:"Bearer "+token}} as never,
          {sessionId:id,operation:first?"botgroup_delegate":"botgroup_ask_user",arguments:{...args,turnId}});
        results.push(res.body);
        if(busy && id==="s2") await blocked;
      }
      const now=new Date().toISOString();
      const session={id,status:"completed",provider:"codex",createdAt:now,updatedAt:now,events:[],approvals:[]};
      sessions.set(id,session);
      return session;
    },
    getSessionById:(id:string)=>sessions.get(id),waitForSessionTerminal:async(id:string)=>sessions.get(id),
    listRecentSessionEvents:(id:string)=>[{seq:1,message:{type:"session-output",sessionId:id,payload:{
      eventType:"item/completed",jsonPayload:{item:{type:"agentMessage",phase:"final_answer",text:"已处理"}}}}}],
    onSessionEvent:()=>()=>{},interruptSession:async()=>undefined,
  } as never};
  let service=new BotGroupService(options);
  t.after(async()=>{service.dispose();
    await rm(dir,{recursive:true,force:true,maxRetries:4});});
  const g=await service.createGroup({name:"回放",worktreeMode:"direct",members,workspacePath:dir,orchestration:{taskIsolationMode:"enforced",...(busy?{autoRouteProviderConfigId:"p",autoRouteModel:"mini"}:{})}});
  let failedAppend=false;
  if(fault==="发卡中断"){
    const append=fs.appendFile.bind(fs);
    t.mock.method(fs,"appendFile",async (...args:Parameters<typeof fs.appendFile>)=>{
      if(typeof args[1]==="string" && args[1].includes('"askUser":true') && args[1].includes('"review":')){
        failedAppend=true;
        throw Object.assign(new Error("模拟消息文件写入失败"),{code:"ENOSPC"});
      }
      return append(...args);
    });
  }
  await service.sendGroupMessage(g.id,{content:"@editor 整理"});
  if(busy){
    const waitUntil=async(condition:()=>Promise<boolean>)=>{
      for(let i=0;i<150;i++){
        if(await condition()) return;
        await new Promise(r=>setTimeout(r,20));
      }
      assert.fail(JSON.stringify({count:calls.length,results}));
    };
    try{
      await waitUntil(async()=>results.length===2);
      await service["taskBoardStore"].syncGroupNow(g.id);
      await service.sendGroupMessage(g.id,{content:"上一条译稿还要补上色板"});
      await waitUntil(async()=>Object.values((await service.ledger(g.id).read()).tasks)[0]?.reviews?.[0]?.revision===2);
    } finally { release(); }
  }
  await service.waitForIdle();

  if(fault==="发卡中断"){
    assert.ok(failedAppend);
    service.dispose();
    service=new BotGroupService(options);
    await service.initializeLedger(g.id);
    const task=Object.values((await service.ledger(g.id).read()).tasks)[0]!;
    assert.deepEqual(task.pendingAskSeqs,[]);
    assert.ok(task.reviews?.[0]);
    assert.equal(task.reviews[0].ask,undefined);
    return;
  }
  let ask=(await store.getMessageIndex(g.id)).pendingAsks?.[0];
  assert.ok(ask?.review?.enabled,JSON.stringify({count:calls.length,results,ask}));
  assert.equal(calls.length,busy?4:2);
  if(busy){
    assert.equal(ask.review.revision,2);
    assert.equal((await store.queryMessages(g.id,{limit:20})).messages.filter(m=>m.meta?.askUser).length,1);
  }
  if(fault==="修订"){
    const old=ask;
    await service.sendGroupMessage(g.id,{content:"@editor 继续推进 #1"});
    await service.waitForIdle();
    ask=(await store.getMessageIndex(g.id)).pendingAsks?.[0];
    assert.equal(ask?.review?.revision,2,JSON.stringify({results,count:calls.length}));
    assert.match(calls[3]!,/追加色板/);
    assert.match(calls[3]!,/译稿/);
    await assert.rejects(service.sendGroupMessage(g.id,{content:"交付",replyToAskSeq:old.seq}),{statusCode:409});
  }
  const body={content:"交付",replyToAskSeq:ask.seq,replyToAskId:ask.messageId,
    reviewRevision:ask.review.revision,optionId:ask.review.options[0]!.optionId,clientRequestId:"r1"};
  const send=(patch={})=>handleBotGroupRoute({method:"POST",pathname:"/botgroups/"+g.id+"/messages",authorized:true,
    searchParams:new URLSearchParams(),readBody:async()=>({...body,...patch})},service);
  if(fault==="默认启用"){
    const timeline=await service.getTimeline(g.id);
    assert.equal(timeline.messages.find(m=>m.seq===ask!.seq)?.meta?.review?.enabled,true);
    assert.equal(timeline.group.stats.pendingAsks[0]?.review?.enabled,true);
    assert.equal((await service.listPendingAsks()).items[0]?.review?.enabled,true);
    await store.updateGroup(g.id,{orchestration:{...g.orchestration,autonomousEnabled:false}});
    assert.equal((await send())?.status,409);
    assert.equal(calls.length,2);
    return;
  }
  if(fault==="撤卡"){
    const ledger=service.ledger(g.id);
    await ledger.write(f=>{
      const task=Object.values(f.tasks)[0]!;
      task.pendingAskSeqs=[];
      delete task.reviews![0]!.ask;
    });
    assert.equal((await service.listPendingAsks()).totalCount,0);
    assert.equal((await service.getTimeline(g.id)).group.stats.pendingAskCount,0);
    return;
  }
  if(fault.startsWith("非直达")){
    const modify={content:"修改",optionId:ask.review.options[1]!.optionId};
    if(fault==="非直达中断"){
      const append=store.appendMessage.bind(store);
      store.appendMessage=async(id,input,now)=>{
        const before=input.beforeAppend;
        if(before) input.beforeAppend=async msg=>{await before(msg);throw Error("模拟批准消息中断");};
        return append(id,input,now);
      };
      await send(modify).catch(()=>undefined);
      const timeline=await service.getTimeline(g.id);
      assert.equal(timeline.messages.find(m=>m.seq===ask!.seq)?.meta?.askUserStatus,"resolved");
      assert.equal((await service.listPendingAsks()).totalCount,0);
      store.appendMessage=append;
      service.dispose();
      service=new BotGroupService(options);
      await service.initializeLedger(g.id);
    }
    const first=await send(modify);
    assert.equal(first?.status,200);
    await service.waitForIdle();
    const retry=await send(modify);
    assert.equal(retry?.status,200);
    const decisionId=(first?.body as {decisionId:string}).decisionId;
    assert.ok(decisionId);
    assert.equal((retry?.body as {decisionId:string}).decisionId,decisionId);
    if(fault==="非直达再发卡"){
      const fresh=(await store.getMessageIndex(g.id)).pendingAsks?.[0];
      assert.ok(fresh?.review?.enabled);
      assert.notEqual(fresh.messageId,ask.messageId);
      const conflict=await send({replyToAskSeq:fresh.seq,replyToAskId:fresh.messageId,optionId:fresh.review.options[0]!.optionId});
      assert.equal(conflict?.status,409);
    }
    assert.equal((await send())?.status,409);
    const task=Object.values((await service.ledger(g.id).read()).tasks)[0]!;
    assert.deepEqual(task.intents.map(i=>i.targetBotId),["editor","translator","translator"]);
    assert.equal(calls.length,3);
    return;
  }
  assert.equal((await send({content:"交付，并发布"}))?.status,400);
  assert.equal((await send({optionId:"fake"}))?.status,400);
  if(fault==="旧客户端"){
    await service.sendGroupMessage(g.id,{replyToAskId:ask.messageId,replyToAskSeq:ask.seq,content:"交付"});
    await service.waitForIdle();
    const task=Object.values((await service.ledger(g.id).read()).tasks)[0]!;
    assert.deepEqual(task.intents.map(i=>i.targetBotId),["editor","translator","translator"]);
    return;
  }
  if(queue){
    try {
      await service.sendGroupMessage(g.id,{content:"@proof 独立事项"});
      for(let i=0;i<100 && calls.length<3;i++) await new Promise(r=>setTimeout(r,20));
      assert.equal(calls.length,3);
      for(let i=0;i<3;i++) {
        assert.equal((await send())?.status,200);
        const timeline=await service.getTimeline(g.id);
        assert.equal(timeline.messages.find(m=>m.meta?.decisionId)?.meta?.receiptState,"queued");
      }
      if(fault==="排队取消") await service.interruptGroup(g.id);
      if(fault==="排队停用") await store.updateGroup(g.id,{orchestration:{...g.orchestration,autonomousEnabled:false}});
    } finally { release(); }
    await service.waitForIdle();
    const first=Object.values((await service.ledger(g.id).read()).tasks)[0]!;
    assert.equal(first.intents.length,3);
    assert.equal(calls.length,fault==="忙碌排队"?4:3);
    assert.equal(first.intents.at(-1)?.status,fault==="忙碌排队"?"completed":fault==="排队取消"?"cancelled":"failed");
    return;
  }
  if(fault!=="正常" && !amend){
    const append=store.appendMessage.bind(store);
    const settle=store.settlePendingAsk.bind(store);
    if(fault==="入队前" || fault==="占位中断") store.settlePendingAsk=async(...args)=>{
      await settle(...args);throw Error("模拟中断");
    };
    else store.appendMessage=async(id,input,now)=>{
      if(fault==="写决定后" && input.beforeAppend){
        const before=input.beforeAppend;
        input.beforeAppend=async msg=>{await before(msg);throw Error("模拟中断");};
      }
      const msg=await append(id,input,now);
      if(input.beforeAppend) throw Error("模拟中断");
      return msg;
    };
    await send().catch(()=>undefined);
    assert.equal(calls.length,2);
    assert.equal(Object.values((await service.ledger(g.id).read()).tasks)[0]!.intents.length,3);
    store.appendMessage=append;
    store.settlePendingAsk=settle;
    if(fault==="占位中断"){
      const ledger=service.ledger(g.id);
      const task=Object.values((await ledger.read()).tasks)[0]!;
      const i=task.intents.at(-1)!;
      await beginDelivery(ledger,task.identity.taskId,i.waveKey,i.targetBotId,i.intentId,false,i.hop);
      assert.equal((await ledger.getTask(task.identity.taskId))?.intents.at(-1)?.status,"dispatched");
    }
    service.dispose();
    service=new BotGroupService(options);
    await service.initializeLedger(g.id);
    await service.waitForIdle();
  }
  if(fault==="占位中断"){
    assert.equal((await send())?.status,200);
    await service.waitForIdle();
    const task=Object.values((await service.ledger(g.id).read()).tasks)[0]!;
    assert.equal(task.intents.at(-1)?.status,"uncertain");
    assert.equal(task.status,"interrupted_by_restart");
    assert.equal(task.intents.length,3);
    assert.equal(calls.length,2);
    return;
  }
  const answers=await Promise.all([send(),send({clientRequestId:"r2"})]);
  assert.deepEqual(answers.map(a=>a?.status),[200,200],JSON.stringify(answers));
  await service.waitForIdle();
  assert.equal(calls.length,amend?5:3);
  assert.equal((await store.queryMessages(g.id,{limit:20})).messages.filter(m=>m.meta?.decisionId).length,1);
  assert.match(calls.at(-1)!,/仅校对译稿/);
  assert.equal((await send({content:"修改",optionId:ask.review.options[1]!.optionId}))?.status,409);
  const tasks=Object.values((await service.ledger(g.id).read()).tasks);
  assert.deepEqual(tasks[0]!.intents.slice(-3).map(i=>i.targetBotId),members.map(m=>m.botId));
  assert.ok(tasks[0]!.intents.at(-1)?.accepted);
  const timeline=await service.getTimeline(g.id);
  assert.equal(timeline.messages.find(m=>m.meta?.decisionId)?.meta?.receiptState,"completed");
  assert.equal((await store.getMessageIndex(g.id)).pendingAsks?.length??0,0);
});
