import * as React from "react"
import { SendIcon, UsersIcon } from "lucide-react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Spinner } from "@/components/ui/spinner"
import { gatewayApi, type TaskBot } from "@/lib/gateway-api"
import { fetchOfficeBotGroups, type OfficeBotGroupPublicItem } from "@/office/office-api"
import { OfficeEmployeeAvatar } from "@/office/office-employee-avatar"
import { inferExpertBadge } from "@/office/office-group-helpers"
import type {
  OfficeDeliverableHandoffPayload,
  OfficeLocalFileRef,
} from "@/office/office-handoff-types"
import { formatOfficeFileSize } from "@/office/office-attachments"

export interface OfficeLocalFileSendDialogProps {
  fileRef?: OfficeLocalFileRef | null
  fileRefs?: OfficeLocalFileRef[] | null
  onClose: () => void
  onHandoff: (payload: OfficeDeliverableHandoffPayload) => void
}

/**
 * 独立轻量「发给员工 / 协作群」选择弹窗（支持单份与多选批量）：
 * - 仅透传 localFileRefs 引用（零下载、零浏览器上传、零成果库污染）；
 * - 0 员工时支持跳转聘用并整组保留引用；
 * - 保持独立组件，避免继续向巨型 office-handoff-widgets.tsx 堆叠代码。
 */
export function OfficeLocalFileSendDialog({
  fileRef,
  fileRefs,
  onClose,
  onHandoff,
}: OfficeLocalFileSendDialogProps) {
  const effectiveRefs =
    fileRefs && fileRefs.length > 0 ? fileRefs : fileRef ? [fileRef] : []
  const isOpen = effectiveRefs.length > 0
  const [loading, setLoading] = React.useState(false)
  const [bots, setBots] = React.useState<TaskBot[]>([])
  const [groups, setGroups] = React.useState<OfficeBotGroupPublicItem[]>([])

  React.useEffect(() => {
    if (!isOpen) return
    let alive = true
    setLoading(true)
    void Promise.all([
      gatewayApi.listTaskBots().then((res) => (res.bots ?? []).filter((b) => b.enabled !== false)).catch(() => []),
      fetchOfficeBotGroups().then((list) => list ?? []).catch(() => []),
    ])
      .then(([botList, groupList]) => {
        if (!alive) return
        setBots(botList)
        setGroups(groupList)
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [isOpen])

  const pickTarget = (target: OfficeDeliverableHandoffPayload["target"]) => {
    if (effectiveRefs.length === 0) return
    onClose()
    onHandoff({ target, localFileRefs: effectiveRefs })
  }

  const singleRef = effectiveRefs.length === 1 ? effectiveRefs[0]! : null

  return (
    <Dialog open={isOpen} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        disableBlur
        className="bg-[var(--office-card)] text-[var(--office-fg)] ring-[var(--office-hairline)] sm:max-w-[400px]"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <SendIcon className="size-4 text-[var(--office-vermilion)]" />
            <span>
              {singleRef ? "发给员工处理" : `发送 ${effectiveRefs.length} 份文件给员工`}
            </span>
          </DialogTitle>
          {singleRef ? (
            <DialogDescription className="truncate text-[var(--office-fg-secondary)] tabular-nums">
              {singleRef.name}
              {typeof singleRef.sizeBytes === "number" && singleRef.sizeBytes > 0
                ? ` · ${formatOfficeFileSize(singleRef.sizeBytes)}`
                : ""}
            </DialogDescription>
          ) : effectiveRefs.length > 1 ? (
            <DialogDescription className="truncate text-[var(--office-fg-secondary)] tabular-nums">
              {effectiveRefs.slice(0, 2).map((r) => r.name).join("、")}
              {effectiveRefs.length > 2 ? ` 等 ${effectiveRefs.length} 份` : ""}
            </DialogDescription>
          ) : null}
        </DialogHeader>

        <div className="flex max-h-[55vh] flex-col gap-1 overflow-y-auto pr-0.5">
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-8 text-xs text-[var(--office-fg-muted)]">
              <Spinner className="size-4" />
              <span>读取员工与协作群…</span>
            </div>
          ) : bots.length === 0 && groups.length === 0 ? (
            <div className="flex flex-col items-center gap-2.5 rounded-xl bg-[var(--office-muted)] px-3 py-5 text-center text-xs text-[var(--office-fg-secondary)]">
              <span>还没有可接收的数字员工，请先前往「数字员工」聘用。</span>
              <button
                type="button"
                onClick={() => pickTarget({ kind: "workspace" })}
                className="inline-flex h-8 items-center rounded-full bg-[var(--office-primary)] px-3.5 text-xs font-semibold text-[var(--office-primary-fg)] hover:opacity-90 max-sm:min-h-[44px]"
              >
                去聘用并保留已选文件
              </button>
            </div>
          ) : (
            <>
              {bots.length > 0 && (
                <div className="px-2 pt-1 pb-1 text-[11px] font-medium text-[var(--office-fg-muted)]">
                  数字员工
                </div>
              )}
              {bots.map((bot) => (
                <button
                  key={bot.id}
                  type="button"
                  onClick={() => pickTarget({ kind: "taskbot", botId: bot.id })}
                  className="flex min-h-[40px] w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[13px] hover:bg-[var(--office-muted)] max-sm:min-h-[44px]"
                >
                  <OfficeEmployeeAvatar
                    avatar={bot.avatar}
                    seed={bot.id}
                    badge={inferExpertBadge(`${bot.name} ${bot.description ?? ""}`)}
                    small
                  />
                  <span className="min-w-0 truncate font-medium">{bot.name}</span>
                </button>
              ))}

              {groups.length > 0 && (
                <>
                  <div className="mt-1 border-t border-[var(--office-hairline)] px-2 pt-2 pb-1 text-[11px] font-medium text-[var(--office-fg-muted)]">
                    协作群
                  </div>
                  {groups.map((grp) => (
                    <button
                      key={grp.id}
                      type="button"
                      onClick={() => pickTarget({ kind: "botgroup", groupId: grp.id })}
                      className="flex min-h-[40px] w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-[13px] hover:bg-[var(--office-muted)] max-sm:min-h-[44px]"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg bg-[var(--office-muted)] text-[var(--office-fg-secondary)]">
                          <UsersIcon className="size-3.5" />
                        </span>
                        <span className="truncate font-medium">{grp.name}</span>
                      </span>
                      <span className="shrink-0 text-[11px] text-[var(--office-fg-muted)] tabular-nums">
                        {grp.members.length} 人
                      </span>
                    </button>
                  ))}
                </>
              )}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
