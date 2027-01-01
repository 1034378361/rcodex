import * as React from "react"
import { HardDriveIcon, Trash2Icon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { toast } from "@/components/ui/toast"
import {
  clearAttachmentCache,
  getAttachmentCacheUsage,
  type AttachmentCacheUsage,
} from "@/lib/attachment-cache"
import { clearInlineImageMemoryCache } from "@/lib/inline-image-loader"
import { useI18n } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import type { SettingsShellVariant } from "@/components/settings/settings-registry"

function formatCacheBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B"
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

function formatClearedTime(iso: string | null, locale: "zh" | "en"): string | null {
  if (!iso) return null
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return null
  return date.toLocaleString(locale === "en" ? "en-US" : "zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  })
}

export interface SettingsLocalCacheCardProps {
  variant: SettingsShellVariant
}

/**
 * 浏览器本地缓存管理卡片（研发与办公设置「常规」通用）：
 * 仅读取 IndexedDB meta 统计占用大小、条目数与上次清理时间，支持一键清空持久化与内存缓存。
 */
export function SettingsLocalCacheCard({ variant }: SettingsLocalCacheCardProps) {
  const isOffice = variant === "office"
  const { t, locale } = useI18n()
  const [usage, setUsage] = React.useState<AttachmentCacheUsage | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [clearing, setClearing] = React.useState(false)

  const refreshUsage = React.useCallback(async () => {
    try {
      const next = await getAttachmentCacheUsage()
      setUsage(next)
    } catch {
      setUsage({ totalBytes: 0, itemCount: 0, lastClearedAt: null })
    } finally {
      setLoading(false)
    }
  }, [])

  React.useEffect(() => {
    void refreshUsage()
  }, [refreshUsage])

  const handleClear = React.useCallback(async () => {
    if (clearing) return
    setClearing(true)
    try {
      clearInlineImageMemoryCache()
      await clearAttachmentCache(true, { recordClearedAt: true })
      await refreshUsage()
      toast.add({ type: "success", title: t("已清除本地缓存") })
    } catch {
      toast.add({ type: "error", title: t("清除本地缓存失败，请重试") })
    } finally {
      setClearing(false)
    }
  }, [clearing, refreshUsage, t])

  const clearedLabel = formatClearedTime(usage?.lastClearedAt ?? null, locale)
  const summaryText = loading
    ? t("正在统计…")
    : `${formatCacheBytes(usage?.totalBytes ?? 0)} · ${usage?.itemCount ?? 0} ${t("项")}`

  return (
    <div data-settings-anchor="local-cache" className="rounded-2xl">
      <h3
        className={cn(
          "mb-2 px-1 text-xs font-medium",
          isOffice ? "text-[var(--office-fg-muted)]" : "text-muted-foreground"
        )}
      >
        {t("本地缓存")}
      </h3>
      <div
        className={cn(
          "flex flex-wrap items-center justify-between gap-4 rounded-2xl px-4 py-3.5",
          isOffice ? "bg-[var(--office-card)]" : "bg-card"
        )}
      >
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <span
            className={cn(
              "mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-xl",
              isOffice ? "bg-[var(--office-muted)] text-[var(--office-fg-secondary)]" : "bg-muted text-muted-foreground"
            )}
          >
            <HardDriveIcon className="size-4" aria-hidden="true" />
          </span>
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="text-[13px] font-medium">
              {t("图片与附件缓存")}
            </span>
            <span
              className={cn(
                "text-xs tabular-nums",
                isOffice ? "text-[var(--office-fg-muted)]" : "text-muted-foreground"
              )}
            >
              {summaryText}
              {clearedLabel ? ` · ${t("上次清理")} ${clearedLabel}` : ""}
            </span>
            <span
              className={cn(
                "text-xs",
                isOffice ? "text-[var(--office-fg-muted)]" : "text-muted-foreground"
              )}
            >
              {t("缓存已查看的原图与缩略图（上限 256 MB），再次打开秒开省流量")}
            </span>
          </div>
        </div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={clearing || loading}
          onClick={() => void handleClear()}
          className="shrink-0 gap-1.5 max-sm:min-h-[44px]"
        >
          <Trash2Icon className="size-3.5" aria-hidden="true" />
          <span>{clearing ? t("正在清除…") : t("清除本地缓存")}</span>
        </Button>
      </div>
    </div>
  )
}
