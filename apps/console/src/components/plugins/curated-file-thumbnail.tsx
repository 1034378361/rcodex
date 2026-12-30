import * as React from "react"
import { FileIcon, FileTextIcon, GlobeIcon, ImageIcon, PresentationIcon, TableIcon } from "lucide-react"
import { gatewayApi } from "@/lib/gateway-api"
import type { CuratedGroupFileItem } from "@/lib/botgroup-curated-files-api"
import { fetchOfficePreviewImageBlob } from "@/office/office-sprint2-api"
import { cn } from "@/lib/utils"
import type { CuratedThumbQueue } from "./curated-thumb-queue"

const icons = {
  image: [ImageIcon, "bg-warning-soft text-warning-foreground"],
  ppt: [PresentationIcon, "bg-destructive-soft text-destructive-foreground"],
  doc: [FileTextIcon, "bg-info-soft text-info-foreground"],
  sheet: [TableIcon, "bg-success-soft text-success-foreground"],
  web: [GlobeIcon, "bg-[var(--memory-domain-group-bg)] text-[var(--memory-domain-group-fg)]"],
  other: [FileIcon, "bg-muted text-muted-foreground"],
} as const

export function CuratedFileThumbnail({
  item,
  groupId,
  queue,
}: {
  item: CuratedGroupFileItem
  groupId: string
  queue: CuratedThumbQueue
}) {
  const ref = React.useRef<HTMLSpanElement>(null)
  const [url, setUrl] = React.useState<string | null>("")
  const [Icon, color] = icons[item.category] ?? icons.other
  React.useEffect(() => {
    const node = ref.current
    if (
      !node ||
      item.category !== "image" ||
      item.tooLargeForPreview ||
      item.sizeBytes > 25 * 1024 * 1024 ||
      !window.IntersectionObserver
    )
      return
    let active = true
    let cancel: (() => void) | undefined
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!active) return
        if (!entry?.isIntersecting) {
          cancel?.()
          cancel = undefined
          setUrl("")
        } else if (!cancel) {
          setUrl(null)
          cancel = queue.request(
            item.id + ":" + item.updatedAt,
            async (signal) => {
              if (item.source === "office_deliverable" && item.artifactId) {
                return fetchOfficePreviewImageBlob(item.artifactId, "thumb", signal)
              }
              if (!item.scope || !item.relativePath) throw new Error()
              return gatewayApi.downloadBotGroupFile(groupId, item.scope, item.relativePath, {
                inline: true,
                variant: "thumb",
                width: 360,
                signal,
              })
            },
            setUrl
          )
        }
      },
      { root: node.closest("[data-file-scroll]"), rootMargin: "160px 0px" }
    )
    observer.observe(node)
    return () => {
      active = false
      observer.disconnect()
      cancel?.()
    }
  }, [groupId, item, queue])
  return (
    <span
      ref={ref}
      aria-hidden
      className={cn("relative grid size-10 shrink-0 place-items-center overflow-hidden rounded-[9px]", color)}
    >
      {url ? (
        <img src={url} alt="" onError={() => setUrl("")} className="size-full object-cover" />
      ) : url === null ? (
        <span className="size-full bg-muted motion-safe:animate-pulse" />
      ) : (
        <Icon className="size-5" />
      )}
      {item.category !== "image" && item.ext && (
        <span className="absolute right-0.5 bottom-0.5 max-w-full truncate rounded-[3px] bg-card px-0.5 text-[10px] font-semibold uppercase">
          {item.ext}
        </span>
      )}
    </span>
  )
}
