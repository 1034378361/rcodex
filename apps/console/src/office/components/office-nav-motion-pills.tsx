import { m } from "motion/react"

/**
 * Office 侧栏底区货架与设置共享的水银悬停跟随与激活滑块。
 * 保持 numeric inline `borderRadius: 10`，兼容 `motion-dom` FLIP 圆角逆缩放修正。
 */
export function OfficeNavMotionPills({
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
          layoutId="office-sidebar-mercury-hover"
          aria-hidden="true"
          style={{ borderRadius: 10 }}
          transition={{ type: "spring", stiffness: 500, damping: 38, mass: 0.7 }}
          className="pointer-events-none absolute inset-0 -z-10 bg-foreground/[0.05] dark:bg-white/[0.06]"
        />
      )}
      {active && (
        <m.span
          layoutId="office-sidebar-active-pill"
          aria-hidden="true"
          style={{ borderRadius: 10 }}
          transition={
            reducedMotion
              ? { duration: 0 }
              : { type: "spring", stiffness: 460, damping: 36, mass: 0.8 }
          }
          className="pointer-events-none absolute inset-0 -z-10 bg-[var(--office-card)] shadow-[var(--office-shadow-card)]"
        />
      )}
    </>
  )
}
