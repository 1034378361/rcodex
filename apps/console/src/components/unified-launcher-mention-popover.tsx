import { UsersIcon } from "lucide-react"
import { BotAvatar } from "@/components/bot-avatar"
import type { BotGroupMember } from "@/lib/gateway-api"
import { useI18n } from "@/lib/i18n"
import { cn } from "@/lib/utils"

export interface LauncherMentionCandidate {
  key: string
  label: string
  subtitle?: string
  isAll?: boolean
  member?: BotGroupMember
}

export function buildLauncherMentionCandidates(
  members: readonly BotGroupMember[],
  query: string,
  allLabel: string
): LauncherMentionCandidate[] {
  const q = query.trim().toLowerCase()
  const out: LauncherMentionCandidate[] = []
  if (!q || allLabel.toLowerCase().includes(q) || "all".includes(q)) {
    out.push({ key: "all", label: allLabel, isAll: true })
  }
  for (const m of members) {
    if (m.available === false) continue
    const hay = `${m.name || ""} ${m.handle || ""} ${m.focus || ""}`.toLowerCase()
    if (!q || hay.includes(q)) {
      out.push({
        key: m.botId,
        label: m.name || m.handle || m.botId,
        subtitle: m.focus || (m.handle ? `@${m.handle}` : undefined),
        member: m,
      })
    }
  }
  return out
}

export function LauncherMentionPopover({
  candidates,
  activeIndex,
  onHoverIndex,
  onSelect,
}: {
  candidates: readonly LauncherMentionCandidate[]
  activeIndex: number
  onHoverIndex: (idx: number) => void
  onSelect: (candidate: LauncherMentionCandidate) => void
}) {
  const { t } = useI18n()
  if (candidates.length === 0) return null
  return (
    <div
      role="listbox"
      aria-label={t("提及成员")}
      className="absolute bottom-full left-0 z-30 mb-1.5 flex max-h-60 w-[min(19rem,calc(100vw-2rem))] flex-col gap-0.5 overflow-y-auto rounded-[var(--radius-xl)] bg-[var(--surface-l4)] p-1.5 shadow-[var(--rc-elev-l4)]"
    >
      {candidates.map((cand, idx) => (
        <button
          key={cand.key}
          type="button"
          role="option"
          aria-selected={idx === activeIndex}
          onMouseEnter={() => onHoverIndex(idx)}
          onMouseDown={(e) => {
            e.preventDefault()
            onSelect(cand)
          }}
          className={cn(
            "flex w-full cursor-pointer items-center gap-2 rounded-[calc(var(--radius-xl)-4px)] px-2.5 py-1.5 text-left transition-colors duration-[var(--rc-motion-micro)] motion-reduce:transition-none",
            idx === activeIndex
              ? "bg-foreground/[0.06] dark:bg-white/[0.08]"
              : "hover:bg-foreground/[0.04]"
          )}
        >
          {cand.isAll ? (
            <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-md bg-[var(--surface-well)] text-muted-foreground">
              <UsersIcon className="size-3.5" />
            </span>
          ) : (
            <BotAvatar
              avatar={cand.member?.avatar}
              seed={cand.member?.botId || cand.key}
              size="xs"
              preferStatic
              className="size-6 rounded-md"
            />
          )}
          <div className="min-w-0 flex-1">
            <div
              data-i18n-ignore={cand.isAll ? undefined : "true"}
              className="truncate text-[12.5px] font-medium text-foreground"
            >
              {cand.label}
            </div>
            {cand.subtitle && (
              <div data-i18n-ignore="true" className="truncate text-[11px] text-muted-foreground">
                {cand.subtitle}
              </div>
            )}
          </div>
        </button>
      ))}
    </div>
  )
}
