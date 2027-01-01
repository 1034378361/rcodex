import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createProxyFetch } from "../network-proxy-dispatcher.js";
import {
  SIDE_CHAT_MAX_OUTPUT_TOKENS,
  SIDE_CHAT_SAFE_REASONING_EFFORT_RE,
  SideChatError,
  type SideChatAdapterInput,
  type SideChatAdapterResult,
  type SideChatDriverKind,
  type SideChatFeatureFlags,
  type SideChatGuardrail,
  type SideChatInferenceAdapter,
  type SideChatUsage,
} from "./side-chat-types.js";

export const READ_ONLY_GUARDRAIL: SideChatGuardrail = {
  code: "read_only",
  message: "当前为只读旁聊，无法修改项目或发起派单，可转为正式主线指令发送。",
};

const WRITE_OR_ACTION_INTENT_RE = /(?:修改|新建|删除|创建|重构|写入|覆盖)\s*(?:文件|代码|分支|仓库|数据库)|(?:git\s+(?:commit|push|reset|rebase|merge))|(?:执行|跑一下)\s*(?:构建|部署|发布|重启|测试|命令)|(?:派单|派给|转给|botgroup_delegate|rcodex-schedule-action)/i;

export function detectReadOnlyViolationIntent(prompt: string): SideChatGuardrail | undefined {
  return WRITE_OR_ACTION_INTENT_RE.test(prompt) ? READ_ONLY_GUARDRAIL : undefined;
}

export interface HostSandboxCapability {
  available: boolean;
  kind: "bwrap" | "sandbox-exec" | "none";
}

export function detectHostSandboxCapability(platform: NodeJS.Platform = process.platform): HostSandboxCapability {
  if (platform === "linux") {
    try {
      const bin = execFileSync("which", ["bwrap"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
      if (bin && fs.existsSync(bin)) {
        return { available: true, kind: "bwrap" };
      }
    } catch {
      // 未安装 bwrap
    }
    return { available: false, kind: "none" };
  }
  if (platform === "darwin" && fs.existsSync("/usr/bin/sandbox-exec")) {
    return { available: true, kind: "sandbox-exec" };
  }
  return { available: false, kind: "none" };
}

/** 构造 Codex 旁聊专用 sandboxPolicy：唯一可写根仅限本轮独占目录，严禁共享 /tmp 或项目源码。 */
export function buildCodexSideChatSandboxPolicy(turnExclusiveDir: string) {
  const resolved = path.resolve(turnExclusiveDir);
  if (!path.isAbsolute(resolved) || resolved === "/tmp" || resolved.startsWith("/tmp/")) {
    throw new SideChatError({
      statusCode: 503,
      errorCode: "side_chat_sandbox_unavailable",
      userMessage: "旁聊独占写目录不符合托管根隔离要求，已拒绝启动。",
    });
  }
  return {
    type: "workspaceWrite" as const,
    writableRoots: [resolved],
    excludeTmpdirEnvVar: true,
    excludeSlashTmp: true,
    networkAccess: false,
  };
}

export interface BwrapTurnMountOptions {
  /** 待执行的 Antigravity 可执行文件绝对路径（按真实路径单文件只读挂载）。 */
  executablePath?: string;
  /** 账号槽位 HOME 目录（仅隔离槽位整目录挂载；默认宿主家目录仅挂 `.gemini`）。 */
  homeDir?: string;
  /** 可选 XDG_RUNTIME_DIR（仅在位于 homeDir 之外时单独挂载）。 */
  runtimeDir?: string;
}

function appendSystemPathMount(args: string[], hostPath: string): void {
  try {
    const st = fs.lstatSync(hostPath);
    if (st.isSymbolicLink()) {
      const target = fs.readlinkSync(hostPath);
      if (target) args.push("--symlink", target, hostPath);
    } else if (st.isDirectory()) {
      args.push("--ro-bind", hostPath, hostPath);
    }
  } catch {
    // 宿主不存在该路径时跳过
  }
}

/** 构造 Antigravity bwrap 宿主级隔离参数（项目源码、主线状态与共享 /tmp 均不可写）。 */
export function buildBwrapArgsForTurnDir(turnExclusiveDir: string, options: BwrapTurnMountOptions = {}): string[] {
  const resolved = path.resolve(turnExclusiveDir);
  const args = [
    "--unshare-all",
    "--share-net",
    "--die-with-parent",
    "--new-session",
    "--ro-bind", "/usr", "/usr",
    "--ro-bind", "/etc", "/etc",
    "--proc", "/proc",
    "--dev", "/dev",
    "--tmpfs", "/tmp",
  ];
  appendSystemPathMount(args, "/bin");
  appendSystemPathMount(args, "/lib");
  appendSystemPathMount(args, "/lib64");
  try {
    // Ubuntu 等发行版中 /etc/resolv.conf 多为指向 /run/systemd/resolve/* 的软链，需只读挂载真实目标以保留 DNS。
    if (fs.lstatSync("/etc/resolv.conf").isSymbolicLink()) {
      const resolvReal = fs.realpathSync("/etc/resolv.conf");
      if (resolvReal.startsWith("/") && !resolvReal.startsWith("/etc/") && !resolvReal.startsWith("/usr/")) {
        args.push("--ro-bind", resolvReal, resolvReal);
      }
    }
  } catch {
    // 忽略无resolv.conf或不可读环境
  }
  if (options.executablePath) {
    try {
      const execReal = fs.realpathSync(options.executablePath);
      if (execReal.startsWith("/") && !execReal.startsWith("/usr/")) {
        args.push("--ro-bind", execReal, execReal);
      }
    } catch {
      // 忽略无效路径，启动阶段将显式报错
    }
  }
  let boundHome: string | undefined;
  if (options.homeDir) {
    const candidate = path.resolve(options.homeDir);
    if (candidate !== "/" && fs.existsSync(candidate)) {
      if (candidate.includes(`${path.sep}antigravity-profiles${path.sep}`)) {
        args.push("--bind", candidate, candidate);
        boundHome = candidate;
      } else {
        const geminiDir = path.join(candidate, ".gemini");
        if (fs.existsSync(geminiDir)) args.push("--bind", geminiDir, geminiDir);
      }
    }
  }
  if (options.runtimeDir) {
    const runDir = path.resolve(options.runtimeDir);
    if (runDir !== "/" && (!boundHome || !runDir.startsWith(`${boundHome}${path.sep}`)) && fs.existsSync(runDir)) {
      args.push("--bind", runDir, runDir);
    }
  }
  args.push("--bind", resolved, resolved, "--chdir", resolved);
  return args;
}

export interface OpenAiStreamCredentials {
  baseUrl: string;
  apiKey: string;
  model: string;
  protocol?: "responses" | "chat_completions";
}

/**
 * 严格无工具流式 OpenAI Responses / Chat Completions 适配器：
 * - 强制 tools: []、store: false、max_output_tokens / max_tokens ≤ 16,384；
 * - 遇到首个 function_call / tool_calls 帧立刻 abort 上游连接，绝不等到响应结束才收集！
 */
function extractResponsesTextFromObject(obj: Record<string, any> | undefined): string {
  if (!obj || typeof obj !== "object") return "";
  if (typeof obj.output_text === "string" && obj.output_text) return obj.output_text;
  const output = obj.output;
  if (!Array.isArray(output)) return "";
  const chunks: string[] = [];
  for (const item of output) {
    if (!item || typeof item !== "object") continue;
    // 严格仅采集 message（或未标 type 的兼容项），过滤 reasoning / *_call 避免内部思考混入正文。
    if (item.type !== undefined && item.type !== "message") continue;
    const content = item.content;
    if (typeof content === "string" && content) {
      chunks.push(content);
      continue;
    }
    if (!Array.isArray(content)) continue;
    for (const part of content) {
      if (!part || typeof part !== "object") continue;
      if (part.type !== undefined && part.type !== "output_text" && part.type !== "text") continue;
      if (typeof part.text === "string" && part.text) {
        chunks.push(part.text);
      }
    }
  }
  return chunks.join("");
}

function hasToolCallInPayload(payload: Record<string, any> | undefined): boolean {
  if (!payload || typeof payload !== "object") return false;
  if (Array.isArray(payload.output)) {
    for (const item of payload.output) {
      const t = String(item?.type ?? "");
      if (t === "function_call" || t === "tool_call" || t.endsWith("_call")) return true;
    }
  }
  const msg = payload.choices?.[0]?.message;
  if (Array.isArray(msg?.tool_calls) && msg.tool_calls.length > 0) return true;
  if (msg?.function_call) return true;
  return false;
}

function extractChatCompletionMessageText(payload: Record<string, any> | undefined): string {
  const content = payload?.choices?.[0]?.message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part?.text === "string" ? part.text : ""))
      .join("");
  }
  return "";
}

function extractUsageFromResponses(u: Record<string, any> | undefined): SideChatUsage | undefined {
  if (!u || typeof u !== "object") return undefined;
  return {
    ...(typeof u.input_tokens === "number" ? { inputTokens: u.input_tokens } : {}),
    ...(typeof u.output_tokens === "number" ? { outputTokens: u.output_tokens } : {}),
    ...(typeof u.input_tokens_details?.cached_tokens === "number" ? { cachedInputTokens: u.input_tokens_details.cached_tokens } : {}),
  };
}

function extractUsageFromChat(u: Record<string, any> | undefined): SideChatUsage | undefined {
  if (!u || typeof u !== "object") return undefined;
  return {
    ...(typeof u.prompt_tokens === "number" ? { inputTokens: u.prompt_tokens } : {}),
    ...(typeof u.completion_tokens === "number" ? { outputTokens: u.completion_tokens } : {}),
    ...(typeof u.prompt_tokens_details?.cached_tokens === "number" ? { cachedInputTokens: u.prompt_tokens_details.cached_tokens } : {}),
  };
}

function redactUpstreamSecrets(raw: string): string {
  return raw
    .replace(/\bBearer\s+\S+/gi, "Bearer [REDACTED]")
    .replace(/\bsk-[A-Za-z0-9_-]{8,}/gi, "[REDACTED]")
    .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}(?:\.[A-Za-z0-9_-]{10,})?/g, "[REDACTED]")
    .replace(/([a-z0-9_-]*(?:api[-_]?key|access[-_]?token|refresh[-_]?token|token|secret|password)\s*[:=]\s*["']?)[^\s"',;)}]+/gi, "$1[REDACTED]");
}

function sanitizeUpstreamErrorDetail(errObj: unknown): string {
  if (!errObj) return "";
  if (typeof errObj === "string") {
    return redactUpstreamSecrets(errObj.trim()).slice(0, 120);
  }
  if (typeof errObj === "object") {
    const msg = (errObj as { message?: unknown }).message;
    if (typeof msg === "string" && msg.trim()) {
      return redactUpstreamSecrets(msg.trim()).slice(0, 120);
    }
    const code = (errObj as { code?: unknown }).code;
    if (typeof code === "string" && code.trim()) {
      return redactUpstreamSecrets(code.trim()).slice(0, 80);
    }
  }
  return "";
}

export async function streamOpenAiSideChat(
  input: SideChatAdapterInput,
  creds: OpenAiStreamCredentials,
  fetchImpl: typeof fetch = createProxyFetch(),
): Promise<SideChatAdapterResult> {
  const protocol = creds.protocol ?? "responses";
  const maxTokens = Math.max(1, Math.min(SIDE_CHAT_MAX_OUTPUT_TOKENS, input.maxOutputTokens));
  const base = creds.baseUrl.replace(/\/+$/, "");
  const url = protocol === "responses" ? `${base}/responses` : `${base}/chat/completions`;
  const safeCacheKey = input.promptCacheKey && /^[A-Za-z0-9_-]{1,64}$/.test(input.promptCacheKey)
    ? input.promptCacheKey
    : undefined;
  const safeEffort = input.reasoningEffort && SIDE_CHAT_SAFE_REASONING_EFFORT_RE.test(input.reasoningEffort)
    ? input.reasoningEffort
    : undefined;
  const body = protocol === "responses"
    ? {
        model: creds.model,
        instructions: input.instructions,
        input: input.messages.map((m) => ({ role: m.role, content: m.content })),
        tools: [],
        store: false,
        stream: true,
        max_output_tokens: maxTokens,
        ...(safeCacheKey ? { prompt_cache_key: safeCacheKey } : {}),
        // 仅显式传入时透传推理级别，避免老兼容端点因未知字段报 400。
        ...(safeEffort ? { reasoning: { effort: safeEffort } } : {}),
      }
    : {
        model: creds.model,
        messages: [{ role: "system", content: input.instructions }, ...input.messages],
        tools: [],
        stream: true,
        stream_options: { include_usage: true },
        max_tokens: maxTokens,
        ...(safeEffort ? { reasoning_effort: safeEffort } : {}),
      };

  const controller = new AbortController();
  const forwardAbort = () => controller.abort(input.signal.reason);
  input.signal.addEventListener("abort", forwardAbort, { once: true });
  if (input.signal.aborted) forwardAbort();

  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let text = "";
  let reasoningText = "";
  let usage: SideChatUsage | undefined;
  let truncated = false;
  let toolFrameAborted = false;

  try {
    const resp = await fetchImpl(url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${creds.apiKey}`,
        "content-type": "application/json",
        accept: "text/event-stream",
        "user-agent": "rCodex-Gateway/side-chat",
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (resp.status === 429) {
      const retryRaw = resp.headers.get("retry-after");
      const retrySec = retryRaw ? Number.parseInt(retryRaw, 10) : NaN;
      throw new SideChatError({
        statusCode: 429,
        errorCode: "side_chat_rate_limited",
        userMessage: "上游模型请求过于频繁，请稍后再试。",
        retryable: true,
        retryAfterMs: Number.isFinite(retrySec) && retrySec > 0 ? retrySec * 1_000 : 15_000,
      });
    }
    if (!resp.ok) {
      throw new SideChatError({
        statusCode: 502,
        errorCode: "side_chat_upstream_error",
        userMessage: `上游模型响应异常（HTTP ${resp.status}），请稍后重试。`,
        retryable: resp.status >= 500,
      });
    }

    const contentType = (resp.headers.get("content-type") ?? "").toLowerCase();
    // 兼容上游忽略 stream: true 直接返回 application/json 的场景。
    if (contentType.includes("application/json")) {
      const payload = (await resp.json()) as Record<string, any>;
      if (payload?.error || payload?.status === "failed") {
        const detail = sanitizeUpstreamErrorDetail(payload?.error);
        throw new SideChatError({
          statusCode: 502,
          errorCode: "side_chat_upstream_error",
          userMessage: detail ? `上游模型返回错误：${detail}` : "上游模型返回错误，请稍后重试。",
          retryable: true,
        });
      }
      const toolBlocked = hasToolCallInPayload(payload);
      const fallbackText = protocol === "responses"
        ? extractResponsesTextFromObject(payload) || extractChatCompletionMessageText(payload)
        : extractChatCompletionMessageText(payload) || extractResponsesTextFromObject(payload);
      if (fallbackText) {
        text = fallbackText;
        input.onDelta(fallbackText);
      }
      if (payload?.status === "incomplete" || payload?.choices?.[0]?.finish_reason === "length") {
        truncated = true;
      }
      const nextUsage = protocol === "responses"
        ? extractUsageFromResponses(payload?.usage) ?? extractUsageFromChat(payload?.usage)
        : extractUsageFromChat(payload?.usage) ?? extractUsageFromResponses(payload?.usage);
      if (nextUsage) {
        usage = nextUsage;
        input.onUsage?.(nextUsage);
      }
      return {
        text,
        truncated,
        usage,
        executionMode: "stateless_snapshot",
        model: creds.model,
        ...(toolBlocked ? { guardrail: READ_ONLY_GUARDRAIL } : {}),
      };
    }

    if (!resp.body) {
      throw new SideChatError({
        statusCode: 502,
        errorCode: "side_chat_upstream_error",
        userMessage: "上游模型未返回响应体，请稍后重试。",
        retryable: true,
      });
    }

    reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    const handleFrame = (frame: string): boolean => {
      const lines = frame.split(/\r?\n/);
      let sseEvent = "";
      const dataLines: string[] = [];
      for (const l of lines) {
        if (l.startsWith("event:")) sseEvent = l.slice(6).trim();
        else if (l.startsWith("data:")) dataLines.push(l.slice(5).trimStart());
      }
      const data = dataLines.join("\n");
      if (!data || data === "[DONE]") return false;
      let event: Record<string, any>;
      try {
        event = JSON.parse(data) as Record<string, any>;
      } catch {
        return false;
      }

      if (sseEvent === "error" || event.type === "error" || event.type === "response.failed" || event.error) {
        const detail = sanitizeUpstreamErrorDetail(event.error ?? event.response?.error ?? event.message);
        throw new SideChatError({
          statusCode: 502,
          errorCode: "side_chat_upstream_error",
          userMessage: detail ? `上游模型流式错误：${detail}` : "上游模型流式返回错误，请稍后重试。",
          retryable: true,
        });
      }

      if (protocol === "responses") {
        // 首工具帧早停：严禁等到 response.completed 才发现工具调用。
        if (
          (event.type === "response.output_item.added" || event.type === "response.output_item.done")
          && (event.item?.type === "function_call" || event.item?.type === "tool_call" || String(event.item?.type ?? "").endsWith("_call"))
        ) {
          toolFrameAborted = true;
          controller.abort(new Error("side_chat_tool_frame_blocked"));
          return true;
        }
        if (event.type === "response.function_call_arguments.delta") {
          toolFrameAborted = true;
          controller.abort(new Error("side_chat_tool_frame_blocked"));
          return true;
        }
        if (
          (event.type === "response.reasoning_summary_text.delta" || event.type === "response.reasoning_text.delta")
          && typeof event.delta === "string"
          && event.delta
        ) {
          reasoningText += event.delta;
          input.onReasoningDelta?.(event.delta);
        }
        if (event.type === "response.output_text.delta" && typeof event.delta === "string" && event.delta) {
          text += event.delta;
          input.onDelta(event.delta);
        } else if (
          event.type === "response.output_text.done"
          && !text
          && typeof event.text === "string"
          && event.text
        ) {
          text += event.text;
          input.onDelta(event.text);
        } else if (
          (event.type === "response.completed" || event.type === "response.incomplete")
          && !text
        ) {
          const completedText = extractResponsesTextFromObject(event.response);
          if (completedText) {
            text += completedText;
            input.onDelta(completedText);
          }
        }
        if (event.type === "response.incomplete" || event.response?.status === "incomplete") {
          truncated = true;
        }
        const nextUsage = extractUsageFromResponses(event.response?.usage);
        if (nextUsage) {
          usage = nextUsage;
          input.onUsage?.(nextUsage);
        }
      } else {
        const ch = event.choices?.[0];
        if (Array.isArray(ch?.delta?.tool_calls) && ch.delta.tool_calls.length > 0) {
          toolFrameAborted = true;
          controller.abort(new Error("side_chat_tool_frame_blocked"));
          return true;
        }
        if (ch?.delta?.function_call || (Array.isArray(ch?.message?.tool_calls) && ch.message.tool_calls.length > 0) || ch?.message?.function_call) {
          toolFrameAborted = true;
          controller.abort(new Error("side_chat_tool_frame_blocked"));
          return true;
        }
        const reasoningDelta = typeof ch?.delta?.reasoning_content === "string" && ch.delta.reasoning_content
          ? ch.delta.reasoning_content
          : (typeof ch?.delta?.reasoning === "string" && ch.delta.reasoning ? ch.delta.reasoning : "");
        if (reasoningDelta) {
          reasoningText += reasoningDelta;
          input.onReasoningDelta?.(reasoningDelta);
        }
        if (typeof ch?.delta?.content === "string" && ch.delta.content) {
          text += ch.delta.content;
          input.onDelta(ch.delta.content);
        } else if (!text && typeof ch?.message?.content === "string" && ch.message.content) {
          text += ch.message.content;
          input.onDelta(ch.message.content);
        }
        if (ch?.finish_reason === "length") {
          truncated = true;
        }
        const nextUsage = extractUsageFromChat(event.usage);
        if (nextUsage) {
          usage = nextUsage;
          input.onUsage?.(nextUsage);
        }
      }
      return false;
    };

    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
      let match: RegExpMatchArray | null;
      while ((match = buffer.match(/\r?\n\r?\n/))) {
        const idx = match.index!;
        const frame = buffer.slice(0, idx);
        buffer = buffer.slice(idx + match[0].length);
        if (handleFrame(frame)) break;
      }
      if (toolFrameAborted) break;
    }
    if (!toolFrameAborted && buffer.trim()) {
      handleFrame(buffer);
    }
  } finally {
    input.signal.removeEventListener("abort", forwardAbort);
    await reader?.cancel().catch(() => undefined);
  }

  return {
    text,
    ...(reasoningText ? { reasoningText } : {}),
    truncated,
    usage,
    executionMode: "stateless_snapshot",
    model: creds.model,
    ...(toolFrameAborted ? { guardrail: READ_ONLY_GUARDRAIL } : {}),
  };
}

/**
 * 校验特定驱动在当前特性开关 + 宿主隔离条件下的可用性（严格 Fail-Closed，绝不静默换源）。
 */
export function resolveSideChatDriverAvailability(input: {
  driver: SideChatDriverKind;
  flags: SideChatFeatureFlags;
  hasAdapter: boolean;
  sandbox?: HostSandboxCapability;
}): { available: boolean; reasonCode?: string; userMessage?: string } {
  if (!input.flags.enabled) {
    return {
      available: false,
      reasonCode: "side_chat_disabled",
      userMessage: "旁路聊天功能已暂时关闭。",
    };
  }
  if (!input.flags.drivers[input.driver]) {
    return {
      available: false,
      reasonCode: "side_chat_driver_unavailable",
      userMessage: `当前驱动（${input.driver}）尚未启用旁路聊天，可切换其他成员或稍后再试。`,
    };
  }
  if (!input.hasAdapter) {
    return {
      available: false,
      reasonCode: "side_chat_driver_unavailable",
      userMessage: `当前驱动（${input.driver}）暂不支持只读旁聊。`,
    };
  }
  const requiresHostSandbox =
    input.driver === "claude-code" || input.driver === "codex" || input.driver === "antigravity";
  if (requiresHostSandbox && !(input.sandbox ?? detectHostSandboxCapability()).available) {
    return {
      available: false,
      reasonCode: "side_chat_sandbox_unavailable",
      userMessage: `当前宿主机缺少进程隔离环境，已安全关闭 ${input.driver} 旁聊。`,
    };
  }
  return { available: true };
}

/** 构造默认空注册表占位（供测试与按驱动逐项注入真实适配器）。 */
export function createSideChatDriverRegistry(options: {
  flags: SideChatFeatureFlags;
  adapters?: Partial<Record<SideChatDriverKind, SideChatInferenceAdapter>>;
  sandbox?: HostSandboxCapability;
}): {
  getAvailability(driver: SideChatDriverKind): { available: boolean; reasonCode?: string; userMessage?: string };
  getAdapter(driver: SideChatDriverKind): SideChatInferenceAdapter | undefined;
} {
  const adapters = options.adapters ?? {};
  const sandbox = options.sandbox ?? detectHostSandboxCapability();
  return {
    getAvailability(driver) {
      const adapter = adapters[driver];
      const base = resolveSideChatDriverAvailability({
        driver,
        flags: options.flags,
        hasAdapter: Boolean(adapter),
        sandbox,
      });
      if (!base.available) return base;
      return adapter!.checkAvailability();
    },
    getAdapter(driver) {
      const avail = this.getAvailability(driver);
      return avail.available ? adapters[driver] : undefined;
    },
  };
}
