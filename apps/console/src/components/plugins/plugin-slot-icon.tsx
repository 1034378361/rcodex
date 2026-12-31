import * as React from "react"
import {
  ActivityIcon,
  AppWindowIcon,
  BarChart3Icon,
  BookmarkIcon,
  BotIcon,
  CopyIcon,
  DatabaseIcon,
  FileCode2Icon,
  GaugeIcon,
  GitBranchIcon,
  GitCommitHorizontalIcon,
  GlobeIcon,
  LayersIcon,
  PanelRightIcon,
  PuzzleIcon,
  ShieldIcon,
  SparklesIcon,
  TerminalIcon,
  WrenchIcon,
  ZapIcon,
} from "lucide-react"
import { resolveSafePluginLogoSrc } from "@/lib/plugin-ui-overrides"
import { isMonochromeCurrentColorSvgDataUri } from "@/lib/plugin-monochrome-icon"
import { cn } from "@/lib/utils"

const LUCIDE_ICON_MAP = {
  activity: ActivityIcon,
  "app-window": AppWindowIcon,
  "bar-chart": BarChart3Icon,
  bookmark: BookmarkIcon,
  bot: BotIcon,
  copy: CopyIcon,
  database: DatabaseIcon,
  "file-code": FileCode2Icon,
  gauge: GaugeIcon,
  "git-branch": GitBranchIcon,
  "git-commit": GitCommitHorizontalIcon,
  globe: GlobeIcon,
  layers: LayersIcon,
  "panel-right": PanelRightIcon,
  puzzle: PuzzleIcon,
  shield: ShieldIcon,
  sparkles: SparklesIcon,
  terminal: TerminalIcon,
  wrench: WrenchIcon,
  zap: ZapIcon,
} as const

export type PluginFallbackIconKind = "panel" | "action" | "plugin"

interface PluginSlotIconProps {
  logo?: string | null
  icon?: string | null
  fallback?: PluginFallbackIconKind
  className?: string
}

/** 安全渲染插件自定义 Logo（<img> Data URI）或白名单 Lucide 图标，加载异常自动降级回默认图标。 */
export function PluginSlotIcon({
  logo,
  icon,
  fallback = "panel",
  className,
}: PluginSlotIconProps) {
  const safeSrc = resolveSafePluginLogoSrc(logo)
  const monochrome = React.useMemo(
    () => safeSrc && isMonochromeCurrentColorSvgDataUri(safeSrc),
    [safeSrc]
  )
  const [imgFailed, setImgFailed] = React.useState(false)

  React.useEffect(() => {
    setImgFailed(false)
  }, [safeSrc])

  if (safeSrc && monochrome) {
    // 独立图片无法继承宿主文字颜色，用透明度蒙版保留线条和抗锯齿。
    const mask = `url("${safeSrc.replace(/["\\\r\n\f]/g, encodeURIComponent)}")`
    return (
      <span
        aria-hidden="true"
        data-slot="plugin-slot-icon-mask"
        className={cn("inline-block size-3.5 shrink-0", className)}
        style={{
          backgroundColor: "currentColor",
          maskImage: mask,
          WebkitMaskImage: mask,
          maskRepeat: "no-repeat",
          WebkitMaskRepeat: "no-repeat",
          maskPosition: "center",
          WebkitMaskPosition: "center",
          maskSize: "contain",
          WebkitMaskSize: "contain",
        }}
      />
    )
  }

  if (safeSrc && !imgFailed) {
    return (
      <img
        src={safeSrc}
        alt=""
        aria-hidden="true"
        onError={() => setImgFailed(true)}
        className={cn("size-3.5 shrink-0 rounded-[3px] object-contain", className)}
      />
    )
  }

  const normalizedKey = (icon || "").trim().toLowerCase() as keyof typeof LUCIDE_ICON_MAP
  const DefaultIcon =
    fallback === "action"
      ? SparklesIcon
      : fallback === "plugin"
        ? PuzzleIcon
        : PanelRightIcon
  const IconComp = LUCIDE_ICON_MAP[normalizedKey] ?? DefaultIcon

  return <IconComp className={cn("size-3.5 shrink-0", className)} aria-hidden="true" />
}
