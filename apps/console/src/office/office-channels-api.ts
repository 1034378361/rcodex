import { requestJson } from "@/lib/gateway-api"
import type { OfficeChannelKind } from "@/office/office-channels-helpers"

export type { OfficeChannelKind }

/**
 * 办公消息通道脱敏 API 客户端（严格对齐 services/gateway/src/office/office-channels-routes.ts）。
 * 严禁在前端缓存或回显明文密钥、webhookUrl 或 token。
 */

export interface OfficeChannelPublicItem {
  id: string
  kind: OfficeChannelKind
  name: string
  capabilityMode: "bidirectional" | "push_only"
  enabled: boolean
  status: "pending" | "connected" | "offline" | "disabled" | "error"
  needsActivationMessage?: boolean
  accountMasked?: string
  feishuAppId?: string
  feishuHasSecret?: boolean
  lastConnectedAt?: string
  lastDeliveryAt?: string
  lastErrorText?: string
  createdAt: string
  updatedAt: string
}

export interface OfficeChannelsDirectory {
  channels: OfficeChannelPublicItem[]
  capabilities: {
    feishuPluginReady: boolean
  }
}

export interface OfficeWeChatQrSession {
  sessionId: string
  qrUrl: string
  qrSvg?: string
  expiresAt: string
}

export interface OfficeWeChatQrPollResult {
  status: string
  channel?: OfficeChannelPublicItem
  needsActivationMessage?: boolean
  hintText?: string
}

export async function fetchOfficeChannels(): Promise<OfficeChannelsDirectory> {
  try {
    const resp = await requestJson<{
      ok?: boolean
      channels?: OfficeChannelPublicItem[]
      capabilities?: { feishuPluginReady?: boolean }
    }>("/office/channels", { method: "GET" })
    return {
      channels: Array.isArray(resp.channels) ? resp.channels : [],
      capabilities: {
        feishuPluginReady: Boolean(resp.capabilities?.feishuPluginReady),
      },
    }
  } catch {
    return {
      channels: [],
      capabilities: { feishuPluginReady: false },
    }
  }
}

export async function createWeChatQrSession(channelId?: string): Promise<OfficeWeChatQrSession> {
  const resp = await requestJson<{
    ok?: boolean
    sessionId: string
    qrUrl: string
    qrSvg?: string
    expiresAt: string
  }>("/office/channels/wechat/qr", {
    method: "POST",
    body: JSON.stringify(channelId ? { channelId } : {}),
  })
  return {
    sessionId: resp.sessionId,
    qrUrl: resp.qrUrl,
    qrSvg: resp.qrSvg,
    expiresAt: resp.expiresAt,
  }
}

export async function pollWeChatQrSession(sessionId: string): Promise<OfficeWeChatQrPollResult> {
  const resp = await requestJson<{
    ok?: boolean
    status?: string
    channel?: OfficeChannelPublicItem
    needsActivationMessage?: boolean
    hintText?: string
  }>(`/office/channels/wechat/qr/${encodeURIComponent(sessionId)}`, {
    method: "GET",
  })
  return {
    status: resp.status ?? "wait",
    channel: resp.channel,
    needsActivationMessage: resp.needsActivationMessage,
    hintText: resp.hintText,
  }
}

export async function cancelWeChatQrSession(sessionId: string): Promise<void> {
  await requestJson(`/office/channels/wechat/qr/${encodeURIComponent(sessionId)}`, {
    method: "DELETE",
  }).catch(() => {})
}

export async function createFeishuOfficeChannel(payload: {
  name: string
  appId: string
  appSecret: string
  domain: "feishu" | "lark"
}): Promise<OfficeChannelPublicItem> {
  const resp = await requestJson<{ ok?: boolean; channel: OfficeChannelPublicItem }>(
    "/office/channels/feishu",
    {
      method: "POST",
      body: JSON.stringify(payload),
    }
  )
  return resp.channel
}

export async function updateFeishuOfficeChannel(
  id: string,
  payload: {
    name?: string
    appId?: string
    appSecret?: string
    domain?: "feishu" | "lark"
  }
): Promise<OfficeChannelPublicItem> {
  const resp = await requestJson<{ ok?: boolean; channel: OfficeChannelPublicItem }>(
    `/office/channels/${encodeURIComponent(id)}/feishu`,
    {
      method: "PUT",
      body: JSON.stringify(payload),
    }
  )
  return resp.channel
}

export async function createWeComOfficeChannel(payload: {
  name: string
  webhookUrl: string
}): Promise<OfficeChannelPublicItem> {
  const resp = await requestJson<{ ok?: boolean; channel: OfficeChannelPublicItem }>(
    "/office/channels/wecom",
    {
      method: "POST",
      body: JSON.stringify(payload),
    }
  )
  return resp.channel
}

export async function updateWeComOfficeChannel(
  id: string,
  payload: {
    name?: string
    webhookUrl?: string
  }
): Promise<OfficeChannelPublicItem> {
  const resp = await requestJson<{ ok?: boolean; channel: OfficeChannelPublicItem }>(
    `/office/channels/${encodeURIComponent(id)}/wecom`,
    {
      method: "PUT",
      body: JSON.stringify(payload),
    }
  )
  return resp.channel
}

export async function testOfficeChannel(
  id: string
): Promise<{ ok: boolean; message?: string; userMessage?: string }> {
  return requestJson(`/office/channels/${encodeURIComponent(id)}/test`, {
    method: "POST",
    body: "{}",
  })
}

export async function toggleOfficeChannel(
  id: string,
  enabled: boolean
): Promise<OfficeChannelPublicItem> {
  const resp = await requestJson<{ ok?: boolean; channel: OfficeChannelPublicItem }>(
    `/office/channels/${encodeURIComponent(id)}/toggle`,
    {
      method: "POST",
      body: JSON.stringify({ enabled }),
    }
  )
  return resp.channel
}

export async function deleteOfficeChannel(id: string): Promise<void> {
  await requestJson(`/office/channels/${encodeURIComponent(id)}`, {
    method: "DELETE",
  })
}

export async function pushToOfficeChannel(payload: {
  channelId: string
  sourceType: "schedule_run" | "deliverable"
  scheduleId?: string
  runId?: string
  artifactId?: string
}): Promise<{
  ok: boolean
  channelId: string
  channelName: string
  deliveredAt: string
  truncated: boolean
}> {
  return requestJson("/office/channels/push", {
    method: "POST",
    body: JSON.stringify(payload),
  })
}
