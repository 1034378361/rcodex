import { UserRoundIcon, ShieldCheckIcon } from "lucide-react"
import { MetaText } from "@/components/ui/tag-meta"
import { Card } from "@/components/ui/card"
import type * as React from "react"
import { ArrowUpRightIcon, BookOpenTextIcon, FolderGit2Icon } from "lucide-react"
import { BotAvatar } from "@/components/bot-avatar"
import { Button } from "@/components/ui/button"
import {
  getMemberPrivilegeLabel,
  getTemplateCategoryLabel,
  getWorkspaceRequirementLabel,
  type OrgBlueprintSummary,
  type RoleTemplateSummary,
  type TemplateSource,
} from "@/lib/template-library-helpers"
import { cn } from "@/lib/utils"

export function TemplateSourceBadge({
  source,
  className,
}: {
  source: TemplateSource
  className?: string
}) {
  return <MetaText className={cn("shrink-0 whitespace-nowrap", className)}>{source === "builtin" ? <><ShieldCheckIcon aria-hidden className="text-success-foreground" />官方</> : "自定义"}</MetaText>
}

/** 成员权限标签（仅展示「负责人」或「可改文件」，普通协作成员不展示冗余角色词）。 */
export function BotGroupMemberPrivilegeBadge({
  isLead,
  canWriteFiles,
  label,
  className,
}: {
  isLead?: boolean
  canWriteFiles?: boolean
  label?: string
  className?: string
}) {
  const text = label?.trim() || getMemberPrivilegeLabel({ isLead, canWriteFiles })
  if (!text) return null
  return (
    <MetaText className={cn("shrink-0 whitespace-nowrap", className)}><UserRoundIcon aria-hidden />{text}</MetaText>
  )
}

function handleCardKeyDown(
  event: React.KeyboardEvent<HTMLElement>,
  onActivate?: () => void
) {
  if (!onActivate) return
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault()
    onActivate()
  }
}

export function OrgBlueprintCard({
  blueprint,
  marketStatus,
  selected = false,
  actionLabel = "选用方案",
  onSelect,
  onApply,
  className,
}: {
  blueprint: OrgBlueprintSummary
  marketStatus?: React.ReactNode
  selected?: boolean
  actionLabel?: string
  onSelect?: () => void
  onApply?: () => void
  className?: string
}) {
  const previewMembers = (blueprint.memberPreviews ?? []).slice(0, 4)
  const extraMemberCount = Math.max(0, blueprint.memberCount - previewMembers.length)
  const primaryClick = onApply ?? onSelect

  return (
    <Card
      variant="surface"
      role={primaryClick ? "button" : undefined}
      tabIndex={primaryClick ? 0 : undefined}
      onClick={primaryClick}
      onKeyDown={(event) => handleCardKeyDown(event, primaryClick)}
      className={cn(
        "flex min-h-[178px] cursor-pointer flex-col justify-between gap-3 rounded-xl p-4 text-left transition-[box-shadow,background-color,transform] duration-[160ms] ease-[var(--rc-ease-out)] motion-reduce:transition-none outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
        selected
          ? "bg-card ring-[1.5px] ring-foreground/22 shadow-sm dark:ring-foreground/28"
          : "hover:bg-accent/60 hover:shadow-[var(--rc-elev-l2-hover)]",
        className
      )}
    >
      <div className="flex flex-col gap-2">
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <h3 className="min-w-0 truncate text-sm font-medium text-foreground">
              {blueprint.name}
            </h3>
            <TemplateSourceBadge source={blueprint.source} />{marketStatus}
          </div>
          <MetaText className="shrink-0 whitespace-nowrap tabular-nums">{blueprint.memberCount} 名成员</MetaText>
        </div>

        <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
          {blueprint.description}
        </p>
      </div>

      <div className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center">
            {previewMembers.map((member, index) => {
              const privilege = getMemberPrivilegeLabel(member)
              return (
              <div
                key={`${member.memberKey || member.name}-${index}`}
                title={privilege ? `${member.name} · ${privilege}` : member.name}
                className="relative -ml-1.5 first:ml-0"
              >
                <BotAvatar
                  avatar={member.avatar}
                  seed={`${blueprint.id}:${member.memberKey || member.name}:${index}`}
                  size="xs"
                  preferStatic
                  className="size-6 rounded-md ring-2 ring-card"
                />
              </div>
              )
            })}
            {extraMemberCount > 0 && (
              <span className="-ml-1.5 inline-flex size-6 items-center justify-center rounded-md bg-muted text-[10px] font-medium text-muted-foreground ring-2 ring-card tabular-nums">
                +{extraMemberCount}
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <MetaText className="shrink-0 whitespace-nowrap">{getTemplateCategoryLabel(blueprint.category)}</MetaText>
            <span className="inline-flex shrink-0 items-center gap-1 text-[11px] whitespace-nowrap text-muted-foreground">
              <FolderGit2Icon className="size-3 shrink-0" />
              {getWorkspaceRequirementLabel(blueprint.requiresWorkspace)}
            </span>
          </div>
        </div>

        {(onApply || onSelect) && (
          <div className="flex items-center justify-between gap-2 border-t border-border/70 pt-2">
            <span className="line-clamp-1 text-[11px] text-muted-foreground">
              {previewMembers.map((item) => item.name || item.handle).filter(Boolean).join(" · ")}
            </span>
            {onApply ? (
              <Button
                type="button"
                size="xs"
                variant="secondary"
                className="h-6 shrink-0 gap-1 px-2 text-[11px]"
                onClick={(event) => {
                  event.stopPropagation()
                  onApply()
                }}
              >
                {actionLabel}
                <ArrowUpRightIcon className="size-3" />
              </Button>
            ) : null}
          </div>
        )}
      </div>
    </Card>
  )
}

export function RoleTemplateCard({
  role,
  variant = "standard",
  marketStatus,
  selected = false,
  onSelect,
  className,
}: {
  role: RoleTemplateSummary
  variant?: "standard" | "compact"
  marketStatus?: React.ReactNode
  selected?: boolean
  onSelect?: () => void
  className?: string
}) {
  if (variant === "compact") {
    return (
      <button
        type="button"
        onClick={onSelect}
        className={cn(
          "flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-left transition-[box-shadow,background-color,transform] duration-[160ms] ease-[var(--rc-ease-out)] motion-reduce:transition-none outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
          selected
            ? "bg-card ring-[1.5px] ring-foreground/22 shadow-sm dark:ring-foreground/28"
            : "bg-card hover:bg-accent/60 hover:shadow-[var(--rc-elev-l2-hover)]",
          className
        )}
      >
        <BotAvatar
          avatar={role.avatar}
          seed={role.id}
          size="sm"
          preferStatic
          className="size-7 shrink-0 rounded-lg"
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-xs font-medium text-foreground">
              {role.name}
            </span>
            <BotGroupMemberPrivilegeBadge
              isLead={role.defaultIsLead}
              canWriteFiles={role.defaultCanWriteFiles}
            />
            {role.source === "custom" && <TemplateSourceBadge source="custom" />}
          </div>
          <p className="mt-0.5 line-clamp-1 text-[11px] text-muted-foreground">
            {role.description}
          </p>
        </div>
      </button>
    )
  }

  const visibleSkills = (role.recommendedSkills ?? []).slice(0, 2)

  return (
    <Card
      variant="surface"
      role={onSelect ? "button" : undefined}
      tabIndex={onSelect ? 0 : undefined}
      onClick={onSelect}
      onKeyDown={(event) => handleCardKeyDown(event, onSelect)}
      className={cn(
        "flex cursor-pointer flex-col justify-between gap-2.5 rounded-xl p-3.5 text-left transition-[box-shadow,background-color,transform] duration-[160ms] ease-[var(--rc-ease-out)] motion-reduce:transition-none outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
        selected
          ? "bg-card ring-[1.5px] ring-foreground/22 shadow-sm dark:ring-foreground/28"
          : "hover:bg-accent/60 hover:shadow-[var(--rc-elev-l2-hover)]",
        className
      )}
    >
      <div className="flex items-start gap-2.5">
        <BotAvatar
          avatar={role.avatar}
          seed={role.id}
          size="md"
          preferStatic
          className="size-9 shrink-0 rounded-lg"
        />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="truncate text-sm font-medium text-foreground">
              {role.name}
            </span>
            {role.defaultHandle ? (
              <span className="font-mono text-[11px] text-muted-foreground">
                @{role.defaultHandle}
              </span>
            ) : null}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-1">
            <BotGroupMemberPrivilegeBadge
              isLead={role.defaultIsLead}
              canWriteFiles={role.defaultCanWriteFiles}
            />
            <TemplateSourceBadge source={role.source} />{marketStatus}
            <MetaText>{getTemplateCategoryLabel(role.category)}</MetaText>
          </div>
        </div>
      </div>

      <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
        {role.description}
      </p>

      <div className="flex items-center justify-between gap-2 border-t border-border/70 pt-2">
        <div className="flex min-w-0 flex-wrap items-center gap-1">
          {visibleSkills.map((skill) => (
            <MetaText key={skill} className="font-mono">{skill}</MetaText>
          ))}
          {role.knowledgeFileCount > 0 && visibleSkills.length < 2 && (
            <span className="inline-flex items-center gap-1 text-[10px] text-muted-foreground">
              <BookOpenTextIcon className="size-3" />
              {`${role.knowledgeFileCount} 篇参考`}
            </span>
          )}
        </div>
        <span className="shrink-0 text-[11px] font-medium text-primary">
          用此新建
        </span>
      </div>
    </Card>
  )
}
