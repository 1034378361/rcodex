import * as React from "react"
import { DocThumbSvg, type OfficeDocThumbType } from "@/office/office-artwork"
import {
  fetchOfficeLocalImageThumbBlob,
  OFFICE_LOCAL_IMAGE_THUMB_MAX_BYTES,
} from "@/office/local-folders/office-local-folders-api"

const MAX_CONCURRENT_THUMBS = 4
let activeThumbLoads = 0
const thumbWaitQueue: Array<() => void> = []

function acquireThumbSlot(): Promise<() => void> {
  return new Promise((resolve) => {
    const start = () => {
      activeThumbLoads += 1
      let released = false
      resolve(() => {
        if (released) return
        released = true
        activeThumbLoads = Math.max(0, activeThumbLoads - 1)
        const next = thumbWaitQueue.shift()
        if (next) next()
      })
    }
    if (activeThumbLoads < MAX_CONCURRENT_THUMBS) start()
    else thumbWaitQueue.push(start)
  })
}

export function mapLocalThumbType(category?: string): OfficeDocThumbType {
  if (category === "ppt" || category === "sheet" || category === "image") return category
  return "doc"
}

/**
 * 本地图片缩略图组件：
 * - 仅对 <= 10 MB 图片发起鉴权 Blob 拉取，全局并发 <= 4；
 * - 路径变更或卸载时立即 abort 并 revokeObjectURL 防内存泄漏。
 */
export function OfficeLocalImageThumb({
  folderId,
  relativePath,
  alt,
  sizeBytes,
  small = false,
}: {
  folderId: string
  relativePath: string
  alt: string
  sizeBytes?: number
  small?: boolean
}) {
  const canLoad =
    typeof sizeBytes !== "number" || (sizeBytes > 0 && sizeBytes <= OFFICE_LOCAL_IMAGE_THUMB_MAX_BYTES)
  const [url, setUrl] = React.useState("")

  React.useEffect(() => {
    if (!canLoad) {
      setUrl("")
      return
    }
    const controller = new AbortController()
    let objectUrl = ""
    let alive = true

    void acquireThumbSlot().then(async (release) => {
      try {
        if (controller.signal.aborted || !alive) return
        const blob = await fetchOfficeLocalImageThumbBlob(
          folderId,
          relativePath,
          controller.signal
        )
        if (controller.signal.aborted || !alive || !blob || blob.size === 0) return
        objectUrl = URL.createObjectURL(blob)
        setUrl(objectUrl)
      } catch {
        // 拉取失败静默回退类型图标卡
      } finally {
        release()
      }
    })

    return () => {
      alive = false
      controller.abort()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [canLoad, folderId, relativePath])

  if (!url) {
    return <DocThumbSvg type="image" small={small} />
  }

  return (
    <span
      className={
        small
          ? "inline-flex size-9 shrink-0 overflow-hidden rounded-lg border border-[var(--office-hairline)] bg-[var(--office-muted)]"
          : "inline-flex aspect-[16/10] w-full overflow-hidden rounded-xl bg-[var(--office-muted)]"
      }
    >
      <img
        src={url}
        alt={alt}
        loading="lazy"
        className="h-full w-full object-cover"
      />
    </span>
  )
}
