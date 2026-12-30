import * as React from "react"
import { useReducedMotion } from "motion/react"
import { cn } from "@/lib/utils"

const MENU_ITEM_SELECTOR =
  "[role='menuitem'], [role='option'], [role='menuitemcheckbox'], [role='menuitemradio']"

const MAX_MERCURY_ITEMS = 20

/**
 * 弹层短菜单共享水银跟随高亮（零重渲染命令式 DOM 驱动）：
 * - 挂载于 `DropdownMenuContent` / `ContextMenuContent` / `SelectContent` 内层；
 * - 监听 `[data-highlighted]` 变化驱动单一浮底 `translate3d + width/height + opacity` 阻尼跟随；
 * - 菜单项 `> 20`、`prefers-reduced-motion: reduce` 或悬停 `destructive` 危险项时自动静默降级。
 */
export function MercuryMenuHighlight({ className }: { className?: string }) {
  const shouldReduceMotion = useReducedMotion()
  const pillRef = React.useRef<HTMLSpanElement | null>(null)

  React.useEffect(() => {
    const pill = pillRef.current
    if (!pill || shouldReduceMotion) return
    const container = pill.parentElement
    if (!container) return

    const hidePill = () => {
      pill.style.opacity = "0"
    }

    const syncHighlight = () => {
      const items = container.querySelectorAll(MENU_ITEM_SELECTOR)
      if (items.length === 0 || items.length > MAX_MERCURY_ITEMS) {
        container.removeAttribute("data-mercury-active")
        hidePill()
        return
      }
      container.setAttribute("data-mercury-active", "true")

      const active = container.querySelector<HTMLElement>("[data-highlighted]")
      if (!active || active.getAttribute("data-variant") === "destructive") {
        hidePill()
        return
      }

      const cRect = container.getBoundingClientRect()
      const aRect = active.getBoundingClientRect()
      const rawScaleX = container.offsetWidth > 0 ? cRect.width / container.offsetWidth : 1
      const rawScaleY = container.offsetHeight > 0 ? cRect.height / container.offsetHeight : 1
      const scaleX = rawScaleX > 0.01 ? rawScaleX : 1
      const scaleY = rawScaleY > 0.01 ? rawScaleY : 1
      const x = Math.round((aRect.left - cRect.left) / scaleX + container.scrollLeft)
      const y = Math.round((aRect.top - cRect.top) / scaleY + container.scrollTop)
      const w = Math.round(aRect.width / scaleX)
      const h = Math.round(aRect.height / scaleY)

      if (w <= 0 || h <= 0) {
        hidePill()
        return
      }

      const wasHidden = pill.style.opacity === "0" || pill.style.opacity === ""
      if (wasHidden) {
        // 首次显现从当前位置直接淡入，避免从左上角飞入
        pill.style.transition = "opacity 120ms cubic-bezier(0.22, 1, 0.36, 1)"
      } else {
        pill.style.transition =
          "transform 180ms cubic-bezier(0.22, 1, 0.36, 1), width 180ms cubic-bezier(0.22, 1, 0.36, 1), height 180ms cubic-bezier(0.22, 1, 0.36, 1), opacity 120ms cubic-bezier(0.22, 1, 0.36, 1)"
      }
      pill.style.width = `${w}px`
      pill.style.height = `${h}px`
      pill.style.transform = `translate3d(${x}px, ${y}px, 0)`
      pill.style.opacity = "1"
    }

    syncHighlight()

    const observer = new MutationObserver(syncHighlight)
    observer.observe(container, {
      subtree: true,
      attributes: true,
      attributeFilter: ["data-highlighted"],
      childList: true,
    })
    container.addEventListener("pointerleave", hidePill, { passive: true })

    return () => {
      observer.disconnect()
      container.removeEventListener("pointerleave", hidePill)
      container.removeAttribute("data-mercury-active")
    }
  }, [shouldReduceMotion])

  if (shouldReduceMotion) return null

  return (
    <span
      ref={pillRef}
      aria-hidden="true"
      data-slot="mercury-menu-highlight"
      style={{ opacity: 0, width: 0, height: 0, transform: "translate3d(0,0,0)" }}
      className={cn(
        "pointer-events-none absolute top-0 left-0 -z-10 rounded-[calc(var(--radius-xl)-4px)] bg-accent will-change-transform",
        className
      )}
    />
  )
}
