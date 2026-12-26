import type {
  NotificationChannel,
  WeComWebhookChannelConfig,
} from "./notification.js";
import type {
  NotificationChannelAdapter,
  NotificationDeliveryResult,
  NotificationEvent,
} from "./notification-channel.js";

const WECOM_ALLOWED_HOST = "qyapi.weixin.qq.com";
const WECOM_ALLOWED_PATH = "/cgi-bin/webhook/send";
const WECOM_KEY_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;
const WECOM_TIMEOUT_MS = 10_000;
const WECOM_DEFAULT_MAX_BYTES = 3_600;
const WECOM_TRUNCATE_TAIL = "\n\n……（完整内容请在 rCodex 查看）";

const graphemeSegmenter = new Intl.Segmenter("zh-CN", { granularity: "grapheme" });

/**
 * 强 SSRF 白名单校验并规范化企业微信群机器人 Webhook 地址：
 * - 仅允许 https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=...
 * - 严格禁止非 443 端口、userinfo、多余查询参数、内网 IP 与自定义域名。
 * - 错误码统一为 `wecom_webhook_invalid`，绝不在错误文本中包含原始 URL 或 key。
 */
export function parseWeComWebhookUrl(rawUrl: string): WeComWebhookChannelConfig {
  const input = typeof rawUrl === "string" ? rawUrl.trim() : "";
  if (!input || input.length > 512) {
    throw new Error("wecom_webhook_invalid");
  }
  let parsed: URL;
  try {
    parsed = new URL(input);
  } catch {
    throw new Error("wecom_webhook_invalid");
  }
  if (
    parsed.protocol !== "https:"
    || parsed.hostname.toLowerCase() !== WECOM_ALLOWED_HOST
    || (parsed.port !== "" && parsed.port !== "443")
    || parsed.username !== ""
    || parsed.password !== ""
    || parsed.pathname !== WECOM_ALLOWED_PATH
    || parsed.hash !== ""
  ) {
    throw new Error("wecom_webhook_invalid");
  }
  const key = parsed.searchParams.get("key")?.trim() ?? "";
  if (!WECOM_KEY_PATTERN.test(key)) {
    throw new Error("wecom_webhook_invalid");
  }
  const canonicalUrl = `https://${WECOM_ALLOWED_HOST}${WECOM_ALLOWED_PATH}?key=${encodeURIComponent(key)}`;
  const keyMasked = `${key.slice(0, 4)}****${key.slice(-4)}`;
  return {
    webhookUrl: canonicalUrl,
    keyMasked,
  };
}

/** 按 grapheme 字素边界与 UTF-8 字节预算安全截断文本，杜绝中文或 Emoji 被切碎。 */
export function truncateByGraphemeBytes(
  text: string,
  maxBytes: number,
): { text: string; truncated: boolean } {
  if (Buffer.byteLength(text, "utf8") <= maxBytes) {
    return { text, truncated: false };
  }
  if (maxBytes <= 0) {
    return { text: "", truncated: text.length > 0 };
  }
  let usedBytes = 0;
  let out = "";
  for (const seg of graphemeSegmenter.segment(text)) {
    const pieceBytes = Buffer.byteLength(seg.segment, "utf8");
    if (usedBytes + pieceBytes > maxBytes) {
      return { text: out, truncated: true };
    }
    out += seg.segment;
    usedBytes += pieceBytes;
  }
  return { text: out, truncated: false };
}

/**
 * 组装企业微信 Markdown 消息正文（官方上限 4096 B，默认收敛至 3600 B 留足 JSON 与头尾余量）。
 */
export function clampWeComMarkdownBody(
  title: string,
  body: string,
  maxBytes = WECOM_DEFAULT_MAX_BYTES,
): { content: string; truncated: boolean } {
  const cleanTitle = title.trim();
  const cleanBody = body.trim();
  const header = cleanTitle ? `**${cleanTitle}**\n\n` : "";
  const full = `${header}${cleanBody}`;
  if (Buffer.byteLength(full, "utf8") <= maxBytes) {
    return { content: full, truncated: false };
  }
  const tailBytes = Buffer.byteLength(WECOM_TRUNCATE_TAIL, "utf8");
  const headerBytes = Buffer.byteLength(header, "utf8");
  const bodyBudget = maxBytes - headerBytes - tailBytes;
  if (bodyBudget <= 0) {
    const clipped = truncateByGraphemeBytes(full, Math.max(0, maxBytes - tailBytes));
    return { content: `${clipped.text}${WECOM_TRUNCATE_TAIL}`, truncated: true };
  }
  const clippedBody = truncateByGraphemeBytes(cleanBody, bodyBudget);
  return {
    content: `${header}${clippedBody.text}${WECOM_TRUNCATE_TAIL}`,
    truncated: true,
  };
}

export interface WeComWebhookAdapterOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/**
 * 企业微信群机器人（无状态 HTTPS Webhook）通知适配器。
 * - 强制 `redirect: "error"` 阻断 3xx 重定向 SSRF 绕过；
 * - 强制 `AbortSignal.timeout(10_000)` 防止慢响应拖垮 Outbox；
 * - 返回错误码与异常均严禁携带 webhookUrl 或原始 key。
 */
export class WeComWebhookNotificationChannelAdapter
  implements NotificationChannelAdapter
{
  readonly type = "wecom_webhook" as const;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: WeComWebhookAdapterOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = options.timeoutMs ?? WECOM_TIMEOUT_MS;
  }

  async send(
    channel: NotificationChannel,
    event: NotificationEvent,
  ): Promise<NotificationDeliveryResult> {
    const body = event.content?.trim() || event.summary?.trim() || "（无正文摘要）";
    const { content } = clampWeComMarkdownBody(event.title, body, WECOM_DEFAULT_MAX_BYTES);
    return this.postMarkdown(channel, content);
  }

  async test(channel: NotificationChannel): Promise<NotificationDeliveryResult> {
    const { content } = clampWeComMarkdownBody(
      "rCodex 连接测试",
      `企业微信群机器人通道「${channel.name || "企业微信群"}」已成功连通，后续定时汇报与成果摘要将推送至此群。`,
      WECOM_DEFAULT_MAX_BYTES,
    );
    return this.postMarkdown(channel, content);
  }

  private async postMarkdown(
    channel: NotificationChannel,
    content: string,
  ): Promise<NotificationDeliveryResult> {
    const rawUrl = channel.wecom?.webhookUrl;
    if (!rawUrl) {
      return {
        success: false,
        errorCode: "wecom_webhook_invalid",
        retryable: false,
      };
    }
    let canonicalUrl: string;
    try {
      canonicalUrl = parseWeComWebhookUrl(rawUrl).webhookUrl;
    } catch {
      return {
        success: false,
        errorCode: "wecom_webhook_invalid",
        retryable: false,
      };
    }

    try {
      const response = await this.fetchImpl(canonicalUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          msgtype: "markdown",
          markdown: { content },
        }),
        redirect: "error",
        signal: AbortSignal.timeout(this.timeoutMs),
      });

      if (response.status >= 300 && response.status < 400) {
        return {
          success: false,
          errorCode: "wecom_redirect_blocked",
          retryable: false,
          upstreamCode: response.status,
        };
      }
      if (response.status === 429) {
        return {
          success: false,
          errorCode: "wecom_rate_limited",
          retryable: true,
          upstreamCode: 429,
        };
      }
      if (!response.ok) {
        return {
          success: false,
          errorCode: "wecom_http_error",
          retryable: response.status >= 500,
          upstreamCode: response.status,
        };
      }

      const payload = (await response.json().catch(() => null)) as
        | { errcode?: unknown; errmsg?: unknown }
        | null;
      const errcode = typeof payload?.errcode === "number" ? payload.errcode : undefined;
      if (errcode === 0) {
        return { success: true };
      }
      if (errcode === 45009) {
        return {
          success: false,
          errorCode: "wecom_rate_limited",
          retryable: true,
          upstreamCode: 45009,
        };
      }
      if (errcode === 93000) {
        return {
          success: false,
          errorCode: "wecom_webhook_invalid",
          retryable: false,
          upstreamCode: 93000,
        };
      }
      return {
        success: false,
        errorCode: "wecom_send_failed",
        retryable: false,
        ...(errcode !== undefined ? { upstreamCode: errcode } : {}),
      };
    } catch (error) {
      const name = error instanceof Error ? error.name : "";
      const message = error instanceof Error ? error.message.toLowerCase() : "";
      if (name === "TimeoutError" || name === "AbortError" || message.includes("timeout")) {
        return {
          success: false,
          errorCode: "wecom_network_timeout",
          retryable: true,
        };
      }
      if (message.includes("redirect")) {
        return {
          success: false,
          errorCode: "wecom_redirect_blocked",
          retryable: false,
        };
      }
      return {
        success: false,
        errorCode: "wecom_network_error",
        retryable: true,
      };
    }
  }
}
