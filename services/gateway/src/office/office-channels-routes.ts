import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import {
  assertUniqueFeishuAppId,
  parseFeishuChannelConfig,
} from "../feishu-channel-config.js";
import type { IlinkBindingService } from "../ilink-binding-service.js";
import { ilinkNeedsUserMessage } from "../ilink-channel-state.js";
import type { NotificationChannel } from "../notification.js";
import type { NotificationChannelRegistry } from "../notification-channel.js";
import {
  scheduleRunOutput,
  type ReadScheduleRunOutput,
} from "../schedule-run-output.js";
import type { ScheduleStore } from "../schedule-store.js";
import { parseWeComWebhookUrl } from "../wecom-webhook-channel.js";
import type { DeliverablesIndex } from "./deliverables-index.js";
import type { OfficeRouteRequest, OfficeRouteResponse } from "./office-routes.js";
import {
  isPlainObject,
  OfficeActionError,
  stripPathsForUser,
  type OfficeChannelKind,
  type OfficeChannelPublicView,
} from "./office-types.js";

const OFFICE_PUSH_MIN_INTERVAL_MS = 3_000;
const OFFICE_PUSH_WINDOW_MS = 60_000;
const OFFICE_PUSH_MAX_PER_WINDOW = 10;
const OFFICE_PUSH_MAX_TRACKED_CHANNELS = 1_000;
const OFFICE_PUSH_TEXT_MAX_BYTES = 64 * 1024;
const OFFICE_PUSH_TEXT_MAX_CHARS = 4_000;
const OFFICE_TEXT_EXTS = new Set([".md", ".txt", ".csv"]);

const OFFICE_CATEGORY_LABELS: Record<string, string> = {
  doc: "文档",
  sheet: "表格",
  ppt: "演示文稿",
  pdf: "PDF 文档",
  image: "图片",
};

const CHANNEL_ERROR_MESSAGES: Record<string, string> = {
  ilink_context_required: "请先用微信给刚绑定的账号发一句「你好」完成激活，再测试推送。",
  ilink_binding_not_found: "扫码会话不存在或已过期，请重新生成二维码。",
  ilink_binding_cancelled: "本次扫码绑定已取消。",
  ilink_binding_expired: "二维码已过期，请重新生成后再扫码。",
  ilink_binding_account_mismatch: "请使用原绑定微信账号扫码重新登录。",
  ilink_recipient_missing: "未识别到微信接收账号，请重新扫码绑定。",
  ilink_channel_changed: "原微信通道信息已变更，请刷新列表后重试。",
  ilink_channel_required: "当前通道不是个人微信通道。",
  ilink_http_error: "微信服务暂时不可用，请稍后重试。",
  feishu_plugin_not_installed: "尚未安装飞书插件，请先安装并启用飞书通道插件后再配置。",
  feishu_app_id_required: "请填写飞书应用的 App ID。",
  feishu_app_secret_required: "请填写飞书应用的 App Secret。",
  feishu_domain_invalid: "飞书服务区域仅支持国内版（飞书）或国际版（Lark）。",
  feishu_app_already_exists: "该飞书 App ID 已被其他启用中的通道占用。",
  feishu_config_invalid: "飞书配置信息格式不正确，请检查后重试。",
  feishu_send_failed: "飞书消息发送失败，请检查机器人权限与群聊可见范围。",
  wecom_webhook_invalid: "请填写有效的企业微信群机器人地址（仅支持 https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=...）。",
  wecom_rate_limited: "企业微信推送触发频率限制，请稍候再试。",
  wecom_redirect_blocked: "企业微信推送地址发生异常重定向，已为安全起见拦截。",
  wecom_network_timeout: "连接企业微信超时，请检查网络后重试。",
  wecom_network_error: "连接企业微信失败，请检查网络后重试。",
  wecom_http_error: "企业微信服务返回异常状态，请稍后重试。",
  wecom_send_failed: "企业微信消息发送失败，请核对机器人是否仍在群内。",
  notification_channel_disabled: "该消息通道已暂停，请先启用后再发送。",
  notification_adapter_not_found: "当前消息通道暂不支持发送，请检查服务插件状态。",
  notification_channel_not_found: "未找到对应的消息通道。",
  notification_send_failed: "消息推送失败，请稍后重试。",
};

export interface OfficeChannelRouteDeps {
  scheduleStore?: ScheduleStore;
  notificationRegistry?: NotificationChannelRegistry;
  ilinkBindingService?: IlinkBindingService;
  ilinkWorker?: { refresh(channelId: string): void; remove?(channelId: string): void };
  isFeishuPluginInstalled?: () => boolean;
  feishuWorker?: { refresh(channelId: string): void; remove?(channelId: string): void };
  deliverablesIndex?: DeliverablesIndex;
  readScheduleRunOutput?: ReadScheduleRunOutput;
  now?: () => Date;
}

/** 仅识别办公模式展示的三类通道（严格排除 telegram 等非办公通道）。 */
export function toOfficeChannelKind(type: NotificationChannel["type"]): OfficeChannelKind | undefined {
  if (type === "ilink") return "wechat";
  if (type === "feishu") return "feishu";
  if (type === "wecom_webhook") return "wecom";
  return undefined;
}

/** 将底层错误码统一映射为办公中文人话，绝不吐出原始堆栈、密钥或磁盘路径。 */
export function mapChannelErrorToChinese(code: string | undefined): string | undefined {
  if (!code) return undefined;
  const clean = code.trim();
  if (!clean) return undefined;
  if (CHANNEL_ERROR_MESSAGES[clean]) return CHANNEL_ERROR_MESSAGES[clean];
  if (clean.startsWith("ilink_http_error")) return CHANNEL_ERROR_MESSAGES.ilink_http_error;
  if (clean.startsWith("feishu_")) return "飞书通道配置或发送失败，请检查应用凭据与权限。";
  if (clean.startsWith("wecom_")) return "企业微信通道配置或发送失败，请检查机器人地址。";
  if (clean.startsWith("ilink_")) return "个人微信通道暂不可用，请尝试重新扫码绑定。";
  return "消息通道操作失败，请稍后重试。";
}

function maskAccountId(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  if (trimmed.length <= 6) return `${trimmed.slice(0, 1)}****${trimmed.slice(-1)}`;
  return `${trimmed.slice(0, 4)}****${trimmed.slice(-4)}`;
}

/** 统一脱敏投影：严禁出现 webhookUrl、原始 key、appSecret、token 与 contextTokens。 */
export function toOfficeChannelPublicView(channel: NotificationChannel): OfficeChannelPublicView {
  const kind = toOfficeChannelKind(channel.type);
  if (!kind) {
    throw new OfficeActionError({
      statusCode: 404,
      errorCode: "CHANNEL_NOT_FOUND",
      userMessage: "未找到对应的办公消息通道。",
      retryable: false,
    });
  }
  const errorCode = channel.lastDeliveryErrorCode || channel.lastErrorCode;
  const lastErrorText = mapChannelErrorToChinese(errorCode);
  return {
    id: channel.id,
    kind,
    name: stripPathsForUser(channel.name),
    capabilityMode: kind === "wecom" ? "push_only" : "bidirectional",
    enabled: channel.enabled,
    status: channel.status,
    ...(kind === "wechat" ? { needsActivationMessage: ilinkNeedsUserMessage(channel) } : {}),
    ...(kind === "wechat" && channel.accountId ? { accountMasked: maskAccountId(channel.accountId) } : {}),
    ...(kind === "feishu" && channel.feishu
      ? {
          accountMasked: maskAccountId(channel.feishu.appId),
          feishuAppId: channel.feishu.appId,
          feishuHasSecret: channel.feishu.appSecret.length > 0,
        }
      : {}),
    ...(kind === "wecom" && channel.wecom
      ? { accountMasked: channel.wecom.keyMasked }
      : {}),
    ...(channel.lastConnectedAt ? { lastConnectedAt: channel.lastConnectedAt } : {}),
    ...(channel.lastDeliveryAt ? { lastDeliveryAt: channel.lastDeliveryAt } : {}),
    ...(lastErrorText ? { lastErrorText } : {}),
    createdAt: channel.createdAt,
    updatedAt: channel.updatedAt,
  };
}

/**
 * 单通道主动推送滑动窗口限流（O(1) 内存态）：
 * - 最小间隔 3 秒；60 秒内最多 10 次（为企微 20 条/分硬限预留定时推送余量）。
 */
const pushHistoryByChannel = new Map<string, number[]>();

export function resetOfficeChannelPushLimiterForTest(): void {
  pushHistoryByChannel.clear();
}

function checkAndRecordPushRateLimit(channelId: string, nowMs: number): void {
  if (pushHistoryByChannel.size > OFFICE_PUSH_MAX_TRACKED_CHANNELS) {
    for (const [id, timestamps] of pushHistoryByChannel) {
      const kept = timestamps.filter((t) => nowMs - t < OFFICE_PUSH_WINDOW_MS);
      if (kept.length === 0) pushHistoryByChannel.delete(id);
      else pushHistoryByChannel.set(id, kept);
    }
  }
  const existing = (pushHistoryByChannel.get(channelId) ?? []).filter(
    (t) => nowMs - t < OFFICE_PUSH_WINDOW_MS,
  );
  const last = existing[existing.length - 1];
  if (last !== undefined && nowMs - last < OFFICE_PUSH_MIN_INTERVAL_MS) {
    const retryAfterSeconds = Math.max(1, Math.ceil((OFFICE_PUSH_MIN_INTERVAL_MS - (nowMs - last)) / 1000));
    throw new OfficeActionError({
      statusCode: 429,
      errorCode: "CHANNEL_PUSH_RATE_LIMITED",
      userMessage: `推送过于频繁，请 ${retryAfterSeconds} 秒后再试。`,
      retryable: true,
    });
  }
  if (existing.length >= OFFICE_PUSH_MAX_PER_WINDOW) {
    const oldest = existing[0]!;
    const retryAfterSeconds = Math.max(1, Math.ceil((OFFICE_PUSH_WINDOW_MS - (nowMs - oldest)) / 1000));
    throw new OfficeActionError({
      statusCode: 429,
      errorCode: "CHANNEL_PUSH_RATE_LIMITED",
      userMessage: `推送过于频繁，请 ${retryAfterSeconds} 秒后再试。`,
      retryable: true,
    });
  }
  existing.push(nowMs);
  pushHistoryByChannel.set(channelId, existing);
}

function decodeSegment(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw new OfficeActionError({
      statusCode: 400,
      errorCode: "INVALID_PATH_PARAM",
      userMessage: "请求参数编码不正确。",
      retryable: false,
    });
  }
}

function requireStore(deps: OfficeChannelRouteDeps): ScheduleStore {
  if (!deps.scheduleStore) {
    throw new OfficeActionError({
      statusCode: 503,
      errorCode: "CHANNEL_SERVICE_UNAVAILABLE",
      userMessage: "消息通道服务暂不可用。",
      retryable: true,
    });
  }
  return deps.scheduleStore;
}

function requireOfficeChannel(store: ScheduleStore, channelId: string): NotificationChannel {
  const channel = store.getChannel(channelId);
  if (!channel || !toOfficeChannelKind(channel.type)) {
    throw new OfficeActionError({
      statusCode: 404,
      errorCode: "CHANNEL_NOT_FOUND",
      userMessage: "未找到对应的消息通道。",
      retryable: false,
    });
  }
  return channel;
}

function mapKnownChannelError(error: unknown): OfficeActionError {
  if (error instanceof OfficeActionError) return error;
  const code = error instanceof Error ? error.message : "";
  if (code === "wecom_webhook_invalid") {
    return new OfficeActionError({
      statusCode: 400,
      errorCode: "WECOM_WEBHOOK_INVALID",
      userMessage: CHANNEL_ERROR_MESSAGES.wecom_webhook_invalid!,
      retryable: false,
    });
  }
  if (code === "feishu_plugin_not_installed") {
    return new OfficeActionError({
      statusCode: 409,
      errorCode: "FEISHU_PLUGIN_UNAVAILABLE",
      userMessage: CHANNEL_ERROR_MESSAGES.feishu_plugin_not_installed!,
      retryable: false,
    });
  }
  if (code === "feishu_app_already_exists") {
    return new OfficeActionError({
      statusCode: 409,
      errorCode: "FEISHU_APP_DUPLICATE",
      userMessage: CHANNEL_ERROR_MESSAGES.feishu_app_already_exists!,
      retryable: false,
    });
  }
  if (code === "ilink_binding_not_found") {
    return new OfficeActionError({
      statusCode: 404,
      errorCode: "WECHAT_QR_NOT_FOUND",
      userMessage: CHANNEL_ERROR_MESSAGES.ilink_binding_not_found!,
      retryable: false,
    });
  }
  if (code === "ilink_binding_expired") {
    return new OfficeActionError({
      statusCode: 410,
      errorCode: "WECHAT_QR_EXPIRED",
      userMessage: CHANNEL_ERROR_MESSAGES.ilink_binding_expired!,
      retryable: false,
    });
  }
  if (code === "ilink_binding_account_mismatch") {
    return new OfficeActionError({
      statusCode: 409,
      errorCode: "WECHAT_ACCOUNT_MISMATCH",
      userMessage: CHANNEL_ERROR_MESSAGES.ilink_binding_account_mismatch!,
      retryable: false,
    });
  }
  if (code === "notification_channel_not_found") {
    return new OfficeActionError({
      statusCode: 404,
      errorCode: "CHANNEL_NOT_FOUND",
      userMessage: CHANNEL_ERROR_MESSAGES.notification_channel_not_found!,
      retryable: false,
    });
  }
  if (code === "notification_channel_disabled") {
    return new OfficeActionError({
      statusCode: 409,
      errorCode: "CHANNEL_DISABLED",
      userMessage: CHANNEL_ERROR_MESSAGES.notification_channel_disabled!,
      retryable: false,
    });
  }
  const message = mapChannelErrorToChinese(code);
  return new OfficeActionError({
    statusCode: code.startsWith("ilink_http_error") ? 502 : 400,
    errorCode: code ? code.toUpperCase().replace(/[^A-Z0-9_]/g, "_").slice(0, 48) : "CHANNEL_REQUEST_FAILED",
    userMessage: message ?? "消息通道操作失败，请检查配置后重试。",
    retryable: code.startsWith("ilink_http_error"),
  });
}

function normalizeFeishuBodyForEdit(body: Record<string, unknown>, isEdit: boolean): Record<string, unknown> {
  const out: Record<string, unknown> = { ...body };
  if (isEdit) {
    // 编辑时密文字段留空或仅空白表示保持原值不变。
    for (const secretKey of ["appSecret", "encryptKey", "verificationToken"]) {
      if (typeof out[secretKey] === "string" && !out[secretKey].trim()) {
        delete out[secretKey];
      }
    }
    if (typeof out.appId === "string" && !out.appId.trim()) {
      delete out.appId;
    }
  }
  return out;
}

function assertChannelSendable(channel: NotificationChannel, deps: OfficeChannelRouteDeps): void {
  if (!channel.enabled) {
    throw new OfficeActionError({
      statusCode: 409,
      errorCode: "CHANNEL_DISABLED",
      userMessage: CHANNEL_ERROR_MESSAGES.notification_channel_disabled!,
      retryable: false,
    });
  }
  if (channel.type === "feishu" && !deps.isFeishuPluginInstalled?.()) {
    throw new OfficeActionError({
      statusCode: 409,
      errorCode: "FEISHU_PLUGIN_UNAVAILABLE",
      userMessage: CHANNEL_ERROR_MESSAGES.feishu_plugin_not_installed!,
      retryable: false,
    });
  }
  if (channel.type === "ilink" && ilinkNeedsUserMessage(channel)) {
    throw new OfficeActionError({
      statusCode: 409,
      errorCode: "WECHAT_ACTIVATION_REQUIRED",
      userMessage: CHANNEL_ERROR_MESSAGES.ilink_context_required!,
      retryable: false,
    });
  }
}

function computeTruncatedFlag(channel: NotificationChannel, text: string): boolean {
  const bytes = Buffer.byteLength(text, "utf8");
  if (channel.type === "wecom_webhook") return bytes > 3_600;
  if (channel.type === "feishu") return bytes > 24 * 1024;
  return false;
}

async function buildDeliverablePushContent(
  deps: OfficeChannelRouteDeps,
  artifactId: string,
): Promise<{ title: string; content: string; summary: string }> {
  if (!deps.deliverablesIndex) {
    throw new OfficeActionError({
      statusCode: 503,
      errorCode: "DELIVERABLES_UNAVAILABLE",
      userMessage: "成果库服务暂不可用。",
      retryable: true,
    });
  }
  const record = await deps.deliverablesIndex.getInternalRecord(artifactId);
  if (!record) {
    throw new OfficeActionError({
      statusCode: 404,
      errorCode: "DELIVERABLE_NOT_FOUND",
      userMessage: "未找到对应的成果文件。",
      retryable: false,
    });
  }
  const typeLabel = OFFICE_CATEGORY_LABELS[record.category] ?? "文件";
  const tagsLine = record.projectTags?.length ? `\n标签：${record.projectTags.join("、")}` : "";
  const title = stripPathsForUser(record.displayTitle || record.fileName);
  const metaHeader = `类型：${typeLabel} · 版本：${record.versionLabel}${tagsLine}`;
  const ext = (record.ext || path.extname(record.fileName)).toLowerCase();

  if (OFFICE_TEXT_EXTS.has(ext) && record.sizeBytes <= OFFICE_PUSH_TEXT_MAX_BYTES) {
    try {
      const raw = await fs.readFile(record.storageFilePath, "utf8");
      const cleaned = stripPathsForUser(raw).trim();
      if (cleaned) {
        const sliced = cleaned.length > OFFICE_PUSH_TEXT_MAX_CHARS
          ? `${cleaned.slice(0, OFFICE_PUSH_TEXT_MAX_CHARS)}……（完整内容请在 rCodex 查看）`
          : cleaned;
        return {
          title,
          summary: sliced.slice(0, 500),
          content: `${metaHeader}\n\n${sliced}`,
        };
      }
    } catch {
      // 文件不可读时降级为结构化元信息摘要，绝不泄露磁盘路径或堆栈。
    }
  }

  const snippet = stripPathsForUser(record.contentSummary || record.snippetPreview || "").trim();
  const bodyLines = [
    metaHeader,
    ...(snippet ? ["", snippet.slice(0, 800)] : []),
    "",
    "完整原件请在 rCodex 查看。",
  ];
  const content = bodyLines.join("\n");
  return {
    title,
    summary: content.slice(0, 500),
    content,
  };
}

/**
 * 统一办公通道路由处理器（`/office/channels*`）。
 * 严禁泄露任何明文密钥、webhookUrl、原始 key、绝对磁盘路径或堆栈。
 */
export async function handleOfficeChannelRoutes(
  request: OfficeRouteRequest,
  deps: OfficeChannelRouteDeps,
): Promise<OfficeRouteResponse | undefined> {
  const { method, pathname } = request;
  if (pathname !== "/office/channels" && !pathname.startsWith("/office/channels/")) {
    return undefined;
  }
  const nowFn = deps.now ?? (() => new Date());

  try {
    if (pathname === "/office/channels" && method === "GET") {
      const store = requireStore(deps);
      const channels = store
        .listChannels()
        .filter((ch) => Boolean(toOfficeChannelKind(ch.type)))
        .map(toOfficeChannelPublicView);
      return {
        statusCode: 200,
        body: {
          ok: true,
          channels,
          capabilities: {
            feishuPluginReady: Boolean(deps.isFeishuPluginInstalled?.()),
          },
        },
      };
    }

    if (pathname === "/office/channels/wechat/qr" && method === "POST") {
      if (!deps.ilinkBindingService) {
        throw new OfficeActionError({
          statusCode: 503,
          errorCode: "WECHAT_SERVICE_UNAVAILABLE",
          userMessage: "个人微信绑定服务暂不可用。",
          retryable: true,
        });
      }
      const raw = await request.readBody(8 * 1024).catch(() => ({}));
      const body = isPlainObject(raw) ? raw : {};
      const channelId = typeof body.channelId === "string" && body.channelId.trim()
        ? body.channelId.trim()
        : undefined;
      const created = await deps.ilinkBindingService.create(channelId);
      return {
        statusCode: 201,
        body: {
          ok: true,
          sessionId: created.bindingId,
          bindingId: created.bindingId,
          qrUrl: created.scanContent,
          scanContent: created.scanContent,
          ...(created.qrSvg ? { qrSvg: created.qrSvg } : {}),
          expiresAt: created.expiresAt,
        },
      };
    }

    const wechatQrMatch = pathname.match(/^\/office\/channels\/wechat\/qr\/([^/]+)$/);
    if (wechatQrMatch && method === "GET") {
      if (!deps.ilinkBindingService) {
        throw new OfficeActionError({
          statusCode: 503,
          errorCode: "WECHAT_SERVICE_UNAVAILABLE",
          userMessage: "个人微信绑定服务暂不可用。",
          retryable: true,
        });
      }
      const store = requireStore(deps);
      const sessionId = decodeSegment(wechatQrMatch[1]!);
      const polled = await deps.ilinkBindingService.poll(sessionId);
      const status = typeof polled.status === "string" ? polled.status : "wait";
      if (status === "confirmed" && isPlainObject(polled.channel) && typeof polled.channel.id === "string") {
        const saved = store.getChannel(polled.channel.id);
        const view = saved ? toOfficeChannelPublicView(saved) : undefined;
        const needsActivationMessage = view?.needsActivationMessage ?? false;
        return {
          statusCode: 200,
          body: {
            ok: true,
            status,
            ...(view ? { channel: view } : {}),
            needsActivationMessage,
            ...(needsActivationMessage
              ? { hintText: CHANNEL_ERROR_MESSAGES.ilink_context_required }
              : {}),
          },
        };
      }
      return {
        statusCode: 200,
        body: {
          ok: true,
          status,
        },
      };
    }

    if (wechatQrMatch && method === "DELETE") {
      if (!deps.ilinkBindingService) {
        return { statusCode: 200, body: { ok: true } };
      }
      const sessionId = decodeSegment(wechatQrMatch[1]!);
      deps.ilinkBindingService.cancel(sessionId);
      return { statusCode: 200, body: { ok: true } };
    }

    if (pathname === "/office/channels/feishu" && method === "POST") {
      const store = requireStore(deps);
      if (!deps.isFeishuPluginInstalled?.()) {
        throw new OfficeActionError({
          statusCode: 409,
          errorCode: "FEISHU_PLUGIN_UNAVAILABLE",
          userMessage: CHANNEL_ERROR_MESSAGES.feishu_plugin_not_installed!,
          retryable: false,
        });
      }
      const raw = await request.readBody(32 * 1024);
      const body = isPlainObject(raw) ? raw : {};
      const config = parseFeishuChannelConfig(body);
      assertUniqueFeishuAppId(store.listChannels(), config.appId);
      const nowIso = nowFn().toISOString();
      const name = typeof body.name === "string" && body.name.trim()
        ? stripPathsForUser(body.name.trim()).slice(0, 80)
        : "飞书办公通知";
      const channel = store.saveChannel({
        id: `channel-${randomUUID()}`,
        type: "feishu",
        name,
        enabled: true,
        status: "pending",
        feishu: config,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      deps.feishuWorker?.refresh(channel.id);
      return {
        statusCode: 201,
        body: { ok: true, channel: toOfficeChannelPublicView(channel) },
      };
    }

    const feishuUpdateMatch = pathname.match(/^\/office\/channels\/([^/]+)\/feishu$/);
    if (feishuUpdateMatch && (method === "PUT" || method === "PATCH")) {
      const store = requireStore(deps);
      if (!deps.isFeishuPluginInstalled?.()) {
        throw new OfficeActionError({
          statusCode: 409,
          errorCode: "FEISHU_PLUGIN_UNAVAILABLE",
          userMessage: CHANNEL_ERROR_MESSAGES.feishu_plugin_not_installed!,
          retryable: false,
        });
      }
      const channelId = decodeSegment(feishuUpdateMatch[1]!);
      const channel = requireOfficeChannel(store, channelId);
      if (channel.type !== "feishu" || !channel.feishu) {
        throw new OfficeActionError({
          statusCode: 404,
          errorCode: "CHANNEL_NOT_FOUND",
          userMessage: "未找到对应的飞书通道。",
          retryable: false,
        });
      }
      const raw = await request.readBody(32 * 1024);
      const body = normalizeFeishuBodyForEdit(isPlainObject(raw) ? raw : {}, true);
      const config = parseFeishuChannelConfig(body, channel.feishu);
      assertUniqueFeishuAppId(store.listChannels(), config.appId, channelId);
      const updated = store.saveChannel({
        ...channel,
        name: typeof body.name === "string" && body.name.trim()
          ? stripPathsForUser(body.name.trim()).slice(0, 80)
          : channel.name,
        status: channel.enabled ? "pending" : "disabled",
        feishu: config,
        updatedAt: nowFn().toISOString(),
      });
      deps.feishuWorker?.refresh(channelId);
      return {
        statusCode: 200,
        body: { ok: true, channel: toOfficeChannelPublicView(updated) },
      };
    }

    if (pathname === "/office/channels/wecom" && method === "POST") {
      const store = requireStore(deps);
      const raw = await request.readBody(16 * 1024);
      const body = isPlainObject(raw) ? raw : {};
      const wecom = parseWeComWebhookUrl(typeof body.webhookUrl === "string" ? body.webhookUrl : "");
      const nowIso = nowFn().toISOString();
      const name = typeof body.name === "string" && body.name.trim()
        ? stripPathsForUser(body.name.trim()).slice(0, 80)
        : "企业微信群";
      const channel = store.saveChannel({
        id: `channel-${randomUUID()}`,
        type: "wecom_webhook",
        name,
        enabled: true,
        status: "connected",
        wecom,
        lastConnectedAt: nowIso,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      return {
        statusCode: 201,
        body: { ok: true, channel: toOfficeChannelPublicView(channel) },
      };
    }

    const wecomUpdateMatch = pathname.match(/^\/office\/channels\/([^/]+)\/wecom$/);
    if (wecomUpdateMatch && (method === "PUT" || method === "PATCH")) {
      const store = requireStore(deps);
      const channelId = decodeSegment(wecomUpdateMatch[1]!);
      const channel = requireOfficeChannel(store, channelId);
      if (channel.type !== "wecom_webhook" || !channel.wecom) {
        throw new OfficeActionError({
          statusCode: 404,
          errorCode: "CHANNEL_NOT_FOUND",
          userMessage: "未找到对应的企业微信群通道。",
          retryable: false,
        });
      }
      const raw = await request.readBody(16 * 1024);
      const body = isPlainObject(raw) ? raw : {};
      const rawUrl = typeof body.webhookUrl === "string" ? body.webhookUrl.trim() : "";
      const nextWecom = rawUrl ? parseWeComWebhookUrl(rawUrl) : channel.wecom;
      const updated = store.saveChannel({
        ...channel,
        name: typeof body.name === "string" && body.name.trim()
          ? stripPathsForUser(body.name.trim()).slice(0, 80)
          : channel.name,
        status: channel.enabled ? "connected" : "disabled",
        wecom: nextWecom,
        updatedAt: nowFn().toISOString(),
      });
      return {
        statusCode: 200,
        body: { ok: true, channel: toOfficeChannelPublicView(updated) },
      };
    }

    if (pathname === "/office/channels/push" && method === "POST") {
      const store = requireStore(deps);
      if (!deps.notificationRegistry) {
        throw new OfficeActionError({
          statusCode: 503,
          errorCode: "CHANNEL_SERVICE_UNAVAILABLE",
          userMessage: "消息推送服务暂不可用。",
          retryable: true,
        });
      }
      const raw = await request.readBody(16 * 1024);
      const body = isPlainObject(raw) ? raw : {};
      const channelId = typeof body.channelId === "string" ? body.channelId.trim() : "";
      const sourceType = body.sourceType;
      if (!channelId || (sourceType !== "schedule_run" && sourceType !== "deliverable")) {
        throw new OfficeActionError({
          statusCode: 400,
          errorCode: "INVALID_PUSH_REQUEST",
          userMessage: "请选择目标消息通道与要推送的内容。",
          retryable: false,
        });
      }
      const channel = requireOfficeChannel(store, channelId);
      assertChannelSendable(channel, deps);

      let eventTitle = "";
      let eventSummary = "";
      let eventContent = "";
      let scheduleIdForEvent = "office-push";
      let runIdForEvent = `push-${randomUUID().slice(0, 12)}`;

      if (sourceType === "schedule_run") {
        const scheduleId = typeof body.scheduleId === "string" ? body.scheduleId.trim() : "";
        const runId = typeof body.runId === "string" ? body.runId.trim() : "";
        if (!scheduleId || !runId) {
          throw new OfficeActionError({
            statusCode: 400,
            errorCode: "BRIEFING_REF_REQUIRED",
            userMessage: "缺少要推送的汇报记录信息。",
            retryable: false,
          });
        }
        const run = store.getRun(runId);
        if (!run || run.scheduleId !== scheduleId) {
          throw new OfficeActionError({
            statusCode: 404,
            errorCode: "SCHEDULE_RUN_NOT_FOUND",
            userMessage: "未找到对应的汇报记录。",
            retryable: false,
          });
        }
        const schedule = store.getSchedule(scheduleId);
        const saved = deps.readScheduleRunOutput?.(run);
        const resolved = scheduleRunOutput(run, saved);
        const cleanText = resolved.content ? stripPathsForUser(resolved.content).trim() : "";
        if (!cleanText) {
          throw new OfficeActionError({
            statusCode: 400,
            errorCode: "BRIEFING_EMPTY",
            userMessage: "这条汇报暂无可推送的正文内容。",
            retryable: false,
          });
        }
        eventTitle = stripPathsForUser(schedule?.name ?? "定时汇报");
        eventContent = cleanText;
        eventSummary = cleanText.slice(0, 500);
        scheduleIdForEvent = scheduleId;
        runIdForEvent = runId;
      } else {
        const artifactId = typeof body.artifactId === "string" ? body.artifactId.trim() : "";
        if (!artifactId) {
          throw new OfficeActionError({
            statusCode: 400,
            errorCode: "DELIVERABLE_REF_REQUIRED",
            userMessage: "缺少要推送的成果标识。",
            retryable: false,
          });
        }
        const payload = await buildDeliverablePushContent(deps, artifactId);
        eventTitle = payload.title;
        eventContent = payload.content;
        eventSummary = payload.summary;
      }

      const now = nowFn();
      checkAndRecordPushRateLimit(channel.id, now.getTime());

      const result = await deps.notificationRegistry.send(channel, {
        scheduleRunId: runIdForEvent,
        scheduleId: scheduleIdForEvent,
        title: eventTitle,
        summary: eventSummary,
        content: eventContent,
      });
      const deliveredAt = now.toISOString();
      if (!result.success) {
        const errCode = result.errorCode ?? "notification_send_failed";
        store.saveChannel({
          ...channel,
          lastDeliveryErrorCode: errCode,
          ...(result.upstreamCode !== undefined ? { lastDeliveryUpstreamCode: result.upstreamCode } : {}),
          updatedAt: deliveredAt,
        });
        const statusCode = errCode === "ilink_context_required"
          ? 409
          : errCode === "wecom_rate_limited"
            ? 429
            : 502;
        throw new OfficeActionError({
          statusCode,
          errorCode: errCode === "ilink_context_required"
            ? "WECHAT_ACTIVATION_REQUIRED"
            : errCode.toUpperCase(),
          userMessage: mapChannelErrorToChinese(errCode) ?? "消息推送失败，请稍后重试。",
          retryable: Boolean(result.retryable),
        });
      }
      store.saveChannel({
        ...channel,
        lastDeliveryAt: deliveredAt,
        lastDeliveryErrorCode: undefined,
        lastDeliveryUpstreamCode: undefined,
        updatedAt: deliveredAt,
      });
      return {
        statusCode: 200,
        body: {
          ok: true,
          channelId: channel.id,
          channelName: stripPathsForUser(channel.name),
          deliveredAt,
          truncated: computeTruncatedFlag(channel, eventContent),
        },
      };
    }

    const channelTestMatch = pathname.match(/^\/office\/channels\/([^/]+)\/test$/);
    if (channelTestMatch && method === "POST") {
      const store = requireStore(deps);
      if (!deps.notificationRegistry) {
        throw new OfficeActionError({
          statusCode: 503,
          errorCode: "CHANNEL_SERVICE_UNAVAILABLE",
          userMessage: "消息推送服务暂不可用。",
          retryable: true,
        });
      }
      const channelId = decodeSegment(channelTestMatch[1]!);
      const channel = requireOfficeChannel(store, channelId);
      assertChannelSendable(channel, deps);
      const result = await deps.notificationRegistry.test(channel);
      if (!result.success) {
        const errCode = result.errorCode ?? "notification_send_failed";
        const statusCode = errCode === "ilink_context_required"
          ? 409
          : errCode === "wecom_rate_limited"
            ? 429
            : 502;
        return {
          statusCode,
          body: {
            ok: false,
            errorCode: errCode === "ilink_context_required"
              ? "WECHAT_ACTIVATION_REQUIRED"
              : errCode.toUpperCase(),
            userMessage: mapChannelErrorToChinese(errCode) ?? "测试消息发送失败，请稍后重试。",
            retryable: Boolean(result.retryable),
          },
        };
      }
      const nowIso = nowFn().toISOString();
      store.saveChannel({
        ...channel,
        ...(channel.type === "wecom_webhook" ? { status: "connected", lastConnectedAt: nowIso } : {}),
        lastDeliveryAt: nowIso,
        lastDeliveryErrorCode: undefined,
        lastDeliveryUpstreamCode: undefined,
        updatedAt: nowIso,
      });
      return {
        statusCode: 200,
        body: {
          ok: true,
          channelId: channel.id,
          message: "测试消息已发送，请查收。",
        },
      };
    }

    const channelToggleMatch = pathname.match(/^\/office\/channels\/([^/]+)\/toggle$/);
    if (channelToggleMatch && (method === "POST" || method === "PATCH")) {
      const store = requireStore(deps);
      const channelId = decodeSegment(channelToggleMatch[1]!);
      const channel = requireOfficeChannel(store, channelId);
      const raw = await request.readBody(8 * 1024);
      const enabled = isPlainObject(raw) ? raw.enabled : undefined;
      if (typeof enabled !== "boolean") {
        throw new OfficeActionError({
          statusCode: 400,
          errorCode: "INVALID_TOGGLE_VALUE",
          userMessage: "请指定开启或暂停状态。",
          retryable: false,
        });
      }
      const nowIso = nowFn().toISOString();
      const updated = store.saveChannel({
        ...channel,
        enabled,
        // 无状态企微 Webhook 启用直置 connected，有状态长连接通道置 pending。
        status: enabled
          ? (channel.type === "wecom_webhook" ? "connected" : "pending")
          : "disabled",
        updatedAt: nowIso,
      });
      if (enabled) {
        if (channel.type === "ilink") deps.ilinkWorker?.refresh(channelId);
        else if (channel.type === "feishu") deps.feishuWorker?.refresh(channelId);
      } else {
        if (channel.type === "ilink") deps.ilinkWorker?.remove?.(channelId);
        else if (channel.type === "feishu") deps.feishuWorker?.remove?.(channelId);
      }
      return {
        statusCode: 200,
        body: { ok: true, channel: toOfficeChannelPublicView(updated) },
      };
    }

    const channelDeleteMatch = pathname.match(/^\/office\/channels\/([^/]+)$/);
    if (channelDeleteMatch && method === "DELETE") {
      const store = requireStore(deps);
      const channelId = decodeSegment(channelDeleteMatch[1]!);
      const channel = requireOfficeChannel(store, channelId);
      store.deleteChannel(channelId);
      if (channel.type === "ilink") deps.ilinkWorker?.remove?.(channelId);
      else if (channel.type === "feishu") deps.feishuWorker?.remove?.(channelId);
      return {
        statusCode: 200,
        body: { ok: true, deletedId: channelId },
      };
    }

    return undefined;
  } catch (error) {
    if (error instanceof OfficeActionError) {
      return { statusCode: error.statusCode, body: error.toResponseBody() };
    }
    const mapped = mapKnownChannelError(error);
    return { statusCode: mapped.statusCode, body: mapped.toResponseBody() };
  }
}
