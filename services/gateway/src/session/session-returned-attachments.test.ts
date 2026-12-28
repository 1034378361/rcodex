import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { SessionFileAccessError } from "../session-file-access.js";
import {
  collectSessionReturnedAttachments,
  isBlockedReturnedAttachmentPath,
  MAX_RETURNED_ATTACHMENTS_PER_TURN,
  resolveReturnedAttachmentDownloadFile,
  validatePathWithinRootReal,
} from "./session-returned-attachments.js";

test("安全红线：软链逃逸、.. 穿越、/outputs-secret 前缀混淆、.env/私钥与输入附件反吐全部拦截", async (t) => {
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "rcodex-patrol80-"));
  t.after(() => fs.rmSync(baseDir, { recursive: true, force: true }));

  const workspaceDir = path.join(baseDir, "workspace");
  const outputsDir = path.join(baseDir, "outputs");
  const siblingSecretDir = path.join(baseDir, "outputs-secret");
  const outsideDir = path.join(baseDir, "outside");
  fs.mkdirSync(workspaceDir, { recursive: true });
  fs.mkdirSync(outputsDir, { recursive: true });
  fs.mkdirSync(siblingSecretDir, { recursive: true });
  fs.mkdirSync(outsideDir, { recursive: true });

  // 合法交付产物
  fs.writeFileSync(path.join(workspaceDir, "report.md"), "# 交付报告\n内容", "utf8");
  fs.writeFileSync(path.join(outputsDir, "summary.xlsx"), "fake-xlsx-content", "utf8");
  fs.writeFileSync(path.join(outputsDir, "chart.png"), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));

  // 宿主机外部文件 & 兄弟前缀混淆文件
  const outsideSecret = path.join(outsideDir, "host-secret.txt");
  fs.writeFileSync(outsideSecret, "TOP_SECRET", "utf8");
  const siblingLeak = path.join(siblingSecretDir, "leak.md");
  fs.writeFileSync(siblingLeak, "SIBLING_LEAK", "utf8");

  // 软链逃逸
  fs.symlinkSync(outsideSecret, path.join(workspaceDir, "escape-link.md"));
  fs.symlinkSync(outsideSecret, path.join(outputsDir, "escape-out.md"));

  // 敏感凭据 & 噪音 & 输入附件反吐 & 0 字节文件
  fs.writeFileSync(path.join(workspaceDir, ".env"), "SECRET=123", "utf8");
  fs.writeFileSync(path.join(workspaceDir, ".env.production"), "SECRET=456", "utf8");
  fs.writeFileSync(path.join(workspaceDir, "private.pem"), "-----BEGIN KEY-----", "utf8");
  fs.writeFileSync(path.join(workspaceDir, "id_rsa"), "ssh-key", "utf8");
  fs.writeFileSync(path.join(workspaceDir, "credentials.json"), '{"key":"v"}', "utf8");
  fs.writeFileSync(path.join(workspaceDir, "empty.md"), "", "utf8");
  fs.mkdirSync(path.join(workspaceDir, ".rcodex", "attachments"), { recursive: true });
  fs.writeFileSync(path.join(workspaceDir, ".rcodex", "attachments", "uploaded.pdf"), "user-input", "utf8");
  fs.mkdirSync(path.join(workspaceDir, "node_modules", "pkg"), { recursive: true });
  fs.writeFileSync(path.join(workspaceDir, "node_modules", "pkg", "index.js"), "module.exports={}", "utf8");

  // 1. /outputs-secret 前缀混淆必须被 rootReal + path.sep 拦截
  assert.equal(await validatePathWithinRootReal(outputsDir, siblingLeak), undefined);
  assert.equal(await validatePathWithinRootReal(outputsDir, "../outputs-secret/leak.md"), undefined);

  // 2. 软链逃逸与 .. 穿越必须拦截
  assert.equal(await validatePathWithinRootReal(workspaceDir, "escape-link.md"), undefined);
  assert.equal(await validatePathWithinRootReal(workspaceDir, "../outside/host-secret.txt"), undefined);
  assert.equal(await validatePathWithinRootReal(workspaceDir, "sub/../../outside/host-secret.txt"), undefined);

  // 3. 敏感文件与噪音黑名单拦截
  for (const blocked of [
    ".env",
    ".env.local",
    "certs/server.pem",
    "ssl/site.key",
    "id_rsa",
    "credentials.json",
    "app.secret",
    "node_modules/pkg/index.js",
    ".git/config",
    ".rcodex/attachments/uploaded.pdf",
    "draft.tmp",
  ]) {
    assert.equal(isBlockedReturnedAttachmentPath(blocked), true, `应拦截 ${blocked}`);
  }

  // 4. collectSessionReturnedAttachments 仅产出合法交付物，不暴露绝对路径
  const result = await collectSessionReturnedAttachments({
    sessionId: "sess_1",
    turnId: "turn_1",
    workspacePath: workspaceDir,
    taskbotOutputsDir: outputsDir,
    turnStartedAtMs: Date.now() - 5_000,
    changedFilePaths: [
      "report.md",
      "escape-link.md",
      "../outside/host-secret.txt",
      siblingLeak,
      ".env",
      ".env.production",
      "private.pem",
      "id_rsa",
      "credentials.json",
      "empty.md",
      ".rcodex/attachments/uploaded.pdf",
      "node_modules/pkg/index.js",
    ],
  });
  assert.ok(result);
  const paths = result.attachments.map((a) => `${a.scope}:${a.relativePath}`).sort();
  assert.deepEqual(paths, [
    "taskbot_output:chart.png",
    "taskbot_output:summary.xlsx",
    "workspace:report.md",
  ]);
  for (const att of result.attachments) {
    assert.ok(!path.isAbsolute(att.relativePath), "严禁暴露宿主机绝对路径");
    assert.equal(att.id.length, 16);
    assert.equal(att.previewable, true);
  }
});

test("跨会话越权下载 403、软链/穿越下载 403、不存在 404 与单轮上限 12 条截断", async (t) => {
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "rcodex-patrol80-cap-"));
  t.after(() => fs.rmSync(baseDir, { recursive: true, force: true }));

  const wsDir = path.join(baseDir, "ws");
  const outDir = path.join(baseDir, "out");
  fs.mkdirSync(wsDir, { recursive: true });
  fs.mkdirSync(outDir, { recursive: true });

  const outsideFile = path.join(baseDir, "secret.txt");
  fs.writeFileSync(outsideFile, "secret", "utf8");
  fs.symlinkSync(outsideFile, path.join(wsDir, "bad-link.txt"));

  // 生成 15 个合法交付文件验证单轮上限 12 条 + truncatedCount = 3
  const changed: string[] = [];
  for (let i = 1; i <= 15; i += 1) {
    const rel = `doc-${String(i).padStart(2, "0")}.md`;
    fs.writeFileSync(path.join(wsDir, rel), `# 文档 ${i}\n正文内容`, "utf8");
    changed.push(rel);
  }
  const collected = await collectSessionReturnedAttachments({
    sessionId: "sess_cap",
    turnId: "turn_cap",
    workspacePath: wsDir,
    changedFilePaths: changed,
  });
  assert.ok(collected);
  assert.equal(collected.attachments.length, MAX_RETURNED_ATTACHMENTS_PER_TURN);
  assert.equal(collected.truncatedCount, 3);

  // 跨会话越权下载 -> 403
  await assert.rejects(
    () =>
      resolveReturnedAttachmentDownloadFile({
        sessionId: "sess_other",
        ownerSessionId: "sess_cap",
        rootPath: wsDir,
        relativePath: "doc-01.md",
      }),
    (err: unknown) =>
      err instanceof SessionFileAccessError && err.statusCode === 403 && err.code === "session_attachment_forbidden",
  );

  // 软链逃逸下载 -> 403
  await assert.rejects(
    () =>
      resolveReturnedAttachmentDownloadFile({
        sessionId: "sess_cap",
        ownerSessionId: "sess_cap",
        rootPath: wsDir,
        relativePath: "bad-link.txt",
      }),
    (err: unknown) => err instanceof SessionFileAccessError && err.statusCode === 403,
  );

  // 穿越下载 -> 403
  await assert.rejects(
    () =>
      resolveReturnedAttachmentDownloadFile({
        sessionId: "sess_cap",
        ownerSessionId: "sess_cap",
        rootPath: wsDir,
        relativePath: "../secret.txt",
      }),
    (err: unknown) => err instanceof SessionFileAccessError && err.statusCode === 403,
  );

  // 不存在的普通文件 -> 404
  await assert.rejects(
    () =>
      resolveReturnedAttachmentDownloadFile({
        sessionId: "sess_cap",
        ownerSessionId: "sess_cap",
        rootPath: wsDir,
        relativePath: "missing.md",
      }),
    (err: unknown) => err instanceof SessionFileAccessError && err.statusCode === 404,
  );

  // 合法同会话下载 -> 返回完整元数据与 ETag
  const ok = await resolveReturnedAttachmentDownloadFile({
    sessionId: "sess_cap",
    ownerSessionId: "sess_cap",
    rootPath: wsDir,
    relativePath: "doc-01.md",
  });
  assert.equal(ok.displayName, "doc-01.md");
  assert.equal(ok.relativePath, "doc-01.md");
  assert.ok(ok.etag.length > 0);
});

test("A1 msg_604481b4-5 工作区包含输出目录时只返回两个物理文件", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "returned-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const outputs = path.join(root, "outputs");
  fs.mkdirSync(outputs);
  const files = ["page.html", "plan.md"].map((name) => path.join(outputs, name));
  for (const file of files) fs.writeFileSync(file, "test");
  const result = await collectSessionReturnedAttachments({
    sessionId: "s",
    turnId: "msg_604481b4-5",
    workspacePath: root,
    taskbotOutputsDir: outputs,
    changedFilePaths: files,
  });
  assert.equal(result?.attachments.length, 2);
  assert.ok(result.attachments.every((a) => a.scope === "taskbot_output"));
});
