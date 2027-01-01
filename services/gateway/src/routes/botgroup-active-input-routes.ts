import type http from "node:http";
import {
  ACTIVE_INPUT_SAFE_ID_RE,
  BotGroupActiveInputError,
  validateActiveInputSubmitBody,
  type BotGroupActiveInputView,
  type BotGroupActiveInputsStore,
} from "../botgroup/botgroup-active-inputs.js";

function isSafeActiveInputPathId(value: string): boolean {
  return ACTIVE_INPUT_SAFE_ID_RE.test(value) && value !== "." && !value.includes("..");
}

const NO_STORE_HEADERS = {
  "cache-control": "no-store",
  pragma: "no-cache",
} as const;

export interface ActiveInputRouteHandlerDeps {
  getStore(groupId: string): Promise<BotGroupActiveInputsStore | undefined>;
  authorize(groupId: string, principalId: string, action: "read" | "write"): Promise<"ok" | "not_found" | "forbidden">;
  dispatchAppend(input: {
    groupId: string;
    taskId: string;
    principalId: string;
    record: BotGroupActiveInputView;
    text: string;
  }): Promise<void>;
  precheckTarget(input: {
    groupId: string;
    taskId: string;
    intentId: string;
    expectedTurnId: string;
  }): Promise<
    | { ok: true }
    | { ok: false; statusCode: 404 | 409; reasonCode: string; message: string; fallbackSuggested?: "queue" }
  >;
}

function writeNoStoreJson(res: http.ServerResponse, statusCode: number, body: Record<string, unknown>): void {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload, "utf8"),
    ...NO_STORE_HEADERS,
  });
  res.end(payload);
}

/**
 * 独立承接 AG-03 两个增量端点（全链路 Cache-Control: no-store）：
 * - POST /botgroups/:groupId/tasks/:taskId/inputs
 * - GET  /botgroups/:groupId/tasks/:taskId/inputs
 */
export async function handleBotGroupActiveInputRoute(input: {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  method: string;
  pathname: string;
  searchParams: URLSearchParams;
  principalId: string;
  readBody: (maxBytes?: number) => Promise<unknown>;
  deps: ActiveInputRouteHandlerDeps;
}): Promise<boolean> {
  const match = input.pathname.match(/^\/botgroups\/([^/]+)\/tasks\/([^/]+)\/inputs$/);
  if (!match) return false;
  if (input.method !== "POST" && input.method !== "GET") return false;

  try {
    let groupId: string;
    let taskId: string;
    try {
      groupId = decodeURIComponent(match[1]!);
      taskId = decodeURIComponent(match[2]!);
    } catch {
      writeNoStoreJson(input.res, 400, { ok: false, errorCode: "invalid_path_param", message: "路径参数编码无效。" });
      return true;
    }
    if (!isSafeActiveInputPathId(groupId) || !isSafeActiveInputPathId(taskId)) {
      writeNoStoreJson(input.res, 400, { ok: false, errorCode: "invalid_path_param", message: "路径参数格式无效。" });
      return true;
    }
    const auth = await input.deps.authorize(groupId, input.principalId, input.method === "POST" ? "write" : "read");
    if (auth === "not_found") {
      writeNoStoreJson(input.res, 404, { ok: false, errorCode: "group_not_found", message: "未找到目标协作群或任务。" });
      return true;
    }
    if (auth === "forbidden") {
      writeNoStoreJson(input.res, 403, { ok: false, errorCode: "forbidden", message: "无权操作该协作群任务。" });
      return true;
    }
    const store = await input.deps.getStore(groupId);
    if (!store) {
      writeNoStoreJson(input.res, 404, { ok: false, errorCode: "group_not_found", message: "未找到目标协作群。" });
      return true;
    }

    if (input.method === "GET") {
      const limitRaw = input.searchParams.get("limit");
      const limit = limitRaw && /^\d+$/.test(limitRaw) ? Number.parseInt(limitRaw, 10) : undefined;
      const body = await store.listInputs({
        taskId,
        principalId: input.principalId,
        cursor: input.searchParams.get("cursor") || undefined,
        limit,
      });
      writeNoStoreJson(input.res, 200, body);
      return true;
    }

    const rawBody = await input.readBody(32 * 1024);
    const validated = validateActiveInputSubmitBody(rawBody);

    // 1. 先按 (groupId, principalId, clientInputId) 执行幂等先查（同键异内容直接 409，同键同内容返回原记录）。
    const replay = await store.lookupByClientInputId({
      principalId: input.principalId,
      taskId,
      body: validated,
    });
    if (replay) {
      writeNoStoreJson(input.res, 200, { ok: true, ...replay });
      return true;
    }

    // 2. 校验任务/意图/轮次/灰度/审批等前置条件。
    const precheck = await input.deps.precheckTarget({
      groupId,
      taskId,
      intentId: validated.intentId,
      expectedTurnId: validated.expectedTurnId,
    });
    if (!precheck.ok) {
      writeNoStoreJson(input.res, precheck.statusCode, {
        ok: false,
        errorCode: precheck.reasonCode,
        reasonCode: precheck.reasonCode,
        message: precheck.message,
        ...(precheck.fallbackSuggested ? { fallbackSuggested: precheck.fallbackSuggested } : {}),
      });
      return true;
    }

    // 3. 原子持久化登记（202 仅承诺已登记，随后异步发送，绝不阻塞群发送队列）。
    const { record, deduped } = await store.recordInput({
      principalId: input.principalId,
      taskId,
      body: validated,
    });
    if (!deduped) {
      void input.deps.dispatchAppend({
        groupId,
        taskId,
        principalId: input.principalId,
        record,
        text: validated.text,
      }).catch(() => undefined);
    }
    writeNoStoreJson(input.res, 202, { ok: true, ...record });
    return true;
  } catch (err) {
    if (err instanceof BotGroupActiveInputError) {
      writeNoStoreJson(input.res, err.statusCode, err.toResponseBody());
      return true;
    }
    writeNoStoreJson(input.res, 500, { ok: false, errorCode: "internal_error", message: "处理运行中追加请求失败。" });
    return true;
  }
}
