import {BotGroupValidationError} from "./botgroup-types.js";
import type { IncomingMessage } from "node:http";
import type { BotGroupActionToolPolicy } from "./botgroup-action-tool-policy.js";
import { isStrictDirectLoopback } from "../gateway-loopback-origin.js";

export function isBotGroupActionToolRoute(pathname: string): boolean {
  return pathname === "/internal/botgroup-action-tools";
}
export class BotGroupActionToolRouteService {
  constructor(private readonly policy: BotGroupActionToolPolicy) {}
  async handleDurable(request: IncomingMessage, body: unknown) {
    const result=this.handle(request,body);
    const value=result.body;
    if (!("pending" in value) || !value.pending) return result;
    try {
      const receiptId=await value.pending;
      return {statusCode:200,body:{ok:true,status:"accepted",committed:false,receiptId,resolved:value.resolved}};
    } catch (error) {
      if(error instanceof BotGroupValidationError && error.statusCode<500){
        const reason = typeof error.details?.reason === "string" ? error.details.reason : undefined;
        const retryable = error.statusCode === 400
          || error.statusCode === 403
          || reason === "quality_check_stale_version"
          || reason === "quality_check_escalate_requires_decision"
          || reason === "quality_check_verdict_required";
        return {
          statusCode:error.statusCode,
          body:{ok:false,error:error.code,...error.details,retryable,message:error.message},
        };
      }
      return {statusCode:503,body:{ok:false,error:"botgroup_receipt_unavailable"}};
    }
  }
  handle(request: IncomingMessage, body: unknown) {
    if (!isStrictDirectLoopback(request))
      return { statusCode: 403, body: { ok: false, error: "loopback_required" } };
    const token = request.headers.authorization?.match(/^Bearer\s+(\S+)$/i)?.[1];
    if (!token) return { statusCode: 401, body: { ok: false, error: "unauthorized" } };
    const payload = body as Record<string, unknown>;
    const args = payload?.arguments;
    if (
      typeof payload?.sessionId !== "string" ||
      !args ||
      typeof args !== "object" ||
      Array.isArray(args) ||
      "groupId" in payload ||
      "senderBotId" in payload ||
      "botId" in payload
    ) {
      return { statusCode: 400, body: { ok: false, error: "invalid_request" } };
    }
    const result = this.policy.submit(
      payload.sessionId,
      token,
      payload.operation,
      args as Record<string, unknown>,
    );
    if (result.error === "invalid_scope") return { statusCode: 400, body: result };
    if (result.error === "quality_check_review_conflict" || result.error === "invalid_quality_check" || result.error === "quality_check_disabled") {
      return { statusCode: 400, body: result };
    }
    if (result.error === "capability_denied") return { statusCode: 403, body: result };
    if (result.error === "review_target_is_author") return { statusCode: 409, body: result };
    return { statusCode: result.error === "unauthorized" ? 401 : 200, body: result };
  }
}
