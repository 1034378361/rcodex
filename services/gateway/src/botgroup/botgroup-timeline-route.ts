import type { BotGroupService } from "./botgroup-service.js";
import { assertValidGroupId, BotGroupValidationError } from "./botgroup-types.js";

export async function readTimelineRoute(pathname: string, params: URLSearchParams, service: BotGroupService) {
  const match = pathname.match(/^\/botgroups\/([^/]+)\/(timeline|demand-anchors)$/);
  if (!match) return;
  const id = assertValidGroupId(decodeURIComponent(match[1]!));
  const timeline = match[2] === "timeline";
  const error = timeline ? "botgroup_invalid_timeline_query" : "botgroup_invalid_query";
  function positive(key: string) {
    const values = params.getAll(key);
    if (!values.length) return;
    const value = Number(values[0]);
    if (values.length !== 1 || !/^\d+$/.test(values[0]!) || !Number.isSafeInteger(value) || value <= 0) {
      throw new BotGroupValidationError(key + " 必须为正整数", error, 400);
    }
    return value;
  }
  const requested = positive("limit");
  const limit = requested === undefined ? undefined : Math.min(100, requested);
  const beforeSeq = positive("beforeSeq");
  if (timeline) {
    const afterSeq = positive("afterSeq");
    const aroundSeq = positive("aroundSeq");
    if ([beforeSeq, afterSeq, aroundSeq].filter(v => v !== undefined).length > 1) {
      throw new BotGroupValidationError("aroundSeq、beforeSeq 与 afterSeq 不能同时传入", error, 400);
    }
    const page = await service.getTimeline(id, { beforeSeq, afterSeq, aroundSeq, limit });
    return { status: 200, body: { ok: true, ...page } };
  }
  const flag = params.get("includeDecisions") ?? "";
  if (!["", "true", "false", "0", "1"].includes(flag) || params.getAll("includeDecisions").length > 1) {
    throw new BotGroupValidationError("includeDecisions 必须为布尔值", error, 400);
  }
  const body = await service.listDemandAnchors(id, { beforeSeq, limit, includeDecisions: flag === "true" || flag === "1" });
  return { status: 200, body };
}
