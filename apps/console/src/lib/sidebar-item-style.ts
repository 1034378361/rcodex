/**
 * Console 侧栏列表（研发会话 / 智能体 / 协作群 / 自动化 / 本地文件）统一视觉常量。
 * 纯纸面浮卡（零硬外框、无左侧竖微杠，亮暗双主题自适应）。
 */

export const SIDEBAR_RAIL_SURFACE_CLASS = "bg-sidebar-rail"

export const SIDEBAR_LIST_SCROLL_CLASS = "min-h-0 flex-1 px-2.5 pt-2.5 pb-4"

/** 供 Base UI <ScrollArea viewportClassName> 使用：留足 px-3/pt-3/pb-5（12/12/20px）覆盖 --rc-elev-l2 扩散半径并对齐搜索栏，防 Viewport 裁边。 */
export const SIDEBAR_LIST_VIEWPORT_CLASS = "px-3 pt-3 pb-5"

export const SIDEBAR_ITEM_BASE_CLASS =
  "trail-item relative rounded-[var(--radius-xl)] transition-[background-color,box-shadow,color] duration-[var(--rc-motion-standard)] ease-[var(--rc-ease-out)] motion-reduce:transition-none"

export const SIDEBAR_ITEM_ACTIVE_CLASS =
  "trail-current duration-[285ms] bg-[var(--surface-l2)] text-foreground shadow-[var(--rc-elev-l2)]"

export const SIDEBAR_ITEM_INACTIVE_CLASS =
  "font-medium text-foreground/86 hover:bg-foreground/[0.05] hover:text-foreground dark:hover:bg-white/[0.06]"
