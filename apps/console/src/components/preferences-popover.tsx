import * as React from "react"
import {
  ArrowRightIcon,
  LanguagesIcon,
  MonitorIcon,
  MoonIcon,
  SlidersIcon,
  SunIcon,
  Volume2Icon,
  VolumeXIcon,
} from "lucide-react"
import { Label } from "@/components/ui/label"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { SidebarMenuButton } from "@/components/ui/sidebar"
import { Switch } from "@/components/ui/switch"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { useI18n } from "@/lib/i18n"
import { useTheme, type ThemeMode } from "@/lib/theme"
import {
  restoreDefaultStylePack,
  useUiStylePacks,
} from "@/lib/ui-style-pack-runtime"
import { cn } from "@/lib/utils"

const MODE_OPTIONS: ReadonlyArray<{
  id: ThemeMode
  label: string
  icon: React.ComponentType<{ className?: string }>
}> = [
  { id: "light", label: "浅色", icon: SunIcon },
  { id: "dark", label: "暗色", icon: MoonIcon },
  { id: "system", label: "跟随系统", icon: MonitorIcon },
]

/**
 * 左侧栏轻量快捷偏好浮层（情景保持）：
 * 仅保留高频快捷切换（外观模式 / 提示音 / 底部额度栏 / 语言 + 风格恢复默认逃生条），
 * 完整主题色、风格包与外观设置统一收口至「设置 → 外观」。
 */
export function PreferencesPopover({
  soundEnabled,
  onToggleSound,
  showQuotaBar = false,
  onToggleQuotaBar,
  onOpenAppearance,
  trigger,
  side = "right",
  align = "end",
  sideOffset = 10,
  contentClassName,
}: {
  soundEnabled: boolean
  onToggleSound: () => void
  showQuotaBar?: boolean
  onToggleQuotaBar?: () => void
  onOpenAppearance?: () => void
  trigger?: React.ReactElement
  side?: "top" | "right" | "bottom" | "left"
  align?: "start" | "center" | "end"
  sideOffset?: number
  contentClassName?: string
}) {
  const { mode, setMode } = useTheme()
  const { activePack, isDefault: isDefaultStyle } = useUiStylePacks()
  const { isEnglish, setLocale } = useI18n()
  const [open, setOpen] = React.useState(false)

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          trigger ?? (
            <SidebarMenuButton tooltip="外观偏好" isActive={open}>
              <SlidersIcon />
              <span className="truncate group-data-[collapsible=icon]:hidden">外观偏好</span>
            </SidebarMenuButton>
          )
        }
      />
      <PopoverContent
        side={side}
        align={align}
        sideOffset={sideOffset}
        className={cn("w-68 p-3", contentClassName)}
      >
        <div className="flex flex-col gap-3">
          {!isDefaultStyle && (
            <div className="flex items-center justify-between gap-2 rounded-[10px] border border-[#52525B]/40 bg-[#18181B] px-3 py-2 text-xs text-[#FFFFFF]">
              <span className="truncate">当前风格：{activePack.name}</span>
              <button
                type="button"
                onClick={() => void restoreDefaultStylePack()}
                className="shrink-0 rounded-md bg-[#FFFFFF] px-2.5 py-1 text-[11.5px] font-semibold text-[#141414] transition-colors hover:bg-[#E4E4E7] max-sm:min-h-[44px]"
              >
                恢复默认
              </button>
            </div>
          )}

          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium text-muted-foreground">外观模式</span>
            <ToggleGroup
              variant="outline"
              size="sm"
              spacing={0}
              aria-label="外观模式"
              className="w-full"
              value={[mode]}
              onValueChange={(nextValues) => {
                const next = nextValues[0] as ThemeMode | undefined
                if (next) setMode(next)
              }}
            >
              {MODE_OPTIONS.map((opt) => {
                const Icon = opt.icon
                return (
                  <ToggleGroupItem
                    key={opt.id}
                    value={opt.id}
                    className="flex-1 whitespace-nowrap text-xs text-muted-foreground aria-pressed:text-foreground"
                  >
                    <Icon className="size-3.5 shrink-0" />
                    <span>{opt.label}</span>
                  </ToggleGroupItem>
                )
              })}
            </ToggleGroup>
          </div>

          <Label
            htmlFor="pref-sound"
            className="w-full cursor-pointer justify-between gap-2 border-t border-border/60 pt-2.5 text-xs font-medium"
          >
            <span className="flex items-center gap-1.5">
              {soundEnabled ? (
                <Volume2Icon className="size-3.5 text-muted-foreground" />
              ) : (
                <VolumeXIcon className="size-3.5 text-muted-foreground" />
              )}
              <span>提示音</span>
            </span>
            <Switch
              id="pref-sound"
              size="sm"
              checked={soundEnabled}
              onCheckedChange={() => onToggleSound()}
            />
          </Label>

          {onToggleQuotaBar && (
            <Label
              htmlFor="pref-quota-bar"
              className="w-full cursor-pointer justify-between gap-2 border-t border-border/60 pt-2.5 text-xs font-medium"
            >
              <span>底部额度栏</span>
              <Switch
                id="pref-quota-bar"
                size="sm"
                checked={showQuotaBar}
                onCheckedChange={onToggleQuotaBar}
              />
            </Label>
          )}

          <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-2.5">
            <span className="flex items-center gap-1.5 text-xs font-medium">
              <LanguagesIcon className="size-3.5 text-muted-foreground" />
              <span>语言</span>
            </span>
            <ToggleGroup
              variant="outline"
              size="sm"
              spacing={0}
              aria-label="语言"
              value={[isEnglish ? "en" : "zh"]}
              onValueChange={(nextValues) => {
                const next = nextValues[0]
                if (next === "zh" || next === "en") setLocale(next)
              }}
            >
              <ToggleGroupItem
                value="zh"
                data-i18n-ignore="true"
                className="whitespace-nowrap text-xs text-muted-foreground aria-pressed:text-foreground"
              >
                中文
              </ToggleGroupItem>
              <ToggleGroupItem
                value="en"
                className="whitespace-nowrap text-xs text-muted-foreground aria-pressed:text-foreground"
              >
                EN
              </ToggleGroupItem>
            </ToggleGroup>
          </div>

          {onOpenAppearance && (
            <div className="border-t border-border/60 pt-2">
              <button
                type="button"
                onClick={() => {
                  setOpen(false)
                  onOpenAppearance()
                }}
                className="flex min-h-[34px] w-full items-center justify-between rounded-lg px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground max-sm:min-h-[44px]"
              >
                <span>更多外观与设置</span>
                <ArrowRightIcon className="size-3.5 shrink-0" />
              </button>
            </div>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}
