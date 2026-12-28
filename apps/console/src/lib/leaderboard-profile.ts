import {
  getAccountProfileSnapshot,
  resolveAccountAvatarMediaUrl,
} from "./account-profile-state.ts"
import { getActiveRemoteNode } from "./remote-node-selection.ts"
import {
  GatewayApiError,
  requestBlob,
  type AccountProfile,
} from "./gateway-api.ts"
import { leaderboardApi } from "./leaderboard-api.ts"
import { avatarThumbnail } from "./leaderboard-settings.ts"

// 名片变动只发失效信号，避免在视图或节点间保留公开资料副本。
const listeners = new Set<() => void>()
export function onLeaderboardChange(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
export function notifyLeaderboardChange() {
  for (const listener of listeners) listener()
}

type AvatarBoard = {
  telemetryEnabled: boolean
  me: {
    publicOptIn: boolean
    avatarMode: string
    avatarHash: string | null
  } | null
}

// 同一节点会话跨翻页、重挂载去重，失败也不在刷新时反复补传。
const repairs = new WeakMap<AbortSignal, Set<string>>()
export async function repairMissingAvatar(board: AvatarBoard) {
  const profile = getAccountProfileSnapshot().profile
  if (
    !board.telemetryEnabled ||
    !board.me?.publicOptIn ||
    profile?.avatarMode !== "custom" ||
    (board.me.avatarMode === "custom" && board.me.avatarHash)
  )
    return
  const { signal } = getActiveRemoteNode()
  const attempted = repairs.get(signal) ?? new Set<string>()
  const key = profile.username + ":" + profile.avatarVersion
  if (attempted.has(key)) return
  attempted.add(key)
  repairs.set(signal, attempted)
  try {
    await syncCustomAvatar(profile, { board })
  } catch (error) {
    // 存量长图由用户在名片中决定取景，保留本次检查记录。
    if (!(error instanceof Error && error.message === "crop_required")) throw error
  }
}

export async function syncCustomAvatar(
  profile: AccountProfile,
  options?: { source: Blob } | { board: AvatarBoard }
) {
  if (profile.avatarMode !== "custom") return
  const signal = getActiveRemoteNode().signal
  const current = () => {
    const latest = getAccountProfileSnapshot().profile
    return (
      !signal.aborted &&
      latest?.username === profile.username &&
      latest.avatarMode === "custom" &&
      latest.avatarVersion === profile.avatarVersion
    )
  }
  // 拒绝在登录切换、节点切换或另一张头像已保存后继续旧上传。
  if (!current()) return
  // 上传后直接预热本地缓存，是否向 Relay 公开由 Gateway 判断。
  let source: Blob
  let avatarHash: string | null = null
  if (options && "source" in options) {
    source = options.source
  } else {
    let board = options?.board
    if (!board) {
      const status = await leaderboardApi.report(signal)
      if (!current() || !status.enabled || status.lockedByEnv) return
      board = await leaderboardApi.board("today", 1, signal)
    }
    if (!current() || !board.telemetryEnabled || !board.me?.publicOptIn) return
    if (board.me.avatarMode === "custom") avatarHash = board.me.avatarHash
    const path = resolveAccountAvatarMediaUrl(profile)
    if (!path.startsWith("/account/avatar/")) throw new Error("invalid_avatar")
    source = await requestBlob(path, "image/*", signal)
    if (!current()) return
  }
  const thumb = await avatarThumbnail(source, {
    requireSquare: !options || !("source" in options),
  })
  if (!current()) return
  // 重新公开时网关可能已复用既有缩略图，内容相同则跳过上传。
  if (avatarHash && globalThis.crypto?.subtle) {
    const digest = await crypto.subtle.digest(
      "SHA-256",
      await thumb.arrayBuffer()
    )
    const hash = Array.from(new Uint8Array(digest), (b) =>
      b.toString(16).padStart(2, "0")
    ).join("")
    if (!current() || hash === avatarHash) return
  }
  try {
    await leaderboardApi.avatar(thumb)
  } catch (error) {
    if (
      !(error instanceof GatewayApiError) ||
      error.status !== 429 ||
      error.code !== "profile_busy"
    )
      throw error
    await new Promise((resolve) => setTimeout(resolve, 600))
    if (!current()) return
    await leaderboardApi.avatar(thumb)
  }
  if (current()) notifyLeaderboardChange()
}
