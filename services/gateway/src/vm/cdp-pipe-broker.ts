import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { CdpPipeClient, type CdpTransport } from "./cdp-pipe-client.js";

export const DEFAULT_CDP_BROKER_DIR = "/tmp/rcodex-cdp-broker";
export const DEFAULT_CDP_BROKER_SOCKET_PATH = "/tmp/rcodex-cdp-broker/broker.sock";
export const DEFAULT_CDP_BROKER_TOKEN_PATH = "/tmp/rcodex-cdp-broker/broker.token";
const MAX_UDS_LINE_BYTES = 8 * 1024 * 1024;
const MAX_CONCURRENT_BROKER_CLIENTS = 16;
const UNAUTH_CLIENT_TIMEOUT_MS = 3_000;
const BROKER_SHUTDOWN_GRACE_MS = 3_500;
const CHROME_DISK_CACHE_SIZE_BYTES = 128 * 1024 * 1024;

export interface CdpPipeBrokerOptions {
  socketPath?: string;
  tokenPath?: string;
  browserBinary: string;
  profileDir: string;
  initialUrl?: string;
  allowNoSandbox?: boolean;
  env?: NodeJS.ProcessEnv;
  /** 可选注入自定义 CdpTransport（单测免拉真实 Chromium）。 */
  customTransport?: CdpTransport;
}

export interface RunningCdpPipeBroker {
  socketPath: string;
  tokenPath: string;
  token: string;
  stop: () => Promise<void>;
}

function safeTokenEqual(actual: string, expected: string): boolean {
  const a = Buffer.from(actual, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * 共享常驻模式 UDS Pipe Broker：
 * - 独占持有 Chromium 与 FD 3/4 `--remote-debugging-pipe` 匿名管道（严禁 TCP 调试端口与 `--enable-automation`）；
 * - 通过容器内 0600 UDS + 32B 随机 Token 握手，供多轮短命 `--stdio` 秒级接管并按 CDP `sessionId` 多路复用；
 * - 收到 SIGTERM 时向 Chromium 发 SIGTERM 等待最多 3.5s 刷盘，清理 socket/token 后优雅退出。
 */
export async function startCdpPipeBroker(options: CdpPipeBrokerOptions): Promise<RunningCdpPipeBroker> {
  const socketPath = options.socketPath ?? DEFAULT_CDP_BROKER_SOCKET_PATH;
  const tokenPath = options.tokenPath ?? DEFAULT_CDP_BROKER_TOKEN_PATH;
  const token = randomBytes(32).toString("hex");

  // 预创建 0700 专用目录，并在 listen 期间收紧 umask(0o177) 彻底消除 listen->chmod 毫秒级权限暴露窗。
  await mkdir(path.dirname(socketPath), { recursive: true, mode: 0o700 });
  await chmod(path.dirname(socketPath), 0o700).catch(() => undefined);
  await mkdir(path.dirname(tokenPath), { recursive: true, mode: 0o700 });
  await chmod(path.dirname(tokenPath), 0o700).catch(() => undefined);
  await rm(socketPath, { force: true }).catch(() => undefined);
  await writeFile(tokenPath, token, { mode: 0o600 });
  await chmod(tokenPath, 0o600).catch(() => undefined);

  let chromeChild: ChildProcess | undefined;
  let pipeClient: CdpTransport;

  if (options.customTransport) {
    pipeClient = options.customTransport;
  } else {
    const args = [
      `--user-data-dir=${options.profileDir}`,
      `--disk-cache-size=${CHROME_DISK_CACHE_SIZE_BYTES}`,
      "--remote-debugging-pipe",
      ...(options.allowNoSandbox ? ["--no-sandbox"] : []),
      "--window-position=0,0",
      "--window-size=1280,900",
      "--start-maximized",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-sync",
      "--password-store=basic",
      "--use-mock-keychain",
      "--disable-blink-features=AutomationControlled",
      options.initialUrl || "about:blank",
    ];
    chromeChild = spawn(options.browserBinary, args, {
      stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"],
      shell: false,
      env: options.env ?? process.env,
      detached: false,
    });
    await new Promise<void>((resolve, reject) => {
      chromeChild!.once("spawn", () => resolve());
      chromeChild!.once("error", (err) => reject(err));
    });
    const fd3 = chromeChild.stdio[3] as NodeJS.WritableStream | null | undefined;
    const fd4 = chromeChild.stdio[4] as NodeJS.ReadableStream | null | undefined;
    if (!fd3 || !fd4) {
      chromeChild.kill("SIGKILL");
      throw new Error("cdp_pipe_fds_unavailable");
    }
    pipeClient = new CdpPipeClient(fd3, fd4);
  }

  const sockets = new Set<net.Socket>();
  const server = net.createServer((socket) => {
    if (sockets.size >= MAX_CONCURRENT_BROKER_CLIENTS) {
      socket.destroy();
      return;
    }
    sockets.add(socket);
    let authenticated = false;
    let buffer = "";
    let lineQueue: Promise<void> = Promise.resolve();
    const authTimer = setTimeout(() => {
      if (!authenticated && !socket.destroyed) socket.destroy();
    }, UNAUTH_CLIENT_TIMEOUT_MS);
    authTimer.unref?.();

    socket.on("close", () => {
      clearTimeout(authTimer);
      sockets.delete(socket);
    });
    socket.on("error", () => {
      clearTimeout(authTimer);
      sockets.delete(socket);
      socket.destroy();
    });

    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      if (Buffer.byteLength(buffer, "utf8") > MAX_UDS_LINE_BYTES) {
        socket.destroy();
        return;
      }
      let idx = buffer.indexOf("\n");
      while (idx !== -1) {
        const line = buffer.slice(0, idx).trim();
        buffer = buffer.slice(idx + 1);
        idx = buffer.indexOf("\n");
        if (!line) continue;
        // 同一 socket 收到的数据行严格串行处理，杜绝首帧 auth 未完成前后续指令竞态穿透。
        lineQueue = lineQueue.then(() =>
          handleClientLine(socket, line, () => authenticated, () => {
            authenticated = true;
            clearTimeout(authTimer);
          }),
        );
      }
    });
  });

  async function handleClientLine(
    socket: net.Socket,
    line: string,
    isAuthed: () => boolean,
    markAuthed: () => void,
  ): Promise<void> {
    let msg: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(line);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        socket.destroy();
        return;
      }
      msg = parsed as Record<string, unknown>;
    } catch {
      socket.destroy();
      return;
    }

    if (!isAuthed()) {
      if (msg.type !== "auth" || typeof msg.token !== "string" || !safeTokenEqual(msg.token, token)) {
        socket.end(JSON.stringify({ type: "auth", ok: false, error: "unauthorized" }) + "\n", () => {
          socket.destroy();
        });
        return;
      }
      markAuthed();
      socket.write(JSON.stringify({ type: "auth", ok: true }) + "\n");
      return;
    }

    if (msg.type === "cdp" && typeof msg.reqId === "number" && typeof msg.method === "string") {
      const reqId = msg.reqId;
      const params = msg.params && typeof msg.params === "object" && !Array.isArray(msg.params)
        ? (msg.params as Record<string, unknown>)
        : undefined;
      const cdpSessionId = typeof msg.cdpSessionId === "string" ? msg.cdpSessionId : undefined;
      const timeoutMs = typeof msg.timeoutMs === "number" && Number.isFinite(msg.timeoutMs)
        ? Math.min(30_000, Math.max(200, Math.round(msg.timeoutMs)))
        : undefined;
      try {
        const result = await pipeClient.send(msg.method, params, cdpSessionId, timeoutMs);
        if (!socket.destroyed) {
          socket.write(JSON.stringify({ type: "res", reqId, ok: true, result }) + "\n");
        }
      } catch (error) {
        if (!socket.destroyed) {
          socket.write(JSON.stringify({
            type: "res",
            reqId,
            ok: false,
            error: error instanceof Error ? error.message : "cdp_failed",
          }) + "\n");
        }
      }
    }
  }

  const prevUmask = process.umask(0o177);
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(socketPath, () => {
        server.removeListener("error", reject);
        resolve();
      });
    });
  } finally {
    process.umask(prevUmask);
  }
  await chmod(socketPath, 0o600).catch(() => undefined);

  let stopped = false;
  const stop = async (): Promise<void> => {
    if (stopped) return;
    stopped = true;
    for (const s of sockets) s.destroy();
    sockets.clear();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await pipeClient.close().catch(() => undefined);
    if (chromeChild && chromeChild.exitCode === null && chromeChild.signalCode === null) {
      await new Promise<void>((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          resolve();
        };
        chromeChild!.once("close", finish);
        try { chromeChild!.kill("SIGTERM"); } catch { finish(); }
        const timer = setTimeout(() => {
          try { chromeChild!.kill("SIGKILL"); } catch { /* 忽略 */ }
          finish();
        }, BROKER_SHUTDOWN_GRACE_MS);
        timer.unref?.();
      });
    }
    await rm(socketPath, { force: true }).catch(() => undefined);
    await rm(tokenPath, { force: true }).catch(() => undefined);
  };

  chromeChild?.once("close", () => {
    void stop();
  });

  return { socketPath, tokenPath, token, stop };
}

/** 连接常驻 `--cdp-broker` 的轻量 UDS 客户端，实现统一 `CdpTransport` 接口。 */
export class CdpBrokerClient implements CdpTransport {
  private nextReqId = 1;
  private closed = false;
  private buffer = "";
  private readonly pending = new Map<number, {
    resolve: (value: unknown) => void;
    reject: (err: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }>();

  private constructor(private readonly socket: net.Socket) {
    socket.on("data", this.onData);
    socket.once("close", this.onClosed);
    socket.on("error", this.onClosed);
  }

  static async connect(
    socketPath = DEFAULT_CDP_BROKER_SOCKET_PATH,
    tokenPath = DEFAULT_CDP_BROKER_TOKEN_PATH,
    timeoutMs = 3_000,
  ): Promise<CdpBrokerClient> {
    const token = (await readFile(tokenPath, "utf8")).trim();
    if (!token) throw new Error("cdp_broker_token_empty");

    const socket = await new Promise<net.Socket>((resolve, reject) => {
      const conn = net.createConnection(socketPath);
      const timer = setTimeout(() => {
        conn.destroy();
        reject(new Error("cdp_broker_connect_timeout"));
      }, timeoutMs);
      conn.once("connect", () => {
        clearTimeout(timer);
        resolve(conn);
      });
      conn.once("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });

    await new Promise<void>((resolve, reject) => {
      let authBuf = "";
      const timer = setTimeout(() => {
        socket.destroy();
        reject(new Error("cdp_broker_auth_timeout"));
      }, timeoutMs);
      const onData = (chunk: Buffer) => {
        authBuf += chunk.toString("utf8");
        const nl = authBuf.indexOf("\n");
        if (nl === -1) return;
        socket.removeListener("data", onData);
        clearTimeout(timer);
        try {
          const res = JSON.parse(authBuf.slice(0, nl)) as { ok?: boolean };
          if (res.ok === true) resolve();
          else {
            socket.destroy();
            reject(new Error("cdp_broker_auth_rejected"));
          }
        } catch {
          socket.destroy();
          reject(new Error("cdp_broker_auth_invalid"));
        }
      };
      socket.on("data", onData);
      socket.once("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
      socket.write(JSON.stringify({ type: "auth", token }) + "\n");
    });

    return new CdpBrokerClient(socket);
  }

  async send<T = Record<string, unknown>>(
    method: string,
    params?: Record<string, unknown>,
    sessionId?: string,
    timeoutMs = 10_000,
  ): Promise<T> {
    if (this.closed) throw new Error("cdp_broker_client_closed");
    const reqId = this.nextReqId++;
    const line = JSON.stringify({
      type: "cdp",
      reqId,
      method,
      ...(params !== undefined ? { params } : {}),
      ...(sessionId ? { cdpSessionId: sessionId } : {}),
      timeoutMs,
    }) + "\n";

    return await new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(reqId);
        reject(new Error(`cdp_broker_timeout:${method}`));
      }, Math.max(200, timeoutMs));
      timer.unref?.();
      this.pending.set(reqId, {
        resolve: (value) => resolve(value as T),
        reject,
        timer,
      });
      try {
        this.socket.write(line);
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(reqId);
        reject(err instanceof Error ? err : new Error("cdp_broker_write_failed"));
      }
    });
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.socket.removeListener("data", this.onData);
    this.socket.removeListener("close", this.onClosed);
    this.socket.removeListener("error", this.onClosed);
    this.socket.destroy();
    for (const [id, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(new Error("cdp_broker_client_closed"));
      this.pending.delete(id);
    }
  }

  private readonly onClosed = (): void => {
    void this.close();
  };

  private readonly onData = (chunk: Buffer): void => {
    this.buffer += chunk.toString("utf8");
    if (Buffer.byteLength(this.buffer, "utf8") > MAX_UDS_LINE_BYTES) {
      void this.close();
      return;
    }
    let nl = this.buffer.indexOf("\n");
    while (nl !== -1) {
      const line = this.buffer.slice(0, nl).trim();
      this.buffer = this.buffer.slice(nl + 1);
      nl = this.buffer.indexOf("\n");
      if (!line) continue;
      try {
        const msg = JSON.parse(line) as { type?: string; reqId?: number; ok?: boolean; result?: unknown; error?: string };
        if (msg.type === "res" && typeof msg.reqId === "number") {
          const entry = this.pending.get(msg.reqId);
          if (!entry) continue;
          clearTimeout(entry.timer);
          this.pending.delete(msg.reqId);
          if (msg.ok) entry.resolve(msg.result ?? {});
          else entry.reject(new Error(msg.error || "cdp_broker_error"));
        }
      } catch {
        // 忽略非法帧
      }
    }
  };
}
