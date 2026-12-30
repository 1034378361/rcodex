import type { PointerEvent, ReactNode } from "react"

// 倾斜只更新图层变换，不触发整个画廊重新渲染。
export function InspectionStage({ children }: { children: ReactNode }) {
  function tilt(event: PointerEvent<HTMLDivElement>) {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return
    const el = event.currentTarget
    const rect = el.getBoundingClientRect()
    const angle = (n: number) => Math.max(-8, Math.min(8, n * 16 - 8))
    const x = angle((event.clientX - rect.left) / rect.width)
    const y = angle((event.clientY - rect.top) / rect.height)
    el.style.setProperty(
      "--tilt",
      `perspective(460px) rotateX(${-y}deg) rotateY(${x}deg)`
    )
  }
  function reset(event: PointerEvent<HTMLDivElement>) {
    event.currentTarget.style.removeProperty("--tilt")
  }
  return (
    <div
      className="honor-stage"
      onPointerMove={tilt}
      onPointerLeave={reset}
      onPointerCancel={reset}
      onPointerUp={reset}
    >
      {children}
    </div>
  )
}
