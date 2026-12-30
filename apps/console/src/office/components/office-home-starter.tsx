import * as React from "react"
import { ChevronRightIcon, PlusIcon } from "lucide-react"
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
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"
import { DocThumbSvg, type OfficeDocThumbType } from "@/office/office-artwork"
import { OfficeEmployeeAvatar } from "@/office/office-employee-avatar"
import { inferExpertBadge } from "@/office/office-group-helpers"
import type {
  OfficeTaskEmployeeLedgerItem,
  OfficeTaskGroupLedgerItem,
  OfficeTaskProgressStatus,
} from "@/office/office-p1-api"

export type HomeAssigneeTarget =
  | { kind: "employee"; botId: string; name: string }
  | { kind: "group"; groupId: string; name: string }

interface StarterRecipe {
  id: string
  kind: "team" | "solo"
  badgeLabel: string
  badgeClass: string
  thumbType: OfficeDocThumbType
  title: string
  subtitle: string
  prompt: string
  preferredKeyword: string
}

const STARTER_RECIPES: StarterRecipe[] = [
  {
    id: "q4-review-squad",
    kind: "team",
    badgeLabel: "团队专班",
    badgeClass: "bg-[var(--office-badge-slides-bg)] text-[var(--office-badge-slides-ink)]",
    thumbType: "ppt",
    title: "季度经营复盘专班",
    subtitle: "财务核数 + 12 页 PPT · 3 位专家",
    prompt:
      "请围绕 [2026 Q4] 经营数据完成核对、关键指标拆解，并输出一份 12 页汇报演示稿与一页纸管理层摘要。",
    preferredKeyword: "汇报",
  },
  {
    id: "sales-clean",
    kind: "solo",
    badgeLabel: "表格",
    badgeClass: "bg-[var(--office-badge-finance-bg)] text-[var(--office-badge-finance-ink)]",
    thumbType: "sheet",
    title: "销售数据异常清洗",
    subtitle: "自动核对汇总表 · 标红异常项",
    prompt:
      "请核查 [本季度销售明细表]，清洗重复与缺失项，标红毛利异常订单，并生成可筛选汇总表与结论说明。",
    preferredKeyword: "财务",
  },
  {
    id: "contract-audit-squad",
    kind: "team",
    badgeLabel: "团队专班",
    badgeClass: "bg-[var(--office-badge-legal-bg)] text-[var(--office-badge-legal-ink)]",
    thumbType: "doc",
    title: "合同法财联审专班",
    subtitle: "法务批注 + 财务核价 · 2 位专家",
    prompt:
      "请联合审阅 [采购/合作合同]，从付款条款、违约风险与税务成本三方面给出修订批注清单与风险评级。",
    preferredKeyword: "合同",
  },
  {
    id: "campaign-poster",
    kind: "solo",
    badgeLabel: "图片",
    badgeClass: "bg-[var(--office-badge-visual-bg)] text-[var(--office-badge-visual-ink)]",
    thumbType: "image",
    title: "新品活动宣发海报",
    subtitle: "高清直出 · 支持局部改图",
    prompt:
      "请为 [新品上市活动] 设计一张暖调极简竖版宣发海报，主标题简洁有力，预留二维码落位并输出高清图片。",
    preferredKeyword: "视觉",
  },
]

function miniDotClass(status: OfficeTaskProgressStatus): string {
  if (status === "running") return "rc-office-pulse bg-[var(--office-vermilion)]"
  if (status === "waiting") return "bg-[var(--warning)]"
  if (status === "unread") return "bg-[var(--success)]"
  if (status === "failed") return "bg-[var(--destructive-foreground)]"
  return ""
}

export interface OfficeHomeAssigneeStripProps {
  employees: OfficeTaskEmployeeLedgerItem[]
  groups: OfficeTaskGroupLedgerItem[]
  selected: HomeAssigneeTarget | null
  onSelect: (target: HomeAssigneeTarget) => void
  onCreateGroup: () => void
}

/**
 * 新任务页「直扫直选派活带」（彻底消灭下拉框换员工）。
 * - 默认平铺最多 6 个高频对象（办公总助 + 专职员工 | 员工群 + `+ 拉个员工群`）；
 * - 超 6 项收进「全部 (N) ›」轻浮层。
 */
export function OfficeHomeAssigneeStrip({
  employees,
  groups,
  selected,
  onSelect,
  onCreateGroup,
}: OfficeHomeAssigneeStripProps) {
  const [allOpen, setAllOpen] = React.useState(false)
  const MAX_INLINE = 6

  const inlineEmployees = employees.slice(0, Math.min(4, MAX_INLINE))
  const remainingSlots = Math.max(0, MAX_INLINE - inlineEmployees.length)
  const inlineGroups = groups.slice(0, remainingSlots)
  const hasOverflow =
    employees.length > inlineEmployees.length || groups.length > inlineGroups.length
  const totalCount = employees.length + groups.length

  if (employees.length === 0 && groups.length === 0) {
    return (
      <div className="mb-3 flex items-center justify-between gap-2 px-0.5 text-xs text-[var(--office-fg-muted)]">
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2 rounded-full bg-[var(--office-vermilion)]" />
          <span>将自动由「办公总助」承接</span>
        </span>
        <button
          type="button"
          onClick={onCreateGroup}
          className="inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-xs font-medium text-[var(--office-vermilion-text)] hover:bg-[var(--office-vermilion-tint)] max-sm:min-h-[44px]"
        >
          <PlusIcon className="size-3.5" />
          <span>拉个员工群</span>
        </button>
      </div>
    )
  }

  return (
    <div className="mb-3 flex items-center gap-1.5 overflow-x-auto pb-0.5">
      {inlineEmployees.map((emp) => {
        const active = selected?.kind === "employee" && selected.botId === emp.botId
        const dot = miniDotClass(emp.status)
        return (
          <button
            key={emp.botId}
            type="button"
            onClick={() => onSelect({ kind: "employee", botId: emp.botId, name: emp.name })}
            className={cn(
              "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-xs transition-colors max-sm:min-h-[44px]",
              active
                ? "bg-[var(--office-card)] font-semibold text-[var(--office-fg)] shadow-[var(--office-shadow-card)] ring-1 ring-[var(--office-vermilion-border)]"
                : "bg-[var(--office-muted)]/75 font-medium text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)]"
            )}
          >
            <OfficeEmployeeAvatar
              avatar={emp.avatar}
              seed={emp.botId}
              badge={inferExpertBadge(`${emp.name} ${emp.description}`)}
              small
              className="size-4 rounded-[5px]"
            />
            <span className="max-w-[96px] truncate">{emp.name}</span>
            {dot && <span className={cn("size-1.5 shrink-0 rounded-full", dot)} aria-hidden="true" />}
          </button>
        )
      })}

      {inlineEmployees.length > 0 && (inlineGroups.length > 0 || true) && (
        <span className="mx-0.5 h-4 w-px shrink-0 bg-[var(--office-hairline-strong)]" aria-hidden="true" />
      )}

      {inlineGroups.map((g) => {
        const active = selected?.kind === "group" && selected.groupId === g.groupId
        const dot = miniDotClass(g.status)
        return (
          <button
            key={g.groupId}
            type="button"
            onClick={() => onSelect({ kind: "group", groupId: g.groupId, name: g.title })}
            className={cn(
              "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-xs transition-colors max-sm:min-h-[44px]",
              active
                ? "bg-[var(--office-card)] font-semibold text-[var(--office-fg)] shadow-[var(--office-shadow-card)] ring-1 ring-[var(--office-vermilion-border)]"
                : "bg-[var(--office-muted)]/75 font-medium text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)]"
            )}
          >
            <span className="inline-flex size-4 shrink-0 items-center justify-center rounded-[5px] bg-[var(--office-secondary)] text-[10px] font-semibold text-[var(--office-fg)]">
              群
            </span>
            <span className="max-w-[108px] truncate">{g.title}</span>
            {dot && <span className={cn("size-1.5 shrink-0 rounded-full", dot)} aria-hidden="true" />}
          </button>
        )
      })}

      <button
        type="button"
        onClick={onCreateGroup}
        className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full px-2.5 text-xs font-medium text-[var(--office-vermilion-text)] transition-colors hover:bg-[var(--office-vermilion-tint)] max-sm:min-h-[44px]"
      >
        <PlusIcon className="size-3.5" />
        <span>拉个员工群</span>
      </button>

      {hasOverflow && (
        <Popover open={allOpen} onOpenChange={setAllOpen}>
          <PopoverTrigger
            render={
              <button
                type="button"
                className="inline-flex h-8 shrink-0 items-center gap-0.5 rounded-full px-2 text-xs font-medium text-[var(--office-fg-muted)] hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] max-sm:min-h-[44px]"
              >
                <span>全部 ({totalCount})</span>
                <ChevronRightIcon className="size-3" />
              </button>
            }
          />
          <PopoverContent
            side="bottom"
            align="end"
            sideOffset={6}
            className="w-[240px] rounded-2xl border border-[var(--office-hairline-strong)] bg-[var(--office-card)] p-1.5 text-[var(--office-fg)] shadow-[var(--office-shadow-lift)]"
          >
            <div className="max-h-[260px] overflow-y-auto">
              {groups.length > 0 && (
                <>
                  <div className="px-2 py-1 text-[11px] font-medium text-[var(--office-fg-muted)]">
                    员工群
                  </div>
                  {groups.map((g) => (
                    <button
                      key={g.groupId}
                      type="button"
                      onClick={() => {
                        onSelect({ kind: "group", groupId: g.groupId, name: g.title })
                        setAllOpen(false)
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs hover:bg-[var(--office-muted)] max-sm:min-h-[44px]"
                    >
                      <span className="min-w-0 flex-1 truncate">{g.title}</span>
                    </button>
                  ))}
                </>
              )}
              {employees.length > 0 && (
                <>
                  <div className="mt-1 px-2 py-1 text-[11px] font-medium text-[var(--office-fg-muted)]">
                    数字员工
                  </div>
                  {employees.map((e) => (
                    <button
                      key={e.botId}
                      type="button"
                      onClick={() => {
                        onSelect({ kind: "employee", botId: e.botId, name: e.name })
                        setAllOpen(false)
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs hover:bg-[var(--office-muted)] max-sm:min-h-[44px]"
                    >
                      <span className="min-w-0 flex-1 truncate">{e.name}</span>
                    </button>
                  ))}
                </>
              )}
            </div>
          </PopoverContent>
        </Popover>
      )}
    </div>
  )
}

export interface OfficeStarterShowcaseProps {
  employees: OfficeTaskEmployeeLedgerItem[]
  groups: OfficeTaskGroupLedgerItem[]
  hasExistingDraft: boolean
  onApplyStarter: (payload: { prompt: string; target?: HomeAssigneeTarget; append?: boolean }) => void
  onOpenAllTemplates: () => void
}

/**
 * 新任务页 4 张微缩成品「一键做同款」案例卡（2 团队专班 + 2 单人快办）。
 */
export function OfficeStarterShowcase({
  employees,
  groups,
  hasExistingDraft,
  onApplyStarter,
  onOpenAllTemplates,
}: OfficeStarterShowcaseProps) {
  const [pendingRecipe, setPendingRecipe] = React.useState<{
    prompt: string
    target?: HomeAssigneeTarget
  } | null>(null)

  const resolveTarget = (recipe: StarterRecipe): HomeAssigneeTarget | undefined => {
    if (recipe.kind === "team" && groups.length > 0) {
      const matched = groups.find((g) => g.title.includes(recipe.preferredKeyword)) ?? groups[0]!
      return { kind: "group", groupId: matched.groupId, name: matched.title }
    }
    if (employees.length > 0) {
      const matched =
        employees.find((e) => `${e.name} ${e.description}`.includes(recipe.preferredKeyword)) ??
        employees[0]!
      return { kind: "employee", botId: matched.botId, name: matched.name }
    }
    return undefined
  }

  const handlePick = (recipe: StarterRecipe) => {
    const payload = { prompt: recipe.prompt, target: resolveTarget(recipe) }
    if (hasExistingDraft) {
      setPendingRecipe(payload)
      return
    }
    onApplyStarter(payload)
  }

  return (
    <section className="relative z-10 flex flex-col gap-2.5" aria-label="一键做同款">
      <div className="flex items-center justify-between px-0.5 text-[12px] text-[var(--office-fg-muted)]">
        <span className="font-medium">一键做同款</span>
        <button
          type="button"
          onClick={onOpenAllTemplates}
          className="inline-flex items-center gap-0.5 rounded-lg px-2 py-1 transition-colors hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)] max-sm:min-h-[44px]"
        >
          <span>全部模板 18</span>
          <ChevronRightIcon className="size-3.5" />
        </button>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {STARTER_RECIPES.map((recipe) => (
          <button
            key={recipe.id}
            type="button"
            onClick={() => handlePick(recipe)}
            className="group flex min-h-[132px] flex-col rounded-[14px] border border-[var(--office-hairline)] bg-[var(--office-card)] p-3 text-left shadow-[var(--office-shadow-card)] transition-[transform,border-color] duration-150 hover:-translate-y-0.5 hover:border-[var(--office-hairline-strong)]"
          >
            <div className="relative mb-2.5 flex h-[56px] w-full items-center justify-center overflow-hidden rounded-[10px] bg-[var(--office-stage-well)]">
              <div className="scale-90">
                <DocThumbSvg type={recipe.thumbType} />
              </div>
              <span
                className={cn(
                  "absolute top-1.5 right-1.5 rounded px-1.5 py-0.5 text-[10px] font-medium",
                  recipe.badgeClass
                )}
              >
                {recipe.badgeLabel}
              </span>
            </div>
            <div className="truncate text-[13px] font-semibold text-[var(--office-fg)]">
              {recipe.title}
            </div>
            <div className="mt-0.5 flex items-center justify-between gap-1 text-[11.5px] text-[var(--office-fg-muted)]">
              <span className="min-w-0 flex-1 truncate">{recipe.subtitle}</span>
              <span className="hidden shrink-0 font-medium text-[var(--office-vermilion-text)] group-hover:inline">
                做同款 →
              </span>
            </div>
          </button>
        ))}
      </div>

      <AlertDialog open={Boolean(pendingRecipe)} onOpenChange={(o) => !o && setPendingRecipe(null)}>
        <AlertDialogContent className="rounded-[var(--radius-2xl)] bg-[var(--office-card)] text-[var(--office-fg)]">
          <AlertDialogHeader>
            <AlertDialogTitle>替换当前输入内容？</AlertDialogTitle>
            <AlertDialogDescription className="sr-only">
              请选择替换或保留并追加到当前输入内容
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="max-sm:min-h-[44px]">取消</AlertDialogCancel>
            <AlertDialogAction
              className="bg-[var(--office-muted)] text-[var(--office-fg)] hover:bg-[var(--office-hover)] max-sm:min-h-[44px]"
              onClick={() => {
                if (pendingRecipe) {
                  onApplyStarter({ ...pendingRecipe, append: true })
                }
                setPendingRecipe(null)
              }}
            >
              保留并追加
            </AlertDialogAction>
            <AlertDialogAction
              className="bg-[var(--office-primary)] text-[var(--office-primary-fg)] max-sm:min-h-[44px]"
              onClick={() => {
                if (pendingRecipe) onApplyStarter(pendingRecipe)
                setPendingRecipe(null)
              }}
            >
              替换
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}
