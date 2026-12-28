import test from "node:test";
import assert from "node:assert/strict";
import { stageWork, applyWork, currentWork } from "./botgroup/botgroup-work-review.js";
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
