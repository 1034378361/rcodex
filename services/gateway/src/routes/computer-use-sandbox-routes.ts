import type { GatewayHttpRequestContext } from "./gateway-route-context.js";
import { readJsonBody } from "../http-json-body.js";
import { record } from "../computer-use/computer-action.js";
import type { ComputerUseBackend } from "../computer-use/computer-use-backend.js";
import { ComputerUseError, computerUseErrorResponse } from "../computer-use/computer-use-errors.js";
import { BrowserSecretValidationError, type BrowserSecretStore } from "../computer-use/browser-secret-store.js";
import type { ComputerUseService } from "../computer-use/computer-use-service.js";
import type {
  ComputerUseSettingsPatch,
  ComputerUseSettingsStore,
} from "../computer-use/computer-use-settings-store.js";
import { createDockerCli, type DockerCli } from "../vm/docker-cli.js";
import { SandboxImageError } from "../vm/docker-image-manifest.js";
import type { DockerImageManager } from "../vm/docker-image-manager.js";
import { probeDockerSandboxEnvironment } from "../vm/docker-network-guard.js";
import { probeGuestScriptHostPath } from "../vm/guest-script-resolver.js";
import { writeJson } from "./gateway-http-utils.js";

const STATUS_CACHE_TTL_MS = 2_000;

export interface SandboxStatusCheckItem {
  ok: boolean;
  reason?: string;
  detail?: string;
}

export interface SandboxStatusView {
  enabled: boolean;
  lockedByEnv: boolean;
  provider: string;
  ready: boolean;
  activeSessionCount: number;
  isolationLevel?: string;
  checks: {
    dockerDaemon: SandboxStatusCheckItem;
    network: SandboxStatusCheckItem;
    image: SandboxStatusCheckItem;
    guestBundle: SandboxStatusCheckItem;
  };
  pull: ReturnType<DockerImageManager["getPullSnapshot"]>;
}

export interface ComputerUseSandboxRoutesDeps {
  settingsStore: ComputerUseSettingsStore;
  backend: ComputerUseBackend;
  service: ComputerUseService;
  imageManager: DockerImageManager;
  secretStore?: BrowserSecretStore;
  dockerCli?: DockerCli;
}

export function isComputerUseSandboxRoute(pathname: string): boolean {
  return (
    pathname === "/computer-use/settings"
    || pathname.startsWith("/computer-use/sandbox/")
    || pathname === "/computer-use/secrets"
    || pathname.startsWith("/computer-use/secrets/")
  );
}

/** 检测 PATCH /computer-use/settings 是否修改了影响容器重建的字段。 */
function hasContainerRebuildChange(
  current: Awaited<ReturnType<ComputerUseSettingsStore["load"]>>,
  patch: ComputerUseSettingsPatch,
): boolean {
  if (patch.provider !== undefined && patch.provider !== current.provider) return true;
  const dp = patch.docker;
  if (!dp) return false;
  if (dp.mode !== undefined && dp.mode !== current.docker.mode) return true;
  if (dp.image !== undefined && dp.image.trim() !== current.docker.image) return true;
  if (dp.networkName !== undefined && dp.networkName.trim() !== current.docker.networkName) return true;
  if (dp.runtime !== undefined && dp.runtime.trim() !== current.docker.runtime) return true;
  if (dp.enforcePrivateNetBlock !== undefined && dp.enforcePrivateNetBlock !== current.docker.enforcePrivateNetBlock) return true;
  if (dp.memoryMiB !== undefined && dp.memoryMiB !== current.docker.memoryMiB) return true;
  if (dp.cpus !== undefined && dp.cpus !== current.docker.cpus) return true;
  if (dp.idlePauseSec !== undefined && dp.idlePauseSec !== current.docker.idlePauseSec) return true;
  if (dp.idleStopSec !== undefined && dp.idleStopSec !== current.docker.idleStopSec) return true;
  if (dp.outboundProxyUrl !== undefined) {
    const nextProxy = dp.outboundProxyUrl === null || dp.outboundProxyUrl === "" ? undefined : dp.outboundProxyUrl.trim();
    if (nextProxy !== current.docker.outboundProxyUrl) return true;
  }
  return false;
}

/**
 * PRD-33 + 共享浏览器 V1 沙箱设置、环境体检、R2 镜像拉取与共享登录态清理路由器：
 * - GET/PATCH /computer-use/settings
 * - GET       /computer-use/sandbox/status（关闭态短路 0 探测，开启态 2s 内存去抖）
 * - GET/POST  /computer-use/sandbox/image/pull
 * - POST      /computer-use/sandbox/image/pull/cancel
 * - DELETE    /computer-use/sandbox/image
 * - DELETE    /computer-use/sandbox/shared-profile
 */
export function createComputerUseSandboxRoutes(deps: ComputerUseSandboxRoutesDeps) {
  let cachedStatus: { at: number; view: SandboxStatusView } | undefined;

  async function buildStatusView(): Promise<SandboxStatusView> {
    const settings = await deps.settingsStore.load();
    const pull = deps.imageManager.getPullSnapshot();
    const activeSessionCount = deps.service.activeSessionCount();

    // AC-1 硬约束：关闭态立即短路返回，0 Docker CLI 探测调用
    if (!settings.enabled) {
      return {
        enabled: false,
        lockedByEnv: settings.lockedByEnv,
        provider: settings.provider,
        ready: false,
        activeSessionCount,
        checks: {
          dockerDaemon: { ok: false, reason: "disabled" },
          network: { ok: false, reason: "disabled" },
          image: { ok: false, reason: "disabled" },
          guestBundle: { ok: false, reason: "disabled" },
        },
        pull,
      };
    }

    const now = Date.now();
    if (cachedStatus && now - cachedStatus.at < STATUS_CACHE_TTL_MS) {
      return { ...cachedStatus.view, activeSessionCount, pull };
    }

    const cli = deps.dockerCli ?? deps.backend.getDockerRuntime()?.getDockerCli() ?? createDockerCli();
    const cfg = deps.backend.getConfig();
    const guestProbe = await probeGuestScriptHostPath({
      overridePath: cfg.docker?.guestScriptHostPath,
      requireWorldReadable: (process.getuid?.() ?? 1000) === 0,
    });
    const probe = await probeDockerSandboxEnvironment(cli, {
      image: settings.docker.image,
      networkName: settings.docker.networkName,
      enforcePrivateNetBlock: settings.docker.enforcePrivateNetBlock,
      configuredRuntime: settings.docker.runtime,
    });

    const daemonOk = probe.reason !== "host-unavailable";
    const imageOk = daemonOk && probe.reason !== "image-invalid";
    const networkOk = daemonOk && imageOk && probe.reason !== "network-unready";
    const ready = probe.available && guestProbe.ok;

    const view: SandboxStatusView = {
      enabled: true,
      lockedByEnv: settings.lockedByEnv,
      provider: settings.provider,
      ready,
      activeSessionCount,
      isolationLevel: probe.isolationLevel,
      checks: {
        dockerDaemon: daemonOk ? { ok: true } : { ok: false, reason: "host-unavailable" },
        image: imageOk ? { ok: true, detail: settings.docker.image } : { ok: false, reason: probe.reason ?? "image-invalid" },
        network: networkOk ? { ok: true, detail: settings.docker.networkName } : { ok: false, reason: probe.reason ?? "network-unready" },
        guestBundle: guestProbe.ok
          ? { ok: true, detail: guestProbe.sha256Short }
          : { ok: false, reason: guestProbe.reason ?? "guest-bundle-missing" },
      },
      pull,
    };
    cachedStatus = { at: now, view };
    return view;
  }

  return async (ctx: GatewayHttpRequestContext): Promise<boolean> => {
    const { req, res, pathname, method } = ctx;
    if (!isComputerUseSandboxRoute(pathname)) return false;

    try {
      // 1. GET /computer-use/settings
      if (pathname === "/computer-use/settings" && method === "GET") {
        const settings = await deps.settingsStore.load();
        writeJson(res, 200, settings);
        return true;
      }

      // 2. PATCH /computer-use/settings（免重启热启停与容器级字段 409 门控）
      if (pathname === "/computer-use/settings" && method === "PATCH") {
        const body = await readJsonBody(req, 16 * 1024);
        if (!record(body)) throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
        const forceStopActive = body.forceStopActive === true;
        const current = await deps.settingsStore.load();
        const patch: ComputerUseSettingsPatch = {
          ...(typeof body.enabled === "boolean" ? { enabled: body.enabled } : {}),
          ...(typeof body.provider === "string" ? { provider: body.provider as ComputerUseSettingsPatch["provider"] } : {}),
          ...(record(body.docker) ? { docker: body.docker as ComputerUseSettingsPatch["docker"] } : {}),
        };
        const willDisable = body.enabled === false && current.enabled;
        const requiresContainerRebuild = current.enabled && hasContainerRebuildChange(current, patch);
        const activeCount = deps.service.activeSessionCount();

        if ((willDisable || requiresContainerRebuild) && activeCount > 0 && !forceStopActive) {
          writeJson(res, 409, {
            error: "COMPUTER_USE_BUSY",
            message: willDisable
              ? "当前有活跃的隔离浏览器会话，请先停止会话或确认强制关闭。"
              : "当前有活跃的浏览器会话，修改运行模式或容器配置需先停止会话或确认强制应用。",
            details: { activeSessionCount: activeCount },
          });
          return true;
        }

        const updated = await deps.settingsStore.save(patch);
        cachedStatus = undefined;

        if (!updated.enabled) {
          deps.imageManager.cancelPull();
        }
        if ((willDisable || requiresContainerRebuild) && activeCount > 0) {
          await deps.service.stopAllActive();
        }
        await deps.backend.applyConfig(deps.settingsStore.toComputerUseConfig(updated));
        writeJson(res, 200, updated);
        return true;
      }

      // 3. GET /computer-use/sandbox/status
      if (pathname === "/computer-use/sandbox/status" && method === "GET") {
        writeJson(res, 200, await buildStatusView());
        return true;
      }

      // 4. GET /computer-use/sandbox/image/pull（纯内存 O(1)）
      if (pathname === "/computer-use/sandbox/image/pull" && method === "GET") {
        writeJson(res, 200, deps.imageManager.getPullSnapshot());
        return true;
      }

      // 5. POST /computer-use/sandbox/image/pull
      if (pathname === "/computer-use/sandbox/image/pull" && method === "POST") {
        const raw = await readJsonBody(req, 8 * 1024).catch(() => ({}));
        const body = record(raw) ? raw : {};
        const settings = await deps.settingsStore.load();
        cachedStatus = undefined;
        const snap = deps.imageManager.startPull({
          targetImage: settings.docker.image,
          manifestUrl: typeof body.manifestUrl === "string" && body.manifestUrl.trim()
            ? body.manifestUrl.trim()
            : settings.docker.manifestUrl,
          archiveUrl: typeof body.archiveUrl === "string" && body.archiveUrl.trim()
            ? body.archiveUrl.trim()
            : undefined,
          expectedSha256: typeof body.expectedSha256 === "string" && body.expectedSha256.trim()
            ? body.expectedSha256.trim()
            : undefined,
          imageTag: typeof body.imageTag === "string" && body.imageTag.trim()
            ? body.imageTag.trim()
            : undefined,
        });
        writeJson(res, 202, snap);
        return true;
      }

      // 6. POST /computer-use/sandbox/image/pull/cancel
      if (pathname === "/computer-use/sandbox/image/pull/cancel" && method === "POST") {
        cachedStatus = undefined;
        writeJson(res, 200, deps.imageManager.cancelPull());
        return true;
      }

      // 7. DELETE /computer-use/sandbox/image（无活跃会话时先清掉空闲/暂停的 shared-pool 容器防 409 死锁）
      if (pathname === "/computer-use/sandbox/image" && method === "DELETE") {
        const settings = await deps.settingsStore.load();
        cachedStatus = undefined;
        const activeCount = deps.service.activeSessionCount();
        if (activeCount === 0) {
          await deps.backend.teardownIdleSharedContainer();
        }
        const result = await deps.imageManager.removeImage(
          settings.docker.image,
          activeCount,
        );
        writeJson(res, 200, result);
        return true;
      }

      // 8. DELETE /computer-use/sandbox/shared-profile（清空共享登录态）
      if (pathname === "/computer-use/sandbox/shared-profile" && method === "DELETE") {
        cachedStatus = undefined;
        await deps.backend.clearPersistentProfile("shared-default");
        writeJson(res, 200, { ok: true, cleared: true });
        return true;
      }

      // 9. GET /computer-use/secrets（仅返回脱敏凭据列表，严禁返回明文密码）
      if (pathname === "/computer-use/secrets" && method === "GET") {
        if (!deps.secretStore) throw new ComputerUseError("COMPUTER_USE_UNAVAILABLE");
        const items = await deps.secretStore.listPublic();
        writeJson(res, 200, { ok: true, items });
        return true;
      }

      // 10. POST /computer-use/secrets（新增加密凭据，Origin 严格 HTTPS 校验）
      if (pathname === "/computer-use/secrets" && method === "POST") {
        if (!deps.secretStore) throw new ComputerUseError("COMPUTER_USE_UNAVAILABLE");
        const body = await readJsonBody(req, 16 * 1024);
        if (!record(body)) {
          writeJson(res, 400, { ok: false, error: "invalid_secret_payload", message: "请求体格式无效" });
          return true;
        }
        const item = await deps.secretStore.create({
          label: String(body.label ?? ""),
          allowedOrigins: Array.isArray(body.allowedOrigins) ? body.allowedOrigins.map(String) : [],
          ...(typeof body.username === "string" ? { username: body.username } : {}),
          password: typeof body.password === "string" ? body.password : "",
          ...(Array.isArray(body.boundBotIds) ? { boundBotIds: body.boundBotIds.map(String) } : {}),
        });
        writeJson(res, 201, { ok: true, item });
        return true;
      }

      // 11. DELETE /computer-use/secrets/:secretId
      const deleteSecretMatch = /^\/computer-use\/secrets\/([A-Za-z0-9_-]{4,64})$/.exec(pathname);
      if (deleteSecretMatch && method === "DELETE") {
        if (!deps.secretStore) throw new ComputerUseError("COMPUTER_USE_UNAVAILABLE");
        const deleted = await deps.secretStore.delete(deleteSecretMatch[1]!);
        if (!deleted) {
          writeJson(res, 404, { ok: false, error: "secret_not_found", message: "未找到对应凭据" });
          return true;
        }
        writeJson(res, 200, { ok: true, deleted: true });
        return true;
      }

      throw new ComputerUseError("COMPUTER_USE_NOT_FOUND");
    } catch (error) {
      if (error instanceof BrowserSecretValidationError) {
        writeJson(res, error.statusCode, {
          ok: false,
          error: "invalid_browser_secret",
          message: error.message,
        });
        return true;
      }
      if (error instanceof SandboxImageError) {
        writeJson(res, error.statusCode, {
          error: error.code,
          message: error.message,
          ...(error.details ? { details: error.details } : {}),
        });
        return true;
      }
      const mapped = computerUseErrorResponse(error);
      writeJson(res, mapped.status, mapped.body);
      return true;
    }
  };
}
