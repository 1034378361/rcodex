import { writeRateLimitedJson } from "../auth-rate-limiter.js";
import {
  buildConsoleQrAuthUri,
  parseRequesterDeviceSummary,
  renderConsoleQrSvg,
  resolveConsoleQrClientContext,
  selectConsoleQrLanBaseUrl,
  type ConsoleQrLookupError,
} from "../console-qr-login.js";
import { readJsonBody } from "../http-json-body.js";
import {
  buildRequestOrigin,
  hasString,
  isRecord,
  NO_STORE_HEADERS,
  writeJson,
} from "./gateway-http-utils.js";
import type {
  GatewayHttpRequestContext,
  GatewayRouteDeps,
} from "./gateway-route-context.js";

const MAX_CONSOLE_QR_BODY_BYTES = 16 * 1024;
const CAPABILITIES_PATH = "/auth/console-qr/capabilities";
const CHALLENGES_PATH = "/auth/console-qr/challenges";
const POLL_PATH_PATTERN = /^\/auth\/console-qr\/challenges\/([^/]+)\/poll$/;
const INSPECT_PATH_PATTERN = /^\/api\/console-qr\/challenges\/([^/]+)$/;
const DECISION_PATH_PATTERN = /^\/api\/console-qr\/challenges\/([^/]+)\/decision$/;

function safeDecodeSegment(raw: string): string | undefined {
  try {
    return decodeURIComponent(raw);
  } catch {
    return undefined;
  }
}

function writeLookupError(
  res: GatewayHttpRequestContext["res"],
  error: ConsoleQrLookupError,
): void {
  if (error === "challenge_expired") {
    writeJson(res, 410, {
      error,
      message: "二维码已过期，请在电脑端刷新后重试",
    }, NO_STORE_HEADERS);
    return;
  }
  if (error === "challenge_already_resolved") {
    writeJson(res, 409, {
      error,
      message: "该登录请求已处理",
    }, NO_STORE_HEADERS);
    return;
  }
  writeJson(res, 404, {
    error: "challenge_not_found",
    message: "登录请求不存在或已失效",
  }, NO_STORE_HEADERS);
}

/**
 * 处理 Console 端公开局域网扫码登录路由：
 * - GET  /auth/console-qr/capabilities
 * - POST /auth/console-qr/challenges
 * - POST /auth/console-qr/challenges/:challengeId/poll
 */
export async function handleConsoleQrPublicRoutes(
  ctx: GatewayHttpRequestContext,
  deps: GatewayRouteDeps,
): Promise<boolean> {
  const { req, res, pathname, method } = ctx;

  if (pathname === CAPABILITIES_PATH) {
    if (method !== "GET") {
      writeJson(res, 405, { error: "method_not_allowed" }, NO_STORE_HEADERS);
      return true;
    }
    const available = Boolean(deps.consoleQrLoginStore && deps.gatewayInstanceId);
    const client = resolveConsoleQrClientContext(req, {
      trustLocalProxy: deps.config.consoleQrTrustLocalProxy,
    });
    writeJson(res, 200, {
      supported: available && client.allowed,
    }, NO_STORE_HEADERS);
    return true;
  }

  if (pathname === CHALLENGES_PATH) {
    if (method !== "POST") {
      writeJson(res, 405, { error: "method_not_allowed" }, NO_STORE_HEADERS);
      return true;
    }
    const client = resolveConsoleQrClientContext(req, {
      trustLocalProxy: deps.config.consoleQrTrustLocalProxy,
    });
    if (!client.allowed) {
      writeJson(res, 403, {
        error: "lan_direct_required",
        message: "仅限局域网或本机直连使用扫码登录",
      }, NO_STORE_HEADERS);
      return true;
    }
    const store = deps.consoleQrLoginStore;
    const gatewayInstanceId = deps.gatewayInstanceId;
    if (!store || !gatewayInstanceId) {
      writeJson(res, 503, {
        error: "console_qr_unavailable",
        message: "当前网关暂不支持扫码登录",
      }, NO_STORE_HEADERS);
      return true;
    }

    const requesterIp = client.requesterIp ?? "unknown";
    const limit = store.checkCreateRateLimit(requesterIp);
    if (!limit.allowed) {
      writeRateLimitedJson(res, limit.retryAfterSec, "生成二维码过于频繁，请稍后再试");
      return true;
    }

    try {
      await readJsonBody(req, MAX_CONSOLE_QR_BODY_BYTES);
    } catch {
      writeJson(res, 400, {
        error: "invalid_request",
        message: "请求体不是合法 JSON",
      }, NO_STORE_HEADERS);
      return true;
    }

    const created = store.createChallenge({
      requesterIp,
      requesterDevice: parseRequesterDeviceSummary(req.headers["user-agent"]),
      gatewayName: deps.config.gatewayName,
    });
    // 经受信任本机反代（如自签 :8443）进入时，固定按回环基准推导宿主机 http://<LAN_IP>:port，防止回退到自签 :8443。
    const currentOrigin = client.viaTrustedLocalProxy
      ? `http://127.0.0.1:${deps.config.port}`
      : buildRequestOrigin(req, deps.config.port);
    const lanBaseUrl = selectConsoleQrLanBaseUrl({
      host: deps.config.host,
      port: deps.config.port,
      currentOrigin,
    });
    const relayStatus = deps.relayController?.getStatus?.();
    const relayGatewayId = relayStatus?.enabled ? relayStatus.gatewayId : undefined;
    const qrUri = buildConsoleQrAuthUri({
      challengeId: created.challengeId,
      gatewayInstanceId,
      lanBaseUrl,
      relayGatewayId,
      gatewayName: deps.config.gatewayName,
    });
    const qrSvg = await renderConsoleQrSvg(qrUri);

    writeJson(res, 200, {
      challengeId: created.challengeId,
      pollSecret: created.pollSecret,
      qrUri,
      qrSvg,
      gatewayName: created.gatewayName,
      expiresAt: created.expiresAt,
      expiresInSeconds: created.expiresInSeconds,
      pollIntervalMs: created.pollIntervalMs,
    }, NO_STORE_HEADERS);
    return true;
  }

  const pollMatch = POLL_PATH_PATTERN.exec(pathname);
  if (pollMatch) {
    if (method !== "POST") {
      writeJson(res, 405, { error: "method_not_allowed" }, NO_STORE_HEADERS);
      return true;
    }
    const client = resolveConsoleQrClientContext(req, {
      trustLocalProxy: deps.config.consoleQrTrustLocalProxy,
    });
    if (!client.allowed) {
      writeJson(res, 403, {
        error: "lan_direct_required",
        message: "仅限局域网或本机直连使用扫码登录",
      }, NO_STORE_HEADERS);
      return true;
    }
    const store = deps.consoleQrLoginStore;
    if (!store) {
      writeJson(res, 503, {
        error: "console_qr_unavailable",
        message: "当前网关暂不支持扫码登录",
      }, NO_STORE_HEADERS);
      return true;
    }

    const requesterIp = client.requesterIp ?? "unknown";
    const limit = store.checkPollRateLimit(requesterIp);
    if (!limit.allowed) {
      writeRateLimitedJson(res, limit.retryAfterSec, "请求过于频繁，请稍后再试");
      return true;
    }

    const challengeId = safeDecodeSegment(pollMatch[1]!);
    if (!challengeId) {
      writeLookupError(res, "challenge_not_found");
      return true;
    }

    let body: unknown;
    try {
      body = await readJsonBody(req, MAX_CONSOLE_QR_BODY_BYTES);
    } catch {
      writeJson(res, 400, {
        error: "invalid_request",
        message: "请求体不是合法 JSON",
      }, NO_STORE_HEADERS);
      return true;
    }
    if (!isRecord(body) || !hasString(body.pollSecret)) {
      writeJson(res, 400, {
        error: "invalid_request",
        message: "缺少必填参数 pollSecret",
      }, NO_STORE_HEADERS);
      return true;
    }

    const result = store.pollChallenge({
      challengeId,
      pollSecret: body.pollSecret.trim(),
      requesterIp,
    });
    if (!result.ok) {
      writeLookupError(res, result.error);
      return true;
    }

    if (result.status === "approved") {
      writeJson(res, 200, {
        status: "approved",
        auth: {
          token: deps.config.authToken,
          username: deps.config.authUsername,
          gatewayName: deps.config.gatewayName,
          ...(deps.accountProfileStore
            ? { profile: deps.accountProfileStore.getProfile(deps.config.authUsername) }
            : {}),
        },
      }, NO_STORE_HEADERS);
      return true;
    }

    writeJson(res, 200, {
      status: result.status,
      expiresAt: result.expiresAt,
    }, NO_STORE_HEADERS);
    return true;
  }

  return false;
}

/**
 * 处理 Mobile App 端受保护的扫码确认与授权路由（强制 `authorizedAsUser === true`，拒绝 Board Token）：
 * - GET  /api/console-qr/challenges/:challengeId
 * - POST /api/console-qr/challenges/:challengeId/decision
 */
export async function handleConsoleQrProtectedRoutes(
  ctx: GatewayHttpRequestContext,
  deps: GatewayRouteDeps,
): Promise<boolean> {
  const { req, res, pathname, method } = ctx;

  const inspectMatch = INSPECT_PATH_PATTERN.exec(pathname);
  if (inspectMatch) {
    if (!ctx.authorizedAsUser) {
      writeJson(res, 401, {
        error: "unauthorized",
        message: "缺少有效认证信息",
      }, NO_STORE_HEADERS);
      return true;
    }
    if (method !== "GET") {
      writeJson(res, 405, { error: "method_not_allowed" }, NO_STORE_HEADERS);
      return true;
    }
    const store = deps.consoleQrLoginStore;
    if (!store) {
      writeJson(res, 503, {
        error: "console_qr_unavailable",
        message: "当前网关暂不支持扫码登录",
      }, NO_STORE_HEADERS);
      return true;
    }
    const challengeId = safeDecodeSegment(inspectMatch[1]!);
    if (!challengeId) {
      writeLookupError(res, "challenge_not_found");
      return true;
    }
    const result = store.inspectChallenge(challengeId);
    if (!result.ok) {
      writeLookupError(res, result.error);
      return true;
    }
    writeJson(res, 200, result.challenge, NO_STORE_HEADERS);
    return true;
  }

  const decisionMatch = DECISION_PATH_PATTERN.exec(pathname);
  if (decisionMatch) {
    if (!ctx.authorizedAsUser) {
      writeJson(res, 401, {
        error: "unauthorized",
        message: "缺少有效认证信息",
      }, NO_STORE_HEADERS);
      return true;
    }
    if (method !== "POST") {
      writeJson(res, 405, { error: "method_not_allowed" }, NO_STORE_HEADERS);
      return true;
    }
    const store = deps.consoleQrLoginStore;
    if (!store) {
      writeJson(res, 503, {
        error: "console_qr_unavailable",
        message: "当前网关暂不支持扫码登录",
      }, NO_STORE_HEADERS);
      return true;
    }
    const challengeId = safeDecodeSegment(decisionMatch[1]!);
    if (!challengeId) {
      writeLookupError(res, "challenge_not_found");
      return true;
    }

    let body: unknown;
    try {
      body = await readJsonBody(req, MAX_CONSOLE_QR_BODY_BYTES);
    } catch {
      writeJson(res, 400, {
        error: "invalid_request",
        message: "请求体不是合法 JSON",
      }, NO_STORE_HEADERS);
      return true;
    }
    const action = isRecord(body) ? body.action : undefined;
    if (action !== "approve" && action !== "reject") {
      writeJson(res, 400, {
        error: "invalid_request",
        message: "参数 action 必须为 approve 或 reject",
      }, NO_STORE_HEADERS);
      return true;
    }

    const result = store.decideChallenge(challengeId, action);
    if (!result.ok) {
      writeLookupError(res, result.error);
      return true;
    }
    writeJson(res, 200, {
      challengeId: result.challengeId,
      status: result.status,
    }, NO_STORE_HEADERS);
    return true;
  }

  return false;
}
