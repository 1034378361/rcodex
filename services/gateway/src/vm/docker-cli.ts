import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";

export interface DockerCliResult {
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

export interface DockerCliRunOptions {
  timeoutMs?: number;
  maxOutputBytes?: number;
  signal?: AbortSignal;
}

export type DockerSpawnFn = (
  command: string,
  args: readonly string[],
  options: { stdio: "pipe"; shell: false },
) => ChildProcessWithoutNullStreams;

export interface DockerCli {
  readonly binary: string;
  run(args: readonly string[], options?: DockerCliRunOptions): Promise<DockerCliResult>;
  spawnInteractive(args: readonly string[]): ChildProcessWithoutNullStreams;
}

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_OUTPUT_BYTES = 256 * 1024;
const SAFE_BINARY_RE = /^\/[A-Za-z0-9_./-]+$/;

function defaultSpawn(
  command: string,
  args: readonly string[],
  options: { stdio: "pipe"; shell: false },
): ChildProcessWithoutNullStreams {
  return spawn(command, [...args], options);
}

/**
 * 零 shell 拼接的 Docker CLI 安全封装：
 * - 强制 shell: false 与参数数组传递，物理杜绝命令注入；
 * - 统一超时强杀与 stdout/stderr 字节上限防内存膨胀。
 */
export function createDockerCli(options?: {
  binary?: string;
  spawnImpl?: DockerSpawnFn;
}): DockerCli {
  const binary = options?.binary?.trim() || "/usr/bin/docker";
  if (!SAFE_BINARY_RE.test(binary)) {
    throw new Error("docker_cli_binary_invalid");
  }
  const spawnImpl = options?.spawnImpl ?? defaultSpawn;

  return {
    binary,
    spawnInteractive(args: readonly string[]): ChildProcessWithoutNullStreams {
      return spawnImpl(binary, args, { stdio: "pipe", shell: false });
    },
    async run(args: readonly string[], runOptions?: DockerCliRunOptions): Promise<DockerCliResult> {
      const timeoutMs = Math.max(200, runOptions?.timeoutMs ?? DEFAULT_TIMEOUT_MS);
      const maxBytes = Math.max(1024, runOptions?.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES);

      return await new Promise<DockerCliResult>((resolve) => {
        let settled = false;
        let timedOut = false;
        const outChunks: Buffer[] = [];
        const errChunks: Buffer[] = [];
        let outBytes = 0;
        let errBytes = 0;

        let child: ChildProcessWithoutNullStreams;
        try {
          child = spawnImpl(binary, args, { stdio: "pipe", shell: false });
        } catch (error) {
          resolve({
            exitCode: -1,
            signal: null,
            stdout: "",
            stderr: error instanceof Error ? error.message : "spawn_failed",
            timedOut: false,
          });
          return;
        }

        const finish = (exitCode: number | null, signal: NodeJS.Signals | null) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          runOptions?.signal?.removeEventListener("abort", onAbort);
          resolve({
            exitCode,
            signal,
            stdout: Buffer.concat(outChunks).toString("utf8"),
            stderr: Buffer.concat(errChunks).toString("utf8"),
            timedOut,
          });
        };

        const killChild = () => {
          try { child.kill("SIGKILL"); } catch { /* 忽略已退出错误 */ }
        };

        const onAbort = () => {
          timedOut = true;
          killChild();
          finish(null, "SIGKILL");
        };

        if (runOptions?.signal?.aborted) {
          onAbort();
          return;
        }
        runOptions?.signal?.addEventListener("abort", onAbort, { once: true });

        const timer = setTimeout(() => {
          timedOut = true;
          killChild();
          finish(null, "SIGKILL");
        }, timeoutMs);
        timer.unref();

        child.stdin.end();
        child.stdout.on("data", (chunk: Buffer) => {
          if (outBytes >= maxBytes) return;
          const take = chunk.subarray(0, maxBytes - outBytes);
          outChunks.push(take);
          outBytes += take.byteLength;
        });
        child.stderr.on("data", (chunk: Buffer) => {
          if (errBytes >= maxBytes) return;
          const take = chunk.subarray(0, maxBytes - errBytes);
          errChunks.push(take);
          errBytes += take.byteLength;
        });
        child.once("error", (err) => {
          errChunks.push(Buffer.from(err.message));
          finish(-1, null);
        });
        child.once("close", (code, signal) => finish(code, signal));
      });
    },
  };
}
