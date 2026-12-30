import * as React from "react"
import { m, useReducedMotion } from "motion/react"
import { cn } from "@/lib/utils"

export interface AnimatedIconProps {
  className?: string
  /** 外部显式触发信号（如切换激活态、计数变化、点击刷新）；变化时播放一次 */
  animateKey?: number | string | boolean
  "data-icon"?: string
  "aria-hidden"?: boolean | "true" | "false"
}

const SPRING_CRISP = {
  type: "spring" as const,
  stiffness: 420,
  damping: 26,
  mass: 0.7,
}

const SPRING_SOFT = {
  type: "spring" as const,
  stiffness: 360,
  damping: 24,
  mass: 0.8,
}

/**
 * 单次物理微动触发器：
 * - 自动监听所在父级 button / a / [role="menuitem"] 的 mouseenter，无需精准戳中 16px SVG；
 * - 也响应外部 `animateKey` 变化播放一次；
 * - 严禁无限循环，播完即停；`prefers-reduced-motion: reduce` 完全静止。
 */
function useOneShotIconPulse(animateKey?: number | string | boolean) {
  const shouldReduceMotion = useReducedMotion()
  const svgRef = React.useRef<SVGSVGElement | null>(null)
  const [pulseId, setPulseId] = React.useState(0)
  const prevKeyRef = React.useRef<number | string | boolean | undefined>(animateKey)

  React.useEffect(() => {
    if (animateKey === prevKeyRef.current) return
    prevKeyRef.current = animateKey
    if (shouldReduceMotion || animateKey === false || animateKey === undefined) return
    setPulseId((n) => n + 1)
  }, [animateKey, shouldReduceMotion])

  React.useEffect(() => {
    if (shouldReduceMotion) return
    const svg = svgRef.current
    if (!svg) return
    const host = svg.closest("button, a, [role='menuitem']") ?? svg
    const handleEnter = () => setPulseId((n) => n + 1)
    host.addEventListener("mouseenter", handleEnter, { passive: true })
    return () => host.removeEventListener("mouseenter", handleEnter)
  }, [shouldReduceMotion])

  return {
    svgRef,
    pulseId: shouldReduceMotion ? 0 : pulseId,
    shouldReduceMotion: Boolean(shouldReduceMotion),
  }
}

function baseSvgProps(
  svgRef: React.RefObject<SVGSVGElement | null>,
  props: AnimatedIconProps,
  extraClass?: string
) {
  return {
    ref: svgRef,
    xmlns: "http://www.w3.org/2000/svg",
    width: 24,
    height: 24,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 2,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": props["aria-hidden"] ?? true,
    "data-icon": props["data-icon"],
    className: cn("lucide size-4 shrink-0 overflow-visible", extraClass, props.className),
  }
}

/** 齿轮单次轻旋 45°（累加角度，杜绝二次悬停回闪） */
export function AnimatedSettingsIcon(props: AnimatedIconProps) {
  const { svgRef, pulseId } = useOneShotIconPulse(props.animateKey)
  return (
    <svg {...baseSvgProps(svgRef, props)}>
      <m.g
        style={{ transformOrigin: "12px 12px" }}
        initial={false}
        animate={{ rotate: pulseId * 45 }}
        transition={pulseId > 0 ? SPRING_CRISP : { duration: 0 }}
      >
        <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
        <circle cx="12" cy="12" r="3" />
      </m.g>
    </svg>
  )
}

/** 铃铛单次阻尼轻摆 `[0, -14, 12, -8, 4, 0]`（420ms） */
export function AnimatedBellIcon(props: AnimatedIconProps) {
  const { svgRef, pulseId } = useOneShotIconPulse(props.animateKey)
  return (
    <svg {...baseSvgProps(svgRef, props)}>
      <m.g
        key={pulseId}
        style={{ transformOrigin: "12px 3px" }}
        initial={pulseId > 0 ? { rotate: 0 } : false}
        animate={pulseId > 0 ? { rotate: [0, -14, 12, -8, 4, 0] } : { rotate: 0 }}
        transition={pulseId > 0 ? { duration: 0.42, ease: "easeOut" } : { duration: 0 }}
      >
        <path d="M10.268 21a2 2 0 0 0 3.464 0" />
        <path d="M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326" />
      </m.g>
    </svg>
  )
}

/** 双箭头单次顺时针轻旋 180°（累加角度，杜绝二次悬停回闪） */
export function AnimatedRefreshIcon(props: AnimatedIconProps) {
  const { svgRef, pulseId } = useOneShotIconPulse(props.animateKey)
  return (
    <svg {...baseSvgProps(svgRef, props)}>
      <m.g
        style={{ transformOrigin: "12px 12px" }}
        initial={false}
        animate={{ rotate: pulseId * 180 }}
        transition={pulseId > 0 ? SPRING_CRISP : { duration: 0 }}
      >
        <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
        <path d="M21 3v5h-5" />
        <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" />
        <path d="M8 16H3v5" />
      </m.g>
    </svg>
  )
}

/** 文件夹前盖轻扬微张（上抬 1.5px + 微倾，回弹归位） */
export function AnimatedFolderOpenIcon(props: AnimatedIconProps) {
  const { svgRef, pulseId } = useOneShotIconPulse(props.animateKey)
  return (
    <svg {...baseSvgProps(svgRef, props)}>
      <path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2" />
      <m.path
        key={pulseId}
        d="M2 18l1.6-6.2A2 2 0 0 1 5.5 10.2"
        style={{ transformOrigin: "4px 18px" }}
        initial={pulseId > 0 ? { y: 0, rotate: 0, opacity: 0 } : false}
        animate={
          pulseId > 0
            ? { y: [0, -1.5, 0], rotate: [0, -6, 0], opacity: [0, 0.95, 0] }
            : { y: 0, rotate: 0, opacity: 0 }
        }
        transition={pulseId > 0 ? { duration: 0.34, ease: [0.22, 1, 0.36, 1] } : { duration: 0 }}
      />
    </svg>
  )
}

/** 垃圾桶盖单次轻掀 -18° 并柔和合上 */
export function AnimatedTrashIcon(props: AnimatedIconProps) {
  const { svgRef, pulseId } = useOneShotIconPulse(props.animateKey)
  return (
    <svg {...baseSvgProps(svgRef, props)}>
      <m.g
        key={pulseId}
        style={{ transformOrigin: "19px 6px" }}
        initial={pulseId > 0 ? { rotate: 0, y: 0 } : false}
        animate={pulseId > 0 ? { rotate: [0, -18, 0], y: [0, -0.8, 0] } : { rotate: 0, y: 0 }}
        transition={pulseId > 0 ? { duration: 0.34, ease: [0.22, 1, 0.36, 1] } : { duration: 0 }}
      >
        <path d="M3 6h18" />
        <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
      </m.g>
      <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" />
      <line x1="10" x2="10" y1="11" y2="17" />
      <line x1="14" x2="14" y1="11" y2="17" />
    </svg>
  )
}

/** 滑块节点微幅错位回弹 */
export function AnimatedSlidersIcon(props: AnimatedIconProps) {
  const { svgRef, pulseId } = useOneShotIconPulse(props.animateKey)
  return (
    <svg {...baseSvgProps(svgRef, props)}>
      <line x1="21" x2="14" y1="4" y2="4" />
      <line x1="10" x2="3" y1="4" y2="4" />
      <line x1="21" x2="12" y1="12" y2="12" />
      <line x1="8" x2="3" y1="12" y2="12" />
      <line x1="21" x2="16" y1="20" y2="20" />
      <line x1="12" x2="3" y1="20" y2="20" />
      <m.line
        key={`a-${pulseId}`}
        x1="14"
        x2="14"
        y1="2"
        y2="6"
        initial={pulseId > 0 ? { x: 0 } : false}
        animate={pulseId > 0 ? { x: [0, -2, 0] } : { x: 0 }}
        transition={pulseId > 0 ? { ...SPRING_SOFT, duration: 0.36 } : { duration: 0 }}
      />
      <m.line
        key={`b-${pulseId}`}
        x1="8"
        x2="8"
        y1="10"
        y2="14"
        initial={pulseId > 0 ? { x: 0 } : false}
        animate={pulseId > 0 ? { x: [0, 2.5, 0] } : { x: 0 }}
        transition={pulseId > 0 ? { ...SPRING_SOFT, duration: 0.38 } : { duration: 0 }}
      />
      <m.line
        key={`c-${pulseId}`}
        x1="16"
        x2="16"
        y1="18"
        y2="22"
        initial={pulseId > 0 ? { x: 0 } : false}
        animate={pulseId > 0 ? { x: [0, -2, 0] } : { x: 0 }}
        transition={pulseId > 0 ? { ...SPRING_SOFT, duration: 0.34 } : { duration: 0 }}
      />
    </svg>
  )
}

/** 主星轻弹缩放 + 小星轻闪一次 */
export function AnimatedSparklesIcon(props: AnimatedIconProps) {
  const { svgRef, pulseId } = useOneShotIconPulse(props.animateKey)
  return (
    <svg {...baseSvgProps(svgRef, props)}>
      <m.path
        key={`m-${pulseId}`}
        d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"
        style={{ transformOrigin: "12px 12px" }}
        initial={pulseId > 0 ? { scale: 1 } : false}
        animate={pulseId > 0 ? { scale: [1, 1.12, 1] } : { scale: 1 }}
        transition={pulseId > 0 ? { duration: 0.36, ease: [0.22, 1, 0.36, 1] } : { duration: 0 }}
      />
      <m.g
        key={`s-${pulseId}`}
        initial={pulseId > 0 ? { opacity: 1, scale: 1 } : false}
        animate={pulseId > 0 ? { opacity: [1, 0.35, 1], scale: [1, 0.8, 1] } : { opacity: 1, scale: 1 }}
        transition={pulseId > 0 ? { duration: 0.38, ease: "easeInOut" } : { duration: 0 }}
        style={{ transformOrigin: "20px 5px" }}
      >
        <path d="M20 3v4" />
        <path d="M22 5h-4" />
        <path d="M4 17v2" />
        <path d="M5 18H3" />
      </m.g>
    </svg>
  )
}
