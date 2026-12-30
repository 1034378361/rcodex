import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";

export const DEFAULT_DEPLOY_VERIFICATION_MAX_HOPS = 2;

export type DeployPendingPhase = "restarting" | "verifying" | "done" | "failed";

export interface DeployPendingRecord {
  version: 1;
  handoffId: string;
  targetCommit: string;
  previousCommit?: string;
  groupId?: string;
  sourceSeq?: number;
  opsBotId?: string;
  phase: DeployPendingPhase;
  requestedAt: string;
  expiresAt: string;
  completedAt?: string;
  newPid?: number;
  runningCommit?: string;
  note?: string;
}

export type BuildVerificationStatus = "verified" | "mismatch" | "missing";

export interface RuntimeBuildStamp {
  schemaVersion?: number;
  gitCommit?: string;
  shortCommit?: string;
  consoleV2Hash?: string;
  entrySha256?: string;
  keyFiles?: Record<string, string>;
  builtAt: string;
  gatewayVersion: string;
}

export interface RuntimeBuildVerification {
  status: BuildVerificationStatus;
  reason?: "build_stamp_missing" | "legacy_stamp_schema" | "artifact_digest_mismatch";
  mismatchedFiles?: string[];
}

export const DEFAULT_DEPLOY_PENDING_TTL_MS = 5 * 60 * 1000;

/** 比较两个 Git SHA 是否匹配（允许 8 位短 SHA 与 40 位全 SHA 前缀匹配）。 */
export function commitShaMatches(a?: string, b?: string): boolean {
  const cleanA = (a ?? "").trim().toLowerCase();
  const cleanB = (b ?? "").trim().toLowerCase();
  if (!cleanA || !cleanB) return false;
  if (!/^[a-f0-9]{7,40}$/.test(cleanA) || !/^[a-f0-9]{7,40}$/.test(cleanB)) {
    return false;
  }
  return cleanA === cleanB || cleanA.startsWith(cleanB) || cleanB.startsWith(cleanA);
}

/** 启动期一次性同步加载并冻结构建印章，避免后续磁盘重编译污染当前进程报告的运行提交。 */
export function loadRuntimeBuildStamp(distDir: string): RuntimeBuildStamp | undefined {
  try {
    const raw = readFileSync(path.join(distDir, ".build-stamp.json"), "utf8");
    const parsed = JSON.parse(raw) as Partial<RuntimeBuildStamp>;
    if (!parsed || typeof parsed !== "object") return undefined;
    const stamp: RuntimeBuildStamp = {
      ...(typeof parsed.schemaVersion === "number" ? { schemaVersion: parsed.schemaVersion } : {}),
      ...(typeof parsed.gitCommit === "string" && parsed.gitCommit ? { gitCommit: parsed.gitCommit } : {}),
      ...(typeof parsed.shortCommit === "string" && parsed.shortCommit
        ? { shortCommit: parsed.shortCommit }
        : typeof parsed.gitCommit === "string" && parsed.gitCommit
          ? { shortCommit: parsed.gitCommit.slice(0, 8) }
          : {}),
      ...(typeof parsed.consoleV2Hash === "string" && parsed.consoleV2Hash
        ? { consoleV2Hash: parsed.consoleV2Hash }
        : {}),
      ...(typeof parsed.entrySha256 === "string" && parsed.entrySha256
        ? { entrySha256: parsed.entrySha256 }
        : {}),
      ...(parsed.keyFiles && typeof parsed.keyFiles === "object" && !Array.isArray(parsed.keyFiles)
        ? { keyFiles: parsed.keyFiles as Record<string, string> }
        : {}),
      builtAt: typeof parsed.builtAt === "string" ? parsed.builtAt : new Date().toISOString(),
      gatewayVersion: typeof parsed.gatewayVersion === "string" ? parsed.gatewayVersion : "",
    };
    return Object.freeze(stamp);
  } catch {
    return undefined;
  }
}

/** 核对构建印章摘要与磁盘运行产物是否一致，绝不把旧印章或 Git HEAD 当作已验证版本。 */
export function verifyRuntimeBuildStamp(
  distDir: string,
  stamp: RuntimeBuildStamp | undefined,
): RuntimeBuildVerification {
  if (!stamp) return { status: "missing", reason: "build_stamp_missing" };
  if (stamp.schemaVersion !== 2 || !stamp.entrySha256) {
    return { status: "mismatch", reason: "legacy_stamp_schema" };
  }
  const declaredKeyFiles = stamp.keyFiles && typeof stamp.keyFiles === "object" ? stamp.keyFiles : undefined;
  if (!declaredKeyFiles || Object.keys(declaredKeyFiles).length === 0 || !declaredKeyFiles["index.js"]) {
    return { status: "mismatch", reason: "artifact_digest_mismatch", mismatchedFiles: ["index.js"] };
  }
  const filesToCheck: Record<string, string> = {
    ...declaredKeyFiles,
    "index.js": stamp.entrySha256,
  };
  const mismatchedFiles: string[] = [];
  for (const [relPath, expectedHash] of Object.entries(filesToCheck)) {
    if (!relPath || relPath.includes("..") || path.isAbsolute(relPath)) {
      mismatchedFiles.push(relPath);
      continue;
    }
    try {
      const buf = readFileSync(path.join(distDir, relPath));
      const actualHash = createHash("sha256").update(buf).digest("hex");
      if (actualHash !== expectedHash) mismatchedFiles.push(relPath);
    } catch {
      mismatchedFiles.push(relPath);
    }
  }
  if (mismatchedFiles.length > 0) {
    return { status: "mismatch", reason: "artifact_digest_mismatch", mismatchedFiles };
  }
  return { status: "verified" };
}

export function resolveDeployPendingPath(dataDirectoryPath: string): string {
  return path.join(dataDirectoryPath, "deploy-pending.json");
}

export async function readDeployPending(dataDirectoryPath: string): Promise<DeployPendingRecord | null> {
  try {
    const raw = await fs.readFile(resolveDeployPendingPath(dataDirectoryPath), "utf8");
    const parsed = JSON.parse(raw) as Partial<DeployPendingRecord>;
    if (!parsed || parsed.version !== 1 || typeof parsed.handoffId !== "string") {
      return null;
    }
    if (
      parsed.phase !== "restarting"
      && parsed.phase !== "verifying"
      && parsed.phase !== "done"
      && parsed.phase !== "failed"
    ) {
      return null;
    }
    if (typeof parsed.targetCommit !== "string" || !parsed.targetCommit.trim()) {
      return null;
    }
    return parsed as DeployPendingRecord;
  } catch {
    return null;
  }
}

export async function writeDeployPending(
  dataDirectoryPath: string,
  record: DeployPendingRecord,
): Promise<void> {
  const filePath = resolveDeployPendingPath(dataDirectoryPath);
  await fs.mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const tmpPath = `${filePath}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  await fs.writeFile(tmpPath, `${JSON.stringify(record, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  await fs.chmod(tmpPath, 0o600).catch(() => undefined);
  await fs.rename(tmpPath, filePath);
}

export async function clearDeployPending(dataDirectoryPath: string): Promise<void> {
  await fs.rm(resolveDeployPendingPath(dataDirectoryPath), { force: true }).catch(() => undefined);
}

/**
 * 在 Gateway 监听就绪后单次消费有效部署交接状态（CAS restarting -> verifying -> done 并原子清理）。
 * 过期或非 restarting 态直接安全清理退出，绝不重复触发发布或群内误报。
 */
export async function consumeDeployPendingOnStartup(input: {
  dataDirectoryPath: string;
  runningCommit?: string;
  buildVerification?: BuildVerificationStatus;
  currentPid?: number;
  now?: () => Date;
  onVerified: (
    record: DeployPendingRecord,
    meta: {
      commitMatched: boolean;
      runningCommit?: string;
      newPid: number;
      buildVerification?: BuildVerificationStatus;
    },
  ) => Promise<void>;
}): Promise<{
  consumed: boolean;
  reason: "none" | "not_restarting" | "expired" | "completed";
  record?: DeployPendingRecord;
}> {
  const nowFn = input.now ?? (() => new Date());
  const record = await readDeployPending(input.dataDirectoryPath);
  if (!record) {
    return { consumed: false, reason: "none" };
  }
  if (record.phase !== "restarting") {
    return { consumed: false, reason: "not_restarting", record };
  }

  const nowMs = nowFn().getTime();
  const expiresMs = Date.parse(record.expiresAt);
  if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) {
    // 超过 5 分钟 TTL 的过期交接单直接清理，不触发过时回执或二次重启
    await clearDeployPending(input.dataDirectoryPath);
    return { consumed: false, reason: "expired", record };
  }

  const newPid = input.currentPid ?? process.pid;
  const verifyingRecord: DeployPendingRecord = {
    ...record,
    phase: "verifying",
    newPid,
    ...(input.runningCommit ? { runningCommit: input.runningCommit } : {}),
  };
  await writeDeployPending(input.dataDirectoryPath, verifyingRecord);

  const stampValid = input.buildVerification === undefined || input.buildVerification === "verified";
  const commitMatched = Boolean(
    stampValid && input.runningCommit && commitShaMatches(record.targetCommit, input.runningCommit),
  );
  try {
    await input.onVerified(verifyingRecord, {
      commitMatched,
      ...(input.runningCommit ? { runningCommit: input.runningCommit } : {}),
      newPid,
      ...(input.buildVerification ? { buildVerification: input.buildVerification } : {}),
    });
  } finally {
    // 消费完立即原子移除 deploy-pending.json，防止下次启动重复消费
    await clearDeployPending(input.dataDirectoryPath);
  }

  return {
    consumed: true,
    reason: "completed",
    record: {
      ...verifyingRecord,
      phase: "done",
      completedAt: nowFn().toISOString(),
    },
  };
}
