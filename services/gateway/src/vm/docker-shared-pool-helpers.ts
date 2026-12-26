import { chmod, lstat, mkdir, realpath, rm } from "node:fs/promises";
import path from "node:path";
import { ComputerUseError } from "../computer-use/computer-use-errors.js";
import type { DockerCli } from "./docker-cli.js";

export const SHARED_CONTAINER_NAME = "rcodex-shared-default";
export const SHARED_SOCKET_SUBDIR = "shared-default";

export interface ActiveSharedLease {
  vmId: string;
  sessionId: string;
  ownerId: string;
  taskBotId?: string;
  acquiredAt: string;
}

export interface SharedPoolContainerState {
  containerName: string;
  socketHostDir: string;
  vncSocketPath: string;
  readyFilePath: string;
  userSpec: string;
  containerStatus: "created" | "running" | "paused" | "stopped";
}

export async function ensureSafeSandboxDir(dirPath: string, mode = 0o700): Promise<string> {
  const resolved = path.resolve(dirPath);
  await mkdir(resolved, { recursive: true, mode });
  await chmod(resolved, mode).catch(() => undefined);
  const st = await lstat(resolved);
  if (st.isSymbolicLink() || !st.isDirectory()) {
    throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
  }
  return await realpath(resolved);
}

/**
 * 优雅停止共享容器内的常驻 Chromium 以便 Cookie/SQLite 完整刷盘，再停止容器。
 * - 若容器当前处于 paused 态，先 unpause 再发优雅停机信号；
 * - 绝不抛错阻断清理主流程。
 */
export async function gracefulStopSharedContainer(
  cli: DockerCli,
  containerName: string,
  currentStatus?: SharedPoolContainerState["containerStatus"],
): Promise<void> {
  if (currentStatus === "paused") {
    await cli.run(["unpause", containerName], { timeoutMs: 5_000 }).catch(() => undefined);
  }
  // 尽力向容器内 --cdp-broker 与 Chromium 发 SIGTERM 刷盘，随后以 stop -t 4 等待进程优雅退出
  await cli.run(["exec", containerName, "pkill", "-TERM", "-f", "cdp-broker"], { timeoutMs: 2_000 }).catch(() => undefined);
  await cli.run(["exec", containerName, "pkill", "-TERM", "-f", "chromium|chrome"], { timeoutMs: 3_000 }).catch(() => undefined);
  await cli.run(["stop", "-t", "4", containerName], { timeoutMs: 10_000 }).catch(() => undefined);
}

/** 优雅停机并移除共享池容器及对应临时 socket 目录（宿主机 profiles/shared-default 永久保留）。 */
export async function gracefulRemoveSharedContainer(
  cli: DockerCli,
  containerName: string,
  socketHostDir?: string,
  currentStatus?: SharedPoolContainerState["containerStatus"],
): Promise<void> {
  await gracefulStopSharedContainer(cli, containerName, currentStatus);
  await cli.run(["rm", "-f", containerName], { timeoutMs: 8_000 }).catch(() => undefined);
  if (socketHostDir) {
    await rm(socketHostDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
