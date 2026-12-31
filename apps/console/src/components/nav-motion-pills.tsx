import { m } from "motion/react"

/**
 * 主导航与扩展工具共享的水银悬停跟随与 L2 激活滑块。
 * 保持 numeric inline `borderRadius: 10`，兼容 `motion-dom` FLIP 圆角逆缩放修正。
 */
export function NavMotionPills({
  active,
  hovered,
  reducedMotion,
}: {
  active: boolean
  hovered: boolean
  reducedMotion: boolean | null
}) {
  return (
    <>
      {hovered && !reducedMotion && (
        <m.span
          layoutId="app-sidebar-mercury-hover"
          aria-hidden="true"
          style={{ borderRadius: 10 }}
          transition={{ type: "spring", stiffness: 500, damping: 38, mass: 0.7 }}
          className="pointer-events-none absolute inset-0 -z-10 bg-foreground/[0.05] dark:bg-white/[0.06]"
        />
      )}
      {active && (
        <m.span
          layoutId="app-sidebar-active-pill"
          aria-hidden="true"
          style={{ borderRadius: 10 }}
          transition={
            reducedMotion
              ? { duration: 0 }
              : { type: "spring", stiffness: 460, damping: 36, mass: 0.8 }
          }
          className="pointer-events-none absolute inset-0 -z-10 bg-[color-mix(in_srgb,var(--primary)_8%,var(--surface-l2))] shadow-[var(--rc-elev-l2)] dark:bg-[color-mix(in_srgb,var(--primary)_13%,var(--surface-l2))]"
        />
      )}
    </>
  )
}
