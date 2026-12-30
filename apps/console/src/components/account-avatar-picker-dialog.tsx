import { notifyLeaderboardChange, syncCustomAvatar } from "@/lib/leaderboard-profile"
import * as React from "react"
import { UploadIcon, ZoomInIcon, ZoomOutIcon } from "lucide-react"
import { TaskBotPresetAvatarPicker } from "@/components/taskbot-preset-avatar-picker"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import {
  GatewayApiError,
  requestBlob,
  seedAvatarBlobUrl,
  type TaskBotAvatar,
  type TaskBotPresetAvatar,
} from "@/lib/gateway-api"
import { useI18n } from "@/lib/i18n"
import { platformApi } from "@/lib/platform-api"
import {
  MAX_ACCOUNT_AVATAR_BYTES,
  markAccountProfileUnsupported,
  resolveAccountAvatarMediaUrl,
  setGlobalAccountProfile,
  useAccountPresetAvatars,
  useAccountProfile,
  validateAvatarFile,
} from "@/lib/account-profile-state"

const CROP_VIEWPORT_SIZE = 220
const EXPORT_CANVAS_SIZE = 512

interface CropSourceState {
  url: string
  width: number
  height: number
  zoom: number
  offsetX: number
  offsetY: number
  mimeType: string
}

function clampCropOffset(
  val: number,
  imgDim: number,
  baseScale: number,
  zoom: number
): number {
  const scaled = imgDim * baseScale * zoom
  const maxOffset = Math.max(0, (scaled - CROP_VIEWPORT_SIZE) / 2)
  return Math.max(-maxOffset, Math.min(maxOffset, val))
}

async function renderCroppedSquareBlob(crop: CropSourceState): Promise<Blob> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image()
    el.onload = () => resolve(el)
    el.onerror = () => reject(new Error("无法读取所选图片"))
    el.src = crop.url
  })

  const canvas = document.createElement("canvas")
  canvas.width = EXPORT_CANVAS_SIZE
  canvas.height = EXPORT_CANVAS_SIZE
  const ctx = canvas.getContext("2d")
  if (!ctx) throw new Error("当前浏览器不支持画布裁剪")

  const baseScale = Math.max(CROP_VIEWPORT_SIZE / crop.width, CROP_VIEWPORT_SIZE / crop.height)
  const totalScale = baseScale * crop.zoom
  const ratio = EXPORT_CANVAS_SIZE / CROP_VIEWPORT_SIZE
  const drawW = crop.width * totalScale * ratio
  const drawH = crop.height * totalScale * ratio
  const drawX = EXPORT_CANVAS_SIZE / 2 + crop.offsetX * ratio - drawW / 2
  const drawY = EXPORT_CANVAS_SIZE / 2 + crop.offsetY * ratio - drawH / 2

  ctx.clearRect(0, 0, EXPORT_CANVAS_SIZE, EXPORT_CANVAS_SIZE)
  ctx.drawImage(img, drawX, drawY, drawW, drawH)

  const encode = (type: string, quality?: number) =>
    new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality))

  const preferred = crop.mimeType === "image/png" ? "image/png" : "image/webp"
  let blob = await encode(preferred, preferred === "image/png" ? undefined : 0.92)
  if (!blob || blob.size > MAX_ACCOUNT_AVATAR_BYTES) {
    blob = await encode("image/jpeg", 0.86)
  }
  if (!blob) {
    throw new Error("生成裁剪头像失败")
  }
  return blob
}

/**
 * 个人头像选择与方形裁剪上传弹窗：
 * - 支持一键应用内置拟人头像；
 * - 支持上传 PNG/JPG/WebP（≤2MB）并在本地画布内拖拽缩放裁剪为方形后上传；
 * - 仅提供预设选取与自定义裁剪上传两种头像变更路径。
 */
export function AccountAvatarPickerDialog({
  open,
  onOpenChange,
  initialMode = "picker",
}: {
  initialMode?: "picker" | "crop-current"
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useI18n()
  const { profile } = useAccountProfile()
  const { presets, loading: loadingPresets } = useAccountPresetAvatars(open)
  const [busy, setBusy] = React.useState(false)
  const [cropState, setCropState] = React.useState<CropSourceState | null>(null)
  const fileInputRef = React.useRef<HTMLInputElement | null>(null)
  const dragRef = React.useRef<{
    pointerId: number
    startX: number
    startY: number
    originX: number
    originY: number
  } | null>(null)

  const mediaUrl = profile?.avatarMode === "custom" ? resolveAccountAvatarMediaUrl(profile) : ""
  const canAdjust = mediaUrl.startsWith("/account/avatar/")
  const [selection, select] = React.useState<File | "current" | null>()
  const source = selection === undefined && initialMode === "crop-current" ? "current" : selection
  const currentUrl = source === "current" && canAdjust ? mediaUrl : ""
  const loadingImage = !!source && !cropState

  function clearCrop() {
    select(null)
    setCropState(null)
    dragRef.current = null
  }

  React.useEffect(() => {
    if (!open) {
      select(undefined)
      setCropState(null)
      dragRef.current = null
      return
    }
    if (!source) return
    const controller = new AbortController()
    const { signal } = controller
    let url = ""
    async function load(input: File | "current") {
      if (input === "current" && !currentUrl) throw new Error("invalid_avatar")
      const blob = input === "current" ? await requestBlob(currentUrl, "image/*", signal) : input
      if (signal.aborted) return
      if (!validateAvatarFile(blob).ok) throw new Error("invalid_image")
      url = URL.createObjectURL(blob)
      const img = new Image()
      img.src = url
      await img.decode()
      if (signal.aborted) return
      setCropState({
        url, width: img.naturalWidth, height: img.naturalHeight,
        zoom: 1, offsetX: 0, offsetY: 0, mimeType: blob.type,
      })
    }
    setCropState(null)
    void load(source).catch(() => {
      if (signal.aborted) return
      select(null)
      toast.add({ title: t("无法读取所选图片"), type: "error" })
    })
    return () => {
      controller.abort()
      if (url) URL.revokeObjectURL(url)
    }
  }, [open, source, currentUrl, t])

  const currentAvatar = React.useMemo<TaskBotAvatar | null>(() => {
    if (!profile || profile.avatarMode !== "preset") return null
    const matched = presets.find((p) => p.id === profile.avatarPresetId)
    return {
      mascot: matched?.mascot,
      accessory: matched?.accessory,
      palette: matched?.palette,
      mediaUrl: matched?.mediaUrl || profile.avatarUrl || "",
      mediaKind: "image",
    }
  }, [profile, presets])

  async function handleSelectPreset(preset: TaskBotPresetAvatar) {
    if (busy) return
    setBusy(true)
    try {
      const resp = await platformApi.updateAccountProfile({
        avatarMode: "preset",
        avatarPresetId: preset.id,
      })
      if (resp?.profile) {
        setGlobalAccountProfile(resp.profile)
        notifyLeaderboardChange()
      }
      toast.add({ title: `已切换为「${preset.name}」头像`, type: "success" })
      onOpenChange(false)
    } catch (err) {
      if (err instanceof GatewayApiError && err.status === 404) {
        markAccountProfileUnsupported()
        toast.add({ title: "当前 Gateway 版本暂不支持修改个人头像", type: "info" })
        onOpenChange(false)
        return
      }
      toast.add({
        title: "更换头像失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setBusy(false)
    }
  }

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ""
    if (!file) return
    const check = validateAvatarFile(file)
    if (!check.ok) {
      toast.add({ title: check.message, type: "error" })
      return
    }
    select(file)
  }

  async function handleConfirmCropUpload() {
    if (!cropState || busy) return
    setBusy(true)
    try {
      const croppedBlob = await renderCroppedSquareBlob(cropState)
      const check = validateAvatarFile({
        type: croppedBlob.type || "image/png",
        name: "avatar.png",
        size: croppedBlob.size,
      })
      if (!check.ok) {
        toast.add({ title: check.message, type: "error" })
        return
      }
      const ext = croppedBlob.type === "image/png" ? "png" : croppedBlob.type === "image/webp" ? "webp" : "jpg"
      const resp = await platformApi.uploadAccountAvatar(croppedBlob, `avatar.${ext}`)
      if (resp?.profile) {
        const nextUrl = resolveAccountAvatarMediaUrl(resp.profile)
        if (nextUrl) {
          seedAvatarBlobUrl(nextUrl, croppedBlob)
        }
        setGlobalAccountProfile(resp.profile)
        // 榜单缩略图异步同步，失败不回退已经保存的个人头像。
        void syncCustomAvatar(resp.profile, { source: croppedBlob }).catch(() => {
          toast.add({ type: "warning", title: "榜单头像同步失败，请重新上传" })
        })
      }
      toast.add({ title: "自定义头像已上传并生效", type: "success" })
      onOpenChange(false)
    } catch (err) {
      if (err instanceof GatewayApiError && err.status === 404) {
        markAccountProfileUnsupported()
        toast.add({ title: "当前 Gateway 版本暂不支持上传头像", type: "info" })
        onOpenChange(false)
        return
      }
      toast.add({
        title: "上传头像失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setBusy(false)
    }
  }

  const baseScale = cropState
    ? Math.max(CROP_VIEWPORT_SIZE / cropState.width, CROP_VIEWPORT_SIZE / cropState.height)
    : 1

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{cropState ? "裁剪头像" : "更换个人头像"}</DialogTitle>
          {cropState ? (
            <DialogDescription className="sr-only">裁剪头像</DialogDescription>
          ) : (
            <DialogDescription>PNG / JPG / WebP，不超过 2 MB</DialogDescription>
          )}
        </DialogHeader>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="hidden"
          onChange={handleFileChange}
        />

        {cropState ? (
          <div className="flex flex-col items-center gap-4 py-2">
            <div
              style={{ width: CROP_VIEWPORT_SIZE, height: CROP_VIEWPORT_SIZE }}
              className="relative touch-none cursor-grab overflow-hidden rounded-2xl bg-muted/40 select-none active:cursor-grabbing"
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId)
                dragRef.current = {
                  pointerId: e.pointerId,
                  startX: e.clientX,
                  startY: e.clientY,
                  originX: cropState.offsetX,
                  originY: cropState.offsetY,
                }
              }}
              onPointerMove={(e) => {
                const drag = dragRef.current
                if (!drag || drag.pointerId !== e.pointerId) return
                const nextX = clampCropOffset(
                  drag.originX + (e.clientX - drag.startX),
                  cropState.width,
                  baseScale,
                  cropState.zoom
                )
                const nextY = clampCropOffset(
                  drag.originY + (e.clientY - drag.startY),
                  cropState.height,
                  baseScale,
                  cropState.zoom
                )
                setCropState((prev) => (prev ? { ...prev, offsetX: nextX, offsetY: nextY } : prev))
              }}
              onPointerUp={() => {
                dragRef.current = null
              }}
              onPointerCancel={() => {
                dragRef.current = null
              }}
            >
              <img
                src={cropState.url}
                alt="待裁剪头像"
                draggable={false}
                style={{
                  width: cropState.width * baseScale * cropState.zoom,
                  height: cropState.height * baseScale * cropState.zoom,
                  transform: `translate(calc(-50% + ${cropState.offsetX}px), calc(-50% + ${cropState.offsetY}px))`,
                }}
                className="pointer-events-none absolute top-1/2 left-1/2 max-w-none"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 rounded-full shadow-[0_0_0_100vmax_var(--office-scrim)] inset-ring inset-ring-background/80"
              />
            </div>

            <div className="flex w-full max-w-xs items-center gap-2.5">
              <ZoomOutIcon className="size-4 shrink-0 text-muted-foreground" />
              <input
                type="range"
                min={1}
                max={3}
                step={0.05}
                value={cropState.zoom}
                aria-label="头像缩放比例"
                onChange={(e) => {
                  const nextZoom = Number.parseFloat(e.target.value) || 1
                  setCropState((prev) =>
                    prev
                      ? {
                          ...prev,
                          zoom: nextZoom,
                          offsetX: clampCropOffset(prev.offsetX, prev.width, baseScale, nextZoom),
                          offsetY: clampCropOffset(prev.offsetY, prev.height, baseScale, nextZoom),
                        }
                      : prev
                  )
                }}
                className="flex-1 accent-primary"
              />
              <ZoomInIcon className="size-4 shrink-0 text-muted-foreground" />
            </div>
          </div>
        ) : loadingImage ? (
          <div className="flex items-center justify-center py-8" aria-busy="true">
            <Spinner />
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-muted/25 px-3.5 py-2.5">
              <span className="text-xs font-medium">上传自定义图片</span>
              {canAdjust && (
                <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => select("current")}>
                  {t("调整裁剪")}
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={busy}
                onClick={() => fileInputRef.current?.click()}
              >
                <UploadIcon data-icon="inline-start" />
                选择图片
              </Button>
            </div>

            {loadingPresets ? (
              <div className="flex items-center justify-center gap-2 py-8 text-xs text-muted-foreground">
                <Spinner />
                <span>正在加载内置形象...</span>
              </div>
            ) : (
              <TaskBotPresetAvatarPicker
                presets={presets}
                currentAvatar={currentAvatar}
                busy={busy}
                onSelect={(preset) => void handleSelectPreset(preset)}
              />
            )}
          </div>
        )}

        <DialogFooter>
          {cropState ? (
            <>
              <Button type="button" variant="ghost" disabled={busy} onClick={clearCrop}>
                返回重选
              </Button>
              <Button
                type="button"
                disabled={busy}
                onClick={() => void handleConfirmCropUpload()}
              >
                {busy && <Spinner data-icon="inline-start" />}
                裁剪并上传
              </Button>
            </>
          ) : (
            <Button type="button" variant="ghost" disabled={busy} onClick={() => onOpenChange(false)}>
              关闭
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
