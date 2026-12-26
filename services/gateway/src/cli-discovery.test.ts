import assert from "node:assert/strict";
import fs from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  discoverAllLocalClis,
  discoverLocalCli,
  invalidateCliDiscoveryCache,
} from "./cli-discovery.js";
import { findAntigravityExecutable } from "./antigravity-runtime-installer.js";

function writeExecutable(filePath: string, mode = 0o755): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, "#!/bin/sh\nexit 0\n", { mode });
}

test("最小 PATH 下跨平台目录（nvm semver 倒序 / Node 同级 bin / ~/.claude/local / ~/.antigravity/bin）全部命中", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "rcodex-cli-discovery-"));
  t.after(async () => {
    invalidateCliDiscoveryCache();
    await rm(root, { recursive: true, force: true });
  });

  // 1. nvm 多版本按 semver 倒序命中最新 v22.14.0 的 codex
  const nvmOld = path.join(root, ".nvm", "versions", "node", "v18.20.0", "bin", "codex");
  const nvmNew = path.join(root, ".nvm", "versions", "node", "v22.14.0", "bin", "codex");
  writeExecutable(nvmOld);
  writeExecutable(nvmNew);

  // 2. ~/.claude/local 命中 claude
  const claudeLocal = path.join(root, ".claude", "local", "claude");
  writeExecutable(claudeLocal);

  // 3. ~/.antigravity/bin 命中 agy
  const agyLocal = path.join(root, ".antigravity", "bin", "agy");
  writeExecutable(agyLocal);

  const env: NodeJS.ProcessEnv = {
    PATH: "/nonexistent-min-bin",
    HOME: root,
    USERPROFILE: root,
  };
  const all = discoverAllLocalClis({
    env,
    platform: "linux",
    nodeExecPath: path.join(root, "isolated-node", "node"),
    bypassCache: true,
  });

  assert.equal(all.codex.source, "system");
  assert.equal(all.codex.executable, nvmNew);
  assert.equal(all["claude-code"].source, "system");
  assert.equal(all["claude-code"].executable, claudeLocal);
  assert.equal(all.antigravity.source, "system");
  assert.equal(all.antigravity.executable, agyLocal);

  // 4. Node 同级 bin 优先于 nvm 目录
  const nodeSiblingCodex = path.join(root, "node-bin", "codex");
  writeExecutable(nodeSiblingCodex);
  const fromNodeBin = discoverLocalCli("codex", {
    env,
    platform: "linux",
    nodeExecPath: path.join(root, "node-bin", "node"),
    bypassCache: true,
  });
  assert.equal(fromNodeBin.executable, nodeSiblingCodex);
});

test("断软链、目录、无执行权限文件与失效环境变量自动跳过并回退到可用候选", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "rcodex-cli-fallback-"));
  t.after(async () => {
    invalidateCliDiscoveryCache();
    await rm(root, { recursive: true, force: true });
  });

  const brokenDir = path.join(root, "broken-bin");
  const dirEntry = path.join(root, "dir-bin");
  const nonExecDir = path.join(root, "noexec-bin");
  const validDir = path.join(root, "valid-bin");
  fs.mkdirSync(brokenDir, { recursive: true });
  fs.mkdirSync(path.join(dirEntry, "agy"), { recursive: true }); // 同名目录
  fs.mkdirSync(nonExecDir, { recursive: true });
  fs.mkdirSync(validDir, { recursive: true });

  // 断软链
  fs.symlinkSync(path.join(root, "does-not-exist"), path.join(brokenDir, "agy"));
  // 无执行权限文件
  fs.writeFileSync(path.join(nonExecDir, "agy"), "#!/bin/sh\n", { mode: 0o644 });
  // 真实可执行文件
  const validAgy = path.join(validDir, "agy");
  writeExecutable(validAgy, 0o755);

  const env: NodeJS.ProcessEnv = {
    RCODEX_ANTIGRAVITY_COMMAND: path.join(root, "missing-custom-agy"),
    PATH: [brokenDir, dirEntry, nonExecDir, validDir].join(":"),
    HOME: root,
    USERPROFILE: root,
  };

  // 修复 RCODEX_ANTIGRAVITY_COMMAND 失效未校验直接返回的缺口：应告警并回退至 validAgy
  const found = findAntigravityExecutable(env, "linux");
  assert.deepEqual(found, { executable: validAgy, source: "system" });

  // 显式 env 指向真实可执行文件时返回 source=env
  const customAgy = path.join(root, "custom", "my-agy");
  writeExecutable(customAgy, 0o755);
  const foundEnv = findAntigravityExecutable(
    { ...env, RCODEX_ANTIGRAVITY_COMMAND: customAgy },
    "linux",
  );
  assert.deepEqual(foundEnv, { executable: customAgy, source: "env" });
});
