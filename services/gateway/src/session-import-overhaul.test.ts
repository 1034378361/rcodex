import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { AntigravitySessionImportService } from "./antigravity-session-import.js";
import { ApprovalStore } from "./approval-store.js";
import { ClaudeSessionImportService } from "./claude-session-import.js";
import type { CodexAppServerClient } from "./codex-app-server-client.js";
import { CodexSessionImportService } from "./codex-session-import.js";
import { CodexSessionManager } from "./codex-session-manager.js";
import { loadGatewayConfig, type GatewayConfig } from "./config.js";
import {
  FilesystemRootsStore,
  publishAllowedFilesystemRootToServices,
} from "./filesystem-roots-store.js";
import { InputRequestStore } from "./input-request-store.js";
import { GatewayPersistence } from "./persistence.js";
import type { StoredProviderConfig } from "./provider-config.js";
import { SessionHistoryStore } from "./session-history.js";
import { SessionImportJobService } from "./session-import-job.js";
import { SessionProviderResolver } from "./session-provider-resolver.js";
import { SessionStore } from "./session-store.js";
import { UnifiedProviderConfigService } from "./unified-provider-config-service.js";

function createTestConfig(
  dataDir: string,
  allowedFilesystemRoots: string[],
  overrides: Partial<GatewayConfig> = {},
): GatewayConfig {
  const base = loadGatewayConfig({
    GATEWAY_DATA_DIR: dataDir,
    GATEWAY_ALLOWED_ROOTS: allowedFilesystemRoots.join(","),
  });
  return {
    ...base,
    dataDir,
    allowedFilesystemRoots,
    codexHomePath: path.join(dataDir, "empty-codex"),
    claudeHomePath: path.join(dataDir, "claude-home"),
    antigravityHomePath: path.join(dataDir, "agy-default"),
    ...overrides,
  };
}

async function writeClaudeArchive(
  claudeHome: string,
  projectSlug: string,
  sessionId: string,
  lines: Array<Record<string, unknown>>,
): Promise<string> {
  const dir = path.join(claudeHome, "projects", projectSlug);
  await fs.mkdir(dir, { recursive: true });
  const filePath = path.join(dir, `${sessionId}.jsonl`);
  await fs.writeFile(filePath, `${lines.map((l) => JSON.stringify(l)).join("\n")}\n`, "utf-8");
  return filePath;
}

async function writeAntigravityTranscript(
  homePath: string,
  conversationId: string,
  workspacePath: string,
  userPrompt: string,
  timestamp: string,
): Promise<void> {
  const logsDir = path.join(homePath, "brain", conversationId, ".system_generated", "logs");
  await fs.mkdir(logsDir, { recursive: true });
  const lines = [
    {
      step_index: 1,
      type: "USER_INPUT",
      created_at: timestamp,
      content: userPrompt,
    },
    {
      step_index: 2,
      type: "PLANNER_RESPONSE",
      created_at: timestamp,
      model: "gemini-2.5-pro",
      content: "已处理完成",
    },
  ];
  await fs.writeFile(
    path.join(logsDir, "transcript.jsonl"),
    `${lines.map((l) => JSON.stringify(l)).join("\n")}\n`,
    "utf-8",
  );
  if (workspacePath) {
    await fs.appendFile(
      path.join(homePath, "history.jsonl"),
      `${JSON.stringify({ conversationId, workspace: workspacePath })}\n`,
      "utf-8",
    );
  }
}

test("ClaudeSessionImportService 流式头尾扫描提取大文件标题/尾部 updatedAt 并命中 mtime/size 缓存", async (t) => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-claude-stream-"));
  t.after(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  const claudeHome = path.join(tempDir, "claude-home");
  const workspaceDir = path.join(tempDir, "repo-a");
  await fs.mkdir(workspaceDir, { recursive: true });

  // 构造 >256KB 的大历史文件，中间塞大量 filler 行，尾部放最新时间戳与 ai-title
  const lines: Array<Record<string, unknown>> = [
    {
      type: "user",
      timestamp: "2026-12-20T08:00:00.000Z",
      cwd: workspaceDir,
      message: { role: "user", content: "请帮我重构登录态刷新逻辑" },
    },
    {
      type: "assistant",
      timestamp: "2026-12-20T08:01:00.000Z",
      message: { role: "assistant", content: [{ type: "text", text: "好的，开始分析。" }] },
    },
  ];
  const filler = "x".repeat(4096);
  for (let i = 0; i < 70; i += 1) {
    lines.push({
      type: "assistant",
      timestamp: "2026-12-20T08:02:00.000Z",
      message: { role: "assistant", content: [{ type: "text", text: filler }] },
    });
  }
  lines.push({
    type: "ai-title",
    timestamp: "2026-12-24T19:30:00.000Z",
    aiTitle: "登录态刷新重构",
  });

  await writeClaudeArchive(claudeHome, "proj-a", "claude-big-1", lines);
  const service = new ClaudeSessionImportService(claudeHome);

  const first = await service.listImportableThreads(new Set());
  assert.equal(first.length, 1);
  assert.equal(first[0]?.id, "claude-big-1");
  assert.equal(first[0]?.title, "登录态刷新重构");
  assert.equal(first[0]?.preview, "请帮我重构登录态刷新逻辑");
  assert.equal(first[0]?.workspacePath, workspaceDir);
  assert.equal(first[0]?.createdAt, "2026-12-20T08:00:00.000Z");
  assert.equal(first[0]?.updatedAt, "2026-12-24T19:30:00.000Z");

  // 第二次扫描命中缓存，结果一致；传入 existingSessionIds 准确过滤
  const second = await service.listImportableThreads(new Set());
  assert.deepEqual(second, first);
  const filtered = await service.listImportableThreads(new Set(["claude-big-1"]));
  assert.equal(filtered.length, 0);
});

test("AntigravitySessionImportService 多账号槽位扫描与按 accountId 精确加载回放", async (t) => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-agy-slots-"));
  t.after(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  const dataDir = path.join(tempDir, "data");
  const defaultHome = path.join(tempDir, "host-agy");
  const slotHome = path.join(dataDir, "antigravity-profiles", "acct-work", ".gemini", "antigravity-cli");
  const wsDefault = path.join(tempDir, "ws-default");
  const wsSlot = path.join(tempDir, "ws-slot");
  await fs.mkdir(wsDefault, { recursive: true });
  await fs.mkdir(wsSlot, { recursive: true });

  await writeAntigravityTranscript(defaultHome, "conv-default-1", wsDefault, "默认账号任务", "2026-12-24T10:00:00.000Z");
  await writeAntigravityTranscript(slotHome, "conv-slot-1", wsSlot, "工作槽位任务", "2026-12-25T09:00:00.000Z");

  const service = new AntigravitySessionImportService(defaultHome, { dataDir });
  const list = await service.listImportableThreads(new Set());
  assert.equal(list.length, 2);
  assert.equal(list[0]?.id, "conv-slot-1");
  assert.equal(list[0]?.accountId, "acct-work");
  assert.equal(list[1]?.id, "conv-default-1");
  assert.equal(list[1]?.accountId, "default");

  const slotReplay = await service.loadReplayByConversationId("conv-slot-1", { accountId: "acct-work" });
  assert.ok(slotReplay);
  assert.equal(slotReplay.accountId, "acct-work");
  assert.equal(slotReplay.workspacePath, wsSlot);
});

test("三源并发扫描与单源超时隔离、Claude 续聊/重启一致、AGY 槽位绑定、已导入回显与 authorizeWorkspace 安全校验", async (t) => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-import-overhaul-"));
  t.after(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  const dataDir = path.join(tempDir, "data");
  const claudeHome = path.join(tempDir, "claude-home");
  const agyDefaultHome = path.join(tempDir, "agy-default");
  const agySlotHome = path.join(dataDir, "antigravity-profiles", "acct-team", ".gemini", "antigravity-cli");
  const authorizedWs = path.join(tempDir, "ws-authorized");
  const unauthorizedWs = path.join(tempDir, "ws-unauthorized");
  await fs.mkdir(dataDir, { recursive: true });
  await fs.mkdir(authorizedWs, { recursive: true });
  await fs.mkdir(unauthorizedWs, { recursive: true });

  await writeClaudeArchive(claudeHome, "proj-1", "claude-sess-1", [
    {
      type: "user",
      timestamp: "2026-12-25T08:00:00.000Z",
      cwd: unauthorizedWs,
      message: { role: "user", content: "修复 Claude 导入续聊" },
    },
    {
      type: "assistant",
      timestamp: "2026-12-25T08:01:00.000Z",
      message: { role: "assistant", content: [{ type: "text", text: "已修复" }] },
    },
  ]);

  await writeAntigravityTranscript(
    agySlotHome,
    "agy-slot-conv",
    authorizedWs,
    "AGY 多槽位测试",
    "2026-12-25T09:00:00.000Z",
  );

  const allowedRoots = [authorizedWs];
  const rootsStore = new FilesystemRootsStore(path.join(dataDir, "filesystem-roots.json"), allowedRoots, { dataDir });
  await rootsStore.load();

  const config = createTestConfig(dataDir, allowedRoots, {
    claudeHomePath: claudeHome,
    antigravityHomePath: agyDefaultHome,
  });
  const persistence = new GatewayPersistence(dataDir);
  const sessionStore = new SessionStore([], (sessions) => persistence.saveSessions(sessions));
  const historyStore = new SessionHistoryStore({
    loadSessionHistorySnapshot: (id, limit, cursor) => persistence.loadSessionHistorySnapshot(id, limit, cursor),
    flushSessionHistory: (id) => persistence.flushSessionHistory(id),
    deleteSessionHistory: (id) => persistence.deleteSessionHistory(id),
  }, (id, entry) => persistence.appendSessionHistory(id, entry));

  const providers = new UnifiedProviderConfigService(persistence);
  const claudeProvider = providers.create({
    type: "claude-code",
    displayName: "Claude 主力",
    enabled: true,
  });
  providers.create({
    type: "antigravity",
    displayName: "AGY 主力",
  });
  const allProviders = providers.getAllProviders();
  const providerResolver = new SessionProviderResolver(providers);

  // 模拟 Codex appServerClient 超时（永不 resolve > 80ms 单源超时阈值），验证三源并行不阻塞 Claude 与 AGY
  const slowCodexClient = {
    onNotification: () => () => undefined,
    onServerRequest: () => () => undefined,
    listThreads: () => new Promise<never>(() => {
      // 故意永不 resolve，验证单源 80ms 超时隔离
    }),
  } as unknown as CodexAppServerClient;

  const manager = new CodexSessionManager(
    config,
    sessionStore,
    new ApprovalStore([]),
    new InputRequestStore(),
    historyStore,
    slowCodexClient,
    undefined,
    undefined,
    undefined,
    new CodexSessionImportService(path.join(tempDir, "empty-codex")),
    new ClaudeSessionImportService(claudeHome),
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    {
      providerResolver,
      authorizeWorkspacePath: async (workspacePath) => {
        await rootsStore.add(workspacePath);
      },
      importSourceTimeoutMs: 80,
    },
  );

  // 1) 三源并行扫描：Codex 超时降级 error，Claude + AGY 照常返回且带 workspaceAuthorized / canResume / accountId
  const catalog = await manager.listImportableThreadGroups(allProviders, false);
  const codexSource = catalog.sources.find((s) => s.provider === "codex");
  assert.equal(codexSource?.status, "error");
  assert.match(codexSource?.message ?? "", /超时/);
  assert.equal(typeof codexSource?.durationMs, "number");

  const claudeItem = catalog.threads.find((item) => item.id === "claude-sess-1");
  assert.ok(claudeItem);
  assert.equal(claudeItem.alreadyImported, false);
  assert.equal(claudeItem.workspaceAuthorized, false);
  assert.equal(claudeItem.canResume, true);

  const agyItem = catalog.threads.find((item) => item.id === "agy-slot-conv");
  assert.ok(agyItem);
  assert.equal(agyItem.accountId, "acct-team");
  assert.equal(agyItem.workspaceAuthorized, true);
  assert.equal(agyItem.canResume, true);

  // 2) 导入 Claude 会话并开启 authorizeWorkspace: true -> 自动授权未授权目录，且 canResume = true + 绑定 providerConfigId
  const importedClaude = await manager.importSession({
    threadId: "claude-sess-1",
    provider: "claude-code",
    authorizeWorkspace: true,
  });
  assert.ok(importedClaude);
  assert.equal(importedClaude.provider, "claude-code");
  assert.equal(importedClaude.providerConfigId, claudeProvider.id);
  assert.equal(importedClaude.canResume, true);
  assert.equal(importedClaude.resumeStatus, "resumable");
  assert.equal(allowedRoots.includes(await fs.realpath(unauthorizedWs)), true);

  // 3) 再次扫描：默认回显 alreadyImported=true + existingSessionId；?includeImported=0 时过滤掉（修复了旧 ID 去重 Bug）
  const afterImport = await manager.listImportableThreads({ includeImported: true });
  const reScannedClaude = afterImport.find((item) => item.id === "claude-sess-1");
  assert.equal(reScannedClaude?.alreadyImported, true);
  assert.equal(reScannedClaude?.existingSessionId, importedClaude.id);
  assert.equal(reScannedClaude?.workspaceAuthorized, true);

  const onlyUnimported = await manager.listImportableThreads({ includeImported: false });
  assert.equal(onlyUnimported.some((item) => item.id === "claude-sess-1"), false);

  // 4) 重启恢复：已导入且具备 workspacePath + providerSessionId 的 Claude 会话保持 resumable，不回退 history-only
  await manager.restorePersistedSessions();
  const restoredClaude = sessionStore.getSessionById(importedClaude.id);
  assert.equal(restoredClaude?.canResume, true);
  assert.equal(restoredClaude?.resumeStatus, "resumable");

  // 5) 导入 AGY 多槽位会话 -> 精确绑定 antigravityAccountId="acct-team"
  const importedAgy = await manager.importSession({
    threadId: "agy-slot-conv",
    provider: "antigravity",
    accountId: "acct-team",
  });
  assert.ok(importedAgy);
  assert.equal(importedAgy.antigravityAccountId, "acct-team");
  assert.equal(importedAgy.canResume, true);
  assert.equal(importedAgy.resumeStatus, "resumable");

  // 6) authorizeWorkspace: true 遇到敏感目录（如 dataDir 或 .ssh）必须拒绝
  const sensitiveDir = path.join(tempDir, ".ssh");
  await fs.mkdir(sensitiveDir, { recursive: true });
  await writeClaudeArchive(claudeHome, "proj-secret", "claude-secret-1", [
    {
      type: "user",
      timestamp: "2026-12-25T09:10:00.000Z",
      cwd: sensitiveDir,
      message: { role: "user", content: "敏感目录测试" },
    },
  ]);
  await assert.rejects(
    manager.importSession({
      threadId: "claude-secret-1",
      provider: "claude-code",
      authorizeWorkspace: true,
    }),
    /敏感目录/,
  );
  // 7) P1-2：authorizeWorkspace: true 显式拒绝系统根目录 `/` 与宿主家目录 `$HOME`
  const filesystemRoot = path.parse(tempDir).root;
  await writeClaudeArchive(claudeHome, "proj-root", "claude-root-1", [
    {
      type: "user",
      timestamp: "2026-12-25T09:12:00.000Z",
      cwd: filesystemRoot,
      message: { role: "user", content: "系统根目录测试" },
    },
  ]);
  await assert.rejects(
    manager.importSession({
      threadId: "claude-root-1",
      provider: "claude-code",
      authorizeWorkspace: true,
    }),
    /系统根目录|用户家目录/,
  );
  assert.equal(allowedRoots.includes(filesystemRoot), false);

  const hostHome = os.homedir();
  await writeClaudeArchive(claudeHome, "proj-home", "claude-home-1", [
    {
      type: "user",
      timestamp: "2026-12-25T09:13:00.000Z",
      cwd: hostHome,
      message: { role: "user", content: "家目录测试" },
    },
  ]);
  await assert.rejects(
    manager.importSession({
      threadId: "claude-home-1",
      provider: "claude-code",
      authorizeWorkspace: true,
    }),
    /系统根目录|用户家目录/,
  );
  assert.equal(allowedRoots.includes(hostHome), false);
});

test("P1-1：publishAllowedFilesystemRootToServices 将一键授权新增目录同步到 3 个 Git 服务消费者", async (t) => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-p1-git-sync-"));
  t.after(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });
  const baseRoot = path.join(tempDir, "base");
  const newRoot = path.join(tempDir, "new-project");
  await fs.mkdir(baseRoot, { recursive: true });
  await fs.mkdir(newRoot, { recursive: true });

  const allowedRoots = [baseRoot];
  const store = new FilesystemRootsStore(path.join(tempDir, "roots.json"), allowedRoots);
  await store.load();

  const statusRoots: string[] = [];
  const browserRoots: string[] = [];
  const historyRoots: string[] = [];
  const added = await store.add(newRoot);
  assert.equal(added.roots.includes(added.path), true);
  publishAllowedFilesystemRootToServices(added.path, [
    { addAllowedFilesystemRoot: (r) => statusRoots.push(r) },
    { addAllowedFilesystemRoot: (r) => browserRoots.push(r) },
    { addAllowedFilesystemRoot: (r) => historyRoots.push(r) },
  ]);

  const realNewRoot = await fs.realpath(newRoot);
  assert.deepEqual(statusRoots, [realNewRoot]);
  assert.deepEqual(browserRoots, [realNewRoot]);
  assert.deepEqual(historyRoots, [realNewRoot]);
});

test("P1-3：AntigravitySessionImportService 拒绝槽位链路与 transcript/annotation 符号链接越界读取", async (t) => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-agy-symlink-"));
  t.after(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  const dataDir = path.join(tempDir, "data");
  const defaultHome = path.join(tempDir, "host-agy");
  const outsideDir = path.join(tempDir, "outside-secret");
  await fs.mkdir(outsideDir, { recursive: true });

  // 外部伪造的 agy 目录与 transcript
  const outsideAgy = path.join(outsideDir, "fake-agy");
  await writeAntigravityTranscript(outsideAgy, "conv-outside-slot", outsideDir, "越界槽位", "2026-12-25T10:00:00.000Z");

  // 1) 恶意软链槽位：antigravity-profiles/evil-slot -> outsideDir
  const profilesRoot = path.join(dataDir, "antigravity-profiles");
  await fs.mkdir(profilesRoot, { recursive: true });
  await fs.symlink(outsideDir, path.join(profilesRoot, "evil-slot"), "dir");

  // 2) 恶意软链中间目录：antigravity-profiles/evil-gemini/.gemini -> outsideDir
  const evilGeminiSlot = path.join(profilesRoot, "evil-gemini");
  await fs.mkdir(evilGeminiSlot, { recursive: true });
  await fs.symlink(outsideDir, path.join(evilGeminiSlot, ".gemini"), "dir");

  // 3) 合法槽位内放一个软链 transcript.jsonl 和软链 annotation.pbtxt
  const legitSlotHome = path.join(profilesRoot, "acct-legit", ".gemini", "antigravity-cli");
  await writeAntigravityTranscript(legitSlotHome, "conv-good", tempDir, "合法会话", "2026-12-25T09:00:00.000Z");
  const evilLogsDir = path.join(legitSlotHome, "brain", "conv-evil-file", ".system_generated", "logs");
  await fs.mkdir(evilLogsDir, { recursive: true });
  const outsideTranscript = path.join(outsideDir, "secret-transcript.jsonl");
  await fs.writeFile(
    outsideTranscript,
    `${JSON.stringify({ step_index: 1, type: "USER_INPUT", created_at: "2026-12-25T10:00:00.000Z", content: "越界内容" })}\n`,
    "utf-8",
  );
  await fs.symlink(outsideTranscript, path.join(evilLogsDir, "transcript.jsonl"), "file");

  const annotationsDir = path.join(legitSlotHome, "annotations");
  await fs.mkdir(annotationsDir, { recursive: true });
  const outsideAnnotation = path.join(outsideDir, "secret.pbtxt");
  await fs.writeFile(outsideAnnotation, 'title: "SECRET_LEAKED_TITLE"\n', "utf-8");
  await fs.symlink(outsideAnnotation, path.join(annotationsDir, "conv-good.pbtxt"), "file");

  const service = new AntigravitySessionImportService(defaultHome, { dataDir });
  const list = await service.listImportableThreads(new Set());
  assert.deepEqual(list.map((item) => item.id), ["conv-good"]);
  assert.equal(list[0]?.accountId, "acct-legit");
  assert.notEqual(list[0]?.title, "SECRET_LEAKED_TITLE");

  const blockedReplay = await service.loadReplayByConversationId("conv-evil-file", { accountId: "acct-legit" });
  assert.equal(blockedReplay, undefined);
});

test("SessionImportJobService 默认并发上限提升至 3 并透传 accountId 与 authorizeWorkspace", async () => {
  let active = 0;
  let peak = 0;
  const received: Array<{ threadId: string; accountId?: string; authorizeWorkspace?: boolean }> = [];

  const service = new SessionImportJobService(async (input) => {
    active += 1;
    peak = Math.max(peak, active);
    received.push({
      threadId: input.threadId,
      accountId: input.accountId,
      authorizeWorkspace: input.authorizeWorkspace,
    });
    await new Promise((resolve) => setTimeout(resolve, 25));
    active -= 1;
    return {
      id: `sess-${input.threadId}`,
      provider: input.provider,
      providerSessionId: input.threadId,
      title: input.threadId,
      workspacePath: "/tmp",
      status: "completed",
      command: "codex",
      args: [],
      prompt: "",
      createdAt: "2026-12-25T00:00:00.000Z",
      lastUpdatedAt: "2026-12-25T00:00:00.000Z",
    };
  });

  service.create({ threadId: "t1", provider: "antigravity", accountId: "acct-a", authorizeWorkspace: true });
  service.create({ threadId: "t2", provider: "claude-code", authorizeWorkspace: true });
  service.create({ threadId: "t3", provider: "codex" });
  service.create({ threadId: "t4", provider: "codex" });

  await service.waitForIdle();
  assert.equal(peak, 3);
  assert.deepEqual(received[0], { threadId: "t1", accountId: "acct-a", authorizeWorkspace: true });
  assert.deepEqual(received[1], { threadId: "t2", accountId: undefined, authorizeWorkspace: true });
});
