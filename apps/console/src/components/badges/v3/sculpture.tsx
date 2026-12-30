import { memo } from "react"
import { shapes } from "./catalog"
import { useI18n } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import { honorAsset } from "./honor-asset"
import "./sculpture.css"

// Vite 只打入带内容哈希的 URL，图片由浏览器按需加载。
const assets = import.meta.glob<string>("./honors/*.svg", {
  eager: true,
  import: "default",
  query: "?url&no-inline",
})

export type IconProps = {
  id: string
  name?: string
  size?: number
  stage?: number
  warning?: boolean
  locked?: boolean
}

// 只渲染本地矢量表，接口仅选择图案和帧，不接收外部 SVG 或标记。
export const Sculpture = memo(function Sculpture({
  id,
  name,
  size = 18,
  stage = 1,
  warning = false,
  locked = false,
}: IconProps) {
  const { t } = useI18n()
  const path = honorAsset(id, size, stage, warning)
  if (!path || !assets[path]) return null
  const label = t(name || shapes[id].name)
  return (
    <img
      src={assets[path]}
      alt={warning ? label + " · " + t("保级预警") : label}
      title={label}
      width={size}
      height={size}
      decoding="async"
      draggable={false}
      className={cn("honor-art", (locked || stage === 0) && "honor-muted")}
    />
  )
})
