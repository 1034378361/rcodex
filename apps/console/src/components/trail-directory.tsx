import { useLayoutEffect, useRef, type ComponentProps } from "react"

// 只在选择变化时测量前后两行。中途反向从当前底色位置继续，不移动文字。
export function TrailDirectory({ selection, children, ...props }: ComponentProps<"aside"> & {
  selection?: string | null
}) {
  const root = useRef<HTMLElement>(null)
  const previous = useRef<HTMLElement | null>(null)
  const slide = useRef<{ animation: Animation; offset: number } | null>(null)
  useLayoutEffect(() => {
    const next = root.current?.querySelector<HTMLElement>(".trail-current") ?? null
    const last = previous.current
    previous.current = next
    const flight = slide.current
    slide.current = null
    const progress = flight?.animation.effect?.getComputedTiming().progress ?? 1
    flight?.animation.cancel()
    if (!next || !last?.isConnected || next === last || !next.animate ||
        window.matchMedia("(prefers-reduced-motion: reduce)").matches) return
    const from = last.getBoundingClientRect()
    const to = next.getBoundingClientRect()
    if (!from.height || !to.height) return
    const offset = from.top - to.top + (flight?.offset ?? 0) * (1 - progress)
    if (!offset || Math.abs(offset) > (root.current?.clientHeight ?? 0)) return
    try {
      const animation = next.animate(
        [{ transform: `translateY(${offset}px)` }, { transform: "translateY(0)" }],
        { pseudoElement: "::before", duration: 285, easing: "cubic-bezier(.22,1,.36,1)" }
      )
      slide.current = { animation, offset }
    } catch {
      // 旧版 WebView 不支持伪元素动画，保留静态选中底色。
    }
  }, [selection])
  return (
    <aside {...props} ref={root}>
      {children}
    </aside>
  )
}
