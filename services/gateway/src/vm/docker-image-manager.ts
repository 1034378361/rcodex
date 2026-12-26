import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createWriteStream } from "node:fs";
import { lstat, mkdir, readdir, rm, statfs } from "node:fs/promises";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createDockerCli, type DockerCli } from "./docker-cli.js";
import {
  fetchSandboxImageManifest,
  fetchWithSsrfGuard,
  SANDBOX_ARCHIVE_MAX_BYTES,
  SandboxImageError,
  type DnsLookupFn,
  type SandboxArch,
} from "./docker-image-manifest.js";

const STALL_TIMEOUT_MS = 45_000;
const DOCKER_LOAD_TIMEOUT_MS = 5 * 60_000;
const PROGRESS_THROTTLE_MS = 250;
const MIN_FREE_DISK_BYTES = 700 * 1024 * 1024;
const STALE_PART_TTL_MS = 60 * 60 * 1000;
const SHA256_HEX_RE = /^[a-f0-9]{64}$/;
const DOCKER_IMAGE_RE = /^[A-Za-z0-9][A-Za-z0-9._/:@-]{0,255}$/;

export type ImagePullPhase =
  | "idle"
  | "fetching_manifest"
  | "downloading"
  | "verifying"
  | "loading"
  | "ready"
  | "cancelled"
  | "failed";

export interface ImagePullSnapshot {
  phase: ImagePullPhase;
  jobId?: string;
  imageTag?: string;
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
  speedBytesPerSec: number;
  etaSeconds?: number;
  startedAt?: string;
  finishedAt?: string;
  errorCode?: string;
  errorMessage?: string;
}

export interface StartSandboxPullInput {
  targetImage: string;
  manifestUrl?: string;
  archiveUrl?: string;
  expectedSha256?: string;
  imageTag?: string;
}

export interface DockerImageManagerOptions {
  dataDir: string;
  cli?: DockerCli;
  fetchImpl?: typeof fetch;
  dnsLookupImpl?: DnsLookupFn;
  arch?: SandboxArch;
  skipDiskSpaceCheck?: boolean;
}

const ACTIVE_PHASES = new Set<ImagePullPhase>(["fetching_manifest", "downloading", "verifying", "loading"]);

/**
 * R2 沙箱离线镜像按需拉取与清理状态机（WP PRD-33）：
 * - 单任务互斥锁 + O(1) 纯内存进度快照；
 * - 临时 `.part` 落在 `<dataDir>/computer-use/tmp/`（防爆 `/`），流式边下边算 `sha256`；
 * - 无论成功、失败或取消，`finally` 100% 删除临时包；
 * - 删除镜像前双重校验无运行中沙箱容器。
 */
export class DockerImageManager {
  readonly tmpDir: string;
  private readonly cli: DockerCli;
  private readonly fetchImpl?: typeof fetch;
  private readonly dnsLookupImpl?: DnsLookupFn;
  private readonly arch?: SandboxArch;
  private readonly skipDiskSpaceCheck: boolean;
  private snapshot: ImagePullSnapshot = {
    phase: "idle",
    downloadedBytes: 0,
    totalBytes: 0,
    percent: 0,
    speedBytesPerSec: 0,
  };
  private activeAbort?: AbortController;
  private activePromise?: Promise<void>;

  constructor(options: DockerImageManagerOptions) {
    this.tmpDir = path.join(path.resolve(options.dataDir), "computer-use", "tmp");
    this.cli = options.cli ?? createDockerCli();
    this.fetchImpl = options.fetchImpl;
    this.dnsLookupImpl = options.dnsLookupImpl;
    this.arch = options.arch;
    this.skipDiskSpaceCheck = options.skipDiskSpaceCheck === true;
  }

  /** O(1) 纯内存进度查询，0 Docker / 磁盘调用。 */
  getPullSnapshot(): ImagePullSnapshot {
    return { ...this.snapshot };
  }

  isPulling(): boolean {
    return ACTIVE_PHASES.has(this.snapshot.phase);
  }

  /** 等待当前拉取任务结束（供单测使用）。 */
  async waitForIdle(): Promise<void> {
    await this.activePromise;
  }

  private async cleanupStaleParts(): Promise<void> {
    const now = Date.now();
    const entries = await readdir(this.tmpDir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (!entry.name.endsWith(".tar.gz.part") || entry.isSymbolicLink() || !entry.isFile()) continue;
      const full = path.join(this.tmpDir, entry.name);
      const st = await lstat(full).catch(() => undefined);
      if (st && now - st.mtimeMs >= STALE_PART_TTL_MS) {
        await rm(full, { force: true }).catch(() => undefined);
      }
    }
  }

  private async checkDiskSpace(requiredArchiveBytes: number): Promise<void> {
    if (this.skipDiskSpaceCheck) return;
    try {
      const fsStat = await statfs(this.tmpDir);
      const freeBytes = Number(fsStat.bavail) * Number(fsStat.bsize);
      const needed = Math.max(Math.ceil(requiredArchiveBytes * 1.25), MIN_FREE_DISK_BYTES);
      if (Number.isFinite(freeBytes) && freeBytes < needed) {
        const neededMiB = Math.ceil(needed / (1024 * 1024));
        throw new SandboxImageError(
          "SANDBOX_DISK_LOW",
          `磁盘可用空间不足，至少需要约 ${neededMiB} MiB 可用空间才能导入沙箱镜像。`,
          507,
        );
      }
    } catch (err) {
      if (err instanceof SandboxImageError) throw err;
      // 部分虚拟文件系统不支持 statfs 时平滑跳过
    }
  }

  /** 启动异步拉取任务，立即返回初始进度快照（并发调用抛 409）。 */
  startPull(input: StartSandboxPullInput): ImagePullSnapshot {
    if (this.isPulling()) {
      throw new SandboxImageError(
        "SANDBOX_IMAGE_PULL_IN_PROGRESS",
        "已有沙箱镜像正在下载或导入中，请等待完成或先取消。",
        409,
        { pull: this.getPullSnapshot() },
      );
    }
    if (!DOCKER_IMAGE_RE.test(input.targetImage)) {
      throw new SandboxImageError("SANDBOX_IMAGE_INVALID", "目标镜像名称不合法。", 400);
    }
    if (input.archiveUrl && (!input.expectedSha256 || !SHA256_HEX_RE.test(input.expectedSha256.trim().toLowerCase()))) {
      throw new SandboxImageError("SANDBOX_SHA256_REQUIRED", "直接指定离线包地址时必须提供 64 位 SHA-256 校验值。", 400);
    }
    if (!input.archiveUrl && !input.manifestUrl) {
      throw new SandboxImageError("SANDBOX_MANIFEST_REQUIRED", "缺少镜像清单地址，请先在设置中配置。", 400);
    }

    const jobId = `pull_${randomBytes(6).toString("hex")}`;
    const controller = new AbortController();
    this.activeAbort = controller;
    this.snapshot = {
      phase: input.archiveUrl ? "downloading" : "fetching_manifest",
      jobId,
      imageTag: input.imageTag ?? input.targetImage,
      downloadedBytes: 0,
      totalBytes: 0,
      percent: 0,
      speedBytesPerSec: 0,
      startedAt: new Date().toISOString(),
    };

    const run = this.executePull(jobId, input, controller).finally(() => {
      if (this.activeAbort === controller) this.activeAbort = undefined;
      if (this.activePromise === run) this.activePromise = undefined;
    });
    this.activePromise = run;
    return this.getPullSnapshot();
  }

  cancelPull(): { cancelled: boolean; pull: ImagePullSnapshot } {
    if (!this.isPulling() || !this.activeAbort) {
      return { cancelled: false, pull: this.getPullSnapshot() };
    }
    this.activeAbort.abort(new Error("cancelled_by_user"));
    this.snapshot = {
      ...this.snapshot,
      phase: "cancelled",
      speedBytesPerSec: 0,
      etaSeconds: undefined,
      finishedAt: new Date().toISOString(),
      errorCode: "SANDBOX_PULL_CANCELLED",
      errorMessage: "已取消镜像下载并清理临时文件。",
    };
    return { cancelled: true, pull: this.getPullSnapshot() };
  }

  private async executePull(
    jobId: string,
    input: StartSandboxPullInput,
    controller: AbortController,
  ): Promise<void> {
    const signal = controller.signal;
    const partPath = path.join(this.tmpDir, `sandbox-${jobId}.tar.gz.part`);

    try {
      await mkdir(this.tmpDir, { recursive: true, mode: 0o700 });
      await this.cleanupStaleParts();

      let archiveUrl = input.archiveUrl?.trim() ?? "";
      let expectedSha256 = input.expectedSha256?.trim().toLowerCase() ?? "";
      let manifestImageTag = input.imageTag?.trim() || input.targetImage;
      let expectedSizeBytes = 0;

      if (!archiveUrl) {
        this.snapshot = { ...this.snapshot, phase: "fetching_manifest" };
        const fetched = await fetchSandboxImageManifest(input.manifestUrl!, {
          arch: this.arch,
          signal,
          fetchImpl: this.fetchImpl,
          dnsLookupImpl: this.dnsLookupImpl,
        });
        archiveUrl = fetched.artifact.url;
        expectedSha256 = fetched.artifact.sha256;
        expectedSizeBytes = fetched.artifact.sizeBytes;
        manifestImageTag = fetched.manifest.imageTag;
      }

      if (signal.aborted) throw new Error("cancelled_by_user");
      await this.checkDiskSpace(expectedSizeBytes);

      this.snapshot = {
        ...this.snapshot,
        phase: "downloading",
        imageTag: manifestImageTag,
        totalBytes: expectedSizeBytes,
      };

      const resp = await fetchWithSsrfGuard(archiveUrl, {
        signal,
        fetchImpl: this.fetchImpl,
        dnsLookupImpl: this.dnsLookupImpl,
      });
      if (!resp.ok || !resp.body) {
        throw new SandboxImageError("SANDBOX_FETCH_FAILED", `下载沙箱镜像包失败（HTTP ${resp.status}）。`, 502);
      }

      const contentLength = Number(resp.headers.get("content-length") ?? 0);
      const totalBytes = Number.isFinite(contentLength) && contentLength > 0 ? contentLength : expectedSizeBytes;
      if (totalBytes > SANDBOX_ARCHIVE_MAX_BYTES) {
        throw new SandboxImageError("SANDBOX_ARCHIVE_TOO_LARGE", "镜像安装包超过 2 GiB 安全上限。", 413);
      }
      this.snapshot = { ...this.snapshot, totalBytes };

      const hash = createHash("sha256");
      let downloadedBytes = 0;
      let lastReportMs = Date.now();
      let lastWindowMs = lastReportMs;
      let lastWindowBytes = 0;
      let stallTimer: NodeJS.Timeout | undefined;

      const resetStall = () => {
        if (stallTimer) clearTimeout(stallTimer);
        stallTimer = setTimeout(() => {
          controller.abort(new SandboxImageError("SANDBOX_DOWNLOAD_STALLED", "下载长时间无响应，已自动中止。", 504));
        }, STALL_TIMEOUT_MS);
        stallTimer.unref();
      };
      resetStall();

      const meter = new Transform({
        transform: (chunk: Buffer, _enc, cb) => {
          resetStall();
          downloadedBytes += chunk.byteLength;
          if (downloadedBytes > SANDBOX_ARCHIVE_MAX_BYTES) {
            cb(new SandboxImageError("SANDBOX_ARCHIVE_TOO_LARGE", "镜像安装包超过 2 GiB 安全上限。", 413));
            return;
          }
          hash.update(chunk);
          const now = Date.now();
          if (now - lastReportMs >= PROGRESS_THROTTLE_MS) {
            const elapsedSec = Math.max(0.2, (now - lastWindowMs) / 1000);
            const speed = Math.round((downloadedBytes - lastWindowBytes) / elapsedSec);
            if (now - lastWindowMs >= 1000) {
              lastWindowMs = now;
              lastWindowBytes = downloadedBytes;
            }
            lastReportMs = now;
            const percent = totalBytes > 0 ? Math.min(99, Math.round((downloadedBytes / totalBytes) * 100)) : 0;
            const etaSeconds = totalBytes > 0 && speed > 0
              ? Math.max(0, Math.ceil((totalBytes - downloadedBytes) / speed))
              : undefined;
            this.snapshot = {
              ...this.snapshot,
              downloadedBytes,
              totalBytes,
              percent,
              speedBytesPerSec: Math.max(0, speed),
              ...(etaSeconds !== undefined ? { etaSeconds } : {}),
            };
          }
          cb(null, chunk);
        },
      });

      const writeStream = createWriteStream(partPath, { flags: "wx", mode: 0o600 });
      const webReadable = Readable.fromWeb(resp.body as unknown as import("node:stream/web").ReadableStream);
      try {
        await pipeline(webReadable, meter, writeStream, { signal });
      } finally {
        if (stallTimer) clearTimeout(stallTimer);
      }

      if (signal.aborted) throw new Error("cancelled_by_user");
      this.snapshot = {
        ...this.snapshot,
        phase: "verifying",
        downloadedBytes,
        totalBytes: totalBytes || downloadedBytes,
        percent: 100,
        speedBytesPerSec: 0,
        etaSeconds: 0,
      };

      const actualSha = hash.digest("hex");
      const shaMatches =
        actualSha.length === expectedSha256.length
        && timingSafeEqual(Buffer.from(actualSha, "utf8"), Buffer.from(expectedSha256, "utf8"));
      if (!shaMatches) {
        throw new SandboxImageError("SANDBOX_SHA256_MISMATCH", "镜像包完整性校验（SHA-256）失败，已删除损坏文件。", 502);
      }

      this.snapshot = { ...this.snapshot, phase: "loading" };
      const loadRes = await this.cli.run(["load", "-i", partPath], {
        timeoutMs: DOCKER_LOAD_TIMEOUT_MS,
        signal,
      });
      if (loadRes.exitCode !== 0 || loadRes.timedOut) {
        throw new SandboxImageError("SANDBOX_DOCKER_LOAD_FAILED", "导入镜像到本机 Docker 失败，请检查 Docker 服务状态与磁盘空间。", 500);
      }

      // 校验目标 Tag 是否在位；若仅导入了版本化 Tag，自动对齐 targetImage
      const inspectTarget = await this.cli.run(["image", "inspect", input.targetImage, "--format", "{{.Id}}"], { timeoutMs: 5_000 });
      if (inspectTarget.exitCode !== 0 && manifestImageTag !== input.targetImage) {
        const tagRes = await this.cli.run(["tag", manifestImageTag, input.targetImage], { timeoutMs: 5_000 });
        if (tagRes.exitCode !== 0) {
          throw new SandboxImageError("SANDBOX_DOCKER_LOAD_FAILED", "导入镜像后对齐标签失败。", 500);
        }
      }

      this.snapshot = {
        ...this.snapshot,
        phase: "ready",
        percent: 100,
        speedBytesPerSec: 0,
        etaSeconds: 0,
        finishedAt: new Date().toISOString(),
        errorCode: undefined,
        errorMessage: undefined,
      };
    } catch (error) {
      if (signal.aborted && (this.snapshot.phase === "cancelled" || (error instanceof Error && error.message === "cancelled_by_user"))) {
        this.snapshot = {
          ...this.snapshot,
          phase: "cancelled",
          speedBytesPerSec: 0,
          etaSeconds: undefined,
          finishedAt: new Date().toISOString(),
          errorCode: "SANDBOX_PULL_CANCELLED",
          errorMessage: "已取消镜像下载并清理临时文件。",
        };
      } else {
        const reason = signal.aborted && signal.reason instanceof SandboxImageError
          ? signal.reason
          : error;
        const code = reason instanceof SandboxImageError ? reason.code : "SANDBOX_PULL_FAILED";
        const message = reason instanceof SandboxImageError
          ? reason.message
          : "沙箱镜像拉取失败，请检查网络连接后重试。";
        this.snapshot = {
          ...this.snapshot,
          phase: "failed",
          speedBytesPerSec: 0,
          etaSeconds: undefined,
          finishedAt: new Date().toISOString(),
          errorCode: code,
          errorMessage: message,
        };
      }
    } finally {
      // 无论成功、失败或取消，100% 删除临时 .part 文件
      await rm(partPath, { force: true }).catch(() => undefined);
    }
  }

  /** 安全删除本地受管沙箱镜像（双重校验无活跃容器，绝不触碰其他镜像）。 */
  async removeImage(
    targetImage: string,
    activeSessionCount: number,
  ): Promise<{ removed: boolean; image: string; reclaimedBytes: number }> {
    if (this.isPulling()) {
      throw new SandboxImageError("SANDBOX_IMAGE_PULL_IN_PROGRESS", "镜像正在下载或导入中，请先取消后再清理。", 409);
    }
    if (!DOCKER_IMAGE_RE.test(targetImage)) {
      throw new SandboxImageError("SANDBOX_IMAGE_INVALID", "目标镜像名称不合法。", 400);
    }
    if (activeSessionCount > 0) {
      throw new SandboxImageError("SANDBOX_CONTAINERS_RUNNING", "当前有隔离浏览器会话运行中，请先停止会话后再清理镜像。", 409);
    }
    // 无活跃会话时，先安全移除处于空闲/暂停/停止态的 shared-pool 共享池容器，防止镜像被其占用触发 409 死锁
    const sharedPs = await this.cli.run(["ps", "-aq", "--filter", "label=rcodex.role=shared-pool"], { timeoutMs: 5_000 });
    if (sharedPs.exitCode === 0 && sharedPs.stdout.trim()) {
      for (const cid of sharedPs.stdout.split(/\s+/).map((s) => s.trim()).filter((s) => /^[a-f0-9]{12,64}$/i.test(s))) {
        await this.cli.run(["rm", "-f", cid], { timeoutMs: 8_000 }).catch(() => undefined);
      }
    }
    const psRes = await this.cli.run(["ps", "-q", "--filter", "label=rcodex.managed=true"], { timeoutMs: 5_000 });
    if (psRes.exitCode === 0 && psRes.stdout.trim()) {
      throw new SandboxImageError("SANDBOX_CONTAINERS_RUNNING", "检测到宿主机仍有受管沙箱容器在运行，请先停止后再清理镜像。", 409);
    }

    const inspectRes = await this.cli.run(["image", "inspect", targetImage, "--format", "{{.Size}}"], { timeoutMs: 5_000 });
    if (inspectRes.exitCode !== 0) {
      return { removed: false, image: targetImage, reclaimedBytes: 0 };
    }
    const sizeBytes = Number(inspectRes.stdout.trim());
    const rmRes = await this.cli.run(["image", "rm", targetImage], { timeoutMs: 15_000 });
    if (rmRes.exitCode !== 0) {
      throw new SandboxImageError("SANDBOX_IMAGE_REMOVE_FAILED", "清理本地沙箱镜像失败，可能仍被其他容器占用。", 409);
    }
    if (this.snapshot.phase === "ready") {
      this.snapshot = { phase: "idle", downloadedBytes: 0, totalBytes: 0, percent: 0, speedBytesPerSec: 0 };
    }
    return {
      removed: true,
      image: targetImage,
      reclaimedBytes: Number.isFinite(sizeBytes) && sizeBytes > 0 ? sizeBytes : 0,
    };
  }
}
