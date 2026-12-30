import { PanelLeftCloseIcon, PanelLeftOpenIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"

export function TrailDirectoryToggle({ collapsed, onChange }: {
  collapsed: boolean
  onChange: (collapsed: boolean) => void
}) {
  const label = collapsed ? "展开左侧列表" : "收起左侧列表"
  return (
    <Tooltip>
      <TooltipTrigger render={
        <Button className="max-md:hidden" size="icon-sm" variant="ghost"
          aria-label={label} aria-expanded={!collapsed} onClick={() => onChange(!collapsed)} />
      }>
        {collapsed ? <PanelLeftOpenIcon /> : <PanelLeftCloseIcon />}
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}
