/**
 * Console 侧栏列表（研发会话 / 智能体 / 协作群 / 自动化 / 本地文件）统一视觉常量。
 * 纯纸面浮卡（零硬外框、无左侧竖微杠，亮暗双主题自适应）。
 */

export const SIDEBAR_RAIL_SURFACE_CLASS = "bg-sidebar/55 dark:bg-sidebar/40"

export const SIDEBAR_ITEM_BASE_CLASS =
  "relative rounded-[10px] transition-[background-color,box-shadow,color] duration-150 motion-reduce:transition-none"

export const SIDEBAR_ITEM_ACTIVE_CLASS =
  "bg-card text-foreground shadow-[0_1px_2px_rgb(20_20_19/5%),0_1px_3px_rgb(20_20_19/3%)] dark:bg-secondary/95 dark:shadow-none dark:ring-1 dark:ring-inset dark:ring-white/[0.06]"

export const SIDEBAR_ITEM_INACTIVE_CLASS =
  "text-foreground/78 hover:bg-foreground/[0.04] hover:text-foreground dark:hover:bg-white/[0.05]"
