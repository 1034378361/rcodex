import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import fs from "node:fs/promises";
import { BotGroupStore } from "./botgroup/botgroup-store.js";
import { SessionStore } from "./session-store.js";
import { aggregate, NeedsInputAggregator, type InboxSources, type NeedsInputUpdatedPayload } from "./needs-input-aggregator.js";
import { PROTECTED_PREFIXES } from "./routes/gateway-http-utils.js";

const createdAt = "2026-01-01T00:00:00Z";
function fixture(n = 1, groups = 1) {
  const sessions = new SessionStore(Array.from({length:n}, (_,i) => ({
    id:String(i), title:"工作 /home/user/app", status:"running", createdAt, lastUpdatedAt:createdAt,
    command:"codex", args:[], workspacePath:"", prompt:""
  })));
  const rows = Array.from({length:groups}, (_,i) => ({
    groupId:"g"+i, group:{enabled:true,name:"组", members:[{botId:"b",handle:"dev"}]},
    ask:{messageId:"m",seq:1,createdAt,botId:"b",senderName:"a",question:"确认?",options:["好","否"]}
  }));
  const sources: InboxSources = {
    sessions, approvals:{listPendingApprovals:()=>[]}, manager:{listInputRequests:()=>[]},
    groups:{listPendingAsksInbox:async()=>rows, inboxGroup:()=>undefined},
    workers:{getActiveSessionAttributions:()=>[],runningGroupCount:()=>2},
    bots:{getActiveSessionAttributions:()=>[],runningThreadCount:()=>1,findThreadBySessionId:()=>undefined}
  };
  return {sources, rows};
}

test("审批优先级、同桶 FIFO、同时间按 ID，脱敏且不泄漏口令", async () => {
  const {sources} = fixture();
  sources.approvals.listPendingApprovals = () => ["z","a","old","risk","cu"].map(id => ({
    id, sessionId:"0", summary:"/srv/private " + "测".repeat(160), reason:"TOKEN=hidden",
    createdAt:id==="old" || id==="cu" ? "2025-01-01T00:00:00Z" : createdAt,
    requestMethod:id==="cu" ? "computer-use-human-input" : "cmd", riskLevel:id==="risk"?"L3":"L2",
    confirmChallenge:"hidden", status:"pending",source:"event"
  }));
  const {items} = await aggregate(sources);
  assert.deepEqual(items.map(x=>x.target.approvalId),["cu","risk","old","a","z",undefined]);
  assert.deepEqual(items.map(x=>x.actionMode),["jump_only","jump_only",...Array(4).fill("inline_action")]);
  assert.doesNotMatch(JSON.stringify(items),/private|hidden|home|confirmChallenge/);
  assert.equal(items[0].title.length,120);
});

test("单题、自由输入、多题、授权与私聊归属", async () => {
  const {sources} = fixture(2,0);
  sources.bots.findThreadBySessionId = id => id==="0"?{taskBotId:"b",threadId:"t"}:undefined;
  const q = {id:"q",question:"选项",options:[{label:"是",description:""}],isOther:false,isSecret:false,header:""};
  sources.manager.listInputRequests = id => id!=="0"?[]:[[q],[q,q],[{...q,isOther:true}],[q],[{...q,options:[]}]].map((questions,i)=>({
    questions,id:String(i),status:"pending",createdAt,sessionId:id,threadId:"t",itemId:"",turnId:"",summary:"",transport:i===3?"acp-elicitation":"server-request"
  }));
  const result = await aggregate(sources);
  assert.deepEqual(result.items.map(x=>x.actionMode),["inline_action",...Array(4).fill("jump_only")]);
  assert.equal(result.items[0].inlinePayload?.questionId,"q");
  assert.equal(result.items[0].target.threadId,"t");
  assert.equal(result.byDomain.taskbot,5);
  assert.deepEqual(result.runningSummary,{sessions:1,taskbots:1,botgroups:2,total:4});
  sources.sessions.deleteSession("1");
  assert.equal((await aggregate(sources)).runningSummary.sessions,0);
});

test("斜杠与普通赋值保留原文和原地操作，敏感选项只允许跳转", async () => {
  const { sources, rows } = fixture();
  const labels = ["UI/UX", "iOS/Android", "CI/CD", "A/B", "a=1", "x = 2"];
  const ask = rows[0].ask;
  ask.options = labels;
  ask.question = labels.join(" ");
  const [card] = (await aggregate(sources)).items;
  assert.equal(card.actionMode, "inline_action");
  assert.deepEqual(card.inlinePayload?.options, labels);
  assert.equal(card.title, ask.question);

  for (const value of ["TOKEN=abc", "SECRET_KEY=abc", "api_key=abc", "PASSWORD = abc", ["-----BEGIN", "PRIVATE KEY-----"].join(" "),
    "/home/user/app", "目录 /srv/app", '"/a/b"', "D:/work/app", String.raw`C:\work\app`, "路径：/custom/app"]) {
    ask.options = ["保留", value];
    ask.question = value;
    const [blocked] = (await aggregate(sources)).items;
    assert.equal(blocked.actionMode, "jump_only", value);
    assert.equal(blocked.inlinePayload, undefined);
    assert.ok(!blocked.title.includes(value), value);
  }
});

test("直达卡逐项绑定，缺预览或无选项时跳转",async()=>{
  const {sources,rows}=fixture(1,3);
  const review={enabled:true,workId:"w",revision:1,options:[{optionIndex:0,optionId:"o",to:"b",task:"审核 /tmp/demo"},{optionIndex:1,optionId:"p"}]};
  Object.assign(rows[0].ask,{review});
  Object.assign(rows[1].ask,{review:{...review,options:[]}});
  rows[2].ask.options=[];
  const {items}=await aggregate(sources);
  assert.deepEqual(items.map(x=>x.actionMode),["inline_action","jump_only","jump_only"]);
  assert.equal(items[0].inlinePayload?.review?.options[1].optionId,"p");
  assert.doesNotMatch(JSON.stringify(items),/demo/);
});

test("热索引覆盖延迟写入、重启、核销与删除",async t=>{
  const dir=await fs.mkdtemp(".needs-input-");
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const store=new BotGroupStore(dir);
  const group=await store.createGroup({name:"测试",members:[{botId:"lead-bot",role:"lead",handle:"pm"},{botId:"dev-bot",role:"dev",handle:"dev"}]});
  const msg=await store.appendMessage(group.id,{senderType:"bot",senderBotId:"lead-bot",senderName:"pm",kind:"chat",content:"选择",meta:{askUser:true,askUserQuestion:"选择",askUserOptions:["a","b"]}});
  assert.equal((await store.listPendingAsksInbox()).length,1);
  await store.flush();
  const restarted=new BotGroupStore(dir);
  await restarted.listGroups();
  await restarted.warmPendingAsks(group.id);
  assert.equal((await restarted.listPendingAsksInbox()).length,1);
  const { sources } = fixture(0, 0);
  const inbox = new NeedsInputAggregator({ ...sources, groups: restarted }, () => {});
  await restarted.updateGroup(group.id, { enabled: false });
  const disabled = await inbox.query(new URLSearchParams());
  assert.equal(disabled?.totalPendingCount, 0);
  assert.equal(disabled?.byDomain.botgroup, 0);
  assert.deepEqual(disabled?.items, []);
  await restarted.updateGroup(group.id, { enabled: true });
  assert.equal((await inbox.query(new URLSearchParams()))?.totalPendingCount, 1);
  await restarted.settlePendingAsk(group.id,{seq:msg.seq},{status:"resolved",resolvedBySeq:2,resolvedReply:"a"});
  assert.equal((await restarted.listPendingAsksInbox()).length,0);
  await restarted.deleteGroup(group.id);
  assert.equal(restarted.inboxGroup(group.id),undefined);
});

test("尾缘 150ms，最多 16 个变化 ID，不广播正文", async()=>{
  const frames:NeedsInputUpdatedPayload[]=[];
  const inbox=new NeedsInputAggregator(fixture().sources,p=>frames.push(p));
  inbox.notify("first");
  await wait(90);
  for(let i=0;i<20;i++) inbox.notify("id"+i);
  await wait(90);
  assert.equal(frames.length,0);
  await wait(90);
  assert.equal(frames.length,1);
  assert.equal(frames[0].changedIds?.length,16);
  assert.ok(!("items" in frames[0]));
  inbox.notify("removed");
  await wait(180);
  assert.deepEqual(frames.map(p=>p.revision),[1,2]);
});

test("鉴权前缀、过滤、分页，100 群 50 会话热聚合 P95",async()=>{
  assert.ok(PROTECTED_PREFIXES.includes("/needs-input"));
  const {sources,rows}=fixture(50,100);
  const inbox=new NeedsInputAggregator(sources,()=>{});
  const query=(p="")=>inbox.query(new URLSearchParams(p));
  assert.equal((await query())?.items.length,50);
  assert.equal((await query("domain=session"))?.totalPendingCount,0);
  assert.equal(await query("domain=bad"),undefined);
  const times=[];
  for(let i=0;i<100;i++){
    const start=performance.now();
    await query();
    times.push(performance.now()-start);
  }
  const p95=times.sort((a,b)=>a-b)[94];
  console.log("P95 ms",p95);
  assert.ok(p95<=15);
  rows.push({...rows[0],groupId:"extra"});
  const page=await query("limit=999");
  assert.equal(page?.totalPendingCount,101);
  assert.equal(page?.items.length,100);
  assert.equal(page?.truncated,true);
});
