import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { BotGroupTaskLedger, beginDelivery, cancelRecord } from "./botgroup/botgroup-task-ledger.js";
import { reserveReceipt, recordSession } from "./botgroup/botgroup-handoff-receipt.js";

for(const stop of ["cancel","restart","reject","claim","session"]) test("受理与接手断点 "+stop,async t=>{
  const dir=await mkdtemp(".receipt-");
  t.after(()=>rm(dir,{recursive:true,force:true}));
  await mkdir(dir+"/g");
  const ledger=new BotGroupTaskLedger(dir+"/g","g");
  await ledger.write(()=>{},true);
  const id="g:1";
  const task=await ledger.createTask({groupId:"g",taskId:id,origin:"human",rootSeq:1},["b"],"message");
  const i=task.intents[0]!;
  await beginDelivery(ledger,id,i.waveKey,"b",i.intentId,false,1);
  const accept=()=>ledger.update(id,undefined,r=>reserveReceipt(r,i.intentId,"nonce",["c"]));
  const receipt=await accept();
  assert.equal(await accept(),receipt);
  assert.equal((await ledger.getTask(id))!.intents.length,1);
  if(stop==="cancel") await ledger.update(id,undefined,cancelRecord);
  if(stop==="reject") await ledger.recordOutcome(id,undefined,{intentId:i.intentId,botId:"b",status:"failed"} as never);
  if(stop==="claim"||stop==="session"){
    const next=await ledger.recordDispatchIntentsAtomic(id,"turn",["c"],2,"b",{waveKey:i.waveKey,revision:0},undefined,receipt);
    const j=next.intents[0]!;
    await beginDelivery(ledger,id,j.waveKey,"c",j.intentId,false,2);
    await assert.rejects(beginDelivery(ledger,id,j.waveKey,"c",j.intentId,false,2));
    if(stop==="session"){
      await ledger.update(id,undefined,r=>recordSession(r,j.intentId,"session","turn-c"));
      await ledger.update(id,undefined,r=>recordSession(r,j.intentId,"session-2","turn-c-2"));
      await ledger.update(id,undefined,cancelRecord);
      await ledger.update(id,undefined,r=>recordSession(r,j.intentId,"session-late","turn-late"));
    }
  }
  await ledger.recoverGroup();
  const read=await ledger.getTask(id);
  assert.equal(read!.handoffReceipts![0]!.state,({cancel:"cancelled",restart:"interrupted",reject:"rejected",claim:"committed",session:"committed"})[stop]);
  assert.equal(read!.intents.length,["session","claim"].includes(stop)?2:1);
  if(stop==="session"){
    assert.equal(read!.intents[1]!.accepted?.sessionId,"session-2");
    assert.equal(read!.intents[1]!.accepted?.turnId,"turn-c-2");
  }
});

import { actionMcpServers,BotGroupActionToolPolicy } from "./botgroup/botgroup-action-tool-policy.js";
import { BotGroupActionToolRouteService } from "./botgroup/botgroup-action-tool-route.js";
test("受理持久化失败返回503，重试并发只写一次",async()=>{
  const policy=new BotGroupActionToolPolicy({internalUrl:"http://localhost"});
  const route=new BotGroupActionToolRouteService(policy);
  let writes=0;
  const turn=await policy.run({groupId:"g",botId:"b",nameByBotId:new Map(),
    members:["b","c"].map(botId=>({botId,handle:botId})) as never,allowDelegate:true,allowAskUser:true,
    reserve:async()=>{if(++writes===1) throw Error();return "receipt";}
  },undefined,async turnId=>{
    const token=actionMcpServers("s").rcodex_botgroup!.env.RCODEX_BOTGROUP_ACTION_INTERNAL_TOKEN!;
    const submit=()=>route.handleDurable({socket:{remoteAddress:"::1"},headers:{authorization:"Bearer "+token}} as never,
      {operation:"botgroup_delegate",sessionId:"s",arguments:{turnId,handoffs:[{to:"c",task:"校对"}]}});
    assert.equal((await submit()).statusCode,503);
    for(const r of await Promise.all([submit(),submit()])) assert.equal(r.body.committed,false);
    return {sessionId:"s"};
  });
  assert.equal(writes,2);
  assert.equal(turn.toolAction?.action,"delegate");
});

test("T06 工具预检拒绝 review_target_is_author 不消耗名额且同轮可重试为合法目标", async () => {
  const policy = new BotGroupActionToolPolicy({ internalUrl: "http://localhost" });
  const route = new BotGroupActionToolRouteService(policy);
  let reserveCalls = 0;
  const turn = await policy.run(
    {
      groupId: "g",
      botId: "qa",
      allowDirect: true,
      allowDelegate: false,
      allowAskUser: true,
      capabilityPolicyMode: "enforced",
      reviewInput: { workId: "w1", revision: 1, author: "author", owner: "qa" },
      nameByBotId: new Map(),
      members: [
        { botId: "author", handle: "author", isLead: true, capabilities: ["orchestrate.delegate"] },
        { botId: "qa", handle: "qa", isLead: false, capabilities: ["orchestrate.delegate", "approval.request"] },
        { botId: "ui", handle: "ui", isLead: false, capabilities: ["code.review"] },
      ] as never,
      allowedTargetBotIds: new Set(["author", "ui"]),
      reserve: async () => { reserveCalls++; return "r1"; },
    },
    undefined,
    async (turnId) => {
      const token = actionMcpServers("s-t06").rcodex_botgroup!.env.RCODEX_BOTGROUP_ACTION_INTERNAL_TOKEN!;
      const call = (args: Record<string, unknown>) =>
        route.handleDurable(
          { socket: { remoteAddress: "::1" }, headers: { authorization: "Bearer " + token } } as never,
          { operation: "botgroup_ask_user", sessionId: "s-t06", arguments: { turnId, ...args } },
        );
      // 1) 指向原作者被预检拒绝，不消耗预留名额
      const r1 = await call({
        question: "退回作者？",
        options: ["退回", "暂缓"],
        review: { workId: "w1", revision: 1, purpose: "final" },
        nextActions: [{ optionIndex: 0, kind: "delegate", to: "author", task: "返工" }],
      });
      assert.equal(r1.statusCode, 409);
      assert.equal(r1.body.ok, false);
      assert.equal(r1.body.error, "review_target_is_author");
      assert.equal(r1.body.retryable, true);
      assert.equal(reserveCalls, 0);
      // 2) 同轮修正为合法第三方 ui 后可被受理，且 review 不透出内部 author/owner
      const r2 = await call({
        question: "交 UI 验收？",
        options: ["交给 UI", "暂缓"],
        review: { workId: "w1", revision: 1, purpose: "final" },
        nextActions: [{ optionIndex: 0, kind: "delegate", to: "ui", task: "视觉验收" }],
      });
      assert.equal(r2.statusCode, 200);
      assert.equal(r2.body.ok, true);
      assert.equal(r2.body.status, "accepted");
      return { sessionId: "s-t06" };
    },
  );
  assert.equal(turn.toolAction?.action, "ask_user");
  if (turn.toolAction?.action === "ask_user") {
    assert.deepEqual(turn.toolAction.review, { workId: "w1", revision: 1 });
    assert.equal(turn.toolAction.sealed?.[0]?.to, "ui");
  }
});
