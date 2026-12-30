import { SearchIcon, XIcon } from "lucide-react"
import { useI18n } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "./select"

type Option = { value: string; label: string }

export function CompactFilter({
  label, options, value, onChange, disabled, className, placeholder,
}: {
  label: string
  options: Option[]
  value: string | null
  onChange: (value: string) => void
  disabled?: boolean
  className?: string
  placeholder?: string
}) {
  return (
    <Select items={options} value={value} disabled={disabled}
      onValueChange={next => { if (next !== null) onChange(next) }}>
      <SelectTrigger size="sm" aria-label={label}
        className={cn("min-w-0 max-w-full rounded-[var(--radius-lg)] border-0 bg-[var(--surface-well)] text-xs shadow-[var(--rc-elev-well)] max-md:min-h-11", className)}>
        <SelectValue placeholder={placeholder} className="min-w-0 truncate" />
      </SelectTrigger>
      <SelectContent className="min-w-[min(12rem,var(--available-width))]">
        <SelectGroup>
          {options.map(option => (
            <SelectItem key={option.value} value={option.value} className="min-w-0 max-md:min-h-11">
              <span className="block truncate" title={option.label}>{option.label}</span>
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}

export function FilterSearch({ label, value, onChange, className }: {
  label: string
  value: string
  onChange: (text: string) => void
  className?: string
}) {
  const { t } = useI18n()
  return (
    <div className={cn("relative flex h-8 min-w-0 items-center rounded-lg bg-muted/75 pl-2.5 focus-within:ring-2 focus-within:ring-ring/50 max-md:h-11", className)}>
      <SearchIcon className="size-3.5 shrink-0 text-muted-foreground" />
      <input aria-label={label} placeholder={label} value={value} onChange={e => onChange(e.target.value)}
        className="h-full min-w-0 flex-1 truncate border-0 bg-transparent px-2 text-xs outline-none" />
      {value && <button type="button" aria-label={t("清空搜索")} className="grid size-8 shrink-0 place-items-center rounded-lg hover:bg-muted max-md:size-11"
        onClick={e => { e.currentTarget.parentElement?.querySelector("input")?.focus(); onChange("") }}>
        <XIcon className="size-3.5" />
      </button>}
    </div>
  )
}
