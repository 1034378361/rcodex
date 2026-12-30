import * as React from "react"
import { ShieldAlertIcon } from "lucide-react"
import { DynamicHeightBox } from "@/components/ui/motion/dynamic-height-box"
import { toast } from "@/components/ui/toast"
import {
  fetchOfficeApprovals,
  submitOfficeApprovalDecision,
  type OfficeL3ApprovalItem,
} from "@/office/office-sprint2-api"

/**
 * 办公壳 L3 高危审批卡（对接 BE-4 一次性 confirmChallenge + 人工点击防语音绕过）。
 * 仅在存在待确认 L3 审批时展示；语音通道尝试放行时将被服务端硬阻断。
 */
export function OfficeL3ApprovalCard() {
  const [items, setItems] = React.useState<OfficeL3ApprovalItem[]>([])
  const [rejectingId, setRejectingId] = React.useState<string | null>(null)
  const [rejectNote, setRejectNote] = React.useState("")
  const [busyId, setBusyId] = React.useState<string | null>(null)

  React.useEffect(() => {
    let active = true
    void fetchOfficeApprovals().then((list) => {
      if (active) setItems(list)
    })
    return () => {
      active = false
    }
  }, [])

  if (items.length === 0) return null

  const handleDecision = async (
    item: OfficeL3ApprovalItem,
    decision: "approved" | "rejected"
  ) => {
    setBusyId(item.approvalId)
    try {
      const res = await submitOfficeApprovalDecision(item.approvalId, {
        decision,
        confirmChallenge: item.confirmChallenge,
        note: decision === "rejected" ? rejectNote.trim() : undefined,
      })
      if (!res.ok) {
        toast.add({
          title: res.userMessage || "操作未完成，请刷新后重试",
          type: "warning",
        })
        return
      }
      setItems((prev) => prev.filter((x) => x.approvalId !== item.approvalId))
      setRejectingId(null)
      setRejectNote("")
      toast.add({
        title: decision === "approved" ? "已确认放行" : "已驳回并退回修改",
        type: decision === "approved" ? "success" : "info",
      })
    } catch {
      toast.add({ title: "审批提交未完成，请检查连接后重试", type: "warning" })
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="flex flex-col gap-2.5">
      {items.map((item) => (
        <div
          key={item.approvalId}
          className="flex flex-col rounded-2xl border border-[var(--warning-border)] bg-[var(--warning-soft)] p-3.5 text-xs"
        >
          <DynamicHeightBox contentClassName="flex flex-col gap-2.5">
          <div className="flex items-start gap-2">
            <ShieldAlertIcon className="mt-0.5 size-4 shrink-0 text-[var(--warning-foreground)]" />
            <div className="min-w-0">
              <div className="font-semibold text-[var(--office-fg)]">
                待您亲自确认 · {item.businessActionTitle}
              </div>
              {item.targetSummary && (
                <div className="mt-0.5 text-[var(--office-fg-secondary)]">
                  {item.targetSummary}
                </div>
              )}
            </div>
          </div>

          {rejectingId === item.approvalId ? (
            <div className="flex flex-col gap-2">
              <input
                value={rejectNote}
                onChange={(e) => setRejectNote(e.target.value)}
                placeholder="填写退回修改意见…"
                className="h-9 rounded-lg border border-[var(--office-hairline-strong)] bg-[var(--office-card)] px-3 text-xs outline-none max-sm:min-h-[44px]"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setRejectingId(null)}
                  className="rounded-full bg-[var(--office-secondary)] px-3 py-1.5 text-xs font-medium max-sm:min-h-[44px]"
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={busyId === item.approvalId}
                  onClick={() => void handleDecision(item, "rejected")}
                  className="rounded-full bg-[var(--office-primary)] px-3.5 py-1.5 text-xs font-semibold text-[var(--office-primary-fg)] disabled:opacity-45 max-sm:min-h-[44px]"
                >
                  确认退回
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busyId === item.approvalId}
                onClick={() => void handleDecision(item, "approved")}
                className="office-danger-solid rounded-full px-3.5 py-1.5 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-45 max-sm:min-h-[44px]"
              >
                确认放行
              </button>
              <button
                type="button"
                onClick={() => {
                  setRejectingId(item.approvalId)
                  setRejectNote("")
                }}
                className="rounded-full bg-[var(--office-card)] px-3 py-1.5 text-xs font-medium text-[var(--office-fg)] max-sm:min-h-[44px]"
              >
                驳回重做
              </button>
            </div>
          )}
          </DynamicHeightBox>
        </div>
      ))}
    </div>
  )
}
