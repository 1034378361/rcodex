import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { captureGitWriteSnapshot, collectImplementerGitChanges } from "./botgroup/botgroup-write-guard.js";

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

test("B02 并发/跨工作树/只读/中断场景严禁错挂他人提交与文件", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-b02-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  git(dir, ["init", "-b", "main"]);
  git(dir, ["config", "user.name", "test"]);
  git(dir, ["config", "user.email", "test@local"]);
  await fs.writeFile(path.join(dir, "README.md"), "init\n");
  git(dir, ["add", "README.md"]);
  git(dir, ["commit", "-m", "init"]);

  // 1) 单写者同工作树：verified 且准确记录提交与文件，worktreePath 仅含 basename 不泄漏绝对路径
  const beforeSingle = await captureGitWriteSnapshot(dir);
  await fs.writeFile(path.join(dir, "backend.ts"), "export const ok = true;\n");
  git(dir, ["add", "backend.ts"]);
  git(dir, ["commit", "-m", "feat: backend"]);
  const single = await collectImplementerGitChanges({
    workspacePath: dir,
    before: beforeSingle,
    concurrentWriters: false,
    crossWorktree: false,
  });
  assert.ok(single);
  assert.equal(single.attribution, "verified");
  assert.equal(single.worktreePath, path.basename(dir));
  assert.ok(!single.worktreePath?.includes(os.tmpdir()));
  assert.equal(single.files.length, 1);
  assert.equal(single.files[0]?.path, "backend.ts");
  assert.equal(single.baseHeadSha, beforeSingle?.headSha);

  // 2) 并发写者场景：同期他人提交 frontend.tsx，B 认领对方文件数 = 0 且标记 unverified / concurrent_writers
  const beforeConcurrent = await captureGitWriteSnapshot(dir);
  await fs.writeFile(path.join(dir, "frontend.tsx"), "export const view = 1;\n");
  git(dir, ["add", "frontend.tsx"]);
  git(dir, ["commit", "-m", "feat: frontend"]);
  const concurrentRes = await collectImplementerGitChanges({
    workspacePath: dir,
    before: beforeConcurrent,
    concurrentWriters: true,
  });
  assert.ok(concurrentRes);
  assert.equal(concurrentRes.attribution, "unverified");
  assert.equal(concurrentRes.attributionReason, "concurrent_writers");
  assert.equal(concurrentRes.files.length, 0);
  assert.equal(concurrentRes.commits.length, 0);
  assert.equal(concurrentRes.totalFiles, 0);

  // 3) 跨工作树场景：标记 unverified / cross_worktree，对方文件认领数 = 0
  const crossRes = await collectImplementerGitChanges({
    workspacePath: dir,
    before: beforeConcurrent,
    crossWorktree: true,
  });
  assert.ok(crossRes);
  assert.equal(crossRes.attribution, "unverified");
  assert.equal(crossRes.attributionReason, "cross_worktree");
  assert.equal(crossRes.files.length, 0);
  assert.equal(crossRes.commits.length, 0);

  // 4) 并发只读/中断场景：直接返回 null，绝不挂他人提交
  const interruptedRes = await collectImplementerGitChanges({
    workspacePath: dir,
    before: beforeConcurrent,
    concurrentWriters: true,
    readOnlyOrInterrupted: true,
  });
  assert.equal(interruptedRes, null);
});
