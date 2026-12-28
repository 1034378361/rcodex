import { validNickname } from "./leaderboard.ts"

export const reportIntervals = [60, 180, 360, 1440] as const
export type ReportInterval = (typeof reportIntervals)[number]
export type UsageReport = {
  enabled: boolean
  lockedByEnv: boolean
  tokenReportIntervalMinutes: ReportInterval
  lastReportedAt?: string
}
export type ReportPatch = Partial<
  Pick<UsageReport, "enabled" | "tokenReportIntervalMinutes">
>

export function validPublicName(name: string) {
  const normalized = name.normalize("NFKC").trim()
  return normalized !== "管理员" && validNickname(name)
}
export function publicProfilePatch(
  name: string,
  original: string,
  enableTelemetry = false
) {
  if (!validPublicName(name)) return null
  return {
    publicOptIn: true,
    ...(enableTelemetry ? { enableTelemetry: true } : {}),
    syncFromAccountProfile: true,
    ...(name.trim() === original ? {} : { displayName: name.trim() }),
  }
}
export function avatarProxyPath(hash?: string | null, url?: string | null) {
  if (!hash || !/^[a-f0-9]{64}$/.test(hash)) return ""
  const path = "/console-api/leaderboard/avatars/" + hash
  return url === path ? path : ""
}

export async function isRaster(blob: Blob) {
  if (!blob.size || blob.size > 2 * 1024 * 1024) return false
  const b = new Uint8Array(await blob.slice(0, 12).arrayBuffer())
  const starts = (bytes: number[], at = 0) =>
    bytes.every((v, i) => b[at + i] === v)
  switch (blob.type) {
    case "image/png":
      return starts([137, 80, 78, 71, 13, 10, 26, 10])
    case "image/jpeg":
      return starts([255, 216, 255])
    case "image/webp":
      return starts([82, 73, 70, 70]) && starts([87, 69, 66, 80], 8)
    default:
      return false
  }
}

export async function avatarThumbnail(
  source: Blob,
  options?: { requireSquare?: boolean }
) {
  if (!(await isRaster(source))) throw new Error("invalid_image")
  const image = await createImageBitmap(source)
  if (options?.requireSquare && Math.abs(image.width - image.height) > 1) {
    image.close()
    throw new Error("crop_required")
  }
  const canvas = document.createElement("canvas")
  canvas.width = canvas.height = 96
  const context = canvas.getContext("2d")
  try {
    if (!context) throw new Error("canvas_unavailable")
    const edge = Math.min(image.width, image.height)
    context.drawImage(
      image,
      (image.width - edge) / 2,
      (image.height - edge) / 2,
      edge,
      edge,
      0,
      0,
      96,
      96
    )
  } finally {
    image.close()
  }
  // 只编码像素，丢弃原图元数据。浏览器不支持指定格式时可能返回 PNG。
  async function encode(type: string, quality?: number) {
    const thumb = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, type, quality)
    )
    return thumb?.type === type &&
      thumb.size <= 32768 &&
      (await isRaster(thumb))
      ? thumb
      : null
  }
  for (const quality of [0.82, 0.65]) {
    const thumb = await encode("image/webp", quality)
    if (thumb) return thumb
  }
  // JPEG 不支持透明通道，在已有像素背后铺底，避免透明区域变黑。
  context.globalCompositeOperation = "destination-over"
  context.fillStyle = "#fff"
  context.fillRect(0, 0, 96, 96)
  for (const quality of [0.82, 0.65, 0.5]) {
    const thumb = await encode("image/jpeg", quality)
    if (thumb) return thumb
  }
  const png = await encode("image/png")
  if (png) return png
  throw new Error("thumbnail_unavailable")
}
