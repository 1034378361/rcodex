import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { CodexAppServerClient } from "./codex-app-server-client.js";
import { CodexSessionManager } from "./codex-session-manager.js";
import type { GatewayConfig } from "./config.js";
import {
  applyOfficePlanModePrompt,
  beginOfficePlanTurn,
  endOfficePlanTurn,
  isOfficePlanTurnActive,
  OFFICE_PLAN_MODE_BLOCK_FEEDBACK,
  OFFICE_PLAN_MODE_PROMPT_INSTRUCTION,
} from "./office/office-plan-mode.js";
import type { ServerMessage } from "./protocol.js";
import { parseStartSessionBody } from "./session-create-request.js";
import { ClaudeRuntimeBridge } from "./session/runtimes/claude-runtime-bridge.js";
import { DeepSeekRuntimeBridge } from "./session/runtimes/deepseek-runtime-bridge.js";
import { PiRuntimeBridge } from "./session/runtimes/pi-runtime-bridge.js";
import type { SessionManagerContext } from "./session/session-manager-context.js";
import { ApprovalStore } from "./approval-store.js";
import { InputRequestStore } from "./input-request-store.js";
import { SessionHistoryStore } from "./session-history.js";
import { SessionStore } from "./session-store.js";

function createTestConfig(dataDir: string, workspacePath: string): GatewayConfig {
  return {
    dataDir,
    assistantSessionDataDir: path.join(dataDir, "assistant-sessions"),
    allowedFilesystemRoots: [workspacePath, dataDir],
    codexCommand: "codex",
    codexCommandDisplay: "codex",
    codexAppServerArgs: [],
    codexAppServerRequestTimeoutMs: 5_000,
    claudeCommand: "claude",
    claudeDefaultModel: "",
    claudeHomePath: path.join(dataDir, "claude-home"),
    antigravityHomePath: path.join(dataDir, "agy-home"),
    codexHomePath: path.join(dataDir, "codex-home"),
    codexConfigPath: path.join(dataDir, "codex-home", "config.toml"),
    defaultSessionPermissionMode: "auto",
    port: 0,
    host: "127.0.0.1",
  } as unknown as GatewayConfig;
}

test("parseStartSessionBody 仅在 officePlanMode === true 时透传瞬态规划标记", () => {
  const base = {
    sessionType: "development",
    workspacePath: "/tmp/office-ws",
    prompt: "帮我整理季度汇报方案",
  };
  const enabled = parseStartSessionBody({ ...base, officePlanMode: true });
  assert.equal(enabled.officePlanMode, true);

  const disabled = parseStartSessionBody({ ...base, officePlanMode: false });
  assert.equal(disabled.officePlanMode, undefined);

  const omitted = parseStartSessionBody(base);
  assert.equal(omitted.officePlanMode, undefined);

  const assistantPlan = parseStartSessionBody({
    sessionType: "assistant",
    prompt: "先给我列一份会议纪要大纲",
    officePlanMode: true,
  });
  assert.equal(assistantPlan.officePlanMode, true);
  assert.equal(assistantPlan.runtimeConfig?.permissionMode, undefined);
});

test("officePlanMode 辅助函数支持 Prompt 注入与幂等状态生命周期", () => {
  const rawPrompt = "请撰写产品发布会方案";
  assert.equal(applyOfficePlanModePrompt(rawPrompt), rawPrompt);
  assert.equal(applyOfficePlanModePrompt(rawPrompt, false), rawPrompt);
  const injected = applyOfficePlanModePrompt(rawPrompt, true);
  assert.ok(injected.startsWith(OFFICE_PLAN_MODE_PROMPT_INSTRUCTION));
  assert.ok(injected.endsWith(rawPrompt));

  const sid = "plan-helper-test-session";
  endOfficePlanTurn(sid);
  assert.equal(isOfficePlanTurnActive(sid), false);
  beginOfficePlanTurn(sid);
  assert.equal(isOfficePlanTurnActive(sid), true);
  endOfficePlanTurn(sid);
  endOfficePlanTurn(sid);
  assert.equal(isOfficePlanTurnActive(sid), false);
});

test("Codex 会话开启 officePlanMode 时双保险硬拦截、不污染用户气泡且下一轮无损恢复权限", async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-office-plan-"));
  const dataDir = path.join(tempRoot, "data");
  const workspacePath = path.join(tempRoot, "ws");
  await fs.mkdir(dataDir, { recursive: true });
  await fs.mkdir(workspacePath, { recursive: true });

  const startedThreads: Array<Record<string, unknown>> = [];
  const startedTurns: Array<Record<string, unknown>> = [];
  const rpcResponses: Array<{ id: string | number; result: unknown }> = [];
  let notifyHandler: ((message: { method: string; params?: Record<string, unknown> }) => void) | undefined;
  let serverRequestHandler: ((message: { id: string | number; method: string; params?: Record<string, unknown> }) => void) | undefined;
  let turnSeq = 0;

  const mockClient = {
    onNotification(fn: (message: { method: string; params?: Record<string, unknown> }) => void) {
      notifyHandler = fn;
    },
    onServerRequest(fn: (message: { id: string | number; method: string; params?: Record<string, unknown> }) => void) {
      serverRequestHandler = fn;
    },
    async startThread(options: Record<string, unknown>) {
      startedThreads.push(options);
      return {
        thread: { id: "thread-plan-1", status: { type: "idle" } },
        model: "gpt-5",
        modelProvider: "openai",
      };
    },
    async resumeThread(threadId: string, options: Record<string, unknown>) {
      startedThreads.push({ threadId, ...options });
      return {
        thread: { id: threadId, status: { type: "idle" } },
        model: "gpt-5",
        modelProvider: "openai",
      };
    },
    async startTurn(input: Record<string, unknown>) {
      startedTurns.push(input);
      turnSeq += 1;
      return `turn-${turnSeq}`;
    },
    async respond(id: string | number, result: unknown) {
      rpcResponses.push({ id, result });
    },
    async request() {
      return {};
    },
  } as unknown as CodexAppServerClient;

  const approvalStore = new ApprovalStore();
  const manager = new CodexSessionManager(
    createTestConfig(dataDir, workspacePath),
    new SessionStore([]),
    approvalStore,
    new InputRequestStore(),
    new SessionHistoryStore(),
    mockClient,
  );
  const events: ServerMessage[] = [];
  manager.onSessionEvent((evt) => events.push(evt));

  try {
    // 1. 首轮开启 officePlanMode=true，同时原会话期望权限为 full
    const userPrompt = "帮我规划下周经营周报结构";
    const session = await manager.startSession({
      sessionType: "development",
      workspacePath,
      prompt: userPrompt,
      provider: "codex",
      runtimeConfig: { permissionMode: "full" },
      officePlanMode: true,
    });

    assert.equal(isOfficePlanTurnActive(session.id), true);
    // 长期会话权限不得被永久覆写为 ask
    assert.equal(session.permissionMode, "full");
    // 首轮底层线程权限已临时降级为 ask（approvalPolicy !== "never"）
    assert.notEqual(startedThreads[0]?.approvalPolicy, "never");
    // 模型收到的 Prompt 已注入只读规划约束
    assert.ok(String(startedTurns[0]?.prompt ?? "").includes(OFFICE_PLAN_MODE_PROMPT_INSTRUCTION));
    assert.ok(String(startedTurns[0]?.prompt ?? "").includes(userPrompt));
    // 用户消息气泡事件保持干净原文，并附带 officePlanMode: true 元数据
    const firstUserInput = events.find((e) => e.type === "session-user-input");
    assert.ok(firstUserInput && firstUserInput.type === "session-user-input");
    assert.equal(firstUserInput.payload.prompt, userPrompt);
    assert.equal(firstUserInput.payload.officePlanMode, true);

    // 2. 模型尝试触发写文件审批、命令执行审批与 MCP 工具调用审批 —— 必须全部硬拦截
    serverRequestHandler?.({
      id: "req-write-1",
      method: "item/fileChange/requestApproval",
      params: { threadId: "thread-plan-1", turnId: "turn-1", itemId: "item-1", reason: "修改报告文件" },
    });
    serverRequestHandler?.({
      id: "req-cmd-1",
      method: "item/commandExecution/requestApproval",
      params: { threadId: "thread-plan-1", turnId: "turn-1", itemId: "item-2", command: "rm -rf report.md" },
    });
    serverRequestHandler?.({
      id: "req-mcp-1",
      method: "mcpServer/elicitation/request",
      params: {
        threadId: "thread-plan-1",
        turnId: "turn-1",
        mode: "form",
        serverName: "external-mail",
        _meta: { codex_approval_kind: "mcp_tool_call", tool_name: "send_email" },
        requestedSchema: { type: "object", properties: {} },
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 20));

    assert.equal(rpcResponses.length, 3);
    assert.deepEqual(rpcResponses[0], { id: "req-write-1", result: { decision: "decline" } });
    assert.deepEqual(rpcResponses[1], { id: "req-cmd-1", result: { decision: "decline" } });
    assert.deepEqual(rpcResponses[2], {
      id: "req-mcp-1",
      result: { action: "decline", content: null, _meta: null },
    });
    // 0 待审批 L3 卡片，0 approval-requested 事件，会话未陷入 waiting-approval
    assert.equal(approvalStore.listApprovalsBySession(session.id).length, 0);
    assert.equal(events.filter((e) => e.type === "approval-requested").length, 0);
    assert.notEqual(manager.getSessionById(session.id)?.status, "waiting-approval");

    const blockedOutputs = events.filter(
      (e) => e.type === "session-output" && e.payload.eventType === "office/plan-mode-blocked",
    );
    assert.equal(blockedOutputs.length, 3);
    for (const evt of blockedOutputs) {
      if (evt.type !== "session-output") continue;
      assert.equal(evt.payload.chunk, OFFICE_PLAN_MODE_BLOCK_FEEDBACK);
      assert.ok(!JSON.stringify(evt.payload).includes(tempRoot));
      assert.ok(!JSON.stringify(evt.payload).includes("stack"));
    }

    // 3. 首轮完成，自动清理瞬态规划标记
    notifyHandler?.({
      method: "thread/status/changed",
      params: { threadId: "thread-plan-1", turnId: "turn-1", status: { type: "idle" } },
    });
    assert.equal(isOfficePlanTurnActive(session.id), false);

    // 4. 下一轮未开启 officePlanMode（false），权限无损恢复为 full，审批不再被拦截
    const confirmPrompt = "请按以上方案正式开始执行，并交付对应成品。";
    const continued = await manager.continueSession({
      sessionId: session.id,
      prompt: confirmPrompt,
      officePlanMode: false,
    });
    assert.ok(continued);
    assert.equal(isOfficePlanTurnActive(session.id), false);
    assert.equal(continued.permissionMode, "full");
    assert.ok(!String(startedTurns[1]?.prompt ?? "").includes(OFFICE_PLAN_MODE_PROMPT_INSTRUCTION));
    assert.equal(startedThreads[1]?.approvalPolicy, "never");

    const userInputs = events.filter((e) => e.type === "session-user-input");
    assert.equal(userInputs.length, 2);
    assert.equal(userInputs[1]?.type === "session-user-input" ? userInputs[1].payload.officePlanMode : undefined, undefined);

    // 常规执行轮次的审批应正常进入待审批状态（研发模式/正常执行 100% 零回归）
    serverRequestHandler?.({
      id: "req-normal-1",
      method: "item/fileChange/requestApproval",
      params: { threadId: "thread-plan-1", turnId: "turn-2", itemId: "item-3", reason: "正式生成周报" },
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(approvalStore.listApprovalsBySession(session.id).length, 1);
    assert.equal(events.filter((e) => e.type === "approval-requested").length, 1);

    // 5. 再次开启 officePlanMode=true 续聊，护栏重新生效
    notifyHandler?.({
      method: "thread/status/changed",
      params: { threadId: "thread-plan-1", turnId: "turn-2", status: { type: "idle" } },
    });
    const rePlan = await manager.continueSession({
      sessionId: session.id,
      prompt: "帮我调整一下下个版本的推广方案",
      officePlanMode: true,
    });
    assert.ok(rePlan);
    assert.equal(isOfficePlanTurnActive(session.id), true);
    assert.equal(rePlan.permissionMode, "full");
    assert.notEqual(startedThreads[2]?.approvalPolicy, "never");
    assert.ok(String(startedTurns[2]?.prompt ?? "").includes(OFFICE_PLAN_MODE_PROMPT_INSTRUCTION));

    endOfficePlanTurn(session.id);
  } finally {
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test("Claude / DeepSeek / PI 运行时审批回调在 officePlanMode 下均直接硬拦截且零审批卡", async () => {
  const approvalStore = new ApprovalStore();
  const rejected: string[] = [];
  const emittedOutputs: Array<{ sessionId: string; eventType?: string; chunk?: string }> = [];

  const sessionBase = {
    id: "multi-rt-plan-session",
    sessionType: "development" as const,
    workspacePath: "/tmp/ws",
    status: "running" as const,
    providerSessionId: "prov-1",
    activeTurnId: "turn-1",
    title: "t",
    command: "",
    args: [],
    prompt: "p",
    createdAt: new Date().toISOString(),
    lastUpdatedAt: new Date().toISOString(),
  };

  const makeCtx = (provider: "claude-code" | "deepseek-harness" | "pi-agent") => {
    const session = { ...sessionBase, provider };
    return {
      approvalStore,
      getSessionById: (id: string) => (id === session.id ? session : undefined),
      sessionStore: {
        getSessionById: (id: string) => (id === session.id ? session : undefined),
        updateSession: () => session,
      },
      events: {
        emitSessionOutput: (p: { sessionId: string; eventType?: string; chunk?: string }) => {
          emittedOutputs.push(p);
        },
        emitSessionStatus: () => undefined,
        emitApprovalRequested: () => {
          throw new Error("officePlanMode 不得触发 approval-requested");
        },
        emitApprovalResolved: () => undefined,
      },
      claudeCodeClient: {
        resolvePermission: (id: string | number, decision: string) => {
          rejected.push(`claude:${id}:${decision}`);
          return true;
        },
      },
      deepseekHarnessClient: {
        resolvePermission: (id: string | number, decision: string) => {
          rejected.push(`deepseek:${id}:${decision}`);
          return true;
        },
      },
      piAgentClient: {
        resolvePermission: (id: string | number, decision: string) => {
          rejected.push(`pi:${id}:${decision}`);
          return true;
        },
      },
    } as unknown as SessionManagerContext;
  };

  beginOfficePlanTurn(sessionBase.id);
  try {
    const claudeBridge = new ClaudeRuntimeBridge(makeCtx("claude-code"));
    claudeBridge.handleRuntimeEvent({
      type: "approval-requested",
      sessionId: sessionBase.id,
      providerSessionId: "prov-1",
      turnId: "turn-1",
      backendRequestId: "c-1",
      toolName: "Write",
      summary: "写入文件",
      reason: "test",
      rawEvent: {},
    } as never);

    const deepseekBridge = new DeepSeekRuntimeBridge(makeCtx("deepseek-harness"));
    deepseekBridge.handleRuntimeEvent({
      type: "approval-requested",
      sessionId: sessionBase.id,
      providerSessionId: "prov-1",
      backendRequestId: "d-1",
      toolName: "bash",
      command: "echo hi > out.txt",
    } as never);

    const piBridge = new PiRuntimeBridge(makeCtx("pi-agent"));
    piBridge.handleRuntimeEvent({
      type: "approval-requested",
      sessionId: sessionBase.id,
      providerSessionId: "prov-1",
      backendRequestId: "p-1",
      toolName: "edit_file",
    } as never);

    assert.deepEqual(rejected, [
      "claude:c-1:rejected",
      "deepseek:d-1:rejected",
      "pi:p-1:rejected",
    ]);
    assert.equal(approvalStore.listApprovalsBySession(sessionBase.id).length, 0);
    assert.equal(emittedOutputs.length, 3);
    assert.ok(emittedOutputs.every((o) => o.eventType === "office/plan-mode-blocked" && o.chunk === OFFICE_PLAN_MODE_BLOCK_FEEDBACK));
  } finally {
    endOfficePlanTurn(sessionBase.id);
  }
});
