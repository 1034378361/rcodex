import type { CodexProviderRuntimeClient } from "./codex-provider-runtime-client.js";
import fs from "node:fs";
import path from "node:path";
import type http from "node:http";
import {
  invalidateCodexCommandDiscoveryCache,
  type ResolvedCodexCommand,
} from "./codex-command.js";
import {
  discoverLocalCli as defaultDiscoverLocalCli,
  invalidateCliDiscoveryCache,
  type CliDiscoverySource,
  type DiscoverCliOptions,
  type DiscoverableCliId,
} from "./cli-discovery.js";
import {
  isAutoProvisionCliId,
  type AutoProvisionCliId,
  type CliAutoProvisionService,
  type NewlyProvisionedCli,
} from "./cli-auto-provision.js";
import {
  CODEX_PLATFORM_UNSUPPORTED_MESSAGE,
  CODEX_RECOMMENDED_VERSION,
  probeCodexCliVersion,
  sanitizeCodexInstallerOutput,
  type CodexRuntimeInstaller,
} from "./codex-runtime-installer.js";
import {
  CLAUDE_SDK_RECOMMENDED_VERSION,
  type ClaudeRuntimeInstaller,
  type RuntimeInstallJobStatus,
} from "./claude-runtime-installer.js";
import type { AntigravityRuntimeInstaller } from "./antigravity-runtime-installer.js";
import type { DevecoCodeRuntimeInstaller } from "./deveco-code-runtime-installer.js";
import type { PiAgentSdkInstaller } from "./pi-agent-sdk-installer.js";
import type { UnifiedProviderConfigService } from "./unified-provider-config-service.js";

export type ManagedRuntimeId = "codex" | "claude-code" | "pi-agent" | "antigravity" | "deveco-code";

export type CliDiscoveryReadiness =
  | "ready_managed"
  | "ready_local"
  | "needs_sdk"
  | "not_found";

export type { RuntimeInstallJobStatus };

export interface RuntimeStatusItem {
  id: ManagedRuntimeId;
  label: string;
  installed: boolean;
  source: string;
  version?: string;
  latestVersion?: string;
  displayCommand: string;
  runtimeDir?: string;
  recommendedVersion?: string;
  installing: boolean;
  canInstall: boolean;
  canUpdate: boolean;
  canRemove: boolean;
  note?: string;
  readiness?: CliDiscoveryReadiness;
  detectedCliPath?: string;
  detectedCliSource?: CliDiscoverySource;
  sdkInstalled?: boolean;
  installJob?: RuntimeInstallJobStatus;
  linkedProviderId?: string;
  autoProvisionStatus?: "provisioned" | "dismissed" | "pending" | "not_applicable";
  canProvisionProvider?: boolean;
}

export interface RuntimeManagerDependencies {
  codexInstaller: CodexRuntimeInstaller;
  claudeInstaller: ClaudeRuntimeInstaller;
  piInstaller: PiAgentSdkInstaller;
  piRuntimeDir: string;
  antigravityInstaller: AntigravityRuntimeInstaller;
  devecoCodeInstaller: DevecoCodeRuntimeInstaller;
  resolveCodexCommand: () => ResolvedCodexCommand;
  refreshCodexConfig: () => ResolvedCodexCommand;
  /** Claude SDK 安装或更新成功后触发。 */
  onClaudeRuntimeReady?: () => void;
  cliAutoProvisionService?: CliAutoProvisionService;
  unifiedProviderService?: UnifiedProviderConfigService;
  onProvidersChanged?: () => void;
  discoverLocalCli?: (id: DiscoverableCliId, options?: DiscoverCliOptions) => ReturnType<typeof defaultDiscoverLocalCli>;
  stopCodexRuntimes: (action: "update" | "remove") => Promise<void>;
  readJsonBody: (req: http.IncomingMessage) => Promise<unknown>;
  writeJson: (res: http.ServerResponse, statusCode: number, payload: unknown) => void;
}

const VALID_RUNTIME_IDS = new Set<ManagedRuntimeId>(["codex", "claude-code", "pi-agent", "antigravity", "deveco-code"]);
const RESCAN_DEBOUNCE_MS = 1_000;

interface RescanPayload {
  ok: true;
  scannedAt: string;
  durationMs: number;
  runtimes: RuntimeStatusItem[];
  newlyProvisioned: NewlyProvisionedCli[];
}

const rescanStateByInstaller = new WeakMap<
  ClaudeRuntimeInstaller,
  { inFlight?: Promise<RescanPayload>; lastResult?: RescanPayload; lastCompletedAt: number }
>();

function resolveProvisionMeta(
  id: AutoProvisionCliId,
  ready: boolean,
  deps: RuntimeManagerDependencies,
): Pick<RuntimeStatusItem, "linkedProviderId" | "autoProvisionStatus" | "canProvisionProvider"> {
  const existingProvider = deps.unifiedProviderService?.findFirstByType(id);
  const linkedProviderId = existingProvider?.id;
  const autoProvisionStatus = deps.cliAutoProvisionService
    ? deps.cliAutoProvisionService.getAutoProvisionStatus(id)
    : linkedProviderId
      ? "provisioned"
      : "not_applicable";
  return {
    ...(linkedProviderId ? { linkedProviderId } : {}),
    autoProvisionStatus,
    canProvisionProvider: ready && !linkedProviderId,
  };
}

function readPiInstalledVersionSync(runtimeDir: string): string | undefined {
  try {
    const current = JSON.parse(fs.readFileSync(path.join(runtimeDir, "current.json"), "utf8")) as { version?: unknown };
    return typeof current.version === "string" ? current.version : undefined;
  } catch {
    return undefined;
  }
}

export async function inspectRuntimeStatus(
  id: ManagedRuntimeId,
  deps: RuntimeManagerDependencies,
  options: { checkUpdate?: boolean } = {},
): Promise<RuntimeStatusItem> {
  if (id === "codex") {
    const resolved = deps.resolveCodexCommand();
    // 鸿蒙等平台无官方原生二进制：不查询 npm 最新版、禁用在线安装/更新入口，避免误装不可用版本。
    const platformUnsupported = deps.codexInstaller.platformInstallUnsupported;
    let version = resolved.version;
    if (!version && resolved.available) {
      version = await probeCodexCliVersion(resolved.executable, resolved.argumentPrefix);
    }
    const latestVersion = options.checkUpdate && !platformUnsupported
      ? await deps.codexInstaller.checkLatestVersion(true)
      : undefined;
    const readiness: CliDiscoveryReadiness = !resolved.available
      ? "not_found"
      : resolved.source === "managed" || resolved.source === "bundled"
        ? "ready_managed"
        : "ready_local";
    const detectedCliPath = resolved.available
      ? (resolved.argumentPrefix[0] ?? resolved.executable)
      : undefined;
    return {
      id: "codex",
      label: "Codex CLI",
      installed: resolved.available,
      source: resolved.source,
      ...(version ? { version } : {}),
      ...(latestVersion ? { latestVersion } : {}),
      displayCommand: version && resolved.source !== "managed" ? `${resolved.displayCommand} (${version})` : resolved.displayCommand,
      runtimeDir: deps.codexInstaller.runtimeDir,
      recommendedVersion: CODEX_RECOMMENDED_VERSION,
      installing: deps.codexInstaller.installing,
      canInstall: !platformUnsupported,
      canUpdate: !platformUnsupported,
      canRemove:
        resolved.source === "managed"
        || (platformUnsupported && deps.codexInstaller.hasManagedContentSync()),
      note: platformUnsupported
        ? "当前系统使用社区适配版 Codex，请在系统包管理器中更新。"
        : undefined,
      readiness,
      ...(detectedCliPath ? { detectedCliPath } : {}),
      detectedCliSource: resolved.source,
      ...resolveProvisionMeta("codex", resolved.available, deps),
    };
  }

  if (id === "claude-code") {
    const entry = deps.claudeInstaller.findInstalledSync();
    const discover = deps.discoverLocalCli ?? defaultDiscoverLocalCli;
    const localCli = discover("claude-code");
    const sdkInstalled = Boolean(entry);
    const readiness: CliDiscoveryReadiness = sdkInstalled
      ? (entry!.source === "managed" || entry!.source === "bundled" ? "ready_managed" : "ready_local")
      : localCli.executable
        ? "needs_sdk"
        : "not_found";
    const latestVersion = options.checkUpdate ? await deps.claudeInstaller.checkLatestVersion(true) : undefined;
    const installJob = deps.claudeInstaller.getInstallJobStatus();
    return {
      id: "claude-code",
      label: "Claude Code SDK",
      installed: sdkInstalled,
      source: entry?.source ?? "none",
      ...(entry?.version ? { version: entry.version } : {}),
      ...(latestVersion ? { latestVersion } : {}),
      displayCommand: entry
        ? `${entry.source} @anthropic-ai/claude-agent-sdk@${entry.version}`
        : localCli.executable
          ? `本机 claude (${localCli.executable})，缺托管 SDK`
          : "claude-agent-sdk (未安装)",
      runtimeDir: deps.claudeInstaller.runtimeDir,
      recommendedVersion: CLAUDE_SDK_RECOMMENDED_VERSION,
      installing: deps.claudeInstaller.installing,
      canInstall: true,
      canUpdate: true,
      canRemove: entry?.source === "managed",
      readiness,
      ...(localCli.executable ? { detectedCliPath: localCli.executable } : {}),
      detectedCliSource: localCli.source,
      sdkInstalled,
      installJob,
      ...resolveProvisionMeta("claude-code", sdkInstalled, deps),
    };
  }

  if (id === "pi-agent") {
    const installed = await deps.piInstaller.isInstalled();
    const version = installed ? readPiInstalledVersionSync(deps.piRuntimeDir) : undefined;
    return {
      id: "pi-agent",
      label: "Pi Agent SDK",
      installed,
      source: installed ? "managed" : "none",
      ...(version ? { version } : {}),
      displayCommand: installed ? `managed @earendil-works/pi-coding-agent${version ? `@${version}` : ""}` : "pi-coding-agent (未安装)",
      runtimeDir: deps.piRuntimeDir,
      installing: false,
      canInstall: true,
      canUpdate: true,
      canRemove: false,
    };
  }

  if (id === "antigravity") {
    const agy = await deps.antigravityInstaller.getStatus(Boolean(options.checkUpdate));
    const latestVersion = options.checkUpdate && agy.installed
      ? await deps.antigravityInstaller.checkLatestVersion(true)
      : undefined;
    return {
      id: "antigravity",
      label: "Antigravity CLI",
      installed: agy.installed,
      source: agy.source,
      ...(agy.version ? { version: agy.version } : {}),
      ...(latestVersion ? { latestVersion } : {}),
      displayCommand: agy.displayCommand,
      installing: agy.installing,
      canInstall: true,
      canUpdate: agy.installed,
      canRemove: false,
      note: agy.installed ? undefined : "安装后需在宿主机终端运行 agy 完成一次登录。",
      readiness: agy.installed ? "ready_local" : "not_found",
      ...(agy.executable ? { detectedCliPath: agy.executable } : {}),
      detectedCliSource: agy.source,
      ...resolveProvisionMeta("antigravity", agy.installed, deps),
    };
  }

  const deveco = await deps.devecoCodeInstaller.getStatus(Boolean(options.checkUpdate));
  return {
    id: "deveco-code",
    label: "DevEco Code",
    installed: deveco.installed,
    source: deveco.source,
    ...(deveco.version ? { version: deveco.version } : {}),
    displayCommand: deveco.displayCommand,
    installing: false,
    canInstall: false,
    canUpdate: false,
    canRemove: false,
    note: deveco.installed ? undefined : "请在本机安装或更新 DevEco Code 后重试。",
  };
}

/**
 * 统一处理 /runtimes 与 /runtimes/:id/{install|update} 路由，覆盖 Codex、Claude Code、Pi Agent、Antigravity。
 */
export async function handleRuntimeManagerRoute(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  method: string,
  pathname: string,
  searchParams: URLSearchParams,
  deps: RuntimeManagerDependencies,
): Promise<boolean> {
  const checkUpdate = searchParams.get("checkUpdate") === "1" || searchParams.get("checkUpdate") === "true";

  if (method === "GET" && pathname === "/runtimes") {
    const runtimes = await Promise.all(
      (["codex", "claude-code", "pi-agent", "antigravity", "deveco-code"] as const).map((id) =>
        inspectRuntimeStatus(id, deps, { checkUpdate }),
      ),
    );
    deps.writeJson(res, 200, { runtimes });
    return true;
  }

  if (method === "POST" && pathname === "/runtimes/rescan") {
    let bucket = rescanStateByInstaller.get(deps.claudeInstaller);
    if (!bucket) {
      bucket = { lastCompletedAt: 0 };
      rescanStateByInstaller.set(deps.claudeInstaller, bucket);
    }
    const now = Date.now();
    if (bucket.inFlight) {
      deps.writeJson(res, 200, await bucket.inFlight);
      return true;
    }
    if (bucket.lastResult && now - bucket.lastCompletedAt < RESCAN_DEBOUNCE_MS) {
      deps.writeJson(res, 200, bucket.lastResult);
      return true;
    }

    const runRescan = async (): Promise<RescanPayload> => {
      const startedAt = Date.now();
      invalidateCodexCommandDiscoveryCache();
      invalidateCliDiscoveryCache();
      deps.refreshCodexConfig();

      const discover = deps.discoverLocalCli ?? defaultDiscoverLocalCli;
      const codexResolved = deps.resolveCodexCommand();
      const claudeSdkInstalled = Boolean(deps.claudeInstaller.findInstalledSync());
      const agyFound = discover("antigravity", { bypassCache: true });

      const newlyProvisioned = deps.cliAutoProvisionService
        ? deps.cliAutoProvisionService.provisionAvailableClis({
            codex: codexResolved.available,
            "claude-code": claudeSdkInstalled,
            antigravity: Boolean(agyFound.executable),
          })
        : [];
      if (newlyProvisioned.length > 0) {
        deps.onProvidersChanged?.();
      }
      const runtimes = await Promise.all(
        (["codex", "claude-code", "pi-agent", "antigravity", "deveco-code"] as const).map((runtimeId) =>
          inspectRuntimeStatus(runtimeId, deps, { checkUpdate: false }),
        ),
      );
      return {
        ok: true,
        scannedAt: new Date().toISOString(),
        durationMs: Math.max(0, Date.now() - startedAt),
        runtimes,
        newlyProvisioned,
      };
    };

    const promise = runRescan();
    bucket.inFlight = promise;
    try {
      const payload = await promise;
      bucket.lastResult = payload;
      bucket.lastCompletedAt = Date.now();
      deps.writeJson(res, 200, payload);
    } finally {
      if (bucket.inFlight === promise) bucket.inFlight = undefined;
    }
    return true;
  }

  const match = pathname.match(/^\/runtimes\/([a-z-]+)(?:\/(install|update|provision))?$/);
  if (!match) return false;
  const id = match[1] as ManagedRuntimeId;
  const action = match[2] as "install" | "update" | "provision" | undefined;
  if (!VALID_RUNTIME_IDS.has(id)) return false;

  if (method === "GET" && !action) {
    const runtime = await inspectRuntimeStatus(id, deps, { checkUpdate });
    deps.writeJson(res, 200, { runtime });
    return true;
  }

  if (method === "POST" && action === "provision") {
    if (!isAutoProvisionCliId(id) || !deps.cliAutoProvisionService) {
      deps.writeJson(res, 400, {
        error: "runtime_provision_unsupported",
        message: `${id} 不支持自动接入模型源。`,
      });
      return true;
    }
    const status = await inspectRuntimeStatus(id, deps, { checkUpdate: false });
    const isReady = id === "claude-code" ? Boolean(status.sdkInstalled) : Boolean(status.installed);
    if (!isReady) {
      deps.writeJson(res, 409, {
        error: "runtime_not_ready",
        message: id === "claude-code" && status.readiness === "needs_sdk"
          ? "已检测到本机 Claude CLI，但尚未安装 Claude Code SDK，请先补齐 SDK。"
          : `${status.label} 尚未就绪，请先安装或配置后再接入模型源。`,
      });
      return true;
    }
    try {
      const { created, provider } = deps.cliAutoProvisionService.provisionExplicit(id, true);
      if (created) deps.onProvidersChanged?.();
      const runtime = await inspectRuntimeStatus(id, deps, { checkUpdate: false });
      deps.writeJson(res, 200, { ok: true, created, provider, runtime });
    } catch (error) {
      const code = error instanceof Error ? error.message : "runtime_provision_failed";
      deps.writeJson(res, code === "runtime_not_ready" ? 409 : 500, {
        error: code,
        message: code === "runtime_not_ready" ? "运行时尚未就绪。" : `接入 ${id} 模型源失败。`,
      });
    }
    return true;
  }

  if (method === "POST" && (action === "install" || action === "update")) {
    let requestedVersion: string | undefined;
    let asyncMode = false;
    try {
      const body = await deps.readJsonBody(req);
      if (body && typeof body === "object" && !Array.isArray(body)) {
        const raw = (body as Record<string, unknown>).version;
        if (typeof raw === "string" && raw.trim()) requestedVersion = raw.trim();
        asyncMode = (body as Record<string, unknown>).async === true;
      }
    } catch {
      // 允许空请求体触发默认安装或更新。
    }

    if (asyncMode && action === "install" && id === "claude-code") {
      const version = requestedVersion ?? CLAUDE_SDK_RECOMMENDED_VERSION;
      if (!/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(version)) {
        deps.writeJson(res, 400, {
          error: "claude_runtime_install_invalid_version",
          message: "安装 claude-code 失败：版本号格式无效。",
        });
        return true;
      }
      deps.claudeInstaller.startInstallAsync(version, () => {
        invalidateCliDiscoveryCache();
        if (deps.cliAutoProvisionService) {
          const added = deps.cliAutoProvisionService.provisionAvailableClis({ "claude-code": true });
          if (added.length > 0) deps.onProvidersChanged?.();
        }
        deps.onClaudeRuntimeReady?.();
      });
      const runtime = await inspectRuntimeStatus("claude-code", deps, { checkUpdate: false });
      deps.writeJson(res, 202, { ok: true, accepted: true, runtime });
      return true;
    }

    try {
      if (id === "codex") {
        if (action === "update") {
          const installed = await deps.codexInstaller.updateToLatest();
          await activateCodexUpdate(deps, res, installed.version);
          return true;
        }
        await deps.codexInstaller.ensureInstalled(requestedVersion ?? CODEX_RECOMMENDED_VERSION);
        deps.refreshCodexConfig();
      } else if (id === "claude-code") {
        if (action === "update") await deps.claudeInstaller.updateToLatest();
        else await deps.claudeInstaller.ensureInstalled(requestedVersion ?? CLAUDE_SDK_RECOMMENDED_VERSION);
        invalidateCliDiscoveryCache();
        if (deps.cliAutoProvisionService) {
          const added = deps.cliAutoProvisionService.provisionAvailableClis({ "claude-code": true });
          if (added.length > 0) deps.onProvidersChanged?.();
        }
        deps.onClaudeRuntimeReady?.();
      } else if (id === "pi-agent") {
        await deps.piInstaller.load();
      } else if (id === "antigravity") {
        if (action === "update") await deps.antigravityInstaller.update();
        else await deps.antigravityInstaller.install();
        invalidateCliDiscoveryCache();
      } else if (id === "deveco-code") {
        // DevEco Code CLI 随 HAP 分发，安装与更新不在 Gateway 内提供。
        deps.writeJson(res, 400, { error: "deveco_code_install_unsupported", message: "DevEco Code 请通过 DevEco Code 自身渠道安装或更新。" });
        return true;
      }
      const runtime = await inspectRuntimeStatus(id, deps, { checkUpdate: false });
      deps.writeJson(res, 200, { ok: true, runtime });
    } catch (error) {
      const code = error instanceof Error ? error.message : `${id}_${action}_failed`;
      const platformUnsupported = id === "codex" && code === "codex_install_platform_unsupported";
      const status = code.includes("invalid_version") || platformUnsupported ? 400 : 500;
      deps.writeJson(res, status, {
        error: code,
        message: platformUnsupported
          ? CODEX_PLATFORM_UNSUPPORTED_MESSAGE
          : formatRuntimeActionFailureMessage(id, action, error, code),
      });
    }
    return true;
  }

  if (method === "DELETE" && !action) {
    try {
      if (id === "codex") {
        await deps.stopCodexRuntimes("remove");
        await deps.codexInstaller.remove();
        deps.refreshCodexConfig();
      } else if (id === "claude-code") {
        await deps.claudeInstaller.remove();
      } else {
        deps.writeJson(res, 400, { error: "runtime_remove_unsupported", message: `${id} 暂不支持通过 Gateway 卸载。` });
        return true;
      }
      const runtime = await inspectRuntimeStatus(id, deps);
      deps.writeJson(res, 200, { ok: true, runtime });
    } catch (error) {
      const code = error instanceof Error ? error.message : `${id}_remove_failed`;
      deps.writeJson(res, code.includes("in_progress") ? 409 : 500, {
        error: code,
        message: `卸载 ${id} 运行时失败。`,
      });
    }
    return true;
  }

  return false;
}

export async function retireIdleCodexRuntimes(client: Pick<CodexProviderRuntimeClient,
  "resourceInstances" | "assertCanChangeProvider" | "invalidateProvider">) {
  // 更新不走全局停机路径。先检查全部槽位，再由 invalidateProvider 加锁复查。
  const ids = new Set<string>();
  for (const instance of client.resourceInstances()) {
    if (!instance.providerId) throw new Error("codex_provider_runtime_busy");
    ids.add(instance.providerId);
  }
  for (const id of ids) client.assertCanChangeProvider(id);
  const results = await Promise.allSettled([...ids].map(id => client.invalidateProvider(id)));
  const failed = results.find(result => result.status === "rejected");
  if (failed) throw failed.reason;
}

// current.json 已提交。此后的异常不能归因于下载，也不能仅凭磁盘版本宣告切换成功。
async function activateCodexUpdate(deps: RuntimeManagerDependencies, res: http.ServerResponse, version: string) {
  const pending = (status: number, error: string, reason: string) =>
    deps.writeJson(res, status, { error, installedVersion: version, message: `Codex CLI ${version} 已安装，${reason}` });
  let stage: "refresh" | "stop" | "inspect" = "refresh";
  let runtime: RuntimeStatusItem;
  try {
    // 先更新后续实例使用的启动命令，再回收旧实例，避免回收期间新建实例沿用旧命令。
    const command = deps.refreshCodexConfig();
    if (!command.available || command.source !== "managed" || command.version !== version) {
      return pending(409, "codex_runtime_not_selected", command.source === "env"
        ? "当前仍使用自定义命令，请检查 CODEX_COMMAND 配置。" : "当前未选中新版本，请检查运行时配置。");
    }
    stage = "stop";
    try {
      await deps.stopCodexRuntimes("update");
    } catch (error) {
      // 正常退出可能略超过两秒。只对超时再等一次，重新检查忙闲，不强杀。
      if (!(error instanceof Error && error.message === "codex_provider_process_stop_timeout")) throw error;
      await deps.stopCodexRuntimes("update");
    }
    stage = "inspect";
    runtime = await inspectRuntimeStatus("codex", deps);
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    if (stage === "stop" && (code === "codex_provider_runtime_busy" || code === "codex_provider_runtime_changing"))
      return pending(409, code, "运行时正在使用中，请在任务结束后重试切换。");
    if (stage === "stop" && code === "codex_provider_process_stop_timeout")
      return pending(409, code, "旧进程尚未退出，请稍后重试切换。");
    // 不把底层错误正文或本地路径返回给客户端。
    const errorCode = `codex_runtime_${stage}_failed`;
    console.warn("[runtime]", errorCode, code === "codex_provider_process_stop_failed" ? code : "unknown");
    return pending(500, errorCode, stage === "refresh" ? "配置刷新失败，请重试切换。"
      : stage === "stop" ? "旧进程停止失败，请检查运行时状态。" : "暂时无法确认生效版本，请刷新查看。");
  }
  if (!runtime.installed || runtime.source !== "managed" || runtime.version !== version)
    return pending(409, "codex_runtime_version_changed", "当前运行时版本已变化，请刷新查看。");
  deps.writeJson(res, 200, { ok: true, runtime });
}

function formatRuntimeActionFailureMessage(
  id: ManagedRuntimeId,
  action: "install" | "update",
  error: unknown,
  code: string,
): string {
  const actionLabel = action === "update" ? "更新" : "安装";
  if (code.includes("invalid_version")) {
    return `${actionLabel} ${id} 失败：版本号格式无效。`;
  }
  const rawDetail =
    error && typeof error === "object" && "detail" in error && typeof (error as { detail?: unknown }).detail === "string"
      ? sanitizeCodexInstallerOutput((error as { detail: string }).detail)
      : "";
  if (rawDetail) {
    if (code === "codex_update_check_failed") {
      return `检查 ${id} 最新版本失败：${rawDetail}`;
    }
    return `${actionLabel} ${id} 运行时失败：${rawDetail}`;
  }
  if (code === "codex_update_check_failed") {
    return `检查 ${id} 最新版本失败，请检查网络连接或 npm 镜像配置后重试。`;
  }
  if (error instanceof Error && error.message && !/^[a-z0-9_]+$/i.test(error.message)) {
    const safeMessage = sanitizeCodexInstallerOutput(error.message);
    if (safeMessage) {
      return `${actionLabel} ${id} 运行时失败：${safeMessage}`;
    }
  }
  return `${actionLabel} ${id} 运行时失败，请检查网络连接后重试。`;
}
