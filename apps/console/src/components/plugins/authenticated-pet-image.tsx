import * as React from "react"
import { ImageOffIcon } from "lucide-react"
import {
  isDirectPreviewUrl,
  petAssetImageStore,
} from "@/lib/authenticated-pet-image-loader"
import { cn } from "@/lib/utils"

interface AuthenticatedPetImageProps {
  src?: string | null
  alt: string
  className?: string
  placeholderClassName?: string
}

/**
 * 桌宠设置与编辑器专用鉴权图片视图：
 * - 本地 `blob:` / `data:` 预览 URL 直通，不重复发网络请求；
 * - 网关 `/user-plugins/` 与 `/custom-pets/` 资产统一走 `requestBlob` + `URL.createObjectURL`；
 * - 加载中呈现轻量脉冲骨架，403/404/断网或解码失败呈现优雅占位符，绝不露浏览器破图图标。
 */
export function AuthenticatedPetImage({
  src,
  alt,
  className,
  placeholderClassName,
}: AuthenticatedPetImageProps) {
  const trimmedSrc = src?.trim() || ""
  const directPreview = isDirectPreviewUrl(trimmedSrc)

  const [resolvedUrl, setResolvedUrl] = React.useState<string | null>(
    directPreview ? trimmedSrc : null
  )
  const [status, setStatus] = React.useState<"loading" | "ready" | "error">(
    !trimmedSrc ? "error" : directPreview ? "ready" : "loading"
  )

  React.useEffect(() => {
    if (!trimmedSrc) {
      setResolvedUrl(null)
      setStatus("error")
      return
    }
    if (isDirectPreviewUrl(trimmedSrc)) {
      setResolvedUrl(trimmedSrc)
      setStatus("ready")
      return
    }

    let cancelled = false
    let releaseLease: (() => void) | null = null
    const controller = new AbortController()
    setResolvedUrl(null)
    setStatus("loading")

    void petAssetImageStore
      .acquire(trimmedSrc, controller.signal)
      .then((lease) => {
        if (cancelled) {
          lease.release()
          return
        }
        releaseLease = lease.release
        setResolvedUrl(lease.objectUrl)
        setStatus("ready")
      })
      .catch(() => {
        if (cancelled) return
        setResolvedUrl(null)
        setStatus("error")
      })

    return () => {
      cancelled = true
      controller.abort()
      releaseLease?.()
      releaseLease = null
    }
  }, [trimmedSrc])

  if (status === "loading") {
    return (
      <div
        role="status"
        aria-label={alt}
        data-pet-image-state="loading"
        className={cn(
          "size-10 animate-pulse rounded-lg bg-muted-foreground/15",
          placeholderClassName
        )}
      />
    )
  }

  if (status === "error" || !resolvedUrl) {
    return (
      <div
        role="img"
        aria-label={alt}
        data-pet-image-state="error"
        className={cn(
          "flex size-10 items-center justify-center rounded-lg bg-muted-foreground/10 text-muted-foreground/70",
          placeholderClassName
        )}
      >
        <ImageOffIcon className="size-4" aria-hidden="true" />
      </div>
    )
  }

  return (
    <img
      src={resolvedUrl}
      alt={alt}
      draggable={false}
      onError={() => setStatus("error")}
      className={className}
    />
  )
}
