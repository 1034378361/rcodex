import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { handleBotGroupFileRoute } from "./botgroup/botgroup-files.js";
import {
  computeSafeSuggestedRoot,
  isManagedDataSubpathExempt,
  isSensitiveReferencedFilePath,
} from "./botgroup/botgroup-referenced-file-path.js";
import type { BotGroupService } from "./botgroup/botgroup-service.js";
import { BotGroupStore } from "./botgroup/botgroup-store.js";
import type { RemoteSession } from "./session.js";
import {
  readSessionTextFile,
  resolveSessionDownloadFile,
  resolveSessionFileLink,
} from "./session-file-access.js";
import { handleTaskBotFileRoute } from "./taskbot-files.js";
import type { TaskBotService } from "./taskbot-service.js";
import { TaskBotStore } from "./taskbot-store.js";

async function invokeJsonRoute(
  handler: (req: http.IncomingMessage, res: http.ServerResponse) => Promise<boolean>,
): Promise<{ status: number; body: Record<string, unknown> }> {
  let status = 200;
  const chunks: Buffer[] = [];
  const res = {
    headersSent: false,
    destroyed: false,
    statusCode: 200,
    setHeader() {
      return this;
    },
    writeHead(code: number) {
      status = code;
      this.statusCode = code;
      this.headersSent = true;
      return this;
    },
    end(chunk?: string | Buffer) {
      if (chunk !== undefined) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      status = this.statusCode;
      this.headersSent = true;
      return this;
    },
    destroy() {
      this.destroyed = true;
    },
  } as unknown as http.ServerResponse;
  const req = { headers: { host: "127.0.0.1:8787" }, on() {} } as unknown as http.IncomingMessage;
  const handled = await handler(req, res);
  assert.equal(handled, true);
  const raw = Buffer.concat(chunks).toString("utf8");
  return { status, body: raw ? (JSON.parse(raw) as Record<string, unknown>) : {} };
}

test("P0：isManagedDataSubpathExempt 与 ~/.rcodex 默认数据根下 5 类托管区放行，敏感文件与嵌套黑名单 100% 拦截", () => {
  const fakeHome = "/home/demo";
  const rcodexDataDir = `${fakeHome}/.rcodex/gateway/data`;
  const homes = [fakeHome];
  const dataDirs = [rcodexDataDir];

  // 5 类合法托管子目录（即便外层位于 ~/.rcodex 下）均应放行
  const allowedPaths = [
    `${rcodexDataDir}/botgroups/_worktrees/grp-1/README.md`,
    `${rcodexDataDir}/botgroups/_worktrees/grp-1/.rcodex/generated-images/session-1/demo.png`,
    `${rcodexDataDir}/botgroups/_worktrees/grp-1/.rcodex/generated-images/session-1/anim.gif`,
    `${rcodexDataDir}/botgroups/design-studio/workspace/24e-ui-audit-shots`,
    `${rcodexDataDir}/botgroups/design-studio/workspace/.rcodex/generated-images/sess_2/preview.webp`,
    `${rcodexDataDir}/botgroups/design-studio/workspace/.rcodex/attachments/sess_2/shot.jpg`,
    `${rcodexDataDir}/taskbots/analyst-1/workspace/report.md`,
    `${rcodexDataDir}/taskbots/analyst-1/outputs/summary.md`,
    `${rcodexDataDir}/antigravity-profiles/acct-1/.gemini/antigravity-cli/brain/conv-1/plan.md`,
  ];
  for (const target of allowedPaths) {
    assert.ok(isManagedDataSubpathExempt(target.toLowerCase(), [rcodexDataDir.toLowerCase()]), target);
    assert.equal(isSensitiveReferencedFilePath(target, homes, false, [], dataDirs), false, target);
  }
  // 相对路径与普通工作区下的 `.rcodex/generated-images` / `.rcodex/attachments` 媒体文件精准放行
  for (const mediaPath of [
    ".rcodex/generated-images/session-1/result.png",
    ".rcodex/generated-images/session-1/anim.gif",
    ".rcodex/attachments/session-1/shot.jpeg",
    ".rcodex/attachments/inline.webp",
    "/tmp/workspace-a/.rcodex/generated-images/session-1/frame.gif",
  ]) {
    assert.equal(isSensitiveReferencedFilePath(mediaPath, homes, false, [], dataDirs), false, mediaPath);
  }

  // 同数据根下的非豁免区域与豁免区内部的敏感文件必须 100% 拦截
  const blockedPaths = [
    `${rcodexDataDir}/providers.json`,
    `${rcodexDataDir}/gateway.env`,
    `${rcodexDataDir}/.master.key`,
    `${rcodexDataDir}/sessions.json`,
    `${rcodexDataDir}/user-plugins/secrets/k.json`,
    `${rcodexDataDir}/taskbots/analyst-1/secrets.json`,
    `${rcodexDataDir}/botgroups/design-studio/group.json`,
    `${rcodexDataDir}/taskbots/analyst-1/outputs/.env`,
    `${rcodexDataDir}/taskbots/analyst-1/outputs/private.key`,
    `${rcodexDataDir}/botgroups/design-studio/workspace/.rcodex/config.json`,
    `${rcodexDataDir}/botgroups/design-studio/workspace/.rcodex/state.txt`,
    `${rcodexDataDir}/botgroups/design-studio/workspace/.rcodex/private.txt`,
    `${rcodexDataDir}/botgroups/design-studio/workspace/.rcodex/generated-images`,
    `${rcodexDataDir}/botgroups/design-studio/workspace/.rcodex/generated-images/s1`,
    `${rcodexDataDir}/botgroups/design-studio/workspace/.rcodex/generated-images/s1/config.json`,
    `${rcodexDataDir}/botgroups/design-studio/workspace/.rcodex/generated-images/s1/.hidden.png`,
    `${rcodexDataDir}/botgroups/design-studio/workspace/.rcodex/generated-images/s1/secrets.png`,
    `${rcodexDataDir}/botgroups/design-studio/workspace/.rcodex/generated-images/s1/a.png.`,
    `${rcodexDataDir}/botgroups/design-studio/workspace/.rcodex/generated-images/s1/.rcodex/a.png`,
    `${rcodexDataDir}/botgroups/design-studio/workspace/.rcodex/attachments/s1/a.png.meta.json`,
    `${rcodexDataDir}/botgroups/design-studio/workspace/.rcodex/attachments/s1/a.png.extracted.txt`,
    `${rcodexDataDir}/botgroups/design-studio/workspace/credentials.sqlite3`,
    // 宿主家目录 ~/.rcodex 与非 5 类托管区 dataDir 下的 generated-images 仍 100% 拦截
    `${fakeHome}/.rcodex/generated-images/s1/a.png`,
    `${rcodexDataDir}/.rcodex/generated-images/s1/a.png`,
    ".rcodex/config.json",
    ".rcodex/generated-images/s1/../../config.json",
    // P1 回归：未归一化 `..` / `.` 路径严禁借豁免前缀绕过 dataDir / .rcodex 拦截
    `${rcodexDataDir}/botgroups/group-a/workspace/../../sessions.json`,
    `${rcodexDataDir}/botgroups/group-a/workspace/../../filesystem-roots.json`,
    `${rcodexDataDir}/taskbots/bot-a/outputs/../../sessions.json`,
    `${rcodexDataDir}/antigravity-profiles/../sessions.json`,
    `${rcodexDataDir}/antigravity-profiles/acct-1/.gemini/antigravity-cli/brain/../../../../sessions.json`,
    `${rcodexDataDir}/antigravity-profiles/bad slot!/.gemini/antigravity-cli/brain/conv-1/plan.md`,
  ];
  for (const target of blockedPaths) {
    assert.equal(isSensitiveReferencedFilePath(target, homes, false, [], dataDirs), true, target);
  }
  // 直接调用 isManagedDataSubpathExempt 也必须拒绝未归一化 `..`、`.` 及非法 AGY 槽位名
  assert.equal(
    isManagedDataSubpathExempt(`${rcodexDataDir}/botgroups/group-a/workspace/../../sessions.json`, [rcodexDataDir]),
    undefined,
  );
  assert.equal(
    isManagedDataSubpathExempt(`${rcodexDataDir}/antigravity-profiles/../sessions.json`, [rcodexDataDir]),
    undefined,
  );
  assert.equal(
    isManagedDataSubpathExempt(`${rcodexDataDir}/antigravity-profiles/bad slot!/.gemini/antigravity-cli/brain/x`, [rcodexDataDir]),
    undefined,
  );

  // computeSafeSuggestedRoot 严禁建议 /、$HOME、dataDir 根本身或敏感目录
  assert.equal(computeSafeSuggestedRoot("/", true, homes, dataDirs), undefined);
  assert.equal(computeSafeSuggestedRoot(fakeHome, true, homes, dataDirs), undefined);
  assert.equal(computeSafeSuggestedRoot(rcodexDataDir, true, homes, dataDirs), undefined);
  assert.equal(computeSafeSuggestedRoot(`${fakeHome}/.ssh/id_rsa`, false, homes, dataDirs), undefined);
  assert.equal(computeSafeSuggestedRoot("/data/projects/demo-app/docs", true, homes, dataDirs), "/data/projects/demo-app/docs");
  assert.equal(computeSafeSuggestedRoot("/data/projects/demo-app/docs/spec.md", false, homes, dataDirs), "/data/projects/demo-app/docs");
});

test("P0：协作群目录链接（deliverables/24e-ui-audit-shots）200 直达，群内 404 不再误回退 403，/content 拒目录 400", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-bg-dir-resolve-"));
  t.after(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });
  const dataDir = path.join(root, "data");
  const repoDir = path.join(root, "repo");
  await fs.mkdir(repoDir, { recursive: true });

  const store = new BotGroupStore(path.join(dataDir, "botgroups"));
  const group = await store.createGroup({
    name: "设计群",
    workspacePath: repoDir,
    members: [{ botId: "bot-1", role: "lead", handle: "lead", focus: "规划" }],
  });
  const deliverablesDir = store.workspaceDir(group.id);
  const shotsDir = path.join(deliverablesDir, "24e-ui-audit-shots");
  await fs.mkdir(shotsDir, { recursive: true });
  await fs.writeFile(path.join(shotsDir, "home.png"), "png");

  const service = {
    store,
    getActiveGroupWorktreePath: async () => undefined,
  } as unknown as BotGroupService;

  // 1) 相对路径 deliverables/24e-ui-audit-shots 命中真实目录 -> 200 OK + entryType="directory"
  const dirRel = await invokeJsonRoute((req, res) =>
    handleBotGroupFileRoute({
      method: "GET",
      pathname: `/botgroups/${group.id}/files/resolve`,
      searchParams: new URLSearchParams({ href: "deliverables/24e-ui-audit-shots" }),
      authorized: true,
      req,
      res,
      service,
      allowedFilesystemRoots: [repoDir],
    }),
  );
  assert.equal(dirRel.status, 200);
  const fileObj = dirRel.body.file as Record<string, unknown>;
  assert.equal(fileObj.entryType, "directory");
  assert.equal(fileObj.scope, "deliverables");
  assert.equal(fileObj.relativePath, "24e-ui-audit-shots");
  assert.equal(fileObj.displayName, "24e-ui-audit-shots");

  // 2) 对目录调用 /content -> 400 botgroup_file_is_directory
  const contentOnDir = await invokeJsonRoute((req, res) =>
    handleBotGroupFileRoute({
      method: "GET",
      pathname: `/botgroups/${group.id}/files/content`,
      searchParams: new URLSearchParams({ scope: "deliverables", path: "24e-ui-audit-shots" }),
      authorized: true,
      req,
      res,
      service,
      allowedFilesystemRoots: [repoDir],
    }),
  );
  assert.equal(contentOnDir.status, 400);
  assert.equal(contentOnDir.body.error, "botgroup_file_is_directory");

  // 3) 群内绝对路径不存在 -> 直接 404 botgroup_file_not_found，不再误回退 resolveReferencedBotGroupFile 变成 403
  const missingInGroup = path.join(deliverablesDir, "does-not-exist.md");
  const notFoundRes = await invokeJsonRoute((req, res) =>
    handleBotGroupFileRoute({
      method: "GET",
      pathname: `/botgroups/${group.id}/files/resolve`,
      searchParams: new URLSearchParams({ href: pathToFileURL(missingInGroup).href }),
      authorized: true,
      req,
      res,
      service,
      allowedFilesystemRoots: [repoDir],
    }),
  );
  assert.equal(notFoundRes.status, 404);
  assert.equal(notFoundRes.body.error, "botgroup_file_not_found");
});

test("P1：TaskBot 与 Session 支持目录解析、跨已授权目录只读访问及未授权目录 suggestedRoot", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-cross-root-"));
  t.after(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  const dataDir = path.join(root, "data");
  const wsA = path.join(root, "ws-a");
  const wsB = path.join(root, "ws-b");
  const unauthorizedDir = path.join(root, "unauth-project");
  await fs.mkdir(path.join(wsA, "sub-dir"), { recursive: true });
  await fs.mkdir(path.join(wsB, "docs"), { recursive: true });
  await fs.mkdir(unauthorizedDir, { recursive: true });
  await fs.writeFile(path.join(wsB, "docs", "guide.md"), "# Guide\n");
  await fs.writeFile(path.join(unauthorizedDir, "notes.md"), "# Notes\n");

  // --- TaskBot ---
  const botStore = new TaskBotStore(path.join(dataDir, "taskbots"));
  const bot = await botStore.createBot({
    id: "backend-bot",
    name: "后端助手",
    workspacePath: wsA,
  });
  const botId = bot?.id ?? "backend-bot";
  const botService = { store: botStore } as unknown as TaskBotService;

  // TaskBot 跨已授权目录 wsB 的目录链接 -> 200 OK + entryType="directory", readonly=true, rootPath
  const tbCrossDir = await invokeJsonRoute((req, res) =>
    handleTaskBotFileRoute({
      method: "GET",
      pathname: `/taskbots/${botId}/workspace-files/resolve`,
      searchParams: new URLSearchParams({ href: path.join(wsB, "docs") }),
      authorized: true,
      req,
      res,
      service: botService,
      allowedFilesystemRoots: [wsA, wsB],
      dataDir,
    }),
  );
  assert.equal(tbCrossDir.status, 200, JSON.stringify(tbCrossDir.body));
  const tbDir = tbCrossDir.body.file as Record<string, unknown>;
  assert.equal(tbDir.entryType, "directory");
  assert.equal(tbDir.scope, "external");
  assert.equal(tbDir.readonly, true);
  assert.equal(tbDir.rootPath, await fs.realpath(wsB));
  assert.equal(tbDir.relativePath, "docs");

  // TaskBot 跨已授权目录 wsB 的文件链接 -> 200 OK + entryType="file", readonly=true
  const tbCrossFile = await invokeJsonRoute((req, res) =>
    handleTaskBotFileRoute({
      method: "GET",
      pathname: `/taskbots/${botId}/workspace-files/resolve`,
      searchParams: new URLSearchParams({ href: path.join(wsB, "docs", "guide.md") }),
      authorized: true,
      req,
      res,
      service: botService,
      allowedFilesystemRoots: [wsA, wsB],
      dataDir,
    }),
  );
  assert.equal(tbCrossFile.status, 200);
  assert.equal((tbCrossFile.body.file as Record<string, unknown>).entryType, "file");
  assert.equal((tbCrossFile.body.file as Record<string, unknown>).readonly, true);

  // TaskBot 未授权普通目录 -> 403 taskbot_external_root_not_allowed + suggestedRoot
  const tbUnauth = await invokeJsonRoute((req, res) =>
    handleTaskBotFileRoute({
      method: "GET",
      pathname: `/taskbots/${botId}/workspace-files/resolve`,
      searchParams: new URLSearchParams({ href: unauthorizedDir }),
      authorized: true,
      req,
      res,
      service: botService,
      allowedFilesystemRoots: [wsA, wsB],
      dataDir,
    }),
  );
  assert.equal(tbUnauth.status, 403);
  assert.equal(tbUnauth.body.error, "taskbot_external_root_not_allowed");
  assert.equal(tbUnauth.body.suggestedRoot, await fs.realpath(unauthorizedDir));
  assert.equal(tbUnauth.body.entryType, "directory");

  // --- Session ---
  const sess = {
    id: "sess-1",
    provider: "codex",
    workspacePath: wsA,
    status: "completed",
    command: "codex",
    args: [],
    prompt: "",
    createdAt: "2026-12-25T00:00:00.000Z",
    lastUpdatedAt: "2026-12-25T00:00:00.000Z",
  } as RemoteSession;

  // Session 跨已授权目录 wsB 的目录与文件解析 -> 放行只读且可用 worktreePath 读取内容
  const sessCrossDir = await resolveSessionFileLink({
    session: sess,
    href: path.join(wsB, "docs"),
    allowedFilesystemRoots: [wsA, wsB],
    dataDir,
  });
  assert.equal(sessCrossDir.entryType, "directory");
  assert.equal(sessCrossDir.readonly, true);
  assert.equal(sessCrossDir.rootPath, await fs.realpath(wsB));
  assert.equal(sessCrossDir.relativePath, "docs");

  const sessCrossFile = await resolveSessionFileLink({
    session: sess,
    href: path.join(wsB, "docs", "guide.md"),
    allowedFilesystemRoots: [wsA, wsB],
    dataDir,
  });
  assert.equal(sessCrossFile.entryType, "file");
  assert.equal(sessCrossFile.readonly, true);
  const text = await readSessionTextFile({
    session: sess,
    worktreePath: sessCrossFile.worktreePath,
    relativePath: sessCrossFile.relativePath,
    allowedFilesystemRoots: [wsA, wsB],
    dataDir,
  });
  assert.equal(text.content, "# Guide\n");

  // Session 对目录调 download -> 400 session_file_is_directory
  await assert.rejects(
    () => resolveSessionDownloadFile({
      session: sess,
      relativePath: "sub-dir",
      allowedFilesystemRoots: [wsA, wsB],
      dataDir,
    }),
    (err: unknown) => (err as { code?: string }).code === "session_file_is_directory",
  );
});

test("A3/A7 Session 文件路由由消息 ID 定位同会话回合，绝对链接不读历史", async (t) => {
  const { handleSessionContentRoutes } = await import("./routes/session-content-routes.js");
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "session-facts-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, "deep"));
  const target = path.join(root, "deep", "plan.md");
  await fs.writeFile(target, "ok");
  let reads = 0;
  const manager = {
    getSessionById: () => ({ id: "s", workspacePath: root }),
    listAgentTimelineItems: () => [{ sessionId: "s", itemId: "msg-a", turnId: "t" }],
    listSessionEventSnapshot: async () => {
      reads++;
      return [
        {
          message: {
            type: "session-returned-attachments",
            sessionId: "s",
            payload: {
              sessionId: "s",
              turnId: "t",
              attachments: [{ scope: "workspace", relativePath: "deep/plan.md" }],
            },
          },
        },
      ];
    },
  };
  const request = (href: string, messageId: string) =>
    invokeJsonRoute((req, res) => {
      const pathname = "/sessions/s/files/resolve";
      return handleSessionContentRoutes(
        {
          req,
          res,
          method: "GET",
          pathname,
          url: pathname + "?" + new URLSearchParams({ href, messageId }),
        } as never,
        { sessionManager: manager, config: {}, allowedFilesystemRoots: [root] } as never,
      );
    });
  const hit = await request("./plan.md#L3", "msg-a");
  assert.equal(hit.status, 200);
  assert.equal((hit.body.file as { relativePath: string }).relativePath, "deep/plan.md");
  assert.equal((await request("./plan.md", "wrong")).status, 404);
  assert.equal((await request(target, "msg-a")).status, 200);
  assert.equal((await request("../plan.md", "msg-a")).status, 403);
  assert.equal(reads, 2);
});
