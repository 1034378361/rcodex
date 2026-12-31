import type { ServerHealthRiskItem } from "@/lib/platform-api"

export function ServerHealthRiskList({ risks }: { risks?: ServerHealthRiskItem[] }) {
  const items = (risks ?? []).flatMap((risk, index) => {
    const label = risk.label?.trim()
    const detail = risk.detail?.trim()
    const fallback = risk.message?.trim()
    const singleText = label || detail || fallback
    if (!singleText) return []

    const color = (risk.tone ?? risk.level) === "risk"
      ? "border-destructive-border bg-destructive-soft text-destructive-foreground"
      : "border-warning-border bg-warning-soft text-warning-foreground"
    return [
      <li
        key={`${risk.id ?? risk.code ?? "risk"}-${index}`}
        className={`rounded-lg border px-2.5 py-2 text-[11px] ${color}`}
      >
        {label && detail ? (
          <div className="flex flex-col gap-0.5">
            <div className="font-medium leading-tight">{label}</div>
            <div className="leading-snug opacity-90 [overflow-wrap:anywhere]">{detail}</div>
          </div>
        ) : (
          <span className="[overflow-wrap:anywhere]">{singleText}</span>
        )}
      </li>,
    ]
  })

  if (items.length === 0) return null
  return <ul className="flex max-h-40 flex-col gap-1.5 overflow-y-auto">{items}</ul>
}
