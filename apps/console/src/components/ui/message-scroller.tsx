import * as React from "react"
import {
  MessageScroller as MessageScrollerPrimitive,
  useMessageScroller,
  useMessageScrollerScrollable,
  useMessageScrollerVisibility,
} from "@shadcn/react/message-scroller"
import { cn } from "cn"

import { Button } from "@/components/ui/button"
import { useI18n } from "@/lib/i18n"
import { ArrowDownIcon } from "lucide-react"

function MessageScrollerProvider(
  props: React.ComponentProps<typeof MessageScrollerPrimitive.Provider>
) {
  return <MessageScrollerPrimitive.Provider {...props} />
}

function MessageScroller({
  className,
  ...props
}: React.ComponentProps<typeof MessageScrollerPrimitive.Root>) {
  return (
    <MessageScrollerPrimitive.Root
      data-slot="message-scroller"
      className={cn(
        "group/message-scroller relative flex size-full min-h-0 flex-col overflow-hidden",
        className
      )}
      {...props}
    />
  )
}

function MessageScrollerViewport({
  className,
  onScroll,
  style,
  ref,
  ...props
}: React.ComponentProps<typeof MessageScrollerPrimitive.Viewport>) {
  const innerRef = React.useRef<HTMLDivElement | null>(null)
  const [edges, setEdges] = React.useState({ canUp: false, canDown: false })

  const syncEdges = React.useCallback(() => {
    const el = innerRef.current
    if (!el) return
    const canUp = el.scrollTop > 4
    const canDown = el.scrollHeight - el.clientHeight - el.scrollTop > 4
    setEdges((prev) =>
      prev.canUp === canUp && prev.canDown === canDown
        ? prev
        : { canUp, canDown }
    )
  }, [])

  React.useEffect(() => {
    syncEdges()
    const el = innerRef.current
    if (!el || typeof ResizeObserver === "undefined") return
    const ro = new ResizeObserver(syncEdges)
    ro.observe(el)
    let observedContent: Element | null = el.firstElementChild
    if (observedContent) ro.observe(observedContent)
    const mo =
      typeof MutationObserver !== "undefined"
        ? new MutationObserver(() => {
            const nextContent = el.firstElementChild
            if (nextContent !== observedContent) {
              if (observedContent) ro.unobserve(observedContent)
              observedContent = nextContent
              if (observedContent) ro.observe(observedContent)
            }
            syncEdges()
          })
        : null
    mo?.observe(el, { childList: true })
    return () => {
      mo?.disconnect()
      ro.disconnect()
    }
  }, [syncEdges])

  // 仅真实溢出并发生滚动偏移时施加 20px 动态边缘渐隐；未溢出时零遮罩避免裁切首尾阴影
  const maskImage = React.useMemo(() => {
    if (!edges.canUp && !edges.canDown) return undefined
    const top = edges.canUp ? "transparent 0px, black 20px" : "black 0px"
    const bottom = edges.canDown
      ? "black calc(100% - 20px), transparent 100%"
      : "black 100%"
    return `linear-gradient(to bottom, ${top}, ${bottom})`
  }, [edges.canUp, edges.canDown])

  const assignRef = React.useCallback(
    (node: HTMLDivElement | null) => {
      innerRef.current = node
      if (typeof ref === "function") ref(node)
      else if (ref && "current" in ref) {
        ;(ref as React.MutableRefObject<HTMLDivElement | null>).current = node
      }
    },
    [ref]
  )

  return (
    <MessageScrollerPrimitive.Viewport
      ref={assignRef}
      data-slot="message-scroller-viewport"
      onScroll={(e) => {
        syncEdges()
        onScroll?.(e)
      }}
      style={
        maskImage
          ? { maskImage, WebkitMaskImage: maskImage, ...style }
          : style
      }
      className={cn(
        "size-full min-h-0 min-w-0 scrollbar-thin scrollbar-gutter-stable overflow-y-auto overscroll-contain [overflow-anchor:none] data-autoscrolling:scrollbar-thumb-transparent data-autoscrolling:scrollbar-track-transparent data-pending-scroll:invisible",
        className
      )}
      {...props}
    />
  )
}

function MessageScrollerContent({
  className,
  ...props
}: React.ComponentProps<typeof MessageScrollerPrimitive.Content>) {
  return (
    <MessageScrollerPrimitive.Content
      data-slot="message-scroller-content"
      className={cn("flex h-max min-h-full min-w-0 max-w-full flex-col gap-6", className)}
      {...props}
    />
  )
}

function MessageScrollerItem({
  className,
  scrollAnchor = false,
  ...props
}: React.ComponentProps<typeof MessageScrollerPrimitive.Item>) {
  return (
    <MessageScrollerPrimitive.Item
      data-slot="message-scroller-item"
      data-message-id={props.messageId}
      scrollAnchor={scrollAnchor}
      // 对话流已采用尾部轻分页（每页 30 条），不再启用 content-visibility:auto 盲估 10rem 高度，
      // 避免长回复进出视口时 scrollHeight 剧烈跳变、回弹以及 Electron 合成层异常重绘。
      className={cn("min-w-0 shrink-0", className)}
      {...props}
    />
  )
}

function MessageScrollerButton({
  direction = "end",
  hasLiveStream = false,
  className,
  children,
  render,
  variant = "secondary",
  size = "icon-sm",
  ...props
}: React.ComponentProps<typeof MessageScrollerPrimitive.Button> &
  Pick<React.ComponentProps<typeof Button>, "variant" | "size"> & {
    /** 上翻脱锁浏览期间底部存在活跃流式输出时，在右上角叠加品牌色微点。 */
    hasLiveStream?: boolean
  }) {
  const { t } = useI18n()
  const showLiveCapsule = direction === "end" && hasLiveStream && !children
  const resolvedSize = showLiveCapsule ? "default" : size
  return (
    <MessageScrollerPrimitive.Button
      data-slot="message-scroller-button"
      data-direction={direction}
      data-variant={variant}
      data-size={resolvedSize}
      data-live-capsule={showLiveCapsule ? "true" : undefined}
      direction={direction}
      aria-label={
        props["aria-label"] ??
        (showLiveCapsule ? t("回复中 · 回到最新") : undefined)
      }
      className={cn(
        "absolute inset-s-1/2 -translate-x-1/2 border-0 bg-[var(--surface-l4)] text-foreground transition-[translate,scale,opacity] duration-200 hover:bg-muted hover:text-foreground data-[active=false]:pointer-events-none data-[active=false]:scale-95 data-[active=false]:opacity-0 data-[active=false]:duration-400 data-[active=false]:ease-[cubic-bezier(0.7,0,0.84,0)] data-[active=true]:translate-y-0 data-[active=true]:scale-100 data-[active=true]:opacity-100 data-[active=true]:ease-[cubic-bezier(0.23,1,0.32,1)] shadow-[var(--rc-elev-l4)] motion-reduce:transition-none data-[direction=end]:bottom-5 data-[direction=end]:data-[active=false]:translate-y-full data-[direction=start]:top-4 data-[direction=start]:data-[active=false]:-translate-y-full rtl:translate-x-1/2 data-[direction=start]:[&_svg]:rotate-180",
        showLiveCapsule &&
          "h-8 w-auto gap-1.5 rounded-full px-3 text-xs font-medium whitespace-nowrap max-sm:min-h-[40px]",
        className
      )}
      render={render ?? <Button variant={variant} size={resolvedSize} />}
      {...props}
    >
      {children ??
        (showLiveCapsule ? (
          <>
            <span
              aria-hidden="true"
              className="size-[5px] shrink-0 rounded-full bg-[var(--brand-dot)] rc-stream-dot-pulse"
            />
            <span>{t("回复中 · 回到最新")}</span>
            <ArrowDownIcon className="size-3.5 shrink-0" />
          </>
        ) : (
          <>
            <ArrowDownIcon />
            <span className="sr-only">
              {direction === "end" ? "Scroll to end" : "Scroll to start"}
            </span>
          </>
        ))}
    </MessageScrollerPrimitive.Button>
  )
}

export {
  MessageScrollerProvider,
  MessageScroller,
  MessageScrollerViewport,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerButton,
  useMessageScroller,
  useMessageScrollerScrollable,
  useMessageScrollerVisibility,
}
