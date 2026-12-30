import { UsersIcon } from "lucide-react"
import { BotAvatar } from "@/components/bot-avatar"
import { cn } from "@/lib/utils"
import type { BotGroupMember } from "@/lib/gateway-api"

/** 内联 @头像 + 昵称 胶囊（严控 19px 行高盒模型 + 基线微调，不撑高正文行距）。 */
export function BotGroupMemberMentionPill({
  member,
  isAll = false,
  allLabel = "全体成员",
  fallbackLabel,
  className,
}: {
  member?: BotGroupMember
  isAll?: boolean
  allLabel?: string
  fallbackLabel?: string
  className?: string
}) {
  if (isAll) {
    return (
      <span
        className={cn(
          "mx-0.5 inline-flex h-[19px] items-center gap-1 rounded-[5px] bg-primary/10 px-1.5 align-[-0.2em] text-xs leading-none font-medium text-primary ring-1 ring-inset ring-primary/15",
          className
        )}
      >
        <UsersIcon className="size-3 shrink-0" />
        <span>@{allLabel}</span>
      </span>
    )
  }

  const label = member?.name || fallbackLabel || "协作者"
  return (
    <span
      className={cn(
        "mx-0.5 inline-flex h-[19px] items-center gap-1 rounded-[5px] bg-primary/10 pr-1.5 pl-[3px] align-[-0.2em] text-xs leading-none font-medium text-primary ring-1 ring-inset ring-primary/15",
        className
      )}
    >
      {member && (
        <BotAvatar
          avatar={member.avatar}
          seed={member.botId}
          size="xs"
          preferStatic
          className="size-3.5 rounded-[3px]"
        />
      )}
      <span data-i18n-ignore="true">@{label}</span>
    </span>
  )
}
