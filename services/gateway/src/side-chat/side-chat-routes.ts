import type http from "node:http";
import { isPlainObject } from "../office/office-types.js";
import type { SideChatService } from "./side-chat-service.js";
import {
  SIDE_CHAT_PAGE_ID_RE,
  SIDE_CHAT_SAFE_ID_RE,
  SIDE_CHAT_SAFE_MODEL_RE,
  SIDE_CHAT_SAFE_REASONING_EFFORT_RE,
  SideChatError,
  type SideChatEvent,
  type SideChatModelOverride,
  type SideChatScope,
} from "./side-chat-types.js";

export const SIDE_CHAT_NO_STORE_HEADERS = {
  "cache-control": "no-store",
  pragma: "no-cache",
} as const;

export function isSideChatRoute(pathname: string): boolean {
  return pathname === "/side-chats" || pathname.startsWith("/side-chats/");
}

function parseOptionalPageId(raw: string | undefined): string | undefined {
  const val = raw?.trim() ?? "";
  if (!val) return undefined;
  if (!SIDE_CHAT_PAGE_ID_RE.test(val)) {
    throw new SideChatError({
      statusCode: 400,
      errorCode: "side_chat_invalid_page_id",
      userMessage: "X-Side-Chat-Page-Id 请求头格式不正确。",
    });
  }
  return val;
}

function parseScopeFromValues(input: {
  nodeId?: string;
  scopeType: unknown;
  scopeId: unknown;
  targetBotId?: unknown;
  threadId?: unknown;
}, service: SideChatService): SideChatScope {
  const scopeType = service.parseScopeType(input.scopeType);
  const scopeId = typeof input.scopeId === "string" ? input.scopeId.trim() : "";
  if (!SIDE_CHAT_SAFE_ID_RE.test(scopeId)) {
    throw new SideChatError({ statusCode: 400, errorCode: "side_chat_invalid_scope", userMessage: "缺少或非法的 scopeId。" });
  }
  if (scopeType === "botgroup") {
    const targetBotId = typeof input.targetBotId === "string" ? input.targetBotId.trim() : "";
    if (!SIDE_CHAT_SAFE_ID_RE.test(targetBotId)) {
      throw new SideChatError({ statusCode: 400, errorCode: "side_chat_invalid_target", userMessage: "协作群旁聊必须指定单个 targetBotId。" });
    }
    return { nodeId: input.nodeId ?? "local", scopeType, scopeId, targetBotId };
  }
  const threadId = typeof input.threadId === "string" && input.threadId.trim() ? input.threadId.trim() : "primary";
  return { nodeId: input.nodeId ?? "local", scopeType, scopeId, threadId };
}

function writeJson(res: http.ServerResponse, statusCode: number, body: Record<string, unknown>): void {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload, "utf8"),
    ...SIDE_CHAT_NO_STORE_HEADERS,
  });
  res.end(payload);
}

function parseOptionalModelOverride(
  rawProviderConfigId: unknown,
  rawModel: unknown,
  rawReasoningEffort?: unknown,
): SideChatModelOverride | undefined {
  let providerConfigId: string | undefined;
  let model: string | undefined;
  let reasoningEffort: string | undefined;
  if (rawProviderConfigId !== undefined && rawProviderConfigId !== null && rawProviderConfigId !== "") {
    const val = typeof rawProviderConfigId === "string" ? rawProviderConfigId.trim() : "";
    if (!SIDE_CHAT_SAFE_ID_RE.test(val)) {
      throw new SideChatError({ statusCode: 400, errorCode: "side_chat_invalid_provider", userMessage: "providerConfigId 格式不正确。" });
    }
    providerConfigId = val;
  }
  if (rawModel !== undefined && rawModel !== null && rawModel !== "") {
    const val = typeof rawModel === "string" ? rawModel.trim() : "";
    if (!SIDE_CHAT_SAFE_MODEL_RE.test(val)) {
      throw new SideChatError({ statusCode: 400, errorCode: "side_chat_invalid_model", userMessage: "model 参数格式不正确。" });
    }
    model = val;
  }
  if (rawReasoningEffort !== undefined && rawReasoningEffort !== null) {
    if (typeof rawReasoningEffort !== "string") {
      throw new SideChatError({ statusCode: 400, errorCode: "side_chat_invalid_reasoning_effort", userMessage: "reasoningEffort 参数格式不正确。" });
    }
    const val = rawReasoningEffort.trim();
    if (val && val.toLowerCase() !== "default") {
      if (!SIDE_CHAT_SAFE_REASONING_EFFORT_RE.test(val)) {
        throw new SideChatError({ statusCode: 400, errorCode: "side_chat_invalid_reasoning_effort", userMessage: "reasoningEffort 参数格式不正确。" });
      }
      reasoningEffort = val;
    }
  }
  if (!providerConfigId && !model && !reasoningEffort) return undefined;
  return {
    ...(providerConfigId ? { providerConfigId } : {}),
    ...(model ? { model } : {}),
    ...(reasoningEffort ? { reasoningEffort } : {}),
  };
}

function decodeId(raw: string): string {
  try {
    const decoded = decodeURIComponent(raw);
    if (!SIDE_CHAT_SAFE_ID_RE.test(decoded)) throw new Error("invalid");
    return decoded;
  } catch {
    throw new SideChatError({ statusCode: 404, errorCode: "side_chat_not_found", userMessage: "未找到对应的旁聊会话。" });
  }
}

export interface HandleSideChatHttpInput {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  method: string;
  pathname: string;
  searchParams: URLSearchParams;
  authorized: boolean;
  principalId: string;
  nodeId?: string;
  readBody: (maxBytes?: number) => Promise<unknown>;
  service: SideChatService;
}

/**
 * 旁路聊天（Side Chat v2.0）向后兼容五端点 HTTP 处理器（全链路 Cache-Control: no-store）：
 * - GET    /side-chats（支持 sideChatId 懒加载历史线程，返回 threads 列表）
 * - POST   /side-chats/turns（支持 createNew: true 与无 pageId 直发，空闲不拦截旧 expectedRevision）
 * - GET    /side-chats/:id/stream（按 Accept 支持直连短 SSE 与 Relay 加密 JSON 轮询）
 * - POST   /side-chats/:id/abort
 * - DELETE /side-chats/:id（免 If-Match / confirmAbortTurnId，生成中自动中止且不删草稿文件）
 */
export async function handleSideChatHttpRoute(input: HandleSideChatHttpInput): Promise<boolean> {
  if (!isSideChatRoute(input.pathname)) return false;
  if (!input.authorized) {
    writeJson(input.res, 401, {
      ok: false,
      errorCode: "UNAUTHORIZED",
      userMessage: "登录状态已失效，请重新登录后继续。",
      retryable: false,
    });
    return true;
  }

  const pageIdHeader = input.req.headers["x-side-chat-page-id"];
  const pageIdRaw = Array.isArray(pageIdHeader) ? pageIdHeader[0] : pageIdHeader;

  try {
    const pageId = parseOptionalPageId(pageIdRaw);
    const { method, pathname, searchParams, service } = input;

    // 1) GET /side-chats
    if (pathname === "/side-chats" && method === "GET") {
      const scope = parseScopeFromValues({
        nodeId: input.nodeId,
        scopeType: searchParams.get("scopeType"),
        scopeId: searchParams.get("scopeId"),
        targetBotId: searchParams.get("targetBotId"),
        threadId: searchParams.get("threadId"),
      }, service);
      const limitRaw = searchParams.get("limit");
      const limit = limitRaw && /^\d+$/.test(limitRaw) ? Number.parseInt(limitRaw, 10) : undefined;
      const sideChatIdRaw = searchParams.get("sideChatId")?.trim() || undefined;
      if (sideChatIdRaw && !SIDE_CHAT_SAFE_ID_RE.test(sideChatIdRaw)) {
        throw new SideChatError({ statusCode: 400, errorCode: "side_chat_invalid_id", userMessage: "sideChatId 参数格式不正确。" });
      }
      const modelOverride = parseOptionalModelOverride(
        searchParams.get("providerConfigId"),
        searchParams.get("model"),
        searchParams.get("reasoningEffort"),
      );
      const body = await service.getThreadState({
        principalId: input.principalId,
        pageId,
        scope,
        sideChatId: sideChatIdRaw,
        limit,
        beforeTurnId: searchParams.get("beforeTurnId") || undefined,
        turnId: searchParams.get("turnId") || undefined,
        ...(modelOverride ? { modelOverride } : {}),
      });
      writeJson(input.res, 200, body);
      return true;
    }

    // 2) POST /side-chats/turns
    if (pathname === "/side-chats/turns" && method === "POST") {
      const raw = await input.readBody(128 * 1024);
      if (!isPlainObject(raw)) {
        throw new SideChatError({ statusCode: 400, errorCode: "side_chat_invalid_body", userMessage: "请求体格式不正确。" });
      }
      const scope = parseScopeFromValues({
        nodeId: input.nodeId,
        scopeType: raw.scopeType,
        scopeId: raw.scopeId,
        targetBotId: raw.targetBotId,
        threadId: raw.threadId,
      }, service);
      const clientRequestId = typeof raw.clientRequestId === "string" ? raw.clientRequestId.trim() : "";
      if (!SIDE_CHAT_SAFE_ID_RE.test(clientRequestId)) {
        throw new SideChatError({ statusCode: 400, errorCode: "side_chat_invalid_request_id", userMessage: "缺少或非法的 clientRequestId。" });
      }
      const prompt = typeof raw.prompt === "string" ? raw.prompt : "";
      const modelOverride = parseOptionalModelOverride(raw.providerConfigId, raw.model, raw.reasoningEffort);
      const body = await service.submitTurn({
        principalId: input.principalId,
        pageId,
        scope,
        sideChatId: typeof raw.sideChatId === "string" && raw.sideChatId.trim() ? raw.sideChatId.trim() : undefined,
        createNew: raw.createNew === true,
        expectedRevision: typeof raw.expectedRevision === "number" && Number.isSafeInteger(raw.expectedRevision) ? raw.expectedRevision : undefined,
        expectedContextEpoch: typeof raw.expectedContextEpoch === "number" && Number.isSafeInteger(raw.expectedContextEpoch) ? raw.expectedContextEpoch : undefined,
        clientRequestId,
        prompt,
        quoteSeq: typeof raw.quoteSeq === "number" && Number.isSafeInteger(raw.quoteSeq) ? raw.quoteSeq : undefined,
        quoteMessageId: typeof raw.quoteMessageId === "string" ? raw.quoteMessageId.trim() : undefined,
        selectionText: typeof raw.selectionText === "string" ? raw.selectionText : undefined,
        ...(modelOverride ? { modelOverride } : {}),
      });
      writeJson(input.res, 202, body);
      return true;
    }

    // 3) GET /side-chats/:id/stream
    const streamMatch = pathname.match(/^\/side-chats\/([^/]+)\/stream$/);
    if (streamMatch && method === "GET") {
      const sideChatId = decodeId(streamMatch[1]!);
      const afterRaw = searchParams.get("afterEventId");
      if (afterRaw === null || !/^\d+$/.test(afterRaw)) {
        throw new SideChatError({ statusCode: 400, errorCode: "side_chat_invalid_cursor", userMessage: "缺少或非法的 afterEventId。" });
      }
      const afterEventId = Number.parseInt(afterRaw, 10);
      const acceptHeader = String(input.req.headers.accept ?? "").toLowerCase();
      if (!acceptHeader.includes("text/event-stream")) {
        const page = service.readStreamPage({ sideChatId, principalId: input.principalId, pageId, afterEventId });
        writeJson(input.res, 200, page);
        return true;
      }

      const sub = service.subscribeStream({
        sideChatId,
        principalId: input.principalId,
        pageId,
        afterEventId,
        onEvent: (event) => {
          sendSse(event);
          if (isTerminalEvent(event)) closeStream();
        },
      });
      let closed = false;
      const sendSse = (event: SideChatEvent) => {
        if (closed) return;
        input.res.write(`id: ${event.id}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
      };
      const heartbeat = setInterval(() => {
        if (!closed) input.res.write(": keepalive\n\n");
      }, 15_000);
      heartbeat.unref?.();
      const closeStream = () => {
        if (closed) return;
        closed = true;
        clearInterval(heartbeat);
        sub.unsubscribe();
        input.res.end();
      };

      // 显式禁用 SSE 长连底层 socket/response 提前超时，配合 15s keepalive 覆盖 300s 慢推理。
      input.req.setTimeout?.(0);
      input.res.setTimeout?.(0);
      input.res.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        connection: "keep-alive",
        "x-accel-buffering": "no",
        ...SIDE_CHAT_NO_STORE_HEADERS,
      });
      input.req.once("close", closeStream);
      let sawTerminal = false;
      for (const ev of sub.initialEvents) {
        sendSse(ev);
        if (isTerminalEvent(ev)) sawTerminal = true;
      }
      if (sawTerminal || !sub.active) {
        closeStream();
      }
      return true;
    }

    // 4) POST /side-chats/:id/abort
    const abortMatch = pathname.match(/^\/side-chats\/([^/]+)\/abort$/);
    if (abortMatch && method === "POST") {
      const sideChatId = decodeId(abortMatch[1]!);
      const raw = await input.readBody(8 * 1024);
      const turnId = isPlainObject(raw) && typeof raw.turnId === "string" ? raw.turnId.trim() : "";
      if (!SIDE_CHAT_SAFE_ID_RE.test(turnId)) {
        throw new SideChatError({ statusCode: 400, errorCode: "side_chat_invalid_turn_id", userMessage: "POST /abort 必须提供有效的 turnId。" });
      }
      const body = service.abortTurn({ sideChatId, principalId: input.principalId, pageId, turnId });
      writeJson(input.res, 200, body);
      return true;
    }

    // 5) DELETE /side-chats/:id（v2 免 If-Match / confirmAbortTurnId；支持可选 scope 定位磁盘冷线程）
    const deleteMatch = pathname.match(/^\/side-chats\/([^/]+)$/);
    if (deleteMatch && method === "DELETE") {
      const sideChatId = decodeId(deleteMatch[1]!);
      const bodyRaw = await input.readBody(8 * 1024).catch(() => ({}));
      const rawScopeType = searchParams.get("scopeType") ?? (isPlainObject(bodyRaw) ? bodyRaw.scopeType : undefined);
      const rawScopeId = searchParams.get("scopeId") ?? (isPlainObject(bodyRaw) ? bodyRaw.scopeId : undefined);
      const scope = rawScopeType && rawScopeId
        ? parseScopeFromValues({
            nodeId: input.nodeId,
            scopeType: rawScopeType,
            scopeId: rawScopeId,
            targetBotId: searchParams.get("targetBotId") ?? (isPlainObject(bodyRaw) ? bodyRaw.targetBotId : undefined),
            threadId: searchParams.get("threadId") ?? (isPlainObject(bodyRaw) ? bodyRaw.threadId : undefined),
          }, service)
        : undefined;
      const body = await service.deleteThread({
        sideChatId,
        principalId: input.principalId,
        pageId,
        scope,
      });
      writeJson(input.res, 200, body);
      return true;
    }

    writeJson(input.res, 404, { ok: false, errorCode: "side_chat_route_not_found", userMessage: "未找到对应的旁聊接口。", retryable: false });
    return true;
  } catch (err) {
    if (err instanceof SideChatError) {
      writeJson(input.res, err.statusCode, err.toResponseBody());
      return true;
    }
    writeJson(input.res, 500, {
      ok: false,
      errorCode: "side_chat_internal_error",
      userMessage: "处理旁聊请求时遇到异常，请稍后重试。",
      retryable: true,
    });
    return true;
  }
}

function isTerminalEvent(event: SideChatEvent): boolean {
  return (
    event.type === "side_chat.completed"
    || event.type === "side_chat.aborted"
    || event.type === "side_chat.error"
  );
}
