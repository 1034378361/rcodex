import * as React from "react"
import { ArrowRightIcon, PlusIcon } from "lucide-react"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import type { TaskBot } from "@/lib/gateway-api"
import { useModelCatalogState } from "@/components/model-picker-popover"
import { ExpertBadgeSvg } from "@/office/office-artwork"
import { OfficeEmptyState } from "@/office/office-empty-state"
import { inferExpertBadge } from "@/office/office-group-helpers"
import {
  OFFICE_QUICK_HIRE_ROLES,
  quickHireOfficeEmployee,
  type OfficeQuickHireRole,
} from "@/office/office-quick-hire"
import { sanitizeOfficePreviewErrorMessage } from "@/lib/office-taskbot-preview-helpers"

/**
 * 工作台 0 员工温柔冷启动条（主输入台上方，3 枚一键快聘轻芯片，草稿零丢失）。
 */
export function OfficeHomeColdStartBar({
  onHired,
  onOpenMarket,
  recommendedRoleId,
}: {
  onHired: (bot: TaskBot) => void
  onOpenMarket: () => void
  recommendedRoleId?: string
}) {
  const { catalog, loaded } = useModelCatalogState()
  const [hiringId, setHiringId] = React.useState("")

  const handleHire = async (role: OfficeQuickHireRole) => {
    if (hiringId) return
    setHiringId(role.id)
    try {
      const bot = await quickHireOfficeEmployee(role, catalog, loaded)
      toast.add({ title: `「${bot.name}」已上岗`, type: "success" })
      onHired(bot)
    } catch (err) {
      toast.add({
        title: sanitizeOfficePreviewErrorMessage(err, "暂时无法聘用该员工，请稍后重试"),
        type: "error",
      })
    } finally {
      setHiringId("")
    }
  }

  return (
    <div className="office-card-surface mb-3 rounded-2xl px-4 py-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[13.5px] font-medium text-[var(--office-fg)]">
          先请一位数字员工上岗，就可以开始工作了
        </span>
        <button
          type="button"
          onClick={onOpenMarket}
          className="inline-flex items-center gap-1 text-xs font-medium text-[var(--office-vermilion)] hover:underline max-sm:min-h-[44px]"
        >
          <span>逛人才市场</span>
          <ArrowRightIcon className="size-3.5" />
        </button>
      </div>
      <div className="mt-2.5 flex flex-wrap gap-2">
        {OFFICE_QUICK_HIRE_ROLES.map((role) => {
          const busy = hiringId === role.id
          const isRecommended = Boolean(recommendedRoleId && role.id === recommendedRoleId)
          return (
            <button
              key={role.id}
              type="button"
              disabled={Boolean(hiringId)}
              onClick={() => void handleHire(role)}
              className="inline-flex items-center gap-1.5 rounded-[10px] bg-[var(--office-muted)] px-3 py-1.5 text-xs font-medium text-[var(--office-fg)] transition-colors hover:bg-[var(--office-card)] hover:shadow-2xs disabled:opacity-60 max-sm:min-h-[44px]"
            >
              {busy ? (
                <Spinner className="size-3" />
              ) : isRecommended ? (
                <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-[var(--office-vermilion)]" />
              ) : (
                <PlusIcon className="size-3 text-[var(--office-fg-secondary)]" />
              )}
              <span>{busy ? "聘用中…" : role.name}</span>
              {isRecommended && !busy && (
                <span className="text-[10.5px] font-semibold text-[var(--office-vermilion-solid)] dark:text-[var(--office-badge-slides-ink)]">
                  推荐
                </span>
              )}
            </button>
          )
        })}
      </div>
    </div>
  )
}

/**
 * 「对话」页 0 员工居中冷启动舞台（3 张精选快聘卡 + 全页唯一主按钮跳转人才市场）。
 */
export function OfficeChatColdStartStage({
  onHired,
  onOpenMarket,
}: {
  onHired: (bot: TaskBot) => void
  onOpenMarket: () => void
}) {
  const { catalog, loaded } = useModelCatalogState()
  const [hiringId, setHiringId] = React.useState("")

  const handleHire = async (role: OfficeQuickHireRole) => {
    if (hiringId) return
    setHiringId(role.id)
    try {
      const bot = await quickHireOfficeEmployee(role, catalog, loaded)
      toast.add({ title: `「${bot.name}」已上岗`, type: "success" })
      onHired(bot)
    } catch (err) {
      toast.add({
        title: sanitizeOfficePreviewErrorMessage(err, "暂时无法聘用该员工，请稍后重试"),
        type: "error",
      })
    } finally {
      setHiringId("")
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-[680px] flex-1 flex-col items-center justify-center px-4 py-10 text-center">
      <OfficeEmptyState
        glyph="employee"
        title="请一位数字员工开始对话"
        compact
        className="w-full max-w-[360px] bg-transparent shadow-none"
      />

      <div className="mt-4 grid w-full grid-cols-1 gap-3 text-left sm:grid-cols-3">
        {OFFICE_QUICK_HIRE_ROLES.map((role) => {
          const busy = hiringId === role.id
          return (
            <div
              key={role.id}
              className="office-card-surface flex flex-col justify-between gap-3 rounded-2xl p-4"
            >
              <div className="flex flex-col gap-2">
                <div className="flex items-center gap-2">
                  <ExpertBadgeSvg badge={inferExpertBadge(`${role.name} ${role.description}`)} small />
                  <span className="truncate text-[14px] font-semibold text-[var(--office-fg)]">
                    {role.name}
                  </span>
                </div>
                <p className="text-xs leading-[1.55] text-[var(--office-fg-secondary)]">
                  {role.description}
                </p>
              </div>
              <button
                type="button"
                disabled={Boolean(hiringId)}
                onClick={() => void handleHire(role)}
                className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-full bg-[var(--office-secondary)] text-xs font-medium text-[var(--office-fg)] transition-colors hover:bg-[var(--office-hover)] disabled:opacity-60 max-sm:min-h-[44px]"
              >
                {busy && <Spinner className="size-3" />}
                <span>{busy ? "聘用中…" : "聘用并对话"}</span>
              </button>
            </div>
          )
        })}
      </div>

      <button
        type="button"
        onClick={onOpenMarket}
        className="mt-5 inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--office-primary)] px-5 text-xs font-semibold text-[var(--office-primary-fg)] transition-opacity hover:opacity-90 max-sm:min-h-[44px]"
      >
        <span>去人才市场查看全部</span>
        <ArrowRightIcon className="size-3.5" />
      </button>
    </div>
  )
}
