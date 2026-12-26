import { createHash } from "node:crypto";
import { constants as fsConstants } from "node:fs";
import { access, lstat, readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ComputerUseError } from "../computer-use/computer-use-errors.js";

export const MAX_GUEST_SCRIPT_BYTES = 2 * 1024 * 1024;
const GUEST_SCRIPT_FILE_NAME = "rcodex-guest.cjs";

export interface ResolvedGuestScript {
  realPath: string;
  sizeBytes: number;
  sha256Short: string;
}

export interface GuestScriptProbeResult {
  ok: boolean;
  realPath?: string;
  sizeBytes?: number;
  sha256Short?: string;
  reason?: "guest-bundle-missing" | "guest-bundle-invalid" | "guest-bundle-unreadable";
}

export interface ResolveGuestScriptOptions {
  /** 显式指定宿主机路径（设置后严禁回退默认路径）。 */
  overridePath?: string;
  env?: NodeJS.ProcessEnv;
  /** 当宿主机 root 降权到容器非 root 时，必须校验文件全局可读（o+r）。 */
  requireWorldReadable?: boolean;
  /** 仅用于单测覆盖模块基准目录。 */
  moduleDir?: string;
}

function getDefaultModuleDir(): string {
  return path.dirname(fileURLToPath(import.meta.url));
}

function buildCandidatePaths(options?: ResolveGuestScriptOptions): { explicit: boolean; candidates: string[] } {
  const explicitRaw = options?.overridePath?.trim()
    || (options?.env ?? process.env).COMPUTER_USE_DOCKER_GUEST_SCRIPT?.trim();
  if (explicitRaw) {
    return { explicit: true, candidates: [explicitRaw] };
  }
  const modDir = options?.moduleDir ?? getDefaultModuleDir();
  return {
    explicit: false,
    candidates: [
      // 1. 构建产物与 npm 全局包路径（dist/vm/ -> dist/vm-agent-runtime/rcodex-guest.cjs）
      path.resolve(modDir, "../vm-agent-runtime", GUEST_SCRIPT_FILE_NAME),
      // 2. 开发态路径（src/vm/ -> dist/vm-agent-runtime/rcodex-guest.cjs）
      path.resolve(modDir, "../../dist/vm-agent-runtime", GUEST_SCRIPT_FILE_NAME),
    ],
  };
}

async function validateGuestScriptFile(
  candidate: string,
  requireWorldReadable: boolean,
): Promise<GuestScriptProbeResult> {
  if (!candidate || !path.isAbsolute(candidate) || candidate.includes("\0")) {
    return { ok: false, reason: "guest-bundle-invalid" };
  }
  let lst;
  try {
    lst = await lstat(candidate);
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
      return { ok: false, reason: "guest-bundle-missing" };
    }
    return { ok: false, reason: "guest-bundle-unreadable" };
  }
  // 允许父目录存在软链（如 nvm/Homebrew），但目标文件本身严禁为符号链接
  if (lst.isSymbolicLink() || !lst.isFile()) {
    return { ok: false, reason: "guest-bundle-invalid" };
  }
  if (lst.size <= 0 || lst.size > MAX_GUEST_SCRIPT_BYTES) {
    return { ok: false, reason: "guest-bundle-invalid" };
  }
  if (requireWorldReadable && (lst.mode & 0o004) === 0) {
    return { ok: false, reason: "guest-bundle-unreadable" };
  }
  let realPath: string;
  try {
    realPath = await realpath(candidate);
    await access(realPath, fsConstants.R_OK);
  } catch {
    return { ok: false, reason: "guest-bundle-unreadable" };
  }
  try {
    const content = await readFile(realPath);
    if (content.byteLength <= 0 || content.byteLength > MAX_GUEST_SCRIPT_BYTES) {
      return { ok: false, reason: "guest-bundle-invalid" };
    }
    const sha256Short = createHash("sha256").update(content).digest("hex").slice(0, 12);
    return {
      ok: true,
      realPath,
      sizeBytes: content.byteLength,
      sha256Short,
    };
  } catch {
    return { ok: false, reason: "guest-bundle-unreadable" };
  }
}

/** 探测宿主机 rcodex-guest.cjs 可用性（绝不抛异常，供状态体检接口使用）。 */
export async function probeGuestScriptHostPath(
  options?: ResolveGuestScriptOptions,
): Promise<GuestScriptProbeResult> {
  const { explicit, candidates } = buildCandidatePaths(options);
  const requireWorldReadable = options?.requireWorldReadable === true;
  let lastReason: GuestScriptProbeResult["reason"] = "guest-bundle-missing";

  for (const candidate of candidates) {
    const result = await validateGuestScriptFile(candidate, requireWorldReadable);
    if (result.ok) return result;
    lastReason = result.reason ?? "guest-bundle-missing";
    if (explicit) return result;
  }
  return { ok: false, reason: lastReason };
}

/** 严格解析并校验宿主机 rcodex-guest.cjs，缺失或非法时 Fail-Closed 抛出 COMPUTER_USE_VM_FAILED。 */
export async function resolveGuestScriptHostPath(
  options?: ResolveGuestScriptOptions,
): Promise<ResolvedGuestScript> {
  const probed = await probeGuestScriptHostPath(options);
  if (!probed.ok || !probed.realPath || probed.sizeBytes === undefined || !probed.sha256Short) {
    throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
  }
  return {
    realPath: probed.realPath,
    sizeBytes: probed.sizeBytes,
    sha256Short: probed.sha256Short,
  };
}
