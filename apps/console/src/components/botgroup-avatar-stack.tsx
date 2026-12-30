import { UsersIcon } from "lucide-react"
import { BotAvatar } from "@/components/bot-avatar"
import type { BotGroupMember } from "@/lib/gateway-api"
import { cn } from "@/lib/utils"

export type BotGroupAvatarStackSize = "xs" | "sm" | "md"

/**
 * 协作群成员头像堆叠组件（三档尺寸自适应 + 内裁防溢出 + 外置状态点）：
 * - xs (18~20px)：行内紧凑控件，0 人图标 / 1 人全铺 / 2–4 人降级为前 2 枚对角微叠；
 * - sm (24~26px)：弹层与弹窗列表，相对比例 2×2 拼格或双叠；
 * - md (40px)：左侧协作群主列表默认观感。
 */
export function BotGroupAvatarStack({
  members,
  size = "md",
  busy = false,
  queued = false,
  frameless = false,
  dotRingClassName = "ring-sidebar",
  className,
}: {
  members: BotGroupMember[]
  size?: BotGroupAvatarStackSize
  busy?: boolean
  queued?: boolean
  /** 窄轨折叠态或紧凑控件内层去描边底色，防止双层套圈。 */
  frameless?: boolean
  /** 状态圆点外圈隔离环类名，选中卡片需与卡片表面色一致 */
  dotRingClassName?: string
  className?: string
}) {
  const shown = (members || []).slice(0, 4)

  const outerSizeClass =
    size === "xs" ? "size-5" : size === "sm" ? "size-6" : "size-10"
  const innerRadiusClass =
    size === "xs"
      ? "rounded-[6px]"
      : size === "sm"
        ? "rounded-[var(--radius-md)] p-[1.5px]"
        : "rounded-[var(--radius-lg)] p-0.5"
  const dotSizeClass =
    size === "xs" ? "size-1.5" : size === "sm" ? "size-2" : "size-2.5"

  const renderContent = () => {
    if (shown.length === 0) {
      return (
        <UsersIcon
          className={cn(
            "text-muted-foreground",
            size === "xs" ? "size-3" : size === "sm" ? "size-3.5" : "size-4"
          )}
        />
      )
    }

    if (shown.length === 1) {
      return (
        <BotAvatar
          avatar={shown[0].avatar}
          seed={shown[0].botId}
          size={size === "md" ? "md" : "xs"}
          preferStatic
          className={cn(
            "size-full",
            size === "xs"
              ? "rounded-[6px]"
              : size === "sm"
                ? "rounded-[calc(var(--radius-md)-1.5px)]"
                : "rounded-[var(--radius-md)]"
          )}
        />
      )
    }

    // xs (18~20px)：多人统一降级为前 2 枚对角微叠，拒绝强塞糊成像素块的 2×2
    if (size === "xs") {
      return (
        <div className="relative size-full">
          <BotAvatar
            avatar={shown[0].avatar}
            seed={shown[0].botId}
            size="xs"
            preferStatic
            className="absolute top-0 left-0 size-[13px] rounded-[4px]"
          />
          <BotAvatar
            avatar={shown[1].avatar}
            seed={shown[1].botId}
            size="xs"
            preferStatic
            className="absolute right-0 bottom-0 size-[13px] rounded-[4px] ring-1 ring-[var(--surface-l2)]"
          />
        </div>
      )
    }

    if (shown.length === 2) {
      return (
        <div className="relative size-full">
          <BotAvatar
            avatar={shown[0].avatar}
            seed={shown[0].botId}
            size="xs"
            preferStatic
            className={cn(
              "absolute top-0 left-0 size-[62%] ring-1",
              size === "sm"
                ? "rounded-[4px] ring-[var(--surface-l4)]"
                : "rounded-[var(--radius-sm)] ring-background"
            )}
          />
          <BotAvatar
            avatar={shown[1].avatar}
            seed={shown[1].botId}
            size="xs"
            preferStatic
            className={cn(
              "absolute right-0 bottom-0 size-[62%] ring-1",
              size === "sm"
                ? "rounded-[4px] ring-[var(--surface-l4)]"
                : "rounded-[var(--radius-sm)] ring-background"
            )}
          />
        </div>
      )
    }

    // sm / md 3–4 人：容器相对比例 2×2 网格，彻底杜绝硬编码像素溢出
    return (
      <div
        className={cn(
          "grid size-full grid-cols-2 grid-rows-2",
          size === "sm" ? "gap-[1px]" : "gap-0.5"
        )}
      >
        {shown.map((m) => (
          <BotAvatar
            key={m.botId}
            avatar={m.avatar}
            seed={m.botId}
            size="xs"
            preferStatic
            className={cn(
              "size-full min-h-0 min-w-0",
              size === "sm" ? "rounded-[2px]" : "rounded-sm"
            )}
          />
        ))}
      </div>
    )
  }

  return (
    <div className={cn("relative shrink-0", outerSizeClass, className)}>
      <div
        className={cn(
          "relative grid size-full place-items-center overflow-hidden",
          innerRadiusClass,
          !frameless &&
            (size === "md"
              ? "border border-border/85 bg-muted/60"
              : size === "sm"
                ? "bg-[var(--surface-well)]"
                : "bg-[var(--surface-well)]")
        )}
      >
        {renderContent()}
      </div>

      {busy ? (
        <span
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute -right-0.5 -bottom-0.5 animate-pulse rounded-full bg-primary ring-2 motion-reduce:animate-none dark-graphite:bg-info",
            dotSizeClass,
            dotRingClassName
          )}
        />
      ) : queued ? (
        <span
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute -right-0.5 -bottom-0.5 rounded-full bg-muted-foreground ring-2",
            dotSizeClass,
            dotRingClassName
          )}
        />
      ) : null}
    </div>
  )
}
