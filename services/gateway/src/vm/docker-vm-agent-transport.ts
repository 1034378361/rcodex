import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { parseComputerAction, record, validComputerId, type ComputerAction } from "../computer-use/computer-action.js";
import { ComputerUseError } from "../computer-use/computer-use-errors.js";
import { VM_AGENT_MAX_MESSAGE_BYTES } from "./agent-protocol.js";
import { parseBrowserSemanticCommand, type BrowserSemanticCommand, type BrowserSemanticResult } from "./guest-cdp-semantic.js";
import { createDockerCli, type DockerCli } from "./docker-cli.js";
import type { VmAgentTransport } from "./vm-agent-client.js";
import { PERSISTENT_SPACE_ID_RE } from "./vm-runtime.js";

const CONTAINER_NAME_RE = /^rcodex-(?:sbx_[a-f0-9]{16}|shared-default)$/;
const USER_SPEC_RE = /^\d{1,7}:\d{1,7}$/;
const INITIAL_URL_RE = /^https?:\/\/[A-Za-z0-9.-]{1,253}(?::\d{1,5})?(?:[/?#][^\r\n]*)?$/;
const CLOSE_GRACE_MS = 1_500;
const failed = () => new ComputerUseError("COMPUTER_USE_VM_FAILED");

export interface DockerVmAgentTransportOptions {
  containerName: string;
  sessionId: string;
  userSpec?: string;
  guestScriptPath?: string;
  initialUrl?: string;
  persistentBrowserSpaceId?: string;
  sharedPersistBrowser?: boolean;
  incognito?: boolean;
  cli?: DockerCli;
  closeGraceMs?: number;
}

/**
 * Docker 轻量沙箱 Agent Stdio 传输层（kind: "docker-stdio"）：
 * - 通过 `docker exec -i` 直连容器内 `/usr/local/libexec/rcodex-guest.cjs --stdio`；
 * - 严格复用 `bind\n` 后直接以 `seq: 1` 发 `health` 的握手契约（解决 D-07，绝不等待 bind-ack）；
 * - 关闭时先关闭 stdin 等待 1.5s 让 Chrome 正常刷盘保存 Cookie/Profile，超时再 SIGKILL。
 */
export class DockerVmAgentTransport implements VmAgentTransport {
  readonly kind = "docker-stdio" as const;
  private readonly cli: DockerCli;
  private readonly loss = new AbortController();
  readonly disconnected = this.loss.signal;
  private readonly token = randomBytes(32).toString("base64url");
  private readonly expiresAt = Date.now() + 1_800_000;
  private readonly closeGraceMs: number;
  private child?: ChildProcessWithoutNullStreams;
  private pending?: (value: unknown) => void;
  private busy = false;
  private closed = false;
  private seq = 0;
  private chunks: Buffer[] = [];
  private size = 0;

  constructor(private readonly options: DockerVmAgentTransportOptions) {
    const { containerName, sessionId, userSpec, initialUrl, persistentBrowserSpaceId, incognito } = options;
    if (
      !CONTAINER_NAME_RE.test(containerName)
      || !validComputerId(sessionId)
      || (userSpec !== undefined && !USER_SPEC_RE.test(userSpec))
      || (initialUrl !== undefined && (initialUrl.length > 2048 || !INITIAL_URL_RE.test(initialUrl)))
      || (persistentBrowserSpaceId !== undefined && !PERSISTENT_SPACE_ID_RE.test(persistentBrowserSpaceId))
      || (incognito !== undefined && typeof incognito !== "boolean")
    ) {
      throw new ComputerUseError("COMPUTER_USE_UNAVAILABLE");
    }
    this.cli = options.cli ?? createDockerCli();
    this.closeGraceMs = Math.max(50, options.closeGraceMs ?? CLOSE_GRACE_MS);
  }

  async health(signal: AbortSignal): Promise<boolean> {
    const result = await this.call(signal);
    return (
      record(result)
      && result.ready === true
      && (result.transport === "docker-stdio" || result.transport === "ssh-stdio")
    );
  }

  request(action: ComputerAction, signal: AbortSignal): Promise<unknown> {
    return this.call(signal, parseComputerAction(action, { width: 1280, height: 900 }));
  }

  async semantic(command: BrowserSemanticCommand, signal: AbortSignal): Promise<BrowserSemanticResult> {
    const validated = parseBrowserSemanticCommand(command);
    const result = await this.call(signal, undefined, validated);
    if (!record(result) || typeof result.ok !== "boolean") throw failed();
    return result as unknown as BrowserSemanticResult;
  }

  private connect(): void {
    const {
      containerName,
      sessionId,
      userSpec,
      guestScriptPath,
      initialUrl,
      persistentBrowserSpaceId,
      incognito,
    } = this.options;
    const script = guestScriptPath?.trim() || "/usr/local/libexec/rcodex-guest.cjs";
    const execArgs: string[] = ["exec", "-i"];
    if (userSpec) execArgs.push("--user", userSpec);
    execArgs.push(
      "-e", `RCODEX_VM_SESSION_ID=${sessionId}`,
      "-e", `RCODEX_VM_AGENT_TOKEN=${this.token}`,
      "-e", "RCODEX_BROWSER_DOWNLOAD_DIR=/workspace/downloads",
      "-e", "RCODEX_GUEST_CHROME_NO_SANDBOX=1",
    );
    if (persistentBrowserSpaceId && !incognito) {
      execArgs.push("-e", "RCODEX_BROWSER_PROFILE_DIR=/workspace/profile");
    }
    if (this.options.sharedPersistBrowser && !incognito) {
      execArgs.push("-e", "RCODEX_SHARED_PERSIST_BROWSER=1");
    }
    if (initialUrl) {
      execArgs.push("-e", `RCODEX_VM_INITIAL_URL=${initialUrl}`);
    }
    execArgs.push(containerName, "node", script, "--stdio");

    const child = this.cli.spawnInteractive(execArgs);
    this.child = child;
    child.stderr.resume();
    for (const stream of [child, child.stdin, child.stdout, child.stderr]) {
      stream.on("error", this.fail);
    }
    child.once("close", this.fail);
    child.stdout.once("end", this.fail);
    child.stdout.on("data", (chunk: Buffer) => this.receive(chunk));
    child.stdin.write(
      JSON.stringify({
        version: 1,
        type: "bind",
        sessionId,
        token: this.token,
        expiresAt: this.expiresAt,
        initialUrl,
        ...(persistentBrowserSpaceId && !incognito ? { persistentBrowserSpaceId } : {}),
        ...(incognito ? { incognito: true } : {}),
      }) + "\n",
    );
  }

  private async call(signal: AbortSignal, action?: ComputerAction, semantic?: BrowserSemanticCommand): Promise<unknown> {
    if (this.busy || this.closed || signal.aborted || Date.now() >= this.expiresAt) throw failed();
    this.busy = true;
    const limit = AbortSignal.any([signal, AbortSignal.timeout(15_000)]);
    limit.addEventListener("abort", this.fail, { once: true });
    try {
      if (!this.child) this.connect();
      if (!this.child || this.closed) throw failed();
      const line = JSON.stringify({
        version: 1,
        sessionId: this.options.sessionId,
        token: this.token,
        seq: ++this.seq,
        operation: semantic ? "semantic" : action ? "action" : "health",
        ...(action ? { action } : {}),
        ...(semantic ? { semantic } : {}),
      }) + "\n";
      if (Buffer.byteLength(line) > 65_536) throw failed();
      return await new Promise<unknown>((resolve, reject) => {
        this.pending = (value) => (value === undefined ? reject(failed()) : resolve(value));
        this.child!.stdin.write(line);
      });
    } catch {
      this.fail();
      throw failed();
    } finally {
      limit.removeEventListener("abort", this.fail);
      this.busy = false;
    }
  }

  private receive(chunk: Buffer): void {
    const end = chunk.indexOf(10);
    if (!this.pending || (this.size += chunk.length) > VM_AGENT_MAX_MESSAGE_BYTES || this.chunks.length >= 4096) {
      return this.fail();
    }
    this.chunks.push(chunk);
    if (end < 0) return;
    try {
      const res: unknown = JSON.parse(Buffer.concat(this.chunks).toString("utf8"));
      this.chunks = [];
      this.size = 0;
      if (
        end !== chunk.length - 1
        || !record(res)
        || res.version !== 1
        || res.seq !== this.seq
        || res.ok !== true
        || res.sessionId !== this.options.sessionId
        || typeof res.token !== "string"
        || Buffer.byteLength(res.token) !== Buffer.byteLength(this.token)
        || !timingSafeEqual(Buffer.from(res.token), Buffer.from(this.token))
      ) {
        return this.fail();
      }
      this.pending(res.result);
      this.pending = undefined;
    } catch {
      this.fail();
    }
  }

  private fail = (): void => {
    if (this.closed) return;
    this.closed = true;
    this.pending?.(undefined);
    this.pending = undefined;
    this.chunks = [];
    this.child?.stdin.end();
    try { this.child?.kill("SIGKILL"); } catch { /* 忽略已退出 */ }
    this.loss.abort();
  };

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.pending?.(undefined);
    this.pending = undefined;
    this.chunks = [];
    const child = this.child;
    if (!child) return;
    child.removeListener("close", this.fail);
    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      child.once("close", done);
      try { child.stdin.end(); } catch { /* 忽略半关闭 */ }
      const timer = setTimeout(() => {
        try { child.kill("SIGKILL"); } catch { /* 忽略 */ }
        done();
      }, this.closeGraceMs);
      timer.unref();
    });
  }
}
