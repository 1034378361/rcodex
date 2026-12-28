import { setLightweightTelemetryObserver } from "./lightweight-llm-client.js";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { routeGroupMessage, evaluateAutonomousNextTurn } from "./botgroup/botgroup-router.js";
import { actionMcpServers, BotGroupActionToolPolicy } from "./botgroup/botgroup-action-tool-policy.js";
import { createBotGroupSchedulingMetrics } from "./botgroup/botgroup-scheduling-coalesce.js";
import { countStage } from "./botgroup/botgroup-routing-trace.js";

function fixture(names: string[]) {
  const members = names.map((handle,i)=>({handle,botId:randomUUID(),isLead:i===0,enabled:true}));
  const input: Parameters<typeof routeGroupMessage>[0] = {
    group: {id:"g",name:"g",orchestration:{autoRouteProviderConfigId:"p",autoRouteModel:"mini"}} as never,
    availableMembers:members as never, recentMessages:[],content:"私密需求",
    providers:{list:()=>[], get:id=>({id,type:"openai-compatible",enabled:true,baseUrl:"http://localhost/v1",apiKey:"test"} as never)},
  };
  return {input,b:members[1]!,c:members[2]!};
}

test("#10886 T20 两张旧卡回绑，受理后取消",async()=>{
  async function replay(names:string[]) {
    const {input,b,c}=fixture(names);
    let now=0,calls=0;
    const worker:string[]=[];
    const metrics=createBotGroupSchedulingMetrics();
    const abort=new AbortController();
    const policy=new BotGroupActionToolPolicy({internalUrl:"http://localhost",now:()=>now});
    input.fetchImpl=async()=>{calls++; throw Error()};
    input.busyBotIds=new Set([b.botId]);
    async function click(seq:number){
      const decision=await routeGroupMessage({...input,replyToAskSeq:seq,
        targetAsk:{seq,messageId:String(seq),botId:b.botId,senderName:b.handle} as never});
      assert.deepEqual(decision.targetBotIds,[b.botId]);
      assert.equal(decision.targetSource,"ask_owner");
      assert.equal(decision.deliveryIntents?.[b.botId],"queue");
      for(const stage of decision.routingTrace!.stages) countStage(metrics,stage);
      worker.push("B");
    }
    now=1; await click(10892);
    const turn=await policy.run({groupId:"g",botId:b.botId,members:input.availableMembers,nameByBotId:new Map(),
      allowDelegate:true,allowAskUser:true},undefined,async turnId=>{
      now=149000;
      const token=actionMcpServers("s").rcodex_botgroup!.env.RCODEX_BOTGROUP_ACTION_INTERNAL_TOKEN!;
      const result=policy.submit("s",token,"botgroup_delegate",{turnId,handoffs:[{to:c.handle,task:"交付"}]});
      assert.equal(result.status,"accepted");
      now+=1000; await click(10894);
      now+=10000; abort.abort();
      return {sessionId:"s"};
    },abort.signal);
    if(!abort.signal.aborted && turn.toolAction) worker.push("C");
    assert.deepEqual(worker,["B","B"]);
    assert.equal(calls,0);
    assert.equal(metrics.routing.target_select.skipped,2);
    return metrics;
  }
  assert.deepEqual(await replay(["编辑","译者","校对"]),await replay(["策展","设计","排版"]));
});

test("T18 真实路由桩与七种状态",async(t)=>{
  const {input,b}=fixture(["编辑","译者","校对"]);
  const metrics=createBotGroupSchedulingMetrics();
  let calls=0;
  setLightweightTelemetryObserver(()=>calls++);
  t.after(()=>setLightweightTelemetryObserver());
  for(const status of ["skipped","unconfigured","invalid_output","no_candidate","transport_error","timeout","ok"] as const){
    const d=await routeGroupMessage({...input,timeoutMs:30,
      ...(status==="skipped"?{explicitMentions:[b.handle]}:{}),
      providers:status==="unconfigured"?undefined:input.providers,
      fetchImpl:async(_,init)=>{
        if(status==="timeout") await new Promise((_,reject)=>init!.signal!.addEventListener("abort",()=>reject(Error())));
        if(status==="transport_error") throw Error("私密需求");
        const content=status==="invalid_output"?"oops":JSON.stringify({claims:status==="ok"?[{botId:b.botId}]:[]});
        return Response.json({choices:[{message:{content}}]});
      }});
    const stage=d.routingTrace!.stages[0]!;
    assert.equal(stage.modelStatus,status);
    assert.ok(!JSON.stringify(stage).includes("私密需求"));
    countStage(metrics,stage);
    assert.equal(metrics.routing.target_select[status],1);
  }
  assert.equal(calls,5);
  assert.equal(metrics.routing.target_select.attempts,calls);
});

test("T18 忙碌与回合后评审独立计量",async()=>{
  const {input,b}=fixture(["编辑","译者","校对"]);
  const metrics=createBotGroupSchedulingMetrics();
  let calls=0;
  const fetchImpl=async()=>{
    const content=++calls===1?'{"delivery":"queue"}':'{"handoffs":[]}';
    return Response.json({choices:[{message:{content}}]});
  };
  const d=await routeGroupMessage({...input,fetchImpl,explicitMentions:[b.handle],busyBotIds:new Set([b.botId]),
    busyBotSummaries:new Map([[b.botId,{canSteer:true,taskSummary:"在途"}]])});
  for(const event of d.routingTrace!.stages) countStage(metrics,event);
  await evaluateAutonomousNextTurn({...input,fetchImpl,speakerBotId:b.botId,speakerName:b.handle,speakerContent:"完成",
    currentHop:1,maxHops:3,onStage:event=>countStage(metrics,event)});
  assert.equal(calls,2);
  assert.equal(metrics.routing.target_select.skipped,1);
  assert.equal(metrics.routing.busy_delivery.ok,1);
  assert.equal(metrics.routing.post_turn_eval.ok,1);
  assert.equal(metrics.routing.target_select.attempts,0);
});
