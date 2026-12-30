import * as React from "react"
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CornerUpRightIcon,
  SearchIcon,
} from "lucide-react"

import { BotGroupAvatarStack } from "@/components/botgroup-avatar-stack"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { MetaText } from "@/components/ui/tag-meta"
import { Textarea } from "@/components/ui/textarea"
import { toast } from "@/components/ui/toast"
import { gatewayApi, type BotGroup, type BotGroupAttachment } from "@/lib/gateway-api"
import { useI18n } from "@/lib/i18n"
import { cn } from "@/lib/utils"

export interface BotGroupTransferSource {
  groupId: string
  groupName: string
  seq: number
  content: string
  attachments?: BotGroupAttachment[]
}

function makeClientTransferId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `xfer-${crypto.randomUUID()}`
  }
  return `xfer-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

export function BotGroupTransferDialog({
  open,
  onOpenChange,
  source,
  groups,
  onTransferred,
  onOpenCreateGroup,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  source: BotGroupTransferSource | null
  groups: BotGroup[]
  onTransferred?: (targetGroupId: string, targetGroupName: string) => void
  onOpenCreateGroup?: () => void
}) {
  const { isEnglish } = useI18n()
  const [search, setSearch] = React.useState("")
  const [targetGroupId, setTargetGroupId] = React.useState<string>("")
  const [selectedMentions, setSelectedMentions] = React.useState<string[]>([])
  const [content, setContent] = React.useState("")
  const [autoCallback, setAutoCallback] = React.useState(false)
  const [artifactsExpanded, setArtifactsExpanded] = React.useState(false)
  const [includedArtifacts, setIncludedArtifacts] = React.useState<Set<string>>(() => new Set())
  const [submitting, setSubmitting] = React.useState(false)
  const [errorText, setErrorText] = React.useState("")
  const idempotencyKeyRef = React.useRef("")

  const artifactNames = React.useMemo(() => {
    const list = source?.attachments ?? []
    return list
      .map((a) => a.originalName || a.id)
      .filter((name): name is string => Boolean(name && name.trim()))
  }, [source?.attachments])

  // 每次打开重置状态并生成独立幂等键
  React.useEffect(() => {
    if (!open || !source) return
    setSearch("")
    setTargetGroupId("")
    setSelectedMentions([])
    setContent(source.content ?? "")
    setAutoCallback(false)
    setArtifactsExpanded(false)
    setIncludedArtifacts(new Set(artifactNames))
    setErrorText("")
    setSubmitting(false)
    idempotencyKeyRef.current = makeClientTransferId()
  }, [open, source, artifactNames])

  const eligibleGroups = React.useMemo(() => {
    const srcId = source?.groupId
    const q = search.trim().toLowerCase()
    return groups.filter((g) => {
      if (g.id === srcId) return false
      if (!q) return true
      return g.name.toLowerCase().includes(q)
    })
  }, [groups, search, source?.groupId])

  const allOtherCount = React.useMemo(
    () => groups.filter((g) => g.id !== source?.groupId).length,
    [groups, source?.groupId],
  )

  const selectedGroup = React.useMemo(
    () => eligibleGroups.find((g) => g.id === targetGroupId) ?? groups.find((g) => g.id === targetGroupId && g.id !== source?.groupId) ?? null,
    [eligibleGroups, groups, source?.groupId, targetGroupId],
  )

  const sortedMembers = React.useMemo(() => {
    const members = [...(selectedGroup?.members ?? [])]
    members.sort((a, b) => Number(Boolean(b.isLead)) - Number(Boolean(a.isLead)))
    return members
  }, [selectedGroup?.members])

  const handleSelectGroup = (id: string) => {
    if (id === targetGroupId) return
    setTargetGroupId(id)
    setSelectedMentions([])
    setErrorText("")
  }

  const toggleMention = (handleOrId: string) => {
    setSelectedMentions((prev) =>
      prev.includes(handleOrId)
        ? prev.filter((item) => item !== handleOrId)
        : [...prev, handleOrId],
    )
  }

  const handleSubmit = async () => {
    if (!source || submitting) return
    if (!targetGroupId) {
      setErrorText(isEnglish ? "Select a target group" : "请选择目标协作群")
      return
    }
    if (targetGroupId === source.groupId) {
      setErrorText(isEnglish ? "Cannot forward to the current group" : "不能转交到当前所在群")
      return
    }
    const trimmed = content.trim()
    if (!trimmed) {
      setErrorText(isEnglish ? "Content cannot be empty" : "请输入要转交的内容")
      return
    }
    setSubmitting(true)
    setErrorText("")
    try {
      const includeArtifacts = includedArtifacts.size > 0
      const res = await gatewayApi.transferBotGroupMessage(source.groupId, {
        targetGroupId,
        sourceSeq: source.seq > 0 ? source.seq : undefined,
        content: trimmed,
        mentions: selectedMentions.length > 0 ? selectedMentions : undefined,
        autoCallback,
        includeArtifacts,
        clientTransferId: idempotencyKeyRef.current || undefined,
      })
      const targetName = res.targetGroupName || selectedGroup?.name || ""
      onOpenChange(false)
      toast.add({
        type: "success",
        title: isEnglish ? `Forwarded to ${targetName}` : `已转交至 ${targetName}`,
        actionProps: onTransferred
          ? {
              children: isEnglish ? "View" : "去查看",
              onClick: () => onTransferred(res.targetGroupId, targetName),
            }
          : undefined,
      })
    } catch (error) {
      const raw = error instanceof Error ? error.message : String(error)
      setErrorText(
        /404|not found|不存在/i.test(raw)
          ? isEnglish
            ? "Selected group is unavailable. Please choose another."
            : "所选协作群已不可用，请重新选择"
          : isEnglish
            ? "Failed to forward. Please retry."
            : "转交未能完成，请重试",
      )
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!submitting) onOpenChange(next)
      }}
    >
      <DialogContent className="flex max-h-[86vh] w-[min(520px,92vw)] flex-col gap-0 overflow-hidden rounded-[var(--radius-2xl)] border-0 p-0">
        <div className="flex items-center justify-between gap-3 px-5 pt-5 pb-3">
          <div className="flex items-center gap-2">
            <CornerUpRightIcon className="size-4 text-muted-foreground" />
            <DialogTitle className="text-[15px] font-semibold text-foreground">
              {isEnglish ? "Forward to another group" : "转交到其他协作群"}
            </DialogTitle>
          </div>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 pb-4">
          {errorText && (
            <div
              role="alert"
              className="rounded-xl bg-destructive-soft px-3 py-2 text-xs text-destructive-foreground"
            >
              {errorText}
            </div>
          )}

          {/* 目标协作群选择 */}
          <div>
            <div className="mb-2 px-1 text-xs font-medium text-muted-foreground">
              {isEnglish ? "Target group" : "目标协作群"}
            </div>
            {allOtherCount === 0 ? (
              <div className="flex flex-col items-center gap-2 rounded-xl bg-muted/40 px-4 py-6 text-center">
                <p className="text-xs text-muted-foreground">
                  {isEnglish ? "No other groups available" : "暂无其他可转交的协作群"}
                </p>
                {onOpenCreateGroup && (
                  <Button
                    type="button"
                    size="xs"
                    variant="secondary"
                    onClick={() => {
                      onOpenChange(false)
                      onOpenCreateGroup()
                    }}
                  >
                    {isEnglish ? "Create group" : "新建协作群"}
                  </Button>
                )}
              </div>
            ) : (
              <div className="space-y-2">
                {allOtherCount > 5 && (
                  <div className="relative">
                    <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder={isEnglish ? "Search groups…" : "搜索协作群"}
                      translate="no"
                      data-i18n-ignore="true"
                      className="h-9 rounded-[var(--radius-xl)] pl-8 text-xs"
                    />
                  </div>
                )}
                <div className="max-h-[188px] space-y-0.5 overflow-y-auto rounded-xl bg-muted/40 p-1">
                  {eligibleGroups.map((group) => {
                    const active = group.id === targetGroupId
                    return (
                      <button
                        key={group.id}
                        type="button"
                        onClick={() => handleSelectGroup(group.id)}
                        className={cn(
                          "flex h-11 w-full items-center gap-2.5 rounded-lg px-2.5 text-left transition-colors",
                          active
                            ? "bg-card ring-1 ring-primary/45"
                            : "hover:bg-muted/80",
                        )}
                      >
                        <BotGroupAvatarStack size="sm" members={group.members ?? []} />
                        <span
                          data-i18n-ignore="true"
                          className="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground"
                        >
                          {group.name}
                        </span>
                        <MetaText className="shrink-0">
                          {group.members?.length ?? 0} {isEnglish ? "" : "人"}
                        </MetaText>
                        {active && (
                          <CheckIcon className="size-4 shrink-0 text-primary" />
                        )}
                      </button>
                    )
                  })}
                  {eligibleGroups.length === 0 && (
                    <p className="py-4 text-center text-xs text-muted-foreground">
                      {isEnglish ? "No matching groups" : "未找到匹配的协作群"}
                    </p>
                  )}
                </div>

                {/* 可选 @成员 */}
                {selectedGroup && sortedMembers.length > 0 && (
                  <div className="space-y-1.5 pt-1">
                    <div className="px-1 text-[11.5px] text-muted-foreground">
                      {isEnglish ? "Mention members (optional)" : "指定 @成员（可选）"}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {sortedMembers.map((member) => {
                        const key = member.handle || member.botId
                        const picked = selectedMentions.includes(key)
                        return (
                          <button
                            key={member.botId}
                            type="button"
                            onClick={() => toggleMention(key)}
                            className={cn(
                              "inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-xs transition-colors",
                              picked
                                ? "bg-primary text-primary-foreground"
                                : "bg-muted/70 text-foreground hover:bg-muted",
                            )}
                          >
                            {member.isLead && (
                              <span
                                aria-hidden="true"
                                className={cn(
                                  "size-1.5 rounded-full",
                                  picked ? "bg-primary-foreground" : "bg-[var(--brand-dot)]",
                                )}
                              />
                            )}
                            <span data-i18n-ignore="true">{member.name || member.handle}</span>
                            {member.isLead && (
                              <span className="text-[10.5px] opacity-75">
                                {isEnglish ? "Lead" : "负责人"}
                              </span>
                            )}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 来源引用微条 */}
          {source && (
            <div className="space-y-2 rounded-xl bg-muted/55 px-3 py-2 text-xs text-muted-foreground">
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate tabular-nums">
                  {isEnglish ? "From" : "来自"}{" "}
                  <span data-i18n-ignore="true">{source.groupName}</span> · #{source.seq}
                </span>
                {artifactNames.length > 0 && (
                  <button
                    type="button"
                    className="inline-flex shrink-0 items-center gap-1 text-foreground/80 hover:text-foreground"
                    onClick={() => setArtifactsExpanded((prev) => !prev)}
                  >
                    <span className="tabular-nums">
                      {isEnglish
                        ? `${includedArtifacts.size} files`
                        : `已附 ${includedArtifacts.size} 个文件引用`}
                    </span>
                    {artifactsExpanded ? (
                      <ChevronUpIcon className="size-3.5" />
                    ) : (
                      <ChevronDownIcon className="size-3.5" />
                    )}
                  </button>
                )}
              </div>
              {artifactsExpanded && artifactNames.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  {artifactNames.map((name) => (
                    <Label
                      key={name}
                      className="flex cursor-pointer items-center gap-2 text-xs font-normal text-foreground"
                    >
                      <Checkbox
                        checked={includedArtifacts.has(name)}
                        onCheckedChange={(checked) => {
                          setIncludedArtifacts((prev) => {
                            const next = new Set(prev)
                            if (checked) next.add(name)
                            else next.delete(name)
                            return next
                          })
                        }}
                      />
                      <span className="truncate">{name}</span>
                    </Label>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 预填正文编辑 */}
          <Textarea
            value={content}
            onChange={(e) => setContent(e.target.value)}
            disabled={submitting}
            placeholder={isEnglish ? "Edit content before forwarding…" : "编辑转交内容"}
            className="min-h-[96px] max-h-[180px] rounded-[var(--radius-xl)] text-[13px]"
          />

          {/* 回传开关（自解释控件，不加废话副标题） */}
          <div className="flex items-center justify-between py-1">
            <Label htmlFor="transfer-auto-callback" className="text-[13px] font-normal text-foreground">
              {isEnglish ? "Send summary back when done" : "完成后回传摘要至源群"}
            </Label>
            <Switch
              id="transfer-auto-callback"
              checked={autoCallback}
              disabled={submitting}
              onCheckedChange={setAutoCallback}
            />
          </div>
        </div>

        {/* 固定底栏 */}
        <div className="flex items-center justify-end gap-2 bg-muted/35 px-5 py-3.5">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={submitting}
            onClick={() => onOpenChange(false)}
          >
            {isEnglish ? "Cancel" : "取消"}
          </Button>
          <Button
            type="button"
            variant="default"
            size="sm"
            disabled={submitting || !targetGroupId || !content.trim()}
            onClick={() => void handleSubmit()}
            className="max-w-[240px]"
          >
            {submitting && <Spinner data-icon="inline-start" className="size-3.5" />}
            <span className="truncate">
              {selectedGroup
                ? isEnglish
                  ? `Forward to ${selectedGroup.name}`
                  : `转交至 ${selectedGroup.name}`
                : isEnglish
                  ? "Forward"
                  : "确认转交"}
            </span>
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
