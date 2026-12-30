import test from "node:test";
import assert from "node:assert/strict";
import { stageWork, applyWork, currentWork, reviewContext } from "./botgroup/botgroup-work-review.js";
import type { PersistedTaskRecord } from "./botgroup/botgroup-task-ledger.js";

test("T02–T07 同任务显式补充升版，未引用不合并，旧卡立即失效",()=>{
  const task={identity:{origin:"human"},pendingAskSeqs:[10892],intents:[]} as unknown as PersistedTaskRecord;
  const input=(review:unknown)=>({handoffs:[{task:"修订",review}]});
  assert.equal(stageWork(task,"a",["b"],input(undefined)),undefined);
  const start=stageWork(task,"a",["b"],input({mode:"new",title:"定稿"}))!;
  const old={intentId:"i",targetBotId:"b"} as never;
  applyWork(task,start,old);
  const work=task.reviews![0]!;
  work.ask={id:"ask",seq:10892,options:[]};
  const amend=input({mode:"amend",workId:work.workId,baseRevision:1});
  assert.throws(()=>stageWork(task,"a",["c"],amend));
  assert.throws(()=>stageWork(task,"c",["b"],amend));
  const change=stageWork(task,"a",["b"],amend)!;
  assert.equal(applyWork(task,change,{intentId:"j",targetBotId:"b"} as never),10892);
  assert.deepEqual(task.pendingAskSeqs,[]);
  assert.equal(currentWork(task,old),undefined);
  assert.equal(work.revision,2);
  assert.throws(()=>stageWork(task,"a",["b"],amend));
  assert.throws(()=>applyWork(task,change,old));
});

test("T09 reviewContext 区分内部质检与终审，禁止仅靠关键词推断", () => {
  const task = {
    identity: { origin: "human" },
    pendingAskSeqs: [],
    intents: [{ intentId: "i1", targetBotId: "qa", task: "PASS 继续上线" }],
    reviews: [],
  } as unknown as PersistedTaskRecord;
  const ctxPlain = reviewContext(task, ["i1"], "qa");
  assert.equal(ctxPlain.latest, undefined);
  assert.match(ctxPlain.reminder, /完全省略 handoffs\[\]\.review/);
  assert.match(ctxPlain.reminder, /最终确认交付/);

  const start = stageWork(task, "dev", ["qa"], { handoffs: [{ task: "终审稿", review: { mode: "new", title: "终审" } }] })!;
  const intent2 = { intentId: "i2", targetBotId: "qa" } as never;
  applyWork(task, start, intent2);
  task.intents.push(intent2);
  const ctxFinal = reviewContext(task, ["i2"], "qa");
  assert.ok(ctxFinal.work);
  assert.match(ctxFinal.reminder, /非提交人的合法第三方/);
  assert.match(ctxFinal.reminder, /省略 handoffs\[\]\.review/);
});
