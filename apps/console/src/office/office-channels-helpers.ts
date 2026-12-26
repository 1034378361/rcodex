/**
 * 办公模式「消息与推送通道」纯函数辅助模块（零 React / 路径别名依赖，供 Node 单测直接导入）。
 */

export type OfficeChannelKind = "wechat" | "feishu" | "wecom"

export const OFFICE_MAX_NOTIFICATION_CHANNELS = 10

const WECOM_KEY_RE = /^[A-Za-z0-9_-]{16,128}$/
const TEXT_DELIVERABLE_EXTS = new Set(["md", "txt", "csv"])

/** 客户端预检企业微信群机器人地址（与后端 SSRF 白名单严格一致）。 */
export function validateWeComWebhookUrlClient(rawUrl: string): string | null {
  const trimmed = String(rawUrl ?? "").trim()
  if (!trimmed) return "请粘贴企业微信群机器人地址。"
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return "请粘贴有效的企业微信群机器人完整地址（以 https://qyapi.weixin.qq.com 开头）"
  }
  const host = parsed.hostname.toLowerCase()
  const key = parsed.searchParams.get("key")?.trim() ?? ""
  if (
    parsed.protocol !== "https:" ||
    host !== "qyapi.weixin.qq.com" ||
    (parsed.port !== "" && parsed.port !== "443") ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.pathname !== "/cgi-bin/webhook/send" ||
    !WECOM_KEY_RE.test(key)
  ) {
    return "请粘贴有效的企业微信群机器人完整地址（以 https://qyapi.weixin.qq.com 开头）"
  }
  return null
}

/** 仅 .md/.txt/.csv 文本类成果发送全文摘要；其余格式须诚实提示仅发送标题、摘要与关键信息。 */
export function isTextDeliverableExt(ext?: string): boolean {
  const normalized = String(ext ?? "")
    .replace(/^\./, "")
    .trim()
    .toLowerCase()
  return TEXT_DELIVERABLE_EXTS.has(normalized)
}

export function getOfficeChannelMeta(kind: OfficeChannelKind): {
  label: string
  shortLabel: string
  capabilityLabel: string
  isBidirectional: boolean
} {
  if (kind === "wechat") {
    return {
      label: "个人微信",
      shortLabel: "微信",
      capabilityLabel: "手机对话 · 消息推送",
      isBidirectional: true,
    }
  }
  if (kind === "feishu") {
    return {
      label: "飞书",
      shortLabel: "飞书",
      capabilityLabel: "手机对话 · 审批 · 消息推送",
      isBidirectional: true,
    }
  }
  return {
    label: "企业微信群",
    shortLabel: "企微",
    capabilityLabel: "仅消息推送",
    isBidirectional: false,
  }
}

/** 格式化定时汇报卡片上的推送去向摘要（超 2 处折叠为“等 N 处”）。 */
export function formatChannelDestinationSummary(
  refs: readonly { name: string; available?: boolean }[]
): string {
  if (refs.length === 0) return ""
  const names = refs.map((r) => String(r.name ?? "").trim()).filter(Boolean)
  if (names.length === 0) return ""
  if (names.length === 1) return `推送至 ${names[0]}`
  if (names.length === 2) return `推送至 ${names[0]}、${names[1]}`
  return `推送至 ${names[0]} 等 ${names.length} 处`
}

/** 从 GatewayApiError / 普通异常中安全提取脱敏中文 userMessage，绝不泄露技术词或路径。 */
export function extractChannelErrorMessage(err: unknown, fallback: string): string {
  if (err && typeof err === "object") {
    const rec = err as { payload?: unknown; message?: unknown }
    if (rec.payload && typeof rec.payload === "object") {
      const userMsg = (rec.payload as Record<string, unknown>).userMessage
      if (typeof userMsg === "string" && userMsg.trim()) return userMsg.trim()
    }
    if (typeof rec.message === "string" && rec.message.trim()) {
      const msg = rec.message.trim()
      if (!/(\/data\/|\/home\/|C:\\|stack|trace|webhook|ssrf|ilink|outbox)/i.test(msg)) {
        return msg
      }
    }
  }
  return fallback
}

/** 将服务端返回的二维码 SVG 字符串安全编码为 <img> data URL（杜绝原生 HTML 字符串注入）。 */
export function buildSafeQrImageSrc(qrSvg?: string): string {
  const raw = String(qrSvg ?? "").trim()
  if (!raw || !raw.startsWith("<svg")) return ""
  if (/script|on\w+\s*=|foreignObject/i.test(raw)) return ""
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(raw)}`
}
