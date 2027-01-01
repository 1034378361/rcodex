import fsSync from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { buildClaudeCodeProcessEnv } from "../claude-code-config-service.js";
import { claudeRuntimeConfigFromProvider } from "../claude-code-config.js";
import { createPiModelRuntime } from "../pi-agent-model-runtime.js";
import type { StoredProviderConfig } from "../provider-config.js";
import { runAgyAcpProcess } from "./side-chat-agy-acp.js";
import {
  buildBwrapArgsForTurnDir,
  buildCodexSideChatSandboxPolicy,
  detectHostSandboxCapability,
  READ_ONLY_GUARDRAIL,
  streamOpenAiSideChat,
} from "./side-chat-adapters.js";
import {
  SIDE_CHAT_MAX_OUTPUT_TOKENS,
  SideChatError,
  type SideChatAdapterInput,
  type SideChatDriverKind,
  type SideChatInferenceAdapter,
  type SideChatUsage,
} from "./side-chat-types.js";

/** Codex 旁聊 thread/start 与 turn/start 超时（295s，与外层 300s 保持一致）。 */
export const SIDE_CHAT_CODEX_REQUEST_TIMEOUT_MS = 295_000;

export interface SideChatRealAdaptersDeps {
  getProvider(providerConfigId: string): StoredProviderConfig | undefined;
  claudeRuntimeInstaller?: { loadQuery: () => Promise<(...args: any[]) => AsyncIterable<any>> };
  piAgentSdkInstaller?: { loadInstalled: () => Promise<any> };
  appServerClient?: {
    request<T = any>(method: string, params: Record<string, unknown>, opts?: { signal?: AbortSignal; timeoutMs?: number }): Promise<T>;
    onNotification(cb: (msg: { method: string; params?: Record<string, unknown> }) => void): () => void;
  };
  antigravityExecutable?: string;
  resolveAntigravityExecutable?: () => string | undefined;
  resolveAntigravityEnv?: (accountId: string) => NodeJS.ProcessEnv | undefined;
}

const AGY_ENV_ALLOWLIST = [
  "PATH",
  "LANG",
  "LC_ALL",
  "TERM",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "ALL_PROXY",
  "NO_PROXY",
  "http_proxy",
  "https_proxy",
  "all_proxy",
  "no_proxy",
  "SSL_CERT_FILE",
  "NODE_EXTRA_CA_CERTS",
];

function buildSanitizedAgyEnv(slotEnv?: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const key of AGY_ENV_ALLOWLIST) {
    const val = process.env[key];
    if (typeof val === "string" && val.length > 0) out[key] = val;
  }
  if (slotEnv) {
    for (const [key, val] of Object.entries(slotEnv)) {
      if (typeof val === "string") out[key] = val;
    }
  }
  return out;
}

function flattenMessagesPrompt(instructions: string, messages: SideChatAdapterInput["messages"]): string {
  const lines = messages.map((m) => `${m.role === "user" ? "用户" : "助手"}：${m.content}`);
  return `${instructions}\n\n${lines.join("\n\n")}`;
}

/**
 * 构造五大主力驱动的真实 SideChatInferenceAdapter 集合。
 * 全部适配器均严格受 resolveSideChatFeatureFlags 与宿主隔离门禁控制，绝不静默换源或借用凭据。
 */
export function createSideChatRealAdapters(
  deps: SideChatRealAdaptersDeps,
): Partial<Record<SideChatDriverKind, SideChatInferenceAdapter>> {
  const openaiAdapter: SideChatInferenceAdapter = {
    driver: "openai-compatible",
    supportsDraftFiles: false,
    checkAvailability: () => ({ available: true }),
    async run(input) {
      const provider = input.providerConfigId ? deps.getProvider(input.providerConfigId) : undefined;
      const baseUrl = (provider as { baseUrl?: string } | undefined)?.baseUrl?.trim();
      const apiKey = (provider as { apiKey?: string } | undefined)?.apiKey?.trim();
      const model = input.model?.trim() || (provider as { defaultModel?: string } | undefined)?.defaultModel?.trim();
      if (!baseUrl || !apiKey || !model) {
        throw new SideChatError({
          statusCode: 503,
          errorCode: "side_chat_driver_unavailable",
          userMessage: "当前 OpenAI 兼容模型源缺少可用地址、密钥或模型配置。",
        });
      }
      const modelApi = (provider as { modelApi?: string } | undefined)?.modelApi;
      return streamOpenAiSideChat(input, {
        baseUrl,
        apiKey,
        model,
        protocol: modelApi === "openai-responses" ? "responses" : "chat_completions",
      });
    },
  };

  const piAdapter: SideChatInferenceAdapter = {
    driver: "pi-agent",
    supportsDraftFiles: false,
    checkAvailability: () => deps.piAgentSdkInstaller
      ? { available: true }
      : { available: false, reasonCode: "side_chat_driver_unavailable", userMessage: "Pi 运行时未就绪。" },
    async run(input) {
      const sdk = await deps.piAgentSdkInstaller?.loadInstalled();
      if (!sdk?.InMemoryCredentialStore) {
        throw new SideChatError({ statusCode: 503, errorCode: "side_chat_driver_unavailable", userMessage: "Pi SDK 尚未安装。" });
      }
      const provider = input.providerConfigId ? deps.getProvider(input.providerConfigId) : undefined;
      if (!provider || provider.type !== "pi-agent") {
        throw new SideChatError({ statusCode: 503, errorCode: "side_chat_driver_unavailable", userMessage: "未找到有效的 Pi 模型源配置。" });
      }
      const { runtime, providerId } = await createPiModelRuntime(sdk, provider, input.signal);
      const modelId = input.model?.trim() || provider.defaultModel?.trim();
      const selected = modelId ? runtime.getModel(providerId, modelId) : undefined;
      if (!selected) {
        throw new SideChatError({ statusCode: 503, errorCode: "side_chat_driver_unavailable", userMessage: "未找到对应的 Pi 模型定义。" });
      }
      const rt = runtime as typeof runtime & {
        streamSimple?: (m: unknown, ctx: object, opts: object) => AsyncIterable<any>;
      };
      if (!rt.streamSimple) {
        throw new SideChatError({ statusCode: 503, errorCode: "side_chat_driver_unavailable", userMessage: "当前 Pi 运行时不支持流式无工具推理。" });
      }
      const maxTokens = Math.max(1, Math.min(SIDE_CHAT_MAX_OUTPUT_TOKENS, input.maxOutputTokens));
      let text = "";
      let reasoningText = "";
      let toolBlocked = false;
      let usage: SideChatUsage | undefined;
      const context = {
        systemPrompt: input.instructions,
        messages: input.messages.map((m) => ({ role: m.role, content: m.content, timestamp: Date.now() })),
        tools: [],
      };
      const piOptions = {
        maxTokens,
        signal: input.signal,
        maxRetries: 0,
        ...(input.reasoningEffort ? { reasoning: input.reasoningEffort } : {}),
      };
      for await (const ev of rt.streamSimple(selected, context, piOptions)) {
        if (ev?.type === "toolcall_start" || ev?.type === "toolcall_delta" || ev?.type === "tool_use") {
          toolBlocked = true;
          break;
        }
        if (ev?.type === "thinking_delta" && typeof ev.delta === "string" && ev.delta) {
          reasoningText += ev.delta;
          input.onReasoningDelta?.(ev.delta);
        }
        if (ev?.type === "text_delta" && typeof ev.delta === "string" && ev.delta) {
          text += ev.delta;
          input.onDelta(ev.delta);
        }
        if (ev?.type === "done" && ev.message?.usage) {
          usage = ev.message.usage;
          input.onUsage?.(ev.message.usage);
        }
        if (ev?.type === "error") {
          throw new SideChatError({ statusCode: 502, errorCode: "side_chat_upstream_error", userMessage: "Pi 模型响应异常。", retryable: true });
        }
      }
      return {
        text,
        ...(reasoningText ? { reasoningText } : {}),
        usage,
        executionMode: "stateless_snapshot",
        model: modelId,
        ...(toolBlocked ? { guardrail: READ_ONLY_GUARDRAIL } : {}),
      };
    },
  };

  const claudeAdapter: SideChatInferenceAdapter = {
    driver: "claude-code",
    supportsDraftFiles: false,
    checkAvailability: () => deps.claudeRuntimeInstaller
      ? { available: true }
      : { available: false, reasonCode: "side_chat_driver_unavailable", userMessage: "Claude Code 运行时未就绪。" },
    async run(input) {
      const provider = input.providerConfigId ? deps.getProvider(input.providerConfigId) : undefined;
      if (!provider || provider.type !== "claude-code" || !deps.claudeRuntimeInstaller) {
        throw new SideChatError({ statusCode: 503, errorCode: "side_chat_driver_unavailable", userMessage: "未找到有效的 Claude Code 配置。" });
      }
      const runtime = claudeRuntimeConfigFromProvider(provider);
      const query = await deps.claudeRuntimeInstaller.loadQuery();
      const ac = new AbortController();
      const onAbort = () => ac.abort(input.signal.reason);
      input.signal.addEventListener("abort", onAbort, { once: true });
      if (input.signal.aborted) onAbort();
      const env = {
        ...buildClaudeCodeProcessEnv(runtime),
        CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(Math.max(1, Math.min(SIDE_CHAT_MAX_OUTPUT_TOKENS, input.maxOutputTokens))),
      };
      // 显式使用空只读临时目录，避免继承 Gateway 仓库根目录。
      const emptyCwd = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-sc-claude-cwd-"));
      await fs.chmod(emptyCwd, 0o555).catch(() => undefined);
      let text = "";
      let reasoningText = "";
      let toolBlocked = false;
      let usage: { inputTokens?: number; outputTokens?: number; cachedInputTokens?: number } | undefined;
      try {
        const prompt = input.messages.map((m) => `${m.role === "user" ? "用户" : "助手"}：${m.content}`).join("\n\n");
        const claudeEffort = input.reasoningEffort
          && ["low", "medium", "high", "xhigh", "max"].includes(input.reasoningEffort)
          ? input.reasoningEffort
          : undefined;
        const q = query({
          prompt,
          options: {
            cwd: emptyCwd,
            model: input.model,
            ...(claudeEffort ? { effort: claudeEffort } : {}),
            systemPrompt: input.instructions,
            tools: [],
            mcpServers: {},
            strictMcpConfig: true,
            settings: { disableAllHooks: true },
            settingSources: [],
            plugins: [],
            permissionMode: "dontAsk",
            maxTurns: 1,
            persistSession: false,
            includePartialMessages: true,
            abortController: ac,
            env,
            pathToClaudeCodeExecutable: runtime.command === "claude" ? undefined : runtime.command,
          },
        });
        for await (const ev of q) {
          if (ev?.type === "stream_event" && ev.event?.type === "content_block_start" && ev.event?.content_block?.type === "tool_use") {
            toolBlocked = true;
            ac.abort(new Error("side_chat_tool_frame_blocked"));
            break;
          }
          if (ev?.type === "stream_event" && ev.event?.type === "content_block_delta" && ev.event?.delta?.type === "thinking_delta" && typeof ev.event.delta.thinking === "string" && ev.event.delta.thinking) {
            reasoningText += ev.event.delta.thinking;
            input.onReasoningDelta?.(ev.event.delta.thinking);
          }
          if (ev?.type === "stream_event" && ev.event?.type === "content_block_delta" && ev.event?.delta?.type === "text_delta" && ev.event.delta.text) {
            text += ev.event.delta.text;
            input.onDelta(ev.event.delta.text);
          }
          if (ev?.type === "result") {
            if (ev.usage) {
              usage = {
                ...(typeof ev.usage.input_tokens === "number" ? { inputTokens: ev.usage.input_tokens } : {}),
                ...(typeof ev.usage.output_tokens === "number" ? { outputTokens: ev.usage.output_tokens } : {}),
                ...(typeof ev.usage.cache_read_input_tokens === "number" ? { cachedInputTokens: ev.usage.cache_read_input_tokens } : {}),
              };
              input.onUsage?.(usage);
            }
            if (!text && typeof ev.result === "string") text = ev.result;
            if (ev.subtype !== "success" || ev.is_error) {
              throw new SideChatError({ statusCode: 502, errorCode: "side_chat_upstream_error", userMessage: "Claude Code 返回异常，请稍后重试。", retryable: true });
            }
            break;
          }
        }
      } finally {
        input.signal.removeEventListener("abort", onAbort);
        await fs.chmod(emptyCwd, 0o700).catch(() => undefined);
        await fs.rm(emptyCwd, { recursive: true, force: true }).catch(() => undefined);
      }
      return { text, ...(reasoningText ? { reasoningText } : {}), usage, executionMode: "stateless_snapshot", model: input.model, ...(toolBlocked ? { guardrail: READ_ONLY_GUARDRAIL } : {}) };
    },
  };

  const codexAdapter: SideChatInferenceAdapter = {
    driver: "codex",
    supportsDraftFiles: true,
    checkAvailability: () => deps.appServerClient
      ? { available: true }
      : { available: false, reasonCode: "side_chat_driver_unavailable", userMessage: "Codex app-server 运行时未就绪。" },
    async run(input) {
      if (!deps.appServerClient || !input.draftTurnDir) {
        throw new SideChatError({ statusCode: 503, errorCode: "side_chat_sandbox_unavailable", userMessage: "Codex 旁聊缺少独占托管目录或运行时。" });
      }
      const sandboxPolicy = buildCodexSideChatSandboxPolicy(input.draftTurnDir);
      const route = {
        ...(input.providerConfigId ? { providerConfigId: input.providerConfigId } : {}),
        ...(input.accountId ? { codexAccountId: input.accountId } : {}),
      };
      // v2 ThreadStartParams 不含 sandboxPolicy；仅在 turn/start 传入 sandboxPolicy + cwd。
      const { thread } = await deps.appServerClient.request<{ thread: { id: string } }>("thread/start", {
        ...route,
        cwd: input.draftTurnDir,
        ...(input.model ? { model: input.model } : {}),
        ephemeral: true,
        sandbox: "workspace-write",
        approvalPolicy: "never",
        developerInstructions: input.instructions,
        config: { mcp_servers: {}, web_search: "disabled" },
      }, { signal: input.signal, timeoutMs: SIDE_CHAT_CODEX_REQUEST_TIMEOUT_MS });
      const ref = { ...route, threadId: thread.id };
      let text = "";
      let reasoningText = "";
      let turnId: string | undefined;
      let finished = false;
      let usage: { inputTokens?: number; outputTokens?: number; cachedInputTokens?: number } | undefined;
      const deltaByItem = new Map<string, string>();
      let resolveDone!: () => void;
      let rejectDone!: (err: unknown) => void;
      const done = new Promise<void>((res, rej) => { resolveDone = res; rejectDone = rej; });
      const unsub = deps.appServerClient.onNotification(({ method, params }) => {
        if (params?.threadId !== thread.id) return;
        if ((method === "item/reasoning/summaryTextDelta" || method === "item/reasoning/textDelta") && typeof params.delta === "string" && params.delta) {
          reasoningText += params.delta;
          input.onReasoningDelta?.(params.delta);
        } else if (method === "item/agentMessage/delta" && typeof params.delta === "string" && params.delta) {
          const itemId = typeof params.itemId === "string" ? params.itemId : "__default__";
          deltaByItem.set(itemId, (deltaByItem.get(itemId) ?? "") + params.delta);
          text += params.delta;
          input.onDelta(params.delta);
        } else if (method === "item/completed") {
          // 兼容未下发增量 delta、仅在 item/completed 返回完整正文或后缀的模型/网关响应。
          const item = params.item as { id?: string; type?: string; text?: string } | undefined;
          if (item?.type === "agentMessage" && typeof item.text === "string" && item.text) {
            const itemId = typeof item.id === "string" ? item.id : "__default__";
            const already = deltaByItem.get(itemId) ?? "";
            const append = !already
              ? item.text
              : (item.text.startsWith(already) && item.text.length > already.length ? item.text.slice(already.length) : "");
            if (append) {
              deltaByItem.set(itemId, already + append);
              text += append;
              input.onDelta(append);
            }
          }
        } else if (method === "thread/tokenUsage/updated") {
          const last = (params.tokenUsage as { last?: Record<string, number> } | undefined)?.last;
          if (last) {
            usage = {
              ...(typeof last.inputTokens === "number" ? { inputTokens: last.inputTokens } : {}),
              ...(typeof last.outputTokens === "number" ? { outputTokens: last.outputTokens } : {}),
              ...(typeof last.cachedInputTokens === "number" ? { cachedInputTokens: last.cachedInputTokens } : {}),
            };
            input.onUsage?.(usage);
          }
        } else if (method === "turn/completed") {
          finished = true;
          const turnObj = params.turn as { status?: string; error?: { message?: string } } | undefined;
          if (turnObj?.status === "completed") {
            resolveDone();
          } else {
            const detail = typeof turnObj?.error?.message === "string" ? turnObj.error.message.trim().slice(0, 120) : "";
            rejectDone(new SideChatError({
              statusCode: 502,
              errorCode: "side_chat_upstream_error",
              userMessage: detail ? `Codex 执行失败：${detail}` : "Codex 执行失败，请重试。",
              retryable: true,
            }));
          }
        }
      });
      const onAbort = () => rejectDone(input.signal.reason ?? new Error("aborted"));
      input.signal.addEventListener("abort", onAbort, { once: true });
      if (input.signal.aborted) onAbort();
      try {
        const prompt = input.messages.map((m) => `${m.role === "user" ? "用户" : "助手"}：${m.content}`).join("\n\n");
        const startReq = deps.appServerClient.request<{ turn: { id: string } }>("turn/start", {
          ...ref,
          cwd: input.draftTurnDir,
          ...(input.model ? { model: input.model } : {}),
          effort: input.reasoningEffort || "low",
          sandboxPolicy,
          approvalPolicy: "never",
          input: [{ type: "text", text: prompt, text_elements: [] }],
        }, { signal: input.signal, timeoutMs: SIDE_CHAT_CODEX_REQUEST_TIMEOUT_MS }).then(({ turn }) => { turnId = turn.id; });
        await Promise.all([startReq, done]);
      } finally {
        unsub();
        input.signal.removeEventListener("abort", onAbort);
        if (!finished && turnId) await deps.appServerClient.request("turn/interrupt", { ...ref, turnId }, { timeoutMs: 1500 }).catch(() => undefined);
        await deps.appServerClient.request("thread/unsubscribe", ref, { timeoutMs: 1500 }).catch(() => undefined);
      }
      return { text, ...(reasoningText ? { reasoningText } : {}), usage, executionMode: "stateless_snapshot", model: input.model };
    },
  };

  const resolveAgyExec = () => deps.resolveAntigravityExecutable?.() ?? deps.antigravityExecutable;

  const agyAdapter: SideChatInferenceAdapter = {
    driver: "antigravity",
    supportsDraftFiles: true,
    checkAvailability: () => {
      if (detectHostSandboxCapability().kind !== "bwrap") {
        return { available: false, reasonCode: "side_chat_sandbox_unavailable", userMessage: "当前宿主缺少 bwrap 隔离环境，已安全关闭 Antigravity 旁聊。" };
      }
      if (!resolveAgyExec()) {
        return { available: false, reasonCode: "side_chat_driver_unavailable", userMessage: "未检测到可用的 Antigravity CLI（agy）可执行文件。" };
      }
      return { available: true };
    },
    async run(input) {
      if (!input.draftTurnDir || detectHostSandboxCapability().kind !== "bwrap") {
        throw new SideChatError({ statusCode: 503, errorCode: "side_chat_sandbox_unavailable", userMessage: "Antigravity 旁聊需要 bwrap 宿主隔离环境。" });
      }
      const rawExec = resolveAgyExec();
      if (!rawExec) {
        throw new SideChatError({ statusCode: 503, errorCode: "side_chat_driver_unavailable", userMessage: "未检测到可用的 Antigravity CLI（agy）可执行文件。" });
      }
      let agyBin = rawExec;
      try {
        agyBin = fsSync.realpathSync(rawExec);
      } catch {
        // 保留原始路径交由 spawn 报错
      }
      const slotEnv = input.accountId ? deps.resolveAntigravityEnv?.(input.accountId) : undefined;
      const childEnv = buildSanitizedAgyEnv(slotEnv);
      return runAgyAcpProcess({
        command: "bwrap",
        args: [
          ...buildBwrapArgsForTurnDir(input.draftTurnDir, {
            executablePath: agyBin,
            homeDir: slotEnv?.HOME,
            runtimeDir: slotEnv?.XDG_RUNTIME_DIR,
          }),
          "--", agyBin, "acp", "--stdio", "--sandbox", "--disable-telemetry", "--include-default-customizations=false",
        ],
        cwd: input.draftTurnDir,
        env: childEnv,
        prompt: flattenMessagesPrompt(input.instructions, input.messages),
        signal: input.signal,
        model: input.model,
        reasoningEffort: input.reasoningEffort,
        onDelta: input.onDelta,
        onReasoningDelta: input.onReasoningDelta,
        onUsage: input.onUsage,
      });
    },
  };

  return {
    "openai-compatible": openaiAdapter,
    "pi-agent": piAdapter,
    "claude-code": claudeAdapter,
    codex: codexAdapter,
    antigravity: agyAdapter,
  };
}
