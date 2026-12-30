import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  consumeDeployPendingOnStartup,
  loadRuntimeBuildStamp,
  verifyRuntimeBuildStamp,
  writeDeployPending,
} from "./deploy-handoff.js";
import { buildGatewayHealthResponse } from "./gateway-health.js";

function sha256(content: string): string {
  return createHash("sha256").update(content).digest("hex");
}

test("B03 产物清单三态校验：新代码旧印章/缺失/真旧版不得报通过，清单一致才 verified", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-b03-"));
  const distDir = path.join(dir, "dist");
  const dataDir = path.join(dir, "data");
  await fs.mkdir(distDir, { recursive: true });
  await fs.mkdir(dataDir, { recursive: true });
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  // 1) 缺失印章 → missing，consumeDeployPendingOnStartup 绝不报 commitMatched=true
  assert.deepEqual(verifyRuntimeBuildStamp(distDir, undefined), {
    status: "missing",
    reason: "build_stamp_missing",
  });
  await writeDeployPending(dataDir, {
    version: 1,
    handoffId: "h-missing",
    targetCommit: "5c488e68",
    phase: "restarting",
    requestedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  });
  let missingMeta: { commitMatched: boolean; buildVerification?: string } | undefined;
  await consumeDeployPendingOnStartup({
    dataDirectoryPath: dataDir,
    runningCommit: "5c488e68",
    buildVerification: "missing",
    onVerified: async (_rec, meta) => { missingMeta = meta; },
  });
  assert.equal(missingMeta?.commitMatched, false);
  assert.equal(missingMeta?.buildVerification, "missing");

  // 2) 旧版 v1 印章（无 schemaVersion/entrySha256）→ mismatch / legacy_stamp_schema
  await fs.writeFile(path.join(distDir, "index.js"), "console.log('new code');\n");
  await fs.writeFile(
    path.join(distDir, ".build-stamp.json"),
    JSON.stringify({ gitCommit: "5c488e68", shortCommit: "5c488e68", builtAt: new Date().toISOString(), gatewayVersion: "2.2.9" }),
  );
  const legacyStamp = loadRuntimeBuildStamp(distDir);
  assert.deepEqual(verifyRuntimeBuildStamp(distDir, legacyStamp), {
    status: "mismatch",
    reason: "legacy_stamp_schema",
  });

  // 3) v2 印章与磁盘产物摘要不一致（新代码旧印章）→ mismatch / artifact_digest_mismatch
  const oldContent = "console.log('old code');\n";
  await fs.writeFile(
    path.join(distDir, ".build-stamp.json"),
    JSON.stringify({
      schemaVersion: 2,
      gitCommit: "bb5d515f",
      shortCommit: "bb5d515f",
      entrySha256: sha256(oldContent),
      keyFiles: { "index.js": sha256(oldContent) },
      builtAt: new Date().toISOString(),
      gatewayVersion: "2.2.9",
    }),
  );
  const mismatchCheck = verifyRuntimeBuildStamp(distDir, loadRuntimeBuildStamp(distDir));
  assert.equal(mismatchCheck.status, "mismatch");
  assert.equal(mismatchCheck.reason, "artifact_digest_mismatch");
  assert.deepEqual(mismatchCheck.mismatchedFiles, ["index.js"]);

  // 4) v2 印章与磁盘产物摘要一致 → verified；且健康检查透出 buildVerification
  const newContent = "console.log('new code');\n";
  await fs.writeFile(
    path.join(distDir, ".build-stamp.json"),
    JSON.stringify({
      schemaVersion: 2,
      gitCommit: "5c488e68",
      shortCommit: "5c488e68",
      entrySha256: sha256(newContent),
      keyFiles: { "index.js": sha256(newContent) },
      builtAt: new Date().toISOString(),
      gatewayVersion: "2.2.9",
    }),
  );
  assert.deepEqual(verifyRuntimeBuildStamp(distDir, loadRuntimeBuildStamp(distDir)), { status: "verified" });

  // P2-2：残缺 v2 印章（keyFiles 为空对象）不得误判 verified
  assert.equal(
    verifyRuntimeBuildStamp(distDir, {
      schemaVersion: 2,
      gitCommit: "5c488e68",
      shortCommit: "5c488e68",
      entrySha256: sha256(newContent),
      keyFiles: {},
      builtAt: new Date().toISOString(),
      gatewayVersion: "2.2.9",
    }).status,
    "mismatch",
  );
  const health = buildGatewayHealthResponse({
    gatewayName: "test",
    gatewayVersion: "2.2.9",
    runningCommit: "5c488e68",
    buildVerification: "verified",
  });
  assert.equal(health.buildVerification, "verified");

  await writeDeployPending(dataDir, {
    version: 1,
    handoffId: "h-verified",
    targetCommit: "5c488e68",
    phase: "restarting",
    requestedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  });
  let verifiedMeta: { commitMatched: boolean; buildVerification?: string } | undefined;
  await consumeDeployPendingOnStartup({
    dataDirectoryPath: dataDir,
    runningCommit: "5c488e68",
    buildVerification: "verified",
    onVerified: async (_rec, meta) => { verifiedMeta = meta; },
  });
  assert.equal(verifiedMeta?.commitMatched, true);
  assert.equal(verifiedMeta?.buildVerification, "verified");
});
