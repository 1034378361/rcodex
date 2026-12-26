import { BotAvatar } from "@/components/bot-avatar"
import type { TaskBotAvatar } from "@/lib/gateway-api"
import { cn } from "@/lib/utils"
import {
  ExpertBadgeSvg,
  type OfficeExpertBadgeType,
} from "@/office/office-artwork"

/** 判断员工是否配置了真实头像（上传图片/视频封面或自定义萌宠/色板）。 */
export function hasCustomEmployeeAvatar(avatar?: TaskBotAvatar | null): boolean {
  if (!avatar) return false
  return Boolean(
    avatar.mediaUrl?.trim() ||
      avatar.posterUrl?.trim() ||
      avatar.mascot?.trim() ||
      avatar.palette?.trim()
  )
}

export interface OfficeEmployeeAvatarProps {
  avatar?: TaskBotAvatar | null
  seed?: string
  badge?: OfficeExpertBadgeType
  small?: boolean
  preferStatic?: boolean
  title?: string
  className?: string
}

/**
 * 办公视角统一数字员工头像：
 * - 只要员工存在真实/自定义头像，一律复用共享 BotAvatar（走内置鉴权 Blob 缓存，兼容 Relay E2EE；
 *   默认 preferStatic 避免列表与气泡满屏视频自动播放耗性能）；
 * - 仅在完全无 avatar 数据时回退办公静态几何徽标 ExpertBadgeSvg。
 */
export function OfficeEmployeeAvatar({
  avatar,
  seed,
  badge = "slides",
  small = false,
  preferStatic = true,
  title,
  className,
}: OfficeEmployeeAvatarProps) {
  if (hasCustomEmployeeAvatar(avatar)) {
    return (
      <BotAvatar
        avatar={avatar}
        seed={seed || "office-employee"}
        size={small ? "xs" : "sm"}
        preferStatic={preferStatic}
        title={title}
        className={cn(
          small ? "size-7 rounded-[10px]" : "size-11 rounded-[10px]",
          className
        )}
      />
    )
  }

  return <ExpertBadgeSvg badge={badge} small={small} className={className} />
}
