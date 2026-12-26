const MAX_CDP_FRAME_BYTES = 16 * 1024 * 1024;
const DEFAULT_CDP_COMMAND_TIMEOUT_MS = 10_000;

export interface CdpEventMessage {
  method: string;
  params?: Record<string, unknown>;
  sessionId?: string;
}

export interface CdpTransport {
  send<T = Record<string, unknown>>(
    method: string,
    params?: Record<string, unknown>,
    sessionId?: string,
    timeoutMs?: number,
  ): Promise<T>;
  onEvent?(listener: (event: CdpEventMessage) => void): () => void;
  close(): Promise<void>;
}

interface PendingCommand {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * 零端口 Chrome `--remote-debugging-pipe` 原生 JSON-RPC 客户端：
 * - 基于 FD 3（父->Chrome 写入）与 FD 4（Chrome->父 读取）的 NUL (\0) 分帧协议；
 * - 原生按 `sessionId` 多路复用，零 TCP 端口暴露、零 Playwright 依赖；
 * - 单帧硬上限 16 MiB 防 OOM，超时与关闭自动清理全部挂起请求。
 */
export class CdpPipeClient implements CdpTransport {
  private nextId = 1;
  private closed = false;
  private readonly pending = new Map<number, PendingCommand>();
  private readonly eventListeners = new Set<(event: CdpEventMessage) => void>();
  private chunks: Buffer[] = [];
  private bufferedBytes = 0;

  constructor(
    private readonly writeStream: NodeJS.WritableStream,
    private readonly readStream: NodeJS.ReadableStream,
  ) {
    this.readStream.on("data", this.onData);
    this.readStream.once("end", this.onStreamClosed);
    this.readStream.once("close", this.onStreamClosed);
    this.readStream.on("error", this.onStreamClosed);
    this.writeStream.on("error", this.onStreamClosed);
  }

  onEvent(listener: (event: CdpEventMessage) => void): () => void {
    this.eventListeners.add(listener);
    return () => {
      this.eventListeners.delete(listener);
    };
  }

  async send<T = Record<string, unknown>>(
    method: string,
    params?: Record<string, unknown>,
    sessionId?: string,
    timeoutMs = DEFAULT_CDP_COMMAND_TIMEOUT_MS,
  ): Promise<T> {
    if (this.closed) {
      throw new Error("cdp_pipe_closed");
    }
    const id = this.nextId++;
    const payload = JSON.stringify({
      id,
      method,
      ...(params !== undefined ? { params } : {}),
      ...(sessionId ? { sessionId } : {}),
    });
    const frame = Buffer.concat([Buffer.from(payload, "utf8"), Buffer.from([0])]);
    return await new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`cdp_timeout:${method}`));
      }, Math.max(200, timeoutMs));
      timer.unref?.();
      this.pending.set(id, {
        resolve: (value) => resolve(value as T),
        reject,
        timer,
      });
      try {
        this.writeStream.write(frame);
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error instanceof Error ? error : new Error("cdp_write_failed"));
      }
    });
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.readStream.removeListener("data", this.onData);
    this.readStream.removeListener("end", this.onStreamClosed);
    this.readStream.removeListener("close", this.onStreamClosed);
    this.readStream.removeListener("error", this.onStreamClosed);
    this.writeStream.removeListener("error", this.onStreamClosed);
    this.chunks = [];
    this.bufferedBytes = 0;
    for (const [id, item] of this.pending.entries()) {
      clearTimeout(item.timer);
      item.reject(new Error("cdp_pipe_closed"));
      this.pending.delete(id);
    }
    this.eventListeners.clear();
  }

  private readonly onStreamClosed = (): void => {
    void this.close();
  };

  private readonly onData = (chunk: Buffer | string): void => {
    if (this.closed) return;
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, "utf8");
    let offset = 0;
    while (offset < buf.length) {
      const nulIndex = buf.indexOf(0, offset);
      if (nulIndex === -1) {
        const tail = offset === 0 ? buf : buf.subarray(offset);
        this.bufferedBytes += tail.length;
        if (this.bufferedBytes > MAX_CDP_FRAME_BYTES) {
          void this.close();
          return;
        }
        this.chunks.push(tail);
        return;
      }
      const slice = buf.subarray(offset, nulIndex);
      this.bufferedBytes += slice.length;
      if (this.bufferedBytes > MAX_CDP_FRAME_BYTES) {
        void this.close();
        return;
      }
      if (slice.length > 0) this.chunks.push(slice);
      const raw = Buffer.concat(this.chunks).toString("utf8");
      this.chunks = [];
      this.bufferedBytes = 0;
      offset = nulIndex + 1;
      if (raw.length > 0) {
        this.handleMessage(raw);
      }
    }
  };

  private handleMessage(raw: string): void {
    let msg: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
      msg = parsed as Record<string, unknown>;
    } catch {
      return;
    }

    if (typeof msg.id === "number") {
      const entry = this.pending.get(msg.id);
      if (!entry) return;
      clearTimeout(entry.timer);
      this.pending.delete(msg.id);
      if (msg.error && typeof msg.error === "object") {
        const errObj = msg.error as { code?: unknown; message?: unknown };
        entry.reject(new Error(`cdp_error:${String(errObj.code ?? "")}:${String(errObj.message ?? "unknown")}`));
      } else {
        entry.resolve(msg.result ?? {});
      }
      return;
    }

    if (typeof msg.method === "string" && this.eventListeners.size > 0) {
      const event: CdpEventMessage = {
        method: msg.method,
        ...(msg.params && typeof msg.params === "object" && !Array.isArray(msg.params)
          ? { params: msg.params as Record<string, unknown> }
          : {}),
        ...(typeof msg.sessionId === "string" ? { sessionId: msg.sessionId } : {}),
      };
      for (const listener of this.eventListeners) {
        try {
          listener(event);
        } catch {
          // 事件回调异常不阻断主管道
        }
      }
    }
  }
}
