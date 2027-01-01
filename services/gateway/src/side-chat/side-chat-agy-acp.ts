import { spawn } from "node:child_process";
import readline from "node:readline";
import { READ_ONLY_GUARDRAIL } from "./side-chat-adapters.js";
import type { SideChatAdapterInput, SideChatAdapterResult } from "./side-chat-types.js";

const LOW_THOUGHT_LEVEL_PRIORITY = ["off", "minimal", "low"] as const;

interface AcpConfigOptionLike {
  id?: string;
  category?: string;
  currentValue?: string;
  options?: Array<{ value?: string; options?: Array<{ value?: string }> }>;
}

function findAcpConfigOption(options: AcpConfigOptionLike[] | undefined, key: string): AcpConfigOptionLike | undefined {
  if (!Array.isArray(options)) return undefined;
  return options.find((opt) => opt?.category === key || opt?.id === key);
}

function listAcpConfigValues(opt: AcpConfigOptionLike | undefined): string[] {
  if (!opt || !Array.isArray(opt.options)) return [];
  const values: string[] = [];
  for (const item of opt.options) {
    if (typeof item?.value === "string" && item.value) values.push(item.value);
    if (Array.isArray(item?.options)) {
      for (const nested of item.options) {
        if (typeof nested?.value === "string" && nested.value) values.push(nested.value);
      }
    }
  }
  return values;
}

/** AGY 旁聊 ACP 单次请求超时（295s，略低于外层 300s 硬超时）。 */
export const SIDE_CHAT_AGY_REQUEST_TIMEOUT_MS = 295_000;

export interface AgyAcpRunOptions {
  command: string;
  args: string[];
  cwd: string;
  env?: NodeJS.ProcessEnv;
  prompt: string;
  signal: AbortSignal;
  model?: string;
  reasoningEffort?: string;
  onDelta: (delta: string) => void;
  onReasoningDelta?: (delta: string) => void;
  onUsage?: SideChatAdapterInput["onUsage"];
  requestTimeoutMs?: number;
  killGraceMs?: number;
}

/**
 * 在受控子进程内执行单轮 Antigravity ACP 对话：
 * - stderr 使用 ignore 避免写满 64KB 管道死锁；
 * - 监听 stdin error（防 EPIPE 击穿 GW）及 proc error/exit（防秒退空挂 45s）；
 * - finally 闭环 rl.close() + SIGTERM + unref SIGKILL 兜底。
 */
export async function runAgyAcpProcess(opts: AgyAcpRunOptions): Promise<SideChatAdapterResult> {
  const timeoutMs = opts.requestTimeoutMs ?? SIDE_CHAT_AGY_REQUEST_TIMEOUT_MS;
  const killGraceMs = opts.killGraceMs ?? 1_500;
  const proc = spawn(opts.command, opts.args, {
    stdio: ["pipe", "pipe", "ignore"],
    ...(opts.env ? { env: opts.env } : {}),
  });
  proc.stdin.on("error", () => {});

  let seq = 0;
  let exited = false;
  let killTimer: NodeJS.Timeout | undefined;
  let text = "";
  let reasoningText = "";
  let guardTriggered = false;
  const pending = new Map<number, {
    resolve: (v: any) => void;
    reject: (e: unknown) => void;
    timer: NodeJS.Timeout;
  }>();

  const clearKillTimer = () => {
    if (killTimer) {
      clearTimeout(killTimer);
      killTimer = undefined;
    }
  };

  const rejectAllPending = (err: unknown) => {
    for (const p of pending.values()) {
      clearTimeout(p.timer);
      p.reject(err);
    }
    pending.clear();
  };

  const resolveAllPendingAsGuardrail = () => {
    for (const p of pending.values()) {
      clearTimeout(p.timer);
      p.resolve({});
    }
    pending.clear();
  };

  const terminateProc = () => {
    if (exited || proc.exitCode !== null) return;
    try {
      proc.kill("SIGTERM");
    } catch {
      // ignore already exited
    }
    if (!killTimer && proc.exitCode === null) {
      killTimer = setTimeout(() => {
        if (!exited && proc.exitCode === null) {
          try {
            proc.kill("SIGKILL");
          } catch {
            // ignore already exited
          }
        }
      }, killGraceMs);
      killTimer.unref?.();
    }
  };

  const writeMsg = (payload: Record<string, unknown>): boolean => {
    if (exited || proc.exitCode !== null || proc.stdin.destroyed || !proc.stdin.writable) {
      return false;
    }
    try {
      proc.stdin.write(JSON.stringify(payload) + "\n");
      return true;
    } catch {
      return false;
    }
  };

  proc.once("error", (err) => {
    exited = true;
    clearKillTimer();
    rejectAllPending(err);
  });
  proc.once("exit", (code, signal) => {
    exited = true;
    clearKillTimer();
    if (guardTriggered) resolveAllPendingAsGuardrail();
    else rejectAllPending(new Error(`acp_exited:${code ?? signal ?? "unknown"}`));
  });

  const rl = readline.createInterface({ input: proc.stdout });
  rl.on("line", (line) => {
    let m: any;
    try {
      m = JSON.parse(line);
    } catch {
      return;
    }
    if (m.id !== undefined && m.method) {
      if (m.method === "session/request_permission") {
        guardTriggered = true;
        writeMsg({ jsonrpc: "2.0", id: m.id, result: { outcome: { outcome: "cancelled" } } });
        // 触发只读守卫主动中止时平稳收口并返回 guardrail，不抛出 acp_exited:SIGTERM。
        resolveAllPendingAsGuardrail();
        terminateProc();
      } else {
        writeMsg({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "disabled" } });
      }
      return;
    }
    if (m.id !== undefined && pending.has(m.id)) {
      const p = pending.get(m.id)!;
      pending.delete(m.id);
      clearTimeout(p.timer);
      if (m.error) p.reject(new Error(JSON.stringify(m.error)));
      else p.resolve(m.result);
    } else if (m.method === "session/update" && m.params?.update?.sessionUpdate === "agent_thought_chunk") {
      const chunk = m.params.update.content?.text;
      if (typeof chunk === "string" && chunk) {
        reasoningText += chunk;
        opts.onReasoningDelta?.(chunk);
      }
    } else if (m.method === "session/update" && m.params?.update?.sessionUpdate === "agent_message_chunk") {
      const chunk = m.params.update.content?.text;
      if (typeof chunk === "string" && chunk) {
        text += chunk;
        opts.onDelta(chunk);
      }
    }
  });

  const req = (method: string, params: Record<string, unknown>) =>
    new Promise<any>((resolve, reject) => {
      if (exited || proc.exitCode !== null || proc.stdin.destroyed || !proc.stdin.writable) {
        reject(new Error("acp_stdin_closed"));
        return;
      }
      const id = ++seq;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error("acp_timeout"));
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer });
      if (!writeMsg({ jsonrpc: "2.0", id, method, params })) {
        pending.delete(id);
        clearTimeout(timer);
        reject(new Error("acp_stdin_closed"));
      }
    });

  const onAbort = () => {
    rejectAllPending(opts.signal.reason ?? new Error("aborted"));
    terminateProc();
  };
  opts.signal.addEventListener("abort", onAbort, { once: true });
  try {
    if (opts.signal.aborted) {
      onAbort();
      throw opts.signal.reason ?? new Error("aborted");
    }
    await req("initialize", { protocolVersion: 1, clientCapabilities: {} });
    const sess = await req("session/new", { cwd: opts.cwd, mcpServers: [] });
    let configOptions: AcpConfigOptionLike[] | undefined = Array.isArray(sess?.configOptions)
      ? sess.configOptions
      : undefined;
    // a) 按需切换 AGY 模型并同步最新 configOptions（失败不阻断对话）。
    const requestedModel = opts.model?.trim();
    if (requestedModel && !guardTriggered) {
      const modelOpt = findAcpConfigOption(configOptions, "model");
      const currentModel = typeof modelOpt?.currentValue === "string" ? modelOpt.currentValue.trim() : undefined;
      if (currentModel !== requestedModel) {
        const modelConfigId = typeof modelOpt?.id === "string" && modelOpt.id ? modelOpt.id : "model";
        const updated = await req("session/set_config_option", {
          sessionId: sess.sessionId,
          configId: modelConfigId,
          value: requestedModel,
        }).catch(() => undefined);
        if (Array.isArray(updated?.configOptions)) configOptions = updated.configOptions;
      }
    }
    // b) 优先按显式 reasoningEffort（若在支持列表内）设置 thought_level；未传或不支持时按 off > minimal > low 降档（报错安全忽略）。
    if (!guardTriggered) {
      const thoughtOpt = findAcpConfigOption(configOptions, "thought_level");
      if (thoughtOpt) {
        const supported = listAcpConfigValues(thoughtOpt);
        const requestedThought = opts.reasoningEffort?.trim();
        const preferred = requestedThought && supported.includes(requestedThought)
          ? requestedThought
          : LOW_THOUGHT_LEVEL_PRIORITY.find((lvl) => supported.includes(lvl));
        const currentThought = typeof thoughtOpt.currentValue === "string" ? thoughtOpt.currentValue.trim() : undefined;
        if (preferred && currentThought !== preferred) {
          const thoughtConfigId = typeof thoughtOpt.id === "string" && thoughtOpt.id ? thoughtOpt.id : "thought_level";
          const updated = await req("session/set_config_option", {
            sessionId: sess.sessionId,
            configId: thoughtConfigId,
            value: preferred,
          }).catch(() => undefined);
          if (Array.isArray(updated?.configOptions)) configOptions = updated.configOptions;
        }
      }
    }
    const res = await req("session/prompt", {
      sessionId: sess.sessionId,
      prompt: [{ type: "text", text: opts.prompt }],
    });
    if (!guardTriggered) {
      await req("session/close", { sessionId: sess.sessionId }).catch(() => undefined);
    }
    const u = res?.usage;
    const usage = u ? {
      ...(typeof u.inputTokens === "number" ? { inputTokens: u.inputTokens } : {}),
      ...(typeof u.outputTokens === "number" ? { outputTokens: u.outputTokens } : {}),
      ...(typeof u.cachedReadTokens === "number" ? { cachedInputTokens: u.cachedReadTokens } : {}),
    } : undefined;
    if (usage) opts.onUsage?.(usage);
    return {
      text,
      ...(reasoningText ? { reasoningText } : {}),
      usage,
      executionMode: "stateless_snapshot",
      model: opts.model,
      ...(guardTriggered ? { guardrail: READ_ONLY_GUARDRAIL } : {}),
    };
  } finally {
    opts.signal.removeEventListener("abort", onAbort);
    rl.close();
    rejectAllPending(new Error("acp_closed"));
    terminateProc();
  }
}
