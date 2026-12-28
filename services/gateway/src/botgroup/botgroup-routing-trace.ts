export type TargetSource = "approved_next" | "ask_owner" | "mention" | "model" | "lead_fallback";
type Status = "skipped" | "ok" | "timeout" | "transport_error" | "invalid_output" | "no_candidate" | "unconfigured";
export interface BotGroupRoutingStageTrace {
  stage: "target_select" | "busy_delivery" | "post_turn_eval";
  modelStatus: Status;
  attemptCount: number;
  latencyMs: number;
  reasonCode: string;
}

// 只计阶段及真实尝试，不生成调用记录，不保存输入、异常或模型输出。
export class RoutingStage {
  private start = performance.now();
  attempts = 0;
  status: Status = "skipped";
  constructor(readonly stage: BotGroupRoutingStageTrace["stage"]) {}
  needed() { this.status = "unconfigured"; return this; }
  begin() { this.attempts++; this.status = "invalid_output"; }
  fail(signal: AbortSignal) { this.status = signal.aborted ? "timeout" : "transport_error"; }
  finish(reasonCode: string = this.status): BotGroupRoutingStageTrace {
    return { stage:this.stage, modelStatus:this.status, attemptCount:this.attempts,
      latencyMs:Math.round(performance.now()-this.start), reasonCode };
  }
}
function totals() {
  return {skipped:0,ok:0,timeout:0,transport_error:0,invalid_output:0,no_candidate:0,unconfigured:0,attempts:0};
}
export function routingCounts() {
  return {target_select:totals(),busy_delivery:totals(),post_turn_eval:totals()};
}
export function countStage(metrics:{routing:ReturnType<typeof routingCounts>}, trace:BotGroupRoutingStageTrace) {
  const counts=metrics.routing[trace.stage];
  counts[trace.modelStatus]++;
  counts.attempts+=trace.attemptCount;
}
