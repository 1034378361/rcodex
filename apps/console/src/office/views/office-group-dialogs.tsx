import * as React from "react"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import type { BotGroup, TaskBot } from "@/lib/gateway-api"
import { OfficeEmployeeAvatar } from "@/office/office-employee-avatar"
import { inferExpertBadge, sanitizeOfficeGroupCopy } from "@/office/office-group-helpers"

interface CreateOfficeGroupDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  availableBots: TaskBot[]
  submitting: boolean
  onCreate: (payload: { name: string; goal: string; memberBotIds: string[] }) => void
}

/** 新建无仓办公协作群弹窗（严格仅 3 项人话输入，零 Git/分支/路径配置） */
export function CreateOfficeGroupDialog({
  open,
  onOpenChange,
  availableBots,
  submitting,
  onCreate,
}: CreateOfficeGroupDialogProps) {
  const [name, setName] = React.useState("")
  const [goal, setGoal] = React.useState("")
  const [selectedIds, setSelectedIds] = React.useState<string[]>([])

  React.useEffect(() => {
    if (open) {
      setName("")
      setGoal("")
      setSelectedIds(availableBots.slice(0, 2).map((b) => b.id))
    }
  }, [open, availableBots])

  const toggleId = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="rounded-[20px] bg-[var(--office-card)] text-[var(--office-fg)] sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle>新建员工群</DialogTitle>
          <DialogDescription className="sr-only">
            选择参与协作的数字员工并创建员工群
          </DialogDescription>
        </DialogHeader>

        <div className="flex min-w-0 flex-col gap-3.5 py-1">
          <label className="flex min-w-0 flex-col gap-1.5">
            <span className="text-xs font-medium text-[var(--office-fg-secondary)]">群名称</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如：季度经营与报价小组"
              className="h-9 w-full min-w-0 rounded-[10px] border border-[var(--office-hairline-strong)] bg-[var(--office-muted)] px-3 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] max-sm:min-h-[44px]"
            />
          </label>

          <label className="flex min-w-0 flex-col gap-1.5">
            <span className="text-xs font-medium text-[var(--office-fg-secondary)]">协作目标</span>
            <textarea
              rows={2}
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
              placeholder="例如：联动完成毛利核查表、客户报价演示稿与合作方案修订"
              className="w-full min-w-0 resize-none rounded-[10px] border border-[var(--office-hairline-strong)] bg-[var(--office-muted)] px-3 py-2 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
            />
          </label>

          <div className="flex min-w-0 flex-col gap-1.5">
            <span className="text-xs font-medium text-[var(--office-fg-secondary)]">
              邀请办公专家（{selectedIds.length}）
            </span>
            {availableBots.length === 0 ? (
              <div className="rounded-xl bg-[var(--office-muted)] px-3.5 py-3 text-xs text-[var(--office-fg-muted)]">
                暂无可邀请的专家，可先前往「员工管理」聘用后再拉群。
              </div>
            ) : (
              <div className="max-h-[200px] min-w-0 space-y-1.5 overflow-y-auto">
                {availableBots.map((bot) => {
                  const checked = selectedIds.includes(bot.id)
                  return (
                    <label
                      key={bot.id}
                      className="flex cursor-pointer items-center gap-2.5 rounded-xl bg-[var(--office-muted)] px-3 py-2 text-[13px] max-sm:min-h-[44px]"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleId(bot.id)}
                      />
                      <OfficeEmployeeAvatar
                        avatar={bot.avatar}
                        seed={bot.id}
                        badge={inferExpertBadge(`${bot.name} ${bot.description ?? ""}`)}
                        small
                      />
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium text-[var(--office-fg)]">
                          {bot.name}
                        </div>
                        <div className="truncate text-[11px] text-[var(--office-fg-muted)]">
                          {sanitizeOfficeGroupCopy(bot.description) || "办公协作专家"}
                        </div>
                      </div>
                    </label>
                  )
                })}
              </div>
            )}
          </div>
        </div>

        <DialogFooter className="flex-row justify-end gap-2 rounded-b-[20px]">
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            className="inline-flex h-9 items-center justify-center rounded-full bg-[var(--office-secondary)] px-4 text-xs font-medium text-[var(--office-fg)] max-sm:min-h-[44px]"
          >
            取消
          </button>
          <button
            type="button"
            disabled={submitting || !name.trim() || selectedIds.length === 0}
            onClick={() =>
              onCreate({
                name: name.trim(),
                goal: goal.trim(),
                memberBotIds: selectedIds,
              })
            }
            className="inline-flex h-9 items-center justify-center rounded-full bg-[var(--office-primary)] px-5 text-xs font-semibold text-[var(--office-primary-fg)] disabled:opacity-45 max-sm:min-h-[44px]"
          >
            {submitting ? "正在创建…" : "创建并进群"}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

interface OfficeGroupSettingsSheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  group: BotGroup | null
  availableBots: TaskBot[]
  saving: boolean
  onSave: (patch: { name: string; goal: string; memberBotIds: string[] }) => void
  onDelete: () => void
}

/** 轻量群设置抽屉（改名 / 目标 / 增减专家 / 二次确认解散，零 Git/分支项） */
export function OfficeGroupSettingsSheet({
  open,
  onOpenChange,
  group,
  availableBots,
  saving,
  onSave,
  onDelete,
}: OfficeGroupSettingsSheetProps) {
  const [name, setName] = React.useState("")
  const [goal, setGoal] = React.useState("")
  const [memberIds, setMemberIds] = React.useState<string[]>([])
  const [deleteConfirmOpen, setDeleteConfirmOpen] = React.useState(false)

  React.useEffect(() => {
    if (open && group) {
      setName(group.name)
      setGoal(sanitizeOfficeGroupCopy(group.description))
      setMemberIds(group.members.map((m) => m.botId))
    }
  }, [open, group])

  const toggleMember = (id: string) => {
    setMemberIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  return (
    <>
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent className="bg-[var(--office-card)] text-[var(--office-fg)] sm:max-w-[420px]">
          <SheetHeader className="border-b border-[var(--office-hairline)]">
            <SheetTitle>协作群设置</SheetTitle>
            <SheetDescription>调整群名称、协作目标或增减群内办公专家</SheetDescription>
          </SheetHeader>

          <div className="flex flex-1 flex-col gap-4 overflow-y-auto p-4">
            <label className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-[var(--office-fg-secondary)]">群名称</span>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="h-9 rounded-[10px] border border-[var(--office-hairline-strong)] bg-[var(--office-muted)] px-3 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] max-sm:min-h-[44px]"
              />
            </label>

            <label className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-[var(--office-fg-secondary)]">协作目标</span>
              <textarea
                rows={3}
                value={goal}
                onChange={(e) => setGoal(e.target.value)}
                className="w-full resize-none rounded-[10px] border border-[var(--office-hairline-strong)] bg-[var(--office-muted)] px-3 py-2 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
              />
            </label>

            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-[var(--office-fg-secondary)]">
                群内专家成员（{memberIds.length}）
              </span>
              <div className="space-y-1.5">
                {availableBots.map((bot) => (
                  <label
                    key={bot.id}
                    className="flex cursor-pointer items-center gap-2.5 rounded-xl bg-[var(--office-muted)] px-3 py-2 text-[13px] max-sm:min-h-[44px]"
                  >
                    <input
                      type="checkbox"
                      checked={memberIds.includes(bot.id)}
                      onChange={() => toggleMember(bot.id)}
                    />
                    <OfficeEmployeeAvatar
                      avatar={bot.avatar}
                      seed={bot.id}
                      badge={inferExpertBadge(`${bot.name} ${bot.description ?? ""}`)}
                      small
                    />
                    <span className="truncate font-medium">{bot.name}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="mt-4 border-t border-[var(--office-hairline)] pt-4">
              <button
                type="button"
                onClick={() => setDeleteConfirmOpen(true)}
                className="inline-flex h-9 items-center justify-center rounded-full bg-[var(--destructive-soft)] px-4 text-xs font-medium text-[var(--destructive-foreground)] transition-opacity hover:opacity-90 max-sm:min-h-[44px]"
              >
                解散该协作群
              </button>
            </div>
          </div>

          <SheetFooter className="flex-row justify-end gap-2 border-t border-[var(--office-hairline)]">
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              className="inline-flex h-9 items-center justify-center rounded-full bg-[var(--office-secondary)] px-4 text-xs font-medium text-[var(--office-fg)] max-sm:min-h-[44px]"
            >
              取消
            </button>
            <button
              type="button"
              disabled={saving || !name.trim() || memberIds.length === 0}
              onClick={() =>
                onSave({
                  name: name.trim(),
                  goal: goal.trim(),
                  memberBotIds: memberIds,
                })
              }
              className="inline-flex h-9 items-center justify-center rounded-full bg-[var(--office-primary)] px-5 text-xs font-semibold text-[var(--office-primary-fg)] disabled:opacity-45 max-sm:min-h-[44px]"
            >
              {saving ? "正在保存…" : "保存设置"}
            </button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <AlertDialog open={deleteConfirmOpen} onOpenChange={setDeleteConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认解散「{group?.name}」？</AlertDialogTitle>
            <AlertDialogDescription>
              解散后该群协作会话将移除，已保存的文件完好保留。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>保留</AlertDialogCancel>
            <AlertDialogAction
              className="office-danger-solid hover:opacity-90"
              onClick={() => {
                setDeleteConfirmOpen(false)
                onDelete()
              }}
            >
              确认解散
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
